import assert from "node:assert/strict";
import test from "node:test";

import {
  formatEvalRatePct,
  formatHelpfulRatePct,
  MAX_POLICY_BODY_RUNES,
  MAX_QUALITY_STATS_RANGE_DAYS,
  normalizeAssistantQualityStats,
  validatePolicyDocInput,
  validatePolicySlug,
  validateQualityStatsRange,
} from "./adminAssistantHelpers.ts";

test("AI11: validatePolicySlug accepts kebab-case and rejects invalid slugs", () => {
  assert.deepEqual(validatePolicySlug("chinh-sach-doi-tra"), {
    ok: true,
    value: "chinh-sach-doi-tra",
  });
  assert.deepEqual(validatePolicySlug("  faq-2026  "), {
    ok: true,
    value: "faq-2026",
  });

  const invalidCases = [
    "",
    "UPPER-CASE",
    "-leading",
    "trailing-",
    "a--b",
    "co dau",
    "../etc",
    "a".repeat(81),
  ];
  for (const raw of invalidCases) {
    const res = validatePolicySlug(raw);
    assert.equal(res.ok, false, `Expected slug ${JSON.stringify(raw)} to fail`);
    if (!res.ok) assert.equal(res.code, "INVALID_POLICY_SLUG");
  }
});

test("AI11: validatePolicyDocInput validates title and markdown body rune limits", () => {
  const valid = validatePolicyDocInput({
    title: "Chính sách đổi trả hàng",
    body_markdown: "# Quy định\nKhách hàng được yêu cầu trả hàng/hoàn tiền trong 7 ngày.",
  });
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.value.title, "Chính sách đổi trả hàng");
    assert.match(valid.value.body_markdown, /# Quy định/);
  }

  const missingTitle = validatePolicyDocInput({ title: "   ", body_markdown: "Nội dung" });
  assert.equal(missingTitle.ok, false);
  if (!missingTitle.ok) assert.equal(missingTitle.code, "INVALID_INPUT");

  const longTitle = validatePolicyDocInput({ title: "ă".repeat(201), body_markdown: "Nội dung" });
  assert.equal(longTitle.ok, false);
  if (!longTitle.ok) assert.equal(longTitle.code, "INVALID_INPUT");

  const emptyBody = validatePolicyDocInput({ title: "Tiêu đề", body_markdown: "   " });
  assert.equal(emptyBody.ok, false);
  if (!emptyBody.ok) assert.equal(emptyBody.code, "INVALID_INPUT");

  const oversizedBody = validatePolicyDocInput({
    title: "Tiêu đề",
    body_markdown: "a".repeat(MAX_POLICY_BODY_RUNES + 1),
  });
  assert.equal(oversizedBody.ok, false);
  if (!oversizedBody.ok) assert.equal(oversizedBody.code, "POLICY_BODY_TOO_LARGE");
});

test("AI13: validateQualityStatsRange allows default empty, valid <= 366d, and rejects reversed or > 366d", () => {
  assert.deepEqual(validateQualityStatsRange("", ""), { ok: true, value: {} });
  assert.deepEqual(validateQualityStatsRange("2026-01-01", "2026-12-31"), {
    ok: true,
    value: { from: "2026-01-01", to: "2026-12-31" },
  });
  assert.deepEqual(validateQualityStatsRange("2026-11-01T00:00:00Z", "2026-12-01T23:59:59Z"), {
    ok: true,
    value: { from: "2026-11-01T00:00:00Z", to: "2026-12-01T23:59:59Z" },
  });

  const reversed = validateQualityStatsRange("2026-12-10", "2026-12-01");
  assert.equal(reversed.ok, false);
  if (!reversed.ok) assert.equal(reversed.code, "INVALID_DATE_RANGE");

  const tooLong = validateQualityStatsRange("2025-01-01", "2026-01-10");
  assert.equal(tooLong.ok, false);
  if (!tooLong.ok) {
    assert.equal(tooLong.code, "INVALID_DATE_RANGE");
    assert.match(tooLong.error, new RegExp(String(MAX_QUALITY_STATS_RANGE_DAYS)));
  }

  const badFormat = validateQualityStatsRange("not-a-date", "2026-12-01");
  assert.equal(badFormat.ok, false);
  if (!badFormat.ok) assert.equal(badFormat.code, "INVALID_DATE_RANGE");
});

test("AI13: normalizeAssistantQualityStats sorts buckets and preserves eval metrics", () => {
  const view = normalizeAssistantQualityStats({
    from_time: "2026-11-11T00:00:00Z",
    to_time: "2026-12-11T00:00:00Z",
    total_feedback: 120,
    helpful_count: 102,
    overall_helpful_rate_pct: 85.0,
    buckets: [
      {
        prompt_version: "v1.0",
        model: "claude-haiku",
        total_feedback: 20,
        helpful_count: 14,
        unhelpful_count: 6,
        helpful_rate_pct: 70.0,
        has_eval: false,
      },
      {
        prompt_version: "v2.0",
        model: "claude-sonnet",
        total_feedback: 100,
        helpful_count: 88,
        unhelpful_count: 12,
        helpful_rate_pct: 88.0,
        has_eval: true,
        latest_eval_pass_rate: 0.94,
        latest_eval_recall_at_k: 0.91,
        latest_eval_mrr: 0.86,
        latest_eval_hallucination_rate: 0.01,
        latest_eval_at: "2026-12-10T10:00:00Z",
      },
    ],
  });

  assert.equal(view.totalFeedback, 120);
  assert.equal(view.helpfulCount, 102);
  assert.equal(view.overallHelpfulRatePct, 85.0);
  assert.equal(view.buckets.length, 2);
  assert.equal(view.buckets[0].promptVersion, "v2.0");
  assert.equal(view.buckets[0].hasEval, true);
  assert.equal(formatEvalRatePct(view.buckets[0].latestEvalPassRate), "94,0%");
  assert.equal(formatHelpfulRatePct(view.buckets[0].helpfulRatePct), "88,0%");
  assert.equal(view.buckets[1].promptVersion, "v1.0");
  assert.equal(view.buckets[1].hasEval, false);
});
