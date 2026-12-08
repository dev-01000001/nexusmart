// Unit tests for Task 1 (UC-B12): category suggestion navigation uses category filter instead of ?q=.
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/search/categorySuggestion.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveSearchPropSync, resolveSuggestionNavigationTarget } from "./searchTypes.ts";

test("UC-B12: category suggestion with categorySlug routes to /search?category=<slug> instead of ?q=", () => {
  const catTarget = resolveSuggestionNavigationTarget({
    kind: "category",
    text: "Áo thun nam",
    categorySlug: "ao-thun-nam",
  });
  assert.deepEqual(catTarget, {
    href: "/search?category=ao-thun-nam",
    recordRecentQuery: false,
    queryText: "",
    categorySlug: "ao-thun-nam",
  });

  // Category suggestion without slug gracefully falls back to text search
  const catNoSlug = resolveSuggestionNavigationTarget({
    kind: "category",
    text: "Gốm sứ",
  });
  assert.deepEqual(catNoSlug, {
    href: "/search?q=G%E1%BB%91m%20s%E1%BB%A9",
    recordRecentQuery: true,
    queryText: "Gốm sứ",
  });

  // Product and query suggestions keep ?q= behavior and record recent query
  const prodTarget = resolveSuggestionNavigationTarget({
    kind: "product",
    text: "Ấm trà men lam",
    categorySlug: "am-tra",
  });
  assert.equal(prodTarget.href, "/search?q=%E1%BA%A4m%20tr%C3%A0%20men%20lam");
  assert.equal(prodTarget.recordRecentQuery, true);
  assert.equal(prodTarget.categorySlug, undefined);

  const queryTarget = resolveSuggestionNavigationTarget({
    kind: "query",
    text: "bát đĩa",
  });
  assert.equal(queryTarget.href, "/search?q=b%C3%A1t%20%C4%91%C4%A9a");
  assert.equal(queryTarget.recordRecentQuery, true);
});

test("UC-B12: resolveSearchPropSync updates category when navigating to /search?category=...", () => {
  const sync = resolveSearchPropSync({
    prevInitialQuery: "ao",
    nextInitialQuery: "",
    prevInitialCategory: "",
    nextInitialCategory: "ao-thun-nam",
    prevInitialPage: 2,
    nextInitialPage: 1,
  });
  assert.deepEqual(sync, {
    nextQuery: "",
    nextCategory: "ao-thun-nam",
    nextPage: 1,
  });

  // Category-only change while query stays empty
  const catOnly = resolveSearchPropSync({
    prevInitialQuery: "",
    nextInitialQuery: "",
    prevInitialCategory: "am-tra",
    nextInitialCategory: "bat-dia",
    prevInitialPage: 1,
    nextInitialPage: 1,
  });
  assert.deepEqual(catOnly, {
    nextCategory: "bat-dia",
    nextPage: 1,
  });
});
