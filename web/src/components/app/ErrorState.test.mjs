// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/components/app/ErrorState.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const WEB_SRC = resolve(__dirname, "../..");

globalThis.__NM_ERROR_STATE_REACT__ = React;

const VIRTUAL_MODULES = {
  "virtual:next-link": `
    const React = globalThis.__NM_ERROR_STATE_REACT__;
    export default function Link({ href, children, ...rest }) {
      return React.createElement("a", { href, ...rest }, children);
    }
  `,
  "virtual:lucide-react": `
    const React = globalThis.__NM_ERROR_STATE_REACT__;
    export function AlertCircle(props) {
      return React.createElement("svg", { "data-icon": "alert-circle", ...props });
    }
  `,
  "virtual:ui-button": `
    const React = globalThis.__NM_ERROR_STATE_REACT__;
    export function Button({ asChild, children, ...rest }) {
      if (asChild && React.isValidElement(children)) {
        return React.cloneElement(children, rest);
      }
      return React.createElement("button", rest, children);
    }
  `,
  "virtual:lib-utils": `
    export function cn(...inputs) {
      return inputs.filter(Boolean).join(" ");
    }
  `,
};

const ERROR_STATE_URL = pathToFileURL(resolve(__dirname, "ErrorState.tsx")).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "next/link") return { url: "virtual:next-link", shortCircuit: true };
    if (specifier === "lucide-react") return { url: "virtual:lucide-react", shortCircuit: true };
    if (specifier === "@/components/ui/button") {
      return { url: "virtual:ui-button", shortCircuit: true };
    }
    if (specifier === "@/lib/utils") return { url: "virtual:lib-utils", shortCircuit: true };
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url in VIRTUAL_MODULES) {
      return { format: "module", source: VIRTUAL_MODULES[url], shortCircuit: true };
    }
    if (url === ERROR_STATE_URL) {
      const source = readFileSync(fileURLToPath(url), "utf8");
      const out = ts.transpileModule(source, {
        fileName: fileURLToPath(url),
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.React,
          esModuleInterop: true,
        },
      });
      return { format: "module", source: out.outputText, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const { ErrorState } = await import(ERROR_STATE_URL);

test("ErrorState renders h3 by default and supports h1/h2 with identical heading styling", () => {
  const defaultHtml = renderToStaticMarkup(
    React.createElement(ErrorState, {
      title: "Không thể tải dữ liệu",
      description: "Vui lòng thử lại sau.",
      retryHref: "/seller",
    })
  );
  assert.match(
    defaultHtml,
    /<h3 class="text-sm font-semibold text-foreground">Không thể tải dữ liệu<\/h3>/
  );
  assert.equal(/<h1\b/.test(defaultHtml), false);

  const h1Html = renderToStaticMarkup(
    React.createElement(ErrorState, {
      headingAs: "h1",
      title: "Không thể xác minh phiên người bán",
      description: "Quá nhiều yêu cầu.",
      retryHref: "/seller",
    })
  );
  assert.match(
    h1Html,
    /<h1 class="text-sm font-semibold text-foreground">Không thể xác minh phiên người bán<\/h1>/
  );
  assert.equal(/<h3\b/.test(h1Html), false);

  const h2Html = renderToStaticMarkup(
    React.createElement(ErrorState, {
      headingAs: "h2",
      title: "Lỗi mục con",
      description: "Thử lại sau.",
    })
  );
  assert.match(h2Html, /<h2 class="text-sm font-semibold text-foreground">Lỗi mục con<\/h2>/);
  assert.equal(/<h3\b/.test(h2Html), false);
});

test("Full-page ErrorState boundaries emit exactly one h1", () => {
  const sellerLayout = readFileSync(resolve(WEB_SRC, "app/(seller)/layout.tsx"), "utf8");
  assert.match(
    sellerLayout,
    /<ErrorState[\s\S]*?headingAs="h1"[\s\S]*?title="Không thể xác minh phiên người bán"/
  );

  const orderDetailView = readFileSync(
    resolve(WEB_SRC, "features/account/OrderDetailClientView.tsx"),
    "utf8"
  );
  assert.match(
    orderDetailView,
    /<ErrorState[\s\S]*?headingAs="h1"[\s\S]*?title="Không thể tải chi tiết đơn hàng"/
  );

  // Admin layout and site error boundary already render a standalone <h1> above <ErrorState>,
  // so their ErrorState keeps default h3 to avoid duplicate <h1> headings.
  const adminLayout = readFileSync(resolve(WEB_SRC, "app/(admin)/layout.tsx"), "utf8");
  assert.match(adminLayout, /<h1\b[^>]*>[\s\S]*?Trang quản trị NexusMart[\s\S]*?<\/h1>/);
  assert.equal(adminLayout.includes('headingAs="h1"'), false);

  const siteError = readFileSync(resolve(WEB_SRC, "app/(site)/error.tsx"), "utf8");
  assert.match(siteError, /<h1\b[^>]*>[\s\S]*?Hệ thống đang tạm bận[\s\S]*?<\/h1>/);
  assert.equal(siteError.includes('headingAs="h1"'), false);
});
