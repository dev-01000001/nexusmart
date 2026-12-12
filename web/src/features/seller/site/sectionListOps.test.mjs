// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/seller/site/sectionListOps.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  adjacentSectionIdAfterDelete,
  getSectionTypeDisableReason,
  insertSectionAt,
  moveSection,
  resolveDefaultInsertIndex,
  resolveDropTargetIndex,
} from "./sectionListOps.ts";

test("U6: moveSection reorders immutably and keeps list unchanged on invalid indices", () => {
  const list = ["a", "b", "c", "d"];

  // Move last to first
  assert.deepEqual(moveSection(list, 3, 0), ["d", "a", "b", "c"]);
  // Move first to last
  assert.deepEqual(moveSection(list, 0, 3), ["b", "c", "d", "a"]);
  // Move middle forward & backward
  assert.deepEqual(moveSection(list, 1, 2), ["a", "c", "b", "d"]);
  assert.deepEqual(moveSection(list, 2, 1), ["a", "c", "b", "d"]);
  // Original array not mutated
  assert.deepEqual(list, ["a", "b", "c", "d"]);

  // Invalid or same indices return original array unchanged
  assert.equal(moveSection(list, -1, 2), list);
  assert.equal(moveSection(list, 0, 4), list);
  assert.equal(moveSection(list, 4, 0), list);
  assert.equal(moveSection(list, 2, 2), list);
  assert.equal(moveSection(list, 1.5, 2), list);
});

test("U6: insertSectionAt inserts at valid index and keeps list unchanged on invalid index", () => {
  const list = ["a", "b", "c"];

  assert.deepEqual(insertSectionAt(list, 0, "x"), ["x", "a", "b", "c"]);
  assert.deepEqual(insertSectionAt(list, 1, "x"), ["a", "x", "b", "c"]);
  assert.deepEqual(insertSectionAt(list, 3, "x"), ["a", "b", "c", "x"]);
  assert.deepEqual(list, ["a", "b", "c"]);

  // Out-of-range or non-integer index keeps original array
  assert.equal(insertSectionAt(list, -1, "x"), list);
  assert.equal(insertSectionAt(list, 4, "x"), list);
  assert.equal(insertSectionAt(list, 0.5, "x"), list);
});

test("U6: resolveDropTargetIndex computes exact moveSection target for before/after drops", () => {
  const list = ["A", "B", "C", "D"];

  // Drag D(3) before A(0) -> [D, A, B, C]
  assert.deepEqual(moveSection(list, 3, resolveDropTargetIndex(3, 0, "before", list.length)), [
    "D",
    "A",
    "B",
    "C",
  ]);
  // Drag D(3) after A(0) -> [A, D, B, C]
  assert.deepEqual(moveSection(list, 3, resolveDropTargetIndex(3, 0, "after", list.length)), [
    "A",
    "D",
    "B",
    "C",
  ]);
  // Drag A(0) after C(2) -> [B, C, A, D]
  assert.deepEqual(moveSection(list, 0, resolveDropTargetIndex(0, 2, "after", list.length)), [
    "B",
    "C",
    "A",
    "D",
  ]);
  // Drag A(0) before C(2) -> [B, A, C, D]
  assert.deepEqual(moveSection(list, 0, resolveDropTargetIndex(0, 2, "before", list.length)), [
    "B",
    "A",
    "C",
    "D",
  ]);
  // Dropping in adjacent no-op slot leaves order unchanged
  assert.deepEqual(moveSection(list, 1, resolveDropTargetIndex(1, 2, "before", list.length)), [
    "A",
    "B",
    "C",
    "D",
  ]);
});

test("U7: resolveDefaultInsertIndex inserts after selected middle section or at end when none selected", () => {
  const sections = [{ id: "hero-1" }, { id: "featured-1" }, { id: "banner-1" }];

  // Selected middle section -> insert immediately after it (index 2)
  assert.equal(resolveDefaultInsertIndex(sections, "featured-1"), 2);
  // Selected first section -> insert at index 1
  assert.equal(resolveDefaultInsertIndex(sections, "hero-1"), 1);
  // Selected last section -> insert at end (index 3)
  assert.equal(resolveDefaultInsertIndex(sections, "banner-1"), 3);
  // No selection or unknown id -> insert at end
  assert.equal(resolveDefaultInsertIndex(sections, null), 3);
  assert.equal(resolveDefaultInsertIndex(sections, undefined), 3);
  assert.equal(resolveDefaultInsertIndex(sections, "missing-id"), 3);
  assert.equal(resolveDefaultInsertIndex([], null), 0);
});

test("U7: getSectionTypeDisableReason enforces page max, total max, and allowed types", () => {
  const okCtx = {
    pageSectionCount: 4,
    pageMaxSections: 20,
    pageLabel: "Trang chủ",
    totalSectionCount: 10,
    maxTotalSections: 32,
  };
  assert.equal(getSectionTypeDisableReason("banner", okCtx), null);

  const pageFull = getSectionTypeDisableReason("banner", {
    ...okCtx,
    pageSectionCount: 8,
    pageMaxSections: 8,
    pageLabel: "Giỏ hàng",
  });
  assert.ok(pageFull && pageFull.includes("8") && pageFull.includes("Giỏ hàng"));

  const totalFull = getSectionTypeDisableReason("banner", {
    ...okCtx,
    totalSectionCount: 32,
  });
  assert.ok(totalFull && totalFull.includes("32"));

  const disallowed = getSectionTypeDisableReason("hero", {
    ...okCtx,
    allowedTypes: ["banner", "text"],
  });
  assert.ok(disallowed && disallowed.includes("Không hỗ trợ"));
});

test("G1: adjacentSectionIdAfterDelete selects next, or previous at end, or null when empty/missing", () => {
  const sections = [{ id: "hero-1" }, { id: "featured-1" }, { id: "banner-1" }];

  // Middle -> next section
  assert.equal(adjacentSectionIdAfterDelete(sections, "featured-1"), "banner-1");
  // Last -> previous section
  assert.equal(adjacentSectionIdAfterDelete(sections, "banner-1"), "featured-1");
  // First -> next section
  assert.equal(adjacentSectionIdAfterDelete(sections, "hero-1"), "featured-1");
  // Only one section -> null
  assert.equal(adjacentSectionIdAfterDelete([{ id: "only-1" }], "only-1"), null);
  // Missing id -> null
  assert.equal(adjacentSectionIdAfterDelete(sections, "missing-id"), null);
  assert.equal(adjacentSectionIdAfterDelete([], "hero-1"), null);
});
