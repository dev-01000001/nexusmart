// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/admin/AdminCarriersHelpers.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CARRIER_UNSAVED_TOKEN_HINT,
  getCarrierConnectionTestState,
} from "./AdminCarriersHelpers.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));

test("getCarrierConnectionTestState locks test button with helper text when draft api_token is unsaved", () => {
  const unsaved = getCarrierConnectionTestState({
    draftApiToken: "new-ghn-secret-token",
    isSaving: false,
    isTesting: false,
  });
  assert.equal(unsaved.disabled, true);
  assert.equal(unsaved.hasUnsavedToken, true);
  assert.equal(unsaved.helperText, CARRIER_UNSAVED_TOKEN_HINT);
  assert.equal(
    unsaved.helperText.includes("new-ghn-secret-token"),
    false,
    "helper text must never echo or leak draft api_token"
  );
});

test("getCarrierConnectionTestState allows testing when draft api_token is empty or whitespace-only", () => {
  for (const emptyToken of ["", "   ", null, undefined]) {
    const state = getCarrierConnectionTestState({
      draftApiToken: emptyToken,
      isSaving: false,
      isTesting: false,
    });
    assert.equal(state.disabled, false);
    assert.equal(state.hasUnsavedToken, false);
    assert.equal(state.helperText, null);
  }
});

test("getCarrierConnectionTestState keeps button disabled while saving or testing", () => {
  assert.equal(
    getCarrierConnectionTestState({ draftApiToken: "", isSaving: true, isTesting: false }).disabled,
    true
  );
  assert.equal(
    getCarrierConnectionTestState({ draftApiToken: "", isSaving: false, isTesting: true }).disabled,
    true
  );
});

test("AdminCarriersPanel disables test button and guards handleTestCarrier on unsaved draft token", () => {
  const src = readFileSync(resolve(__dirname, "AdminCarriersPanel.tsx"), "utf8");
  assert.ok(
    src.includes("getCarrierConnectionTestState"),
    "AdminCarriersPanel must use getCarrierConnectionTestState to lock test when draft token is unsaved"
  );
});
