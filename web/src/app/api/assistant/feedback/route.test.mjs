// Route & payload builder tests for POST /api/assistant/feedback (Item 27 / UC-AI13).
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/assistant/feedback/route.test.mjs
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const WEB_SRC = resolve(__dirname, "../../../..");

const cookieJar = new Map();
const mockState = {
  headers: new Headers(),
  cookieJar,
};
globalThis.__NM_ASSISTANT_FEEDBACK_ROUTE_TEST__ = mockState;

const VIRTUAL_MODULES = {
  "virtual:react": `
    export function cache(fn) { return fn; }
    export default { cache };
  `,
  "virtual:next-headers": `
    export async function headers() {
      return globalThis.__NM_ASSISTANT_FEEDBACK_ROUTE_TEST__.headers;
    }
    export async function cookies() {
      const jar = globalThis.__NM_ASSISTANT_FEEDBACK_ROUTE_TEST__.cookieJar;
      return {
        get(name) {
          const val = jar.get(name);
          return val !== undefined ? { value: val } : undefined;
        },
        set(name, value, opts = {}) {
          if (opts?.maxAge === 0 || value === "") {
            jar.delete(name);
          } else {
            jar.set(name, String(value));
          }
        },
      };
    }
  `,
  "virtual:next-navigation": `
    export function notFound() { throw new Error("NEXT_NOT_FOUND"); }
    export function redirect(url) { throw new Error("NEXT_REDIRECT:" + url); }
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
    if (specifier === "react") return { shortCircuit: true, url: "virtual:react" };
    if (specifier === "next/headers") return { shortCircuit: true, url: "virtual:next-headers" };
    if (specifier === "next/navigation")
      return { shortCircuit: true, url: "virtual:next-navigation" };
    if (specifier.startsWith("@/")) {
      const resolved = resolveTsFile(resolve(WEB_SRC, specifier.slice(2)));
      if (resolved) return { shortCircuit: true, url: resolved };
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      context.parentURL?.startsWith("file://")
    ) {
      const base = resolve(dirname(fileURLToPath(context.parentURL)), specifier);
      if (!existsSync(base)) {
        const resolved = resolveTsFile(base);
        if (resolved) return { shortCircuit: true, url: resolved };
      }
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

const { POST } = await import(pathToFileURL(resolve(__dirname, "route.ts")).href);
const { buildBuyerAssistantFeedbackPayload } = await import(
  pathToFileURL(resolve(WEB_SRC, "features/assistant/buyerChatRequest.ts")).href
);

const SITE_HOST = "gom-men-lam.nexusmart.localhost";

function makeFakeJwt() {
  const h = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const p = Buffer.from(
    JSON.stringify({ sub: "buyer-1", role: "buyer", exp: Math.floor(Date.now() / 1000) + 3600 })
  ).toString("base64url");
  return `${h}.${p}.sig`;
}

function makeReq(body, { withSession = true } = {}) {
  mockState.cookieJar.clear();
  if (withSession) mockState.cookieJar.set("nm_at", makeFakeJwt());
  const reqHeaders = new Headers({
    host: SITE_HOST,
    origin: `http://${SITE_HOST}`,
    "content-type": "application/json",
  });
  mockState.headers = reqHeaders;
  return new Request(`http://${SITE_HOST}/api/assistant/feedback`, {
    method: "POST",
    headers: reqHeaders,
    body: JSON.stringify(body),
  });
}

function installFetchMock(onFeedbackCall) {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.includes("/api/v1/sites/by-host")) {
      return new Response(
        JSON.stringify({
          site: { id: "site-gom", shop_id: "shop-gom", status: "PUBLISHED" },
          shop: { status: "ACTIVE" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.includes("/api/v1/assistant/feedback")) {
      return onFeedbackCall(JSON.parse(String(init?.body ?? "{}")), init);
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };
  return () => {
    globalThis.fetch = origFetch;
  };
}

test("POST /api/assistant/feedback forwards validated payload and returns Vietnamese errors on 401/400/429", async () => {
  const calls = [];
  let nextStatus = 200;
  const restore = installFetchMock((body) => {
    calls.push(body);
    if (nextStatus === 429) {
      return new Response(
        JSON.stringify({ error: { code: "RATE_LIMITED", message: "too many requests" } }),
        { status: 429, headers: { "Content-Type": "application/json" } }
      );
    }
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });

  try {
    // 1. Valid payload forwarded with trimmed IDs
    const okRes = await POST(
      makeReq({ conversation_id: " conv-1 ", message_id: " msg-1 ", helpful: true })
    );
    assert.equal(okRes.status, 200);
    assert.deepEqual(await okRes.json(), { ok: true });
    assert.deepEqual(calls[0], {
      conversation_id: "conv-1",
      message_id: "msg-1",
      helpful: true,
      comment: "",
    });

    // 2. Missing session => 401 with Vietnamese message
    const unauthRes = await POST(
      makeReq(
        { conversation_id: "conv-1", message_id: "msg-1", helpful: false },
        { withSession: false }
      )
    );
    assert.equal(unauthRes.status, 401);
    const unauthBody = await unauthRes.json();
    assert.match(unauthBody.error.message, /đăng nhập/i);

    // 3. Invalid payload => 400 with Vietnamese message, never hits gateway
    const badRes = await POST(
      makeReq({ conversation_id: "", message_id: "msg-1", helpful: "yes" })
    );
    assert.equal(badRes.status, 400);
    const badBody = await badRes.json();
    assert.equal(typeof badBody.error.message, "string");
    assert.equal(calls.length, 1);

    // 4. Upstream 429 => Vietnamese rate-limit copy
    nextStatus = 429;
    const rlRes = await POST(
      makeReq({ conversation_id: "conv-1", message_id: "msg-2", helpful: false })
    );
    assert.equal(rlRes.status, 429);
    const rlBody = await rlRes.json();
    assert.match(rlBody.error.message, /quá nhanh|thử lại/i);
  } finally {
    restore();
  }
});

test("buildBuyerAssistantFeedbackPayload builds trimmed feedback body and rejects missing/control IDs", () => {
  assert.deepEqual(
    buildBuyerAssistantFeedbackPayload({
      conversationId: "  conv-99 ",
      messageId: " msg-42 ",
      choice: "helpful",
    }),
    { conversation_id: "conv-99", message_id: "msg-42", helpful: true }
  );
  assert.deepEqual(
    buildBuyerAssistantFeedbackPayload({
      conversationId: "conv-99",
      messageId: "msg-42",
      choice: "unhelpful",
    }),
    { conversation_id: "conv-99", message_id: "msg-42", helpful: false }
  );
  assert.equal(
    buildBuyerAssistantFeedbackPayload({
      conversationId: "",
      messageId: "msg-42",
      choice: "helpful",
    }),
    null
  );
  assert.equal(
    buildBuyerAssistantFeedbackPayload({
      conversationId: "conv-99",
      messageId: "msg\n42",
      choice: "helpful",
    }),
    null
  );
});
