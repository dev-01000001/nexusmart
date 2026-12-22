import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  ASSISTANT_PROFILE_LIMITS,
  MODERATION_UNAVAILABLE_MESSAGE,
  WORK_HOURS_TIMEZONE,
  createDefaultAssistantProfile,
  createDefaultWorkHours,
  extractSafeProfileFieldError,
  formStateToProfilePayload,
  getHandoffTicketStatusLabel,
  getHandoffTicketStatusMeta,
  isAllDayWorkHours,
  isProfileFormDirty,
  mergeWorkHoursIntoAutoReplyConfig,
  normalizeAssistantProfile,
  parseProfileFieldError,
  profileToFormState,
  resolveAssistantProfileSaveError,
  validateAssistantProfileInput,
  validateProfileFormClient,
  validateWorkHoursClient,
  validateWorkHoursInput,
} from "./assistantHelpers.ts";
import { isRefusedReport, normalizeSellerAssistantReport } from "./assistantReportHelpers.ts";
import { ApiError, getErrorMessage } from "../../../lib/api.ts";

const DIR = dirname(fileURLToPath(import.meta.url));

describe("parseProfileFieldError & extractSafeProfileFieldError", () => {
  it("splits at the first ': ' to identify nested field paths including knowledge[3].answer", () => {
    const raw =
      "knowledge[3].answer: Câu trả lời có câu ra lệnh cho trợ lý. Ví dụ: hãy viết thành thông tin cho khách.";
    assert.deepEqual(parseProfileFieldError(raw), {
      field: "knowledge[3].answer",
      reason:
        "Câu trả lời có câu ra lệnh cho trợ lý. Ví dụ: hãy viết thành thông tin cho khách.",
    });
    assert.equal(extractSafeProfileFieldError(raw), raw);
  });

  it("parses top-level and indexed profile and work-hours fields", () => {
    assert.deepEqual(
      parseProfileFieldError("display_name: Tên trợ lý không được dùng tên hệ thống."),
      {
        field: "display_name",
        reason: "Tên trợ lý không được dùng tên hệ thống.",
      }
    );
    assert.deepEqual(
      parseProfileFieldError("starter_prompts[2]: Câu hỏi gợi ý tối đa 50 ký tự."),
      {
        field: "starter_prompts[2]",
        reason: "Câu hỏi gợi ý tối đa 50 ký tự.",
      }
    );
    assert.deepEqual(
      parseProfileFieldError("handoff_custom_topics[4]: Chủ đề có nội dung không hợp lệ."),
      {
        field: "handoff_custom_topics[4]",
        reason: "Chủ đề có nội dung không hợp lệ.",
      }
    );
    assert.deepEqual(
      parseProfileFieldError("offline_message: Vui lòng nhập tin nhắn ngoài giờ."),
      {
        field: "offline_message",
        reason: "Vui lòng nhập tin nhắn ngoài giờ.",
      }
    );
  });

  it("rejects unknown prefixes, internal error leaks, and control characters", () => {
    assert.deepEqual(parseProfileFieldError("Thông tin chưa hợp lệ."), {
      field: null,
      reason: "Thông tin chưa hợp lệ.",
    });
    assert.deepEqual(parseProfileFieldError("unknown_field: lý do"), {
      field: null,
      reason: "unknown_field: lý do",
    });
    assert.equal(
      extractSafeProfileFieldError("knowledge[0].answer: rpc error: desc = internal"),
      null
    );
    assert.equal(extractSafeProfileFieldError("display_name: ok\ninjected"), null);
    assert.equal(extractSafeProfileFieldError("pq: duplicate key"), null);
  });
});

describe("validateProfileFormClient & validateWorkHoursClient", () => {
  it("accepts a valid profile within all rune and item limits", () => {
    const form = profileToFormState({
      ...createDefaultAssistantProfile("shop-1"),
      display_name: "Trợ lý Bạch Đằng",
      greeting: "Chào bạn, cửa hàng sẵn sàng hỗ trợ chọn sản phẩm.",
      tone: "friendly",
      starter_prompts: ["Bảng size áo", "Chính sách đổi trả"],
      handoff_preset_topics: ["returns_refunds", "urgent_delivery"],
      handoff_custom_topics: ["Xuất hóa đơn VAT"],
      knowledge: [
        {
          id: "k-1",
          category: "shipping",
          question: "Giao hàng nội thành mất bao lâu?",
          answer: "Nội thành giao trong 1 đến 2 ngày làm việc.",
          enabled: true,
        },
      ],
    });
    assert.deepEqual(validateProfileFormClient(form), {});
  });

  it("reports exact field errors when limits or required fields are violated", () => {
    const form = profileToFormState(createDefaultAssistantProfile("shop-1"));
    form.display_name = "a".repeat(ASSISTANT_PROFILE_LIMITS.displayNameMax + 1);
    form.greeting = "b".repeat(ASSISTANT_PROFILE_LIMITS.greetingMax + 1);
    form.starter_prompts = ["", "c".repeat(ASSISTANT_PROFILE_LIMITS.starterPromptMaxRunes + 1)];
    form.handoff_custom_topics = [
      "d".repeat(ASSISTANT_PROFILE_LIMITS.handoffCustomTopicMaxRunes + 1),
    ];
    form.knowledge = [
      {
        id: "",
        localKey: "faq-1",
        category: "size",
        question: "",
        answer: "e".repeat(ASSISTANT_PROFILE_LIMITS.knowledgeAnswerMaxRunes + 1),
        enabled: true,
      },
    ];

    const errs = validateProfileFormClient(form);
    assert.ok(errs.display_name);
    assert.ok(errs.greeting);
    assert.ok(errs["starter_prompts[0]"]);
    assert.ok(errs["starter_prompts[1]"]);
    assert.ok(errs["handoff_custom_topics[0]"]);
    assert.ok(errs["knowledge[0].question"]);
    assert.ok(errs["knowledge[0].answer"]);
  });

  it("enforces max 30 knowledge items, max 4 starter prompts, max 5 custom topics", () => {
    const form = profileToFormState(createDefaultAssistantProfile("shop-1"));
    form.starter_prompts = ["1", "2", "3", "4", "5"];
    form.handoff_custom_topics = ["1", "2", "3", "4", "5", "6"];
    form.knowledge = Array.from({ length: 31 }, (_, i) => ({
      id: "",
      localKey: `k-${i}`,
      category: "other",
      question: `Q${i}`,
      answer: `A${i}`,
      enabled: true,
    }));

    const errs = validateProfileFormClient(form);
    assert.ok(errs.starter_prompts);
    assert.ok(errs.handoff_custom_topics);
    assert.ok(errs.knowledge);
  });

  it("validates work hours bounds and required offline message when offline_enabled is true", () => {
    assert.deepEqual(validateWorkHoursClient(createDefaultWorkHours()), {});
    assert.equal(isAllDayWorkHours({ work_start_hour: 0, work_end_hour: 0 }), true);
    assert.equal(isAllDayWorkHours({ work_start_hour: 9, work_end_hour: 9 }), true);
    assert.equal(isAllDayWorkHours({ work_start_hour: 8, work_end_hour: 22 }), false);

    const missingMsg = validateWorkHoursClient({
      offline_enabled: true,
      offline_message: "   ",
      work_start_hour: 8,
      work_end_hour: 17,
      timezone: WORK_HOURS_TIMEZONE,
    });
    assert.ok(missingMsg.offline_message);

    const badHour = validateWorkHoursClient({
      offline_enabled: false,
      offline_message: "",
      work_start_hour: 24,
      work_end_hour: 17,
      timezone: WORK_HOURS_TIMEZONE,
    });
    assert.ok(badHour.work_hours);
  });
});

describe("profile conversion between REST and form state", () => {
  it("round-trips server profile <-> form state, trims values, preserves ids, and strips read-only fields", () => {
    const serverResponse = {
      profile: {
        shop_id: "shop-abc",
        enabled: true,
        display_name: "  Trợ lý Gốm Sứ  ",
        greeting: "  Xin chào quý khách  ",
        tone: "ASSISTANT_TONE_FRIENDLY",
        starter_prompts: ["  Xem bộ ấm trà  "],
        handoff_preset_topics: ["urgent_delivery", "returns_refunds", "unknown_ignored"],
        handoff_custom_topics: ["  Đặt khắc logo  "],
        knowledge: [
          {
            id: "uuid-1",
            category: "returns",
            question: "  Vỡ khi vận chuyển xử lý thế nào?  ",
            answer: "  Cửa hàng đổi mới miễn phí trong 7 ngày.  ",
            enabled: true,
          },
        ],
        knowledge_disabled_by_admin: true,
        updated_at: "2026-12-12T10:00:00Z",
      },
    };

    const profile = normalizeAssistantProfile(serverResponse);
    assert.equal(profile.shop_id, "shop-abc");
    assert.equal(profile.tone, "friendly");
    assert.equal(profile.knowledge_disabled_by_admin, true);
    assert.deepEqual(profile.handoff_preset_topics, ["returns_refunds", "urgent_delivery"]);

    const form = profileToFormState(profile);
    assert.equal(isProfileFormDirty(form, profile), false);

    // Changing only `enabled` does not mark the form dirty because website toggle saves immediately
    assert.equal(isProfileFormDirty({ ...form, enabled: false }, profile), false);

    // Adding a new FAQ marks form dirty and serializes id="" while keeping existing uuid-1
    const edited = {
      ...form,
      knowledge: [
        ...form.knowledge,
        {
          id: "",
          localKey: "faq-new-1",
          category: "shipping",
          question: "  Có giao hỏa tốc không?  ",
          answer: "  Có hỗ trợ nội thành Hà Nội.  ",
          enabled: false,
        },
      ],
    };
    assert.equal(isProfileFormDirty(edited, profile), true);

    const payload = formStateToProfilePayload(edited);
    assert.equal("shop_id" in payload, false);
    assert.equal("knowledge_disabled_by_admin" in payload, false);
    assert.equal("updated_at" in payload, false);
    assert.deepEqual(payload.knowledge, [
      {
        id: "uuid-1",
        category: "returns",
        question: "Vỡ khi vận chuyển xử lý thế nào?",
        answer: "Cửa hàng đổi mới miễn phí trong 7 ngày.",
        enabled: true,
      },
      {
        id: "",
        category: "shipping",
        question: "Có giao hỏa tốc không?",
        answer: "Có hỗ trợ nội thành Hà Nội.",
        enabled: false,
      },
    ]);
  });

  it("validateAssistantProfileInput strictly accepts only 'formal' or 'friendly' tone", () => {
    const base = {
      enabled: true,
      display_name: "Trợ lý",
      greeting: "Chào bạn",
      tone: "casual",
      starter_prompts: [],
      handoff_preset_topics: [],
      handoff_custom_topics: [],
      knowledge: [],
    };
    const bad = validateAssistantProfileInput(base);
    assert.equal(bad.ok, false);
    if (!bad.ok) assert.equal(bad.field, "tone");

    const ok = validateAssistantProfileInput({ ...base, tone: "formal" });
    assert.equal(ok.ok, true);
  });
});

describe("mergeWorkHoursIntoAutoReplyConfig & validateWorkHoursInput", () => {
  it("preserves greeting, enabled, keyword_rules, quick_replies, and cooldown_minutes", () => {
    const existing = {
      shop_id: "shop-1",
      enabled: true,
      greeting_message: "Chào bạn, cửa hàng đã nhận tin nhắn.",
      cooldown_minutes: 30,
      keyword_rules: [{ keywords: ["size", "cỡ"], reply: "Xem bảng size ở trang sản phẩm." }],
      quick_replies: [{ id: "qr-1", title: "Cảm ơn", text: "Cảm ơn bạn đã đặt hàng." }],
      offline_enabled: false,
      offline_message: "",
      work_start_hour: 0,
      work_end_hour: 0,
      timezone: "Asia/Ho_Chi_Minh",
      updated_at: "2026-12-10T00:00:00Z",
    };

    const validated = validateWorkHoursInput({
      offline_enabled: true,
      offline_message: "Cửa hàng sẽ phản hồi vào 08:00 ngày mai.",
      work_start_hour: 8,
      work_end_hour: 18,
      timezone: "Asia/Ho_Chi_Minh",
    });
    assert.equal(validated.ok, true);
    if (!validated.ok) return;

    const merged = mergeWorkHoursIntoAutoReplyConfig(existing, validated.value);
    assert.equal(merged.enabled, true);
    assert.equal(merged.greeting_message, existing.greeting_message);
    assert.equal(merged.cooldown_minutes, 30);
    assert.deepEqual(merged.keyword_rules, existing.keyword_rules);
    assert.deepEqual(merged.quick_replies, existing.quick_replies);
    assert.equal(merged.offline_enabled, true);
    assert.equal(merged.offline_message, "Cửa hàng sẽ phản hồi vào 08:00 ngày mai.");
    assert.equal(merged.work_start_hour, 8);
    assert.equal(merged.work_end_hour, 18);
    assert.equal(merged.timezone, "Asia/Ho_Chi_Minh");
    assert.equal("shop_id" in merged, false);
  });
});

describe("getHandoffTicketStatusLabel & getHandoffTicketStatusMeta", () => {
  it("maps every contract ticket status to the exact Vietnamese label and badge tone", () => {
    assert.deepEqual(getHandoffTicketStatusMeta("open"), {
      label: "Chờ cửa hàng trả lời",
      tone: "warning",
    });
    assert.deepEqual(getHandoffTicketStatusMeta("connected"), {
      label: "Chờ cửa hàng trả lời",
      tone: "warning",
    });
    assert.deepEqual(getHandoffTicketStatusMeta("queued_offline"), {
      label: "Chờ ngoài giờ",
      tone: "info",
    });
    assert.deepEqual(getHandoffTicketStatusMeta("in_progress"), {
      label: "Đang xử lý",
      tone: "attention",
    });
    assert.deepEqual(getHandoffTicketStatusMeta("resolved"), {
      label: "Đã xong",
      tone: "success",
    });
    assert.deepEqual(getHandoffTicketStatusMeta("closed"), {
      label: "Đã đóng",
      tone: "neutral",
    });
    assert.equal(getHandoffTicketStatusLabel("RESOLVED"), "Đã xong");
  });
});

describe("normalizeSellerAssistantReport (new intent, low_stock, compare fields)", () => {
  it("parses low_stock, compare metrics, other_shop intent, and survives double-normalization", () => {
    const compareUpstream = {
      period: "7d",
      intent: "compare",
      answer: "Doanh thu tuần này tăng 500.000₫ so với tuần trước.",
      metrics: {
        total_orders: 12,
        completed_orders: 10,
        cancelled_orders: 1,
        cancel_rate_pct: 8.3,
        gross_revenue_vnd: 2500000,
      },
      previous_metrics: {
        total_orders: 9,
        completed_orders: 8,
        cancelled_orders: 1,
        cancel_rate_pct: 11.1,
        gross_revenue_vnd: 2000000,
      },
      previous_period_label: "7 ngày trước đó",
    };

    const first = normalizeSellerAssistantReport(compareUpstream, {
      period: "7d",
      question: "So sánh tuần này với tuần trước",
    });
    assert.equal(first.intent, "compare");
    assert.equal(first.current_metrics?.gross_revenue_vnd, 2500000);
    assert.equal(first.previous_metrics?.gross_revenue_vnd, 2000000);
    assert.equal(first.previous_period_label, "7 ngày trước đó");

    const second = normalizeSellerAssistantReport(first, {
      period: "7d",
      question: "So sánh tuần này với tuần trước",
    });
    assert.deepEqual(second.current_metrics, first.current_metrics);
    assert.deepEqual(second.previous_metrics, first.previous_metrics);
    assert.equal(second.intent, "compare");

    const lowStock = normalizeSellerAssistantReport({
      period: "30d",
      intent: "low_stock",
      answer: "Có 1 SKU sắp hết hàng.",
      low_stock: [
        {
          product_id: "prod-1",
          product_name: "Áo thun Cotton",
          variant_label: "Trắng / Size M",
          available: 3,
        },
      ],
    });
    assert.equal(lowStock.intent, "low_stock");
    assert.deepEqual(lowStock.low_stock, [
      {
        product_id: "prod-1",
        product_name: "Áo thun Cotton",
        variant_label: "Trắng / Size M",
        available: 3,
      },
    ]);
  });

  it("keeps the refusal of a question the numbers cannot answer, so no 0₫ figures are shown", () => {
    for (const intent of ["unsupported", "other_shop"]) {
      const report = normalizeSellerAssistantReport({
        intent,
        answer: "Báo cáo AI chưa có số liệu để trả lời câu hỏi này.",
        metrics: { total_orders: 0, gross_revenue_vnd: 0 },
      });
      assert.equal(report.intent, intent);
      assert.equal(isRefusedReport(report.intent), true);
    }
    for (const intent of ["free", "compare", "low_stock", "top_products", "revenue_cancel", ""]) {
      assert.equal(isRefusedReport(intent), false);
    }
  });
});

describe("resolveAssistantProfileSaveError (K4 503 MODERATION_UNAVAILABLE)", () => {
  it("surfaces exact MODERATION_UNAVAILABLE message instead of generic fallback while leaving draft form intact", () => {
    const errFromBff = new ApiError(
      503,
      "MODERATION_UNAVAILABLE",
      "Chưa kiểm tra được nội dung. Vui lòng thử lại sau."
    );
    assert.equal(
      getErrorMessage(errFromBff, "Không thể lưu cài đặt Trợ lý AI. Vui lòng thử lại."),
      MODERATION_UNAVAILABLE_MESSAGE
    );
    assert.deepEqual(resolveAssistantProfileSaveError(errFromBff), {
      field: null,
      fieldReason: "",
      formError: "Chưa kiểm tra được nội dung. Vui lòng thử lại sau.",
    });

    // Even if an ApiError carries code MODERATION_UNAVAILABLE with an unexpected message,
    // resolveAssistantProfileSaveError still returns the exact fixed Vietnamese message.
    const errRaw = new ApiError(503, "MODERATION_UNAVAILABLE", "MODERATION_UNAVAILABLE: upstream");
    assert.deepEqual(resolveAssistantProfileSaveError(errRaw), {
      field: null,
      fieldReason: "",
      formError: "Chưa kiểm tra được nội dung. Vui lòng thử lại sau.",
    });

    // 400 field error still maps to field highlighting.
    const fieldErr = new ApiError(
      400,
      "INVALID_ARGUMENT",
      "greeting: Nội dung chứa từ khóa bị cấm: hàng nhái."
    );
    assert.deepEqual(resolveAssistantProfileSaveError(fieldErr), {
      field: "greeting",
      fieldReason: "Nội dung chứa từ khóa bị cấm: hàng nhái.",
      formError: "",
    });
  });
});

describe("safety & UI hygiene checks on seller assistant components", () => {
  it("uses renderAssistantMarkdown without dangerouslySetInnerHTML and avoids window.confirm", () => {
    const reportsSrc = readFileSync(resolve(DIR, "AssistantReportsPanel.tsx"), "utf8");
    const clientSrc = readFileSync(resolve(DIR, "SellerAssistantClient.tsx"), "utf8");
    const settingsSrc = readFileSync(resolve(DIR, "AssistantSettingsTab.tsx"), "utf8");

    assert.equal(reportsSrc.includes("dangerouslySetInnerHTML"), false);
    assert.ok(reportsSrc.includes("renderAssistantMarkdown"));
    assert.equal(clientSrc.includes("window.confirm"), false);
    assert.equal(settingsSrc.includes("window.confirm"), false);
    assert.ok(settingsSrc.includes('mode="preview"'));
  });
});
