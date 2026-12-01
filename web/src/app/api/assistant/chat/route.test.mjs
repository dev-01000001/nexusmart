// Route & payload unit tests for POST /api/assistant/chat (Item 22).
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/assistant/chat/route.test.mjs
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
globalThis.__NM_ASSISTANT_CHAT_ROUTE_TEST__ = mockState;

const VIRTUAL_MODULES = {
  "virtual:react": `
    export function cache(fn) { return fn; }
    export default { cache };
  `,
  "virtual:next-headers": `
    export async function headers() {
      return globalThis.__NM_ASSISTANT_CHAT_ROUTE_TEST__.headers;
    }
    export async function cookies() {
      const jar = globalThis.__NM_ASSISTANT_CHAT_ROUTE_TEST__.cookieJar;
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
    if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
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

const { POST } = await import("./route.ts");
const { buildBuyerAssistantChatPayload, isAffirmativeCartConfirmation, parseAssistantChatRequest } =
  await import("../../../../features/assistant/buyerChatRequest.ts");

function makeSiteChatReq(body, host = "gom-men-lam.nexusmart.localhost") {
  const origin = `http://${host}`;
  mockState.headers = new Headers({
    host,
    origin,
    "x-site-host": host,
    "x-site-id": "site-gom-1",
    "x-site-shop-id": "shop-gom-1",
  });
  return new Request(`${origin}/api/assistant/chat`, {
    method: "POST",
    headers: {
      host,
      origin,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

test("POST /api/assistant/chat forwards confirmed & conversation_id and enforces Host shop_id", async () => {
  const origFetch = globalThis.fetch;
  cookieJar.clear();
  cookieJar.set("nm_at", "buyer-jwt");

  let capturedBody = null;
  globalThis.fetch = async (url, init) => {
    const pathname = new URL(String(url)).pathname;
    if (pathname === "/api/v1/sites/by-host") {
      return new Response(
        JSON.stringify({
          site: { id: "site-gom-1", shop_id: "shop-gom-1", status: "PUBLISHED" },
          shop: { status: "ACTIVE" },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    if (pathname === "/api/v1/assistant/chat") {
      capturedBody = JSON.parse(String(init?.body ?? "{}"));
      return new Response('event: done\ndata: {"conversation_id":"conv-123"}\n\n', {
        status: 200,
        headers: { "content-type": "text/event-stream; charset=utf-8" },
      });
    }
    throw new Error(`Unexpected upstream URL: ${url}`);
  };

  try {
    const res = await POST(
      makeSiteChatReq({
        messages: [{ role: "user", content: "Đồng ý thêm vào giỏ" }],
        confirmed: true,
        conversation_id: "  conv-123  ",
        shop_id: "evil-foreign-shop",
      })
    );
    assert.equal(res.status, 200);
    assert.deepEqual(capturedBody, {
      messages: [{ role: "user", content: "Đồng ý thêm vào giỏ" }],
      shop_id: "shop-gom-1",
      confirmed: true,
      conversation_id: "conv-123",
    });
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("POST /api/assistant/chat rejects invalid confirmed type and overlong/invalid conversation_id", async () => {
  const origFetch = globalThis.fetch;
  let chatCalled = false;
  globalThis.fetch = async (url) => {
    const pathname = new URL(String(url)).pathname;
    if (pathname === "/api/v1/sites/by-host") {
      return new Response(
        JSON.stringify({
          site: { id: "site-gom-1", shop_id: "shop-gom-1", status: "PUBLISHED" },
          shop: { status: "ACTIVE" },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    chatCalled = true;
    return new Response("", { status: 200 });
  };

  try {
    const badConfirmed = await POST(
      makeSiteChatReq({
        messages: [{ role: "user", content: "Xin chào" }],
        confirmed: "true",
      })
    );
    assert.equal(badConfirmed.status, 400);

    const badConvLen = await POST(
      makeSiteChatReq({
        messages: [{ role: "user", content: "Xin chào" }],
        conversation_id: "a".repeat(121),
      })
    );
    assert.equal(badConvLen.status, 400);

    const badConvType = await POST(
      makeSiteChatReq({
        messages: [{ role: "user", content: "Xin chào" }],
        conversation_id: 12345,
      })
    );
    assert.equal(badConvType.status, 400);

    const badConvCtrl = await POST(
      makeSiteChatReq({
        messages: [{ role: "user", content: "Xin chào" }],
        conversation_id: "conv\ninjection",
      })
    );
    assert.equal(badConvCtrl.status, 400);

    assert.equal(chatCalled, false);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("buildBuyerAssistantChatPayload sends conversation_id across turns and sets confirmed on affirmative pending-cart reply", () => {
  const pendingMsg = [
    {
      role: "assistant",
      pendingCartActions: [
        { id: "a1", skuId: "sku-1", productName: "Ấm", quantity: 1, status: "pending" },
      ],
    },
  ];

  // Affirmative Vietnamese text reply with pending cart card -> confirmed: true + conversation_id
  assert.deepEqual(
    buildBuyerAssistantChatPayload({
      messages: [{ role: "user", content: "Đồng ý" }],
      conversationId: "conv-99",
      latestUserText: "Đồng ý",
      existingMessages: pendingMsg,
    }),
    {
      messages: [{ role: "user", content: "Đồng ý" }],
      conversation_id: "conv-99",
      confirmed: true,
    }
  );

  // Negation must NOT confirm
  assert.deepEqual(
    buildBuyerAssistantChatPayload({
      messages: [{ role: "user", content: "Không đồng ý, đổi màu khác" }],
      conversationId: "conv-99",
      latestUserText: "Không đồng ý, đổi màu khác",
      existingMessages: pendingMsg,
    }),
    {
      messages: [{ role: "user", content: "Không đồng ý, đổi màu khác" }],
      conversation_id: "conv-99",
    }
  );

  // Affirmative reply without pending cart card must NOT set confirmed
  assert.deepEqual(
    buildBuyerAssistantChatPayload({
      messages: [{ role: "user", content: "Ok cảm ơn" }],
      conversationId: "conv-99",
      latestUserText: "Ok cảm ơn",
      existingMessages: [{ role: "assistant" }],
    }),
    {
      messages: [{ role: "user", content: "Ok cảm ơn" }],
      conversation_id: "conv-99",
    }
  );

  // Explicit confirmed flag always sets confirmed: true
  assert.equal(
    parseAssistantChatRequest({
      messages: [{ role: "user", content: "ok" }],
      conversation_id: "conv-ok",
      confirmed: false,
    }).ok,
    true
  );

  // Item 35 (review run2 #5): long sentences, questions, and new product requests starting with
  // Có / Dạ / Vâng / Được / Thêm giúp MUST NOT auto-confirm a pending cart action.
  const mustNotConfirm = [
    "Dạ shop ơi thêm giúp mình 2 bình hoa gốm xanh vào giỏ",
    "Có sản phẩm nào rẻ hơn tầm 150k hả shop?",
    "Vâng, nhưng mình muốn hỏi màu khác còn không?",
    "Được rồi, cho mình xem thêm áo khoác",
    "Thêm giúp mình bình gốm màu trắng nhé",
    "Có màu đỏ không",
    "Đồng ý?",
    "OK?",
    "Ok xem thêm áo polo đi",
  ];
  for (const text of mustNotConfirm) {
    assert.equal(isAffirmativeCartConfirmation(text), false, `expected NOT to confirm: "${text}"`);
    const payload = buildBuyerAssistantChatPayload({
      messages: [{ role: "user", content: text }],
      conversationId: "conv-99",
      latestUserText: text,
      existingMessages: pendingMsg,
    });
    assert.equal(
      payload.confirmed,
      undefined,
      `expected payload.confirmed undefined for "${text}"`
    );
  }

  // Short closed confirmations MUST still confirm cleanly
  for (const text of [
    "Có",
    "Đồng ý!",
    "OK",
    "Oke",
    "Xác nhận",
    "Thêm đi",
    "Thêm luôn",
    "Thêm vào giỏ",
    "Vâng.",
    "Dạ",
    "Dạ đồng ý",
    "Được",
    "Chốt",
    "Yes",
    "Confirm",
  ]) {
    assert.equal(
      isAffirmativeCartConfirmation(text),
      true,
      `expected short confirmation to match: "${text}"`
    );
  }
});
