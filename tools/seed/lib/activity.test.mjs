import assert from "node:assert/strict";
import crypto from "node:crypto";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { loadActivitySpec, seedActivity } from "./activity.mjs";

/**
 * Simulates backend webhook HMAC-SHA256 verification (H-09):
 * - shipping: services/shipping/internal/webhook/handler.go (VerifySignature: hmac(secret, "{ts}.{rawBody}"))
 * - payment:  services/payment/src/webhook_security.rs (compute_timestamped_hmac_hex(secret, ts, payload))
 * - contract: docs/contracts.md §4.9 (X-Signature = HMAC-SHA256(secret, "{X-Timestamp}.{rawBody}"))
 * Throws HTTP 401 INVALID_SIGNATURE like apiRequest() when signature or timestamp is invalid.
 */
function assertValidWebhookSignature(path, secret, { headers, body, rawBody }) {
  const tsRaw = String(headers?.["X-Timestamp"] || "").trim();
  const ts = Number.parseInt(tsRaw, 10);
  const nowSec = Math.floor(Date.now() / 1000);
  if (!tsRaw || !Number.isFinite(ts) || Math.abs(nowSec - ts) > 300) {
    throw new Error(`POST ${path} failed (HTTP 401): INVALID_TIMESTAMP: missing or stale X-Timestamp`);
  }
  const payload = rawBody ?? JSON.stringify(body);
  const expectedSig = crypto
    .createHmac("sha256", secret)
    .update(`${tsRaw}.${payload}`, "utf8")
    .digest("hex");
  const providedSig = String(headers?.["X-Signature"] || "").trim().toLowerCase();
  if (!providedSig || providedSig !== expectedSig) {
    throw new Error(`POST ${path} failed (HTTP 401): INVALID_SIGNATURE: invalid or missing webhook signature`);
  }
}

function makeBaseSellerMap() {
  return new Map([
    [
      "gom-men-lam-bat-trang",
      {
        backendShop: { id: "shop-gml", slug: "gom-men-lam-bat-trang" },
        subdomain: "gom-men-lam",
        token: "tok-seller-gml",
        skuByCode: new Map([
          ["GML-BH01-L", { id: "sku-gml-1", sku_code: "GML-BH01-L", price_vnd: 450000 }],
          ["GML-AT02-M", { id: "sku-gml-2", sku_code: "GML-AT02-M", price_vnd: 680000 }],
        ]),
        voucherByCode: new Map([
          ["GOMLAM10", { id: "v-gml-10", code: "GOMLAM10", scope: "SHOP" }],
        ]),
      },
    ],
  ]);
}

test("activity skips orders already at target status", async () => {
  const activitySpec = {
    buyers: [
      {
        key: "b01",
        full_name: "Trần Thị Minh",
        email_local: "b01",
        phone: "0912000101",
        coins: 20000,
        address: {
          recipient_name: "Trần Thị Minh",
          phone: "0912000101",
          province: "Thành phố Hà Nội",
          ward: "Phường Ba Đình",
          street: "Số 18 Hoàng Diệu",
        },
      },
    ],
    orders: [
      {
        key: "o01",
        buyer: "b01",
        shop_slug: "gom-men-lam-bat-trang",
        items: [{ sku_code: "GML-BH01-L", quantity: 1 }],
        payment_method: "COD",
        voucher_code: "GOMLAM10",
        target_status: "CONFIRMED",
      },
      {
        key: "o02",
        buyer: "b01",
        shop_slug: "gom-men-lam-bat-trang",
        items: [{ sku_code: "GML-BH01-L", quantity: 1 }],
        payment_method: "ZALOPAY",
        target_status: "SHIPPING_REDELIVERY",
      },
      {
        key: "o03",
        buyer: "b01",
        shop_slug: "gom-men-lam-bat-trang",
        items: [{ sku_code: "GML-AT02-M", quantity: 1 }],
        payment_method: "VIETQR",
        target_status: "DELIVERED",
      },
      {
        key: "o04",
        buyer: "b01",
        shop_slug: "gom-men-lam-bat-trang",
        items: [{ sku_code: "GML-BH01-L", quantity: 1 }],
        payment_method: "COD",
        target_status: "RETURNED",
      },
      {
        key: "o05",
        buyer: "b01",
        shop_slug: "gom-men-lam-bat-trang",
        items: [{ sku_code: "GML-BH01-L", quantity: 1 }],
        payment_method: "VIETQR",
        target_status: "CANCELLED",
      },
    ],
    chats: [
      {
        shop_slug: "gom-men-lam-bat-trang",
        buyer: "b01",
        messages: [
          { from: "buyer", text: "Bình men lam này cao bao nhiêu cm ạ?" },
          { from: "seller", text: "Chào bạn, bình cỡ lớn cao 28 cm ạ." },
        ],
      },
    ],
    moderation_products: [],
  };

  const ordersByIdem = new Map();
  const ordersById = new Map();
  const paymentsById = new Map();
  const shipmentsByOrder = new Map();
  const returnsById = new Map();
  const messagesByConv = new Map();
  const creditedRefs = new Set();
  const transitionCalls = [];
  const shippingTimestamps = [];
  let zalopayCallbacks = 0;
  let seq = 0;
  const zalopayKey2 = "test-zalopay-key2";

  const mockApi = async (method, path, { token, headers, body, rawBody } = {}) => {
    if (method === "POST" && path === "/api/v1/admin/coins/credit") {
      const already = creditedRefs.has(body.reference_id);
      creditedRefs.add(body.reference_id);
      return { status: 200, ok: true, data: { already_credited: already } };
    }
    if (method === "POST" && path === "/api/v1/checkout") {
      const idemKey = headers?.["Idempotency-Key"];
      assert.ok(idemKey?.startsWith("seed-activity-"), `unexpected Idempotency-Key ${idemKey}`);
      if (ordersByIdem.has(idemKey)) {
        const existing = ordersByIdem.get(idemKey);
        return {
          status: 200,
          ok: true,
          data: {
            idempotent_replay: true,
            checkout_group_id: existing.checkout_group_id,
            payment_id: existing.payment_id,
            total_payable_vnd: existing.total_payable_vnd,
            orders: [{ ...existing }],
          },
        };
      }
      if (idemKey === "seed-activity-o01") {
        assert.deepEqual(body.shop_voucher_ids, { "shop-gml": "v-gml-10" });
      }
      const id = `ord-act-${++seq}`;
      const payId = `pay-act-${seq}`;
      const grpId = `grp-act-${seq}`;
      const ord = {
        id,
        checkout_group_id: grpId,
        payment_id: payId,
        payment_method: body.payment_method,
        status: body.payment_method === "COD" ? "CONFIRMED" : "PENDING",
        total_payable_vnd: 450000,
        tracking_code: "",
        return_request_id: "",
        items: body.items.map((it, i) => ({ id: `oi-${seq}-${i + 1}`, sku_id: it.sku_id, quantity: it.quantity })),
      };
      ordersByIdem.set(idemKey, ord);
      ordersById.set(id, ord);
      paymentsById.set(payId, {
        payment_id: payId,
        order_group_id: grpId,
        amount_vnd: ord.total_payable_vnd,
        method: body.payment_method,
        provider_ref: `261201_${payId.replace(/-/g, "")}`,
      });
      return {
        status: 201,
        ok: true,
        data: {
          idempotent_replay: false,
          checkout_group_id: grpId,
          payment_id: payId,
          total_payable_vnd: ord.total_payable_vnd,
          orders: [{ ...ord }],
        },
      };
    }
    if (method === "GET" && path.startsWith("/api/v1/orders/") && !path.includes("/reviews") && !path.includes("/return")) {
      const id = path.split("/")[4];
      return { status: 200, ok: true, data: { order: structuredClone(ordersById.get(id)) } };
    }
    if (method === "GET" && path.startsWith("/api/v1/payments/")) {
      const pid = path.split("/")[4];
      return { status: 200, ok: true, data: { payment: paymentsById.get(pid) } };
    }
    if (method === "POST" && path === "/webhooks/payment") {
      assertValidWebhookSignature(path, "pay-sec", { headers, body, rawBody });
      transitionCalls.push(`POST ${path} ${body.order_group_id}`);
      for (const o of ordersById.values()) {
        if (o.checkout_group_id === body.order_group_id) o.status = "CONFIRMED";
      }
      return { status: 200, ok: true, data: { ok: true } };
    }
    if (method === "POST" && path === "/webhooks/zalopay") {
      transitionCalls.push(`POST ${path}`);
      zalopayCallbacks += 1;
      const expectedMac = crypto.createHmac("sha256", zalopayKey2).update(body.data, "utf8").digest("hex");
      assert.equal(body.mac, expectedMac, "ZaloPay callback MAC must match HMAC-SHA256(key2, data)");
      assert.equal(body.type, 1);
      const parsed = JSON.parse(body.data);
      const pay = [...paymentsById.values()].find((p) => p.provider_ref === parsed.app_trans_id);
      assert.ok(pay, `unknown app_trans_id ${parsed.app_trans_id}`);
      for (const o of ordersById.values()) {
        if (o.payment_id === pay.payment_id) o.status = "CONFIRMED";
      }
      return { status: 200, ok: true, data: { return_code: 1, return_message: "success" } };
    }
    if (method === "POST" && path.endsWith("/confirm")) {
      const id = path.split("/")[5];
      transitionCalls.push(`confirm:${id}`);
      const o = ordersById.get(id);
      o.status = "PREPARING";
      return { status: 200, ok: true, data: { order: structuredClone(o) } };
    }
    if (method === "POST" && path.endsWith("/ship")) {
      const id = path.split("/")[5];
      transitionCalls.push(`ship:${id}`);
      const o = ordersById.get(id);
      o.tracking_code = `GHN-${id}`;
      shipmentsByOrder.set(id, {
        id: `sh-${id}`,
        order_id: id,
        tracking_code: o.tracking_code,
        status: "created",
        redelivery_count: 0,
      });
      return { status: 200, ok: true, data: { order: structuredClone(o), tracking_code: o.tracking_code } };
    }
    if (method === "GET" && path.startsWith("/api/v1/shipping/shipments/")) {
      const id = path.split("/")[5];
      const sh = shipmentsByOrder.get(id);
      return sh ? { status: 200, ok: true, data: { shipment: { ...sh } } } : { status: 404, ok: false, data: null };
    }
    if (method === "POST" && path === "/webhooks/shipping/ghn") {
      assertValidWebhookSignature(path, "ship-sec", { headers, body, rawBody });
      transitionCalls.push(`ship-wh:${body.order_id}:${body.raw_status}`);
      shippingTimestamps.push({ orderId: body.order_id, raw: body.raw_status, ts: Date.parse(body.occurred_at) });
      const o = ordersById.get(body.order_id);
      const sh = shipmentsByOrder.get(body.order_id);
      if (body.raw_status === "delivering") {
        o.status = "SHIPPING";
        sh.status = "delivering";
      } else if (body.raw_status === "delivery_fail") {
        sh.status = "failed";
      } else if (body.raw_status === "delivered") {
        o.status = "DELIVERED";
        sh.status = "delivered";
      }
      return { status: 200, ok: true, data: { ok: true } };
    }
    if (method === "POST" && path.endsWith("/redelivery")) {
      const id = path.split("/")[4];
      transitionCalls.push(`redelivery:${id}`);
      const sh = shipmentsByOrder.get(id);
      assert.equal(sh.status, "failed", "redelivery requires shipment status=failed");
      sh.redelivery_count += 1;
      return { status: 200, ok: true, data: { shipment: { ...sh } } };
    }
    if (method === "POST" && path.endsWith("/cancel")) {
      const id = path.split("/")[4];
      transitionCalls.push(`cancel:${id}`);
      const o = ordersById.get(id);
      o.status = "CANCELLED";
      return { status: 200, ok: true, data: { order: structuredClone(o) } };
    }
    if (method === "POST" && path.endsWith("/return")) {
      const id = path.split("/")[4];
      transitionCalls.push(`return:${id}`);
      const o = ordersById.get(id);
      o.status = "RETURN_REQUESTED";
      o.return_request_id = `ret-${id}`;
      returnsById.set(o.return_request_id, id);
      return { status: 200, ok: true, data: { order: structuredClone(o), return_request_id: o.return_request_id } };
    }
    if (method === "POST" && path.endsWith("/respond")) {
      const retId = path.split("/")[5];
      const id = returnsById.get(retId);
      transitionCalls.push(`return-respond:${id}`);
      const o = ordersById.get(id);
      o.status = "RETURNED";
      return { status: 200, ok: true, data: { ok: true } };
    }
    if (method === "GET" && path.startsWith("/api/v1/chat/conversations?")) {
      return { status: 200, ok: true, data: { items: [] } };
    }
    if (method === "POST" && path === "/api/v1/chat/conversations") {
      return { status: 200, ok: true, data: { conversation: { id: `conv-${body.shop_id}-${token}` } } };
    }
    if (method === "GET" && path.includes("/messages?limit=")) {
      const convId = path.split("/")[5];
      return { status: 200, ok: true, data: { items: messagesByConv.get(convId) || [] } };
    }
    if (method === "POST" && path.endsWith("/messages")) {
      const convId = path.split("/")[5];
      const list = messagesByConv.get(convId) || [];
      list.push(body);
      messagesByConv.set(convId, list);
      return { status: 201, ok: true, data: { message: body } };
    }
    throw new Error(`unexpected call: ${method} ${path}`);
  };

  const runOpts = () => ({
    activitySpec,
    adminToken: "admin-tok",
    shippingDir: {},
    sellerByShopSlug: makeBaseSellerMap(),
    categoryBySlug: new Map(),
    imagesManifest: {},
    imageDir: "/tmp",
    paymentWebhookSecret: "pay-sec",
    shippingWebhookSecret: "ship-sec",
    zalopayKey2,
    zalopayAppId: 1,
    siteRootDomain: "nexusmart.localhost",
    ensureUserFn: async (_adm, u) => {
      assert.equal(u.email, "b01@nexusmart.local");
      assert.equal(u.password, "BuyerDemo123!");
      return { token: "tok-b01", user: { id: "u-b01", email: u.email }, created: true };
    },
    ensureDefaultAddressFn: async () => ({ id: "addr-b01" }),
    ensureBuyerPhoneVerifiedFn: async () => "created",
    apiFn: mockApi,
    pollIntervalMs: 1,
    pollTimeoutMs: 1000,
  });

  const r1 = await seedActivity(runOpts());
  assert.equal(r1.orders.created, 5);
  assert.equal(r1.orders.existing, 0);
  assert.equal(zalopayCallbacks, 1);
  assert.equal(r1.chats.created, 1);

  // Verify SHIPPING_REDELIVERY ended in SHIPPING with redelivery_count=1 and shipment status=delivering.
  const o2 = ordersByIdem.get("seed-activity-o02");
  assert.equal(o2.status, "SHIPPING");
  const sh2 = shipmentsByOrder.get(o2.id);
  assert.equal(sh2.redelivery_count, 1);
  assert.equal(sh2.status, "delivering");
  // Verify monotonic webhook timestamps for o02: delivering < delivery_fail < delivering.
  const o2Ts = shippingTimestamps.filter((x) => x.orderId === o2.id);
  assert.deepEqual(
    o2Ts.map((x) => x.raw),
    ["delivering", "delivery_fail", "delivering"]
  );
  assert.ok(o2Ts[0].ts <= o2Ts[1].ts && o2Ts[1].ts <= o2Ts[2].ts);

  // Advance o03 past DELIVERED -> COMPLETED to verify orders already PAST target status are also skipped!
  ordersByIdem.get("seed-activity-o03").status = "COMPLETED";

  // Rerun: ALL 5 orders are at or past target status -> ZERO transition calls!
  transitionCalls.length = 0;
  const r2 = await seedActivity(runOpts());
  assert.equal(r2.orders.created, 0);
  assert.equal(r2.orders.existing, 5);
  assert.deepEqual(transitionCalls, [], `expected 0 transition calls on rerun, got: ${transitionCalls.join(", ")}`);
  assert.equal(r2.chats.created, 0);
  assert.equal(r2.chats.existing, 1);

  // Never allow creating PENDING orders.
  await assert.rejects(
    () =>
      seedActivity({
        ...runOpts(),
        activitySpec: {
          buyers: activitySpec.buyers,
          orders: [
            {
              key: "o-bad",
              buyer: "b01",
              shop_slug: "gom-men-lam-bat-trang",
              items: [{ sku_code: "GML-BH01-L", quantity: 1 }],
              payment_method: "VIETQR",
              target_status: "PENDING",
            },
          ],
          chats: [],
          moderation_products: [],
        },
      }),
    /PENDING/
  );

  // Missing activity file returns null cleanly.
  assert.equal(loadActivitySpec("/nonexistent/nexusmart/activity.json"), null);
});

test("review only for COMPLETED", async () => {
  // 1. Reject review on non-COMPLETED order BEFORE making any API call.
  const invalidCalls = [];
  await assert.rejects(
    () =>
      seedActivity({
        activitySpec: {
          buyers: [
            {
              key: "b01",
              full_name: "Minh",
              email_local: "b01",
              phone: "0912000101",
              coins: 0,
              address: { recipient_name: "Minh", phone: "0912000101", province: "Hà Nội", ward: "Ba Đình", street: "18 HD" },
            },
          ],
          orders: [
            {
              key: "o-deliv-rev",
              buyer: "b01",
              shop_slug: "gom-men-lam-bat-trang",
              items: [{ sku_code: "GML-BH01-L", quantity: 1 }],
              payment_method: "COD",
              target_status: "DELIVERED",
              review: { rating: 5, comment: "Không hợp lệ vì chưa COMPLETED" },
            },
          ],
          chats: [],
          moderation_products: [],
        },
        adminToken: "admin-tok",
        shippingDir: {},
        sellerByShopSlug: makeBaseSellerMap(),
        categoryBySlug: new Map(),
        imagesManifest: {},
        imageDir: "/tmp",
        paymentWebhookSecret: "s1",
        shippingWebhookSecret: "s2",
        siteRootDomain: "nexusmart.localhost",
        ensureUserFn: async () => {
          invalidCalls.push("ensureUser");
          return { token: "t", user: { id: "u1" }, created: true };
        },
        ensureDefaultAddressFn: async () => ({ id: "a1" }),
        ensureBuyerPhoneVerifiedFn: async () => "existing",
        apiFn: async (m, p) => {
          invalidCalls.push(`${m} ${p}`);
          throw new Error("must not call API when review attached to non-COMPLETED order");
        },
      }),
    /COMPLETED/
  );
  assert.equal(invalidCalls.length, 0, "must reject invalid review before any API call");

  // 2. COMPLETED order creates review with empty image_urls once, and rerun skips it idempotently.
  const ordersById = new Map();
  const reviewsByOrder = new Map();
  let reviewPosts = 0;

  const mockApi = async (method, path, { headers, body, rawBody } = {}) => {
    if (method === "POST" && path === "/api/v1/checkout") {
      let ord = ordersById.get("ord-comp-1");
      const replay = Boolean(ord);
      if (!ord) {
        ord = {
          id: "ord-comp-1",
          status: "CONFIRMED",
          tracking_code: "",
          items: [{ id: "oi-comp-1", sku_id: "sku-gml-1", quantity: 1 }],
        };
        ordersById.set(ord.id, ord);
      }
      return { status: replay ? 200 : 201, ok: true, data: { idempotent_replay: replay, orders: [structuredClone(ord)] } };
    }
    if (method === "GET" && path === "/api/v1/orders/ord-comp-1") {
      return { status: 200, ok: true, data: { order: structuredClone(ordersById.get("ord-comp-1")) } };
    }
    if (method === "POST" && path === "/api/v1/seller/orders/ord-comp-1/confirm") {
      ordersById.get("ord-comp-1").status = "PREPARING";
      return { status: 200, ok: true, data: { order: structuredClone(ordersById.get("ord-comp-1")) } };
    }
    if (method === "POST" && path === "/api/v1/seller/orders/ord-comp-1/ship") {
      ordersById.get("ord-comp-1").tracking_code = "GHN-COMP-1";
      return { status: 200, ok: true, data: { order: structuredClone(ordersById.get("ord-comp-1")), tracking_code: "GHN-COMP-1" } };
    }
    if (method === "POST" && path === "/webhooks/shipping/ghn") {
      assertValidWebhookSignature(path, "s2", { headers, body, rawBody });
      ordersById.get("ord-comp-1").status = "DELIVERED";
      return { status: 200, ok: true, data: { ok: true } };
    }
    if (method === "POST" && path === "/api/v1/orders/ord-comp-1/confirm-received") {
      ordersById.get("ord-comp-1").status = "COMPLETED";
      return { status: 200, ok: true, data: { order: structuredClone(ordersById.get("ord-comp-1")) } };
    }
    if (method === "GET" && path === "/api/v1/orders/ord-comp-1/reviews") {
      return { status: 200, ok: true, data: { reviews: reviewsByOrder.get("ord-comp-1") || [] } };
    }
    if (method === "POST" && path === "/api/v1/orders/ord-comp-1/reviews") {
      reviewPosts += 1;
      assert.equal(body.order_item_id, "oi-comp-1");
      assert.equal(body.rating, 5);
      assert.deepEqual(body.image_urls, [], "review image_urls must be empty");
      const list = reviewsByOrder.get("ord-comp-1") || [];
      list.push({ id: `rev-${reviewPosts}`, ...body });
      reviewsByOrder.set("ord-comp-1", list);
      return { status: 201, ok: true, data: { review: list[list.length - 1] } };
    }
    throw new Error(`unexpected call: ${method} ${path}`);
  };

  const validSpec = {
    buyers: [
      {
        key: "b01",
        full_name: "Minh",
        email_local: "b01",
        phone: "0912000101",
        coins: 0,
        address: { recipient_name: "Minh", phone: "0912000101", province: "Hà Nội", ward: "Ba Đình", street: "18 HD" },
      },
    ],
    orders: [
      {
        key: "o-comp",
        buyer: "b01",
        shop_slug: "gom-men-lam-bat-trang",
        items: [{ sku_code: "GML-BH01-L", quantity: 1 }],
        payment_method: "COD",
        target_status: "COMPLETED",
        review: { rating: 5, comment: "Men lam đẹp, đóng gói rất chắc chắn." },
      },
    ],
    chats: [],
    moderation_products: [],
  };

  const r1 = await seedActivity({
    activitySpec: validSpec,
    adminToken: "admin-tok",
    shippingDir: {},
    sellerByShopSlug: makeBaseSellerMap(),
    categoryBySlug: new Map(),
    imagesManifest: {},
    imageDir: "/tmp",
    paymentWebhookSecret: "s1",
    shippingWebhookSecret: "s2",
    siteRootDomain: "nexusmart.localhost",
    ensureUserFn: async () => ({ token: "tok-b01", user: { id: "u-b01" }, created: false }),
    ensureDefaultAddressFn: async () => ({ id: "addr-b01" }),
    ensureBuyerPhoneVerifiedFn: async () => "existing",
    apiFn: mockApi,
    pollIntervalMs: 1,
    pollTimeoutMs: 1000,
  });
  assert.equal(r1.reviews.created, 1);
  assert.equal(r1.reviews.existing, 0);
  assert.equal(reviewPosts, 1);

  const r2 = await seedActivity({
    activitySpec: validSpec,
    adminToken: "admin-tok",
    shippingDir: {},
    sellerByShopSlug: makeBaseSellerMap(),
    categoryBySlug: new Map(),
    imagesManifest: {},
    imageDir: "/tmp",
    paymentWebhookSecret: "s1",
    shippingWebhookSecret: "s2",
    siteRootDomain: "nexusmart.localhost",
    ensureUserFn: async () => ({ token: "tok-b01", user: { id: "u-b01" }, created: false }),
    ensureDefaultAddressFn: async () => ({ id: "addr-b01" }),
    ensureBuyerPhoneVerifiedFn: async () => "existing",
    apiFn: mockApi,
    pollIntervalMs: 1,
    pollTimeoutMs: 1000,
  });
  assert.equal(r2.reviews.created, 0);
  assert.equal(r2.reviews.existing, 1);
  assert.equal(reviewPosts, 1);
});

test("moderation products end in requested status", async () => {
  const dir = mkdtempSync(join(tmpdir(), "nm-act-mod-"));
  try {
    mkdirSync(join(dir, "gom-men-lam"), { recursive: true });
    writeFileSync(join(dir, "gom-men-lam", "binh-hoa-1.webp"), Buffer.from("webp-mod"));
    const manifest = { "gom-men-lam/binh-hoa-1": { source: "pixabay", id: 501 } };

    const activitySpec = {
      buyers: [],
      orders: [],
      chats: [],
      moderation_products: [
        {
          shop_slug: "gom-men-lam-bat-trang",
          status: "PENDING",
          product: {
            key: "mod-pending-binh",
            name: "Bình hoa gốm chờ duyệt",
            category_slug: "gom-su-my-nghe",
            description: "Mẫu sản phẩm chờ duyệt kiểm duyệt.",
            images: ["gom-men-lam/binh-hoa-1"],
            skus: [
              {
                sku_code: "MOD-GML-PEND-1",
                name: "Cỡ vừa",
                attributes: { "Màu men": "Men lam" },
                price_vnd: 320000,
                stock: 10,
                weight_grams: 800,
                image: "gom-men-lam/binh-hoa-1",
              },
            ],
          },
        },
        {
          shop_slug: "gom-men-lam-bat-trang",
          status: "REJECTED",
          reason: "Thiếu ảnh chụp rõ nhãn xuất xứ làng nghề.",
          product: {
            key: "mod-rejected-dia",
            name: "Đĩa sứ mẫu bị từ chối",
            category_slug: "gom-su-my-nghe",
            description: "Sản phẩm mẫu cần bổ sung thông tin.",
            images: ["gom-men-lam/binh-hoa-1"],
            skus: [
              {
                sku_code: "MOD-GML-REJ-1",
                name: "Đường kính 22 cm",
                attributes: { "Màu men": "Trắng" },
                price_vnd: 180000,
                stock: 5,
                weight_grams: 500,
                image: "gom-men-lam/binh-hoa-1",
              },
            ],
          },
        },
        {
          shop_slug: "gom-men-lam-bat-trang",
          status: "HIDDEN",
          product: {
            key: "mod-hidden-am",
            name: "Ấm trà mẫu tạm ẩn",
            category_slug: "gom-su-my-nghe",
            description: "Sản phẩm mẫu tạm ẩn chờ lô mới.",
            images: ["gom-men-lam/binh-hoa-1"],
            skus: [
              {
                sku_code: "MOD-GML-HID-1",
                name: "Dung tích 350 ml",
                attributes: { "Màu men": "Men rạn" },
                price_vnd: 420000,
                stock: 8,
                weight_grams: 700,
                image: "gom-men-lam/binh-hoa-1",
              },
            ],
          },
        },
      ],
    };

    const products = [];
    const actions = [];

    const mockApi = async (method, path, { token, body, rawBody } = {}) => {
      if (method === "POST" && path === "/api/v1/seller/media") {
        const hash = crypto.createHash("sha256").update(rawBody).digest("hex");
        return { status: 201, ok: true, data: { media: { url: `/media/shops/shop-gml/${hash}.webp` } } };
      }
      if (method === "GET" && path.startsWith("/api/v1/seller/products")) {
        return { status: 200, ok: true, data: { items: products.map((p) => structuredClone(p)), total: products.length } };
      }
      if (method === "POST" && path === "/api/v1/seller/products") {
        const prod = { id: `mp-${products.length + 1}`, shop_id: "shop-gml", status: "PENDING", ...body };
        products.push(prod);
        actions.push(`create:${body.slug}`);
        return { status: 201, ok: true, data: { product: structuredClone(prod) } };
      }
      if (method === "POST" && path.startsWith("/api/v1/admin/products/") && path.endsWith("/review")) {
        assert.equal(token, "admin-tok");
        const id = path.split("/")[5];
        const prod = products.find((p) => p.id === id);
        actions.push(`review:${prod.slug}:${body.decision}`);
        prod.status = body.decision === "APPROVE" ? "APPROVED" : "REJECTED";
        prod.reject_reason = body.reason || "";
        return { status: 200, ok: true, data: { product: structuredClone(prod) } };
      }
      if (method === "PUT" && path.startsWith("/api/v1/seller/products/")) {
        assert.equal(token, "tok-seller-gml");
        const id = path.split("/")[5];
        const prod = products.find((p) => p.id === id);
        // Enforce real backend rule: PENDING -> HIDDEN is 403! Must be APPROVED first.
        if (body.status === "HIDDEN" && prod.status !== "APPROVED" && prod.status !== "OUT_OF_STOCK") {
          return { status: 403, ok: false, data: { error: { code: "FORBIDDEN", message: "cannot hide PENDING product" } } };
        }
        actions.push(`update:${prod.slug}:${body.status}`);
        prod.status = body.status;
        return { status: 200, ok: true, data: { product: structuredClone(prod) } };
      }
      throw new Error(`unexpected call: ${method} ${path}`);
    };

    const run = () =>
      seedActivity({
        activitySpec,
        adminToken: "admin-tok",
        shippingDir: {},
        sellerByShopSlug: makeBaseSellerMap(),
        categoryBySlug: new Map([["gom-su-my-nghe", { id: "cat-gom", slug: "gom-su-my-nghe" }]]),
        imagesManifest: manifest,
        imageDir: dir,
        paymentWebhookSecret: "s1",
        shippingWebhookSecret: "s2",
        siteRootDomain: "nexusmart.localhost",
        ensureUserFn: async () => assert.fail("no buyers"),
        ensureDefaultAddressFn: async () => assert.fail("no buyers"),
        ensureBuyerPhoneVerifiedFn: async () => assert.fail("no buyers"),
        apiFn: mockApi,
      });

    const r1 = await run();
    assert.equal(r1.moderationProducts.created, 3);
    assert.equal(r1.moderationProducts.existing, 0);

    const bySlug = new Map(products.map((p) => [p.slug, p]));
    assert.equal(bySlug.get("mod-pending-binh")?.status, "PENDING");
    assert.equal(bySlug.get("mod-rejected-dia")?.status, "REJECTED");
    assert.equal(bySlug.get("mod-rejected-dia")?.reject_reason, "Thiếu ảnh chụp rõ nhãn xuất xứ làng nghề.");
    assert.equal(bySlug.get("mod-hidden-am")?.status, "HIDDEN");
    assert.deepEqual(actions, [
      "create:mod-pending-binh",
      "create:mod-rejected-dia",
      "review:mod-rejected-dia:REJECT",
      "create:mod-hidden-am",
      "review:mod-hidden-am:APPROVE",
      "update:mod-hidden-am:HIDDEN",
    ]);

    // Rerun is completely idempotent: 0 creates, 0 reviews, 0 updates.
    actions.length = 0;
    const r2 = await run();
    assert.equal(r2.moderationProducts.created, 0);
    assert.equal(r2.moderationProducts.existing, 3);
    assert.deepEqual(actions, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("activity rejects non-SHOP voucher_code on STOREFRONT without admin fallback", async () => {
  let checkoutCalled = false;
  await assert.rejects(
    () =>
      seedActivity({
        activitySpec: {
          buyers: [
            {
              key: "b01",
              full_name: "Minh",
              email_local: "b01",
              phone: "0912000101",
              coins: 0,
              address: {
                recipient_name: "Minh",
                phone: "0912000101",
                province: "Hà Nội",
                ward: "Ba Đình",
                street: "18 HD",
              },
            },
          ],
          orders: [
            {
              key: "o-plat-voucher",
              buyer: "b01",
              shop_slug: "gom-men-lam-bat-trang",
              items: [{ sku_code: "GML-BH01-L", quantity: 1 }],
              payment_method: "COD",
              voucher_code: "NEXUS30",
              target_status: "CONFIRMED",
            },
          ],
          chats: [],
          moderation_products: [],
        },
        adminToken: "admin-tok",
        shippingDir: {},
        sellerByShopSlug: makeBaseSellerMap(),
        categoryBySlug: new Map(),
        adminVoucherByCode: new Map([["NEXUS30", { id: "v-plat-30", code: "NEXUS30", scope: "PLATFORM" }]]),
        imagesManifest: {},
        imageDir: "/tmp",
        paymentWebhookSecret: "s1",
        shippingWebhookSecret: "s2",
        siteRootDomain: "nexusmart.localhost",
        ensureUserFn: async () => ({ token: "tok-b01", user: { id: "u-b01" }, created: false }),
        ensureDefaultAddressFn: async () => ({ id: "addr-b01" }),
        ensureBuyerPhoneVerifiedFn: async () => "existing",
        apiFn: async (method, path) => {
          if (method === "POST" && path === "/api/v1/checkout") {
            checkoutCalled = true;
            return {
              status: 201,
              ok: true,
              data: { idempotent_replay: false, orders: [{ id: "ord-1", status: "CONFIRMED" }] },
            };
          }
          throw new Error(`unexpected call: ${method} ${path}`);
        },
      }),
    (err) => {
      assert.match(err.message, /o-plat-voucher/);
      assert.match(err.message, /NEXUS30/);
      return true;
    }
  );
  assert.equal(checkoutCalled, false, "must reject non-SHOP voucher before calling /api/v1/checkout");
});

test("activity warns and counts mismatched orders without throwing when actual status diverges from target", async () => {
  const warnings = [];
  const origWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(" "));
  try {
    const res = await seedActivity({
      activitySpec: {
        buyers: [
          {
            key: "b01",
            full_name: "Minh",
            email_local: "b01",
            phone: "0912000101",
            coins: 0,
            address: {
              recipient_name: "Minh",
              phone: "0912000101",
              province: "Hà Nội",
              ward: "Ba Đình",
              street: "18 HD",
            },
          },
        ],
        orders: [
          {
            key: "o-watchdog-cancelled",
            buyer: "b01",
            shop_slug: "gom-men-lam-bat-trang",
            items: [{ sku_code: "GML-BH01-L", quantity: 1 }],
            payment_method: "COD",
            target_status: "CONFIRMED",
          },
          {
            key: "o-redeliv-cancelled",
            buyer: "b01",
            shop_slug: "gom-men-lam-bat-trang",
            items: [{ sku_code: "GML-BH01-L", quantity: 1 }],
            payment_method: "COD",
            target_status: "SHIPPING_REDELIVERY",
          },
          {
            key: "o-return-missing-id",
            buyer: "b01",
            shop_slug: "gom-men-lam-bat-trang",
            items: [{ sku_code: "GML-BH01-L", quantity: 1 }],
            payment_method: "COD",
            target_status: "RETURNED",
          },
        ],
        chats: [],
        moderation_products: [],
      },
      adminToken: "admin-tok",
      shippingDir: {},
      sellerByShopSlug: makeBaseSellerMap(),
      categoryBySlug: new Map(),
      imagesManifest: {},
      imageDir: "/tmp",
      paymentWebhookSecret: "s1",
      shippingWebhookSecret: "s2",
      siteRootDomain: "nexusmart.localhost",
      ensureUserFn: async () => ({ token: "tok-b01", user: { id: "u-b01" }, created: false }),
      ensureDefaultAddressFn: async () => ({ id: "addr-b01" }),
      ensureBuyerPhoneVerifiedFn: async () => "existing",
      apiFn: async (method, path, { headers } = {}) => {
        if (method === "POST" && path === "/api/v1/checkout") {
          const idem = headers?.["Idempotency-Key"];
          if (idem === "seed-activity-o-watchdog-cancelled") {
            return {
              status: 200,
              ok: true,
              data: { idempotent_replay: true, orders: [{ id: "ord-wd-1", status: "CANCELLED" }] },
            };
          }
          if (idem === "seed-activity-o-redeliv-cancelled") {
            return {
              status: 200,
              ok: true,
              data: { idempotent_replay: true, orders: [{ id: "ord-wd-2", status: "CANCELLED" }] },
            };
          }
          if (idem === "seed-activity-o-return-missing-id") {
            return {
              status: 200,
              ok: true,
              data: { idempotent_replay: true, orders: [{ id: "ord-ret-3", status: "RETURN_REQUESTED" }] },
            };
          }
        }
        if (method === "GET" && path === "/api/v1/orders/ord-wd-1") {
          return { status: 200, ok: true, data: { order: { id: "ord-wd-1", status: "CANCELLED" } } };
        }
        if (method === "GET" && path === "/api/v1/orders/ord-wd-2") {
          return { status: 200, ok: true, data: { order: { id: "ord-wd-2", status: "CANCELLED" } } };
        }
        if (method === "GET" && path === "/api/v1/orders/ord-ret-3") {
          return {
            status: 200,
            ok: true,
            data: { order: { id: "ord-ret-3", status: "RETURN_REQUESTED", return_request_id: "" } },
          };
        }
        if (method === "GET" && path === "/api/v1/orders/ord-ret-3/return") {
          return { status: 200, ok: true, data: { return_request: null } };
        }
        throw new Error(`unexpected call: ${method} ${path}`);
      },
      pollIntervalMs: 1,
      pollTimeoutMs: 200,
    });

    assert.equal(res.orders.mismatched, 3);
    assert.equal(res.orders.existing, 0);
    assert.equal(res.orders.created, 0);
    assert.ok(
      warnings.some((w) => w.includes("o-watchdog-cancelled") && w.includes("CONFIRMED") && w.includes("CANCELLED")),
      `expected warning for o-watchdog-cancelled, got: ${warnings.join(" | ")}`
    );
    assert.ok(
      warnings.some((w) => w.includes("o-redeliv-cancelled") && w.includes("SHIPPING_REDELIVERY") && w.includes("CANCELLED")),
      `expected warning for o-redeliv-cancelled, got: ${warnings.join(" | ")}`
    );
    assert.ok(
      warnings.some((w) => w.includes("o-return-missing-id") && w.includes("RETURNED") && w.includes("RETURN_REQUESTED")),
      `expected warning for o-return-missing-id, got: ${warnings.join(" | ")}`
    );
    assert.ok(
      warnings.some((w) => w.includes("3") && /mismatch/i.test(w)),
      `expected total mismatched summary warning, got: ${warnings.join(" | ")}`
    );
  } finally {
    console.warn = origWarn;
  }
});

test("activity ignores DELETED vouchers and rejects PAUSED shop voucher before checkout", async () => {
  let checkoutCalled = false;
  const sellerMap = makeBaseSellerMap();
  sellerMap.get("gom-men-lam-bat-trang").voucherByCode = new Map([
    ["PAUSED10", { id: "v-paused", code: "PAUSED10", scope: "SHOP", status: "PAUSED" }],
  ]);

  await assert.rejects(
    () =>
      seedActivity({
        activitySpec: {
          buyers: [
            {
              key: "b01",
              full_name: "Minh",
              email_local: "b01",
              phone: "0912000101",
              coins: 0,
              address: {
                recipient_name: "Minh",
                phone: "0912000101",
                province: "Hà Nội",
                ward: "Ba Đình",
                street: "18 HD",
              },
            },
          ],
          orders: [
            {
              key: "o-paused-v",
              buyer: "b01",
              shop_slug: "gom-men-lam-bat-trang",
              items: [{ sku_code: "GML-BH01-L", quantity: 1 }],
              payment_method: "COD",
              voucher_code: "PAUSED10",
              target_status: "CONFIRMED",
            },
          ],
          chats: [],
          moderation_products: [],
        },
        adminToken: "admin-tok",
        shippingDir: {},
        sellerByShopSlug: sellerMap,
        categoryBySlug: new Map(),
        imagesManifest: {},
        imageDir: "/tmp",
        paymentWebhookSecret: "s1",
        shippingWebhookSecret: "s2",
        siteRootDomain: "nexusmart.localhost",
        ensureUserFn: async () => ({ token: "tok-b01", user: { id: "u-b01" }, created: false }),
        ensureDefaultAddressFn: async () => ({ id: "addr-b01" }),
        ensureBuyerPhoneVerifiedFn: async () => "existing",
        apiFn: async (method, path) => {
          if (method === "POST" && path === "/api/v1/checkout") {
            checkoutCalled = true;
          }
          throw new Error(`unexpected call: ${method} ${path}`);
        },
      }),
    /PAUSED10/
  );
  assert.equal(checkoutCalled, false);
});

test("T33: seedActivity moderation_products uses fallback PNG in dev with empty imageDir and fails in prod", async () => {
  const emptyDir = mkdtempSync(join(tmpdir(), "nm-act-empty-"));
  try {
    const manifest = {
      "gom-men-lam/lo-men-ran-ngoc": { source: "pixabay", id: 101 },
    };
    const modSpec = {
      buyers: [],
      orders: [],
      chats: [],
      moderation_products: [
        {
          shop_slug: "gom-men-lam-bat-trang",
          status: "PENDING",
          product: {
            key: "lo-men-ran-pending",
            slug: "lo-men-ran-pending",
            name: "Lọ men rạn chờ duyệt",
            category_slug: "gom-su-my-nghe",
            description: "Mô tả sản phẩm chờ duyệt.",
            images: ["gom-men-lam/lo-men-ran-ngoc"],
            skus: [
              {
                sku_code: "GML-MOD-01",
                name: "Tiêu chuẩn",
                price_vnd: 250000,
                stock: 5,
                weight_grams: 600,
                image: "gom-men-lam/lo-men-ran-ngoc",
              },
            ],
          },
        },
      ],
    };
    const sellerMap = new Map([
      [
        "gom-men-lam-bat-trang",
        {
          token: "tok-seller",
          backendShop: { id: "shop-gml" },
          skuByCode: new Map(),
          voucherByCode: new Map(),
        },
      ],
    ]);
    const categoryBySlug = new Map([["gom-su-my-nghe", { id: "cat-1", slug: "gom-su-my-nghe" }]]);

    // 1. Prod profile -> throws missing image key error.
    await assert.rejects(
      () =>
        seedActivity({
          activitySpec: modSpec,
          adminToken: "admin-tok",
          shippingDir: {},
          sellerByShopSlug: sellerMap,
          categoryBySlug,
          imagesManifest: manifest,
          imageDir: emptyDir,
          profile: "prod",
          paymentWebhookSecret: "s1",
          shippingWebhookSecret: "s2",
          ensureUserFn: async () => assert.fail("not expected"),
          ensureDefaultAddressFn: async () => assert.fail("not expected"),
          ensureBuyerPhoneVerifiedFn: async () => assert.fail("not expected"),
          listAllSellerProductsFn: async () => [],
          apiFn: async () => assert.fail("must not upload in prod"),
        }),
      /missing image keys/i
    );

    // 2. Dev profile -> uploads generated PNG fallback and creates product.
    const uploadedTypes = [];
    const res = await seedActivity({
      activitySpec: modSpec,
      adminToken: "admin-tok",
      shippingDir: {},
      sellerByShopSlug: sellerMap,
      categoryBySlug,
      imagesManifest: manifest,
      imageDir: emptyDir,
      profile: "dev",
      paymentWebhookSecret: "s1",
      shippingWebhookSecret: "s2",
      ensureUserFn: async () => assert.fail("not expected"),
      ensureDefaultAddressFn: async () => assert.fail("not expected"),
      ensureBuyerPhoneVerifiedFn: async () => assert.fail("not expected"),
      listAllSellerProductsFn: async () => [],
      apiFn: async (method, path, opts = {}) => {
        if (method === "POST" && path === "/api/v1/seller/media") {
          uploadedTypes.push(opts.headers["Content-Type"]);
          const hash = crypto.createHash("sha256").update(opts.rawBody).digest("hex");
          return { status: 201, ok: true, data: { media: { url: `/media/shops/shop-gml/${hash}.png` } } };
        }
        if (method === "POST" && path === "/api/v1/seller/products") {
          return { status: 201, ok: true, data: { product: { id: "p-mod-1", status: "PENDING", ...opts.body } } };
        }
        throw new Error(`unexpected call: ${method} ${path}`);
      },
    });
    assert.equal(res.moderationProducts.created, 1);
    assert.equal(res.fallbackImageCount, 1);
    assert.deepEqual(res.fallbackImages, ["gom-men-lam/lo-men-ran-ngoc"]);
    assert.deepEqual(uploadedTypes, ["image/png"]);
  } finally {
    rmSync(emptyDir, { recursive: true, force: true });
  }
});
