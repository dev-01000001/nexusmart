import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_SHOP_DAILY_COST_LIMIT_VND,
  formatEvalRatePct,
  formatHelpfulRatePct,
  getPolicySourceMeta,
  MAX_POLICY_BODY_RUNES,
  MAX_QUALITY_STATS_RANGE_DAYS,
  normalizeAdminShopUsageResponse,
  normalizeAssistantQualityStats,
  normalizePolicyDocSource,
  validatePolicyDocInput,
  validatePolicySlug,
  validateQualityStatsRange,
  validateShopAssistantControlsInput,
  validateShopUsageQuery,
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

test("R2 Swarm C: getPolicySourceMeta maps builtin, builtin_overridden, and custom labels and delete rules", () => {
  assert.equal(normalizePolicyDocSource("builtin"), "builtin");
  assert.equal(normalizePolicyDocSource("BUILTIN_OVERRIDDEN"), "builtin_overridden");
  assert.equal(normalizePolicyDocSource("custom"), "custom");
  assert.equal(normalizePolicyDocSource(""), "custom");
  assert.equal(normalizePolicyDocSource(undefined), "custom");

  const builtin = getPolicySourceMeta("builtin");
  assert.equal(builtin.label, "Tài liệu gốc");
  assert.equal(builtin.canDelete, false);
  assert.equal(builtin.isRestoreOnDelete, false);

  const overridden = getPolicySourceMeta("builtin_overridden");
  assert.equal(overridden.label, "Đã chỉnh");
  assert.equal(overridden.canDelete, true);
  assert.equal(overridden.isRestoreOnDelete, true);

  const custom = getPolicySourceMeta("custom");
  assert.equal(custom.label, "Tài liệu riêng");
  assert.equal(custom.canDelete, true);
  assert.equal(custom.isRestoreOnDelete, false);
});

test("R2 Swarm C: normalizeAdminShopUsageResponse parses full payloads and applies safe defaults when fields are missing", () => {
  // Missing / malformed payload -> safe defaults
  const empty = normalizeAdminShopUsageResponse(null);
  assert.deepEqual(empty, {
    items: [],
    total: 0,
    page: 1,
    pageSize: 20,
    defaultDailyCostLimitVnd: DEFAULT_SHOP_DAILY_COST_LIMIT_VND,
  });

  // Partial item with missing/stringified/negative numbers + invalid entry without shop_id
  const parsed = normalizeAdminShopUsageResponse({
    items: [
      { shop_id: "" },
      {
        shop_id: "shop-a",
        shop_name: "Gốm Men Lam",
        conversations: "14",
        requests: 52,
        cost_vnd: "18500",
        today_cost_vnd: 4200,
        daily_cost_limit_vnd: 0,
        disliked_rate_pct: 12.5,
        blocked: 2,
        knowledge_items: 8,
        knowledge_disabled: true,
      },
      {
        shop_id: "shop-b",
        cost_vnd: -100,
        disliked_rate_pct: 150,
      },
    ],
    total: 2,
    page: 1,
    page_size: 20,
    default_daily_cost_limit_vnd: 75000,
  });

  assert.equal(parsed.defaultDailyCostLimitVnd, 75000);
  assert.equal(parsed.total, 2);
  assert.equal(parsed.items.length, 2);
  assert.deepEqual(parsed.items[0], {
    shopId: "shop-a",
    shopName: "Gốm Men Lam",
    conversations: 14,
    requests: 52,
    costVnd: 18500,
    todayCostVnd: 4200,
    dailyCostLimitVnd: 0,
    dislikedRatePct: 12.5,
    blocked: 2,
    knowledgeItems: 8,
    knowledgeDisabled: true,
  });
  assert.deepEqual(parsed.items[1], {
    shopId: "shop-b",
    shopName: "",
    conversations: 0,
    requests: 0,
    costVnd: 0,
    todayCostVnd: 0,
    dailyCostLimitVnd: 0,
    dislikedRatePct: 100,
    blocked: 0,
    knowledgeItems: 0,
    knowledgeDisabled: false,
  });

  // Quality stats preserves running runtime metadata
  const withRuntime = normalizeAssistantQualityStats({
    prompt_version: "v2.4",
    model: "gemini-2.5-flash",
    effort: "medium",
    fallback_model: "gemini-2.5-flash-lite",
  });
  assert.equal(withRuntime.promptVersion, "v2.4");
  assert.equal(withRuntime.model, "gemini-2.5-flash");
  assert.equal(withRuntime.effort, "medium");
  assert.equal(withRuntime.fallbackModel, "gemini-2.5-flash-lite");

  // Query & controls validators
  assert.deepEqual(validateShopUsageQuery({ days: "", page: "", page_size: "" }), {
    ok: true,
    value: { days: 7, page: 1, page_size: 20 },
  });
  assert.equal(validateShopUsageQuery({ days: "31" }).ok, false);
  assert.equal(validateShopUsageQuery({ days: "0" }).ok, false);

  assert.deepEqual(
    validateShopAssistantControlsInput({ daily_cost_limit_vnd: 0, knowledge_disabled: true }),
    { ok: true, value: { daily_cost_limit_vnd: 0, knowledge_disabled: true } }
  );
  assert.equal(
    validateShopAssistantControlsInput({ daily_cost_limit_vnd: 12.5, knowledge_disabled: false }).ok,
    false
  );
  assert.equal(
    validateShopAssistantControlsInput({ daily_cost_limit_vnd: -1, knowledge_disabled: false }).ok,
    false
  );
  assert.equal(
    validateShopAssistantControlsInput({ daily_cost_limit_vnd: 50000, knowledge_disabled: "true" })
      .ok,
    false
  );
});
