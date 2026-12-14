#!/usr/bin/env node
// Ponytail patch for Next.js 15.5.x (bundled React 19.2.0-canary-0bdb9206-20250818):
// App Router bundles its own compiled react-dom in `next/dist/compiled/react-dom/cjs/` where
// `replayBeginWork` (`case 5` / HostComponent) resets hooks and replays `beginWork` without
// rewinding `hydrationParentFiber` and `nextHydratableInstance` back to `fiber.stateNode`.
// When a HostComponent suspends on a deferred RSC Flight child (`$L<hex>`) during streaming
// hydration and resumes in the immediate replay window, `canHydrateInstance` compares the
// host tag against its own first child and throws React error #418 (`args[]=HTML`).
// This script backports the exact React 19.3.1 `case 5` cursor rewind into all 4 client/profiling
// bundles. Remove this script (and its `package.json` postinstall hook + `web/Dockerfile` COPY)
// once upgrading to a Next.js release whose bundled React already contains this fix.

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

export const WEB_DIR = resolve(__dirname, "..");
export const NEXT_REACT_DOM_CJS_DIR = resolve(
  WEB_DIR,
  "node_modules/next/dist/compiled/react-dom/cjs"
);

export const NEXT_REACT_DOM_CLIENT_FILES = [
  "react-dom-client.production.js",
  "react-dom-client.development.js",
  "react-dom-profiling.profiling.js",
  "react-dom-profiling.development.js",
];

export const NEXT_REACT_DOM_CLIENT_PATHS = NEXT_REACT_DOM_CLIENT_FILES.map((file) =>
  resolve(NEXT_REACT_DOM_CJS_DIR, file)
);

const UNPATCHED_CASE5_PATTERN =
  /(^[ \t]*case 5:\r?\n([ \t]*)resetHooksOnUnwind\(([A-Za-z_$][\w$]*)\);)(\r?\n[ \t]*default:\r?\n[ \t]*unwindInterruptedWork\([^,]+,\s*\3\))/gm;

const PATCHED_CASE5_PATTERN =
  /^[ \t]*case 5:\r?\n[ \t]*resetHooksOnUnwind\(([A-Za-z_$][\w$]*)\);[\s\S]{1,600}?hydrationParentFiber[\s\S]{1,600}?nextHydratableInstance[\s\S]{1,200}?\r?\n[ \t]*default:\r?\n[ \t]*unwindInterruptedWork\([^,]+,\s*\1\)/gm;

function buildHydrationRewindBlock(indent, fiberVar, eol = "\n") {
  return [
    `${indent}var fiber = ${fiberVar};`,
    `${indent}fiber === hydrationParentFiber &&`,
    `${indent}  (isHydrating`,
    `${indent}    ? (popToNextHostParent(fiber),`,
    `${indent}      5 === fiber.tag &&`,
    `${indent}        null != fiber.stateNode &&`,
    `${indent}        (nextHydratableInstance = fiber.stateNode))`,
    `${indent}    : (popToNextHostParent(fiber), (isHydrating = !0)));`,
  ].join(eol);
}

/**
 * Pure transform for a single `next/dist/compiled/react-dom/cjs/react-dom-*.js` bundle.
 * Inserts the React 19.3.1 `case 5` hydration cursor rewind block into `replayBeginWork`
 * preserving indentation and the file's fiber variable name (`next` or `unitOfWork`).
 * Returns `{ changed: false, content, fiberVar }` when already patched (idempotent or upgraded
 * Next.js), and throws loudly if the target block is missing or ambiguous.
 */
export function patchReactReplayHydrationSource(source, fileLabel = "react-dom bundle") {
  if (typeof source !== "string") {
    throw new TypeError(`${fileLabel} source must be a string`);
  }

  const unpatched = [...source.matchAll(UNPATCHED_CASE5_PATTERN)];
  const patched = [...source.matchAll(PATCHED_CASE5_PATTERN)];

  if (unpatched.length === 1) {
    const hit = unpatched[0];
    const [fullMatch, prefix, indent, fiberVar, suffix] = hit;
    const eol = suffix.startsWith("\r\n") ? "\r\n" : "\n";
    const insertion = `${eol}${buildHydrationRewindBlock(indent, fiberVar, eol)}`;
    const content =
      source.slice(0, hit.index) +
      prefix +
      insertion +
      suffix +
      source.slice(hit.index + fullMatch.length);
    return { changed: true, content, fiberVar };
  }

  if (unpatched.length === 0 && patched.length >= 1) {
    return { changed: false, content: source, fiberVar: patched[0][1] };
  }

  if (unpatched.length === 0) {
    throw new Error(
      `Could not find replayBeginWork \`case 5:\` in ${fileLabel}. ` +
        "Inspect Next.js compiled react-dom internals and remove this patch script if upgrading to Next with patched React."
    );
  }

  throw new Error(
    `Expected exactly 1 unpatched replayBeginWork \`case 5:\` in ${fileLabel}, found ${unpatched.length}. ` +
      "Refusing to apply ambiguous patch; inspect compiled react-dom."
  );
}

export function patchReactReplayHydrationFile(filePath) {
  let source;
  try {
    source = readFileSync(filePath, "utf8");
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Failed to read ${filePath}: ${msg}`, { cause: err });
  }

  const result = patchReactReplayHydrationSource(source, filePath);
  if (result.changed) {
    writeFileSync(filePath, result.content, "utf8");
  }
  return result;
}

export function patchAllReactReplayHydrationFiles(filePaths = NEXT_REACT_DOM_CLIENT_PATHS) {
  const results = [];
  for (const filePath of filePaths) {
    const res = patchReactReplayHydrationFile(filePath);
    results.push({ filePath, changed: res.changed, fiberVar: res.fiberVar });
  }
  return results;
}

const isEntrypoint = typeof process.argv[1] === "string" && resolve(process.argv[1]) === __filename;

if (isEntrypoint) {
  try {
    const results = patchAllReactReplayHydrationFiles(NEXT_REACT_DOM_CLIENT_PATHS);
    for (const { filePath, changed, fiberVar } of results) {
      if (changed) {
        console.log(
          `[patch-next-react-replay-hydration] Patched ${filePath} (added case 5 hydration cursor rewind for \`${fiberVar}\`).`
        );
      } else {
        console.log(`[patch-next-react-replay-hydration] Already patched: ${filePath}`);
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[patch-next-react-replay-hydration] ERROR: ${msg}`);
    process.exit(1);
  }
}
