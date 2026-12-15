import type React from "react";

/** White canvas override for root-host public & auth platform routes on top of `--ui-*` tokens. */
export const PLATFORM_PUBLIC_VARS: React.CSSProperties = {
  ["--ui-background" as string]: "#FFFFFF",
};

export const PLATFORM_SHELL_ROOT = "flex min-h-svh flex-col bg-background text-foreground";

export const PLATFORM_CONTAINER = "mx-auto w-full max-w-7xl px-4 md:px-6 lg:px-8";

export const PLATFORM_HERO_H1 =
  "text-3xl font-semibold tracking-tight text-foreground md:text-4xl lg:text-5xl";

export const PLATFORM_PAGE_H1 = "text-2xl font-semibold tracking-tight text-foreground md:text-3xl";

export const PLATFORM_SECTION_H2 =
  "text-2xl font-semibold tracking-tight text-foreground md:text-3xl";

export const PLATFORM_LEAD = "text-base leading-relaxed text-muted-foreground";

/** Homepage-only display scale and dark-band controls (see home-redesign brief). */
export const HOME_HERO_H1 =
  "text-5xl font-light tracking-tight leading-tight text-background sm:text-6xl lg:text-8xl";

export const HOME_SECTION_H2 =
  "text-3xl font-normal tracking-tight leading-tight sm:text-4xl lg:text-5xl";

export const HOME_DARK_FOCUS =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-background focus-visible:ring-offset-2 focus-visible:ring-offset-foreground";

const HOME_DARK_BTN_FOCUS =
  "focus-visible:border-background focus-visible:ring-background/70 focus-visible:ring-offset-2 focus-visible:ring-offset-foreground";

const HOME_DARK_PILL_BASE = `rounded-full bg-background text-foreground shadow-none hover:bg-background/90 ${HOME_DARK_BTN_FOCUS}`;

const HOME_DARK_OUTLINE_BASE = `bg-transparent text-background shadow-none hover:bg-background/10 hover:text-background ${HOME_DARK_BTN_FOCUS}`;

export const HOME_DARK_GHOST = `text-background/85 hover:bg-background/10 hover:text-background ${HOME_DARK_BTN_FOCUS}`;

export const HOME_DARK_PILL = `${HOME_DARK_PILL_BASE} px-5`;

export const HOME_DARK_OUTLINE = `${HOME_DARK_OUTLINE_BASE} border-background/25`;

export const HOME_PILL_PRIMARY_DARK = `${HOME_DARK_PILL_BASE} h-11 px-7`;

export const HOME_PILL_OUTLINE_DARK = `${HOME_DARK_OUTLINE_BASE} h-11 rounded-full border-background/30 px-7`;

export const HOME_PILL_OUTLINE_DARK_SM = `${HOME_DARK_OUTLINE_BASE} rounded-full border-background/30 px-5`;
