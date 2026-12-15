#!/usr/bin/env node
// Verification suite for NexusMart active foundation data integrity:
// VND formatting, 34-province 2-level model, 18 products & editorial media,
// voucher/flash-sale/order/seller data, Vietnamese non-diacritic search & sizing helpers,
// open-redirect sanitization, and tools/seed/data contract validation.

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";
import { validateSiteTemplateJson } from "../src/features/site/templateValidator.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PUBLIC_DIR = resolve(__dirname, "../public");
const SEED_DATA_DIR = resolve(__dirname, "../../tools/seed/data");
const APPAREL_IMAGES_FRAGMENT_PATH = resolve(
  __dirname,
  "../../.agents/briefs/seed-data-v2/images/apparel.json"
);
const ADMIN_2025_PATH = resolve(
  __dirname,
  "../../services/shipping/internal/address/data/vn_admin_2025.json.gz"
);

export const DEMO_SHOP_LABEL_PREFIX = "Cửa hàng mẫu minh hoạ nền tảng NexusMart.";

// Matches rendered VND prices (aligned with tests/e2e-web/01_root_platform.test.mjs:21)
// plus explicit currency markers like "199k₫" or "150.000 đồng", while allowing non-price
// numbers such as "1.250 độ C" or "5K".
export const PRICE_PATTERN =
  /\d{1,3}(?:[.,]\d{3})+\s?(?:₫|đ(?![\p{L}])|đồng(?![\p{L}])|VND(?![\p{L}]))|\b\d+\s?(?:₫|VND(?![\p{L}]))|\b\d+(?:[.,]\d+)?\s?k\s?(?:₫|đ(?![\p{L}])|VND(?![\p{L}]))/iu;

// 7 templates allowed for new showcase shops (craft-atelier is excluded because its default
// policies timeline hardcodes cotton-workshop images in SiteRenderer.tsx).
export const ALLOWED_TEMPLATE_KEYS = new Set([
  "minimal-fashion",
  "editorial",
  "dense-grid",
  "sport-active",
  "luxury-maison",
  "one-page-launch",
  "multi-sku-catalog",
]);

export const ALLOWED_ORDER_TARGET_STATUSES = new Set([
  "CONFIRMED",
  "PREPARING",
  "SHIPPING",
  "SHIPPING_REDELIVERY",
  "DELIVERED",
  "COMPLETED",
  "CANCELLED",
  "RETURN_REQUESTED",
  "RETURNED",
]);

const ALLOWED_PAYMENT_METHODS = new Set(["COD", "VIETQR", "ZALOPAY"]);
const ALLOWED_BANNED_ACTIONS = new Set(["BLOCK", "REVIEW"]);
const ALLOWED_MODERATION_STATUSES = new Set(["PENDING", "REJECTED", "HIDDEN"]);
const ALLOWED_OPENVERSE_LICENSES = new Set(["cc0", "pdm"]);
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const EMAIL_LOCAL_RE = /^[a-z0-9-]+$/;
const SUBDOMAIN_RE = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/;
const IMAGE_KEY_RE = /^[a-z0-9-]+(?:\/[a-z0-9-]+)+$/;
const VOUCHER_CODE_RE = /^[A-Z0-9_-]{3,32}$/;
const DEFAULT_STATIC_IMG_RE = /^\/(?:banners|models|atmosphere|products)\//;
const DUMMY_SHOP_MEDIA_URL = `/media/shops/00000000-0000-4000-8000-000000000000/${"0".repeat(64)}.webp`;

// Backend limits verified against services/product/internal/server/{server,collections,reviews}.go
// and services/gateway/internal/router/handlers_reviews.go.
const MAX_PRODUCT_IMAGES = 20;
const MAX_PRODUCT_NAME_RUNES = 500;
const MAX_PRODUCT_SLUG_LEN = 200;
const MAX_SKU_CODE_RUNES = 100;
const MAX_COLLECTION_TITLE_RUNES = 120;
const MAX_COLLECTION_SLUG_LEN = 80;
const MAX_REVIEW_COMMENT_RUNES = 2000;

function runeCount(str) {
  return [...str].length;
}

let cachedAdmin2025 = null;

function normalizeAdminText(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function stripProvincePrefix(norm) {
  return norm.replace(/^(?:thanh pho|tinh|tp\.?\s*)/, "").trim();
}

function normalizeProvinceAlias(norm) {
  if (norm === "tp.hcm" || norm === "tp hcm" || norm === "tphcm" || norm === "hcm") {
    return "ho chi minh";
  }
  return stripProvincePrefix(norm);
}

function stripWardPrefix(norm) {
  return norm.replace(/^(?:phuong|xa|thi tran|dac khu)\s+/, "").trim();
}

function loadAdmin2025() {
  if (cachedAdmin2025) return cachedAdmin2025;
  if (!existsSync(ADMIN_2025_PATH)) {
    throw new Error(`Thiếu dữ liệu hành chính 2025 tại ${ADMIN_2025_PATH}`);
  }
  const raw = JSON.parse(gunzipSync(readFileSync(ADMIN_2025_PATH)).toString("utf8"));
  const wardsByProvince = new Map();
  for (const w of raw.wards || []) {
    const list = wardsByProvince.get(w.province_code) || [];
    list.push({ name: w.name, norm: normalizeAdminText(w.name) });
    wardsByProvince.set(w.province_code, list);
  }
  cachedAdmin2025 = {
    provinces: (raw.provinces || []).map((p) => ({
      code: p.code,
      name: p.name,
      norm: normalizeAdminText(p.name),
      bare: stripProvincePrefix(normalizeAdminText(p.name)),
    })),
    wardsByProvince,
  };
  return cachedAdmin2025;
}

function validateAdminLocation(provinceHint, wardHint, label, errors) {
  const dir = loadAdmin2025();
  const targetProv = normalizeAdminText(provinceHint);
  const bareTargetProv = normalizeProvinceAlias(targetProv);
  const province =
    dir.provinces.find((p) => p.norm === targetProv) ||
    dir.provinces.find((p) => p.bare === bareTargetProv) ||
    (bareTargetProv.length >= 3
      ? dir.provinces.find((p) => p.norm.includes(bareTargetProv))
      : null);

  if (!province) {
    errors.push(`${label}: tỉnh/thành "${provinceHint}" không khớp danh mục hành chính 2025`);
    return;
  }

  const wards = dir.wardsByProvince.get(province.code) || [];
  const normWard = normalizeAdminText(wardHint);
  const bareWard = stripWardPrefix(normWard);
  const matchedWard =
    wards.find((w) => w.norm === normWard) ||
    wards.find((w) => stripWardPrefix(w.norm) === bareWard);

  if (!matchedWard) {
    errors.push(
      `${label}: phường/xã "${wardHint}" không tồn tại trong "${province.name}" (danh mục hành chính 2025)`
    );
  }
}

export function normalizeForModeration(text) {
  return String(text ?? "")
    .replace(/[đĐ]/g, "d")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function readJsonFile(filePath, errors) {
  if (!existsSync(filePath)) {
    errors.push(`Thiếu tệp bắt buộc: ${filePath}`);
    return null;
  }
  try {
    return JSON.parse(readFileSync(filePath, "utf8"));
  } catch (err) {
    errors.push(`JSON không hợp lệ tại ${filePath}: ${err.message}`);
    return null;
  }
}

function isPlainObject(val) {
  return val !== null && typeof val === "object" && !Array.isArray(val);
}

function hasPriceText(text) {
  return typeof text === "string" && PRICE_PATTERN.test(text);
}

function replaceImgPlaceholders(value, onImgKey, onStaticPath, pathLabel) {
  if (typeof value === "string") {
    if (value.startsWith("img:")) {
      const key = value.slice(4);
      onImgKey(key, pathLabel);
      return DUMMY_SHOP_MEDIA_URL;
    }
    if (DEFAULT_STATIC_IMG_RE.test(value)) {
      onStaticPath(value, pathLabel);
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item, idx) =>
      replaceImgPlaceholders(item, onImgKey, onStaticPath, `${pathLabel}[${idx}]`)
    );
  }
  if (isPlainObject(value)) {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = replaceImgPlaceholders(v, onImgKey, onStaticPath, `${pathLabel}.${k}`);
    }
    return out;
  }
  return value;
}

function checkBannedTerms(textParts, compiledRules, contextLabel, errors) {
  const norm = normalizeForModeration(textParts.filter(Boolean).join(" "));
  if (!norm) return;
  const padded = ` ${norm} `;
  const tokenSet = new Set(norm.split(" "));
  for (const rule of compiledRules) {
    const tokenMatch = padded.includes(` ${rule.norm} `);
    const singleTokenCompactMatch = rule.compact.length >= 4 && tokenSet.has(rule.compact);
    if (tokenMatch || singleTokenCompactMatch) {
      errors.push(`${contextLabel} khớp từ khóa cấm "${rule.term}" (${rule.action})`);
    }
  }
}

function validateProductRecord(prod, ctx) {
  const {
    prefix,
    imageKeys,
    allCategories,
    leafCategories,
    seenSkuCodes,
    legacySkuCodes,
    skuMetaByCode,
    shopSlug,
    compiledBanned,
    checkBanned,
    errors,
  } = ctx;

  if (!isPlainObject(prod)) {
    errors.push(`${prefix}: sản phẩm phải là object`);
    return;
  }
  if (typeof prod.key !== "string" || !SLUG_RE.test(prod.key)) {
    errors.push(`${prefix}: key không hợp lệ (${JSON.stringify(prod.key)})`);
  } else if (prod.key.length > MAX_PRODUCT_SLUG_LEN) {
    errors.push(`${prefix}: key vượt quá ${MAX_PRODUCT_SLUG_LEN} ký tự (${prod.key.length})`);
  }
  if (prod.slug !== undefined) {
    if (typeof prod.slug !== "string" || !SLUG_RE.test(prod.slug)) {
      errors.push(`${prefix}: slug không hợp lệ (${JSON.stringify(prod.slug)})`);
    } else if (prod.slug.length > MAX_PRODUCT_SLUG_LEN) {
      errors.push(`${prefix}: slug vượt quá ${MAX_PRODUCT_SLUG_LEN} ký tự (${prod.slug.length})`);
    }
  }
  if (typeof prod.name !== "string" || !prod.name.trim()) {
    errors.push(`${prefix}: thiếu name`);
  } else if (runeCount(prod.name) > MAX_PRODUCT_NAME_RUNES) {
    errors.push(
      `${prefix}: name vượt quá ${MAX_PRODUCT_NAME_RUNES} ký tự (${runeCount(prod.name)})`
    );
  }
  if (typeof prod.description !== "string" || !prod.description.trim()) {
    errors.push(`${prefix}: thiếu description`);
  }
  if (typeof prod.category_slug !== "string" || !allCategories.has(prod.category_slug)) {
    errors.push(
      `${prefix}: category_slug "${prod.category_slug}" không tồn tại trong categories.json`
    );
  } else if (!leafCategories.has(prod.category_slug)) {
    errors.push(
      `${prefix}: category_slug "${prod.category_slug}" không phải danh mục lá trong categories.json`
    );
  }

  if (!Array.isArray(prod.images) || prod.images.length === 0) {
    errors.push(`${prefix}: thiếu danh sách images`);
  } else {
    if (prod.images.length > MAX_PRODUCT_IMAGES) {
      errors.push(`${prefix}: số ảnh vượt quá ${MAX_PRODUCT_IMAGES} (${prod.images.length})`);
    }
    for (const imgKey of prod.images) {
      if (typeof imgKey !== "string" || !imageKeys.has(imgKey)) {
        errors.push(`${prefix}: khóa ảnh "${imgKey}" không có trong images.json`);
      }
    }
  }

  const textParts = [prod.key, prod.name, prod.description];
  if (!Array.isArray(prod.skus) || prod.skus.length === 0) {
    errors.push(`${prefix}: thiếu danh sách skus`);
  } else {
    for (let i = 0; i < prod.skus.length; i += 1) {
      const sku = prod.skus[i];
      const sp = `${prefix}.skus[${i}]`;
      if (!isPlainObject(sku)) {
        errors.push(`${sp}: SKU phải là object`);
        continue;
      }
      if (typeof sku.sku_code !== "string" || !sku.sku_code.trim()) {
        errors.push(`${sp}: thiếu sku_code`);
      } else {
        if (runeCount(sku.sku_code) > MAX_SKU_CODE_RUNES) {
          errors.push(
            `${sp}: sku_code vượt quá ${MAX_SKU_CODE_RUNES} ký tự (${runeCount(sku.sku_code)})`
          );
        }
        if (seenSkuCodes.has(sku.sku_code) || legacySkuCodes.has(sku.sku_code)) {
          errors.push(`${sp}: trùng sku_code "${sku.sku_code}"`);
        } else {
          seenSkuCodes.add(sku.sku_code);
          if (skuMetaByCode && shopSlug) {
            skuMetaByCode.set(sku.sku_code, {
              shopSlug,
              priceVnd: sku.price_vnd,
              stock: sku.stock,
            });
          }
        }
      }
      if (typeof sku.name !== "string" || !sku.name.trim()) {
        errors.push(`${sp}: thiếu name`);
      }
      if (!Number.isInteger(sku.price_vnd) || sku.price_vnd <= 0) {
        errors.push(
          `${sp}: price_vnd phải là số nguyên dương (nhận ${JSON.stringify(sku.price_vnd)})`
        );
      }
      if (!Number.isInteger(sku.stock) || sku.stock < 0) {
        errors.push(`${sp}: stock phải là số nguyên >= 0 (nhận ${JSON.stringify(sku.stock)})`);
      }
      if (!Number.isInteger(sku.weight_grams) || sku.weight_grams <= 0) {
        errors.push(
          `${sp}: weight_grams phải là số nguyên dương (nhận ${JSON.stringify(sku.weight_grams)})`
        );
      }
      if (typeof sku.image !== "string" || !imageKeys.has(sku.image)) {
        errors.push(`${sp}: khóa ảnh "${sku.image}" không có trong images.json`);
      }
      textParts.push(sku.name);
      if (isPlainObject(sku.attributes)) {
        for (const [ak, av] of Object.entries(sku.attributes)) {
          textParts.push(ak, String(av ?? ""));
        }
      }
    }
  }

  if (checkBanned) {
    checkBannedTerms(textParts, compiledBanned, prefix, errors);
  }
}

export function loadApparelAllowedImageKeys(
  seedDataDir = SEED_DATA_DIR,
  apparelFragmentPath = APPAREL_IMAGES_FRAGMENT_PATH
) {
  const imageKeys = new Set();
  const errors = [];

  const mainManifestPath = join(seedDataDir, "images.json");
  if (existsSync(mainManifestPath)) {
    const raw = readJsonFile(mainManifestPath, errors);
    if (raw !== null) {
      if (!isPlainObject(raw)) {
        errors.push(`images.json phải là JSON object: ${mainManifestPath}`);
      } else {
        for (const key of Object.keys(raw)) {
          imageKeys.add(key);
        }
      }
    }
  }

  if (apparelFragmentPath && existsSync(apparelFragmentPath)) {
    const rawFrag = readJsonFile(apparelFragmentPath, errors);
    if (rawFrag !== null) {
      if (!isPlainObject(rawFrag)) {
        errors.push(`Mảnh ảnh thời trang phải là JSON object: ${apparelFragmentPath}`);
      } else {
        for (const key of Object.keys(rawFrag)) {
          imageKeys.add(key);
        }
      }
    }
  }

  return { imageKeys, errors };
}

export function validateApparelProductImages(
  products,
  { publicDir = PUBLIC_DIR, imageKeys = new Set() } = {}
) {
  const errors = [];

  const checkImageRef = (prodId, fieldLabel, raw) => {
    if (typeof raw !== "string" || !raw.trim()) {
      errors.push(`apparel product "${prodId}" (${fieldLabel}): thiếu ảnh`);
      return;
    }
    if (raw.startsWith("img:")) {
      const key = raw.slice(4);
      if (!IMAGE_KEY_RE.test(key)) {
        errors.push(
          `apparel product "${prodId}" (${fieldLabel}): khóa ảnh "${raw}" không đúng định dạng img:<tiền tố>/<tên>`
        );
        return;
      }
      if (!imageKeys.has(key)) {
        errors.push(
          `apparel product "${prodId}" (${fieldLabel}): khóa ảnh lạ "${key}" không có trong tools/seed/data/images.json hoặc .agents/briefs/seed-data-v2/images/apparel.json`
        );
      }
      return;
    }
    if (!raw.startsWith("/") || !existsSync(resolve(publicDir, raw.replace(/^\//, "")))) {
      errors.push(
        `apparel product "${prodId}" (${fieldLabel}): không tìm thấy tệp ảnh tĩnh "${raw}"`
      );
    }
  };

  for (const p of products || []) {
    const prodId = String(p?.id || p?.slug || "(unknown)");
    checkImageRef(prodId, "image", p?.image);

    if (p?.onModelImage !== undefined && p?.onModelImage !== "") {
      checkImageRef(prodId, "onModelImage", p.onModelImage);
    }

    if (!Array.isArray(p?.gallery) || p.gallery.length === 0) {
      errors.push(`apparel product "${prodId}" (gallery): thiếu danh sách gallery`);
    } else {
      if (new Set(p.gallery).size !== p.gallery.length) {
        errors.push(`apparel product "${prodId}" (gallery): trùng ảnh trong gallery`);
      }
      for (let i = 0; i < p.gallery.length; i += 1) {
        checkImageRef(prodId, `gallery[${i}]`, p.gallery[i]);
      }
    }

    if (Array.isArray(p?.colors)) {
      for (let i = 0; i < p.colors.length; i += 1) {
        checkImageRef(prodId, `colors[${i}].image`, p.colors[i]?.image);
      }
    }
  }

  return { ok: errors.length === 0, errors };
}

export function validateSeedDataDir(dataDir, opts = {}) {
  const errors = [];
  const legacySkuCodes = opts.legacySkuCodes instanceof Set ? opts.legacySkuCodes : new Set();
  const legacyShopSlugs = opts.legacyShopSlugs instanceof Set ? opts.legacyShopSlugs : new Set();
  const legacyProducts = Array.isArray(opts.legacyProducts) ? opts.legacyProducts : [];
  const legacyShopSlugById =
    opts.legacyShopSlugById instanceof Map ? opts.legacyShopSlugById : new Map();
  const legacyVoucherCodes =
    opts.legacyVoucherCodes instanceof Set ? opts.legacyVoucherCodes : new Set();
  const legacyShopVouchersBySlug =
    opts.legacyShopVouchersBySlug instanceof Map ? opts.legacyShopVouchersBySlug : new Map();

  const skuMetaByCode = new Map();
  for (const prod of legacyProducts) {
    const shopSlug = legacyShopSlugById.get(prod.shopId) || "";
    for (const sku of prod.skus || []) {
      if (sku?.skuCode) {
        skuMetaByCode.set(sku.skuCode, {
          shopSlug,
          priceVnd: sku.price,
          stock: sku.stock,
        });
      }
    }
  }

  // 1. images.json
  const imagesRaw = readJsonFile(join(dataDir, "images.json"), errors);
  const imageKeys = new Set();
  if (imagesRaw !== null) {
    if (!isPlainObject(imagesRaw)) {
      errors.push("images.json phải là JSON object { <key>: ImageEntry }");
    } else {
      for (const [key, entry] of Object.entries(imagesRaw)) {
        if (!IMAGE_KEY_RE.test(key)) {
          errors.push(`images.json: khóa ảnh không hợp lệ "${key}"`);
        }
        imageKeys.add(key);
        if (!isPlainObject(entry)) {
          errors.push(`images.json["${key}"]: phải là object`);
          continue;
        }
        if (entry.source === "pixabay") {
          if (!Number.isInteger(entry.id) || entry.id <= 0) {
            errors.push(`images.json["${key}"]: id Pixabay phải là số nguyên dương`);
          }
        } else if (entry.source === "openverse") {
          if (typeof entry.id !== "string" || !entry.id.trim()) {
            errors.push(`images.json["${key}"]: thiếu id Openverse`);
          }
          if (
            typeof entry.download_url !== "string" ||
            !entry.download_url.startsWith("https://")
          ) {
            errors.push(`images.json["${key}"]: thiếu download_url https:// của Openverse`);
          }
          if (
            typeof entry.license !== "string" ||
            !ALLOWED_OPENVERSE_LICENSES.has(entry.license.trim().toLowerCase())
          ) {
            errors.push(`images.json["${key}"]: giấy phép Openverse phải là CC0 hoặc PDM`);
          }
        } else {
          errors.push(
            `images.json["${key}"]: source không hợp lệ (${JSON.stringify(entry.source)})`
          );
        }
        if (typeof entry.page_url !== "string" || !entry.page_url.startsWith("https://")) {
          errors.push(`images.json["${key}"]: thiếu page_url https://`);
        }
        if (typeof entry.author !== "string" || !entry.author.trim()) {
          errors.push(`images.json["${key}"]: thiếu author`);
        }
        if (typeof entry.license !== "string" || !entry.license.trim()) {
          errors.push(`images.json["${key}"]: thiếu license`);
        }
      }
    }
  }

  // 2. categories.json
  const categoriesRaw = readJsonFile(join(dataDir, "categories.json"), errors);
  const allCategories = new Set();
  const leafCategories = new Set();
  if (categoriesRaw !== null) {
    if (
      !isPlainObject(categoriesRaw) ||
      !Array.isArray(categoriesRaw.roots) ||
      categoriesRaw.roots.length === 0
    ) {
      errors.push("categories.json phải có mảng roots không rỗng");
    } else {
      const walkCategory = (node, isRoot, pathLabel) => {
        if (!isPlainObject(node)) {
          errors.push(`${pathLabel}: danh mục phải là object`);
          return;
        }
        if (typeof node.slug !== "string" || !SLUG_RE.test(node.slug)) {
          errors.push(`${pathLabel}: slug không hợp lệ (${JSON.stringify(node.slug)})`);
        } else if (allCategories.has(node.slug)) {
          errors.push(`${pathLabel}: trùng slug danh mục "${node.slug}"`);
        } else {
          allCategories.add(node.slug);
        }
        if (typeof node.name !== "string" || !node.name.trim()) {
          errors.push(`${pathLabel}: thiếu name`);
        }
        if (isRoot && node.commission_rate_bps === undefined) {
          errors.push(`${pathLabel}: danh mục gốc phải khai báo commission_rate_bps`);
        }
        if (node.commission_rate_bps !== undefined) {
          if (
            !Number.isInteger(node.commission_rate_bps) ||
            node.commission_rate_bps < 0 ||
            node.commission_rate_bps > 10000
          ) {
            errors.push(`${pathLabel}: commission_rate_bps phải là số nguyên 0..10000`);
          }
        }
        if (node.children !== undefined) {
          if (!Array.isArray(node.children)) {
            errors.push(`${pathLabel}: children phải là mảng`);
          } else if (node.children.length > 0) {
            for (let i = 0; i < node.children.length; i += 1) {
              walkCategory(node.children[i], false, `${pathLabel}.children[${i}]`);
            }
            return;
          }
        }
        if (typeof node.slug === "string") {
          leafCategories.add(node.slug);
        }
      };

      for (let i = 0; i < categoriesRaw.roots.length; i += 1) {
        walkCategory(categoriesRaw.roots[i], true, `categories.roots[${i}]`);
      }
    }
  }

  // 3. banned-keywords.json
  const bannedRaw = readJsonFile(join(dataDir, "banned-keywords.json"), errors);
  const compiledBanned = [];
  if (bannedRaw !== null) {
    if (!Array.isArray(bannedRaw) || bannedRaw.length === 0) {
      errors.push("banned-keywords.json phải là mảng không rỗng");
    } else {
      const seenNormTerms = new Set();
      for (let i = 0; i < bannedRaw.length; i += 1) {
        const entry = bannedRaw[i];
        const label = `banned-keywords[${i}]`;
        if (!isPlainObject(entry)) {
          errors.push(`${label}: mục từ khóa phải là object`);
          continue;
        }
        const norm = normalizeForModeration(entry.term);
        const compact = norm.replace(/ /g, "");
        if (typeof entry.term !== "string" || compact.length < 2) {
          errors.push(`${label}: term phải có tối thiểu 2 ký tự chữ/số`);
          continue;
        }
        if (seenNormTerms.has(norm)) {
          errors.push(`${label}: trùng từ khóa sau chuẩn hóa "${entry.term}"`);
        } else {
          seenNormTerms.add(norm);
        }
        if (typeof entry.category !== "string" || !entry.category.trim()) {
          errors.push(`${label}: thiếu category`);
        }
        if (!ALLOWED_BANNED_ACTIONS.has(entry.action)) {
          errors.push(`${label}: action phải là BLOCK hoặc REVIEW`);
        }
        compiledBanned.push({ term: entry.term, action: entry.action, norm, compact });
      }
    }
  }

  // 4. shops/*.json
  const shopsDir = join(dataDir, "shops");
  const seenShopSlugs = new Set();
  const seenSubdomains = new Set();
  const seenEmailLocals = new Set();
  const seenSkuCodes = new Set();
  const seenVoucherCodes = new Set();
  const shopVouchersBySlug = new Map();
  for (const [slug, map] of legacyShopVouchersBySlug.entries()) {
    shopVouchersBySlug.set(slug, new Map(map));
  }

  if (!existsSync(shopsDir)) {
    errors.push(`Thiếu thư mục cửa hàng: ${shopsDir}`);
  } else {
    const shopFiles = readdirSync(shopsDir)
      .filter((f) => f.endsWith(".json"))
      .sort();
    for (const fileName of shopFiles) {
      const shopPath = join(shopsDir, fileName);
      const shop = readJsonFile(shopPath, errors);
      if (!shop) continue;
      const prefix = `shops/${fileName}`;
      if (!isPlainObject(shop)) {
        errors.push(`${prefix}: nội dung phải là JSON object`);
        continue;
      }

      if (typeof shop.slug !== "string" || !SLUG_RE.test(shop.slug)) {
        errors.push(`${prefix}: slug không hợp lệ (${JSON.stringify(shop.slug)})`);
      } else {
        if (shop.slug.length > MAX_PRODUCT_SLUG_LEN) {
          errors.push(
            `${prefix}: slug vượt quá ${MAX_PRODUCT_SLUG_LEN} ký tự (${shop.slug.length})`
          );
        }
        if (seenShopSlugs.has(shop.slug) || legacyShopSlugs.has(shop.slug)) {
          errors.push(`${prefix}: trùng shop slug "${shop.slug}"`);
        } else {
          seenShopSlugs.add(shop.slug);
        }
      }

      if (typeof shop.name !== "string" || !shop.name.trim()) {
        errors.push(`${prefix}: thiếu name`);
      }
      if (typeof shop.subdomain !== "string" || !SUBDOMAIN_RE.test(shop.subdomain)) {
        errors.push(`${prefix}: subdomain không hợp lệ (${JSON.stringify(shop.subdomain)})`);
      } else if (seenSubdomains.has(shop.subdomain)) {
        errors.push(`${prefix}: trùng subdomain "${shop.subdomain}"`);
      } else {
        seenSubdomains.add(shop.subdomain);
      }

      if (
        typeof shop.description !== "string" ||
        !shop.description.startsWith(DEMO_SHOP_LABEL_PREFIX)
      ) {
        errors.push(
          `${prefix}: description phải mở đầu bằng đúng chuỗi "${DEMO_SHOP_LABEL_PREFIX}"`
        );
      } else if (hasPriceText(shop.description)) {
        errors.push(`${prefix}: description không được chứa chuỗi giá`);
      }

      if (typeof shop.tagline !== "string" || !shop.tagline.trim()) {
        errors.push(`${prefix}: thiếu tagline`);
      } else if (hasPriceText(shop.tagline)) {
        errors.push(`${prefix}: tagline không được chứa chuỗi giá`);
      }

      if (!isPlainObject(shop.seller)) {
        errors.push(`${prefix}: thiếu seller`);
      } else {
        for (const f of ["full_name", "phone", "email_local"]) {
          if (typeof shop.seller[f] !== "string" || !shop.seller[f].trim()) {
            errors.push(`${prefix}: seller.${f} bắt buộc`);
          }
        }
        if (typeof shop.seller.email_local === "string" && shop.seller.email_local.trim()) {
          if (!EMAIL_LOCAL_RE.test(shop.seller.email_local)) {
            errors.push(
              `${prefix}: seller.email_local không hợp lệ (${JSON.stringify(shop.seller.email_local)}, chỉ cho phép [a-z0-9-])`
            );
          }
          const emailKey = shop.seller.email_local.trim().toLowerCase();
          if (seenEmailLocals.has(emailKey)) {
            errors.push(`${prefix}: trùng seller.email_local "${emailKey}"`);
          } else {
            seenEmailLocals.add(emailKey);
          }
        }
      }

      if (!isPlainObject(shop.pickup_address)) {
        errors.push(`${prefix}: thiếu pickup_address`);
      } else {
        for (const f of ["recipient_name", "phone", "province", "ward", "street"]) {
          if (typeof shop.pickup_address[f] !== "string" || !shop.pickup_address[f].trim()) {
            errors.push(`${prefix}: pickup_address.${f} bắt buộc`);
          }
        }
        if (
          typeof shop.pickup_address.province === "string" &&
          shop.pickup_address.province.trim() &&
          typeof shop.pickup_address.ward === "string" &&
          shop.pickup_address.ward.trim()
        ) {
          validateAdminLocation(
            shop.pickup_address.province,
            shop.pickup_address.ward,
            `${prefix}.pickup_address`,
            errors
          );
        }
      }

      if (typeof shop.logo_image !== "string" || !imageKeys.has(shop.logo_image)) {
        errors.push(`${prefix}: logo_image "${shop.logo_image}" không có trong images.json`);
      }
      if (typeof shop.banner_image !== "string" || !imageKeys.has(shop.banner_image)) {
        errors.push(`${prefix}: banner_image "${shop.banner_image}" không có trong images.json`);
      }

      const productKeysInShop = new Set();
      if (!Array.isArray(shop.products) || shop.products.length === 0) {
        errors.push(`${prefix}: thiếu danh sách products`);
      } else {
        for (let i = 0; i < shop.products.length; i += 1) {
          const prod = shop.products[i];
          if (isPlainObject(prod) && typeof prod.key === "string") {
            if (productKeysInShop.has(prod.key)) {
              errors.push(`${prefix}.products[${i}]: trùng product key "${prod.key}"`);
            } else {
              productKeysInShop.add(prod.key);
            }
          }
          validateProductRecord(prod, {
            prefix: `${prefix}.products[${i}]`,
            imageKeys,
            allCategories,
            leafCategories,
            seenSkuCodes,
            legacySkuCodes,
            skuMetaByCode,
            shopSlug: typeof shop.slug === "string" ? shop.slug : "",
            compiledBanned,
            checkBanned: true,
            errors,
          });
        }
      }

      if (shop.collections !== undefined) {
        if (!Array.isArray(shop.collections)) {
          errors.push(`${prefix}: collections phải là mảng`);
        } else {
          const seenColSlugs = new Set();
          for (let i = 0; i < shop.collections.length; i += 1) {
            const col = shop.collections[i];
            const cp = `${prefix}.collections[${i}]`;
            if (!isPlainObject(col)) {
              errors.push(`${cp}: bộ sưu tập phải là object`);
              continue;
            }
            if (typeof col.slug !== "string" || !SLUG_RE.test(col.slug)) {
              errors.push(`${cp}: slug không hợp lệ`);
            } else {
              if (col.slug.length > MAX_COLLECTION_SLUG_LEN) {
                errors.push(
                  `${cp}: slug vượt quá ${MAX_COLLECTION_SLUG_LEN} ký tự (${col.slug.length})`
                );
              }
              if (seenColSlugs.has(col.slug)) {
                errors.push(`${cp}: trùng slug bộ sưu tập "${col.slug}"`);
              } else {
                seenColSlugs.add(col.slug);
              }
            }
            if (typeof col.title !== "string" || !col.title.trim()) {
              errors.push(`${cp}: thiếu title`);
            } else if (runeCount(col.title) > MAX_COLLECTION_TITLE_RUNES) {
              errors.push(
                `${cp}: title vượt quá ${MAX_COLLECTION_TITLE_RUNES} ký tự (${runeCount(col.title)})`
              );
            }
            if (typeof col.description !== "string" || !col.description.trim()) {
              errors.push(`${cp}: thiếu description`);
            }
            if (typeof col.cover_image !== "string" || !imageKeys.has(col.cover_image)) {
              errors.push(`${cp}: cover_image "${col.cover_image}" không có trong images.json`);
            }
            if (!Array.isArray(col.product_keys) || col.product_keys.length === 0) {
              errors.push(`${cp}: thiếu product_keys`);
            } else {
              for (const pk of col.product_keys) {
                if (!productKeysInShop.has(pk)) {
                  errors.push(`${cp}: product_key "${pk}" không có trong products của cửa hàng`);
                }
              }
            }
          }
        }
      }

      const shopVoucherMap = new Map();
      if (!Array.isArray(shop.vouchers) || shop.vouchers.length === 0) {
        errors.push(`${prefix}: thiếu danh sách vouchers cửa hàng`);
      } else {
        for (let i = 0; i < shop.vouchers.length; i += 1) {
          const v = shop.vouchers[i];
          const vp = `${prefix}.vouchers[${i}]`;
          if (!isPlainObject(v)) {
            errors.push(`${vp}: voucher phải là object`);
            continue;
          }
          const rawCode = typeof v.code === "string" ? v.code.trim().toUpperCase() : "";
          if (!rawCode || !VOUCHER_CODE_RE.test(rawCode)) {
            errors.push(`${vp}: mã voucher không hợp lệ (${JSON.stringify(v.code)})`);
          } else if (seenVoucherCodes.has(rawCode) || legacyVoucherCodes.has(rawCode)) {
            errors.push(`${vp}: trùng mã voucher "${rawCode}"`);
          } else {
            seenVoucherCodes.add(rawCode);
            shopVoucherMap.set(rawCode, v);
          }
          if (typeof v.name !== "string" || !v.name.trim()) {
            errors.push(`${vp}: thiếu name`);
          }
          if (v.discount_type === "PERCENT") {
            if (!Number.isInteger(v.value) || v.value < 1 || v.value > 90) {
              errors.push(
                `${vp}: voucher PERCENT phải có value nguyên 1..90 (nhận ${JSON.stringify(v.value)})`
              );
            }
            if (!Number.isInteger(v.max_discount_vnd) || v.max_discount_vnd <= 0) {
              errors.push(`${vp}: voucher PERCENT phải có max_discount_vnd nguyên dương`);
            }
          } else if (v.discount_type === "FIXED") {
            if (!Number.isInteger(v.value) || v.value <= 0) {
              errors.push(
                `${vp}: voucher FIXED phải có value nguyên dương (nhận ${JSON.stringify(v.value)})`
              );
            }
            if (
              v.max_discount_vnd !== undefined &&
              (!Number.isInteger(v.max_discount_vnd) || v.max_discount_vnd < 0)
            ) {
              errors.push(`${vp}: max_discount_vnd phải là số nguyên >= 0`);
            }
          } else {
            errors.push(`${vp}: discount_type phải là PERCENT hoặc FIXED`);
          }
          if (!Number.isInteger(v.min_order_vnd) || v.min_order_vnd < 0) {
            errors.push(`${vp}: min_order_vnd phải là số nguyên >= 0`);
          }
          if (!Number.isInteger(v.quota) || v.quota <= 0) {
            errors.push(`${vp}: quota phải là số nguyên dương`);
          }
          if (!Number.isInteger(v.days) || v.days <= 0) {
            errors.push(`${vp}: days phải là số nguyên dương`);
          }
        }
      }
      if (typeof shop.slug === "string") {
        shopVouchersBySlug.set(shop.slug, shopVoucherMap);
      }

      if (!isPlainObject(shop.site)) {
        errors.push(`${prefix}: thiếu site`);
      } else {
        if (!ALLOWED_TEMPLATE_KEYS.has(shop.site.template_key)) {
          errors.push(
            `${prefix}: site.template_key "${shop.site.template_key}" không thuộc 7 mẫu hợp lệ (cấm craft-atelier cho shop mới)`
          );
        }
        if (
          shop.site.config?.template_id === "craft-atelier" ||
          shop.site.config?.layout?.archetype === "craft-atelier"
        ) {
          errors.push(`${prefix}: site.config không được dùng mẫu craft-atelier cho shop mới`);
        }
        if (!isPlainObject(shop.site.config)) {
          errors.push(`${prefix}: thiếu site.config`);
        } else {
          if (hasPriceText(shop.site.config.theme?.tagline)) {
            errors.push(`${prefix}: site.config.theme.tagline không được chứa chuỗi giá`);
          }
          const substituted = replaceImgPlaceholders(
            shop.site.config,
            (imgKey, loc) => {
              if (!imageKeys.has(imgKey)) {
                errors.push(
                  `${prefix}: ${loc} tham chiếu khóa ảnh "${imgKey}" không có trong images.json`
                );
              }
            },
            (staticPath, loc) => {
              errors.push(
                `${prefix}: ${loc} còn đường dẫn ảnh tĩnh mặc định "${staticPath}" (phải ghi đè bằng img:)`
              );
            },
            "site.config"
          );
          const siteCheck = validateSiteTemplateJson(substituted);
          if (!siteCheck.ok) {
            for (const issue of siteCheck.issues) {
              errors.push(
                `${prefix}: site.config không hợp lệ tại ${issue.path} (${issue.code}): ${issue.message}`
              );
            }
          }
          const sections = Array.isArray(shop.site.config.sections)
            ? shop.site.config.sections
            : [];
          const heroText = sections
            .filter((s) => s?.type === "hero")
            .map(
              (s) =>
                `${s?.props?.eyebrow ?? ""} ${s?.props?.title ?? ""} ${s?.props?.subtitle ?? ""}`
            )
            .join(" ");
          if (!/cửa hàng mẫu/i.test(heroText)) {
            errors.push(
              `${prefix}: khối đầu trang (hero) của site.config thiếu nhãn "Cửa hàng mẫu"`
            );
          }
          const aboutText = [
            ...sections
              .filter((s) => s?.type === "text")
              .map((s) => `${s?.props?.title ?? ""} ${s?.props?.body ?? ""}`),
            ...(Array.isArray(shop.site.config.pages?.info?.sections)
              ? shop.site.config.pages.info.sections.map((s) => JSON.stringify(s?.props ?? ""))
              : []),
          ].join(" ");
          if (!/cửa hàng mẫu/i.test(aboutText)) {
            errors.push(
              `${prefix}: trang Giới thiệu (section text/info) thiếu nhãn "Cửa hàng mẫu"`
            );
          }
          if (!/ảnh minh ho[ạa]:/i.test(aboutText)) {
            errors.push(`${prefix}: trang Giới thiệu thiếu dòng ghi nguồn "Ảnh minh hoạ: ..."`);
          }
        }
      }
    }
  }

  // 4b. Verify legacy showcase products do not trigger banned-keywords.json
  for (const prod of legacyProducts) {
    const skuText = Array.isArray(prod.skus) ? prod.skus.map((s) => s.skuCode).join(" ") : "";
    checkBannedTerms(
      [prod.name, prod.shortName, prod.description, skuText],
      compiledBanned,
      `legacy-product:${prod.id}`,
      errors
    );
  }

  // 5. activity.json (optional in wave 1, validated strictly whenever present)
  const activityPath = join(dataDir, "activity.json");
  if (existsSync(activityPath)) {
    const activity = readJsonFile(activityPath, errors);
    if (activity !== null) {
      if (!isPlainObject(activity)) {
        errors.push("activity.json phải là JSON object");
      } else {
        const knownShopSlugs = new Set([...seenShopSlugs, ...legacyShopSlugs]);
        const buyerKeys = new Set();
        const buyerEmails = new Set();

        if ("shop_vouchers" in activity) {
          errors.push(
            "activity.json không còn trường shop_vouchers (voucher cửa hàng đặt trong trường vouchers của từng file shops/*.json)"
          );
        }

        if (Array.isArray(activity.buyers)) {
          for (let i = 0; i < activity.buyers.length; i += 1) {
            const b = activity.buyers[i];
            const bp = `activity.buyers[${i}]`;
            if (!isPlainObject(b)) {
              errors.push(`${bp}: phải là object`);
              continue;
            }
            if (typeof b.key !== "string" || !b.key.trim()) {
              errors.push(`${bp}: thiếu key`);
            } else if (buyerKeys.has(b.key)) {
              errors.push(`${bp}: trùng buyer key "${b.key}"`);
            } else {
              buyerKeys.add(b.key);
            }
            if (typeof b.email_local !== "string" || !b.email_local.trim()) {
              errors.push(`${bp}: thiếu email_local`);
            } else {
              if (!EMAIL_LOCAL_RE.test(b.email_local)) {
                errors.push(
                  `${bp}: email_local không hợp lệ (${JSON.stringify(b.email_local)}, chỉ cho phép [a-z0-9-])`
                );
              }
              if (buyerEmails.has(b.email_local)) {
                errors.push(`${bp}: trùng email_local "${b.email_local}"`);
              } else {
                buyerEmails.add(b.email_local);
              }
            }
            if (typeof b.full_name !== "string" || !b.full_name.trim()) {
              errors.push(`${bp}: thiếu full_name`);
            }
            if (typeof b.phone !== "string" || !b.phone.trim()) {
              errors.push(`${bp}: thiếu phone`);
            }
            if (!Number.isInteger(b.coins) || b.coins < 0) {
              errors.push(`${bp}: coins phải là số nguyên >= 0`);
            }
            if (!isPlainObject(b.address)) {
              errors.push(`${bp}: thiếu address`);
            } else {
              for (const f of ["recipient_name", "phone", "province", "ward", "street"]) {
                if (typeof b.address[f] !== "string" || !b.address[f].trim()) {
                  errors.push(`${bp}: address.${f} bắt buộc`);
                }
              }
              if (
                typeof b.address.province === "string" &&
                b.address.province.trim() &&
                typeof b.address.ward === "string" &&
                b.address.ward.trim()
              ) {
                validateAdminLocation(b.address.province, b.address.ward, `${bp}.address`, errors);
              }
            }
          }
        }

        if (Array.isArray(activity.moderation_products)) {
          for (let i = 0; i < activity.moderation_products.length; i += 1) {
            const mp = activity.moderation_products[i];
            const label = `activity.moderation_products[${i}]`;
            if (!isPlainObject(mp)) {
              errors.push(`${label}: phải là object`);
              continue;
            }
            if (!ALLOWED_MODERATION_STATUSES.has(mp.status)) {
              errors.push(`${label}: status "${mp.status}" không hợp lệ`);
            }
            if (mp.status === "REJECTED" && (typeof mp.reason !== "string" || !mp.reason.trim())) {
              errors.push(`${label}: trạng thái REJECTED bắt buộc có reason`);
            }
            if (typeof mp.shop_slug !== "string" || !knownShopSlugs.has(mp.shop_slug)) {
              errors.push(`${label}: shop_slug "${mp.shop_slug}" không tồn tại`);
            }
            validateProductRecord(mp.product, {
              prefix: `${label}.product`,
              imageKeys,
              allCategories,
              leafCategories,
              seenSkuCodes,
              legacySkuCodes,
              compiledBanned,
              checkBanned: false,
              errors,
            });
          }
        }

        const allKnownSkuCodes = new Set([...seenSkuCodes, ...legacySkuCodes]);
        const orderedQtyBySku = new Map();
        if (Array.isArray(activity.orders)) {
          const seenOrderKeys = new Set();
          for (let i = 0; i < activity.orders.length; i += 1) {
            const o = activity.orders[i];
            const op = `activity.orders[${i}]`;
            if (!isPlainObject(o)) {
              errors.push(`${op}: phải là object`);
              continue;
            }
            if (typeof o.key !== "string" || !o.key.trim()) {
              errors.push(`${op}: thiếu key`);
            } else if (seenOrderKeys.has(o.key)) {
              errors.push(`${op}: trùng order key "${o.key}"`);
            } else {
              seenOrderKeys.add(o.key);
            }
            if (!buyerKeys.has(o.buyer)) {
              errors.push(`${op}: buyer "${o.buyer}" không có trong activity.buyers`);
            }
            if (!knownShopSlugs.has(o.shop_slug)) {
              errors.push(`${op}: shop_slug "${o.shop_slug}" không tồn tại`);
            }
            if (!ALLOWED_PAYMENT_METHODS.has(o.payment_method)) {
              errors.push(`${op}: payment_method "${o.payment_method}" không hợp lệ`);
            }
            if (!ALLOWED_ORDER_TARGET_STATUSES.has(o.target_status)) {
              errors.push(`${op}: target_status "${o.target_status}" không hợp lệ`);
            }
            let subtotalVnd = 0;
            if (!Array.isArray(o.items) || o.items.length === 0) {
              errors.push(`${op}: thiếu items`);
            } else {
              for (const item of o.items) {
                const code = item?.sku_code;
                const qty = item?.quantity;
                if (!allKnownSkuCodes.has(code)) {
                  errors.push(`${op}: sku_code "${code}" không tồn tại`);
                } else {
                  const meta = skuMetaByCode.get(code);
                  if (meta && meta.shopSlug && o.shop_slug && meta.shopSlug !== o.shop_slug) {
                    errors.push(
                      `${op}: sku_code "${code}" thuộc cửa hàng "${meta.shopSlug}", không phải "${o.shop_slug}"`
                    );
                  }
                  if (meta && Number.isInteger(meta.priceVnd) && Number.isInteger(qty) && qty > 0) {
                    subtotalVnd += meta.priceVnd * qty;
                  }
                  if (o.target_status !== "CANCELLED" && Number.isInteger(qty) && qty > 0) {
                    orderedQtyBySku.set(code, (orderedQtyBySku.get(code) || 0) + qty);
                  }
                }
                if (!Number.isInteger(qty) || qty <= 0) {
                  errors.push(`${op}: quantity phải là số nguyên dương`);
                }
              }
            }
            if (o.voucher_code !== undefined) {
              const code =
                typeof o.voucher_code === "string" ? o.voucher_code.trim().toUpperCase() : "";
              const shopVoucherMap = shopVouchersBySlug.get(o.shop_slug);
              const voucher = shopVoucherMap?.get(code);
              if (!code || !voucher) {
                errors.push(
                  `${op}: voucher_code "${o.voucher_code}" không tồn tại ở cửa hàng "${o.shop_slug}"`
                );
              } else if (subtotalVnd < voucher.min_order_vnd) {
                errors.push(
                  `${op}: tổng tiền đơn (${subtotalVnd}) nhỏ hơn min_order_vnd (${voucher.min_order_vnd}) của voucher "${code}"`
                );
              }
            }
            if (o.review !== undefined) {
              if (o.target_status !== "COMPLETED") {
                errors.push(
                  `${op}: chỉ đơn ở trạng thái COMPLETED mới được có review (hiện tại: ${o.target_status})`
                );
              }
              if (
                !isPlainObject(o.review) ||
                !Number.isInteger(o.review.rating) ||
                o.review.rating < 1 ||
                o.review.rating > 5
              ) {
                errors.push(`${op}: review.rating phải là số nguyên 1..5`);
              }
              if (typeof o.review?.comment !== "string" || !o.review.comment.trim()) {
                errors.push(`${op}: review.comment bắt buộc`);
              } else if (runeCount(o.review.comment) > MAX_REVIEW_COMMENT_RUNES) {
                errors.push(
                  `${op}: review.comment vượt quá ${MAX_REVIEW_COMMENT_RUNES} ký tự (${runeCount(o.review.comment)})`
                );
              }
            }
          }
          for (const [skuCode, usedQty] of orderedQtyBySku.entries()) {
            const meta = skuMetaByCode.get(skuCode);
            if (meta && Number.isInteger(meta.stock) && usedQty > meta.stock) {
              errors.push(
                `activity.orders: tổng số lượng đặt SKU "${skuCode}" (${usedQty}) vượt tồn kho (${meta.stock})`
              );
            }
          }
        }

        if (Array.isArray(activity.chats)) {
          for (let i = 0; i < activity.chats.length; i += 1) {
            const c = activity.chats[i];
            const cp = `activity.chats[${i}]`;
            if (!isPlainObject(c)) {
              errors.push(`${cp}: phải là object`);
              continue;
            }
            if (!knownShopSlugs.has(c.shop_slug)) {
              errors.push(`${cp}: shop_slug "${c.shop_slug}" không tồn tại`);
            }
            if (!buyerKeys.has(c.buyer)) {
              errors.push(`${cp}: buyer "${c.buyer}" không có trong activity.buyers`);
            }
            if (!Array.isArray(c.messages) || c.messages.length === 0) {
              errors.push(`${cp}: thiếu messages`);
            }
          }
        }
      }
    }
  }

  return { ok: errors.length === 0, errors };
}

async function runCliChecks() {
  // Resolve extensionless relative TypeScript imports (e.g. "./products" -> "./products.ts")
  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (
        (specifier.startsWith("./") || specifier.startsWith("../")) &&
        !/\.[a-z]+$/i.test(specifier) &&
        context.parentURL
      ) {
        const parentDir = dirname(fileURLToPath(context.parentURL));
        const tsPath = resolve(parentDir, `${specifier}.ts`);
        if (existsSync(tsPath)) {
          return nextResolve(pathToFileURL(tsPath).href, context);
        }
        const indexTsPath = resolve(parentDir, specifier, "index.ts");
        if (existsSync(indexTsPath)) {
          return nextResolve(pathToFileURL(indexTsPath).href, context);
        }
      }
      return nextResolve(specifier, context);
    },
  });

  const {
    formatVnd,
    formatSignedVnd,
    formatCompactVnd,
    formatDateVi,
    formatDateTimeVi,
    formatDayMonthVi,
    formatTimeHmVn,
    formatShortTimeDateVi,
    formatVnDayKey,
  } = await import("../src/lib/format.ts");
  const { PROVINCES, getProvinceByCode, getShippingFeeForProvince } =
    await import("../src/lib/provinces.ts");
  const { SHOPS } = await import("../src/data/shops.ts");
  const { PRODUCTS, CATEGORIES, getTotalStock } = await import("../src/data/products.ts");
  const {
    MEDIA_BANNERS,
    CAMPAIGN_BANNERS,
    CATEGORY_TILES_MEDIA,
    CATEGORY_TILE_LIST,
    WORKSHOP_MEDIA,
    FABRIC_MEDIA,
    MODEL_SHOTS,
  } = await import("../src/data/media.ts");
  const { VOUCHERS, validateVoucher } = await import("../src/data/vouchers.ts");
  const { FLASH_SALE_SLOTS, FLASH_SALE_RULES } = await import("../src/data/flash-sale.ts");
  const { INITIAL_ORDERS, ORDER_STATUS_META } = await import("../src/data/orders.ts");
  const { normalizeVietnamese, searchProducts, suggestSpelling } =
    await import("../src/lib/search.ts");
  const { sanitizeNextPath } = await import("../src/lib/redirect.ts");

  let passed = 0;
  function check(name, fn) {
    fn();
    passed += 1;
    console.log(`PASS  ${name}`);
  }

  // 1. VND formatting
  check("VND integer formatting", () => {
    assert.equal(formatVnd(199000), "199.000₫");
    assert.equal(formatVnd(0), "0₫");
    assert.equal(formatVnd(1250000), "1.250.000₫");
    assert.equal(formatVnd(-50000), "-50.000₫");
    assert.equal(formatSignedVnd(420000), "+420.000₫");
    assert.equal(formatSignedVnd(-150000), "\u2212150.000₫");
    assert.equal(formatSignedVnd(0), "0₫");
    assert.equal(formatCompactVnd(12500000), "12,5 tr₫");
    assert.equal(formatCompactVnd(450000), "450k₫");
  });

  // 1b. Vietnam timezone (Asia/Ho_Chi_Minh, UTC+7) deterministic date/time formatting across any host TZ
  check("Vietnam timezone (Asia/Ho_Chi_Minh) date/time formatting", () => {
    assert.equal(formatDateTimeVi("2026-11-22T17:30:00Z"), "00:30, 23/11/2026");
    assert.equal(formatDateVi("2026-11-22T17:30:00Z"), "23/11/2026");
    assert.equal(formatDayMonthVi("2026-11-22T17:30:00Z"), "23/11");
    assert.equal(formatTimeHmVn("2026-11-22T17:30:00Z"), "00:30");
    assert.equal(formatShortTimeDateVi("2026-11-22T17:30:00Z"), "00:30 23/11");
    assert.equal(formatVnDayKey("2026-11-22T17:30:00Z"), "2026-11-23");
    assert.equal(formatDateTimeVi("2026-11-22T17:00:00Z"), "00:00, 23/11/2026");
    assert.equal(formatDateVi("2026-11-22"), "22/11/2026");
  });

  // 2. 34 Vietnamese provinces (2-level model, no districts)
  check("34 Vietnamese provinces and 2-level ward structure", () => {
    assert.equal(PROVINCES.length, 34, "Must have exactly 34 provinces/cities");
    const codes = new Set(PROVINCES.map((p) => p.code));
    assert.equal(codes.size, 34, "Province codes must be unique");
    for (const p of PROVINCES) {
      assert.ok(p.wards.length >= 5, `${p.name} must list at least 5 wards/communes`);
      assert.ok(
        Number.isInteger(p.shippingFee) && p.shippingFee > 0,
        `${p.name} fee must be integer VND`
      );
      for (const w of p.wards) {
        assert.ok(
          !/^(Quận|Huyện|Thị xã)\b/i.test(w),
          `2-level address must not contain district level: ${w}`
        );
      }
    }
    assert.ok(getProvinceByCode("HCM"));
    assert.equal(getShippingFeeForProvince("HCM", 1), 22000);
    assert.equal(getShippingFeeForProvince("HCM", 2), 34000);
  });

  // 3. Apparel products matching legacy asset contract + optional new img: products, categories, 4 shops
  const EXPECTED_PRODUCT_IMAGES = [
    "/products/ao-thun-cotton-trang.png",
    "/products/ao-thun-cotton-xam-da.png",
    "/products/ao-thun-cotton-xanh-than.png",
    "/products/ao-thun-dryfit-co-vit.png",
    "/products/ao-thun-oversize-than-chi.png",
    "/products/ao-polo-pique-kem.png",
    "/products/ao-polo-pique-xanh-da.png",
    "/products/ao-polo-det-kim-den.png",
    "/products/quan-short-daily-be.png",
    "/products/quan-short-run-xam-dam.png",
    "/products/quan-short-linen-xam-da.png",
    "/products/quan-jogger-terry-xam.png",
    "/products/quan-jogger-tech-den.png",
    "/products/do-lot-boxer-modal-3.png",
    "/products/do-lot-brief-tre-3.png",
    "/products/tat-cotton-co-trung-5.png",
    "/products/tat-the-thao-co-thap-4.png",
    "/products/ao-khoac-gio-xam-tro.png",
  ];

  const seedCategorySlugs = new Set();
  const categoriesJsonPath = join(SEED_DATA_DIR, "categories.json");
  if (existsSync(categoriesJsonPath)) {
    const rawCats = JSON.parse(readFileSync(categoriesJsonPath, "utf8"));
    const collectCatSlugs = (nodes) => {
      for (const n of nodes || []) {
        if (typeof n?.slug === "string") seedCategorySlugs.add(n.slug);
        if (Array.isArray(n?.children)) collectCatSlugs(n.children);
      }
    };
    collectCatSlugs(rawCats?.roots);
  }

  check("Apparel products, categories, 4 shops, exact image contract, integer VND", () => {
    assert.equal(SHOPS.length, 4);
    assert.ok(
      CATEGORIES.length === 6 || CATEGORIES.length === 7,
      `Expected 6 or 7 apparel categories, got ${CATEGORIES.length}`
    );
    assert.ok(
      PRODUCTS.length >= 18,
      `Expected at least 18 apparel products, got ${PRODUCTS.length}`
    );

    const primaryImages = new Set(PRODUCTS.map((p) => p.image));
    for (const expectedImg of EXPECTED_PRODUCT_IMAGES) {
      assert.ok(primaryImages.has(expectedImg), `Missing product for image: ${expectedImg}`);
    }

    const shopIds = new Set(SHOPS.map((s) => s.id));
    const catSlugs = new Set(CATEGORIES.map((c) => c.slug));
    const usedCats = new Set();
    const usedShops = new Set();
    const seenProdIds = new Set();
    const seenProdSlugs = new Set();
    const seenSkuCodes = new Set();

    for (const p of PRODUCTS) {
      assert.ok(!seenProdIds.has(p.id), `Duplicate apparel product id: ${p.id}`);
      seenProdIds.add(p.id);
      assert.ok(!seenProdSlugs.has(p.slug), `Duplicate apparel product slug: ${p.slug}`);
      seenProdSlugs.add(p.slug);
      assert.ok(shopIds.has(p.shopId), `Invalid shopId on ${p.id}`);
      assert.ok(
        catSlugs.has(p.categorySlug) || seedCategorySlugs.has(p.categorySlug),
        `Invalid category "${p.categorySlug}" on ${p.id}`
      );
      if (catSlugs.has(p.categorySlug)) usedCats.add(p.categorySlug);
      usedShops.add(p.shopId);
      assert.ok(Number.isInteger(p.price) && p.price > 0, `Non-integer price on ${p.id}`);
      if (p.originalPrice != null) {
        assert.ok(
          Number.isInteger(p.originalPrice) && p.originalPrice > p.price,
          `originalPrice must exceed price on ${p.id}`
        );
      }
      assert.ok(p.skus.length > 0, `Product ${p.id} must have SKUs`);
      for (const sku of p.skus) {
        assert.ok(!seenSkuCodes.has(sku.skuCode), `Duplicate apparel skuCode: ${sku.skuCode}`);
        seenSkuCodes.add(sku.skuCode);
      }
      assert.ok(getTotalStock(p) > 0, `Product ${p.id} must have positive total stock`);
      assert.equal("rating" in p, false, "No fake ratings allowed");
      assert.equal("reviewCount" in p, false, "No fake review counts allowed");
    }
    assert.equal(usedCats.size, CATEGORIES.length, "All apparel categories must have products");
    assert.equal(usedShops.size, 4, "All 4 shops must have products");
  });

  // 4. Shop voucher copy & validation helpers
  check("Shop voucher presentation data and validation", () => {
    const shopVouchers = VOUCHERS.filter((v) => v.scope === "shop");
    assert.ok(shopVouchers.length >= 4);
    const okShop = validateVoucher("BACHDANG20", { eligibleAmount: 300000 });
    assert.equal(okShop.valid, true);
    assert.equal(okShop.discount, 20000);
  });

  // 5. Flash sale quotas and product references
  check("Flash sale slots and prices reconcile", () => {
    assert.equal(FLASH_SALE_SLOTS.length, 4);
    assert.equal(FLASH_SALE_RULES.maxItemsPerOrder, 3);

    const prodIds = new Set(PRODUCTS.map((p) => p.id));
    for (const slot of FLASH_SALE_SLOTS) {
      assert.ok(slot.items.length >= 3);
      for (const item of slot.items) {
        assert.ok(prodIds.has(item.productId), `Unknown product in flash sale: ${item.productId}`);
        assert.ok(
          Number.isInteger(item.flashPrice) && item.flashPrice < item.originalPrice,
          `Flash price must be integer below original on ${item.id}`
        );
        assert.ok(
          item.remainingQuota >= 0 && item.remainingQuota <= item.totalQuota,
          `Invalid quota on ${item.id}`
        );
      }
    }
  });

  // 6. Orders status metadata & sample totals
  check("Orders cover all 6 statuses and totals reconcile", () => {
    const seenStatuses = new Set(INITIAL_ORDERS.map((o) => o.status));
    for (const st of Object.keys(ORDER_STATUS_META)) {
      assert.ok(seenStatuses.has(st), `Missing order sample for status ${st}`);
    }
    for (const order of INITIAL_ORDERS) {
      const lineSum = order.items.reduce((s, it) => s + it.unitPrice * it.quantity, 0);
      assert.equal(order.subtotal, lineSum, `Subtotal mismatch on ${order.orderCode}`);
      const expectedTotal =
        order.subtotal +
        order.shippingFee -
        order.shopVoucherDiscount -
        order.platformVoucherDiscount -
        order.freeshipDiscount -
        order.coinDiscount -
        (order.tierDiscount ?? 0) -
        (order.giftCardDiscount ?? 0);
      assert.equal(order.total, expectedTotal, `Grand total mismatch on ${order.orderCode}`);
    }
  });

  // 7. Product metadata, gallery/img: paths & shop profiles
  check("Product metadata, gallery paths (static & img:), and shop profiles", () => {
    const prodIds = new Set(PRODUCTS.map((p) => p.id));
    const salesRanks = new Set();
    let productsWithSalesRank = 0;

    const { imageKeys: allowedApparelImageKeys, errors: manifestErrors } =
      loadApparelAllowedImageKeys(SEED_DATA_DIR, APPAREL_IMAGES_FRAGMENT_PATH);
    assert.equal(
      manifestErrors.length,
      0,
      `Failed to load apparel image manifests:\n- ${manifestErrors.join("\n- ")}`
    );

    const apparelImageCheck = validateApparelProductImages(PRODUCTS, {
      publicDir: PUBLIC_DIR,
      imageKeys: allowedApparelImageKeys,
    });
    assert.equal(
      apparelImageCheck.ok,
      true,
      `Apparel product image validation failed:\n- ${apparelImageCheck.errors.join("\n- ")}`
    );

    for (const p of PRODUCTS) {
      const isLegacyStatic = typeof p.image === "string" && p.image.startsWith("/products/");
      if (isLegacyStatic) {
        assert.ok(p.material && p.materialLabel, `Missing material on ${p.id}`);
        assert.ok(p.fitType, `Missing fitType on ${p.id}`);
        assert.ok(p.occasion && p.occasion.length > 0, `Missing occasion on ${p.id}`);
        assert.ok(
          p.fabricFeatures && p.fabricFeatures.length > 0,
          `Missing fabricFeatures on ${p.id}`
        );
        assert.ok(p.slaText, `Missing slaText on ${p.id}`);
        assert.ok(p.modelInfo && p.modelInfo.length > 0, `Missing modelInfo on ${p.id}`);
        assert.ok(p.faqs && p.faqs.length > 0, `Missing faqs on ${p.id}`);
        assert.ok(Number.isInteger(p.salesRank), `Missing salesRank on ${p.id}`);
      }
      if (p.salesRank !== undefined) {
        assert.ok(Number.isInteger(p.salesRank), `Non-integer salesRank on ${p.id}`);
        salesRanks.add(p.salesRank);
        productsWithSalesRank += 1;
      }

      for (const bid of p.bundleIds ?? []) {
        assert.ok(prodIds.has(bid), `Invalid bundleId ${bid} on ${p.id}`);
      }
    }

    assert.equal(
      salesRanks.size,
      productsWithSalesRank,
      `salesRank must be unique across all ${productsWithSalesRank} ranked products`
    );

    for (const s of SHOPS) {
      assert.equal(s.returnDays, 7, `Shop ${s.id} must have 7-day return policy`);
      assert.ok(Number.isInteger(s.freeShipThreshold) && s.freeShipThreshold >= 199000);
      assert.ok(s.factoryProfile && s.factoryProfile.qcProcess.length >= 3);
      assert.ok(s.sizeCharts && s.sizeCharts.top.length === 5 && s.sizeCharts.bottom.length === 5);
    }
  });

  // 8. Non-diacritic Vietnamese search helpers
  check("Vietnamese search synonyms and typo suggestions", () => {
    assert.equal(normalizeVietnamese("Áo Thun Đen"), "ao thun den");
    assert.ok(searchProducts("ao phong").length >= 3, "Synonym ao phong must match áo thun");
    assert.ok(searchProducts("quan dui").length >= 3, "Synonym quan dui must match quần short");
    assert.ok(suggestSpelling("ao thunn"), "Typo ao thunn should yield suggestion");
  });

  // 10. Editorial media assets on disk
  check("Editorial models, banners, category tiles, and workshop media exist", () => {
    const seenModels = new Set();
    let editorialProductCount = 0;
    for (const p of PRODUCTS) {
      assert.equal(new Set(p.gallery).size, p.gallery.length, `Duplicate gallery image on ${p.id}`);
      if (!Object.prototype.hasOwnProperty.call(MODEL_SHOTS, p.id)) {
        continue;
      }
      editorialProductCount += 1;
      assert.ok(p.onModelImage, `Missing onModelImage on ${p.id}`);
      assert.equal(p.gallery[1], p.onModelImage, `onModelImage must be gallery[1] on ${p.id}`);
      assert.ok(
        existsSync(resolve(PUBLIC_DIR, p.onModelImage.replace(/^\//, ""))),
        `Missing onModelImage file ${p.onModelImage} on ${p.id}`
      );
      seenModels.add(p.onModelImage);
      assert.equal(MODEL_SHOTS[p.id].src, p.onModelImage);
    }
    const expectedEditorialCount = Object.keys(MODEL_SHOTS).length;
    assert.equal(
      editorialProductCount,
      expectedEditorialCount,
      `Expected ${expectedEditorialCount} editorial products matching MODEL_SHOTS, got ${editorialProductCount}`
    );
    assert.equal(
      seenModels.size,
      expectedEditorialCount,
      `All ${expectedEditorialCount} editorial products must have distinct on-model shots`
    );

    for (const cat of CATEGORIES) {
      assert.ok(
        existsSync(resolve(PUBLIC_DIR, cat.featuredImage.replace(/^\//, ""))),
        `Missing category featuredImage ${cat.featuredImage}`
      );
    }

    const allMedia = [
      ...Object.values(MEDIA_BANNERS),
      ...CAMPAIGN_BANNERS,
      ...Object.values(CATEGORY_TILES_MEDIA),
      ...CATEGORY_TILE_LIST,
      WORKSHOP_MEDIA,
      WORKSHOP_MEDIA.greenFiber,
      ...WORKSHOP_MEDIA.gallery,
      FABRIC_MEDIA,
      ...FABRIC_MEDIA.closeups,
      ...Object.values(MODEL_SHOTS),
    ];
    for (const asset of allMedia) {
      assert.ok(
        asset.src && asset.alt && asset.alt.length >= 10,
        `Invalid media asset ${asset.src}`
      );
      assert.ok(
        Number.isInteger(asset.width) &&
          asset.width > 0 &&
          Number.isInteger(asset.height) &&
          asset.height > 0,
        `Invalid media dimensions on ${asset.src}`
      );
      assert.ok(
        existsSync(resolve(PUBLIC_DIR, asset.src.replace(/^\//, ""))),
        `Missing media file on disk: ${asset.src}`
      );
    }
    assert.ok(existsSync(resolve(PUBLIC_DIR, WORKSHOP_MEDIA.loomVideo.src.replace(/^\//, ""))));
    assert.ok(existsSync(resolve(PUBLIC_DIR, WORKSHOP_MEDIA.loomVideo.poster.replace(/^\//, ""))));
  });

  // 11. Open-redirect sanitization (dot-segment normalization, protocol-relative, absolute URLs, control chars)
  check("sanitizeNextPath blocks open-redirect vectors and preserves internal paths", () => {
    const malicious = [
      "/..//evil.com",
      "/.//evil.com",
      "/a/..//evil.com",
      "/%2e%2e//evil.com",
      "/%2e//evil.com",
      "/a/b/../..//evil.com",
      "//evil.com",
      "///evil.com",
      "/\\evil.com",
      "\\\\evil.com",
      "https://evil.com",
      "https://evil.com/login",
      "http://evil.com",
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "evil.com",
      "/account\r\nSet-Cookie: x=1",
      "/account\n/evil",
      "/account\u0000",
      "/\t//evil.com",
    ];
    for (const vector of malicious) {
      assert.equal(
        sanitizeNextPath(vector, "/"),
        "/",
        `Expected fallback "/" for open-redirect vector: ${JSON.stringify(vector)}`
      );
    }

    assert.equal(sanitizeNextPath(null, "/"), "/");
    assert.equal(sanitizeNextPath(undefined, "/"), "/");
    assert.equal(sanitizeNextPath("", "/"), "/");
    assert.equal(sanitizeNextPath("/", "/"), "/");
    assert.equal(sanitizeNextPath("/seller", "/"), "/seller");
    assert.equal(sanitizeNextPath("/admin/reconciliation", "/"), "/admin/reconciliation");
    assert.equal(
      sanitizeNextPath("/checkout?step=2&voucher=NEXUS30#summary", "/"),
      "/checkout?step=2&voucher=NEXUS30#summary"
    );
    assert.equal(
      sanitizeNextPath("/products/ao-thun-cotton?color=trang", "/"),
      "/products/ao-thun-cotton?color=trang"
    );
  });

  // 12. tools/seed/data integrity
  check("tools/seed/data contract (categories, banned keywords, images, shops, activity)", () => {
    const legacySkuCodes = new Set(PRODUCTS.flatMap((p) => p.skus.map((s) => s.skuCode)));
    const legacyShopSlugs = new Set(SHOPS.map((s) => s.slug));
    const legacyShopSlugById = new Map(SHOPS.map((s) => [s.id, s.slug]));
    const legacyVoucherCodes = new Set(VOUCHERS.map((v) => v.code.trim().toUpperCase()));
    const legacyShopVouchersBySlug = new Map();
    for (const v of VOUCHERS) {
      if (v.scope !== "shop" || !v.shopId) continue;
      const slug = legacyShopSlugById.get(v.shopId);
      if (!slug) continue;
      const map = legacyShopVouchersBySlug.get(slug) || new Map();
      map.set(v.code.trim().toUpperCase(), {
        code: v.code.trim().toUpperCase(),
        min_order_vnd: v.minOrderValue,
      });
      legacyShopVouchersBySlug.set(slug, map);
    }
    const result = validateSeedDataDir(SEED_DATA_DIR, {
      legacySkuCodes,
      legacyProducts: PRODUCTS,
      legacyShopSlugs,
      legacyShopSlugById,
      legacyVoucherCodes,
      legacyShopVouchersBySlug,
    });
    assert.equal(
      result.ok,
      true,
      `tools/seed/data validation failed:\n- ${result.errors.join("\n- ")}`
    );
  });

  console.log(`\nALL ${passed} DATA INTEGRITY CHECKS PASSED.`);
}

const isEntrypoint = typeof process.argv[1] === "string" && resolve(process.argv[1]) === __filename;
if (isEntrypoint) {
  await runCliChecks();
}
