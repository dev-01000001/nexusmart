// Unit tests for PDP option axis selection helpers (qa-buyer6-01).
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/site/pdpOptionHelpers.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { resolvePdpOptionGroupSelection } from "./pdpOptionHelpers.ts";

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
