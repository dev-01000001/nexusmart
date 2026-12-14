// Unit tests for L-19 (R5-bff-01, 02, 03) pure helpers in checkoutErrors.ts and cartEnrich.ts.
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/commerce/l19-errors.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import * as checkoutErrors from "./checkoutErrors.ts";
import { formatVoucherIneligibleReason, shortVoucherHint } from "./cartEnrich.ts";

const EXPECTED_NEW_USER_WARNING =
  "Mã giảm giá này chỉ áp dụng cho đơn hàng đầu tiên tại cửa hàng. Vui lòng chọn mã giảm giá khác.";

test("R5-bff-03: translatePromotionWarning translates VOUCHER_NEW_USER_ONLY warnings without generic fallback", () => {
  const fromVietnamese = checkoutErrors.translatePromotionWarning(
    "VOUCHER_NEW_USER_ONLY: Mã giảm giá này chỉ áp dụng cho khách hàng lần đầu mua tại cửa hàng."
  );
  assert.equal(fromVietnamese, EXPECTED_NEW_USER_WARNING);

  const fromEnglish = checkoutErrors.translatePromotionWarning(
    "VOUCHER_NEW_USER_ONLY: buyer already has prior order for voucher"
  );
  assert.equal(fromEnglish, EXPECTED_NEW_USER_WARNING);
});

test("R5-bff-03: cartEnrich translates VOUCHER_NEW_USER_ONLY ineligible_reason and shortVoucherHint", () => {
  const baseVoucher = {
    id: "v-new-1",
    code: "NEWUSER10",
    name: "Ưu đãi khách mới",
    scope: "SHOP",
    shop_id: "shop-1",
    discount_type: "PERCENT",
    value_vnd: 0,
    discount_percent: 10,
    max_discount_vnd: 50000,
    min_order_vnd: 300000,
    quota: 100,
    used_count: 5,
    remaining_quota: 95,
    per_user_limit: 1,
    budget_vnd: 0,
    used_budget_vnd: 0,
    is_active: true,
    saved: false,
    eligible: false,
    ineligible_reason: "VOUCHER_NEW_USER_ONLY",
  };
  const now = Date.parse("2026-12-14T12:00:00Z");

  // Above min_order_vnd: must explain new-user-only instead of returning null (eligible).
  assert.equal(
    formatVoucherIneligibleReason(baseVoucher, 400000, now),
    "Mã giảm giá này chỉ áp dụng cho đơn hàng đầu tiên tại cửa hàng."
  );
  assert.equal(shortVoucherHint(baseVoucher, 400000, now), "Khách mới");

  // Below min_order_vnd: must still explain new-user-only (matching backend priority) instead of nudging buyer to spend more.
  assert.equal(
    formatVoucherIneligibleReason(baseVoucher, 100000, now),
    "Mã giảm giá này chỉ áp dụng cho đơn hàng đầu tiên tại cửa hàng."
  );
  assert.equal(shortVoucherHint(baseVoucher, 100000, now), "Khách mới");

  // Prefixed message form is also recognized.
  assert.equal(
    formatVoucherIneligibleReason(
      {
        ...baseVoucher,
        ineligible_reason:
          "VOUCHER_NEW_USER_ONLY: Mã giảm giá này chỉ áp dụng cho khách hàng lần đầu mua tại cửa hàng.",
      },
      400000,
      now
    ),
    "Mã giảm giá này chỉ áp dụng cho đơn hàng đầu tiên tại cửa hàng."
  );
});

test("R5-bff-01/02/03: resolveCheckoutRouteError prioritizes specific error-map messages for canonical codes while preserving generic FAILED_PRECONDITION mapping", () => {
  const newUserDecision = checkoutErrors.resolveCheckoutRouteError({
    kind: "conflict",
    status: 409,
    code: "VOUCHER_NEW_USER_ONLY",
    detail: "VOUCHER_NEW_USER_ONLY: buyer has prior orders",
    safeMessage: EXPECTED_NEW_USER_WARNING,
    safeMessageSpecific: true,
  });
  assert.deepEqual(newUserDecision, {
    action: "respond",
    status: 409,
    code: "VOUCHER_NEW_USER_ONLY",
    message: EXPECTED_NEW_USER_WARNING,
  });

  const invalidPriceDecision = checkoutErrors.resolveCheckoutRouteError({
    kind: "conflict",
    status: 409,
    code: "INVALID_PRICE",
    detail: "INVALID_PRICE: sku sku-1 has invalid price",
    safeMessage: "Giá sản phẩm không hợp lệ. Vui lòng tải lại trang và thử lại.",
    safeMessageSpecific: true,
  });
  assert.deepEqual(invalidPriceDecision, {
    action: "respond",
    status: 409,
    code: "INVALID_PRICE",
    message: "Giá sản phẩm không hợp lệ. Vui lòng tải lại trang và thử lại.",
  });

  // Generic FAILED_PRECONDITION with error-map's broad "voucher" catch-all still goes to mapVoucherError.
  const expiredVoucherDecision = checkoutErrors.resolveCheckoutRouteError({
    kind: "conflict",
    status: 409,
    code: "FAILED_PRECONDITION",
    detail: "voucher OLD10 has expired",
    safeMessage:
      "Mã giảm giá không hợp lệ hoặc đã hết lượt sử dụng. Vui lòng kiểm tra lại hoặc chọn mã khác.",
    safeMessageSpecific: true,
  });
  assert.deepEqual(expiredVoucherDecision, {
    action: "respond",
    status: 409,
    code: "VOUCHER_EXPIRED",
    message: "Mã giảm giá đã hết hạn sử dụng.",
  });
});

test("R5-bff-01/02: resolveFlashSaleQueueRouteError and resolveCartRouteError prioritize specific error-map messages", () => {
  assert.equal(typeof checkoutErrors.resolveFlashSaleQueueRouteError, "function");
  assert.equal(typeof checkoutErrors.resolveCartRouteError, "function");

  const queueFull = checkoutErrors.resolveFlashSaleQueueRouteError({
    kind: "rate_limited",
    status: 429,
    code: "FLASH_SALE_QUEUE_FULL",
    detail: "FLASH_SALE_QUEUE_FULL: Hàng đợi Flash Sale hiện đã đầy. Vui lòng thử lại sau.",
    retryAfter: "15",
    safeMessage: "Hàng chờ Flash Sale đã đầy. Vui lòng thử lại sau ít phút.",
    safeMessageSpecific: true,
  });
  assert.deepEqual(queueFull, {
    action: "respond",
    status: 429,
    code: "FLASH_SALE_QUEUE_FULL",
    message: "Hàng chờ Flash Sale đã đầy. Vui lòng thử lại sau ít phút.",
    retryAfter: "15",
  });

  const queueFullFallback = checkoutErrors.resolveFlashSaleQueueRouteError({
    kind: "rate_limited",
    status: 429,
    code: "FLASH_SALE_QUEUE_FULL",
    detail: "FLASH_SALE_QUEUE_FULL: full",
    retryAfter: undefined,
  });
  assert.deepEqual(queueFullFallback, {
    action: "respond",
    status: 429,
    code: "FLASH_SALE_QUEUE_FULL",
    message: "Hàng chờ Flash Sale đã đầy. Vui lòng thử lại sau ít phút.",
    retryAfter: undefined,
  });

  const queueRateLimited = checkoutErrors.resolveFlashSaleQueueRouteError({
    kind: "rate_limited",
    status: 429,
    code: "RATE_LIMITED",
    detail: "rate limit exceeded",
    retryAfter: "7",
    safeMessage: "Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút.",
    safeMessageSpecific: false,
  });
  assert.deepEqual(queueRateLimited, {
    action: "respond",
    status: 429,
    code: "RATE_LIMITED",
    message: "Bạn thao tác quá nhanh. Vui lòng thử lại sau 7 giây.",
    retryAfter: "7",
  });

  const queueNotActive = checkoutErrors.resolveFlashSaleQueueRouteError({
    kind: "conflict",
    status: 409,
    code: "FLASH_SALE_NOT_ACTIVE",
    detail: "FLASH_SALE_NOT_ACTIVE: not active",
  });
  assert.deepEqual(queueNotActive, {
    action: "respond",
    status: 409,
    code: "FLASH_SALE_NOT_ACTIVE",
    message: "Chương trình Flash Sale chưa bắt đầu hoặc đã kết thúc.",
  });

  const cartLimit = checkoutErrors.resolveCartRouteError({
    kind: "conflict",
    status: 409,
    code: "CART_LIMIT_EXCEEDED",
    detail: "CART_LIMIT_EXCEEDED: cart cannot contain more than 50 distinct items",
    safeMessage:
      "Giỏ hàng đã đạt giới hạn tối đa 50 mặt hàng. Vui lòng xóa bớt sản phẩm trước khi thêm mới.",
    safeMessageSpecific: true,
  });
  assert.deepEqual(cartLimit, {
    action: "respond",
    status: 409,
    code: "CART_LIMIT_EXCEEDED",
    message:
      "Giỏ hàng đã đạt giới hạn tối đa 50 mặt hàng. Vui lòng xóa bớt sản phẩm trước khi thêm mới.",
  });

  const cartInvalidPrice = checkoutErrors.resolveCartRouteError({
    kind: "conflict",
    status: 409,
    code: "INVALID_PRICE",
    detail: "INVALID_PRICE: sku sku-1 has invalid price",
    safeMessage: "Giá sản phẩm không hợp lệ. Vui lòng tải lại trang và thử lại.",
    safeMessageSpecific: true,
  });
  assert.deepEqual(cartInvalidPrice, {
    action: "respond",
    status: 409,
    code: "INVALID_PRICE",
    message: "Giá sản phẩm không hợp lệ. Vui lòng tải lại trang và thử lại.",
  });

  const cartNotFound = checkoutErrors.resolveCartRouteError({
    kind: "not_found",
    status: 404,
    code: "NOT_FOUND",
    detail: "sku sku-1 not found",
    safeMessage: "Không tìm thấy thông tin yêu cầu. Vui lòng kiểm tra lại hoặc tải lại trang.",
    safeMessageSpecific: false,
  });
  assert.deepEqual(cartNotFound, {
    action: "respond",
    status: 404,
    code: "NOT_FOUND",
    message: "Không tìm thấy sản phẩm trong kho.",
  });
});
