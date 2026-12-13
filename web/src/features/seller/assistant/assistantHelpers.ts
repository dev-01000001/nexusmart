// Pure types, normalizers, validators, field-error parsers, and status mappers for
// Seller AI Assistant (/seller/assistant) and its BFF routes.
// Zero React or Next.js imports so Node unit tests can import this module directly.

export type AssistantTone = "formal" | "friendly";

export type KnowledgeCategory = "shipping" | "returns" | "size" | "other";

export type HandoffPresetTopic =
  "returns_refunds" | "complaints" | "bulk_orders" | "urgent_delivery";

export type ConversationFilter = "" | "handed_off" | "disliked" | "blocked";

export type TicketUpdateStatus = "in_progress" | "resolved";

export type HandoffTicketStatusTone =
  "success" | "attention" | "warning" | "info" | "critical" | "neutral";

export interface ShopKnowledgeItem {
  id: string;
  category: KnowledgeCategory;
  question: string;
  answer: string;
  enabled: boolean;
}

export interface AssistantProfile {
  shop_id: string;
  enabled: boolean;
  display_name: string;
  greeting: string;
  tone: AssistantTone;
  starter_prompts: string[];
  handoff_preset_topics: HandoffPresetTopic[];
  handoff_custom_topics: string[];
  knowledge: ShopKnowledgeItem[];
  knowledge_disabled_by_admin: boolean;
  updated_at?: string;
}

export interface AssistantProfileFormKnowledgeItem extends ShopKnowledgeItem {
  localKey: string;
}

export interface AssistantProfileFormState {
  enabled: boolean;
  display_name: string;
  greeting: string;
  tone: AssistantTone;
  starter_prompts: string[];
  handoff_preset_topics: HandoffPresetTopic[];
  handoff_custom_topics: string[];
  knowledge: AssistantProfileFormKnowledgeItem[];
}

export interface AssistantProfileUpdatePayload {
  enabled: boolean;
  display_name: string;
  greeting: string;
  tone: AssistantTone;
  starter_prompts: string[];
  handoff_preset_topics: HandoffPresetTopic[];
  handoff_custom_topics: string[];
  knowledge: ShopKnowledgeItem[];
}

export interface AssistantWorkHours {
  offline_enabled: boolean;
  offline_message: string;
  work_start_hour: number;
  work_end_hour: number;
  timezone: "Asia/Ho_Chi_Minh";
}

export interface AssistantConversationSummary {
  id: string;
  customer_label: string;
  first_question: string;
  message_count: number;
  handed_off: boolean;
  ticket_id: string;
  ticket_code: string;
  ticket_status: string;
  disliked: boolean;
  blocked: boolean;
  started_at: string;
  last_message_at: string;
}

export interface AssistantShopStats {
  conversations: number;
  handed_off: number;
  handoff_rate_pct: number;
  feedback_total: number;
  helpful: number;
  helpful_rate_pct: number;
  blocked: number;
}

export interface AssistantConversationsPage {
  items: AssistantConversationSummary[];
  total: number;
  page: number;
  page_size: number;
  stats: AssistantShopStats;
}

export interface AssistantTranscriptMessage {
  id: string;
  role: "customer" | "assistant";
  content: string;
  feedback: "" | "up" | "down";
  created_at: string;
}

export interface AssistantConversationDetail {
  conversation: AssistantConversationSummary;
  messages: AssistantTranscriptMessage[];
}

export interface HandoffTicketItemDTO {
  id: string;
  ticket_code: string;
  status: string;
  conversation_id: string;
  chat_conversation_id: string;
  updated_at?: string;
}

export interface ParsedFieldError {
  field: string | null;
  reason: string;
}

export type FieldErrorMap = Record<string, string>;

// ---- Shared limits & constants (aligned with contract.md §3–§5 & b-seller-web.md) ----

export const ASSISTANT_PROFILE_LIMITS = {
  displayNameMax: 30,
  greetingMax: 300,
  starterPromptsMaxCount: 4,
  starterPromptMaxRunes: 50,
  handoffCustomTopicsMaxCount: 5,
  handoffCustomTopicMaxRunes: 60,
  knowledgeMaxCount: 30,
  knowledgeQuestionMaxRunes: 150,
  knowledgeAnswerMaxRunes: 1000,
  offlineMessageMaxRunes: 300,
} as const;

export const WORK_HOURS_TIMEZONE = "Asia/Ho_Chi_Minh" as const;

export const KNOWLEDGE_CATEGORY_OPTIONS: ReadonlyArray<{
  value: KnowledgeCategory;
  label: string;
}> = [
  { value: "shipping", label: "Giao hàng" },
  { value: "returns", label: "Đổi trả" },
  { value: "size", label: "Bảng kích cỡ" },
  { value: "other", label: "Khác" },
];

export const HANDOFF_PRESET_TOPIC_OPTIONS: ReadonlyArray<{
  value: HandoffPresetTopic;
  label: string;
}> = [
  { value: "returns_refunds", label: "Trả hàng/Hoàn tiền" },
  { value: "complaints", label: "Khiếu nại" },
  { value: "bulk_orders", label: "Đặt số lượng lớn" },
  { value: "urgent_delivery", label: "Giao gấp" },
];

export const ASSISTANT_TONE_OPTIONS: ReadonlyArray<{
  value: AssistantTone;
  label: string;
  example: string;
}> = [
  {
    value: "formal",
    label: "Trang trọng",
    example: "Cửa hàng còn sẵn kích cỡ M màu đen. Vui lòng chọn sản phẩm để xem chi tiết.",
  },
  {
    value: "friendly",
    label: "Thân thiện",
    example: "Sản phẩm này hiện còn sẵn kích cỡ M màu đen, bạn xem thử nhé.",
  },
];

const VALID_KNOWLEDGE_CATEGORIES = new Set<KnowledgeCategory>([
  "shipping",
  "returns",
  "size",
  "other",
]);

const VALID_HANDOFF_PRESET_TOPICS = new Set<HandoffPresetTopic>([
  "returns_refunds",
  "complaints",
  "bulk_orders",
  "urgent_delivery",
]);

const VALID_CONVERSATION_FILTERS = new Set<ConversationFilter>([
  "",
  "handed_off",
  "disliked",
  "blocked",
]);

const VALID_TICKET_UPDATE_STATUSES = new Set<TicketUpdateStatus>(["in_progress", "resolved"]);

const ALLOWED_FIELD_PATH_RE =
  /^(?:enabled|display_name|greeting|tone|starter_prompts(?:\[\d{1,2}\])?|handoff_preset_topics(?:\[\d{1,2}\])?|handoff_custom_topics(?:\[\d{1,2}\])?|knowledge(?:\[\d{1,2}\](?:\.(?:category|question|answer|enabled))?)?|work_hours|work_start_hour|work_end_hour|offline_enabled|offline_message)$/;

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const INTERNAL_LEAK_RE =
  /\b(?:rpc error|desc =|pq:|sql:|dial tcp|context deadline|panic:|goroutine|stack trace|postgres|grpc)\b/i;

// ---- Utilities ----

function isRecord(raw: unknown): raw is Record<string, unknown> {
  return typeof raw === "object" && raw !== null && !Array.isArray(raw);
}

export function countRunes(value: string): number {
  return Array.from(value).length;
}

function safeNonNegInt(raw: unknown, fallback = 0): number {
  const num = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.trunc(num);
}

function safePct(raw: unknown): number {
  const num = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(num)) return 0;
  const clamped = Math.min(100, Math.max(0, num));
  return Math.round(clamped * 10) / 10;
}

function readIsoTimestamp(raw: unknown): string {
  if (typeof raw === "string") return raw.trim();
  if (isRecord(raw) && typeof raw.seconds === "number") {
    const nanos = typeof raw.nanos === "number" ? raw.nanos : 0;
    const d = new Date(raw.seconds * 1000 + Math.trunc(nanos / 1_000_000));
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  return "";
}

function normalizeToneFromServer(raw: unknown): AssistantTone {
  if (raw === 2) return "friendly";
  if (typeof raw === "string") {
    const clean = raw.trim().toLowerCase();
    if (clean === "friendly" || clean === "assistant_tone_friendly") return "friendly";
  }
  return "formal";
}

function normalizeKnowledgeCategory(raw: unknown): KnowledgeCategory {
  if (typeof raw === "string") {
    const clean = raw.trim().toLowerCase() as KnowledgeCategory;
    if (VALID_KNOWLEDGE_CATEGORIES.has(clean)) return clean;
  }
  return "other";
}

// ---- Profile normalization & form <-> REST conversion ----

export function createDefaultAssistantProfile(shopId = ""): AssistantProfile {
  return {
    shop_id: shopId,
    enabled: true,
    display_name: "",
    greeting: "",
    tone: "formal",
    starter_prompts: [],
    handoff_preset_topics: [],
    handoff_custom_topics: [],
    knowledge: [],
    knowledge_disabled_by_admin: false,
  };
}

export function normalizeAssistantProfile(raw: unknown): AssistantProfile {
  const outer = isRecord(raw) ? raw : {};
  const rec = isRecord(outer.profile) ? outer.profile : outer;

  const shopId = typeof rec.shop_id === "string" ? rec.shop_id.trim() : "";
  const enabled = typeof rec.enabled === "boolean" ? rec.enabled : true;
  const displayName = typeof rec.display_name === "string" ? rec.display_name.trim() : "";
  const greeting = typeof rec.greeting === "string" ? rec.greeting.trim() : "";
  const tone = normalizeToneFromServer(rec.tone);

  const starterPrompts: string[] = [];
  if (Array.isArray(rec.starter_prompts)) {
    for (const item of rec.starter_prompts) {
      if (starterPrompts.length >= ASSISTANT_PROFILE_LIMITS.starterPromptsMaxCount) break;
      if (typeof item !== "string") continue;
      const trimmed = item.trim();
      if (trimmed) starterPrompts.push(trimmed);
    }
  }

  const presetSet = new Set<HandoffPresetTopic>();
  if (Array.isArray(rec.handoff_preset_topics)) {
    for (const item of rec.handoff_preset_topics) {
      if (typeof item !== "string") continue;
      const clean = item.trim() as HandoffPresetTopic;
      if (VALID_HANDOFF_PRESET_TOPICS.has(clean)) presetSet.add(clean);
    }
  }
  const handoffPresetTopics = HANDOFF_PRESET_TOPIC_OPTIONS.map((o) => o.value).filter((v) =>
    presetSet.has(v)
  );

  const handoffCustomTopics: string[] = [];
  if (Array.isArray(rec.handoff_custom_topics)) {
    for (const item of rec.handoff_custom_topics) {
      if (handoffCustomTopics.length >= ASSISTANT_PROFILE_LIMITS.handoffCustomTopicsMaxCount) break;
      if (typeof item !== "string") continue;
      const trimmed = item.trim();
      if (trimmed) handoffCustomTopics.push(trimmed);
    }
  }

  const knowledge: ShopKnowledgeItem[] = [];
  if (Array.isArray(rec.knowledge)) {
    for (const item of rec.knowledge) {
      if (knowledge.length >= ASSISTANT_PROFILE_LIMITS.knowledgeMaxCount) break;
      if (!isRecord(item)) continue;
      const id = typeof item.id === "string" ? item.id.trim() : "";
      const category = normalizeKnowledgeCategory(item.category);
      const question = typeof item.question === "string" ? item.question.trim() : "";
      const answer = typeof item.answer === "string" ? item.answer.trim() : "";
      const itemEnabled = typeof item.enabled === "boolean" ? item.enabled : true;
      knowledge.push({ id, category, question, answer, enabled: itemEnabled });
    }
  }

  const knowledgeDisabledByAdmin = Boolean(rec.knowledge_disabled_by_admin);
  const updatedAt = readIsoTimestamp(rec.updated_at);

  return {
    shop_id: shopId,
    enabled,
    display_name: displayName,
    greeting,
    tone,
    starter_prompts: starterPrompts,
    handoff_preset_topics: handoffPresetTopics,
    handoff_custom_topics: handoffCustomTopics,
    knowledge,
    knowledge_disabled_by_admin: knowledgeDisabledByAdmin,
    ...(updatedAt ? { updated_at: updatedAt } : {}),
  };
}

export function profileToFormState(profile: AssistantProfile): AssistantProfileFormState {
  return {
    enabled: profile.enabled,
    display_name: profile.display_name,
    greeting: profile.greeting,
    tone: profile.tone,
    starter_prompts: [...profile.starter_prompts],
    handoff_preset_topics: [...profile.handoff_preset_topics],
    handoff_custom_topics: [...profile.handoff_custom_topics],
    knowledge: profile.knowledge.map((item, idx) => ({
      ...item,
      localKey: item.id || `faq-${idx + 1}`,
    })),
  };
}

export function formStateToProfilePayload(
  form: AssistantProfileFormState
): AssistantProfileUpdatePayload {
  return {
    enabled: form.enabled,
    display_name: form.display_name.trim(),
    greeting: form.greeting.trim(),
    tone: form.tone === "friendly" ? "friendly" : "formal",
    starter_prompts: form.starter_prompts.map((s) => s.trim()),
    handoff_preset_topics: HANDOFF_PRESET_TOPIC_OPTIONS.map((o) => o.value).filter((v) =>
      form.handoff_preset_topics.includes(v)
    ),
    handoff_custom_topics: form.handoff_custom_topics.map((s) => s.trim()),
    knowledge: form.knowledge.map((item) => ({
      id: item.id.trim(),
      category: normalizeKnowledgeCategory(item.category),
      question: item.question.trim(),
      answer: item.answer.trim(),
      enabled: Boolean(item.enabled),
    })),
  };
}

export function profileToUpdatePayload(
  profile: AssistantProfile,
  overrides?: Partial<AssistantProfileUpdatePayload>
): AssistantProfileUpdatePayload {
  return {
    enabled: overrides?.enabled ?? profile.enabled,
    display_name: overrides?.display_name ?? profile.display_name,
    greeting: overrides?.greeting ?? profile.greeting,
    tone: overrides?.tone ?? profile.tone,
    starter_prompts: overrides?.starter_prompts ?? [...profile.starter_prompts],
    handoff_preset_topics: overrides?.handoff_preset_topics ?? [...profile.handoff_preset_topics],
    handoff_custom_topics: overrides?.handoff_custom_topics ?? [...profile.handoff_custom_topics],
    knowledge:
      overrides?.knowledge ??
      profile.knowledge.map((item) => ({
        id: item.id,
        category: item.category,
        question: item.question,
        answer: item.answer,
        enabled: item.enabled,
      })),
  };
}

export function isProfileFormDirty(
  form: AssistantProfileFormState,
  saved: AssistantProfile
): boolean {
  const current = formStateToProfilePayload(form);
  const baseline = profileToUpdatePayload(saved);
  // Ignore `enabled` because toggling `enabled` saves immediately.
  return (
    current.display_name !== baseline.display_name ||
    current.greeting !== baseline.greeting ||
    current.tone !== baseline.tone ||
    JSON.stringify(current.starter_prompts) !== JSON.stringify(baseline.starter_prompts) ||
    JSON.stringify(current.handoff_preset_topics) !==
      JSON.stringify(baseline.handoff_preset_topics) ||
    JSON.stringify(current.handoff_custom_topics) !==
      JSON.stringify(baseline.handoff_custom_topics) ||
    JSON.stringify(current.knowledge) !== JSON.stringify(baseline.knowledge)
  );
}

// ---- Profile validation (client + BFF) ----

export function validateProfileFormClient(form: AssistantProfileFormState): FieldErrorMap {
  const errors: FieldErrorMap = {};

  const displayName = form.display_name.trim();
  if (countRunes(displayName) > ASSISTANT_PROFILE_LIMITS.displayNameMax) {
    errors.display_name = `Tên trợ lý tối đa ${ASSISTANT_PROFILE_LIMITS.displayNameMax} ký tự.`;
  }

  const greeting = form.greeting.trim();
  if (countRunes(greeting) > ASSISTANT_PROFILE_LIMITS.greetingMax) {
    errors.greeting = `Lời chào tối đa ${ASSISTANT_PROFILE_LIMITS.greetingMax} ký tự.`;
  }

  if (form.tone !== "formal" && form.tone !== "friendly") {
    errors.tone = "Vui lòng chọn giọng điệu Trang trọng hoặc Thân thiện.";
  }

  if (form.starter_prompts.length > ASSISTANT_PROFILE_LIMITS.starterPromptsMaxCount) {
    errors.starter_prompts = `Tối đa ${ASSISTANT_PROFILE_LIMITS.starterPromptsMaxCount} câu hỏi gợi ý.`;
  }
  form.starter_prompts.forEach((raw, idx) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      errors[`starter_prompts[${idx}]`] = "Vui lòng nhập câu hỏi gợi ý hoặc xóa dòng này.";
    } else if (countRunes(trimmed) > ASSISTANT_PROFILE_LIMITS.starterPromptMaxRunes) {
      errors[`starter_prompts[${idx}]`] =
        `Câu hỏi gợi ý tối đa ${ASSISTANT_PROFILE_LIMITS.starterPromptMaxRunes} ký tự.`;
    }
  });

  if (form.handoff_custom_topics.length > ASSISTANT_PROFILE_LIMITS.handoffCustomTopicsMaxCount) {
    errors.handoff_custom_topics = `Tối đa ${ASSISTANT_PROFILE_LIMITS.handoffCustomTopicsMaxCount} chủ đề tự đặt.`;
  }
  form.handoff_custom_topics.forEach((raw, idx) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      errors[`handoff_custom_topics[${idx}]`] = "Vui lòng nhập chủ đề hoặc xóa dòng này.";
    } else if (countRunes(trimmed) > ASSISTANT_PROFILE_LIMITS.handoffCustomTopicMaxRunes) {
      errors[`handoff_custom_topics[${idx}]`] =
        `Chủ đề chuyển cho nhân viên cửa hàng tối đa ${ASSISTANT_PROFILE_LIMITS.handoffCustomTopicMaxRunes} ký tự.`;
    }
  });

  if (form.knowledge.length > ASSISTANT_PROFILE_LIMITS.knowledgeMaxCount) {
    errors.knowledge = `Tối đa ${ASSISTANT_PROFILE_LIMITS.knowledgeMaxCount} câu hỏi thường gặp.`;
  }
  form.knowledge.forEach((item, idx) => {
    if (!VALID_KNOWLEDGE_CATEGORIES.has(item.category)) {
      errors[`knowledge[${idx}].category`] =
        "Nhóm câu hỏi không hợp lệ. Vui lòng chọn một nhóm trong danh sách.";
    }
    const q = item.question.trim();
    if (!q) {
      errors[`knowledge[${idx}].question`] = "Vui lòng nhập câu hỏi.";
    } else if (countRunes(q) > ASSISTANT_PROFILE_LIMITS.knowledgeQuestionMaxRunes) {
      errors[`knowledge[${idx}].question`] =
        `Câu hỏi tối đa ${ASSISTANT_PROFILE_LIMITS.knowledgeQuestionMaxRunes} ký tự.`;
    }
    const a = item.answer.trim();
    if (!a) {
      errors[`knowledge[${idx}].answer`] = "Vui lòng nhập câu trả lời.";
    } else if (countRunes(a) > ASSISTANT_PROFILE_LIMITS.knowledgeAnswerMaxRunes) {
      errors[`knowledge[${idx}].answer`] = `Câu trả lời tối đa 1.000 ký tự.`;
    }
  });

  return errors;
}

export function validateAssistantProfileInput(
  raw: unknown
):
  | { ok: true; value: AssistantProfileUpdatePayload }
  | { ok: false; field: string; message: string } {
  if (!isRecord(raw)) {
    return {
      ok: false,
      field: "enabled",
      message: "Dữ liệu cài đặt Trợ lý AI không hợp lệ. Vui lòng kiểm tra và thử lại.",
    };
  }

  if (typeof raw.enabled !== "boolean") {
    return {
      ok: false,
      field: "enabled",
      message: "enabled: Trạng thái bật/tắt Trợ lý AI không hợp lệ. Vui lòng thao tác lại.",
    };
  }

  if (raw.display_name !== undefined && typeof raw.display_name !== "string") {
    return {
      ok: false,
      field: "display_name",
      message: "display_name: Tên trợ lý không hợp lệ. Vui lòng nhập lại.",
    };
  }
  const displayName = typeof raw.display_name === "string" ? raw.display_name.trim() : "";
  if (countRunes(displayName) > ASSISTANT_PROFILE_LIMITS.displayNameMax) {
    return {
      ok: false,
      field: "display_name",
      message: `display_name: Tên trợ lý tối đa ${ASSISTANT_PROFILE_LIMITS.displayNameMax} ký tự.`,
    };
  }

  if (raw.greeting !== undefined && typeof raw.greeting !== "string") {
    return {
      ok: false,
      field: "greeting",
      message: "greeting: Lời chào không hợp lệ. Vui lòng nhập lại.",
    };
  }
  const greeting = typeof raw.greeting === "string" ? raw.greeting.trim() : "";
  if (countRunes(greeting) > ASSISTANT_PROFILE_LIMITS.greetingMax) {
    return {
      ok: false,
      field: "greeting",
      message: `greeting: Lời chào tối đa ${ASSISTANT_PROFILE_LIMITS.greetingMax} ký tự.`,
    };
  }

  if (raw.tone !== "formal" && raw.tone !== "friendly") {
    return {
      ok: false,
      field: "tone",
      message: "tone: Giọng điệu chỉ hỗ trợ Trang trọng hoặc Thân thiện.",
    };
  }
  const tone: AssistantTone = raw.tone;

  if (raw.starter_prompts !== undefined && !Array.isArray(raw.starter_prompts)) {
    return {
      ok: false,
      field: "starter_prompts",
      message:
        "starter_prompts: Danh sách câu hỏi gợi ý không hợp lệ. Vui lòng kiểm tra và thử lại.",
    };
  }
  const rawStarters = Array.isArray(raw.starter_prompts) ? raw.starter_prompts : [];
  if (rawStarters.length > ASSISTANT_PROFILE_LIMITS.starterPromptsMaxCount) {
    return {
      ok: false,
      field: "starter_prompts",
      message: `starter_prompts: Tối đa ${ASSISTANT_PROFILE_LIMITS.starterPromptsMaxCount} câu hỏi gợi ý.`,
    };
  }
  const starterPrompts: string[] = [];
  for (let i = 0; i < rawStarters.length; i += 1) {
    const item = rawStarters[i];
    if (typeof item !== "string") {
      return {
        ok: false,
        field: `starter_prompts[${i}]`,
        message: `starter_prompts[${i}]: Câu hỏi gợi ý không hợp lệ. Vui lòng nhập lại.`,
      };
    }
    const trimmed = item.trim();
    if (!trimmed) {
      return {
        ok: false,
        field: `starter_prompts[${i}]`,
        message: `starter_prompts[${i}]: Câu hỏi gợi ý không được để trống.`,
      };
    }
    if (countRunes(trimmed) > ASSISTANT_PROFILE_LIMITS.starterPromptMaxRunes) {
      return {
        ok: false,
        field: `starter_prompts[${i}]`,
        message: `starter_prompts[${i}]: Câu hỏi gợi ý tối đa ${ASSISTANT_PROFILE_LIMITS.starterPromptMaxRunes} ký tự.`,
      };
    }
    starterPrompts.push(trimmed);
  }

  if (raw.handoff_preset_topics !== undefined && !Array.isArray(raw.handoff_preset_topics)) {
    return {
      ok: false,
      field: "handoff_preset_topics",
      message:
        "handoff_preset_topics: Danh sách chủ đề có sẵn không hợp lệ. Vui lòng kiểm tra và thử lại.",
    };
  }
  const rawPresets = Array.isArray(raw.handoff_preset_topics) ? raw.handoff_preset_topics : [];
  const presetSet = new Set<HandoffPresetTopic>();
  for (let i = 0; i < rawPresets.length; i += 1) {
    const item = rawPresets[i];
    if (typeof item !== "string" || !VALID_HANDOFF_PRESET_TOPICS.has(item as HandoffPresetTopic)) {
      return {
        ok: false,
        field: "handoff_preset_topics",
        message:
          "handoff_preset_topics: Chủ đề chuyển cho nhân viên cửa hàng không hợp lệ. Vui lòng chọn lại từ danh sách.",
      };
    }
    presetSet.add(item as HandoffPresetTopic);
  }
  const handoffPresetTopics = HANDOFF_PRESET_TOPIC_OPTIONS.map((o) => o.value).filter((v) =>
    presetSet.has(v)
  );

  if (raw.handoff_custom_topics !== undefined && !Array.isArray(raw.handoff_custom_topics)) {
    return {
      ok: false,
      field: "handoff_custom_topics",
      message:
        "handoff_custom_topics: Danh sách chủ đề tự đặt không hợp lệ. Vui lòng kiểm tra và thử lại.",
    };
  }
  const rawCustomTopics = Array.isArray(raw.handoff_custom_topics) ? raw.handoff_custom_topics : [];
  if (rawCustomTopics.length > ASSISTANT_PROFILE_LIMITS.handoffCustomTopicsMaxCount) {
    return {
      ok: false,
      field: "handoff_custom_topics",
      message: `handoff_custom_topics: Tối đa ${ASSISTANT_PROFILE_LIMITS.handoffCustomTopicsMaxCount} chủ đề tự đặt.`,
    };
  }
  const handoffCustomTopics: string[] = [];
  for (let i = 0; i < rawCustomTopics.length; i += 1) {
    const item = rawCustomTopics[i];
    if (typeof item !== "string") {
      return {
        ok: false,
        field: `handoff_custom_topics[${i}]`,
        message: `handoff_custom_topics[${i}]: Chủ đề tự đặt không hợp lệ. Vui lòng nhập lại.`,
      };
    }
    const trimmed = item.trim();
    if (!trimmed) {
      return {
        ok: false,
        field: `handoff_custom_topics[${i}]`,
        message: `handoff_custom_topics[${i}]: Chủ đề tự đặt không được để trống.`,
      };
    }
    if (countRunes(trimmed) > ASSISTANT_PROFILE_LIMITS.handoffCustomTopicMaxRunes) {
      return {
        ok: false,
        field: `handoff_custom_topics[${i}]`,
        message: `handoff_custom_topics[${i}]: Chủ đề tự đặt tối đa ${ASSISTANT_PROFILE_LIMITS.handoffCustomTopicMaxRunes} ký tự.`,
      };
    }
    handoffCustomTopics.push(trimmed);
  }

  if (raw.knowledge !== undefined && !Array.isArray(raw.knowledge)) {
    return {
      ok: false,
      field: "knowledge",
      message:
        "knowledge: Danh sách câu hỏi thường gặp không hợp lệ. Vui lòng kiểm tra và thử lại.",
    };
  }
  const rawKnowledge = Array.isArray(raw.knowledge) ? raw.knowledge : [];
  if (rawKnowledge.length > ASSISTANT_PROFILE_LIMITS.knowledgeMaxCount) {
    return {
      ok: false,
      field: "knowledge",
      message: `knowledge: Tối đa ${ASSISTANT_PROFILE_LIMITS.knowledgeMaxCount} câu hỏi thường gặp.`,
    };
  }
  const knowledge: ShopKnowledgeItem[] = [];
  for (let i = 0; i < rawKnowledge.length; i += 1) {
    const entry = rawKnowledge[i];
    if (!isRecord(entry)) {
      return {
        ok: false,
        field: `knowledge[${i}]`,
        message: `knowledge[${i}]: Mục câu hỏi thường gặp không hợp lệ. Vui lòng kiểm tra và thử lại.`,
      };
    }
    const id = typeof entry.id === "string" ? entry.id.trim().slice(0, 128) : "";
    if (
      typeof entry.category !== "string" ||
      !VALID_KNOWLEDGE_CATEGORIES.has(entry.category as KnowledgeCategory)
    ) {
      return {
        ok: false,
        field: `knowledge[${i}].category`,
        message: `knowledge[${i}].category: Nhóm câu hỏi không hợp lệ. Vui lòng chọn một nhóm trong danh sách.`,
      };
    }
    if (typeof entry.question !== "string") {
      return {
        ok: false,
        field: `knowledge[${i}].question`,
        message: `knowledge[${i}].question: Câu hỏi không hợp lệ. Vui lòng nhập lại.`,
      };
    }
    const question = entry.question.trim();
    if (!question) {
      return {
        ok: false,
        field: `knowledge[${i}].question`,
        message: `knowledge[${i}].question: Câu hỏi không được để trống.`,
      };
    }
    if (countRunes(question) > ASSISTANT_PROFILE_LIMITS.knowledgeQuestionMaxRunes) {
      return {
        ok: false,
        field: `knowledge[${i}].question`,
        message: `knowledge[${i}].question: Câu hỏi tối đa ${ASSISTANT_PROFILE_LIMITS.knowledgeQuestionMaxRunes} ký tự.`,
      };
    }
    if (typeof entry.answer !== "string") {
      return {
        ok: false,
        field: `knowledge[${i}].answer`,
        message: `knowledge[${i}].answer: Câu trả lời không hợp lệ. Vui lòng nhập lại.`,
      };
    }
    const answer = entry.answer.trim();
    if (!answer) {
      return {
        ok: false,
        field: `knowledge[${i}].answer`,
        message: `knowledge[${i}].answer: Câu trả lời không được để trống.`,
      };
    }
    if (countRunes(answer) > ASSISTANT_PROFILE_LIMITS.knowledgeAnswerMaxRunes) {
      return {
        ok: false,
        field: `knowledge[${i}].answer`,
        message: `knowledge[${i}].answer: Câu trả lời tối đa 1.000 ký tự.`,
      };
    }
    const itemEnabled = typeof entry.enabled === "boolean" ? entry.enabled : true;
    knowledge.push({
      id,
      category: entry.category as KnowledgeCategory,
      question,
      answer,
      enabled: itemEnabled,
    });
  }

  return {
    ok: true,
    value: {
      enabled: raw.enabled,
      display_name: displayName,
      greeting,
      tone,
      starter_prompts: starterPrompts,
      handoff_preset_topics: handoffPresetTopics,
      handoff_custom_topics: handoffCustomTopics,
      knowledge,
    },
  };
}

// ---- Field error parsing ("<field>: <reason>") ----

export function parseProfileFieldError(rawMessage: string): ParsedFieldError {
  const trimmed = (rawMessage ?? "").trim();
  if (!trimmed) {
    return { field: null, reason: "" };
  }
  const sepIdx = trimmed.indexOf(": ");
  if (sepIdx <= 0) {
    return { field: null, reason: trimmed };
  }
  const candidateField = trimmed.slice(0, sepIdx).trim();
  const reason = trimmed.slice(sepIdx + 2).trim();
  if (!reason || !ALLOWED_FIELD_PATH_RE.test(candidateField)) {
    return { field: null, reason: trimmed };
  }
  return { field: candidateField, reason };
}

export const MODERATION_UNAVAILABLE_MESSAGE = "Chưa kiểm tra được nội dung. Vui lòng thử lại sau.";

export function resolveAssistantProfileSaveError(
  err: { status?: number; code?: string; message?: string } | null | undefined,
  fallback = "Không thể lưu cài đặt Trợ lý AI. Vui lòng thử lại."
): { field: string | null; fieldReason: string; formError: string } {
  if (err && err.status === 400 && typeof err.message === "string") {
    const parsed = parseProfileFieldError(err.message);
    if (parsed.field) {
      return { field: parsed.field, fieldReason: parsed.reason, formError: "" };
    }
    return {
      field: null,
      fieldReason: "",
      formError: parsed.reason || "Thông tin cài đặt chưa hợp lệ. Vui lòng kiểm tra lại.",
    };
  }
  if (err && err.code === "MODERATION_UNAVAILABLE") {
    return { field: null, fieldReason: "", formError: MODERATION_UNAVAILABLE_MESSAGE };
  }
  if (err && typeof err.message === "string" && err.message.trim()) {
    return { field: null, fieldReason: "", formError: err.message };
  }
  return { field: null, fieldReason: "", formError: fallback };
}

/**
 * Validates that a 400 InvalidArgument detail string from gateway matches the contracted
 * `"<allowed_field>: <safe_vietnamese_reason>"` format before exposing it through the BFF.
 */
export function extractSafeProfileFieldError(rawDetail: string): string | null {
  const trimmed = (rawDetail ?? "").trim();
  if (!trimmed || trimmed.length > 400 || CONTROL_CHAR_RE.test(trimmed)) return null;
  if (INTERNAL_LEAK_RE.test(trimmed)) return null;
  const parsed = parseProfileFieldError(trimmed);
  if (!parsed.field || !parsed.reason) return null;
  return `${parsed.field}: ${parsed.reason}`;
}

// ---- Work hours normalization & validation ----

export function createDefaultWorkHours(): AssistantWorkHours {
  return {
    offline_enabled: false,
    offline_message: "",
    work_start_hour: 0,
    work_end_hour: 0,
    timezone: WORK_HOURS_TIMEZONE,
  };
}

function clampHour(raw: unknown, fallback = 0): number {
  const num = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(num)) return fallback;
  const intVal = Math.trunc(num);
  if (intVal < 0 || intVal > 23) return fallback;
  return intVal;
}

export function normalizeWorkHoursConfig(raw: unknown): AssistantWorkHours {
  const outer = isRecord(raw) ? raw : {};
  const rec = isRecord(outer.config) ? outer.config : outer;
  return {
    offline_enabled: Boolean(rec.offline_enabled),
    offline_message: typeof rec.offline_message === "string" ? rec.offline_message.trim() : "",
    work_start_hour: clampHour(rec.work_start_hour, 0),
    work_end_hour: clampHour(rec.work_end_hour, 0),
    timezone: WORK_HOURS_TIMEZONE,
  };
}

export function isAllDayWorkHours(
  hours: Pick<AssistantWorkHours, "work_start_hour" | "work_end_hour">
): boolean {
  return hours.work_start_hour === hours.work_end_hour;
}

export function isWorkHoursDirty(current: AssistantWorkHours, saved: AssistantWorkHours): boolean {
  return (
    current.offline_enabled !== saved.offline_enabled ||
    current.offline_message.trim() !== saved.offline_message.trim() ||
    current.work_start_hour !== saved.work_start_hour ||
    current.work_end_hour !== saved.work_end_hour
  );
}

export function validateWorkHoursClient(hours: AssistantWorkHours): FieldErrorMap {
  const errors: FieldErrorMap = {};
  if (
    !Number.isInteger(hours.work_start_hour) ||
    hours.work_start_hour < 0 ||
    hours.work_start_hour > 23 ||
    !Number.isInteger(hours.work_end_hour) ||
    hours.work_end_hour < 0 ||
    hours.work_end_hour > 23
  ) {
    errors.work_hours = "Giờ làm việc phải trong khoảng 00:00 đến 23:00.";
  }

  const msg = hours.offline_message.trim();
  if (hours.offline_enabled && !msg) {
    errors.offline_message = "Vui lòng nhập tin nhắn ngoài giờ khi bật gửi tin ngoài giờ.";
  } else if (countRunes(msg) > ASSISTANT_PROFILE_LIMITS.offlineMessageMaxRunes) {
    errors.offline_message = `Tin nhắn ngoài giờ tối đa ${ASSISTANT_PROFILE_LIMITS.offlineMessageMaxRunes} ký tự.`;
  }

  return errors;
}

export function validateWorkHoursInput(
  raw: unknown
):
  | { ok: true; value: AssistantWorkHours }
  | { ok: false; code: string; field: string; message: string } {
  if (!isRecord(raw)) {
    return {
      ok: false,
      code: "INVALID_WORK_HOURS",
      field: "work_hours",
      message: "work_hours: Dữ liệu giờ làm việc không hợp lệ. Vui lòng kiểm tra và thử lại.",
    };
  }
  if (typeof raw.offline_enabled !== "boolean") {
    return {
      ok: false,
      code: "INVALID_WORK_HOURS",
      field: "offline_enabled",
      message: "offline_enabled: Trạng thái gửi tin ngoài giờ không hợp lệ. Vui lòng chọn lại.",
    };
  }
  if (raw.offline_message !== undefined && typeof raw.offline_message !== "string") {
    return {
      ok: false,
      code: "INVALID_OFFLINE_MESSAGE",
      field: "offline_message",
      message: "offline_message: Tin nhắn ngoài giờ không hợp lệ. Vui lòng nhập lại.",
    };
  }
  const offlineMessage = typeof raw.offline_message === "string" ? raw.offline_message.trim() : "";
  if (raw.offline_enabled && !offlineMessage) {
    return {
      ok: false,
      code: "EMPTY_OFFLINE_MESSAGE",
      field: "offline_message",
      message: "offline_message: Vui lòng nhập tin nhắn ngoài giờ khi bật tính năng này.",
    };
  }
  if (countRunes(offlineMessage) > ASSISTANT_PROFILE_LIMITS.offlineMessageMaxRunes) {
    return {
      ok: false,
      code: "OFFLINE_MESSAGE_TOO_LONG",
      field: "offline_message",
      message: `offline_message: Tin nhắn ngoài giờ tối đa ${ASSISTANT_PROFILE_LIMITS.offlineMessageMaxRunes} ký tự.`,
    };
  }

  const startHour = raw.work_start_hour;
  const endHour = raw.work_end_hour;
  if (
    typeof startHour !== "number" ||
    !Number.isInteger(startHour) ||
    startHour < 0 ||
    startHour > 23
  ) {
    return {
      ok: false,
      code: "INVALID_WORK_HOURS",
      field: "work_start_hour",
      message: "work_start_hour: Giờ bắt đầu phải trong khoảng 00:00 đến 23:00. Vui lòng chọn lại.",
    };
  }
  if (typeof endHour !== "number" || !Number.isInteger(endHour) || endHour < 0 || endHour > 23) {
    return {
      ok: false,
      code: "INVALID_WORK_HOURS",
      field: "work_end_hour",
      message: "work_end_hour: Giờ kết thúc phải trong khoảng 00:00 đến 23:00. Vui lòng chọn lại.",
    };
  }

  if (raw.timezone !== undefined && raw.timezone !== "" && raw.timezone !== WORK_HOURS_TIMEZONE) {
    return {
      ok: false,
      code: "INVALID_TIMEZONE",
      field: "work_hours",
      message: "work_hours: Múi giờ chỉ hỗ trợ giờ Việt Nam. Vui lòng tải lại trang và thử lại.",
    };
  }

  return {
    ok: true,
    value: {
      offline_enabled: raw.offline_enabled,
      offline_message: offlineMessage,
      work_start_hour: startHour,
      work_end_hour: endHour,
      timezone: WORK_HOURS_TIMEZONE,
    },
  };
}

/**
 * Merges validated work hours into an existing raw chat auto-reply config while
 * preserving greeting, enabled, keyword_rules, quick_replies, cooldown_minutes, and any other keys.
 */
export function mergeWorkHoursIntoAutoReplyConfig(
  existingConfig: Record<string, unknown>,
  workHours: AssistantWorkHours
): Record<string, unknown> {
  const merged: Record<string, unknown> = {
    ...existingConfig,
    offline_enabled: workHours.offline_enabled,
    offline_message: workHours.offline_message,
    work_start_hour: workHours.work_start_hour,
    work_end_hour: workHours.work_end_hour,
    timezone: WORK_HOURS_TIMEZONE,
  };
  delete merged.shop_id;
  delete merged.updated_at;
  return merged;
}

// ---- Conversations & Handoff tickets ----

export function parseConversationsQuery(searchParams: URLSearchParams):
  | {
      ok: true;
      value: { filter: ConversationFilter; days: number; page: number; page_size: number };
    }
  | { ok: false; code: string; message: string } {
  const rawFilter = (searchParams.get("filter") ?? "").trim() as ConversationFilter;
  if (!VALID_CONVERSATION_FILTERS.has(rawFilter)) {
    return {
      ok: false,
      code: "INVALID_CONVERSATION_FILTER",
      message: "Bộ lọc hội thoại không hợp lệ. Vui lòng chọn lại bộ lọc.",
    };
  }

  const rawDays = (searchParams.get("days") ?? "").trim();
  let days = 30;
  if (rawDays) {
    if (!/^\d+$/.test(rawDays)) {
      return {
        ok: false,
        code: "INVALID_CONVERSATION_DAYS",
        message: "Khoảng thời gian phải từ 1 đến 90 ngày.",
      };
    }
    days = Number(rawDays);
    if (!Number.isSafeInteger(days) || days < 1 || days > 90) {
      return {
        ok: false,
        code: "INVALID_CONVERSATION_DAYS",
        message: "Khoảng thời gian phải từ 1 đến 90 ngày.",
      };
    }
  }

  const rawPage = (searchParams.get("page") ?? "").trim();
  let page = 1;
  if (rawPage) {
    if (!/^\d+$/.test(rawPage)) {
      return {
        ok: false,
        code: "INVALID_PAGE",
        message: "Số trang không hợp lệ. Vui lòng quay lại trang đầu và thử lại.",
      };
    }
    page = Number(rawPage);
    if (!Number.isSafeInteger(page) || page < 1) {
      return { ok: false, code: "INVALID_PAGE", message: "Số trang phải lớn hơn hoặc bằng 1." };
    }
  }

  const rawPageSize = (searchParams.get("page_size") ?? "").trim();
  let pageSize = 20;
  if (rawPageSize) {
    if (!/^\d+$/.test(rawPageSize)) {
      return {
        ok: false,
        code: "INVALID_PAGE_SIZE",
        message: "Số mục mỗi trang không hợp lệ. Vui lòng tải lại trang và thử lại.",
      };
    }
    pageSize = Number(rawPageSize);
    if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 50) {
      return {
        ok: false,
        code: "INVALID_PAGE_SIZE",
        message: "Số mục mỗi trang phải từ 1 đến 50.",
      };
    }
  }

  return { ok: true, value: { filter: rawFilter, days, page, page_size: pageSize } };
}

export function normalizeConversationSummary(raw: unknown): AssistantConversationSummary | null {
  if (!isRecord(raw)) return null;
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  if (!id) return null;
  return {
    id,
    customer_label:
      typeof raw.customer_label === "string" && raw.customer_label.trim()
        ? raw.customer_label.trim()
        : "Khách hàng chưa đăng nhập",
    first_question: typeof raw.first_question === "string" ? raw.first_question.trim() : "",
    message_count: safeNonNegInt(raw.message_count, 0),
    handed_off: Boolean(raw.handed_off),
    ticket_id: typeof raw.ticket_id === "string" ? raw.ticket_id.trim() : "",
    ticket_code: typeof raw.ticket_code === "string" ? raw.ticket_code.trim() : "",
    ticket_status: typeof raw.ticket_status === "string" ? raw.ticket_status.trim() : "",
    disliked: Boolean(raw.disliked),
    blocked: Boolean(raw.blocked),
    started_at: readIsoTimestamp(raw.started_at),
    last_message_at: readIsoTimestamp(raw.last_message_at) || readIsoTimestamp(raw.started_at),
  };
}

export function normalizeShopStats(raw: unknown): AssistantShopStats {
  const rec = isRecord(raw) ? raw : {};
  return {
    conversations: safeNonNegInt(rec.conversations, 0),
    handed_off: safeNonNegInt(rec.handed_off, 0),
    handoff_rate_pct: safePct(rec.handoff_rate_pct),
    feedback_total: safeNonNegInt(rec.feedback_total, 0),
    helpful: safeNonNegInt(rec.helpful, 0),
    helpful_rate_pct: safePct(rec.helpful_rate_pct),
    blocked: safeNonNegInt(rec.blocked, 0),
  };
}

export function normalizeConversationsPage(raw: unknown): AssistantConversationsPage {
  const rec = isRecord(raw) ? raw : {};
  const rawItems = Array.isArray(rec.items) ? rec.items : [];
  const items: AssistantConversationSummary[] = [];
  for (const item of rawItems) {
    const parsed = normalizeConversationSummary(item);
    if (parsed) items.push(parsed);
  }
  return {
    items,
    total: safeNonNegInt(rec.total, items.length),
    page: Math.max(1, safeNonNegInt(rec.page, 1)),
    page_size: Math.max(1, safeNonNegInt(rec.page_size, 20)),
    stats: normalizeShopStats(rec.stats),
  };
}

export function normalizeTranscriptMessage(raw: unknown): AssistantTranscriptMessage | null {
  if (!isRecord(raw)) return null;
  const roleRaw = typeof raw.role === "string" ? raw.role.trim().toLowerCase() : "";
  if (roleRaw !== "customer" && roleRaw !== "assistant") return null;
  const content = typeof raw.content === "string" ? raw.content : "";
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  const fbRaw = typeof raw.feedback === "string" ? raw.feedback.trim().toLowerCase() : "";
  const feedback: "" | "up" | "down" = fbRaw === "up" || fbRaw === "down" ? fbRaw : "";
  const createdAt = readIsoTimestamp(raw.created_at);
  return {
    id: id || `${roleRaw}-${createdAt || "msg"}`,
    role: roleRaw,
    content,
    feedback,
    created_at: createdAt,
  };
}

export function normalizeConversationDetail(raw: unknown): AssistantConversationDetail | null {
  if (!isRecord(raw)) return null;
  const conversation = normalizeConversationSummary(raw.conversation);
  if (!conversation) return null;
  const rawMessages = Array.isArray(raw.messages) ? raw.messages : [];
  const messages: AssistantTranscriptMessage[] = [];
  for (const msg of rawMessages) {
    const parsed = normalizeTranscriptMessage(msg);
    if (parsed) messages.push(parsed);
  }
  return { conversation, messages };
}

export function validateTicketStatusUpdateInput(
  raw: unknown
):
  | { ok: true; status: TicketUpdateStatus }
  | { ok: false; code: "INVALID_TICKET_STATUS"; message: string } {
  if (!isRecord(raw) || typeof raw.status !== "string") {
    return {
      ok: false,
      code: "INVALID_TICKET_STATUS",
      message: "Trạng thái phiếu hỗ trợ không hợp lệ. Vui lòng chọn Đang xử lý hoặc Đã xong.",
    };
  }
  const clean = raw.status.trim().toLowerCase() as TicketUpdateStatus;
  if (!VALID_TICKET_UPDATE_STATUSES.has(clean)) {
    return {
      ok: false,
      code: "INVALID_TICKET_STATUS",
      message: "Chỉ có thể chuyển phiếu sang trạng thái Đang xử lý hoặc Đã xong.",
    };
  }
  return { ok: true, status: clean };
}

export function normalizeHandoffTicketItem(raw: unknown): HandoffTicketItemDTO {
  const outer = isRecord(raw) ? raw : {};
  const rec = isRecord(outer.ticket) ? outer.ticket : outer;
  const updatedAt = readIsoTimestamp(rec.updated_at);
  return {
    id: typeof rec.id === "string" ? rec.id.trim() : "",
    ticket_code: typeof rec.ticket_code === "string" ? rec.ticket_code.trim() : "",
    status: typeof rec.status === "string" ? rec.status.trim() : "",
    conversation_id: typeof rec.conversation_id === "string" ? rec.conversation_id.trim() : "",
    chat_conversation_id:
      typeof rec.chat_conversation_id === "string" ? rec.chat_conversation_id.trim() : "",
    ...(updatedAt ? { updated_at: updatedAt } : {}),
  };
}

export function getHandoffTicketStatusMeta(status: string | undefined | null): {
  label: string;
  tone: HandoffTicketStatusTone;
} {
  const clean = (status ?? "").trim().toLowerCase();
  switch (clean) {
    case "open":
    case "connected":
      return { label: "Chờ cửa hàng trả lời", tone: "warning" };
    case "queued_offline":
      return { label: "Chờ ngoài giờ", tone: "info" };
    case "in_progress":
      return { label: "Đang xử lý", tone: "attention" };
    case "resolved":
      return { label: "Đã xong", tone: "success" };
    case "closed":
      return { label: "Đã đóng", tone: "neutral" };
    default:
      return { label: clean || "Chờ cửa hàng trả lời", tone: "neutral" };
  }
}

export function getHandoffTicketStatusLabel(status: string | undefined | null): string {
  return getHandoffTicketStatusMeta(status).label;
}

export function formatHourLabel(hour: number): string {
  const safe = Math.min(23, Math.max(0, Math.trunc(hour)));
  return `${safe < 10 ? "0" : ""}${safe}:00`;
}
