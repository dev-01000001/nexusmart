// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/lib/catalog-map.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildCategoryProductCounts,
  buildCategoryTreeFromFacetCounts,
  markFlashProducts,
  mergeCategories,
  mergeProducts,
} from "./catalog-map.ts";
import { DEFAULT_PRODUCT_FALLBACK_IMAGE, isSeedImageToken } from "./product-image.ts";

/**
 * 3-level category tree (parent -> child -> grandchild):
 *   thoi-trang
 *     ├── ao-thun
 *     │     └── ao-thun-co-tron
 *     └── do-lot
 *           └── do-lot-nam
 *   phu-kien (unused sibling branch)
 */
const THREE_LEVEL_TREE = [
  { slug: "thoi-trang", name: "Thời trang", description: "", featuredImage: "" },
  {
    slug: "ao-thun",
    name: "Áo thun",
    parentSlug: "thoi-trang",
    description: "",
    featuredImage: "",
  },
  {
    slug: "ao-thun-co-tron",
    name: "Áo thun cổ tròn",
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
    slug: "do-lot-nam",
    name: "Đồ lót nam",
    parentSlug: "do-lot",
    description: "",
    featuredImage: "",
  },
  { slug: "phu-kien", name: "Phụ kiện", description: "", featuredImage: "" },
];

test("buildCategoryTreeFromFacetCounts does not double-count branch facets across a 3-level tree", () => {
  // Mirrors services/search category_ancestor_ids facets for Bạch Đằng (3 tees + 1 underwear = 4 total).
  const branchFacets = new Map([
    ["thoi-trang", 4],
    ["ao-thun", 3],
    ["ao-thun-co-tron", 3],
    ["do-lot", 1],
    ["do-lot-nam", 1],
  ]);

  const result = buildCategoryTreeFromFacetCounts(THREE_LEVEL_TREE, branchFacets, {
    facetMode: "branch",
  });

  assert.deepEqual(result.counts, {
    "thoi-trang": 4,
    "ao-thun": 3,
    "ao-thun-co-tron": 3,
    "do-lot": 1,
    "do-lot-nam": 1,
  });
  assert.deepEqual(
    result.categories.map((c) => c.slug),
    ["thoi-trang", "ao-thun", "ao-thun-co-tron", "do-lot", "do-lot-nam"]
  );

  // Matches buildCategoryProductCounts on the equivalent product list
  const fallback = buildCategoryProductCounts(result.categories, [
    { categorySlug: "ao-thun-co-tron" },
    { categorySlug: "ao-thun-co-tron" },
    { categorySlug: "ao-thun-co-tron" },
    { categorySlug: "do-lot-nam" },
  ]);
  for (const [slug, count] of fallback.entries()) {
    assert.equal(result.counts[slug], count, `mismatch for ${slug}`);
  }
});

test("buildCategoryTreeFromFacetCounts preserves direct products on parent/child in branch mode and backfills missing ancestors", () => {
  // 2 direct in thoi-trang + 1 direct in ao-thun + 3 in ao-thun-co-tron + 1 in do-lot-nam = 7 total
  const branchWithDirectAtParent = new Map([
    ["thoi-trang", 7],
    ["ao-thun", 4],
    ["ao-thun-co-tron", 3],
    ["do-lot", 1],
    ["do-lot-nam", 1],
  ]);
  const resFull = buildCategoryTreeFromFacetCounts(THREE_LEVEL_TREE, branchWithDirectAtParent, {
    facetMode: "branch",
  });
  assert.deepEqual(resFull.counts, {
    "thoi-trang": 7,
    "ao-thun": 4,
    "ao-thun-co-tron": 3,
    "do-lot": 1,
    "do-lot-nam": 1,
  });

  // Partial facet payload missing intermediate ancestor `ao-thun` and root `thoi-trang`
  const missingAncestors = new Map([
    ["ao-thun-co-tron", 3],
    ["do-lot-nam", 1],
  ]);
  const resBackfilled = buildCategoryTreeFromFacetCounts(THREE_LEVEL_TREE, missingAncestors, {
    facetMode: "branch",
  });
  assert.deepEqual(resBackfilled.counts, {
    "thoi-trang": 4,
    "ao-thun": 3,
    "ao-thun-co-tron": 3,
    "do-lot": 1,
    "do-lot-nam": 1,
  });
});

test("buildCategoryTreeFromFacetCounts rolls up 3-level direct facets accurately in direct and auto modes", () => {
  // Leaf-only direct facets
  const leafDirect = new Map([
    ["ao-thun-co-tron", 3],
    ["do-lot-nam", 1],
  ]);
  const resLeaf = buildCategoryTreeFromFacetCounts(THREE_LEVEL_TREE, leafDirect, {
    facetMode: "direct",
  });
  assert.deepEqual(resLeaf.counts, {
    "thoi-trang": 4,
    "ao-thun": 3,
    "ao-thun-co-tron": 3,
    "do-lot": 1,
    "do-lot-nam": 1,
  });

  // Direct facets with products assigned at all 3 levels (1 on root, 1 on child, 3+1 on grandchildren = 6 total)
  const multiLevelDirect = new Map([
    ["thoi-trang", 1],
    ["ao-thun", 1],
    ["ao-thun-co-tron", 3],
    ["do-lot-nam", 1],
  ]);
  const expectedMulti = {
    "thoi-trang": 6,
    "ao-thun": 4,
    "ao-thun-co-tron": 3,
    "do-lot": 1,
    "do-lot-nam": 1,
  };
  assert.deepEqual(
    buildCategoryTreeFromFacetCounts(THREE_LEVEL_TREE, multiLevelDirect, { facetMode: "direct" })
      .counts,
    expectedMulti
  );
  assert.deepEqual(
    buildCategoryTreeFromFacetCounts(THREE_LEVEL_TREE, multiLevelDirect, { facetMode: "auto" })
      .counts,
    expectedMulti
  );
});

test("buildCategoryTreeFromFacetCounts retains activeSlug chain and strips dangling parentSlug", () => {
  const res = buildCategoryTreeFromFacetCounts(
    THREE_LEVEL_TREE,
    new Map([["ao-thun-co-tron", 2]]),
    { activeSlug: "phu-kien", facetMode: "branch" }
  );
  assert.deepEqual(
    res.categories.map((c) => c.slug),
    ["thoi-trang", "ao-thun", "ao-thun-co-tron", "phu-kien"]
  );
  assert.equal(res.counts["phu-kien"], undefined);
  assert.equal(res.counts["thoi-trang"], 2);
});

test("mergeProducts resets static isFlashSale and markFlashProducts derives it from live slots", () => {
  const staticContentProduct = {
    id: "prod-static-flash",
    slug: "ao-thun-co-tron-static",
    name: "Áo thun cổ tròn",
    shortName: "Áo thun",
    categorySlug: "ao-thun",
    categoryName: "Áo thun",
    shopId: "shop-content",
    gender: "unisex",
    price: 199000,
    image: "/banners/fabric-closeup.jpg",
    gallery: ["/banners/fabric-closeup.jpg"],
    colors: [
      { code: "trang", name: "Trắng", hex: "#ffffff", image: "/banners/fabric-closeup.jpg" },
    ],
    sizes: ["M"],
    skus: [{ skuCode: "SKU-FLASH-01", colorCode: "trang", size: "M", stock: 10, price: 199000 }],
    fabric: "Cotton",
    gsm: 220,
    fit: "Regular",
    origin: "Việt Nam",
    careGuide: [],
    highlights: [],
    description: "Sản phẩm mẫu có cờ flash sale tĩnh.",
    sizeChart: [],
    isFlashSale: true,
  };

  const gwProduct = {
    id: "gw-prod-1",
    shop_id: "gw-shop-1",
    category_id: "gw-cat-1",
    name: "Áo thun cổ tròn",
    slug: "ao-thun-co-tron-static",
    status: "APPROVED",
    skus: [
      {
        id: "gw-sku-1",
        sku_code: "SKU-FLASH-01",
        price_vnd: 199000,
        available_stock: 15,
        is_active: true,
      },
    ],
  };

  const ctx = {
    content: [staticContentProduct],
    categories: {
      slugById: new Map([["gw-cat-1", "ao-thun"]]),
      categories: [{ slug: "ao-thun", name: "Áo thun", description: "", featuredImage: "" }],
    },
    shopIdByBackend: new Map([["gw-shop-1", "shop-content"]]),
  };

  const merged = mergeProducts([gwProduct], ctx);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].id, staticContentProduct.id);
  assert.equal(merged[0].isFlashSale, false);

  const makeSlot = (status) => ({
    id: `slot-${status}`,
    label: "20:00",
    startTime: "20:00",
    endTime: "23:59",
    status,
    statusLabel: status === "live" ? "Đang diễn ra" : "Đã kết thúc",
    items: [
      {
        id: "fs-item-1",
        productId: merged[0].id,
        flashPrice: 149000,
        originalPrice: 199000,
        totalQuota: 50,
        remainingQuota: 20,
        limitPerBuyer: 2,
      },
    ],
  });

  const withLive = markFlashProducts(merged, [makeSlot("live")]);
  assert.equal(withLive[0].isFlashSale, true);

  const withEnded = markFlashProducts(merged, [makeSlot("ended")]);
  assert.equal(withEnded[0].isFlashSale, false);

  const withEmpty = markFlashProducts(merged, []);
  assert.equal(withEmpty[0].isFlashSale, false);
});

test("mergeProducts resolves img: content images from backend p.images and SKU image_url and drops img: auxiliary fields", () => {
  const seedContent = {
    id: "prod-bd-seed-img",
    slug: "ao-thun-cotton-bach-dang",
    name: "Áo thun Cotton Bạch Đằng",
    shortName: "Áo thun Bạch Đằng",
    categorySlug: "ao-thun",
    categoryName: "Áo thun",
    shopId: "shop-bach-dang",
    gender: "nam",
    price: 199000,
    image: "img:apparel/bd-cotim-trang",
    onModelImage: "img:apparel/bd-cotim-model",
    videoPoster: "img:apparel/bd-cotim-poster",
    videoUrl: "img:apparel/bd-cotim-video",
    gallery: ["img:apparel/bd-cotim-trang", "img:apparel/bd-cotim-xamda"],
    colors: [
      { code: "trang", name: "Trắng", hex: "#f5f5f5", image: "img:apparel/bd-cotim-trang" },
      { code: "xamda", name: "Xám đá", hex: "#8c9296", image: "img:apparel/bd-cotim-xamda" },
      { code: "den", name: "Đen", hex: "#1e2226", image: "img:apparel/bd-cotim-den" },
    ],
    sizes: ["S", "M"],
    skus: [
      { skuCode: "BD-AT20-TRANG-S", colorCode: "trang", size: "S", stock: 10, price: 199000 },
      { skuCode: "BD-AT20-XAMDA-S", colorCode: "xamda", size: "S", stock: 8, price: 199000 },
      { skuCode: "BD-AT20-XAMDA-M", colorCode: "xamda", size: "M", stock: 6, price: 199000 },
      { skuCode: "BD-AT20-DEN-S", colorCode: "den", size: "S", stock: 4, price: 199000 },
    ],
    fabric: "Cotton Compact 220gsm",
    gsm: 220,
    fit: "Regular",
    origin: "Hải Phòng",
    careGuide: [],
    highlights: [],
    description: "Mô tả mẫu",
    sizeChart: [],
  };

  const gwProduct = {
    id: "gw-prod-bd-1",
    shop_id: "gw-shop-bd",
    category_id: "gw-cat-1",
    name: "Áo thun Cotton Bạch Đằng",
    slug: "ao-thun-cotton-bach-dang",
    images: ["/media/shops/bd/trang-1.webp", "/media/shops/bd/xamda-1.webp"],
    status: "APPROVED",
    skus: [
      {
        id: "sku-1",
        sku_code: "BD-AT20-TRANG-S",
        price_vnd: 199000,
        available_stock: 10,
        image_url: "/media/shops/bd/sku-trang.webp",
        is_active: true,
      },
      {
        id: "sku-2",
        sku_code: "BD-AT20-XAMDA-S",
        price_vnd: 199000,
        available_stock: 8,
        image_url: "",
        is_active: true,
      },
      {
        id: "sku-3",
        sku_code: "BD-AT20-XAMDA-M",
        price_vnd: 199000,
        available_stock: 6,
        image_url: "/media/shops/bd/sku-xamda.webp",
        is_active: true,
      },
      {
        id: "sku-4",
        sku_code: "BD-AT20-DEN-S",
        price_vnd: 199000,
        available_stock: 4,
        is_active: true,
      },
    ],
  };

  const ctx = {
    content: [seedContent],
    categories: {
      slugById: new Map([["gw-cat-1", "ao-thun"]]),
      categories: [{ slug: "ao-thun", name: "Áo thun", description: "", featuredImage: "" }],
    },
    shopIdByBackend: new Map([["gw-shop-bd", "shop-bach-dang"]]),
  };

  const [mapped] = mergeProducts([gwProduct], ctx);
  assert.ok(mapped);
  assert.equal(mapped.image, "/media/shops/bd/trang-1.webp");
  assert.deepEqual(mapped.gallery, [
    "/media/shops/bd/trang-1.webp",
    "/media/shops/bd/xamda-1.webp",
  ]);
  assert.equal(mapped.colors[0].image, "/media/shops/bd/sku-trang.webp");
  assert.equal(mapped.colors[1].image, "/media/shops/bd/sku-xamda.webp");
  assert.equal(
    mapped.colors[2].image,
    "/media/shops/bd/trang-1.webp",
    "color without SKU image_url must fall back to fallbackImage"
  );
  assert.equal(mapped.onModelImage, undefined);
  assert.equal("onModelImage" in mapped, false);
  assert.equal(mapped.videoPoster, undefined);
  assert.equal("videoPoster" in mapped, false);
  assert.equal(mapped.videoUrl, undefined);
  assert.equal("videoUrl" in mapped, false);
  assert.equal(JSON.stringify(mapped).includes("img:"), false);
});

test("mergeProducts falls back safely when img: content has empty backend p.images and/or SKU image_url", () => {
  const seedContent = {
    id: "prod-bd-empty-img",
    slug: "ao-thun-empty-backend-img",
    name: "Áo thun thiếu ảnh",
    shortName: "Áo thun",
    categorySlug: "ao-thun",
    categoryName: "Áo thun",
    shopId: "shop-bach-dang",
    gender: "unisex",
    price: 159000,
    image: "img:apparel/bd-empty",
    gallery: ["img:apparel/bd-empty"],
    colors: [{ code: "den", name: "Đen", hex: "#111111", image: "img:apparel/bd-empty" }],
    sizes: ["M"],
    skus: [{ skuCode: "BD-EMP-DEN-M", colorCode: "den", size: "M", stock: 5, price: 159000 }],
    fabric: "Cotton",
    gsm: 200,
    fit: "Regular",
    origin: "Việt Nam",
    careGuide: [],
    highlights: [],
    description: "Mô tả",
    sizeChart: [],
  };
  const ctx = {
    content: [seedContent],
    categories: {
      slugById: new Map([["gw-cat-1", "ao-thun"]]),
      categories: [{ slug: "ao-thun", name: "Áo thun", description: "", featuredImage: "" }],
    },
    shopIdByBackend: new Map([["gw-shop-bd", "shop-bach-dang"]]),
  };

  // Empty p.images but SKU has image_url -> uses SKU image_url
  const [fromSku] = mergeProducts(
    [
      {
        id: "gw-1",
        shop_id: "gw-shop-bd",
        category_id: "gw-cat-1",
        name: "Áo thun thiếu ảnh",
        images: [],
        status: "APPROVED",
        skus: [
          {
            id: "sku-1",
            sku_code: "BD-EMP-DEN-M",
            price_vnd: 159000,
            available_stock: 5,
            image_url: "/media/shops/bd/sku-only.webp",
            is_active: true,
          },
        ],
      },
    ],
    ctx
  );
  assert.equal(fromSku.image, "/media/shops/bd/sku-only.webp");
  assert.deepEqual(fromSku.gallery, ["/media/shops/bd/sku-only.webp"]);
  assert.equal(fromSku.colors[0].image, "/media/shops/bd/sku-only.webp");

  // Neither p.images nor SKU image_url -> uses DEFAULT_PRODUCT_FALLBACK_IMAGE
  const [fromDefault] = mergeProducts(
    [
      {
        id: "gw-2",
        shop_id: "gw-shop-bd",
        category_id: "gw-cat-1",
        name: "Áo thun thiếu ảnh",
        images: [],
        status: "APPROVED",
        skus: [
          {
            id: "sku-2",
            sku_code: "BD-EMP-DEN-M",
            price_vnd: 159000,
            available_stock: 5,
            is_active: true,
          },
        ],
      },
    ],
    ctx
  );
  assert.equal(fromDefault.image, DEFAULT_PRODUCT_FALLBACK_IMAGE);
  assert.deepEqual(fromDefault.gallery, [DEFAULT_PRODUCT_FALLBACK_IMAGE]);
  assert.equal(fromDefault.colors[0].image, DEFAULT_PRODUCT_FALLBACK_IMAGE);
  assert.equal(JSON.stringify(fromDefault).includes("img:"), false);
});

test("mergeProducts preserves static /products/, /models/, /atmosphere/ images for legacy products unchanged", () => {
  const legacyContent = {
    id: "prod-legacy-1",
    slug: "ao-thun-cotton-compact-trang",
    name: "Áo thun Cotton Compact Trắng",
    shortName: "Áo thun Trắng",
    categorySlug: "ao-thun",
    categoryName: "Áo thun",
    shopId: "shop-bach-dang",
    gender: "nam",
    price: 199000,
    image: "/products/ao-thun-cotton-trang.png",
    onModelImage: "/models/model-ao-thun-trang.jpg",
    videoPoster: "/atmosphere/fabric-cotton.jpg",
    gallery: [
      "/products/ao-thun-cotton-trang.png",
      "/models/model-ao-thun-trang.jpg",
      "/atmosphere/fabric-cotton.jpg",
    ],
    colors: [
      {
        code: "trang",
        name: "Trắng",
        hex: "#ffffff",
        image: "/products/ao-thun-cotton-trang.png",
      },
      {
        code: "den",
        name: "Đen",
        hex: "#1c2024",
        image: "/products/ao-thun-cotton-den.png",
      },
    ],
    sizes: ["M"],
    skus: [
      { skuCode: "LEG-TRANG-M", colorCode: "trang", size: "M", stock: 10, price: 199000 },
      { skuCode: "LEG-DEN-M", colorCode: "den", size: "M", stock: 8, price: 199000 },
    ],
    fabric: "Cotton",
    gsm: 220,
    fit: "Regular",
    origin: "Hải Phòng",
    careGuide: [],
    highlights: [],
    description: "Sản phẩm cũ",
    sizeChart: [],
  };

  const gwProduct = {
    id: "gw-legacy-1",
    shop_id: "gw-shop-bd",
    category_id: "gw-cat-1",
    name: legacyContent.name,
    slug: legacyContent.slug,
    images: ["/media/shops/bd/backend-override-should-not-replace-legacy.webp"],
    status: "APPROVED",
    skus: [
      {
        id: "sku-leg-1",
        sku_code: "LEG-TRANG-M",
        price_vnd: 199000,
        available_stock: 10,
        image_url: "/media/shops/bd/backend-sku-trang.webp",
        is_active: true,
      },
      {
        id: "sku-leg-2",
        sku_code: "LEG-DEN-M",
        price_vnd: 199000,
        available_stock: 8,
        image_url: "/media/shops/bd/backend-sku-den.webp",
        is_active: true,
      },
    ],
  };

  const [mapped] = mergeProducts([gwProduct], {
    content: [legacyContent],
    categories: {
      slugById: new Map([["gw-cat-1", "ao-thun"]]),
      categories: [{ slug: "ao-thun", name: "Áo thun", description: "", featuredImage: "" }],
    },
    shopIdByBackend: new Map([["gw-shop-bd", "shop-bach-dang"]]),
  });

  assert.equal(mapped.image, "/products/ao-thun-cotton-trang.png");
  assert.equal(mapped.onModelImage, "/models/model-ao-thun-trang.jpg");
  assert.equal(mapped.videoPoster, "/atmosphere/fabric-cotton.jpg");
  assert.deepEqual(mapped.gallery, [
    "/products/ao-thun-cotton-trang.png",
    "/models/model-ao-thun-trang.jpg",
    "/atmosphere/fabric-cotton.jpg",
  ]);
  assert.equal(mapped.colors[0].image, "/products/ao-thun-cotton-trang.png");
  assert.equal(mapped.colors[1].image, "/products/ao-thun-cotton-den.png");
});

test("mergeCategories and generic mergeProducts strip stray img: tokens", () => {
  const catIndex = mergeCategories(
    [
      { id: "c1", slug: "ao-thun", name: "Áo thun" },
      { id: "c2", slug: "ao-polo", name: "Áo polo" },
    ],
    [
      { slug: "ao-thun", name: "Áo thun", description: "", featuredImage: "img:apparel/cat-tee" },
      {
        slug: "ao-polo",
        name: "Áo polo",
        description: "",
        featuredImage: "/products/ao-polo-xanh.png",
      },
    ]
  );
  assert.equal(catIndex.categories.find((c) => c.slug === "ao-thun")?.featuredImage, "");
  assert.equal(
    catIndex.categories.find((c) => c.slug === "ao-polo")?.featuredImage,
    "/products/ao-polo-xanh.png"
  );

  const [genericProd] = mergeProducts(
    [
      {
        id: "gw-gen-1",
        shop_id: "gw-shop-1",
        category_id: "c1",
        name: "Sản phẩm không content",
        images: ["img:apparel/stray-token"],
        status: "APPROVED",
        skus: [
          {
            id: "sku-gen-1",
            sku_code: "GEN-01",
            price_vnd: 120000,
            available_stock: 5,
            image_url: "img:apparel/stray-sku",
            is_active: true,
          },
        ],
      },
    ],
    { content: [], categories: catIndex, shopIdByBackend: new Map() }
  );
  assert.equal(isSeedImageToken(genericProd.image), false);
  assert.equal(genericProd.image, DEFAULT_PRODUCT_FALLBACK_IMAGE);
  assert.deepEqual(genericProd.gallery, [DEFAULT_PRODUCT_FALLBACK_IMAGE]);
  assert.equal(genericProd.colors[0].image, DEFAULT_PRODUCT_FALLBACK_IMAGE);
});
