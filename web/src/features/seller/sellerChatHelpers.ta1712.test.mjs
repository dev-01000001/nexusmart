// Unit tests for U14 (quick reply per-field draft validation).
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  MAX_QUICK_REPLY_TEXT_RUNES,
  MAX_QUICK_REPLY_TITLE_RUNES,
  hasQuickReplyDraftFieldErrors,
  validateQuickReplyDraftFields,
} from "./sellerChatHelpers.ts";

describe("U14: Quick reply draft per-field validation", () => {
  test("reports error specifically on title when title is missing", () => {
    const errs = validateQuickReplyDraftFields({
      title: "   ",
      text: "Cảm ơn bạn đã liên hệ cửa hàng.",
    });
    assert.equal(hasQuickReplyDraftFieldErrors(errs), true);
    assert.ok(errs.title);
    assert.equal(errs.text, undefined);
  });

  test("reports error specifically on text when text is missing", () => {
    const errs = validateQuickReplyDraftFields({
      title: "Tư vấn kích cỡ",
      text: "   ",
    });
    assert.equal(hasQuickReplyDraftFieldErrors(errs), true);
    assert.equal(errs.title, undefined);
    assert.ok(errs.text);
  });

  test("reports both field errors when both title and text are empty", () => {
    const errs = validateQuickReplyDraftFields({ title: "", text: "" });
    assert.equal(hasQuickReplyDraftFieldErrors(errs), true);
    assert.ok(errs.title);
    assert.ok(errs.text);
  });

  test("enforces Vietnamese rune limits on title and text", () => {
    const tooLongTitle = validateQuickReplyDraftFields({
      title: "ă".repeat(MAX_QUICK_REPLY_TITLE_RUNES + 1),
      text: "Hợp lệ",
    });
    assert.ok(tooLongTitle.title);
    assert.equal(tooLongTitle.text, undefined);

    const tooLongText = validateQuickReplyDraftFields({
      title: "Giao hàng",
      text: "ê".repeat(MAX_QUICK_REPLY_TEXT_RUNES + 1),
    });
    assert.equal(tooLongText.title, undefined);
    assert.ok(tooLongText.text);
  });

  test("passes for valid Vietnamese quick reply draft", () => {
    const errs = validateQuickReplyDraftFields({
      title: "Tư vấn chọn kích cỡ",
      text: "Vui lòng cho cửa hàng biết chiều cao và cân nặng để được tư vấn phù hợp.",
    });
    assert.equal(hasQuickReplyDraftFieldErrors(errs), false);
    assert.deepEqual(errs, {});
  });
});
