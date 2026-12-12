// Pure state helpers for Seller Site Editor:
// initial tab resolution (U1), derived dirty comparison & discard snapshot (B2),
// draft PUT payload builder for save & template-undo (B3), in-page navigation guard (B2),
// and responsive default preview device width (U10).

import type { SiteTemplateConfig } from "./siteEditorTypes";
import { buildCleanTemplateConfigPayload, normalizeSubdomainInput } from "./siteEditorUtils.ts";

export type EditorTab =
  "templates" | "customize" | "navigation" | "seo" | "code" | "domains" | "versions";

export const MOBILE_PREVIEW_BREAKPOINT_PX = 768;

export function resolveTabQuery(
  rawTab: string | undefined,
  hasSite = false
): {
  tab: EditorTab;
  customizeSection: "theme" | "sections";
} {
  switch ((rawTab ?? "").trim().toLowerCase()) {
    case "customize":
    case "theme":
      return { tab: "customize", customizeSection: "theme" };
    case "sections":
      return { tab: "customize", customizeSection: "sections" };
    case "navigation":
      return { tab: "navigation", customizeSection: "theme" };
    case "seo":
      return { tab: "seo", customizeSection: "theme" };
    case "code":
    case "json":
      return { tab: "code", customizeSection: "theme" };
    case "domains":
    case "domain":
      return { tab: "domains", customizeSection: "theme" };
    case "versions":
      return { tab: "versions", customizeSection: "theme" };
    case "templates":
      return { tab: "templates", customizeSection: "theme" };
    default:
      return { tab: hasSite ? "customize" : "templates", customizeSection: "theme" };
  }
}

export function resolveDefaultPreviewDevice(viewportWidth: number): "390" | "1440" {
  return viewportWidth < MOBILE_PREVIEW_BREAKPOINT_PX ? "390" : "1440";
}

export interface DraftSnapshot {
  subdomain: string;
  config: SiteTemplateConfig;
}

export interface SaveDraftRequestBody {
  subdomain: string;
  config: SiteTemplateConfig;
}

/** Captures a normalized, deep-copied snapshot of the current editor state (subdomain + config). */
export function createDraftSnapshot(subdomain: string, config: SiteTemplateConfig): DraftSnapshot {
  return {
    subdomain: normalizeSubdomainInput(subdomain),
    config: buildCleanTemplateConfigPayload(config),
  };
}

/** Builds the exact PUT /api/seller/site/draft request body from a draft snapshot. */
export function buildSaveDraftRequestBody(snapshot: DraftSnapshot): SaveDraftRequestBody {
  return {
    subdomain: normalizeSubdomainInput(snapshot.subdomain),
    config: buildCleanTemplateConfigPayload(snapshot.config),
  };
}

/**
 * Recursively strips undefined values, empty arrays, and empty plain objects, and sorts object keys
 * so equivalent draft states (e.g. missing navigation vs navigation.header = []) compare equal.
 */
function canonicalizeDraftValue(value: unknown): unknown {
  if (value === undefined) return undefined;
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    if (value.length === 0) return undefined;
    return value.map((item) => {
      const normalized = canonicalizeDraftValue(item);
      return normalized === undefined ? null : normalized;
    });
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  const out: Record<string, unknown> = {};
  let hasAny = false;
  for (const key of keys) {
    const normalized = canonicalizeDraftValue(record[key]);
    if (normalized !== undefined) {
      out[key] = normalized;
      hasAny = true;
    }
  }
  return hasAny ? out : undefined;
}

export function serializeDraftSnapshot(snapshot: DraftSnapshot): string {
  const normalized = createDraftSnapshot(snapshot.subdomain, snapshot.config);
  return JSON.stringify(canonicalizeDraftValue(normalized));
}

/**
 * Returns true when the current draft differs from the last saved snapshot,
 * or when no site has been saved yet (`savedSnapshot === null`).
 */
export function isDraftDirty(savedSnapshot: DraftSnapshot | null, current: DraftSnapshot): boolean {
  if (!savedSnapshot) return true;
  return serializeDraftSnapshot(savedSnapshot) !== serializeDraftSnapshot(current);
}

/**
 * Returns true only when the seller has actually edited the draft relative to the saved baseline
 * (or the initial mount snapshot when the shop does not have a website yet).
 * Used to guard beforeunload, in-page navigation, and the "Bỏ thay đổi" action (R1).
 */
export function hasUnsavedEditorEdits(
  savedSnapshot: DraftSnapshot | null,
  initialSnapshot: DraftSnapshot,
  current: DraftSnapshot
): boolean {
  return isDraftDirty(savedSnapshot ?? initialSnapshot, current);
}

export interface NavigationInterceptInput {
  dirty: boolean;
  href: string | null | undefined;
  currentOrigin: string;
  currentHref?: string;
  target?: string | null;
  download?: boolean;
  button: number;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  defaultPrevented?: boolean;
}

/**
 * Resolves the relative target URL to intercept when leaving a dirty editor via an in-page link,
 * or returns null when the click should be left untouched by the browser.
 */
export function resolveNavigationInterceptTarget(input: NavigationInterceptInput): string | null {
  if (!input.dirty) return null;
  if (input.defaultPrevented) return null;
  if (input.button !== 0) return null;
  if (input.ctrlKey || input.metaKey || input.shiftKey || input.altKey) return null;
  if (input.download) return null;

  const rawTarget = (input.target ?? "").trim().toLowerCase();
  if (rawTarget && rawTarget !== "_self") return null;

  const rawHref = (input.href ?? "").trim();
  if (!rawHref) return null;

  let currentUrl: URL;
  try {
    currentUrl = new URL(input.currentHref || "/", input.currentOrigin);
  } catch {
    return null;
  }

  let nextUrl: URL;
  try {
    nextUrl = new URL(rawHref, currentUrl.href);
  } catch {
    return null;
  }

  if (nextUrl.protocol !== "http:" && nextUrl.protocol !== "https:") return null;
  if (nextUrl.origin !== currentUrl.origin) return null;

  // Same pathname (regardless of query or #hash) stays in the mounted editor without losing state (R2).
  if (nextUrl.pathname === currentUrl.pathname) {
    return null;
  }

  return `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`;
}

export function shouldInterceptNavigationClick(input: NavigationInterceptInput): boolean {
  return resolveNavigationInterceptTarget(input) !== null;
}
