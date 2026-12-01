// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/admin/shops/route.test.mjs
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
  accessToken: "admin-token",
  role: "admin",
  headers: new Headers(),
};
globalThis.__NM_ADMIN_SHOPS_ROUTE_TEST__ = mockState;

const VIRTUAL_MODULES = {
  "virtual:react": `
    export function cache(fn) { return fn; }
    export default { cache };
  `,
  "virtual:next-headers": `
    export async function headers() {
      return globalThis.__NM_ADMIN_SHOPS_ROUTE_TEST__.headers;
    }
    export async function cookies() {
      return {
        get(name) {
          const tok = globalThis.__NM_ADMIN_SHOPS_ROUTE_TEST__.accessToken;
          if (!tok) return undefined;
          if (name === "nm_at" || name === "__Host-nm_at") return { value: tok };
          return undefined;
        },
        set() { throw new Error("read-only cookies"); },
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

const { GET } = await import("./route.ts");

function jsonRes(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeNextRequest(rawUrl) {
  const req = new Request(rawUrl);
  Object.defineProperty(req, "nextUrl", { value: new URL(rawUrl) });
  return req;
}

function installMockFetch(handler) {
  const calls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (rawUrl, init) => {
    const url = new URL(String(rawUrl));
    calls.push({
      method: init?.method ?? "GET",
      pathname: url.pathname,
      params: Object.fromEntries(url.searchParams.entries()),
    });
    if (url.pathname === "/api/v1/users/me") {
      return jsonRes({
        user: { id: "admin-1", role: mockState.role, status: "ACTIVE" },
      });
    }
    return handler(url);
  };
  return {
    calls,
    restore() {
      globalThis.fetch = origFetch;
    },
  };
}

test("GET /api/admin/shops trims and forwards keyword, pagination, and status to gateway", async () => {
  mockState.role = "admin";
  const mock = installMockFetch((url) => {
    assert.equal(url.pathname, "/api/v1/admin/shops");
    return jsonRes({
      items: [
        { id: "shop-1", name: "Gốm Sứ Bát Tràng", slug: "gom-su-bat-trang", status: "PENDING" },
      ],
      page: 2,
      page_size: 15,
      total: 18,
    });
  });
  try {
    const req = makeNextRequest(
      "http://nexusmart.localhost/api/admin/shops?status=PENDING&page=2&page_size=15&keyword=%20%20g%E1%BB%91m%20s%E1%BB%A9%20%20"
    );
    const res = await GET(req);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.total, 18);
    assert.equal(body.items.length, 1);

    const shopCall = mock.calls.find((c) => c.pathname === "/api/v1/admin/shops");
    assert.deepEqual(shopCall?.params, {
      status: "PENDING",
      page: "2",
      page_size: "15",
      keyword: "gốm sứ",
    });
  } finally {
    mock.restore();
  }
});

test("GET /api/admin/shops rejects keyword longer than 100 chars with 400 and allows exact 100 chars", async () => {
  mockState.role = "admin";
  const mock = installMockFetch(() => jsonRes({ items: [], page: 1, page_size: 15, total: 0 }));
  try {
    const tooLong = "a".repeat(101);
    const badRes = await GET(
      makeNextRequest(`http://nexusmart.localhost/api/admin/shops?keyword=${tooLong}`)
    );
    assert.equal(badRes.status, 400);
    assert.equal(
      mock.calls.some((c) => c.pathname === "/api/v1/admin/shops"),
      false,
      "must reject >100-char keyword before calling gateway"
    );

    const badCountsRes = await GET(
      makeNextRequest(
        `http://nexusmart.localhost/api/admin/shops?tab_counts_only=true&keyword=${tooLong}`
      )
    );
    assert.equal(badCountsRes.status, 400);

    const exact100 = "b".repeat(100);
    const okRes = await GET(
      makeNextRequest(`http://nexusmart.localhost/api/admin/shops?keyword=%20${exact100}%20`)
    );
    assert.equal(okRes.status, 200);
    const shopCall = mock.calls.find((c) => c.pathname === "/api/v1/admin/shops");
    assert.equal(shopCall?.params.keyword, exact100);
  } finally {
    mock.restore();
  }
});

test("GET /api/admin/shops?tab_counts_only=true forwards trimmed keyword to every tab count request", async () => {
  mockState.role = "admin";
  const totalsByKey = {
    all: 14,
    PENDING: 5,
    ACTIVE: 7,
    REJECTED: 1,
    SUSPENDED: 1,
    BANK_REVIEW_PENDING: 2,
  };
  const mock = installMockFetch((url) => {
    const st = url.searchParams.get("status");
    const bank = url.searchParams.get("bank_review_pending");
    const key = bank === "true" ? "BANK_REVIEW_PENDING" : st || "all";
    return jsonRes({ items: [], page: 1, page_size: 1, total: totalsByKey[key] ?? 0 });
  });
  try {
    const res = await GET(
      makeNextRequest(
        "http://nexusmart.localhost/api/admin/shops?tab_counts_only=true&keyword=%20bat-trang%20"
      )
    );
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body.tab_counts, totalsByKey);

    const shopCalls = mock.calls.filter((c) => c.pathname === "/api/v1/admin/shops");
    assert.equal(shopCalls.length, 6);
    for (const call of shopCalls) {
      assert.equal(call.params.keyword, "bat-trang");
      assert.equal(call.params.page, "1");
      assert.equal(call.params.page_size, "1");
    }
  } finally {
    mock.restore();
  }
});

test("GET /api/admin/shops omits whitespace-only keyword and skips bank count when role lacks shops.bank.read", async () => {
  mockState.role = "moderator";
  const mock = installMockFetch(() => jsonRes({ items: [], page: 1, page_size: 1, total: 3 }));
  try {
    const res = await GET(
      makeNextRequest(
        "http://nexusmart.localhost/api/admin/shops?tab_counts_only=true&keyword=%20%20%20"
      )
    );
    assert.equal(res.status, 200);
    const shopCalls = mock.calls.filter((c) => c.pathname === "/api/v1/admin/shops");
    assert.equal(shopCalls.length, 5);
    assert.equal(
      shopCalls.some((c) => c.params.bank_review_pending === "true"),
      false,
      "moderator lacks shops.bank.read and must not request bank_review_pending"
    );
    for (const call of shopCalls) {
      assert.equal("keyword" in call.params, false, "whitespace-only keyword must be omitted");
    }
  } finally {
    mock.restore();
  }
});

test("GET /api/admin/shops forwards whitelisted sort and rejects invalid sort with 400", async () => {
  mockState.role = "admin";
  const mock = installMockFetch(() => jsonRes({ items: [], page: 1, page_size: 15, total: 0 }));
  try {
    for (const sort of ["newest", "pending_first", "name"]) {
      const okRes = await GET(
        makeNextRequest(`http://nexusmart.localhost/api/admin/shops?sort=${sort}&page=1`)
      );
      assert.equal(okRes.status, 200);
      const lastCall = mock.calls[mock.calls.length - 1];
      assert.equal(lastCall?.params.sort, sort);
    }

    const emptySortRes = await GET(
      makeNextRequest("http://nexusmart.localhost/api/admin/shops?sort=&page=1")
    );
    assert.equal(emptySortRes.status, 200);
    assert.equal("sort" in mock.calls[mock.calls.length - 1].params, false);

    const callsBeforeInvalid = mock.calls.length;
    const badRes = await GET(
      makeNextRequest("http://nexusmart.localhost/api/admin/shops?sort=created_at_asc")
    );
    assert.equal(badRes.status, 400);
    assert.equal(
      mock.calls.slice(callsBeforeInvalid).some((c) => c.pathname === "/api/v1/admin/shops"),
      false,
      "invalid sort must be rejected before calling gateway"
    );
  } finally {
    mock.restore();
  }
});

test("GET /api/admin/shops?tab_counts_only=true omits failed tab keys on partial failure and errors when all fail", async () => {
  mockState.role = "admin";
  // Partial failure: ACTIVE returns 503 while other tabs succeed -> omit ACTIVE instead of returning 0
  const partialMock = installMockFetch((url) => {
    if (url.searchParams.get("status") === "ACTIVE") {
      return jsonRes({ error: { code: "UNAVAILABLE", message: "transient" } }, 503);
    }
    return jsonRes({ items: [], page: 1, page_size: 1, total: 7 });
  });
  try {
    const res = await GET(
      makeNextRequest("http://nexusmart.localhost/api/admin/shops?tab_counts_only=true")
    );
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.tab_counts.all, 7);
    assert.equal(body.tab_counts.PENDING, 7);
    assert.equal(
      "ACTIVE" in body.tab_counts,
      false,
      "failed tab count must be omitted so client preserves previous count instead of overwriting with 0"
    );
  } finally {
    partialMock.restore();
  }

  // Total failure: every gateway call fails -> must NOT return 200
  const totalFailMock = installMockFetch(() =>
    jsonRes({ error: { code: "UNAVAILABLE", message: "service down" } }, 503)
  );
  try {
    const res = await GET(
      makeNextRequest("http://nexusmart.localhost/api/admin/shops?tab_counts_only=true")
    );
    assert.notEqual(res.status, 200, "all-failed tab_counts_only must return an error status");
    assert.equal(res.status, 503);
  } finally {
    totalFailMock.restore();
  }
});

test("GET /api/admin/shops counts keyword length by Unicode runes matching Go utf8.RuneCountInString", async () => {
  mockState.role = "admin";
  const mock = installMockFetch(() => jsonRes({ items: [], page: 1, page_size: 15, total: 0 }));
  try {
    // 60 astral emojis = 60 runes (<= 100), but 120 UTF-16 code units -> MUST be accepted
    const sixtyEmojis = "🔥".repeat(60);
    assert.equal(sixtyEmojis.length, 120);
    const okRes = await GET(
      makeNextRequest(
        `http://nexusmart.localhost/api/admin/shops?keyword=${encodeURIComponent(sixtyEmojis)}`
      )
    );
    assert.equal(okRes.status, 200);
    const okCall = mock.calls.find((c) => c.pathname === "/api/v1/admin/shops");
    assert.equal(okCall?.params.keyword, sixtyEmojis);

    // 101 astral emojis = 101 runes (> 100) -> MUST return 400
    const tooManyEmojis = "🔥".repeat(101);
    const badRes = await GET(
      makeNextRequest(
        `http://nexusmart.localhost/api/admin/shops?keyword=${encodeURIComponent(tooManyEmojis)}`
      )
    );
    assert.equal(badRes.status, 400);
  } finally {
    mock.restore();
  }
});
