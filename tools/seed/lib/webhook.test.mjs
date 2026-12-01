import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";

import {
  isIdempotencyKeyConflict,
  postSignedWebhook,
  signWebhookPayload,
} from "./webhook.mjs";

test("webhook: signWebhookPayload signs rawBody only (matching shipping and payment backends)", () => {
  const secret = "dev-webhook-secret";
  const rawBody = JSON.stringify({ event_id: "ev-1", raw_status: "delivering" });
  const ts = 1700000123;

  const headers = signWebhookPayload(secret, rawBody, ts);
  const expectedBodyOnly = crypto.createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
  const wrongWithTsPrefix = crypto
    .createHmac("sha256", secret)
    .update(`${ts}.${rawBody}`, "utf8")
    .digest("hex");

  assert.equal(headers["X-Timestamp"], String(ts));
  assert.equal(headers["X-Signature"], expectedBodyOnly);
  assert.notEqual(headers["X-Signature"], wrongWithTsPrefix);
});

test("webhook: postSignedWebhook sends rawBody and valid raw-body X-Signature", async () => {
  const calls = [];
  const payload = { order_id: "ord-1", raw_status: "delivered" };
  await postSignedWebhook(
    async (method, path, opts) => {
      calls.push({ method, path, opts });
      return { status: 200, ok: true, data: { ok: true } };
    },
    "/webhooks/shipping/ghn",
    payload,
    "ship-secret"
  );

  assert.equal(calls.length, 1);
  const { method, path, opts } = calls[0];
  assert.equal(method, "POST");
  assert.equal(path, "/webhooks/shipping/ghn");
  assert.equal(opts.rawBody, JSON.stringify(payload));
  const expectedSig = crypto
    .createHmac("sha256", "ship-secret")
    .update(opts.rawBody, "utf8")
    .digest("hex");
  assert.equal(opts.headers["X-Signature"], expectedSig);
});

test("webhook: isIdempotencyKeyConflict matches strict IDEMPOTENCY_KEY_CONFLICT only", () => {
  assert.equal(
    isIdempotencyKeyConflict({ status: 409, data: { error: { code: "IDEMPOTENCY_KEY_CONFLICT" } } }),
    true
  );
  assert.equal(
    isIdempotencyKeyConflict({
      status: 409,
      data: { error: { code: "CONFLICT", message: "IDEMPOTENCY_KEY_CONFLICT: payload differs" } },
    }),
    true
  );
  assert.equal(
    isIdempotencyKeyConflict({
      status: 409,
      data: { error: { code: "COD_PHONE_NOT_VERIFIED", message: "phone unverified" } },
    }),
    false
  );
  assert.equal(
    isIdempotencyKeyConflict({
      status: 409,
      data: { error: { code: "OTHER_CONFLICT", message: "different payload without exact code" } },
    }),
    false
  );
  assert.equal(
    isIdempotencyKeyConflict({ status: 500, data: { error: { code: "IDEMPOTENCY_KEY_CONFLICT" } } }),
    false
  );
});
