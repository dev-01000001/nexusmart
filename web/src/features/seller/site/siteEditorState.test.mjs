// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/seller/site/siteEditorState.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { endsWithSentencePunctuation } from "../sellerHelpers.ts";
import { createDefaultTemplateConfig } from "./siteEditorUtils.ts";
import {
  buildSaveDraftRequestBody,
  createDraftSnapshot,
  hasUnsavedEditorEdits,
  isDraftDirty,
  resolveDefaultPreviewDevice,
  resolveNavigationInterceptTarget,
  resolveTabQuery,
  shouldInterceptNavigationClick,
} from "./siteEditorState.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));

// --- B2: Derived dirty state ---

test("B2: isDraftDirty returns true when no saved snapshot exists (new site)", () => {
  const cfg = createDefaultTemplateConfig("Xưởng Gốm Bát Tràng");
  assert.equal(isDraftDirty(null, { subdomain: "gom-bat-trang", config: cfg }), true);
});

test("R1: hasUnsavedEditorEdits does not block new site with no edits, blocks once a field is edited", () => {
  const initialCfg = createDefaultTemplateConfig("Xưởng Gốm Mới", "Gốm sứ thủ công");
  const initialSnapshot = createDraftSnapshot("gom-moi", initialCfg);

  // New shop (savedSnapshot === null), untouched -> should NOT block navigation or beforeunload
  assert.equal(
    hasUnsavedEditorEdits(null, initialSnapshot, { subdomain: "gom-moi", config: initialCfg }),
    false
  );

  // New shop edits accent color -> SHOULD block
  const editedCfg = {
    ...initialCfg,
    theme: { ...initialCfg.theme, accent_color: "#1E5C45" },
  };
  assert.equal(
    hasUnsavedEditorEdits(null, initialSnapshot, { subdomain: "gom-moi", config: editedCfg }),
    true
  );

  // Reverting back to initial snapshot -> does NOT block
  assert.equal(
    hasUnsavedEditorEdits(null, initialSnapshot, {
      subdomain: "gom-moi",
      config: {
        ...editedCfg,
        theme: { ...editedCfg.theme, accent_color: initialCfg.theme.accent_color },
      },
    }),
    false
  );

  // Existing site (savedSnapshot !== null) compares against savedSnapshot
  const savedSnapshot = createDraftSnapshot("gom-moi", editedCfg);
  assert.equal(
    hasUnsavedEditorEdits(savedSnapshot, initialSnapshot, {
      subdomain: "gom-moi",
      config: editedCfg,
    }),
    false
  );
  assert.equal(
    hasUnsavedEditorEdits(savedSnapshot, initialSnapshot, {
      subdomain: "gom-moi",
      config: initialCfg,
    }),
    true
  );
});

test("B2: isDraftDirty returns false when identical, true on single-field change, false when reverted", () => {
  const baseCfg = createDefaultTemplateConfig("Xưởng Gốm Bát Tràng", "Gốm thủ công truyền thống");
  const saved = createDraftSnapshot("gom-bat-trang", baseCfg);

  assert.equal(isDraftDirty(saved, { subdomain: "gom-bat-trang", config: baseCfg }), false);

  // Change accent color -> dirty
  const editedColor = {
    ...baseCfg,
    theme: { ...baseCfg.theme, accent_color: "#1E5C45" },
  };
  assert.equal(isDraftDirty(saved, { subdomain: "gom-bat-trang", config: editedColor }), true);

  // Revert accent color back -> clean again
  const revertedColor = {
    ...editedColor,
    theme: { ...editedColor.theme, accent_color: baseCfg.theme.accent_color },
  };
  assert.equal(isDraftDirty(saved, { subdomain: "gom-bat-trang", config: revertedColor }), false);

  // Change subdomain -> dirty; revert with extra whitespace/case -> clean
  assert.equal(isDraftDirty(saved, { subdomain: "gom-moi", config: baseCfg }), true);
  assert.equal(isDraftDirty(saved, { subdomain: "  Gom-Bat-Trang ", config: baseCfg }), false);
});

test("B2: isDraftDirty treats absent fields, undefined, empty arrays, and empty objects as equal", () => {
  const baseCfg = createDefaultTemplateConfig("Xưởng Gốm Bát Tràng");
  delete baseCfg.navigation;
  delete baseCfg.seo;
  const saved = createDraftSnapshot("gom-bat-trang", baseCfg);

  // Clicking "Dùng lại menu mặc định" on an already empty/default menu sets header = []
  const withEmptyNav = {
    ...baseCfg,
    navigation: { header: [], footer_columns: [] },
  };
  assert.equal(isDraftDirty(saved, { subdomain: "gom-bat-trang", config: withEmptyNav }), false);

  // Navigation with only header: [] and omitted footer_columns
  const withPartialEmptyNav = {
    ...baseCfg,
    navigation: { header: [] },
  };
  assert.equal(
    isDraftDirty(saved, { subdomain: "gom-bat-trang", config: withPartialEmptyNav }),
    false
  );

  // Empty SEO object vs absent SEO
  const withEmptySeo = {
    ...baseCfg,
    seo: { meta_title: "", meta_description: "   ", og_image_url: "" },
  };
  assert.equal(isDraftDirty(saved, { subdomain: "gom-bat-trang", config: withEmptySeo }), false);

  // Empty blocks array & empty settings object on section vs absent fields
  const withEmptySectionMeta = {
    ...baseCfg,
    sections: baseCfg.sections.map((sec, idx) =>
      idx === 0 ? { ...sec, blocks: [], settings: {} } : sec
    ),
  };
  assert.equal(
    isDraftDirty(saved, { subdomain: "gom-bat-trang", config: withEmptySectionMeta }),
    false
  );

  // Saved has empty header + footer column; current omits header while keeping footer column
  const savedWithFooter = createDraftSnapshot("gom-bat-trang", {
    ...baseCfg,
    navigation: {
      header: [],
      footer_columns: [
        {
          title: "Thông tin",
          links: [{ id: "ft-1", label: "Chính sách", kind: "builtin", target: "/policies" }],
        },
      ],
    },
  });
  const currentWithSameFooter = {
    ...baseCfg,
    navigation: {
      header: [],
      footer_columns: [
        {
          title: "Thông tin",
          links: [{ id: "ft-1", label: "Chính sách", kind: "builtin", target: "/policies" }],
        },
      ],
    },
  };
  assert.equal(
    isDraftDirty(savedWithFooter, { subdomain: "gom-bat-trang", config: currentWithSameFooter }),
    false
  );
});

// --- B2: In-page navigation interception ---

test("B2: shouldInterceptNavigationClick intercepts only plain left-click same-origin links to another page when dirty", () => {
  const base = {
    dirty: true,
    href: "/seller/products",
    currentOrigin: "http://nexusmart.localhost:3300",
    currentHref: "http://nexusmart.localhost:3300/seller/site",
    target: null,
    download: false,
    button: 0,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    defaultPrevented: false,
  };

  // Should intercept: dirty + same origin + different path + plain left click
  assert.equal(shouldInterceptNavigationClick(base), true);
  assert.equal(resolveNavigationInterceptTarget(base), "/seller/products");

  // Should intercept: absolute same-origin URL with query string
  assert.equal(
    resolveNavigationInterceptTarget({
      ...base,
      href: "http://nexusmart.localhost:3300/seller/orders?status=PENDING",
    }),
    "/seller/orders?status=PENDING"
  );

  // Should intercept: draft preview page
  assert.equal(
    resolveNavigationInterceptTarget({ ...base, href: "/seller/site/preview" }),
    "/seller/site/preview"
  );

  // Should NOT intercept when not dirty
  assert.equal(shouldInterceptNavigationClick({ ...base, dirty: false }), false);

  // Should NOT intercept same page, same pathname with different query (R2), or in-page hash jump
  assert.equal(shouldInterceptNavigationClick({ ...base, href: "/seller/site" }), false);
  assert.equal(
    shouldInterceptNavigationClick({
      ...base,
      currentHref: "http://nexusmart.localhost:3300/seller/site?tab=customize",
      href: "/seller/site?tab=seo",
    }),
    false
  );
  assert.equal(
    shouldInterceptNavigationClick({ ...base, href: "/seller/site?tab=navigation" }),
    false
  );
  assert.equal(shouldInterceptNavigationClick({ ...base, href: "#top" }), false);
  assert.equal(
    shouldInterceptNavigationClick({
      ...base,
      href: "http://nexusmart.localhost:3300/seller/site#section-1",
    }),
    false
  );

  // Should NOT intercept cross-origin links (e.g. "Xem website")
  assert.equal(
    shouldInterceptNavigationClick({
      ...base,
      href: "http://da-nang.nexusmart.localhost:3300/",
    }),
    false
  );

  // Should NOT intercept target="_blank"
  assert.equal(shouldInterceptNavigationClick({ ...base, target: "_blank" }), false);
  assert.equal(shouldInterceptNavigationClick({ ...base, target: "_BLANK" }), false);

  // Should NOT intercept modified clicks (Ctrl / Cmd / Shift / Alt)
  assert.equal(shouldInterceptNavigationClick({ ...base, ctrlKey: true }), false);
  assert.equal(shouldInterceptNavigationClick({ ...base, metaKey: true }), false);
  assert.equal(shouldInterceptNavigationClick({ ...base, shiftKey: true }), false);
  assert.equal(shouldInterceptNavigationClick({ ...base, altKey: true }), false);

  // Should NOT intercept non-left clicks (middle / right click)
  assert.equal(shouldInterceptNavigationClick({ ...base, button: 1 }), false);
  assert.equal(shouldInterceptNavigationClick({ ...base, button: 2 }), false);

  // Should NOT intercept download, non-http schemes, or already prevented events
  assert.equal(shouldInterceptNavigationClick({ ...base, download: true }), false);
  assert.equal(shouldInterceptNavigationClick({ ...base, href: "mailto:a@b.vn" }), false);
  assert.equal(shouldInterceptNavigationClick({ ...base, defaultPrevented: true }), false);
});

test("B2 regression: SellerSiteEditorClient derives dirty state and guards beforeunload + in-page links", () => {
  const src = readFileSync(resolve(__dirname, "SellerSiteEditorClient.tsx"), "utf8");
  assert.equal(
    src.includes("setDirty("),
    false,
    "SellerSiteEditorClient must derive dirty instead of calling setDirty manually"
  );
  assert.ok(
    src.includes("isDraftDirty("),
    "SellerSiteEditorClient must derive dirty via isDraftDirty"
  );
  assert.ok(
    src.includes('"beforeunload"'),
    "SellerSiteEditorClient must guard window beforeunload"
  );
  assert.ok(
    src.includes("resolveNavigationInterceptTarget("),
    "SellerSiteEditorClient must intercept in-page links using resolveNavigationInterceptTarget"
  );
  assert.ok(
    src.includes("Có thay đổi chưa lưu"),
    "SellerSiteEditorClient must render unsaved changes AlertDialog"
  );
});

// --- B3: Template apply undo snapshot & PUT body builder ---

test("B3: buildSaveDraftRequestBody deep-clones pre-apply unsaved edits cleanly for PUT /api/seller/site/draft", () => {
  const original = createDefaultTemplateConfig("Xưởng Dệt Đà Nẵng", "Lanh, tre và cotton tự nhiên");
  original.theme.accent_color = "#1e5c45";
  if (original.sections[0]?.type === "hero") {
    original.sections[0].props.title = "  Tiêu đề chưa lưu trước khi đổi mẫu  ";
  }

  const snapshot = createDraftSnapshot("  Da-Nang ", original);

  // Mutate original after snapshot to simulate switching template in editor
  original.theme.accent_color = "#000000";
  if (original.sections[0]?.type === "hero") {
    original.sections[0].props.title = "Bị ghi đè bởi mẫu mới";
  }

  const body = buildSaveDraftRequestBody(snapshot);
  assert.equal(body.subdomain, "da-nang");
  assert.equal(body.config.theme.accent_color, "#1E5C45");
  assert.equal(body.config.sections[0]?.type, "hero");
  if (body.config.sections[0]?.type === "hero") {
    assert.equal(body.config.sections[0].props.title, "Tiêu đề chưa lưu trước khi đổi mẫu");
  }
});

test("B3 regression: SellerSiteEditorClient captures snapshot before apply-template and offers undo toast", () => {
  const src = readFileSync(resolve(__dirname, "SellerSiteEditorClient.tsx"), "utf8");
  const applyStart = src.indexOf("const handleApplyTemplate");
  const applyEnd = src.indexOf("const refreshVersions");
  assert.ok(applyStart > 0 && applyEnd > applyStart, "locate handleApplyTemplate");
  const block = src.slice(applyStart, applyEnd);

  const snapIdx = block.indexOf("createDraftSnapshot(");
  const apiIdx = block.indexOf("/api/seller/site/apply-template");
  assert.ok(snapIdx > 0 && snapIdx < apiIdx, "must capture snapshot before calling apply-template");
  assert.ok(block.includes("Hoàn tác đổi mẫu"), "must offer 'Hoàn tác đổi mẫu' toast action");
  assert.ok(
    src.includes("buildSaveDraftRequestBody("),
    "must build PUT /api/seller/site/draft body via buildSaveDraftRequestBody"
  );
});

// --- U1: Initial tab query resolution ---

test("U1: resolveTabQuery opens customize when shop already has a site and templates when not", () => {
  assert.deepEqual(resolveTabQuery(undefined, true), {
    tab: "customize",
    customizeSection: "theme",
  });
  assert.deepEqual(resolveTabQuery("", true), {
    tab: "customize",
    customizeSection: "theme",
  });
  assert.deepEqual(resolveTabQuery(undefined, false), {
    tab: "templates",
    customizeSection: "theme",
  });
  assert.deepEqual(resolveTabQuery("templates", true), {
    tab: "templates",
    customizeSection: "theme",
  });
  assert.deepEqual(resolveTabQuery("versions", true), {
    tab: "versions",
    customizeSection: "theme",
  });
  assert.deepEqual(resolveTabQuery("json", true), {
    tab: "code",
    customizeSection: "theme",
  });
  assert.deepEqual(resolveTabQuery("code", false), {
    tab: "code",
    customizeSection: "theme",
  });
  assert.deepEqual(resolveTabQuery("sections", true), {
    tab: "customize",
    customizeSection: "sections",
  });
  assert.deepEqual(resolveTabQuery("seo", true), {
    tab: "seo",
    customizeSection: "theme",
  });
});

// --- U10: Default preview device on narrow screens ---

test("U10: resolveDefaultPreviewDevice chooses 390 below 768px and 1440 at or above 768px", () => {
  assert.equal(resolveDefaultPreviewDevice(390), "390");
  assert.equal(resolveDefaultPreviewDevice(767), "390");
  assert.equal(resolveDefaultPreviewDevice(768), "1440");
  assert.equal(resolveDefaultPreviewDevice(1440), "1440");
});

// --- J: Suspended reason punctuation ---

test("J: SellerSiteEditorClient avoids duplicate period after suspended_reason", () => {
  const src = readFileSync(resolve(__dirname, "SellerSiteEditorClient.tsx"), "utf8");
  assert.ok(
    /import\s*\{[^}]*\bendsWithSentencePunctuation\b[^}]*\}\s*from\s*["'][^"']*sellerHelpers["']/.test(
      src
    ),
    "SellerSiteEditorClient must import endsWithSentencePunctuation from sellerHelpers"
  );
  assert.ok(
    src.includes("endsWithSentencePunctuation("),
    "SellerSiteEditorClient must call endsWithSentencePunctuation when formatting suspended_reason"
  );
  assert.equal(
    src.includes("`Lý do: ${site.suspended_reason}. `"),
    false,
    "SellerSiteEditorClient must not unconditionally append a period after suspended_reason"
  );
  assert.equal(endsWithSentencePunctuation("Vi phạm chính sách."), true);
  assert.equal(endsWithSentencePunctuation("Vi phạm chính sách"), false);
});
