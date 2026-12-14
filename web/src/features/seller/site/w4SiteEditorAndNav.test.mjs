// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/seller/site/w4SiteEditorAndNav.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { resolveNavigationLinkHref } from "../../site/templateValidator.ts";
import {
  navAvailablePagesForHeader,
  navHasHeaderPageTarget,
  navPlanAddPageToHeader,
} from "./navEditorUtils.ts";
import { validateTemplateDraftClient } from "./siteEditorUtils.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));

test("R6-ui-05: Publish Dialog and Rollback AlertDialog render formError inside destructive Alert", () => {
  // Confirm client draft validation returns a concrete error message when draft is invalid
  const invalidDraftErr = validateTemplateDraftClient("ab", {
    schema_version: 2,
    template_id: "modern-minimal",
    theme: {
      mode: "light",
      accent_color: "#0D7480",
      font_family: "Inter",
    },
    sections: [],
  });
  assert.equal(typeof invalidDraftErr, "string");
  assert.ok(invalidDraftErr && invalidDraftErr.length > 0);

  const src = readFileSync(resolve(__dirname, "SellerSiteEditorClient.tsx"), "utf8");

  const publishStart = src.indexOf("{/* Publish Confirmation Dialog */}");
  const rollbackStart = src.indexOf("{/* Rollback Confirmation AlertDialog */}");
  const leaveStart = src.indexOf("{/* Unsaved Changes Leave-Page Confirmation AlertDialog");
  assert.ok(publishStart > 0 && rollbackStart > publishStart && leaveStart > rollbackStart);

  const publishBlock = src.slice(publishStart, rollbackStart);
  assert.ok(
    publishBlock.includes("{formError && (") &&
      publishBlock.includes('<Alert variant="destructive">') &&
      publishBlock.includes("<AlertDescription>{formError}</AlertDescription>"),
    "Publish DialogContent must render formError inside Alert variant='destructive'"
  );

  const rollbackBlock = src.slice(rollbackStart, leaveStart);
  assert.ok(
    rollbackBlock.includes("{formError && (") &&
      rollbackBlock.includes('<Alert variant="destructive">') &&
      rollbackBlock.includes("<AlertDescription>{formError}</AlertDescription>"),
    "Rollback AlertDialogContent must render formError inside Alert variant='destructive'"
  );
});

test("R6-ui-10: navHasHeaderPageTarget, navAvailablePagesForHeader, and navPlanAddPageToHeader deduplicate by resolved href across builtin and page links", () => {
  const pages = [
    { id: "pg-about", slug: "about", title: "Giới thiệu" },
    { id: "pg-policies", slug: "policies", title: "Chính sách" },
    { id: "pg-guide", slug: "huong-dan-bao-quan", title: "Hướng dẫn bảo quản" },
  ];

  // Default header (empty/undefined) includes builtin "/about" -> "about" must be treated as duplicate
  assert.equal(navHasHeaderPageTarget(undefined, "about"), true);
  assert.equal(navHasHeaderPageTarget([], "about"), true);
  assert.equal(navHasHeaderPageTarget(undefined, "ABOUT"), true);
  assert.equal(navHasHeaderPageTarget(undefined, "policies"), false);
  assert.equal(navHasHeaderPageTarget(undefined, "huong-dan-bao-quan"), false);

  assert.deepEqual(
    navAvailablePagesForHeader(pages, undefined).map((p) => p.slug),
    ["policies", "huong-dan-bao-quan"]
  );
  assert.deepEqual(navPlanAddPageToHeader(undefined, pages, "about"), {
    status: "duplicate",
    pageTitle: "Giới thiệu",
  });

  // Custom header with builtin "/policies" and without "/about" -> blocks "policies", allows "about"
  const customWithPolicies = [
    { id: "nav-1", label: "Sản phẩm", kind: "builtin", target: "/products" },
    { id: "nav-2", label: "Chính sách", kind: "builtin", target: "/policies" },
  ];
  assert.equal(navHasHeaderPageTarget(customWithPolicies, "policies"), true);
  assert.equal(navHasHeaderPageTarget(customWithPolicies, "POLICIES"), true);
  assert.equal(navHasHeaderPageTarget(customWithPolicies, "about"), false);

  assert.deepEqual(
    navAvailablePagesForHeader(pages, customWithPolicies).map((p) => p.slug),
    ["about", "huong-dan-bao-quan"]
  );
  assert.deepEqual(navPlanAddPageToHeader(customWithPolicies, pages, "policies"), {
    status: "duplicate",
    pageTitle: "Chính sách",
  });

  const addedAbout = navPlanAddPageToHeader(customWithPolicies, pages, "about");
  assert.equal(addedAbout.status, "added");
  if (addedAbout.status === "added") {
    const resolvedAboutCount = addedAbout.nextHeader.filter(
      (item) => resolveNavigationLinkHref(item)?.href === "/about"
    ).length;
    assert.equal(resolvedAboutCount, 1);
  }

  // External link with "/about" path must not falsely block internal page "about"
  const externalOnlyHeader = [
    { id: "nav-ext", label: "Blog", kind: "external", target: "https://example.com/about" },
  ];
  assert.equal(navHasHeaderPageTarget(externalOnlyHeader, "about"), false);
  assert.deepEqual(
    navAvailablePagesForHeader(pages, externalOnlyHeader).map((p) => p.slug),
    ["about", "policies", "huong-dan-bao-quan"]
  );
});
