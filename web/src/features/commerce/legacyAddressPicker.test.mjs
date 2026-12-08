// Unit tests for Item 3 (UC-SHIP01): map-legacy candidate selection, homonym legacy_district display,
// match_level === "province" fallback, and backward compatibility when new fields are omitted.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildSelectionFromLegacyCandidate,
  resolveLegacyCodesForPayload,
  resolveMapLegacyAddressOutcome,
} from "./addressHelpers.ts";
import { normalizeMapLegacyAddressResponse } from "../../lib/server/address.ts";

test("UC-SHIP01: backward-compatible response without ambiguous/match_level/candidates behaves identically", () => {
  const exact = resolveMapLegacyAddressOutcome({
    found: true,
    province_code: "79",
    province_name: "Thành phố Hồ Chí Minh",
    ward_code: "26800",
    ward_name: "Phường Linh Xuân",
    legacy_province_code: "79",
    legacy_district_code: "769",
    legacy_ward_code: "26800",
  });

  assert.equal(exact.kind, "exact");
  assert.equal(exact.provinceCode, "79");
  assert.equal(exact.wardCode, "26800");
  assert.deepEqual(resolveLegacyCodesForPayload(exact.legacyCodes, "79", "26800"), {
    legacy_province_code: "79",
    legacy_district_code: "769",
    legacy_ward_code: "26800",
  });

  const missing = resolveMapLegacyAddressOutcome({
    found: false,
    province_code: "",
    province_name: "",
    ward_code: "",
    ward_name: "",
  });
  assert.equal(missing.kind, "not_found");
});

test("UC-SHIP01: population-split ambiguous response lists selectable candidates and fills chosen province/ward", () => {
  const outcome = resolveMapLegacyAddressOutcome({
    found: false,
    province_code: "01",
    province_name: "Thành phố Hà Nội",
    ward_code: "",
    ward_name: "",
    ambiguous: true,
    match_level: "ward",
    candidates: [
      {
        province_code: "01",
        province_name: "Thành phố Hà Nội",
        ward_code: "00622",
        ward_name: "Phường Từ Liêm",
        legacy_province: "Thành phố Hà Nội",
        legacy_district: "Quận Nam Từ Liêm",
        legacy_ward: "Phường Đại Mỗ",
        legacy_province_code: "01",
        legacy_district_code: "019",
        legacy_ward_code: "00634",
        merge_scope: "PARTIAL",
        is_default: false,
      },
      {
        province_code: "01",
        province_name: "Thành phố Hà Nội",
        ward_code: "00634",
        ward_name: "Phường Đại Mỗ",
        legacy_province: "Thành phố Hà Nội",
        legacy_district: "Quận Nam Từ Liêm",
        legacy_ward: "Phường Đại Mỗ",
        legacy_province_code: "01",
        legacy_district_code: "019",
        legacy_ward_code: "00634",
        merge_scope: "PARTIAL",
        is_default: false,
      },
    ],
  });

  assert.equal(outcome.kind, "ambiguous");
  assert.equal(outcome.defaultCandidateKey, null);
  assert.equal(outcome.defaultSelection, null);
  assert.equal(outcome.provinceCode, "01");
  assert.equal(outcome.candidates.length, 2);
  assert.notEqual(outcome.candidates[0].key, outcome.candidates[1].key);

  const picked = buildSelectionFromLegacyCandidate(outcome.candidates[1].candidate);
  assert.equal(picked.provinceCode, "01");
  assert.equal(picked.wardCode, "00634");
  assert.equal(picked.wardName, "Phường Đại Mỗ");
  assert.deepEqual(resolveLegacyCodesForPayload(picked.legacyCodes, "01", "00634"), {
    legacy_province_code: "01",
    legacy_district_code: "019",
    legacy_ward_code: "00634",
  });
});

test("UC-SHIP01: homonym or duplicate ward names display legacy_district to disambiguate", () => {
  const outcome = resolveMapLegacyAddressOutcome({
    found: false,
    province_code: "79",
    province_name: "Thành phố Hồ Chí Minh",
    ward_code: "",
    ward_name: "",
    ambiguous: true,
    match_level: "ward",
    candidates: [
      {
        province_code: "79",
        province_name: "Thành phố Hồ Chí Minh",
        ward_code: "27001",
        ward_name: "Phường Tân Hưng",
        legacy_province: "Thành phố Hồ Chí Minh",
        legacy_district: "Quận 7",
        legacy_ward: "Phường Tân Hưng",
        legacy_province_code: "79",
        legacy_district_code: "778",
        legacy_ward_code: "27475",
        merge_scope: "FULL",
        is_default: false,
      },
      {
        province_code: "79",
        province_name: "Thành phố Hồ Chí Minh",
        ward_code: "27002",
        ward_name: "Phường Tân Hưng",
        legacy_province: "Thành phố Hồ Chí Minh",
        legacy_district: "Quận 12",
        legacy_ward: "Phường Tân Hưng Thuận",
        legacy_province_code: "79",
        legacy_district_code: "761",
        legacy_ward_code: "26785",
        merge_scope: "FULL",
        is_default: false,
      },
    ],
  });

  assert.equal(outcome.kind, "ambiguous");
  assert.equal(outcome.candidates[0].showLegacyDistrict, true);
  assert.equal(outcome.candidates[0].legacyDistrict, "Quận 7");
  assert.equal(outcome.candidates[1].showLegacyDistrict, true);
  assert.equal(outcome.candidates[1].legacyDistrict, "Quận 12");
});

test("UC-SHIP01: found=true with candidates.length > 1 (PARTIAL_ALL_POP) opens picker and pre-selects default", () => {
  const outcome = resolveMapLegacyAddressOutcome({
    found: true,
    province_code: "79",
    province_name: "Thành phố Hồ Chí Minh",
    ward_code: "26901",
    ward_name: "Phường An Khánh",
    legacy_province_code: "79",
    legacy_district_code: "769",
    legacy_ward_code: "27088",
    ambiguous: false,
    match_level: "ward",
    candidates: [
      {
        province_code: "79",
        province_name: "Thành phố Hồ Chí Minh",
        ward_code: "26901",
        ward_name: "Phường An Khánh",
        legacy_province: "Thành phố Hồ Chí Minh",
        legacy_district: "Thành phố Thủ Đức",
        legacy_ward: "Phường An Lợi Đông",
        legacy_province_code: "79",
        legacy_district_code: "769",
        legacy_ward_code: "27088",
        merge_scope: "PARTIAL_ALL_POP",
        is_default: true,
      },
      {
        province_code: "79",
        province_name: "Thành phố Hồ Chí Minh",
        ward_code: "26902",
        ward_name: "Phường Thủ Thiêm",
        legacy_province: "Thành phố Hồ Chí Minh",
        legacy_district: "Thành phố Thủ Đức",
        legacy_ward: "Phường An Lợi Đông",
        legacy_province_code: "79",
        legacy_district_code: "769",
        legacy_ward_code: "27088",
        merge_scope: "PARTIAL_LAND_ONLY",
        is_default: false,
      },
    ],
  });

  assert.equal(outcome.kind, "ambiguous");
  assert.equal(outcome.defaultCandidateKey, outcome.candidates[0].key);
  assert.ok(outcome.defaultSelection);
  assert.equal(outcome.defaultSelection.wardCode, "26901");
  // Never leaks raw enum codes in user-facing hints
  assert.doesNotMatch(outcome.candidates[0].scopeHint ?? "", /PARTIAL_ALL_POP/);
  assert.doesNotMatch(outcome.candidates[1].scopeHint ?? "", /PARTIAL_LAND_ONLY/);
});

test("UC-SHIP01: match_level === 'province' fills province and prompts manual ward selection", () => {
  const outcome = resolveMapLegacyAddressOutcome({
    found: false,
    province_code: "48",
    province_name: "Thành phố Đà Nẵng",
    ward_code: "",
    ward_name: "",
    legacy_province_code: "48",
    ambiguous: false,
    match_level: "province",
    candidates: [],
  });

  assert.equal(outcome.kind, "province_only");
  assert.equal(outcome.provinceCode, "48");
  assert.equal(outcome.provinceName, "Thành phố Đà Nẵng");
  assert.match(outcome.notice, /phường\/xã/i);
});

test("UC-SHIP01: normalizeMapLegacyAddressResponse preserves 12 candidate fields and handles missing fields", () => {
  const normalized = normalizeMapLegacyAddressResponse({
    found: false,
    province_code: "01",
    province_name: "Thành phố Hà Nội",
    ward_code: "",
    ward_name: "",
    ambiguous: true,
    match_level: "ward",
    candidates: [
      {
        province_code: "01",
        province_name: "Thành phố Hà Nội",
        ward_code: "00622",
        ward_name: "Phường Từ Liêm",
        legacy_province: "Thành phố Hà Nội",
        legacy_district: "Quận Nam Từ Liêm",
        legacy_ward: "Phường Đại Mỗ",
        legacy_province_code: "01",
        legacy_district_code: "019",
        legacy_ward_code: "00634",
        merge_scope: "PARTIAL",
        is_default: false,
      },
    ],
  });

  assert.equal(normalized.ambiguous, true);
  assert.equal(normalized.match_level, "ward");
  assert.equal(normalized.candidates?.length, 1);
  assert.deepEqual(normalized.candidates?.[0], {
    province_code: "01",
    province_name: "Thành phố Hà Nội",
    ward_code: "00622",
    ward_name: "Phường Từ Liêm",
    legacy_province: "Thành phố Hà Nội",
    legacy_district: "Quận Nam Từ Liêm",
    legacy_ward: "Phường Đại Mỗ",
    legacy_province_code: "01",
    legacy_district_code: "019",
    legacy_ward_code: "00634",
    merge_scope: "PARTIAL",
    is_default: false,
  });

  const legacyOnly = normalizeMapLegacyAddressResponse({
    found: true,
    province_code: "79",
    province_name: "TP.HCM",
    ward_code: "26800",
    ward_name: "Phường Linh Xuân",
  });
  assert.equal(legacyOnly.found, true);
  assert.equal(legacyOnly.ambiguous, false);
  assert.equal(legacyOnly.match_level, "");
  assert.deepEqual(legacyOnly.candidates, []);
});
