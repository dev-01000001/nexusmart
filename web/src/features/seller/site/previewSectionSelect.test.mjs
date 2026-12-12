// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/seller/site/previewSectionSelect.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  previewDefaultDeviceForWidth,
  previewFindSelectableId,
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

test("U10: previewDefaultDeviceForWidth defaults to 390 below 768px and 1440 at >= 768px", () => {
  assert.equal(previewDefaultDeviceForWidth(390), "390");
  assert.equal(previewDefaultDeviceForWidth(767), "390");
  assert.equal(previewDefaultDeviceForWidth(768), "1440");
  assert.equal(previewDefaultDeviceForWidth(1440), "1440");

  const src = readFileSync(resolve(__dirname, "SiteDraftPreviewClient.tsx"), "utf8");
  assert.ok(src.includes("useEffect"));
  assert.ok(src.includes("window.innerWidth"));
  assert.ok(src.includes("previewDefaultDeviceForWidth"));
});
