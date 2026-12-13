// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/admin/refunds/route.test.mjs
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
globalThis.__NM_ADMIN_REFUNDS_ROUTE_TEST__ = mockState;

const VIRTUAL_MODULES = {
  "virtual:react": `
    export function cache(fn) { return fn; }
    export default { cache };
  `,
  "virtual:next-headers": `
    export async function headers() {
      return globalThis.__NM_ADMIN_REFUNDS_ROUTE_TEST__.headers;
    }
    export async function cookies() {
      return {
        get(name) {
          const tok = globalThis.__NM_ADMIN_REFUNDS_ROUTE_TEST__.accessToken;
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

const { GET, POST } = await import("./route.ts");

function jsonRes(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeNextRequest(rawUrl, init) {
  const req = new Request(rawUrl, init);
  Object.defineProperty(req, "nextUrl", { value: new URL(rawUrl) });
  return req;
}

function makeManualRefundPostRequest(body, idemKey = "manual-refund-t39-001") {
  return makeNextRequest("http://nexusmart.localhost/api/admin/refunds", {
    method: "POST",
    headers: {
      Host: "nexusmart.localhost",
      Origin: "http://nexusmart.localhost",
      "Content-Type": "application/json",
      "Idempotency-Key": idemKey,
    },
    body: JSON.stringify(body),
  });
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

test("GET /api/admin/refunds forwards trimmed order_code and returns order_code on items", async () => {
  mockState.role = "admin";
  const mock = installMockFetch((url) => {
    assert.equal(url.pathname, "/api/v1/admin/refunds");
    return jsonRes({
      items: [
        {
          refund_id: "04ac226e-0000-4000-8000-000000000001",
          payment_id: "pay-1",
          order_id: "132267b9-0bee-4f2d-8123-000000000001",
          order_code: "NM-20261202-FF542E66",
          amount_vnd: 250000,
          status: "PENDING",
          reason: "Order cancelled",
          idempotency_key: "k1",
        },
      ],
      page: 1,
      page_size: 20,
      total: 1,
    });
  });
  try {
    const res = await GET(
      makeNextRequest(
        "http://nexusmart.localhost/api/admin/refunds?order_code=%20NM-20261202-FF542E66%20&page=1&page_size=20"
      )
    );
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.items[0].order_code, "NM-20261202-FF542E66");

    const call = mock.calls.find((c) => c.pathname === "/api/v1/admin/refunds");
    assert.deepEqual(call?.params, {
      order_code: "NM-20261202-FF542E66",
      page: "1",
      page_size: "20",
    });
  } finally {
    mock.restore();
  }
});

test("GET /api/admin/refunds forwards order_id and omits blank order_code", async () => {
  mockState.role = "admin";
  const mock = installMockFetch(() => jsonRes({ items: [], page: 1, page_size: 20, total: 0 }));
  try {
    const res = await GET(
      makeNextRequest(
        "http://nexusmart.localhost/api/admin/refunds?order_id=132267b9-0bee-4f2d-8123-000000000001&order_code=%20%20"
      )
    );
    assert.equal(res.status, 200);
    const call = mock.calls.find((c) => c.pathname === "/api/v1/admin/refunds");
    assert.deepEqual(call?.params, {
      order_id: "132267b9-0bee-4f2d-8123-000000000001",
    });
  } finally {
    mock.restore();
  }
});

test("GET /api/admin/refunds rejects invalid or oversized order_code with 400 before calling gateway", async () => {
  mockState.role = "admin";
  const mock = installMockFetch(() => jsonRes({ items: [], page: 1, page_size: 20, total: 0 }));
  try {
    for (const bad of ["../etc", "NM-123;drop", "NM 123", `NM-${"A".repeat(126)}`]) {
      const res = await GET(
        makeNextRequest(
          `http://nexusmart.localhost/api/admin/refunds?order_code=${encodeURIComponent(bad)}`
        )
      );
      assert.equal(res.status, 400, `expected 400 for order_code=${bad}`);
    }
    assert.equal(
      mock.calls.some((c) => c.pathname === "/api/v1/admin/refunds"),
      false,
      "invalid order_code must be rejected before calling gateway"
    );
  } finally {
    mock.restore();
  }
});

test("POST /api/admin/refunds returns clear Vietnamese message on 409 REFUND_EXCEEDS_PAID", async () => {
  mockState.role = "admin";
  const paymentId = "04ac226e-0000-4000-8000-000000000001";
  const orderId = "132267b9-0bee-4f2d-8123-000000000001";
  const mock = installMockFetch((url) => {
    assert.equal(url.pathname, `/api/v1/admin/payments/${paymentId}/refund`);
    return jsonRes(
      {
        error: {
          code: "REFUND_EXCEEDS_PAID",
          message: "REFUND_EXCEEDS_PAID: refund exceeds paid amount: remaining=0 requested=18000",
        },
      },
      409
    );
  });
  try {
    const res = await POST(
      makeManualRefundPostRequest({
        payment_id: paymentId,
        order_id: orderId,
        amount_vnd: 18000,
        reason: "Hoàn tiền thủ công kiểm tra hạn mức",
      })
    );
    assert.equal(res.status, 409);
    const body = await res.json();
    assert.equal(body.error.code, "REFUND_EXCEEDS_PAID");
    assert.equal(
      body.error.message,
      "Số tiền hoàn vượt quá số tiền còn có thể hoàn của đơn hàng này (đã trừ các khoản đã hoàn và phí trả hàng khách hàng chịu). Vui lòng kiểm tra lại số tiền cần hoàn."
    );
  } finally {
    mock.restore();
  }
});

test("POST /api/admin/refunds keeps generic message for 409 ALREADY_EXISTS", async () => {
  mockState.role = "admin";
  const paymentId = "04ac226e-0000-4000-8000-000000000002";
  const orderId = "132267b9-0bee-4f2d-8123-000000000002";
  const mock = installMockFetch((url) => {
    assert.equal(url.pathname, `/api/v1/admin/payments/${paymentId}/refund`);
    return jsonRes(
      {
        error: {
          code: "ALREADY_EXISTS",
          message: "cannot refund uncollected COD payment",
        },
      },
      409
    );
  });
  try {
    const res = await POST(
      makeManualRefundPostRequest(
        {
          payment_id: paymentId,
          order_id: orderId,
          amount_vnd: 18000,
          reason: "Thử trùng khóa idempotency",
        },
        "manual-refund-t39-dup"
      )
    );
    assert.equal(res.status, 409);
    const body = await res.json();
    assert.equal(body.error.code, "ALREADY_EXISTS");
    assert.equal(body.error.message, "Thông tin đã tồn tại trong hệ thống. Vui lòng kiểm tra lại.");
  } finally {
    mock.restore();
  }
});
