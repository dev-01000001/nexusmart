// Unit tests for PDP option axis selection helpers (qa-buyer6-01 & L9).
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/site/pdpOptionHelpers.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveSelectedPdpSku } from "../product/pdpFlashHelpers.ts";
import {
  resolveMissingPdpOptionPrompt,
  resolvePdpOptionGroupSelection,
  resolvePdpStockMetricDisplay,
  selectPdpOptionValue,
} from "./pdpOptionHelpers.ts";

const SPARSE_GROUPS = [
  {
    key: "khối lượng",
    label: "Khối lượng",
    isColorSwatch: false,
    values: [{ value: "100 g" }, { value: "300 g (3 bánh)" }],
  },
  {
    key: "hương thơm",
    label: "Hương thơm",
    isColorSwatch: false,
    values: [{ value: "Yến mạch dịu nhẹ" }],
  },
  {
    key: "quy cách",
    label: "Quy cách",
    isColorSwatch: false,
    values: [{ value: "Hộp giấy kraft" }],
  },
];

const SPARSE_SKUS = [
  {
    sku: { stock: 10 },
    optionMap: { "khối lượng": "100 g", "hương thơm": "Yến mạch dịu nhẹ" },
  },
  {
    sku: { stock: 10 },
    optionMap: { "khối lượng": "300 g (3 bánh)", "quy cách": "Hộp giấy kraft" },
  },
];

test("qa-buyer6-01: axis absent on selected SKU selects no value instead of forcing first disabled option", () => {
  const selected300g = SPARSE_SKUS[1].optionMap;

  const weight = resolvePdpOptionGroupSelection({
    group: SPARSE_GROUPS[0],
    groupIdx: 0,
    optionGroups: SPARSE_GROUPS,
    skuMetaList: SPARSE_SKUS,
    effectiveSelectedOptions: selected300g,
  });
  assert.equal(weight.selectedValue, "300 g (3 bánh)");
  assert.equal(weight.availabilityByValue["300 g (3 bánh)"], true);

  const scent = resolvePdpOptionGroupSelection({
    group: SPARSE_GROUPS[1],
    groupIdx: 1,
    optionGroups: SPARSE_GROUPS,
    skuMetaList: SPARSE_SKUS,
    effectiveSelectedOptions: selected300g,
  });
  assert.equal(scent.selectedValue, "");
  assert.equal(scent.availabilityByValue["Yến mạch dịu nhẹ"], false);

  const pack = resolvePdpOptionGroupSelection({
    group: SPARSE_GROUPS[2],
    groupIdx: 2,
    optionGroups: SPARSE_GROUPS,
    skuMetaList: SPARSE_SKUS,
    effectiveSelectedOptions: selected300g,
  });
  assert.equal(pack.selectedValue, "Hộp giấy kraft");
  assert.equal(pack.availabilityByValue["Hộp giấy kraft"], true);

  // Reverse direction: 100 g has Hương thơm, lacks Quy cách
  const selected100g = SPARSE_SKUS[0].optionMap;
  const packFor100g = resolvePdpOptionGroupSelection({
    group: SPARSE_GROUPS[2],
    groupIdx: 2,
    optionGroups: SPARSE_GROUPS,
    skuMetaList: SPARSE_SKUS,
    effectiveSelectedOptions: selected100g,
  });
  assert.equal(packFor100g.selectedValue, "");
  assert.equal(packFor100g.availabilityByValue["Hộp giấy kraft"], false);
});

test("qa-buyer6-01: unavailable out-of-stock option is never marked as selected", () => {
  const groups = [
    {
      key: "màu sắc",
      label: "Màu sắc",
      isColorSwatch: true,
      values: [{ value: "Trắng" }],
    },
    {
      key: "kích thước",
      label: "Kích thước",
      isColorSwatch: false,
      values: [{ value: "S" }, { value: "M" }],
    },
  ];
  const skus = [
    { sku: { stock: 0 }, optionMap: { "màu sắc": "Trắng", "kích thước": "S" } },
    { sku: { stock: 5 }, optionMap: { "màu sắc": "Trắng", "kích thước": "M" } },
  ];

  const sizeResult = resolvePdpOptionGroupSelection({
    group: groups[1],
    groupIdx: 1,
    optionGroups: groups,
    skuMetaList: skus,
    effectiveSelectedOptions: { "màu sắc": "Trắng", "kích thước": "S" },
  });
  assert.equal(sizeResult.availabilityByValue["S"], false);
  assert.equal(sizeResult.availabilityByValue["M"], true);
  assert.equal(sizeResult.selectedValue, "");
});

// Mirrors `ao-thun-cotton-compact-trang` (Xanh than / 2XL hết hàng, các tổ hợp khác còn)
// plus a completely sold-out color ("Đỏ đô") for full L9 coverage.
const TEE_GROUPS = [
  {
    key: "color",
    label: "Màu sắc",
    isColorSwatch: true,
    values: [
      { value: "Trắng tinh", image: "/products/ao-thun-cotton-trang.png" },
      { value: "Xám đá", image: "/products/ao-thun-cotton-xam-da.png" },
      { value: "Xanh than", image: "/products/ao-thun-cotton-xanh-than.png" },
      { value: "Đỏ đô", image: "/products/ao-thun-cotton-do-do.png" },
    ],
  },
  {
    key: "size",
    label: "Kích cỡ",
    isColorSwatch: false,
    values: [{ value: "L" }, { value: "XL" }, { value: "2XL" }],
  },
];

const TEE_SKUS = [
  {
    sku: {
      skuId: "sku-w-l",
      skuCode: "BD-W-L",
      colorCode: "trang",
      size: "L",
      stock: 26,
      price: 179000,
    },
    optionMap: { color: "Trắng tinh", size: "L" },
    image: "/products/ao-thun-cotton-trang.png",
    label: "Trắng tinh / L",
  },
  {
    sku: {
      skuId: "sku-w-2xl",
      skuCode: "BD-W-2XL",
      colorCode: "trang",
      size: "2XL",
      stock: 3,
      price: 179000,
    },
    optionMap: { color: "Trắng tinh", size: "2XL" },
    image: "/products/ao-thun-cotton-trang.png",
    label: "Trắng tinh / 2XL",
  },
  {
    sku: {
      skuId: "sku-g-l",
      skuCode: "BD-G-L",
      colorCode: "xamda",
      size: "L",
      stock: 19,
      price: 179000,
    },
    optionMap: { color: "Xám đá", size: "L" },
    image: "/products/ao-thun-cotton-xam-da.png",
    label: "Xám đá / L",
  },
  {
    sku: {
      skuId: "sku-g-2xl",
      skuCode: "BD-G-2XL",
      colorCode: "xamda",
      size: "2XL",
      stock: 4,
      price: 179000,
    },
    optionMap: { color: "Xám đá", size: "2XL" },
    image: "/products/ao-thun-cotton-xam-da.png",
    label: "Xám đá / 2XL",
  },
  {
    sku: {
      skuId: "sku-n-l",
      skuCode: "BD-N-L",
      colorCode: "xanhthan",
      size: "L",
      stock: 15,
      price: 179000,
    },
    optionMap: { color: "Xanh than", size: "L" },
    image: "/products/ao-thun-cotton-xanh-than.png",
    label: "Xanh than / L",
  },
  {
    sku: {
      skuId: "sku-n-xl",
      skuCode: "BD-N-XL",
      colorCode: "xanhthan",
      size: "XL",
      stock: 7,
      price: 179000,
    },
    optionMap: { color: "Xanh than", size: "XL" },
    image: "/products/ao-thun-cotton-xanh-than.png",
    label: "Xanh than / XL",
  },
  {
    sku: {
      skuId: "sku-n-2xl",
      skuCode: "BD-N-2XL",
      colorCode: "xanhthan",
      size: "2XL",
      stock: 0,
      price: 179000,
    },
    optionMap: { color: "Xanh than", size: "2XL" },
    image: "/products/ao-thun-cotton-xanh-than.png",
    label: "Xanh than / 2XL",
  },
  {
    sku: {
      skuId: "sku-r-l",
      skuCode: "BD-R-L",
      colorCode: "dodo",
      size: "L",
      stock: 0,
      price: 179000,
    },
    optionMap: { color: "Đỏ đô", size: "L" },
    image: "/products/ao-thun-cotton-do-do.png",
    label: "Đỏ đô / L",
  },
  {
    sku: {
      skuId: "sku-r-2xl",
      skuCode: "BD-R-2XL",
      colorCode: "dodo",
      size: "2XL",
      stock: 0,
      price: 179000,
    },
    optionMap: { color: "Đỏ đô", size: "2XL" },
    image: "/products/ao-thun-cotton-do-do.png",
    label: "Đỏ đô / 2XL",
  },
];

test("L9: switching color when the new combination is in stock selects that SKU with no notice", () => {
  const res = selectPdpOptionValue({
    groupKey: "color",
    value: "Xanh than",
    valueImage: "/products/ao-thun-cotton-xanh-than.png",
    optionGroups: TEE_GROUPS,
    skuMetaList: TEE_SKUS,
    currentOptions: { color: "Trắng tinh", size: "L" },
  });

  assert.equal(res.selectedSkuMeta?.sku.skuId, "sku-n-l");
  assert.deepEqual(res.selectedOptions, { color: "Xanh than", size: "L" });
  assert.equal(res.notice, null);
  assert.equal(res.image, "/products/ao-thun-cotton-xanh-than.png");
});

test("L9: switching from Trắng tinh + 2XL to Xanh than drops out-of-stock size, explains why, and leaves SKU unselected", () => {
  const switched = selectPdpOptionValue({
    groupKey: "color",
    value: "Xanh than",
    valueImage: "/products/ao-thun-cotton-xanh-than.png",
    optionGroups: TEE_GROUPS,
    skuMetaList: TEE_SKUS,
    currentOptions: { color: "Trắng tinh", size: "2XL" },
  });

  assert.equal(switched.selectedSkuMeta, undefined);
  assert.deepEqual(switched.selectedOptions, { color: "Xanh than" });
  assert.equal(switched.image, "/products/ao-thun-cotton-xanh-than.png");
  assert.deepEqual(switched.notice, {
    groupKey: "size",
    message: "Xanh than đã hết kích cỡ 2XL. Bạn chọn kích cỡ khác.",
  });

  // Resolving the selected SKU must NOT auto-fill a size back in
  const resolved = resolveSelectedPdpSku({
    skuMetaList: TEE_SKUS,
    optionGroups: TEE_GROUPS,
    selectedOptions: switched.selectedOptions,
    selectedSkuKey: "",
    defaultSkuMeta: TEE_SKUS[0],
  });
  assert.equal(resolved, undefined);

  // Missing group drives the disabled buy button copy
  assert.equal(
    resolveMissingPdpOptionPrompt({
      optionGroups: TEE_GROUPS,
      skuMetaList: TEE_SKUS,
      selectedOptions: switched.selectedOptions,
    }),
    "Chọn kích cỡ"
  );

  // Size group shows L/XL available, 2XL crossed out, and nothing selected
  const sizeState = resolvePdpOptionGroupSelection({
    group: TEE_GROUPS[1],
    groupIdx: 1,
    optionGroups: TEE_GROUPS,
    skuMetaList: TEE_SKUS,
    effectiveSelectedOptions: switched.selectedOptions,
  });
  assert.equal(sizeState.selectedValue, "");
  assert.equal(sizeState.availabilityByValue["L"], true);
  assert.equal(sizeState.availabilityByValue["XL"], true);
  assert.equal(sizeState.availabilityByValue["2XL"], false);

  // Picking another color while size is cleared must not auto-select a size either
  const switchedAgain = selectPdpOptionValue({
    groupKey: "color",
    value: "Xám đá",
    valueImage: "/products/ao-thun-cotton-xam-da.png",
    optionGroups: TEE_GROUPS,
    skuMetaList: TEE_SKUS,
    currentOptions: switched.selectedOptions,
  });
  assert.equal(switchedAgain.selectedSkuMeta, undefined);
  assert.deepEqual(switchedAgain.selectedOptions, { color: "Xám đá" });
  assert.equal(switchedAgain.notice, null);
  assert.equal(switchedAgain.image, "/products/ao-thun-cotton-xam-da.png");

  // Picking size L completes selection and clears any notice
  const completed = selectPdpOptionValue({
    groupKey: "size",
    value: "L",
    optionGroups: TEE_GROUPS,
    skuMetaList: TEE_SKUS,
    currentOptions: switched.selectedOptions,
  });
  assert.equal(completed.selectedSkuMeta?.sku.skuId, "sku-n-l");
  assert.deepEqual(completed.selectedOptions, { color: "Xanh than", size: "L" });
  assert.equal(completed.notice, null);
});

test("L9: switching to a completely sold-out color selects the out-of-stock SKU with no pick-another notice", () => {
  const res = selectPdpOptionValue({
    groupKey: "color",
    value: "Đỏ đô",
    valueImage: "/products/ao-thun-cotton-do-do.png",
    optionGroups: TEE_GROUPS,
    skuMetaList: TEE_SKUS,
    currentOptions: { color: "Trắng tinh", size: "2XL" },
  });

  assert.equal(res.selectedSkuMeta?.sku.skuId, "sku-r-2xl");
  assert.equal(res.selectedSkuMeta?.sku.stock, 0);
  assert.deepEqual(res.selectedOptions, { color: "Đỏ đô", size: "2XL" });
  assert.equal(res.notice, null);
  assert.equal(res.image, "/products/ao-thun-cotton-do-do.png");

  // No missing option group (every size is out of stock -> buy CTA shows "Hết hàng")
  assert.equal(
    resolveMissingPdpOptionPrompt({
      optionGroups: TEE_GROUPS,
      skuMetaList: TEE_SKUS,
      selectedOptions: res.selectedOptions,
    }),
    null
  );
});

test("L9: single-group product selects chosen SKU directly and never produces a cleared-group notice", () => {
  const singleGroup = [
    {
      key: "dung tích",
      label: "Dung tích",
      isColorSwatch: false,
      values: [{ value: "250ml" }, { value: "500ml" }, { value: "1L" }],
    },
  ];
  const singleSkus = [
    { sku: { stock: 12 }, optionMap: { "dung tích": "250ml" }, image: "/products/250.png" },
    { sku: { stock: 0 }, optionMap: { "dung tích": "500ml" }, image: "/products/500.png" },
    { sku: { stock: 5 }, optionMap: { "dung tích": "1L" }, image: "/products/1l.png" },
  ];

  const inStock = selectPdpOptionValue({
    groupKey: "dung tích",
    value: "1L",
    optionGroups: singleGroup,
    skuMetaList: singleSkus,
    currentOptions: { "dung tích": "250ml" },
  });
  assert.equal(inStock.selectedSkuMeta, singleSkus[2]);
  assert.deepEqual(inStock.selectedOptions, { "dung tích": "1L" });
  assert.equal(inStock.notice, null);

  const soldOut = selectPdpOptionValue({
    groupKey: "dung tích",
    value: "500ml",
    optionGroups: singleGroup,
    skuMetaList: singleSkus,
    currentOptions: { "dung tích": "250ml" },
  });
  assert.equal(soldOut.selectedSkuMeta, singleSkus[1]);
  assert.equal(soldOut.selectedSkuMeta?.sku.stock, 0);
  assert.equal(soldOut.notice, null);
});

test("L9: custom option group labels appear verbatim in the cleared-group notice and CTA", () => {
  const ceramicGroups = [
    {
      key: "Màu men",
      label: "Màu men",
      isColorSwatch: false,
      values: [{ value: "Men lam" }, { value: "Men ngọc" }],
    },
    {
      key: "Quy cách",
      label: "Quy cách",
      isColorSwatch: false,
      values: [{ value: "Bộ 5 món" }, { value: "Bộ 7 món" }],
    },
  ];
  const ceramicSkus = [
    { sku: { stock: 6 }, optionMap: { "Màu men": "Men lam", "Quy cách": "Bộ 7 món" } },
    { sku: { stock: 4 }, optionMap: { "Màu men": "Men ngọc", "Quy cách": "Bộ 5 món" } },
    { sku: { stock: 0 }, optionMap: { "Màu men": "Men ngọc", "Quy cách": "Bộ 7 món" } },
  ];

  const switched = selectPdpOptionValue({
    groupKey: "Màu men",
    value: "Men ngọc",
    optionGroups: ceramicGroups,
    skuMetaList: ceramicSkus,
    currentOptions: { "Màu men": "Men lam", "Quy cách": "Bộ 7 món" },
  });

  assert.equal(switched.selectedSkuMeta, undefined);
  assert.equal(switched.notice?.groupKey, "Quy cách");
  assert.equal(
    switched.notice?.message,
    "Men ngọc đã hết quy cách Bộ 7 món. Bạn chọn quy cách khác."
  );

  assert.equal(
    resolveMissingPdpOptionPrompt({
      optionGroups: ceramicGroups,
      skuMetaList: ceramicSkus,
      selectedOptions: switched.selectedOptions,
    }),
    "Chọn quy cách"
  );
});

test("L9: sparse-axis switch drops inapplicable axis without bogus notice and prompts the applicable axis", () => {
  const switched = selectPdpOptionValue({
    groupKey: "khối lượng",
    value: "300 g (3 bánh)",
    optionGroups: SPARSE_GROUPS,
    skuMetaList: SPARSE_SKUS,
    currentOptions: SPARSE_SKUS[0].optionMap,
  });

  assert.equal(switched.selectedSkuMeta, undefined);
  assert.deepEqual(switched.selectedOptions, { "khối lượng": "300 g (3 bánh)" });
  assert.equal(switched.notice, null);

  assert.equal(
    resolveMissingPdpOptionPrompt({
      optionGroups: SPARSE_GROUPS,
      skuMetaList: SPARSE_SKUS,
      selectedOptions: switched.selectedOptions,
    }),
    "Chọn quy cách"
  );
});

test("L9: resolvePdpStockMetricDisplay hides tile when unselected and shows Hết hàng for 0 stock", () => {
  assert.equal(resolvePdpStockMetricDisplay(undefined), null);
  assert.equal(resolvePdpStockMetricDisplay({ stock: 0 }), "Hết hàng");
  assert.equal(resolvePdpStockMetricDisplay({ stock: 1250 }), "1.250");
});
