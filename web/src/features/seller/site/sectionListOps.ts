// Pure section list operations for U6 (drag-and-drop & menu reordering) and U7 (section picker insertion & limits).

import type { SiteSectionV2Type } from "./siteEditorTypes";
import { ALLOWED_V2_SECTION_TYPES } from "./siteEditorUtils.ts";

/** Moves the item at `from` to `to`. Returns the original array unchanged when either index is invalid or equal. */
export function moveSection<T>(list: readonly T[], from: number, to: number): T[] {
  if (
    !Number.isInteger(from) ||
    !Number.isInteger(to) ||
    from < 0 ||
    from >= list.length ||
    to < 0 ||
    to >= list.length ||
    from === to
  ) {
    return list as T[];
  }
  const next = [...list];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

/** Inserts `section` at `index` (0..list.length). Returns the original array unchanged when `index` is out of range. */
export function insertSectionAt<T>(list: readonly T[], index: number, section: T): T[] {
  if (!Number.isInteger(index) || index < 0 || index > list.length) {
    return list as T[];
  }
  const next = [...list];
  next.splice(index, 0, section);
  return next;
}

/**
 * Computes the target index for `moveSection(list, fromIndex, target)` when dropping
 * the item from `fromIndex` before or after `overIndex`.
 */
export function resolveDropTargetIndex(
  fromIndex: number,
  overIndex: number,
  position: "before" | "after",
  length: number
): number {
  if (
    !Number.isInteger(fromIndex) ||
    !Number.isInteger(overIndex) ||
    length <= 0 ||
    fromIndex < 0 ||
    fromIndex >= length ||
    overIndex < 0 ||
    overIndex >= length
  ) {
    return fromIndex;
  }
  const rawSlot = position === "before" ? overIndex : overIndex + 1;
  const adjusted = fromIndex < rawSlot ? rawSlot - 1 : rawSlot;
  return Math.max(0, Math.min(length - 1, adjusted));
}

/**
 * Computes the adjacent section id to select after deleting `id`:
 * returns the next section's id, or the previous section's id when deleting the last item,
 * or `null` when no sections remain or `id` is not found.
 */
export function adjacentSectionIdAfterDelete(
  sections: ReadonlyArray<{ id: string }>,
  id: string
): string | null {
  const idx = sections.findIndex((sec) => sec.id === id);
  if (idx < 0 || sections.length <= 1) return null;
  if (idx + 1 < sections.length) return sections[idx + 1].id;
  return sections[idx - 1].id;
}

/**
 * Computes the insertion index for the generic "Thêm khối" button (U7):
 * immediately after the currently selected section, or at the end when none is selected.
 */
export function resolveDefaultInsertIndex(
  sections: ReadonlyArray<{ id: string }>,
  selectedSectionId: string | null | undefined
): number {
  if (selectedSectionId) {
    const idx = sections.findIndex((sec) => sec.id === selectedSectionId);
    if (idx >= 0) return idx + 1;
  }
  return sections.length;
}

export interface SectionAddLimitContext {
  pageSectionCount: number;
  pageMaxSections: number;
  pageLabel: string;
  totalSectionCount: number;
  maxTotalSections: number;
  allowedTypes?: readonly SiteSectionV2Type[];
}

/** Returns a short Vietnamese reason when a section type cannot be added on the active page, or null if allowed. */
export function getSectionTypeDisableReason(
  type: SiteSectionV2Type,
  ctx: SectionAddLimitContext
): string | null {
  const allowed = ctx.allowedTypes ?? ALLOWED_V2_SECTION_TYPES;
  if (!allowed.includes(type)) {
    return `Không hỗ trợ trên ${ctx.pageLabel}.`;
  }
  if (ctx.totalSectionCount >= ctx.maxTotalSections) {
    return `Đã đạt giới hạn ${ctx.maxTotalSections} khối toàn website.`;
  }
  if (ctx.pageSectionCount >= ctx.pageMaxSections) {
    return `Đã đạt giới hạn ${ctx.pageMaxSections} khối trên ${ctx.pageLabel}.`;
  }
  return null;
}
