import assert from "node:assert/strict";
import test from "node:test";
import { formatShopResponseDisplay } from "./shopTrustSignals.ts";

test("B21 formatShopResponseDisplay renders 'dưới 1 phút' when avg_first_response_seconds is 0 with replied conversations (response_rate_pct > 0)", () => {
  // Replied in < 0.5s (backend ROUND(AVG(epoch_diff)) === 0 with response_rate_pct > 0)
  const subSecond = formatShopResponseDisplay({
    response_rate_pct: 100,
    avg_first_response_seconds: 0,
    window_days: 30,
    conversations_considered: 2,
  });
  assert.deepEqual(subSecond, {
    hasStats: true,
    rateText: "100%",
    timeText: "dưới 1 phút",
    label: "Phản hồi 100% · dưới 1 phút",
  });

  // Zero replied conversations within 24h and avg_first_response_seconds === 0 (COALESCE(NULL, 0) = 0):
  // must NOT fabricate "dưới 1 phút" when response_rate_pct === 0
  const noReplies = formatShopResponseDisplay({
    response_rate_pct: 0,
    avg_first_response_seconds: 0,
    window_days: 30,
    conversations_considered: 3,
  });
  assert.deepEqual(noReplies, {
    hasStats: true,
    rateText: "0%",
    timeText: null,
    label: "Phản hồi 0%",
  });

  // Replied after > 24h (response_rate_pct === 0, avg_first_response_seconds > 0) still shows duration
  const lateReply = formatShopResponseDisplay({
    response_rate_pct: 0,
    avg_first_response_seconds: 90000,
    window_days: 30,
    conversations_considered: 1,
  });
  assert.deepEqual(lateReply, {
    hasStats: true,
    rateText: "0%",
    timeText: "trong 1 ngày",
    label: "Phản hồi 0% · trong 1 ngày",
  });
});
