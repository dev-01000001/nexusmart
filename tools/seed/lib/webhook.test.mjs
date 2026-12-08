import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";

import {
  isIdempotencyKeyConflict,
  postSignedWebhook,
  signWebhookPayload,
} from "./webhook.mjs";
import { apiRequest } from "../seed.mjs";

test("webhook: signWebhookPayload signs {ts}.{rawBody} (matching shipping and payment backends)", () => {
  const secret = "dev-webhook-secret";
  const rawBody = JSON.stringify({ event_id: "ev-1", raw_status: "delivering" });
  const ts = 1700000123;

  const headers = signWebhookPayload(secret, rawBody, ts);
  const wrongBodyOnly = crypto.createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
  const expectedWithTsPrefix = crypto
    .createHmac("sha256", secret)
    .update(`${ts}.${rawBody}`, "utf8")
    .digest("hex");

  assert.equal(headers["X-Timestamp"], String(ts));
  assert.equal(headers["X-Signature"], expectedWithTsPrefix);
  assert.notEqual(headers["X-Signature"], wrongBodyOnly);
});

test("webhook: postSignedWebhook sends rawBody and valid timestamp-bound X-Signature", async () => {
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
  const ts = opts.headers["X-Timestamp"];
  const expectedSig = crypto
    .createHmac("sha256", "ship-secret")
    .update(`${ts}.${opts.rawBody}`, "utf8")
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

test("webhook: postSignedWebhook re-signs fresh X-Timestamp on each 429 retry of apiRequest", async () => {
  const secret = "pay-retry-secret";
  const payload = { order_group_id: "grp-retry-1", status: "SUCCEEDED" };
  let fakeNowMs = 1_700_000_000_000;
  const attempts = [];

  const apiFn = (method, path, opts) =>
    apiRequest(method, path, {
      ...opts,
      baseUrl: "http://mock.local",
      sleepFn: async (ms) => {
        fakeNowMs += ms;
      },
      fetchFn: async (_url, init) => {
        const nowSec = Math.floor(fakeNowMs / 1000);
        const sentTs = Number(init.headers["X-Timestamp"]);
        const sentSig = init.headers["X-Signature"];
        attempts.push({ nowSec, sentTs, sentSig, body: init.body });

        if (attempts.length === 1) {
          return {
            status: 429,
            ok: false,
            headers: new Headers({ "retry-after": "360" }),
            text: async () => "rate limited",
          };
        }
        if (Math.abs(nowSec - sentTs) > 300) {
          return {
            status: 401,
            ok: false,
            headers: new Headers(),
            text: async () => JSON.stringify({ error: { code: "STALE_TIMESTAMP", message: "stale" } }),
          };
        }
        return {
          status: 200,
          ok: true,
          headers: new Headers(),
          text: async () => JSON.stringify({ ok: true }),
        };
      },
    });

  const res = await postSignedWebhook(apiFn, "/webhooks/payment", payload, secret, {
    nowFn: () => fakeNowMs,
  });

  assert.equal(res.status, 200);
  assert.equal(attempts.length, 2);
  assert.equal(attempts[0].sentTs, 1_700_000_000);
  assert.equal(attempts[1].sentTs, 1_700_000_360);
  const expectedSig0 = crypto
    .createHmac("sha256", secret)
    .update(`${attempts[0].sentTs}.${JSON.stringify(payload)}`, "utf8")
    .digest("hex");
  const expectedSig1 = crypto
    .createHmac("sha256", secret)
    .update(`${attempts[1].sentTs}.${JSON.stringify(payload)}`, "utf8")
    .digest("hex");
  assert.equal(attempts[0].sentSig, expectedSig0);
  assert.equal(attempts[1].sentSig, expectedSig1);
  assert.notEqual(attempts[0].sentSig, attempts[1].sentSig);
});
