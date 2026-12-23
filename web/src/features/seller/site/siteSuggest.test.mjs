// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/seller/site/siteSuggest.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildSiteSuggestions } from "../../../app/api/shops/suggest-site-templates/buildSiteSuggestions.ts";
import { relativeLuminance } from "../../../lib/site/theme.ts";
import { PLATFORM_TEMPLATES } from "../../site/templateCatalog.ts";
import { validateSiteTemplateJson } from "../../site/templateValidator.ts";
import { readSuggestSitesInput, suggestSitesInputError, withShopName } from "./siteSuggest.ts";

const answer = (template_id, changes = {}) => ({
  template_id,
  reason: "Bố cục ảnh lớn hợp với đồ gốm.",
  tagline: "Gốm mộc làm tay",
  hero_title: "Gốm cho bàn ăn mỗi ngày",
  hero_subtitle: "Ấm chén, bát đĩa men lam làm tại Bát Tràng.",
  accent_color: "#7A8B5C",
  ...changes,
});
const build = (...suggestions) =>
  buildSiteSuggestions({ suggestions }, PLATFORM_TEMPLATES, "Gốm Nhà Mây");

/** Not rounded, because the Go validator compares the exact ratio with 4.5. */
function accentContrast({ accent_color, accent_text_color }) {
  const [dark, light] = [accent_color, accent_text_color]
    .map(relativeLuminance)
    .sort((a, b) => a - b);
  return (light + 0.05) / (dark + 0.05);
}

test("every platform template becomes a design that is ready to save", () => {
  const untouched = structuredClone(PLATFORM_TEMPLATES);
  const sites = build(...PLATFORM_TEMPLATES.map((template) => answer(template.id)));

  assert.equal(sites.length, 8);
  sites.forEach(({ template_id, template_name, reason, config }, i) => {
    assert.equal(template_id, PLATFORM_TEMPLATES[i].id);
    assert.equal(template_name, PLATFORM_TEMPLATES[i].name);
    assert.equal(reason, "Bố cục ảnh lớn hợp với đồ gốm.");
    assert.equal(config.template_id, template_id);
    assert.equal(config.theme.brand_name, "Gốm Nhà Mây");
    assert.equal(config.theme.tagline, "Gốm mộc làm tay");
    assert.equal(config.theme.logo_url, "");
    assert.equal(config.layout.announcement_text, "");
    assert.equal(config.pages.cart.trust_note + config.pages.catalog.intro_title, "");
    // Made-up customers and figures must not reach a real shop.
    assert.ok(!config.sections.some(({ type }) => /testimonials|metrics_strip|policies/.test(type)));
    assert.equal(config.theme.accent_color, "#7A8B5C");
    const hero = config.sections.find((section) => section.type === "hero");
    assert.equal(hero.props.title, "Gốm cho bàn ăn mỗi ngày");
    assert.equal(hero.props.subtitle, "Ấm chén, bát đĩa men lam làm tại Bát Tràng.");
    // The register route runs the same validator, so what is previewed is what gets saved.
    assert.deepEqual(validateSiteTemplateJson(config).config, config);
  });
  assert.deepEqual(PLATFORM_TEMPLATES, untouched);
});

test("accent text is readable on any colour, and a bad colour keeps the template's own pair", () => {
  for (const accent_color of ["#7A8B5C", "#C2703D", "#C97B4A", "#777777", "#FFFFFF", "#000000"]) {
    const [{ config }] = build(answer("editorial", { accent_color }));
    assert.equal(config.theme.accent_color, accent_color);
    const ratio = accentContrast(config.theme);
    assert.ok(ratio >= 4.5, `${accent_color} has a contrast of ${ratio}`);
  }

  const own = PLATFORM_TEMPLATES.find((template) => template.id === "editorial").config.theme;
  for (const accent_color of ["", "red", "#12345", null]) {
    const [{ config }] = build(answer("editorial", { accent_color }));
    assert.equal(config.theme.accent_color, own.accent_color);
    assert.equal(config.theme.accent_text_color, own.accent_text_color);
  }
});

test("suggestions that cannot be used are left out, and odd input never throws", () => {
  const sites = build(
    null,
    "editorial",
    {},
    answer("no-such-template"),
    ...["reason", "tagline", "hero_title", "hero_subtitle"].map((key) =>
      answer("editorial", { [key]: " " })
    ),
    answer("editorial", { hero_title: 7 }),
    // The validator refuses this one, so registration would too.
    answer("editorial", { hero_subtitle: "<script>alert(1)</script>" }),
    answer("minimal-fashion")
  );
  assert.deepEqual(
    sites.map((site) => site.template_id),
    ["minimal-fashion"]
  );
  for (const upstream of [undefined, null, "x", [], {}, { suggestions: "x" }]) {
    assert.deepEqual(buildSiteSuggestions(upstream, PLATFORM_TEMPLATES, "Gốm Nhà Mây"), []);
  }
});

test("what the seller typed is cleaned, and the message says what to fix", () => {
  const input = readSuggestSitesInput({
    shop_name: "  Gốm Nhà Mây ",
    description: 7,
    style: " mộc mạc ",
    seen_template_ids: ["editorial", 7, " ", ...Array.from({ length: 20 }, (_, i) => `t-${i}`)],
    shop_id: "shop-9",
  });
  assert.deepEqual(input, {
    shop_name: "Gốm Nhà Mây",
    description: "",
    style: "mộc mạc",
    seen_template_ids: Array.from({ length: 20 }, (_, i) => `t-${i}`),
  });
  assert.equal(suggestSitesInputError(input), null);
  assert.match(suggestSitesInputError(readSuggestSitesInput(null)), /tên cửa hàng từ 2 đến 120/);
  assert.match(suggestSitesInputError({ ...input, shop_name: "x".repeat(121) }), /tên cửa hàng/);
  assert.match(suggestSitesInputError({ ...input, description: "x".repeat(1001) }), /Mô tả/);
  assert.match(suggestSitesInputError({ ...input, style: "x".repeat(201) }), /Phong cách/);
});

test("withShopName renames a copy, and a long name still gives a design that can be saved", () => {
  const [{ config }] = build(answer("editorial"));
  const longName = "Gốm ".repeat(30);
  const renamed = withShopName(config, ` ${longName}`);
  assert.equal(config.theme.brand_name, "Gốm Nhà Mây");
  assert.equal(renamed.theme.brand_name.length, 80);
  assert.deepEqual({ ...renamed, theme: null }, { ...config, theme: null });
  assert.ok(validateSiteTemplateJson(renamed).ok);
});

test("a shop that is renamed after the choice is renamed in the texts of the AI too", () => {
  const [{ config }] = build(
    answer("editorial", {
      tagline: "Đồ gốm Nhà Mây",
      hero_title: "Gốm Nhà Mây chào bạn",
      hero_subtitle: "Ấm chén của Gốm Nhà Mây, không phải Gốm Nhà Mây2.",
    })
  );
  const { theme, sections } = withShopName(config, "Sứ $& Mới");
  const { title, subtitle } = sections.find(({ type }) => type === "hero").props;
  assert.deepEqual(
    [theme.tagline, title, subtitle],
    ["Đồ Sứ $& Mới", "Sứ $& Mới chào bạn", "Ấm chén của Sứ $& Mới, không phải Gốm Nhà Mây2."]
  );
  assert.equal(withShopName(config, " Gốm Nhà Mây "), config);
});
