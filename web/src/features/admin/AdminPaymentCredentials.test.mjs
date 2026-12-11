// Unit tests for UC-A13 write-only payment method credentials validation and preview helpers.
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/admin/AdminPaymentCredentials.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  PAYMENT_METHOD_CREDENTIAL_FIELDS,
  buildWriteOnlyCredentialsPayload,
  formatCredentialPreviewEntries,
  validatePaymentMethodConfigInput,
} from "./AdminConfigValidators.ts";

test("UC-A13: validatePaymentMethodConfigInput accepts valid write-only credentials per method and omits blanks", () => {
  const res = validatePaymentMethodConfigInput(
    {
      enabled: true,
      min_order_vnd: 0,
      max_order_vnd: 50_000_000,
      expiry_minutes: 15,
      note: "Đổi khóa PayOS",
      expected_version: 3,
      credentials: {
        api_key: "  sk_live_secret_1a2b  ",
        checksum_key: "   ",
      },
    },
    { method: "VIETQR" }
  );
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.deepEqual(res.value.credentials, { api_key: "sk_live_secret_1a2b" });
  }

  // All-blank credentials map is omitted so existing DB credentials stay untouched
  const blank = validatePaymentMethodConfigInput(
    {
      enabled: true,
      min_order_vnd: 0,
      max_order_vnd: 0,
      expiry_minutes: 15,
      expected_version: 1,
      credentials: { api_key: "  " },
    },
    { method: "VIETQR" }
  );
  assert.equal(blank.ok, true);
  if (blank.ok) {
    assert.equal("credentials" in blank.value, false);
  }
});

test("UC-A13: rejects unknown credential keys, COD credentials, control chars, and invalid ZaloPay app_id without echoing secrets", () => {
  const unknownKey = validatePaymentMethodConfigInput(
    {
      enabled: true,
      min_order_vnd: 0,
      max_order_vnd: 0,
      expiry_minutes: 15,
      expected_version: 1,
      credentials: { arbitrary_key: "SUPER_SECRET_VALUE" },
    },
    { method: "ZALOPAY" }
  );
  assert.equal(unknownKey.ok, false);
  if (!unknownKey.ok) {
    assert.equal(unknownKey.code, "INVALID_CREDENTIAL_KEY");
    assert.equal(unknownKey.message.includes("SUPER_SECRET_VALUE"), false);
  }

  const codCred = validatePaymentMethodConfigInput(
    {
      enabled: true,
      min_order_vnd: 0,
      max_order_vnd: 5_000_000,
      expiry_minutes: 0,
      expected_version: 1,
      credentials: { api_key: "SECRET" },
    },
    { method: "COD" }
  );
  assert.equal(codCred.ok, false);
  if (!codCred.ok) assert.equal(codCred.code, "INVALID_CREDENTIAL_KEY");

  const badAppId = validatePaymentMethodConfigInput(
    {
      enabled: true,
      min_order_vnd: 0,
      max_order_vnd: 0,
      expiry_minutes: 15,
      expected_version: 1,
      credentials: { app_id: "not-a-number" },
    },
    { method: "ZALOPAY" }
  );
  assert.equal(badAppId.ok, false);
  if (!badAppId.ok) {
    assert.equal(badAppId.code, "INVALID_CREDENTIAL_VALUE");
    assert.equal(badAppId.message.includes("not-a-number"), false);
  }

  const ctrlChar = validatePaymentMethodConfigInput(
    {
      enabled: true,
      min_order_vnd: 0,
      max_order_vnd: 0,
      expiry_minutes: 15,
      expected_version: 1,
      credentials: { key1: "abc\ndef" },
    },
    { method: "ZALOPAY" }
  );
  assert.equal(ctrlChar.ok, false);
  if (!ctrlChar.ok) assert.equal(ctrlChar.message.includes("abc"), false);
});

test("UC-A13: buildWriteOnlyCredentialsPayload & formatCredentialPreviewEntries handle VIETQR/ZALOPAY specs", () => {
  assert.equal(PAYMENT_METHOD_CREDENTIAL_FIELDS.COD.length, 0);
  assert.ok(PAYMENT_METHOD_CREDENTIAL_FIELDS.VIETQR.some((f) => f.key === "api_key"));
  assert.ok(PAYMENT_METHOD_CREDENTIAL_FIELDS.ZALOPAY.some((f) => f.key === "key2"));

  const payload = buildWriteOnlyCredentialsPayload("ZALOPAY", {
    app_id: " 2554 ",
    key1: "",
    key2: "  my_secret_key2 ",
  });
  assert.deepEqual(payload, { app_id: "2554", key2: "my_secret_key2" });

  const entries = formatCredentialPreviewEntries("VIETQR", {
    api_key: "••••1a2b",
    webhook_secret: "••••9f0e",
  });
  assert.deepEqual(entries, [
    { key: "api_key", label: "Khóa API (API Key)", preview: "••••1a2b" },
    { key: "webhook_secret", label: "Khóa bí mật webhook", preview: "••••9f0e" },
  ]);
});
