// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/seller/sellerPickupAddress.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { GatewayError, errorResponse } from "../../lib/server/errors.ts";
import {
  PICKUP_ADDRESS_EFFECT_NOTE,
  SELLER_PICKUP_ADDRESS_ERROR_MESSAGES,
  canShopUpdatePickupAddress,
  checkPickupAddressEligibility,
  normalizeSellerAddressesFromBff,
  validatePickupAddressUpdateBody,
} from "./sellerPickupAddress.ts";

const VALID_ADDR_UUID = "11111111-2222-4333-8444-555555555555";
const OTHER_SHOP_UUID = "99999999-8888-4777-8666-555555555555";

test("UC-SHIP06: validatePickupAddressUpdateBody enforces UUID and strips any client shop_id", () => {
  const valid = validatePickupAddressUpdateBody({
    address_id: `  ${VALID_ADDR_UUID}  `,
    shop_id: OTHER_SHOP_UUID,
    extra: "ignored",
  });
  assert.deepEqual(valid, { ok: true, value: { address_id: VALID_ADDR_UUID } });
  assert.equal("shop_id" in valid.value, false);

  for (const bad of [
    null,
    undefined,
    [],
    "string",
    {},
    { address_id: "" },
    { address_id: "addr-123" },
    { address_id: "../etc/passwd" },
    { address_id: "11111111-2222-4333-8444-55555555555z" },
  ]) {
    const res = validatePickupAddressUpdateBody(bad);
    assert.equal(res.ok, false, `expected invalid for ${JSON.stringify(bad)}`);
    if (!res.ok) {
      assert.equal(res.code, "INVALID_ADDRESS_ID");
      assert.ok(res.message.length > 0);
    }
  }
});

test("UC-SHIP06: checkPickupAddressEligibility requires both province_code and ward_code", () => {
  assert.deepEqual(checkPickupAddressEligibility({ province_code: "79", ward_code: "26734" }), {
    eligible: true,
    reason: null,
  });

  const wardRes = checkPickupAddressEligibility({ province_code: "79", ward_code: "   " });
  assert.equal(wardRes.eligible, false);
  assert.ok(wardRes.reason && wardRes.reason.includes("phường/xã"));

  const provRes = checkPickupAddressEligibility({ province_code: "", ward_code: "26734" });
  assert.equal(provRes.eligible, false);
  assert.ok(provRes.reason && provRes.reason.includes("tỉnh/thành phố"));

  const bothRes = checkPickupAddressEligibility({ province_code: "", ward_code: "" });
  assert.equal(bothRes.eligible, false);
  assert.ok(
    bothRes.reason &&
      bothRes.reason.includes("tỉnh/thành phố") &&
      bothRes.reason.includes("phường/xã")
  );

  assert.equal(canShopUpdatePickupAddress("ACTIVE"), true);
  assert.equal(canShopUpdatePickupAddress("active"), true);
  assert.equal(canShopUpdatePickupAddress("PENDING"), false);
  assert.equal(canShopUpdatePickupAddress("SUSPENDED"), false);
  assert.equal(canShopUpdatePickupAddress(null), false);
});

test("UC-SHIP06: normalizeSellerAddressesFromBff maps camelCase /api/auth/addresses and snake_case SSR entries", () => {
  const normalized = normalizeSellerAddressesFromBff([
    {
      id: VALID_ADDR_UUID,
      userId: "user-1",
      recipientName: "Kho Quận 1",
      recipientPhone: "0901234567",
      provinceCode: "79",
      provinceName: "TP. Hồ Chí Minh",
      wardCode: "26734",
      wardName: "Phường Bến Nghé",
      streetAddress: "12 Nguyễn Huệ",
      isDefault: true,
    },
    {
      id: "22222222-2222-4333-8444-555555555555",
      user_id: "user-1",
      recipient_name: "Kho cũ thiếu phường",
      recipient_phone: "0909876543",
      province_code: "01",
      province_name: "Hà Nội",
      ward_code: "",
      ward_name: "",
      street_address: "55 Hàng Bài",
      is_default: false,
    },
    { invalid: true },
  ]);

  assert.equal(normalized.length, 2);
  assert.equal(normalized[0].recipient_name, "Kho Quận 1");
  assert.equal(normalized[0].province_code, "79");
  assert.equal(normalized[0].ward_code, "26734");
  assert.equal(normalized[0].is_default, true);
  assert.equal(checkPickupAddressEligibility(normalized[0]).eligible, true);
  assert.equal(checkPickupAddressEligibility(normalized[1]).eligible, false);
});

test("UC-SHIP06: errorResponse maps 400/403/404/409 pickup-address errors to Vietnamese and keeps effect note", async () => {
  const errorCases = [
    {
      err: new GatewayError(
        "invalid",
        "INVALID_ARGUMENT",
        "pickup address must have province and ward"
      ),
      status: 400,
      contains: "phường/xã",
    },
    {
      err: new GatewayError(
        "forbidden",
        "PERMISSION_DENIED",
        "pickup address does not belong to shop owner"
      ),
      status: 403,
      contains: "chủ cửa hàng",
    },
    {
      err: new GatewayError("not_found", "NOT_FOUND", "pickup address not found"),
      status: 404,
      contains: "Không tìm thấy",
    },
    {
      err: new GatewayError(
        "conflict",
        "FAILED_PRECONDITION",
        "only ACTIVE shops can update pickup address"
      ),
      status: 409,
      contains: "đang hoạt động",
    },
  ];
  for (const tc of errorCases) {
    const resp = errorResponse(tc.err, SELLER_PICKUP_ADDRESS_ERROR_MESSAGES);
    assert.equal(resp.status, tc.status);
    const body = await resp.json();
    assert.ok(
      body?.error?.message && body.error.message.includes(tc.contains),
      `expected status ${tc.status} message to include "${tc.contains}", got: ${JSON.stringify(body)}`
    );
  }

  assert.equal(
    PICKUP_ADDRESS_EFFECT_NOTE,
    "Vận đơn đã tạo giữ địa chỉ kho cũ. Đơn chưa tạo vận đơn sẽ lấy hàng ở kho mới; phí vận chuyển của đơn đã đặt không đổi."
  );
});
