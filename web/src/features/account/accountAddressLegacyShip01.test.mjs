import assert from "node:assert/strict";
import test from "node:test";
import { mapGatewayAddress, toOrderAddressBookItem } from "./accountTypes.ts";
import {
  buildAccountAddressSubmitPayload,
  resolveInitialMappedLegacyCodes,
} from "./accountAddressPayload.ts";

test("SHIP01 edit address form preserves existing legacy_* codes and sends new mapped legacy_* codes", () => {
  // 1. mapGatewayAddress preserves legacy_* codes when present
  const mapped = mapGatewayAddress({
    id: "addr-1",
    recipient_name: "Minh",
    recipient_phone: "0901234567",
    province_code: "79",
    province_name: "TP. Hồ Chí Minh",
    ward_code: "26734",
    ward_name: "Phường Sài Gòn",
    street_address: "12 Lê Lợi",
    legacy_province_code: "79",
    legacy_district_code: "760",
    legacy_ward_code: "26734",
    is_default: true,
  });
  assert.equal(mapped.legacyProvinceCode, "79");
  assert.equal(mapped.legacyDistrictCode, "760");
  assert.equal(mapped.legacyWardCode, "26734");

  const bookItem = toOrderAddressBookItem(mapped);
  assert.equal(bookItem.legacy_province_code, "79");
  assert.equal(bookItem.legacy_district_code, "760");
  assert.equal(bookItem.legacy_ward_code, "26734");

  // 2. Initial editing state seeds mappedLegacyCodes from editingAddress
  const seeded = resolveInitialMappedLegacyCodes(mapped);
  assert.deepEqual(seeded, {
    provinceCode: "79",
    districtCode: "760",
    wardCode: "26734",
    targetProvinceCode: "79",
    targetWardCode: "26734",
  });

  // 3. Editing recipient/street on same province+ward preserves legacy_* codes in PUT payload
  const sameLocPayload = buildAccountAddressSubmitPayload({
    values: {
      recipientName: "Minh Updated",
      phone: "0901234567",
      streetAddress: "14 Lê Lợi",
      isDefault: true,
    },
    selectedProvince: { code: "79", name: "TP. Hồ Chí Minh" },
    selectedWard: { code: "26734", name: "Phường Sài Gòn" },
    mappedLegacyCodes: seeded,
  });
  assert.equal(sameLocPayload.legacy_province_code, "79");
  assert.equal(sameLocPayload.legacy_district_code, "760");
  assert.equal(sameLocPayload.legacy_ward_code, "26734");

  // 4. Changing ward without a new map-legacy lookup omits stale legacy_* codes
  const changedLocPayload = buildAccountAddressSubmitPayload({
    values: {
      recipientName: "Minh Updated",
      phone: "0901234567",
      streetAddress: "14 Lê Lợi",
      isDefault: true,
    },
    selectedProvince: { code: "79", name: "TP. Hồ Chí Minh" },
    selectedWard: { code: "26740", name: "Phường Bến Thành" },
    mappedLegacyCodes: seeded,
  });
  assert.equal("legacy_province_code" in changedLocPayload, false);
  assert.equal("legacy_district_code" in changedLocPayload, false);
  assert.equal("legacy_ward_code" in changedLocPayload, false);
});
