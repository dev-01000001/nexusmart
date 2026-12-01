// Unit tests for PDP inline voucher saving helpers (Item 25 / UC-B22).
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/site/pdpVoucherHelpers.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildPdpVoucherLoginHref,
  extractExhaustedVoucherKeys,
  extractSavedVoucherKeys,
  getPdpVoucherKey,
  resolvePdpVoucherButtonState,
} from "./pdpVoucherHelpers.ts";

test("resolvePdpVoucherButtonState handles saved, saving, exhausted, and available states", () => {
  const savedKeys = extractSavedVoucherKeys([
    { id: "v-1", code: "GIAM20", saved: true, remaining_quota: 50 },
    { id: "v-2", code: "GIAM50", saved: false, remaining_quota: 0 },
  ]);
  const exhaustedKeys = extractExhaustedVoucherKeys([
    { id: "v-1", code: "GIAM20", saved: true, remaining_quota: 50 },
    { id: "v-2", code: "GIAM50", saved: false, remaining_quota: 0 },
  ]);

  // Saved wins even if quota is 0
  assert.equal(
    resolvePdpVoucherButtonState({
      voucher: { id: "v-1", code: "GIAM20", remainingUses: 0 },
      savedKeys,
      exhaustedKeys,
      savingKey: null,
    }),
    "saved"
  );

  // Hydrated saved match works by code as well as id
  assert.equal(
    resolvePdpVoucherButtonState({
      voucher: { code: "giam20", remainingUses: 10 },
      savedKeys,
      exhaustedKeys,
      savingKey: null,
    }),
    "saved"
  );

  // Exhausted voucher shows exhausted
  assert.equal(
    resolvePdpVoucherButtonState({
      voucher: { id: "v-2", code: "GIAM50", remainingUses: 10 },
      savedKeys,
      exhaustedKeys,
      savingKey: null,
    }),
    "exhausted"
  );

  // Saving state while request is in flight
  assert.equal(
    resolvePdpVoucherButtonState({
      voucher: { id: "v-3", code: "MOI15", remainingUses: 12 },
      savedKeys,
      exhaustedKeys,
      savingKey: getPdpVoucherKey({ id: "v-3", code: "MOI15" }),
    }),
    "saving"
  );

  // Available voucher ready to save
  assert.equal(
    resolvePdpVoucherButtonState({
      voucher: { id: "v-3", code: "MOI15", remainingUses: 12 },
      savedKeys,
      exhaustedKeys,
      savingKey: null,
    }),
    "available"
  );
});

test("buildPdpVoucherLoginHref returns safe login redirect back to current PDP", () => {
  assert.equal(
    buildPdpVoucherLoginHref("/products/binh-gom-men-lam"),
    "/login?next=%2Fproducts%2Fbinh-gom-men-lam"
  );
  assert.equal(buildPdpVoucherLoginHref(""), "/login?next=%2Fproducts");
  assert.equal(buildPdpVoucherLoginHref("https://evil.example"), "/login?next=%2Fproducts");
});
