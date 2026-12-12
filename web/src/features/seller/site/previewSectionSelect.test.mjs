// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/seller/site/previewSectionSelect.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  previewFindSelectableId,
  previewInfoHomeArticleIds,
  previewSelectableSections,
  previewSelectionCss,
} from "./previewSectionSelect.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));

function mockCssEscape(ident) {
  return ident.replace(/[^a-zA-Z0-9_-]/g, (ch) => `\\${ch}`);
}

test("U2: previewFindSelectableId returns the closest matching ancestor section ID", () => {
  assert.equal(
    previewFindSelectableId(
      ["cta-btn", "", "dn-hero", "nm-preview-root"],
      ["dn-hero", "dn-featured"]
    ),
    "dn-hero"
  );
  assert.equal(
    previewFindSelectableId(["nested-sec", "outer-sec"], ["outer-sec", "nested-sec"]),
    "nested-sec"
  );
  assert.equal(previewFindSelectableId(["header", "nm-preview-root"], ["dn-hero"]), null);
  assert.equal(previewFindSelectableId(["dn-hero"], []), null);
  assert.equal(previewFindSelectableId(["dn-hero"], undefined), null);
});

test("U2: previewSelectionCss outputs empty string when no selection props are passed", () => {
  assert.equal(previewSelectionCss(null, undefined, mockCssEscape), "");
  assert.equal(previewSelectionCss("", [], mockCssEscape), "");
});

test("U2: previewSelectionCss escapes IDs, uses token var(--ui-ring) without hex, and styles hover + selected", () => {
  const css = previewSelectionCss("sec:1.hero", ["sec:1.hero", "sec:2"], mockCssEscape);
  assert.ok(css.includes("#sec\\:1\\.hero"));
  assert.ok(css.includes("#sec\\:2"));
  assert.ok(css.includes("cursor: pointer;"));
  assert.ok(css.includes("#sec\\:1\\.hero:hover"));
  assert.ok(css.includes("outline: 2px solid var(--ui-ring);"));
  assert.equal(/#[0-9a-f]{3,8}\b/i.test(css), false, "must not contain raw hex colors");
});

test("U2: SitePreviewFrame implements the 3 optional props contract and <style data-nm-section-select>", () => {
  const src = readFileSync(resolve(__dirname, "SitePreviewFrame.tsx"), "utf8");
  assert.ok(src.includes("selectableSectionIds?: readonly string[];"));
  assert.ok(src.includes("selectedSectionId?: string | null;"));
  assert.ok(src.includes("onSelectSection?: (sectionId: string) => void;"));
  assert.ok(src.includes("data-nm-section-select"));
  assert.ok(src.includes("iframeCss.escape("));
  assert.ok(src.includes("previewFindSelectableId("));
  assert.ok(src.includes("previewSelectionCss("));
});

test("G2: info preview includes visible home text sections before info sections in DOM order", () => {
  const homeSections = [
    { id: "hero-1", type: "hero", visible: true },
    { id: "text-story", type: "text", visible: true },
    { id: "text-hidden", type: "text", visible: false },
    { id: "featured-1", type: "featured_products", visible: true },
    { id: "text-craft", type: "text", visible: true },
  ];
  const infoSections = [
    { id: "info-policies", type: "policies", visible: true },
    { id: "info-note", type: "text", visible: true },
  ];

  const entries = previewSelectableSections("info", homeSections, infoSections);
  assert.deepEqual(entries, [
    { id: "text-story", page: "home" },
    { id: "text-craft", page: "home" },
    { id: "info-policies", page: "info" },
    { id: "info-note", page: "info" },
  ]);

  const homeArticleIds = previewInfoHomeArticleIds(entries);
  assert.deepEqual(Array.from(homeArticleIds), ["text-story", "text-craft"]);
});

test("G2: ID collision between home text section and info section prioritizes info and omits home article ID", () => {
  const homeSections = [
    { id: "text-home-only", type: "text", visible: true },
    { id: "text-1", type: "text", visible: true },
  ];
  const infoSections = [
    { id: "info-banner", type: "banner", visible: true },
    { id: "text-1", type: "text", visible: true },
  ];

  const entries = previewSelectableSections("info", homeSections, infoSections);
  assert.deepEqual(entries, [
    { id: "text-home-only", page: "home" },
    { id: "info-banner", page: "info" },
    { id: "text-1", page: "info" },
  ]);

  const colliding = entries.filter((entry) => entry.id === "text-1");
  assert.equal(colliding.length, 1);
  assert.equal(colliding[0].page, "info");

  const homeArticleIds = previewInfoHomeArticleIds(entries);
  assert.equal(homeArticleIds.has("text-home-only"), true);
  assert.equal(homeArticleIds.has("text-1"), false);
  assert.equal(homeArticleIds.has("info-banner"), false);

  // Even when the colliding info section is hidden, info still owns the ID so home article skips it.
  const entriesWithHiddenInfoCollision = previewSelectableSections("info", homeSections, [
    { id: "text-1", type: "text", visible: false },
  ]);
  assert.deepEqual(entriesWithHiddenInfoCollision, [
    { id: "text-home-only", page: "home" },
    { id: "text-1", page: "info" },
  ]);
  assert.equal(previewInfoHomeArticleIds(entriesWithHiddenInfoCollision).has("text-1"), false);
});

test("G2: home preview returns exact home sections with page home and no duplicates", () => {
  const homeSections = [
    { id: "hero-1", type: "hero", visible: true },
    { id: "text-1", type: "text", visible: true },
    { id: "text-hidden", type: "text", visible: false },
  ];

  const entries = previewSelectableSections("home", homeSections, homeSections);
  assert.deepEqual(entries, [
    { id: "hero-1", page: "home" },
    { id: "text-1", page: "home" },
    { id: "text-hidden", page: "home" },
  ]);
});

test("G2: other sub-pages (catalog, pdp, cart) do not include home text sections", () => {
  const homeSections = [{ id: "text-1", type: "text", visible: true }];
  const catalogSections = [{ id: "cat-banner", type: "banner", visible: true }];
  const cartSections = [{ id: "cart-text", type: "text", visible: true }];

  assert.deepEqual(previewSelectableSections("catalog", homeSections, catalogSections), [
    { id: "cat-banner", page: "catalog" },
  ]);
  assert.deepEqual(previewSelectableSections("pdp", homeSections, []), []);
  assert.deepEqual(previewSelectableSections("cart", homeSections, cartSections), [
    { id: "cart-text", page: "cart" },
  ]);
});

test("G2: empty or whitespace-only section IDs are skipped", () => {
  const homeSections = [
    { id: "", type: "text", visible: true },
    { id: "   ", type: "text", visible: true },
    { id: "text-ok", type: "text", visible: true },
  ];
  const infoSections = [
    { id: "", type: "policies", visible: true },
    { id: "  ", type: "banner", visible: true },
    { id: "info-ok", type: "policies", visible: true },
  ];

  const entries = previewSelectableSections("info", homeSections, infoSections);
  assert.deepEqual(entries, [
    { id: "text-ok", page: "home" },
    { id: "info-ok", page: "info" },
  ]);
  assert.deepEqual(Array.from(previewInfoHomeArticleIds(entries)), ["text-ok"]);

  assert.deepEqual(previewSelectableSections("home", homeSections, homeSections), [
    { id: "text-ok", page: "home" },
  ]);
});

test("G2: SitePreviewContent and SellerSiteEditorClient wire previewSelectableSections cleanly", () => {
  const previewContentSrc = readFileSync(resolve(__dirname, "SitePreviewContent.tsx"), "utf8");
  assert.ok(previewContentSrc.includes("previewSelectableSections("));
  assert.ok(previewContentSrc.includes("previewInfoHomeArticleIds("));
  assert.ok(previewContentSrc.includes("id={homeArticleIds.has(sec.id) ? sec.id : undefined}"));

  const editorSrc = readFileSync(resolve(__dirname, "SellerSiteEditorClient.tsx"), "utf8");
  assert.ok(editorSrc.includes("previewSelectableSections("));

  const handlerStart = editorSrc.indexOf("const handleSelectSectionFromPreview =");
  const handlerEnd = editorSrc.indexOf("const activePublishedVersionNumber =", handlerStart);
  assert.ok(handlerStart > 0 && handlerEnd > handlerStart);
  const handlerBody = editorSrc.slice(handlerStart, handlerEnd);
  assert.ok(handlerBody.includes("setSectionPageKey(target.page)"));
  assert.equal(handlerBody.includes("setPreviewPage("), false);

  assert.ok(
    editorSrc.includes("entry.id === selectedSection.id && entry.page === sectionPageKey")
  );
});
