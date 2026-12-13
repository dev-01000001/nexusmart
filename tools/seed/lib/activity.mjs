import crypto from "node:crypto";
import { existsSync, readFileSync } from "node:fs";

import {
  cleanPhone,
  listAllSellerProducts as defaultListAllSellerProducts,
  normalizeText,
  pollOrderStatus,
  stripImgPrefix,
} from "./common.mjs";
import { findMissingImageKeys, uploadImage } from "./media.mjs";
import { isIdempotencyKeyConflict, postSignedWebhook } from "./webhook.mjs";

export const DEV_ONLY_ZALOPAY_MOCK_KEY2 = "dev-only-zalopay-mock-key2";
export const DEFAULT_ZALOPAY_MOCK_APP_ID = 1;

export const VALID_ACTIVITY_ORDER_STATUSES = new Set([
  "CONFIRMED",
  "PREPARING",
  "SHIPPING",
  "SHIPPING_REDELIVERY",
  "DELIVERED",
  "COMPLETED",
  "CANCELLED",
  "RETURN_REQUESTED",
  "RETURNED",
]);

const VALID_MODERATION_STATUSES = new Set(["PENDING", "REJECTED", "HIDDEN"]);
const VALID_PAYMENT_METHODS = new Set(["COD", "VIETQR", "ZALOPAY"]);

const MAIN_PATH_RANK = {
  PENDING: 0,
  CONFIRMED: 1,
  PREPARING: 2,
  SHIPPING: 3,
  DELIVERED: 4,
  COMPLETED: 5,
};

function isDirectUrl(val) {
  const s = String(val ?? "").trim();
  return s.startsWith("/") || s.startsWith("https://") || s.startsWith("http://");
}

function deterministicPositiveInt(seedStr) {
  const digest = crypto.createHash("sha256").update(String(seedStr), "utf8").digest();
  // Read 6 unsigned bytes (max ~2.8e14, well within JS Number.MAX_SAFE_INTEGER and positive i64).
  const val = digest.readUIntBE(0, 6);
  return val > 0 ? val : 1;
}

function formatVnDate(ms) {
  const vn = new Date(ms + 7 * 60 * 60 * 1000);
  const y = vn.getUTCFullYear();
  const m = String(vn.getUTCMonth() + 1).padStart(2, "0");
  const d = String(vn.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function loadActivitySpec(activityPath) {
  if (!activityPath || !existsSync(activityPath)) return null;
  const parsed = JSON.parse(readFileSync(activityPath, "utf8"));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`Invalid activity spec at ${activityPath}: expected JSON object`);
  }
  return parsed;
}

export function validateActivitySpec(spec) {
  if (!spec || typeof spec !== "object") {
    throw new Error("activitySpec must be an object");
  }
  for (const order of spec.orders || []) {
    const key = String(order?.key || "").trim();
    const target = String(order?.target_status || "").trim().toUpperCase();
    const method = String(order?.payment_method || "").trim().toUpperCase();
    if (!key) {
      throw new Error("activity order is missing key");
    }
    if (target === "PENDING") {
      throw new Error(`activity order "${key}" must not use target_status "PENDING"`);
    }
    if (!VALID_ACTIVITY_ORDER_STATUSES.has(target)) {
      throw new Error(`activity order "${key}" has unsupported target_status "${order?.target_status}"`);
    }
    if (!VALID_PAYMENT_METHODS.has(method)) {
      throw new Error(`activity order "${key}" has unsupported payment_method "${order?.payment_method}"`);
    }
    if (!Array.isArray(order.items) || order.items.length === 0) {
      throw new Error(`activity order "${key}" must have at least one item`);
    }
    if (order.review !== undefined && order.review !== null) {
      if (target !== "COMPLETED") {
        throw new Error(
          `activity order "${key}" attaches review with target_status="${target}" (review is only valid for COMPLETED orders)`
        );
      }
      const rating = order.review.rating;
      if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
        throw new Error(`activity order "${key}" review rating must be integer 1..5, got ${rating}`);
      }
    }
  }
  for (const mod of spec.moderation_products || []) {
    const status = String(mod?.status || "").trim().toUpperCase();
    if (!VALID_MODERATION_STATUSES.has(status)) {
      throw new Error(
        `activity moderation_product "${mod?.product?.key || mod?.product?.name || ""}" has invalid status "${mod?.status}"`
      );
    }
  }
}

export function isOrderAtOrPastTarget(currentStatus, targetStatus, shipment = null) {
  const cur = String(currentStatus || "").trim().toUpperCase();
  const target = String(targetStatus || "").trim().toUpperCase();

  if (target === "CANCELLED") {
    return cur === "CANCELLED";
  }
  if (target === "RETURN_REQUESTED") {
    return cur === "RETURN_REQUESTED" || cur === "RETURNED";
  }
  if (target === "RETURNED") {
    return cur === "RETURNED";
  }
  if (target === "SHIPPING_REDELIVERY") {
    if (cur === "DELIVERED" || cur === "COMPLETED" || cur === "RETURN_REQUESTED" || cur === "RETURNED") {
      return true;
    }
    if (cur === "SHIPPING") {
      return (
        Boolean(shipment) &&
        Number(shipment.redelivery_count || 0) >= 1 &&
        String(shipment.status || "").trim().toLowerCase() === "delivering"
      );
    }
    return false;
  }

  const targetRank = MAIN_PATH_RANK[target];
  if (targetRank === undefined) return false;
  if (cur === "RETURN_REQUESTED" || cur === "RETURNED") {
    // Return workflow happens after DELIVERED (rank 4), so it is past CONFIRMED..DELIVERED but not COMPLETED.
    return 4.5 >= targetRank;
  }
  const curRank = MAIN_PATH_RANK[cur];
  if (curRank === undefined) return false;
  return curRank >= targetRank;
}

export function recordOrderOutcome(
  counters,
  { orderKey, orderId, targetStatus, actualStatus, shipment = null, isReplay }
) {
  if (!isOrderAtOrPastTarget(actualStatus, targetStatus, shipment)) {
    console.warn(
      `  [warn] Order "${orderKey}" (${orderId || "unknown"}) status mismatch: target=${targetStatus}, actual=${actualStatus}`
    );
    counters.mismatched += 1;
    return false;
  }
  if (isReplay) counters.existing += 1;
  else counters.created += 1;
  return true;
}

async function resolveSellerSkuMap(sellerEntry, listAllSellerProductsFn, apiFn) {
  if (sellerEntry.skuByCode instanceof Map && sellerEntry.skuByCode.size > 0) {
    return sellerEntry.skuByCode;
  }
  const map = new Map();
  const prods = await listAllSellerProductsFn(sellerEntry.token, apiFn);
  for (const p of prods) {
    for (const sku of p?.skus || []) {
      if (sku?.sku_code) {
        map.set(String(sku.sku_code).trim().toUpperCase(), sku);
      }
    }
  }
  sellerEntry.skuByCode = map;
  return map;
}

async function resolveSellerVoucherMap(sellerEntry, apiFn) {
  if (sellerEntry.voucherByCode instanceof Map) {
    return sellerEntry.voucherByCode;
  }
  const res = await apiFn("GET", "/api/v1/seller/vouchers?include_inactive=true", {
    token: sellerEntry.token,
  });
  const map = new Map();
  for (const v of Array.isArray(res.data?.vouchers) ? res.data.vouchers : []) {
    if (String(v?.status || "").trim().toUpperCase() === "DELETED") continue;
    const codeUpper = String(v?.code || "").trim().toUpperCase();
    if (codeUpper) map.set(codeUpper, v);
  }
  sellerEntry.voucherByCode = map;
  return map;
}

async function ensureOrderReview({ apiFn, buyerToken, order, reviewSpec, stats }) {
  if (!reviewSpec) return;
  if (order.status !== "COMPLETED") {
    throw new Error(`Cannot post review for order ${order.id}: status is ${order.status}, expected COMPLETED`);
  }
  const listRes = await apiFn("GET", `/api/v1/orders/${encodeURIComponent(order.id)}/reviews`, {
    token: buyerToken,
  });
  const existingReviews = Array.isArray(listRes.data?.reviews) ? listRes.data.reviews : [];
  const firstItem = Array.isArray(order.items) ? order.items[0] : null;
  const orderItemId = firstItem?.id || "";

  const alreadyReviewed = orderItemId
    ? existingReviews.some((r) => r?.order_item_id === orderItemId)
    : existingReviews.length > 0;
  if (alreadyReviewed) {
    stats.existing += 1;
    return;
  }
  if (!orderItemId) {
    throw new Error(`Cannot post review for order ${order.id}: missing order item id`);
  }

  await apiFn("POST", `/api/v1/orders/${encodeURIComponent(order.id)}/reviews`, {
    token: buyerToken,
    body: {
      order_item_id: orderItemId,
      rating: reviewSpec.rating,
      comment: String(reviewSpec.comment || "").trim(),
      image_urls: [],
    },
  });
  stats.created += 1;
}

async function confirmOnlinePayment({
  apiFn,
  buyer,
  order,
  checkoutData,
  paymentMethod,
  paymentWebhookSecret,
  zalopayKey2,
  zalopayAppId,
  pollIntervalMs,
  pollTimeoutMs,
}) {
  const paymentId = order.payment_id || checkoutData?.payment_id || "";
  const groupId = order.checkout_group_id || checkoutData?.checkout_group_id || "";
  const amountVnd = order.total_payable_vnd || checkoutData?.total_payable_vnd || 0;

  if (paymentMethod === "VIETQR") {
    await postSignedWebhook(
      apiFn,
      "/webhooks/payment",
      {
        provider: "vietqr_mock",
        provider_tx_id: `SEED-ACT-PAY-${groupId || order.id}`,
        payment_id: paymentId,
        order_group_id: groupId,
        amount_vnd: amountVnd,
        status: "SUCCEEDED",
        reference: `NEXUSMART ${groupId || order.id}`,
        occurred_at: new Date().toISOString(),
      },
      paymentWebhookSecret
    );
  } else if (paymentMethod === "ZALOPAY") {
    const payRes = await apiFn("GET", `/api/v1/payments/${encodeURIComponent(paymentId)}`, {
      token: buyer.token,
    });
    const pay = payRes.data?.payment || {};
    const appTransId = String(pay.provider_ref || "").trim();
    if (!appTransId) {
      throw new Error(`ZaloPay payment ${paymentId} missing provider_ref (app_trans_id)`);
    }
    const nowMs = Date.now();
    const dataStr = JSON.stringify({
      app_id: zalopayAppId,
      app_trans_id: appTransId,
      app_time: nowMs,
      app_user: buyer.user.id,
      amount: pay.amount_vnd || amountVnd,
      embed_data: "{}",
      item: "[]",
      zp_trans_id: deterministicPositiveInt(`seed-zp-${order.id}`),
      server_time: nowMs,
      channel: 38,
      merchant_user_id: "",
      user_fee_amount: 0,
      discount_amount: 0,
    });
    const mac = crypto.createHmac("sha256", zalopayKey2).update(dataStr, "utf8").digest("hex");
    const zpRes = await apiFn("POST", "/webhooks/zalopay", {
      body: { data: dataStr, mac, type: 1 },
    });
    if (
      zpRes.data &&
      typeof zpRes.data.return_code === "number" &&
      zpRes.data.return_code !== 1
    ) {
      throw new Error(
        `POST /webhooks/zalopay rejected (return_code=${zpRes.data.return_code}): ${zpRes.data.return_message || "unknown error"}`
      );
    }
  }

  return pollOrderStatus(
    apiFn,
    buyer.token,
    order.id,
    ["CONFIRMED", "PREPARING", "SHIPPING", "DELIVERED", "COMPLETED", "RETURN_REQUESTED", "RETURNED"],
    { intervalMs: pollIntervalMs, timeoutMs: pollTimeoutMs }
  );
}

/**
 * Seeds dev-only activity data from tools/seed/data/activity.json:
 * buyers, multi-status orders (COD/VIETQR/ZALOPAY, SHIPPING_REDELIVERY, vouchers),
 * reviews (COMPLETED only), chats, and moderation_products (PENDING/REJECTED/HIDDEN).
 */
export async function seedActivity({
  activitySpec,
  adminToken,
  shippingDir,
  sellerByShopSlug,
  categoryBySlug,
  imagesManifest = {},
  imageDir,
  profile,
  buyerPassword = "BuyerDemo123!",
  paymentWebhookSecret,
  shippingWebhookSecret,
  zalopayKey2 = DEV_ONLY_ZALOPAY_MOCK_KEY2,
  zalopayAppId = DEFAULT_ZALOPAY_MOCK_APP_ID,
  siteRootDomain = "nexusmart.localhost",
  ensureUserFn,
  ensureDefaultAddressFn,
  ensureBuyerPhoneVerifiedFn,
  uploadImageFn = uploadImage,
  listAllSellerProductsFn = defaultListAllSellerProducts,
  apiFn,
  pollIntervalMs = 250,
  pollTimeoutMs = 15000,
}) {
  validateActivitySpec(activitySpec);

  const normalizedSellerMap = new Map();
  for (const [slug, entry] of sellerByShopSlug || []) {
    normalizedSellerMap.set(String(slug).trim().toLowerCase(), entry);
  }

  const result = {
    buyers: { created: 0, existing: 0 },
    buyerPhoneVerified: { created: 0, existing: 0 },
    coins: { created: 0, existing: 0 },
    orders: { created: 0, existing: 0, mismatched: 0 },
    reviews: { created: 0, existing: 0 },
    chats: { created: 0, existing: 0, skipped: false },
    moderationProducts: { created: 0, existing: 0 },
  };

  // 1. Buyers (email <email_local>@nexusmart.local, BuyerDemo123!, default address, coins, phone verified).
  const buyerByKey = new Map();
  for (const b of activitySpec.buyers || []) {
    const emailLocal = String(b.email_local || b.key).trim().toLowerCase();
    const email = `${emailLocal}@nexusmart.local`;
    const phone = cleanPhone(b.phone);
    const session = await ensureUserFn(adminToken, {
      fullName: b.full_name,
      email,
      phone,
      password: buyerPassword,
    });
    if (session.created) result.buyers.created += 1;
    else result.buyers.existing += 1;

    const addrSpec = b.address;
    const address = await ensureDefaultAddressFn(session.token, shippingDir, {
      recipientName: addrSpec.recipient_name,
      recipientPhone: cleanPhone(addrSpec.phone || phone),
      provinceNameHint: addrSpec.province,
      wardHint: addrSpec.ward,
      streetAddress: addrSpec.street,
    });

    if (Number.isInteger(b.coins) && b.coins > 0) {
      const coinRes = await apiFn("POST", "/api/v1/admin/coins/credit", {
        token: adminToken,
        body: {
          user_id: session.user.id,
          amount: b.coins,
          reason: `Seed activity buyer initial coins (${b.key})`,
          reference_id: `seed:activity-buyer-coins:${b.key}:v1`,
        },
      });
      if (coinRes.data?.already_credited) result.coins.existing += 1;
      else result.coins.created += 1;
    }

    const phoneStatus = await ensureBuyerPhoneVerifiedFn({
      buyerToken: session.token,
      buyerEmail: email,
    });
    if (phoneStatus === "created") result.buyerPhoneVerified.created += 1;
    else result.buyerPhoneVerified.existing += 1;

    buyerByKey.set(b.key, {
      spec: b,
      email,
      token: session.token,
      user: session.user,
      address,
    });
  }

  // 2. Orders + Reviews (COMPLETED only).
  for (const orderSpec of activitySpec.orders || []) {
    const buyer = buyerByKey.get(orderSpec.buyer);
    if (!buyer) {
      throw new Error(`Activity order "${orderSpec.key}" references unknown buyer "${orderSpec.buyer}"`);
    }
    const sellerEntry = normalizedSellerMap.get(String(orderSpec.shop_slug || "").trim().toLowerCase());
    if (!sellerEntry) {
      throw new Error(`Activity order "${orderSpec.key}" references unknown shop_slug "${orderSpec.shop_slug}"`);
    }

    const skuByCode = await resolveSellerSkuMap(sellerEntry, listAllSellerProductsFn, apiFn);
    const items = orderSpec.items.map((it) => {
      const sku = skuByCode.get(String(it.sku_code || "").trim().toUpperCase());
      if (!sku) {
        throw new Error(
          `Activity order "${orderSpec.key}" references unknown sku_code "${it.sku_code}" in shop "${orderSpec.shop_slug}"`
        );
      }
      return { sku_id: sku.id, quantity: it.quantity };
    });

    const voucherFields = {};
    if (orderSpec.voucher_code) {
      const codeUpper = String(orderSpec.voucher_code).trim().toUpperCase();
      const shopVouchers = await resolveSellerVoucherMap(sellerEntry, apiFn);
      const shopVoucher = shopVouchers.get(codeUpper);
      const scope = String(shopVoucher?.scope || "SHOP").trim().toUpperCase();
      const status = String(shopVoucher?.status || "ACTIVE").trim().toUpperCase();
      if (!shopVoucher?.id || scope !== "SHOP" || status !== "ACTIVE" || shopVoucher?.is_active === false) {
        throw new Error(
          `Activity order "${orderSpec.key}" voucher_code "${orderSpec.voucher_code}" is not an active SHOP voucher of shop "${orderSpec.shop_slug}"`
        );
      }
      voucherFields.shop_voucher_ids = { [sellerEntry.backendShop.id]: shopVoucher.id };
    }

    const paymentMethod = String(orderSpec.payment_method).trim().toUpperCase();
    const targetStatus = String(orderSpec.target_status).trim().toUpperCase();
    const idempotencyKey = `seed-activity-${orderSpec.key}`;

    const checkoutRes = await apiFn("POST", "/api/v1/checkout", {
      token: buyer.token,
      headers: { "Idempotency-Key": idempotencyKey },
      body: {
        address_id: buyer.address.id,
        from_cart: false,
        items,
        payment_method: paymentMethod,
        sales_channel: "STOREFRONT",
        storefront_shop_id: sellerEntry.backendShop.id,
        shipping_choices: [
          {
            shop_id: sellerEntry.backendShop.id,
            carrier_code: "ghn",
            service_code: "STANDARD",
          },
        ],
        ...voucherFields,
      },
      allowStatuses: [409],
    });

    if (checkoutRes.status === 409) {
      if (isIdempotencyKeyConflict(checkoutRes)) {
        console.warn(
          `  [warn] Skipping activity order ${orderSpec.key} (${idempotencyKey}): 409 IDEMPOTENCY_KEY_CONFLICT`
        );
        result.orders.existing += 1;
        continue;
      }
      const errCode = checkoutRes.data?.error?.code || "409";
      const errMsg = checkoutRes.data?.error?.message || "conflict";
      throw new Error(`Activity order ${orderSpec.key} checkout failed (HTTP 409): ${errCode}: ${errMsg}`);
    }
    if (checkoutRes.ok === false) {
      const errCode = checkoutRes.data?.error?.code || String(checkoutRes.status || "ERR");
      const errMsg = checkoutRes.data?.error?.message || "checkout failed";
      throw new Error(`Activity order ${orderSpec.key} checkout failed (HTTP ${checkoutRes.status}): ${errCode}: ${errMsg}`);
    }

    const isReplay = Boolean(checkoutRes.data?.idempotent_replay);
    const baseOrder = Array.isArray(checkoutRes.data?.orders) ? checkoutRes.data.orders[0] : null;
    if (!baseOrder?.id) {
      throw new Error(`Activity order ${orderSpec.key}: checkout returned no order`);
    }

    const liveRes = await apiFn("GET", `/api/v1/orders/${encodeURIComponent(baseOrder.id)}`, {
      token: buyer.token,
    });
    let order = liveRes.data?.order || baseOrder;

    let shipment = null;
    if (targetStatus === "SHIPPING_REDELIVERY" && order.status === "SHIPPING") {
      const shRes = await apiFn("GET", `/api/v1/shipping/shipments/${encodeURIComponent(order.id)}`, {
        token: buyer.token,
        allowStatuses: [404],
      });
      if (shRes.status === 200) shipment = shRes.data?.shipment || null;
    }

    if (isOrderAtOrPastTarget(order.status, targetStatus, shipment)) {
      if (isReplay) result.orders.existing += 1;
      else result.orders.created += 1;
      if (targetStatus === "COMPLETED" && orderSpec.review) {
        await ensureOrderReview({
          apiFn,
          buyerToken: buyer.token,
          order,
          reviewSpec: orderSpec.review,
          stats: result.reviews,
        });
      }
      continue;
    }

    // Step 1: Online payment confirmation (VIETQR / ZALOPAY) if PENDING and not targeting CANCELLED.
    if (targetStatus !== "CANCELLED" && order.status === "PENDING") {
      order = await confirmOnlinePayment({
        apiFn,
        buyer,
        order,
        checkoutData: checkoutRes.data,
        paymentMethod,
        paymentWebhookSecret,
        zalopayKey2,
        zalopayAppId,
        pollIntervalMs,
        pollTimeoutMs,
      });
    }

    // Step 2: CANCELLED branch.
    if (targetStatus === "CANCELLED") {
      if (order.status === "PENDING" || order.status === "CONFIRMED") {
        const cancelRes = await apiFn("POST", `/api/v1/orders/${encodeURIComponent(order.id)}/cancel`, {
          token: buyer.token,
          body: { reason: orderSpec.cancel_reason || "Khách hủy đơn mẫu" },
        });
        order = cancelRes.data?.order || order;
      }
      recordOrderOutcome(result.orders, {
        orderKey: orderSpec.key,
        orderId: order.id,
        targetStatus,
        actualStatus: order.status,
        shipment,
        isReplay,
      });
      continue;
    }

    // Step 3: CONFIRMED branch.
    if (targetStatus === "CONFIRMED") {
      recordOrderOutcome(result.orders, {
        orderKey: orderSpec.key,
        orderId: order.id,
        targetStatus,
        actualStatus: order.status,
        shipment,
        isReplay,
      });
      continue;
    }

    // Step 4: Seller confirms -> PREPARING.
    if (order.status === "CONFIRMED") {
      const confRes = await apiFn("POST", `/api/v1/seller/orders/${encodeURIComponent(order.id)}/confirm`, {
        token: sellerEntry.token,
        body: {},
      });
      order = confRes.data?.order || order;
    }

    if (targetStatus === "PREPARING") {
      recordOrderOutcome(result.orders, {
        orderKey: orderSpec.key,
        orderId: order.id,
        targetStatus,
        actualStatus: order.status,
        shipment,
        isReplay,
      });
      continue;
    }

    // Step 5: Seller creates forward shipment.
    if (order.status === "PREPARING" && !order.tracking_code) {
      const shipRes = await apiFn("POST", `/api/v1/seller/orders/${encodeURIComponent(order.id)}/ship`, {
        token: sellerEntry.token,
        body: { carrier_code: "ghn", service_code: "STANDARD" },
      });
      order = shipRes.data?.order || order;
      if (!order.tracking_code && shipRes.data?.tracking_code) {
        order.tracking_code = shipRes.data.tracking_code;
      }
    }

    // Step 6a: SHIPPING branch.
    if (targetStatus === "SHIPPING") {
      if (order.status === "PREPARING") {
        await postSignedWebhook(
          apiFn,
          "/webhooks/shipping/ghn",
          {
            event_id: `seed-act-delivering-${order.id}`,
            tracking_code: order.tracking_code,
            order_id: order.id,
            raw_status: "delivering",
            description: "Bưu tá đang giao kiện hàng mẫu đến người nhận.",
            occurred_at: new Date().toISOString(),
          },
          shippingWebhookSecret
        );
        order = await pollOrderStatus(apiFn, buyer.token, order.id, ["SHIPPING"], {
          intervalMs: pollIntervalMs,
          timeoutMs: pollTimeoutMs,
        });
      }
      recordOrderOutcome(result.orders, {
        orderKey: orderSpec.key,
        orderId: order.id,
        targetStatus,
        actualStatus: order.status,
        shipment,
        isReplay,
      });
      continue;
    }

    // Step 6b: SHIPPING_REDELIVERY branch (delivering -> delivery_fail -> buyer /redelivery -> delivering).
    if (targetStatus === "SHIPPING_REDELIVERY") {
      const baseNow = Date.now();
      const t1 = new Date(baseNow - 3000).toISOString();
      const t2 = new Date(baseNow - 2000).toISOString();
      const t3 = new Date(baseNow - 1000).toISOString();

      if (order.status === "PREPARING") {
        await postSignedWebhook(
          apiFn,
          "/webhooks/shipping/ghn",
          {
            event_id: `seed-act-delivering-1-${order.id}`,
            tracking_code: order.tracking_code,
            order_id: order.id,
            raw_status: "delivering",
            description: "Bưu tá bắt đầu giao hàng lần 1.",
            occurred_at: t1,
          },
          shippingWebhookSecret
        );
        order = await pollOrderStatus(apiFn, buyer.token, order.id, ["SHIPPING"], {
          intervalMs: pollIntervalMs,
          timeoutMs: pollTimeoutMs,
        });
      }

      if (order.status === "SHIPPING") {
        if (!shipment) {
          const shRes = await apiFn("GET", `/api/v1/shipping/shipments/${encodeURIComponent(order.id)}`, {
            token: buyer.token,
            allowStatuses: [404],
          });
          if (shRes.status === 200) shipment = shRes.data?.shipment || null;
        }

        if (Number(shipment?.redelivery_count || 0) === 0) {
          if (String(shipment?.status || "").toLowerCase() !== "failed") {
            await postSignedWebhook(
              apiFn,
              "/webhooks/shipping/ghn",
              {
                event_id: `seed-act-delivery-fail-${order.id}`,
                tracking_code: order.tracking_code,
                order_id: order.id,
                raw_status: "delivery_fail",
                description: "Không liên lạc được với người nhận trong lần giao đầu tiên.",
                occurred_at: t2,
              },
              shippingWebhookSecret
            );
          }
          const preferredDate = formatVnDate(baseNow + 24 * 60 * 60 * 1000);
          const redelivRes = await apiFn("POST", `/api/v1/orders/${encodeURIComponent(order.id)}/redelivery`, {
            token: buyer.token,
            body: {
              preferred_date: preferredDate,
              note: "Nhờ bưu tá gọi trước khi giao lại.",
            },
          });
          shipment = redelivRes.data?.shipment || shipment;
        }

        if (String(shipment?.status || "").toLowerCase() !== "delivering") {
          await postSignedWebhook(
            apiFn,
            "/webhooks/shipping/ghn",
            {
              event_id: `seed-act-redelivering-${order.id}`,
              tracking_code: order.tracking_code,
              order_id: order.id,
              raw_status: "delivering",
              description: "Bưu tá đang giao lại kiện hàng lần 2.",
              occurred_at: t3,
            },
            shippingWebhookSecret
          );
          const shAfter = await apiFn("GET", `/api/v1/shipping/shipments/${encodeURIComponent(order.id)}`, {
            token: buyer.token,
            allowStatuses: [404],
          });
          if (shAfter.status === 200 && shAfter.data?.shipment) {
            shipment = shAfter.data.shipment;
          } else if (shipment) {
            shipment = { ...shipment, status: "delivering" };
          }
        }
      }

      recordOrderOutcome(result.orders, {
        orderKey: orderSpec.key,
        orderId: order.id,
        targetStatus,
        actualStatus: order.status,
        shipment,
        isReplay,
      });
      continue;
    }

    // Step 7: Deliver parcel for DELIVERED / COMPLETED / RETURN_REQUESTED / RETURNED.
    if (order.status === "PREPARING" || order.status === "SHIPPING") {
      await postSignedWebhook(
        apiFn,
        "/webhooks/shipping/ghn",
        {
          event_id: `seed-act-delivered-${order.id}`,
          tracking_code: order.tracking_code,
          order_id: order.id,
          raw_status: "delivered",
          description: "Giao hàng thành công (đơn mẫu).",
          occurred_at: new Date().toISOString(),
        },
        shippingWebhookSecret
      );
      order = await pollOrderStatus(
        apiFn,
        buyer.token,
        order.id,
        ["DELIVERED", "COMPLETED", "RETURN_REQUESTED", "RETURNED"],
        { intervalMs: pollIntervalMs, timeoutMs: pollTimeoutMs }
      );
    }

    if (targetStatus === "DELIVERED") {
      recordOrderOutcome(result.orders, {
        orderKey: orderSpec.key,
        orderId: order.id,
        targetStatus,
        actualStatus: order.status,
        shipment,
        isReplay,
      });
      continue;
    }

    // Step 8: COMPLETED branch (+ optional review).
    if (targetStatus === "COMPLETED") {
      if (order.status === "DELIVERED") {
        const compRes = await apiFn(
          "POST",
          `/api/v1/orders/${encodeURIComponent(order.id)}/confirm-received`,
          { token: buyer.token, body: {} }
        );
        order = compRes.data?.order || order;
      }
      if (order.status === "COMPLETED" && orderSpec.review) {
        await ensureOrderReview({
          apiFn,
          buyerToken: buyer.token,
          order,
          reviewSpec: orderSpec.review,
          stats: result.reviews,
        });
      }
      recordOrderOutcome(result.orders, {
        orderKey: orderSpec.key,
        orderId: order.id,
        targetStatus,
        actualStatus: order.status,
        shipment,
        isReplay,
      });
      continue;
    }

    // Step 9: RETURN_REQUESTED & RETURNED branches.
    let returnRequestId = order.return_request_id || "";
    if (order.status === "DELIVERED") {
      const retRes = await apiFn("POST", `/api/v1/orders/${encodeURIComponent(order.id)}/return`, {
        token: buyer.token,
        body: {
          reason: orderSpec.return_reason || "Yêu cầu trả hàng đơn mẫu.",
          evidence_urls: [],
        },
      });
      order = retRes.data?.order || order;
      returnRequestId = retRes.data?.return_request_id || order.return_request_id || "";
    }

    if (targetStatus === "RETURNED" && order.status === "RETURN_REQUESTED") {
      if (!returnRequestId) {
        const retGet = await apiFn("GET", `/api/v1/orders/${encodeURIComponent(order.id)}/return`, {
          token: buyer.token,
        });
        returnRequestId = retGet.data?.return_request?.id || "";
      }
      if (returnRequestId) {
        await apiFn("POST", `/api/v1/seller/returns/${encodeURIComponent(returnRequestId)}/respond`, {
          token: sellerEntry.token,
          body: {
            decision: "ACCEPT_REFUND",
            note: orderSpec.seller_return_note || "Cửa hàng chấp nhận hoàn tiền đơn mẫu.",
          },
        });
        order = await pollOrderStatus(apiFn, buyer.token, order.id, ["RETURNED"], {
          intervalMs: pollIntervalMs,
          timeoutMs: pollTimeoutMs,
        });
      }
    }

    recordOrderOutcome(result.orders, {
      orderKey: orderSpec.key,
      orderId: order.id,
      targetStatus,
      actualStatus: order.status,
      shipment,
      isReplay,
    });
  }

  if (result.orders.mismatched > 0) {
    console.warn(`  [warn] Activity orders mismatched total: ${result.orders.mismatched}`);
  }

  // 3. Chats.
  const chatSpecs = Array.isArray(activitySpec.chats) ? activitySpec.chats : [];
  if (chatSpecs.length > 0) {
    const firstBuyer = buyerByKey.get(chatSpecs[0].buyer);
    if (firstBuyer) {
      const probe = await apiFn("GET", "/api/v1/chat/conversations?page=1&page_size=1", {
        token: firstBuyer.token,
        allowStatuses: [404, 502, 503],
      });
      if (probe.status !== 200) {
        result.chats.skipped = true;
      } else {
        for (const chat of chatSpecs) {
          const buyer = buyerByKey.get(chat.buyer);
          const sellerEntry = normalizedSellerMap.get(String(chat.shop_slug || "").trim().toLowerCase());
          if (!buyer || !sellerEntry) {
            throw new Error(`Activity chat references unknown buyer "${chat.buyer}" or shop "${chat.shop_slug}"`);
          }
          const sub = sellerEntry.subdomain || sellerEntry.backendShop.slug || chat.shop_slug;
          const convRes = await apiFn("POST", "/api/v1/chat/conversations", {
            token: buyer.token,
            body: {
              shop_id: sellerEntry.backendShop.id,
              site_host: `${sub}.${siteRootDomain}`,
            },
          });
          const conv = convRes.data?.conversation;
          if (!conv?.id) {
            throw new Error(`POST /api/v1/chat/conversations for ${chat.shop_slug}/${chat.buyer} returned no conversation`);
          }
          const msgListRes = await apiFn(
            "GET",
            `/api/v1/chat/conversations/${encodeURIComponent(conv.id)}/messages?limit=50`,
            { token: buyer.token }
          );
          const existingItems = Array.isArray(msgListRes.data?.items) ? msgListRes.data.items : [];
          if (existingItems.length === 0) {
            const messages = Array.isArray(chat.messages) ? chat.messages : [];
            for (let i = 0; i < messages.length; i += 1) {
              const m = messages[i];
              const senderToken = String(m.from || "").toLowerCase() === "seller" ? sellerEntry.token : buyer.token;
              await apiFn("POST", `/api/v1/chat/conversations/${encodeURIComponent(conv.id)}/messages`, {
                token: senderToken,
                body: {
                  kind: "text",
                  body: m.text,
                  client_msg_id: `seed-activity-chat-${chat.shop_slug}-${chat.buyer}-${i + 1}`,
                },
              });
            }
            result.chats.created += 1;
          } else {
            result.chats.existing += 1;
          }
        }
      }
    }
  }

  const allowFallback = profile === "dev";
  const fallbackImageKeys = new Set();

  // 4. Moderation products (PENDING, REJECTED with reason, HIDDEN via APPROVE -> seller HIDDEN).
  const sellerProductsCache = new Map();
  const getSellerProducts = async (slug, sellerEntry) => {
    if (!sellerProductsCache.has(slug)) {
      const list = await listAllSellerProductsFn(sellerEntry.token, apiFn);
      sellerProductsCache.set(slug, list);
    }
    return sellerProductsCache.get(slug);
  };

  for (const modSpec of activitySpec.moderation_products || []) {
    const slugKey = String(modSpec.shop_slug || "").trim().toLowerCase();
    const sellerEntry = normalizedSellerMap.get(slugKey);
    if (!sellerEntry) {
      throw new Error(`Activity moderation_product references unknown shop_slug "${modSpec.shop_slug}"`);
    }
    const prodSpec = modSpec.product;
    const targetStatus = String(modSpec.status || "").trim().toUpperCase();
    const category = categoryBySlug.get(prodSpec.category_slug);
    if (!category) {
      throw new Error(
        `Activity moderation_product "${prodSpec.key || prodSpec.name}" references unknown category_slug "${prodSpec.category_slug}"`
      );
    }

    const desiredSlug = String(prodSpec.slug || prodSpec.key || "").trim().toLowerCase();
    const existingList = await getSellerProducts(slugKey, sellerEntry);
    const skuCodes = new Set(
      (prodSpec.skus || []).map((s) => String(s.sku_code || "").trim().toUpperCase()).filter(Boolean)
    );

    let backendProd =
      existingList.find((p) => desiredSlug && String(p.slug || "").trim().toLowerCase() === desiredSlug) ||
      existingList.find((p) =>
        (p.skus || []).some((s) => skuCodes.has(String(s.sku_code || "").trim().toUpperCase()))
      ) ||
      existingList.find((p) => normalizeText(p.name) === normalizeText(prodSpec.name)) ||
      null;

    if (backendProd) {
      result.moderationProducts.existing += 1;
    } else {
      // Collect & upload any non-URL image keys sequentially for this shop.
      const rawImgs = [
        ...(prodSpec.images || []),
        ...(prodSpec.skus || []).map((s) => s.image).filter(Boolean),
      ];
      const keysToUpload = [...new Set(rawImgs.filter((x) => !isDirectUrl(x)).map(stripImgPrefix).filter(Boolean))];
      if (keysToUpload.length > 0) {
        const { missing, fallbackKeys } = findMissingImageKeys(keysToUpload, imagesManifest, imageDir, {
          allowFallback,
        });
        if (missing.length > 0) {
          throw new Error(
            `Activity moderation_product "${desiredSlug || prodSpec.name}" missing image keys: ${missing.join(", ")}`
          );
        }
        for (const k of fallbackKeys) fallbackImageKeys.add(k);
      }
      const urlByKey = new Map();
      for (const key of keysToUpload) {
        const uploadedUrl = await uploadImageFn(apiFn, sellerEntry.token, key, imageDir, {
          allowFallback,
          manifest: imagesManifest,
          onFallback: (k) => fallbackImageKeys.add(k),
        });
        urlByKey.set(key, uploadedUrl);
      }
      const resolveImg = (raw) => {
        if (!raw) return "";
        if (isDirectUrl(raw)) return String(raw).trim();
        return urlByKey.get(stripImgPrefix(raw)) || "";
      };

      const images = (prodSpec.images || []).map(resolveImg).filter(Boolean);
      const skus = (prodSpec.skus || []).map((sku) => ({
        sku_code: sku.sku_code,
        name: sku.name,
        attributes: sku.attributes || {},
        price_vnd: sku.price_vnd,
        stock: sku.stock,
        weight_grams: sku.weight_grams,
        image_url: sku.image ? resolveImg(sku.image) : images[0] || "",
      }));

      const createRes = await apiFn("POST", "/api/v1/seller/products", {
        token: sellerEntry.token,
        body: {
          category_id: category.id,
          name: prodSpec.name,
          slug: desiredSlug,
          description: prodSpec.description,
          images,
          skus,
        },
      });
      backendProd = createRes.data.product;
      existingList.push(backendProd);
      result.moderationProducts.created += 1;
    }

    if (targetStatus === "REJECTED" && backendProd.status !== "REJECTED") {
      const revRes = await apiFn("POST", `/api/v1/admin/products/${encodeURIComponent(backendProd.id)}/review`, {
        token: adminToken,
        body: {
          decision: "REJECT",
          reason: modSpec.reason || "Sản phẩm mẫu bị từ chối kiểm duyệt.",
        },
      });
      backendProd = revRes.data?.product || { ...backendProd, status: "REJECTED" };
    } else if (targetStatus === "HIDDEN" && backendProd.status !== "HIDDEN") {
      // Backend forbids seller hiding a PENDING product (403); approve first, then hide as seller.
      if (backendProd.status !== "APPROVED" && backendProd.status !== "OUT_OF_STOCK") {
        const apprRes = await apiFn(
          "POST",
          `/api/v1/admin/products/${encodeURIComponent(backendProd.id)}/review`,
          {
            token: adminToken,
            body: {
              decision: "APPROVE",
              reason: "Duyệt sản phẩm mẫu trước khi chuyển sang tạm ẩn.",
            },
          }
        );
        backendProd = apprRes.data?.product || { ...backendProd, status: "APPROVED" };
      }
      const hideRes = await apiFn("PUT", `/api/v1/seller/products/${encodeURIComponent(backendProd.id)}`, {
        token: sellerEntry.token,
        body: { status: "HIDDEN" },
      });
      backendProd = hideRes.data?.product || { ...backendProd, status: "HIDDEN" };
    }
  }

  result.fallbackImages = [...fallbackImageKeys].sort();
  result.fallbackImageCount = result.fallbackImages.length;

  return result;
}
