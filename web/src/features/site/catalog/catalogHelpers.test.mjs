// Unit tests for S5 (UC-B20): site /products filters (price, rating, sort), load-more merging, and related non-empty categories.
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/site/catalog/catalogHelpers.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildCatalogUrl,
  filterAndSortCatalogProducts,
  mergeCatalogPages,
  parseCatalogQueryParams,
  selectRelatedNonEmptyCategories,
} from "./catalogHelpers.ts";

test("S5 (UC-B20): parseCatalogQueryParams and buildCatalogUrl handle price range, rating, sort, and shareable page URLs", () => {
  const sp = new URLSearchParams({
    cat: "ao-thun",
    q: "cotton",
    min_price: "150000",
    max_price: "400000",
    min_rating_x100: "400",
    sort: "rating_desc",
    page: "2",
    page_size: "8",
    shop_id: "attacker-shop",
  });
  const parsed = parseCatalogQueryParams(sp);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.value.cat, "ao-thun");
    assert.equal(parsed.value.q, "cotton");
    assert.equal(parsed.value.minPrice, 150000);
    assert.equal(parsed.value.maxPrice, 400000);
    assert.equal(parsed.value.minRatingX100, 400);
    assert.equal(parsed.value.sort, "rating_desc");
    assert.equal(parsed.value.page, 2);
    assert.equal(parsed.value.pageSize, 8);
    assert.equal("shop_id" in parsed.value, false);

    assert.equal(
      buildCatalogUrl(parsed.value),
      "/products?cat=ao-thun&q=cotton&min_price=150000&max_price=400000&min_rating_x100=400&sort=rating_desc&page=2"
    );
  }

  // Invalid rating > 500 or min_price > max_price rejected
  assert.equal(parseCatalogQueryParams(new URLSearchParams({ min_rating_x100: "600" })).ok, false);
  assert.equal(
    parseCatalogQueryParams(new URLSearchParams({ min_price: "500000", max_price: "100000" })).ok,
    false
  );

  // Default params produce clean /products
  assert.equal(buildCatalogUrl({ sort: "newest", page: 1 }), "/products");
});

test("S5 (UC-B20): filterAndSortCatalogProducts filters by price range, star rating, and sorts by rating_desc", () => {
  const products = [
    {
      id: "p1",
      slug: "p1",
      shopId: "s1",
      name: "Ấm trà cao cấp",
      shortName: "Ấm trà",
      categorySlug: "am-tra",
      categoryName: "Ấm trà",
      price: 350_000,
      originalPrice: 350_000,
      ratingAvgX100: 490,
      fabric: "gốm",
      gsm: 0,
      description: "",
      image: "",
      gallery: [],
      colors: [],
      sizes: [],
      skus: [],
      isNew: false,
      isFlashSale: false,
      createdAt: "2026-12-01T00:00:00Z",
    },
    {
      id: "p2",
      slug: "p2",
      shopId: "s1",
      name: "Ấm trà bình dân",
      shortName: "Ấm trà",
      categorySlug: "am-tra",
      categoryName: "Ấm trà",
      price: 180_000,
      originalPrice: 180_000,
      ratingAvgX100: 350,
      fabric: "gốm",
      gsm: 0,
      description: "",
      image: "",
      gallery: [],
      colors: [],
      sizes: [],
      skus: [],
      isNew: false,
      isFlashSale: false,
      createdAt: "2026-12-03T00:00:00Z",
    },
    {
      id: "p3",
      slug: "p3",
      shopId: "s1",
      name: "Ấm trà nghệ nhân",
      shortName: "Ấm trà",
      categorySlug: "am-tra",
      categoryName: "Ấm trà",
      price: 420_000,
      originalPrice: 420_000,
      ratingAvgX100: 500,
      fabric: "gốm",
      gsm: 0,
      description: "",
      image: "",
      gallery: [],
      colors: [],
      sizes: [],
      skus: [],
      isNew: false,
      isFlashSale: false,
      createdAt: "2026-12-02T00:00:00Z",
    },
  ];

  const filtered = filterAndSortCatalogProducts(products, {
    minPrice: 200_000,
    maxPrice: 500_000,
    minRatingX100: 400,
    sort: "rating_desc",
  });
  assert.deepEqual(
    filtered.items.map((p) => p.id),
    ["p3", "p1"]
  );
  assert.equal(filtered.ratingFilterUnavailable, false);
});

test("S5 (UC-B20): mergeCatalogPages appends next server page without duplicate product IDs", () => {
  const page1 = [{ id: "p1" }, { id: "p2" }];
  const page2 = [{ id: "p2" }, { id: "p3" }, { id: "p4" }];
  const merged = mergeCatalogPages(page1, page2);
  assert.deepEqual(
    merged.map((p) => p.id),
    ["p1", "p2", "p3", "p4"]
  );
});

test("S5 (UC-B20): selectRelatedNonEmptyCategories suggests non-empty sibling categories first, then other non-empty categories", () => {
  const categories = [
    { slug: "do-gom", name: "Đồ gốm", description: "", featuredImage: "" },
    { slug: "am-tra", name: "Ấm trà", parentSlug: "do-gom", description: "", featuredImage: "" },
    { slug: "bat-dia", name: "Bát đĩa", parentSlug: "do-gom", description: "", featuredImage: "" },
    {
      slug: "binh-hoa",
      name: "Bình hoa",
      parentSlug: "do-gom",
      description: "",
      featuredImage: "",
    },
    { slug: "phu-kien", name: "Phụ kiện", description: "", featuredImage: "" },
  ];
  const counts = new Map([
    ["do-gom", 9],
    ["am-tra", 0], // empty category!
    ["bat-dia", 6], // sibling with stock
    ["binh-hoa", 3], // sibling with stock
    ["phu-kien", 10], // other non-empty root category
  ]);

  const suggested = selectRelatedNonEmptyCategories({
    selectedCategorySlug: "am-tra",
    categories,
    categoryCounts: counts,
    limit: 4,
  });

  // Siblings under same parent come FIRST (ordered by count desc), then other non-empty categories
  assert.equal(suggested[0].slug, "bat-dia");
  assert.equal(suggested[0].relation, "sibling");
  assert.equal(suggested[1].slug, "binh-hoa");
  assert.equal(suggested[1].relation, "sibling");
  assert.ok(suggested.some((c) => c.slug === "phu-kien" && c.relation === "other"));
  assert.equal(
    suggested.some((c) => c.slug === "am-tra"),
    false
  );
});
