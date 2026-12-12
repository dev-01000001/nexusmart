// Pure helpers for SitePreviewFrame section click-to-select (U2) and default mobile width (U10).
// No React/DOM runtime dependencies so this module runs in client components and `node --test`.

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

/**
 * Resolves the initial preview device width on mount: mobile viewports (< 768px) default to 390px
 * so the storefront preview stays legible; wider viewports keep 1440px.
 */
export function previewDefaultDeviceForWidth(viewportWidth: number): "1440" | "390" {
  return viewportWidth < 768 ? "390" : "1440";
}
