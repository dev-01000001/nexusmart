// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/assistant/previewLinks.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { renderAssistantMarkdown } from "./assistantMarkdown.ts";
import { resolvePreviewHref } from "./previewLinks.ts";

test("resolvePreviewHref resolves site-relative paths against published http and https site URLs", () => {
  assert.equal(
    resolvePreviewHref("/products/ao-thun?x=1#y", "http://sai-gon.nexusmart.localhost:43000"),
    "http://sai-gon.nexusmart.localhost:43000/products/ao-thun?x=1#y"
  );

  // Trailing slash on site URL is handled cleanly without doubling slashes.
  assert.equal(
    resolvePreviewHref("/products/ao-thun?x=1#y", "http://sai-gon.nexusmart.localhost:43000/"),
    "http://sai-gon.nexusmart.localhost:43000/products/ao-thun?x=1#y"
  );
  assert.equal(
    resolvePreviewHref("/", "http://sai-gon.nexusmart.localhost:43000/"),
    "http://sai-gon.nexusmart.localhost:43000/"
  );

  // HTTPS site preserves https scheme and handles trailing slash / base path.
  assert.equal(
    resolvePreviewHref("/orders/ord-42", "https://sai-gon.nexusmart.vn"),
    "https://sai-gon.nexusmart.vn/orders/ord-42"
  );
  assert.equal(
    resolvePreviewHref("/policies#info-policies", "https://sai-gon.nexusmart.vn/"),
    "https://sai-gon.nexusmart.vn/policies#info-policies"
  );
  assert.equal(
    resolvePreviewHref("/products/ao-polo", "https://sai-gon.nexusmart.vn/ignored/base"),
    "https://sai-gon.nexusmart.vn/products/ao-polo"
  );
});

test("resolvePreviewHref returns null when no site URL or invalid site URL is provided", () => {
  const validHref = "/products/ao-thun";
  assert.equal(resolvePreviewHref(validHref, ""), null);
  assert.equal(resolvePreviewHref(validHref, "   "), null);
  assert.equal(resolvePreviewHref(validHref, "javascript:alert(1)"), null);
  assert.equal(resolvePreviewHref(validHref, "ftp://x"), null);
  assert.equal(resolvePreviewHref(validHref, "not a url"), null);
  assert.equal(resolvePreviewHref(validHref, "data:text/html,hello"), null);
  assert.equal(resolvePreviewHref(validHref, "/relative/site"), null);
});

test("resolvePreviewHref rejects unsafe or non-site-relative hrefs even with a published site", () => {
  const site = "http://sai-gon.nexusmart.localhost:43000";

  assert.equal(resolvePreviewHref("//evil.com/x", site), null);
  assert.equal(resolvePreviewHref("https://evil.com/x", site), null);
  assert.equal(resolvePreviewHref("http://sai-gon.nexusmart.localhost:43000/products/ao", site), null);
  assert.equal(resolvePreviewHref("javascript:alert(1)", site), null);
  assert.equal(resolvePreviewHref("/\\evil.com", site), null);
  assert.equal(resolvePreviewHref("/products/foo\\bar", site), null);
  assert.equal(resolvePreviewHref("/\t/evil.com", site), null);
  assert.equal(resolvePreviewHref("/\n/evil.com", site), null);
  assert.equal(resolvePreviewHref("", site), null);
  assert.equal(resolvePreviewHref("products/ao-thun", site), null);
  assert.equal(resolvePreviewHref("#info-policies", site), null);
});

test("renderAssistantMarkdown with PreviewLink-shaped LinkComponent outputs external anchor with site and span without site", () => {
  const makeLink = (siteUrl) =>
    function TestPreviewLink({ href, className, children }) {
      const resolved = resolvePreviewHref(href, siteUrl);
      if (!resolved) {
        return h("span", { className }, children);
      }
      return h(
        "a",
        { href: resolved, target: "_blank", rel: "noopener noreferrer", className },
        children
      );
    };

  const md = "Xem [Áo thun](/products/ao-thun?x=1#y) và [Chính sách](/policies/returns).";

  const withSiteHtml = renderToStaticMarkup(
    renderAssistantMarkdown(md, {
      LinkComponent: makeLink("http://sai-gon.nexusmart.localhost:43000"),
      classNames: { link: "text-brand underline" },
    })
  );
  assert.ok(
    withSiteHtml.includes(
      '<a href="http://sai-gon.nexusmart.localhost:43000/products/ao-thun?x=1#y" target="_blank" rel="noopener noreferrer" class="text-brand underline">Áo thun</a>'
    )
  );
  assert.ok(
    withSiteHtml.includes(
      '<a href="http://sai-gon.nexusmart.localhost:43000/policies#info-policies" target="_blank" rel="noopener noreferrer" class="text-brand underline">Chính sách</a>'
    )
  );

  const withoutSiteHtml = renderToStaticMarkup(
    renderAssistantMarkdown(md, {
      LinkComponent: makeLink(""),
      classNames: { link: "text-brand underline" },
    })
  );
  assert.equal(withoutSiteHtml.includes("<a "), false);
  assert.ok(withoutSiteHtml.includes('<span class="text-brand underline">Áo thun</span>'));
  assert.ok(withoutSiteHtml.includes('<span class="text-brand underline">Chính sách</span>'));
});

test("A-8 wiring: seller assistant server page passes published site URL down to SiteAssistantWidget preview links", () => {
  const dir = fileURLToPath(new URL(".", import.meta.url));
  const pageSrc = readFileSync(resolve(dir, "../../app/(seller)/seller/assistant/page.tsx"), "utf8");
  const clientSrc = readFileSync(
    resolve(dir, "../seller/assistant/SellerAssistantClient.tsx"),
    "utf8"
  );
  const settingsSrc = readFileSync(
    resolve(dir, "../seller/assistant/AssistantSettingsTab.tsx"),
    "utf8"
  );
  const widgetSrc = readFileSync(resolve(dir, "SiteAssistantWidget.tsx"), "utf8");

  assert.ok(pageSrc.includes("loadSellerSiteSummaryServer()"));
  assert.ok(pageSrc.includes("previewSiteUrl={site.url}"));
  assert.ok(clientSrc.includes("previewSiteUrl={previewSiteUrl}"));
  assert.ok(settingsSrc.includes("previewSiteUrl={previewSiteUrl}"));

  assert.ok(widgetSrc.includes("resolvePreviewHref"));
  assert.ok(widgetSrc.includes("function PreviewLink("));
  assert.ok(widgetSrc.includes('target="_blank"'));
  assert.ok(widgetSrc.includes('rel="noopener noreferrer"'));
  assert.ok(widgetSrc.includes("LinkComponent: AssistantLink"));
  assert.ok(widgetSrc.includes("const AssistantLink: AssistantLinkComponent = PreviewLink ?? Link;"));
  assert.equal(widgetSrc.includes("<Link\n                                key={prod.id}"), false);
  assert.equal(widgetSrc.includes("<Link\n                                  href={order.href}"), false);
  assert.equal(widgetSrc.includes("<Link\n                                href={cit.href}"), false);
});
