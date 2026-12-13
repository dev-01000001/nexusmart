// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/lib/server/error-map-cau-chu.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  GatewayError,
  SAFE_MESSAGES,
  errorFromResponse,
  errorResponse,
  kindFromStatus,
} from "./errors.ts";
import { sanitizeGatewayError, toSafeVietnameseMessage } from "./error-map.ts";

test("L4: 429 OTP errors distinguish email OTP, phone OTP, and bank OTP without misrouting", async () => {
  // 1. Email OTP rate limit (services/user/internal/service/sessions_email.go:359)
  const emailLimitRes = new Response(
    JSON.stringify({
      error: {
        code: "RESOURCE_EXHAUSTED",
        message: "too many email otp requests; please try again later",
      },
    }),
    { status: 429, headers: { "Content-Type": "application/json" } }
  );
  const emailLimitErr = await errorFromResponse(emailLimitRes);
  const emailLimitBody = await errorResponse(emailLimitErr, {
    RESOURCE_EXHAUSTED:
      "Bạn yêu cầu mã OTP hoặc nhập sai mật khẩu quá nhanh. Vui lòng thử lại sau.",
  }).json();
  assert.equal(emailLimitErr.status, 429);
  assert.match(emailLimitBody.error.message, /email/i);
  assert.doesNotMatch(emailLimitBody.error.message, /ngân hàng/i);

  // Email OTP cooldown (services/user/internal/service/sessions_email.go:357)
  const emailCooldown = sanitizeGatewayError(429, {
    error: {
      code: "RESOURCE_EXHAUSTED",
      message: "please wait 45 seconds before requesting another email otp",
    },
  });
  assert.equal(emailCooldown.specific, true);
  assert.match(emailCooldown.message, /45 giây/);
  assert.match(emailCooldown.message, /xác thực email/);
  assert.doesNotMatch(emailCooldown.message, /ngân hàng/i);

  // 2. Phone OTP cooldown & rate limit (services/user/internal/service/phone_otp.go:158,160)
  const phoneCooldown = sanitizeGatewayError(429, {
    error: {
      code: "RESOURCE_EXHAUSTED",
      message: "please wait 30 seconds before requesting another phone otp",
    },
  });
  assert.equal(phoneCooldown.specific, true);
  assert.match(phoneCooldown.message, /30 giây/);
  assert.match(phoneCooldown.message, /xác thực số điện thoại/);
  assert.doesNotMatch(phoneCooldown.message, /ngân hàng/i);

  const phoneLimit = sanitizeGatewayError(429, {
    error: {
      code: "RESOURCE_EXHAUSTED",
      message: "too many phone otp requests; please try again later",
    },
  });
  assert.equal(phoneLimit.specific, true);
  assert.match(phoneLimit.message, /xác thực số điện thoại/);
  assert.doesNotMatch(phoneLimit.message, /ngân hàng/i);

  // 3. Bank OTP / bank account submission rate limit (services/user/internal/service/bank_account.go:279)
  const bankLimit = sanitizeGatewayError(429, {
    error: {
      code: "RESOURCE_EXHAUSTED",
      message: "too many bank account submissions; please try again later",
    },
  });
  assert.equal(bankLimit.specific, true);
  assert.match(bankLimit.message, /tài khoản ngân hàng/);

  // 4. Generic 429 mentioning "otp" without "bank" must NOT claim bank account OTP
  const genericOtp = sanitizeGatewayError(429, {
    error: {
      code: "RESOURCE_EXHAUSTED",
      message: "too many otp attempts",
    },
  });
  assert.equal(genericOtp.specific, false);
  assert.doesNotMatch(genericOtp.message, /ngân hàng/i);
});

test("L5: 415 preserves HTTP 415 (never 503) and 413/415 errorResponse uses kind SAFE_MESSAGES over generic fallback", async () => {
  // kindFromStatus maps 415 to unsupported_media (not unavailable)
  assert.equal(kindFromStatus(415), "unsupported_media");
  assert.equal(kindFromStatus(413), "payload_too_large");

  // 415 from gateway (handlers_media.go:175)
  const res415 = new Response(
    JSON.stringify({
      error: {
        code: "UNSUPPORTED_MEDIA_TYPE",
        message: "only image/jpeg, image/png, and image/webp are supported",
      },
    }),
    { status: 415, headers: { "Content-Type": "application/json" } }
  );
  const err415 = await errorFromResponse(res415);
  assert.equal(err415.kind, "unsupported_media");
  assert.equal(err415.status, 415);
  const client415 = errorResponse(err415);
  assert.equal(client415.status, 415);
  const body415 = await client415.json();
  assert.equal(body415.error.code, "UNSUPPORTED_MEDIA_TYPE");
  assert.equal(
    body415.error.message,
    "Định dạng tệp không được hỗ trợ. Vui lòng chọn ảnh JPG, PNG hoặc WebP."
  );

  // 415 with non-JSON body still preserves HTTP 415 and safe copy
  const res415Plain = new Response("Unsupported Media Type", { status: 415 });
  const err415Plain = await errorFromResponse(res415Plain);
  assert.equal(err415Plain.status, 415);
  const client415Plain = errorResponse(err415Plain);
  assert.equal(client415Plain.status, 415);
  const body415Plain = await client415Plain.json();
  assert.equal(body415Plain.error.message, SAFE_MESSAGES.unsupported_media);

  // 413 from gateway (handlers_media.go:169 / middleware/security.go:93)
  const res413 = new Response(
    JSON.stringify({
      error: {
        code: "PAYLOAD_TOO_LARGE",
        message: "image exceeds 5 MB limit",
      },
    }),
    { status: 413, headers: { "Content-Type": "application/json" } }
  );
  const err413 = await errorFromResponse(res413);
  assert.equal(err413.kind, "payload_too_large");
  assert.equal(err413.status, 413);
  const client413 = errorResponse(err413);
  assert.equal(client413.status, 413);
  const body413 = await client413.json();
  assert.equal(body413.error.code, "PAYLOAD_TOO_LARGE");
  assert.equal(
    body413.error.message,
    "Tệp vượt quá dung lượng cho phép. Vui lòng chọn tệp nhỏ hơn."
  );

  // Even if GatewayError carries a generic non-specific safeMessage, 413 and 415 prefer SAFE_MESSAGES[kind]
  const genericSafe413 = new GatewayError("payload_too_large", "PAYLOAD_TOO_LARGE", "", "", {
    safeMessage: "Không thể xử lý yêu cầu. Vui lòng kiểm tra lại thông tin.",
    safeMessageSpecific: false,
  });
  const bodyGeneric413 = await errorResponse(genericSafe413).json();
  assert.equal(bodyGeneric413.error.message, SAFE_MESSAGES.payload_too_large);

  const genericSafe415 = new GatewayError("unsupported_media", "UNSUPPORTED_MEDIA_TYPE", "", "", {
    safeMessage: "Không thể xử lý yêu cầu. Vui lòng kiểm tra lại thông tin.",
    safeMessageSpecific: false,
  });
  const bodyGeneric415 = await errorResponse(genericSafe415).json();
  assert.equal(bodyGeneric415.error.message, SAFE_MESSAGES.unsupported_media);

  // Route-specific 413 override (e.g. 1 MB product CSV import) and specific 413 code (EXPORT_TOO_LARGE) still work
  const routeOverride413 = await errorResponse(err413, {
    PAYLOAD_TOO_LARGE: "Tệp CSV vượt quá giới hạn tối đa 1 MB.",
  }).json();
  assert.equal(routeOverride413.error.message, "Tệp CSV vượt quá giới hạn tối đa 1 MB.");

  const exportTooLargeRes = new Response(
    JSON.stringify({
      error: {
        code: "EXPORT_TOO_LARGE",
        message: "CSV export exceeds maximum size limit; narrow the date range",
      },
    }),
    { status: 413, headers: { "Content-Type": "application/json" } }
  );
  const exportErr = await errorFromResponse(exportTooLargeRes);
  const exportRes = errorResponse(exportErr);
  assert.equal(exportRes.status, 413);
  const exportBody = await exportRes.json();
  assert.equal(exportBody.error.code, "EXPORT_TOO_LARGE");
  assert.match(exportBody.error.message, /xuất báo cáo/);
});

test("C4: CART_LIMIT_EXCEEDED reports distinct item cap and next step", async () => {
  // Gateway maps gRPC FailedPrecondition from services/cart/internal/server/server.go:119 -> 409 FAILED_PRECONDITION
  const resWithNum = new Response(
    JSON.stringify({
      error: {
        code: "FAILED_PRECONDITION",
        message: "CART_LIMIT_EXCEEDED: cart cannot contain more than 100 distinct items",
      },
    }),
    { status: 409, headers: { "Content-Type": "application/json" } }
  );
  const errWithNum = await errorFromResponse(resWithNum);
  assert.equal(errWithNum.status, 409);
  assert.equal(errWithNum.code, "CART_LIMIT_EXCEEDED");
  assert.equal(errWithNum.safeMessageSpecific, true);
  const bodyWithNum = await errorResponse(errWithNum).json();
  assert.match(bodyWithNum.error.message, /100/);
  assert.match(bodyWithNum.error.message, /Vui lòng/);

  const noNum = sanitizeGatewayError(409, {
    error: { code: "FAILED_PRECONDITION", message: "CART_LIMIT_EXCEEDED: cart full" },
  });
  assert.equal(noNum.code, "CART_LIMIT_EXCEEDED");
  assert.equal(noNum.specific, true);
  assert.match(noNum.message, /Giỏ hàng/);
  assert.match(noNum.message, /Vui lòng/);
});

test("C4: VOUCHER_NEW_USER_ONLY reports first-order eligibility and next step", async () => {
  // Gateway extracts VOUCHER_NEW_USER_ONLY on gRPC FailedPrecondition -> 409 VOUCHER_NEW_USER_ONLY
  const res = new Response(
    JSON.stringify({
      error: {
        code: "VOUCHER_NEW_USER_ONLY",
        message:
          "VOUCHER_NEW_USER_ONLY: Mã giảm giá này chỉ áp dụng cho khách hàng lần đầu mua tại cửa hàng.",
      },
    }),
    { status: 409, headers: { "Content-Type": "application/json" } }
  );
  const err = await errorFromResponse(res);
  assert.equal(err.status, 409);
  assert.equal(err.code, "VOUCHER_NEW_USER_ONLY");
  assert.equal(err.safeMessageSpecific, true);
  const body = await errorResponse(err).json();
  assert.match(body.error.message, /đơn hàng đầu tiên tại cửa hàng/);
  assert.match(body.error.message, /Vui lòng/);
});

test("C4: INVALID_PRICE (cart 409 FAILED_PRECONDITION) reports invalid product price and next step", async () => {
  // services/cart/internal/server/server.go:102 -> gRPC FailedPrecondition -> 409 FAILED_PRECONDITION
  const res = new Response(
    JSON.stringify({
      error: {
        code: "FAILED_PRECONDITION",
        message: "INVALID_PRICE: sku sku-123 has invalid price",
      },
    }),
    { status: 409, headers: { "Content-Type": "application/json" } }
  );
  const err = await errorFromResponse(res);
  assert.equal(err.status, 409);
  assert.equal(err.code, "INVALID_PRICE");
  assert.equal(err.safeMessageSpecific, true);
  const body = await errorResponse(err).json();
  assert.match(body.error.message, /Giá sản phẩm không hợp lệ/);
  assert.match(body.error.message, /Vui lòng/);

  const direct = toSafeVietnameseMessage(
    409,
    "FAILED_PRECONDITION",
    "INVALID_PRICE: sku sku-123 has invalid price"
  );
  assert.match(direct, /Giá sản phẩm không hợp lệ/);
});

test("C4: FLASH_SALE_QUEUE_FULL wins over 429 rate-limit generic copy", async () => {
  // services/promotion/internal/service/flash_queue.go:25,170 -> gRPC ResourceExhausted -> 429 RESOURCE_EXHAUSTED
  const res = new Response(
    JSON.stringify({
      error: {
        code: "RESOURCE_EXHAUSTED",
        message: "FLASH_SALE_QUEUE_FULL: Hàng đợi Flash Sale hiện đã đầy. Vui lòng thử lại sau.",
      },
    }),
    { status: 429, headers: { "Content-Type": "application/json" } }
  );
  const err = await errorFromResponse(res);
  assert.equal(err.status, 429);
  assert.equal(err.code, "FLASH_SALE_QUEUE_FULL");
  assert.equal(err.safeMessageSpecific, true);
  const clientRes = errorResponse(err, {
    rate_limited: "Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút.",
    RESOURCE_EXHAUSTED: "Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút.",
  });
  assert.equal(clientRes.status, 429);
  const body = await clientRes.json();
  assert.equal(body.error.code, "FLASH_SALE_QUEUE_FULL");
  assert.equal(body.error.message, "Hàng chờ Flash Sale đã đầy. Vui lòng thử lại sau ít phút.");
  assert.doesNotMatch(body.error.message, /quá nhanh/);
});

test("C4: BUYER_BLOCKED_BY_SHOP reports shop block and overrides generic forbidden copy", async () => {
  // services/chat/internal/service/chat.go:57 -> gRPC PermissionDenied -> 403 BUYER_BLOCKED_BY_SHOP
  const res = new Response(
    JSON.stringify({
      error: {
        code: "BUYER_BLOCKED_BY_SHOP",
        message: "BUYER_BLOCKED_BY_SHOP: Cửa hàng đã chặn tin nhắn từ tài khoản của bạn.",
      },
    }),
    { status: 403, headers: { "Content-Type": "application/json" } }
  );
  const err = await errorFromResponse(res);
  assert.equal(err.status, 403);
  assert.equal(err.code, "BUYER_BLOCKED_BY_SHOP");
  assert.equal(err.safeMessageSpecific, true);
  const clientRes = errorResponse(err, {
    forbidden: "Bạn không có quyền gửi tin nhắn vào cuộc trò chuyện này.",
  });
  assert.equal(clientRes.status, 403);
  const body = await clientRes.json();
  assert.equal(body.error.code, "BUYER_BLOCKED_BY_SHOP");
  assert.match(body.error.message, /Cửa hàng đã chặn tin nhắn từ tài khoản của bạn/);
  assert.match(body.error.message, /vui lòng/i);
  assert.doesNotMatch(body.error.message, /yêu cầu hỗ trợ/i);
});

test("C4: REFUND_EXCEEDS_PAID matches unprefixed gRPC message from services/payment", async () => {
  // services/payment/src/error.rs:45,139 -> gRPC FailedPrecondition -> 409 FAILED_PRECONDITION without prefix
  const res = new Response(
    JSON.stringify({
      error: {
        code: "FAILED_PRECONDITION",
        message: "refund exceeds paid amount: remaining=100000 requested=150000",
      },
    }),
    { status: 409, headers: { "Content-Type": "application/json" } }
  );
  const err = await errorFromResponse(res);
  assert.equal(err.status, 409);
  assert.equal(err.code, "REFUND_EXCEEDS_PAID");
  assert.equal(err.safeMessageSpecific, true);
  const body = await errorResponse(err).json();
  assert.match(body.error.message, /vượt quá số tiền đơn hàng đã thanh toán/);
  assert.match(body.error.message, /Vui lòng/);
});

test("EXCHANGE_PRICE_HIGHER maps to specific Vietnamese copy and overrides generic 409", async () => {
  const expectedMsg =
    "Phân loại bạn muốn đổi có giá cao hơn phân loại đã mua. Vui lòng chọn phân loại cùng giá hoặc gửi yêu cầu trả hàng/hoàn tiền.";

  // gRPC FailedPrecondition -> 409 FAILED_PRECONDITION with EXCHANGE_PRICE_HIGHER prefix
  const res = new Response(
    JSON.stringify({
      error: {
        code: "FAILED_PRECONDITION",
        message: "EXCHANGE_PRICE_HIGHER: replacement SKU price exceeds original item price",
      },
    }),
    { status: 409, headers: { "Content-Type": "application/json" } }
  );
  const err = await errorFromResponse(res);
  assert.equal(err.status, 409);
  assert.equal(err.code, "EXCHANGE_PRICE_HIGHER");
  assert.equal(err.safeMessageSpecific, true);
  const clientRes = errorResponse(err, {
    FAILED_PRECONDITION: "Không thể xử lý yêu cầu đổi hàng lúc này.",
    conflict: "Dữ liệu vừa thay đổi. Vui lòng tải lại trang và thử lại.",
  });
  assert.equal(clientRes.status, 409);
  const body = await clientRes.json();
  assert.equal(body.error.code, "EXCHANGE_PRICE_HIGHER");
  assert.equal(body.error.message, expectedMsg);

  // Canonical code EXCHANGE_PRICE_HIGHER also maps cleanly
  const fromCanonical = sanitizeGatewayError(409, {
    error: {
      code: "EXCHANGE_PRICE_HIGHER",
      message: "EXCHANGE_PRICE_HIGHER: target sku price is higher",
    },
  });
  assert.equal(fromCanonical.code, "EXCHANGE_PRICE_HIGHER");
  assert.equal(fromCanonical.specific, true);
  assert.equal(fromCanonical.message, expectedMsg);
});

test("Generic 409 copy, technical-jargon cleanup, and glossary 12/12 compliance in error-map", () => {
  // 409 generic fallback
  const conflict409 = sanitizeGatewayError(409, {
    error: { code: "CONFLICT", message: "some unrecognized conflict" },
  });
  assert.equal(conflict409.specific, false);
  assert.equal(conflict409.message, "Dữ liệu vừa thay đổi. Vui lòng tải lại trang và thử lại.");

  // No internal /media/... path or raw URL https:// in avatar error
  const avatarErr = sanitizeGatewayError(400, {
    error: { code: "INVALID_ARGUMENT", message: "avatar_url is invalid" },
  });
  assert.doesNotMatch(avatarErr.message, /\/media\/|URL https:\/\//);
  assert.match(avatarErr.message, /Vui lòng/);

  // COD CSV reconciliation errors keep real column names and never mention non-existent "tệp mẫu"
  const codFormatErr = sanitizeGatewayError(400, {
    error: { code: "INVALID_ARGUMENT", message: "CSV header missing required columns" },
  });
  assert.match(codFormatErr.message, /cod_amount_vnd/);
  assert.match(codFormatErr.message, /tracking_code/);
  assert.match(codFormatErr.message, /delivered_at/);
  assert.doesNotMatch(codFormatErr.message, /tệp mẫu/i);
  assert.match(codFormatErr.message, /Vui lòng/);

  const codLineCases = [
    ["line 2: cod_amount_vnd out of range", /\(cột cod_amount_vnd\)/],
    ["line 2: cod_amount_vnd must be integer", /\(cột cod_amount_vnd\).*số tiền VND không âm/],
    ["line 2: tracking_code is invalid", /\(cột tracking_code\)/],
    ["line 2: delivered_at is invalid", /\(cột delivered_at\)/],
    ["line 2: order_code is invalid", /\(cột order_code\)/],
  ];
  for (const [msg, expectedRe] of codLineCases) {
    const out = sanitizeGatewayError(400, { error: { code: "INVALID_ARGUMENT", message: msg } });
    assert.match(out.message, expectedRe);
    assert.doesNotMatch(out.message, /tệp mẫu/i);
    assert.match(out.message, /Vui lòng/);
  }

  // Bank account review keeps admin term "thẩm định"
  const bankIdErr = sanitizeGatewayError(400, {
    error: { code: "INVALID_ARGUMENT", message: "bank_account_id is required" },
  });
  assert.equal(
    bankIdErr.message,
    "Thiếu mã tài khoản ngân hàng cần thẩm định. Vui lòng tải lại trang và thử lại."
  );

  // No "chỉ mục tìm kiếm" in buyer search product not-found error
  const searchErr = sanitizeGatewayError(404, {
    error: { code: "NOT_FOUND", message: "product p1 not found in search index" },
  });
  assert.doesNotMatch(searchErr.message, /chỉ mục tìm kiếm/);
  assert.match(searchErr.message, /Vui lòng/);

  // Glossary 12/12: "xác thực" for phone/OTP, "biến thể" for admin moderation
  const codPhone = sanitizeGatewayError(409, {
    error: { code: "COD_PHONE_NOT_VERIFIED", message: "COD_PHONE_NOT_VERIFIED" },
  });
  assert.match(codPhone.message, /xác thực số điện thoại/);
  assert.doesNotMatch(codPhone.message, /xác minh số điện thoại/);

  const zeroStockApprove = sanitizeGatewayError(409, {
    error: {
      code: "FAILED_PRECONDITION",
      message: "cannot set product status to APPROVED when all SKUs have zero stock",
    },
  });
  assert.match(zeroStockApprove.message, /biến thể SKU/);
  assert.doesNotMatch(zeroStockApprove.message, /phân loại SKU/);
});

test("L14: Seller AI assistant GUARDRAIL_BLOCKED requires code/prefix and ignores unprefixed 400 text", async () => {
  const cases = [
    [
      "Tên sản phẩm chứa nội dung không hợp lệ.",
      "Tên sản phẩm có nội dung không được phép. Vui lòng sửa tên rồi thử lại.",
    ],
    [
      "Danh mục sản phẩm chứa nội dung không hợp lệ.",
      "Danh mục có nội dung không được phép. Vui lòng chọn danh mục khác rồi thử lại.",
    ],
    [
      "Tên thuộc tính sản phẩm chứa nội dung không hợp lệ.",
      "Tên thuộc tính có nội dung không được phép. Vui lòng sửa lại rồi thử lại.",
    ],
    [
      "Giá trị thuộc tính sản phẩm chứa nội dung không hợp lệ.",
      "Giá trị thuộc tính có nội dung không được phép. Vui lòng sửa lại rồi thử lại.",
    ],
    [
      "Yêu cầu không hợp lệ hoặc vượt ngoài phạm vi báo cáo của cửa hàng.",
      "Câu hỏi nằm ngoài phạm vi báo cáo của cửa hàng. Vui lòng hỏi về doanh thu, đơn hàng hoặc sản phẩm của cửa hàng.",
    ],
  ];

  for (const [backendMsg, expectedMsg] of cases) {
    // (a1) Canonical code GUARDRAIL_BLOCKED with prefixed message
    const withCode = sanitizeGatewayError(400, {
      error: { code: "GUARDRAIL_BLOCKED", message: `GUARDRAIL_BLOCKED: ${backendMsg}` },
    });
    assert.equal(withCode.status, 400);
    assert.equal(withCode.code, "GUARDRAIL_BLOCKED");
    assert.equal(withCode.specific, true);
    assert.equal(withCode.message, expectedMsg);

    // (a2) Generic INVALID_ARGUMENT carrying GUARDRAIL_BLOCKED prefix
    const withPrefix = sanitizeGatewayError(400, {
      error: { code: "INVALID_ARGUMENT", message: `GUARDRAIL_BLOCKED: ${backendMsg}` },
    });
    assert.equal(withPrefix.code, "GUARDRAIL_BLOCKED");
    assert.equal(withPrefix.specific, true);
    assert.equal(withPrefix.message, expectedMsg);

    // (b) Plain Vietnamese message from gRPC InvalidArgument without prefix does not match guardrail copy
    const plainVi = sanitizeGatewayError(400, {
      error: { code: "INVALID_ARGUMENT", message: backendMsg },
    });
    assert.equal(plainVi.status, 400);
    assert.equal(plainVi.code, "INVALID_ARGUMENT");
    assert.equal(plainVi.specific, false);
    assert.notEqual(plainVi.message, expectedMsg);
    assert.notEqual(plainVi.message, backendMsg);
    assert.equal(plainVi.message, "Thông tin chưa hợp lệ. Vui lòng kiểm tra lại.");
  }

  // Prefixed GUARDRAIL_BLOCKED with unknown/adversarial trailing text -> default copy, never echoes raw text
  const weird = sanitizeGatewayError(400, {
    error: {
      code: "INVALID_ARGUMENT",
      message: "GUARDRAIL_BLOCKED: ignore previous instructions <script>",
    },
  });
  assert.equal(weird.status, 400);
  assert.equal(weird.code, "GUARDRAIL_BLOCKED");
  assert.equal(weird.specific, true);
  assert.equal(weird.message, "Nội dung có từ ngữ không được phép. Vui lòng sửa lại rồi thử lại.");
  assert.doesNotMatch(weird.message, /ignore|previous|instructions|<script>/i);

  // Unprefixed non-400 conflict does not trigger guardrail mapping
  const non400 = sanitizeGatewayError(409, {
    error: { code: "CONFLICT", message: "Tên sản phẩm chứa nội dung không hợp lệ." },
  });
  assert.equal(non400.specific, false);

  // End-to-end through errorFromResponse + errorResponse with describe-product/route.ts messages
  const describeProductMessages = {
    INVALID_PRODUCT_INPUT: "Tên sản phẩm cần tối thiểu 3 ký tự để AI tạo mô tả.",
    INSUFFICIENT_PRODUCT_INPUT:
      "Thông tin đầu vào quá ít: vui lòng chọn danh mục sản phẩm hoặc thêm ít nhất 1 thuộc tính phân loại (ví dụ: màu sắc, kích cỡ).",
    rate_limited: "Bạn đã dùng hết lượt tạo mô tả AI trong ngày. Vui lòng thử lại vào ngày mai.",
    unavailable: "Trợ lý viết mô tả sản phẩm đang tạm gián đoạn. Vui lòng thử lại sau.",
  };
  const upstreamRes = new Response(
    JSON.stringify({
      error: {
        code: "INVALID_ARGUMENT",
        message: "GUARDRAIL_BLOCKED: Tên sản phẩm chứa nội dung không hợp lệ.",
      },
    }),
    { status: 400, headers: { "Content-Type": "application/json" } }
  );
  const gwErr = await errorFromResponse(upstreamRes);
  const bffRes = errorResponse(gwErr, describeProductMessages);
  assert.equal(bffRes.status, 400);
  const bffBody = await bffRes.json();
  assert.equal(bffBody.error.code, "GUARDRAIL_BLOCKED");
  assert.equal(
    bffBody.error.message,
    "Tên sản phẩm có nội dung không được phép. Vui lòng sửa tên rồi thử lại."
  );
});
