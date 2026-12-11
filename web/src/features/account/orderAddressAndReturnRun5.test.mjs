import assert from "node:assert/strict";
import test from "node:test";
import { setupRouteTestLoader } from "../../test-utils/routeLoader.mjs";

const loaderState = setupRouteTestLoader();

const SHOP_ID = "shop-run5-1";
const BUYER_ID = "buyer-run5-1";
const ORDER_ID = "ord-run5-1";

function makeGatewayOrder(overrides = {}) {
  return {
    id: ORDER_ID,
    order_code: "NM-20261211-RUN5",
    checkout_group_id: "cg-run5-1",
    buyer_id: BUYER_ID,
    shop_id: SHOP_ID,
    storefront_shop_id: SHOP_ID,
    sales_channel: "STOREFRONT",
    status: "PENDING",
    payment_method: "VIETQR",
    payment_id: "pay-run5-1",
    payment_status: "PENDING",
    subtotal_vnd: 250000,
    flash_sale_discount_vnd: 0,
    shop_voucher_discount_vnd: 0,
    platform_voucher_discount_vnd: 0,
    freeship_discount_vnd: 0,
    coins_discount_vnd: 0,
    shipping_fee_vnd: 34000,
    total_payable_vnd: 284000,
    carrier_code: "GHN",
    tracking_code: "",
    shipment_job_status: "",
    cancel_reason: "",
    created_at: "2026-12-11T09:00:00Z",
    updated_at: "2026-12-11T09:00:00Z",
    items: [],
    timeline: [],
    ...overrides,
  };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("B26 fetchBuyerOrder loads saved addresses whenever canBuyerUpdateOrderAddressB26 is true (including PENDING VietQR)", async (t) => {
  const { fetchBuyerOrder } = await import("./orders.server.ts");
  const { ACCESS_COOKIE } = await import("@/lib/server/config");

  const origFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  const savedAddresses = [
    {
      id: "addr-1",
      recipient_name: "Nguyễn An",
      recipient_phone: "0901234567",
      province_code: "79",
      province_name: "TP. Hồ Chí Minh",
      ward_code: "26734",
      ward_name: "Phường Bến Nghé",
      street_address: "12 Lê Lợi",
      is_default: true,
    },
    {
      id: "addr-2",
      recipient_name: "Nguyễn An",
      recipient_phone: "0901234567",
      province_code: "01",
      province_name: "Thành phố Hà Nội",
      ward_code: "00001",
      ward_name: "Phường Phúc Xá",
      street_address: "88 Hoàn Kiếm",
      is_default: false,
    },
    {
      id: "addr-3",
      recipient_name: "Nguyễn An",
      recipient_phone: "0901234567",
      province_code: "48",
      province_name: "Thành phố Đà Nẵng",
      ward_code: "20194",
      ward_name: "Phường Hải Châu",
      street_address: "15 Bạch Đằng",
      is_default: false,
    },
  ];

  const session = {
    user: { id: BUYER_ID, email: "an@example.com", role: "buyer", fullName: "Nguyễn An" },
  };
  const siteShop = {
    id: SHOP_ID,
    backendId: SHOP_ID,
    slug: "bach-dang",
    name: "Bạch Đằng",
    city: "TP. Hồ Chí Minh",
    rating: 4.9,
    reviewCount: 10,
    productCount: 1,
    verified: true,
    joinedYear: 2026,
    responseRate: 100,
    tagline: "",
    description: "",
  };
  const siteProducts = [
    {
      id: "prod-1",
      backendId: "prod-1",
      slug: "ao-thun",
      name: "Áo thun",
      shopId: SHOP_ID,
      category: "ao",
      price: 250000,
      originalPrice: 250000,
      rating: 5,
      reviewCount: 1,
      soldCount: 1,
      description: "",
      colors: [{ code: "den", name: "Đen", hex: "#000", image: "" }],
      skus: [
        { skuId: "sku-1", skuCode: "SKU-1", colorCode: "den", size: "M", stock: 5, price: 250000 },
      ],
      images: [],
      tags: [],
    },
  ];

  async function runFetchForOrder(orderOverrides) {
    loaderState.cookieJar.clear();
    loaderState.cookieJar.set(ACCESS_COOKIE, "buyer-jwt");
    loaderState.headers = new Headers();

    let fetchedAddresses = false;
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.endsWith(`/api/v1/orders/${ORDER_ID}`)) {
        return jsonResponse({ order: makeGatewayOrder(orderOverrides) });
      }
      if (u.includes(`/api/v1/shipping/shipments/${ORDER_ID}`)) {
        return jsonResponse({ shipment: null, events: [] });
      }
      if (u.endsWith(`/api/v1/orders/${ORDER_ID}/return`)) {
        return jsonResponse({ return_request: null });
      }
      if (u.endsWith(`/api/v1/orders/${ORDER_ID}/refunds`)) {
        return jsonResponse({ items: [] });
      }
      if (u.endsWith(`/api/v1/orders/${ORDER_ID}/reviews`)) {
        return jsonResponse({ reviews: [] });
      }
      if (u.endsWith("/api/v1/users/me/addresses")) {
        fetchedAddresses = true;
        return jsonResponse({ addresses: savedAddresses });
      }
      throw new Error(`unexpected fetch: ${u}`);
    };

    const res = await fetchBuyerOrder(ORDER_ID, session, SHOP_ID, {
      siteProducts,
      siteShop,
    });
    return { res, fetchedAddresses };
  }

  // PENDING VietQR order: UI allows address edit, so server MUST load saved addresses
  const pendingRes = await runFetchForOrder({ status: "PENDING", payment_method: "VIETQR" });
  assert.equal(pendingRes.fetchedAddresses, true);
  assert.equal(pendingRes.res.addresses.length, 3);
  assert.deepEqual(
    pendingRes.res.addresses.map((a) => a.id),
    ["addr-1", "addr-2", "addr-3"]
  );

  // PREPARING with QUEUED shipment job: UI hides address edit, so server skips fetching addresses
  const queuedRes = await runFetchForOrder({
    status: "PREPARING",
    shipment_job_status: "QUEUED",
  });
  assert.equal(queuedRes.fetchedAddresses, false);
  assert.deepEqual(queuedRes.res.addresses, []);

  // DELIVERED: UI hides address edit, so server skips fetching addresses
  const deliveredRes = await runFetchForOrder({ status: "DELIVERED" });
  assert.equal(deliveredRes.fetchedAddresses, false);
  assert.deepEqual(deliveredRes.res.addresses, []);
});

test("B09 POST /api/orders/[id]/return maps order timeline with return_type immediately", async (t) => {
  const { POST: postReturn } = await import("../../app/api/orders/[id]/return/route.ts");
  const { ACCESS_COOKIE } = await import("@/lib/server/config");

  const origFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  const siteHeaders = {
    host: "bach-dang.nexusmart.localhost:3300",
    origin: "http://bach-dang.nexusmart.localhost:3300",
    "content-type": "application/json",
  };

  async function submitReturn({ returnType, exchangeSkuId, returnRequestResponse }) {
    loaderState.cookieJar.clear();
    loaderState.cookieJar.set(ACCESS_COOKIE, "buyer-jwt");
    loaderState.headers = new Headers(siteHeaders);

    globalThis.fetch = async (url, init = {}) => {
      const u = String(url);
      if (u.includes("/api/v1/sites/by-host")) {
        return jsonResponse({
          site: { id: "site-1", shop_id: SHOP_ID, status: "PUBLISHED" },
          shop: { status: "ACTIVE" },
        });
      }
      if (u.endsWith("/api/v1/users/me")) {
        return jsonResponse({
          user: { id: BUYER_ID, email: "an@example.com", role: "buyer", full_name: "Nguyễn An" },
        });
      }
      if (u.endsWith(`/api/v1/orders/${ORDER_ID}`)) {
        return jsonResponse({ order: makeGatewayOrder({ status: "DELIVERED" }) });
      }
      if (u.endsWith(`/api/v1/orders/${ORDER_ID}/return`) && init.method === "POST") {
        return jsonResponse({
          return_request_id: "ret-1",
          return_request: returnRequestResponse,
          order: makeGatewayOrder({
            status: "RETURN_REQUESTED",
            timeline: [
              {
                id: "t-ret-1",
                from_status: "DELIVERED",
                to_status: "RETURN_REQUESTED",
                actor_role: "buyer",
                note: "Return requested: Đổi size S sang M",
                created_at: "2026-12-11T10:00:00Z",
              },
            ],
          }),
        });
      }
      if (u.endsWith(`/api/v1/orders/${ORDER_ID}/return`)) {
        return jsonResponse({ return_request: returnRequestResponse });
      }
      if (
        u.includes("/api/v1/products") ||
        u.includes("/api/v1/shops") ||
        u.includes("/api/v1/categories")
      ) {
        return jsonResponse({ items: [], shops: [], categories: [] });
      }
      throw new Error(`unexpected fetch: ${u}`);
    };

    const req = new Request(
      `http://bach-dang.nexusmart.localhost:3300/api/orders/${ORDER_ID}/return`,
      {
        method: "POST",
        headers: siteHeaders,
        body: JSON.stringify({
          reason: "Đổi size S sang M",
          return_type: returnType,
          ...(exchangeSkuId ? { exchange_sku_id: exchangeSkuId } : {}),
        }),
      }
    );
    const res = await postReturn(req, { params: Promise.resolve({ id: ORDER_ID }) });
    assert.equal(res.status, 200);
    return res.json();
  }

  // EXCHANGE with return_request returned -> immediate timeline title is "Đã gửi yêu cầu đổi hàng"
  const exBody = await submitReturn({
    returnType: "EXCHANGE",
    exchangeSkuId: "sku-m",
    returnRequestResponse: {
      id: "ret-1",
      order_id: ORDER_ID,
      status: "PENDING",
      goods_received: false,
      return_tracking_code: "",
      return_type: "EXCHANGE",
      events: [{ to_status: "PENDING" }],
    },
  });
  assert.equal(exBody.order.timeline[0].title, "Đã gửi yêu cầu đổi hàng");

  // EXCHANGE even when return_request lookup returns null -> still uses submitted return_type
  const exFallbackBody = await submitReturn({
    returnType: "EXCHANGE",
    exchangeSkuId: "sku-m",
    returnRequestResponse: null,
  });
  assert.equal(exFallbackBody.order.timeline[0].title, "Đã gửi yêu cầu đổi hàng");

  // REFUND preserves "Đã gửi yêu cầu trả hàng/hoàn tiền"
  const refBody = await submitReturn({
    returnType: "REFUND",
    returnRequestResponse: {
      id: "ret-2",
      order_id: ORDER_ID,
      status: "PENDING",
      goods_received: false,
      return_tracking_code: "",
      return_type: "REFUND",
      events: [{ to_status: "PENDING" }],
    },
  });
  assert.equal(refBody.order.timeline[0].title, "Đã gửi yêu cầu trả hàng/hoàn tiền");
});
