import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const WEB_SRC = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

function resolveTsFile(basePath) {
  for (const candidate of [
    `${basePath}.ts`,
    `${basePath}.tsx`,
    resolve(basePath, "index.ts"),
    resolve(basePath, "index.tsx"),
  ]) {
    if (existsSync(candidate)) return pathToFileURL(candidate).href;
  }
  return null;
}

const VIRTUAL_MODULES = {
  "virtual:next-dynamic": `
    export default function dynamic() {
      return function DynamicStub() { return null; };
    }
  `,
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "next/dynamic") {
      return { shortCircuit: true, url: "virtual:next-dynamic" };
    }
    if (specifier.startsWith("@/")) {
      const resolved = resolveTsFile(resolve(WEB_SRC, specifier.slice(2)));
      if (resolved) return { shortCircuit: true, url: resolved };
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      context.parentURL?.startsWith("file:")
    ) {
      const base = resolve(dirname(fileURLToPath(context.parentURL)), specifier);
      if (!existsSync(base)) {
        const resolved = resolveTsFile(base);
        if (resolved) return { shortCircuit: true, url: resolved };
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url in VIRTUAL_MODULES) {
      return { shortCircuit: true, format: "module", source: VIRTUAL_MODULES[url] };
    }
    if (url.startsWith("file:") && url.endsWith(".tsx")) {
      const src = readFileSync(fileURLToPath(url), "utf8");
      const out = ts.transpileModule(src, {
        compilerOptions: {
          jsx: ts.JsxEmit.ReactJSX,
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ESNext,
        },
        fileName: fileURLToPath(url),
      });
      return { shortCircuit: true, format: "module", source: out.outputText };
    }
    return nextLoad(url, context);
  },
});

const { AccountAddressForm } = await import("./AccountAddressForm.tsx");

const baseProps = {
  defaultRecipientName: "Nguyễn An",
  defaultPhone: "0901234567",
  provinces: [{ code: "79", name: "TP. Hồ Chí Minh" }],
  initialProvinceCode: "79",
  initialWards: [{ code: "26734", name: "Phường Bến Nghé", province_code: "79" }],
  onSaved: () => {},
};

test("B26 AccountAddressForm shows static reference shipping fee by default and hides it when showReferenceShippingFee=false", () => {
  const defaultHtml = renderToStaticMarkup(React.createElement(AccountAddressForm, baseProps));
  assert.match(defaultHtml, /TP\. Hồ Chí Minh/);
  assert.match(defaultHtml, /Phí vận chuyển tham khảo:/);

  const orderEditHtml = renderToStaticMarkup(
    React.createElement(AccountAddressForm, {
      ...baseProps,
      showReferenceShippingFee: false,
    })
  );
  assert.match(orderEditHtml, /TP\. Hồ Chí Minh/);
  assert.doesNotMatch(orderEditHtml, /Phí vận chuyển tham khảo:/);
});
