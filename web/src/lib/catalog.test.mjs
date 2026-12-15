// Run: node --test src/lib/catalog.test.mjs
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const WEB_SRC = resolve(__dirname, "..");

const VIRTUAL_MODULES = {
  "virtual:react": `
    export function cache(fn) { return fn; }
    export default { cache };
  `,
  "virtual:next-headers": `
    export async function headers() { return new Headers(); }
    export async function cookies() { return { get() { return undefined; } }; }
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
    if (specifier === "react") return { shortCircuit: true, url: "virtual:react" };
    if (specifier === "next/headers") return { shortCircuit: true, url: "virtual:next-headers" };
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
    return nextLoad(url, context);
  },
});

const { fetchShopProductsBySkuIds, loadCatalogLookups } = await import("./catalog.ts");
const {
  collectCategoryBranchSlugs,
  extendCategoryIndexForShopProducts,
  mergeCategories,
  mergeProducts,
} = await import("./catalog-map.ts");
const { CATEGORIES, PRODUCTS } = await import("../data/products.ts");
const { isSeedImageToken } = await import("./product-image.ts");
const { searchProducts } = await import("./search.ts");

function jsonRes(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("loadCatalogLookups includes backend-only categories", async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (rawUrl) => {
    const url = new URL(String(rawUrl));
    if (url.pathname === "/api/v1/categories") {
      return jsonRes({
        categories: [
          { id: "cat-thu-cong", slug: "thu-cong-my-nghe", name: "Thủ công mỹ nghệ" },
          {
            id: "cat-gom",
            slug: "gom-su-my-nghe",
            name: "Gốm sứ mỹ nghệ",
            parent_id: "cat-thu-cong",
          },
        ],
      });
    }
    if (url.pathname === "/api/v1/shops") {
      return jsonRes({
        items: [
          {
            id: "shop-gom-1",
            name: "Gốm Men Lam Bát Tràng",
            description: "Cửa hàng mẫu minh hoạ nền tảng NexusMart.",
            status: "ACTIVE",
          },
        ],
        total: 1,
      });
    }
    if (url.pathname === "/api/v1/products") {
      return jsonRes({
        items: [
          {
            id: "prod-gom-1",
            shop_id: "shop-gom-1",
            category_id: "cat-gom",
            name: "Bình hoa men lam Bát Tràng",
            slug: "binh-hoa-men-lam-bat-trang",
            description: "Bình gốm vẽ tay men lam truyền thống.",
            images: ["/media/shops/shop-gom-1/binh-hoa-1.webp"],
            status: "APPROVED",
            skus: [
              {
                id: "sku-gom-1",
                sku_code: "GML-BH01-L",
                name: "Dung tích 1,2 lít",
                attributes: { "Dung tích": "1,2 lít" },
                price_vnd: 450000,
                available_stock: 12,
                is_active: true,
              },
            ],
          },
        ],
        total: 1,
      });
    }
    throw new Error(`Unexpected fetch URL: ${url.href}`);
  };

  try {
    const result = await loadCatalogLookups();
    assert.equal(result.error, null);

    const byId = result.lookups.product("prod-gom-1");
    assert.ok(byId, "lookup must include product in backend-only category gom-su-my-nghe");
    assert.equal(byId.categorySlug, "gom-su-my-nghe");
    assert.equal(byId.categoryName, "Gốm sứ mỹ nghệ");

    const bySku = result.lookups.productBySkuId("sku-gom-1");
    assert.ok(bySku, "SKU lookup must resolve product in backend-only category");
    assert.equal(bySku.categorySlug, "gom-su-my-nghe");

    const shop = result.lookups.shop("shop-gom-1");
    assert.ok(shop, "shop lookup must retain backend shop owning backend-only category product");
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("static jacket maps to ao-khoac", () => {
  const aoKhoac = CATEGORIES.find((c) => c.slug === "ao-khoac");
  assert.ok(aoKhoac, "CATEGORIES must include ao-khoac");
  assert.equal(aoKhoac.name, "Áo khoác");
  assert.ok(
    aoKhoac.subCategories?.some((sub) => sub.slug === "ao-khoac-gio"),
    "ao-khoac must contain subCategory ao-khoac-gio"
  );

  const tatPhuKien = CATEGORIES.find((c) => c.slug === "tat-phu-kien");
  assert.ok(tatPhuKien, "CATEGORIES must keep tat-phu-kien");
  assert.equal(
    tatPhuKien.subCategories?.some((sub) => sub.slug === "ao-khoac-gio"),
    false,
    "tat-phu-kien must no longer contain subCategory ao-khoac-gio"
  );

  const jacket = PRODUCTS.find((p) => p.slug === "ao-khoac-gio-nhe-gap-gon-xam-tro");
  assert.ok(jacket, "static jacket product must exist");
  assert.equal(jacket.categorySlug, "ao-khoac");
  assert.equal(jacket.categoryName, "Áo khoác");
});

test("mergeProducts uses backend-resolved category for content-enriched products", () => {
  const jacketContent = PRODUCTS.find((p) => p.slug === "ao-khoac-gio-nhe-gap-gon-xam-tro");
  assert.ok(jacketContent);
  const staleContent = {
    ...jacketContent,
    categorySlug: "tat-phu-kien",
    categoryName: "Tất & phụ kiện",
  };
  const gwCats = [
    { id: "cat-tt", slug: "thoi-trang", name: "Thời trang" },
    { id: "cat-ak", slug: "ao-khoac", name: "Áo khoác", parent_id: "cat-tt" },
    { id: "cat-akg", slug: "ao-khoac-gio", name: "Áo khoác gió gấp gọn", parent_id: "cat-ak" },
  ];
  const gwProduct = {
    id: "prod-ak-live",
    shop_id: "shop-sg-live",
    category_id: "cat-akg",
    name: jacketContent.name,
    slug: jacketContent.slug,
    status: "APPROVED",
    skus: [
      {
        id: "sku-ak-m",
        sku_code: jacketContent.skus[0].skuCode,
        price_vnd: 429000,
        available_stock: 8,
        is_active: true,
      },
    ],
  };

  const categoryIndex = extendCategoryIndexForShopProducts(
    mergeCategories(gwCats, [
      { slug: "ao-khoac", name: "Áo khoác", description: "", featuredImage: "" },
    ]),
    gwCats,
    [gwProduct]
  );

  const [mapped] = mergeProducts([gwProduct], {
    content: [staleContent],
    categories: categoryIndex,
    shopIdByBackend: new Map([["shop-sg-live", "shop-sai-gon"]]),
  });

  assert.ok(mapped);
  assert.equal(mapped.categorySlug, "ao-khoac-gio");
  assert.equal(mapped.categoryName, "Áo khoác gió gấp gọn");
  const leafCat = categoryIndex.categories.find((c) => c.slug === "ao-khoac-gio");
  const midCat = categoryIndex.categories.find((c) => c.slug === "ao-khoac");
  assert.equal(leafCat?.parentSlug, "ao-khoac");
  assert.equal(midCat?.parentSlug, "thoi-trang");
  assert.equal(
    collectCategoryBranchSlugs(categoryIndex.categories, "ao-khoac").has("ao-khoac-gio"),
    true
  );
  assert.equal(
    collectCategoryBranchSlugs(categoryIndex.categories, "thoi-trang").has("ao-khoac-gio"),
    true
  );
});

test("mergeProducts preserves maxPrice when active SKUs have distinct prices", () => {
  const gwCats = [{ id: "cat-1", slug: "ao-thun", name: "Áo thun" }];
  const multiPriceProduct = {
    id: "prod-range-1",
    shop_id: "shop-1",
    category_id: "cat-1",
    name: "Áo thun nhiều giá",
    slug: "ao-thun-nhieu-gia",
    status: "APPROVED",
    min_price_vnd: 189000,
    max_price_vnd: 259000,
    rating_avg_x100: 460,
    skus: [
      { id: "sku-s", sku_code: "AT-S", price_vnd: 189000, available_stock: 5, is_active: true },
      { id: "sku-xl", sku_code: "AT-XL", price_vnd: 259000, available_stock: 3, is_active: true },
    ],
  };
  const samePriceProduct = {
    id: "prod-flat-1",
    shop_id: "shop-1",
    category_id: "cat-1",
    name: "Áo thun đồng giá",
    slug: "ao-thun-dong-gia",
    status: "APPROVED",
    min_price_vnd: 199000,
    max_price_vnd: 199000,
    skus: [
      { id: "sku-m", sku_code: "AF-M", price_vnd: 199000, available_stock: 5, is_active: true },
      { id: "sku-l", sku_code: "AF-L", price_vnd: 199000, available_stock: 4, is_active: true },
    ],
  };

  const categoryIndex = mergeCategories(gwCats, [
    { slug: "ao-thun", name: "Áo thun", description: "", featuredImage: "" },
  ]);
  const mapped = mergeProducts([multiPriceProduct, samePriceProduct], {
    content: [],
    categories: categoryIndex,
    shopIdByBackend: new Map(),
  });

  assert.equal(mapped.length, 2);
  assert.equal(mapped[0].price, 189000);
  assert.equal(mapped[0].maxPrice, 259000);
  assert.equal(mapped[0].ratingAvgX100, 460);
  assert.equal(mapped[1].price, 199000);
  assert.equal(mapped[1].maxPrice, undefined);
});

test("mergeProducts drops content originalPrice when it does not exceed max variant price", () => {
  const baseContent = PRODUCTS.find((p) => typeof p.originalPrice === "number");
  assert.ok(baseContent);
  const gwCats = [{ id: "cat-1", slug: baseContent.categorySlug, name: baseContent.categoryName }];
  const categoryIndex = mergeCategories(gwCats, [
    {
      slug: baseContent.categorySlug,
      name: baseContent.categoryName,
      description: "",
      featuredImage: "",
    },
  ]);

  const contentWithMidOriginal = {
    ...baseContent,
    id: "prod-mid-orig",
    originalPrice: 219000,
    skus: [baseContent.skus[0]],
  };
  const gwRange = {
    id: "gw-mid-orig",
    shop_id: "shop-1",
    category_id: "cat-1",
    name: baseContent.name,
    slug: baseContent.slug,
    status: "APPROVED",
    min_price_vnd: 189000,
    max_price_vnd: 259000,
    rating_avg_x100: 460,
    skus: [
      {
        id: "sku-low",
        sku_code: baseContent.skus[0].skuCode,
        price_vnd: 189000,
        available_stock: 5,
        is_active: true,
      },
      {
        id: "sku-high",
        sku_code: `${baseContent.skus[0].skuCode}-XL`,
        price_vnd: 259000,
        available_stock: 3,
        is_active: true,
      },
    ],
  };

  const [dropped] = mergeProducts([gwRange], {
    content: [contentWithMidOriginal],
    categories: categoryIndex,
    shopIdByBackend: new Map(),
  });
  assert.equal(dropped.price, 189000);
  assert.equal(dropped.maxPrice, 259000);
  assert.equal(dropped.originalPrice, undefined);

  const [kept] = mergeProducts([gwRange], {
    content: [{ ...contentWithMidOriginal, originalPrice: 299000 }],
    categories: categoryIndex,
    shopIdByBackend: new Map(),
  });
  assert.equal(kept.originalPrice, 299000);
});

test("fetchShopProductsBySkuIds splits 150 SKUs into 2 shop-scoped batches <=100, drops foreign shops, and ignores failed batches", async () => {
  const origFetch = globalThis.fetch;
  const shopId = "shop-batch-1";
  const makeGwProd = (id, skuId, ownerShopId = shopId) => ({
    id,
    shop_id: ownerShopId,
    category_id: "cat-1",
    name: `SP ${id}`,
    slug: id,
    status: "APPROVED",
    skus: [{ id: skuId, sku_code: skuId, price_vnd: 100000, available_stock: 5, is_active: true }],
  });

  try {
    // 1. 150 unique SKUs (+ duplicates): 2 calls, <=100 each, shop_id on every call, foreign shop dropped
    const calls = [];
    globalThis.fetch = async (rawUrl) => {
      const url = new URL(String(rawUrl));
      const ids = (url.searchParams.get("sku_ids") ?? "").split(",").filter(Boolean);
      calls.push({
        shopId: url.searchParams.get("shop_id"),
        pageSize: url.searchParams.get("page_size"),
        count: ids.length,
      });
      return jsonRes({
        items: [
          makeGwProd(`prod-for-${ids[0]}`, ids[0], shopId),
          makeGwProd(`foreign-for-${ids[0]}`, ids[0], "shop-other-999"),
        ],
        total: 2,
      });
    };

    const skuIds = Array.from({ length: 150 }, (_, i) => `sku-b-${String(i).padStart(3, "0")}`);
    const { products, complete } = await fetchShopProductsBySkuIds(
      [...skuIds, skuIds[0], skuIds[1]],
      shopId
    );
    assert.equal(complete, true);
    assert.equal(calls.length, 2);
    assert.deepEqual(
      calls.map((c) => c.count).sort((a, b) => b - a),
      [100, 50]
    );
    for (const c of calls) {
      assert.equal(c.shopId, shopId);
      assert.equal(c.pageSize, "100");
      assert.ok(c.count <= 100);
    }
    assert.equal(products.length, 2);
    assert.ok(products.every((p) => p.shop_id === shopId));

    // 2. Partial batch failure (500 on one batch): does not throw, keeps products from healthy batch
    let partialIdx = 0;
    globalThis.fetch = async (rawUrl) => {
      const url = new URL(String(rawUrl));
      const ids = (url.searchParams.get("sku_ids") ?? "").split(",").filter(Boolean);
      partialIdx += 1;
      if (partialIdx === 1) {
        return jsonRes({ error: { code: "INTERNAL", message: "boom" } }, 500);
      }
      return jsonRes({ items: [makeGwProd(`ok-${ids[0]}`, ids[0], shopId)], total: 1 });
    };

    const partialSkus = Array.from(
      { length: 120 },
      (_, i) => `sku-err-${String(i).padStart(3, "0")}`
    );
    const { products: partial, complete: partialComplete } = await fetchShopProductsBySkuIds(
      partialSkus,
      shopId
    );
    assert.equal(partialComplete, false);
    assert.equal(partial.length, 1);
    assert.equal(partial[0].shop_id, shopId);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("mergeProducts resolves all real img: PRODUCTS from backend media while keeping all legacy static PRODUCTS unchanged", () => {
  const legacyProducts = PRODUCTS.filter((p) => !isSeedImageToken(p.image));
  const seedImgProducts = PRODUCTS.filter((p) => isSeedImageToken(p.image));
  assert.equal(legacyProducts.length, 18, "expected 18 legacy static-image products");
  assert.ok(seedImgProducts.length > 0, "expected seed img: products in PRODUCTS");

  const gwCats = [...new Set(PRODUCTS.map((p) => p.categorySlug))].map((slug, idx) => ({
    id: `cat-real-${idx}`,
    slug,
    name: slug,
  }));
  const catIdBySlug = new Map(gwCats.map((c) => [c.slug, c.id]));
  const categoryIndex = extendCategoryIndexForShopProducts(
    mergeCategories(gwCats, CATEGORIES),
    gwCats,
    gwCats.map((c) => ({
      id: `probe-${c.id}`,
      shop_id: "shop-probe",
      category_id: c.id,
      name: c.name,
      status: "APPROVED",
      skus: [{ id: `s-${c.id}`, sku_code: `P-${c.id}`, price_vnd: 100000, available_stock: 1 }],
    }))
  );

  const gwProducts = PRODUCTS.map((p, idx) => ({
    id: `gw-real-${idx}`,
    shop_id: `gw-${p.shopId}`,
    category_id: catIdBySlug.get(p.categorySlug),
    name: p.name,
    slug: p.slug,
    images: p.gallery.map((_, imgIdx) => `/media/shops/${p.shopId}/${p.id}-${imgIdx}.webp`),
    status: "APPROVED",
    skus: p.skus.map((sku, skuIdx) => ({
      id: `gw-sku-${idx}-${skuIdx}`,
      sku_code: sku.skuCode,
      price_vnd: sku.price,
      available_stock: sku.stock,
      image_url: `/media/shops/${p.shopId}/${p.id}-${sku.colorCode}.webp`,
      is_active: true,
    })),
  }));

  const shopIdByBackend = new Map(
    [...new Set(PRODUCTS.map((p) => p.shopId))].map((sid) => [`gw-${sid}`, sid])
  );
  const merged = mergeProducts(gwProducts, {
    content: PRODUCTS,
    categories: categoryIndex,
    shopIdByBackend,
  });
  assert.equal(merged.length, PRODUCTS.length);

  const mergedById = new Map(merged.map((m) => [m.id, m]));
  for (const legacy of legacyProducts) {
    const m = mergedById.get(legacy.id);
    assert.ok(m, `legacy product ${legacy.id} missing after merge`);
    assert.equal(m.image, legacy.image);
    assert.deepEqual(m.gallery, legacy.gallery);
    assert.equal(m.onModelImage, legacy.onModelImage);
    assert.deepEqual(
      m.colors.map((c) => c.image),
      legacy.colors.map((c) => c.image)
    );
  }

  for (const seedProd of seedImgProducts) {
    const m = mergedById.get(seedProd.id);
    assert.ok(m, `seed product ${seedProd.id} missing after merge`);
    assert.equal(
      m.image,
      `/media/shops/${seedProd.shopId}/${seedProd.id}-0.webp`,
      `seed product ${seedProd.id} image must come from backend p.images[0]`
    );
    assert.equal(m.gallery.length, seedProd.gallery.length);
    for (const color of m.colors) {
      assert.equal(
        color.image,
        `/media/shops/${seedProd.shopId}/${seedProd.id}-${color.code}.webp`,
        `seed product ${seedProd.id} color ${color.code} must use backend SKU image_url`
      );
    }
    assert.equal(
      JSON.stringify(m).includes("img:"),
      false,
      `seed product ${seedProd.id} leaked img: token after merge`
    );
  }
});

test("searchProducts default catalog guard strips img: tokens while preserving legacy static images", () => {
  const all = searchProducts("");
  assert.equal(all.length, PRODUCTS.length);
  for (const p of all) {
    assert.equal(
      JSON.stringify(p).includes("img:"),
      false,
      `searchProducts("") leaked img: on ${p.id}`
    );
  }

  const tees = searchProducts("ao thun");
  assert.ok(tees.length >= 3);
  for (const p of tees) {
    assert.equal(
      JSON.stringify(p).includes("img:"),
      false,
      `searchProducts("ao thun") leaked img: on ${p.id}`
    );
  }

  const legacy = all.find((p) => p.slug === "ao-thun-cotton-compact-220gsm-co-tron");
  if (legacy) {
    assert.ok(legacy.image.startsWith("/products/"));
  }
});
