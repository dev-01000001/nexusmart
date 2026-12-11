import assert from "node:assert/strict";
import test from "node:test";
import {
  clearFlashAdmissionToken,
  computeQueueRemainingSeconds,
  extractQueueEnabledByFlashSaleId,
  formatQueueRateLimitMessage,
  normalizeFlashSaleQueueResponse,
  readActiveFlashAdmissionToken,
  saveFlashAdmissionToken,
} from "./flashSaleQueue.ts";

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
  };
}

test("B16 Flash Sale queue helpers: admission token storage, TTL expiry, queue map, and 429 copy", () => {
  const storage = makeMemoryStorage();
  const now = Date.parse("2026-12-11T10:00:00Z");

  saveFlashAdmissionToken(
    {
      flashSaleId: "fs-1",
      token: "adm-tok-xyz",
      expiresAt: "2026-12-11T10:02:00Z",
    },
    storage
  );

  // Active before expiry
  const active = readActiveFlashAdmissionToken(now, storage);
  assert.equal(active?.token, "adm-tok-xyz");
  assert.equal(active?.flashSaleId, "fs-1");

  // Expired returns null and clears storage
  const expired = readActiveFlashAdmissionToken(Date.parse("2026-12-11T10:03:00Z"), storage);
  assert.equal(expired, null);

  saveFlashAdmissionToken(
    { flashSaleId: "fs-1", token: "t2", expiresAt: "2026-12-11T10:05:00Z" },
    storage
  );
  clearFlashAdmissionToken(storage);
  assert.equal(readActiveFlashAdmissionToken(now, storage), null);

  assert.equal(computeQueueRemainingSeconds("2026-12-11T10:01:30Z", now), 90);
  assert.equal(computeQueueRemainingSeconds("2026-12-11T09:59:00Z", now), 0);

  assert.deepEqual(
    extractQueueEnabledByFlashSaleId([
      { id: "fs-1", queue_enabled: true },
      { id: "fs-2", queue_enabled: false },
    ]),
    { "fs-1": true, "fs-2": false }
  );

  const norm = normalizeFlashSaleQueueResponse(
    { status: "WAITING", position: 4, total_waiting: 20, retry_after_ms: 100 },
    "fs-1"
  );
  assert.equal(norm.status, "WAITING");
  assert.equal(norm.position, 4);
  assert.equal(norm.retry_after_ms, 1000);

  assert.match(formatQueueRateLimitMessage(12), /12 giây/);
});
