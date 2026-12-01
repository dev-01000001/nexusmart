import assert from "node:assert/strict";
import { test } from "node:test";
import {
  VN_PHONE_ERROR_MESSAGE,
  isValidVietnamesePhone,
  normalizeVietnamesePhone,
  parseOptionalVietnamesePhone,
} from "./phone.ts";
import { sanitizeGatewayError } from "./server/error-map.ts";

test("normalizeVietnamesePhone trims and strips spaces, hyphens, and dots matching backend", () => {
  assert.equal(normalizeVietnamesePhone("  0912 345 678  "), "0912345678");
  assert.equal(normalizeVietnamesePhone("+84 912-345.678"), "+84912345678");
  assert.equal(normalizeVietnamesePhone("024.1234-5678"), "02412345678");
});

test("isValidVietnamesePhone matches services/user vnPhoneRegexp for valid and invalid inputs", () => {
  const validPhones = [
    "0912345678",
    "+84912345678",
    "84912345678",
    "02412345678", // cố định 11 số (02x + 8 số = 11 chữ số)
    "02123456789", // cố định 11 số
    "+842412345678",
    "842812345678",
    "0912 345 678",
    "0912.345.678",
    "0912-345-678",
    "+84 912.345-678",
    "0387654321",
    "0567890123",
    "0771234567",
    "0881234567",
  ];
  for (const phone of validPhones) {
    assert.equal(isValidVietnamesePhone(phone), true, `expected valid phone: ${phone}`);
  }

  const invalidPhones = [
    "",
    "   ",
    "0112345678", // đầu 01 không hợp lệ ở backend
    "0212345678", // cố định thiếu 1 số (chỉ 10 số, backend yêu cầu 02 + 9 số = 11 số)
    "091234567", // thiếu số (9 số)
    "09123456789", // di động thừa số (11 số)
    "abc",
    "091234567a",
    "+1912345678",
    "00912345678",
  ];
  for (const phone of invalidPhones) {
    assert.equal(isValidVietnamesePhone(phone), false, `expected invalid phone: ${phone}`);
  }
});

test("VN_PHONE_ERROR_MESSAGE matches canonical buyer Vietnamese copy", () => {
  assert.equal(VN_PHONE_ERROR_MESSAGE, "Số điện thoại chưa đúng định dạng (ví dụ 0912345678).");
});

test("parseOptionalVietnamesePhone accepts only blank input as omitted and rejects separator-only garbage", () => {
  assert.deepEqual(parseOptionalVietnamesePhone(""), { ok: true, phone: "" });
  assert.deepEqual(parseOptionalVietnamesePhone("   "), { ok: true, phone: "" });
  assert.deepEqual(parseOptionalVietnamesePhone(" 0912.345-678 "), {
    ok: true,
    phone: "0912345678",
  });
  assert.deepEqual(parseOptionalVietnamesePhone("+84 912 345 678"), {
    ok: true,
    phone: "+84912345678",
  });

  for (const garbage of ["---", " . ", "...", ".- -.", "0112345678", "abc"]) {
    assert.deepEqual(
      parseOptionalVietnamesePhone(garbage),
      { ok: false, error: VN_PHONE_ERROR_MESSAGE },
      `expected rejection for optional phone: ${JSON.stringify(garbage)}`
    );
  }
});

test("sanitizeGatewayError maps user-service phone validation errors to specific Vietnamese copy", () => {
  const cases = [
    "valid Vietnamese phone is required",
    "valid Vietnamese recipient_phone is required",
    "valid Vietnamese contact_phone is required",
    "valid phone is required",
    "invalid Vietnamese phone",
    "invalid phone",
  ];
  for (const detail of cases) {
    const out = sanitizeGatewayError(400, {
      error: { code: "INVALID_ARGUMENT", message: detail },
    });
    assert.equal(out.specific, true, `expected specific mapping for: ${detail}`);
    assert.equal(out.message, VN_PHONE_ERROR_MESSAGE, `message mismatch for: ${detail}`);
  }
});
