// Not in siteSuggest.ts: the template catalogue and validator would add 19 kB to the seller home page.
import { isValidHexColor, relativeLuminance } from "../../../../lib/site/theme.ts";
import { asText, type SiteSuggestion } from "../../../../features/seller/site/siteSuggest.ts";
import { cloneTemplateConfigForShop } from "../../../../features/site/templateCatalog.ts";
import type { PlatformTemplateDTO } from "../../../../features/site/templateTypes.ts";
import { validateSiteTemplateJson } from "../../../../features/site/templateValidator.ts";

/** Turns what the AI picked and wrote into designs that are ready to preview and save. */
export function buildSiteSuggestions(
  upstream: unknown,
  templates: readonly PlatformTemplateDTO[],
  shopName: string
): SiteSuggestion[] {
  const list = (upstream as { suggestions?: unknown } | null)?.suggestions;
  if (!Array.isArray(list)) return [];
  return list.flatMap((item: Record<string, unknown> | null) => {
    const template = templates.find((t) => t.id === item?.template_id);
    const reason = asText(item?.reason);
    const tagline = asText(item?.tagline);
    const title = asText(item?.hero_title);
    const subtitle = asText(item?.hero_subtitle);
    if (!template || !reason || !tagline || !title || !subtitle) return [];

    const draft = cloneTemplateConfigForShop(template, { brandName: shopName, tagline });
    // A new shop has no logo, and two templates have a stock banner in its place.
    draft.theme.logo_url = "";
    // A new shop has no customers, figures or policies yet, so the template's samples would be false claims.
    // The AI that suggests replies to buyers even quotes the policies of a draft.
    draft.sections = draft.sections.filter(
      ({ type }) => !["testimonials", "metrics_strip", "policies"].includes(type)
    );
    draft.layout.announcement_text = "";
    draft.pages.cart.trust_note = "";
    draft.pages.catalog.intro_title = "";
    const hero = draft.sections.find((section) => section.type === "hero");
    if (hero) hero.props = { ...hero.props, title, subtitle };
    const accent = asText(item?.accent_color);
    if (isValidHexColor(accent)) {
      draft.theme.accent_color = accent;
      // The better of black and white is at least 4.58:1 on every colour, above the 4.5:1 rule.
      draft.theme.accent_text_color = relativeLuminance(accent) > 0.179 ? "#000000" : "#FFFFFF";
    }

    // Never show a design that registration would refuse.
    const { config } = validateSiteTemplateJson(draft);
    if (!config) return [];
    return [{ template_id: template.id, template_name: template.name, reason, config }];
  });
}
