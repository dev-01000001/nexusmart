// Chạy: node --test web/src/features/account/ (Node 22, type stripping).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mapGatewayAddress,
  safeInternalPath,
  safeNextPath,
  toStorefrontProvinceCode,
} from "./accountTypes.ts";

test("safeNextPath allows safe relative paths and rejects open redirects or auth loops", () => {
  assert.equal(safeNextPath("/orders"), "/orders");
  assert.equal(safeNextPath("/orders/abc?tab=1"), "/orders/abc?tab=1");
  assert.equal(safeNextPath("/checkout"), "/checkout");
  assert.equal(safeNextPath(" /products?sort=price_asc "), "/products?sort=price_asc");
  assert.equal(safeNextPath(null), "/account");
  assert.equal(safeNextPath(""), "/account");
  assert.equal(safeNextPath("https://evil.example/steal"), "/account");
  assert.equal(safeNextPath("//evil.com"), "/account");
  assert.equal(safeNextPath("//evil.example/steal"), "/account");
  assert.equal(safeNextPath("/\\evil.com"), "/account");
  assert.equal(safeNextPath("/\\evil.example"), "/account");
  assert.equal(safeNextPath("/foo\\bar"), "/account");
  assert.equal(safeNextPath("/\t/evil.com"), "/account");
  assert.equal(safeNextPath(" /\t/evil"), "/account");
  assert.equal(safeNextPath("/\n/evil"), "/account");
  assert.equal(safeNextPath("/\x00/evil"), "/account");
  assert.equal(safeNextPath("/\x1f/evil"), "/account");
  assert.equal(safeNextPath("/\x7f/evil"), "/account");
  assert.equal(safeNextPath("javascript:alert(1)"), "/account");
  assert.equal(safeNextPath("/login"), "/account");
  assert.equal(safeNextPath("/login?next=/account"), "/account");
  assert.equal(safeNextPath("/register"), "/account");
  assert.equal(safeNextPath("/forgot-password"), "/account");
  assert.equal(safeNextPath("/reset-password?token=abc"), "/account");
  assert.equal(safeNextPath("/account\r\nSet-Cookie: x=1"), "/account");
  assert.equal(safeNextPath("/%2f/evil.com"), "/account");
  assert.equal(safeNextPath("/account/../login"), "/account");
});

test("safeInternalPath allows auth paths for logout while blocking open redirects", () => {
  assert.equal(safeInternalPath("/login", "/"), "/login");
  assert.equal(safeInternalPath("/account?tab=addresses", "/"), "/account?tab=addresses");
  assert.equal(safeInternalPath("/\t/evil.com", "/"), "/");
  assert.equal(safeInternalPath(" /\t/evil", "/"), "/");
  assert.equal(safeInternalPath("/\\evil.com", "/"), "/");
  assert.equal(safeInternalPath("//evil.com", "/"), "/");
  assert.equal(safeInternalPath("/\n/evil", "/"), "/");
  assert.equal(safeInternalPath("javascript:alert(1)", "/"), "/");
});

test("mapGatewayAddress converts gateway DTO to AddressView", () => {
  const addr = mapGatewayAddress({
    id: "addr-1",
    recipient_name: "Nguyễn Minh Quân",
    recipient_phone: "0912486305",
    province_code: "79",
    province_name: "Thành phố Hồ Chí Minh",
    ward_code: "79001",
    ward_name: "Phường Bến Nghé",
    street_address: "Số 248 Võ Văn Tần",
    is_default: true,
  });
  assert.deepEqual(addr, {
    id: "addr-1",
    recipientName: "Nguyễn Minh Quân",
    phone: "0912486305",
    provinceCode: "79",
    provinceName: "Thành phố Hồ Chí Minh",
    wardCode: "79001",
    wardName: "Phường Bến Nghé",
    streetDetail: "Số 248 Võ Văn Tần",
    isDefault: true,
  });
});

test("toStorefrontProvinceCode maps numeric backend province codes", () => {
  assert.equal(toStorefrontProvinceCode("79"), "HCM");
  assert.equal(toStorefrontProvinceCode("01"), "HN");
  assert.equal(toStorefrontProvinceCode("48"), "DN");
  assert.equal(toStorefrontProvinceCode("HCM"), "HCM");
});
