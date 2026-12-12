// Unit tests for cardPrimaryPriceVnd and filterSortPaginateByCardPrice (flash-aware card price sort/filter).
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/site/cardPricing.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { cardPrimaryPriceVnd, filterSortPaginateByCardPrice } from "./cardPricing.ts";
import {
  resolveProductCardFlashDisplay,
  resolveProductCardShopDiscountDisplay,
} from "./homeDiscovery.ts";

function makeProduct(overrides = {}) {
  return {
    id: "p-base",
    slug: "p-base",
    name: "Sản phẩm mẫu",
    price: 229000,
    isFlashSale: false,
    ...overrides,
  };
}

test("cardPrimaryPriceVnd matches displayed card price across flash, shop discount, regular, and ended flash states", () => {
  // 1. Active live Flash Sale card (152k, orig 179k) -> 152000
  const flashCard = makeProduct({
    id: "p-flash-152",
    price: 179000,
    isFlashSale: true,
    flashSalePreview: {
      flashPrice: 152000,
      originalPrice: 179000,
      skuId: "sku-f1",
      isPartial: true,
      minCatalogPrice: 152000,
      hasCheaperNonFlashSku: false,
      compareAtAppliesToAll: false,
      remainingQuota: 5,
      totalRemainingQuota: 5,
      variantLabel: "M",
      flashSkuCount: 1,
    },
  });
  assert.equal(cardPrimaryPriceVnd(flashCard), 152000);
  assert.equal(
    cardPrimaryPriceVnd(flashCard),
    resolveProductCardFlashDisplay(flashCard.flashSalePreview)?.primaryPriceVnd
  );

  // 2. Partial Flash Sale where another non-flash SKU is cheaper (120k < 152k) -> 120000
  const flashCheaperRegular = makeProduct({
    id: "p-flash-cheaper-reg",
    price: 120000,
    isFlashSale: true,
    flashSalePreview: {
      flashPrice: 152000,
      originalPrice: 179000,
      skuId: "sku-f2",
      isPartial: true,
      minCatalogPrice: 120000,
      hasCheaperNonFlashSku: true,
      compareAtAppliesToAll: false,
      remainingQuota: 3,
      totalRemainingQuota: 3,
      variantLabel: "XL",
      flashSkuCount: 1,
    },
  });
  assert.equal(cardPrimaryPriceVnd(flashCheaperRegular), 120000);
  assert.equal(
    cardPrimaryPriceVnd(flashCheaperRegular),
    resolveProductCardFlashDisplay(flashCheaperRegular.flashSalePreview)?.primaryPriceVnd
  );

  // 3. Shop discount card -> post-discount price (even when raw product.price differs)
  const shopDiscountCard = makeProduct({
    id: "p-shop-disc",
    price: 229000,
    shopDiscountPreview: {
      discountedPrice: 189000,
      originalPrice: 229000,
      isRange: false,
      minCatalogPrice: 189000,
      hasCheaperNonDiscountedSku: false,
    },
  });
  assert.equal(cardPrimaryPriceVnd(shopDiscountCard), 189000);
  assert.equal(
    cardPrimaryPriceVnd(shopDiscountCard),
    resolveProductCardShopDiscountDisplay(shopDiscountCard.shopDiscountPreview)?.primaryPriceVnd
  );

  // 4. Multi-variant shop discount with cheaper non-discounted SKU -> minCatalogPrice
  const shopDiscountCheaperNonDisc = makeProduct({
    id: "p-shop-disc-range",
    price: 150000,
    shopDiscountPreview: {
      discountedPrice: 166320,
      originalPrice: 189000,
      isRange: true,
      minCatalogPrice: 150000,
      hasCheaperNonDiscountedSku: true,
    },
  });
  assert.equal(cardPrimaryPriceVnd(shopDiscountCheaperNonDisc), 150000);
  assert.equal(
    cardPrimaryPriceVnd(shopDiscountCheaperNonDisc),
    resolveProductCardShopDiscountDisplay(shopDiscountCheaperNonDisc.shopDiscountPreview)
      ?.primaryPriceVnd
  );

  // 5. Regular card -> product.price
  const regularCard = makeProduct({ id: "p-reg", price: 229000 });
  assert.equal(cardPrimaryPriceVnd(regularCard), 229000);

  // 6. Ended / sold-out flash sale (no preview or remainingQuota=0) -> regular price
  const endedFlashNoPreview = makeProduct({ id: "p-ended-1", price: 179000, isFlashSale: false });
  assert.equal(cardPrimaryPriceVnd(endedFlashNoPreview), 179000);

  const soldOutFlash = makeProduct({
    id: "p-ended-2",
    price: 179000,
    isFlashSale: true,
    flashSalePreview: {
      ...flashCard.flashSalePreview,
      remainingQuota: 0,
    },
  });
  assert.equal(cardPrimaryPriceVnd(soldOutFlash), 179000);

  // 7. Explicit flashSaleOverride argument (used by SiteProductCard prop)
  assert.equal(cardPrimaryPriceVnd(regularCard, flashCard.flashSalePreview), 152000);
  assert.equal(cardPrimaryPriceVnd(flashCard, null), 179000);
});

test("filterSortPaginateByCardPrice sorts asc/desc with flash prices, filters inclusively, paginates, and preserves ties", () => {
  // Exact 4-product prod scenario (bach-dang):
  // search order: Flash 152k (orig 179k) -> Shop discount 189k (orig 229k) -> Flash 160k (orig 219k) -> Regular 229k
  const pFlash152 = makeProduct({
    id: "p-flash-152",
    price: 179000,
    isFlashSale: true,
    flashSalePreview: {
      flashPrice: 152000,
      originalPrice: 179000,
      skuId: "sku-152",
      isPartial: true,
      minCatalogPrice: 152000,
      hasCheaperNonFlashSku: false,
      compareAtAppliesToAll: false,
      remainingQuota: 8,
      totalRemainingQuota: 8,
      variantLabel: "M",
      flashSkuCount: 1,
    },
  });
  const pDisc189 = makeProduct({
    id: "p-disc-189",
    price: 189000,
    originalPrice: 229000,
    shopDiscountPreview: {
      discountedPrice: 189000,
      originalPrice: 229000,
      isRange: false,
      minCatalogPrice: 189000,
      hasCheaperNonDiscountedSku: false,
    },
  });
  const pFlash160 = makeProduct({
    id: "p-flash-160",
    price: 219000,
    isFlashSale: true,
    flashSalePreview: {
      flashPrice: 160000,
      originalPrice: 219000,
      skuId: "sku-160",
      isPartial: true,
      minCatalogPrice: 160000,
      hasCheaperNonFlashSku: false,
      compareAtAppliesToAll: false,
      remainingQuota: 4,
      totalRemainingQuota: 4,
      variantLabel: "L",
      flashSkuCount: 1,
    },
  });
  const pReg229 = makeProduct({ id: "p-reg-229", price: 229000 });

  const input = [pFlash152, pDisc189, pFlash160, pReg229];

  // 1. price_asc -> 152k, 160k, 189k, 229k
  const asc = filterSortPaginateByCardPrice(input, { sort: "price_asc", page: 1, pageSize: 12 });
  assert.deepEqual(
    asc.items.map((p) => p.id),
    ["p-flash-152", "p-flash-160", "p-disc-189", "p-reg-229"]
  );
  assert.equal(asc.total, 4);
  assert.equal(asc.hasMore, false);

  // 2. price_desc -> 229k, 189k, 160k, 152k
  const desc = filterSortPaginateByCardPrice(input, { sort: "price_desc", page: 1, pageSize: 12 });
  assert.deepEqual(
    desc.items.map((p) => p.id),
    ["p-reg-229", "p-disc-189", "p-flash-160", "p-flash-152"]
  );
  assert.equal(desc.total, 4);

  // 3. Filter 150.000-165.000 -> exact 2 flash cards
  const filtered = filterSortPaginateByCardPrice(input, {
    minPrice: 150000,
    maxPrice: 165000,
    sort: "newest",
    page: 1,
    pageSize: 12,
  });
  assert.deepEqual(
    filtered.items.map((p) => p.id),
    ["p-flash-152", "p-flash-160"]
  );
  assert.equal(filtered.total, 2);

  // 4. Inclusive bounds (152.000 and 160.000 both included)
  const inclusive = filterSortPaginateByCardPrice(input, {
    minPrice: 152000,
    maxPrice: 160000,
    sort: "price_asc",
    page: 1,
    pageSize: 12,
  });
  assert.deepEqual(
    inclusive.items.map((p) => p.id),
    ["p-flash-152", "p-flash-160"]
  );

  // 5. Pagination: pageSize 2, page 2 -> last 2 cards, total 4
  const page2 = filterSortPaginateByCardPrice(input, {
    sort: "price_asc",
    page: 2,
    pageSize: 2,
  });
  assert.deepEqual(
    page2.items.map((p) => p.id),
    ["p-disc-189", "p-reg-229"]
  );
  assert.equal(page2.total, 4);
  assert.equal(page2.page, 2);
  assert.equal(page2.pageSize, 2);
  assert.equal(page2.hasMore, false);

  // 6. upToPage: pageSize 2, page 2 -> all 4 cards cumulatively
  const upTo2 = filterSortPaginateByCardPrice(input, {
    sort: "price_asc",
    page: 2,
    pageSize: 2,
    upToPage: true,
  });
  assert.deepEqual(
    upTo2.items.map((p) => p.id),
    ["p-flash-152", "p-flash-160", "p-disc-189", "p-reg-229"]
  );
  assert.equal(upTo2.total, 4);

  // 7. Equal-price ties preserve input search order in both asc and desc
  const tieFirst = makeProduct({ id: "tie-first", price: 160000 });
  const tieSecond = makeProduct({ id: "tie-second", price: 160000 });
  const tieThird = makeProduct({ id: "tie-third", price: 160000 });
  assert.deepEqual(
    filterSortPaginateByCardPrice([tieFirst, tieSecond, tieThird], {
      sort: "price_asc",
      page: 1,
      pageSize: 10,
    }).items.map((p) => p.id),
    ["tie-first", "tie-second", "tie-third"]
  );
  assert.deepEqual(
    filterSortPaginateByCardPrice([tieFirst, tieSecond, tieThird], {
      sort: "price_desc",
      page: 1,
      pageSize: 10,
    }).items.map((p) => p.id),
    ["tie-first", "tie-second", "tie-third"]
  );
});
