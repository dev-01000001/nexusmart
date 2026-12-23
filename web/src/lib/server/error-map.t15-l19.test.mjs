import { test } from "node:test";
import assert from "node:assert/strict";
import { sanitizeGatewayError, toSafeVietnameseMessage } from "./error-map.ts";

test("T15/L19: FLASH_SALE_QUEUE_FULL maps to queue-full Vietnamese message instead of generic rate-limit", () => {
  const fromCanonical = sanitizeGatewayError(429, {
    error: {
      code: "FLASH_SALE_QUEUE_FULL",
      message: "FLASH_SALE_QUEUE_FULL: Hàng đợi Flash Sale hiện đã đầy. Vui lòng thử lại sau.",
    },
  });
  assert.equal(fromCanonical.status, 429);
  assert.equal(fromCanonical.code, "FLASH_SALE_QUEUE_FULL");
  assert.equal(fromCanonical.specific, true);
  assert.equal(fromCanonical.message, "Hàng chờ Flash Sale đã đầy. Vui lòng thử lại sau ít phút.");

  // Even if gateway sends RESOURCE_EXHAUSTED with the domain prefix, code normalizes properly.
  const fromPrefixed = sanitizeGatewayError(429, {
    error: {
      code: "RESOURCE_EXHAUSTED",
      message: "FLASH_SALE_QUEUE_FULL: Hàng đợi Flash Sale hiện đã đầy. Vui lòng thử lại sau.",
    },
  });
  assert.equal(fromPrefixed.code, "FLASH_SALE_QUEUE_FULL");
  assert.equal(fromPrefixed.specific, true);
  assert.equal(fromPrefixed.message, "Hàng chờ Flash Sale đã đầy. Vui lòng thử lại sau ít phút.");

  // Generic ResourceExhausted remains generic rate limit.
  const genericRateLimit = sanitizeGatewayError(429, {
    error: {
      code: "RESOURCE_EXHAUSTED",
      message: "too many requests",
    },
  });
  assert.equal(genericRateLimit.code, "RESOURCE_EXHAUSTED");
  assert.equal(genericRateLimit.specific, false);
  assert.equal(genericRateLimit.message, "Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút.");
});

test("T15/L19: BUYER_BLOCKED_BY_SHOP maps to specific blocked-chat Vietnamese message", () => {
  const fromCanonical = sanitizeGatewayError(403, {
    error: {
      code: "BUYER_BLOCKED_BY_SHOP",
      message: "BUYER_BLOCKED_BY_SHOP: Cửa hàng đã chặn tin nhắn từ tài khoản của bạn.",
    },
  });
  assert.equal(fromCanonical.status, 403);
  assert.equal(fromCanonical.code, "BUYER_BLOCKED_BY_SHOP");
  assert.equal(fromCanonical.specific, true);
  assert.equal(
    fromCanonical.message,
    "Cửa hàng đã chặn tin nhắn từ tài khoản của bạn. Nếu cần hỗ trợ về đơn hàng, vui lòng liên hệ bộ phận hỗ trợ."
  );

  const fromPrefixed = sanitizeGatewayError(403, {
    error: {
      code: "PERMISSION_DENIED",
      message: "BUYER_BLOCKED_BY_SHOP: Cửa hàng đã chặn tin nhắn từ tài khoản của bạn.",
    },
  });
  assert.equal(fromPrefixed.code, "BUYER_BLOCKED_BY_SHOP");
  assert.equal(fromPrefixed.specific, true);
  assert.equal(
    fromPrefixed.message,
    "Cửa hàng đã chặn tin nhắn từ tài khoản của bạn. Nếu cần hỗ trợ về đơn hàng, vui lòng liên hệ bộ phận hỗ trợ."
  );
});

test("T15/L19: CART_LIMIT_EXCEEDED maps to specific cart-limit Vietnamese message", () => {
  const fromCanonical = sanitizeGatewayError(409, {
    error: {
      code: "CART_LIMIT_EXCEEDED",
      message: "CART_LIMIT_EXCEEDED: cart cannot contain more than 100 distinct items",
    },
  });
  assert.equal(fromCanonical.status, 409);
  assert.equal(fromCanonical.code, "CART_LIMIT_EXCEEDED");
  assert.equal(fromCanonical.specific, true);
  assert.equal(
    fromCanonical.message,
    "Giỏ hàng đã đạt giới hạn tối đa 100 mặt hàng. Vui lòng xóa bớt sản phẩm trước khi thêm mới."
  );

  const fromPrefixed = sanitizeGatewayError(409, {
    error: {
      code: "FAILED_PRECONDITION",
      message: "CART_LIMIT_EXCEEDED: cart cannot contain more than 100 distinct items",
    },
  });
  assert.equal(fromPrefixed.code, "CART_LIMIT_EXCEEDED");
  assert.equal(fromPrefixed.specific, true);
  assert.equal(
    fromPrefixed.message,
    "Giỏ hàng đã đạt giới hạn tối đa 100 mặt hàng. Vui lòng xóa bớt sản phẩm trước khi thêm mới."
  );
});

test("T15/L19: VOUCHER_NEW_USER_ONLY takes precedence over generic voucher fallback", () => {
  const expectedMsg =
    "Mã giảm giá này chỉ áp dụng cho đơn hàng đầu tiên tại cửa hàng. Vui lòng chọn mã giảm giá khác.";

  const fromCanonical = sanitizeGatewayError(409, {
    error: {
      code: "VOUCHER_NEW_USER_ONLY",
      message:
        "VOUCHER_NEW_USER_ONLY: Mã giảm giá này chỉ áp dụng cho khách hàng lần đầu mua tại cửa hàng.",
    },
  });
  assert.equal(fromCanonical.status, 409);
  assert.equal(fromCanonical.code, "VOUCHER_NEW_USER_ONLY");
  assert.equal(fromCanonical.specific, true);
  assert.equal(fromCanonical.message, expectedMsg);

  // Message contains the word "voucher" and generic code FAILED_PRECONDITION; must not hit generic voucher branch.
  const fromPrefixedWithVoucherWord = sanitizeGatewayError(409, {
    error: {
      code: "FAILED_PRECONDITION",
      message: "VOUCHER_NEW_USER_ONLY: buyer already has prior order for voucher",
    },
  });
  assert.equal(fromPrefixedWithVoucherWord.code, "VOUCHER_NEW_USER_ONLY");
  assert.equal(fromPrefixedWithVoucherWord.specific, true);
  assert.equal(fromPrefixedWithVoucherWord.message, expectedMsg);
});

test("T15/L19: REFUND_EXCEEDS_PAID matches both canonical code and real Rust Display message", () => {
  const expectedMsg =
    "Số tiền hoàn vượt quá số tiền đơn hàng đã thanh toán. Vui lòng kiểm tra lại số tiền cần hoàn.";

  const fromPrefixedRust = sanitizeGatewayError(409, {
    error: {
      code: "REFUND_EXCEEDS_PAID",
      message: "REFUND_EXCEEDS_PAID: refund exceeds paid amount: remaining=50000 requested=100000",
    },
  });
  assert.equal(fromPrefixedRust.status, 409);
  assert.equal(fromPrefixedRust.code, "REFUND_EXCEEDS_PAID");
  assert.equal(fromPrefixedRust.specific, true);
  assert.equal(fromPrefixedRust.message, expectedMsg);

  // Unprefixed real Rust Display string under FAILED_PRECONDITION must also match.
  const fromUnprefixedRust = sanitizeGatewayError(409, {
    error: {
      code: "FAILED_PRECONDITION",
      message: "refund exceeds paid amount: remaining=50000 requested=100000",
    },
  });
  assert.equal(fromUnprefixedRust.code, "REFUND_EXCEEDS_PAID");
  assert.equal(fromUnprefixedRust.specific, true);
  assert.equal(fromUnprefixedRust.message, expectedMsg);

  assert.equal(
    toSafeVietnameseMessage(
      409,
      "FAILED_PRECONDITION",
      "refund exceeds paid amount: remaining=0 requested=10000"
    ),
    expectedMsg
  );
});

test("T15/L19: INVALID_PRICE preserves specific message and does not intercept FLASH_SALE_INVALID_PRICE", () => {
  const fromCanonical = sanitizeGatewayError(409, {
    error: {
      code: "INVALID_PRICE",
      message: "INVALID_PRICE: sku sku-1 has invalid price",
    },
  });
  assert.equal(fromCanonical.status, 409);
  assert.equal(fromCanonical.code, "INVALID_PRICE");
  assert.equal(fromCanonical.specific, true);
  assert.equal(
    fromCanonical.message,
    "Giá sản phẩm không hợp lệ. Vui lòng tải lại trang và thử lại."
  );

  const fromPrefixed = sanitizeGatewayError(409, {
    error: {
      code: "FAILED_PRECONDITION",
      message: "INVALID_PRICE: sku sku-1 has invalid price",
    },
  });
  assert.equal(fromPrefixed.code, "INVALID_PRICE");
  assert.equal(fromPrefixed.specific, true);
  assert.equal(
    fromPrefixed.message,
    "Giá sản phẩm không hợp lệ. Vui lòng tải lại trang và thử lại."
  );

  // Guard: FLASH_SALE_INVALID_PRICE must still hit Flash Sale message.
  const flashPrice = sanitizeGatewayError(409, {
    error: {
      code: "FAILED_PRECONDITION",
      message: "FLASH_SALE_INVALID_PRICE: flash price exceeds SKU price",
    },
  });
  assert.equal(flashPrice.code, "FLASH_SALE_INVALID_PRICE");
  assert.match(flashPrice.message, /Flash Sale/);
});

test("Shipping with a carrier or service the buyer did not choose explains why", () => {
  for (const message of [
    `carrier_code "ghn" does not match buyer's selected carrier "mock_express"`,
    `service_code "EXPRESS" does not match buyer's selected service "STANDARD"`,
  ]) {
    const mapped = sanitizeGatewayError(409, { error: { code: "FAILED_PRECONDITION", message } });
    assert.equal(mapped.specific, true);
    assert.equal(
      mapped.message,
      "Khách đã chọn đơn vị vận chuyển và gói dịch vụ khi đặt hàng nên không thể đổi. Vui lòng tạo vận đơn theo lựa chọn của khách."
    );
  }
});
