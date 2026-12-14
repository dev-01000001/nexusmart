// Next.js 15 server instrumentation hook (UC-OPS01).
// Registers OpenTelemetry OTLP gRPC tracing strictly in the Node.js runtime when
// OTEL_EXPORTER_OTLP_ENDPOINT is configured; otherwise exits cleanly as a no-op.
import { resolveWebOtelConfig } from "@/lib/server/otel-config";

declare global {
  var __NM_WEB_OTEL_REGISTERED__: boolean | undefined;
  var __NM_WEB_OTEL_PROVIDER__: { shutdown(): Promise<void> } | undefined;
}

export async function register(): Promise<void> {
  // Literal `=== "nodejs"` block required: webpack DefinePlugin replaces the literal expression
  // at build time and prunes the unreachable branch in Edge builds (including `next dev`),
  // whereas an early `!== "nodejs"` return still parses trailing dynamic gRPC imports and fails
  // with `Can't resolve 'fs'` in Edge mode.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const cfg = resolveWebOtelConfig(process.env);
    if (!cfg || globalThis.__NM_WEB_OTEL_REGISTERED__) {
      return;
    }

    // Dynamic imports keep OTel SDK and gRPC strictly server-side (never bundled for the browser).
    const [
      { context, propagation, trace },
      { AsyncLocalStorageContextManager },
      { CompositePropagator, W3CBaggagePropagator, W3CTraceContextPropagator },
      { OTLPTraceExporter },
      { resourceFromAttributes },
      { BatchSpanProcessor, TracerProvider },
    ] = await Promise.all([
      import("@opentelemetry/api"),
      import("@opentelemetry/context-async-hooks"),
      import("@opentelemetry/core"),
      import("@opentelemetry/exporter-trace-otlp-grpc"),
      import("@opentelemetry/resources"),
      import("@opentelemetry/sdk-trace"),
    ]);

    const contextManager = new AsyncLocalStorageContextManager();
    contextManager.enable();
    context.setGlobalContextManager(contextManager);

    propagation.setGlobalPropagator(
      new CompositePropagator({
        propagators: [new W3CTraceContextPropagator(), new W3CBaggagePropagator()],
      })
    );

    const exporter = new OTLPTraceExporter({
      url: cfg.endpoint,
      timeoutMillis: 3000,
    });

    const provider = new TracerProvider({
      resource: resourceFromAttributes({
        "service.name": cfg.serviceName,
      }),
      spanProcessors: [
        new BatchSpanProcessor({
          exporter,
          scheduledDelayMillis: 2000,
          exportTimeoutMillis: 3000,
        }),
      ],
    });

    trace.setGlobalTracerProvider(provider);
    globalThis.__NM_WEB_OTEL_REGISTERED__ = true;
    globalThis.__NM_WEB_OTEL_PROVIDER__ = provider;

    console.info(
      JSON.stringify({
        msg: "otel tracing registered",
        service: cfg.serviceName,
        endpoint: cfg.endpoint,
      })
    );

    const shutdown = () => {
      void provider.shutdown().catch(() => {});
    };
    process.once("SIGTERM", shutdown);
    process.once("SIGINT", shutdown);
  }
}
