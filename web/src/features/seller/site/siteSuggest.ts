// AI website suggestions for a shop being registered: what the form, its dialogs and the BFF share.
import type { SiteTemplateConfig } from "../../site/templateTypes.ts";

const MAX_SEEN_TEMPLATES = 20;
const MAX_BRAND_NAME_LENGTH = 80;

export interface SiteSuggestion {
  template_id: string;
  template_name: string;
  /** Why it fits, written by the AI. */
  reason: string;
  /** What is previewed is exactly what gets saved. */
  config: SiteTemplateConfig;
}

/** Body of `POST /api/shops/suggest-site-templates`. */
export interface SuggestSitesInput {
  shop_name: string;
  description: string;
  style: string;
  seen_template_ids: string[];
}

export function asText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function readSuggestSitesInput(raw: unknown): SuggestSitesInput {
  const src = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const seen = Array.isArray(src.seen_template_ids) ? src.seen_template_ids : [];
  return {
    shop_name: asText(src.shop_name),
    description: asText(src.description),
    style: asText(src.style),
    seen_template_ids: seen.map(asText).filter(Boolean).slice(-MAX_SEEN_TEMPLATES),
  };
}

/** Why AI cannot suggest yet, or null when there is enough to go on. */
export function suggestSitesInputError(input: SuggestSitesInput): string | null {
  if (input.shop_name.length < 2 || input.shop_name.length > 120) {
    return "Vui lòng nhập tên cửa hàng từ 2 đến 120 ký tự để nhận gợi ý.";
  }
  if (input.description.length > 1000) return "Mô tả cửa hàng không vượt quá 1.000 ký tự.";
  if (input.style.length > 200) return "Phong cách website không vượt quá 200 ký tự.";
  return null;
}

/** The seller can still edit the shop name after choosing a design, and the AI often wrote the old one. */
export function withShopName(config: SiteTemplateConfig, shopName: string): SiteTemplateConfig {
  const brand_name = shopName.trim().slice(0, MAX_BRAND_NAME_LENGTH);
  if (brand_name === config.theme.brand_name) return config;
  const oldName = config.theme.brand_name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // ponytail: a shop called by one everyday word loses that word in the texts too. The card shows it.
  const oldNameRe = new RegExp(`(?<![\\p{L}\\p{N}])${oldName}(?![\\p{L}\\p{N}])`, "giu");
  const rename = (text = "") => text.replace(oldNameRe, () => brand_name);
  return {
    ...config,
    theme: { ...config.theme, brand_name, tagline: rename(config.theme.tagline).slice(0, 160) },
    sections: config.sections.map((section) => {
      if (section.type !== "hero") return section;
      const title = rename(section.props.title).slice(0, 120);
      const subtitle = rename(section.props.subtitle).slice(0, 400);
      return { ...section, props: { ...section.props, title, subtitle } };
    }),
  };
}
