#!/usr/bin/env node
// ponytail: vá tạm lỗi Next 15.5 (finalize không await khi middleware Node), bỏ script khi lên Next ≥ 16.

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

export const WEB_DIR = resolve(__dirname, "..");
export const NEXT_SERVER_PATH = resolve(WEB_DIR, "node_modules/next/dist/server/next-server.js");

const FINALIZE_CALL_PATTERN = /(?<![\w$.])(?:(await\s+))?requestData\.body\.finalize\(\);/g;

/**
 * Pure transform for `next/dist/server/next-server.js`.
 * Awaits the single unawaited `requestData.body.finalize();` call while preserving
 * indentation, returns `{ changed: false, content }` when already patched, and throws
 * loudly if the target call is missing or appears more than once unawaited.
 */
export function patchNextServerSource(source) {
  if (typeof source !== "string") {
    throw new TypeError("next-server.js source must be a string");
  }

  const unawaited = [];
  const awaited = [];

  for (const match of source.matchAll(FINALIZE_CALL_PATTERN)) {
    if (match[1]) {
      awaited.push(match);
    } else {
      unawaited.push(match);
    }
  }

  if (unawaited.length === 1) {
    const hit = unawaited[0];
    const content = `${source.slice(0, hit.index)}await ${source.slice(hit.index)}`;
    return { changed: true, content };
  }

  if (unawaited.length === 0 && awaited.length >= 1) {
    return { changed: false, content: source };
  }

  if (unawaited.length === 0) {
    throw new Error(
      "Could not find `requestData.body.finalize();` in next-server.js. " +
        "Inspect Next.js internals and remove this patch script if upgrading to Next >= 16."
    );
  }

  throw new Error(
    `Expected exactly 1 unawaited \`requestData.body.finalize();\` in next-server.js, found ${unawaited.length}. ` +
      "Refusing to apply ambiguous patch; inspect next-server.js."
  );
}

export function patchNextServerFile(filePath = NEXT_SERVER_PATH) {
  let source;
  try {
    source = readFileSync(filePath, "utf8");
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Failed to read ${filePath}: ${msg}`, { cause: err });
  }

  const result = patchNextServerSource(source);
  if (result.changed) {
    writeFileSync(filePath, result.content, "utf8");
  }
  return result;
}

const isEntrypoint = typeof process.argv[1] === "string" && resolve(process.argv[1]) === __filename;

if (isEntrypoint) {
  try {
    const { changed } = patchNextServerFile(NEXT_SERVER_PATH);
    if (changed) {
      console.log(
        `[patch-next-middleware-body] Patched ${NEXT_SERVER_PATH} (added await to requestData.body.finalize()).`
      );
    } else {
      console.log(`[patch-next-middleware-body] Already patched: ${NEXT_SERVER_PATH}`);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[patch-next-middleware-body] ERROR: ${msg}`);
    process.exit(1);
  }
}
