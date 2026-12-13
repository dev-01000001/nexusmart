// Unit tests for UC-B16 storefront Flash Sale helpers.
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/commerce/flashSaleHelpers.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  formatSlotWindowLabel,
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

test("formatSlotWindowLabel: formats live, upcoming, and ended slots across VN day boundaries", () => {
  // 1. Live, same day: 21:00-22:00 on 13/12, nowMs = 21:30 13/12
  assert.equal(
    formatSlotWindowLabel(
      {
        status: "live",
        startTime: "21:00",
        endTime: "22:00",
        startsAt: "2026-12-13T21:00:00+07:00",
        endsAt: "2026-12-13T22:00:00+07:00",
      },
      Date.parse("2026-12-13T21:30:00+07:00")
    ),
    "21:00 đến 22:00"
  );

  // 2. Live, ends on a different day: 21:00 13/12 -> 22:00 12/01/2027, nowMs = 22:46 13/12
  assert.equal(
    formatSlotWindowLabel(
      {
        status: "live",
        startTime: "21:00",
        endTime: "22:00",
        startsAt: "2026-12-13T21:00:00+07:00",
        endsAt: "2027-01-12T22:00:00+07:00",
      },
      Date.parse("2026-12-13T22:46:00+07:00")
    ),
    "đến 22:00, 12/01"
  );

  // 3. Upcoming, different day: 21:00-22:00 on 15/12, nowMs = 10:00 13/12
  assert.equal(
    formatSlotWindowLabel(
      {
        status: "upcoming",
        startTime: "21:00",
        endTime: "22:00",
        startsAt: "2026-12-15T21:00:00+07:00",
        endsAt: "2026-12-15T22:00:00+07:00",
      },
      Date.parse("2026-12-13T10:00:00+07:00")
    ),
    "mở lúc 21:00, 15/12"
  );

  // 4. Ended, same day: 21:00-22:00 on 13/12, nowMs = 23:00 13/12
  assert.equal(
    formatSlotWindowLabel(
      {
        status: "ended",
        startTime: "21:00",
        endTime: "22:00",
        startsAt: "2026-12-13T21:00:00+07:00",
        endsAt: "2026-12-13T22:00:00+07:00",
      },
      Date.parse("2026-12-13T23:00:00+07:00")
    ),
    "21:00 đến 22:00"
  );
});
