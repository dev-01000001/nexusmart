// Unit tests for PDP SKU query-param selection and Flash Sale variant indicators.
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/product/pdpFlashHelpers.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isOptionValueOnFlashSale,
  listActivePdpFlashOptions,
  resolveInitialPdpSku,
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
