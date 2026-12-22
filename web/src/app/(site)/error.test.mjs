// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test "src/app/(site)/error.test.mjs"
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";
import React from "react";
import ts from "typescript";

const PAGE_URL = new URL("./error.tsx", import.meta.url).href;
const STUBS = {
  "@/components/app/ErrorState": "export function ErrorState() { return null; }",
  "@/components/ui/ui-scope": "export function UiScope() { return null; }",
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier in STUBS) return { url: `stub:${specifier}`, shortCircuit: true };
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith("stub:")) {
      return { format: "module", source: STUBS[url.slice(5)], shortCircuit: true };
    }
    if (url === PAGE_URL) {
      const { outputText } = ts.transpileModule(readFileSync(new URL(url), "utf8"), {
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.React,
          esModuleInterop: true,
        },
      });
      return { format: "module", source: outputText, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const { default: SiteError } = await import(PAGE_URL);

function findRetry(node) {
  if (!React.isValidElement(node)) return undefined;
  if (node.props.onRetry) return node.props.onRetry;
  return React.Children.toArray(node.props.children).map(findRetry).find(Boolean);
}

test("the storefront busy page asks the server again when the visitor presses retry", (t) => {
  let reloads = 0;
  globalThis.window = { location: { reload: () => reloads++ } };
  t.after(() => delete globalThis.window);

  // reset() alone only draws the failed server result again.
  findRetry(SiteError({ error: new Error("busy"), reset: () => {} }))();

  assert.equal(reloads, 1);
});
