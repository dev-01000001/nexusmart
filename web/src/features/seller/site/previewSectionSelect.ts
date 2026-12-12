// Pure helpers for SitePreviewFrame section click-to-select (U2, G2).
// No React/DOM runtime dependencies so this module runs in client components and `node --test`.

import type { TemplatePageKey } from "./siteEditorTypes";

export interface PreviewSelectableSectionInput {
  id: string;
  type: string;
  visible?: boolean;
}

export interface PreviewSelectableSection {
  id: string;
  page: TemplatePageKey;
}

function isNonEmptySectionId(id: unknown): id is string {
  return typeof id === "string" && id.trim().length > 0;
}

/**
 * Returns selectable preview sections in DOM order for `previewPage`.
 * On `info`, visible home `text` sections rendered as `<article>` precede `info` sections,
 * unless an `info` section has the same ID (in which case `info` takes precedence).
 */
export function previewSelectableSections(
  previewPage: TemplatePageKey,
  homeSections: readonly PreviewSelectableSectionInput[] | undefined | null,
  pageSections: readonly PreviewSelectableSectionInput[] | undefined | null
): PreviewSelectableSection[] {
  const safePageSections = pageSections ?? [];
  const result: PreviewSelectableSection[] = [];
  const seen = new Set<string>();

  if (previewPage === "info") {
    const infoIds = new Set<string>();
    for (const sec of safePageSections) {
      if (isNonEmptySectionId(sec.id)) {
        infoIds.add(sec.id);
      }
    }

    for (const sec of homeSections ?? []) {
      if (!(sec.visible && sec.type === "text")) continue;
      if (!isNonEmptySectionId(sec.id) || infoIds.has(sec.id) || seen.has(sec.id)) continue;
      seen.add(sec.id);
      result.push({ id: sec.id, page: "home" });
    }
  }

  for (const sec of safePageSections) {
    if (!isNonEmptySectionId(sec.id) || seen.has(sec.id)) continue;
    seen.add(sec.id);
    result.push({ id: sec.id, page: previewPage });
  }

  return result;
}

/**
 * Derives the set of home text section IDs that may receive an `id` attribute
 * on `<article>` elements in the `info` page preview.
 */
export function previewInfoHomeArticleIds(
  entries: readonly PreviewSelectableSection[]
): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const entry of entries) {
    if (entry.page === "home" && isNonEmptySectionId(entry.id)) {
      ids.add(entry.id);
    }
  }
  return ids;
}

/**
 * Walks an ordered list of ancestor element IDs (closest target first) and returns the first ID
 * present in `selectableIds`, or `null` if none match.
 */
export function previewFindSelectableId(
  ancestorIds: Iterable<string | null | undefined>,
  selectableIds: readonly string[] | ReadonlySet<string> | undefined | null
): string | null {
  if (!selectableIds) return null;
  const allowed = new Set<string>();
  for (const id of selectableIds) {
    if (typeof id === "string" && id.length > 0) {
      allowed.add(id);
    }
  }
  if (allowed.size === 0) return null;

  for (const id of ancestorIds) {
    if (typeof id === "string" && id.length > 0 && allowed.has(id)) {
      return id;
    }
  }
  return null;
}

/**
 * Builds the stylesheet injected into `<style data-nm-section-select>` inside the preview iframe.
 * Returns an empty string when neither selectable IDs nor a selected ID are provided.
 * Uses only `--ui-*` CSS tokens (never hex colors) and escapes every ID via the caller's CSS.escape.
 */
export function previewSelectionCss(
  selectedId: string | null | undefined,
  selectableIds: readonly string[] | undefined | null,
  escape: (ident: string) => string
): string {
  const uniqueSelectable = Array.from(
    new Set(
      (selectableIds ?? []).filter((id): id is string => typeof id === "string" && id.length > 0)
    )
  );
  const hasSelected = typeof selectedId === "string" && selectedId.length > 0;
  if (uniqueSelectable.length === 0 && !hasSelected) {
    return "";
  }

  const rules: string[] = [];

  if (uniqueSelectable.length > 0) {
    const baseSelectors = uniqueSelectable.map((id) => `#${escape(id)}`).join(",\n");
    const hoverSelectors = uniqueSelectable.map((id) => `#${escape(id)}:hover`).join(",\n");
    rules.push(`${baseSelectors} {\n  cursor: pointer;\n}`);
    rules.push(
      `${hoverSelectors} {\n  outline: 1px dashed var(--ui-ring);\n  outline-offset: -1px;\n}`
    );
  }

  if (hasSelected) {
    const selectedSelector = `#${escape(selectedId)}`;
    rules.push(
      `${selectedSelector},\n${selectedSelector}:hover {\n  outline: 2px solid var(--ui-ring);\n  outline-offset: -2px;\n}`
    );
  }

  return rules.join("\n");
}
