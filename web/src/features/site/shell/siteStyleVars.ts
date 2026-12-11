import type React from "react";
import { buildSiteUiVars, resolveSiteThemeMode } from "@/lib/site/theme";
import type {
  SectionPadding,
  SectionSurface,
  SiteArchetype,
  SiteContainerWidth,
  SiteTemplateConfig,
} from "../templateTypes";

export interface SiteShellStyleInput {
  theme: Pick<
    SiteTemplateConfig["theme"],
    | "bg_color"
    | "surface_color"
    | "text_color"
    | "accent_color"
    | "accent_text_color"
    | "font_family"
    | "radius"
    | "density"
  >;
  archetype?: SiteArchetype;
  layout: Pick<SiteTemplateConfig["layout"], "container_width">;
}

/**
 * Builds the scoped `--ui-*` custom property bag for `SiteShell`'s `UiScope` root:
 * fixed light/dark palette + template accent color (contrast-adjusted >= 4.5:1),
 * font stack, and unified 0.75rem radius + app shadows (`--ui-shadow-card`).
 */
export function buildSiteShellStyle(tpl: SiteShellStyleInput): {
  isDark: boolean;
  style: React.CSSProperties;
} {
  const mode = resolveSiteThemeMode(tpl.theme as SiteTemplateConfig["theme"], tpl.archetype);
  const isDark = mode === "dark";
  const uiVars = buildSiteUiVars(tpl.theme as SiteTemplateConfig["theme"], tpl.archetype);

  const style: Record<string, string> = {
    ...uiVars,
    colorScheme: isDark ? "dark" : "light",
  };

  return { isDark, style: style as unknown as React.CSSProperties };
}

export const SITE_PX = "px-4 md:px-6 lg:px-8";

export function containerWidthClass(width?: SiteContainerWidth): string {
  void width;
  return `mx-auto w-full max-w-7xl min-w-0 ${SITE_PX}`;
}

export function sectionSurfaceClass(surface: SectionSurface): string {
  switch (surface) {
    case "surface":
      return "bg-card text-card-foreground";
    case "band":
    case "accent-soft":
      return "bg-muted text-foreground";
    case "bg":
    default:
      return "bg-background text-foreground";
  }
}

export function sectionPaddingClass(padding?: SectionPadding): string {
  switch (padding) {
    case "compact":
      return "py-6 md:py-8";
    case "generous":
      return "py-12 md:py-16 lg:py-20";
    case "normal":
    default:
      return "py-10 md:py-14";
  }
}

export function archetypeTitleTone(archetype: SiteArchetype): string {
  switch (archetype) {
    case "editorial":
    case "sport-active":
    case "one-page-launch":
      return "font-bold tracking-tight leading-tight";
    case "luxury-maison":
      return "font-normal tracking-wide leading-snug";
    case "dense-grid":
    case "multi-sku-catalog":
      return "font-semibold tracking-tight leading-snug";
    case "craft-atelier":
    case "minimal-fashion":
    case "classic":
    default:
      return "font-semibold tracking-tight leading-tight";
  }
}
