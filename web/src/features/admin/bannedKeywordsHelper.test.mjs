// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/admin/bannedKeywordsHelper.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ALLOWED_BANNED_KEYWORD_CATEGORIES,
  BANNED_KEYWORD_CATEGORIES,
  formatBannedKeywordCategoryLabel,
} from "./bannedKeywordsHelper.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const WEB_SRC = resolve(__dirname, "../..");

test("formatBannedKeywordCategoryLabel maps all seeded & UI enums to Vietnamese and unknown to Khác (qa-ops-08)", () => {
  const seededCodes = [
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
  assert.ok(BANNED_KEYWORD_CATEGORIES.length >= 10);
});

test("AdminBannedKeywordsTab and BFF routes use shared Vietnamese category helper (qa-ops-08)", () => {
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
  assert.ok(listRouteSrc.includes("ALLOWED_BANNED_KEYWORD_CATEGORIES"));
  assert.ok(itemRouteSrc.includes("ALLOWED_BANNED_KEYWORD_CATEGORIES"));
});
