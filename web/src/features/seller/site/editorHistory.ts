// Pure undo/redo history reducer (U5) for Seller Site Editor `config` state:
// bounded past/present/future stack (50 steps), 800ms coalesce window by coalesceKey,
// and keyboard shortcut guards for editable fields.

export const MAX_HISTORY_STEPS = 50;
export const HISTORY_COALESCE_WINDOW_MS = 800;

export interface EditorHistoryState<T> {
  past: T[];
  present: T;
  future: T[];
  lastCoalesceKey: string | null;
  lastPushAt: number | null;
  presentTag: string | null;
}

export interface PushHistoryOptions {
  coalesceKey?: string;
  now?: number;
  maxSteps?: number;
  tag?: string;
}

export function createEditorHistory<T>(present: T): EditorHistoryState<T> {
  return {
    past: [],
    present,
    future: [],
    lastCoalesceKey: null,
    lastPushAt: null,
    presentTag: null,
  };
}

export function resetHistory<T>(present: T): EditorHistoryState<T> {
  return createEditorHistory(present);
}

export function pushHistory<T>(
  state: EditorHistoryState<T>,
  next: T,
  opts: PushHistoryOptions = {}
): EditorHistoryState<T> {
  if (Object.is(next, state.present)) {
    return state;
  }

  const maxSteps = opts.maxSteps ?? MAX_HISTORY_STEPS;
  const coalesceKey = opts.coalesceKey?.trim() || null;
  const now = typeof opts.now === "number" ? opts.now : Date.now();

  const shouldCoalesce =
    coalesceKey !== null &&
    state.past.length > 0 &&
    state.lastCoalesceKey === coalesceKey &&
    state.lastPushAt !== null &&
    now - state.lastPushAt >= 0 &&
    now - state.lastPushAt <= HISTORY_COALESCE_WINDOW_MS;

  if (shouldCoalesce) {
    return {
      past: state.past,
      present: next,
      future: [],
      lastCoalesceKey: coalesceKey,
      lastPushAt: now,
      presentTag: null,
    };
  }

  const appended = [...state.past, state.present];
  const nextPast =
    appended.length > maxSteps ? appended.slice(appended.length - maxSteps) : appended;

  return {
    past: nextPast,
    present: next,
    future: [],
    lastCoalesceKey: coalesceKey,
    lastPushAt: coalesceKey ? now : null,
    presentTag: opts.tag ?? null,
  };
}

export function undoHistory<T>(
  state: EditorHistoryState<T>,
  maxSteps = MAX_HISTORY_STEPS
): EditorHistoryState<T> {
  if (state.past.length === 0) return state;
  const previous = state.past[state.past.length - 1];
  const nextPast = state.past.slice(0, -1);
  const nextFuture = [state.present, ...state.future].slice(0, maxSteps);
  return {
    past: nextPast,
    present: previous,
    future: nextFuture,
    lastCoalesceKey: null,
    lastPushAt: null,
    presentTag: null,
  };
}

export function redoHistory<T>(
  state: EditorHistoryState<T>,
  maxSteps = MAX_HISTORY_STEPS
): EditorHistoryState<T> {
  if (state.future.length === 0) return state;
  const [nextPresent, ...restFuture] = state.future;
  const appended = [...state.past, state.present];
  const nextPast =
    appended.length > maxSteps ? appended.slice(appended.length - maxSteps) : appended;
  return {
    past: nextPast,
    present: nextPresent,
    future: restFuture,
    lastCoalesceKey: null,
    lastPushAt: null,
    presentTag: null,
  };
}

/** Updates `present` in place without resetting undo/redo stacks (e.g. server response after Save Draft). */
export function replaceHistoryPresent<T>(
  state: EditorHistoryState<T>,
  present: T
): EditorHistoryState<T> {
  if (Object.is(present, state.present)) return state;
  return {
    ...state,
    present,
    lastCoalesceKey: null,
    lastPushAt: null,
  };
}

export function canUndoHistory<T>(state: EditorHistoryState<T>): boolean {
  return state.past.length > 0;
}

export function canRedoHistory<T>(state: EditorHistoryState<T>): boolean {
  return state.future.length > 0;
}

export type EditorHistoryAction<T> =
  | {
      type: "push";
      next: T | ((prev: T) => T);
      coalesceKey?: string;
      now?: number;
      tag?: string;
    }
  | { type: "undo" }
  | { type: "undoIfTag"; tag: string }
  | { type: "redo" }
  | { type: "reset"; present: T }
  | { type: "replacePresent"; present: T };

export function editorHistoryReducer<T>(
  state: EditorHistoryState<T>,
  action: EditorHistoryAction<T>
): EditorHistoryState<T> {
  switch (action.type) {
    case "push": {
      const nextValue =
        typeof action.next === "function"
          ? (action.next as (prev: T) => T)(state.present)
          : action.next;
      return pushHistory(state, nextValue, {
        coalesceKey: action.coalesceKey,
        now: action.now,
        tag: action.tag,
      });
    }
    case "undo":
      return undoHistory(state);
    case "undoIfTag":
      return state.presentTag === action.tag ? undoHistory(state) : state;
    case "redo":
      return redoHistory(state);
    case "reset":
      return resetHistory(action.present);
    case "replacePresent":
      return replaceHistoryPresent(state, action.present);
  }
}

const EDITABLE_TAG_NAMES = new Set(["INPUT", "TEXTAREA", "SELECT"]);

/**
 * Returns true when focus is inside an editable form control or contenteditable region,
 * so browser-native text undo/redo is preserved instead of editor-level history shortcuts.
 */
export function shouldIgnoreHistoryShortcutTarget(
  target:
    | {
        tagName?: string | null;
        isContentEditable?: boolean | null;
      }
    | null
    | undefined
): boolean {
  if (!target) return false;
  if (target.isContentEditable) return true;
  const tag = (target.tagName ?? "").trim().toUpperCase();
  return EDITABLE_TAG_NAMES.has(tag);
}

/** Resolves ⌘Z / Ctrl+Z -> undo and ⌘⇧Z / Ctrl+Shift+Z / Ctrl+Y -> redo. */
export function resolveHistoryShortcutAction(event: {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  isComposing?: boolean;
}): "undo" | "redo" | null {
  if (event.isComposing || event.altKey) return null;
  const hasMod = event.metaKey || event.ctrlKey;
  if (!hasMod) return null;

  const key = event.key.toLowerCase();
  if (key === "z") {
    return event.shiftKey ? "redo" : "undo";
  }
  if (key === "y" && event.ctrlKey && !event.metaKey && !event.shiftKey) {
    return "redo";
  }
  return null;
}
