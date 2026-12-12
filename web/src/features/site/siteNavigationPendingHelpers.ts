// Pure helpers for the storefront top navigation pending bar (L12).
// Zero React or DOM imports so Node runs unit tests directly.

export const NAVIGATION_PENDING_TIMEOUT_MS = 10_000;

export interface SiteNavigationClickInput {
  /** Raw `href` attribute on the clicked `<a>` element. */
  href: string | null | undefined;
  /** `target` attribute on the clicked `<a>` element (empty / omitted defaults to `_self`). */
  target?: string | null;
  /** True when the `<a>` element carries the `download` attribute. */
  hasDownload?: boolean;
  /** True when `aria-disabled="true"` is set on the `<a>` element. */
  ariaDisabled?: boolean;
  /** Mouse button (`event.button`); primary / left button is `0`. */
  button?: number;
  /** Modifier keys held during the click. */
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  /** Current page URL (`window.location.href`). */
  currentUrl: string;
}

/**
 * Decide whether a click on an `<a>` element triggers a same-site navigation that should show
 * the top pending bar.
 */
export function shouldStartSiteNavigation(input: SiteNavigationClickInput): boolean {
  if (input.ctrlKey || input.metaKey || input.shiftKey || input.altKey) {
    return false;
  }

  if ((input.button ?? 0) !== 0) {
    return false;
  }

  if (input.hasDownload || input.ariaDisabled) {
    return false;
  }

  const normalizedTarget = (input.target ?? "").trim().toLowerCase();
  if (normalizedTarget !== "" && normalizedTarget !== "_self") {
    return false;
  }

  if (typeof input.href !== "string") {
    return false;
  }
  const rawHref = input.href.trim();
  if (!rawHref) {
    return false;
  }

  let current: URL;
  let next: URL;
  try {
    current = new URL(input.currentUrl);
    next = new URL(rawHref, current);
  } catch {
    return false;
  }

  if (
    (current.protocol !== "http:" && current.protocol !== "https:") ||
    (next.protocol !== "http:" && next.protocol !== "https:")
  ) {
    return false;
  }

  if (next.origin !== current.origin) {
    return false;
  }

  if (next.pathname === current.pathname && next.search === current.search) {
    return false;
  }

  return true;
}
