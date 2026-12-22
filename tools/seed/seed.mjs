#!/usr/bin/env node
// Idempotent NexusMart backend seeder via Gateway REST API (zero direct DB writes).
// Single source of truth: imports web/src/data/* directly using Node 24 TypeScript type stripping.

import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { registerHooks } from "node:module";
import { homedir } from "node:os";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  DEFAULT_ZALOPAY_MOCK_APP_ID,
  DEV_ONLY_ZALOPAY_MOCK_KEY2,
  isOrderAtOrPastTarget,
  loadActivitySpec,
  recordOrderOutcome,
  seedActivity,
} from "./lib/activity.mjs";
import {
  cleanPhone,
  listAllAdminShops as listAllAdminShopsWithApi,
  listAllSellerProducts as listAllSellerProductsWithApi,
  normalizeText,
  pollOrderStatus,
  sleep,
  stripImgPrefix,
} from "./lib/common.mjs";
import { findMissingImageKeys, resolveImageFilePath, uploadImage } from "./lib/media.mjs";
import {
  DEMO_SHOP_EMAIL_DOMAIN,
  SAMPLE_SHOP_LABEL,
  collectImageTokens,
  ensureOwnedShopAndApprove,
  ensurePublishedSite,
  ensureSampleShopLabel,
  ensureShopCollection,
  loadImagesManifest,
  loadVerticalShopSpecs,
  parseMaybeJson,
  replaceImageTokens,
  seedVerticalShops,
} from "./lib/verticals.mjs";
import {
  isIdempotencyKeyConflict,
  postSignedWebhook,
  signWebhookPayload,
} from "./lib/webhook.mjs";

export {
  SAMPLE_SHOP_LABEL,
  ensureOwnedShopAndApprove,
  ensureSampleShopLabel,
  isIdempotencyKeyConflict,
  signWebhookPayload,
};

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, "../..");
const WEB_SRC_DIR = resolve(REPO_ROOT, "web/src");

// Resolve extensionless relative and @/ TypeScript imports inside web/src/.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      const rel = specifier.slice(2);
      const tsPath = resolve(WEB_SRC_DIR, `${rel}.ts`);
      if (existsSync(tsPath)) {
        return nextResolve(pathToFileURL(tsPath).href, context);
      }
      const indexTsPath = resolve(WEB_SRC_DIR, rel, "index.ts");
      if (existsSync(indexTsPath)) {
        return nextResolve(pathToFileURL(indexTsPath).href, context);
      }
    }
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

function loadDotEnv(filePath) {
  const vars = {};
  if (!existsSync(filePath)) return vars;
  const raw = readFileSync(filePath, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    vars[key] = val;
  }
  return vars;
}

const dotEnv = loadDotEnv(resolve(REPO_ROOT, ".env"));
const envStr = (key, fallback = "") => (process.env[key] ?? "").trim() || fallback;
const GATEWAY_URL = (
  envStr("SEED_GATEWAY_URL") ||
  envStr("GATEWAY_URL") ||
  `http://localhost:${envStr("GATEWAY_PORT") || dotEnv.GATEWAY_PORT || "8080"}`
).replace(/\/+$/, "");
const MAILPIT_URL = (
  envStr("MAILPIT_URL") ||
  `http://localhost:${envStr("MAILPIT_UI_PORT") || dotEnv.MAILPIT_UI_PORT || "8025"}`
).replace(/\/+$/, "");
const ADMIN_EMAIL =
  envStr("ADMIN_BOOTSTRAP_EMAIL") ||
  envStr("ADMIN_EMAIL") ||
  dotEnv.ADMIN_BOOTSTRAP_EMAIL ||
  "admin@nexusmart.local";
const ADMIN_PASSWORD =
  envStr("ADMIN_BOOTSTRAP_PASSWORD") ||
  envStr("ADMIN_PASSWORD") ||
  dotEnv.ADMIN_BOOTSTRAP_PASSWORD ||
  "AdminDevPassword123!";
const PAYMENT_WEBHOOK_SECRET =
  envStr("PAYMENT_WEBHOOK_SECRET") ||
  dotEnv.PAYMENT_WEBHOOK_SECRET ||
  "dev-only-payment-webhook-hmac-secret";
const SHIPPING_WEBHOOK_SECRET =
  envStr("SHIPPING_WEBHOOK_SECRET") ||
  dotEnv.SHIPPING_WEBHOOK_SECRET ||
  "dev-only-shipping-webhook-hmac-secret";
const ZALOPAY_KEY2 =
  envStr("ZALOPAY_KEY2") || dotEnv.ZALOPAY_KEY2 || DEV_ONLY_ZALOPAY_MOCK_KEY2;
const parsedZaloPayAppId = Number.parseInt(
  envStr("ZALOPAY_APP_ID") || dotEnv.ZALOPAY_APP_ID || "",
  10
);
const ZALOPAY_APP_ID =
  Number.isInteger(parsedZaloPayAppId) && parsedZaloPayAppId > 0
    ? parsedZaloPayAppId
    : DEFAULT_ZALOPAY_MOCK_APP_ID;
const CATALOG_IMAGE_POOL_PATH = resolve(__dirname, ".cache/catalog-image-pool.json");
const WEB_BASE_URL = (
  envStr("WEB_BASE_URL") ||
  dotEnv.WEB_BASE_URL ||
  `http://localhost:${envStr("WEB_PORT") || dotEnv.WEB_PORT || "3300"}`
).replace(/\/+$/, "");
const SITE_ROOT_DOMAIN = (
  envStr("SITE_ROOT_DOMAIN") ||
  dotEnv.SITE_ROOT_DOMAIN ||
  "nexusmart.localhost"
).toLowerCase();

const rawSeedCatalogCount = process.env.SEED_CATALOG_COUNT;
const parsedSeedCatalogCount =
  rawSeedCatalogCount !== undefined && rawSeedCatalogCount.trim() !== ""
    ? Number.parseInt(rawSeedCatalogCount.trim(), 10)
    : 20000;
const SEED_CATALOG_COUNT =
  Number.isFinite(parsedSeedCatalogCount) && parsedSeedCatalogCount >= 0
    ? parsedSeedCatalogCount
    : 20000;

const SEED_DATA_DIR = envStr("SEED_DATA_DIR", resolve(__dirname, "data"));
const SEED_IMAGE_DIR = envStr("SEED_IMAGE_DIR", resolve(__dirname, ".cache/images"));
const VALID_SEED_LAYERS = ["nen", "trung-bay", "hoat-dong"];
export const FORBIDDEN_PROD_DEV_PASSWORDS = new Set([
  "AdminDevPassword123!",
  "SellerDemo123!",
  "BuyerDemo123!",
]);

class ConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = "ConfigError";
    this.exitCode = 2;
  }
}

export function parseSeedLayers(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === "") {
    return new Set(VALID_SEED_LAYERS);
  }
  const tokens = String(raw).split(",");
  const parsed = new Set();
  for (const token of tokens) {
    const norm = token.trim().toLowerCase();
    if (!norm || !VALID_SEED_LAYERS.includes(norm)) {
      throw new ConfigError(
        `Invalid SEED_LAYERS entry "${token.trim()}". Allowed values: ${VALID_SEED_LAYERS.join(", ")}`
      );
    }
    parsed.add(norm);
  }
  if (parsed.size === 0) {
    throw new ConfigError(`SEED_LAYERS must include at least one of: ${VALID_SEED_LAYERS.join(", ")}`);
  }
  return parsed;
}

export function validateSeedConfig({
  rawLayers = process.env.SEED_LAYERS,
  rawProfile = process.env.SEED_PROFILE,
  passwordsFile = process.env.SEED_PASSWORDS_FILE,
  env = process.env,
  adminEmail,
  adminPassword,
} = {}) {
  const profile = String(rawProfile ?? "").trim().toLowerCase() || "dev";
  if (profile !== "dev" && profile !== "prod") {
    throw new ConfigError(`Invalid SEED_PROFILE "${rawProfile}". Allowed values: dev, prod`);
  }
  const layers = parseSeedLayers(rawLayers);
  const trimmedPasswordsFile = String(passwordsFile ?? "").trim();

  const envAdminEmail = String(
    adminEmail ?? env?.ADMIN_BOOTSTRAP_EMAIL ?? env?.ADMIN_EMAIL ?? ""
  ).trim();
  const envAdminPassword = String(
    adminPassword ?? env?.ADMIN_BOOTSTRAP_PASSWORD ?? env?.ADMIN_PASSWORD ?? ""
  ).trim();

  if (profile === "prod") {
    if (layers.has("hoat-dong")) {
      throw new ConfigError(
        `SEED_PROFILE=prod forbids layer "hoat-dong" (pass SEED_LAYERS=nen,trung-bay)`
      );
    }
    if (!trimmedPasswordsFile) {
      throw new ConfigError(`SEED_PASSWORDS_FILE is required when SEED_PROFILE=prod`);
    }
    if (!envAdminEmail) {
      throw new ConfigError(
        `ADMIN_BOOTSTRAP_EMAIL (or ADMIN_EMAIL) must be set in process.env when SEED_PROFILE=prod (no .env or dev fallback)`
      );
    }
    if (!envAdminPassword) {
      throw new ConfigError(
        `ADMIN_BOOTSTRAP_PASSWORD (or ADMIN_PASSWORD) must be set in process.env when SEED_PROFILE=prod (no .env or dev fallback)`
      );
    }
    if (FORBIDDEN_PROD_DEV_PASSWORDS.has(envAdminPassword)) {
      throw new ConfigError(
        `SEED_PROFILE=prod rejects default dev admin password; provide a real production password via process.env`
      );
    }
  }

  if (layers.has("hoat-dong") && !layers.has("trung-bay")) {
    throw new ConfigError(`Layer "hoat-dong" requires "trung-bay" in SEED_LAYERS`);
  }

  const resolvedAdminEmail =
    profile === "prod"
      ? envAdminEmail
      : envAdminEmail || dotEnv.ADMIN_BOOTSTRAP_EMAIL || "admin@nexusmart.local";
  const resolvedAdminPassword =
    profile === "prod"
      ? envAdminPassword
      : envAdminPassword || dotEnv.ADMIN_BOOTSTRAP_PASSWORD || "AdminDevPassword123!";

  return {
    profile,
    layers,
    passwordsFile: trimmedPasswordsFile,
    adminEmail: resolvedAdminEmail,
    adminPassword: resolvedAdminPassword,
  };
}

// Dev-only demo credentials (not real secrets; documented in tools/seed/README.md).
const SELLER_DEMO_PASSWORD = envStr("SEED_SELLER_PASSWORD", "SellerDemo123!");
const BUYER_DEMO_PASSWORD = envStr("SEED_BUYER_PASSWORD", "BuyerDemo123!");
const DEMO_BUYER_EMAIL = envStr("SEED_BUYER_EMAIL", "buyer@nexusmart.local");
const DEMO_BUYER_PHONE = envStr("SEED_BUYER_PHONE", "");

const SELLER_ACCOUNT_BY_SHOP_ID = {
  "shop-bach-dang": {
    email: envStr("SEED_SELLER_EMAIL", "seller@nexusmart.local"),
    phone: "0901234511",
    fullName: "Quản lý Xưởng Dệt Bạch Đằng",
  },
  "shop-sai-gon": {
    email: envStr("SEED_SELLER_SAIGON_EMAIL", "seller-saigon@nexusmart.local"),
    phone: "0901234512",
    fullName: "Quản lý Kho Basic Sài Gòn",
  },
  "shop-da-nang": {
    email: envStr("SEED_SELLER_DANANG_EMAIL", "seller-danang@nexusmart.local"),
    phone: "0901234513",
    fullName: "Quản lý Sợi Tự Nhiên Đà Nẵng",
  },
  "shop-ha-noi": {
    email: envStr("SEED_SELLER_HANOI_EMAIL", "seller-hanoi@nexusmart.local"),
    phone: "0901234514",
    fullName: "Quản lý Dệt Kim Hà Nội",
  },
};

export function resolveShowcaseSellerEmail(staticShop, profile = "dev") {
  if (profile === "prod") {
    const local = String(staticShop?.slug || staticShop?.id || "").trim().toLowerCase();
    if (!local) {
      throw new Error(`Missing slug for static shop ${staticShop?.id ?? ""}`);
    }
    return `${local}@${DEMO_SHOP_EMAIL_DOMAIN}`;
  }
  const account = SELLER_ACCOUNT_BY_SHOP_ID[staticShop?.id];
  if (!account) {
    throw new Error(`No seller demo account mapping for static shop ${staticShop?.id ?? ""}`);
  }
  return account.email;
}

/**
 * Prod password store backed by SEED_PASSWORDS_FILE (JSON { "<email>": "<password>" }).
 * Generates 24-char random passwords using crypto.randomBytes and writes atomically via .tmp (mode 0600) + renameSync.
 * Never logs passwords.
 */
export function createProdPasswordStore(
  filePath,
  fsOps = { existsSync, readFileSync, writeFileSync, chmodSync, renameSync, unlinkSync }
) {
  const trimmed = String(filePath ?? "").trim();
  if (!trimmed) {
    throw new ConfigError("SEED_PASSWORDS_FILE is required when SEED_PROFILE=prod");
  }
  const absPath = resolve(trimmed);
  let store = {};

  const persist = () => {
    const tmpPath = `${absPath}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
    try {
      fsOps.writeFileSync(tmpPath, `${JSON.stringify(store, null, 2)}\n`, { mode: 0o600 });
      fsOps.chmodSync(tmpPath, 0o600);
      fsOps.renameSync(tmpPath, absPath);
      fsOps.chmodSync(absPath, 0o600);
    } catch (err) {
      try {
        if (fsOps.existsSync(tmpPath)) fsOps.unlinkSync(tmpPath);
      } catch {
        // Ignore cleanup failure and rethrow original write/rename error.
      }
      throw err;
    }
  };

  if (fsOps.existsSync(absPath)) {
    const raw = fsOps.readFileSync(absPath, "utf8").trim();
    const parsed = raw ? JSON.parse(raw) : {};
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error(`Invalid JSON object in SEED_PASSWORDS_FILE: ${absPath}`);
    }
    for (const [acct, pw] of Object.entries(parsed)) {
      if (typeof pw === "string" && FORBIDDEN_PROD_DEV_PASSWORDS.has(pw)) {
        throw new ConfigError(
          `SEED_PASSWORDS_FILE contains a forbidden default dev password for "${acct}"`
        );
      }
    }
    store = parsed;
    fsOps.chmodSync(absPath, 0o600);
  } else {
    persist();
  }

  return {
    filePath: absPath,
    getPassword(email) {
      const key = String(email || "").trim().toLowerCase();
      if (!key) throw new Error("Email is required to resolve prod password");
      if (typeof store[key] === "string" && store[key].length >= 8) {
        if (FORBIDDEN_PROD_DEV_PASSWORDS.has(store[key])) {
          throw new ConfigError(
            `SEED_PASSWORDS_FILE contains a forbidden default dev password for "${key}"`
          );
        }
        return store[key];
      }
      const generated = crypto.randomBytes(18).toString("base64url");
      store[key] = generated;
      persist();
      return generated;
    },
  };
}

const CATALOG_SELLER = {
  email: envStr("SEED_SELLER_CATALOG_EMAIL", "seller-catalog@nexusmart.local"),
  phone: envStr("SEED_SELLER_CATALOG_PHONE", "0901234515"),
  fullName: "Phạm Minh Tuấn",
  password: SELLER_DEMO_PASSWORD,
};

export const CATALOG_SHOP_SPEC = {
  name: "Kho Đại Lý NexusMart",
  slug: "kho-dai-ly-nexusmart",
  city: "Thành phố Hồ Chí Minh",
  warehouseAddress: "Số 88 Đường Nguyễn Hữu Cảnh, Phường Thạnh Mỹ Tây, Thành phố Hồ Chí Minh",
  description:
    "Cửa hàng tổng đại lý đa ngành hàng tại Thành phố Hồ Chí Minh, cung cấp danh mục sản phẩm phong phú từ thời trang, gia dụng đến phụ kiện đời sống trên nền tảng NexusMart.",
};

const SHOWCASE_SITE_TEMPLATES = {
  "shop-bach-dang": "craft-atelier",
  "shop-sai-gon": "sport-active",
  "shop-da-nang": "minimal-fashion",
  "shop-ha-noi": "luxury-maison",
};

// Maps web/src/data/products.ts subCategory slugs to product attribute predicates
// so the 18 legacy apparel showcase products are assigned to leaf categories.
const SUBCATEGORY_PRODUCT_MATCHERS = {
  "cotton-compact": (p) => p.material === "cotton-compact",
  "the-thao-dryfit": (p) => p.material === "polyester-dryfit",
  "oversize-260gsm": (p) => p.fitType === "oversize",
  "polo-pique": (p) => p.material === "pique-cotton",
  "polo-det-kim": (p) => p.material === "viscose-knit",
  "short-daily": (p) => p.material === "cotton-twill",
  "short-chay-bo": (p) => Array.isArray(p.sport) && p.sport.includes("chay-bo"),
  "short-linen": (p) => p.material === "linen-cotton",
  "jogger-terry": (p) => p.material === "french-terry",
  "jogger-tech": (p) => p.material === "nylon-tech",
  "boxer-modal": (p) => p.material === "modal",
  "brief-tre": (p) => p.material === "bamboo",
  "tat-co-trung": (p) => Array.isArray(p.occasion) && p.occasion.includes("cong-so"),
  "tat-the-thao": (p) =>
    p.material !== "nylon-ripstop" && Array.isArray(p.sport) && p.sport.includes("chay-bo"),
  "ao-khoac-gio": (p) => p.material === "nylon-ripstop",
};

const SHOP_DISCOUNT_PROGRAM_SPECS = [
  {
    shopStaticId: "shop-bach-dang",
    productStaticId: "prod-at-xamda",
    name: "Ưu đãi Xưởng Bạch Đằng — Cotton Compact Xám Đá",
    mode: "percent",
    discountPercent: 12,
    perUserLimit: 2,
    maxSkus: 2,
  },
  {
    shopStaticId: "shop-sai-gon",
    productStaticId: "prod-short-run",
    name: "Giảm giá Kho Basic Sài Gòn — Short Chạy Bộ",
    mode: "price",
    priceRatio: 0.85,
    perUserLimit: 2,
    maxSkus: 2,
  },
  {
    shopStaticId: "shop-da-nang",
    productStaticId: "prod-short-linen",
    name: "Tuần lễ Sợi Tự Nhiên — Short Linen Đà Nẵng",
    mode: "percent",
    discountPercent: 10,
    perUserLimit: 2,
    maxSkus: 2,
  },
  {
    shopStaticId: "shop-ha-noi",
    productStaticId: "prod-tat-cothap",
    name: "Ưu đãi Dệt Kim Hà Nội — Tất Thể Thao Cổ Thấp",
    mode: "price",
    priceRatio: 0.88,
    perUserLimit: 3,
    maxSkus: 2,
  },
];

const UPCOMING_CATEGORY_FEE_SPECS = [
  {
    categorySlug: "ao-thun",
    commission_rate_bps: 520,
    note: "[seed:cat-fee:ao-thun:v1] Điều chỉnh hoa hồng Áo thun dự kiến (5,2%)",
  },
  {
    categorySlug: "ao-polo",
    commission_rate_bps: 580,
    note: "[seed:cat-fee:ao-polo:v1] Điều chỉnh hoa hồng Áo polo dự kiến (5,8%)",
  },
  {
    categorySlug: "tat-phu-kien",
    commission_rate_bps: 550,
    note: "[seed:cat-fee:tat-phu-kien:v1] Điều chỉnh hoa hồng Tất & phụ kiện dự kiến (5,5%)",
  },
];

const UPCOMING_PAYMENT_FEE_SPECS = [
  {
    payment_method: "VIETQR",
    fee_bps: 150,
    note: "[seed:pay-fee:vietqr:v1] Biểu phí thanh toán VietQR dự kiến (1,5%)",
  },
  {
    payment_method: "COD",
    fee_bps: 100,
    note: "[seed:pay-fee:cod:v1] Biểu phí thu hộ COD dự kiến (1,0%)",
  },
];

const DEMO_ORDER_SPECS = [
  {
    key: "preparing",
    idempotencyKey: "seed:demo-order:preparing:v1",
    shopStaticId: "shop-bach-dang",
    productStaticId: "prod-at-xamda",
    preferredSkuCode: "BD-AT02-XAMDA-L",
    quantity: 1,
    paymentMethod: "VIETQR",
    targetStatus: "PREPARING",
  },
  {
    key: "shipping",
    idempotencyKey: "seed:demo-order:shipping:v1",
    shopStaticId: "shop-ha-noi",
    productStaticId: "prod-tat-cothap",
    preferredSkuCode: "HN-TT17-COMBO-5MAU-L",
    quantity: 1,
    paymentMethod: "COD",
    targetStatus: "SHIPPING",
  },
  {
    key: "completed",
    idempotencyKey: "seed:demo-order:completed:v1",
    shopStaticId: "shop-sai-gon",
    productStaticId: "prod-short-run",
    preferredSkuCode: "SG-SR10-XAMDAM-L",
    quantity: 1,
    paymentMethod: "VIETQR",
    targetStatus: "COMPLETED",
  },
  {
    key: "cancelled",
    idempotencyKey: "seed:demo-order:cancelled:v1",
    shopStaticId: "shop-sai-gon",
    productStaticId: "prod-aokhoac-gio",
    preferredSkuCode: "SG-AK18-XAMTRO-L",
    quantity: 1,
    paymentMethod: "COD",
    targetStatus: "CANCELLED",
    cancelReason: "Thay đổi địa chỉ nhận hàng sang Hà Nội.",
  },
  {
    key: "return_requested",
    idempotencyKey: "seed:demo-order:return-requested:v1",
    shopStaticId: "shop-da-nang",
    productStaticId: "prod-dolot-brief",
    preferredSkuCode: "DN-DL15-COMBO-3MAU-L",
    quantity: 1,
    paymentMethod: "VIETQR",
    targetStatus: "RETURN_REQUESTED",
    returnReason: "Cần đổi size từ M sang L vì hơi kích vai.",
    returnEvidenceUrls: [`${WEB_BASE_URL}/products/do-lot-brief-tre.png`],
  },
  {
    key: "returned",
    idempotencyKey: "seed:demo-order:returned:v1",
    shopStaticId: "shop-ha-noi",
    productStaticId: "prod-jogger-tech",
    preferredSkuCode: "HN-JK13-DEN-L",
    quantity: 1,
    paymentMethod: "VIETQR",
    targetStatus: "RETURNED",
    returnReason: "Sản phẩm bị lỗi đường may bo gấu, yêu cầu hoàn tiền.",
    returnEvidenceUrls: [`${WEB_BASE_URL}/products/quan-jogger-tech-den.png`],
    sellerReturnNote: "Cửa hàng xác nhận hoàn tiền ngay cho khách hàng.",
  },
];

const stats = {
  sellers: { created: 0, existing: 0 },
  shops: { created: 0, existing: 0 },
  buyer: { created: 0, existing: 0 },
  buyerPhoneVerified: { created: 0, existing: 0 },
  addresses: { created: 0, existing: 0 },
  coins: { created: 0, existing: 0 },
  categories: { created: 0, existing: 0, updated: 0 },
  childCategories: { created: 0, existing: 0, updated: 0 },
  bannedKeywords: { created: 0, existing: 0 },
  products: { created: 0, existing: 0, updated: 0 },
  vouchers: { created: 0, existing: 0 },
  flashSales: { created: 0, existing: 0 },
  flashSaleItems: { created: 0, existing: 0 },
  shopDiscountPrograms: { created: 0, existing: 0 },
  categoryFeeSchedules: { created: 0, existing: 0 },
  paymentFeeSchedules: { created: 0, existing: 0 },
  demoOrders: { created: 0, existing: 0, mismatched: 0 },
  activityBuyers: { created: 0, existing: 0 },
  activityOrders: { created: 0, existing: 0, mismatched: 0 },
  reviews: { created: 0, existing: 0 },
  moderationProducts: { created: 0, existing: 0 },
  collections: { created: 0, existing: 0, updated: 0 },
  sites: { created: 0, existing: 0 },
  customDomains: { created: 0, existing: 0 },
  chatThreads: { created: 0, existing: 0 },
};

const VN_HM_FORMATTER = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "Asia/Ho_Chi_Minh",
});

const VN_DAY_MONTH_FORMATTER = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "2-digit",
  timeZone: "Asia/Ho_Chi_Minh",
});

const VN_DATE_KEY_FORMATTER = new Intl.DateTimeFormat("en-CA", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  timeZone: "Asia/Ho_Chi_Minh",
});

function formatHmVn(ms) {
  return VN_HM_FORMATTER.format(new Date(ms));
}

export function formatFlashSaleWindowName(startsMs, endsMs) {
  const startDate = new Date(startsMs);
  const endDate = new Date(endsMs);
  const startHm = formatHmVn(startsMs);
  const endHm = formatHmVn(endsMs);
  if (VN_DATE_KEY_FORMATTER.format(startDate) === VN_DATE_KEY_FORMATTER.format(endDate)) {
    return `Flash Sale ${startHm}–${endHm}`;
  }
  const startDm = VN_DAY_MONTH_FORMATTER.format(startDate);
  const endDm = VN_DAY_MONTH_FORMATTER.format(endDate);
  return `Flash Sale ${startHm} ${startDm}–${endHm} ${endDm}`;
}

function estimateWeightGrams(product) {
  const gsm = Number.isFinite(product.gsm) ? product.gsm : 200;
  switch (product.categorySlug) {
    case "ao-thun":
      return Math.max(150, Math.round(gsm * 1.1));
    case "ao-polo":
      return Math.max(220, Math.round(gsm * 1.3));
    case "ao-khoac":
      return 240;
    case "quan-short":
      return Math.max(180, Math.round(gsm * 1.35));
    case "quan-jogger":
      return Math.max(360, Math.round(gsm * 1.65));
    case "do-lot":
      return 220;
    case "tat-phu-kien":
      return product.id.includes("aokhoac") ? 240 : 180;
    default:
      return 250;
  }
}

/**
 * Resolve an apparel showcase product in web/src/data/products.ts to its leaf subcategory slug
 * using CATEGORIES + SUBCATEGORY_PRODUCT_MATCHERS (also accepts direct leaf slugs).
 */
export function resolveLegacyProductCategorySlug(product, categories, categoryBySlug = null) {
  const rawSlug = String(product?.categorySlug ?? "").trim();
  for (const c of categories || []) {
    const subs = Array.isArray(c?.subCategories) ? c.subCategories : [];
    if (subs.some((sub) => sub.slug === rawSlug)) {
      return rawSlug;
    }
  }
  if (product?.material === "nylon-ripstop") {
    return "ao-khoac-gio";
  }
  const cat = (categories || []).find((c) => c.slug === rawSlug);
  const subs = Array.isArray(cat?.subCategories) ? cat.subCategories : [];
  for (const sub of subs) {
    const matcher = SUBCATEGORY_PRODUCT_MATCHERS[sub.slug];
    if (matcher && matcher(product)) {
      return sub.slug;
    }
  }
  if (subs.length > 0) {
    return subs[0].slug;
  }
  if (categoryBySlug && rawSlug && categoryBySlug.has(rawSlug)) {
    return rawSlug;
  }
  throw new Error(
    `Cannot resolve leaf category for legacy product "${product?.id ?? ""}" (categorySlug=${rawSlug})`
  );
}

/**
 * Collect every unique `img:<key>` referenced in image, onModelImage, gallery[], or colors[].image
 * across a list of apparel products.
 */
export function collectApparelProductImageKeys(products) {
  const fields = [];
  for (const prod of products || []) {
    fields.push(
      prod?.image,
      prod?.onModelImage,
      ...(Array.isArray(prod?.gallery) ? prod.gallery : []),
      ...(Array.isArray(prod?.colors) ? prod.colors.map((c) => c?.image) : [])
    );
  }
  return collectImageTokens(fields);
}

/**
 * Pre-flight check every `img:<key>` used by an apparel shop's products against manifest and cache.
 * Reuses `findMissingImageKeys` from lib/media.mjs (dev allows PNG fallback; prod is strict).
 */
export function preflightApparelShopImages(
  shopProducts,
  imagesManifest,
  imageDir,
  { profile } = {}
) {
  const imageKeys = collectApparelProductImageKeys(shopProducts);
  const allowFallback = profile === "dev";
  const check = findMissingImageKeys(imageKeys, imagesManifest, imageDir, { allowFallback });
  return { imageKeys, ...check };
}

/**
 * Single shared guard for every step that depends on a seeded apparel shop.
 * If the shop was aborted due to missing images (`skippedShopIds.has(staticShopId)`
 * or `skipMissingShops`), logs a `[skip]` line and returns `null` so dependent
 * steps skip cleanly while other shops finish. Otherwise throws `missingErrorMessage`
 * when supplied, or returns `null` for optional steps.
 */
export function resolveSeededApparelSeller(
  sellerByStaticShopId,
  staticShopId,
  {
    stepLabel = "step",
    skippedShopIds = null,
    skipMissingShops = false,
    missingErrorMessage = "",
    logger = console.warn,
  } = {}
) {
  const sellerEntry = sellerByStaticShopId?.get?.(staticShopId) || null;
  if (sellerEntry) return sellerEntry;

  const isSkipped =
    Boolean(skipMissingShops) ||
    Boolean(
      skippedShopIds &&
        typeof skippedShopIds.has === "function" &&
        skippedShopIds.has(staticShopId)
    );
  if (isSkipped) {
    logger(
      `  [skip] Skipping ${stepLabel} for aborted apparel shop "${staticShopId}" (missing images)`
    );
    return null;
  }
  if (missingErrorMessage) {
    throw new Error(missingErrorMessage);
  }
  return null;
}

/**
 * Seed apparel showcase products for the 4 fashion shops, resolving `img:<key>` tokens via
 * lib/media.mjs + lib/verticals.mjs while keeping legacy `/products/...` and `/models/...` intact.
 */
export async function seedLegacyApparelProducts({
  products = [],
  categories = [],
  categoryBySlug,
  sellerByStaticShopId,
  adminToken,
  imagesManifest = {},
  imageDir = SEED_IMAGE_DIR,
  profile,
  uploadImageFn = uploadImage,
  listAllSellerProductsFn = listAllSellerProducts,
  apiFn = apiRequest,
}) {
  const allowFallback = profile === "dev";
  const productsByShopId = new Map();
  for (const prod of products || []) {
    const list = productsByShopId.get(prod.shopId) || [];
    list.push(prod);
    productsByShopId.set(prod.shopId, list);
  }

  const productByStaticId = new Map();
  const productStats = { created: 0, existing: 0, updated: 0 };
  const fallbackImageKeys = new Set();
  const failedShops = [];
  let imagesUploaded = 0;

  for (const [staticShopId, sellerEntry] of sellerByStaticShopId.entries()) {
    const shopProds = productsByShopId.get(staticShopId) || [];
    const shopSlug = sellerEntry?.staticShop?.slug || sellerEntry?.backendShop?.slug || staticShopId;

    // 1. Pre-flight check ALL `img:<key>` tokens BEFORE any write or upload for this shop.
    const { imageKeys, missing, missingInManifest, missingFiles, fallbackKeys } =
      preflightApparelShopImages(shopProds, imagesManifest, imageDir, { profile });
    if (missing.length > 0) {
      console.error(
        `  [abort] Skipping apparel shop "${shopSlug}": ${missing.length} image key(s) missing:` +
          (missingInManifest.length > 0 ? ` manifest=[${missingInManifest.join(", ")}]` : "") +
          (missingFiles.length > 0 ? ` cache=[${missingFiles.join(", ")}]` : "")
      );
      failedShops.push({
        slug: shopSlug,
        shopId: staticShopId,
        missingKeys: missing,
        missingInManifest,
        missingFiles,
      });
      continue;
    }

    // 2. Upload any `img:<key>` assets sequentially using this shop's seller token.
    for (const k of fallbackKeys) fallbackImageKeys.add(k);
    const urlByKey = new Map();
    for (const key of imageKeys) {
      const url = await uploadImageFn(apiFn, sellerEntry.token, key, imageDir, {
        allowFallback,
        manifest: imagesManifest,
        onFallback: (k) => fallbackImageKeys.add(k),
      });
      urlByKey.set(key, url);
      imagesUploaded += 1;
    }

    // 3. Seed/reuse products for this shop.
    const shopExisting = await listAllSellerProductsFn(sellerEntry.token, apiFn);
    const existingBySlug = new Map();
    const existingByName = new Map();
    for (const p of shopExisting) {
      if (p?.slug) existingBySlug.set(String(p.slug).trim().toLowerCase(), p);
      existingByName.set(normalizeText(p.name), p);
    }

    for (const prod of shopProds) {
      const leafSlug = resolveLegacyProductCategorySlug(prod, categories, categoryBySlug);
      const category = categoryBySlug.get(leafSlug);
      if (!category) {
        throw new Error(
          `Missing leaf category "${leafSlug}" mapping for product ${prod.id}`
        );
      }

      const desiredSlug = String(prod.slug || "").trim().toLowerCase();
      let backendProd =
        (desiredSlug ? existingBySlug.get(desiredSlug) : null) ||
        existingByName.get(normalizeText(prod.name)) ||
        null;

      if (backendProd) {
        const updates = {};
        if (typeof backendProd.slug === "string" && backendProd.slug !== prod.slug) {
          updates.slug = prod.slug;
        }
        if (backendProd.category_id && backendProd.category_id !== category.id) {
          updates.category_id = category.id;
        }
        if (Object.keys(updates).length > 0) {
          const updRes = await apiFn("PUT", `/api/v1/seller/products/${backendProd.id}`, {
            token: sellerEntry.token,
            body: updates,
          });
          backendProd = updRes.data.product;
          productStats.updated += 1;
        }
        productStats.existing += 1;
      } else {
        const colorByCode = new Map((prod.colors || []).map((c) => [c.code, c]));
        const weightGrams = estimateWeightGrams(prod);
        const resolvedGallery = replaceImageTokens(prod.gallery || [], urlByKey);
        const resolvedPrimaryImage = replaceImageTokens(prod.image || "", urlByKey);
        const skuInputs = (prod.skus || []).map((sku) => {
          const color = colorByCode.get(sku.colorCode);
          const colorName = color?.name || sku.colorCode;
          const rawSkuImg = color?.image || prod.image || "";
          const resolvedSkuImg = replaceImageTokens(rawSkuImg, urlByKey) || resolvedPrimaryImage;
          return {
            sku_code: sku.skuCode,
            name: `${colorName} / ${sku.size}`,
            attributes: {
              color: colorName,
              color_code: sku.colorCode,
              size: sku.size,
            },
            price_vnd: sku.price,
            stock: sku.stock,
            weight_grams: weightGrams,
            image_url: resolvedSkuImg,
          };
        });

        const createRes = await apiFn("POST", "/api/v1/seller/products", {
          token: sellerEntry.token,
          body: {
            category_id: category.id,
            name: prod.name,
            slug: prod.slug,
            description: prod.description,
            images: resolvedGallery,
            skus: skuInputs,
          },
        });
        backendProd = createRes.data.product;
        productStats.created += 1;
      }

      if (backendProd.status !== "APPROVED" && backendProd.status !== "OUT_OF_STOCK") {
        const reviewRes = await apiFn("POST", `/api/v1/admin/products/${backendProd.id}/review`, {
          token: adminToken,
          body: {
            decision: "APPROVE",
            reason: "Seed demo catalog approval",
          },
        });
        backendProd = reviewRes.data.product;
      }

      productByStaticId.set(prod.id, backendProd);
      if (sellerEntry.skuByCode instanceof Map) {
        for (const sku of backendProd?.skus || []) {
          if (sku?.sku_code) {
            sellerEntry.skuByCode.set(String(sku.sku_code).trim().toUpperCase(), sku);
          }
        }
      }
    }
  }

  const fallbackImages = [...fallbackImageKeys].sort();
  return {
    productByStaticId,
    products: productStats,
    imagesUploaded,
    fallbackImages,
    fallbackImageCount: fallbackImages.length,
    failedShops,
  };
}

function getSkuAvailableStock(sku) {
  if (!sku) return 0;
  if (Number.isInteger(sku.available_stock)) {
    return Math.max(0, sku.available_stock);
  }
  const stock = Number.isFinite(sku.stock) ? Math.trunc(sku.stock) : 0;
  const reserved = Number.isFinite(sku.reserved_stock) ? Math.trunc(sku.reserved_stock) : 0;
  return Math.max(0, stock - reserved);
}

/**
 * PRM-D1: Pick the active SKU with highest available_stock and clamp total_slots <= available_stock,
 * per_user_limit <= total_slots, and flash_price_vnd < min_price_30d_vnd.
 */
export function selectFlashSaleSku(product) {
  const skus = Array.isArray(product?.skus) ? product.skus : [];
  let best = null;
  let bestAvail = 0;
  for (const sku of skus) {
    if (sku.is_active === false) continue;
    const avail = getSkuAvailableStock(sku);
    if (avail > bestAvail) {
      best = sku;
      bestAvail = avail;
    }
  }
  if (!best || bestAvail <= 0) return null;
  return { sku: best, availableStock: bestAvail };
}

export function computeFlashSaleRegistration(product, item) {
  const selected = selectFlashSaleSku(product);
  if (!selected) return null;
  const { sku, availableStock } = selected;

  const requestedQuota = Math.max(1, Math.trunc(Number(item.totalQuota) || 1));
  const totalSlots = Math.min(requestedQuota, availableStock);
  const requestedLimit = Math.max(1, Math.trunc(Number(item.limitPerBuyer) || 1));
  const perUserLimit = Math.min(requestedLimit, totalSlots);

  const regularPrice = Math.trunc(Number(sku.price_vnd) || 0);
  const min30dRaw = Math.trunc(Number(sku.min_price_30d_vnd) || 0);
  const minPrice30d = min30dRaw > 0 && min30dRaw < regularPrice ? min30dRaw : regularPrice;
  if (minPrice30d <= 1) return null;

  let flashPriceVnd = Math.trunc(Number(item.flashPrice) || 0);
  if (flashPriceVnd <= 0 || flashPriceVnd >= minPrice30d) {
    const rounded = Math.floor((minPrice30d * 85) / 100 / 1000) * 1000;
    flashPriceVnd = rounded > 0 && rounded < minPrice30d ? rounded : minPrice30d - 1;
  }

  return {
    sku,
    availableStock,
    flash_price_vnd: flashPriceVnd,
    total_slots: totalSlots,
    per_user_limit: perUserLimit,
  };
}

/**
 * Flatten a categories.json tree ({ roots: [CategoryNode] }) in pre-order (parents before children).
 * Missing commission_rate_bps inherits from the nearest ancestor; root must specify 0..10000 int.
 */
export function buildCategorySeedPlanFromTree(tree) {
  if (!tree || !Array.isArray(tree.roots) || tree.roots.length === 0) {
    throw new Error("Invalid categories.json: expected non-empty { roots: [...] }");
  }

  const nodes = [];
  const leafSlugs = new Set();
  const seenSlugs = new Set();

  const walk = (list, parentSlug, depth, inheritedBps) => {
    for (let i = 0; i < list.length; i += 1) {
      const item = list[i];
      const slug = String(item?.slug ?? "").trim().toLowerCase();
      const name = String(item?.name ?? "").trim();
      if (!slug || !name) {
        throw new Error(`Invalid category node (missing slug or name): ${JSON.stringify(item)}`);
      }
      if (seenSlugs.has(slug)) {
        throw new Error(`Duplicate category slug "${slug}" in categories.json`);
      }
      seenSlugs.add(slug);

      let bps;
      if (item.commission_rate_bps !== undefined && item.commission_rate_bps !== null) {
        if (
          !Number.isInteger(item.commission_rate_bps) ||
          item.commission_rate_bps < 0 ||
          item.commission_rate_bps > 10000
        ) {
          throw new Error(
            `Invalid commission_rate_bps for category "${slug}": ${JSON.stringify(item.commission_rate_bps)}`
          );
        }
        bps = item.commission_rate_bps;
      } else if (inheritedBps !== undefined) {
        bps = inheritedBps;
      } else {
        throw new Error(`Root category "${slug}" must define integer commission_rate_bps (0..10000)`);
      }

      const children = Array.isArray(item.children) ? item.children : [];
      const isLeaf = children.length === 0;
      if (isLeaf) leafSlugs.add(slug);

      nodes.push({
        slug,
        name,
        parentSlug,
        depth,
        commission_rate_bps: bps,
        sort_order: i + 1,
        isLeaf,
      });

      if (children.length > 0) {
        walk(children, slug, depth + 1, bps);
      }
    }
  };

  walk(tree.roots, "", 0, undefined);
  return { nodes, leafSlugs };
}

/**
 * Builds a minimal PUT /api/v1/admin/categories/{id} patch containing ONLY changed fields.
 * Gateway sets has_parent_id / has_commission_rate_bps / has_sort_order only when present
 * in JSON; omitting unchanged fields preserves existing parent_id, name, slug, and sort_order.
 */
export function buildCategoryUpdatePatch(existing, desired) {
  const patch = {};
  const existingParentId = existing.parent_id ?? "";
  if (desired.parent_id !== undefined && existingParentId !== desired.parent_id) {
    patch.parent_id = desired.parent_id;
  }
  if (
    desired.commission_rate_bps !== undefined &&
    existing.commission_rate_bps !== desired.commission_rate_bps
  ) {
    patch.commission_rate_bps = desired.commission_rate_bps;
  }
  if (desired.sort_order !== undefined && existing.sort_order !== desired.sort_order) {
    patch.sort_order = desired.sort_order;
  }
  return Object.keys(patch).length > 0 ? patch : null;
}

function compute429WaitMs(retryAfterHeader, retryIndex) {
  const raw = String(retryAfterHeader ?? "").trim();
  if (raw) {
    const asNumber = Number(raw);
    if (Number.isFinite(asNumber) && asNumber > 0) {
      return Math.ceil(asNumber * 1000);
    }
    const asDate = Date.parse(raw);
    if (Number.isFinite(asDate)) {
      return Math.max(1000, asDate - Date.now());
    }
  }
  const backoffSec = Math.min(60, 5 * 2 ** retryIndex);
  return backoffSec * 1000;
}

const defaultSessionsByToken = new Map();
const inFlightRefreshBySession = new WeakMap();

export function registerSession(session, sessionStore = defaultSessionsByToken) {
  if (session && typeof session === "object" && typeof session.token === "string" && session.token) {
    sessionStore.set(session.token, session);
  }
  return session;
}

function isExpiredOrInvalidToken401(status, data) {
  if (status !== 401) return false;
  const code = String(data?.error?.code || "").trim().toUpperCase();
  const message = String(data?.error?.message || data?.raw || "").trim().toLowerCase();
  if (code === "UNAUTHENTICATED") {
    return (
      !message ||
      message.includes("expired") ||
      message.includes("invalid") ||
      message.includes("revoked") ||
      message.includes("token") ||
      message.includes("unauthenticated")
    );
  }
  return (
    message.includes("invalid or expired access token") ||
    message.includes("token expired") ||
    message.includes("expired access token")
  );
}

async function refreshSessionTokens(
  session,
  failedToken,
  {
    fetchFn = fetch,
    sleepFn = sleep,
    baseUrl = GATEWAY_URL,
    maxRetries = 6,
    sessionStore = defaultSessionsByToken,
  } = {}
) {
  const existingPromise = inFlightRefreshBySession.get(session);
  if (existingPromise) {
    return existingPromise;
  }
  if (session.token && failedToken && session.token !== failedToken) {
    return session.token;
  }

  const runRefresh = (async () => {
    let refreshed = null;
    if (session.refreshToken) {
      try {
        const res = await apiRequest("POST", "/api/v1/auth/refresh", {
          body: { refresh_token: session.refreshToken },
          fetchFn,
          sleepFn,
          baseUrl,
          maxRetries,
          sessionStore,
        });
        if (res.data?.access_token) {
          refreshed = {
            token: res.data.access_token,
            refreshToken: res.data.refresh_token || session.refreshToken,
          };
        }
      } catch {
        // Refresh failed (expired/revoked refresh token); fall back to re-login if credentials exist.
      }
    }

    if (!refreshed && session.email && session.password) {
      const loginRes = await apiRequest("POST", "/api/v1/auth/login", {
        body: { email: session.email, password: session.password },
        fetchFn,
        sleepFn,
        baseUrl,
        maxRetries,
        sessionStore,
      });
      if (loginRes.data?.access_token) {
        refreshed = {
          token: loginRes.data.access_token,
          refreshToken: loginRes.data.refresh_token || "",
          user: loginRes.data.user,
        };
      }
    }

    if (!refreshed?.token) {
      throw new Error("Session refresh failed");
    }

    session.token = refreshed.token;
    session.refreshToken = refreshed.refreshToken;
    if (refreshed.user) session.user = refreshed.user;
    registerSession(session, sessionStore);
    return session.token;
  })();

  inFlightRefreshBySession.set(session, runRefresh);
  try {
    return await runRefresh;
  } finally {
    if (inFlightRefreshBySession.get(session) === runRefresh) {
      inFlightRefreshBySession.delete(session);
    }
  }
}

export async function apiRequest(
  method,
  path,
  {
    token,
    session,
    body,
    rawBody,
    headers: extraHeaders = {},
    buildHeaders,
    allowStatuses = [],
    fetchFn = fetch,
    sleepFn = sleep,
    baseUrl = GATEWAY_URL,
    maxRetries = 6,
    sessionStore = defaultSessionsByToken,
  } = {}
) {
  const url = `${baseUrl}${path}`;
  const resolvedSession =
    session && typeof session === "object"
      ? session
      : token && typeof token === "object"
        ? token
        : typeof token === "string" && token
          ? sessionStore.get(token) || null
          : null;

  let retries429 = 0;
  let didRefresh = false;

  while (true) {
    const resolvedHeaders =
      typeof buildHeaders === "function"
        ? buildHeaders(retries429)
        : typeof extraHeaders === "function"
          ? extraHeaders(retries429)
          : extraHeaders;
    const headers = { Accept: "application/json", ...resolvedHeaders };
    const authToken = resolvedSession
      ? resolvedSession.token
      : typeof token === "string"
        ? token
        : "";
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    const serialized =
      rawBody !== undefined ? rawBody : body !== undefined ? JSON.stringify(body) : undefined;
    if (serialized !== undefined && !headers["Content-Type"] && !headers["content-type"]) {
      headers["Content-Type"] = "application/json";
    }

    const res = await fetchFn(url, {
      method,
      headers,
      body: serialized,
    });

    if (res.status === 429 && retries429 < maxRetries) {
      const waitMs = compute429WaitMs(res.headers.get("retry-after"), retries429);
      console.log(
        `  [429] Rate limited on ${method} ${path} (attempt ${retries429 + 1}/${maxRetries}); waiting ${waitMs}ms...`
      );
      retries429 += 1;
      await sleepFn(waitMs);
      continue;
    }

    const text = await res.text();
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = { raw: text };
      }
    }

    if (res.ok || allowStatuses.includes(res.status)) {
      return { status: res.status, ok: res.ok, data };
    }

    if (!didRefresh && resolvedSession && isExpiredOrInvalidToken401(res.status, data)) {
      didRefresh = true;
      let refreshedOk = false;
      try {
        await refreshSessionTokens(resolvedSession, authToken, {
          fetchFn,
          sleepFn,
          baseUrl,
          maxRetries,
          sessionStore,
        });
        refreshedOk = true;
      } catch {
        // Unable to refresh or re-login; fall through and throw the original 401 error below.
      }
      if (refreshedOk) {
        continue;
      }
    }

    const errMsg = data?.error
      ? `${data.error.code || res.status}: ${data.error.message || text}`
      : text || res.statusText;
    throw new Error(`${method} ${path} failed (HTTP ${res.status}): ${errMsg}`);
  }
}

function extractOtp(...parts) {
  const combined = parts.filter(Boolean).join("\n");
  const contextual = combined.match(
    /(?:otp|code|verification|mã|xác\s*thực)[^0-9]{0,24}(\d{6})\b/i
  );
  if (contextual) return contextual[1];
  const generic = combined.match(/\b(\d{6})\b/);
  return generic ? generic[1] : "";
}

export async function listMailpitForEmail(
  email,
  { mailpitUrl = MAILPIT_URL, fetchFn = fetch } = {}
) {
  const target = email.trim().toLowerCase();
  const base = String(mailpitUrl || MAILPIT_URL).replace(/\/+$/, "");
  const res = await fetchFn(`${base}/api/v1/messages?limit=50`);
  if (!res.ok) throw new Error(`Mailpit list returned HTTP ${res.status}`);
  const messages = (await res.json())?.messages;
  return (Array.isArray(messages) ? messages : []).filter((m) =>
    (Array.isArray(m.To) ? m.To : []).some((r) => String(r?.Address || "").trim().toLowerCase() === target)
  );
}

export async function listOtpMailIds(email, opts = {}) {
  return new Set((await listMailpitForEmail(email, opts)).map((m) => m.ID).filter(Boolean));
}

export async function waitForOtp(
  email,
  sinceMs,
  timeoutMs = 20000,
  seenIds = new Set(),
  { mailpitUrl = MAILPIT_URL, fetchFn = fetch, sleepFn = sleep } = {}
) {
  const base = String(mailpitUrl || MAILPIT_URL).replace(/\/+$/, "");
  const deadline = Date.now() + timeoutMs;
  let lastErr = null;

  while (Date.now() < deadline) {
    try {
      for (const summary of await listMailpitForEmail(email, { mailpitUrl: base, fetchFn })) {
        if (seenIds.has(summary.ID)) continue;
        const createdMs = Date.parse(summary.Created || "");
        if (Number.isFinite(createdMs) && createdMs < sinceMs - 5000) continue;

        const msgRes = await fetchFn(`${base}/api/v1/message/${summary.ID}`);
        if (!msgRes.ok) continue;
        const msg = await msgRes.json();
        const otp = extractOtp(msg.Subject, msg.Text, msg.HTML, summary.Snippet);
        if (otp) return otp;
      }
    } catch (err) {
      lastErr = err;
    }
    await sleepFn(350);
  }

  throw new Error(
    `Timed out waiting for OTP email for ${email} from ${base}${
      lastErr ? ` (last error: ${lastErr.message})` : ""
    }`
  );
}

export async function ensureBuyerPhoneVerified({
  buyerToken,
  buyerEmail,
  apiFn = apiRequest,
  waitForOtpFn = waitForOtp,
  listSeenFn = listOtpMailIds,
}) {
  const meRes = await apiFn("GET", "/api/v1/users/me", { token: buyerToken });
  if (meRes.data?.user?.phone_verified === true) return "existing";

  const seenIds = await listSeenFn(buyerEmail);
  const beforeOtp = Date.now();
  await apiFn("POST", "/api/v1/users/me/phone/otp", { token: buyerToken, body: {} });
  const otp = await waitForOtpFn(buyerEmail, beforeOtp, 20000, seenIds);
  const verifyRes = await apiFn("POST", "/api/v1/users/me/phone/verify", {
    token: buyerToken,
    body: { otp },
  });
  if (verifyRes.data?.verified !== true) {
    throw new Error("POST /api/v1/users/me/phone/verify did not return verified=true");
  }
  return "created";
}

export async function login(
  email,
  password,
  apiFn = apiRequest,
  sessionStore = defaultSessionsByToken
) {
  const res = await apiFn("POST", "/api/v1/auth/login", {
    body: { email, password },
  });
  const session = {
    token: res.data.access_token,
    refreshToken: res.data.refresh_token || "",
    email,
    user: res.data.user,
  };
  Object.defineProperty(session, "password", {
    value: password,
    writable: true,
    enumerable: false,
    configurable: true,
  });
  return registerSession(session, sessionStore);
}

export async function findUserByEmail(adminToken, email, apiFn = apiRequest) {
  const target = email.trim().toLowerCase();
  const res = await apiFn(
    "GET",
    `/api/v1/admin/users?query=${encodeURIComponent(target)}&page_size=50`,
    { token: adminToken }
  );
  const items = Array.isArray(res.data?.items) ? res.data.items : [];
  return items.find((u) => String(u.email || "").trim().toLowerCase() === target) || null;
}

export async function ensureUser(
  adminToken,
  { fullName, email, phone, password },
  {
    apiFn = apiRequest,
    waitForOtpFn = waitForOtp,
    listSeenFn = listOtpMailIds,
    findUserByEmailFn,
    loginFn,
  } = {}
) {
  const findUser =
    findUserByEmailFn || ((admTok, targetEmail) => findUserByEmail(admTok, targetEmail, apiFn));
  const doLogin = loginFn || ((e, p) => login(e, p, apiFn));

  const existing = await findUser(adminToken, email);
  let reg409Res = null;

  if (!existing) {
    const seenIds = await listSeenFn(email);
    const beforeReg = Date.now();
    const regRes = await apiFn("POST", "/api/v1/auth/register", {
      body: { full_name: fullName, email, phone, password },
      allowStatuses: [409],
    });
    if (regRes.status !== 409) {
      const otp = await waitForOtpFn(email, beforeReg, 20000, seenIds);
      await apiFn("POST", "/api/v1/auth/verify-otp", {
        body: { email, otp },
      });
      const session = await doLogin(email, password);
      return Object.assign(session, { created: true });
    }
    reg409Res = regRes;
  }

  const current = existing || (await findUser(adminToken, email));
  if (!current && reg409Res) {
    const errMsg = reg409Res.data?.error
      ? `${reg409Res.data.error.code || 409}: ${reg409Res.data.error.message || ""}`
      : reg409Res.data?.raw || "conflict";
    throw new Error(`POST /api/v1/auth/register failed (HTTP 409): ${errMsg}`);
  }
  if (current && current.status === "PENDING_VERIFICATION") {
    const seenIds = await listSeenFn(email);
    const beforeResend = Date.now();
    await apiFn("POST", "/api/v1/auth/resend-otp", {
      body: { email },
    });
    const otp = await waitForOtpFn(email, beforeResend, 20000, seenIds);
    await apiFn("POST", "/api/v1/auth/verify-otp", {
      body: { email, otp },
    });
  }

  const session = await doLogin(email, password);
  return Object.assign(session, { created: false });
}

function stripProvincePrefix(norm) {
  return norm.replace(/^(?:thanh pho|tinh|tp\.?\s*)/, "").trim();
}

function stripWardPrefix(norm) {
  return norm.replace(/^(?:phuong|xa|thi tran|dac khu)\s+/, "").trim();
}

function normalizeProvinceAlias(norm) {
  if (norm === "tp.hcm" || norm === "tp hcm" || norm === "tphcm" || norm === "hcm") {
    return "ho chi minh";
  }
  return stripProvincePrefix(norm);
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function suggestMatches(items, rawHint, limit = 5) {
  const normWords = normalizeText(rawHint)
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !["phuong", "xa", "tinh", "thanh", "pho", "duong", "so"].includes(w));
  const scored = items
    .map((item) => {
      const normName = normalizeText(item.name);
      const score = normWords.reduce((acc, w) => (normName.includes(w) ? acc + 1 : acc), 0);
      return { name: item.name, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.name);
  if (scored.length > 0) return scored;
  return items.slice(0, limit).map((item) => item.name);
}

export class ShippingDirectory {
  constructor(apiFn = apiRequest) {
    this.apiFn = apiFn;
    this.provinces = [];
    this.wardsByProvince = new Map();
  }

  async load() {
    const res = await this.apiFn("GET", "/api/v1/shipping/provinces");
    this.provinces = Array.isArray(res.data?.provinces) ? res.data.provinces : [];
    if (this.provinces.length === 0) {
      throw new Error("GET /api/v1/shipping/provinces returned no provinces");
    }
  }

  async resolveLocation(provinceNameHint, wardHint) {
    const targetProv = normalizeText(provinceNameHint);
    if (!targetProv) {
      throw new Error(
        `Missing province hint. Sample provinces: ${this.provinces
          .slice(0, 6)
          .map((p) => p.name)
          .join(", ")}`
      );
    }
    const bareTargetProv = normalizeProvinceAlias(targetProv);
    const province =
      this.provinces.find((p) => normalizeText(p.name) === targetProv) ||
      this.provinces.find((p) => stripProvincePrefix(normalizeText(p.name)) === bareTargetProv) ||
      (bareTargetProv.length >= 3
        ? this.provinces.find((p) => normalizeText(p.name).includes(bareTargetProv))
        : null);

    if (!province) {
      const suggestions = suggestMatches(this.provinces, provinceNameHint, 6);
      throw new Error(
        `Unknown province "${provinceNameHint}". Suggested provinces: ${suggestions.join(", ")}`
      );
    }

    if (!this.wardsByProvince.has(province.code)) {
      const res = await this.apiFn(
        "GET",
        `/api/v1/shipping/provinces/${encodeURIComponent(province.code)}/wards`
      );
      const wards = Array.isArray(res.data?.wards) ? res.data.wards : [];
      if (wards.length === 0) {
        throw new Error(`No wards returned for province ${province.code} (${province.name})`);
      }
      this.wardsByProvince.set(province.code, wards);
    }

    const wards = this.wardsByProvince.get(province.code);
    const normHint = normalizeText(wardHint);
    if (!normHint) {
      const suggestions = wards.slice(0, 5).map((w) => w.name);
      throw new Error(
        `Missing ward hint for province "${province.name}" (${province.code}). Suggested wards: ${suggestions.join(", ")}`
      );
    }

    const bareHint = stripWardPrefix(normHint);
    let ward =
      wards.find((w) => normalizeText(w.name) === normHint) ||
      wards.find((w) => stripWardPrefix(normalizeText(w.name)) === bareHint) ||
      null;

    if (!ward) {
      // Full-address matching: require the complete normalized ward name (with admin prefix) on token boundaries, preferring longest match.
      const boundaryMatches = wards
        .filter((w) => {
          const nw = normalizeText(w.name);
          if (!nw) return false;
          const re = new RegExp(`(?<![a-z0-9])${escapeRegExp(nw)}(?![a-z0-9])`);
          return re.test(normHint);
        })
        .sort((a, b) => normalizeText(b.name).length - normalizeText(a.name).length);
      ward = boundaryMatches[0] || null;
    }

    if (!ward) {
      const suggestions = suggestMatches(wards, wardHint, 5);
      throw new Error(
        `Unknown ward "${wardHint}" in province "${province.name}" (${province.code}). Suggested wards: ${suggestions.join(", ")}`
      );
    }

    return { province, ward };
  }
}

export async function ensureDefaultAddress(
  token,
  shippingDir,
  { recipientName, recipientPhone, provinceNameHint, wardHint, streetAddress },
  { apiFn = apiRequest, statsTarget = stats } = {}
) {
  const { province, ward } = await shippingDir.resolveLocation(provinceNameHint, wardHint);
  const listRes = await apiFn("GET", "/api/v1/users/me/addresses", { token });
  const existing = Array.isArray(listRes.data?.addresses) ? listRes.data.addresses : [];
  if (existing.length > 0) {
    const def = existing.find((a) => a.is_default) || existing[0];
    if (
      def.province_code !== province.code ||
      def.ward_code !== ward.code ||
      def.street_address !== streetAddress
    ) {
      const updRes = await apiFn("PUT", `/api/v1/users/me/addresses/${encodeURIComponent(def.id)}`, {
        token,
        body: {
          recipient_name: recipientName,
          recipient_phone: recipientPhone,
          province_code: province.code,
          province_name: province.name,
          ward_code: ward.code,
          ward_name: ward.name,
          street_address: streetAddress,
          is_default: true,
        },
      });
      if (statsTarget?.addresses) statsTarget.addresses.existing += 1;
      return updRes.data?.address || def;
    }
    if (statsTarget?.addresses) statsTarget.addresses.existing += 1;
    return def;
  }

  const createRes = await apiFn("POST", "/api/v1/users/me/addresses", {
    token,
    body: {
      recipient_name: recipientName,
      recipient_phone: recipientPhone,
      province_code: province.code,
      province_name: province.name,
      ward_code: ward.code,
      ward_name: ward.name,
      street_address: streetAddress,
      is_default: true,
    },
  });
  if (statsTarget?.addresses) statsTarget.addresses.created += 1;
  return createRes.data.address;
}

const listAllAdminShops = (adminToken, apiFn = apiRequest) =>
  listAllAdminShopsWithApi(adminToken, apiFn);

export async function listAllAdminCategories(adminToken, apiFn = apiRequest) {
  const res = await apiFn("GET", "/api/v1/admin/categories", {
    token: adminToken,
  });
  return Array.isArray(res.data?.categories) ? res.data.categories : [];
}

const listAllSellerProducts = (sellerToken, apiFn = apiRequest) =>
  listAllSellerProductsWithApi(sellerToken, apiFn);

/**
 * Idempotently seed the full category tree from tools/seed/data/categories.json.
 * Converges legacy flat category trees by updating parent_id and commission_rate_bps without duplicates,
 * and emits zero POST/PUT calls on subsequent runs.
 */
export async function seedCategories({
  adminToken,
  categoryTree,
  categoriesPath = resolve(SEED_DATA_DIR, "categories.json"),
  apiFn = apiRequest,
}) {
  const resolvedTree = categoryTree ?? JSON.parse(readFileSync(categoriesPath, "utf8"));
  const { nodes, leafSlugs } = buildCategorySeedPlanFromTree(resolvedTree);

  const existingCategories = await listAllAdminCategories(adminToken, apiFn);
  const categoryBySlug = new Map(existingCategories.map((c) => [c.slug, c]));
  const rootStats = { created: 0, existing: 0, updated: 0 };
  const childStats = { created: 0, existing: 0, updated: 0 };

  const syncExisting = async (slug, existing, desired, statBucket) => {
    const patch = buildCategoryUpdatePatch(existing, desired);
    if (patch) {
      const updRes = await apiFn("PUT", `/api/v1/admin/categories/${existing.id}`, {
        token: adminToken,
        body: patch,
      });
      categoryBySlug.set(slug, updRes.data.category);
      statBucket.updated += 1;
    }
    statBucket.existing += 1;
  };

  for (const node of nodes) {
    let desiredParentId = "";
    if (node.parentSlug) {
      const parent = categoryBySlug.get(node.parentSlug);
      if (!parent) {
        throw new Error(`Missing parent category "${node.parentSlug}" for "${node.slug}"`);
      }
      desiredParentId = parent.id;
    }
    const statBucket = node.depth === 0 ? rootStats : childStats;
    const existing = categoryBySlug.get(node.slug);

    if (existing) {
      await syncExisting(
        node.slug,
        existing,
        { parent_id: desiredParentId, commission_rate_bps: node.commission_rate_bps },
        statBucket
      );
      continue;
    }

    const createRes = await apiFn("POST", "/api/v1/admin/categories", {
      token: adminToken,
      body: {
        name: node.name,
        slug: node.slug,
        parent_id: desiredParentId,
        commission_rate_bps: node.commission_rate_bps,
        sort_order: node.sort_order,
      },
      allowStatuses: [409],
    });

    if (createRes.status === 409) {
      const refetched = await listAllAdminCategories(adminToken, apiFn);
      for (const c of refetched) {
        categoryBySlug.set(c.slug, c);
      }
      const conflicted = categoryBySlug.get(node.slug);
      if (conflicted) {
        await syncExisting(
          node.slug,
          conflicted,
          { parent_id: desiredParentId, commission_rate_bps: node.commission_rate_bps },
          statBucket
        );
      } else {
        statBucket.existing += 1;
      }
    } else {
      categoryBySlug.set(node.slug, createRes.data.category);
      statBucket.created += 1;
    }
  }

  return {
    categoryBySlug,
    leafSlugs,
    categories: rootStats,
    childCategories: childStats,
  };
}

async function listAllAdminBannedKeywords(adminToken, apiFn = apiRequest) {
  const all = [];
  let page = 1;
  while (true) {
    const res = await apiFn(
      "GET",
      `/api/v1/admin/banned-keywords?include_inactive=true&page=${page}&page_size=100`,
      { token: adminToken }
    );
    const items = Array.isArray(res.data?.items) ? res.data.items : [];
    all.push(...items);
    const total = Number(res.data?.total || items.length);
    if (all.length >= total || items.length === 0) break;
    page += 1;
  }
  return all;
}

/**
 * Seed banned keywords from tools/seed/data/banned-keywords.json with a preview guard.
 * Aborts before creating if preview matches any product belonging to the 14 showcase shops OR
 * if affected_count exceeds the returned samples count (which caps at 20 and could mask showcase products).
 */
export async function seedBannedKeywords({
  adminToken,
  keywords,
  keywordsPath = resolve(SEED_DATA_DIR, "banned-keywords.json"),
  showcaseShopIds = new Set(),
  apiFn = apiRequest,
}) {
  const list = keywords ?? JSON.parse(readFileSync(keywordsPath, "utf8"));
  if (!Array.isArray(list)) {
    throw new Error(`Invalid banned-keywords.json: expected JSON array`);
  }

  const existing = await listAllAdminBannedKeywords(adminToken, apiFn);
  const existingTerms = new Set();
  for (const item of existing) {
    if (item?.term) existingTerms.add(normalizeText(item.term));
    if (item?.normalized_term) existingTerms.add(normalizeText(item.normalized_term));
  }

  const result = { created: 0, existing: 0 };

  for (const entry of list) {
    const term = String(entry?.term ?? "").trim();
    const category = String(entry?.category ?? "").trim();
    const action = String(entry?.action ?? "").trim().toUpperCase();
    if (!term) {
      throw new Error(`Invalid banned keyword entry (missing term): ${JSON.stringify(entry)}`);
    }
    if (action !== "BLOCK" && action !== "REVIEW") {
      throw new Error(`Invalid action "${entry?.action}" for banned keyword "${term}" (expected BLOCK or REVIEW)`);
    }

    const normTerm = normalizeText(term);
    if (existingTerms.has(normTerm)) {
      result.existing += 1;
      continue;
    }

    const previewRes = await apiFn("POST", "/api/v1/admin/banned-keywords/preview", {
      token: adminToken,
      body: { term },
    });
    const samples = Array.isArray(previewRes.data?.samples) ? previewRes.data.samples : [];
    const affectedCount = Number(previewRes.data?.affected_count ?? samples.length);

    const showcaseHits = samples.filter((s) => showcaseShopIds.has(s?.shop_id));
    if (showcaseHits.length > 0) {
      const hitDesc = showcaseHits
        .map((s) => `${s.name || s.slug || s.product_id} (product_id=${s.product_id}, shop_id=${s.shop_id})`)
        .join("; ");
      throw new Error(
        `Banned keyword preview guard aborted for term "${term}": matched showcase product(s): ${hitDesc}`
      );
    }

    if (affectedCount > samples.length) {
      throw new Error(
        `Banned keyword preview guard aborted for term "${term}": affected_count (${affectedCount}) exceeds returned samples (${samples.length}); showcase products may be hidden beyond preview cap`
      );
    }

    const createRes = await apiFn("POST", "/api/v1/admin/banned-keywords", {
      token: adminToken,
      body: { term, category, action },
      allowStatuses: [409],
    });
    existingTerms.add(normTerm);
    if (createRes.status === 409) {
      result.existing += 1;
    } else {
      result.created += 1;
    }
  }

  return result;
}

export async function listAllAdminProducts(adminToken) {
  const all = [];
  let page = 1;
  while (true) {
    const res = await apiRequest("GET", `/api/v1/admin/products?page=${page}&page_size=100`, {
      token: adminToken,
    });
    const items = Array.isArray(res.data?.items) ? res.data.items : [];
    all.push(...items);
    const total = Number(res.data?.total || items.length);
    if (all.length >= total || items.length === 0) break;
    page += 1;
  }
  return all;
}

// Relative-to-seed-time demo Flash Sale schedule (hours from floored current hour).
// Matches the 30-day demo validity horizon used for seeded vouchers and shop discount programs,
// with non-overlapping upcoming windows so shared SKUs never hit overlap conflicts.
export const DEMO_FLASH_SALE_WINDOW_OFFSETS_HOURS = [
  { startH: -1, endH: 30 * 24 },
  { startH: 30 * 24, endH: 37 * 24 },
  { startH: 37 * 24, endH: 44 * 24 },
];

function isCompatibleSeedFlashSale(fs) {
  if (!fs || !fs.id) return false;
  if (String(fs.status || "").toUpperCase() === "ENDED") return false;
  if (Number(fs.min_discount_percent || 0) > 0) return false;
  if (Array.isArray(fs.category_ids) && fs.category_ids.length > 0) return false;
  return true;
}

/**
 * Seeds demo Flash Sale windows (1 live + upcoming slots) calculated relative to `nowMs`
 * in the `hoat-dong` layer (dev only; forbidden in `SEED_PROFILE=prod`).
 * Idempotent: reuses existing compatible live/upcoming windows and already-registered items
 * without creating duplicates, and creates fresh windows when prior ones have expired.
 */
export async function seedFlashSales({
  adminToken,
  flashSaleSlots,
  productByStaticId,
  sellerByBackendShopId,
  nowMs = Date.now(),
  apiFn = apiRequest,
  windowOffsetsHours = DEMO_FLASH_SALE_WINDOW_OFFSETS_HOURS,
}) {
  const flashSales = { created: 0, existing: 0 };
  const flashSaleItems = { created: 0, existing: 0 };
  const liveFlashSkuIds = new Set();

  const fsListRes = await apiFn("GET", "/api/v1/flash-sales?include_upcoming=true");
  const existingFlashSales = (
    Array.isArray(fsListRes.data?.flash_sales) ? fsListRes.data.flash_sales : []
  ).filter(isCompatibleSeedFlashSale);

  const existingLive = existingFlashSales
    .filter((fs) => {
      const s = Date.parse(fs.starts_at || "");
      const e = Date.parse(fs.ends_at || "");
      return Number.isFinite(s) && Number.isFinite(e) && s <= nowMs && nowMs < e;
    })
    .sort((a, b) => Date.parse(a.starts_at || "") - Date.parse(b.starts_at || ""));

  const existingUpcoming = existingFlashSales
    .filter((fs) => {
      const s = Date.parse(fs.starts_at || "");
      const e = Date.parse(fs.ends_at || "");
      return Number.isFinite(s) && Number.isFinite(e) && s > nowMs && e > s;
    })
    .sort((a, b) => Date.parse(a.starts_at || "") - Date.parse(b.starts_at || ""));

  const hourMs = 60 * 60 * 1000;
  const baseHourMs = Math.floor(nowMs / hourMs) * hourMs;
  const activeAndUpcomingSlots = (flashSaleSlots || []).filter((slot) => slot.status !== "ended");

  let prevEndMs = 0;

  for (let i = 0; i < activeAndUpcomingSlots.length; i += 1) {
    const slot = activeAndUpcomingSlots[i];
    const windowDef = windowOffsetsHours[i] || {
      startH: (30 + Math.max(0, i - 1) * 7) * 24,
      endH: (30 + Math.max(1, i) * 7) * 24,
    };

    let backendFlash = i === 0 ? existingLive[0] || null : existingUpcoming[i - 1] || null;
    if (backendFlash) {
      flashSales.existing += 1;
      const existingEnd = Date.parse(backendFlash.ends_at || "");
      if (Number.isFinite(existingEnd)) {
        prevEndMs = Math.max(prevEndMs, existingEnd);
      }
    } else {
      const durationMs = (windowDef.endH - windowDef.startH) * hourMs;
      const startsMs =
        i === 0
          ? baseHourMs + windowDef.startH * hourMs
          : Math.max(baseHourMs + windowDef.startH * hourMs, prevEndMs);
      let endsMs = startsMs + durationMs;
      // Avoid overlapping an already-scheduled upcoming window when creating a fresh live slot.
      if (i === 0 && existingUpcoming.length > 0) {
        const nextUpcomingStart = Date.parse(existingUpcoming[0].starts_at || "");
        if (Number.isFinite(nextUpcomingStart) && nextUpcomingStart >= nowMs + hourMs) {
          endsMs = Math.min(endsMs, nextUpcomingStart);
        }
      }
      const slotName = formatFlashSaleWindowName(startsMs, endsMs);

      const createRes = await apiFn("POST", "/api/v1/admin/flash-sales", {
        token: adminToken,
        body: {
          name: slotName,
          starts_at: new Date(startsMs).toISOString(),
          ends_at: new Date(endsMs).toISOString(),
        },
      });
      backendFlash = createRes.data.flash_sale;
      prevEndMs = Math.max(prevEndMs, endsMs);
      flashSales.created += 1;
    }

    const slotItemsRes = await apiFn(
      "GET",
      `/api/v1/admin/flash-sale-items?flash_sale_id=${encodeURIComponent(backendFlash.id)}&page=1&page_size=100`,
      { token: adminToken }
    );
    const slotItems = Array.isArray(slotItemsRes.data?.items)
      ? slotItemsRes.data.items
      : backendFlash.items || [];
    const existingBySkuId = new Map(slotItems.map((it) => [it.sku_id, it]));
    if (i === 0) {
      for (const it of slotItems) {
        if (it.status === "APPROVED" || !it.status) liveFlashSkuIds.add(it.sku_id);
      }
    }

    for (const item of slot.items) {
      const backendProd = productByStaticId.get(item.productId);
      if (!backendProd || !Array.isArray(backendProd.skus) || backendProd.skus.length === 0) {
        throw new Error(`Cannot seed flash sale item ${item.id}: product ${item.productId} missing`);
      }

      const existingForProduct = backendProd.skus
        .map((s) => existingBySkuId.get(s.id))
        .find((found) => Boolean(found));
      if (existingForProduct) {
        if (existingForProduct.status === "PENDING") {
          await apiFn(
            "POST",
            `/api/v1/admin/flash-sale-items/${existingForProduct.id}/approve`,
            {
              token: adminToken,
              body: { approve: true, reason: "Seed demo flash sale approval" },
            }
          );
        }
        if (i === 0) liveFlashSkuIds.add(existingForProduct.sku_id);
        flashSaleItems.existing += 1;
        continue;
      }

      const regPlan = computeFlashSaleRegistration(backendProd, item);
      if (!regPlan) {
        console.log(`  [skip] Flash sale item ${item.id}: no active SKU with available stock`);
        continue;
      }

      const sellerEntry = sellerByBackendShopId.get(backendProd.shop_id);
      if (!sellerEntry) {
        throw new Error(`Missing seller session for shop ${backendProd.shop_id}`);
      }

      const regRes = await apiFn("POST", `/api/v1/seller/flash-sales/${backendFlash.id}/items`, {
        token: sellerEntry.token,
        body: {
          sku_id: regPlan.sku.id,
          flash_price_vnd: regPlan.flash_price_vnd,
          total_slots: regPlan.total_slots,
          per_user_limit: regPlan.per_user_limit,
        },
        allowStatuses: [409],
      });

      if (regRes.status === 409) {
        flashSaleItems.existing += 1;
        continue;
      }

      const createdItem = regRes.data.item;
      await apiFn("POST", `/api/v1/admin/flash-sale-items/${createdItem.id}/approve`, {
        token: adminToken,
        body: {
          approve: true,
          reason: "Seed demo flash sale approval",
        },
      });
      existingBySkuId.set(regPlan.sku.id, createdItem);
      if (i === 0) liveFlashSkuIds.add(regPlan.sku.id);
      flashSaleItems.created += 1;
    }
  }

  return { flashSales, flashSaleItems, liveFlashSkuIds };
}

/**
 * Seed active sample shop discount programs (UC-S18) using both percent & integer VND modes.
 */
export async function seedShopDiscountPrograms({
  sellerByStaticShopId,
  productByStaticId,
  liveFlashSkuIds = new Set(),
  skippedShopIds = null,
  skipMissingShops = false,
  nowMs = Date.now(),
  logger = console.warn,
  apiFn = apiRequest,
}) {
  const result = { created: 0, existing: 0 };
  const startsAt = new Date(nowMs - 60 * 60 * 1000).toISOString();
  const endsAt = new Date(nowMs + 30 * 24 * 60 * 60 * 1000).toISOString();

  for (const spec of SHOP_DISCOUNT_PROGRAM_SPECS) {
    const sellerEntry = resolveSeededApparelSeller(sellerByStaticShopId, spec.shopStaticId, {
      stepLabel: `shop discount program "${spec.name}"`,
      skippedShopIds,
      skipMissingShops,
      logger,
    });
    const backendProd = productByStaticId.get(spec.productStaticId);
    if (!sellerEntry || !backendProd) continue;

    const listRes = await apiFn("GET", "/api/v1/seller/discount-programs?page=1&page_size=100", {
      token: sellerEntry.token,
    });
    const existingList = Array.isArray(listRes.data?.items) ? listRes.data.items : [];
    const alreadyActive = existingList.find(
      (p) =>
        normalizeText(p.name) === normalizeText(spec.name) &&
        (p.status === "ACTIVE" || p.status === "SCHEDULED")
    );
    if (alreadyActive) {
      result.existing += 1;
      continue;
    }

    const candidateSkus = (backendProd.skus || [])
      .filter((s) => s.is_active !== false && getSkuAvailableStock(s) > 0 && !liveFlashSkuIds.has(s.id))
      .sort((a, b) => getSkuAvailableStock(b) - getSkuAvailableStock(a))
      .slice(0, spec.maxSkus || 2);

    if (candidateSkus.length === 0) continue;

    const items = candidateSkus.map((sku) => {
      if (spec.mode === "percent") {
        return {
          sku_id: sku.id,
          discount_percent: spec.discountPercent,
          per_user_limit: spec.perUserLimit,
        };
      }
      const regular = Math.trunc(Number(sku.price_vnd) || 0);
      const rounded = Math.floor((regular * (spec.priceRatio || 0.85)) / 1000) * 1000;
      const discountedPriceVnd = rounded > 0 && rounded < regular ? rounded : Math.max(1000, regular - 1000);
      return {
        sku_id: sku.id,
        discounted_price_vnd: discountedPriceVnd,
        per_user_limit: spec.perUserLimit,
      };
    });

    const createRes = await apiFn("POST", "/api/v1/seller/discount-programs", {
      token: sellerEntry.token,
      body: {
        name: spec.name,
        starts_at: startsAt,
        ends_at: endsAt,
        items,
      },
      allowStatuses: [409],
    });
    if (createRes.status === 409) {
      result.existing += 1;
    } else {
      result.created += 1;
    }
  }

  return result;
}

/**
 * Seed upcoming category & payment fee schedules (UC-A09).
 * Uses strictly future effective_from so baseline active payment fee (0 bps) stays unchanged.
 */
export async function seedFeeSchedules({
  adminToken,
  categoryBySlug,
  nowMs = Date.now(),
  apiFn = apiRequest,
}) {
  const categoryFees = { created: 0, existing: 0 };
  const paymentFees = { created: 0, existing: 0 };

  const effectiveFromIso = new Date(nowMs + 365 * 24 * 60 * 60 * 1000).toISOString();

  for (const spec of UPCOMING_CATEGORY_FEE_SPECS) {
    const cat = categoryBySlug.get(spec.categorySlug);
    if (!cat) continue;

    const listRes = await apiFn(
      "GET",
      `/api/v1/admin/fees/categories?category_id=${encodeURIComponent(cat.id)}&page=1&page_size=100`,
      { token: adminToken }
    );
    const existing = Array.isArray(listRes.data?.items) ? listRes.data.items : [];
    if (existing.some((item) => item.note === spec.note)) {
      categoryFees.existing += 1;
      continue;
    }

    await apiFn("POST", `/api/v1/admin/fees/categories/${encodeURIComponent(cat.id)}`, {
      token: adminToken,
      body: {
        commission_rate_bps: spec.commission_rate_bps,
        effective_from: effectiveFromIso,
        note: spec.note,
      },
    });
    categoryFees.created += 1;
  }

  const payFeeListRes = await apiFn("GET", "/api/v1/admin/fees/payment?include_history=true", {
    token: adminToken,
  });
  const payRecords = [
    ...(Array.isArray(payFeeListRes.data?.active_configs) ? payFeeListRes.data.active_configs : []),
    ...(Array.isArray(payFeeListRes.data?.history) ? payFeeListRes.data.history : []),
  ];

  for (const spec of UPCOMING_PAYMENT_FEE_SPECS) {
    const found = payRecords.some(
      (rec) => rec.payment_method === spec.payment_method && rec.note === spec.note
    );
    if (found) {
      paymentFees.existing += 1;
      continue;
    }

    await apiFn("POST", "/api/v1/admin/fees/payment", {
      token: adminToken,
      body: {
        payment_method: spec.payment_method,
        fee_bps: spec.fee_bps,
        effective_from: effectiveFromIso,
        note: spec.note,
      },
    });
    paymentFees.created += 1;
  }

  return { categoryFees, paymentFees };
}

function pickOrderSku(backendProd, preferredSkuCode) {
  const skus = Array.isArray(backendProd?.skus) ? backendProd.skus : [];
  if (preferredSkuCode) {
    const exact = skus.find((s) => s.sku_code === preferredSkuCode && s.is_active !== false);
    if (exact && getSkuAvailableStock(exact) > 0) return exact;
  }
  const active = skus
    .filter((s) => s.is_active !== false && getSkuAvailableStock(s) > 0)
    .sort((a, b) => getSkuAvailableStock(b) - getSkuAvailableStock(a));
  return active[0] || skus[0] || null;
}

/**
 * Seed realistic demo orders across all lifecycle states strictly via Gateway REST API + signed webhooks.
 * Idempotent on replay (reuses deterministic Idempotency-Key and skips already-reached states).
 */
export async function seedDemoOrders({
  buyerToken,
  buyerAddress,
  sellerByStaticShopId,
  productByStaticId,
  skippedShopIds = null,
  skipMissingShops = false,
  paymentWebhookSecret = PAYMENT_WEBHOOK_SECRET,
  shippingWebhookSecret = SHIPPING_WEBHOOK_SECRET,
  logger = console.warn,
  apiFn = apiRequest,
  pollIntervalMs = 250,
  pollTimeoutMs = 15000,
}) {
  const result = { created: 0, existing: 0, mismatched: 0, orders: [] };

  for (const spec of DEMO_ORDER_SPECS) {
    const sellerEntry = resolveSeededApparelSeller(sellerByStaticShopId, spec.shopStaticId, {
      stepLabel: `demo order "${spec.key}"`,
      skippedShopIds,
      skipMissingShops,
      missingErrorMessage: `Cannot seed demo order ${spec.key}: missing shop or product`,
      logger,
    });
    if (!sellerEntry) continue;
    const backendProd = productByStaticId.get(spec.productStaticId);
    if (!backendProd) {
      throw new Error(`Cannot seed demo order ${spec.key}: missing shop or product`);
    }
    const sku = pickOrderSku(backendProd, spec.preferredSkuCode);
    if (!sku) {
      throw new Error(`Cannot seed demo order ${spec.key}: no available SKU for ${spec.productStaticId}`);
    }

    const checkoutRes = await apiFn("POST", "/api/v1/checkout", {
      token: buyerToken,
      headers: { "Idempotency-Key": spec.idempotencyKey },
      body: {
        address_id: buyerAddress.id,
        from_cart: false,
        items: [{ sku_id: sku.id, quantity: spec.quantity }],
        payment_method: spec.paymentMethod,
        sales_channel: "STOREFRONT",
        storefront_shop_id: sellerEntry.backendShop.id,
        shipping_choices: [
          {
            shop_id: sellerEntry.backendShop.id,
            carrier_code: "ghn",
            service_code: "STANDARD",
          },
        ],
      },
      allowStatuses: [409],
    });

    if (checkoutRes.status === 409) {
      if (isIdempotencyKeyConflict(checkoutRes)) {
        console.warn(
          `  [warn] Skipping demo order ${spec.key} (${spec.idempotencyKey}): 409 IDEMPOTENCY_KEY_CONFLICT (payload drifted) — counting as existing`
        );
        result.existing += 1;
        result.orders.push({ key: spec.key, id: "", status: "EXISTING_CONFLICT" });
        continue;
      }
      const errCode = checkoutRes.data?.error?.code || "409";
      const errMsg = checkoutRes.data?.error?.message || "conflict";
      throw new Error(`POST /api/v1/checkout failed (HTTP 409): ${errCode}: ${errMsg}`);
    }
    if (checkoutRes.ok === false) {
      const errCode = checkoutRes.data?.error?.code || String(checkoutRes.status || "ERR");
      const errMsg = checkoutRes.data?.error?.message || "checkout failed";
      throw new Error(`POST /api/v1/checkout failed (HTTP ${checkoutRes.status}): ${errCode}: ${errMsg}`);
    }

    const isReplay = Boolean(checkoutRes.data?.idempotent_replay);
    const createdOrders = Array.isArray(checkoutRes.data?.orders) ? checkoutRes.data.orders : [];
    const baseOrder = createdOrders[0];
    if (!baseOrder?.id) {
      throw new Error(`Demo order ${spec.key}: checkout returned no orders`);
    }

    // Read live status so replays skip already-completed transitions cleanly.
    const liveRes = await apiFn("GET", `/api/v1/orders/${encodeURIComponent(baseOrder.id)}`, {
      token: buyerToken,
    });
    let order = liveRes.data?.order || baseOrder;

    if (isOrderAtOrPastTarget(order.status, spec.targetStatus)) {
      if (isReplay) result.existing += 1;
      else result.created += 1;
      result.orders.push({ key: spec.key, id: order.id, status: order.status });
      continue;
    }

    // Step 1: If VietQR & still PENDING, confirm payment via signed payment webhook.
    if (spec.targetStatus !== "CANCELLED" && order.status === "PENDING") {
      await postSignedWebhook(
        apiFn,
        "/webhooks/payment",
        {
          provider: "vietqr_mock",
          provider_tx_id: `SEED-PAY-${order.checkout_group_id || checkoutRes.data.checkout_group_id}`,
          payment_id: order.payment_id || checkoutRes.data.payment_id,
          order_group_id: order.checkout_group_id || checkoutRes.data.checkout_group_id,
          amount_vnd: order.total_payable_vnd || checkoutRes.data.total_payable_vnd,
          status: "SUCCEEDED",
          reference: `NEXUSMART ${order.checkout_group_id || checkoutRes.data.checkout_group_id}`,
          occurred_at: new Date().toISOString(),
        },
        paymentWebhookSecret
      );
      order = await pollOrderStatus(apiFn, buyerToken, order.id, ["CONFIRMED", "PREPARING", "SHIPPING", "DELIVERED", "COMPLETED", "RETURN_REQUESTED", "RETURNED"], {
        intervalMs: pollIntervalMs,
        timeoutMs: pollTimeoutMs,
      });
    }

    // Step 2: CANCELLED branch.
    if (spec.targetStatus === "CANCELLED") {
      if (order.status === "PENDING" || order.status === "CONFIRMED") {
        const cancelRes = await apiFn("POST", `/api/v1/orders/${encodeURIComponent(order.id)}/cancel`, {
          token: buyerToken,
          body: { reason: spec.cancelReason || "Khách hủy đơn mẫu" },
        });
        order = cancelRes.data?.order || order;
      }
      recordOrderOutcome(result, {
        orderKey: spec.key,
        orderId: order.id,
        targetStatus: spec.targetStatus,
        actualStatus: order.status,
        isReplay,
      });
      result.orders.push({ key: spec.key, id: order.id, status: order.status });
      continue;
    }

    // Step 3: Seller confirms order -> PREPARING.
    if (order.status === "CONFIRMED") {
      const confRes = await apiFn(
        "POST",
        `/api/v1/seller/orders/${encodeURIComponent(order.id)}/confirm`,
        { token: sellerEntry.token, body: {} }
      );
      order = confRes.data?.order || order;
    }

    if (spec.targetStatus === "PREPARING") {
      recordOrderOutcome(result, {
        orderKey: spec.key,
        orderId: order.id,
        targetStatus: spec.targetStatus,
        actualStatus: order.status,
        isReplay,
      });
      result.orders.push({ key: spec.key, id: order.id, status: order.status });
      continue;
    }

    // Step 4: Seller creates shipment (attaches tracking_code while in PREPARING).
    if (order.status === "PREPARING" && !order.tracking_code) {
      const shipRes = await apiFn(
        "POST",
        `/api/v1/seller/orders/${encodeURIComponent(order.id)}/ship`,
        {
          token: sellerEntry.token,
          body: { carrier_code: "ghn", service_code: "STANDARD" },
        }
      );
      order = shipRes.data?.order || order;
      if (!order.tracking_code && shipRes.data?.tracking_code) {
        order.tracking_code = shipRes.data.tracking_code;
      }
    }

    // Step 5: Shipping webhook -> SHIPPING or DELIVERED.
    if (spec.targetStatus === "SHIPPING") {
      if (order.status === "PREPARING") {
        await postSignedWebhook(
          apiFn,
          "/webhooks/shipping/ghn",
          {
            event_id: `seed-ship-delivering-${order.id}`,
            tracking_code: order.tracking_code,
            order_id: order.id,
            raw_status: "delivering",
            description: "Bưu tá đang giao kiện hàng mẫu đến người nhận.",
            occurred_at: new Date().toISOString(),
          },
          shippingWebhookSecret
        );
        order = await pollOrderStatus(apiFn, buyerToken, order.id, ["SHIPPING"], {
          intervalMs: pollIntervalMs,
          timeoutMs: pollTimeoutMs,
        });
      }
      recordOrderOutcome(result, {
        orderKey: spec.key,
        orderId: order.id,
        targetStatus: spec.targetStatus,
        actualStatus: order.status,
        isReplay,
      });
      result.orders.push({ key: spec.key, id: order.id, status: order.status });
      continue;
    }

    // Step 6: Deliver parcel for COMPLETED / RETURN_REQUESTED / RETURNED.
    if (order.status === "PREPARING" || order.status === "SHIPPING") {
      await postSignedWebhook(
        apiFn,
        "/webhooks/shipping/ghn",
        {
          event_id: `seed-ship-delivered-${order.id}`,
          tracking_code: order.tracking_code,
          order_id: order.id,
          raw_status: "delivered",
          description: "Giao hàng thành công (đơn mẫu).",
          occurred_at: new Date().toISOString(),
        },
        shippingWebhookSecret
      );
      order = await pollOrderStatus(apiFn, buyerToken, order.id, ["DELIVERED", "COMPLETED", "RETURN_REQUESTED", "RETURNED"], {
        intervalMs: pollIntervalMs,
        timeoutMs: pollTimeoutMs,
      });
    }

    // Step 7: COMPLETED branch (buyer confirms received -> triggers escrow & coins reward).
    if (spec.targetStatus === "COMPLETED") {
      if (order.status === "DELIVERED") {
        const compRes = await apiFn(
          "POST",
          `/api/v1/orders/${encodeURIComponent(order.id)}/confirm-received`,
          { token: buyerToken, body: {} }
        );
        order = compRes.data?.order || order;
      }
      recordOrderOutcome(result, {
        orderKey: spec.key,
        orderId: order.id,
        targetStatus: spec.targetStatus,
        actualStatus: order.status,
        isReplay,
      });
      result.orders.push({ key: spec.key, id: order.id, status: order.status });
      continue;
    }

    // Step 8: Return workflow (RETURN_REQUESTED & RETURNED).
    let returnRequestId = order.return_request_id || "";
    if (order.status === "DELIVERED") {
      const retRes = await apiFn("POST", `/api/v1/orders/${encodeURIComponent(order.id)}/return`, {
        token: buyerToken,
        body: {
          reason: spec.returnReason || "Yêu cầu trả hàng đơn mẫu.",
          evidence_urls: spec.returnEvidenceUrls || [],
        },
      });
      order = retRes.data?.order || order;
      returnRequestId = retRes.data?.return_request_id || order.return_request_id || "";
    }

    if (spec.targetStatus === "RETURNED" && order.status === "RETURN_REQUESTED") {
      if (!returnRequestId) {
        const retGet = await apiFn("GET", `/api/v1/orders/${encodeURIComponent(order.id)}/return`, {
          token: buyerToken,
        });
        returnRequestId = retGet.data?.return_request?.id || "";
      }
      if (returnRequestId) {
        await apiFn(
          "POST",
          `/api/v1/seller/returns/${encodeURIComponent(returnRequestId)}/respond`,
          {
            token: sellerEntry.token,
            body: {
              decision: "ACCEPT_REFUND",
              note: spec.sellerReturnNote || "Cửa hàng chấp nhận hoàn tiền đơn mẫu.",
            },
          }
        );
        order = await pollOrderStatus(apiFn, buyerToken, order.id, ["RETURNED"], {
          intervalMs: pollIntervalMs,
          timeoutMs: pollTimeoutMs,
        });
      }
    }

    recordOrderOutcome(result, {
      orderKey: spec.key,
      orderId: order.id,
      targetStatus: spec.targetStatus,
      actualStatus: order.status,
      isReplay,
    });
    result.orders.push({ key: spec.key, id: order.id, status: order.status });
  }

  if (result.mismatched > 0) {
    console.warn(`  [warn] Demo orders mismatched total: ${result.mismatched}`);
  }

  return result;
}

export function buildShowcaseSiteSpecs(productByStaticId) {
  const productUuid = (mockId) => productByStaticId.get(mockId)?.id ?? "";
  const bachDangProductIds = [
    productUuid("prod-at-trang"),
    productUuid("prod-at-xamda"),
    productUuid("prod-at-xanhthan"),
    productUuid("prod-dolot-boxer"),
  ].filter(Boolean);

  const saiGonProductIds = [
    productUuid("prod-at-dryfit"),
    productUuid("prod-short-run"),
    productUuid("prod-aokhoac-gio"),
    productUuid("prod-at-oversize"),
  ].filter(Boolean);

  const daNangProductIds = [
    productUuid("prod-polo-kem"),
    productUuid("prod-polo-xanhda"),
    productUuid("prod-short-linen"),
    productUuid("prod-dolot-brief"),
  ].filter(Boolean);

  const haNoiProductIds = [
    productUuid("prod-polo-detkim"),
    productUuid("prod-jogger-terry"),
    productUuid("prod-jogger-tech"),
    productUuid("prod-tat-cotrung"),
  ].filter(Boolean);

  return [
    {
      mockShopId: "shop-bach-dang",
      subdomain: "bachdang-cotton",
      publishNote: "Xuất bản giao diện mẫu Xưởng Dệt Bạch Đằng",
      config: {
        theme: {
          bg_color: "#F8F6F1",
          surface_color: "#FFFFFF",
          text_color: "#182026",
          accent_color: "#1D4ED8",
          accent_text_color: "#FFFFFF",
          font_family: "work-sans",
          logo_url: "/banners/vietnam-workshop.jpg",
          banner_url: "/banners/campaign-everyday.jpg",
          brand_name: "Xưởng Dệt Bạch Đằng",
          tagline: "Áo thun Cotton Compact 220gsm may trực tiếp tại xưởng Hải Phòng",
        },
        sections: [
          {
            id: "bd-hero",
            type: "hero",
            visible: true,
            props: {
              title: "Cotton Compact 220gsm từ xưởng Hải Phòng",
              subtitle: ensureSampleShopLabel(
                "Dệt kim tròn chủ động, xử lý chống co rút trước khi cắt rập. Mặt vải mịn đứng vai và giữ form cổ áo bền bỉ qua hơn 40 lần giặt máy."
              ),
              image_url: "/banners/campaign-everyday.jpg",
              cta_label: "Xem sản phẩm xưởng",
              cta_href: "/products",
            },
          },
          {
            id: "bd-featured",
            type: "featured_products",
            visible: true,
            props: {
              title: "Sản phẩm chủ lực tại xưởng",
              subtitle:
                "Đồ mặc hằng ngày từ bông chải kỹ 220gsm và sợi gỗ sồi Modal, giá trực tiếp từ Xưởng Dệt Bạch Đằng.",
              product_ids: bachDangProductIds,
              limit: 4,
            },
          },
          {
            id: "bd-vouchers",
            type: "voucher_strip",
            visible: true,
            props: {
              title: "Ưu đãi riêng của Xưởng Dệt Bạch Đằng",
              subtitle: "Lưu mã giảm giá cửa hàng và áp dụng trực tiếp khi mua hàng.",
              limit: 4,
            },
          },
          {
            id: "bd-collection",
            type: "collection",
            visible: true,
            props: {
              title: "Dòng áo thun Cotton Compact 220gsm",
              subtitle:
                "Ba tông màu cơ bản trắng tinh, xám đá và xanh than dễ phối đồ đi làm lẫn dạo phố.",
              collection_slug: "cotton-220gsm-bach-dang",
              category_slug: "ao-thun",
              image_url: "/banners/fabric-closeup.jpg",
              limit: 4,
            },
          },
          {
            id: "bd-banner",
            type: "banner",
            visible: true,
            props: {
              title: "Kiểm định 3 bước tại nhà máy Hải Phòng",
              subtitle:
                "Mỗi lô vải mộc đều trải qua 3 chu kỳ giặt thử đo co rút, soi mật độ mũi kim và kiểm bền màu trước khi đóng gói.",
              image_url: "/banners/vietnam-workshop.jpg",
              cta_label: "Tìm hiểu xưởng dệt",
              cta_href: "/about",
            },
          },
          {
            id: "bd-story",
            type: "text",
            visible: true,
            props: {
              title: "Triết lý dệt may bền bỉ từ năm 2019",
              body: ensureSampleShopLabel(
                "Xưởng Dệt Bạch Đằng đặt tại Hải Phòng, chủ động từ khâu dệt kim tròn đến cắt rập và hoàn thiện. Chúng tôi tập trung vào hai dòng sản phẩm cốt lõi là áo thun Cotton Compact 220gsm và đồ lót sợi gỗ sồi Modal may phẳng Flatlock, để mỗi đường kim mũi chỉ đều đồng đều qua từng đợt sản xuất. Khách hàng nhận giao tiêu chuẩn liên tỉnh 1 đến 3 ngày cùng chính sách đổi size hai chiều tận nhà trong 7 ngày."
              ),
              align: "left",
            },
          },
          {
            id: "bd-policies",
            type: "policies",
            visible: true,
            props: {
              title: "Cam kết bán hàng và hậu mãi",
              items: [
                {
                  heading: "Đổi trả miễn phí 7 ngày",
                  detail:
                    "Hỗ trợ đổi size hai chiều tận nơi với bưu tá nhận và giao lại trong một lượt cho sản phẩm còn nguyên tem mác.",
                },
                {
                  heading: "Giao hàng từ kho Hải Phòng",
                  detail:
                    "Đóng gói trong ngày và giao tiêu chuẩn liên tỉnh từ 1 đến 3 ngày trên toàn quốc 34 tỉnh thành.",
                },
                {
                  heading: "Kiểm hàng trước khi nhận",
                  detail:
                    "Cho phép đồng kiểm đúng màu sắc, đúng cỡ và chất lượng đường may đối với mọi đơn thanh toán khi nhận hàng.",
                },
                {
                  heading: "Nguồn sợi minh bạch",
                  detail:
                    "Công bố rõ định lượng 220gsm, thành phần 95% Cotton chải kỹ Compact pha 5% Spandex không chứa chất huỳnh quang.",
                },
              ],
            },
          },
        ],
      },
    },
    {
      mockShopId: "shop-sai-gon",
      subdomain: "saigon-basics",
      publishNote: "Xuất bản giao diện mẫu Kho Basic Sài Gòn",
      config: {
        theme: {
          bg_color: "#14181C",
          surface_color: "#1E242B",
          text_color: "#F4F6F8",
          accent_color: "#D97706",
          accent_text_color: "#111418",
          font_family: "be-vietnam-pro",
          logo_url: "/banners/campaign-running.jpg",
          banner_url: "/banners/campaign-running.jpg",
          brand_name: "Kho Basic Sài Gòn",
          tagline: "Đồ chạy bộ Dry-Fit siêu nhẹ và trang phục vận động cho khí hậu miền Nam",
        },
        sections: [
          {
            id: "sg-hero",
            type: "hero",
            visible: true,
            props: {
              title: "Trang phục vận động nhẹ mát Sài Gòn",
              subtitle: ensureSampleShopLabel(
                "Sợi Dry-Fit 145gsm khô nhanh sau 45 phút phơi gió cùng quần short chạy bộ 5 inch siêu nhẹ, thiết kế riêng cho thời tiết nắng nóng."
              ),
              image_url: "/banners/campaign-running.jpg",
              cta_label: "Khám phá đồ thể thao",
              cta_href: "/products",
            },
          },
          {
            id: "sg-featured",
            type: "featured_products",
            visible: true,
            props: {
              title: "Thiết kế bán chạy cho tập luyện",
              subtitle:
                "Từ đường chạy 5K buổi sáng tới bộ đồ basic thoáng nhẹ mặc suốt ngày làm việc tại TP.HCM.",
              product_ids: saiGonProductIds,
              limit: 4,
            },
          },
          {
            id: "sg-collection",
            type: "collection",
            visible: true,
            props: {
              title: "Quần short chạy bộ và mặc hằng ngày",
              subtitle:
                "Cạp giấu dây rút chắc chắn, túi khóa kéo sau lưng giữ gọn điện thoại và chìa khóa khi vận động.",
              collection_slug: "chay-bo-sai-gon",
              category_slug: "quan-short",
              image_url: "/banners/campaign-green-fiber.jpg",
              limit: 4,
            },
          },
          {
            id: "sg-vouchers",
            type: "voucher_strip",
            visible: true,
            props: {
              title: "Mã giảm giá Kho Basic Sài Gòn",
              subtitle:
                "Nhận ngay mã giảm trực tiếp trên giỏ hàng của xưởng khi đặt trang phục chạy bộ và đồ basic.",
              limit: 4,
            },
          },
          {
            id: "sg-story",
            type: "text",
            visible: true,
            props: {
              title: "Chuẩn đường may 4 kim 6 chỉ tại Tân Thuận",
              body: ensureSampleShopLabel(
                "Ra đời năm 2020 tại Thành phố Hồ Chí Minh, Kho Basic Sài Gòn tối ưu từng chi tiết nhỏ cho người chạy bộ và tập luyện hằng ngày. Sợi Polyester tái chế Micro-mesh và Polyamide co giãn 4 chiều được đo tốc độ thoát ẩm theo từng lô vải, kết hợp đường may chập phẳng ở nách và đùi để giảm ma sát tối đa trong những buổi chạy dài. Đơn nội thành TP.HCM đặt trước 17 giờ được hỗ trợ giao nhanh trong 2 đến 4 giờ."
              ),
              align: "left",
            },
          },
          {
            id: "sg-policies",
            type: "policies",
            visible: true,
            props: {
              title: "Chính sách giao vận và đổi cỡ",
              items: [
                {
                  heading: "Giao nhanh 2 đến 4 giờ TP.HCM",
                  detail:
                    "Áp dụng cho đơn đặt trước 17 giờ tại khu vực nội thành Thành phố Hồ Chí Minh trực tiếp từ kho An Khánh.",
                },
                {
                  heading: "Đổi size tận nhà 7 ngày",
                  detail:
                    "Miễn phí đổi cỡ hai chiều khi mặc chưa vừa vai hoặc chiều dài ống quần, xử lý nhanh trong vòng 24 giờ.",
                },
                {
                  heading: "Sợi tái chế truy xuất lô",
                  detail:
                    "Sử dụng sợi Micro-mesh tái chế nhẹ thoáng và đóng gói trong túi tự hủy sinh học giảm rác thải nhựa.",
                },
                {
                  heading: "Tư vấn cỡ trong 12 phút",
                  detail:
                    "Đội ngũ xưởng hỗ trợ chọn đúng form vận động hoặc oversize theo chiều cao và cân nặng thực tế.",
                },
              ],
            },
          },
        ],
      },
    },
    {
      mockShopId: "shop-da-nang",
      subdomain: "danang-naturals",
      publishNote: "Xuất bản giao diện mẫu Sợi Tự Nhiên Đà Nẵng",
      customDomain: {
        hostname: "danang.pending.test",
        expectStatus: "PENDING",
      },
      config: {
        theme: {
          bg_color: "#EEF2EA",
          surface_color: "#F9FBF6",
          text_color: "#1F2A22",
          accent_color: "#3F6B4F",
          accent_text_color: "#FFFFFF",
          font_family: "ibm-plex-sans",
          logo_url: "/banners/campaign-green-fiber.jpg",
          banner_url: "/banners/campaign-office.jpg",
          brand_name: "Sợi Tự Nhiên Đà Nẵng",
          tagline: "Áo polo pique, quần short linen và đồ lót sợi tre thoáng mát cho miền Trung nắng gió",
        },
        sections: [
          {
            id: "dn-hero",
            type: "hero",
            visible: true,
            props: {
              eyebrow: "Sợi thực vật từ Đà Nẵng",
              title: "Lanh, tre và cotton pique cho ngày nắng",
              subtitle: ensureSampleShopLabel(
                "Chất liệu sợi thực vật thoáng khí như lanh pha bông và sợi tre thiên nhiên, nhuộm tông trung tính dễ phối từ công sở đến cuối tuần."
              ),
              image_url: "/banners/campaign-office.jpg",
              cta_label: "Xem đồ sợi tự nhiên",
              cta_href: "/products",
            },
          },
          {
            id: "dn-collection",
            type: "collection",
            visible: true,
            props: {
              title: "Polo Pique và Short Linen",
              subtitle: "Thoáng nhẹ cho công sở mùa nóng và du lịch cuối tuần.",
              collection_slug: "cong-so-soi-tu-nhien",
              category_slug: "ao-polo",
              image_url: "/banners/campaign-green-fiber.jpg",
              limit: 3,
            },
          },
          {
            id: "dn-featured",
            type: "featured_products",
            visible: true,
            props: {
              title: "Được chọn nhiều tại xưởng Hòa Khánh",
              subtitle: "Polo cotton pique chải kỹ, short linen pha cotton và combo đồ lót sợi tre.",
              product_ids: daNangProductIds,
              limit: 4,
            },
          },
          {
            id: "dn-text",
            type: "text",
            visible: true,
            props: {
              title: "Giặt mềm enzyme, chạm dịu từ lần mặc đầu",
              body: ensureSampleShopLabel(
                "Sợi Tự Nhiên Đà Nẵng làm việc với Xưởng Sợi Tự Nhiên Miền Trung tại Khu công nghiệp Hòa Khánh. Sợi lanh và sợi tre được giặt mềm bằng enzyme sinh học, nẹp cổ polo và bo tay dệt rib 1:1 được kiểm tra độ thẳng sau khi hấp hơi, và từng lô sợi được hút ẩm, cân lại trọng lượng trước khi xuất kho."
              ),
              align: "center",
            },
          },
          {
            id: "dn-vouchers",
            type: "voucher_strip",
            visible: true,
            props: {
              title: "Ưu đãi của Sợi Tự Nhiên",
              subtitle: "Lưu mã giảm giá của cửa hàng và áp dụng ngay tại bước thanh toán.",
              limit: 3,
            },
          },
          {
            id: "dn-policies",
            type: "policies",
            visible: true,
            props: {
              title: "Mua sắm an tâm",
              items: [
                {
                  heading: "Đổi trả miễn phí 7 ngày",
                  detail: "Đổi size hai chiều tận nơi cho sản phẩm còn nguyên tem mác.",
                },
                {
                  heading: "Giao nhanh nội thành Đà Nẵng",
                  detail: "Giao nhanh nội thành Đà Nẵng trong 3 giờ, gửi từ kho số 76 đường Bạch Đằng, Phường Hải Châu.",
                },
                {
                  heading: "Miễn phí vận chuyển từ 229.000₫",
                  detail: "Đơn hàng của cửa hàng từ 229.000₫ được miễn phí giao tiêu chuẩn.",
                },
              ],
            },
          },
        ],
      },
    },
    {
      mockShopId: "shop-ha-noi",
      subdomain: "hanoi-knit",
      publishNote: "Xuất bản giao diện mẫu Dệt Kim Hà Nội",
      customDomain: {
        hostname: "hanoi-knit.verified.test",
        expectStatus: "ACTIVE",
      },
      config: {
        theme: {
          bg_color: "#2B1A1E",
          surface_color: "#3A2328",
          text_color: "#F7EDE8",
          accent_color: "#E9B949",
          accent_text_color: "#2B1A1E",
          font_family: "plus-jakarta-sans",
          logo_url: "/atmosphere/cotton-twill-slate.jpg",
          banner_url: "/atmosphere/jacquard-loom-poster.jpg",
          brand_name: "Dệt Kim Hà Nội",
          tagline: "Áo polo dệt kim, jogger nỉ chân cua và tất cotton gân theo tay nghề dệt kim miền Bắc",
        },
        sections: [
          {
            id: "hn-banner",
            type: "banner",
            visible: true,
            props: {
              title: "Dệt kim và nỉ chân cua 320gsm",
              subtitle: ensureSampleShopLabel(
                "Đứng phom cho tiết trời mát và môi trường điều hòa."
              ),
              image_url: "/atmosphere/jacquard-loom-poster.jpg",
              cta_label: "Xem bộ sưu tập",
              cta_href: "/products",
            },
          },
          {
            id: "hn-featured",
            type: "featured_products",
            visible: true,
            props: {
              title: "Hàng dệt kim tiêu biểu",
              subtitle: "Cổ polo đứng dáng, bo gấu jogger dày dặn và tất cotton chải kỹ nối mũi liền mạch.",
              product_ids: haNoiProductIds,
              limit: 4,
            },
          },
          {
            id: "hn-vouchers",
            type: "voucher_strip",
            visible: true,
            props: {
              title: "Mã giảm giá Dệt Kim Hà Nội",
              subtitle: "Áp dụng cho đơn hàng đặt trực tiếp tại cửa hàng.",
              limit: 2,
            },
          },
          {
            id: "hn-collection",
            type: "collection",
            visible: true,
            props: {
              title: "Tất cotton gân và thể thao",
              subtitle: "Nối mũi liền mạch, áp dụng chính sách bù lẻ chiếc thất lạc.",
              collection_slug: "combo-tat-cotton-ha-noi",
              category_slug: "tat-phu-kien",
              image_url: "/atmosphere/cotton-twill-slate.jpg",
              limit: 2,
            },
          },
          {
            id: "hn-text",
            type: "text",
            visible: true,
            props: {
              title: "Tay nghề dệt kim từ năm 2018",
              body: ensureSampleShopLabel(
                "Dệt Kim Hà Nội kế thừa tay nghề dệt kim truyền thống miền Bắc tại Xưởng Dệt kim truyền thống Minh Khai. Mắt dệt áo polo được soi trên bàn sáng, bo gấu jogger và cổ tất được thử giãn qua 500 nhịp kéo, và mũi tất được nối liền mạch, rà kim loại trước khi đóng hộp."
              ),
              align: "left",
            },
          },
          {
            id: "hn-policies",
            type: "policies",
            visible: true,
            props: {
              title: "Chính sách của cửa hàng",
              items: [
                {
                  heading: "Đổi trả miễn phí 7 ngày",
                  detail: "Đổi size hai chiều và bù lẻ chiếc tất thất lạc.",
                },
                {
                  heading: "Giao nhanh nội thành Hà Nội",
                  detail: "Giao nhanh nội thành Hà Nội trong 2 đến 4 giờ với đơn đặt trước 17:00.",
                },
                {
                  heading: "Miễn phí vận chuyển từ 199.000₫",
                  detail: "Đơn hàng của cửa hàng từ 199.000₫ được miễn phí giao tiêu chuẩn.",
                },
              ],
            },
          },
        ],
      },
    },
  ];
}

function applyTemplatesToShowcaseSpecs(specs, templatesByKey) {
  if (!templatesByKey || templatesByKey.size === 0) return 0;
  let applied = 0;

  for (const spec of specs) {
    const desiredSlug = SHOWCASE_SITE_TEMPLATES[spec.mockShopId];
    if (!desiredSlug) continue;
    const tpl = templatesByKey.get(desiredSlug.toLowerCase());
    const tplConfig = parseMaybeJson(tpl?.config);
    if (!tpl || !tplConfig || tplConfig.schema_version !== 2 || !tplConfig.layout || !tplConfig.pages) {
      continue;
    }

    const templateId = String(tpl.id || tpl.slug || tplConfig.template_id || desiredSlug).trim();
    const v2Theme = {
      ...spec.config.theme,
      ...(tplConfig.theme?.radius ? { radius: tplConfig.theme.radius } : {}),
      ...(tplConfig.theme?.density ? { density: tplConfig.theme.density } : {}),
    };

    spec.templateId = templateId;
    spec.archetype = String(tplConfig.layout.archetype || tpl.archetype || "").trim();
    spec.config = {
      schema_version: 2,
      template_id: templateId,
      theme: v2Theme,
      layout: structuredClone(tplConfig.layout),
      sections: spec.config.sections,
      pages: structuredClone(tplConfig.pages),
    };
    applied += 1;
  }

  return applied;
}

async function ensureCustomDomain(sellerToken, { hostname, expectStatus }, apiFn) {
  const targetHost = String(hostname ?? "").trim().toLowerCase();
  const desiredStatus = String(expectStatus ?? "").trim().toUpperCase();
  if (!targetHost) {
    throw new Error("ensureCustomDomain requires a non-empty hostname");
  }

  const listRes = await apiFn("GET", "/api/v1/seller/site/domains", {
    token: sellerToken,
  });
  const domains = Array.isArray(listRes.data?.domains) ? listRes.data.domains : [];

  let domain =
    domains.find((d) => String(d?.host ?? "").trim().toLowerCase() === targetHost) ?? null;
  let created = false;

  if (!domain) {
    const staleCustoms = domains.filter(
      (d) =>
        String(d?.kind ?? "").trim().toUpperCase() === "CUSTOM" &&
        String(d?.host ?? "").trim().toLowerCase() !== targetHost
    );
    for (const stale of staleCustoms) {
      await apiFn("DELETE", `/api/v1/seller/site/domains/${encodeURIComponent(stale.id)}`, {
        token: sellerToken,
        allowStatuses: [204],
      });
    }

    const addRes = await apiFn("POST", "/api/v1/seller/site/domains", {
      token: sellerToken,
      body: { hostname: targetHost },
    });
    domain = addRes.data?.domain ?? null;
    if (!domain?.id) {
      throw new Error(`POST /api/v1/seller/site/domains for ${targetHost} returned no domain`);
    }
    created = true;
  }

  const statusOf = (d) => String(d?.status ?? "").trim().toUpperCase();

  if (desiredStatus === "ACTIVE") {
    if (statusOf(domain) !== "ACTIVE") {
      const checkRes = await apiFn(
        "POST",
        `/api/v1/seller/site/domains/${encodeURIComponent(domain.id)}/check`,
        { token: sellerToken }
      );
      domain = checkRes.data?.domain ?? domain;
    }
    if (statusOf(domain) !== "ACTIVE") {
      throw new Error(
        `Custom domain ${targetHost} expected status ACTIVE, got ${domain?.status ?? "unknown"}`
      );
    }

    const activeHost = String(domain.host || targetHost).trim().toLowerCase();
    const byHostRes = await apiFn(
      "GET",
      `/api/v1/sites/by-host?host=${encodeURIComponent(activeHost)}`
    );
    if (byHostRes.data?.site?.status !== "PUBLISHED") {
      throw new Error(
        `GET /api/v1/sites/by-host?host=${activeHost} returned unexpected site status ${byHostRes.data?.site?.status ?? "missing"}`
      );
    }
    const primaryHost = String(byHostRes.data?.site?.primary_host || activeHost)
      .trim()
      .toLowerCase();
    return { created, domain, primaryHost };
  }

  if (desiredStatus === "PENDING" && statusOf(domain) !== "PENDING") {
    throw new Error(
      `Custom domain ${targetHost} expected status PENDING, got ${domain?.status ?? "unknown"}`
    );
  }

  return { created, domain, primaryHost: null };
}

export function buildShowcaseCollectionSpecs(productByStaticId) {
  const productUuid = (mockId) => productByStaticId.get(mockId)?.id ?? "";
  return [
    {
      mockShopId: "shop-bach-dang",
      slug: "cotton-220gsm-bach-dang",
      title: "Dòng áo thun Cotton Compact 220gsm",
      description:
        "Ba tông màu cơ bản trắng tinh, xám đá và xanh than dễ phối đồ đi làm lẫn dạo phố.",
      coverImageUrl: "/banners/fabric-closeup.jpg",
      productIds: [
        productUuid("prod-at-trang"),
        productUuid("prod-at-xamda"),
        productUuid("prod-at-xanhthan"),
      ].filter(Boolean),
    },
    {
      mockShopId: "shop-sai-gon",
      slug: "chay-bo-sai-gon",
      title: "Quần short chạy bộ và mặc hằng ngày",
      description:
        "Cạp giấu dây rút chắc chắn, túi khóa kéo sau lưng giữ gọn điện thoại và chìa khóa khi vận động.",
      coverImageUrl: "/banners/campaign-green-fiber.jpg",
      productIds: [
        productUuid("prod-short-run"),
        productUuid("prod-short-daily"),
        productUuid("prod-at-dryfit"),
        productUuid("prod-aokhoac-gio"),
      ].filter(Boolean),
    },
    {
      mockShopId: "shop-da-nang",
      slug: "cong-so-soi-tu-nhien",
      title: "Polo Pique và Short Linen",
      description: "Thoáng nhẹ cho công sở mùa nóng và du lịch cuối tuần.",
      coverImageUrl: "/banners/campaign-green-fiber.jpg",
      productIds: [
        productUuid("prod-polo-kem"),
        productUuid("prod-polo-xanhda"),
        productUuid("prod-short-linen"),
      ].filter(Boolean),
    },
    {
      mockShopId: "shop-ha-noi",
      slug: "combo-tat-cotton-ha-noi",
      title: "Tất cotton gân và thể thao",
      description: "Nối mũi liền mạch, áp dụng chính sách bù lẻ chiếc thất lạc.",
      coverImageUrl: "/models/model-tat-co-trung.jpg",
      productIds: [
        productUuid("prod-tat-cotrung"),
        productUuid("prod-tat-cothap"),
      ].filter(Boolean),
    },
  ];
}

/**
 * Ensures the 4 public shop collections referenced by showcase site `collection` sections exist
 * with matching products of each shop (idempotent across reruns).
 */
export async function seedShowcaseCollections({
  sellerByStaticShopId,
  productByStaticId,
  skippedShopIds = null,
  skipMissingShops = false,
  logger = console.warn,
  apiFn = apiRequest,
}) {
  const specs = buildShowcaseCollectionSpecs(productByStaticId);
  const result = { created: 0, existing: 0, updated: 0, collections: {} };

  for (const spec of specs) {
    const sellerEntry = resolveSeededApparelSeller(sellerByStaticShopId, spec.mockShopId, {
      stepLabel: `collection "${spec.slug}"`,
      skippedShopIds,
      skipMissingShops,
      missingErrorMessage: `Missing seeded shop for collection ${spec.slug} (${spec.mockShopId})`,
      logger,
    });
    if (!sellerEntry) continue;
    const res = await ensureShopCollection(sellerEntry.token, spec, apiFn);
    if (res.created) result.created += 1;
    else {
      result.existing += 1;
      if (res.updated) result.updated += 1;
    }
    result.collections[spec.slug] = res.collection;
  }

  return result;
}

/**
 * Seeds the 4 published storefront subdomain sites, upgrades them to schema_version=2 templates
 * when available, and optionally configures custom domains on hanoi-knit (ACTIVE) and danang-naturals (PENDING).
 */
export async function seedShowcaseSites({
  sellerByStaticShopId,
  productByStaticId,
  siteRootDomain = SITE_ROOT_DOMAIN,
  includeCustomDomains = true,
  skippedShopIds = null,
  skipMissingShops = false,
  logger = console.warn,
  apiFn = apiRequest,
  adminToken,
}) {
  const showcaseSiteSpecs = buildShowcaseSiteSpecs(productByStaticId);
  const templates = { skipped: true, available: 0, applied: 0 };

  const activeEntries = [];
  for (const spec of showcaseSiteSpecs) {
    const sellerEntry = resolveSeededApparelSeller(sellerByStaticShopId, spec.mockShopId, {
      stepLabel: `site "${spec.subdomain}"`,
      skippedShopIds,
      skipMissingShops,
      missingErrorMessage: `Missing seeded shop for site ${spec.subdomain} (${spec.mockShopId})`,
      logger,
    });
    if (sellerEntry) activeEntries.push({ spec, sellerEntry });
  }
  if (activeEntries.length === 0) {
    return { created: 0, existing: 0, templates, sites: {} };
  }

  const tplRes = await apiFn("GET", "/api/v1/site-templates", {
    allowStatuses: [404, 502, 503],
  });
  if (tplRes.status === 200 && Array.isArray(tplRes.data?.templates) && tplRes.data.templates.length > 0) {
    const templatesByKey = new Map();
    for (const tpl of tplRes.data.templates) {
      if (tpl?.slug) templatesByKey.set(String(tpl.slug).trim().toLowerCase(), tpl);
      if (tpl?.id) templatesByKey.set(String(tpl.id).trim().toLowerCase(), tpl);
    }
    templates.skipped = false;
    templates.available = tplRes.data.templates.length;
    templates.applied = applyTemplatesToShowcaseSpecs(
      activeEntries.map((entry) => entry.spec),
      templatesByKey
    );
  }

  const result = { created: 0, existing: 0, templates, sites: {} };
  for (const { spec, sellerEntry } of activeEntries) {
    const { created, site } = await ensurePublishedSite(
      sellerEntry.token,
      spec,
      siteRootDomain,
      apiFn,
      adminToken
    );
    if (created) result.created += 1;
    else result.existing += 1;

    const subdomainHost = `${spec.subdomain}.${siteRootDomain}`;
    const siteSummary = {
      shop_id: sellerEntry.backendShop.id,
      subdomain: spec.subdomain,
      primary_host: site.primary_host || subdomainHost,
      status: site.status || "PUBLISHED",
      schema_version: spec.config.schema_version ?? 1,
    };
    if (includeCustomDomains && spec.customDomain) {
      const custom = await ensureCustomDomain(sellerEntry.token, spec.customDomain, apiFn);
      siteSummary.custom_domain = custom.domain.host || spec.customDomain.hostname;
      siteSummary.custom_domain_status = custom.domain.status;
      if (custom.primaryHost) {
        siteSummary.primary_host = custom.primaryHost;
      } else if (spec.customDomain.expectStatus === "PENDING") {
        siteSummary.primary_host = subdomainHost;
      }
    }
    result.sites[spec.subdomain] = siteSummary;
  }

  return result;
}

/**
 * Configures dev-only custom domains on hanoi-knit (ACTIVE) and danang-naturals (PENDING) for the hoat-dong layer.
 */
export async function seedShowcaseCustomDomains({
  sellerByStaticShopId,
  siteRootDomain = SITE_ROOT_DOMAIN,
  skippedShopIds = null,
  skipMissingShops = false,
  logger = console.warn,
  apiFn = apiRequest,
}) {
  const specs = buildShowcaseSiteSpecs(new Map()).filter((s) => Boolean(s.customDomain));
  const result = { created: 0, existing: 0, domains: {} };
  for (const spec of specs) {
    const sellerEntry = resolveSeededApparelSeller(sellerByStaticShopId, spec.mockShopId, {
      stepLabel: `custom domain "${spec.customDomain.hostname}"`,
      skippedShopIds,
      skipMissingShops,
      logger,
    });
    if (!sellerEntry) continue;
    const custom = await ensureCustomDomain(sellerEntry.token, spec.customDomain, apiFn);
    if (custom.created) result.created += 1;
    else result.existing += 1;
    result.domains[spec.subdomain] = {
      host: custom.domain.host || spec.customDomain.hostname,
      status: custom.domain.status,
      primary_host: custom.primaryHost || `${spec.subdomain}.${siteRootDomain}`,
    };
  }
  return result;
}

/**
 * Seeds Chat auto-reply configs and realistic 3-message Vietnamese threads on
 * `shop-bach-dang` and `shop-sai-gon` for the demo buyer. Gracefully skips on 404/502/503.
 */
export async function seedChatSampleData({
  buyerToken,
  sellerByStaticShopId,
  productByStaticId,
  siteRootDomain = SITE_ROOT_DOMAIN,
  skippedShopIds = null,
  skipMissingShops = false,
  logger = console.warn,
  apiFn = apiRequest,
}) {
  const probe = await apiFn("GET", "/api/v1/chat/conversations?page=1&page_size=1", {
    token: buyerToken,
    allowStatuses: [404, 502, 503],
  });
  if (probe.status !== 200) {
    return { skipped: true, status: probe.status, created: 0, existing: 0 };
  }

  const result = {
    skipped: false,
    created: 0,
    existing: 0,
    autoRepliesConfigured: 0,
    autoRepliesReused: 0,
    messagesSent: 0,
    shops: {},
  };

  const chatSeeds = [
    {
      mockShopId: "shop-bach-dang",
      subSlug: "bachdang-cotton",
      mockProductId: "prod-at-trang",
      autoReply: {
        enabled: true,
        greeting_message:
          "Xin chào bạn đã ghé Xưởng Dệt Bạch Đằng! Xưởng may trực tiếp tại Hải Phòng sẽ hỗ trợ bạn ngay trong ít phút.",
        offline_enabled: true,
        offline_message:
          "Hiện đang ngoài giờ làm việc (8:00–22:00). Bạn để lại chiều cao, cân nặng hoặc mẫu áo quan tâm, xưởng sẽ phản hồi đầu giờ sáng mai nhé!",
        work_start_hour: 8,
        work_end_hour: 22,
        timezone: "Asia/Ho_Chi_Minh",
        cooldown_minutes: 30,
        keyword_rules: [
          {
            keywords: ["size", "kích cỡ", "chọn cỡ", "cân nặng", "chiều cao"],
            reply:
              "Áo thun Cotton Compact 220gsm chuẩn phom Regular Fit: size M (55–64kg), size L (65–74kg), size XL (75–84kg). Nếu thích mặc rộng vai bạn tăng thêm 1 size nhé!",
          },
          {
            keywords: ["đổi trả", "đổi size", "bảo hành", "hoàn tiền"],
            reply:
              "Xưởng hỗ trợ đổi size miễn phí hai chiều tận nhà trong 7 ngày khi sản phẩm còn nguyên tem mác và chưa qua giặt tẩy.",
          },
          {
            keywords: ["giao hàng", "ship", "vận chuyển", "bao lâu"],
            reply:
              "Đơn hàng xuất từ kho Hải Phòng trong ngày, giao tiêu chuẩn liên tỉnh toàn quốc 1–3 ngày và hỗ trợ đồng kiểm khi nhận hàng.",
          },
        ],
      },
      buyerQuestion:
        "Chào xưởng, mình cao 1m72 nặng 68kg mặc áo thun Cotton Compact 220gsm size nào vừa vặn ạ? Vải có bị co rút sau khi giặt máy không?",
      sellerReply:
        "Chào bạn Quân! Với chiều cao 1m72 nặng 68kg bạn mặc size L là đứng vai gọn đẹp nhất ạ. Vải Cotton Compact 220gsm đã qua 3 chu kỳ xử lý chống co rút trước khi cắt rập nên độ co dưới 2%, bạn yên tâm giặt máy nhé.",
    },
    {
      mockShopId: "shop-sai-gon",
      subSlug: "saigon-basics",
      mockProductId: "prod-at-dryfit",
      autoReply: {
        enabled: true,
        greeting_message:
          "Chào bạn đến với Kho Basic Sài Gòn! Cần tư vấn đồ chạy bộ Dry-Fit hay giao nhanh nội thành TP.HCM bạn cứ nhắn nhé.",
        offline_enabled: true,
        offline_message:
          "Kho Basic Sài Gòn làm việc từ 8:00–22:00 hằng ngày. Bạn để lại thông tin mẫu đồ tập và cỡ mong muốn, đội ngũ sẽ phản hồi sớm nhất!",
        work_start_hour: 8,
        work_end_hour: 22,
        timezone: "Asia/Ho_Chi_Minh",
        cooldown_minutes: 30,
        keyword_rules: [
          {
            keywords: ["size", "kích cỡ", "chọn cỡ", "cân nặng"],
            reply:
              "Đồ chạy bộ Dry-Fit 145gsm co giãn 4 chiều: size M (55–64kg), size L (65–74kg), size XL (75–85kg). Nhắn chiều cao và cân nặng để shop gợi ý cỡ chuẩn nhé!",
          },
          {
            keywords: ["đổi trả", "đổi size", "hoàn hàng"],
            reply:
              "Shop hỗ trợ đổi size tận nhà trong 7 ngày nếu mặc chưa vừa vai hoặc chiều dài ống quần, xử lý nhanh trong 24 giờ.",
          },
          {
            keywords: ["giao hàng", "ship", "vận chuyển", "hỏa tốc"],
            reply:
              "Đơn nội thành TP.HCM đặt trước 17:00 hỗ trợ giao nhanh 2–4 giờ từ kho An Khánh; giao liên tỉnh toàn quốc 2–3 ngày.",
          },
        ],
      },
      buyerQuestion:
        "Shop ơi áo thun thể thao Dry-Fit này chạy bộ buổi sáng trời nắng có nhanh khô không ạ? Giao ra Hà Nội mất khoảng mấy ngày?",
      sellerReply:
        "Chào bạn! Áo dùng sợi Micro-mesh 145gsm thoát ẩm rất nhanh, phơi gió khoảng 45 phút là khô ráo và đường may phẳng giảm ma sát khi chạy dài. Giao từ TP.HCM ra Hà Nội mất khoảng 2–3 ngày ạ.",
    },
  ];

  for (const cfg of chatSeeds) {
    const sellerEntry = resolveSeededApparelSeller(sellerByStaticShopId, cfg.mockShopId, {
      stepLabel: `chat thread "${cfg.subSlug}"`,
      skippedShopIds,
      skipMissingShops,
      logger,
    });
    const prod = productByStaticId.get(cfg.mockProductId);
    if (!sellerEntry || !prod) continue;

    const arGet = await apiFn("GET", "/api/v1/seller/chat/auto-reply", {
      token: sellerEntry.token,
    });
    const alreadyEnabled = Boolean(arGet.data?.config?.enabled);
    if (!alreadyEnabled) {
      await apiFn("PUT", "/api/v1/seller/chat/auto-reply", {
        token: sellerEntry.token,
        body: cfg.autoReply,
      });
      result.autoRepliesConfigured += 1;
    } else {
      result.autoRepliesReused += 1;
    }

    const siteHost = `${cfg.subSlug}.${siteRootDomain}`;
    const convRes = await apiFn("POST", "/api/v1/chat/conversations", {
      token: buyerToken,
      body: {
        shop_id: sellerEntry.backendShop.id,
        site_host: siteHost,
      },
    });
    const conv = convRes.data?.conversation;
    if (!conv?.id) {
      throw new Error(`POST /api/v1/chat/conversations for ${cfg.subSlug} returned no conversation`);
    }

    const msgListRes = await apiFn(
      "GET",
      `/api/v1/chat/conversations/${encodeURIComponent(conv.id)}/messages?limit=20`,
      { token: buyerToken }
    );
    const existingItems = Array.isArray(msgListRes.data?.items) ? msgListRes.data.items : [];
    if (existingItems.length === 0) {
      const messagesToSend = [
        {
          token: buyerToken,
          body: {
            kind: "text",
            body: cfg.buyerQuestion,
            client_msg_id: `seed-chat-${cfg.subSlug}-1`,
          },
        },
        {
          token: buyerToken,
          body: {
            kind: "product",
            ref_id: prod.id,
            body: prod.name,
            metadata: {
              product_id: prod.id,
              name: prod.name,
              price_vnd: Math.trunc(prod.min_price_vnd ?? prod.skus?.[0]?.price_vnd ?? 0),
              image_url: prod.images?.[0] ?? "",
            },
            client_msg_id: `seed-chat-${cfg.subSlug}-2`,
          },
        },
        {
          token: sellerEntry.token,
          body: {
            kind: "text",
            body: cfg.sellerReply,
            client_msg_id: `seed-chat-${cfg.subSlug}-3`,
          },
        },
      ];
      for (const msg of messagesToSend) {
        await apiFn(
          "POST",
          `/api/v1/chat/conversations/${encodeURIComponent(conv.id)}/messages`,
          { token: msg.token, body: msg.body }
        );
        result.messagesSent += 1;
      }
      result.created += 1;
    } else {
      result.existing += 1;
    }

    result.shops[cfg.subSlug] = { conversation_id: conv.id };
  }

  return result;
}

/**
 * Seeds SHOP-scoped vouchers for the 4 legacy showcase shops (belongs to the trung-bay layer).
 * Platform & freeship vouchers remain in the hoat-dong layer.
 */
export async function seedLegacyShopVouchers({
  vouchers,
  sellerByStaticShopId,
  skippedShopIds = null,
  skipMissingShops = false,
  nowMs = Date.now(),
  logger = console.warn,
  apiFn = apiRequest,
}) {
  const shopVouchers = (vouchers || []).filter(
    (v) => String(v?.scope || "").trim().toLowerCase() === "shop"
  );
  const voucherStartsAt = new Date(nowMs - 60 * 60 * 1000).toISOString();
  const minVoucherEndMs = nowMs + 30 * 24 * 60 * 60 * 1000;
  const existingByShop = new Map();
  let created = 0;
  let existing = 0;

  for (const v of shopVouchers) {
    const sellerEntry = resolveSeededApparelSeller(sellerByStaticShopId, v.shopId, {
      stepLabel: `legacy shop voucher ${v.code}`,
      skippedShopIds,
      skipMissingShops,
      missingErrorMessage: `No seller found for legacy shop voucher ${v.code} (${v.shopId})`,
      logger,
    });
    if (!sellerEntry) continue;
    if (!existingByShop.has(v.shopId)) {
      const listRes = await apiFn("GET", "/api/v1/seller/vouchers?include_inactive=true", {
        token: sellerEntry.token,
      });
      const list = Array.isArray(listRes.data?.vouchers) ? listRes.data.vouchers : [];
      const map = new Map();
      for (const item of list) {
        if (String(item?.status || "").trim().toUpperCase() === "DELETED") continue;
        const codeUpper = String(item?.code || "").trim().toUpperCase();
        if (codeUpper) map.set(codeUpper, item);
      }
      existingByShop.set(v.shopId, map);
      if (!(sellerEntry.voucherByCode instanceof Map)) {
        sellerEntry.voucherByCode = new Map(map);
      } else {
        for (const [k, val] of map) sellerEntry.voucherByCode.set(k, val);
      }
    }

    const codeUpper = String(v.code || "").trim().toUpperCase();
    const shopExisting = existingByShop.get(v.shopId);
    if (shopExisting.has(codeUpper)) {
      existing += 1;
      continue;
    }

    const parsedEnd = Date.parse(v.expiresAt);
    const endsAt = new Date(
      Math.max(Number.isFinite(parsedEnd) ? parsedEnd : 0, minVoucherEndMs)
    ).toISOString();

    const payload = {
      code: v.code,
      name: v.title,
      scope: "SHOP",
      discount_type: String(v.discountType).toUpperCase(),
      value_vnd: v.discountType === "fixed" ? v.discountValue : 0,
      discount_percent: v.discountType === "percent" ? v.discountValue : 0,
      max_discount_vnd: v.discountType === "percent" ? v.maxDiscount || 0 : 0,
      min_order_vnd: v.minOrderValue,
      quota: v.totalUses,
      per_user_limit: 5,
      budget_vnd: 0,
      starts_at: voucherStartsAt,
      ends_at: endsAt,
    };

    const createRes = await apiFn("POST", "/api/v1/seller/vouchers", {
      token: sellerEntry.token,
      body: payload,
      allowStatuses: [409],
    });
    if (createRes.status === 409) {
      const refetchRes = await apiFn("GET", "/api/v1/seller/vouchers?include_inactive=true", {
        token: sellerEntry.token,
      });
      const refetched = Array.isArray(refetchRes.data?.vouchers) ? refetchRes.data.vouchers : [];
      for (const item of refetched) {
        if (String(item?.status || "").trim().toUpperCase() === "DELETED") continue;
        const itemCode = String(item?.code || "").trim().toUpperCase();
        if (itemCode) {
          shopExisting.set(itemCode, item);
          sellerEntry.voucherByCode.set(itemCode, item);
        }
      }
      existing += 1;
    } else {
      const createdVoucher = createRes.data?.voucher || payload;
      shopExisting.set(codeUpper, createdVoucher);
      sellerEntry.voucherByCode.set(codeUpper, createdVoucher);
      created += 1;
    }
  }

  return { created, existing };
}

/**
 * Builds tools/seed/.cache/catalog-image-pool.json = { "<leaf slug>": [url...] }:
 * - Fashion leaves (thoi-trang): static /products/... and /models/... URLs from the 18 legacy products.
 * - Other leaves: cached WebP images of vertical showcase products uploaded sequentially to the 5th catalog shop.
 * Leaves with no available images are omitted.
 */
export async function buildCatalogImagePool({
  legacyProducts = [],
  legacyCategories = [],
  verticalSpecs = [],
  imagesManifest = null,
  imageDir = SEED_IMAGE_DIR,
  profile,
  catalogSellerToken,
  poolFilePath = CATALOG_IMAGE_POOL_PATH,
  uploadImageFn = uploadImage,
  apiFn = apiRequest,
}) {
  const allowFallback = profile === "dev";
  const fallbackImageKeys = new Set();
  const urlsByLeaf = new Map();
  const addUrl = (leaf, url) => {
    const cleanLeaf = String(leaf || "").trim();
    const cleanUrl = String(url || "").trim();
    if (!cleanLeaf || !cleanUrl) return;
    if (!urlsByLeaf.has(cleanLeaf)) urlsByLeaf.set(cleanLeaf, new Set());
    urlsByLeaf.get(cleanLeaf).add(cleanUrl);
  };

  const keysByLeaf = new Map();
  const uniqueKeys = [];
  const seenKeys = new Set();
  const warnedSkippedKeys = new Set();

  const enqueueImageKey = (leafSlug, raw) => {
    if (!leafSlug || typeof raw !== "string") return;
    const key = stripImgPrefix(raw);
    if (!key || key.startsWith("/") || key.startsWith("http")) return;
    let filePath;
    try {
      ({ filePath } = resolveImageFilePath(key, imageDir));
    } catch (err) {
      if (!warnedSkippedKeys.has(key)) {
        warnedSkippedKeys.add(key);
        console.warn(
          `  [warn] buildCatalogImagePool: skipping invalid image key "${key}" (leaf=${leafSlug}): ${err?.message || err}`
        );
      }
      return;
    }
    if (!existsSync(filePath)) {
      const inManifest =
        imagesManifest != null &&
        typeof imagesManifest === "object" &&
        Object.prototype.hasOwnProperty.call(imagesManifest, key);
      if (allowFallback && inManifest) {
        fallbackImageKeys.add(key);
      } else {
        if (!warnedSkippedKeys.has(key)) {
          warnedSkippedKeys.add(key);
          console.warn(
            `  [warn] buildCatalogImagePool: skipping missing cached image "${key}" (leaf=${leafSlug}): ${filePath}`
          );
        }
        return;
      }
    }
    if (!keysByLeaf.has(leafSlug)) keysByLeaf.set(leafSlug, new Set());
    keysByLeaf.get(leafSlug).add(key);
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      uniqueKeys.push(key);
    }
  };

  // 1. Apparel showcase products -> static /products/... & /models/... URLs or cached `img:` keys per leaf.
  for (const prod of legacyProducts || []) {
    let leafSlug = "";
    try {
      leafSlug = resolveLegacyProductCategorySlug(prod, legacyCategories);
    } catch {
      leafSlug = String(prod?.categorySlug || "").trim();
    }
    if (!leafSlug) continue;
    const candidates = [
      prod.image,
      prod.onModelImage,
      ...(Array.isArray(prod.gallery) ? prod.gallery : []),
      ...(Array.isArray(prod.colors) ? prod.colors.map((c) => c?.image) : []),
    ];
    for (const u of candidates) {
      if (typeof u !== "string") continue;
      const trimmed = u.trim();
      if (trimmed.startsWith("/products/") || trimmed.startsWith("/models/")) {
        addUrl(leafSlug, trimmed);
      } else if (trimmed.startsWith("img:")) {
        enqueueImageKey(leafSlug, trimmed);
      }
    }
  }

  // 2. Vertical showcase products -> cached image keys per leaf, uploaded sequentially to catalog shop.
  for (const shopSpec of verticalSpecs || []) {
    for (const prod of shopSpec?.products || []) {
      const leafSlug = String(prod?.category_slug || "").trim();
      if (!leafSlug) continue;
      const rawKeys = [
        ...(Array.isArray(prod.images) ? prod.images : []),
        ...(Array.isArray(prod.skus) ? prod.skus.map((s) => s?.image) : []),
      ];
      for (const raw of rawKeys) {
        enqueueImageKey(leafSlug, raw);
      }
    }
  }

  const uploadedUrlByKey = new Map();
  for (const key of uniqueKeys) {
    const url = await uploadImageFn(apiFn, catalogSellerToken, key, imageDir, {
      allowFallback,
      manifest: imagesManifest,
      onFallback: (k) => fallbackImageKeys.add(k),
    });
    uploadedUrlByKey.set(key, url);
  }
  for (const [leafSlug, keySet] of keysByLeaf) {
    for (const key of keySet) {
      const url = uploadedUrlByKey.get(key);
      if (url) addUrl(leafSlug, url);
    }
  }

  const pool = {};
  let urlCount = 0;
  for (const leafSlug of [...urlsByLeaf.keys()].sort()) {
    const urls = [...urlsByLeaf.get(leafSlug)];
    if (urls.length === 0) continue;
    pool[leafSlug] = urls;
    urlCount += urls.length;
  }

  mkdirSync(dirname(poolFilePath), { recursive: true });
  writeFileSync(poolFilePath, `${JSON.stringify(pool, null, 2)}\n`, "utf8");

  const fallbackImages = [...fallbackImageKeys].sort();

  return {
    pool,
    poolFilePath,
    leafCount: Object.keys(pool).length,
    urlCount,
    uploadedCount: uniqueKeys.length,
    fallbackImages,
    fallbackImageCount: fallbackImages.length,
  };
}

export function buildCatalogGenFlags({
  sellerEmail,
  sellerPassword,
  adminEmail = ADMIN_EMAIL,
  adminPassword = ADMIN_PASSWORD,
  remaining,
  catalogSeed,
  imagePoolPath,
}) {
  const flags = [
    "--mode=grpc",
    `--seller-emails=${sellerEmail}`,
    `--seller-password=${sellerPassword}`,
    `--admin-email=${adminEmail}`,
    `--admin-password=${adminPassword}`,
    `--count=${remaining}`,
    "--concurrency=24",
    "--approve=true",
    `--seed=${catalogSeed}`,
  ];
  if (imagePoolPath) {
    flags.push(`--image-pool=${imagePoolPath}`);
  }
  return flags;
}

function resolveGoModCache() {
  if (process.env.GOMODCACHE?.trim()) return process.env.GOMODCACHE.trim();
  const res = spawnSync("go", ["env", "GOMODCACHE"], { encoding: "utf8" });
  if (res.status === 0 && res.stdout?.trim()) {
    return res.stdout.trim();
  }
  return resolve(homedir(), "go/pkg/mod");
}

function hasDockerCompose() {
  const res = spawnSync("docker", ["compose", "version"], { stdio: "ignore" });
  return res.status === 0;
}

/**
 * Counts all approved catalog products (APPROVED + OUT_OF_STOCK), strictly excluding
 * PENDING, REJECTED, and HIDDEN.
 * Gateway /api/v1/admin/products accepts a single status enum per request
 * (services/gateway/internal/router/handlers_product.go:260,957), so we issue 2 parallel page_size=1 queries.
 */
export async function countApprovedCatalogProducts(adminToken, apiFn = apiRequest) {
  const [approvedRes, outOfStockRes] = await Promise.all([
    apiFn("GET", "/api/v1/admin/products?status=APPROVED&page=1&page_size=1", {
      token: adminToken,
    }),
    apiFn("GET", "/api/v1/admin/products?status=OUT_OF_STOCK&page=1&page_size=1", {
      token: adminToken,
    }),
  ]);
  const approved = Math.trunc(approvedRes.data?.total ?? 0);
  const outOfStock = Math.trunc(outOfStockRes.data?.total ?? 0);
  return approved + outOfStock;
}

export async function seedLargeCatalog({
  adminToken,
  catalogSeller,
  catalogSellerToken,
  targetCount,
  legacyProducts = [],
  legacyCategories = [],
  verticalSpecs = [],
  imagesManifest = null,
  profile,
  apiFn = apiRequest,
  buildPoolFn = buildCatalogImagePool,
  hasDockerComposeFn = hasDockerCompose,
  spawnFn = spawnSync,
}) {
  const existingTotal = await countApprovedCatalogProducts(adminToken, apiFn);

  if (targetCount <= 0) {
    console.log(
      `  [catalog] disabled (SEED_CATALOG_COUNT=0; current approved+out_of_stock products: ${existingTotal})`
    );
    return { action: "disabled", target: 0, existing: existingTotal, total_after: existingTotal };
  }
  if (existingTotal >= targetCount) {
    console.log(
      `  [catalog] reused (${existingTotal} >= ${targetCount} approved+out_of_stock products; skipping catalog-gen)`
    );
    return { action: "reused", target: targetCount, existing: existingTotal, total_after: existingTotal };
  }

  const poolRes = await buildPoolFn({
    legacyProducts,
    legacyCategories,
    verticalSpecs,
    imagesManifest,
    imageDir: SEED_IMAGE_DIR,
    profile,
    catalogSellerToken,
    poolFilePath: CATALOG_IMAGE_POOL_PATH,
    apiFn,
  });
  console.log(
    `  [catalog] built image pool (${poolRes.leafCount} leaves, ${poolRes.urlCount} urls, ${poolRes.uploadedCount} uploaded) -> ${poolRes.poolFilePath}`
  );

  const remaining = targetCount - existingTotal;
  const catalogSeed = existingTotal > 18 ? 20261121 + existingTotal : 20261121;
  const explicitHostGRPC = envStr("SEED_CATALOG_HOST_GRPC_ADDR");
  const useDockerCompose = !explicitHostGRPC && hasDockerComposeFn();

  const poolArg = useDockerCompose
    ? `/src/${relative(REPO_ROOT, poolRes.poolFilePath).replace(/\\/g, "/")}`
    : poolRes.poolFilePath;

  const commonFlags = buildCatalogGenFlags({
    sellerEmail: catalogSeller.email,
    sellerPassword: catalogSeller.password,
    adminEmail: ADMIN_EMAIL,
    adminPassword: ADMIN_PASSWORD,
    remaining,
    catalogSeed,
    imagePoolPath: poolArg,
  });

  let proc;
  let runnerMode;
  if (useDockerCompose) {
    runnerMode = "docker-compose-e2e";
    const uid = typeof process.getuid === "function" ? process.getuid() : 1000;
    const gid = typeof process.getgid === "function" ? process.getgid() : 1000;
    const goModCache = resolveGoModCache();
    const composeGateway = envStr("SEED_CATALOG_GATEWAY_URL", "http://gateway:8080");
    const composeGRPC = envStr("SEED_CATALOG_GRPC_ADDR", "product:50052");

    console.log(
      `==> Seeding ${remaining} catalog products via docker compose e2e (seller=${catalogSeller.email}, grpc=${composeGRPC})`
    );
    proc = spawnFn(
      "docker",
      [
        "compose",
        "--profile",
        "e2e",
        "run",
        "--rm",
        "-T",
        "--no-deps",
        "--user",
        `${uid}:${gid}`,
        "-w",
        "/src/tools/catalog-gen",
        "-e",
        "CGO_ENABLED=0",
        "-e",
        "HOME=/tmp",
        "-e",
        "GOCACHE=/tmp/go-build",
        "e2e",
        "go",
        "run",
        "./cmd/catalog-gen",
        `--product-grpc-addr=${composeGRPC}`,
        `--gateway-url=${composeGateway}`,
        ...commonFlags,
      ],
      {
        cwd: REPO_ROOT,
        env: { ...process.env, GOMODCACHE: goModCache },
        encoding: "utf8",
        stdio: ["ignore", "pipe", "inherit"],
        maxBuffer: 16 * 1024 * 1024,
      }
    );
  } else {
    runnerMode = "direct-go-run";
    const directGRPC = explicitHostGRPC || "localhost:50052";
    console.log(
      `==> Seeding ${remaining} catalog products via direct go run (seller=${catalogSeller.email}, grpc=${directGRPC})`
    );
    proc = spawnFn(
      "go",
      [
        "run",
        "./cmd/catalog-gen",
        `--product-grpc-addr=${directGRPC}`,
        `--gateway-url=${GATEWAY_URL}`,
        ...commonFlags,
      ],
      {
        cwd: resolve(REPO_ROOT, "tools/catalog-gen"),
        env: process.env,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "inherit"],
        maxBuffer: 16 * 1024 * 1024,
      }
    );
  }

  if (proc.error) {
    throw new Error(`Failed to invoke catalog-gen (${runnerMode}): ${proc.error.message}`);
  }
  if (proc.status !== 0) {
    throw new Error(
      `catalog-gen (${runnerMode}) exited with code ${proc.status}: ${(proc.stdout || "").slice(-500)}`
    );
  }

  const totalAfter = await countApprovedCatalogProducts(adminToken, apiFn);
  const fallbackImages = Array.isArray(poolRes?.fallbackImages) ? poolRes.fallbackImages : [];
  return {
    action: "generated",
    runner: runnerMode,
    target: targetCount,
    existing: existingTotal,
    requested: remaining,
    total_after: totalAfter,
    fallbackImages,
    fallbackImageCount: fallbackImages.length,
  };
}

export function reportFallbackImagesUsed(fallbackImageKeys, { logger = console.warn } = {}) {
  const unique = [...new Set(fallbackImageKeys || [])];
  if (unique.length === 0) return false;
  logger(
    `[warn] Đã dùng ${unique.length} ảnh thay thế PNG một màu do thiếu cache ảnh cục bộ (hồ sơ dev). Để dùng ảnh thật, chạy: PIXABAY_API_KEY=<khóa_api> node tools/seed/fetch-images.mjs (và chạy make demo-reset nếu đã seed trước đó).`
  );
  return true;
}

export function reportSkippedShowcaseShops(
  { failedApparelShops = [], failedVerticalShops = [] } = {},
  { logger = console.error } = {}
) {
  const apparel = Array.isArray(failedApparelShops) ? failedApparelShops : [];
  const vertical = Array.isArray(failedVerticalShops) ? failedVerticalShops : [];
  if (apparel.length === 0 && vertical.length === 0) return false;
  if (apparel.length > 0) {
    logger("\nApparel shops skipped due to missing images:");
    for (const f of apparel) {
      logger(`  - ${f.slug}: ${(f.missingKeys || []).join(", ")}`);
    }
  }
  if (vertical.length > 0) {
    logger("\nVertical shops skipped due to missing images:");
    for (const f of vertical) {
      logger(`  - ${f.slug}: ${(f.missingKeys || []).join(", ")}`);
    }
  }
  return true;
}

export function reportFailedVerticalShops(verticalResult, { logger = console.error } = {}) {
  return reportSkippedShowcaseShops(
    {
      failedApparelShops: verticalResult?.failedApparelShops,
      failedVerticalShops: verticalResult?.failedShops,
    },
    { logger }
  );
}

export function guardActivityAgainstFailedVerticalShops(
  verticalResult,
  layers,
  { logger = console.error } = {}
) {
  if (!layers?.has?.("hoat-dong")) return;
  if (reportFailedVerticalShops(verticalResult, { logger })) {
    const apparel = Array.isArray(verticalResult?.failedApparelShops)
      ? verticalResult.failedApparelShops
      : [];
    const vertical = Array.isArray(verticalResult?.failedShops) ? verticalResult.failedShops : [];
    const all = [...apparel, ...vertical];
    const slugs = all.map((f) => f.slug).join(", ");
    const kind =
      apparel.length > 0 && vertical.length === 0
        ? "apparel"
        : apparel.length === 0
          ? "vertical"
          : "showcase";
    throw new Error(
      `Cannot run hoat-dong layer because ${all.length} ${kind} shop(s) were skipped due to missing images: ${slugs}`
    );
  }
}

async function main() {
  const { profile, layers, passwordsFile, adminEmail, adminPassword } = validateSeedConfig();
  const prodPasswordStore = profile === "prod" ? createProdPasswordStore(passwordsFile) : null;
  const getSellerPassword = async (email) =>
    prodPasswordStore ? prodPasswordStore.getPassword(email) : SELLER_DEMO_PASSWORD;

  console.log(
    `NexusMart seed starting against ${GATEWAY_URL} (Mailpit: ${MAILPIT_URL}, profile=${profile}, layers=${[...layers].join(",")})`
  );

  // 1. Admin bootstrap login (+ shipping directory when needed).
  const adminSession = await login(adminEmail, adminPassword);
  const adminToken = adminSession.token;
  console.log(`Admin authenticated: ${adminSession.user.email} (${adminSession.user.role})`);

  const shippingDir = new ShippingDirectory();
  if (layers.has("trung-bay") || layers.has("hoat-dong")) {
    await shippingDir.load();
  }

  // 2. Layer Nền (part 1): Categories from tools/seed/data/categories.json.
  let categoryBySlug;
  if (layers.has("nen")) {
    const categorySeedResult = await seedCategories({
      adminToken,
      categoriesPath: resolve(SEED_DATA_DIR, "categories.json"),
    });
    categoryBySlug = categorySeedResult.categoryBySlug;
    stats.categories = categorySeedResult.categories;
    stats.childCategories = categorySeedResult.childCategories;
  } else {
    const existingCategories = await listAllAdminCategories(adminToken);
    categoryBySlug = new Map(existingCategories.map((c) => [c.slug, c]));
  }

  let SHOPS = [];
  let CATEGORIES = [];
  let PRODUCTS = [];
  let verticalSpecs = [];
  let imagesManifest = {};
  let existingShops = [];
  const sellerByStaticShopId = new Map();
  const sellerByBackendShopId = new Map();
  const sellerByShopSlug = new Map();
  const productByStaticId = new Map();
  const showcaseShopIds = new Set();
  const legacySubdomainByShopId = new Map([
    ["shop-bach-dang", "bachdang-cotton"],
    ["shop-sai-gon", "saigon-basics"],
    ["shop-da-nang", "danang-naturals"],
    ["shop-ha-noi", "hanoi-knit"],
  ]);
  let legacySiteResult = null;
  let verticalResult = null;
  let apparelFallbackImages = [];
  const failedApparelShops = [];

  // 3. Layer Trưng bày: 4 apparel showcase shops + products + 4 collections + legacy shop vouchers + 4 sites (no custom domains) + vertical shops.
  if (layers.has("trung-bay")) {
    ({ SHOPS } = await import(pathToFileURL(resolve(WEB_SRC_DIR, "data/shops.ts")).href));
    ({ CATEGORIES, PRODUCTS } = await import(
      pathToFileURL(resolve(WEB_SRC_DIR, "data/products.ts")).href
    ));
    const { VOUCHERS: SHOWCASE_VOUCHERS } = await import(
      pathToFileURL(resolve(WEB_SRC_DIR, "data/vouchers.ts")).href
    );
    imagesManifest = loadImagesManifest(resolve(SEED_DATA_DIR, "images.json"));

    existingShops = await listAllAdminShops(adminToken);

    // 3a. 4 apparel showcase sellers & shops (pre-flight `img:` keys per shop before any write).
    for (const staticShop of SHOPS) {
      const shopProds = PRODUCTS.filter((p) => p.shopId === staticShop.id);
      const { missing, missingInManifest, missingFiles } = preflightApparelShopImages(
        shopProds,
        imagesManifest,
        SEED_IMAGE_DIR,
        { profile }
      );
      if (missing.length > 0) {
        console.error(
          `  [abort] Skipping apparel shop "${staticShop.slug}": ${missing.length} image key(s) missing:` +
            (missingInManifest.length > 0 ? ` manifest=[${missingInManifest.join(", ")}]` : "") +
            (missingFiles.length > 0 ? ` cache=[${missingFiles.join(", ")}]` : "")
        );
        failedApparelShops.push({
          slug: staticShop.slug,
          shopId: staticShop.id,
          missingKeys: missing,
          missingInManifest,
          missingFiles,
        });
        continue;
      }

      const baseAccount = SELLER_ACCOUNT_BY_SHOP_ID[staticShop.id];
      if (!baseAccount) {
        throw new Error(`No seller demo account mapping for static shop ${staticShop.id}`);
      }
      const sellerEmail = resolveShowcaseSellerEmail(staticShop, profile);
      const sellerPassword = await getSellerPassword(sellerEmail);
      const account = { ...baseAccount, email: sellerEmail };

      let sellerSession = await ensureUser(adminToken, {
        fullName: account.fullName,
        email: account.email,
        phone: account.phone,
        password: sellerPassword,
      });
      if (sellerSession.created) {
        stats.sellers.created += 1;
      } else {
        stats.sellers.existing += 1;
      }

      const pickupAddress = await ensureDefaultAddress(sellerSession.token, shippingDir, {
        recipientName: staticShop.name,
        recipientPhone: account.phone,
        provinceNameHint: staticShop.city,
        wardHint: staticShop.warehouseAddress,
        streetAddress: staticShop.warehouseAddress,
      });

      const shopRes = await ensureOwnedShopAndApprove({
        adminToken,
        sellerToken: sellerSession.token,
        expectedOwnerUserId: sellerSession.user.id,
        shopPayload: {
          name: staticShop.name,
          slug: staticShop.slug,
          description: ensureSampleShopLabel(staticShop.story),
          pickup_address_id: pickupAddress.id,
          contact_phone: account.phone,
          business_license_doc: `GPKD-SEED-${staticShop.id.toUpperCase()}`,
        },
        existingShops,
        approvalReason: "Seed demo shop approval",
        listAllAdminShopsFn: listAllAdminShops,
        apiFn: apiRequest,
      });
      existingShops = shopRes.existingShops;
      const backendShop = shopRes.shop;
      if (shopRes.created) {
        stats.shops.created += 1;
      } else {
        stats.shops.existing += 1;
      }

      // Re-login after shop approval so JWT claims carry role=seller and shop_id.
      if (sellerSession.user.role !== "seller" || sellerSession.user.shop_id !== backendShop.id) {
        sellerSession = await login(account.email, sellerPassword);
      }
      if (sellerSession.user.role !== "seller" || sellerSession.user.shop_id !== backendShop.id) {
        throw new Error(
          `Seller ${account.email} expected role=seller & shop_id=${backendShop.id}, got role=${sellerSession.user.role} shop_id=${sellerSession.user.shop_id}`
        );
      }

      const entry = {
        staticShop,
        backendShop,
        subdomain: legacySubdomainByShopId.get(staticShop.id) || "",
        account,
        token: sellerSession.token,
        user: sellerSession.user,
        skuByCode: new Map(),
      };
      sellerByStaticShopId.set(staticShop.id, entry);
      sellerByBackendShopId.set(backendShop.id, entry);
      if (backendShop.slug) sellerByShopSlug.set(String(backendShop.slug).trim().toLowerCase(), entry);
      if (staticShop.slug) sellerByShopSlug.set(String(staticShop.slug).trim().toLowerCase(), entry);
      showcaseShopIds.add(backendShop.id);
    }

    // 3b. Apparel showcase products mapped onto leaf categories (supports both static /products/... and img:<key>).
    const apparelProdResult = await seedLegacyApparelProducts({
      products: PRODUCTS,
      categories: CATEGORIES,
      categoryBySlug,
      sellerByStaticShopId,
      adminToken,
      imagesManifest,
      imageDir: SEED_IMAGE_DIR,
      profile,
    });
    stats.products.created += apparelProdResult.products.created;
    stats.products.existing += apparelProdResult.products.existing;
    stats.products.updated += apparelProdResult.products.updated;
    apparelFallbackImages = apparelProdResult.fallbackImages;
    for (const f of apparelProdResult.failedShops) {
      failedApparelShops.push(f);
      if (f.shopId) sellerByStaticShopId.delete(f.shopId);
    }
    for (const [staticId, prod] of apparelProdResult.productByStaticId) {
      productByStaticId.set(staticId, prod);
    }

    const skippedApparelShopIds = new Set(
      failedApparelShops.map((f) => f.shopId).filter(Boolean)
    );

    // 3c. 4 legacy showcase shop collections.
    const collectionResult = await seedShowcaseCollections({
      sellerByStaticShopId,
      productByStaticId,
      skippedShopIds: skippedApparelShopIds,
    });
    stats.collections.created += collectionResult.created;
    stats.collections.existing += collectionResult.existing;
    stats.collections.updated += collectionResult.updated;

    // 3c-bis. SHOP-scoped vouchers for the 4 legacy showcase shops (trung-bay layer).
    const legacyShopVoucherResult = await seedLegacyShopVouchers({
      vouchers: SHOWCASE_VOUCHERS,
      sellerByStaticShopId,
      skippedShopIds: skippedApparelShopIds,
    });
    stats.vouchers.created += legacyShopVoucherResult.created;
    stats.vouchers.existing += legacyShopVoucherResult.existing;

    // 3d. 4 legacy showcase sites (NO custom domains in trung-bay; custom domains belong to hoat-dong).
    legacySiteResult = await seedShowcaseSites({
      adminToken,
      sellerByStaticShopId,
      productByStaticId,
      siteRootDomain: SITE_ROOT_DOMAIN,
      includeCustomDomains: false,
      skippedShopIds: skippedApparelShopIds,
    });
    stats.sites.created += legacySiteResult.created;
    stats.sites.existing += legacySiteResult.existing;

    // 3e. Vertical showcase shops from tools/seed/data/shops/*.json.
    verticalSpecs = loadVerticalShopSpecs(resolve(SEED_DATA_DIR, "shops"));
    if (verticalSpecs.length > 0) {
      verticalResult = await seedVerticalShops({
        shopSpecs: verticalSpecs,
        adminToken,
        imagesManifest,
        imageDir: SEED_IMAGE_DIR,
        profile,
        categoryBySlug,
        shippingDir,
        existingShops,
        getSellerPassword,
        ensureUserFn: ensureUser,
        loginFn: login,
        ensureDefaultAddressFn: ensureDefaultAddress,
        listAllAdminShopsFn: listAllAdminShops,
        listAllSellerProductsFn: listAllSellerProducts,
        apiFn: apiRequest,
        siteRootDomain: SITE_ROOT_DOMAIN,
      });
      stats.sellers.created += verticalResult.sellers.created;
      stats.sellers.existing += verticalResult.sellers.existing;
      stats.shops.created += verticalResult.shops.created;
      stats.shops.existing += verticalResult.shops.existing;
      stats.products.created += verticalResult.products.created;
      stats.products.existing += verticalResult.products.existing;
      stats.products.updated += verticalResult.products.updated;
      stats.collections.created += verticalResult.collections.created;
      stats.collections.existing += verticalResult.collections.existing;
      stats.collections.updated += verticalResult.collections.updated;
      stats.vouchers.created += verticalResult.vouchers.created;
      stats.vouchers.existing += verticalResult.vouchers.existing;
      stats.sites.created += verticalResult.sites.created;
      stats.sites.existing += verticalResult.sites.existing;
      for (const [shopId, entry] of verticalResult.sellerByBackendShopId) {
        sellerByBackendShopId.set(shopId, entry);
        showcaseShopIds.add(shopId);
      }
      for (const [slug, entry] of verticalResult.sellerByShopSlug) {
        sellerByShopSlug.set(String(slug).trim().toLowerCase(), entry);
        if (entry.backendShop?.slug) {
          sellerByShopSlug.set(String(entry.backendShop.slug).trim().toLowerCase(), entry);
        }
      }
    }
  }

  // 4. Layer Nền (part 2): Banned keywords from tools/seed/data/banned-keywords.json (runs after Trưng bày so preview guards all 14 showcase shops).
  if (layers.has("nen")) {
    const kwShowcaseIds = new Set(showcaseShopIds);
    if (kwShowcaseIds.size === 0) {
      const { SHOPS: legacyShops } = await import(
        pathToFileURL(resolve(WEB_SRC_DIR, "data/shops.ts")).href
      );
      const verticalSpecs = loadVerticalShopSpecs(resolve(SEED_DATA_DIR, "shops"));
      const knownSlugs = new Set([
        ...legacyShops.map((s) => s.slug.toLowerCase()),
        ...verticalSpecs.map((s) => String(s.slug || "").toLowerCase()),
      ]);
      const allShops = await listAllAdminShops(adminToken);
      for (const s of allShops) {
        if (knownSlugs.has(String(s.slug || "").toLowerCase())) {
          kwShowcaseIds.add(s.id);
        }
      }
    }
    const kwResult = await seedBannedKeywords({
      adminToken,
      keywordsPath: resolve(SEED_DATA_DIR, "banned-keywords.json"),
      showcaseShopIds: kwShowcaseIds,
    });
    stats.bannedKeywords = kwResult;
  }

  // 5. Layer Hoạt động (dev ONLY — lazy-imports orders.ts / vouchers.ts / flash-sale.ts).
  let demoOrderResult = null;
  let chatResult = null;
  let activityResult = null;
  let catalogResult = null;
  let catalogShop = null;
  let DEMO_USER = null;
  let initialCoins = 0;

  const skippedApparelShopIdsForActivity = new Set(
    failedApparelShops.map((f) => f.shopId).filter(Boolean)
  );
  const combinedFailedShowcaseResult = {
    failedApparelShops,
    failedShops: verticalResult?.failedShops || [],
  };

  if (layers.has("hoat-dong")) {
    guardActivityAgainstFailedVerticalShops(combinedFailedShowcaseResult, layers);
    const { VOUCHERS, INITIAL_USER_COINS } = await import(
      pathToFileURL(resolve(WEB_SRC_DIR, "data/vouchers.ts")).href
    );
    const { FLASH_SALE_SLOTS } = await import(
      pathToFileURL(resolve(WEB_SRC_DIR, "data/flash-sale.ts")).href
    );
    let INITIAL_ADDRESSES;
    ({ DEMO_USER, INITIAL_ADDRESSES } = await import(
      pathToFileURL(resolve(WEB_SRC_DIR, "data/orders.ts")).href
    ));

    // 5a. Custom domains on hanoi-knit (ACTIVE) and danang-naturals (PENDING).
    const customDomainResult = await seedShowcaseCustomDomains({
      sellerByStaticShopId,
      siteRootDomain: SITE_ROOT_DOMAIN,
      skippedShopIds: skippedApparelShopIdsForActivity,
    });
    stats.customDomains = {
      created: customDomainResult.created,
      existing: customDomainResult.existing,
    };

    // 5b. Dedicated 5th seller & ACTIVE catalog shop (NO published site).
    let catalogSellerSession = await ensureUser(adminToken, {
      fullName: CATALOG_SELLER.fullName,
      email: CATALOG_SELLER.email,
      phone: CATALOG_SELLER.phone,
      password: CATALOG_SELLER.password,
    });
    if (catalogSellerSession.created) {
      stats.sellers.created += 1;
    } else {
      stats.sellers.existing += 1;
    }
    const catalogPickupAddress = await ensureDefaultAddress(catalogSellerSession.token, shippingDir, {
      recipientName: CATALOG_SELLER.fullName,
      recipientPhone: CATALOG_SELLER.phone,
      provinceNameHint: CATALOG_SHOP_SPEC.city,
      wardHint: CATALOG_SHOP_SPEC.warehouseAddress,
      streetAddress: CATALOG_SHOP_SPEC.warehouseAddress,
    });
    const catShopRes = await ensureOwnedShopAndApprove({
      adminToken,
      sellerToken: catalogSellerSession.token,
      expectedOwnerUserId: catalogSellerSession.user.id,
      shopPayload: {
        name: CATALOG_SHOP_SPEC.name,
        slug: CATALOG_SHOP_SPEC.slug,
        description: CATALOG_SHOP_SPEC.description,
        pickup_address_id: catalogPickupAddress.id,
        contact_phone: CATALOG_SELLER.phone,
        business_license_doc: `GPKD-SEED-${CATALOG_SHOP_SPEC.slug.toUpperCase()}`,
      },
      existingShops,
      approvalReason: "Seed catalog warehouse approval",
      listAllAdminShopsFn: listAllAdminShops,
      apiFn: apiRequest,
    });
    existingShops = catShopRes.existingShops;
    catalogShop = catShopRes.shop;
    if (catShopRes.created) {
      stats.shops.created += 1;
    } else {
      stats.shops.existing += 1;
    }
    if (catalogSellerSession.user.role !== "seller" || catalogSellerSession.user.shop_id !== catalogShop.id) {
      catalogSellerSession = await login(CATALOG_SELLER.email, CATALOG_SELLER.password);
    }

    // 5c. Platform & freeship vouchers via admin + B15 retired-voucher cleanup (SHOP vouchers already seeded in trung-bay).
    const RETIRED_VOUCHER_CODES = new Set(["EDU15", "SINHNHAT50", "NEXUSVIP12"]);
    const voucherListRes = await apiRequest("GET", "/api/v1/admin/vouchers?include_inactive=true", {
      token: adminToken,
    });
    const existingVouchers = Array.isArray(voucherListRes.data?.vouchers)
      ? voucherListRes.data.vouchers
      : [];

    for (const existing of existingVouchers) {
      const codeUpper = String(existing?.code || "").toUpperCase();
      const statusUpper = String(existing?.status || "").toUpperCase();
      if (RETIRED_VOUCHER_CODES.has(codeUpper) && statusUpper !== "DELETED" && existing?.id) {
        await apiRequest("DELETE", `/api/v1/admin/vouchers/${encodeURIComponent(existing.id)}`, {
          token: adminToken,
          allowStatuses: [200, 404],
        });
      }
    }

    const existingVoucherCodes = new Set(existingVouchers.map((v) => String(v.code).toUpperCase()));

    const nowMs = Date.now();
    const voucherStartsAt = new Date(nowMs - 60 * 60 * 1000).toISOString();
    const minVoucherEndMs = nowMs + 30 * 24 * 60 * 60 * 1000;

    for (const v of VOUCHERS) {
      if (String(v.scope || "").toLowerCase() === "shop") {
        continue;
      }
      const codeUpper = v.code.toUpperCase();
      if (RETIRED_VOUCHER_CODES.has(codeUpper)) {
        continue;
      }
      if (existingVoucherCodes.has(codeUpper)) {
        stats.vouchers.existing += 1;
        continue;
      }

      const parsedEnd = Date.parse(v.expiresAt);
      const endsAt = new Date(
        Math.max(Number.isFinite(parsedEnd) ? parsedEnd : 0, minVoucherEndMs)
      ).toISOString();

      const payload = {
        code: v.code,
        name: v.title,
        scope: v.scope.toUpperCase(),
        discount_type: v.discountType.toUpperCase(),
        value_vnd: v.discountType === "fixed" ? v.discountValue : 0,
        discount_percent: v.discountType === "percent" ? v.discountValue : 0,
        max_discount_vnd: v.discountType === "percent" ? v.maxDiscount || 0 : 0,
        min_order_vnd: v.minOrderValue,
        quota: v.totalUses,
        per_user_limit: 5,
        budget_vnd: 0,
        starts_at: voucherStartsAt,
        ends_at: endsAt,
      };

      const createRes = await apiRequest("POST", "/api/v1/admin/vouchers", {
        token: adminToken,
        body: payload,
        allowStatuses: [409],
      });

      if (createRes.status === 409) {
        stats.vouchers.existing += 1;
      } else {
        existingVoucherCodes.add(codeUpper);
        stats.vouchers.created += 1;
      }
    }

    // 5d. Flash Sales (PRM-D1: highest available_stock SKU, total_slots <= available_stock).
    const flashResult = await seedFlashSales({
      adminToken,
      flashSaleSlots: FLASH_SALE_SLOTS,
      productByStaticId,
      sellerByBackendShopId,
      nowMs,
    });
    stats.flashSales = flashResult.flashSales;
    stats.flashSaleItems = flashResult.flashSaleItems;
    const { liveFlashSkuIds } = flashResult;

    // 5e. Sample Shop Discount Programs (UC-S18).
    const discountProgResult = await seedShopDiscountPrograms({
      sellerByStaticShopId,
      productByStaticId,
      liveFlashSkuIds,
      skippedShopIds: skippedApparelShopIdsForActivity,
      nowMs,
    });
    stats.shopDiscountPrograms = discountProgResult;

    // 5f. Upcoming Fee Schedules (+365d, dev only).
    const feeResult = await seedFeeSchedules({
      adminToken,
      categoryBySlug,
      nowMs,
    });
    stats.categoryFeeSchedules = feeResult.categoryFees;
    stats.paymentFeeSchedules = feeResult.paymentFees;

    // 5g. Demo Buyer + valid default address + initial coins + phone verification.
    const demoBuyerPhone = DEMO_BUYER_PHONE || cleanPhone(DEMO_USER.phone) || "0901234501";
    const buyerSession = await ensureUser(adminToken, {
      fullName: DEMO_USER.fullName,
      email: DEMO_BUYER_EMAIL,
      phone: demoBuyerPhone,
      password: BUYER_DEMO_PASSWORD,
    });
    if (buyerSession.created) {
      stats.buyer.created += 1;
    } else {
      stats.buyer.existing += 1;
    }

    const defaultSampleAddr = INITIAL_ADDRESSES[0];
    const buyerDefaultAddress = await ensureDefaultAddress(buyerSession.token, shippingDir, {
      recipientName: defaultSampleAddr.recipientName,
      recipientPhone: cleanPhone(defaultSampleAddr.phone),
      provinceNameHint: defaultSampleAddr.provinceName,
      wardHint: defaultSampleAddr.wardName,
      streetAddress: defaultSampleAddr.streetDetail,
    });

    initialCoins = Number.isInteger(DEMO_USER.coins) ? DEMO_USER.coins : INITIAL_USER_COINS;
    if (initialCoins > 0) {
      const coinRes = await apiRequest("POST", "/api/v1/admin/coins/credit", {
        token: adminToken,
        body: {
          user_id: buyerSession.user.id,
          amount: initialCoins,
          reason: "Seed demo buyer initial coins",
          reference_id: "seed:demo-buyer:initial-coins:v1",
        },
      });
      if (coinRes.data?.already_credited) {
        stats.coins.existing += 1;
      } else {
        stats.coins.created += 1;
      }
    }

    const phoneStatus = await ensureBuyerPhoneVerified({
      buyerToken: buyerSession.token,
      buyerEmail: DEMO_BUYER_EMAIL,
    });
    stats.buyerPhoneVerified[phoneStatus] += 1;

    // 5h. 6 legacy demo orders.
    demoOrderResult = await seedDemoOrders({
      buyerToken: buyerSession.token,
      buyerAddress: buyerDefaultAddress,
      sellerByStaticShopId,
      productByStaticId,
      skippedShopIds: skippedApparelShopIdsForActivity,
      paymentWebhookSecret: PAYMENT_WEBHOOK_SECRET,
      shippingWebhookSecret: SHIPPING_WEBHOOK_SECRET,
    });
    stats.demoOrders = {
      created: demoOrderResult.created,
      existing: demoOrderResult.existing,
      mismatched: demoOrderResult.mismatched,
    };

    // 5i. Chat sample data.
    chatResult = await seedChatSampleData({
      buyerToken: buyerSession.token,
      sellerByStaticShopId,
      productByStaticId,
      siteRootDomain: SITE_ROOT_DOMAIN,
      skippedShopIds: skippedApparelShopIdsForActivity,
    });
    stats.chatThreads = { created: chatResult.created, existing: chatResult.existing };

    // 5i-bis. Extended activity data from tools/seed/data/activity.json (buyers, orders, reviews, chats, moderation_products).
    const activityPath = resolve(SEED_DATA_DIR, "activity.json");
    const activitySpec = loadActivitySpec(activityPath);
    if (!activitySpec) {
      console.log(`  [skip] activity.json not found at ${activityPath}; skipping extended activity seed`);
    } else {
      activityResult = await seedActivity({
        activitySpec,
        adminToken,
        shippingDir,
        sellerByShopSlug,
        categoryBySlug,
        imagesManifest,
        imageDir: SEED_IMAGE_DIR,
        profile,
        buyerPassword: BUYER_DEMO_PASSWORD,
        paymentWebhookSecret: PAYMENT_WEBHOOK_SECRET,
        shippingWebhookSecret: SHIPPING_WEBHOOK_SECRET,
        zalopayKey2: ZALOPAY_KEY2,
        zalopayAppId: ZALOPAY_APP_ID,
        siteRootDomain: SITE_ROOT_DOMAIN,
        ensureUserFn: ensureUser,
        ensureDefaultAddressFn: ensureDefaultAddress,
        ensureBuyerPhoneVerifiedFn: ensureBuyerPhoneVerified,
        listAllSellerProductsFn: listAllSellerProducts,
        apiFn: apiRequest,
      });
      stats.activityBuyers.created += activityResult.buyers.created;
      stats.activityBuyers.existing += activityResult.buyers.existing;
      stats.buyerPhoneVerified.created += activityResult.buyerPhoneVerified.created;
      stats.buyerPhoneVerified.existing += activityResult.buyerPhoneVerified.existing;
      stats.coins.created += activityResult.coins.created;
      stats.coins.existing += activityResult.coins.existing;
      stats.activityOrders.created += activityResult.orders.created;
      stats.activityOrders.existing += activityResult.orders.existing;
      stats.activityOrders.mismatched += activityResult.orders.mismatched || 0;
      stats.reviews.created += activityResult.reviews.created;
      stats.reviews.existing += activityResult.reviews.existing;
      stats.chatThreads.created += activityResult.chats.created;
      stats.chatThreads.existing += activityResult.chats.existing;
      stats.moderationProducts.created += activityResult.moderationProducts.created;
      stats.moderationProducts.existing += activityResult.moderationProducts.existing;
    }

    // 5j. Large catalog (default 20,000 approved products via tools/catalog-gen on 5th catalog shop).
    catalogResult = await seedLargeCatalog({
      adminToken,
      catalogSeller: CATALOG_SELLER,
      catalogSellerToken: catalogSellerSession.token,
      targetCount: SEED_CATALOG_COUNT,
      legacyProducts: PRODUCTS,
      legacyCategories: CATEGORIES,
      verticalSpecs,
      imagesManifest,
      profile,
    });
  }

  // 6. Print summary (never log passwords, secrets, tokens, or signatures).
  console.log(`\n=== Seed Summary (profile=${profile}, layers=${[...layers].join(",")}) ===`);
  const summaryRows = [
    ["Sellers", stats.sellers],
    ["Shops", stats.shops],
    ["Demo buyer", stats.buyer],
    ["Activity buyers", stats.activityBuyers],
    ["Buyer phone verified", stats.buyerPhoneVerified],
    ["Addresses", stats.addresses],
    ["Buyer initial coins", stats.coins],
    ["Root categories", stats.categories],
    ["Child categories", stats.childCategories],
    ["Banned keywords", stats.bannedKeywords],
    ["Products", stats.products],
    ["Moderation products", stats.moderationProducts],
    ["Vouchers", stats.vouchers],
    ["Flash sale windows", stats.flashSales],
    ["Flash sale items", stats.flashSaleItems],
    ["Shop discount progs", stats.shopDiscountPrograms],
    ["Category fee scheds", stats.categoryFeeSchedules],
    ["Payment fee scheds", stats.paymentFeeSchedules],
    ["Demo orders", stats.demoOrders],
    ["Activity orders", stats.activityOrders],
    ["Reviews", stats.reviews],
    ["Shop collections", stats.collections],
    ["Published sites", stats.sites],
    ["Custom domains", stats.customDomains],
    ["Chat sample threads", stats.chatThreads],
  ];
  for (const [label, counts] of summaryRows) {
    const upd = typeof counts.updated === "number" ? `  updated=${counts.updated}` : "";
    const mis = counts.mismatched ? `  mismatched=${counts.mismatched}` : "";
    console.log(
      `  ${label.padEnd(22)} created=${counts.created}  existing=${counts.existing}${upd}${mis}`
    );
  }
  const totalMismatchedOrders =
    (stats.demoOrders.mismatched || 0) + (stats.activityOrders.mismatched || 0);
  if (totalMismatchedOrders > 0) {
    console.warn(
      `  [warn] Total mismatched orders: ${totalMismatchedOrders} (demo=${stats.demoOrders.mismatched}, activity=${stats.activityOrders.mismatched})`
    );
  }
  if (demoOrderResult) {
    console.log(
      `  Demo order states: ${demoOrderResult.orders.map((o) => `${o.key}=${o.status}`).join(", ")}`
    );
  }
  console.log(
    `  Sites: root_domain=${SITE_ROOT_DOMAIN}, templates_applied=${legacySiteResult?.templates?.applied ?? 0}, chat_skipped=${chatResult?.skipped ?? true}, catalog=${catalogResult?.action ?? "skipped"} (total=${catalogResult?.total_after ?? 0})`
  );

  if (layers.has("trung-bay")) {
    const sampleBackendProd = productByStaticId.values().next().value;
    const sampleBackendShop = sellerByStaticShopId.values().next().value?.backendShop;
    const productHasSlug = Boolean(sampleBackendProd && "slug" in sampleBackendProd);
    const shopHasSlug = Boolean(sampleBackendShop && "slug" in sampleBackendShop);
    let productSlugMatches = 0;
    for (const prod of PRODUCTS) {
      if (productByStaticId.get(prod.id)?.slug === prod.slug) productSlugMatches += 1;
    }
    let shopSlugMatches = 0;
    for (const staticShop of SHOPS) {
      if (sellerByStaticShopId.get(staticShop.id)?.backendShop?.slug === staticShop.slug) {
        shopSlugMatches += 1;
      }
    }
    console.log(
      `  Backend slug fields: product.slug=${productHasSlug} (${productSlugMatches}/${PRODUCTS.length} matched), shop.slug=${shopHasSlug} (${shopSlugMatches}/${SHOPS.length} matched)`
    );
  }

  const accountHeader =
    profile === "prod"
      ? "=== Seeded Accounts (Prod — credentials stored in SEED_PASSWORDS_FILE, never logged) ==="
      : "=== Demo Accounts (Dev Only — see tools/seed/README.md for dev passwords) ===";
  console.log(`\n${accountHeader}`);
  console.log("| Role | Email | Shop / Notes |");
  console.log("| --- | --- | --- |");
  console.log(`| admin | ${adminEmail} | Bootstrap admin |`);
  if (DEMO_USER && demoOrderResult) {
    console.log(
      `| buyer | ${DEMO_BUYER_EMAIL} | ${DEMO_USER.fullName} (phone verified, ${initialCoins} xu, default address, ${demoOrderResult.orders.length} demo orders) |`
    );
  }
  for (const staticShop of SHOPS) {
    const entry = sellerByStaticShopId.get(staticShop.id);
    if (entry) {
      console.log(
        `| seller | ${entry.account.email} | ${staticShop.name} (shop_id=${entry.backendShop.id}) |`
      );
    }
  }
  if (verticalResult) {
    for (const entry of verticalResult.sellerByShopSlug.values()) {
      console.log(
        `| seller | ${entry.account.email} | ${entry.shopSpec.name} (shop_id=${entry.backendShop.id}) |`
      );
    }
  }
  if (catalogShop) {
    console.log(
      `| seller | ${CATALOG_SELLER.email} | ${CATALOG_SHOP_SPEC.name} (shop_id=${catalogShop.id}, no published site) |`
    );
  }

  const allFallbackImageKeys = [
    ...apparelFallbackImages,
    ...(verticalResult?.fallbackImages || []),
    ...(activityResult?.fallbackImages || []),
    ...(catalogResult?.fallbackImages || []),
  ];
  reportFallbackImagesUsed(allFallbackImageKeys);

  if (reportFailedVerticalShops(combinedFailedShowcaseResult)) {
    process.exit(1);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === __filename) {
  main().catch((err) => {
    console.error("Seed failed:", err?.message || err);
    process.exit(Number.isInteger(err?.exitCode) ? err.exitCode : 1);
  });
}
