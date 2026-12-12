// Field visibility map for SectionEditorPanel backed by what SiteRenderer actually reads.
// Hidden controls never delete stored config values; they only omit controls that have no visual
// effect for the selected section type.

import type { SiteSectionV2Type } from "../../site/templateTypes.ts";

export interface SectionEditorFieldConfig {
  /** Renderer reads `section.variant`. */
  variant: boolean;
  /** Renderer reads `section.settings.surface`. */
  surface: boolean;
  /** Renderer reads `section.settings.padding`. */
  padding: boolean;
  /** Renderer reads `section.settings.align`. */
  align: boolean;
  /** Renderer reads `section.settings.columns`. */
  columns: boolean;
  /** Renderer reads `section.settings.max_items`. */
  maxItems: boolean;
  /** Renderer reads `section.blocks`. */
  blocks: boolean;
  /** Optional `section.props.*` keys omitted because the renderer does not read them. */
  hiddenProps?: readonly string[];
  /** Line references in SiteRenderer.tsx / SiteHeroSection.tsx verifying what is read. */
  rendererRefs: string;
}

export const SECTION_EDITOR_FIELDS: Record<SiteSectionV2Type, SectionEditorFieldConfig> = {
  hero: {
    variant: true,
    surface: true,
    padding: false,
    align: false,
    columns: false,
    maxItems: false,
    blocks: true,
    hiddenProps: ["eyebrow"],
    rendererRefs:
      "SiteRenderer.tsx:1641-1650 -> sections/SiteHeroSection.tsx:69-71 (settings.surface), :82-84 (variant), :96/:343 (props.image_url), :101-104/:109 (props.cta_label/cta_href/title/subtitle), :131/:161/:191/:245/:334/:395/:456/:515/:565 (blocks); không đọc settings.padding/align/columns/max_items hay props.eyebrow",
  },
  featured_products: {
    variant: true,
    surface: true,
    padding: true,
    align: true,
    columns: true,
    maxItems: true,
    blocks: true,
    rendererRefs:
      "SiteRenderer.tsx:227-309 (variant :234/:239/:240/:293, settings.surface :242, settings.padding :249, settings.align :241, settings.columns :239, settings.max_items :236-237, props.title/subtitle/limit/product_ids :237-238/:264-272, blocks :305)",
  },
  collection: {
    variant: true,
    surface: true,
    padding: true,
    align: false,
    columns: true,
    maxItems: true,
    blocks: true,
    rendererRefs:
      "SiteRenderer.tsx:311-431 (variant :320/:357, settings.surface :343, settings.padding :350, settings.columns :342, settings.max_items :322-323, props.title/subtitle/category_slug/collection_slug/limit/image_url :323-339/:360-397, blocks :427; không đọc settings.align)",
  },
  text: {
    variant: true,
    surface: true,
    padding: true,
    align: true,
    columns: false,
    maxItems: false,
    blocks: true,
    rendererRefs:
      "SiteRenderer.tsx:433-518 (variant :438/:445/:461/:471, settings.surface :446, settings.padding :454, settings.align :445, props.title/body/align :440-445/:463-503, blocks :469/:487/:498/:511; không đọc settings.columns/max_items)",
  },
  banner: {
    variant: true,
    surface: true,
    padding: true,
    align: false,
    columns: false,
    maxItems: false,
    blocks: true,
    rendererRefs:
      "SiteRenderer.tsx:520-657 (variant :525/:533/:548/:567/:585, settings.surface :531-534, settings.padding :541, props.title/subtitle/image_url/cta_label/cta_href :528/:551-646, blocks :583/:616/:638; không đọc settings.align/columns/max_items)",
  },
  voucher_strip: {
    variant: true,
    surface: true,
    padding: true,
    align: false,
    columns: false,
    maxItems: false,
    blocks: true,
    rendererRefs:
      "SiteRenderer.tsx:659-722 (variant :665/:707 -> SiteVoucherStripClient.tsx:219, settings.surface :669, settings.padding :676, props.title/subtitle/limit :667/:685-693, blocks :718; không đọc settings.align/columns/max_items)",
  },
  policies: {
    variant: true,
    surface: true,
    padding: true,
    align: false,
    columns: false,
    maxItems: false,
    blocks: true,
    rendererRefs:
      "SiteRenderer.tsx:724-822 (variant :729/:740-754, settings.surface :737, settings.padding :761, props.title/items :734/:770, blocks :731-735/:818; không đọc settings.align/columns/max_items)",
  },
  lookbook: {
    variant: true,
    surface: true,
    padding: true,
    align: false,
    columns: false,
    maxItems: false,
    blocks: true,
    rendererRefs:
      "SiteRenderer.tsx:824-911 (variant :830/:843/:854/:858-863, settings.surface :836, settings.padding :870, props.title/subtitle/cta_label/cta_href :879-894, blocks :832-835/:902/:907; không đọc settings.align/columns/max_items)",
  },
  metrics_strip: {
    variant: true,
    surface: true,
    padding: true,
    align: false,
    columns: false,
    maxItems: false,
    blocks: true,
    rendererRefs:
      "SiteRenderer.tsx:913-980 (variant :918/:927/:930/:937, settings.surface :924, settings.padding :947, props.title/subtitle :956-964, blocks :920-923/:972/:976; không đọc settings.align/columns/max_items)",
  },
  sku_matrix: {
    variant: true,
    surface: true,
    padding: true,
    align: false,
    columns: false,
    maxItems: true,
    blocks: true,
    rendererRefs:
      "SiteRenderer.tsx:982-1192 (variant :989/:1091, settings.surface :1006, settings.padding :1057, settings.max_items :1003, props.title/subtitle/category_slug/limit/show_out_of_stock :991/:998/:1003/:1066-1074, blocks :1188; không đọc settings.align/columns)",
  },
  testimonials: {
    variant: true,
    surface: true,
    padding: true,
    align: false,
    columns: false,
    maxItems: false,
    blocks: true,
    rendererRefs:
      "SiteRenderer.tsx:1194-1269 (variant :1199/:1209, settings.surface :1205, settings.padding :1217, props.title/subtitle :1226-1234, blocks :1201-1204/:1242/:1265; không đọc settings.align/columns/max_items)",
  },
};

export function getSectionEditorFields(type: SiteSectionV2Type): SectionEditorFieldConfig {
  return SECTION_EDITOR_FIELDS[type];
}

export function hasVisibleLayoutSettings(cfg: SectionEditorFieldConfig): boolean {
  return cfg.variant || cfg.surface || cfg.padding || cfg.align || cfg.columns || cfg.maxItems;
}
