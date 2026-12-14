import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  classifyFlashSaleQueueClientError,
  clearFlashAdmissionToken,
  computeQueueRemainingSeconds,
  extractQueueEnabledByFlashSaleId,
  FLASH_SALE_QUEUE_FULL_MESSAGE,
  formatQueueRateLimitMessage,
  normalizeFlashSaleQueueResponse,
  readActiveFlashAdmissionToken,
  saveFlashAdmissionToken,
} from "./flashSaleQueue.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));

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

test("L-19 (Vòng 5): classifyFlashSaleQueueClientError separates FLASH_SALE_QUEUE_FULL from RATE_LIMITED and never pauses/enqueues on queue full", () => {
  // 1. POST queue returns 429 FLASH_SALE_QUEUE_FULL -> buyer is NOT in queue (no pausePolling, no pending target, distinct title)
  const joinFull = classifyFlashSaleQueueClientError({
    phase: "join",
    status: 429,
    code: "FLASH_SALE_QUEUE_FULL",
    message: FLASH_SALE_QUEUE_FULL_MESSAGE,
  });
  assert.equal(joinFull.kind, "queue_full");
  assert.equal(joinFull.pausePolling, false);
  assert.equal(joinFull.keepPendingTarget, false);
  assert.equal(joinFull.title, "Hàng chờ Flash Sale đã đầy");
  assert.equal(joinFull.message, FLASH_SALE_QUEUE_FULL_MESSAGE);

  // 2. Poll/rejoin returns 429 FLASH_SALE_QUEUE_FULL -> also clears pending target and uses queue-full title
  const pollFull = classifyFlashSaleQueueClientError({
    phase: "poll",
    status: 429,
    code: "FLASH_SALE_QUEUE_FULL",
    message: "",
  });
  assert.equal(pollFull.kind, "queue_full");
  assert.equal(pollFull.pausePolling, false);
  assert.equal(pollFull.keepPendingTarget, false);
  assert.equal(pollFull.title, "Hàng chờ Flash Sale đã đầy");
  assert.equal(pollFull.message, FLASH_SALE_QUEUE_FULL_MESSAGE);

  // 3. True 429 RATE_LIMITED -> pauses polling with rate-limit title distinct from queue-full title
  const rateLimited = classifyFlashSaleQueueClientError({
    phase: "poll",
    status: 429,
    code: "RATE_LIMITED",
    message: "Bạn thao tác quá nhanh. Vui lòng thử lại sau 8 giây.",
  });
  assert.equal(rateLimited.kind, "rate_limited");
  assert.equal(rateLimited.pausePolling, true);
  assert.equal(rateLimited.keepPendingTarget, true);
  assert.equal(rateLimited.title, "Tạm giới hạn lượt kiểm tra hàng đợi");
  assert.notEqual(rateLimited.title, joinFull.title);

  // 4. 401 -> unauthenticated redirect
  const unauth = classifyFlashSaleQueueClientError({
    phase: "join",
    status: 401,
    code: "UNAUTHENTICATED",
    message: "Vui lòng đăng nhập.",
  });
  assert.equal(unauth.kind, "unauthenticated");
  assert.equal(unauth.pausePolling, false);
  assert.equal(unauth.keepPendingTarget, false);

  // 5. Other queue errors (e.g. 409 FLASH_SALE_NOT_ACTIVE / 503) -> distinct generic queue title, not rate-limit
  const joinOther = classifyFlashSaleQueueClientError({
    phase: "join",
    status: 409,
    code: "FLASH_SALE_NOT_ACTIVE",
    message: "Chương trình Flash Sale chưa bắt đầu hoặc đã kết thúc.",
  });
  assert.equal(joinOther.kind, "other");
  assert.equal(joinOther.pausePolling, false);
  assert.equal(joinOther.keepPendingTarget, false);
  assert.equal(joinOther.title, "Không thể xếp hàng mua Flash Sale");
  assert.notEqual(joinOther.title, rateLimited.title);

  const pollOther = classifyFlashSaleQueueClientError({
    phase: "poll",
    status: 503,
    code: "UNAVAILABLE",
    message: "",
  });
  assert.equal(pollOther.kind, "other");
  assert.equal(pollOther.pausePolling, false);
  assert.equal(pollOther.keepPendingTarget, true);
  assert.match(pollOther.message, /Không thể kiểm tra vị trí hàng đợi/);

  // 6. FlashSaleClient wires classifyFlashSaleQueueClientError and renders dynamic queueError.title
  const clientSrc = readFileSync(
    resolve(__dirname, "../../app/(site)/s/[host]/flash-sale/FlashSaleClient.tsx"),
    "utf8"
  );
  assert.match(clientSrc, /classifyFlashSaleQueueClientError\s*\(/);
  assert.match(clientSrc, /queueError\.title/);
  assert.doesNotMatch(
    clientSrc,
    /\?\s*"Tạm giới hạn lượt kiểm tra hàng đợi"/,
    "FlashSaleClient must not hard-code rate-limit AlertTitle for all queue errors"
  );
});
