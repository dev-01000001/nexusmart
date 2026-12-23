// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/search/imageSearch.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  fitWithin,
  imageSearchHref,
  imageSearchMessage,
  matchLastImageSearch,
  normalizeImageSearchResponse,
  setLastImageSearch,
} from "./imageSearch.ts";

const EMPTY = { q: "", category: "", alternatives: [] };

test("normalizeImageSearchResponse keeps a good answer and turns unknown data into unclear", () => {
  assert.deepEqual(
    normalizeImageSearchResponse({
      status: "ok",
      q: " áo thun trắng ",
      category: "",
      alternatives: ["áo thun trắng", "áo thun", 7, "", "áo thun", "áo", "vải"],
    }),
    { status: "ok", q: "áo thun trắng", category: "", alternatives: ["áo thun", "áo"] }
  );
  for (const status of ["unsafe", "no_match", "unclear"]) {
    assert.deepEqual(normalizeImageSearchResponse({ status, q: "áo" }), { status, ...EMPTY });
  }
  for (const raw of [null, undefined, "ok", [], {}, { status: "ok" }, { status: "x", q: "áo" }]) {
    assert.deepEqual(normalizeImageSearchResponse(raw), { status: "unclear", ...EMPTY });
  }
});

test("imageSearchHref encodes the phrase, else the category", () => {
  const url = new URL(imageSearchHref({ q: "áo & quần", category: "ao" }), "http://x");
  assert.equal(url.pathname, "/search");
  assert.deepEqual([...url.searchParams], [["q", "áo & quần"]]);
  assert.equal(imageSearchHref({ q: "", category: "ao-thun" }), "/search?category=ao-thun");
  assert.equal(imageSearchHref({ q: "", category: "" }), "/search");
});

test("imageSearchMessage has a text for every status but ok", () => {
  assert.equal(imageSearchMessage("ok"), "");
  assert.match(imageSearchMessage("unclear"), /Chưa nhận ra sản phẩm/);
  assert.match(imageSearchMessage("unsafe"), /Không thể tìm bằng ảnh này/);
  assert.match(imageSearchMessage("no_match"), /chưa có sản phẩm giống trong ảnh/);
});

test("fitWithin keeps the ratio, never enlarges and never returns zero", () => {
  assert.deepEqual(fitWithin(4000, 3000, 1024), { width: 1024, height: 768 });
  assert.deepEqual(fitWithin(3000, 4000, 1024), { width: 768, height: 1024 });
  assert.deepEqual(fitWithin(600, 400, 1024), { width: 600, height: 400 });
  assert.deepEqual(fitWithin(20000, 5, 1024), { width: 1024, height: 1 });
});

test("the last photo matches its phrase, an alternative or its category, and its old URL is revoked", (t) => {
  const revoked = [];
  t.mock.method(URL, "revokeObjectURL", (url) => revoked.push(url));

  assert.equal(matchLastImageSearch("", ""), null);
  const first = {
    previewUrl: "blob:1",
    q: "áo thun trắng",
    category: "",
    alternatives: ["áo thun"],
  };
  setLastImageSearch(first);
  setLastImageSearch({ ...first });
  assert.deepEqual(revoked, [], "the same picture stays valid");
  assert.equal(matchLastImageSearch("áo thun trắng", "")?.previewUrl, "blob:1");
  assert.equal(matchLastImageSearch(" áo thun ", "ao")?.previewUrl, "blob:1");
  assert.equal(matchLastImageSearch("quần", ""), null);
  assert.equal(matchLastImageSearch("", ""), null);

  setLastImageSearch({ previewUrl: "blob:2", q: "", category: "ao", alternatives: [] });
  assert.deepEqual(revoked, ["blob:1"]);
  assert.equal(matchLastImageSearch("", "ao")?.previewUrl, "blob:2");
  assert.equal(matchLastImageSearch("", "quan"), null);

  setLastImageSearch(null);
  assert.deepEqual(revoked, ["blob:1", "blob:2"]);
  assert.equal(matchLastImageSearch("", "ao"), null);
});
