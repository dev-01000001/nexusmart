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

export const PLATFORM_SUB_H2 = "text-xl font-semibold tracking-tight text-foreground md:text-2xl";

export const PLATFORM_LEAD = "text-base leading-relaxed text-muted-foreground";
