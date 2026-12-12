// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/seller/site/sectionEditorFields.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { ALLOWED_SITE_SECTION_TYPES } from "../../../lib/site/types.ts";
import { ALLOWED_V2_SECTION_TYPES } from "../../site/templateTypes.ts";
import {
  SECTION_EDITOR_FIELDS,
  getSectionEditorFields,
  hasVisibleLayoutSettings,
} from "./sectionEditorFields.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));

test("U4: every section type in ALLOWED_SITE_SECTION_TYPES and ALLOWED_V2_SECTION_TYPES has a field config", () => {
  for (const type of ALLOWED_SITE_SECTION_TYPES) {
    const cfg = getSectionEditorFields(type);
    assert.ok(cfg, `missing SECTION_EDITOR_FIELDS entry for ${type}`);
    assert.ok(cfg.rendererRefs.length > 0, `missing rendererRefs citation for ${type}`);
  }
  for (const type of ALLOWED_V2_SECTION_TYPES) {
    const cfg = SECTION_EDITOR_FIELDS[type];
    assert.ok(cfg, `missing SECTION_EDITOR_FIELDS entry for v2 type ${type}`);
    assert.equal(hasVisibleLayoutSettings(cfg), true);
  }
});

test("U4: hero hides columns, maxItems, padding, align, and unused eyebrow prop", () => {
  const hero = getSectionEditorFields("hero");
  assert.equal(hero.columns, false);
  assert.equal(hero.maxItems, false);
  assert.equal(hero.padding, false);
  assert.equal(hero.align, false);
  assert.equal(hero.variant, true);
  assert.equal(hero.surface, true);
  assert.equal(hero.blocks, true);
  assert.ok(hero.hiddenProps?.includes("eyebrow"));
});

test("U4: featured_products, collection, and sku_matrix expose maxItems/columns strictly matching SiteRenderer", () => {
  const fp = getSectionEditorFields("featured_products");
  assert.equal(fp.maxItems, true);
  assert.equal(fp.columns, true);
  assert.equal(fp.align, true);

  const col = getSectionEditorFields("collection");
  assert.equal(col.maxItems, true);
  assert.equal(col.columns, true);
  assert.equal(col.align, false);

  const sku = getSectionEditorFields("sku_matrix");
  assert.equal(sku.maxItems, true);
  assert.equal(sku.columns, false);

  for (const noGridType of ["text", "banner", "voucher_strip", "policies"]) {
    const cfg = getSectionEditorFields(noGridType);
    assert.equal(cfg.columns, false, `${noGridType} must not show columns`);
    assert.equal(cfg.maxItems, false, `${noGridType} must not show maxItems`);
  }
  assert.equal(getSectionEditorFields("text").align, true);
  assert.equal(getSectionEditorFields("banner").align, false);
});

test("U4: SectionEditorPanel uses getSectionEditorFields and moves section.id into closed-by-default Collapsible", () => {
  const src = readFileSync(resolve(__dirname, "SectionEditorPanel.tsx"), "utf8");
  assert.ok(src.includes("getSectionEditorFields(section.type)"));
  assert.ok(src.includes("fieldCfg.columns"));
  assert.ok(src.includes("fieldCfg.maxItems"));
  assert.ok(src.includes("<Collapsible"));
  assert.ok(src.includes("defaultOpen={false}"));
  assert.ok(src.includes("Nâng cao"));
  // Raw section.id must no longer appear right next to meta.label heading
  const headerIdx = src.indexOf("{meta.label}</h3>");
  assert.ok(headerIdx > 0);
  const headerSlice = src.slice(headerIdx, headerIdx + 200);
  assert.equal(
    headerSlice.includes("{section.id}"),
    false,
    "section.id should be moved out of the panel header into the Collapsible"
  );
});
