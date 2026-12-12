import assert from "node:assert/strict";
import test from "node:test";
import { setupRouteTestLoader } from "../../../test-utils/routeLoader.mjs";

const loaderState = setupRouteTestLoader();

const SHOP_ID = "shop-big-1";
const BUYER_ID = "buyer-big-1";
const SITE_HOST = "kho-dai-ly.nexusmart.localhost:3300";

function jsonRes(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeOrder(id, items) {
  return {
    id,
    order_code: `NM-${id}`,
    checkout_group_id: "cg-1",
    buyer_id: BUYER_ID,
    shop_id: SHOP_ID,
    storefront_shop_id: SHOP_ID,
    sales_channel: "STOREFRONT",
    status: "CONFIRMED",
    payment_method: "COD",
    payment_id: "pay-1",
    payment_status: "PENDING",
    subtotal_vnd: 320000,
    flash_sale_discount_vnd: 0,
    shop_voucher_discount_vnd: 0,
    platform_voucher_discount_vnd: 0,
    freeship_discount_vnd: 0,
    coins_discount_vnd: 0,
    shipping_fee_vnd: 30000,
    total_payable_vnd: 350000,
    carrier_code: "GHN",
    tracking_code: "",
    cancel_reason: "",
    items,
    timeline: [],
  };
}

function makeLineItem(overrides = {}) {
  return {
    id: "oi-1",
    sku_id: "sku-off-501",
    product_id: "prod-off-501",
    product_name: "Bình giữ nhiệt 1L",
    sku_name: "Bạc / 1L",
    unit_price_vnd: 320000,
    effective_unit_price_vnd: 320000,
    quantity: 1,
    line_total_vnd: 320000,
    ...overrides,
  };
}

function makeGwProduct(overrides = {}) {
  return {
    id: "prod-off-501",
    shop_id: SHOP_ID,
    category_id: "cat-gia-dung",
    name: "Bình giữ nhiệt 1L",
    slug: "binh-giu-nhiet-1l",
    images: ["/media/kho/binh-501.webp"],
    status: "APPROVED",
    skus: [
      {
        id: "sku-off-501",
        sku_code: "KHO-501",
        name: "Bạc / 1L",
        attributes: { "Dung tích": "1 lít" },
        price_vnd: 320000,
        available_stock: 15,
        is_active: true,
      },
    ],
    ...overrides,
  };
}

const SITE_SHOP = {
  id: SHOP_ID,
  backendId: SHOP_ID,
  slug: "kho-dai-ly",
  name: "Kho Đại Lý",
  shortName: "Kho Đại Lý",
  city: "",
  provinceCode: "",
  specialty: "",
  foundedYear: 2026,
  responseTime: "",
  fulfillmentRate: "",
  returnPolicy: "",
  warehouseAddress: "",
  story: "",
  accentDot: "#000",
};

const SITE_PRODUCTS = [
  {
    id: "prod-top-1",
    backendId: "prod-top-1",
    slug: "san-pham-top-1",
    name: "Sản phẩm top 1",
    shortName: "Sản phẩm top 1",
    categorySlug: "ao-thun",
    categoryName: "Áo thun",
    shopId: SHOP_ID,
    gender: "unisex",
    price: 150000,
    image: "/media/kho/top-1.webp",
    gallery: ["/media/kho/top-1.webp"],
    colors: [{ code: "mac-dinh", name: "Mặc định", hex: "#000", image: "/media/kho/top-1.webp" }],
    sizes: ["M"],
    skus: [
      {
        skuId: "sku-top-1",
        skuCode: "TOP-1",
        colorCode: "mac-dinh",
        size: "M",
        stock: 10,
        price: 150000,
      },
    ],
    fabric: "",
    gsm: 0,
    fit: "",
    origin: "",
    careGuide: [],
    highlights: [],
    description: "",
    sizeChart: [],
  },
];

const SESSION = {
  user: { id: BUYER_ID, email: "b@example.com", role: "buyer", fullName: "An" },
};

test("off-catalog order SKU lookup in orders.server.ts, account.server.ts, and GET /api/orders/[id]", async (t) => {
  const { fetchBuyerOrder, fetchBuyerOrders } =
    await import("../../../features/account/orders.server.ts");
  const { fetchAccountPageData } = await import("../../../features/account/account.server.ts");
  const { GET: getOrderRoute } = await import("./[id]/route.ts");
  const { ACCESS_COOKIE } = await import("@/lib/server/config");

  const origFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  await t.test(
    "fetchBuyerOrder and fetchBuyerOrders supplement SKU outside siteProducts without loading global 1000 catalog",
    async () => {
      loaderState.cookieJar.clear();
      loaderState.cookieJar.set(ACCESS_COOKIE, "buyer-jwt");
      loaderState.headers = new Headers({ host: SITE_HOST });

      const fetchedUrls = [];
      const order = makeOrder("ord-off-1", [makeLineItem()]);
      globalThis.fetch = async (rawUrl) => {
        const url = new URL(String(rawUrl));
        fetchedUrls.push(`${url.pathname}${url.search}`);
        if (url.pathname === "/api/v1/orders") {
          return jsonRes({ items: [order], total: 1 });
        }
        if (url.pathname === "/api/v1/orders/ord-off-1") {
          return jsonRes({ order });
        }
        if (url.pathname.startsWith("/api/v1/shipping/shipments/")) {
          return jsonRes({ shipment: null, events: [] });
        }
        if (url.pathname === "/api/v1/orders/ord-off-1/return") {
          return jsonRes({ return_request: null });
        }
        if (url.pathname === "/api/v1/orders/ord-off-1/refunds") {
          return jsonRes({ items: [] });
        }
        if (url.pathname === "/api/v1/users/me/addresses") {
          return jsonRes({ addresses: [] });
        }
        if (url.pathname === "/api/v1/categories") {
          return jsonRes({
            categories: [{ id: "cat-gia-dung", slug: "gia-dung", name: "Gia dụng" }],
          });
        }
        if (url.pathname === "/api/v1/products" && url.searchParams.get("sku_ids")) {
          assert.equal(url.searchParams.get("shop_id"), SHOP_ID);
          return jsonRes({ items: [makeGwProduct()], total: 1 });
        }
        throw new Error(`unexpected fetch: ${url.href}`);
      };

      const detail = await fetchBuyerOrder("ord-off-1", SESSION, SHOP_ID, {
        siteProducts: SITE_PRODUCTS,
        siteShop: SITE_SHOP,
      });
      assert.equal(detail.order.items[0].image, "/media/kho/binh-501.webp");
      assert.equal(detail.order.items[0].productSlug, "binh-giu-nhiet-1l");
      assert.equal(detail.order.items[0].variantLabel, "Dung tích: 1 lít");

      const list = await fetchBuyerOrders({
        storefrontShopId: SHOP_ID,
        siteProducts: SITE_PRODUCTS,
        siteShop: SITE_SHOP,
      });
      assert.equal(list.items[0].items[0].image, "/media/kho/binh-501.webp");
      assert.equal(list.items[0].items[0].productSlug, "binh-giu-nhiet-1l");
      assert.equal(
        fetchedUrls.some((u) => u.startsWith("/api/v1/shops")),
        false,
        "must not trigger loadCoreInternal /api/v1/shops when siteProducts is present"
      );
      assert.equal(
        fetchedUrls.some((u) => u.startsWith("/api/v1/products") && !u.includes("sku_ids=")),
        false,
        "must not fetch global 1000 product list when siteProducts is present"
      );
    }
  );

  await t.test(
    "fetchAccountPageData supplements recent order SKU outside siteProducts without loading global 1000 catalog",
    async () => {
      loaderState.cookieJar.clear();
      loaderState.cookieJar.set(ACCESS_COOKIE, "buyer-jwt");
      loaderState.headers = new Headers({ host: SITE_HOST });

      const order = makeOrder("ord-acc-1", [makeLineItem()]);
      globalThis.fetch = async (rawUrl) => {
        const url = new URL(String(rawUrl));
        if (url.pathname === "/api/v1/users/me") return jsonRes({ user: null });
        if (url.pathname === "/api/v1/users/me/addresses") return jsonRes({ addresses: [] });
        if (url.pathname === "/api/v1/orders") return jsonRes({ items: [order], total: 1 });
        if (url.pathname === "/api/v1/shipping/provinces") return jsonRes({ provinces: [] });
        if (url.pathname === "/api/v1/vouchers") return jsonRes({ vouchers: [] });
        if (url.pathname === "/api/v1/notifications/preferences") {
          return jsonRes({ preferences: null });
        }
        if (url.pathname === "/api/v1/notifications") return jsonRes({ items: [], total: 0 });
        if (url.pathname === "/api/v1/categories") {
          return jsonRes({
            categories: [{ id: "cat-gia-dung", slug: "gia-dung", name: "Gia dụng" }],
          });
        }
        if (url.pathname === "/api/v1/products" && url.searchParams.get("sku_ids")) {
          assert.equal(url.searchParams.get("shop_id"), SHOP_ID);
          return jsonRes({ items: [makeGwProduct()], total: 1 });
        }
        throw new Error(`unexpected fetch: ${url.href}`);
      };

      const acc = await fetchAccountPageData(SESSION, {
        shopId: SHOP_ID,
        siteProducts: SITE_PRODUCTS,
        siteShop: SITE_SHOP,
      });
      assert.equal(acc.orders[0].items[0].image, "/media/kho/binh-501.webp");
      assert.equal(acc.orders[0].items[0].productSlug, "binh-giu-nhiet-1l");
      assert.equal(acc.orders[0].items[0].variantLabel, "Dung tích: 1 lít");
    }
  );

  await t.test(
    "absent SKU in gateway response does not throw and preserves fallback line data",
    async () => {
      loaderState.cookieJar.clear();
      loaderState.cookieJar.set(ACCESS_COOKIE, "buyer-jwt");
      loaderState.headers = new Headers({ host: SITE_HOST });

      const order = makeOrder("ord-absent-1", [
        makeLineItem({
          sku_id: "sku-deleted-999",
          product_id: "prod-deleted-999",
          product_name: "Hàng đã ngừng bán",
          sku_name: "Xám / M",
        }),
      ]);
      globalThis.fetch = async (rawUrl) => {
        const url = new URL(String(rawUrl));
        if (url.pathname === "/api/v1/orders/ord-absent-1") return jsonRes({ order });
        if (url.pathname.startsWith("/api/v1/shipping/shipments/")) {
          return jsonRes({ shipment: null, events: [] });
        }
        if (url.pathname === "/api/v1/orders/ord-absent-1/return") {
          return jsonRes({ return_request: null });
        }
        if (url.pathname === "/api/v1/orders/ord-absent-1/refunds") return jsonRes({ items: [] });
        if (url.pathname === "/api/v1/users/me/addresses") return jsonRes({ addresses: [] });
        if (url.pathname === "/api/v1/products" && url.searchParams.get("sku_ids")) {
          return jsonRes({ items: [], total: 0 });
        }
        throw new Error(`unexpected fetch: ${url.href}`);
      };

      const detail = await fetchBuyerOrder("ord-absent-1", SESSION, SHOP_ID, {
        siteProducts: SITE_PRODUCTS,
        siteShop: SITE_SHOP,
      });
      assert.equal(detail.order.items[0].image, "");
      assert.equal(detail.order.items[0].productSlug, "");
      assert.equal(detail.order.items[0].productName, "Hàng đã ngừng bán");
      assert.equal(detail.order.items[0].variantLabel, "Xám / M");
    }
  );

  await t.test(
    "GET /api/orders/[id] maps line item outside top 1000 using supplemented SKU lookup",
    async () => {
      loaderState.cookieJar.clear();
      loaderState.cookieJar.set(ACCESS_COOKIE, "buyer-jwt");
      loaderState.headers = new Headers({ host: SITE_HOST });

      const bffSku = "sku-off-1500";
      const bffProdId = "prod-off-1500";
      const order = makeOrder("ord-bff-1", [
        makeLineItem({ sku_id: bffSku, product_id: bffProdId }),
      ]);

      globalThis.fetch = async (rawUrl) => {
        const url = new URL(String(rawUrl));
        if (url.pathname === "/api/v1/sites/by-host") {
          return jsonRes({
            site: { id: "site-big-1", shop_id: SHOP_ID, status: "PUBLISHED" },
            shop: { status: "ACTIVE" },
          });
        }
        if (url.pathname === "/api/v1/users/me") {
          return jsonRes({
            user: { id: BUYER_ID, email: "b@example.com", role: "buyer", full_name: "An" },
          });
        }
        if (url.pathname === "/api/v1/orders/ord-bff-1") return jsonRes({ order });
        if (url.pathname === "/api/v1/categories") {
          return jsonRes({
            categories: [{ id: "cat-gia-dung", slug: "gia-dung", name: "Gia dụng" }],
          });
        }
        if (url.pathname === "/api/v1/shops") {
          return jsonRes({
            items: [{ id: SHOP_ID, name: "Kho Đại Lý", status: "ACTIVE" }],
            total: 1,
          });
        }
        if (url.pathname === "/api/v1/products" && url.searchParams.get("sku_ids")) {
          assert.equal(url.searchParams.get("shop_id"), SHOP_ID);
          assert.equal(url.searchParams.get("sku_ids"), bffSku);
          return jsonRes({
            items: [
              makeGwProduct({
                id: bffProdId,
                slug: "noi-chien-khong-dau-1500",
                images: ["/media/kho/noi-1500.webp"],
                skus: [
                  {
                    id: bffSku,
                    sku_code: "KHO-1500",
                    name: "Đen / 6L",
                    attributes: { "Dung tích": "6 lít" },
                    price_vnd: 990000,
                    available_stock: 4,
                    is_active: true,
                  },
                ],
              }),
            ],
            total: 1,
          });
        }
        if (url.pathname === "/api/v1/products") {
          // Global catalog (top 1000) does NOT contain prod-off-1500
          return jsonRes({ items: [], total: 0 });
        }
        throw new Error(`unexpected fetch: ${url.href}`);
      };

      const req = new Request(`http://${SITE_HOST}/api/orders/ord-bff-1`, {
        headers: { host: SITE_HOST },
      });
      const res = await getOrderRoute(req, { params: Promise.resolve({ id: "ord-bff-1" }) });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.order.items[0].image, "/media/kho/noi-1500.webp");
      assert.equal(body.order.items[0].productSlug, "noi-chien-khong-dau-1500");
      assert.equal(body.order.items[0].variantLabel, "Dung tích: 6 lít");
    }
  );
});
