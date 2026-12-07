// Run: node --test src/app/api/auth/register/route.test.mjs
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const WEB_SRC = resolve(__dirname, "../../../..");

const mockState = {
  headers: new Headers(),
};
globalThis.__NM_REGISTER_TEST__ = mockState;

const VIRTUAL_MODULES = {
  "virtual:next-headers": `
    export async function headers() {
      return globalThis.__NM_REGISTER_TEST__.headers;
    }
    export async function cookies() {
      return {
        get() {
          return undefined;
        },
        set() {},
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
  resolve(specifier, context, nextResolve) {
    if (specifier === "next/headers") return { shortCircuit: true, url: "virtual:next-headers" };
    if (specifier.startsWith("@/")) {
      const resolved = resolveTsFile(resolve(WEB_SRC, specifier.slice(2)));
      if (resolved) return nextResolve(resolved, context);
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
      const parentDir = dirname(fileURLToPath(context.parentURL));
      const resolved = resolveTsFile(resolve(parentDir, specifier));
      if (resolved) return nextResolve(resolved, context);
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url in VIRTUAL_MODULES) {
      return { shortCircuit: true, format: "module", source: VIRTUAL_MODULES[url] };
    }
    return nextLoad(url, context);
  },
});

const { POST } = await import("./route.ts");

function makeReq(body, extraHeaders = {}) {
  return new Request("http://nexusmart.localhost:3300/api/auth/register", {
    method: "POST",
    headers: {
      host: "nexusmart.localhost:3300",
      origin: "http://nexusmart.localhost:3300",
      "sec-fetch-site": "same-origin",
      "content-type": "application/json",
      ...extraHeaders,
    },
    body: JSON.stringify(body),
  });
}

test("POST /api/auth/register returns 201 and forwards canonical payload to gateway", async () => {
  const prevFetch = globalThis.fetch;
  let capturedUrl = "";
  let capturedBody = null;
  globalThis.fetch = async (url, init) => {
    capturedUrl = String(url);
    capturedBody = JSON.parse(String(init?.body ?? "{}"));
    return new Response(
      JSON.stringify({
        user_id: "usr-100",
        email: "seller@example.com",
        status: "PENDING_VERIFICATION",
      }),
      { status: 201, headers: { "Content-Type": "application/json" } }
    );
  };
  try {
    const res = await POST(
      makeReq({
        fullName: "  Nguyen Van Ban  ",
        email: " seller@example.com ",
        phone: "0901234567",
        password: "StrongPassword123!",
      })
    );
    assert.equal(res.status, 201);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.ok(capturedUrl.endsWith("/api/v1/auth/register"));
    assert.deepEqual(capturedBody, {
      full_name: "Nguyen Van Ban",
      email: "seller@example.com",
      phone: "0901234567",
      password: "StrongPassword123!",
    });
    const data = await res.json();
    assert.deepEqual(data, {
      userId: "usr-100",
      email: "seller@example.com",
      status: "PENDING_VERIFICATION",
    });
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test("POST /api/auth/register rejects missing required fields without calling gateway", async () => {
  const prevFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return new Response("{}", { status: 200 });
  };
  try {
    const res = await POST(makeReq({ fullName: "Only Name", email: "", password: "" }));
    assert.equal(res.status, 400);
    assert.equal(calls, 0);
    const data = await res.json();
    assert.equal(data.error.code, "INVALID_ARGUMENT");
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test("POST /api/auth/register maps 409 ALREADY_EXISTS to friendly Vietnamese message", async () => {
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        error: {
          code: "ALREADY_EXISTS",
          message: "email is already registered",
          trace_id: "4bf92f3577b34da6a3ce929d0e0e4736",
        },
      }),
      { status: 409, headers: { "Content-Type": "application/json" } }
    );
  try {
    const res = await POST(
      makeReq({
        fullName: "Nguyen Van A",
        email: "dup@example.com",
        password: "StrongPassword123!",
      })
    );
    assert.equal(res.status, 409);
    const data = await res.json();
    assert.equal(data.error.code, "ALREADY_EXISTS");
    assert.match(data.error.message, /email/i);
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test("POST /api/auth/register returns safe 503 and logs server diagnostics on gateway 500 or timeout", async () => {
  const prevFetch = globalThis.fetch;
  const prevLog = console.log;
  const logs = [];
  console.log = (line) => logs.push(String(line));

  try {
    // 1) Upstream 500 INTERNAL_ERROR (e.g. NATS/Redis failure in user-service)
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          error: {
            code: "INTERNAL_ERROR",
            message: "failed to emit registration event: nats no stream response",
            trace_id: "11112222333344445555666677778888",
          },
        }),
        { status: 500, headers: { "Content-Type": "application/json" } }
      );

    const res500 = await POST(
      makeReq({
        fullName: "Nguyen Van A",
        email: "buyer500@example.com",
        password: "StrongPassword123!",
      })
    );
    assert.equal(res500.status, 503);
    const body500 = await res500.json();
    assert.deepEqual(body500, {
      error: {
        code: "UNAVAILABLE",
        message: "Hệ thống đang bận. Vui lòng thử lại sau.",
      },
    });
    const parsed500 = JSON.parse(logs.at(-1));
    assert.equal(parsed500.msg, "bff_gateway_unavailable");
    assert.equal(parsed500.method, "POST");
    assert.equal(parsed500.path, "/api/v1/auth/register");
    assert.equal(parsed500.upstream_status, 500);
    assert.equal(parsed500.reason, "http_5xx");
    assert.equal(parsed500.trace_id, "11112222333344445555666677778888");
    assert.equal(logs.at(-1).includes("StrongPassword123!"), false);
    assert.equal(logs.at(-1).includes("buyer500@example.com"), false);

    // 2) Upstream timeout (AbortSignal.timeout -> TimeoutError)
    globalThis.fetch = async () => {
      const err = new Error("The operation was aborted due to timeout");
      err.name = "TimeoutError";
      throw err;
    };

    const resTimeout = await POST(
      makeReq({
        fullName: "Nguyen Van A",
        email: "timeout@example.com",
        password: "StrongPassword123!",
      })
    );
    assert.equal(resTimeout.status, 503);
    const parsedTimeout = JSON.parse(logs.at(-1));
    assert.equal(parsedTimeout.msg, "bff_gateway_unavailable");
    assert.equal(parsedTimeout.method, "POST");
    assert.equal(parsedTimeout.path, "/api/v1/auth/register");
    assert.equal(parsedTimeout.reason, "timeout");
  } finally {
    globalThis.fetch = prevFetch;
    console.log = prevLog;
  }
});
