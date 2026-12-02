// Behavioral route tests for qa-ops4-02: seller product/SKU/voucher mutations must revalidate
// storefront site caches (site-shop:<shopId>, site:<siteId>, site-host:<host>, /s/<host> layout).
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/seller/products/siteCacheRevalidate.test.mjs
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader();

const cacheCalls = {
  tags: [],
  paths: [],
};
globalThis.__NM_QA_OPS4_02_CACHE__ = cacheCalls;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "next/cache") {
      return { shortCircuit: true, url: "virtual:qa-ops4-02-next-cache" };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === "virtual:qa-ops4-02-next-cache") {
      return {
        shortCircuit: true,
        format: "module",
        source: `
          export function revalidateTag(tag) {
            globalThis.__NM_QA_OPS4_02_CACHE__.tags.push(tag);
          }
          export function revalidatePath(path, type) {
            globalThis.__NM_QA_OPS4_02_CACHE__.paths.push({ path, type });
          }
        `,
      };
    }
    return nextLoad(url, context);
  },
});

const productsRootRoute = await import("./route.ts");
const productByIdRoute = await import("./[id]/route.ts");
const productImportConfirmRoute = await import("./import/[jobId]/confirm/route.ts");
const skuStockRoute = await import("../skus/[skuId]/stock/route.ts");
const vouchersRootRoute = await import("../vouchers/route.ts");
const voucherByIdRoute = await import("../vouchers/[id]/route.ts");
const voucherStatusRoute = await import("../vouchers/[id]/status/route.ts");

const HOST = "nexusmart.localhost";
const SELLER_SHOP_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const SPOOFED_SHOP_ID = "99999999-8888-7777-6666-555555555555";
const SITE_ID = "11111111-2222-3333-4444-555555555555";
const PRODUCT_ID = "22222222-3333-4444-5555-666666666666";
const CATEGORY_ID = "33333333-4444-5555-6666-777777777777";
const JOB_ID = "44444444-5555-6666-7777-888888888888";
const SKU_ID = "55555555-6666-7777-8888-999999999999";
const VOUCHER_ID = "66666666-7777-8888-9999-aaaaaaaaaaaa";
const SITE_SUBDOMAIN = "tra-ca-phe";
const SITE_PRIMARY_HOST = "tracaonguyen.vn";
const SITE_DEFAULT_HOST = `${SITE_SUBDOMAIN}.nexusmart.localhost`;

function makeFakeJwt({ sub = "seller-1", role = "seller", shopId = SELLER_SHOP_ID } = {}) {
  const h = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const p = Buffer.from(
    JSON.stringify({
      sub,
      role,
      shop_id: shopId,
      exp: Math.floor(Date.now() / 1000) + 3600,
    })
  ).toString("base64url");
  return `${h}.${p}.sig`;
}

function makeReq(path, method, body) {
  mockState.cookieJar.clear();
  mockState.cookieJar.set("nm_at", makeFakeJwt());
  const reqHeaders = new Headers({
    host: HOST,
    origin: `http://${HOST}`,
    ...(body !== undefined ? { "content-type": "application/json" } : {}),
  });
  mockState.headers = reqHeaders;
  return new Request(`http://${HOST}${path}`, {
    method,
    headers: reqHeaders,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function resetCacheCalls() {
  cacheCalls.tags.length = 0;
  cacheCalls.paths.length = 0;
}

function installGatewayMock({
  siteResponse = {
    status: 200,
    payload: {
      site: {
        id: SITE_ID,
        shop_id: SELLER_SHOP_ID,
        subdomain: SITE_SUBDOMAIN,
        primary_host: SITE_PRIMARY_HOST,
        status: "PUBLISHED",
      },
    },
  },
  mutationHandler,
}) {
  globalThis.fetch = async (input, init) => {
    const url = new URL(
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url
    );
    if (url.pathname === "/api/v1/users/me") {
      return jsonResponse({
        user: { id: "seller-1", role: "seller", shop_id: SELLER_SHOP_ID },
      });
    }
    if (url.pathname === "/api/v1/seller/site") {
      return jsonResponse(siteResponse.payload, siteResponse.status);
    }
    return mutationHandler(url.pathname, init?.method ?? "GET");
  };
}

function assertFullSiteRevalidated(label) {
  assert.ok(
    cacheCalls.tags.includes(`site-shop:${SELLER_SHOP_ID}`),
    `${label}: expected site-shop:${SELLER_SHOP_ID}, got ${JSON.stringify(cacheCalls.tags)}`
  );
  assert.ok(
    cacheCalls.tags.includes(`site:${SITE_ID}`),
    `${label}: expected site:${SITE_ID}, got ${JSON.stringify(cacheCalls.tags)}`
  );
  assert.ok(
    cacheCalls.tags.includes(`site-host:${SITE_PRIMARY_HOST}`),
    `${label}: expected site-host:${SITE_PRIMARY_HOST}, got ${JSON.stringify(cacheCalls.tags)}`
  );
  assert.ok(
    cacheCalls.tags.includes(`site-host:${SITE_DEFAULT_HOST}`),
    `${label}: expected site-host:${SITE_DEFAULT_HOST}, got ${JSON.stringify(cacheCalls.tags)}`
  );
  assert.ok(
    cacheCalls.paths.some((p) => p.path === `/s/${SITE_PRIMARY_HOST}` && p.type === "layout"),
    `${label}: expected layout revalidation for /s/${SITE_PRIMARY_HOST}`
  );
  assert.ok(
    cacheCalls.paths.some((p) => p.path === `/s/${SITE_DEFAULT_HOST}` && p.type === "layout"),
    `${label}: expected layout revalidation for /s/${SITE_DEFAULT_HOST}`
  );
  assert.equal(
    cacheCalls.tags.includes(`site-shop:${SPOOFED_SHOP_ID}`),
    false,
    `${label}: must never revalidate client-supplied spoofed shop_id`
  );
}

test("qa-ops4-02: product mutations (create, hide/update, delete, CSV import confirm) and SKU stock update revalidate seller storefront caches", async () => {
  const origFetch = globalThis.fetch;
  try {
    // 1. PUT /api/seller/products/[id] (hide product + spoofed shop_id in body)
    resetCacheCalls();
    installGatewayMock({
      mutationHandler: (path, method) => {
        if (path === `/api/v1/seller/products/${PRODUCT_ID}` && method === "PUT") {
          return jsonResponse({
            product: { id: PRODUCT_ID, shop_id: SELLER_SHOP_ID, status: "HIDDEN" },
          });
        }
        throw new Error(`Unexpected upstream ${method} ${path}`);
      },
    });
    const putRes = await productByIdRoute.PUT(
      makeReq(`/api/seller/products/${PRODUCT_ID}`, "PUT", {
        name: "Trà Ô Long",
        status: "HIDDEN",
        shop_id: SPOOFED_SHOP_ID,
      }),
      { params: Promise.resolve({ id: PRODUCT_ID }) }
    );
    assert.equal(putRes.status, 200);
    assertFullSiteRevalidated("PUT /api/seller/products/[id]");

    // 2. DELETE /api/seller/products/[id]
    resetCacheCalls();
    installGatewayMock({
      mutationHandler: (path, method) => {
        if (path === `/api/v1/seller/products/${PRODUCT_ID}` && method === "DELETE") {
          return jsonResponse({ ok: true });
        }
        throw new Error(`Unexpected upstream ${method} ${path}`);
      },
    });
    const delRes = await productByIdRoute.DELETE(
      makeReq(`/api/seller/products/${PRODUCT_ID}`, "DELETE"),
      { params: Promise.resolve({ id: PRODUCT_ID }) }
    );
    assert.equal(delRes.status, 200);
    assertFullSiteRevalidated("DELETE /api/seller/products/[id]");

    // 3. POST /api/seller/products
    resetCacheCalls();
    installGatewayMock({
      mutationHandler: (path, method) => {
        if (path === "/api/v1/seller/products" && method === "POST") {
          return jsonResponse({ product: { id: PRODUCT_ID, shop_id: SELLER_SHOP_ID } }, 201);
        }
        throw new Error(`Unexpected upstream ${method} ${path}`);
      },
    });
    const postRes = await productsRootRoute.POST(
      makeReq("/api/seller/products", "POST", {
        name: "Trà mới",
        category_id: CATEGORY_ID,
        shop_id: SPOOFED_SHOP_ID,
        skus: [{ sku_code: "TRA-1", name: "100g", price_vnd: 120000, stock: 5 }],
      })
    );
    assert.equal(postRes.status, 201);
    assertFullSiteRevalidated("POST /api/seller/products");

    // 4. POST /api/seller/products/import/[jobId]/confirm
    resetCacheCalls();
    installGatewayMock({
      mutationHandler: (path, method) => {
        if (path === `/api/v1/seller/products/import/${JOB_ID}/confirm` && method === "POST") {
          return jsonResponse({ job: { id: JOB_ID, status: "COMPLETED" } });
        }
        throw new Error(`Unexpected upstream ${method} ${path}`);
      },
    });
    const importRes = await productImportConfirmRoute.POST(
      makeReq(`/api/seller/products/import/${JOB_ID}/confirm`, "POST"),
      { params: Promise.resolve({ jobId: JOB_ID }) }
    );
    assert.equal(importRes.status, 200);
    assertFullSiteRevalidated("POST /api/seller/products/import/[jobId]/confirm");

    // 5. PATCH /api/seller/skus/[skuId]/stock
    resetCacheCalls();
    installGatewayMock({
      mutationHandler: (path, method) => {
        if (path === `/api/v1/seller/skus/${SKU_ID}/stock` && method === "PATCH") {
          return jsonResponse({ sku: { id: SKU_ID, stock: 0, version: 2 } });
        }
        throw new Error(`Unexpected upstream ${method} ${path}`);
      },
    });
    const stockRes = await skuStockRoute.PATCH(
      makeReq(`/api/seller/skus/${SKU_ID}/stock`, "PATCH", {
        new_stock: 0,
        expected_version: 1,
        shop_id: SPOOFED_SHOP_ID,
      }),
      { params: Promise.resolve({ skuId: SKU_ID }) }
    );
    assert.equal(stockRes.status, 200);
    assertFullSiteRevalidated("PATCH /api/seller/skus/[skuId]/stock");
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("qa-ops4-02: voucher mutations (create, update, status toggle, delete) revalidate seller storefront caches", async () => {
  const origFetch = globalThis.fetch;
  try {
    // 1. POST /api/seller/vouchers
    resetCacheCalls();
    installGatewayMock({
      mutationHandler: (path, method) => {
        if (path === "/api/v1/seller/vouchers" && method === "POST") {
          return jsonResponse({ voucher: { id: VOUCHER_ID, shop_id: SELLER_SHOP_ID } }, 201);
        }
        throw new Error(`Unexpected upstream ${method} ${path}`);
      },
    });
    const createRes = await vouchersRootRoute.POST(
      makeReq("/api/seller/vouchers", "POST", {
        code: "TRA20K",
        discount_type: "FIXED",
        value_vnd: 20000,
        quota: 50,
        shop_id: SPOOFED_SHOP_ID,
      })
    );
    assert.equal(createRes.status, 201);
    assertFullSiteRevalidated("POST /api/seller/vouchers");

    // 2. PUT /api/seller/vouchers/[id]
    resetCacheCalls();
    installGatewayMock({
      mutationHandler: (path, method) => {
        if (path === `/api/v1/seller/vouchers/${VOUCHER_ID}` && method === "PUT") {
          return jsonResponse({ voucher: { id: VOUCHER_ID, shop_id: SELLER_SHOP_ID } });
        }
        throw new Error(`Unexpected upstream ${method} ${path}`);
      },
    });
    const updateRes = await voucherByIdRoute.PUT(
      makeReq(`/api/seller/vouchers/${VOUCHER_ID}`, "PUT", {
        name: "Giảm 25k",
        shop_id: SPOOFED_SHOP_ID,
      }),
      { params: Promise.resolve({ id: VOUCHER_ID }) }
    );
    assert.equal(updateRes.status, 200);
    assertFullSiteRevalidated("PUT /api/seller/vouchers/[id]");

    // 3. PATCH /api/seller/vouchers/[id]/status
    resetCacheCalls();
    installGatewayMock({
      mutationHandler: (path, method) => {
        if (path === `/api/v1/seller/vouchers/${VOUCHER_ID}/status` && method === "PATCH") {
          return jsonResponse({ voucher: { id: VOUCHER_ID, status: "PAUSED" } });
        }
        throw new Error(`Unexpected upstream ${method} ${path}`);
      },
    });
    const statusRes = await voucherStatusRoute.PATCH(
      makeReq(`/api/seller/vouchers/${VOUCHER_ID}/status`, "PATCH", {
        status: "PAUSED",
        shop_id: SPOOFED_SHOP_ID,
      }),
      { params: Promise.resolve({ id: VOUCHER_ID }) }
    );
    assert.equal(statusRes.status, 200);
    assertFullSiteRevalidated("PATCH /api/seller/vouchers/[id]/status");

    // 4. DELETE /api/seller/vouchers/[id]
    resetCacheCalls();
    installGatewayMock({
      mutationHandler: (path, method) => {
        if (path === `/api/v1/seller/vouchers/${VOUCHER_ID}` && method === "DELETE") {
          return jsonResponse({ ok: true });
        }
        throw new Error(`Unexpected upstream ${method} ${path}`);
      },
    });
    const deleteRes = await voucherByIdRoute.DELETE(
      makeReq(`/api/seller/vouchers/${VOUCHER_ID}`, "DELETE"),
      { params: Promise.resolve({ id: VOUCHER_ID }) }
    );
    assert.equal(deleteRes.status, 200);
    assertFullSiteRevalidated("DELETE /api/seller/vouchers/[id]");
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("qa-ops4-02: failed mutations do not revalidate; missing seller site falls back cleanly to site-shop:<shopId>", async () => {
  const origFetch = globalThis.fetch;
  try {
    // 1. Upstream mutation failure -> 0 revalidations
    resetCacheCalls();
    installGatewayMock({
      mutationHandler: (path, method) => {
        if (path === `/api/v1/seller/vouchers/${VOUCHER_ID}` && method === "DELETE") {
          return jsonResponse({ error: { code: "NOT_FOUND", message: "not found" } }, 404);
        }
        throw new Error(`Unexpected upstream ${method} ${path}`);
      },
    });
    const failRes = await voucherByIdRoute.DELETE(
      makeReq(`/api/seller/vouchers/${VOUCHER_ID}`, "DELETE"),
      { params: Promise.resolve({ id: VOUCHER_ID }) }
    );
    assert.equal(failRes.status, 404);
    assert.deepEqual(cacheCalls.tags, []);
    assert.deepEqual(cacheCalls.paths, []);

    // 2. Seller without a site yet (/api/v1/seller/site -> 404) still returns 200 and falls back to site-shop:<shopId>
    resetCacheCalls();
    installGatewayMock({
      siteResponse: { status: 404, payload: { error: { code: "NOT_FOUND", message: "no site" } } },
      mutationHandler: (path, method) => {
        if (path === `/api/v1/seller/products/${PRODUCT_ID}` && method === "PUT") {
          return jsonResponse({
            product: { id: PRODUCT_ID, shop_id: SELLER_SHOP_ID, status: "HIDDEN" },
          });
        }
        throw new Error(`Unexpected upstream ${method} ${path}`);
      },
    });
    const noSiteRes = await productByIdRoute.PUT(
      makeReq(`/api/seller/products/${PRODUCT_ID}`, "PUT", { name: "Trà", status: "HIDDEN" }),
      { params: Promise.resolve({ id: PRODUCT_ID }) }
    );
    assert.equal(noSiteRes.status, 200);
    assert.deepEqual(cacheCalls.tags, [`site-shop:${SELLER_SHOP_ID}`]);

    // 3. Site response omitting shop_id still invalidates site-shop:<session.shopId> along with site & host tags
    resetCacheCalls();
    installGatewayMock({
      siteResponse: {
        status: 200,
        payload: {
          site: {
            id: SITE_ID,
            shop_id: "",
            subdomain: SITE_SUBDOMAIN,
            primary_host: SITE_PRIMARY_HOST,
            status: "PUBLISHED",
          },
        },
      },
      mutationHandler: (path, method) => {
        if (path === `/api/v1/seller/vouchers/${VOUCHER_ID}` && method === "DELETE") {
          return jsonResponse({ ok: true });
        }
        throw new Error(`Unexpected upstream ${method} ${path}`);
      },
    });
    const emptyShopIdSiteRes = await voucherByIdRoute.DELETE(
      makeReq(`/api/seller/vouchers/${VOUCHER_ID}`, "DELETE"),
      { params: Promise.resolve({ id: VOUCHER_ID }) }
    );
    assert.equal(emptyShopIdSiteRes.status, 200);
    assertFullSiteRevalidated("DELETE /api/seller/vouchers/[id] with empty site.shop_id");
  } finally {
    globalThis.fetch = origFetch;
  }
});
