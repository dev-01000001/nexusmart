// Unit tests for PDP SKU query-param selection and Flash Sale variant indicators.
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/product/pdpFlashHelpers.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildFlashSaleUserRemainingMap,
  getPdpSkuKey,
  isFlashSaleItemQuotaExhaustedForUser,
  isOptionValueOnFlashSale,
  listActivePdpFlashOptions,
  resolveInitialPdpSku,
  resolvePdpSkuPromotion,
  resolveSelectedPdpSku,
} from "./pdpFlashHelpers.ts";

const SAMPLE_SKUS = [
  {
    sku: {
      skuId: "sku-w-s",
      skuCode: "BD-TEE-W-S",
      colorCode: "trang",
      size: "S",
      stock: 18,
      price: 179000,
    },
    optionMap: { color: "Trắng tinh", size: "S" },
    image: "/products/trang.png",
    label: "Trắng tinh / S",
  },
  {
    sku: {
      skuId: "sku-w-m",
      skuCode: "BD-TEE-W-M",
      colorCode: "trang",
      size: "M",
      stock: 28,
      price: 179000,
    },
    optionMap: { color: "Trắng tinh", size: "M" },
    image: "/products/trang.png",
    label: "Trắng tinh / M",
  },
  {
    sku: {
      skuId: "sku-g-m",
      skuCode: "BD-TEE-G-M",
      colorCode: "xam-da",
      size: "M",
      stock: 15,
      price: 189000,
    },
    optionMap: { color: "Xám đá", size: "M" },
    image: "/products/xam.png",
    label: "Xám đá / M",
  },
  {
    sku: {
      skuId: "sku-g-l",
      skuCode: "BD-TEE-G-L",
      colorCode: "xam-da",
      size: "L",
      stock: 0,
      price: 189000,
    },
    optionMap: { color: "Xám đá", size: "L" },
    image: "/products/xam.png",
    label: "Xám đá / L",
  },
];

test("resolveInitialPdpSku selects exact SKU by ?sku= id or skuCode, then ?color=/?size=, then first in-stock", () => {
  assert.equal(
    resolveInitialPdpSku({ skuMetaList: SAMPLE_SKUS, initialSkuId: "sku-w-m" })?.sku.skuId,
    "sku-w-m"
  );
  assert.equal(
    resolveInitialPdpSku({ skuMetaList: SAMPLE_SKUS, initialSkuId: "bd-tee-g-m" })?.sku.skuId,
    "sku-g-m"
  );
  assert.equal(
    resolveInitialPdpSku({
      skuMetaList: SAMPLE_SKUS,
      initialColor: "xam da",
      initialSize: "m",
    })?.sku.skuId,
    "sku-g-m"
  );
  assert.equal(
    resolveInitialPdpSku({ skuMetaList: SAMPLE_SKUS, initialSkuId: "non-existent" })?.sku.skuId,
    "sku-w-s"
  );
  assert.equal(resolveInitialPdpSku({ skuMetaList: SAMPLE_SKUS })?.sku.skuId, "sku-w-s");
});

test("listActivePdpFlashOptions & isOptionValueOnFlashSale highlight only qualifying Flash Sale variants", () => {
  const liveFlashItem = {
    id: "fsi-wm",
    productId: "p-1",
    flashPrice: 149000,
    originalPrice: 179000,
    totalQuota: 34,
    remainingQuota: 34,
    limitPerBuyer: 2,
    skuDetailsBySku: {
      "sku-w-m": {
        id: "fsi-wm",
        skuId: "sku-w-m",
        flashPrice: 149000,
        originalPrice: 179000,
        totalQuota: 34,
        remainingQuota: 34,
        limitPerBuyer: 2,
      },
      // Out of stock SKU must not be listed as an active flash option
      "sku-g-l": {
        id: "fsi-gl",
        skuId: "sku-g-l",
        flashPrice: 139000,
        originalPrice: 189000,
        totalQuota: 10,
        remainingQuota: 5,
        limitPerBuyer: 2,
      },
    },
  };

  const active = listActivePdpFlashOptions(SAMPLE_SKUS, liveFlashItem);
  assert.equal(active.length, 1);
  assert.equal(active[0].skuId, "sku-w-m");

  const optionGroups = [{ key: "color" }, { key: "size" }];

  // Group 0 (color): only "Trắng tinh" is on Flash Sale
  assert.equal(
    isOptionValueOnFlashSale({
      groupKey: "color",
      value: "Trắng tinh",
      groupIdx: 0,
      optionGroups,
      effectiveSelectedOptions: { color: "Xám đá", size: "M" },
      activeFlashOptions: active,
    }),
    true
  );
  assert.equal(
    isOptionValueOnFlashSale({
      groupKey: "color",
      value: "Xám đá",
      groupIdx: 0,
      optionGroups,
      effectiveSelectedOptions: { color: "Xám đá", size: "M" },
      activeFlashOptions: active,
    }),
    false
  );

  // Group 1 (size): "M" is on Flash Sale when "Trắng tinh" is selected, NOT when "Xám đá" is selected
  assert.equal(
    isOptionValueOnFlashSale({
      groupKey: "size",
      value: "M",
      groupIdx: 1,
      optionGroups,
      effectiveSelectedOptions: { color: "Trắng tinh", size: "S" },
      activeFlashOptions: active,
    }),
    true
  );
  assert.equal(
    isOptionValueOnFlashSale({
      groupKey: "size",
      value: "S",
      groupIdx: 1,
      optionGroups,
      effectiveSelectedOptions: { color: "Trắng tinh", size: "S" },
      activeFlashOptions: active,
    }),
    false
  );
  assert.equal(
    isOptionValueOnFlashSale({
      groupKey: "size",
      value: "M",
      groupIdx: 1,
      optionGroups,
      effectiveSelectedOptions: { color: "Xám đá", size: "M" },
      activeFlashOptions: active,
    }),
    false
  );
});

test("run8 #2: resolveSelectedPdpSku preserves selected SKU by id when optionGroups is empty (multi-SKU without attributes)", () => {
  const noAttrSkus = [
    {
      sku: {
        skuId: "sku-plain-1",
        skuCode: "PLAIN-1",
        colorCode: "mac-dinh",
        size: "Mặc định",
        stock: 10,
        price: 200000,
      },
      optionMap: {},
      image: "/products/a.png",
      label: "PLAIN-1",
    },
    {
      sku: {
        skuId: "sku-plain-2",
        skuCode: "PLAIN-2",
        colorCode: "mac-dinh",
        size: "Mặc định",
        stock: 6,
        price: 240000,
      },
      optionMap: {},
      image: "/products/b.png",
      label: "PLAIN-2",
    },
  ];
  const defaultSkuMeta = noAttrSkus[0];

  // Initial load with ?sku=sku-plain-2 resolves sku-plain-2 and stays on sku-plain-2 despite optionGroups=[]
  const initial = resolveInitialPdpSku({ skuMetaList: noAttrSkus, initialSkuId: "sku-plain-2" });
  assert.equal(initial?.sku.skuId, "sku-plain-2");

  const resolvedFromParam = resolveSelectedPdpSku({
    skuMetaList: noAttrSkus,
    optionGroups: [],
    selectedOptions: initial?.optionMap ?? {},
    selectedSkuKey: getPdpSkuKey(initial?.sku),
    defaultSkuMeta,
  });
  assert.equal(resolvedFromParam?.sku.skuId, "sku-plain-2");

  // Switching via SKU matrix row or "Chọn phân loại ưu đãi" updates selectedSkuKey to sku-plain-1 / sku-plain-2
  const switchedToFirst = resolveSelectedPdpSku({
    skuMetaList: noAttrSkus,
    optionGroups: [],
    selectedOptions: {},
    selectedSkuKey: getPdpSkuKey(noAttrSkus[0].sku),
    defaultSkuMeta,
  });
  assert.equal(switchedToFirst?.sku.skuId, "sku-plain-1");

  // Missing or unknown selectedSkuKey falls back to defaultSkuMeta
  const fallback = resolveSelectedPdpSku({
    skuMetaList: noAttrSkus,
    optionGroups: [],
    selectedOptions: {},
    selectedSkuKey: "unknown-sku",
    defaultSkuMeta,
  });
  assert.equal(fallback?.sku.skuId, "sku-plain-1");

  // Shared predicate: SKU whose regular price was lowered below flashPrice is excluded from activeFlashOptions
  const loweredSkus = [
    {
      ...noAttrSkus[0],
      sku: { ...noAttrSkus[0].sku, price: 140000 },
    },
    noAttrSkus[1],
  ];
  const flashItem = {
    id: "fsi-1",
    productId: "p-plain",
    flashPrice: 149000,
    originalPrice: 200000,
    totalQuota: 20,
    remainingQuota: 10,
    limitPerBuyer: 2,
    skuDetailsBySku: {
      "sku-plain-1": {
        id: "fsi-1",
        skuId: "sku-plain-1",
        flashPrice: 149000,
        originalPrice: 200000,
        totalQuota: 10,
        remainingQuota: 5,
        limitPerBuyer: 2,
      },
      "sku-plain-2": {
        id: "fsi-2",
        skuId: "sku-plain-2",
        flashPrice: 199000,
        originalPrice: 240000,
        totalQuota: 10,
        remainingQuota: 5,
        limitPerBuyer: 2,
      },
    },
  };
  const activeOpts = listActivePdpFlashOptions(loweredSkus, flashItem);
  assert.deepEqual(
    activeOpts.map((o) => o.skuId),
    ["sku-plain-2"]
  );
});

test("L9: resolveSelectedPdpSku keeps incomplete selection unselected while preserving default SKU and ?sku=", () => {
  const optionGroups = [{ key: "color" }, { key: "size" }];
  const defaultSkuMeta = SAMPLE_SKUS[0]; // Trắng tinh / S

  // 1. Selected color only (size cleared after out-of-stock switch) must NOT auto-fill a size SKU
  const incomplete = resolveSelectedPdpSku({
    skuMetaList: SAMPLE_SKUS,
    optionGroups,
    selectedOptions: { color: "Xám đá" },
    selectedSkuKey: "",
    defaultSkuMeta,
  });
  assert.equal(incomplete, undefined);

  // Even if a stale selectedSkuKey is still present, partial options must not snap back to it
  const incompleteWithStaleKey = resolveSelectedPdpSku({
    skuMetaList: SAMPLE_SKUS,
    optionGroups,
    selectedOptions: { color: "Xám đá" },
    selectedSkuKey: "sku-w-m",
    defaultSkuMeta,
  });
  assert.equal(incompleteWithStaleKey, undefined);

  // 2. Opening page with no options selected yet falls back to defaultSkuMeta
  const initialDefault = resolveSelectedPdpSku({
    skuMetaList: SAMPLE_SKUS,
    optionGroups,
    selectedOptions: {},
    selectedSkuKey: "",
    defaultSkuMeta,
  });
  assert.equal(initialDefault?.sku.skuId, "sku-w-s");

  // 3. Deep link ?sku= works both with matching options and when selectedOptions is empty
  const fromParamWithOptions = resolveSelectedPdpSku({
    skuMetaList: SAMPLE_SKUS,
    optionGroups,
    selectedOptions: { color: "Xám đá", size: "M" },
    selectedSkuKey: "sku-g-m",
    defaultSkuMeta,
  });
  assert.equal(fromParamWithOptions?.sku.skuId, "sku-g-m");

  const fromParamEmptyOptions = resolveSelectedPdpSku({
    skuMetaList: SAMPLE_SKUS,
    optionGroups,
    selectedOptions: {},
    selectedSkuKey: "sku-g-l",
    defaultSkuMeta,
  });
  assert.equal(fromParamEmptyOptions?.sku.skuId, "sku-g-l");

  // 4. Deep link to an out-of-stock SKU with matching options stays selected
  const outOfStockExact = resolveSelectedPdpSku({
    skuMetaList: SAMPLE_SKUS,
    optionGroups,
    selectedOptions: { color: "Xám đá", size: "L" },
    selectedSkuKey: "sku-g-l",
    defaultSkuMeta,
  });
  assert.equal(outOfStockExact?.sku.skuId, "sku-g-l");
});

test("L-27: resolvePdpSkuPromotion handles per-user Flash Sale exhaustion, fallback to regular/shop discount, and missing usage", () => {
  const flashDetail = {
    id: "fsi-wm",
    skuId: "sku-w-m",
    flashPrice: 149000,
    originalPrice: 179000,
    totalQuota: 34,
    remainingQuota: 12,
    limitPerBuyer: 1,
  };
  const shopDiscount = {
    item_id: "sdi-wm",
    program_id: "sdp-1",
    program_name: "Giảm cuối tuần",
    shop_id: "shop-a",
    sku_id: "sku-w-m",
    original_price_vnd: 179000,
    discounted_price_vnd: 159000,
    discount_percent: 11,
    per_user_limit: 0,
  };

  // 1. user_remaining = 0 (no shop discount) -> regular price, flashSaleItemId omitted, exhausted notice shown
  const exhaustedRegular = resolvePdpSkuPromotion({
    regularPriceVnd: 179000,
    skuStock: 28,
    flashDetail,
    activeShopDiscount: null,
    userRemainingByItemId: { "fsi-wm": 0 },
  });
  assert.equal(exhaustedRegular.flashLimitExhausted, true);
  assert.equal(exhaustedRegular.promo.kind, "none");
  assert.equal(exhaustedRegular.promo.effectiveUnitPriceVnd, 179000);
  assert.equal(exhaustedRegular.promo.flashSaleItemId, undefined);

  // 2. user_remaining > 0 -> Flash Sale price kept
  const withRemaining = resolvePdpSkuPromotion({
    regularPriceVnd: 179000,
    skuStock: 28,
    flashDetail,
    activeShopDiscount: shopDiscount,
    userRemainingByItemId: { "fsi-wm": 1 },
  });
  assert.equal(withRemaining.flashLimitExhausted, false);
  assert.equal(withRemaining.promo.kind, "flash");
  assert.equal(withRemaining.promo.effectiveUnitPriceVnd, 149000);
  assert.equal(withRemaining.promo.flashSaleItemId, "fsi-wm");

  // 3. No usage data (guest / API failure / unlimited item) -> Flash Sale price kept
  const withoutUsageData = resolvePdpSkuPromotion({
    regularPriceVnd: 179000,
    skuStock: 28,
    flashDetail,
    activeShopDiscount: shopDiscount,
    userRemainingByItemId: {},
  });
  assert.equal(withoutUsageData.flashLimitExhausted, false);
  assert.equal(withoutUsageData.promo.kind, "flash");
  assert.equal(withoutUsageData.promo.effectiveUnitPriceVnd, 149000);
  assert.equal(withoutUsageData.promo.flashSaleItemId, "fsi-wm");

  // 4. user_remaining = 0 with active shop discount -> falls back to shop discount price
  const exhaustedWithShopDiscount = resolvePdpSkuPromotion({
    regularPriceVnd: 179000,
    skuStock: 28,
    flashDetail,
    activeShopDiscount: shopDiscount,
    userRemainingByItemId: { "fsi-wm": 0 },
  });
  assert.equal(exhaustedWithShopDiscount.flashLimitExhausted, true);
  assert.equal(exhaustedWithShopDiscount.promo.kind, "shop_discount");
  assert.equal(exhaustedWithShopDiscount.promo.effectiveUnitPriceVnd, 159000);
  assert.equal(exhaustedWithShopDiscount.promo.shopProgramItemId, "sdi-wm");
  assert.equal(exhaustedWithShopDiscount.promo.flashSaleItemId, undefined);

  // Usage map helper + listActivePdpFlashOptions exclude exhausted SKUs from active flash hints
  const remainingMap = buildFlashSaleUserRemainingMap([
    { id: "fsi-wm", user_used_count: 1, user_remaining: 0 },
    { id: "fsi-gm", user_used_count: 0, user_remaining: 2 },
    { id: "fsi-bad", user_used_count: 0 },
  ]);
  assert.deepEqual(remainingMap, { "fsi-wm": 0, "fsi-gm": 2 });
  assert.equal(isFlashSaleItemQuotaExhaustedForUser("fsi-wm", remainingMap), true);
  assert.equal(isFlashSaleItemQuotaExhaustedForUser("fsi-gm", remainingMap), false);
  assert.equal(isFlashSaleItemQuotaExhaustedForUser("fsi-unknown", remainingMap), false);

  const liveFlashItem = {
    id: "fsi-wm",
    productId: "p-1",
    flashPrice: 149000,
    originalPrice: 179000,
    totalQuota: 34,
    remainingQuota: 12,
    limitPerBuyer: 1,
    skuDetailsBySku: {
      "sku-w-m": flashDetail,
      "sku-g-m": {
        id: "fsi-gm",
        skuId: "sku-g-m",
        flashPrice: 159000,
        originalPrice: 189000,
        totalQuota: 20,
        remainingQuota: 10,
        limitPerBuyer: 2,
      },
    },
  };
  assert.deepEqual(
    listActivePdpFlashOptions(SAMPLE_SKUS, liveFlashItem, remainingMap).map((o) => o.skuId),
    ["sku-g-m"]
  );
});
