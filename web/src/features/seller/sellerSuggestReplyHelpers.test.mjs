import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildSuggestReplyFeedbackOnSend,
  buildSuggestReplyMessages,
  formatAdoptionRatePct,
  isSuggestReplyDisabledError,
  normalizeSellerSuggestReplyResponse,
  normalizeSuggestReplyFeedbackResponse,
  normalizeSuggestReplySettings,
  normalizeSuggestReplyStats,
  parseSuggestReplyStatsDaysParam,
  resolveSuggestReplyOutcome,
  validateSuggestReplyFeedbackInput,
  validateSuggestReplySettingsInput,
} from "./sellerSuggestReplyHelpers.ts";

describe("normalizeSellerSuggestReplyResponse", () => {
  it("preserves suggestion_id, option ids, tone, and flags from new contract", () => {
    const res = normalizeSellerSuggestReplyResponse({
      suggestion_id: " 9a8b7c6d-1234-4567-89ab-cdef01234567 ",
      suggestions: [
        { id: "opt-1", text: "  Chào bạn, sản phẩm còn hàng ạ.  ", tone: "friendly" },
        { id: "opt-2", text: "Cửa hàng sẽ giao trong hôm nay.", tone: "concise" },
        { id: "opt-dup", text: "Chào bạn, sản phẩm còn hàng ạ.", tone: "friendly" },
      ],
      needs_more_info: false,
      injection_detected: false,
      ai_generated: true,
    });

    assert.equal(res.suggestion_id, "9a8b7c6d-1234-4567-89ab-cdef01234567");
    assert.deepEqual(res.suggestions, [
      { id: "opt-1", text: "Chào bạn, sản phẩm còn hàng ạ.", tone: "friendly" },
      { id: "opt-2", text: "Cửa hàng sẽ giao trong hôm nay.", tone: "concise" },
    ]);
    assert.equal(res.needs_more_info, false);
    assert.equal(res.injection_detected, false);
    assert.equal(res.ai_generated, true);
  });

  it("handles legacy string array and caps option count at 5", () => {
    const res = normalizeSellerSuggestReplyResponse({
      suggestions: ["Gợi ý 1", "Gợi ý 2", "Gợi ý 3", "Gợi ý 4", "Gợi ý 5", "Gợi ý 6"],
    });

    assert.equal(res.suggestion_id, "");
    assert.equal(res.suggestions.length, 5);
    assert.deepEqual(res.suggestions[0], { text: "Gợi ý 1" });
  });

  it("handles invalid or null payloads safely", () => {
    assert.deepEqual(normalizeSellerSuggestReplyResponse(null), {
      suggestion_id: "",
      suggestions: [],
    });
  });
});

describe("validateSuggestReplySettingsInput & normalizeSuggestReplySettings", () => {
  it("accepts strict booleans only", () => {
    assert.deepEqual(validateSuggestReplySettingsInput({ suggest_reply_enabled: true }), {
      ok: true,
      value: { suggest_reply_enabled: true },
    });
    assert.deepEqual(validateSuggestReplySettingsInput({ suggest_reply_enabled: false }), {
      ok: true,
      value: { suggest_reply_enabled: false },
    });
  });

  it("rejects missing, non-boolean, or non-object bodies", () => {
    for (const bad of [
      null,
      undefined,
      "true",
      [],
      {},
      { suggest_reply_enabled: "true" },
      { suggest_reply_enabled: 1 },
      { suggest_reply_enabled: null },
    ]) {
      const res = validateSuggestReplySettingsInput(bad);
      assert.equal(res.ok, false);
      if (!res.ok) assert.equal(res.code, "INVALID_SUGGEST_REPLY_SETTINGS");
    }
  });

  it("defaults suggest_reply_enabled to true when omitted by upstream", () => {
    assert.deepEqual(normalizeSuggestReplySettings({ shop_id: "shop-1" }), {
      shop_id: "shop-1",
      suggest_reply_enabled: true,
    });
    assert.deepEqual(
      normalizeSuggestReplySettings({
        shop_id: "shop-1",
        suggest_reply_enabled: false,
        updated_at: "2026-12-09T02:00:00Z",
      }),
      {
        shop_id: "shop-1",
        suggest_reply_enabled: false,
        updated_at: "2026-12-09T02:00:00Z",
      }
    );
  });
});

describe("validateSuggestReplyFeedbackInput & normalizeSuggestReplyFeedbackResponse", () => {
  it("validates accepted, edited, dismissed with optional selected_option_id", () => {
    const r1 = validateSuggestReplyFeedbackInput({
      suggestion_id: "550e8400-e29b-41d4-a716-446655440000",
      outcome: "accepted",
      selected_option_id: "opt-1",
    });
    assert.deepEqual(r1, {
      ok: true,
      value: {
        suggestion_id: "550e8400-e29b-41d4-a716-446655440000",
        outcome: "accepted",
        selected_option_id: "opt-1",
      },
    });

    const r2 = validateSuggestReplyFeedbackInput({
      suggestion_id: "sugg-123",
      outcome: "dismissed",
    });
    assert.deepEqual(r2, {
      ok: true,
      value: {
        suggestion_id: "sugg-123",
        outcome: "dismissed",
      },
    });
  });

  it("rejects invalid suggestion_id, unknown outcome, or invalid selected_option_id", () => {
    const missingId = validateSuggestReplyFeedbackInput({ outcome: "accepted" });
    assert.equal(missingId.ok, false);
    if (!missingId.ok) assert.equal(missingId.code, "INVALID_SUGGESTION_ID");

    const badChars = validateSuggestReplyFeedbackInput({
      suggestion_id: "../etc/passwd",
      outcome: "accepted",
    });
    assert.equal(badChars.ok, false);
    if (!badChars.ok) assert.equal(badChars.code, "INVALID_SUGGESTION_ID");

    const badOutcome = validateSuggestReplyFeedbackInput({
      suggestion_id: "sugg-1",
      outcome: "clicked",
    });
    assert.equal(badOutcome.ok, false);
    if (!badOutcome.ok) assert.equal(badOutcome.code, "INVALID_FEEDBACK_OUTCOME");

    const badOption = validateSuggestReplyFeedbackInput({
      suggestion_id: "sugg-1",
      outcome: "edited",
      selected_option_id: 123,
    });
    assert.equal(badOption.ok, false);
    if (!badOption.ok) assert.equal(badOption.code, "INVALID_OPTION_ID");
  });

  it("normalizes feedback response including already_recorded flag", () => {
    assert.deepEqual(
      normalizeSuggestReplyFeedbackResponse(
        {
          ok: true,
          suggestion_id: "sugg-1",
          outcome: "accepted",
          already_recorded: true,
        },
        { suggestion_id: "sugg-1", outcome: "edited" }
      ),
      {
        ok: true,
        suggestion_id: "sugg-1",
        outcome: "accepted",
        already_recorded: true,
      }
    );
  });
});

describe("parseSuggestReplyStatsDaysParam & normalizeSuggestReplyStats", () => {
  it("accepts omitted, 0, 30, and 365", () => {
    assert.deepEqual(parseSuggestReplyStatsDaysParam(null), { ok: true, days: undefined });
    assert.deepEqual(parseSuggestReplyStatsDaysParam(""), { ok: true, days: undefined });
    assert.deepEqual(parseSuggestReplyStatsDaysParam("0"), { ok: true, days: 0 });
    assert.deepEqual(parseSuggestReplyStatsDaysParam("30"), { ok: true, days: 30 });
    assert.deepEqual(parseSuggestReplyStatsDaysParam("365"), { ok: true, days: 365 });
  });

  it("rejects out-of-range or non-integer days", () => {
    for (const bad of ["-1", "366", "1.5", "abc", "30d", "NaN"]) {
      const res = parseSuggestReplyStatsDaysParam(bad);
      assert.equal(res.ok, false);
      if (!res.ok) assert.equal(res.code, "INVALID_STATS_DAYS");
    }
  });

  it("normalizes stats counts and clamps adoption_rate_pct", () => {
    assert.deepEqual(
      normalizeSuggestReplyStats({
        shop_id: "shop-9",
        total_suggestions: 40,
        accepted_count: 15,
        edited_count: 10,
        dismissed_count: 15,
        adoption_rate_pct: 62.5,
      }),
      {
        shop_id: "shop-9",
        total_suggestions: 40,
        accepted_count: 15,
        edited_count: 10,
        dismissed_count: 15,
        adoption_rate_pct: 62.5,
      }
    );

    const clamped = normalizeSuggestReplyStats({
      total_suggestions: -3,
      adoption_rate_pct: 150,
    });
    assert.equal(clamped.total_suggestions, 0);
    assert.equal(clamped.adoption_rate_pct, 100);
  });
});

describe("resolveSuggestReplyOutcome & buildSuggestReplyFeedbackOnSend", () => {
  it("returns accepted when sent message matches picked suggestion verbatim (trimmed)", () => {
    assert.equal(
      resolveSuggestReplyOutcome(
        "Chào bạn, đơn hàng sẽ giao hôm nay.",
        "  Chào bạn, đơn hàng sẽ giao hôm nay.  "
      ),
      "accepted"
    );
  });

  it("returns edited when seller modifies picked suggestion before sending", () => {
    assert.equal(
      resolveSuggestReplyOutcome(
        "Chào bạn, đơn hàng sẽ giao hôm nay.",
        "Chào bạn, đơn hàng sẽ giao trong chiều nay nhé."
      ),
      "edited"
    );
  });

  it("returns null when sent text or picked text is empty", () => {
    assert.equal(resolveSuggestReplyOutcome("Gợi ý", "   "), null);
    assert.equal(resolveSuggestReplyOutcome("", "Xin chào"), null);
  });

  it("builds feedback payload with selected_option_id on send and returns null when no AI suggestion picked", () => {
    assert.equal(buildSuggestReplyFeedbackOnSend(null, "Tin nhắn tự gõ"), null);

    assert.deepEqual(
      buildSuggestReplyFeedbackOnSend(
        { suggestionId: "sugg-1", optionId: "opt-2", text: "Sản phẩm còn đủ size M và L." },
        "Sản phẩm còn đủ size M và L."
      ),
      {
        suggestion_id: "sugg-1",
        outcome: "accepted",
        selected_option_id: "opt-2",
      }
    );

    assert.deepEqual(
      buildSuggestReplyFeedbackOnSend(
        { suggestionId: "sugg-1", text: "Sản phẩm còn đủ size M và L." },
        "Sản phẩm hiện chỉ còn size L bạn nhé."
      ),
      {
        suggestion_id: "sugg-1",
        outcome: "edited",
      }
    );
  });
});

describe("buildSuggestReplyMessages", () => {
  it("does not pass NexusMart support's words off as the customer's", () => {
    const said = (sender_role, body) => ({ id: body, sender_id: "u", sender_role, body });
    const isSeller = (m) => m.sender_role === "seller";
    assert.deepEqual(
      buildSuggestReplyMessages(
        [
          said("buyer", "Đơn của mình tới đâu rồi?"),
          said("support", "Nhân viên hỗ trợ đang kiểm tra."),
          said("seller", "Shop đã gửi hàng ạ."),
        ],
        isSeller
      ),
      [
        { role: "user", content: "Đơn của mình tới đâu rồi?" },
        { role: "assistant", content: "Nhân viên hỗ trợ đang kiểm tra." },
        { role: "assistant", content: "Shop đã gửi hàng ạ." },
      ]
    );
  });

  it("sends the 8 newest messages only", () => {
    const many = Array.from({ length: 10 }, (_, i) => ({ sender_role: "buyer", body: `${i}` }));
    const sent = buildSuggestReplyMessages(many, () => false);
    assert.deepEqual([sent.length, sent[0].content, sent[7].content], [8, "2", "9"]);
  });
});

describe("isSuggestReplyDisabledError & formatAdoptionRatePct", () => {
  it("detects 409 or FAILED_PRECONDITION errors only", () => {
    assert.equal(isSuggestReplyDisabledError({ status: 409, code: "FAILED_PRECONDITION" }), true);
    assert.equal(isSuggestReplyDisabledError({ status: 409, code: "CONFLICT" }), true);
    assert.equal(isSuggestReplyDisabledError({ status: 400, code: "FAILED_PRECONDITION" }), true);
    assert.equal(isSuggestReplyDisabledError({ status: 429, code: "RATE_LIMITED" }), false);
    assert.equal(isSuggestReplyDisabledError({ status: 503, code: "UNAVAILABLE" }), false);
    assert.equal(isSuggestReplyDisabledError(null), false);
  });

  it("formats adoption percentage cleanly for Vietnamese UI", () => {
    assert.equal(formatAdoptionRatePct(0), "0%");
    assert.equal(formatAdoptionRatePct(62.5), "62,5%");
    assert.equal(formatAdoptionRatePct(100), "100%");
  });
});
