import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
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

const VIRTUAL_MODULES = {
  "virtual:next-link": `
    import React from "react";
    export default function Link({ href, children, ...rest }) {
      return React.createElement("a", { href, ...rest }, children);
    }
  `,
  "virtual:site-search-bar": `
    import React from "react";
    export function SiteSearchBar({ placeholder }) {
      return React.createElement("input", { type: "search", placeholder });
    }
  `,
};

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

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.startsWith("virtual:")) {
      return nextResolve(specifier, { ...context, parentURL: import.meta.url });
    }
    if (specifier === "next/link") return { shortCircuit: true, url: "virtual:next-link" };
    if (specifier === "@/features/search/SiteSearchBar") {
      return { shortCircuit: true, url: "virtual:site-search-bar" };
    }
    if (specifier.startsWith("@/")) {
      const resolved = resolveTsFile(resolve(WEB_SRC, specifier.slice(2)));
      if (resolved) return nextResolve(resolved, context);
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
      const parentDir = dirname(fileURLToPath(context.parentURL));
      const resolved = resolveTsFile(resolve(parentDir, specifier));
      if (resolved) return nextResolve(resolved, context);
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
          jsx: ts.JsxEmit.React,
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

const { DenseGridHeroSearch } = await import("./DenseGridHeroSearch.tsx");
const { renderHeroSection } = await import("./sections/SiteHeroSection.tsx");

const SAMPLE_CATEGORIES = [
  { slug: "gia-dung", name: "Gia dụng", description: "", featuredImage: "" },
];
const SAMPLE_PRODUCTS = [
  { id: "p-1", slug: "p-1", name: "SP 1", image: "/media/1.webp", colors: [], sizes: [], skus: [] },
  { id: "p-2", slug: "p-2", name: "SP 2", image: "/media/2.webp", colors: [], sizes: [], skus: [] },
];
const SAMPLE_SHOP = { id: "shop-dense", name: "Kho Gia Dụng", description: "", status: "ACTIVE" };
const SAMPLE_SECTION = {
  id: "hero-1",
  type: "hero",
  variant: "compact-bar",
  props: {
    title: "Kho Gia Dụng",
    subtitle: "Hàng sẵn kho",
    cta_label: "Xem",
    cta_href: "/products",
  },
};
const SAMPLE_TPL = {
  schema_version: 2,
  template_id: "dense-grid",
  theme: { brand_name: "Kho Gia Dụng", accent_color: "#0D7480", mode: "light" },
  layout: { archetype: "dense-grid", container_width: "wide", card_style: "dense" },
  sections: [SAMPLE_SECTION],
  pages: {},
};

test("R6-ui-04: renderHeroSection passes productTotal ?? products.length to DenseGridHeroSearch and formats count with formatInt", () => {
  const html = renderToStaticMarkup(
    renderHeroSection(
      SAMPLE_SECTION,
      SAMPLE_TPL,
      SAMPLE_SHOP,
      SAMPLE_PRODUCTS,
      SAMPLE_CATEGORIES,
      true,
      false,
      18900
    )
  );

  assert.equal(html.includes("18.900 sản phẩm sẵn kho"), true);
  assert.equal(html.includes("Tìm nhanh trong 18.900 sản phẩm của Kho Gia Dụng..."), true);
  assert.equal(html.includes("Tất cả (18.900)"), true);
  assert.equal(html.includes("2 sản phẩm sẵn kho"), false);
  assert.equal(html.includes("18900"), false);
});

test("R6-ui-04: renderHeroSection falls back to products.length when productTotal is null or undefined", () => {
  const htmlNull = renderToStaticMarkup(
    renderHeroSection(
      SAMPLE_SECTION,
      SAMPLE_TPL,
      SAMPLE_SHOP,
      SAMPLE_PRODUCTS,
      SAMPLE_CATEGORIES,
      true,
      false,
      null
    )
  );
  assert.equal(htmlNull.includes("2 sản phẩm sẵn kho"), true);
  assert.equal(htmlNull.includes("Tất cả (2)"), true);

  const htmlUndef = renderToStaticMarkup(
    renderHeroSection(
      SAMPLE_SECTION,
      SAMPLE_TPL,
      SAMPLE_SHOP,
      SAMPLE_PRODUCTS,
      SAMPLE_CATEGORIES,
      true,
      false,
      undefined
    )
  );
  assert.equal(htmlUndef.includes("2 sản phẩm sẵn kho"), true);
  assert.equal(htmlUndef.includes("Tất cả (2)"), true);
});

test("R6-ui-04: DenseGridHeroSearch formats productCount with formatInt in live and preview modes", () => {
  const liveHtml = renderToStaticMarkup(
    React.createElement(DenseGridHeroSearch, {
      title: "Kho Gia Dụng",
      brandName: "Kho Gia Dụng",
      shopId: "shop-dense",
      categories: SAMPLE_CATEGORIES,
      productCount: 1200,
      isFirstHeading: true,
      previewMode: false,
    })
  );
  assert.equal(liveHtml.includes("1.200 sản phẩm sẵn kho"), true);
  assert.equal(liveHtml.includes("Tìm nhanh trong 1.200 sản phẩm của Kho Gia Dụng..."), true);
  assert.equal(liveHtml.includes("Tất cả (1.200)"), true);
  assert.equal(liveHtml.includes("1200"), false);

  const previewHtml = renderToStaticMarkup(
    React.createElement(DenseGridHeroSearch, {
      title: "Kho Gia Dụng",
      brandName: "Kho Gia Dụng",
      shopId: "shop-dense",
      categories: SAMPLE_CATEGORIES,
      productCount: 1200,
      isFirstHeading: true,
      previewMode: true,
    })
  );
  assert.equal(previewHtml.includes("1.200 sản phẩm sẵn kho"), true);
  assert.equal(previewHtml.includes("Tất cả (1.200)"), true);
  assert.equal(previewHtml.includes("1200"), false);
});
