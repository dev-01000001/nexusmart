import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  addRecentSearch,
  buildSearchCategoryFacetTree,
  buildSearchFilterUrl,
  clearRecentSearchStorage,
  filterDistinctTrending,
  foldSearchTerm,
  mergeRecentSearches,
  normalizeSearchHistoryResponse,
  normalizeSearchResponse,
  normalizeSuggestResponse,
  parseMinRatingX100,
  parseRecentSearches,
  parseSearchQueryParams,
  parseSuggestQuery,
  RECENT_SEARCH_STORAGE_PREFIX,
  recentSearchStorageKey,
  resolveSearchPropSync,
  resolveSpellingSuggestion,
  runFallbackProductSearch,
  sanitizeSearchImageUrl,
  VALID_SEARCH_SORTS,
} from "./searchTypes.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const WEB_SRC = resolve(__dirname, "../..");

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@/lib/server/gateway") {
      return { url: "mock:///gateway", shortCircuit: true };
    }
    if (specifier === "@/lib/server/sites") {
      return { url: "mock:///sites", shortCircuit: true };
    }
    if (specifier === "@/lib/server/http") {
      return { url: "mock:///http", shortCircuit: true };
    }
    if (specifier === "@/lib/server/giftPrograms") {
      return { url: "mock:///giftPrograms", shortCircuit: true };
    }
    if (specifier === "@/features/commerce/gifts") {
      return nextResolve(
        pathToFileURL(resolve(WEB_SRC, "features/commerce/gifts.ts")).href,
        context
      );
    }
    if (specifier === "@/lib/server/errors") {
      return nextResolve(pathToFileURL(resolve(WEB_SRC, "lib/server/errors.ts")).href, context);
    }
    if (specifier === "@/lib/server/shopSearch") {
      return nextResolve(pathToFileURL(resolve(WEB_SRC, "lib/server/shopSearch.ts")).href, context);
    }
    if (specifier === "@/features/search/searchTypes") {
      return nextResolve(pathToFileURL(resolve(__dirname, "searchTypes.ts")).href, context);
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === "mock:///gateway") {
      return {
        format: "module",
        shortCircuit: true,
        source:
          "export async function gw(path, opts) { return globalThis.__testSearchGw(path, opts); }",
      };
    }
    if (url === "mock:///sites") {
      return {
        format: "module",
        shortCircuit: true,
        source:
          "export async function requireRequestSite(req) { return globalThis.__testSearchSite(req); }",
      };
    }
    if (url === "mock:///giftPrograms") {
      return {
        format: "module",
        shortCircuit: true,
        source:
          "export async function loadActiveGiftPrograms() { return globalThis.__testGiftPrograms ?? []; }",
      };
    }
    if (url === "mock:///http") {
      return {
        format: "module",
        shortCircuit: true,
        source: "export function apiRoute(handler) { return handler; }",
      };
    }
    return nextLoad(url, context);
  },
});

test("parseSearchQueryParams sanitizes query, prices, sort, pagination and ignores shop_id", () => {
  const sp = new URLSearchParams({
    q: "  Áo   thun\u0000cotton  ",
    shop_id: "evil-other-shop",
    category: "ao-thun",
    min_price: "150000",
    max_price: "350000",
    sort: "price_asc",
    page: "3",
    page_size: "24",
  });
  const parsed = parseSearchQueryParams(sp);
  assert.equal(parsed.q, "Áo thun cotton");
  assert.equal(parsed.category, "ao-thun");
  assert.equal(parsed.min_price, 150000);
  assert.equal(parsed.max_price, 350000);
  assert.equal(parsed.sort, "price_asc");
  assert.equal(parsed.page, 3);
  assert.equal(parsed.page_size, 24);
  assert.equal("shop_id" in parsed, false);
});

test("parseSearchQueryParams rejects invalid prices, clamps page_size and truncates long q", () => {
  const longQ = "a".repeat(250);
  const parsed = parseSearchQueryParams({
    q: longQ,
    min_price: "-500",
    max_price: "12.5",
    sort: "unknown_sort",
    page: "0",
    page_size: "999",
  });
  assert.equal(parsed.q.length, 200);
  assert.equal(parsed.min_price, undefined);
  assert.equal(parsed.max_price, undefined);
  assert.equal(parsed.sort, "relevance");
  assert.equal(parsed.page, 1);
  assert.equal(parsed.page_size, 48);
});

test("parseSuggestQuery trims and limits to 120 characters", () => {
  assert.equal(parseSuggestQuery("  "), "");
  assert.equal(parseSuggestQuery("  áo   polo  "), "áo polo");
  assert.equal(parseSuggestQuery("x".repeat(160)).length, 120);
});

test("parseSearchQueryParams supports all gateway sorts including rating_desc", () => {
  const gatewayAllowed = new Set(["relevance", "price_asc", "price_desc", "newest", "rating_desc"]);
  for (const s of VALID_SEARCH_SORTS) {
    assert.equal(gatewayAllowed.has(s), true, `sort ${s} must be accepted by gateway`);
  }
  const parsed = parseSearchQueryParams({ sort: "rating_desc", category: "ao-polo" });
  assert.equal(parsed.sort, "rating_desc");
  assert.equal(parsed.category, "ao-polo");
});

test("normalizeSearchResponse maps real gateway SearchProductsResponse, reads thumbnail_url/description_snippet, hides shop_facets and filters foreign shops", () => {
  const raw = {
    items: [
      {
        id: "p-1",
        shop_id: "shop-a",
        shop_name: "Xưởng Dệt Bạch Đằng",
        shop_slug: "bach-dang",
        category_id: "cat-uuid-1",
        category_slug: "ao-thun",
        category_name: "Áo thun",
        name: "Áo thun Cotton Trắng",
        slug: "ao-thun-trang",
        thumbnail_url: "/products/ao-thun-cotton-trang.png",
        min_price_vnd: 179000,
        max_price_vnd: 219000,
        status: "APPROVED",
        rating_avg_x100: 485,
        review_count: 14,
        in_stock: true,
        sku_count: 5,
        score: 0.94,
        description_snippet: "Cotton 220gsm co giãn thoáng mát",
        sku_ids: ["sku-1", "sku-2"],
        default_sku_id: "sku-1",
        colors: ["Trắng", "Đen"],
        sizes: ["M", "L"],
      },
      {
        id: "p-bad-img",
        shop_id: "shop-a",
        shop_name: "Xưởng Dệt Bạch Đằng",
        shop_slug: "bach-dang",
        category_id: "cat-uuid-1",
        category_slug: "ao-thun",
        category_name: "Áo thun",
        name: "Áo thun Ảnh Xấu",
        slug: "ao-thun-anh-xau",
        thumbnail_url: "javascript:alert(1)",
        min_price_vnd: 159000,
        max_price_vnd: 159000,
        status: "APPROVED",
        rating_avg_x100: 0,
        review_count: 0,
        in_stock: false,
        sku_count: 1,
        score: 0.5,
        description_snippet: "",
        sku_ids: [],
        default_sku_id: "",
        colors: [],
        sizes: [],
      },
      {
        id: "p-foreign",
        shop_id: "shop-b",
        shop_name: "Shop Khác",
        shop_slug: "shop-b",
        category_id: "cat-uuid-1",
        category_slug: "ao-thun",
        category_name: "Áo thun",
        name: "Foreign item",
        slug: "foreign-item",
        thumbnail_url: "/products/other.png",
        min_price_vnd: 99000,
        max_price_vnd: 99000,
        status: "APPROVED",
        rating_avg_x100: 0,
        review_count: 0,
        in_stock: true,
        sku_count: 1,
        score: 0.9,
        description_snippet: "Other shop",
        sku_ids: [],
        default_sku_id: "",
        colors: [],
        sizes: [],
      },
    ],
    total: 2,
    page: 1,
    page_size: 12,
    category_facets: [{ id: "cat-uuid-1", name: "Áo thun", slug: "ao-thun", count: 7 }],
    shop_facets: [{ id: "shop-a", name: "Xưởng Dệt Bạch Đằng", slug: "bach-dang", count: 7 }],
    did_you_mean: "ao thun",
    degraded_mode: "",
    used_vector: true,
  };

  const res = normalizeSearchResponse(raw, { shopId: "shop-a" });
  assert.equal(res.items.length, 2);
  assert.equal(res.items[0].id, "p-1");
  assert.equal(res.items[0].slug, "ao-thun-trang");
  assert.equal(res.items[0].shopId, "shop-a");
  assert.equal(res.items[0].description, "Cotton 220gsm co giãn thoáng mát");
  assert.equal(res.items[0].image, "/products/ao-thun-cotton-trang.png");
  assert.deepEqual(res.items[0].images, ["/products/ao-thun-cotton-trang.png"]);
  assert.equal(res.items[0].priceVnd, 179000);
  assert.equal(res.items[0].maxPriceVnd, 219000);
  assert.equal(res.items[0].inStock, true);
  assert.equal(res.items[0].totalStock, 0);
  assert.equal(res.items[0].ratingAvgX100, 485);
  assert.equal(res.items[0].reviewCount, 14);
  assert.equal(res.items[0].skuCount, 5);
  assert.equal(res.items[0].defaultSkuId, "sku-1");
  assert.deepEqual(res.items[0].skuIds, ["sku-1", "sku-2"]);
  assert.deepEqual(res.items[0].colors, ["Trắng", "Đen"]);
  assert.deepEqual(res.items[0].sizes, ["M", "L"]);

  assert.equal(res.items[1].image, "");
  assert.deepEqual(res.items[1].images, []);
  assert.equal(res.items[1].inStock, false);

  assert.deepEqual(res.facets.categories, [{ value: "ao-thun", label: "Áo thun", count: 7 }]);
  assert.equal("shop_facets" in res, false);
  assert.equal("shopFacets" in res, false);
  assert.equal("shops" in res.facets, false);
  assert.equal(res.didYouMean, "ao thun");
  assert.equal(res.usedVector, true);
});

test("normalizeSearchResponse preserves camelCase BFF item fields (priceVnd, originalPriceVnd, maxPriceVnd, totalStock)", () => {
  const bffPayload = {
    items: [
      {
        id: "p-camel-1",
        slug: "ao-thun-cotton-compact-xanh-than",
        shopId: "shop-a",
        categorySlug: "ao-thun",
        categoryName: "Áo thun",
        name: "Áo thun Cotton Compact 220gsm Xanh than",
        description: "Cotton 220gsm",
        image: "/products/ao-thun-cotton-xanh-than.png",
        images: ["/products/ao-thun-cotton-xanh-than.png", "/models/model-ao-thun-xanh-than.jpg"],
        priceVnd: 189000,
        maxPriceVnd: 209000,
        originalPriceVnd: 229000,
        totalStock: 178,
        inStock: true,
        giftLabel: "Mua 1 tặng 1",
      },
    ],
    total: 1,
    page: 1,
    page_size: 12,
    facets: { categories: [{ value: "ao-thun", label: "Áo thun", count: 1 }], priceRanges: [] },
  };

  const res = normalizeSearchResponse(bffPayload, { shopId: "shop-a" });
  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].priceVnd, 189000);
  assert.equal(res.items[0].maxPriceVnd, 209000);
  assert.equal(res.items[0].originalPriceVnd, 229000);
  assert.equal(res.items[0].totalStock, 178);
  assert.equal(res.items[0].inStock, true);
  assert.equal(res.items[0].giftLabel, "Mua 1 tặng 1");
  assert.deepEqual(res.facets.categories, [{ value: "ao-thun", label: "Áo thun", count: 1 }]);

  // originalPriceVnd <= maxPriceVnd must be omitted so range cards never show a lower strikethrough price.
  const midOrigRes = normalizeSearchResponse(
    {
      items: [
        {
          ...bffPayload.items[0],
          priceVnd: 189000,
          maxPriceVnd: 259000,
          originalPriceVnd: 219000,
        },
      ],
      total: 1,
    },
    { shopId: "shop-a" }
  );
  assert.equal(midOrigRes.items[0].maxPriceVnd, 259000);
  assert.equal(midOrigRes.items[0].originalPriceVnd, undefined);
});

test("normalizeSuggestResponse maps real gateway payload: products first, filters foreign shops, omits shops, dedupes and caps at 8", () => {
  const gatewayPayload = {
    keywords: ["Áo thun Cotton Trắng", "áo thun cổ tròn", "áo thun nam", "áo thun nữ"],
    categories: [
      { id: "cat-1", name: "Áo thun", slug: "ao-thun" },
      { id: "cat-2", name: "Áo polo", slug: "ao-polo" },
    ],
    shops: [
      { id: "shop-a", name: "Xưởng Dệt Bạch Đằng", slug: "bach-dang" },
      { id: "shop-b", name: "Xưởng May Sài Gòn", slug: "sai-gon" },
    ],
    trending: ["áo khoác gió", "quần short", "quần jogger", "tất cotton"],
    products: [
      {
        id: "prod-1",
        shop_id: "shop-a",
        name: "Áo thun Cotton Trắng",
        slug: "ao-thun-cotton-trang",
        category_slug: "ao-thun",
        min_price_vnd: 179000,
        thumbnail_url: "/products/ao-thun-cotton-trang.png",
      },
      {
        id: "prod-foreign",
        shop_id: "shop-b",
        name: "Áo thun shop khác",
        slug: "ao-thun-shop-khac",
        category_slug: "ao-thun",
        min_price_vnd: 199000,
      },
      {
        id: "prod-2",
        shop_id: "shop-a",
        name: "Áo Polo Pique Kem",
        slug: "ao-polo-pique-kem",
        category_slug: "ao-polo",
        min_price_vnd: 289000,
      },
    ],
  };

  const res = normalizeSuggestResponse(gatewayPayload, { shopId: "shop-a" });
  assert.equal(res.suggestions.length, 8);

  // Products come first, with productId + slug, and foreign shop product is excluded.
  assert.deepEqual(res.suggestions[0], {
    text: "Áo thun Cotton Trắng",
    kind: "product",
    productId: "prod-1",
    slug: "ao-thun-cotton-trang",
    categorySlug: "ao-thun",
    minPriceVnd: 179000,
  });
  assert.deepEqual(res.suggestions[1], {
    text: "Áo Polo Pique Kem",
    kind: "product",
    productId: "prod-2",
    slug: "ao-polo-pique-kem",
    categorySlug: "ao-polo",
    minPriceVnd: 289000,
  });

  // Categories follow products.
  assert.deepEqual(res.suggestions[2], {
    text: "Áo thun",
    kind: "category",
    categorySlug: "ao-thun",
  });
  assert.deepEqual(res.suggestions[3], {
    text: "Áo polo",
    kind: "category",
    categorySlug: "ao-polo",
  });

  // Keywords (deduplicated against product name) then trending as query suggestions.
  assert.deepEqual(res.suggestions.slice(4), [
    { text: "áo thun cổ tròn", kind: "query" },
    { text: "áo thun nam", kind: "query" },
    { text: "áo thun nữ", kind: "query" },
    { text: "áo khoác gió", kind: "query" },
  ]);

  // Shops and foreign products must never appear.
  const texts = res.suggestions.map((s) => s.text);
  assert.equal(texts.includes("Xưởng Dệt Bạch Đằng"), false);
  assert.equal(texts.includes("Xưởng May Sài Gòn"), false);
  assert.equal(texts.includes("Áo thun shop khác"), false);

  // Idempotent on already-normalized BFF output.
  assert.deepEqual(normalizeSuggestResponse(res), res);
});

test("GET /api/search route forwards gateway query param names (category_slug, min_price_vnd, max_price_vnd, sort_by) and locks shop_id", async () => {
  const { GET } = await import(pathToFileURL(resolve(WEB_SRC, "app/api/search/route.ts")).href);

  const captured = [];
  globalThis.__testSearchSite = () => ({
    siteId: "site-a",
    shopId: "shop-a",
    host: "bach-dang.nexusmart.localhost",
  });
  globalThis.__testSearchGw = async (path, opts) => {
    captured.push({ path, opts });
    return {
      items: [
        {
          id: "p-1",
          shop_id: "shop-a",
          category_slug: "ao-thun",
          category_name: "Áo thun",
          name: "Áo thun Cotton",
          slug: "ao-thun-cotton",
          thumbnail_url: "/products/ao-thun-cotton-trang.png",
          min_price_vnd: 179000,
          max_price_vnd: 199000,
          in_stock: true,
          description_snippet: "Cotton 220gsm",
        },
      ],
      total: 1,
      page: 2,
      page_size: 24,
      category_facets: [{ id: "c-1", name: "Áo thun", slug: "ao-thun", count: 1 }],
      shop_facets: [{ id: "shop-a", name: "Bạch Đằng", slug: "bach-dang", count: 1 }],
      did_you_mean: "",
      degraded_mode: "",
      used_vector: false,
    };
  };

  globalThis.__testGiftPrograms = [
    { buy_quantity: 2, gift_quantity: 1, gift: null, skus: [{ sku_id: "s-1", product_id: "p-1" }] },
  ];

  const req = {
    nextUrl: new URL(
      "http://bach-dang.nexusmart.localhost/api/search?q=ao+thun&shop_id=evil-shop&category=ao-thun&min_price=150000&max_price=350000&sort=price_asc&page=1&page_size=24"
    ),
  };
  const res = await GET(req);
  globalThis.__testGiftPrograms = undefined;
  assert.equal(res.status, 200);
  const body = await res.json();

  // For <= 200 hits with price filter/sort, BFF fetches non-price hits (page_size=100) with locked shop_id
  // and applies card-price filter/sort locally so live Flash Sale prices are honored.
  assert.equal(captured.length, 1);
  assert.equal(captured[0].path, "/api/v1/search");
  assert.equal(captured[0].opts.auth, undefined);
  assert.deepEqual(captured[0].opts.query, {
    q: "ao thun",
    shop_id: "shop-a",
    category_slug: "ao-thun",
    page: 1,
    page_size: 100,
  });
  assert.equal("category" in captured[0].opts.query, false);
  assert.equal("min_price" in captured[0].opts.query, false);
  assert.equal("max_price" in captured[0].opts.query, false);
  assert.equal("sort" in captured[0].opts.query, false);

  assert.equal(body.items.length, 1);
  assert.equal(body.items[0].image, "/products/ao-thun-cotton-trang.png");
  assert.equal(body.items[0].description, "Cotton 220gsm");
  assert.equal(body.items[0].giftLabel, "Mua 2 tặng 1");
  assert.equal("shop_facets" in body, false);

  // Verify > 200 hits falls back to forwarding min_price_vnd, max_price_vnd, sort_by, page, page_size directly.
  const capCaptured = [];
  globalThis.__testSearchGw = async (path, opts) => {
    capCaptured.push({ path, opts });
    return { items: [], total: 250, page: opts.query.page, page_size: opts.query.page_size };
  };
  await GET({
    nextUrl: new URL(
      "http://bach-dang.nexusmart.localhost/api/search?q=ao+thun&shop_id=evil-shop&category=ao-thun&min_price=150000&max_price=350000&sort=price_asc&page=2&page_size=24"
    ),
  });
  assert.equal(capCaptured.length, 2);
  assert.deepEqual(capCaptured[1].opts.query, {
    q: "ao thun",
    shop_id: "shop-a",
    category_slug: "ao-thun",
    min_price_vnd: 150000,
    max_price_vnd: 350000,
    sort_by: "price_asc",
    page: 2,
    page_size: 24,
  });

  // Verify rating_desc and invalid sort normalization sent via sort_by.
  const sortCaptured = [];
  globalThis.__testSearchGw = async (path, opts) => {
    sortCaptured.push({ path, opts });
    return { items: [], total: 0, page: 1, page_size: 12 };
  };
  await GET({
    nextUrl: new URL("http://bach-dang.nexusmart.localhost/api/search?sort=rating_desc"),
  });
  assert.equal(sortCaptured[0].opts.query.sort_by, "rating_desc");

  await GET({
    nextUrl: new URL("http://bach-dang.nexusmart.localhost/api/search?sort=unsupported"),
  });
  assert.equal(sortCaptured[1].opts.query.sort_by, "relevance");
});

test("GET /api/search/suggest route normalizes gateway suggest payload and filters foreign shop products", async () => {
  const { GET } = await import(
    pathToFileURL(resolve(WEB_SRC, "app/api/search/suggest/route.ts")).href
  );

  globalThis.__testSearchSite = () => ({
    siteId: "site-a",
    shopId: "shop-a",
    host: "bach-dang.nexusmart.localhost",
  });
  globalThis.__testSearchGw = async (path, opts) => {
    assert.equal(path, "/api/v1/search/suggest");
    assert.deepEqual(opts.query, { q: "ao", shop_id: "shop-a" });
    return {
      keywords: ["áo thun"],
      categories: [{ id: "c-1", name: "Áo polo", slug: "ao-polo" }],
      shops: [{ id: "shop-a", name: "Xưởng Dệt Bạch Đằng", slug: "bach-dang" }],
      trending: ["áo khoác"],
      products: [
        {
          id: "p-ok",
          shop_id: "shop-a",
          name: "Áo thun Bạch Đằng",
          slug: "ao-thun-bd",
          min_price_vnd: 179000,
        },
        {
          id: "p-bad",
          shop_id: "shop-other",
          name: "Áo thun shop lạ",
          slug: "ao-thun-la",
          min_price_vnd: 99000,
        },
      ],
    };
  };

  const res = await GET({
    nextUrl: new URL(
      "http://bach-dang.nexusmart.localhost/api/search/suggest?q=ao&shop_id=shop-other"
    ),
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body.suggestions, [
    {
      text: "Áo thun Bạch Đằng",
      kind: "product",
      productId: "p-ok",
      slug: "ao-thun-bd",
      minPriceVnd: 179000,
    },
    { text: "Áo polo", kind: "category", categorySlug: "ao-polo" },
    { text: "áo thun", kind: "query" },
    { text: "áo khoác", kind: "query" },
  ]);
});

test("sanitizeSearchImageUrl blocks unsafe schemes and protocol-relative URLs", () => {
  assert.equal(sanitizeSearchImageUrl("/products/a.png"), "/products/a.png");
  assert.equal(
    sanitizeSearchImageUrl("https://cdn.nexusmart.vn/img/a.jpg"),
    "https://cdn.nexusmart.vn/img/a.jpg"
  );
  assert.equal(sanitizeSearchImageUrl("http://cdn.nexusmart.vn/img/a.jpg"), "");
  assert.equal(sanitizeSearchImageUrl("javascript:alert(1)"), "");
  assert.equal(sanitizeSearchImageUrl("data:image/png;base64,abc"), "");
  assert.equal(sanitizeSearchImageUrl("//evil.example/a.png"), "");
});

test("runFallbackProductSearch filters by category, price, sort and paginates", () => {
  const sampleProducts = [
    {
      id: "1",
      slug: "ao-thun-1",
      name: "Áo thun Cotton 1",
      shortName: "AT1",
      categorySlug: "ao-thun",
      categoryName: "Áo thun",
      shopId: "shop-a",
      gender: "unisex",
      price: 180000,
      image: "/products/a.png",
      gallery: [],
      colors: [],
      sizes: ["M"],
      skus: [{ skuCode: "S1", colorCode: "W", size: "M", stock: 5, price: 180000 }],
      fabric: "Cotton",
      gsm: 220,
      fit: "Regular",
      origin: "VN",
      careGuide: [],
      highlights: [],
      description: "Cotton",
      sizeChart: [],
      createdAt: "2026-09-01T00:00:00Z",
    },
    {
      id: "2",
      slug: "ao-polo-2",
      name: "Áo Polo Pique",
      shortName: "AP2",
      categorySlug: "ao-polo",
      categoryName: "Áo polo",
      shopId: "shop-a",
      gender: "nam",
      price: 320000,
      image: "/products/b.png",
      gallery: [],
      colors: [],
      sizes: ["L"],
      skus: [{ skuCode: "S2", colorCode: "B", size: "L", stock: 2, price: 320000 }],
      fabric: "Pique",
      gsm: 210,
      fit: "Regular",
      origin: "VN",
      careGuide: [],
      highlights: [],
      description: "Polo",
      sizeChart: [],
      createdAt: "2026-10-01T00:00:00Z",
    },
    {
      id: "3",
      slug: "ao-thun-3",
      name: "Áo thun Oversize",
      shortName: "AT3",
      categorySlug: "ao-thun",
      categoryName: "Áo thun",
      shopId: "shop-a",
      gender: "unisex",
      price: 250000,
      image: "/products/c.png",
      gallery: [],
      colors: [],
      sizes: ["L"],
      skus: [{ skuCode: "S3", colorCode: "D", size: "L", stock: 0, price: 250000 }],
      fabric: "Cotton",
      gsm: 260,
      fit: "Oversize",
      origin: "VN",
      careGuide: [],
      highlights: [],
      description: "Heavyweight",
      sizeChart: [],
      createdAt: "2026-11-01T00:00:00Z",
    },
  ];

  const identitySearch = (_q, catalog) => catalog;

  const byPriceDesc = runFallbackProductSearch(
    sampleProducts,
    {
      q: "",
      category: "ao-thun",
      min_price: 150000,
      max_price: 300000,
      sort: "price_desc",
      page: 1,
      page_size: 1,
    },
    identitySearch
  );
  assert.equal(byPriceDesc.total, 2);
  assert.equal(byPriceDesc.items.length, 1);
  assert.equal(byPriceDesc.items[0].id, "3");
  assert.equal(byPriceDesc.items[0].inStock, false);
  assert.equal(byPriceDesc.facets.categories.length, 1);
  assert.equal(byPriceDesc.facets.categories[0].count, 2);

  const byNewest = runFallbackProductSearch(
    sampleProducts,
    { q: "", category: "", sort: "newest", page: 1, page_size: 12 },
    identitySearch
  );
  assert.deepEqual(
    byNewest.items.map((i) => i.id),
    ["3", "2", "1"]
  );
});

test("buildSearchFilterUrl omits defaults and encodes query parameters", () => {
  assert.equal(buildSearchFilterUrl({}), "/search");
  assert.equal(
    buildSearchFilterUrl({
      q: "áo thun",
      category: "ao-thun",
      minPrice: 100000,
      maxPrice: 300000,
      sort: "price_asc",
      page: 2,
    }),
    "/search?q=%C3%A1o+thun&category=ao-thun&min_price=100000&max_price=300000&sort=price_asc&page=2"
  );
});

test("recent search history helpers deduplicate, cap at 6 and scope key by shopId and userId", () => {
  assert.equal(recentSearchStorageKey("shop-123", "Brand"), "nm_recent_search:shop-123:guest");
  assert.equal(
    recentSearchStorageKey(undefined, "Xưởng Bạch Đằng"),
    "nm_recent_search:Xưởng Bạch Đằng:guest"
  );
  assert.equal(
    recentSearchStorageKey("shop-123", "Brand", "user-a"),
    "nm_recent_search:shop-123:user-a"
  );
  assert.equal(
    recentSearchStorageKey("shop-123", "Brand", "  user-b  "),
    "nm_recent_search:shop-123:user-b"
  );
  assert.equal(
    recentSearchStorageKey("shop-123", "Brand", null),
    "nm_recent_search:shop-123:guest"
  );
  assert.equal(
    recentSearchStorageKey("shop-123", "Brand", "   "),
    "nm_recent_search:shop-123:guest"
  );
  assert.equal(recentSearchStorageKey("   ", "   ", undefined), "nm_recent_search:site:guest");
  assert.notEqual(
    recentSearchStorageKey("shop-123", "Brand", "user-a"),
    recentSearchStorageKey("shop-123", "Brand", "user-b")
  );
  assert.notEqual(
    recentSearchStorageKey("shop-123", "Brand", "user-a"),
    recentSearchStorageKey("shop-123", "Brand", null)
  );

  let history = [];
  for (const q of ["a", "b", "c", "d", "e", "f", "g", "C"]) {
    history = addRecentSearch(history, q);
  }
  assert.equal(history.length, 6);
  assert.equal(history[0], "C");
  assert.equal(history.includes("c"), false);
  assert.deepEqual(parseRecentSearches(JSON.stringify(history)), history);
  assert.deepEqual(parseRecentSearches("{bad json"), []);
});

test("parseMinRatingX100 and buildSearchFilterUrl handle 0..500 integer ratings and reject out-of-range values", () => {
  assert.deepEqual(parseMinRatingX100(undefined), { ok: true, value: undefined });
  assert.deepEqual(parseMinRatingX100(""), { ok: true, value: undefined });
  assert.deepEqual(parseMinRatingX100("0"), { ok: true, value: 0 });
  assert.deepEqual(parseMinRatingX100("300"), { ok: true, value: 300 });
  assert.deepEqual(parseMinRatingX100("400"), { ok: true, value: 400 });
  assert.deepEqual(parseMinRatingX100("500"), { ok: true, value: 500 });
  assert.deepEqual(parseMinRatingX100("-1"), { ok: false });
  assert.deepEqual(parseMinRatingX100("501"), { ok: false });
  assert.deepEqual(parseMinRatingX100("4.5"), { ok: false });
  assert.deepEqual(parseMinRatingX100("abc"), { ok: false });

  assert.equal(
    buildSearchFilterUrl({ q: "áo", minRatingX100: 400 }),
    "/search?q=%C3%A1o&min_rating_x100=400"
  );
  assert.equal(buildSearchFilterUrl({ q: "áo", minRatingX100: 0 }), "/search?q=%C3%A1o");
});

test("GET /api/search route forwards valid min_rating_x100 and rejects out-of-range values with 400", async () => {
  const { GET } = await import(pathToFileURL(resolve(WEB_SRC, "app/api/search/route.ts")).href);

  const captured = [];
  globalThis.__testSearchSite = () => ({
    siteId: "site-a",
    shopId: "shop-a",
    host: "bach-dang.nexusmart.localhost",
  });
  globalThis.__testSearchGw = async (path, opts) => {
    captured.push({ path, opts });
    return {
      items: [],
      total: 0,
      page: 1,
      page_size: 12,
      category_facets: [],
      shop_facets: [],
      did_you_mean: "áo thun cotton",
      degraded_mode: "",
      used_vector: false,
    };
  };

  const okRes = await GET({
    nextUrl: new URL(
      "http://bach-dang.nexusmart.localhost/api/search?q=ao+thunn&min_rating_x100=400"
    ),
  });
  assert.equal(okRes.status, 200);
  const okBody = await okRes.json();
  assert.equal(captured.length, 1);
  assert.equal(captured[0].opts.query.min_rating_x100, 400);
  assert.equal(okBody.didYouMean, "áo thun cotton");

  const boundaryRes = await GET({
    nextUrl: new URL("http://bach-dang.nexusmart.localhost/api/search?min_rating_x100=500"),
  });
  assert.equal(boundaryRes.status, 200);
  assert.equal(captured.length, 2);
  assert.equal(captured[1].opts.query.min_rating_x100, 500);

  for (const badVal of ["-1", "501", "600", "4.5", "abc"]) {
    const badRes = await GET({
      nextUrl: new URL(
        `http://bach-dang.nexusmart.localhost/api/search?q=ao&min_rating_x100=${encodeURIComponent(badVal)}`
      ),
    });
    assert.equal(badRes.status, 400, `expected 400 for min_rating_x100=${badVal}`);
    const errBody = await badRes.json();
    assert.equal(errBody.error?.code, "INVALID_ARGUMENT");
  }
  // Gateway must not have been called for any rejected rating value.
  assert.equal(captured.length, 2);
});

test("resolveSpellingSuggestion prefers server didYouMean and falls back to static dictionary only on degraded fallback", () => {
  let fallbackCalled = 0;
  const fallback = (q) => {
    fallbackCalled += 1;
    return q === "ao thunn" ? "áo thun" : null;
  };

  // Server suggestion takes priority over static dictionary.
  assert.equal(
    resolveSpellingSuggestion({
      query: "ao thunn",
      serverDidYouMean: "áo thun compact",
      degradedMode: "",
      fallbackSuggest: fallback,
    }),
    "áo thun compact"
  );
  assert.equal(fallbackCalled, 0);

  // Normal search with empty server suggestion must NOT fall back to the static fashion dictionary
  // (e.g. a pottery shop searching "ao thunn" must not get "áo thun").
  assert.equal(
    resolveSpellingSuggestion({
      query: "ao thunn",
      serverDidYouMean: "",
      degradedMode: "",
      fallbackSuggest: fallback,
    }),
    null
  );
  assert.equal(
    resolveSpellingSuggestion({
      query: "ao thunn",
      serverDidYouMean: undefined,
      degradedMode: "keyword_only",
      fallbackSuggest: fallback,
    }),
    null
  );
  assert.equal(fallbackCalled, 0);

  // Degraded fallback paths (gateway product_fallback or local_fallback) may use static dictionary.
  assert.equal(
    resolveSpellingSuggestion({
      query: "ao thunn",
      serverDidYouMean: "",
      degradedMode: "product_fallback",
      fallbackSuggest: fallback,
    }),
    "áo thun"
  );
  assert.equal(fallbackCalled, 1);

  assert.equal(
    resolveSpellingSuggestion({
      query: "ao thunn",
      serverDidYouMean: undefined,
      degradedMode: "local_fallback",
      fallbackSuggest: fallback,
    }),
    "áo thun"
  );
  assert.equal(fallbackCalled, 2);

  // Identical suggestion or empty query returns null.
  assert.equal(
    resolveSpellingSuggestion({
      query: "Áo thun",
      serverDidYouMean: "áo thun",
      degradedMode: "product_fallback",
      fallbackSuggest: fallback,
    }),
    null
  );
  assert.equal(
    resolveSpellingSuggestion({
      query: "   ",
      serverDidYouMean: "áo thun",
      degradedMode: "product_fallback",
      fallbackSuggest: fallback,
    }),
    null
  );
});

test("runFallbackProductSearch filters by min_rating_x100 when scores exist and flags ratingFilterUnavailable when absent", () => {
  const identitySearch = (_q, catalog) => catalog;
  const baseProd = {
    slug: "p",
    shopId: "shop-a",
    name: "Sản phẩm",
    description: "",
    categorySlug: "ao-thun",
    categoryName: "Áo thun",
    price: 200000,
    image: "/a.png",
    gallery: [],
    skus: [{ stock: 5, price: 200000 }],
    gsm: 0,
  };

  // Case 1: fallback products include ratingAvgX100 -> filter strictly >= min_rating_x100
  const ratedCatalog = [
    { ...baseProd, id: "high", name: "4.8 sao", ratingAvgX100: 480 },
    { ...baseProd, id: "edge", name: "4.0 sao", ratingAvgX100: 400 },
    { ...baseProd, id: "low", name: "3.5 sao", ratingAvgX100: 350 },
    { ...baseProd, id: "none", name: "Chưa đánh giá", ratingAvgX100: 0 },
  ];
  const ratedRes = runFallbackProductSearch(
    ratedCatalog,
    { q: "", category: "", min_rating_x100: 400, sort: "relevance", page: 1, page_size: 12 },
    identitySearch
  );
  assert.equal(ratedRes.degradedMode, "local_fallback");
  assert.equal(ratedRes.ratingFilterUnavailable, undefined);
  assert.deepEqual(
    ratedRes.items.map((i) => i.id),
    ["high", "edge"]
  );
  assert.equal(ratedRes.total, 2);

  // Case 2: fallback products lack ratingAvgX100 -> mark ratingFilterUnavailable so UI warns buyer
  const unratedCatalog = [
    { ...baseProd, id: "u1", name: "SP 1" },
    { ...baseProd, id: "u2", name: "SP 2" },
  ];
  const unratedRes = runFallbackProductSearch(
    unratedCatalog,
    { q: "", category: "", min_rating_x100: 400, sort: "relevance", page: 1, page_size: 12 },
    identitySearch
  );
  assert.equal(unratedRes.degradedMode, "local_fallback");
  assert.equal(unratedRes.ratingFilterUnavailable, true);
});

test("resolveSearchPropSync preserves initialPage=2 on mount and only resets when query or page prop actually changes", () => {
  // Initial mount / StrictMode re-run on /search?page=2: no-op, must NOT reset to page 1.
  assert.deepEqual(
    resolveSearchPropSync({
      prevInitialQuery: "",
      nextInitialQuery: "",
      prevInitialPage: 2,
      nextInitialPage: 2,
    }),
    {}
  );
  assert.deepEqual(
    resolveSearchPropSync({
      prevInitialQuery: "ao",
      nextInitialQuery: "ao",
      prevInitialPage: 3,
      nextInitialPage: 3,
    }),
    {}
  );

  // Navigating to a new query resets to the new URL's page (default 1).
  assert.deepEqual(
    resolveSearchPropSync({
      prevInitialQuery: "ao",
      nextInitialQuery: "quan",
      prevInitialPage: 2,
      nextInitialPage: 1,
    }),
    { nextQuery: "quan", nextPage: 1 }
  );

  // Browser back/forward changing only page syncs to the new page.
  assert.deepEqual(
    resolveSearchPropSync({
      prevInitialQuery: "",
      nextInitialQuery: "",
      prevInitialPage: 2,
      nextInitialPage: 1,
    }),
    { nextPage: 1 }
  );
});

test("UC-B12: GET /api/search falls back to anonymous auth when session is unauthenticated", async () => {
  const { GET } = await import(pathToFileURL(resolve(WEB_SRC, "app/api/search/route.ts")).href);
  const { GatewayError } = await import(
    pathToFileURL(resolve(WEB_SRC, "lib/server/errors.ts")).href
  );

  const calls = [];
  globalThis.__testSearchSite = () => ({
    siteId: "site-a",
    shopId: "shop-a",
    host: "bach-dang.nexusmart.localhost",
  });
  globalThis.__testSearchGw = async (path, opts) => {
    calls.push({ path, auth: opts?.auth });
    if (opts?.auth !== "none") {
      throw new GatewayError("unauthenticated", "UNAUTHENTICATED");
    }
    return { items: [], total: 0, page: 1, page_size: 12 };
  };

  const res = await GET({
    nextUrl: new URL("http://bach-dang.nexusmart.localhost/api/search?q=binh+gom"),
  });
  assert.equal(res.status, 200);
  assert.deepEqual(calls, [
    { path: "/api/v1/search", auth: undefined },
    { path: "/api/v1/search", auth: "none" },
  ]);
});

test("UC-B12: GET /api/search/suggest forwards empty q for shop-scoped trending without fabricating keywords", async () => {
  const { GET } = await import(
    pathToFileURL(resolve(WEB_SRC, "app/api/search/suggest/route.ts")).href
  );

  const captured = [];
  globalThis.__testSearchSite = () => ({
    siteId: "site-gom",
    shopId: "shop-gom",
    host: "gom.nexusmart.localhost",
  });
  globalThis.__testSearchGw = async (path, opts) => {
    captured.push({ path, opts });
    return {
      keywords: [],
      categories: [],
      shops: [],
      trending: ["bình gốm men lam", "ấm trà tử sa", "Bình Gốm Men Lam"],
      products: [],
    };
  };

  const res = await GET({
    nextUrl: new URL("http://gom.nexusmart.localhost/api/search/suggest?shop_id=evil-other"),
  });
  assert.equal(res.status, 200);
  assert.equal(captured.length, 1);
  assert.equal(captured[0].path, "/api/v1/search/suggest");
  assert.deepEqual(captured[0].opts.query, { q: undefined, shop_id: "shop-gom" });

  const body = await res.json();
  assert.deepEqual(body.trending, ["bình gốm men lam", "ấm trà tử sa"]);

  // When backend has no trending terms, returns empty array (never fabricates hot keywords).
  globalThis.__testSearchGw = async () => ({
    keywords: [],
    categories: [],
    shops: [],
    trending: [],
    products: [],
  });
  const emptyRes = await GET({
    nextUrl: new URL("http://gom.nexusmart.localhost/api/search/suggest"),
  });
  const emptyBody = await emptyRes.json();
  assert.deepEqual(emptyBody.trending, []);
});

test("UC-B12: search history normalization, merging, and distinct trending filtering", () => {
  assert.deepEqual(
    normalizeSearchHistoryResponse({
      items: [
        { id: "1", query: "  bình gốm  " },
        { id: "2", query: "BÌNH GỐM" },
        { id: "3", query: "ấm trà" },
        { id: "4", query: "   " },
      ],
    }),
    ["bình gốm", "ấm trà"]
  );
  assert.deepEqual(normalizeSearchHistoryResponse(null), []);

  assert.deepEqual(mergeRecentSearches(["ấm trà", "tách trà"], ["ẤM TRÀ", "bình gốm", "đĩa gốm"]), [
    "ấm trà",
    "tách trà",
    "bình gốm",
    "đĩa gốm",
  ]);

  assert.deepEqual(
    filterDistinctTrending(
      ["Bình gốm", "đèn xông tinh dầu", "Đèn Xông Tinh Dầu", "ly gốm"],
      ["bình gốm"]
    ),
    ["đèn xông tinh dầu", "ly gốm"]
  );
});

test("Item 36: runFallbackProductSearch filters recursively across category branch and rolls up facet counts to ancestors", () => {
  const categories = [
    { slug: "thoi-trang", name: "Thời trang", description: "", featuredImage: "" },
    {
      slug: "ao-khoac",
      name: "Áo khoác",
      description: "",
      featuredImage: "",
      parentSlug: "thoi-trang",
    },
    {
      slug: "ao-khoac-gio",
      name: "Áo khoác gió",
      description: "",
      featuredImage: "",
      parentSlug: "ao-khoac",
    },
    {
      slug: "ao-khoac-ni",
      name: "Áo khoác nỉ",
      description: "",
      featuredImage: "",
      parentSlug: "ao-khoac",
    },
    { slug: "quan-short", name: "Quần short", description: "", featuredImage: "" },
  ];
  const baseProd = {
    shopId: "shop-a",
    description: "",
    price: 350000,
    image: "/a.png",
    gallery: [],
    skus: [{ stock: 5, price: 350000 }],
    gsm: 0,
  };
  const catalog = [
    {
      ...baseProd,
      id: "p-gio",
      slug: "ao-khoac-gio-1",
      name: "Áo khoác gió chống nước",
      categorySlug: "ao-khoac-gio",
      categoryName: "Áo khoác gió",
    },
    {
      ...baseProd,
      id: "p-ni",
      slug: "ao-khoac-ni-1",
      name: "Áo khoác nỉ ấm",
      categorySlug: "ao-khoac-ni",
      categoryName: "Áo khoác nỉ",
    },
    {
      ...baseProd,
      id: "p-short",
      slug: "quan-short-1",
      name: "Quần short kaki",
      categorySlug: "quan-short",
      categoryName: "Quần short",
    },
  ];

  const identitySearch = (_q, list) => list;
  const parentRes = runFallbackProductSearch(
    catalog,
    { q: "", category: "ao-khoac", sort: "relevance", page: 1, page_size: 12 },
    identitySearch,
    categories
  );

  // Filtering by parent category "ao-khoac" must match both child products ("ao-khoac-gio", "ao-khoac-ni")
  assert.equal(parentRes.total, 2);
  assert.deepEqual(parentRes.items.map((i) => i.id).sort(), ["p-gio", "p-ni"]);

  // Ancestor facets must roll up child counts: ao-khoac=2, thoi-trang=2, leaves=1
  const facetMap = new Map(parentRes.facets.categories.map((f) => [f.value, f]));
  assert.equal(facetMap.get("ao-khoac")?.count, 2);
  assert.equal(facetMap.get("ao-khoac")?.label, "Áo khoác");
  assert.equal(facetMap.get("thoi-trang")?.count, 2);
  assert.equal(facetMap.get("ao-khoac-gio")?.count, 1);
  assert.equal(facetMap.get("ao-khoac-ni")?.count, 1);
  assert.equal(facetMap.get("quan-short")?.count, 1);

  // Grandparent filter "thoi-trang" matches both descendants too
  const rootRes = runFallbackProductSearch(
    catalog,
    { q: "", category: "thoi-trang", sort: "relevance", page: 1, page_size: 12 },
    identitySearch,
    categories
  );
  assert.equal(rootRes.total, 2);
});

test("Run6 #6: clearRecentSearchStorage wipes all nm_recent_search:* keys (including legacy keys) without touching unrelated sessionStorage entries", () => {
  assert.equal(RECENT_SEARCH_STORAGE_PREFIX, "nm_recent_search:");
  assert.equal(typeof clearRecentSearchStorage, "function");

  const backing = new Map([
    ["nm_recent_search:shop-1:user-a", JSON.stringify(["áo khoác"])],
    ["nm_recent_search:shop-2:user-a", JSON.stringify(["giày chạy"])],
    ["nm_recent_search:shop-1:guest", JSON.stringify(["mũ lưỡi trai"])],
    ["nm_recent_search:legacy-shop", JSON.stringify(["cũ"])],
    ["nm_pending_checkout:shop-1", JSON.stringify({ key: "k1" })],
    ["other_app_key", "keep-me"],
  ]);

  const fakeStorage = {
    get length() {
      return backing.size;
    },
    key(index) {
      return Array.from(backing.keys())[index] ?? null;
    },
    removeItem(k) {
      backing.delete(k);
    },
  };

  const removed = clearRecentSearchStorage(fakeStorage);
  assert.equal(removed, 4);
  assert.deepEqual(Array.from(backing.keys()).sort(), [
    "nm_pending_checkout:shop-1",
    "other_app_key",
  ]);

  // Safe on null/undefined or throwing storage (private browsing)
  assert.equal(clearRecentSearchStorage(null), 0);
  assert.equal(clearRecentSearchStorage(undefined), 0);
  assert.equal(
    clearRecentSearchStorage({
      get length() {
        throw new Error("SecurityError");
      },
      key() {
        return null;
      },
      removeItem() {},
    }),
    0
  );
});

test("buildSearchCategoryFacetTree orders scrambled 2-level and 3-level facets parent-before-child with depth", () => {
  // 2-level tree matching gom-men-lam where API facets arrive scrambled by count/slug
  const gomCategories = [
    { slug: "nha-cua-doi-song", name: "Nhà cửa & Đời sống", description: "", featuredImage: "" },
    {
      slug: "gom-su-do-bep",
      name: "Gốm sứ & Đồ bếp",
      parentSlug: "nha-cua-doi-song",
      description: "",
      featuredImage: "",
    },
    { slug: "thu-cong-my-nghe", name: "Thủ công mỹ nghệ", description: "", featuredImage: "" },
    {
      slug: "gom-su-my-nghe",
      name: "Gốm sứ mỹ nghệ",
      parentSlug: "thu-cong-my-nghe",
      description: "",
      featuredImage: "",
    },
  ];
  const scrambledGomFacets = [
    { value: "thu-cong-my-nghe", label: "Thủ công mỹ nghệ", count: 7 },
    { value: "gom-su-do-bep", label: "Gốm sứ & Đồ bếp", count: 7 },
    { value: "nha-cua-doi-song", label: "Nhà cửa & Đời sống", count: 7 },
    { value: "gom-su-my-nghe", label: "Gốm sứ mỹ nghệ", count: 7 },
  ];
  assert.deepEqual(buildSearchCategoryFacetTree(scrambledGomFacets, gomCategories), [
    { value: "nha-cua-doi-song", label: "Nhà cửa & Đời sống", count: 7, depth: 0 },
    { value: "gom-su-do-bep", label: "Gốm sứ & Đồ bếp", count: 7, depth: 1 },
    { value: "thu-cong-my-nghe", label: "Thủ công mỹ nghệ", count: 7, depth: 0 },
    { value: "gom-su-my-nghe", label: "Gốm sứ mỹ nghệ", count: 7, depth: 1 },
  ]);

  // 3-level tree matching bach-dang where child arrives before parent
  const bdCategories = [
    { slug: "thoi-trang", name: "Thời trang", description: "", featuredImage: "" },
    {
      slug: "ao-thun",
      name: "Áo thun",
      parentSlug: "thoi-trang",
      description: "",
      featuredImage: "",
    },
    {
      slug: "cotton-compact-220gsm",
      name: "Cotton Compact 220gsm",
      parentSlug: "ao-thun",
      description: "",
      featuredImage: "",
    },
    {
      slug: "do-lot",
      name: "Đồ lót",
      parentSlug: "thoi-trang",
      description: "",
      featuredImage: "",
    },
    {
      slug: "boxer-soi-modal",
      name: "Boxer sợi Modal",
      parentSlug: "do-lot",
      description: "",
      featuredImage: "",
    },
  ];
  const scrambledBdFacets = [
    { value: "cotton-compact-220gsm", label: "Cotton Compact 220gsm", count: 3 },
    { value: "ao-thun", label: "Áo thun", count: 3 },
    { value: "boxer-soi-modal", label: "Boxer sợi Modal", count: 1 },
    { value: "do-lot", label: "Đồ lót", count: 1 },
    { value: "thoi-trang", label: "Thời trang", count: 4 },
    { value: "extra-new-cat", label: "Danh mục mới", count: 2 },
  ];
  assert.deepEqual(buildSearchCategoryFacetTree(scrambledBdFacets, bdCategories), [
    { value: "thoi-trang", label: "Thời trang", count: 4, depth: 0 },
    { value: "ao-thun", label: "Áo thun", count: 3, depth: 1 },
    { value: "cotton-compact-220gsm", label: "Cotton Compact 220gsm", count: 3, depth: 2 },
    { value: "do-lot", label: "Đồ lót", count: 1, depth: 1 },
    { value: "boxer-soi-modal", label: "Boxer sợi Modal", count: 1, depth: 2 },
    { value: "extra-new-cat", label: "Danh mục mới", count: 2, depth: 0 },
  ]);

  // Empty facets fallback still returns indented tree with 0 counts
  const fallbackTree = buildSearchCategoryFacetTree([], gomCategories);
  assert.deepEqual(
    fallbackTree.map((n) => ({ value: n.value, depth: n.depth, count: n.count })),
    [
      { value: "nha-cua-doi-song", depth: 0, count: 0 },
      { value: "gom-su-do-bep", depth: 1, count: 0 },
      { value: "thu-cong-my-nghe", depth: 0, count: 0 },
      { value: "gom-su-my-nghe", depth: 1, count: 0 },
    ]
  );

  // Child facet without parent facet in response still includes parent to keep tree connected
  const childOnly = buildSearchCategoryFacetTree(
    [{ value: "cotton-compact-220gsm", label: "Cotton Compact 220gsm", count: 2 }],
    bdCategories
  );
  assert.deepEqual(childOnly, [
    { value: "thoi-trang", label: "Thời trang", count: 0, depth: 0 },
    { value: "ao-thun", label: "Áo thun", count: 0, depth: 1 },
    { value: "cotton-compact-220gsm", label: "Cotton Compact 220gsm", count: 2, depth: 2 },
  ]);
});

test("round3 #1: normalizeSuggestResponse folds Vietnamese accents for dedup and restores accented keyword/trending labels", () => {
  assert.equal(foldSearchTerm("  Áo Thun  ĐEN  "), "ao thun den");
  assert.equal(foldSearchTerm("Đồ lót"), "do lot");

  // Real gateway suggest payload for q="áo thun" on shop bach-dang
  const bachDangSuggest = {
    categories: [{ id: "cat-1", name: "Áo thun", slug: "ao-thun" }],
    keywords: [
      "ao thun",
      "ao thun cotton",
      "Áo thun Cotton Compact 220gsm Xanh than",
      "Áo thun Cotton Compact 220gsm Xám đá",
      "Áo thun Cotton Compact 220gsm Trắng",
      "ao phong",
      "tshirt",
      "t-shirt",
    ],
    products: [
      {
        id: "p-1",
        shop_id: "shop-bd",
        name: "Áo thun Cotton Compact 220gsm Xanh than",
        slug: "ao-thun-cotton-compact-xanh-than",
        category_slug: "cotton-compact",
        category_name: "Cotton Compact 220gsm",
        min_price_vnd: 189000,
        description_snippet: "Áo thun cổ tròn màu xanh than sẫm phối với quần short.",
      },
      {
        id: "p-2",
        shop_id: "shop-bd",
        name: "Áo thun Cotton Compact 220gsm Xám đá",
        slug: "ao-thun-cotton-compact-xam-da",
        category_slug: "cotton-compact",
        category_name: "Cotton Compact 220gsm",
        min_price_vnd: 189000,
        description_snippet: "Phù hợp mặc lớp lót dưới áo khoác gió.",
      },
      {
        id: "p-3",
        shop_id: "shop-bd",
        name: "Áo thun Cotton Compact 220gsm Trắng",
        slug: "ao-thun-cotton-compact-trang",
        category_slug: "cotton-compact",
        category_name: "Cotton Compact 220gsm",
        min_price_vnd: 179000,
      },
    ],
    shops: [],
    trending: ["ao thun", "ao thun cotton"],
  };

  const normalized = normalizeSuggestResponse(bachDangSuggest, { shopId: "shop-bd" });

  // 3 distinct products -> 1 category ("Áo thun") -> non-duplicate query suggestions (capped at 8).
  // "ao thun" MUST be dropped (accent-folded duplicate of category "Áo thun");
  // "ao thun cotton" is restored from matching product title; unmatched terms stay verbatim.
  assert.deepEqual(
    normalized.suggestions.map((s) => ({ kind: s.kind, text: s.text })),
    [
      { kind: "product", text: "Áo thun Cotton Compact 220gsm Xanh than" },
      { kind: "product", text: "Áo thun Cotton Compact 220gsm Xám đá" },
      { kind: "product", text: "Áo thun Cotton Compact 220gsm Trắng" },
      { kind: "category", text: "Áo thun" },
      { kind: "query", text: "Áo thun Cotton" },
      { kind: "query", text: "ao phong" },
      { kind: "query", text: "tshirt" },
      { kind: "query", text: "t-shirt" },
    ]
  );

  // Trending keywords are also restored with Vietnamese accents from categories/products.
  assert.deepEqual(normalized.trending, ["Áo thun", "Áo thun Cotton"]);

  // Idempotent on BFF pass-through.
  assert.deepEqual(normalizeSuggestResponse(normalized), normalized);

  // Description snippet restoration + empty-query trending restoration ("combo 3 quan" -> "Combo 3 Quần")
  const emptyQueryPayload = {
    categories: [{ id: "cat-1", name: "Áo thun", slug: "ao-thun" }],
    products: [
      {
        id: "p-boxer",
        shop_id: "shop-bd",
        name: "Combo 3 Quần lót Boxer Sợi Modal",
        slug: "combo-3-quan-lot-boxer-modal",
        min_price_vnd: 229000,
        description_snippet: "Mặc thoải mái dưới áo khoác gió.",
      },
    ],
    keywords: ["ao khoac gio", "combo 3 quan"],
    trending: ["combo 3 quan", "ao thun"],
  };
  const emptyNorm = normalizeSuggestResponse(emptyQueryPayload, { shopId: "shop-bd" });
  assert.deepEqual(emptyNorm.trending, ["Combo 3 Quần", "Áo thun"]);
  assert.deepEqual(
    emptyNorm.suggestions.filter((s) => s.kind === "query").map((s) => s.text),
    ["áo khoác gió", "Combo 3 Quần"]
  );

  // filterDistinctTrending deduplicates accent-insensitively against recent queries.
  assert.deepEqual(filterDistinctTrending(["ao thun", "áo khoác gió"], ["Áo thun"]), [
    "áo khoác gió",
  ]);
});

test("qa-buyer6-05: normalizeSuggestResponse preserves max_price_vnd when higher than min_price_vnd and omits equal/missing max", () => {
  const gatewayPayload = {
    products: [
      {
        id: "prod-range",
        shop_id: "shop-a",
        name: "Xà phòng thảo mộc yến mạch",
        slug: "xa-phong-thao-moc-yen-mach",
        min_price_vnd: 95000,
        max_price_vnd: 225000,
      },
      {
        id: "prod-flat",
        shop_id: "shop-a",
        name: "Khăn mặt sợi tre",
        slug: "khan-mat-soi-tre",
        min_price_vnd: 120000,
        max_price_vnd: 120000,
      },
      {
        id: "prod-single",
        shop_id: "shop-a",
        name: "Lược gỗ thủ công",
        slug: "luoc-go-thu-cong",
        min_price_vnd: 85000,
      },
    ],
  };

  const normalized = normalizeSuggestResponse(gatewayPayload, { shopId: "shop-a" });
  assert.equal(normalized.suggestions.length, 3);
  assert.equal(normalized.suggestions[0]?.minPriceVnd, 95000);
  assert.equal(normalized.suggestions[0]?.maxPriceVnd, 225000);
  assert.equal(normalized.suggestions[1]?.minPriceVnd, 120000);
  assert.equal("maxPriceVnd" in (normalized.suggestions[1] ?? {}), false);
  assert.equal(normalized.suggestions[2]?.minPriceVnd, 85000);
  assert.equal("maxPriceVnd" in (normalized.suggestions[2] ?? {}), false);

  // Idempotent on BFF pass-through and drops invalid maxPriceVnd <= minPriceVnd
  assert.deepEqual(normalizeSuggestResponse(normalized), normalized);
  const bffInvalidMax = normalizeSuggestResponse({
    suggestions: [
      {
        kind: "product",
        text: "Gối tựa lưng",
        productId: "p-1",
        slug: "goi-tua-lung",
        minPriceVnd: 420000,
        maxPriceVnd: 465000,
      },
      {
        kind: "product",
        text: "Gối đơn giá",
        productId: "p-2",
        slug: "goi-don-gia",
        minPriceVnd: 200000,
        maxPriceVnd: 180000,
      },
    ],
    trending: [],
  });
  assert.equal(bffInvalidMax.suggestions[0]?.maxPriceVnd, 465000);
  assert.equal("maxPriceVnd" in (bffInvalidMax.suggestions[1] ?? {}), false);
});
