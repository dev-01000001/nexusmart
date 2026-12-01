// Unit tests for UC-B16 storefront Flash Sale helpers.
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/commerce/flashSaleHelpers.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  formatUpcomingFlashOpenLabel,
  resolveFlashBuyNextStep,
  validateFlashBuyAttempt,
} from "./flashSaleHelpers.ts";

test("UC-B16: resolveFlashBuyNextStep routes ok -> /checkout, unauthenticated -> /login?next=/flash-sale, failure -> stay", () => {
  assert.deepEqual(resolveFlashBuyNextStep({ ok: true }), {
    kind: "checkout",
    href: "/checkout",
  });
  assert.deepEqual(resolveFlashBuyNextStep({ ok: false, unauthenticated: true }), {
    kind: "login",
    href: "/login?next=%2Fflash-sale",
  });
  assert.deepEqual(resolveFlashBuyNextStep({ ok: false }), { kind: "stay" });
});

test("UC-B16: validateFlashBuyAttempt preserves quota, per-buyer limit, remaining slot, and stock checks", () => {
  const base = {
    hasOption: true,
    flashCountInCart: 0,
    maxItemsPerOrder: 3,
    limitPerBuyer: 2,
    alreadyClaimed: 0,
    liveRemaining: 5,
    skuStock: 10,
    optionLabel: "Size L",
  };
  assert.deepEqual(validateFlashBuyAttempt(base), { ok: true });

  const noOpt = validateFlashBuyAttempt({ ...base, hasOption: false });
  assert.equal(noOpt.ok, false);

  const maxCart = validateFlashBuyAttempt({ ...base, flashCountInCart: 3 });
  assert.equal(maxCart.ok, false);
  assert.match(maxCart.message, /tối đa 3/);

  const buyerCap = validateFlashBuyAttempt({ ...base, alreadyClaimed: 2 });
  assert.equal(buyerCap.ok, false);
  assert.match(buyerCap.message, /tối đa 2 suất/);

  const exhausted = validateFlashBuyAttempt({ ...base, liveRemaining: 0 });
  assert.equal(exhausted.ok, false);
  assert.match(exhausted.message, /đã hết/);

  const oos = validateFlashBuyAttempt({ ...base, skuStock: 0 });
  assert.equal(oos.ok, false);
  assert.match(oos.message, /Size L/);
});

test("UC-B16: formatUpcomingFlashOpenLabel formats same-day and future-day VN opening times clearly", () => {
  // 2026-12-02 10:00 VN = 2026-12-02T03:00:00Z
  const nowMs = Date.parse("2026-12-02T03:00:00Z");
  assert.equal(
    formatUpcomingFlashOpenLabel({ startTime: "20:00", startsAt: "2026-12-02T13:00:00Z" }, nowMs),
    "Mở bán lúc 20:00 hôm nay"
  );
  assert.equal(
    formatUpcomingFlashOpenLabel({ startTime: "09:00", startsAt: "2026-12-03T02:00:00Z" }, nowMs),
    "Mở bán lúc 09:00, 03/12"
  );
  assert.equal(formatUpcomingFlashOpenLabel({ startTime: "12:00" }, nowMs), "Mở bán lúc 12:00");
});

test("UC-B16: FlashSaleClient removes fake reminder button and navigates to /checkout via resolveFlashBuyNextStep", () => {
  const src = readFileSync(
    new URL("../../app/(site)/s/[host]/flash-sale/FlashSaleClient.tsx", import.meta.url),
    "utf8"
  );
  assert.equal(src.includes("Nhắc tôi"), false, "fake Nhắc tôi button must be removed");
  assert.equal(src.includes("remindedIds"), false, "fake remindedIds state must be removed");
  assert.equal(src.includes("handleToggleRemind"), false);
  assert.ok(src.includes("resolveFlashBuyNextStep"));
  assert.ok(src.includes("formatUpcomingFlashOpenLabel"));
});
