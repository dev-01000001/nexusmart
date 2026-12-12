export const POLICY_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const MAX_POLICY_SLUG_LENGTH = 80;
export const MAX_POLICY_TITLE_RUNES = 200;
export const MAX_POLICY_BODY_RUNES = 100_000;
export const MAX_QUALITY_STATS_RANGE_DAYS = 366;
export const DEFAULT_SHOP_DAILY_COST_LIMIT_VND = 50_000;
export const MAX_SHOP_USAGE_DAYS = 30;
export const MAX_SHOP_USAGE_PAGE_SIZE = 100;
export const MAX_DAILY_COST_LIMIT_VND = 1_000_000_000;

const SAFE_SHOP_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

export type PolicyDocSource = "builtin" | "custom" | "builtin_overridden";

export interface AdminPolicyDoc {
  slug: string;
  title: string;
  body_markdown: string;
  source?: PolicyDocSource | string;
  updated_by?: string;
  created_at?: string;
  updated_at?: string;
}

export interface PolicySourceMeta {
  source: PolicyDocSource;
  label: string;
  tone: "neutral" | "attention" | "info";
  canDelete: boolean;
  isRestoreOnDelete: boolean;
}

export function normalizePolicyDocSource(raw?: string | null): PolicyDocSource {
  const clean = (raw ?? "").trim().toLowerCase();
  if (clean === "builtin") return "builtin";
  if (clean === "builtin_overridden") return "builtin_overridden";
  return "custom";
}

export function getPolicySourceMeta(raw?: string | null): PolicySourceMeta {
  const source = normalizePolicyDocSource(raw);
  if (source === "builtin") {
    return {
      source,
      label: "Tài liệu gốc",
      tone: "neutral",
      canDelete: false,
      isRestoreOnDelete: false,
    };
  }
  if (source === "builtin_overridden") {
    return {
      source,
      label: "Đã chỉnh",
      tone: "attention",
      canDelete: true,
      isRestoreOnDelete: true,
    };
  }
  return {
    source,
    label: "Tài liệu riêng",
    tone: "info",
    canDelete: true,
    isRestoreOnDelete: false,
  };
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
  prompt_version?: string;
  model?: string;
  effort?: string;
  fallback_model?: string;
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
  promptVersion: string;
  model: string;
  effort: string;
  fallbackModel: string;
}

export interface ShopAssistantUsageWire {
  shop_id: string;
  shop_name: string;
  conversations: number;
  requests: number;
  cost_vnd: number;
  today_cost_vnd: number;
  daily_cost_limit_vnd: number;
  disliked_rate_pct: number;
  blocked: number;
  knowledge_items: number;
  knowledge_disabled: boolean;
}

export interface AdminShopAssistantUsageResponse {
  items: ShopAssistantUsageWire[];
  total: number;
  page: number;
  page_size: number;
  default_daily_cost_limit_vnd: number;
}

export interface NormalizedShopAssistantUsageItem {
  shopId: string;
  shopName: string;
  conversations: number;
  requests: number;
  costVnd: number;
  todayCostVnd: number;
  dailyCostLimitVnd: number;
  dislikedRatePct: number;
  blocked: number;
  knowledgeItems: number;
  knowledgeDisabled: boolean;
}

export interface NormalizedAdminShopUsage {
  items: NormalizedShopAssistantUsageItem[];
  total: number;
  page: number;
  pageSize: number;
  defaultDailyCostLimitVnd: number;
}

export interface AdminShopAssistantControlsInput {
  daily_cost_limit_vnd: number;
  knowledge_disabled: boolean;
}

export interface AdminUpdateShopAssistantControlsResponse {
  shop_id: string;
  daily_cost_limit_vnd: number;
  knowledge_disabled: boolean;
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
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value.trim());
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

function toNonNegativeInt(value: unknown): number {
  const num = toFiniteNumber(value);
  return num > 0 ? Math.trunc(num) : 0;
}

function toNullableNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isValidAdminShopId(raw: unknown): raw is string {
  if (typeof raw !== "string") return false;
  return SAFE_SHOP_ID_PATTERN.test(raw.trim());
}

export function validateShopUsageQuery(input: {
  days?: string | null;
  page?: string | null;
  page_size?: string | null;
}):
  | { ok: true; value: { days: number; page: number; page_size: number } }
  | { ok: false; code: "INVALID_DAYS" | "INVALID_PAGE" | "INVALID_PAGE_SIZE"; error: string } {
  const parsePosInt = (raw: string | null | undefined, fallback: number): number | null => {
    const clean = (raw ?? "").trim();
    if (!clean) return fallback;
    if (!/^\d+$/.test(clean)) return null;
    const n = Number(clean);
    return Number.isSafeInteger(n) ? n : null;
  };

  const days = parsePosInt(input.days, 7);
  if (days === null || days < 1 || days > MAX_SHOP_USAGE_DAYS) {
    return {
      ok: false,
      code: "INVALID_DAYS",
      error: `Số ngày thống kê phải từ 1 đến ${MAX_SHOP_USAGE_DAYS}.`,
    };
  }

  const page = parsePosInt(input.page, 1);
  if (page === null || page < 1 || page > 10_000) {
    return {
      ok: false,
      code: "INVALID_PAGE",
      error: "Số trang không hợp lệ.",
    };
  }

  const pageSize = parsePosInt(input.page_size, 20);
  if (pageSize === null || pageSize < 1 || pageSize > MAX_SHOP_USAGE_PAGE_SIZE) {
    return {
      ok: false,
      code: "INVALID_PAGE_SIZE",
      error: `Kích thước trang phải từ 1 đến ${MAX_SHOP_USAGE_PAGE_SIZE}.`,
    };
  }

  return { ok: true, value: { days, page, page_size: pageSize } };
}

export function validateShopAssistantControlsInput(raw: unknown):
  | { ok: true; value: AdminShopAssistantControlsInput }
  | {
      ok: false;
      code: "INVALID_INPUT" | "INVALID_DAILY_COST_LIMIT" | "INVALID_KNOWLEDGE_DISABLED";
      error: string;
    } {
  if (!isPlainRecord(raw)) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      error: "Dữ liệu cập nhật kiểm soát Trợ lý AI không hợp lệ.",
    };
  }
  const rawLimit = raw.daily_cost_limit_vnd;
  if (
    typeof rawLimit !== "number" ||
    !Number.isSafeInteger(rawLimit) ||
    rawLimit < 0 ||
    rawLimit > MAX_DAILY_COST_LIMIT_VND
  ) {
    return {
      ok: false,
      code: "INVALID_DAILY_COST_LIMIT",
      error: "Hạn mức chi phí ngày phải là số nguyên VND không âm (nhập 0 để dùng mặc định).",
    };
  }
  if (typeof raw.knowledge_disabled !== "boolean") {
    return {
      ok: false,
      code: "INVALID_KNOWLEDGE_DISABLED",
      error: "Trạng thái bật/tắt nội dung riêng không hợp lệ.",
    };
  }
  return {
    ok: true,
    value: {
      daily_cost_limit_vnd: rawLimit,
      knowledge_disabled: raw.knowledge_disabled,
    },
  };
}

export function normalizeAdminShopUsageResponse(raw: unknown): NormalizedAdminShopUsage {
  const obj = isPlainRecord(raw) ? raw : {};
  const rawItems = Array.isArray(obj.items) ? obj.items : [];
  const items: NormalizedShopAssistantUsageItem[] = [];

  for (const entry of rawItems) {
    if (!isPlainRecord(entry)) continue;
    const shopId = typeof entry.shop_id === "string" ? entry.shop_id.trim() : "";
    if (!shopId) continue;
    const shopName = typeof entry.shop_name === "string" ? entry.shop_name.trim() : "";
    const dislikedRateRaw = toFiniteNumber(entry.disliked_rate_pct);
    const dislikedRatePct = Math.max(0, Math.min(100, dislikedRateRaw));
    items.push({
      shopId,
      shopName,
      conversations: toNonNegativeInt(entry.conversations),
      requests: toNonNegativeInt(entry.requests),
      costVnd: toNonNegativeInt(entry.cost_vnd),
      todayCostVnd: toNonNegativeInt(entry.today_cost_vnd),
      dailyCostLimitVnd: toNonNegativeInt(entry.daily_cost_limit_vnd),
      dislikedRatePct,
      blocked: toNonNegativeInt(entry.blocked),
      knowledgeItems: toNonNegativeInt(entry.knowledge_items),
      knowledgeDisabled: entry.knowledge_disabled === true,
    });
  }

  const parsedTotal = toNonNegativeInt(obj.total);
  const total = parsedTotal > 0 ? Math.max(parsedTotal, items.length) : items.length;
  const page = Math.max(1, toNonNegativeInt(obj.page) || 1);
  const pageSize = Math.max(1, toNonNegativeInt(obj.page_size) || 20);
  const rawDefaultLimit = toNonNegativeInt(obj.default_daily_cost_limit_vnd);
  const defaultDailyCostLimitVnd =
    rawDefaultLimit > 0 ? rawDefaultLimit : DEFAULT_SHOP_DAILY_COST_LIMIT_VND;

  return {
    items,
    total,
    page,
    pageSize,
    defaultDailyCostLimitVnd,
  };
}

export function toAdminShopUsageWire(
  normalized: NormalizedAdminShopUsage
): AdminShopAssistantUsageResponse {
  return {
    items: normalized.items.map((item) => ({
      shop_id: item.shopId,
      shop_name: item.shopName,
      conversations: item.conversations,
      requests: item.requests,
      cost_vnd: item.costVnd,
      today_cost_vnd: item.todayCostVnd,
      daily_cost_limit_vnd: item.dailyCostLimitVnd,
      disliked_rate_pct: item.dislikedRatePct,
      blocked: item.blocked,
      knowledge_items: item.knowledgeItems,
      knowledge_disabled: item.knowledgeDisabled,
    })),
    total: normalized.total,
    page: normalized.page,
    page_size: normalized.pageSize,
    default_daily_cost_limit_vnd: normalized.defaultDailyCostLimitVnd,
  };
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
    promptVersion: typeof raw?.prompt_version === "string" ? raw.prompt_version.trim() : "",
    model: typeof raw?.model === "string" ? raw.model.trim() : "",
    effort: typeof raw?.effort === "string" ? raw.effort.trim() : "",
    fallbackModel: typeof raw?.fallback_model === "string" ? raw.fallback_model.trim() : "",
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
