// Run: node --test web/src/features/seller/ProductFormView.variants.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_VARIANT_NAME,
  MAX_DESCRIBE_ATTRIBUTES,
  MAX_DESCRIBE_ATTR_KEY_LEN,
  MAX_DESCRIBE_ATTR_VALUE_LEN,
  MAX_VARIANT_OPTIONS,
  MIN_DESCRIBE_PRODUCT_NAME_LEN,
  applyAiDescriptionPanelEvent,
  buildDescribeProductAttributes,
  buildSkuPayloadName,
  createEmptyDefaultSkuRow,
  evaluateDescribeProductReadiness,
  extractOptionsFromSkus,
  filterProductCategories,
  generateVariantCombinations,
  parseOptionValuesInput,
  resolveInitialProductCategoryId,
  stripInternalDescribeAttributes,
  toEditableFormState,
  validateProductCategorySelection,
  withSeoKeyword,
} from "./ProductFormView.variants.ts";
import { SEO_KEYWORD_ATTRIBUTE } from "./productSeo.ts";
import { validateDescribeProductInput } from "../assistant/assistantTypes.ts";

const WEB_SRC = resolve(fileURLToPath(new URL("../..", import.meta.url)));

test("create mode starts blank with 1 default SKU row and zero options", () => {
  const state = toEditableFormState(null, "4242");
  assert.deepEqual(state.options, []);
  assert.equal(state.skuRows.length, 1);
  assert.equal(state.skuRows[0].name, DEFAULT_VARIANT_NAME);
  assert.deepEqual(state.skuRows[0].attributes, {});
  assert.equal(state.skuRows[0].priceVnd, 0);
  assert.equal(state.skuRows[0].stock, 0);
  assert.equal(state.skuRows[0].imageUrl, "");
});

test("parseOptionValuesInput splits commas, deduplicates case-insensitively, and preserves exact casing", () => {
  const first = parseOptionValuesInput("Men lam, Men rạn, men lam, ", []);
  assert.deepEqual(first, ["Men lam", "Men rạn"]);
  const second = parseOptionValuesInput("MEN RẠN, Men ngọc", first);
  assert.deepEqual(second, ["Men lam", "Men rạn", "Men ngọc"]);
});

test("generateVariantCombinations builds Cartesian combinations for up to 3 custom options without uppercasing", () => {
  const res = generateVariantCombinations({
    options: [
      { id: "o1", name: "Màu men", values: ["Men lam", "Men rạn"] },
      { id: "o2", name: "Quy cách", values: ["Bộ 7 món", "Bộ 12 món"] },
    ],
    existingRows: [createEmptyDefaultSkuRow("8888")],
    skuStamp: "8888",
    defaultPriceVnd: 450000,
    defaultStock: 10,
  });

  assert.equal(res.truncated, false);
  assert.equal(res.totalPossible, 4);
  assert.equal(res.rows.length, 4);
  assert.deepEqual(res.rows[0].attributes, { "Màu men": "Men lam", "Quy cách": "Bộ 7 món" });
  assert.equal(res.rows[0].name, "Màu men: Men lam · Quy cách: Bộ 7 món");
  assert.equal(res.rows[0].priceVnd, 450000);
  assert.equal(res.rows[0].stock, 10);

  // Unique SKU codes across all 4 rows
  const codes = new Set(res.rows.map((r) => r.skuCode));
  assert.equal(codes.size, 4);

  // 3 options (max) -> 2 * 2 * 2 = 8 combinations; 4th option is ignored
  const threeRes = generateVariantCombinations({
    options: [
      { id: "o1", name: "Màu men", values: ["Men lam", "Men rạn"] },
      { id: "o2", name: "Quy cách", values: ["Bộ 7 món", "Bộ 12 món"] },
      { id: "o3", name: "Dung tích", values: ["350ml", "500ml"] },
      { id: "o4", name: "Phụ kiện", values: ["Có khay", "Không khay"] },
    ],
    existingRows: [],
    skuStamp: "7777",
  });
  assert.equal(MAX_VARIANT_OPTIONS, 3);
  assert.equal(threeRes.rows.length, 8);
  assert.equal("Phụ kiện" in threeRes.rows[0].attributes, false);
});

test("generateVariantCombinations respects maxCombinations cap and preserves edited existing rows", () => {
  const capped = generateVariantCombinations({
    options: [
      { id: "o1", name: "A", values: ["1", "2", "3", "4"] },
      { id: "o2", name: "B", values: ["x", "y", "z"] },
    ],
    existingRows: [],
    skuStamp: "1111",
    maxCombinations: 5,
  });
  assert.equal(capped.totalPossible, 12);
  assert.equal(capped.truncated, true);
  assert.equal(capped.rows.length, 5);

  const initial = generateVariantCombinations({
    options: [
      { id: "o1", name: "Màu men", values: ["Men lam"] },
      { id: "o2", name: "Quy cách", values: ["Bộ 7 món"] },
    ],
    existingRows: [],
    skuStamp: "5555",
  });
  const editedRow = {
    ...initial.rows[0],
    id: "sku-existing-1",
    version: 3,
    reservedStock: 2,
    skuCode: "GOM-LAM-7",
    priceVnd: 680000,
    stock: 15,
    weightGrams: "1200",
    imageUrl: "/products/custom.png",
  };
  const regenerated = generateVariantCombinations({
    options: [
      { id: "o1", name: "Màu men", values: ["Men lam", "Men ngọc"] },
      { id: "o2", name: "Quy cách", values: ["Bộ 7 món"] },
    ],
    existingRows: [editedRow],
    skuStamp: "5555",
  });

  assert.equal(regenerated.rows.length, 2);
  assert.equal(regenerated.rows[0].id, "sku-existing-1");
  assert.equal(regenerated.rows[0].version, 3);
  assert.equal(regenerated.rows[0].reservedStock, 2);
  assert.equal(regenerated.rows[0].skuCode, "GOM-LAM-7");
  assert.equal(regenerated.rows[0].priceVnd, 680000);
  assert.equal(regenerated.rows[0].stock, 15);
  assert.equal(regenerated.rows[0].weightGrams, "1200");
  assert.equal(regenerated.rows[0].imageUrl, "/products/custom.png");
});

test("editing a legacy product preserves color/color_code/color_hex/size keys", () => {
  const legacyProduct = {
    id: "prod-1",
    shop_id: "shop-1",
    category_id: "cat-1",
    name: "Sản phẩm cũ",
    description: "",
    images: [],
    status: "APPROVED",
    min_price_vnd: 189000,
    max_price_vnd: 189000,
    skus: [
      {
        id: "sku-1",
        product_id: "prod-1",
        sku_code: "OLD-TRANG-M",
        name: "Trắng tinh / M",
        attributes: {
          color: "trang",
          color_name: "Trắng tinh",
          color_code: "TRANG",
          color_hex: "#FFFFFF",
          size: "M",
        },
        price_vnd: 189000,
        stock: 20,
        reserved_stock: 1,
        available_stock: 19,
        weight_grams: 220,
        version: 2,
        is_active: true,
        image_url: "",
      },
    ],
  };

  const hydrated = toEditableFormState(legacyProduct, "9999");
  assert.equal(hydrated.options.length, 2);
  assert.equal(hydrated.options[0].storageKey, "color");
  assert.equal(hydrated.options[0].name, "Màu sắc");
  assert.equal(hydrated.options[1].storageKey, "size");
  assert.equal(hydrated.options[1].name, "Kích cỡ");

  // Adding a new size L keeps legacy storage keys (`color`, `color_name`, `color_code`, `color_hex`, `size`)
  const updatedOptions = [hydrated.options[0], { ...hydrated.options[1], values: ["M", "L"] }];
  const next = generateVariantCombinations({
    options: updatedOptions,
    existingRows: hydrated.skuRows,
    skuStamp: "9999",
  });
  assert.equal(next.rows.length, 2);
  assert.equal(next.rows[0].id, "sku-1");
  assert.equal(next.rows[0].attributes.color, "trang");
  assert.equal(next.rows[0].attributes.color_code, "TRANG");
  assert.equal(next.rows[0].attributes.color_hex, "#FFFFFF");
  assert.equal(next.rows[0].attributes.size, "M");
  assert.equal(next.rows[1].attributes.color, "trang");
  assert.equal(next.rows[1].attributes.color_name, "Trắng tinh");
  assert.equal(next.rows[1].attributes.color_code, "TRANG");
  assert.equal(next.rows[1].attributes.size, "L");
  assert.equal(buildSkuPayloadName({}), DEFAULT_VARIANT_NAME);
  assert.equal(extractOptionsFromSkus([{ attributes: {} }]).length, 0);
});

test("AI06: buildDescribeProductAttributes emits only buyer-facing variant options, omits sku_count, and enforces BFF limits", () => {
  // Single default SKU with no variant options must return empty object (never sku_count: "1").
  const defaultOnly = buildDescribeProductAttributes([createEmptyDefaultSkuRow("2026")]);
  assert.deepEqual(defaultOnly, {});
  assert.equal("sku_count" in defaultOnly, false);

  // Legacy color/size + custom option rows map cleanly to Vietnamese labels without internal metadata.
  const apparelAttrs = buildDescribeProductAttributes([
    {
      attributes: {
        color: "trang",
        color_name: "Trắng",
        color_code: "TRANG",
        color_hex: "#FFFFFF",
        size: "M",
        sku_count: "4",
        _internal: "secret",
      },
    },
    {
      attributes: {
        color: "den",
        color_name: "Đen",
        color_code: "DEN",
        color_hex: "#000000",
        size: "L",
      },
    },
    {
      attributes: {
        color: "trang",
        color_name: "Trắng",
        size: "L",
      },
    },
  ]);
  assert.deepEqual(apparelAttrs, {
    "Màu sắc": "Trắng, Đen",
    "Kích cỡ": "M, L",
  });

  // Custom non-apparel options preserve seller-defined option labels & values.
  const ceramicAttrs = buildDescribeProductAttributes([
    { attributes: { "Màu men": "Men lam", "Quy cách": "Bộ 7 món" } },
    { attributes: { "Màu men": "Men rạn", "Quy cách": "Bộ 12 món" } },
  ]);
  assert.deepEqual(ceramicAttrs, {
    "Màu men": "Men lam, Men rạn",
    "Quy cách": "Bộ 7 món, Bộ 12 món",
  });

  // Enforces BFF limits: <= 20 attributes, key <= 60 chars, value <= 200 chars.
  const manyAttrs = {};
  for (let i = 1; i <= 25; i += 1) {
    manyAttrs[`Thuộc tính ${i} ${"x".repeat(70)}`] = `Giá trị ${i}`;
  }
  const capped = buildDescribeProductAttributes([{ attributes: manyAttrs }]);
  assert.equal(Object.keys(capped).length, MAX_DESCRIBE_ATTRIBUTES);
  for (const [k, v] of Object.entries(capped)) {
    assert.ok(k.length <= MAX_DESCRIBE_ATTR_KEY_LEN);
    assert.ok(v.length <= MAX_DESCRIBE_ATTR_VALUE_LEN);
  }

  const manyValues = Array.from({ length: 40 }, (_, i) => ({
    attributes: { "Hương vị": `Hương vị đặc trưng số ${i + 1}` },
  }));
  const longVal = buildDescribeProductAttributes(manyValues)["Hương vị"];
  assert.ok(longVal.length > 0 && longVal.length <= MAX_DESCRIBE_ATTR_VALUE_LEN);
  assert.equal(longVal.endsWith(","), false);

  // BFF route sanitizer strips sku_count and internal keys if sent by stale/direct clients.
  assert.deepEqual(
    stripInternalDescribeAttributes({
      sku_count: "1",
      sku_code: "NM-1",
      _debug: "true",
      "Màu sắc": "Trắng, Đen",
    }),
    { "Màu sắc": "Trắng, Đen" }
  );
});

test("UC-AI06: evaluateDescribeProductReadiness matches backend DescribeProduct threshold and UI never silently locks button", () => {
  assert.equal(MIN_DESCRIBE_PRODUCT_NAME_LEN, 3);

  // Missing both name (<3) and category/attributes
  const bothMissing = evaluateDescribeProductReadiness({
    name: "Áo",
    categoryName: "",
    attributes: {},
  });
  assert.equal(bothMissing.ready, false);
  assert.equal(bothMissing.focusField, "name");
  assert.ok(bothMissing.reason && bothMissing.reason.includes("tối thiểu 3 ký tự"));
  assert.ok(bothMissing.reason && bothMissing.reason.includes("danh mục"));

  // Valid name (>=3) but missing both category and real attributes (even if sku_count passed)
  const sparse = evaluateDescribeProductReadiness({
    name: "Áo thun cotton",
    categoryName: "  ",
    attributes: { sku_count: "1" },
  });
  assert.equal(sparse.ready, false);
  assert.equal(sparse.focusField, "categoryId");
  assert.ok(sparse.reason && sparse.reason.includes("Thông tin đầu vào quá ít"));
  assert.ok(sparse.reason && sparse.reason.includes("thuộc tính"));

  // Valid name + category -> ready (matches services/assistant seller.go:177)
  const readyByCategory = evaluateDescribeProductReadiness({
    name: "Áo thun cotton",
    categoryName: "Áo thun",
    attributes: {},
  });
  assert.equal(readyByCategory.ready, true);
  assert.equal(readyByCategory.reason, null);

  // Valid name + real attribute (even without category) -> ready
  const readyByAttr = evaluateDescribeProductReadiness({
    name: "Áo thun cotton",
    categoryName: "",
    attributes: { "Màu sắc": "Trắng" },
  });
  assert.equal(readyByAttr.ready, true);
  assert.deepEqual(readyByAttr.cleanAttributes, { "Màu sắc": "Trắng" });

  // Name too short even when category present -> not ready, focuses name
  const shortName = evaluateDescribeProductReadiness({
    name: "  ab ",
    categoryName: "Áo thun",
    attributes: {},
  });
  assert.equal(shortName.ready, false);
  assert.equal(shortName.focusField, "name");
  assert.ok(shortName.reason && shortName.reason.includes("tối thiểu 3 ký tự"));

  // UI & BFF wiring check
  const formSrc = readFileSync(resolve(WEB_SRC, "features/seller/ProductFormView.tsx"), "utf8");
  assert.ok(formSrc.includes("evaluateDescribeProductReadiness("));
  assert.ok(formSrc.includes("disabled={aiLoading}"));

  const routeSrc = readFileSync(
    resolve(WEB_SRC, "app/api/seller/assistant/describe-product/route.ts"),
    "utf8"
  );
  assert.ok(routeSrc.includes("INSUFFICIENT_PRODUCT_INPUT"));
});

test("SEO keyword reaches the AI request even with 20 attributes, and never counts as product information", () => {
  const attrs = { "Màu sắc": "Trắng" };
  assert.deepEqual(withSeoKeyword(attrs, "   "), attrs);
  assert.deepEqual(withSeoKeyword(attrs, " áo thun nam "), {
    "Màu sắc": "Trắng",
    [SEO_KEYWORD_ATTRIBUTE]: "áo thun nam",
  });
  assert.deepEqual(attrs, { "Màu sắc": "Trắng" });

  // A full list gives up its last attribute, and the keyword survives both BFF passes.
  const full = Object.fromEntries(
    Array.from({ length: MAX_DESCRIBE_ATTRIBUTES }, (_, i) => [`Thuộc tính ${i + 1}`, "x"])
  );
  const sent = withSeoKeyword(full, "áo thun nam");
  assert.equal(Object.keys(sent).length, MAX_DESCRIBE_ATTRIBUTES);
  const validated = validateDescribeProductInput({ name: "Áo thun", attributes: sent });
  assert.ok(validated.ok);
  const upstream = stripInternalDescribeAttributes(validated.data.attributes);
  assert.equal(upstream[SEO_KEYWORD_ATTRIBUTE], "áo thun nam");
  assert.equal(Object.keys(upstream).length, MAX_DESCRIBE_ATTRIBUTES);

  // The form judges readiness before the keyword is added, and sends it nowhere else.
  const formSrc = readFileSync(resolve(WEB_SRC, "features/seller/ProductFormView.tsx"), "utf8");
  assert.ok(formSrc.includes("withSeoKeyword(describeReadiness.cleanAttributes, seoKeyword)"));
  assert.deepEqual(formSrc.match(/\bseoKeyword\b.*/g), [
    'seoKeyword, setSeoKeyword] = useState("");',
    "seoKeyword),",
    "seoKeyword}",
  ]);
  // The AI name goes through the same setter as typing, which clears the name error.
  assert.equal(formSrc.match(/changeName\(aiDraftTitle\)/g)?.length, 2);
});

test("L3: create mode starts with empty category_id, edit mode preserves existing, and validation blocks empty/prohibited", () => {
  assert.equal(resolveInitialProductCategoryId("create", "cat-garbage-e2e"), "");
  assert.equal(resolveInitialProductCategoryId("create", undefined), "");
  assert.equal(resolveInitialProductCategoryId("edit", "cat-ao-thun"), "cat-ao-thun");
  assert.equal(resolveInitialProductCategoryId("edit", ""), "");

  const categories = [
    { id: "cat-1", name: "Áo thun", is_prohibited: false },
    { id: "cat-banned", name: "Hàng cấm", is_prohibited: true },
  ];

  // Empty category on new form is invalid
  const emptyCheck = validateProductCategorySelection("", categories);
  assert.equal(emptyCheck.valid, false);
  if (!emptyCheck.valid) {
    assert.ok(emptyCheck.message.includes("Vui lòng chọn"));
  }

  const whitespaceCheck = validateProductCategorySelection("   ", categories);
  assert.equal(whitespaceCheck.valid, false);

  // Prohibited category is rejected
  const bannedCheck = validateProductCategorySelection("cat-banned", categories);
  assert.equal(bannedCheck.valid, false);
  if (!bannedCheck.valid) {
    assert.ok(bannedCheck.message.includes("cấm"));
  }

  // Allowed category passes
  assert.deepEqual(validateProductCategorySelection("cat-1", categories), { valid: true });
});

test("L3: filterProductCategories searches accent-insensitively including đ/Đ and ranks exact matches first", () => {
  const categories = [
    { id: "c-e2e", name: "ZZZ Ngành e2e rác", slug: "zzz-e2e" },
    { id: "c-home", name: "Đồ gia dụng nhà bếp", slug: "do-gia-dung" },
    { id: "c-combo", name: "Bộ quần áo thun mặc nhà", slug: "bo-quan-ao-thun" },
    { id: "c-tee-long", name: "Áo thun dài tay", slug: "ao-thun-dai-tay" },
    { id: "c-tee", name: "Áo thun", slug: "ao-thun" },
    { id: "c-banned", name: "Áo thun cấm bán", slug: "ao-thun-cam", is_prohibited: true },
  ];

  // Empty query returns all categories in original order
  assert.equal(filterProductCategories(categories, "").length, categories.length);
  assert.equal(filterProductCategories(categories, "   ")[0].id, "c-e2e");

  // Typing "ao thun" (no accents) finds "Áo thun" first, followed by prefix & substring matches
  const teeMatches = filterProductCategories(categories, "ao thun");
  assert.deepEqual(
    teeMatches.map((c) => c.id),
    ["c-tee", "c-tee-long", "c-banned", "c-combo"]
  );

  // Handles đ/Đ without diacritics
  const homeMatches = filterProductCategories(categories, "do gia dung");
  assert.deepEqual(
    homeMatches.map((c) => c.id),
    ["c-home"]
  );

  // Scattered tokens still match
  const tokenMatches = filterProductCategories(categories, "bep dung");
  assert.deepEqual(
    tokenMatches.map((c) => c.id),
    ["c-home"]
  );

  // Unmatched query returns empty list
  assert.deepEqual(filterProductCategories(categories, "khong ton tai xyz"), []);
});

test("L14: applyAiDescriptionPanelEvent clears stale draft immediately when AI request returns an error", () => {
  const initial = { draft: null, error: null };
  const generated = applyAiDescriptionPanelEvent(initial, {
    type: "success",
    draft: {
      titleSuggestion: "Áo thun cotton",
      description: "Mô tả hợp lệ",
      highlights: ["Thoáng mát"],
    },
  });
  assert.ok(generated.draft !== null);
  assert.equal(generated.error, null);

  // Subsequent 400 error (e.g. banned keyword in updated product name) hides stale draft and shows server reason
  const failed = applyAiDescriptionPanelEvent(generated, {
    type: "error",
    message: "Tên sản phẩm chứa từ khóa bị chặn.",
  });
  assert.equal(failed.draft, null);
  assert.equal(failed.error, "Tên sản phẩm chứa từ khóa bị chặn.");
});

test("L3 a11y: ProductFormView category combobox wires combobox label, cmdk listbox/options, and 390px viewport cap", () => {
  const formSrc = readFileSync(resolve(WEB_SRC, "features/seller/ProductFormView.tsx"), "utf8");
  assert.ok(formSrc.includes('<FieldLabel id="prod-category-label" htmlFor="prod-category">'));
  assert.ok(formSrc.includes('role="combobox"'));
  assert.ok(formSrc.includes('aria-labelledby="prod-category-label"'));
  assert.equal(
    formSrc.includes('aria-controls="prod-category-listbox"'),
    false,
    "must not hardcode aria-controls overwritten by cmdk listId"
  );
  assert.ok(formSrc.includes('label="Tìm danh mục"'));
  assert.ok(formSrc.includes('<CommandList label="Danh mục"'));
  assert.ok(formSrc.includes('maxWidth: "calc(100vw - 2rem)"'));
  assert.ok(formSrc.includes("collisionPadding={16}"));
});
