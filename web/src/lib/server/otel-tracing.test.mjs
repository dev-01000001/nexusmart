// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/lib/server/otel-tracing.test.mjs
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { SpanKind, SpanStatusCode, context, trace } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { InMemorySpanExporter, SimpleSpanProcessor, TracerProvider } from "@opentelemetry/sdk-trace";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const WEB_SRC = resolve(__dirname, "../..");

let mockIncomingHeaders = new Headers();

const VIRTUAL_MODULES = {
  "virtual:next-headers": `
    export async function headers() { return globalThis.__NM_TEST_HEADERS__ ?? new Headers(); }
    export async function cookies() {
      return {
        get() { return undefined; },
        set() { throw new Error("read-only cookies"); },
      };
    }
  `,
};

function resolveTsFile(basePath) {
  for (const candidate of [
    `${basePath}.ts`,
    `${basePath}.tsx`,
    resolve(basePath, "index.ts"),
    resolve(basePath, "index.tsx"),
  ]) {
    if (existsSync(candidate)) return pathToFileURL(candidate).href;
  }
  return null;
}

registerHooks({
  resolve(specifier, contextObj, nextResolve) {
    if (specifier === "next/headers") return { shortCircuit: true, url: "virtual:next-headers" };
    if (specifier.startsWith("@/")) {
      const resolved = resolveTsFile(resolve(WEB_SRC, specifier.slice(2)));
      if (resolved) return nextResolve(resolved, contextObj);
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z]+$/i.test(specifier) &&
      contextObj.parentURL?.startsWith("file:")
    ) {
      const parentDir = dirname(fileURLToPath(contextObj.parentURL));
      const resolved = resolveTsFile(resolve(parentDir, specifier));
      if (resolved) return nextResolve(resolved, contextObj);
    }
    return nextResolve(specifier, contextObj);
  },
  load(url, contextObj, nextLoad) {
    if (url in VIRTUAL_MODULES) {
      return { shortCircuit: true, format: "module", source: VIRTUAL_MODULES[url] };
    }
    return nextLoad(url, contextObj);
  },
});

const { resolveWebOtelConfig } = await import("./otel-config.ts");
const { register } = await import("../../instrumentation.ts");
const { getActiveOtelTraceContext, isValidTraceparent, resolveTraceContext } = await import(
  "./trace.ts"
);
const { errorResponse, logServer } = await import("./errors.ts");
const { gw, gwRaw } = await import("./gateway.ts");
const { renderPrometheusMetrics, resetMetricsForTest } = await import("./metrics.ts");

test("resolveWebOtelConfig resolves endpoint, TLS mode, and service name without requiring NEXT_RUNTIME", () => {
  assert.equal(resolveWebOtelConfig({}), null);
  assert.equal(resolveWebOtelConfig({ OTEL_EXPORTER_OTLP_ENDPOINT: "   " }), null);

  assert.deepEqual(
    resolveWebOtelConfig({
      OTEL_EXPORTER_OTLP_ENDPOINT: "otel-collector:4317",
      OTEL_EXPORTER_OTLP_INSECURE: "true",
    }),
    {
      enabled: true,
      serviceName: "web",
      endpoint: "http://otel-collector:4317",
      insecure: true,
    }
  );

  assert.deepEqual(
    resolveWebOtelConfig({
      OTEL_SERVICE_NAME: "nexusmart-web-staging",
      OTEL_EXPORTER_OTLP_ENDPOINT: "otel-collector:4317",
      OTEL_EXPORTER_OTLP_INSECURE: "false",
    }),
    {
      enabled: true,
      serviceName: "nexusmart-web-staging",
      endpoint: "https://otel-collector:4317",
      insecure: false,
    }
  );

  assert.deepEqual(
    resolveWebOtelConfig({
      OTEL_EXPORTER_OTLP_ENDPOINT: "https://collector.internal:4317",
    }),
    {
      enabled: true,
      serviceName: "web",
      endpoint: "https://collector.internal:4317",
      insecure: false,
    }
  );

  assert.deepEqual(
    resolveWebOtelConfig({
      OTEL_EXPORTER_OTLP_ENDPOINT: "https://collector.internal:4317",
      OTEL_EXPORTER_OTLP_INSECURE: "true",
    }),
    {
      enabled: true,
      serviceName: "web",
      endpoint: "http://collector.internal:4317",
      insecure: true,
    }
  );
});

test("instrumentation.register() gates on literal NEXT_RUNTIME, stays silent when off, and logs once when registered", async () => {
  const prevRuntime = process.env.NEXT_RUNTIME;
  const prevEndpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
  const prevInsecure = process.env.OTEL_EXPORTER_OTLP_INSECURE;
  const prevServiceName = process.env.OTEL_SERVICE_NAME;
  const prevFlag = globalThis.__NM_WEB_OTEL_REGISTERED__;
  const origInfo = console.info;
  const infoLogs = [];
  console.info = (line) => infoLogs.push(String(line));

  delete process.env.NEXT_RUNTIME;
  delete process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
  delete globalThis.__NM_WEB_OTEL_REGISTERED__;

  try {
    // Missing NEXT_RUNTIME -> silent no-op.
    process.env.OTEL_EXPORTER_OTLP_ENDPOINT = "127.0.0.1:4317";
    await register();
    assert.equal(globalThis.__NM_WEB_OTEL_REGISTERED__, undefined);
    assert.equal(infoLogs.length, 0);

    // Non-nodejs runtime -> silent no-op.
    process.env.NEXT_RUNTIME = "edge";
    await register();
    assert.equal(globalThis.__NM_WEB_OTEL_REGISTERED__, undefined);
    assert.equal(infoLogs.length, 0);

    // Node.js runtime without endpoint -> silent no-op.
    process.env.NEXT_RUNTIME = "nodejs";
    delete process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
    await register();
    assert.equal(globalThis.__NM_WEB_OTEL_REGISTERED__, undefined);
    assert.equal(infoLogs.length, 0);

    // Enabling both NEXT_RUNTIME=nodejs and OTEL_EXPORTER_OTLP_ENDPOINT registers once and logs JSON.
    process.env.OTEL_EXPORTER_OTLP_ENDPOINT = "127.0.0.1:4317";
    process.env.OTEL_EXPORTER_OTLP_INSECURE = "true";
    process.env.OTEL_SERVICE_NAME = "web";
    await register();
    assert.equal(globalThis.__NM_WEB_OTEL_REGISTERED__, true);
    assert.ok(globalThis.__NM_WEB_OTEL_PROVIDER__);
    assert.equal(infoLogs.length, 1);
    assert.deepEqual(JSON.parse(infoLogs[0]), {
      msg: "otel tracing registered",
      service: "web",
      endpoint: "http://127.0.0.1:4317",
    });

    // Idempotent second call must not log again.
    await register();
    assert.equal(infoLogs.length, 1);
  } finally {
    console.info = origInfo;
    if (globalThis.__NM_WEB_OTEL_PROVIDER__) {
      await globalThis.__NM_WEB_OTEL_PROVIDER__.shutdown();
      delete globalThis.__NM_WEB_OTEL_PROVIDER__;
    }
    trace.disable();
    context.disable();
    if (prevRuntime === undefined) delete process.env.NEXT_RUNTIME;
    else process.env.NEXT_RUNTIME = prevRuntime;
    if (prevEndpoint === undefined) delete process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
    else process.env.OTEL_EXPORTER_OTLP_ENDPOINT = prevEndpoint;
    if (prevInsecure === undefined) delete process.env.OTEL_EXPORTER_OTLP_INSECURE;
    else process.env.OTEL_EXPORTER_OTLP_INSECURE = prevInsecure;
    if (prevServiceName === undefined) delete process.env.OTEL_SERVICE_NAME;
    else process.env.OTEL_SERVICE_NAME = prevServiceName;
    if (prevFlag === undefined) delete globalThis.__NM_WEB_OTEL_REGISTERED__;
    else globalThis.__NM_WEB_OTEL_REGISTERED__ = prevFlag;
  }
});

test("traceparent sent to gateway and logServer trace_id follow active OTel span when OTel is enabled, and keep legacy fallback when inactive", async () => {
  const origFetch = globalThis.fetch;
  const origLog = console.log;
  const origErr = console.error;
  const capturedRequests = [];
  const capturedLogs = [];

  globalThis.fetch = async (url, init) => {
    capturedRequests.push({ url: String(url), headers: init?.headers ?? {} });
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  console.log = (line) => capturedLogs.push(line);
  console.error = (line) => capturedLogs.push(line);

  // 1. Without any active OTel span -> legacy behavior preserved (incoming header or generated).
  const legacyIncoming = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";
  mockIncomingHeaders = new Headers({ traceparent: legacyIncoming, tracestate: "nm=1" });
  globalThis.__NM_TEST_HEADERS__ = mockIncomingHeaders;

  try {
    assert.equal(getActiveOtelTraceContext(), null);
    const resolvedLegacy = resolveTraceContext(mockIncomingHeaders);
    assert.equal(resolvedLegacy.traceparent, legacyIncoming);
    assert.equal(resolvedLegacy.traceId, "4bf92f3577b34da6a3ce929d0e0e4736");

    await gw("/api/v1/products/550e8400-e29b-41d4-a716-446655440000", { auth: "none" });
    assert.equal(capturedRequests.length, 1);
    assert.equal(capturedRequests[0].headers.traceparent, legacyIncoming);

    // Without incoming header or active OTel span -> generates fresh valid W3C traceparent.
    globalThis.__NM_TEST_HEADERS__ = new Headers();
    await gw("/api/v1/categories", { auth: "none" });
    assert.equal(capturedRequests.length, 2);
    assert.equal(isValidTraceparent(capturedRequests[1].headers.traceparent), true);

    // 2. With active OTel TracerProvider & active BFF span -> child client span + matching traceparent & JSON logs.
    const contextManager = new AsyncLocalStorageContextManager();
    contextManager.enable();
    context.setGlobalContextManager(contextManager);
    const exporter = new InMemorySpanExporter();
    const provider = new TracerProvider({
      spanProcessors: [new SimpleSpanProcessor({ exporter })],
    });
    trace.setGlobalTracerProvider(provider);

    try {
      const tracer = trace.getTracer("next.js");
      let parentTraceId = "";
      let parentSpanId = "";

      await tracer.startActiveSpan("GET /api/products", async (parentSpan) => {
        try {
          parentTraceId = parentSpan.spanContext().traceId;
          parentSpanId = parentSpan.spanContext().spanId;

          // Active OTel span overrides stale/unrelated incoming header.
          const ctx = resolveTraceContext(new Headers({ traceparent: legacyIncoming }));
          assert.equal(ctx.traceId, parentTraceId);
          assert.equal(ctx.traceparent, `00-${parentTraceId}-${parentSpanId}-01`);

          globalThis.__NM_TEST_HEADERS__ = new Headers({ traceparent: legacyIncoming });
          await gw("/api/v1/products/550e8400-e29b-41d4-a716-446655440000", { auth: "none" });

          // JSON logs without explicit trace_id inherit active span trace_id.
          capturedLogs.length = 0;
          logServer("warn", "otel_log_check", {});
          errorResponse(new Error("boom"));
        } finally {
          parentSpan.end();
        }
      });

      const finished = exporter.getFinishedSpans();
      const gwSpan = finished.find((s) => s.name === "gateway GET /api/v1/products/:id");
      assert.ok(gwSpan, `expected child gateway client span, got ${finished.map((s) => s.name)}`);
      assert.equal(gwSpan.kind, SpanKind.CLIENT);
      assert.equal(gwSpan.spanContext().traceId, parentTraceId);
      assert.equal(gwSpan.parentSpanContext?.spanId, parentSpanId);
      assert.equal(gwSpan.attributes["http.response.status_code"], 200);

      // Outgoing fetch header to gateway must carry the child CLIENT span as parent for gateway.
      const sentTraceparent = capturedRequests[2].headers.traceparent;
      assert.equal(sentTraceparent, `00-${parentTraceId}-${gwSpan.spanContext().spanId}-01`);

      // JSON logs emitted during the span must match Tempo trace_id.
      assert.equal(capturedLogs.length, 2);
      for (const rawLine of capturedLogs) {
        const parsed = JSON.parse(rawLine);
        assert.equal(parsed.trace_id, parentTraceId);
      }
    } finally {
      trace.disable();
      context.disable();
      contextManager.disable();
      await provider.shutdown();
    }
  } finally {
    globalThis.fetch = origFetch;
    console.log = origLog;
    console.error = origErr;
    delete globalThis.__NM_TEST_HEADERS__;
  }
});

test("gwRaw records Prometheus metrics and ends OTel client span upon receiving headers (before SSE stream closes)", async () => {
  resetMetricsForTest();
  const origFetch = globalThis.fetch;
  globalThis.__NM_TEST_HEADERS__ = new Headers();

  const contextManager = new AsyncLocalStorageContextManager();
  contextManager.enable();
  context.setGlobalContextManager(contextManager);
  const exporter = new InMemorySpanExporter();
  const provider = new TracerProvider({
    spanProcessors: [new SimpleSpanProcessor({ exporter })],
  });
  trace.setGlobalTracerProvider(provider);

  let streamController;
  let callIndex = 0;
  const capturedTraceparents = [];

  globalThis.fetch = async (_url, init) => {
    callIndex += 1;
    capturedTraceparents.push(init?.headers?.traceparent ?? "");
    if (callIndex === 1) {
      // Long-lived SSE stream that stays open after headers arrive.
      const body = new ReadableStream({
        start(controller) {
          streamController = controller;
          controller.enqueue(new TextEncoder().encode("event: ping\ndata: ok\n\n"));
        },
      });
      return new Response(body, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      });
    }
    if (callIndex === 2) {
      return new Response(JSON.stringify({ error: { code: "UNAVAILABLE", message: "down" } }), {
        status: 503,
        headers: { "Content-Type": "application/json" },
      });
    }
    throw new TypeError("socket hang up");
  };

  try {
    const tracer = trace.getTracer("next.js");
    await tracer.startActiveSpan("POST /api/assistant/chat", async (parentSpan) => {
      try {
        const sseRes = await gwRaw("/api/v1/assistant/chat", {
          method: "POST",
          auth: "none",
          body: { message: "Chào" },
        });
        assert.equal(sseRes.status, 200);

        // BEFORE streamController.close(): both metric AND OTel client span must already be recorded!
        const metricsWhileOpen = renderPrometheusMetrics();
        assert.match(
          metricsWhileOpen,
          /http_requests_total\{service="web",method="POST",route="\/api\/v1\/assistant\/chat",status="2xx"\} 1/
        );
        assert.match(
          metricsWhileOpen,
          /http_request_duration_seconds_count\{service="web",method="POST",route="\/api\/v1\/assistant\/chat"\} 1/
        );

        const sseSpan = exporter
          .getFinishedSpans()
          .find((s) => s.name === "gateway POST /api/v1/assistant/chat");
        assert.ok(sseSpan, "gwRaw OTel client span must end on headers, not wait for SSE stream end");
        assert.equal(
          capturedTraceparents[0],
          `00-${parentSpan.spanContext().traceId}-${sseSpan.spanContext().spanId}-01`
        );

        streamController?.close();

        // 503 upstream error -> recorded as 5xx + ERROR span status
        await assert.rejects(
          () => gwRaw("/api/v1/shipping/labels/SHP-12345", { method: "GET", auth: "none" }),
          (err) => err?.kind === "unavailable"
        );
        const errSpan = exporter
          .getFinishedSpans()
          .find((s) => s.name === "gateway GET /api/v1/shipping/labels/:id");
        assert.ok(errSpan);
        assert.equal(errSpan.status.code, SpanStatusCode.ERROR);

        // Network failure -> recorded as status="error"
        await assert.rejects(
          () => gwRaw("/api/v1/orders/550e8400-e29b-41d4-a716-446655440000/events", { auth: "none" }),
          (err) => err?.kind === "unavailable"
        );

        const finalMetrics = renderPrometheusMetrics();
        assert.match(
          finalMetrics,
          /http_requests_total\{service="web",method="GET",route="\/api\/v1\/shipping\/labels\/:id",status="5xx"\} 1/
        );
        assert.match(
          finalMetrics,
          /http_requests_total\{service="web",method="GET",route="\/api\/v1\/orders\/:id\/events",status="error"\} 1/
        );
      } finally {
        parentSpan.end();
      }
    });
  } finally {
    globalThis.fetch = origFetch;
    delete globalThis.__NM_TEST_HEADERS__;
    trace.disable();
    context.disable();
    contextManager.disable();
    await provider.shutdown();
  }
});
