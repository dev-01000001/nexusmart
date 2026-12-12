// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/seller/site/editorHistory.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createDefaultTemplateConfig } from "./siteEditorUtils.ts";
import { createDraftSnapshot, isDraftDirty } from "./siteEditorState.ts";
import {
  HISTORY_COALESCE_WINDOW_MS,
  MAX_HISTORY_STEPS,
  canRedoHistory,
  canUndoHistory,
  createEditorHistory,
  editorHistoryReducer,
  pushHistory,
  redoHistory,
  replaceHistoryPresent,
  resetHistory,
  resolveHistoryShortcutAction,
  shouldIgnoreHistoryShortcutTarget,
  undoHistory,
} from "./editorHistory.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));

test("U5: push, undo, and redo traverse history cleanly", () => {
  let state = createEditorHistory("v0");
  assert.equal(canUndoHistory(state), false);
  assert.equal(canRedoHistory(state), false);

  state = pushHistory(state, "v1");
  state = pushHistory(state, "v2");
  assert.deepEqual(state.past, ["v0", "v1"]);
  assert.equal(state.present, "v2");
  assert.deepEqual(state.future, []);
  assert.equal(canUndoHistory(state), true);
  assert.equal(canRedoHistory(state), false);

  state = undoHistory(state);
  assert.equal(state.present, "v1");
  assert.deepEqual(state.past, ["v0"]);
  assert.deepEqual(state.future, ["v2"]);
  assert.equal(canRedoHistory(state), true);

  state = undoHistory(state);
  assert.equal(state.present, "v0");
  assert.deepEqual(state.past, []);
  assert.deepEqual(state.future, ["v1", "v2"]);

  // Extra undo at start is a no-op
  assert.equal(undoHistory(state), state);

  state = redoHistory(state);
  assert.equal(state.present, "v1");
  assert.deepEqual(state.past, ["v0"]);
  assert.deepEqual(state.future, ["v2"]);

  state = redoHistory(state);
  assert.equal(state.present, "v2");
  assert.deepEqual(state.future, []);

  // Extra redo at end is a no-op
  assert.equal(redoHistory(state), state);
});

test("U5: push after undo clears future", () => {
  let state = createEditorHistory("a");
  state = pushHistory(state, "b");
  state = pushHistory(state, "c");
  state = undoHistory(state);
  assert.equal(state.present, "b");
  assert.deepEqual(state.future, ["c"]);

  state = pushHistory(state, "d");
  assert.equal(state.present, "d");
  assert.deepEqual(state.past, ["a", "b"]);
  assert.deepEqual(state.future, []);
});

test("U5: coalesces consecutive pushes with same coalesceKey within 800ms, splits on different key or > 800ms", () => {
  let state = createEditorHistory("Shop");

  // Rapid typing on same field within 800ms -> coalesced into 1 undo step
  state = pushHistory(state, "Shop A", { coalesceKey: "theme:brand_name", now: 1000 });
  state = pushHistory(state, "Shop AB", { coalesceKey: "theme:brand_name", now: 1300 });
  state = pushHistory(state, "Shop ABC", {
    coalesceKey: "theme:brand_name",
    now: 1300 + HISTORY_COALESCE_WINDOW_MS,
  });
  assert.deepEqual(state.past, ["Shop"]);
  assert.equal(state.present, "Shop ABC");

  // Wait > 800ms with same key -> starts a new step
  state = pushHistory(state, "Shop ABCD", {
    coalesceKey: "theme:brand_name",
    now: 1300 + HISTORY_COALESCE_WINDOW_MS + HISTORY_COALESCE_WINDOW_MS + 1,
  });
  assert.deepEqual(state.past, ["Shop", "Shop ABC"]);
  assert.equal(state.present, "Shop ABCD");

  // Different coalesceKey immediately -> starts a new step
  state = pushHistory(state, "Shop ABCD!", {
    coalesceKey: "theme:tagline",
    now: 1300 + HISTORY_COALESCE_WINDOW_MS + HISTORY_COALESCE_WINDOW_MS + 50,
  });
  assert.deepEqual(state.past, ["Shop", "Shop ABC", "Shop ABCD"]);
  assert.equal(state.present, "Shop ABCD!");

  // After undo, next push with same key must NOT coalesce into pre-undo step
  state = undoHistory(state);
  state = pushHistory(state, "Shop ABCD?", {
    coalesceKey: "theme:tagline",
    now: 1300 + HISTORY_COALESCE_WINDOW_MS + HISTORY_COALESCE_WINDOW_MS + 60,
  });
  assert.deepEqual(state.past, ["Shop", "Shop ABC", "Shop ABCD"]);
  assert.equal(state.present, "Shop ABCD?");
});

test("U5: enforces 50-step maximum past history", () => {
  let state = createEditorHistory(0);
  for (let i = 1; i <= MAX_HISTORY_STEPS + 15; i++) {
    state = pushHistory(state, i);
  }
  assert.equal(state.past.length, MAX_HISTORY_STEPS);
  assert.equal(state.present, MAX_HISTORY_STEPS + 15);
  assert.equal(state.past[0], 15);
  assert.equal(state.past[state.past.length - 1], MAX_HISTORY_STEPS + 14);
});

test("U5: reset clears past/future while replacePresent preserves undo/redo stacks", () => {
  let state = createEditorHistory("init");
  state = pushHistory(state, "edit-1");
  state = pushHistory(state, "edit-2");
  state = undoHistory(state);

  // replacePresent (used after Save Draft) keeps past and future intact
  const afterSave = replaceHistoryPresent(state, "edit-1-normalized");
  assert.equal(afterSave.present, "edit-1-normalized");
  assert.deepEqual(afterSave.past, ["init"]);
  assert.deepEqual(afterSave.future, ["edit-2"]);

  // reset (used after apply-template / rollback / discard) wipes past and future
  const afterReset = resetHistory("template-fresh");
  assert.equal(afterReset.present, "template-fresh");
  assert.deepEqual(afterReset.past, []);
  assert.deepEqual(afterReset.future, []);
});

test("U5 + B2: undoing all edits back to saved snapshot automatically turns dirty off", () => {
  const baseCfg = createDefaultTemplateConfig("Xưởng Gốm Bát Tràng");
  const saved = createDraftSnapshot("gom-bat-trang", baseCfg);

  let history = createEditorHistory(baseCfg);
  assert.equal(isDraftDirty(saved, { subdomain: "gom-bat-trang", config: history.present }), false);

  history = editorHistoryReducer(history, {
    type: "push",
    next: (prev) => ({
      ...prev,
      theme: { ...prev.theme, accent_color: "#1E5C45" },
    }),
  });
  assert.equal(isDraftDirty(saved, { subdomain: "gom-bat-trang", config: history.present }), true);

  history = editorHistoryReducer(history, {
    type: "push",
    next: (prev) => ({
      ...prev,
      theme: { ...prev.theme, brand_name: "Gốm Bát Tràng 2026" },
    }),
  });
  assert.equal(isDraftDirty(saved, { subdomain: "gom-bat-trang", config: history.present }), true);

  // Undo first edit -> still dirty
  history = editorHistoryReducer(history, { type: "undo" });
  assert.equal(isDraftDirty(saved, { subdomain: "gom-bat-trang", config: history.present }), true);

  // Undo second edit -> back to saved snapshot -> dirty automatically turns false
  history = editorHistoryReducer(history, { type: "undo" });
  assert.equal(isDraftDirty(saved, { subdomain: "gom-bat-trang", config: history.present }), false);
});

test("U5: shouldIgnoreHistoryShortcutTarget ignores input, textarea, select, and contenteditable", () => {
  assert.equal(
    shouldIgnoreHistoryShortcutTarget({ tagName: "INPUT", isContentEditable: false }),
    true
  );
  assert.equal(
    shouldIgnoreHistoryShortcutTarget({ tagName: "input", isContentEditable: false }),
    true
  );
  assert.equal(
    shouldIgnoreHistoryShortcutTarget({ tagName: "TEXTAREA", isContentEditable: false }),
    true
  );
  assert.equal(
    shouldIgnoreHistoryShortcutTarget({ tagName: "SELECT", isContentEditable: false }),
    true
  );
  assert.equal(
    shouldIgnoreHistoryShortcutTarget({ tagName: "DIV", isContentEditable: true }),
    true
  );
  assert.equal(
    shouldIgnoreHistoryShortcutTarget({ tagName: "SPAN", isContentEditable: true }),
    true
  );

  // Non-editable elements should NOT be ignored
  assert.equal(
    shouldIgnoreHistoryShortcutTarget({ tagName: "DIV", isContentEditable: false }),
    false
  );
  assert.equal(
    shouldIgnoreHistoryShortcutTarget({ tagName: "BUTTON", isContentEditable: false }),
    false
  );
  assert.equal(
    shouldIgnoreHistoryShortcutTarget({ tagName: "BODY", isContentEditable: false }),
    false
  );
  assert.equal(shouldIgnoreHistoryShortcutTarget(null), false);
});

test("U5: resolveHistoryShortcutAction handles Cmd/Ctrl+Z, Cmd/Ctrl+Shift+Z, and Ctrl+Y", () => {
  const base = {
    key: "z",
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    isComposing: false,
  };

  assert.equal(resolveHistoryShortcutAction({ ...base, metaKey: true }), "undo");
  assert.equal(resolveHistoryShortcutAction({ ...base, ctrlKey: true }), "undo");
  assert.equal(resolveHistoryShortcutAction({ ...base, metaKey: true, shiftKey: true }), "redo");
  assert.equal(resolveHistoryShortcutAction({ ...base, ctrlKey: true, shiftKey: true }), "redo");
  assert.equal(
    resolveHistoryShortcutAction({ ...base, key: "Z", ctrlKey: true, shiftKey: true }),
    "redo"
  );
  assert.equal(resolveHistoryShortcutAction({ ...base, key: "y", ctrlKey: true }), "redo");

  // Ignored combinations
  assert.equal(resolveHistoryShortcutAction(base), null);
  assert.equal(resolveHistoryShortcutAction({ ...base, metaKey: true, altKey: true }), null);
  assert.equal(resolveHistoryShortcutAction({ ...base, ctrlKey: true, isComposing: true }), null);
  assert.equal(resolveHistoryShortcutAction({ ...base, key: "y", metaKey: true }), null);
});

// --- U5-T1: Tagged undo (undoIfTag) for delete-section toast ---

test("U5-T1 (1): push with tag t1 then undoIfTag t1 reverts to state before push", () => {
  let state = createEditorHistory(["hero", "banner", "footer"]);
  assert.equal(state.presentTag, null);

  state = editorHistoryReducer(state, {
    type: "push",
    next: ["hero", "footer"],
    tag: "t1",
  });
  assert.equal(state.presentTag, "t1");
  assert.deepEqual(state.present, ["hero", "footer"]);

  state = editorHistoryReducer(state, { type: "undoIfTag", tag: "t1" });
  assert.deepEqual(state.present, ["hero", "banner", "footer"]);
  assert.equal(state.presentTag, null);
});

test("U5-T1 (2): push with tag t1, then push another untagged step, then undoIfTag t1 leaves state unchanged", () => {
  let state = createEditorHistory(["hero", "banner", "footer"]);
  state = editorHistoryReducer(state, {
    type: "push",
    next: ["hero", "footer"],
    tag: "t1",
  });
  const afterSecondEdit = editorHistoryReducer(state, {
    type: "push",
    next: ["footer", "hero"],
  });
  assert.equal(afterSecondEdit.presentTag, null);

  const afterStaleUndo = editorHistoryReducer(afterSecondEdit, { type: "undoIfTag", tag: "t1" });
  assert.equal(afterStaleUndo, afterSecondEdit);
  assert.deepEqual(afterStaleUndo.present, ["footer", "hero"]);
});

test("U5-T1 (3): push with tag t1, undo, redo, then undoIfTag t1 leaves state unchanged", () => {
  let state = createEditorHistory(["hero", "banner"]);
  state = editorHistoryReducer(state, {
    type: "push",
    next: ["hero"],
    tag: "t1",
  });
  state = editorHistoryReducer(state, { type: "undo" });
  assert.equal(state.presentTag, null);

  const afterRedo = editorHistoryReducer(state, { type: "redo" });
  assert.equal(afterRedo.presentTag, null);
  assert.deepEqual(afterRedo.present, ["hero"]);

  const afterUndoIfTag = editorHistoryReducer(afterRedo, { type: "undoIfTag", tag: "t1" });
  assert.equal(afterUndoIfTag, afterRedo);
  assert.deepEqual(afterUndoIfTag.present, ["hero"]);
});

test("U5-T1 (4): push with tag t1, replacePresent (Save Draft), then undoIfTag t1 still undoes", () => {
  let state = createEditorHistory(["hero", "banner"]);
  state = editorHistoryReducer(state, {
    type: "push",
    next: ["hero"],
    tag: "t1",
  });
  state = editorHistoryReducer(state, {
    type: "replacePresent",
    present: ["hero-saved"],
  });
  assert.equal(state.presentTag, "t1");

  const afterUndo = editorHistoryReducer(state, { type: "undoIfTag", tag: "t1" });
  assert.deepEqual(afterUndo.present, ["hero", "banner"]);
  assert.equal(afterUndo.presentTag, null);
});

test("U5-T1: coalesced push clears presentTag and no-op push preserves presentTag", () => {
  const initial = ["a"];
  let state = createEditorHistory(initial);
  const next1 = ["a", "b"];
  state = pushHistory(state, next1, { coalesceKey: "k", tag: "t1", now: 1000 });
  assert.equal(state.presentTag, "t1");

  // No-op push (Object.is equal) keeps state & presentTag unchanged
  const same = pushHistory(state, next1, { coalesceKey: "k", now: 1100 });
  assert.equal(same, state);
  assert.equal(same.presentTag, "t1");

  // Coalesced push clears presentTag
  const coalesced = pushHistory(state, ["a", "b", "c"], {
    coalesceKey: "k",
    tag: "t2",
    now: 1200,
  });
  assert.equal(coalesced.presentTag, null);
});

test("U5-T1 regression: handleDeleteSection tags history push and guards toast undo via undoIfTag", () => {
  const src = readFileSync(resolve(__dirname, "SellerSiteEditorClient.tsx"), "utf8");
  const start = src.indexOf("const handleDeleteSection");
  const end = src.indexOf("const handleUndoApplyTemplate");
  assert.ok(start > 0 && end > start, "locate handleDeleteSection in SellerSiteEditorClient.tsx");
  const block = src.slice(start, end);

  assert.equal(
    block.includes('{ type: "undo" }'),
    false,
    "handleDeleteSection toast must not dispatch untagged undo"
  );
  assert.ok(
    block.includes('type: "undoIfTag"'),
    "handleDeleteSection toast must dispatch undoIfTag"
  );
  assert.ok(
    block.includes("presentTagRef.current"),
    "handleDeleteSection toast must check presentTagRef before undoing or selecting deleted section"
  );
  assert.ok(
    block.includes(
      "Không hoàn tác được vì đã có thay đổi khác sau khi xóa khối. Dùng nút Hoàn tác trên thanh công cụ để quay lại từng bước."
    ),
    "handleDeleteSection must notify seller when tag no longer matches"
  );
});
