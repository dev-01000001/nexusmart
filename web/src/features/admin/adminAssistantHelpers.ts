export const POLICY_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const MAX_POLICY_SLUG_LENGTH = 80;
export const MAX_POLICY_TITLE_RUNES = 200;
export const MAX_POLICY_BODY_RUNES = 100_000;
export const MAX_QUALITY_STATS_RANGE_DAYS = 366;

export interface AdminPolicyDoc {
  slug: string;
  title: string;
  body_markdown: string;
  updated_by?: string;
  created_at?: string;
  updated_at?: string;
}

export interface AdminPolicyListResponse {
  docs: AdminPolicyDoc[];
  rag_reloaded_at?: string;
}

export interface AdminPolicyUpsertResponse {
  doc: AdminPolicyDoc;
  created?: boolean;
  rag_reloaded?: boolean;
}

export interface AdminPolicyDeleteResponse {
  ok?: boolean;
  rag_reloaded?: boolean;
}

export interface AssistantQualityBucket {
  prompt_version: string;
  model: string;
  total_feedback: number;
  helpful_count: number;
  unhelpful_count: number;
  helpful_rate_pct: number;
  has_eval?: boolean;
  latest_eval_pass_rate?: number;
  latest_eval_recall_at_k?: number;
  latest_eval_mrr?: number;
  latest_eval_hallucination_rate?: number;
  latest_eval_at?: string;
}

export interface AssistantQualityStatsResponse {
  from_time?: string;
  to_time?: string;
  total_feedback?: number;
  helpful_count?: number;
  overall_helpful_rate_pct?: number;
  buckets?: AssistantQualityBucket[];
}

export interface NormalizedQualityBucket {
  promptVersion: string;
  model: string;
  totalFeedback: number;
  helpfulCount: number;
  unhelpfulCount: number;
  helpfulRatePct: number;
  hasEval: boolean;
  latestEvalPassRate: number | null;
  latestEvalRecallAtK: number | null;
  latestEvalMrr: number | null;
  latestEvalHallucinationRate: number | null;
  latestEvalAt: string;
}

export interface NormalizedAssistantQualityStats {
  fromTime: string;
  toTime: string;
  totalFeedback: number;
  helpfulCount: number;
  unhelpfulCount: number;
  overallHelpfulRatePct: number;
  buckets: NormalizedQualityBucket[];
}

export function countRunes(value: string): number {
  return Array.from(value).length;
}

export function validatePolicySlug(
  raw: unknown
): { ok: true; value: string } | { ok: false; code: "INVALID_POLICY_SLUG"; error: string } {
  const slug = typeof raw === "string" ? raw.trim() : "";
  if (!slug || slug.length > MAX_POLICY_SLUG_LENGTH || !POLICY_SLUG_PATTERN.test(slug)) {
    return {
      ok: false,
      code: "INVALID_POLICY_SLUG",
      error:
        "Mã chính sách (slug) chỉ gồm chữ thường a-z, số 0-9 và dấu gạch nối, tối đa 80 ký tự.",
    };
  }
  return { ok: true, value: slug };
}

export function validatePolicyDocInput(input: {
  title?: unknown;
  body_markdown?: unknown;
}):
  | { ok: true; value: { title: string; body_markdown: string } }
  | { ok: false; code: "INVALID_INPUT" | "POLICY_BODY_TOO_LARGE"; error: string } {
  const title = typeof input.title === "string" ? input.title.trim() : "";
  const bodyMarkdown = typeof input.body_markdown === "string" ? input.body_markdown.trim() : "";

  if (!title) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      error: "Vui lòng nhập tiêu đề tài liệu chính sách.",
    };
  }
  if (countRunes(title) > MAX_POLICY_TITLE_RUNES) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      error: `Tiêu đề tối đa ${MAX_POLICY_TITLE_RUNES} ký tự.`,
    };
  }
  if (!bodyMarkdown) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      error: "Vui lòng nhập nội dung Markdown của chính sách.",
    };
  }
  if (countRunes(bodyMarkdown) > MAX_POLICY_BODY_RUNES) {
    return {
      ok: false,
      code: "POLICY_BODY_TOO_LARGE",
      error: `Nội dung chính sách vượt quá giới hạn ${MAX_POLICY_BODY_RUNES.toLocaleString("vi-VN")} ký tự.`,
    };
  }

  return {
    ok: true,
    value: {
      title,
      body_markdown: bodyMarkdown,
    },
  };
}

const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const RFC3339_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

function parseDateParamMs(raw: string): number | null {
  if (DATE_ONLY_PATTERN.test(raw)) {
    const [yStr, mStr, dStr] = raw.split("-");
    const y = Number(yStr);
    const m = Number(mStr);
    const d = Number(dStr);
    const utc = Date.UTC(y, m - 1, d);
    const check = new Date(utc);
    if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) {
      return null;
    }
    return utc;
  }
  if (RFC3339_PATTERN.test(raw)) {
    const ms = Date.parse(raw);
    return Number.isNaN(ms) ? null : ms;
  }
  return null;
}

export function validateQualityStatsRange(
  fromRaw: string | null | undefined,
  toRaw: string | null | undefined
):
  | { ok: true; value: { from?: string; to?: string } }
  | { ok: false; code: "INVALID_DATE_RANGE"; error: string } {
  const from = (fromRaw ?? "").trim();
  const to = (toRaw ?? "").trim();

  if (!from && !to) {
    return { ok: true, value: {} };
  }

  let fromMs: number | null = null;
  let toMs: number | null = null;

  if (from) {
    fromMs = parseDateParamMs(from);
    if (fromMs === null) {
      return {
        ok: false,
        code: "INVALID_DATE_RANGE",
        error: "Ngày bắt đầu không hợp lệ (dùng YYYY-MM-DD hoặc RFC3339).",
      };
    }
  }
  if (to) {
    toMs = parseDateParamMs(to);
    if (toMs === null) {
      return {
        ok: false,
        code: "INVALID_DATE_RANGE",
        error: "Ngày kết thúc không hợp lệ (dùng YYYY-MM-DD hoặc RFC3339).",
      };
    }
  }

  if (fromMs !== null && toMs !== null) {
    if (fromMs > toMs) {
      return {
        ok: false,
        code: "INVALID_DATE_RANGE",
        error: "Ngày bắt đầu phải nhỏ hơn hoặc bằng ngày kết thúc.",
      };
    }
    const diffDays = Math.ceil((toMs - fromMs) / 86_400_000);
    if (diffDays > MAX_QUALITY_STATS_RANGE_DAYS) {
      return {
        ok: false,
        code: "INVALID_DATE_RANGE",
        error: `Khoảng thời gian thống kê tối đa ${MAX_QUALITY_STATS_RANGE_DAYS} ngày.`,
      };
    }
  }

  const value: { from?: string; to?: string } = {};
  if (from) value.from = from;
  if (to) value.to = to;
  return { ok: true, value };
}

function toFiniteNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function toNullableNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function normalizeAssistantQualityStats(
  raw: AssistantQualityStatsResponse | null | undefined
): NormalizedAssistantQualityStats {
  const totalFeedback = Math.max(0, Math.round(toFiniteNumber(raw?.total_feedback)));
  const helpfulCount = Math.max(0, Math.round(toFiniteNumber(raw?.helpful_count)));
  const unhelpfulCount = Math.max(0, totalFeedback - helpfulCount);
  const overallHelpfulRatePct = toFiniteNumber(raw?.overall_helpful_rate_pct);

  const buckets: NormalizedQualityBucket[] = (raw?.buckets ?? [])
    .map((b) => {
      const bucketTotal = Math.max(0, Math.round(toFiniteNumber(b.total_feedback)));
      const bucketHelpful = Math.max(0, Math.round(toFiniteNumber(b.helpful_count)));
      const bucketUnhelpful =
        typeof b.unhelpful_count === "number" && Number.isFinite(b.unhelpful_count)
          ? Math.max(0, Math.round(b.unhelpful_count))
          : Math.max(0, bucketTotal - bucketHelpful);

      return {
        promptVersion: (b.prompt_version ?? "").trim() || "unversioned",
        model: (b.model ?? "").trim() || "unknown",
        totalFeedback: bucketTotal,
        helpfulCount: bucketHelpful,
        unhelpfulCount: bucketUnhelpful,
        helpfulRatePct: toFiniteNumber(b.helpful_rate_pct),
        hasEval: Boolean(b.has_eval),
        latestEvalPassRate: toNullableNumber(b.latest_eval_pass_rate),
        latestEvalRecallAtK: toNullableNumber(b.latest_eval_recall_at_k),
        latestEvalMrr: toNullableNumber(b.latest_eval_mrr),
        latestEvalHallucinationRate: toNullableNumber(b.latest_eval_hallucination_rate),
        latestEvalAt: (b.latest_eval_at ?? "").trim(),
      };
    })
    .sort((a, b) => {
      if (b.totalFeedback !== a.totalFeedback) return b.totalFeedback - a.totalFeedback;
      if (a.promptVersion !== b.promptVersion) {
        return b.promptVersion.localeCompare(a.promptVersion);
      }
      return a.model.localeCompare(b.model);
    });

  return {
    fromTime: (raw?.from_time ?? "").trim(),
    toTime: (raw?.to_time ?? "").trim(),
    totalFeedback,
    helpfulCount,
    unhelpfulCount,
    overallHelpfulRatePct,
    buckets,
  };
}

export function formatHelpfulRatePct(pct: number | null | undefined): string {
  if (typeof pct !== "number" || !Number.isFinite(pct)) return "—";
  return `${pct.toFixed(1).replace(".", ",")}%`;
}

export function formatEvalRatePct(rate01: number | null | undefined): string {
  if (typeof rate01 !== "number" || !Number.isFinite(rate01)) return "—";
  return `${(rate01 * 100).toFixed(1).replace(".", ",")}%`;
}
