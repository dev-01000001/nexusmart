// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/admin/bannedKeywordsHelper.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ALLOWED_BANNED_KEYWORD_CATEGORIES,
  BANNED_KEYWORD_CATEGORIES,
  DEFAULT_BANNED_KEYWORD_CATEGORY,
  formatBannedKeywordCategoryLabel,
  validateBannedKeywordCategory,
} from "./bannedKeywordsHelper.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const WEB_SRC = resolve(__dirname, "../..");

test("formatBannedKeywordCategoryLabel maps all seeded & UI enums (including GENERAL) to Vietnamese and unknown to Khác (qa-ops-08, UC-A15)", () => {
  const seededCodes = [
    "GENERAL",
    "PRIVACY_VIOLATION",
    "WILDLIFE",
    "RESTRICTED_GOODS",
    "MEDICAL_CLAIM",
    "WEAPONS",
    "COUNTERFEIT",
    "PROHIBITED",
    "OFF_PLATFORM",
    "SPAM",
    "OTHER",
  ];

  for (const code of seededCodes) {
    assert.equal(ALLOWED_BANNED_KEYWORD_CATEGORIES.has(code), true, `${code} must be allowed`);
    const label = formatBannedKeywordCategoryLabel(code);
    assert.notEqual(label, code, `${code} must not leak raw enum`);
    assert.equal(formatBannedKeywordCategoryLabel(`  ${code.toLowerCase()}  `), label);
  }

  assert.equal(DEFAULT_BANNED_KEYWORD_CATEGORY, "GENERAL");
  assert.equal(formatBannedKeywordCategoryLabel("GENERAL"), "Vi phạm chung");
  assert.equal(formatBannedKeywordCategoryLabel("PRIVACY_VIOLATION"), "Xâm phạm quyền riêng tư");
  assert.equal(formatBannedKeywordCategoryLabel("WILDLIFE"), "Động vật hoang dã");
  assert.equal(formatBannedKeywordCategoryLabel("RESTRICTED_GOODS"), "Hàng hóa hạn chế / chất cấm");
  assert.equal(
    formatBannedKeywordCategoryLabel("MEDICAL_CLAIM"),
    "Quảng cáo y tế / thuốc trái phép"
  );
  assert.equal(formatBannedKeywordCategoryLabel("WEAPONS"), "Vũ khí / vật liệu nổ");

  // Unknown or blank codes fall back to "Khác" (never raw enum)
  assert.equal(formatBannedKeywordCategoryLabel("UNKNOWN_ENUM_CODE"), "Khác");
  assert.equal(formatBannedKeywordCategoryLabel(""), "Khác");
  assert.equal(formatBannedKeywordCategoryLabel(null), "Khác");
  assert.equal(formatBannedKeywordCategoryLabel(undefined), "Khác");
  assert.ok(BANNED_KEYWORD_CATEGORIES.length >= 11);
});

test("validateBannedKeywordCategory aligns with services/product moderation.go (UC-A15)", () => {
  // Backend accepts GENERAL and defaults omitted/blank on create to GENERAL
  assert.deepEqual(validateBannedKeywordCategory("GENERAL"), { ok: true, value: "GENERAL" });
  assert.deepEqual(validateBannedKeywordCategory("  general "), { ok: true, value: "GENERAL" });
  assert.deepEqual(validateBannedKeywordCategory(""), { ok: true, value: "GENERAL" });
  assert.deepEqual(validateBannedKeywordCategory(undefined), { ok: true, value: "GENERAL" });

  // Update route passes defaultOnEmpty: "" so backend preserves existing.Category
  assert.deepEqual(validateBannedKeywordCategory("", { defaultOnEmpty: "" }), {
    ok: true,
    value: "",
  });
  assert.deepEqual(validateBannedKeywordCategory(undefined, { defaultOnEmpty: "" }), {
    ok: true,
    value: "",
  });

  // Backend has no fixed category whitelist; custom non-empty strings pass through trimmed
  assert.deepEqual(validateBannedKeywordCategory("  CUSTOM_POLICY  "), {
    ok: true,
    value: "CUSTOM_POLICY",
  });

  // Non-string, control characters, or >64 chars are rejected
  const nonString = validateBannedKeywordCategory(123);
  assert.equal(nonString.ok, false);
  if (!nonString.ok) assert.equal(nonString.code, "INVALID_CATEGORY");

  const ctrl = validateBannedKeywordCategory("GENERAL\nINJECT");
  assert.equal(ctrl.ok, false);
  if (!ctrl.ok) assert.equal(ctrl.code, "INVALID_CATEGORY");

  const tooLong = validateBannedKeywordCategory("A".repeat(65));
  assert.equal(tooLong.ok, false);
  if (!tooLong.ok) assert.equal(tooLong.code, "INVALID_CATEGORY");
});

test("AdminBannedKeywordsTab and BFF routes use shared category validator & helper (qa-ops-08, UC-A15)", () => {
  const tabSrc = readFileSync(resolve(__dirname, "AdminBannedKeywordsTab.tsx"), "utf8");
  assert.ok(tabSrc.includes("BANNED_KEYWORD_CATEGORIES"));
  assert.ok(tabSrc.includes("formatBannedKeywordCategoryLabel"));

  const listRouteSrc = readFileSync(
    resolve(WEB_SRC, "app/api/admin/banned-keywords/route.ts"),
    "utf8"
  );
  const itemRouteSrc = readFileSync(
    resolve(WEB_SRC, "app/api/admin/banned-keywords/[id]/route.ts"),
    "utf8"
  );
  assert.ok(listRouteSrc.includes("validateBannedKeywordCategory"));
  assert.ok(itemRouteSrc.includes("validateBannedKeywordCategory"));
});
