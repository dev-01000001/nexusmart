// Route & receipt formatting tests for POST /api/assistant/handoff (Item 31 / UC-AI12).
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/assistant/handoff/route.test.mjs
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
globalThis.__NM_ASSISTANT_HANDOFF_ROUTE_TEST__ = mockState;

const VIRTUAL_MODULES = {
  "virtual:react": `
    export function cache(fn) { return fn; }
    export default { cache };
  `,
  "virtual:next-headers": `
    export async function headers() {
      return globalThis.__NM_ASSISTANT_HANDOFF_ROUTE_TEST__.headers;
    }
    export async function cookies() {
      const jar = globalThis.__NM_ASSISTANT_HANDOFF_ROUTE_TEST__.cookieJar;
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
const { formatBuyerHandoffReceipt, formatHandoffTicketCode } = await import(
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
  return new Request(`http://${SITE_HOST}/api/assistant/handoff`, {
    method: "POST",
    headers: reqHeaders,
    body: JSON.stringify(body),
  });
}

test("POST /api/assistant/handoff locks shop_id from Host and returns ticket + business-hours metadata", async () => {
  const origFetch = globalThis.fetch;
  let captured = null;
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
    if (url.includes("/api/v1/assistant/handoff")) {
      captured = JSON.parse(String(init?.body ?? "{}"));
      return new Response(
        JSON.stringify({
          ticket_id: "123e4567-e89b-12d3-a456-4266141740ab",
          conversation_id: "chat-conv-1",
          summary: "Khách hỏi đổi kích thước bình gốm.",
          status: "open",
          within_business_hours: true,
          estimated_response: "Trong khoảng 5–15 phút (giờ hỗ trợ 08:00–22:00)",
        }),
        { status: 201, headers: { "Content-Type": "application/json" } }
      );
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  try {
    const res = await POST(
      makeReq({
        shop_id: "evil-other-shop",
        conversation_id: "ai-conv-7",
        messages: [{ role: "user", content: "Tôi muốn đổi kích thước sản phẩm" }],
        reason: "Cần nhân viên tư vấn đổi hàng",
      })
    );
    assert.equal(res.status, 200);
    assert.equal(captured.shop_id, "shop-gom");
    assert.equal(captured.conversation_id, "ai-conv-7");

    const data = await res.json();
    assert.equal(data.ticket_id, "123e4567-e89b-12d3-a456-4266141740ab");
    assert.equal(data.within_business_hours, true);
    assert.match(data.estimated_response, /5–15 phút/);

    const unauth = await POST(makeReq({ reason: "Hỗ trợ" }, { withSession: false }));
    assert.equal(unauth.status, 401);
    const unauthBody = await unauth.json();
    assert.match(unauthBody.error.message, /đăng nhập/i);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("formatBuyerHandoffReceipt masks raw UUID ticket_id and surfaces offline-hours guidance", () => {
  const uuidTicket = "123e4567-e89b-12d3-a456-4266141740ab";
  assert.equal(formatHandoffTicketCode(uuidTicket), "#HT-141740AB");
  assert.equal(formatHandoffTicketCode("TK-9081"), "#TK-9081");
  assert.equal(formatHandoffTicketCode(""), "");

  const online = formatBuyerHandoffReceipt({
    ticket_id: uuidTicket,
    conversation_id: "chat-1",
    summary: "Cần tư vấn vận chuyển.",
    status: "open",
    within_business_hours: true,
    estimated_response: "Trong khoảng 5–15 phút (giờ hỗ trợ 08:00–22:00)",
  });
  assert.equal(online.isOfflineQueue, false);
  assert.equal(online.ticketCode, "#HT-141740AB");
  assert.equal(online.ticketCode.includes(uuidTicket), false);
  assert.match(online.title, /kết nối nhân viên/i);

  const offline = formatBuyerHandoffReceipt({
    ticket_id: uuidTicket,
    summary: "Hỏi đổi hàng buổi tối.",
    status: "queued_offline",
    within_business_hours: false,
    estimated_response:
      "Ngoài giờ làm việc (08:00–22:00). Nhân viên sẽ phản hồi từ 08:00 sáng hôm sau.",
  });
  assert.equal(offline.isOfflineQueue, true);
  assert.match(offline.title, /ngoài giờ/i);
  assert.match(offline.estimatedResponse, /08:00/);
});
