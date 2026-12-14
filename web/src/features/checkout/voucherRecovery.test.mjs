import test from "node:test";
import assert from "node:assert/strict";
import { ApiError } from "../../lib/api.ts";
import { mapCheckoutError, mapVoucherError } from "../commerce/checkoutErrors.ts";
import { buildCheckoutPreviewKey, canSubmitCheckoutOrder } from "../commerce/cartEnrich.ts";
import {
  evaluateCheckoutPaymentSubmission,
  pruneInvalidSelectedVoucher,
  resolveCheckoutPhoneVerification,
  resolveCheckoutVoucherFailure,
} from "./helpers.ts";

test("S1: mapVoucherError & mapCheckoutError normalize all strict voucher rejection reasons to VOUCHER_* codes", () => {
  const paused = mapCheckoutError(
    "FAILED_PRECONDITION",
    "voucher ineligible: voucher SALE20 is paused"
  );
  assert.equal(paused.code, "VOUCHER_INACTIVE");
  assert.equal(paused.status, 409);
  assert.doesNotMatch(paused.message, /voucher|FAILED_PRECONDITION/i);

  const notStarted = mapCheckoutError(
    "FAILED_PRECONDITION",
    "voucher ineligible: voucher FUTURE10 has not started"
  );
  assert.equal(notStarted.code, "VOUCHER_NOT_STARTED");
  assert.equal(notStarted.status, 409);

  const categoryMismatch = mapVoucherError(
    "FAILED_PRECONDITION",
    "voucher CAT50 does not apply to any items in the selected categories"
  );
  assert.equal(categoryMismatch.code, "VOUCHER_INVALID");
  assert.equal(categoryMismatch.status, 409);
  assert.match(categoryMismatch.message, /danh mục/i);

  const commitUnavailable = mapCheckoutError(
    "VOUCHER_UNAVAILABLE_ON_COMMIT",
    "VOUCHER_UNAVAILABLE_ON_COMMIT: rules changed"
  );
  assert.equal(commitUnavailable.code, "VOUCHER_UNAVAILABLE_ON_COMMIT");
  assert.equal(commitUnavailable.status, 409);
});

test("S1: resolveCheckoutVoucherFailure drops voucher on VOUCHER_* / exhausted / ineligible / shop-suspended errors and changes preview key", () => {
  const vouchers = [
    { id: "11111111-1111-4111-8111-111111111111", code: "GIAM50K" },
    { id: "22222222-2222-4222-8222-222222222222", code: "SHOP10" },
  ];

  const exhaustedErr = new ApiError(409, "VOUCHER_EXHAUSTED", "Mã giảm giá đã hết lượt sử dụng.");
  const res = resolveCheckoutVoucherFailure({
    error: exhaustedErr,
    selectedVoucherId: "11111111-1111-4111-8111-111111111111",
    vouchers,
  });
  assert.equal(res.shouldDropVoucher, true);
  assert.equal(res.droppedCode, "GIAM50K");
  assert.match(res.message, /GIAM50K/);
  assert.match(res.message, /hết lượt/i);
  assert.match(res.message, /tính lại/i);
  assert.doesNotMatch(res.message, /voucher|11111111/i);

  // Clearing selectedVoucherId changes previewRequestKey so preview recalculates total without voucher
  const keyBefore = buildCheckoutPreviewKey({
    shopId: "shop-1",
    rawSubtotal: 300_000,
    cartItemsSignature: "sku-1:1",
    quotedShippingFee: 25_000,
    voucherId: "11111111-1111-4111-8111-111111111111",
    flashKey: "{}",
  });
  const keyAfter = buildCheckoutPreviewKey({
    shopId: "shop-1",
    rawSubtotal: 300_000,
    cartItemsSignature: "sku-1:1",
    quotedShippingFee: 25_000,
    voucherId: res.shouldDropVoucher ? null : "11111111-1111-4111-8111-111111111111",
    flashKey: "{}",
  });
  assert.notEqual(keyBefore, keyAfter);

  // Shop suspended while voucher is selected drops the voucher and states glossary-compliant reason
  const suspendedRes = resolveCheckoutVoucherFailure({
    error: new ApiError(409, "SHOP_SUSPENDED", "Cửa hàng hiện đang tạm khóa."),
    selectedVoucherId: "22222222-2222-4222-8222-222222222222",
    vouchers,
  });
  assert.equal(suspendedRes.shouldDropVoucher, true);
  assert.equal(suspendedRes.droppedCode, "SHOP10");
  assert.match(suspendedRes.message, /SHOP10/);
  assert.match(suspendedRes.message, /tạm khóa/);
  assert.doesNotMatch(suspendedRes.message, /tạm khoá/);

  // Non-voucher error or no voucher selected must NOT drop voucher
  const oosRes = resolveCheckoutVoucherFailure({
    error: new ApiError(409, "OUT_OF_STOCK", "Sản phẩm vừa hết hàng."),
    selectedVoucherId: "11111111-1111-4111-8111-111111111111",
    vouchers,
  });
  assert.equal(oosRes.shouldDropVoucher, false);

  const noVoucherRes = resolveCheckoutVoucherFailure({
    error: new ApiError(409, "SHOP_SUSPENDED", "Cửa hàng đang tạm khóa."),
    selectedVoucherId: null,
    vouchers,
  });
  assert.equal(noVoucherRes.shouldDropVoucher, false);

  // Flash sale RESOURCE_EXHAUSTED must NOT be misclassified as a voucher failure
  const flashRes = resolveCheckoutVoucherFailure({
    error: new ApiError(429, "RESOURCE_EXHAUSTED", "Suất ưu đãi Flash Sale đã hết lượt."),
    selectedVoucherId: "11111111-1111-4111-8111-111111111111",
    vouchers,
  });
  assert.equal(flashRes.shouldDropVoucher, false);
});

test("L-19 (Vòng 5): resolveCheckoutVoucherFailure explains VOUCHER_NEW_USER_ONLY with exact first-order copy", () => {
  const vouchers = [{ id: "11111111-1111-4111-8111-111111111111", code: "CHAO50K" }];
  const err = new ApiError(
    409,
    "VOUCHER_NEW_USER_ONLY",
    "Mã giảm giá này chỉ áp dụng cho đơn hàng đầu tiên tại cửa hàng. Vui lòng chọn mã giảm giá khác."
  );

  const res = resolveCheckoutVoucherFailure({
    error: err,
    selectedVoucherId: "11111111-1111-4111-8111-111111111111",
    vouchers,
  });
  assert.equal(res.shouldDropVoucher, true);
  assert.equal(res.droppedCode, "CHAO50K");
  assert.match(res.message, /CHAO50K/);
  assert.match(res.message, /chỉ áp dụng cho đơn hàng đầu tiên tại cửa hàng/);
  assert.doesNotMatch(res.message, /chưa đủ điều kiện áp dụng/);
});

test("S1: pruneInvalidSelectedVoucher drops exhausted/inactive listed vouchers while keeping valid or unlisted codes", () => {
  const refreshed = [
    { id: "v-exhausted", code: "HETLUOT", is_active: true, status: "ACTIVE", remaining_quota: 0 },
    { id: "v-paused", code: "TAMDUNG", is_active: true, status: "PAUSED", remaining_quota: 10 },
    { id: "v-ok", code: "CONLUOT", is_active: true, status: "ACTIVE", remaining_quota: 5 },
  ];

  assert.equal(pruneInvalidSelectedVoucher("v-exhausted", refreshed), null);
  assert.equal(pruneInvalidSelectedVoucher("v-paused", refreshed), null);
  assert.equal(pruneInvalidSelectedVoucher("v-ok", refreshed), "v-ok");
  assert.equal(pruneInvalidSelectedVoucher("v-private-code", refreshed), "v-private-code");
  assert.equal(pruneInvalidSelectedVoucher(null, refreshed), null);
});

test("S1: PHONE_NOT_VERIFIED does not falsely lock Place Order CTA while hard COD blocks still lock it", () => {
  const codCfg = {
    method: "COD",
    enabled: true,
    min_order_vnd: 0,
    max_order_vnd: 5_000_000,
  };

  // Stale session with phoneVerified=false: button stays clickable and flags needsPhoneRefresh
  const stalePhone = evaluateCheckoutPaymentSubmission(codCfg, {
    totalPayableVnd: 250_000,
    hasFlashSaleItem: false,
    codRejectedCount: 0,
    phoneVerified: false,
    codAreaSupported: true,
  });
  assert.equal(stalePhone.allowedToClick, true);
  assert.equal(stalePhone.needsPhoneRefresh, true);
  assert.equal(
    canSubmitCheckoutOrder({
      isSubmitting: false,
      isCalculating: false,
      hasStockIssue: false,
      hasUnavailableItems: false,
      availableItemCount: 1,
      hasSelectedAddress: true,
      paymentAllowed: stalePhone.allowedToClick,
    }),
    true
  );

  // Even if phoneVerified=false, a hard block like AMOUNT_EXCEEDED or FLASH_SALE still locks the CTA
  const amountExceeded = evaluateCheckoutPaymentSubmission(codCfg, {
    totalPayableVnd: 6_000_000,
    hasFlashSaleItem: false,
    codRejectedCount: 0,
    phoneVerified: false,
    codAreaSupported: true,
  });
  assert.equal(amountExceeded.allowedToClick, false);
  assert.equal(amountExceeded.hardBlockCode, "AMOUNT_EXCEEDED");

  const flashBlocked = evaluateCheckoutPaymentSubmission(codCfg, {
    totalPayableVnd: 250_000,
    hasFlashSaleItem: true,
    codRejectedCount: 0,
    phoneVerified: false,
    codAreaSupported: true,
  });
  assert.equal(flashBlocked.allowedToClick, false);
  assert.equal(flashBlocked.hardBlockCode, "FLASH_SALE");
});

test("S1: resolveCheckoutPhoneVerification refreshes /api/auth/me before evaluating COD phone gate", async () => {
  // Case 1: buyer verified phone in another tab -> /api/auth/me returns phoneVerified=true -> allow proceed
  let calls = 0;
  const verifiedRes = await resolveCheckoutPhoneVerification({
    paymentMethod: "COD",
    localPhoneVerified: false,
    fetchFreshUser: async () => {
      calls += 1;
      return { status: "ok", user: { id: "u1", phoneVerified: true } };
    },
  });
  assert.equal(calls, 1);
  assert.equal(verifiedRes.allowProceed, true);
  assert.equal(verifiedRes.freshUser?.phoneVerified, true);

  // Case 2: buyer still hasn't verified phone -> block cleanly with COD_PHONE_NOT_VERIFIED
  const stillUnverified = await resolveCheckoutPhoneVerification({
    paymentMethod: "COD",
    localPhoneVerified: false,
    fetchFreshUser: async () => ({
      status: "ok",
      user: { id: "u1", phoneVerified: false },
    }),
  });
  assert.equal(stillUnverified.allowProceed, false);
  assert.equal(stillUnverified.blockCode, "COD_PHONE_NOT_VERIFIED");
  assert.match(stillUnverified.errorMessage ?? "", /số điện thoại/i);

  // Case 3: non-COD or already verified -> no extra /api/auth/me call
  let vietqrCalls = 0;
  const vietqrRes = await resolveCheckoutPhoneVerification({
    paymentMethod: "VIETQR",
    localPhoneVerified: false,
    fetchFreshUser: async () => {
      vietqrCalls += 1;
      return { status: "ok", user: null };
    },
  });
  assert.equal(vietqrCalls, 0);
  assert.equal(vietqrRes.allowProceed, true);

  // Case 4: session expired during refresh -> mark UNAUTHENTICATED
  const expiredRes = await resolveCheckoutPhoneVerification({
    paymentMethod: "COD",
    localPhoneVerified: false,
    fetchFreshUser: async () => ({ status: "unauthenticated" }),
  });
  assert.equal(expiredRes.allowProceed, false);
  assert.equal(expiredRes.blockCode, "UNAUTHENTICATED");
});
