import type { ChatMessageDTO } from "../chat/chatTypes.ts";

export type SuggestReplyOutcome = "accepted" | "edited" | "dismissed";

export interface SellerSuggestReplyOption {
  id?: string;
  text: string;
  tone?: string;
}

export interface SellerSuggestReplyResponse {
  suggestion_id: string;
  suggestions: SellerSuggestReplyOption[];
  needs_more_info?: boolean;
  injection_detected?: boolean;
  ai_generated?: boolean;
}

export interface SellerSuggestReplySettings {
  shop_id: string;
  suggest_reply_enabled: boolean;
  updated_at?: string;
}

export interface SellerSuggestReplyFeedbackInput {
  suggestion_id: string;
  outcome: SuggestReplyOutcome;
  selected_option_id?: string;
}

export interface SellerSuggestReplyFeedbackResponse {
  ok: boolean;
  suggestion_id: string;
  outcome: SuggestReplyOutcome | "";
  already_recorded: boolean;
}

export interface SellerSuggestReplyStats {
  shop_id: string;
  total_suggestions: number;
  accepted_count: number;
  edited_count: number;
  dismissed_count: number;
  adoption_rate_pct: number;
}

export interface PickedAiSuggestion {
  suggestionId: string;
  optionId?: string;
  text: string;
}

const VALID_OUTCOMES = new Set<SuggestReplyOutcome>(["accepted", "edited", "dismissed"]);
const SAFE_ID_RE = /^[A-Za-z0-9._:-]+$/;
const NON_NEGATIVE_INT_RE = /^\d+$/;
const MAX_SUGGESTIONS = 5;
const MAX_SUGGESTION_TEXT_LEN = 1200;
const MAX_STATS_DAYS = 365;

function asRecord(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  return raw as Record<string, unknown>;
}

function safeNonNegInt(raw: unknown): number {
  const num = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.trunc(num);
}

function safePct(raw: unknown): number {
  const num = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(num)) return 0;
  const clamped = Math.min(100, Math.max(0, num));
  return Math.round(clamped * 100) / 100;
}

function readOutcome(raw: unknown): SuggestReplyOutcome | "" {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim() as SuggestReplyOutcome;
  return VALID_OUTCOMES.has(trimmed) ? trimmed : "";
}

/**
 * The newest messages as the suggestion AI reads them: the customer asks, the shop and NexusMart
 * support both answer (the assistant service counts support staff on the shop's side too).
 */
export function buildSuggestReplyMessages(
  messages: readonly ChatMessageDTO[],
  isSellerMessage: (msg: ChatMessageDTO) => boolean
): Array<{ role: "user" | "assistant"; content: string }> {
  return messages.slice(-8).map((m) => ({
    role: isSellerMessage(m) || m.sender_role === "support" ? "assistant" : "user",
    content: m.body,
  }));
}

export function normalizeSellerSuggestReplyResponse(raw: unknown): SellerSuggestReplyResponse {
  const rec = asRecord(raw);
  if (!rec) {
    return { suggestion_id: "", suggestions: [] };
  }

  const rawId =
    typeof rec.suggestion_id === "string"
      ? rec.suggestion_id
      : typeof rec.suggestionId === "string"
        ? rec.suggestionId
        : "";
  const suggestionId = rawId.trim().slice(0, 128);

  const rawList = Array.isArray(rec.suggestions)
    ? rec.suggestions
    : Array.isArray(rec.replies)
      ? rec.replies
      : [];

  const seen = new Set<string>();
  const suggestions: SellerSuggestReplyOption[] = [];
  for (const item of rawList) {
    if (suggestions.length >= MAX_SUGGESTIONS) break;
    let text = "";
    let id = "";
    let tone = "";

    if (typeof item === "string") {
      text = item.trim();
    } else {
      const obj = asRecord(item);
      if (!obj) continue;
      const rawText =
        typeof obj.text === "string"
          ? obj.text
          : typeof obj.reply === "string"
            ? obj.reply
            : typeof obj.body === "string"
              ? obj.body
              : "";
      text = rawText.trim();
      if (typeof obj.id === "string") id = obj.id.trim().slice(0, 64);
      if (typeof obj.tone === "string") tone = obj.tone.trim().slice(0, 32);
    }

    if (!text) continue;
    const boundedText = text.slice(0, MAX_SUGGESTION_TEXT_LEN);
    if (seen.has(boundedText)) continue;
    seen.add(boundedText);

    const opt: SellerSuggestReplyOption = { text: boundedText };
    if (id) opt.id = id;
    if (tone) opt.tone = tone;
    suggestions.push(opt);
  }

  const out: SellerSuggestReplyResponse = {
    suggestion_id: suggestionId,
    suggestions,
  };
  if (typeof rec.needs_more_info === "boolean") out.needs_more_info = rec.needs_more_info;
  if (typeof rec.injection_detected === "boolean") out.injection_detected = rec.injection_detected;
  if (typeof rec.ai_generated === "boolean") out.ai_generated = rec.ai_generated;
  return out;
}

export function validateSuggestReplySettingsInput(
  raw: unknown
):
  | { ok: true; value: { suggest_reply_enabled: boolean } }
  | { ok: false; code: "INVALID_SUGGEST_REPLY_SETTINGS" } {
  const rec = asRecord(raw);
  if (!rec || typeof rec.suggest_reply_enabled !== "boolean") {
    return { ok: false, code: "INVALID_SUGGEST_REPLY_SETTINGS" };
  }
  return { ok: true, value: { suggest_reply_enabled: rec.suggest_reply_enabled } };
}

export function normalizeSuggestReplySettings(
  raw: unknown,
  fallbackEnabled = true
): SellerSuggestReplySettings {
  const rec = asRecord(raw);
  const shopId = typeof rec?.shop_id === "string" ? rec.shop_id.trim() : "";
  const enabled =
    typeof rec?.suggest_reply_enabled === "boolean" ? rec.suggest_reply_enabled : fallbackEnabled;
  const updatedAt = typeof rec?.updated_at === "string" ? rec.updated_at.trim() : "";

  return {
    shop_id: shopId,
    suggest_reply_enabled: enabled,
    ...(updatedAt ? { updated_at: updatedAt } : {}),
  };
}

export function validateSuggestReplyFeedbackInput(raw: unknown):
  | { ok: true; value: SellerSuggestReplyFeedbackInput }
  | {
      ok: false;
      code: "INVALID_SUGGESTION_ID" | "INVALID_FEEDBACK_OUTCOME" | "INVALID_OPTION_ID";
    } {
  const rec = asRecord(raw);
  if (!rec || typeof rec.suggestion_id !== "string") {
    return { ok: false, code: "INVALID_SUGGESTION_ID" };
  }

  const suggestionId = rec.suggestion_id.trim();
  if (!suggestionId || suggestionId.length > 128 || !SAFE_ID_RE.test(suggestionId)) {
    return { ok: false, code: "INVALID_SUGGESTION_ID" };
  }

  const outcome = readOutcome(rec.outcome);
  if (!outcome) {
    return { ok: false, code: "INVALID_FEEDBACK_OUTCOME" };
  }

  let selectedOptionId: string | undefined;
  if (rec.selected_option_id !== undefined && rec.selected_option_id !== null) {
    if (typeof rec.selected_option_id !== "string") {
      return { ok: false, code: "INVALID_OPTION_ID" };
    }
    const trimmedOpt = rec.selected_option_id.trim();
    if (trimmedOpt.length > 64 || (trimmedOpt && !SAFE_ID_RE.test(trimmedOpt))) {
      return { ok: false, code: "INVALID_OPTION_ID" };
    }
    if (trimmedOpt) selectedOptionId = trimmedOpt;
  }

  return {
    ok: true,
    value: {
      suggestion_id: suggestionId,
      outcome,
      ...(selectedOptionId ? { selected_option_id: selectedOptionId } : {}),
    },
  };
}

export function normalizeSuggestReplyFeedbackResponse(
  raw: unknown,
  fallback?: { suggestion_id: string; outcome: SuggestReplyOutcome }
): SellerSuggestReplyFeedbackResponse {
  const rec = asRecord(raw);
  const suggestionId =
    typeof rec?.suggestion_id === "string" && rec.suggestion_id.trim()
      ? rec.suggestion_id.trim()
      : (fallback?.suggestion_id ?? "");
  const outcome = readOutcome(rec?.outcome) || fallback?.outcome || "";
  return {
    ok: rec?.ok !== false,
    suggestion_id: suggestionId,
    outcome,
    already_recorded: Boolean(rec?.already_recorded),
  };
}

export function parseSuggestReplyStatsDaysParam(
  raw: string | null | undefined
): { ok: true; days?: number } | { ok: false; code: "INVALID_STATS_DAYS" } {
  if (raw === null || raw === undefined) return { ok: true, days: undefined };
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, days: undefined };
  if (!NON_NEGATIVE_INT_RE.test(trimmed)) {
    return { ok: false, code: "INVALID_STATS_DAYS" };
  }
  const days = Number(trimmed);
  if (!Number.isSafeInteger(days) || days < 0 || days > MAX_STATS_DAYS) {
    return { ok: false, code: "INVALID_STATS_DAYS" };
  }
  return { ok: true, days };
}

export function normalizeSuggestReplyStats(raw: unknown): SellerSuggestReplyStats {
  const rec = asRecord(raw);
  return {
    shop_id: typeof rec?.shop_id === "string" ? rec.shop_id.trim() : "",
    total_suggestions: safeNonNegInt(rec?.total_suggestions),
    accepted_count: safeNonNegInt(rec?.accepted_count),
    edited_count: safeNonNegInt(rec?.edited_count),
    dismissed_count: safeNonNegInt(rec?.dismissed_count),
    adoption_rate_pct: safePct(rec?.adoption_rate_pct),
  };
}

export function resolveSuggestReplyOutcome(
  pickedText: string,
  sentText: string
): "accepted" | "edited" | null {
  const picked = pickedText.trim();
  const sent = sentText.trim();
  if (!picked || !sent) return null;
  return sent === picked ? "accepted" : "edited";
}

export function buildSuggestReplyFeedbackOnSend(
  picked: PickedAiSuggestion | null,
  sentText: string
): SellerSuggestReplyFeedbackInput | null {
  if (!picked) return null;
  const suggestionId = picked.suggestionId.trim();
  if (!suggestionId) return null;
  const outcome = resolveSuggestReplyOutcome(picked.text, sentText);
  if (!outcome) return null;
  const optionId = picked.optionId?.trim();
  return {
    suggestion_id: suggestionId,
    outcome,
    ...(optionId ? { selected_option_id: optionId } : {}),
  };
}

export function isSuggestReplyDisabledError(err: unknown): boolean {
  const rec = asRecord(err);
  if (!rec) return false;
  return rec.status === 409 || rec.code === "FAILED_PRECONDITION";
}

export function formatAdoptionRatePct(rate: number): string {
  const safe = safePct(rate);
  const rounded = Math.round(safe * 10) / 10;
  return `${new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 1 }).format(rounded)}%`;
}
