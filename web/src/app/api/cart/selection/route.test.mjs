// Route & unit tests for PATCH /api/cart/selection and cart selection helpers (Item 23 / UC-B05).
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/cart/selection/route.test.mjs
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
globalThis.__NM_CART_SELECTION_ROUTE_TEST__ = mockState;

const VIRTUAL_MODULES = {
  "virtual:react": `
    export function cache(fn) { return fn; }
    export default { cache };
  `,
  "virtual:next-headers": `
    export async function headers() {
      return globalThis.__NM_CART_SELECTION_ROUTE_TEST__.headers;
    }
    export async function cookies() {
      const jar = globalThis.__NM_CART_SELECTION_ROUTE_TEST__.cookieJar;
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

const ROUTE_MODULE = await import(pathToFileURL(resolve(__dirname, "route.ts")).href);
const SELECTION_MODULE = await import(
  pathToFileURL(resolve(WEB_SRC, "features/commerce/cartSelection.ts")).href
);
const STOREFRONT_MODULE = await import(
  pathToFileURL(resolve(WEB_SRC, "lib/server/storefront.ts")).href
);
const ENRICH_MODULE = await import(
  pathToFileURL(resolve(WEB_SRC, "features/commerce/cartEnrich.ts")).href
);

const { PATCH } = ROUTE_MODULE;
const {
  MAX_CART_SELECTION_SKU_IDS,
  applyOptimisticCartSelection,
  computeCartSelectionSummary,
  isCartItemSelected,
  resolveCheckoutCartGate,
} = SELECTION_MODULE;
const { isPreviewableCartItem, scopeCartToShop } = STOREFRONT_MODULE;
const { enrichCartGroups, summarizeCheckoutUnavailableItems } = ENRICH_MODULE;

const SHOP_A_ID = "11111111-1111-4111-8111-111111111111";
const SHOP_B_ID = "22222222-2222-4222-8222-222222222222";
const SITE_A_HOST = "shop-a.nexusmart.localhost";

function makeJsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeFakeAccessToken(userId = "buyer-1") {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({ sub: userId, role: "buyer", exp: Math.floor(Date.now() / 1000) + 3600 })
  ).toString("base64url");
  return `${header}.${payload}.sig`;
}

function makeReq(body, { host = SITE_A_HOST, withSession = true } = {}) {
  mockState.cookieJar.clear();
  if (withSession) {
    mockState.cookieJar.set("nm_at", makeFakeAccessToken());
  }
  const reqHeaders = new Headers({
    host,
    origin: `http://${host}`,
    "content-type": "application/json",
  });
  mockState.headers = reqHeaders;
  return new Request(`http://${host}/api/cart/selection`, {
    method: "PATCH",
    headers: reqHeaders,
    body: JSON.stringify(body),
  });
}

function installFetchMock(onSelectionCall) {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.includes("/api/v1/sites/by-host")) {
      return makeJsonResponse({
        site: {
          id: "site-shop-a",
          shop_id: SHOP_A_ID,
          shop_name: "Shop A",
          slug: "shop-a",
          host: "shop-a.localhost",
          status: "PUBLISHED",
        },
        shop: { status: "ACTIVE" },
      });
    }
    if (url.includes("/api/v1/cart/selection")) {
      const parsedBody = init?.body ? JSON.parse(String(init.body)) : {};
      return onSelectionCall(parsedBody, init);
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };
  return () => {
    globalThis.fetch = origFetch;
  };
}

test("PATCH /api/cart/selection forwards sku_ids & selected, derives shop_id from Host, and scopes cart", async () => {
  const captured = [];
  const restore = installFetchMock((body, init) => {
    captured.push({ method: init?.method, body });
    return makeJsonResponse({
      cart: {
        user_id: "buyer-1",
        shop_groups: [
          {
            shop_id: SHOP_A_ID,
            shop_name: "Shop A",
            subtotal_vnd: 500000,
            total_weight_grams: 600,
            items: [
              {
                sku_id: "sku-a1",
                product_id: "p-a1",
                shop_id: SHOP_A_ID,
                product_name: "Áo sơ mi",
                sku_name: "Trắng / M",
                image_url: "",
                price_vnd: 200000,
                added_price_vnd: 200000,
                price_changed: false,
                quantity: 1,
                available_stock: 5,
                weight_grams: 200,
                selected: false,
              },
              {
                sku_id: "sku-a2",
                product_id: "p-a2",
                shop_id: SHOP_A_ID,
                product_name: "Quần tây",
                sku_name: "Đen / L",
                image_url: "",
                price_vnd: 150000,
                added_price_vnd: 150000,
                price_changed: false,
                quantity: 2,
                available_stock: 5,
                weight_grams: 200,
                selected: true,
              },
            ],
          },
          {
            shop_id: SHOP_B_ID,
            shop_name: "Shop B",
            subtotal_vnd: 999000,
            total_weight_grams: 300,
            items: [
              {
                sku_id: "sku-b1",
                product_id: "p-b1",
                shop_id: SHOP_B_ID,
                product_name: "Foreign",
                sku_name: "M",
                image_url: "",
                price_vnd: 999000,
                added_price_vnd: 999000,
                price_changed: false,
                quantity: 1,
                available_stock: 10,
                weight_grams: 300,
                selected: true,
              },
            ],
          },
        ],
        total_items: 4,
        total_vnd: 1499000,
        selected_total_items: 3,
        selected_subtotal_vnd: 1299000,
      },
    });
  });

  try {
    const res = await PATCH(
      makeReq({
        sku_ids: [" sku-a1 ", "sku-a1"],
        selected: false,
        shop_id: SHOP_B_ID, // spoofed client shop_id MUST be ignored
      })
    );
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.equal(captured.length, 1);
    assert.equal(captured[0].method, "PATCH");
    assert.deepEqual(captured[0].body, {
      sku_ids: ["sku-a1"],
      selected: false,
      shop_id: SHOP_A_ID,
    });

    const data = await res.json();
    // Foreign shop B must be stripped AND selected totals recomputed strictly for shop A!
    assert.equal(data.cart.shop_groups.length, 1);
    assert.equal(data.cart.shop_groups[0].shop_id, SHOP_A_ID);
    assert.equal(data.cart.selected_total_items, 2);
    assert.equal(data.cart.selected_subtotal_vnd, 300000);
  } finally {
    restore();
  }
});

test("PATCH /api/cart/selection allows empty sku_ids for select-all and rejects invalid payloads / unauthenticated", async () => {
  const captured = [];
  const restore = installFetchMock((body) => {
    captured.push(body);
    return makeJsonResponse({
      cart: {
        user_id: "buyer-1",
        shop_groups: [],
        total_items: 0,
        total_vnd: 0,
        selected_total_items: 0,
        selected_subtotal_vnd: 0,
      },
    });
  });

  try {
    // 1. Empty sku_ids toggles all items in shop scope
    const okRes = await PATCH(makeReq({ sku_ids: [], selected: true }));
    assert.equal(okRes.status, 200);
    assert.deepEqual(captured[0], { sku_ids: [], selected: true, shop_id: SHOP_A_ID });

    // 2. Missing session cookie => 401
    const unauthRes = await PATCH(makeReq({ sku_ids: [], selected: true }, { withSession: false }));
    assert.equal(unauthRes.status, 401);

    // 3. Non-boolean selected => 400
    const badSelected = await PATCH(makeReq({ sku_ids: ["sku-1"], selected: "true" }));
    assert.equal(badSelected.status, 400);

    // 4. > 200 sku_ids => 400
    const tooMany = Array.from({ length: MAX_CART_SELECTION_SKU_IDS + 1 }, (_, i) => `sku-${i}`);
    const tooManyRes = await PATCH(makeReq({ sku_ids: tooMany, selected: true }));
    assert.equal(tooManyRes.status, 400);

    // 5. Blank SKU ID entry => 400
    const blankEntryRes = await PATCH(makeReq({ sku_ids: ["   "], selected: false }));
    assert.equal(blankEntryRes.status, 400);

    // None of the invalid/unauth calls should have hit the gateway
    assert.equal(captured.length, 1);
  } finally {
    restore();
  }
});

test("computeCartSelectionSummary honors server selected totals, falls back to summing, and locks checkout at 0 selected", () => {
  const items = [
    { sku_id: "sku-1", price_vnd: 120000, quantity: 2, selected: true, unavailable: false },
    { sku_id: "sku-2", price_vnd: 300000, quantity: 1, selected: false, unavailable: false },
    { sku_id: "sku-3", price_vnd: 500000, quantity: 3, selected: true, unavailable: true },
  ];

  // Fallback computation when server omits selected_total_items / selected_subtotal_vnd
  const fallback = computeCartSelectionSummary({}, items);
  assert.equal(fallback.selectedItemCount, 2);
  assert.equal(fallback.selectedSubtotalVnd, 240000);
  assert.equal(fallback.selectedLineCount, 1);
  assert.equal(fallback.selectableLineCount, 2);
  assert.equal(fallback.allSelected, false);
  assert.equal(fallback.someSelected, true);
  assert.equal(fallback.canCheckout, true);

  // Server-provided selected_total_items / selected_subtotal_vnd take precedence when present
  const fromServer = computeCartSelectionSummary(
    { selected_total_items: 4, selected_subtotal_vnd: 480000 },
    items
  );
  assert.equal(fromServer.selectedItemCount, 4);
  assert.equal(fromServer.selectedSubtotalVnd, 480000);

  // 0 selected items locks checkout cleanly
  const noneSelected = computeCartSelectionSummary(
    { selected_total_items: 0, selected_subtotal_vnd: 0 },
    [
      { sku_id: "sku-1", price_vnd: 120000, quantity: 2, selected: false, unavailable: false },
      { sku_id: "sku-3", price_vnd: 500000, quantity: 1, selected: true, unavailable: true },
    ]
  );
  assert.equal(noneSelected.selectedItemCount, 0);
  assert.equal(noneSelected.selectedSubtotalVnd, 0);
  assert.equal(noneSelected.selectedLineCount, 0);
  assert.equal(noneSelected.selectableLineCount, 1);
  assert.equal(noneSelected.allSelected, false);
  assert.equal(noneSelected.someSelected, false);
  assert.equal(noneSelected.canCheckout, false);
  assert.equal(isCartItemSelected({ selected: false, unavailable: false }), false);
  assert.equal(isCartItemSelected({ selected: true, unavailable: true }), false);
  assert.equal(isCartItemSelected({ selected: true, unavailable: false }), true);
});

test("applyOptimisticCartSelection updates single SKU and select-all immutably for clean rollback", () => {
  const initial = {
    user_id: "buyer-1",
    total_items: 3,
    total_vnd: 540000,
    selected_total_items: 3,
    selected_subtotal_vnd: 540000,
    shop_groups: [
      {
        shop_id: SHOP_A_ID,
        shop_name: "Shop A",
        subtotal_vnd: 540000,
        total_weight_grams: 600,
        items: [
          {
            sku_id: "sku-1",
            product_id: "p1",
            shop_id: SHOP_A_ID,
            product_name: "SP 1",
            sku_name: "M",
            image_url: "",
            price_vnd: 120000,
            added_price_vnd: 120000,
            price_changed: false,
            quantity: 2,
            available_stock: 10,
            weight_grams: 200,
            selected: true,
          },
          {
            sku_id: "sku-2",
            product_id: "p2",
            shop_id: SHOP_A_ID,
            product_name: "SP 2",
            sku_name: "L",
            image_url: "",
            price_vnd: 300000,
            added_price_vnd: 300000,
            price_changed: false,
            quantity: 1,
            available_stock: 10,
            weight_grams: 200,
            selected: true,
          },
          {
            sku_id: "sku-dead",
            product_id: "p3",
            shop_id: SHOP_A_ID,
            product_name: "Ngừng bán",
            sku_name: "S",
            image_url: "",
            price_vnd: 100000,
            added_price_vnd: 100000,
            price_changed: false,
            quantity: 1,
            available_stock: 0,
            weight_grams: 200,
            selected: false,
            unavailable: true,
          },
        ],
      },
    ],
  };

  const afterSingleUncheck = applyOptimisticCartSelection(initial, ["sku-2"], false);
  assert.equal(afterSingleUncheck.selected_total_items, 2);
  assert.equal(afterSingleUncheck.selected_subtotal_vnd, 240000);
  assert.equal(afterSingleUncheck.shop_groups[0].items[0].selected, true);
  assert.equal(afterSingleUncheck.shop_groups[0].items[1].selected, false);
  // Original snapshot untouched (rollback restores initial directly)
  assert.equal(initial.shop_groups[0].items[1].selected, true);
  assert.equal(initial.selected_subtotal_vnd, 540000);

  // Deselect all
  const afterClearAll = applyOptimisticCartSelection(afterSingleUncheck, [], false);
  assert.equal(afterClearAll.selected_total_items, 0);
  assert.equal(afterClearAll.selected_subtotal_vnd, 0);
  assert.equal(afterClearAll.shop_groups[0].items[0].selected, false);
  assert.equal(afterClearAll.shop_groups[0].items[1].selected, false);

  // Select all only selects available SKUs (unavailable stays false)
  const afterSelectAll = applyOptimisticCartSelection(afterClearAll, [], true);
  assert.equal(afterSelectAll.selected_total_items, 3);
  assert.equal(afterSelectAll.selected_subtotal_vnd, 540000);
  assert.equal(afterSelectAll.shop_groups[0].items[2].selected, false);
});

test("isPreviewableCartItem, scopeCartToShop, and summarizeCheckoutUnavailableItems respect selected flag", () => {
  assert.equal(
    isPreviewableCartItem({
      unavailable: false,
      selected: false,
      available_stock: 10,
      quantity: 2,
    }),
    false
  );
  assert.equal(
    isPreviewableCartItem({
      unavailable: false,
      selected: true,
      available_stock: 10,
      quantity: 2,
    }),
    true
  );

  // Unselected unavailable line does NOT block checkout of remaining selected available lines
  const groups = enrichCartGroups(
    [
      {
        shop_id: SHOP_A_ID,
        shop_name: "Shop A",
        subtotal_vnd: 200000,
        total_weight_grams: 400,
        items: [
          {
            sku_id: "sku-ok",
            product_id: "p1",
            shop_id: SHOP_A_ID,
            product_name: "Áo ok",
            sku_name: "M",
            image_url: "",
            price_vnd: 200000,
            added_price_vnd: 200000,
            price_changed: false,
            quantity: 1,
            available_stock: 5,
            weight_grams: 200,
            selected: true,
          },
          {
            sku_id: "sku-dead-unselected",
            product_id: "p2",
            shop_id: SHOP_A_ID,
            product_name: "Áo cũ",
            sku_name: "L",
            image_url: "",
            price_vnd: 0,
            added_price_vnd: 150000,
            price_changed: false,
            quantity: 1,
            available_stock: 0,
            weight_grams: 200,
            selected: false,
            unavailable: true,
            unavailable_reason: "SKU_INACTIVE",
          },
        ],
      },
    ],
    [],
    []
  );
  const summary = summarizeCheckoutUnavailableItems(groups[0].items);
  assert.equal(summary.hasUnavailableItems, false);
  assert.equal(summary.placeOrderBlocked, false);

  // scopeCartToShop preserves server selected totals on clean single-shop cart
  const cleanScoped = scopeCartToShop(
    {
      user_id: "u1",
      shop_groups: [
        {
          shop_id: SHOP_A_ID,
          shop_name: "Shop A",
          subtotal_vnd: 200000,
          total_weight_grams: 200,
          items: [
            {
              sku_id: "sku-ok",
              product_id: "p1",
              shop_id: SHOP_A_ID,
              product_name: "Áo",
              sku_name: "M",
              image_url: "",
              price_vnd: 200000,
              added_price_vnd: 200000,
              price_changed: false,
              quantity: 1,
              available_stock: 5,
              weight_grams: 200,
              selected: true,
            },
          ],
        },
      ],
      total_items: 1,
      total_vnd: 200000,
      selected_total_items: 1,
      selected_subtotal_vnd: 200000,
    },
    SHOP_A_ID
  );
  assert.equal(cleanScoped.selected_total_items, 1);
  assert.equal(cleanScoped.selected_subtotal_vnd, 200000);
});

test("Item 37 (b)/(c): resolveCheckoutCartGate blocks checkout when 0 items are selected and handles mixed/stale cart states", () => {
  assert.equal(typeof resolveCheckoutCartGate, "function");

  // Direct URL / stale tab with available cart items all unselected -> block checkout & link to /cart
  assert.equal(
    resolveCheckoutCartGate({
      items: [
        { selected: false, unavailable: false },
        { selected: false, unavailable: false },
      ],
      selectedTotalItems: 0,
    }),
    "no_selected_items"
  );

  // Unselected available item + unavailable item -> still no_selected_items (must not misroute to /products)
  assert.equal(
    resolveCheckoutCartGate({
      items: [
        { selected: false, unavailable: false },
        { selected: true, unavailable: true },
      ],
      selectedTotalItems: 0,
    }),
    "no_selected_items"
  );

  // Authoritative server selected_total_items=0 blocks checkout even if legacy item omits `selected`
  assert.equal(
    resolveCheckoutCartGate({
      items: [{ unavailable: false }],
      selectedTotalItems: 0,
    }),
    "no_selected_items"
  );
  const serverZeroCart = computeCartSelectionSummary({ selected_total_items: 0 }, [
    { price_vnd: 120000, quantity: 1, unavailable: false },
  ]);
  assert.equal(serverZeroCart.canCheckout, false);

  // At least one selected available item -> ready to place order
  assert.equal(
    resolveCheckoutCartGate({
      items: [
        { selected: true, unavailable: false },
        { selected: false, unavailable: false },
      ],
      selectedTotalItems: 1,
    }),
    "ready"
  );

  // Legacy payload without selected_total_items and without explicit `selected` defaults to selected
  assert.equal(
    resolveCheckoutCartGate({
      items: [{ unavailable: false }],
    }),
    "ready"
  );

  // Only unavailable items -> only_unavailable
  assert.equal(
    resolveCheckoutCartGate({
      items: [{ selected: true, unavailable: true }],
      selectedTotalItems: 0,
    }),
    "only_unavailable"
  );

  // Empty cart -> empty_cart
  assert.equal(
    resolveCheckoutCartGate({
      items: [],
      selectedTotalItems: 0,
    }),
    "empty_cart"
  );

  // Uncertain pending checkout whose selected items were cleared -> order_check_notice takes precedence
  assert.equal(
    resolveCheckoutCartGate({
      items: [{ selected: false, unavailable: false }],
      selectedTotalItems: 0,
      showOrderCheckNotice: true,
    }),
    "order_check_notice"
  );
});
