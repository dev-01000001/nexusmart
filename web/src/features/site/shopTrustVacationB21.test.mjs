// Unit tests for UC-B21: shop response stats, follower count, vacation mode & SHOP_ON_VACATION.
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/site/shopTrustVacationB21.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError } from "../../lib/api.ts";
import { translateCheckoutError } from "../checkout/messages.ts";
import {
  fetchShopResponseStatsWith,
  formatShopFollowerCount,
  formatShopResponseDisplay,
  normalizeShopFollowState,
  normalizeShopResponseStats,
  resolveShopTrustSignals,
  resolveShopVacationState,
} from "./shopTrustSignals.ts";

test("UC-B21: normalizeShopResponseStats and formatShopResponseDisplay handle rates, durations, zero conversations, and errors", async () => {
  assert.deepEqual(
    normalizeShopResponseStats({
      shop_id: "shop-1",
      response_rate_pct: 95,
      avg_first_response_seconds: 180,
      window_days: 30,
      conversations_considered: 24,
    }),
    {
      response_rate_pct: 95,
      avg_first_response_seconds: 180,
      window_days: 30,
      conversations_considered: 24,
    }
  );

  // Invalid values rejected
  assert.equal(
    normalizeShopResponseStats({ response_rate_pct: 101, avg_first_response_seconds: 10 }),
    null
  );
  assert.equal(
    normalizeShopResponseStats({ response_rate_pct: -1, avg_first_response_seconds: 10 }),
    null
  );
  assert.equal(normalizeShopResponseStats(null), null);

  // Formatting durations
  const fast = formatShopResponseDisplay({
    response_rate_pct: 100,
    avg_first_response_seconds: 45,
    window_days: 30,
    conversations_considered: 12,
  });
  assert.deepEqual(fast, {
    hasStats: true,
    rateText: "100%",
    timeText: "dưới 1 phút",
    label: "Phản hồi 100% · dưới 1 phút",
  });

  const mins = formatShopResponseDisplay({
    response_rate_pct: 95,
    avg_first_response_seconds: 180,
    window_days: 30,
    conversations_considered: 24,
  });
  assert.deepEqual(mins, {
    hasStats: true,
    rateText: "95%",
    timeText: "trong 3 phút",
    label: "Phản hồi 95% · trong 3 phút",
  });

  const hours = formatShopResponseDisplay({
    response_rate_pct: 82,
    avg_first_response_seconds: 7200,
    window_days: 30,
    conversations_considered: 8,
  });
  assert.equal(hours?.timeText, "trong 2 giờ");

  const emptyConv = formatShopResponseDisplay({
    response_rate_pct: 0,
    avg_first_response_seconds: 0,
    window_days: 30,
    conversations_considered: 0,
  });
  assert.deepEqual(emptyConv, {
    hasStats: false,
    rateText: null,
    timeText: null,
    label: "Chưa có dữ liệu phản hồi",
  });

  assert.equal(formatShopResponseDisplay(null), null);

  // Fail-safe fetcher
  assert.equal(
    await fetchShopResponseStatsWith("shop-1", async () => {
      throw new Error("timeout");
    }),
    null
  );
  const okFetched = await fetchShopResponseStatsWith("shop-1", async () => ({
    response_rate_pct: 90,
    avg_first_response_seconds: 600,
    window_days: 30,
    conversations_considered: 10,
  }));
  assert.equal(okFetched?.response_rate_pct, 90);
});

test("UC-B21: follower normalization, count formatting, and trust signal composition", () => {
  assert.deepEqual(normalizeShopFollowState({ following: true, follower_count: 42 }), {
    following: true,
    follower_count: 42,
  });
  assert.equal(normalizeShopFollowState({ following: false, follower_count: -1 }), null);
  assert.equal(formatShopFollowerCount(0), "0 người theo dõi");
  assert.equal(formatShopFollowerCount(1250), "1.250 người theo dõi");
  assert.equal(formatShopFollowerCount(null), null);

  const signals = resolveShopTrustSignals({
    createdAt: "2025-04-10T08:30:00Z",
    ratingSummary: { rating_avg_x100: 470, rating_count: 10 },
    responseStats: {
      response_rate_pct: 95,
      avg_first_response_seconds: 180,
      window_days: 30,
      conversations_considered: 15,
    },
    followerCount: 42,
  });
  assert.ok(signals);
  assert.equal(signals.response?.label, "Phản hồi 95% · trong 3 phút");
  assert.equal(signals.followerLabel, "42 người theo dõi");
});

test("UC-B21: resolveShopVacationState evaluates vacation_until expiry and formats Vietnam return date", () => {
  const nowMs = Date.parse("2026-12-11T05:00:00Z");

  // Active vacation with message and future return date
  const active = resolveShopVacationState(
    {
      vacation_mode: true,
      vacation_message: "Nghỉ kiểm kê cuối năm",
      vacation_until: "2026-12-20T00:00:00Z",
    },
    nowMs
  );
  assert.equal(active.isOnVacation, true);
  assert.equal(active.message, "Nghỉ kiểm kê cuối năm");
  assert.equal(active.untilLabel, "20/12/2026");

  // Expired vacation_until automatically resolves to inactive
  const expired = resolveShopVacationState(
    {
      vacation_mode: true,
      vacation_message: "Nghỉ lễ",
      vacation_until: "2026-12-10T00:00:00Z",
    },
    nowMs
  );
  assert.equal(expired.isOnVacation, false);

  // Vacation enabled without return date uses fallback message
  const openEnded = resolveShopVacationState(
    {
      vacation_mode: true,
      vacation_message: "   ",
      vacation_until: null,
    },
    nowMs
  );
  assert.equal(openEnded.isOnVacation, true);
  assert.match(openEnded.message, /tạm nghỉ/i);
  assert.equal(openEnded.untilLabel, null);

  // Disabled vacation
  const off = resolveShopVacationState({ vacation_mode: false }, nowMs);
  assert.equal(off.isOnVacation, false);
});

test("UC-B21: translateCheckoutError maps SHOP_ON_VACATION to clear Vietnamese copy", () => {
  const err = new ApiError(409, "SHOP_ON_VACATION", "shop is on vacation");
  const msg = translateCheckoutError(err);
  assert.equal(msg, "Cửa hàng đang tạm nghỉ, hiện chưa nhận đơn hàng mới.");
});
