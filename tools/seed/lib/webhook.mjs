import crypto from "node:crypto";

/**
 * Constant-format HMAC-SHA256 webhook signer (docs/contracts.md §4.9).
 * Signs rawBody ONLY; X-Timestamp is sent separately for replay protection.
 * Never log the secret or returned signature.
 */
export function signWebhookPayload(secret, rawBody, timestampSec = Math.floor(Date.now() / 1000)) {
  const sig = crypto.createHmac("sha256", String(secret)).update(rawBody, "utf8").digest("hex");
  return {
    "X-Signature": sig,
    "X-Timestamp": String(Math.trunc(timestampSec)),
  };
}

export async function postSignedWebhook(apiFn, path, payload, secret, { nowFn = Date.now } = {}) {
  const rawBody = JSON.stringify(payload);
  const buildHeaders = () => signWebhookPayload(secret, rawBody, Math.floor(nowFn() / 1000));
  return apiFn("POST", path, {
    body: payload,
    rawBody,
    headers: buildHeaders(),
    buildHeaders,
  });
}

export function isIdempotencyKeyConflict(res) {
  if (!res || res.status !== 409) return false;
  const code = String(res.data?.error?.code || "");
  const message = String(res.data?.error?.message || "");
  return code === "IDEMPOTENCY_KEY_CONFLICT" || message.includes("IDEMPOTENCY_KEY_CONFLICT");
}
