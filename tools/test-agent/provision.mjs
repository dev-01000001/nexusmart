#!/usr/bin/env node
// Idempotent provisioning of NexusMart test_agent accounts, storefront, and catalog via Gateway REST API.
// Reuses helpers from tools/seed/. Never writes directly to DB. Never logs passwords, OTPs, or tokens.

import crypto from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, extname, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  cleanPhone,
  listAllAdminShops,
  listAllSellerProducts,
  normalizeText,
  sleep,
} from "../seed/lib/common.mjs";
import { ALLOWED_IMAGE_CONTENT_TYPES, uploadImage } from "../seed/lib/media.mjs";
import {
  ensureOwnedShopAndApprove,
  ensurePublishedSite,
  parseMaybeJson,
} from "../seed/lib/verticals.mjs";
import {
  FORBIDDEN_PROD_DEV_PASSWORDS,
  ShippingDirectory,
  apiRequest,
  ensureBuyerPhoneVerified,
  ensureDefaultAddress,
  ensureUser,
  findUserByEmail,
  listAllAdminCategories,
  listMailpitForEmail,
  listOtpMailIds,
  login,
  waitForOtp,
} from "../seed/seed.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, "../..");

export const TEST_AGENT_EMAIL_DOMAIN = "test-agent.nexusmart.invalid";
export const DEFAULT_SUBDOMAIN = "thu-nghiem";
export const SHOP_NAME = "Cửa hàng Thử nghiệm";
export const DEFAULT_STOCK = 500;
export const SUPER_ADMIN_SKIP_REASON =
  "POST /api/v1/admin/staff và PATCH /api/v1/admin/users/{id}/role cấm tạo/gán vai super_admin (chỉ cho phép: admin, moderator, cskh, accountant, ops).";

const SUBDOMAIN_RE = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
const PASSWORD_UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const PASSWORD_LOWER = "abcdefghijkmnopqrstuvwxyz";
const PASSWORD_DIGITS = "23456789";
const PASSWORD_SYMBOLS = "!@#$%^&*-_";
const PASSWORD_ALL = PASSWORD_UPPER + PASSWORD_LOWER + PASSWORD_DIGITS + PASSWORD_SYMBOLS;

const DEFAULT_FS_OPS = {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  chmodSync,
  renameSync,
  unlinkSync,
};

export function generateStrongPassword(length = 24) {
  if (!Number.isInteger(length) || length < 20) {
    throw new Error(`Password length must be an integer >= 20, got ${length}`);
  }
  const chars = [
    PASSWORD_UPPER[crypto.randomInt(PASSWORD_UPPER.length)],
    PASSWORD_LOWER[crypto.randomInt(PASSWORD_LOWER.length)],
    PASSWORD_DIGITS[crypto.randomInt(PASSWORD_DIGITS.length)],
    PASSWORD_SYMBOLS[crypto.randomInt(PASSWORD_SYMBOLS.length)],
  ];
  while (chars.length < length) {
    chars.push(PASSWORD_ALL[crypto.randomInt(PASSWORD_ALL.length)]);
  }
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
  return chars.join("");
}

export function buildLoginUrl(host, siteRootDomain) {
  const cleanRoot = String(siteRootDomain || "").trim().toLowerCase().replace(/^\.+|\.+$/g, "");
  const cleanHost = String(host || "").trim().toLowerCase().replace(/^\.+|\.+$/g, "");
  const scheme =
    cleanRoot === "localhost" || cleanRoot.endsWith(".localhost") ? "http" : "https";
  return `${scheme}://${cleanHost}/login`;
}

export function buildAccountSpecs({ siteRootDomain, subdomain = DEFAULT_SUBDOMAIN }) {
  const rootLogin = buildLoginUrl(siteRootDomain, siteRootDomain);
  const shopLogin = buildLoginUrl(`${subdomain}.${siteRootDomain}`, siteRootDomain);

  return [
    {
      kind: "seller",
      vai: "Người bán",
      role: "seller",
      email: `seller@${TEST_AGENT_EMAIL_DOMAIN}`,
      fullName: "Người bán Thử nghiệm",
      phone: "0399000101",
      login: rootLogin,
      pickupAddress: {
        recipientName: "Kho Cửa hàng Thử nghiệm",
        recipientPhone: "0399000101",
        provinceNameHint: "Thành phố Hà Nội",
        wardHint: "Phường Hoàn Kiếm",
        streetAddress: "Số 10 phố Tràng Tiền (Kho thử nghiệm)",
      },
    },
    {
      kind: "buyer",
      vai: "Người mua 1",
      role: "buyer",
      email: `buyer1@${TEST_AGENT_EMAIL_DOMAIN}`,
      fullName: "Người mua Thử nghiệm 1",
      phone: "0399000201",
      login: shopLogin,
      address: {
        recipientName: "Người mua Thử nghiệm 1",
        recipientPhone: "0399000201",
        provinceNameHint: "Thành phố Hà Nội",
        wardHint: "Phường Hoàn Kiếm",
        streetAddress: "Số 15 phố Đinh Tiên Hoàng (Địa chỉ thử nghiệm 1)",
      },
    },
    {
      kind: "buyer",
      vai: "Người mua 2",
      role: "buyer",
      email: `buyer2@${TEST_AGENT_EMAIL_DOMAIN}`,
      fullName: "Người mua Thử nghiệm 2",
      phone: "0399000202",
      login: shopLogin,
      address: {
        recipientName: "Người mua Thử nghiệm 2",
        recipientPhone: "0399000202",
        provinceNameHint: "Thành phố Hà Nội",
        wardHint: "Phường Cầu Giấy",
        streetAddress: "Số 88 đường Xuân Thủy (Địa chỉ thử nghiệm 2)",
      },
    },
    {
      kind: "staff",
      vai: "Quản trị viên",
      role: "admin",
      email: `admin@${TEST_AGENT_EMAIL_DOMAIN}`,
      fullName: "Quản trị viên Thử nghiệm",
      phone: "0399000301",
      login: rootLogin,
    },
    {
      kind: "staff",
      vai: "Kiểm duyệt viên",
      role: "moderator",
      email: `moderator@${TEST_AGENT_EMAIL_DOMAIN}`,
      fullName: "Kiểm duyệt viên Thử nghiệm",
      phone: "0399000302",
      login: rootLogin,
    },
    {
      kind: "staff",
      vai: "Chăm sóc khách hàng",
      role: "cskh",
      email: `cskh@${TEST_AGENT_EMAIL_DOMAIN}`,
      fullName: "CSKH Thử nghiệm",
      phone: "0399000303",
      login: rootLogin,
    },
    {
      kind: "staff",
      vai: "Kế toán",
      role: "accountant",
      email: `accountant@${TEST_AGENT_EMAIL_DOMAIN}`,
      fullName: "Kế toán Thử nghiệm",
      phone: "0399000304",
      login: rootLogin,
    },
    {
      kind: "staff",
      vai: "Vận hành",
      role: "ops",
      email: `ops@${TEST_AGENT_EMAIL_DOMAIN}`,
      fullName: "Vận hành Thử nghiệm",
      phone: "0399000305",
      login: rootLogin,
    },
  ];
}

export function buildTestProductSpecs() {
  return [
    {
      slug: "ao-thun-thu-nghiem",
      name: "Áo thun thử nghiệm",
      description:
        "Sản phẩm thử nghiệm áo thun cotton cơ bản có biến thể màu sắc và kích cỡ, dùng cho kiểm thử đặt hàng trên nền tảng NexusMart.",
      preferredCategories: ["cotton-compact", "the-thao-dryfit", "ao-thun"],
      preferredImageDirs: ["apparel"],
      skus: [
        {
          sku_code: "TA-AT-DEN-M",
          name: "Đen / M",
          attributes: { color: "Đen", size: "M" },
          price_vnd: 150000,
          stock: DEFAULT_STOCK,
          weight_grams: 250,
        },
        {
          sku_code: "TA-AT-DEN-L",
          name: "Đen / L",
          attributes: { color: "Đen", size: "L" },
          price_vnd: 150000,
          stock: DEFAULT_STOCK,
          weight_grams: 260,
        },
        {
          sku_code: "TA-AT-TRANG-M",
          name: "Trắng / M",
          attributes: { color: "Trắng", size: "M" },
          price_vnd: 150000,
          stock: DEFAULT_STOCK,
          weight_grams: 250,
        },
        {
          sku_code: "TA-AT-TRANG-L",
          name: "Trắng / L",
          attributes: { color: "Trắng", size: "L" },
          price_vnd: 150000,
          stock: DEFAULT_STOCK,
          weight_grams: 260,
        },
      ],
    },
    {
      slug: "ao-polo-thu-nghiem",
      name: "Áo polo thử nghiệm",
      description:
        "Sản phẩm thử nghiệm áo polo dệt pique có biến thể màu sắc và kích cỡ, dùng cho kiểm thử chọn phân loại và giỏ hàng.",
      preferredCategories: ["polo-pique", "polo-det-kim", "ao-polo"],
      preferredImageDirs: ["apparel"],
      skus: [
        {
          sku_code: "TA-PL-XANH-M",
          name: "Xanh than / M",
          attributes: { color: "Xanh than", size: "M" },
          price_vnd: 220000,
          stock: DEFAULT_STOCK,
          weight_grams: 300,
        },
        {
          sku_code: "TA-PL-XANH-L",
          name: "Xanh than / L",
          attributes: { color: "Xanh than", size: "L" },
          price_vnd: 220000,
          stock: DEFAULT_STOCK,
          weight_grams: 310,
        },
        {
          sku_code: "TA-PL-XAM-M",
          name: "Xám / M",
          attributes: { color: "Xám", size: "M" },
          price_vnd: 220000,
          stock: DEFAULT_STOCK,
          weight_grams: 300,
        },
        {
          sku_code: "TA-PL-XAM-L",
          name: "Xám / L",
          attributes: { color: "Xám", size: "L" },
          price_vnd: 220000,
          stock: DEFAULT_STOCK,
          weight_grams: 310,
        },
      ],
    },
    {
      slug: "binh-giu-nhiet-thu-nghiem",
      name: "Bình giữ nhiệt thử nghiệm",
      description:
        "Sản phẩm thử nghiệm bình giữ nhiệt dung tích 500 ml dùng cho kiểm thử quy trình đặt hàng và giao vận.",
      preferredCategories: ["coc-ly-binh-nuoc-gom-su", "bat-dia-gom-su"],
      preferredImageDirs: ["bep-nho", "gom-men-lam"],
      skus: [
        {
          sku_code: "TA-BGN-500ML",
          name: "Dung tích 500 ml",
          attributes: {},
          price_vnd: 185000,
          stock: DEFAULT_STOCK,
          weight_grams: 350,
        },
      ],
    },
    {
      slug: "am-sieu-toc-thu-nghiem",
      name: "Ấm siêu tốc thử nghiệm",
      description:
        "Sản phẩm thử nghiệm ấm đun nước siêu tốc 1,5 lít dùng cho kiểm thử thanh toán COD và đơn hàng nhiều mặt hàng.",
      preferredCategories: ["am-sieu-toc-binh-thuy-dien", "noi-chao-dung-cu-nau-an"],
      preferredImageDirs: ["bep-nho"],
      skus: [
        {
          sku_code: "TA-AST-15L",
          name: "Dung tích 1,5 lít",
          attributes: {},
          price_vnd: 350000,
          stock: DEFAULT_STOCK,
          weight_grams: 1100,
        },
      ],
    },
    {
      slug: "tui-vai-thu-nghiem",
      name: "Túi vải thử nghiệm",
      description:
        "Sản phẩm thử nghiệm túi vải đeo vai kích thước tiêu chuẩn, tồn kho lớn phục vụ kiểm thử tự động.",
      preferredCategories: ["tui-xach-tui-tote-da", "tui-deo-cheo-ba-lo-da"],
      preferredImageDirs: ["do-da", "apparel"],
      skus: [
        {
          sku_code: "TA-TV-STD",
          name: "Cỡ tiêu chuẩn",
          attributes: {},
          price_vnd: 120000,
          stock: DEFAULT_STOCK,
          weight_grams: 280,
        },
      ],
    },
    {
      slug: "so-tay-thu-nghiem",
      name: "Sổ tay thử nghiệm",
      description:
        "Sản phẩm thử nghiệm sổ tay ghi chép khổ A5 gồm 160 trang giấy trơn, dùng cho kiểm thử giỏ hàng và trả hàng.",
      preferredCategories: ["so-ke-hoach-so-ghi-chep", "so-tay-giay-thu-cong"],
      preferredImageDirs: ["giay-do", "nha-sach"],
      skus: [
        {
          sku_code: "TA-ST-A5",
          name: "Khổ A5 — 160 trang",
          attributes: {},
          price_vnd: 95000,
          stock: DEFAULT_STOCK,
          weight_grams: 240,
        },
      ],
    },
  ];
}

export function loadOrCreateAccountsFile(filePath, specs, fsOps = DEFAULT_FS_OPS) {
  const trimmed = String(filePath ?? "").trim();
  if (!trimmed) {
    throw new Error("TEST_AGENT_ACCOUNTS_FILE is required");
  }
  const absPath = resolve(trimmed);
  const parentDir = dirname(absPath);
  if (!fsOps.existsSync(parentDir)) {
    fsOps.mkdirSync(parentDir, { recursive: true, mode: 0o700 });
  }

  const existingByEmail = new Map();
  const existingExtras = [];

  if (fsOps.existsSync(absPath)) {
    const raw = fsOps.readFileSync(absPath, "utf8").trim();
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) {
      throw new Error(`TEST_AGENT_ACCOUNTS_FILE must contain a JSON array: ${absPath}`);
    }
    const managedEmails = new Set(specs.map((s) => s.email.toLowerCase()));
    for (const entry of parsed) {
      if (!entry || typeof entry !== "object" || typeof entry.email !== "string") continue;
      const key = entry.email.trim().toLowerCase();
      if (!key) continue;
      if (typeof entry.password === "string" && FORBIDDEN_PROD_DEV_PASSWORDS.has(entry.password)) {
        throw new Error(`TEST_AGENT_ACCOUNTS_FILE contains a forbidden dev default password for ${key}`);
      }
      if (managedEmails.has(key)) {
        existingByEmail.set(key, entry);
      } else {
        existingExtras.push(entry);
      }
    }
  }

  const records = [];
  const passwordByEmail = new Map();
  for (const spec of specs) {
    const key = spec.email.toLowerCase();
    const prev = existingByEmail.get(key);
    const password =
      typeof prev?.password === "string" && prev.password.length >= 8
        ? prev.password
        : generateStrongPassword(24);
    passwordByEmail.set(key, password);
    records.push({
      vai: spec.vai,
      role: spec.role,
      email: spec.email,
      password,
      login: spec.login,
    });
  }
  for (const extra of existingExtras) {
    records.push(extra);
  }

  const tmpPath = `${absPath}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  try {
    fsOps.writeFileSync(tmpPath, `${JSON.stringify(records, null, 2)}\n`, { mode: 0o600 });
    fsOps.chmodSync(tmpPath, 0o600);
    fsOps.renameSync(tmpPath, absPath);
    fsOps.chmodSync(absPath, 0o600);
  } catch (err) {
    try {
      if (fsOps.existsSync(tmpPath)) fsOps.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup failure; rethrow original write/rename error.
    }
    throw err;
  }

  return { filePath: absPath, records, passwordByEmail };
}

export function discoverSeedImages(imageDir) {
  const trimmed = String(imageDir ?? "").trim();
  if (!trimmed) {
    throw new Error("SEED_IMAGE_DIR is required");
  }
  const rootDir = resolve(trimmed);
  if (!existsSync(rootDir)) {
    throw new Error(`SEED_IMAGE_DIR does not exist: ${rootDir}`);
  }

  const allKeys = [];
  const byDir = new Map();

  const walk = (absDir, relParts, depth) => {
    const entries = readdirSync(absDir, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name)
    );
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      if (entry.isDirectory()) {
        if (depth < 2) {
          walk(resolve(absDir, entry.name), [...relParts, entry.name], depth + 1);
        }
        continue;
      }
      if (!entry.isFile()) continue;
      const ext = extname(entry.name).toLowerCase();
      if (!(ext in ALLOWED_IMAGE_CONTENT_TYPES)) continue;
      const key = posix.join(...relParts, entry.name);
      allKeys.push(key);
      const topDir = relParts[0] || "";
      if (!byDir.has(topDir)) byDir.set(topDir, []);
      byDir.get(topDir).push(key);
    }
  };

  walk(rootDir, [], 0);
  if (allKeys.length === 0) {
    throw new Error(
      `SEED_IMAGE_DIR contains no supported image files (${Object.keys(ALLOWED_IMAGE_CONTENT_TYPES).join(", ")}): ${rootDir}`
    );
  }

  return { rootDir, allKeys, byDir };
}

export function pickImageKey(discovered, preferredDirs = [], usedKeys = new Set(), { preferName } = {}) {
  const chooseFrom = (list, allowUsed) => {
    if (!Array.isArray(list) || list.length === 0) return null;
    if (preferName) {
      const named = list.find(
        (k) => (allowUsed || !usedKeys.has(k)) && k.toLowerCase().includes(preferName)
      );
      if (named) return named;
    }
    return list.find((k) => allowUsed || !usedKeys.has(k)) || null;
  };

  for (const dir of preferredDirs) {
    const match = chooseFrom(discovered.byDir.get(dir), false);
    if (match) {
      usedKeys.add(match);
      return match;
    }
  }
  const anyUnused = chooseFrom(discovered.allKeys, false);
  if (anyUnused) {
    usedKeys.add(anyUnused);
    return anyUnused;
  }
  for (const dir of preferredDirs) {
    const fallback = chooseFrom(discovered.byDir.get(dir), true);
    if (fallback) return fallback;
  }
  return discovered.allKeys[0];
}

export function extractResetToken(...parts) {
  const combined = parts.filter(Boolean).join("\n");
  const match = combined.match(
    /\/reset-password\?(?:[^"'\s<>]*&(?:amp;)?)?token=([^&"'\s<>#]+)/i
  );
  if (!match) return "";
  try {
    return decodeURIComponent(match[1]).trim();
  } catch {
    return match[1].trim();
  }
}

export async function waitForResetToken(
  email,
  sinceMs,
  timeoutMs = 20000,
  seenIds = new Set(),
  { mailpitUrl, fetchFn = fetch, sleepFn = sleep } = {}
) {
  const base = String(mailpitUrl || "").replace(/\/+$/, "");
  const deadline = Date.now() + timeoutMs;
  let lastErr = null;

  while (Date.now() < deadline) {
    try {
      const messages = await listMailpitForEmail(email, { mailpitUrl: base, fetchFn });
      for (const summary of messages) {
        if (seenIds.has(summary.ID)) continue;
        const createdMs = Date.parse(summary.Created || "");
        if (Number.isFinite(createdMs) && createdMs < sinceMs - 5000) continue;

        const msgRes = await fetchFn(`${base}/api/v1/message/${summary.ID}`);
        if (!msgRes.ok) continue;
        const msg = await msgRes.json();
        const token = extractResetToken(msg.Text, msg.HTML, summary.Snippet);
        if (token) return token;
      }
    } catch (err) {
      lastErr = err;
    }
    await sleepFn(350);
  }

  throw new Error(
    `Timed out waiting for password reset email for ${email}${
      lastErr ? ` (last error: ${lastErr.message})` : ""
    }`
  );
}

export function resolveCategoryForProduct(preferredSlugs, categories) {
  const bySlug = new Map();
  const parentIds = new Set();
  for (const cat of categories || []) {
    if (cat?.slug) bySlug.set(String(cat.slug).trim().toLowerCase(), cat);
    if (cat?.parent_id) parentIds.add(cat.parent_id);
  }
  for (const slug of preferredSlugs || []) {
    const found = bySlug.get(String(slug).trim().toLowerCase());
    if (found) return found;
  }
  const leaf = (categories || []).find((c) => c?.id && !parentIds.has(c.id));
  if (leaf) return leaf;
  if (categories && categories.length > 0) return categories[0];
  throw new Error("No categories available from GET /api/v1/admin/categories");
}

export function buildTestSiteConfig({
  logoUrl,
  bannerUrl,
  productIds,
  templatesByKey = new Map(),
}) {
  const baseTheme = {
    bg_color: "#F8FAFC",
    surface_color: "#FFFFFF",
    text_color: "#0F172A",
    accent_color: "#1D4ED8",
    accent_text_color: "#FFFFFF",
    font_family: "be-vietnam-pro",
    logo_url: logoUrl,
    banner_url: bannerUrl,
    brand_name: SHOP_NAME,
    tagline: "Cửa hàng thử nghiệm tự động trên nền tảng NexusMart",
  };

  const sections = [
    {
      id: "ta-hero",
      type: "hero",
      visible: true,
      props: {
        title: SHOP_NAME,
        subtitle:
          "Cửa hàng dùng riêng cho kiểm thử tự động các luồng mua hàng, giỏ hàng, thanh toán COD và xử lý đơn trên NexusMart.",
        image_url: bannerUrl,
        cta_label: "Xem sản phẩm thử nghiệm",
        cta_href: "/products",
      },
    },
    {
      id: "ta-featured",
      type: "featured_products",
      visible: true,
      props: {
        title: "Sản phẩm thử nghiệm",
        subtitle: "Sáu sản phẩm đã duyệt và còn hàng để kiểm thử đầy đủ quy trình đặt hàng.",
        product_ids: productIds.slice(0, 12),
        limit: Math.min(6, Math.max(1, productIds.length)),
      },
    },
    {
      id: "ta-policies",
      type: "policies",
      visible: true,
      props: {
        title: "Thông tin kiểm thử",
        items: [
          {
            heading: "Thanh toán khi nhận hàng (COD)",
            detail: "Hỗ trợ thanh toán COD và các phương thức thanh toán bật trên nền tảng.",
          },
          {
            heading: "Giao hàng từ kho Hà Nội",
            detail: "Địa chỉ kho tại Hoàn Kiếm, Hà Nội với đơn vị vận chuyển đang hoạt động.",
          },
          {
            heading: "Dữ liệu kiểm thử riêng",
            detail: "Toàn bộ sản phẩm mang tên hàng thử nghiệm để tách biệt với cửa hàng khác.",
          },
        ],
      },
    },
  ];

  const tpl =
    templatesByKey.get("minimal-fashion") ||
    [...templatesByKey.values()].find((t) => {
      const cfg = parseMaybeJson(t?.config);
      return cfg && cfg.schema_version === 2 && cfg.layout && cfg.pages;
    }) ||
    null;
  const tplConfig = parseMaybeJson(tpl?.config);

  if (tpl && tplConfig && tplConfig.schema_version === 2 && tplConfig.layout && tplConfig.pages) {
    const templateId = String(tpl.id || tpl.slug || tplConfig.template_id || "minimal-fashion").trim();
    return {
      schema_version: 2,
      template_id: templateId,
      theme: {
        ...baseTheme,
        ...(tplConfig.theme?.radius ? { radius: tplConfig.theme.radius } : {}),
        ...(tplConfig.theme?.density ? { density: tplConfig.theme.density } : {}),
      },
      layout: structuredClone(tplConfig.layout),
      sections,
      pages: structuredClone(tplConfig.pages),
    };
  }

  return {
    theme: baseTheme,
    sections,
  };
}

export async function ensureShopShippingAndCodReady({
  adminToken,
  sellerToken,
  shop,
  pickupAddressId,
  apiFn,
}) {
  if (!shop.pickup_address_id && pickupAddressId) {
    await apiFn("PATCH", "/api/v1/seller/shop/pickup-address", {
      token: sellerToken,
      body: { address_id: pickupAddressId },
    });
  }
  if (shop.vacation_mode === true) {
    await apiFn("PUT", "/api/v1/seller/shop/vacation", {
      token: sellerToken,
      body: { vacation_mode: false, vacation_message: "", vacation_until: "" },
    });
  }

  const carriersRes = await apiFn("GET", "/api/v1/admin/carriers", { token: adminToken });
  const carriers = Array.isArray(carriersRes.data?.carriers) ? carriersRes.data.carriers : [];
  const platformEnabledCodes = carriers
    .filter((c) => c?.enabled === true)
    .map((c) => String(c.carrier_code || c.code || "").trim().toLowerCase())
    .filter(Boolean);

  if (platformEnabledCodes.length === 0) {
    throw new Error("No enabled shipping carriers returned by GET /api/v1/admin/carriers");
  }

  const settingsRes = await apiFn("GET", "/api/v1/seller/shipping-settings", {
    token: sellerToken,
  });
  let settings = settingsRes.data?.settings || {};
  const currentCodes = (Array.isArray(settings.enabled_carrier_codes) ? settings.enabled_carrier_codes : [])
    .map((c) => String(c || "").trim().toLowerCase())
    .filter(Boolean);
  const platformSet = new Set(platformEnabledCodes);
  const activeCodes = currentCodes.filter((c) => platformSet.has(c));

  let shippingUpdated = false;
  if (activeCodes.length === 0) {
    const freeShipEnabled = Boolean(settings.free_ship_enabled);
    const updateBody = {
      enabled_carrier_codes: platformEnabledCodes,
      default_weight_grams: Number(settings.default_weight_grams) > 0 ? Number(settings.default_weight_grams) : 500,
      default_length_cm: Number(settings.default_length_cm) > 0 ? Number(settings.default_length_cm) : 25,
      default_width_cm: Number(settings.default_width_cm) > 0 ? Number(settings.default_width_cm) : 20,
      default_height_cm: Number(settings.default_height_cm) > 0 ? Number(settings.default_height_cm) : 10,
      free_ship_enabled: freeShipEnabled,
    };
    if (freeShipEnabled) {
      updateBody.free_ship_min_order_vnd = Math.max(0, Math.trunc(Number(settings.free_ship_min_order_vnd) || 0));
      updateBody.free_ship_max_vnd = Math.max(1, Math.trunc(Number(settings.free_ship_max_vnd) || 30000));
    }
    const updRes = await apiFn("PUT", "/api/v1/seller/shipping-settings", {
      token: sellerToken,
      body: updateBody,
    });
    settings = updRes.data?.settings || settings;
    shippingUpdated = true;
  }

  const finalCodes = (Array.isArray(settings.enabled_carrier_codes) ? settings.enabled_carrier_codes : [])
    .map((c) => String(c || "").trim().toLowerCase())
    .filter((c) => c && platformSet.has(c));
  if (finalCodes.length === 0) {
    throw new Error("Shop has no enabled shipping carriers after configuring /api/v1/seller/shipping-settings");
  }

  const pmRes = await apiFn("GET", "/api/v1/payment-methods?method=COD");
  const methods = Array.isArray(pmRes.data?.methods) ? pmRes.data.methods : [];
  const cod = methods.find((m) => String(m?.method || "").trim().toUpperCase() === "COD");
  if (!cod || cod.enabled !== true) {
    throw new Error("COD payment method is not enabled on platform (GET /api/v1/payment-methods?method=COD)");
  }

  return {
    enabledCarrierCodes: finalCodes,
    shippingUpdated,
    codEnabled: true,
  };
}

export async function ensureStaffUser({
  adminToken,
  spec,
  password,
  apiFn,
  findUserByEmailFn,
  listSeenFn,
  waitForResetTokenFn,
  loginFn,
  mailTimeoutMs = 20000,
}) {
  const existing = await findUserByEmailFn(adminToken, spec.email);
  let created = false;
  let user = existing;

  if (!existing) {
    const seenIds = await listSeenFn(spec.email);
    const beforeCreate = Date.now();
    const createRes = await apiFn("POST", "/api/v1/admin/staff", {
      token: adminToken,
      body: {
        full_name: spec.fullName,
        email: spec.email,
        phone: cleanPhone(spec.phone),
        role: spec.role,
      },
      allowStatuses: [409],
    });

    if (createRes.status !== 409) {
      user = createRes.data?.user || null;
      if (createRes.data?.password_reset_sent === false) {
        await apiFn("POST", "/api/v1/auth/forgot-password", {
          body: { email: spec.email },
        });
      }
      const resetToken = await waitForResetTokenFn(
        spec.email,
        beforeCreate,
        mailTimeoutMs,
        seenIds
      );
      await apiFn("POST", "/api/v1/auth/reset-password", {
        body: { token: resetToken, new_password: password },
      });
      const session = await loginFn(spec.email, password);
      user = session.user || user;
      created = true;
      return { status: "created", user };
    }

    user = await findUserByEmailFn(adminToken, spec.email);
    if (!user) {
      throw new Error(`POST /api/v1/admin/staff returned 409 for ${spec.email} but user not found`);
    }
  }

  const actualRole = String(user.role || "").trim().toLowerCase();
  if (actualRole && actualRole !== spec.role) {
    throw new Error(
      `Existing user ${spec.email} has role "${actualRole}", expected "${spec.role}"`
    );
  }

  const probeLogin = await apiFn("POST", "/api/v1/auth/login", {
    body: { email: spec.email, password },
    allowStatuses: [401],
  });
  if (probeLogin.status === 401) {
    // Recover if a prior run created the staff account but stopped before completing password setup.
    const seenIds = await listSeenFn(spec.email);
    const beforeForgot = Date.now();
    await apiFn("POST", "/api/v1/auth/forgot-password", {
      body: { email: spec.email },
    });
    const resetToken = await waitForResetTokenFn(
      spec.email,
      beforeForgot,
      mailTimeoutMs,
      seenIds
    );
    await apiFn("POST", "/api/v1/auth/reset-password", {
      body: { token: resetToken, new_password: password },
    });
    const session = await loginFn(spec.email, password);
    user = session.user || user;
  } else {
    user = probeLogin.data?.user || user;
  }

  return { status: created ? "created" : "existing", user };
}

export function loadConfigFromEnv(env = process.env) {
  const envStr = (key, fallback = "") => String(env[key] ?? "").trim() || fallback;
  const gatewayUrl = envStr("GATEWAY_URL", "http://localhost:8080").replace(/\/+$/, "");
  const mailpitUrl = envStr("MAILPIT_URL", "http://localhost:8025").replace(/\/+$/, "");
  const siteRootDomain = envStr("SITE_ROOT_DOMAIN", "nexusmart.localhost")
    .toLowerCase()
    .replace(/^\.+|\.+$/g, "");
  const adminEmail = envStr("ADMIN_BOOTSTRAP_EMAIL");
  const adminPassword = envStr("ADMIN_BOOTSTRAP_PASSWORD");
  const seedImageDir = envStr("SEED_IMAGE_DIR", resolve(REPO_ROOT, "tools/seed/.cache/images"));
  const accountsFile = envStr("TEST_AGENT_ACCOUNTS_FILE");
  const subdomain = envStr("TEST_AGENT_SUBDOMAIN", DEFAULT_SUBDOMAIN).toLowerCase();

  if (!adminEmail) {
    throw new Error("ADMIN_BOOTSTRAP_EMAIL is required");
  }
  if (!adminPassword) {
    throw new Error("ADMIN_BOOTSTRAP_PASSWORD is required");
  }
  if (!accountsFile) {
    throw new Error("TEST_AGENT_ACCOUNTS_FILE is required");
  }
  if (!SUBDOMAIN_RE.test(subdomain)) {
    throw new Error(`Invalid TEST_AGENT_SUBDOMAIN "${subdomain}"`);
  }

  return {
    gatewayUrl,
    mailpitUrl,
    siteRootDomain,
    adminEmail,
    adminPassword,
    seedImageDir,
    accountsFile,
    subdomain,
  };
}

export async function provisionTestAgent(
  config,
  {
    fetchFn = fetch,
    sleepFn = sleep,
    fsOps = DEFAULT_FS_OPS,
    logFn = console.log,
    mailTimeoutMs = 20000,
  } = {}
) {
  const {
    gatewayUrl,
    mailpitUrl,
    siteRootDomain,
    adminEmail,
    adminPassword,
    seedImageDir,
    accountsFile,
    subdomain = DEFAULT_SUBDOMAIN,
  } = config;

  // Pre-flight image cache check before making any write calls.
  const discoveredImages = discoverSeedImages(seedImageDir);

  const accountSpecs = buildAccountSpecs({ siteRootDomain, subdomain });
  const { filePath: accountsFilePath, passwordByEmail } = loadOrCreateAccountsFile(
    accountsFile,
    accountSpecs,
    fsOps
  );

  const sessionStore = new Map();
  const apiFn = (method, path, opts = {}) =>
    apiRequest(method, path, {
      baseUrl: gatewayUrl,
      fetchFn,
      sleepFn,
      sessionStore,
      ...opts,
    });
  const loginFn = (email, password) => login(email, password, apiFn, sessionStore);
  const listSeenFn = (email) => listOtpMailIds(email, { mailpitUrl, fetchFn });
  const waitForOtpFn = (email, sinceMs, timeoutMs = mailTimeoutMs, seenIds = new Set()) =>
    waitForOtp(email, sinceMs, timeoutMs, seenIds, { mailpitUrl, fetchFn, sleepFn });
  const waitForResetTokenFn = (email, sinceMs, timeoutMs = mailTimeoutMs, seenIds = new Set()) =>
    waitForResetToken(email, sinceMs, timeoutMs, seenIds, { mailpitUrl, fetchFn, sleepFn });
  const findUserFn = (admTok, email) => findUserByEmail(admTok, email, apiFn);

  // 1. Bootstrap super_admin login + shipping directory + categories.
  const adminSession = await loginFn(adminEmail, adminPassword);
  const adminToken = adminSession.token;
  logFn(`Bootstrap admin authenticated: ${adminSession.user?.email || adminEmail}`);

  const shippingDir = new ShippingDirectory(apiFn);
  await shippingDir.load();
  const categories = await listAllAdminCategories(adminToken, apiFn);
  let existingShops = await listAllAdminShops(adminToken, apiFn);

  const accountResults = [];

  // 2. Seller + Shop + Pickup address + Shipping/COD + 6 Approved Products + Published Site.
  const sellerSpec = accountSpecs.find((s) => s.kind === "seller");
  const sellerPassword = passwordByEmail.get(sellerSpec.email.toLowerCase());
  let sellerSession = await ensureUser(
    adminToken,
    {
      fullName: sellerSpec.fullName,
      email: sellerSpec.email,
      phone: sellerSpec.phone,
      password: sellerPassword,
    },
    {
      apiFn,
      waitForOtpFn,
      listSeenFn,
      findUserByEmailFn: findUserFn,
      loginFn,
    }
  );
  const sellerStatus = sellerSession.created ? "created" : "existing";
  accountResults.push({
    vai: sellerSpec.vai,
    role: sellerSpec.role,
    email: sellerSpec.email,
    status: sellerStatus,
    login: sellerSpec.login,
  });
  logFn(`Account ${sellerSpec.email} (${sellerSpec.role}): ${sellerStatus}`);

  const pickupAddress = await ensureDefaultAddress(
    sellerSession.token,
    shippingDir,
    sellerSpec.pickupAddress,
    { apiFn, statsTarget: null }
  );

  const shopRes = await ensureOwnedShopAndApprove({
    adminToken,
    sellerToken: sellerSession.token,
    expectedOwnerUserId: sellerSession.user.id,
    shopPayload: {
      name: SHOP_NAME,
      slug: subdomain,
      description:
        "Cửa hàng thử nghiệm tự động phục vụ kiểm thử toàn bộ quy trình mua bán trên nền tảng NexusMart.",
      pickup_address_id: pickupAddress.id,
      contact_phone: sellerSpec.phone,
      business_license_doc: `GPKD-TEST-AGENT-${subdomain.toUpperCase()}`,
    },
    existingShops,
    approvalReason: "Duyệt cửa hàng thử nghiệm cho test_agent",
    listAllAdminShopsFn: listAllAdminShops,
    apiFn,
  });
  existingShops = shopRes.existingShops;
  const backendShop = shopRes.shop;

  if (sellerSession.user.role !== "seller" || sellerSession.user.shop_id !== backendShop.id) {
    sellerSession = await loginFn(sellerSpec.email, sellerPassword);
  }
  if (sellerSession.user.role !== "seller" || sellerSession.user.shop_id !== backendShop.id) {
    throw new Error(
      `Seller ${sellerSpec.email} expected role=seller & shop_id=${backendShop.id}, got role=${sellerSession.user.role} shop_id=${sellerSession.user.shop_id}`
    );
  }

  const shippingCod = await ensureShopShippingAndCodReady({
    adminToken,
    sellerToken: sellerSession.token,
    shop: backendShop,
    pickupAddressId: pickupAddress.id,
    apiFn,
  });

  // Upload helper with in-run deduplication by image key.
  const uploadedUrlByKey = new Map();
  const uploadCachedImage = async (imageKey) => {
    if (uploadedUrlByKey.has(imageKey)) return uploadedUrlByKey.get(imageKey);
    const url = await uploadImage(apiFn, sellerSession.token, imageKey, seedImageDir, {
      allowFallback: false,
    });
    uploadedUrlByKey.set(imageKey, url);
    return url;
  };

  // Pick logo, banner, and 6 product images deterministically from SEED_IMAGE_DIR.
  const usedImageKeys = new Set();
  const logoKey = pickImageKey(discoveredImages, ["apparel", "bep-nho"], usedImageKeys, {
    preferName: "logo",
  });
  const bannerKey = pickImageKey(discoveredImages, ["apparel", "bep-nho"], usedImageKeys, {
    preferName: "banner",
  });

  const existingProds = await listAllSellerProducts(sellerSession.token, apiFn);
  const existingBySlug = new Map();
  const existingBySku = new Map();
  const existingByName = new Map();
  for (const p of existingProds) {
    if (p?.slug) existingBySlug.set(String(p.slug).trim().toLowerCase(), p);
    if (p?.name) existingByName.set(normalizeText(p.name), p);
    for (const sku of p?.skus || []) {
      if (sku?.sku_code) existingBySku.set(String(sku.sku_code).trim().toUpperCase(), p);
    }
  }

  const productSpecs = buildTestProductSpecs();
  const productStats = { created: 0, existing: 0, approved: 0 };
  const resolvedProducts = [];

  for (const prodSpec of productSpecs) {
    const imgKey = pickImageKey(discoveredImages, prodSpec.preferredImageDirs, usedImageKeys);
    let backendProd =
      existingBySlug.get(prodSpec.slug) ||
      prodSpec.skus.map((s) => existingBySku.get(s.sku_code.toUpperCase())).find(Boolean) ||
      existingByName.get(normalizeText(prodSpec.name)) ||
      null;

    if (backendProd) {
      productStats.existing += 1;
    } else {
      const category = resolveCategoryForProduct(prodSpec.preferredCategories, categories);
      const imgUrl = await uploadCachedImage(imgKey);
      const skuInputs = prodSpec.skus.map((sku) => ({
        sku_code: sku.sku_code,
        name: sku.name,
        attributes: sku.attributes,
        price_vnd: sku.price_vnd,
        stock: sku.stock,
        weight_grams: sku.weight_grams,
        image_url: imgUrl,
      }));
      const createRes = await apiFn("POST", "/api/v1/seller/products", {
        token: sellerSession.token,
        body: {
          category_id: category.id,
          name: prodSpec.name,
          slug: prodSpec.slug,
          description: prodSpec.description,
          images: [imgUrl],
          skus: skuInputs,
        },
      });
      backendProd = createRes.data.product;
      productStats.created += 1;
    }

    if (backendProd.status !== "APPROVED") {
      const reviewRes = await apiFn("POST", `/api/v1/admin/products/${backendProd.id}/review`, {
        token: adminToken,
        body: {
          decision: "APPROVE",
          reason: "Duyệt sản phẩm thử nghiệm cho test_agent",
        },
      });
      backendProd = reviewRes.data.product;
    }
    if (backendProd.status === "APPROVED") {
      productStats.approved += 1;
    }
    resolvedProducts.push(backendProd);
  }

  // Publish website storefront.
  const logoUrl = await uploadCachedImage(logoKey);
  const bannerUrl = await uploadCachedImage(bannerKey);

  const templatesByKey = new Map();
  const tplRes = await apiFn("GET", "/api/v1/site-templates", {
    allowStatuses: [404, 502, 503],
  });
  if (tplRes.status === 200 && Array.isArray(tplRes.data?.templates)) {
    for (const tpl of tplRes.data.templates) {
      if (tpl?.slug) templatesByKey.set(String(tpl.slug).trim().toLowerCase(), tpl);
      if (tpl?.id) templatesByKey.set(String(tpl.id).trim().toLowerCase(), tpl);
    }
  }

  const siteConfig = buildTestSiteConfig({
    logoUrl,
    bannerUrl,
    productIds: resolvedProducts.map((p) => p.id).filter(Boolean),
    templatesByKey,
  });
  const siteRes = await ensurePublishedSite(
    sellerSession.token,
    {
      subdomain,
      publishNote: `Xuất bản website ${SHOP_NAME} cho test_agent`,
      config: siteConfig,
    },
    siteRootDomain,
    apiFn,
    adminToken
  );

  // 3. Buyers (email OTP + phone OTP verified + default Hanoi address -> COD ready).
  for (const buyerSpec of accountSpecs.filter((s) => s.kind === "buyer")) {
    const buyerPassword = passwordByEmail.get(buyerSpec.email.toLowerCase());
    const buyerSession = await ensureUser(
      adminToken,
      {
        fullName: buyerSpec.fullName,
        email: buyerSpec.email,
        phone: buyerSpec.phone,
        password: buyerPassword,
      },
      {
        apiFn,
        waitForOtpFn,
        listSeenFn,
        findUserByEmailFn: findUserFn,
        loginFn,
      }
    );
    const phoneStatus = await ensureBuyerPhoneVerified({
      buyerToken: buyerSession.token,
      buyerEmail: buyerSpec.email,
      apiFn,
      waitForOtpFn,
      listSeenFn,
    });
    await ensureDefaultAddress(buyerSession.token, shippingDir, buyerSpec.address, {
      apiFn,
      statsTarget: null,
    });
    const status = buyerSession.created ? "created" : "existing";
    accountResults.push({
      vai: buyerSpec.vai,
      role: buyerSpec.role,
      email: buyerSpec.email,
      status,
      phoneVerified: phoneStatus,
      login: buyerSpec.login,
    });
    logFn(`Account ${buyerSpec.email} (${buyerSpec.role}): ${status} (phone_verified=${phoneStatus})`);
  }

  // 4. Internal staff accounts via POST /api/v1/admin/staff + Mailpit password-reset link.
  for (const staffSpec of accountSpecs.filter((s) => s.kind === "staff")) {
    const staffPassword = passwordByEmail.get(staffSpec.email.toLowerCase());
    const staffRes = await ensureStaffUser({
      adminToken,
      spec: staffSpec,
      password: staffPassword,
      apiFn,
      findUserByEmailFn: findUserFn,
      listSeenFn,
      waitForResetTokenFn,
      loginFn,
      mailTimeoutMs,
    });
    accountResults.push({
      vai: staffSpec.vai,
      role: staffSpec.role,
      email: staffSpec.email,
      status: staffRes.status,
      login: staffSpec.login,
    });
    logFn(`Account ${staffSpec.email} (${staffSpec.role}): ${staffRes.status}`);
  }

  // 5. Final summary (strictly without passwords, OTPs, tokens, or reset links).
  const scheme =
    siteRootDomain === "localhost" || siteRootDomain.endsWith(".localhost") ? "http" : "https";
  const siteUrl = `${scheme}://${subdomain}.${siteRootDomain}`;

  logFn("\n=== Test Agent Provision Summary ===");
  for (const acct of accountResults) {
    logFn(`  - ${acct.email} | ${acct.vai} (${acct.role}) | ${acct.status} | login=${acct.login}`);
  }
  logFn(`  - super_admin: skipped (${SUPER_ADMIN_SKIP_REASON})`);
  logFn(
    `Shop: id=${backendShop.id} name="${backendShop.name || SHOP_NAME}" subdomain=${subdomain} url=${siteUrl} shop=${shopRes.created ? "created" : "existing"} site=${siteRes.created ? "created" : "existing"} carriers=${shippingCod.enabledCarrierCodes.join(",")} cod=enabled`
  );
  logFn(
    `Products: approved=${productStats.approved} (created=${productStats.created}, existing=${productStats.existing})`
  );
  logFn(`Accounts file: ${accountsFilePath} (mode 0600, credentials omitted from logs)`);

  return {
    accounts: accountResults,
    skippedRoles: [{ role: "super_admin", reason: SUPER_ADMIN_SKIP_REASON }],
    shop: {
      id: backendShop.id,
      name: backendShop.name || SHOP_NAME,
      subdomain,
      url: siteUrl,
      created: shopRes.created,
      siteCreated: siteRes.created,
      enabledCarrierCodes: shippingCod.enabledCarrierCodes,
      codEnabled: shippingCod.codEnabled,
    },
    products: productStats,
    accountsFilePath,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === __filename) {
  const cfg = loadConfigFromEnv(process.env);
  provisionTestAgent(cfg).catch((err) => {
    console.error("Provision failed:", err?.message || err);
    process.exit(1);
  });
}
