import assert from "node:assert/strict";
import test from "node:test";
import * as flashQueue from "./flashSaleQueue.ts";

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

test("B16 resolveAdmittedQueueToken uses cached token for same flashSaleId when ADMITTED has empty token", async () => {
  assert.equal(typeof flashQueue.resolveAdmittedQueueToken, "function");
  const storage = makeMemoryStorage();
  const now = Date.parse("2026-12-11T10:00:00Z");

  flashQueue.saveFlashAdmissionToken(
    {
      flashSaleId: "fs-live-1",
      token: "cached-token-123",
      expiresAt: "2026-12-11T10:02:00Z",
    },
    storage
  );

  let rejoinCalls = 0;
  const res = await flashQueue.resolveAdmittedQueueToken({
    flashSaleId: "fs-live-1",
    initial: {
      flash_sale_id: "fs-live-1",
      status: "ADMITTED",
      position: 0,
      total_waiting: 0,
      admission_token: "",
      admission_expires_at: null,
      retry_after_ms: 2000,
    },
    rejoinQueue: async () => {
      rejoinCalls += 1;
      throw new Error("should not call rejoin when valid cached token exists");
    },
    storage,
    nowMs: now,
  });

  assert.equal(res.kind, "admitted");
  assert.equal(res.token, "cached-token-123");
  assert.equal(rejoinCalls, 0);
});

test("B16 resolveAdmittedQueueToken ignores cached token from another flashSaleId or expired token and retries POST queue once", async () => {
  const storage = makeMemoryStorage();
  const now = Date.parse("2026-12-11T10:00:00Z");

  // Token belongs to a DIFFERENT flashSaleId
  flashQueue.saveFlashAdmissionToken(
    {
      flashSaleId: "fs-other",
      token: "other-token",
      expiresAt: "2026-12-11T10:02:00Z",
    },
    storage
  );

  let rejoinCalls = 0;
  const res = await flashQueue.resolveAdmittedQueueToken({
    flashSaleId: "fs-live-2",
    initial: {
      flash_sale_id: "fs-live-2",
      status: "ADMITTED",
      position: 0,
      total_waiting: 0,
      admission_token: "",
      admission_expires_at: null,
      retry_after_ms: 2000,
    },
    rejoinQueue: async () => {
      rejoinCalls += 1;
      return {
        flash_sale_id: "fs-live-2",
        status: "ADMITTED",
        position: 0,
        total_waiting: 0,
        admission_token: "fresh-rejoined-token",
        admission_expires_at: "2026-12-11T10:02:00Z",
        retry_after_ms: 2000,
      };
    },
    storage,
    nowMs: now,
  });

  assert.equal(rejoinCalls, 1);
  assert.equal(res.kind, "admitted");
  assert.equal(res.token, "fresh-rejoined-token");
  assert.equal(res.expiresAt, "2026-12-11T10:02:00Z");
});

test("B16 resolveAdmittedQueueToken returns missing_token error only after 1 rejoin still has empty token", async () => {
  const storage = makeMemoryStorage();
  const now = Date.parse("2026-12-11T10:00:00Z");

  let rejoinCalls = 0;
  const res = await flashQueue.resolveAdmittedQueueToken({
    flashSaleId: "fs-live-3",
    initial: {
      flash_sale_id: "fs-live-3",
      status: "ADMITTED",
      position: 0,
      total_waiting: 0,
      admission_token: "",
      admission_expires_at: null,
      retry_after_ms: 2000,
    },
    rejoinQueue: async () => {
      rejoinCalls += 1;
      return {
        flash_sale_id: "fs-live-3",
        status: "ADMITTED",
        position: 0,
        total_waiting: 0,
        admission_token: "",
        admission_expires_at: null,
        retry_after_ms: 2000,
      };
    },
    storage,
    nowMs: now,
  });

  assert.equal(rejoinCalls, 1);
  assert.equal(res.kind, "missing_token");
});

test("B16 resolveAdmittedQueueToken returns direct token when backend returns ADMITTED with token", async () => {
  const storage = makeMemoryStorage();
  let rejoinCalls = 0;
  const res = await flashQueue.resolveAdmittedQueueToken({
    flashSaleId: "fs-live-4",
    initial: {
      flash_sale_id: "fs-live-4",
      status: "ADMITTED",
      position: 0,
      total_waiting: 0,
      admission_token: "direct-token",
      admission_expires_at: "2026-12-11T10:02:00Z",
      retry_after_ms: 2000,
    },
    rejoinQueue: async () => {
      rejoinCalls += 1;
      throw new Error("should not rejoin");
    },
    storage,
  });

  assert.equal(rejoinCalls, 0);
  assert.equal(res.kind, "admitted");
  assert.equal(res.token, "direct-token");
});
