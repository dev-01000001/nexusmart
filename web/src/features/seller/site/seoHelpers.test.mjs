import assert from "node:assert/strict";
import { test } from "node:test";
import { createDefaultSiteConfig } from "../../../lib/site/types.ts";
import {
  buildSeoChecklist,
  normalizeSeoSuggestions,
  parseSeoKeywords,
  readSuggestSeoInput,
  suggestSeoInputError,
} from "./seoHelpers.ts";

const page = (id, status, meta_description) => ({
  id,
  title: `Trang ${id}`,
  status,
  meta_description,
});
const product = (id, status, description, images) => ({
  id,
  name: `Áo ${id}`,
  status,
  description,
  images,
});

test("SEO checklist names what is missing and where to fix it", () => {
  const config = createDefaultSiteConfig("Xưởng Dệt");
  const checks = buildSeoChecklist({
    config: { ...config, seo: { meta_title: "Áo thun" } },
    published: false,
    pages: [page("a", "PUBLISHED", ""), page("b", "DRAFT", ""), page("c", "PUBLISHED", "Có")],
    products: [
      product("1", "APPROVED", "", ["/a.webp"]),
      product("2", "APPROVED", "Có mô tả", []),
      product("3", "HIDDEN", "", []),
      product("4", "APPROVED", "Có mô tả", ["/a.webp"]),
    ],
  });
  const failing = Object.fromEntries(checks.filter((c) => !c.ok).map((c) => [c.id, c]));
  assert.deepEqual(Object.keys(failing), [
    "published",
    "title",
    "description",
    "pages",
    "products",
  ]);
  assert.equal(failing.title.todo, "Hiện có 7 ký tự.");
  assert.match(failing.description.todo, /^Chưa viết/);
  assert.deepEqual(failing.pages.links, [{ label: "Trang a", href: "/seller/site/pages/a" }]);
  assert.match(failing.products.todo, /Còn 2 sản phẩm/);
});

test("SEO checklist is all green for a finished site and skips what the shop does not have", () => {
  const config = createDefaultSiteConfig("Xưởng Dệt");
  const checks = buildSeoChecklist({
    config: { ...config, seo: { meta_title: "x".repeat(60), meta_description: "x".repeat(70) } },
    published: true,
    pages: [],
    products: [],
  });
  assert.deepEqual(
    checks.map((c) => [c.id, c.ok]),
    [
      ["published", true],
      ["content", true],
      ["title", true],
      ["description", true],
      ["image", true],
    ]
  );
});

test("AI input: typed keywords are limited and other fields are cut to size", () => {
  assert.deepEqual(parseSeoKeywords(" áo thun, ,áo cotton;\nquà tặng "), [
    "áo thun",
    "áo cotton",
    "quà tặng",
  ]);
  const input = (extra) => readSuggestSeoInput({ shop_name: "A", ...extra });
  assert.match(suggestSeoInputError(input({ page_title: "Bảng size" })), /Chưa đủ thông tin/);
  assert.match(suggestSeoInputError(input({ keywords: [..."abcdef"] })), /tối đa 5 từ khóa/);
  assert.match(suggestSeoInputError(input({ keywords: ["ả".repeat(61)] })), /60 ký tự/);
  assert.equal(suggestSeoInputError(input({ keywords: ["ả".repeat(60)] })), null);
  assert.deepEqual(readSuggestSeoInput(null).keywords, []);
  assert.deepEqual(readSuggestSeoInput({ summary: 5, keywords: [1, "a"] }).keywords, ["a"]);

  assert.equal(readSuggestSeoInput({ summary: "x".repeat(3000) }).summary.length, 2000);
});

test("AI output: broken rows are dropped", () => {
  assert.deepEqual(normalizeSeoSuggestions(null), []);
  assert.deepEqual(
    normalizeSeoSuggestions({
      suggestions: [{ title: "Áo thun", description: "Mô tả" }, { title: "Thiếu mô tả" }, null],
    }),
    [{ title: "Áo thun", description: "Mô tả" }]
  );
});
