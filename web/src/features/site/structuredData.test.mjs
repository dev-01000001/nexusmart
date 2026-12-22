import assert from "node:assert/strict";
import { test } from "node:test";
import { productJsonLd, storeJsonLd } from "./structuredData.ts";

const base = {
  product: {
    name: "Áo thun Cotton",
    slug: "ao-thun-cotton",
    description: "Áo thun may tại xưởng.",
    image: "/media/a.webp",
    gallery: ["/media/a.webp", "/banners/fabric-closeup.jpg", "/media/b.webp"],
    categoryName: "Áo thun",
    price: 200_000,
    skus: [
      { skuId: "s1", skuCode: "A-S", colorCode: "den", size: "S", stock: 5, price: 200_000 },
      { skuId: "s2", skuCode: "A-M", colorCode: "den", size: "M", stock: 0, price: 200_000 },
    ],
  },
  siteOrigin: "https://xuong-det.test",
  storeName: "Xưởng Dệt",
  liveFlashItem: null,
  activeShopDiscountBySkuId: {},
  reviews: null,
  open: true,
};

test("product data repeats the page: one price, own images, no rating without reviews", () => {
  const [product, breadcrumb] = productJsonLd(base);
  assert.equal(product.offers["@type"], "Offer");
  assert.equal(product.offers.price, 200_000);
  assert.equal(product.offers.priceCurrency, "VND");
  assert.equal(product.offers.availability, "https://schema.org/InStock");
  assert.deepEqual(product.image, [
    "https://xuong-det.test/media/a.webp",
    "https://xuong-det.test/media/b.webp",
  ]);
  assert.equal("aggregateRating" in product, false);
  assert.deepEqual(
    breadcrumb.itemListElement.map((entry) => [entry.position, entry.item]),
    [
      [1, "https://xuong-det.test/"],
      [2, "https://xuong-det.test/products"],
      [3, "https://xuong-det.test/products/ao-thun-cotton"],
    ]
  );
});

test("product data follows the running discount, real reviews and a closed shop", () => {
  const [product] = productJsonLd({
    ...base,
    liveFlashItem: {
      skuDetailsBySku: {
        s1: {
          id: "f1",
          skuId: "s1",
          flashPrice: 150_000,
          originalPrice: 200_000,
          totalQuota: 10,
          remainingQuota: 4,
          limitPerBuyer: 1,
        },
      },
    },
    reviews: { rating_avg_x100: 467, review_count: 12 },
    open: false,
  });
  assert.deepEqual(
    [product.offers["@type"], product.offers.lowPrice, product.offers.highPrice],
    ["AggregateOffer", 150_000, 200_000]
  );
  assert.equal(product.offers.availability, "https://schema.org/OutOfStock");
  assert.equal(product.aggregateRating.ratingValue, 4.67);
  assert.equal(product.aggregateRating.reviewCount, 12);
});

test("store data leaves out what the shop has not filled in", () => {
  const [site, store] = storeJsonLd({ name: "Xưởng Dệt", siteOrigin: "https://xuong-det.test" });
  assert.equal(site.url, "https://xuong-det.test/");
  assert.deepEqual(Object.keys(store), ["@context", "@type", "name", "url"]);
});
