// Run: cd web && node --test src/lib/site/siteUi.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { PLATFORM_TEMPLATES } from "../../features/site/templateCatalog.ts";
import {
  SITE_DARK_PALETTE,
  SITE_LIGHT_PALETTE,
  SITE_UI_FONT_STACKS,
  SITE_UI_RADIUS,
  buildSiteUiVars,
  contrastRatio,
  ensureAccentContrast,
  pickPrimaryForeground,
  resolveSiteFontStack,
  resolveSiteThemeMode,
  resolveSiteUiFontStack,
  siteRadiusToCss,
} from "./theme.ts";
import { ALLOWED_SITE_FONTS, DEFAULT_SITE_THEME } from "./types.ts";

const DARK_TEMPLATE_IDS = new Set(["sport-active", "luxury-maison"]);

test("site ui font stacks map every allowed font", () => {
  for (const f of ALLOWED_SITE_FONTS) {
    assert.equal(
      resolveSiteUiFontStack(f),
      SITE_UI_FONT_STACKS[f],
      `expected resolveSiteUiFontStack(${f}) to match SITE_UI_FONT_STACKS[${f}]`
    );
  }

  assert.equal(
    resolveSiteUiFontStack("inter").startsWith("var(--font-inter)"),
    true,
    'expected resolveSiteUiFontStack("inter") to start with "var(--font-inter)"'
  );

  const fallback = SITE_UI_FONT_STACKS[DEFAULT_SITE_THEME.font_family];
  assert.equal(resolveSiteUiFontStack("comic-sans"), fallback);
  assert.equal(resolveSiteUiFontStack(undefined), fallback);
  assert.equal(resolveSiteFontStack("inter"), SITE_UI_FONT_STACKS.inter);
});

test("all 8 platform templates use fixed light/dark palettes, >= 4.5:1 primary contrast, and 0.75rem radius", () => {
  assert.ok(PLATFORM_TEMPLATES.length >= 8, "expected at least 8 platform templates");
  for (const t of PLATFORM_TEMPLATES) {
    const isDark = DARK_TEMPLATE_IDS.has(t.archetype);
    const expectedPalette = isDark ? SITE_DARK_PALETTE : SITE_LIGHT_PALETTE;
    const v = buildSiteUiVars(t.config.theme, t.archetype);

    assert.equal(resolveSiteThemeMode(t.config.theme, t.archetype), isDark ? "dark" : "light");
    assert.equal(v["--ui-background"], expectedPalette.background, `${t.id}: background`);
    assert.equal(v["--ui-card"], expectedPalette.card, `${t.id}: card`);
    assert.equal(v["--ui-popover"], expectedPalette.card, `${t.id}: popover`);
    assert.equal(v["--ui-muted"], expectedPalette.muted, `${t.id}: muted`);
    assert.equal(v["--ui-secondary"], expectedPalette.muted, `${t.id}: secondary`);
    assert.equal(v["--ui-accent"], expectedPalette.accentHover, `${t.id}: accent`);
    assert.equal(v["--ui-border"], expectedPalette.border, `${t.id}: border`);
    assert.equal(v["--ui-foreground"], expectedPalette.foreground, `${t.id}: foreground`);
    assert.equal(
      v["--ui-muted-foreground"],
      expectedPalette.mutedForeground,
      `${t.id}: muted-foreground`
    );
    assert.equal(v["--ui-input"], expectedPalette.input, `${t.id}: input`);
    assert.equal(v["--ui-radius"], "0.75rem", `${t.id}: radius must be fixed 0.75rem`);

    assert.ok(
      contrastRatio(v["--ui-primary"], v["--ui-background"]) >= 4.5,
      `${t.id}: primary (${v["--ui-primary"]}) vs background (${v["--ui-background"]}) contrast < 4.5`
    );
    assert.equal(v["--ui-brand"], v["--ui-primary"], `${t.id}: brand must equal primary`);
    assert.equal(v["--ui-ring"], v["--ui-primary"], `${t.id}: ring must equal primary`);
    assert.equal(
      v["--ui-primary-foreground"],
      pickPrimaryForeground(v["--ui-primary"]),
      `${t.id}: primary-foreground must pick higher contrast between #FFFFFF and #1F3038`
    );
    assert.equal(v["--ui-brand-foreground"], v["--ui-primary-foreground"]);
    assert.ok(
      contrastRatio(v["--ui-muted-foreground"], v["--ui-background"]) >= 4.5,
      `${t.id}: muted-foreground vs background contrast < 4.5`
    );
    assert.ok(
      contrastRatio(v["--ui-muted-foreground"], v["--ui-card"]) >= 4.5,
      `${t.id}: muted-foreground vs card contrast < 4.5`
    );
    assert.ok(
      contrastRatio(v["--ui-input"], v["--ui-background"]) >= 3,
      `${t.id}: input vs background contrast < 3`
    );
    assert.ok(
      contrastRatio(v["--ui-ring"], v["--ui-background"]) >= 4.5,
      `${t.id}: ring vs background contrast < 4.5`
    );
  }
});

test("low-contrast accents darken on light sites and lighten on dark sites to reach >= 4.5:1", () => {
  const lightYellow = buildSiteUiVars(
    { ...DEFAULT_SITE_THEME, accent_color: "#FDE047" },
    "minimal-fashion"
  );
  assert.ok(contrastRatio(lightYellow["--ui-primary"], SITE_LIGHT_PALETTE.background) >= 4.5);
  assert.notEqual(lightYellow["--ui-primary"], "#FDE047");

  const darkNavy = buildSiteUiVars(
    { ...DEFAULT_SITE_THEME, accent_color: "#1E293B" },
    "sport-active"
  );
  assert.ok(contrastRatio(darkNavy["--ui-primary"], SITE_DARK_PALETTE.background) >= 4.5);
  assert.notEqual(darkNavy["--ui-primary"], "#1E293B");

  assert.ok(contrastRatio(ensureAccentContrast("#FFFFFF", "#FFFFFF", false), "#FFFFFF") >= 4.5);
  assert.ok(contrastRatio(ensureAccentContrast("#000000", "#12161B", true), "#12161B") >= 4.5);
  assert.equal(pickPrimaryForeground("#14181C"), "#FFFFFF");
  assert.equal(pickPrimaryForeground("#D4AF37"), "#1F3038");
});

test("bg_color, surface_color, text_color, and radius in Template JSON do not alter unified display tokens", () => {
  const overridden = buildSiteUiVars(
    {
      ...DEFAULT_SITE_THEME,
      bg_color: "#000000",
      surface_color: "#FF00FF",
      text_color: "#00FF00",
      accent_color: "#0D7480",
      radius: "none",
      font_family: "work-sans",
    },
    "minimal-fashion"
  );
  assert.equal(overridden["--ui-background"], SITE_LIGHT_PALETTE.background);
  assert.equal(overridden["--ui-card"], SITE_LIGHT_PALETTE.card);
  assert.equal(overridden["--ui-foreground"], SITE_LIGHT_PALETTE.foreground);
  assert.equal(overridden["--ui-radius"], SITE_UI_RADIUS);

  const darkOverridden = buildSiteUiVars(
    {
      ...DEFAULT_SITE_THEME,
      bg_color: "#FFFFFF",
      surface_color: "#FFFFFF",
      text_color: "#111111",
      accent_color: "#D4AF37",
      radius: "lg",
      font_family: "plus-jakarta-sans",
    },
    "luxury-maison"
  );
  assert.equal(darkOverridden["--ui-background"], SITE_DARK_PALETTE.background);
  assert.equal(darkOverridden["--ui-card"], SITE_DARK_PALETTE.card);
  assert.equal(darkOverridden["--ui-foreground"], SITE_DARK_PALETTE.foreground);
  assert.equal(darkOverridden["--ui-radius"], SITE_UI_RADIUS);
});

test("radius mapping is always fixed 0.75rem", () => {
  for (const val of ["none", "sm", "md", "lg", "", undefined, "xl"]) {
    assert.equal(siteRadiusToCss(val), "0.75rem");
  }
});

test("broken theme falls back to fixed light palette, 0.75rem radius, and default font", () => {
  const fromNull = buildSiteUiVars(null);
  assert.equal(fromNull["--ui-background"], SITE_LIGHT_PALETTE.background);
  assert.equal(fromNull["--ui-radius"], "0.75rem");

  const broken = buildSiteUiVars({
    ...DEFAULT_SITE_THEME,
    bg_color: "red",
    radius: "weird",
    font_family: "x",
  });
  assert.equal(broken["--ui-background"], SITE_LIGHT_PALETTE.background);
  assert.equal(broken["--ui-radius"], "0.75rem");
  assert.equal(broken["--ui-font"], SITE_UI_FONT_STACKS[DEFAULT_SITE_THEME.font_family]);
});

test("ui vars has exactly the documented keys", () => {
  const expectedKeys = [
    "--ui-accent",
    "--ui-accent-foreground",
    "--ui-background",
    "--ui-border",
    "--ui-brand",
    "--ui-brand-foreground",
    "--ui-card",
    "--ui-card-foreground",
    "--ui-font",
    "--ui-foreground",
    "--ui-input",
    "--ui-muted",
    "--ui-muted-foreground",
    "--ui-popover",
    "--ui-popover-foreground",
    "--ui-primary",
    "--ui-primary-foreground",
    "--ui-radius",
    "--ui-ring",
    "--ui-secondary",
    "--ui-secondary-foreground",
  ].sort();

  assert.deepEqual(Object.keys(buildSiteUiVars(null)).sort(), expectedKeys);
});
