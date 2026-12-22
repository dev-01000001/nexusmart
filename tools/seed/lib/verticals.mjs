import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import {
  cleanPhone,
  listAllAdminShops as defaultListAllAdminShops,
  listAllSellerProducts as defaultListAllSellerProducts,
  normalizeText,
  stripImgPrefix,
} from "./common.mjs";
import { findMissingImageKeys, uploadImage } from "./media.mjs";

export const SAMPLE_SHOP_LABEL = "Cửa hàng mẫu minh hoạ nền tảng NexusMart.";
export const DEMO_SHOP_EMAIL_DOMAIN = "shop-mau.nexusmart.invalid";

/**
 * Ensures text begins with SAMPLE_SHOP_LABEL exactly once (idempotent, tolerates tone placement variant).
 */
export function ensureSampleShopLabel(text) {
  const raw = String(text ?? "").trim();
  if (!raw) return SAMPLE_SHOP_LABEL;
  if (raw.startsWith(SAMPLE_SHOP_LABEL)) return raw;
  const normPrefix = normalizeText(SAMPLE_SHOP_LABEL);
  const normRaw = normalizeText(raw);
  if (normRaw.startsWith(normPrefix)) {
    const firstSentenceEnd = raw.indexOf(".");
    if (firstSentenceEnd >= 0) {
      const rest = raw.slice(firstSentenceEnd + 1).trim();
      return rest ? `${SAMPLE_SHOP_LABEL} ${rest}` : SAMPLE_SHOP_LABEL;
    }
    return SAMPLE_SHOP_LABEL;
  }
  return `${SAMPLE_SHOP_LABEL} ${raw}`;
}

export function parseMaybeJson(val) {
  if (val == null) return null;
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (!trimmed) return null;
    try {
      return JSON.parse(trimmed);
    } catch {
      return null;
    }
  }
  return val;
}

const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;

function normalizeForCompare(value, parentKey = null) {
  if (value === null || value === undefined) return undefined;
  if (typeof value === "string") {
    if (value === "") return undefined;
    return HEX_COLOR_RE.test(value) ? value.toUpperCase() : value;
  }
  if (Array.isArray(value)) {
    const items = value
      .map((item) => normalizeForCompare(item, null))
      .filter((item) => item !== undefined);
    // Go marshals nil/empty slices with `omitempty` (e.g. pages.*.sections, blocks, navigation.*) by omitting the key.
    return items.length === 0 ? undefined : items;
  }
  if (typeof value === "object") {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      const normalized = normalizeForCompare(value[key], key);
      if (normalized === undefined || normalized === "") continue;
      // Match Go `omitempty` zero values in services/user/internal/site/schema_v2.go.
      if (key === "open_in_new_tab" && normalized === false) continue;
      if (parentKey === "settings" && (key === "columns" || key === "max_items") && normalized === 0) {
        continue;
      }
      out[key] = normalized;
    }
    if (Object.keys(out).length === 0 && parentKey !== null) return undefined;
    return out;
  }
  return value;
}

export function siteConfigsEqual(a, b) {
  const normA = normalizeForCompare(parseMaybeJson(a), null);
  const normB = normalizeForCompare(parseMaybeJson(b), null);
  if (!normA || !normB) return false;
  return JSON.stringify(normA) === JSON.stringify(normB);
}

export function loadImagesManifest(manifestPath) {
  if (!existsSync(manifestPath)) return {};
  const parsed = JSON.parse(readFileSync(manifestPath, "utf8"));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`Invalid images manifest at ${manifestPath}: expected JSON object`);
  }
  return parsed;
}

export function loadVerticalShopSpecs(shopsDir) {
  if (!existsSync(shopsDir)) return [];
  const files = readdirSync(shopsDir)
    .filter((f) => f.endsWith(".json"))
    .sort();
  return files.map((file) => {
    const fullPath = join(shopsDir, file);
    return JSON.parse(readFileSync(fullPath, "utf8"));
  });
}

function collectImgTokensRecursive(value, out) {
  if (typeof value === "string") {
    if (value.startsWith("img:")) {
      const key = value.slice(4).trim();
      if (key) out.push(key);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectImgTokensRecursive(item, out);
    return;
  }
  if (value && typeof value === "object") {
    for (const v of Object.values(value)) collectImgTokensRecursive(v, out);
  }
}

/**
 * Collect every unique image key referenced via "img:<key>" tokens anywhere inside `value`.
 */
export function collectImageTokens(value) {
  const keys = [];
  collectImgTokensRecursive(value, keys);
  return [...new Set(keys)];
}

/**
 * Collect every image key referenced anywhere in a vertical shop JSON spec.
 */
export function collectShopImageKeys(shopSpec) {
  const keys = [];
  const addKey = (raw) => {
    if (typeof raw !== "string") return;
    const key = stripImgPrefix(raw);
    if (key) keys.push(key);
  };

  addKey(shopSpec?.logo_image);
  addKey(shopSpec?.banner_image);

  for (const prod of shopSpec?.products || []) {
    for (const img of prod?.images || []) addKey(img);
    for (const sku of prod?.skus || []) addKey(sku?.image);
  }
  for (const col of shopSpec?.collections || []) {
    addKey(col?.cover_image);
  }
  if (shopSpec?.site?.config) {
    collectImgTokensRecursive(shopSpec.site.config, keys);
  }

  return [...new Set(keys)];
}

/**
 * Recursively replace every string starting with "img:" with its uploaded URL from urlByKey.
 * Does not mutate the input object.
 */
export function replaceImageTokens(value, urlByKey) {
  const lookup = (key) => {
    if (urlByKey instanceof Map) return urlByKey.get(key);
    if (urlByKey && typeof urlByKey === "object" && Object.prototype.hasOwnProperty.call(urlByKey, key)) {
      return urlByKey[key];
    }
    return undefined;
  };

  if (typeof value === "string") {
    if (!value.startsWith("img:")) return value;
    const key = value.slice(4).trim();
    const resolved = lookup(key);
    if (typeof resolved !== "string" || !resolved) {
      throw new Error(`Missing uploaded media URL for image token "img:${key}"`);
    }
    return resolved;
  }
  if (Array.isArray(value)) {
    return value.map((item) => replaceImageTokens(item, urlByKey));
  }
  if (value !== null && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = replaceImageTokens(v, urlByKey);
    }
    return out;
  }
  return value;
}

function resolveSectionProductIds(sections, productByKey) {
  if (!Array.isArray(sections)) return sections;
  return sections.map((sec) => {
    if (sec?.type !== "featured_products" || !sec?.props) return sec;
    const nextProps = { ...sec.props };
    if (Array.isArray(nextProps.product_keys)) {
      nextProps.product_ids = nextProps.product_keys
        .map((k) => productByKey.get(k)?.id)
        .filter(Boolean);
      delete nextProps.product_keys;
    } else if (Array.isArray(nextProps.product_ids)) {
      nextProps.product_ids = nextProps.product_ids
        .map((idOrKey) => productByKey.get(idOrKey)?.id || idOrKey)
        .filter(Boolean);
    }
    return { ...sec, props: nextProps };
  });
}

function buildVerticalSiteConfig(shopSpec, urlByKey, productByKey, templatesByKey) {
  const rawConfig = shopSpec?.site?.config || {};
  const resolved = replaceImageTokens(rawConfig, urlByKey);
  if (Array.isArray(resolved.sections)) {
    resolved.sections = resolveSectionProductIds(resolved.sections, productByKey);
  }
  if (resolved.pages && typeof resolved.pages === "object") {
    for (const pageKey of ["catalog", "pdp", "cart", "info"]) {
      if (Array.isArray(resolved.pages[pageKey]?.sections)) {
        resolved.pages[pageKey].sections = resolveSectionProductIds(
          resolved.pages[pageKey].sections,
          productByKey
        );
      }
    }
  }

  const templateKey = String(shopSpec?.site?.template_key || "").trim().toLowerCase();
  const tpl = templateKey && templatesByKey ? templatesByKey.get(templateKey) : null;
  const tplConfig = parseMaybeJson(tpl?.config);

  const logoUrl = shopSpec?.logo_image ? urlByKey.get(stripImgPrefix(shopSpec.logo_image)) : "";
  const bannerUrl = shopSpec?.banner_image ? urlByKey.get(stripImgPrefix(shopSpec.banner_image)) : "";

  const baseTheme = {
    ...(tplConfig?.theme || {}),
    ...(resolved.theme || {}),
  };
  if (!baseTheme.brand_name && shopSpec?.name) baseTheme.brand_name = shopSpec.name;
  if (!baseTheme.tagline && shopSpec?.tagline) baseTheme.tagline = shopSpec.tagline;
  if (!baseTheme.logo_url && logoUrl) baseTheme.logo_url = logoUrl;
  if (!baseTheme.banner_url && bannerUrl) baseTheme.banner_url = bannerUrl;

  if (tpl && tplConfig && tplConfig.schema_version === 2 && tplConfig.layout && tplConfig.pages) {
    const templateId = String(
      resolved.template_id || tpl.id || tpl.slug || tplConfig.template_id || templateKey
    ).trim();
    const mergedLayout = {
      ...structuredClone(tplConfig.layout),
      ...(resolved.layout ? structuredClone(resolved.layout) : {}),
      slots: {
        ...(tplConfig.layout?.slots || {}),
        ...(resolved.layout?.slots || {}),
      },
    };
    const mergedPages = {
      catalog: {
        ...structuredClone(tplConfig.pages.catalog || {}),
        ...(resolved.pages?.catalog ? structuredClone(resolved.pages.catalog) : {}),
      },
      pdp: {
        ...structuredClone(tplConfig.pages.pdp || {}),
        ...(resolved.pages?.pdp ? structuredClone(resolved.pages.pdp) : {}),
      },
      cart: {
        ...structuredClone(tplConfig.pages.cart || {}),
        ...(resolved.pages?.cart ? structuredClone(resolved.pages.cart) : {}),
      },
      info: {
        ...structuredClone(tplConfig.pages.info || {}),
        ...(resolved.pages?.info ? structuredClone(resolved.pages.info) : {}),
      },
    };
    const out = {
      schema_version: 2,
      template_id: templateId,
      theme: baseTheme,
      layout: mergedLayout,
      sections:
        Array.isArray(resolved.sections) && resolved.sections.length > 0
          ? resolved.sections
          : structuredClone(tplConfig.sections || []),
      pages: mergedPages,
    };
    if (resolved.navigation) out.navigation = resolved.navigation;
    if (resolved.seo) out.seo = resolved.seo;
    return out;
  }

  return {
    ...resolved,
    theme: baseTheme,
  };
}

export async function ensureShopCollection(sellerToken, spec, apiFn) {
  const listRes = await apiFn("GET", "/api/v1/seller/collections?page=1&page_size=100", {
    token: sellerToken,
  });
  const items = Array.isArray(listRes.data?.items) ? listRes.data.items : [];
  const targetSlug = String(spec.slug ?? "").trim().toLowerCase();
  const existing =
    items.find((c) => String(c?.slug ?? "").trim().toLowerCase() === targetSlug) ?? null;

  if (!existing) {
    const createRes = await apiFn("POST", "/api/v1/seller/collections", {
      token: sellerToken,
      body: {
        title: spec.title,
        slug: targetSlug,
        description: spec.description,
        cover_image_url: spec.coverImageUrl,
        type: "MANUAL",
        sort_order: "MANUAL",
        is_visible: true,
        position: 0,
        manual_product_ids: spec.productIds,
      },
      allowStatuses: [409],
    });
    if (createRes.status === 409) {
      return { created: false, updated: false, collection: { slug: targetSlug } };
    }
    return {
      created: true,
      updated: false,
      collection: createRes.data?.collection ?? { slug: targetSlug },
    };
  }

  let updated = false;
  let current = existing;
  const needsMetaUpdate =
    !existing.is_visible ||
    existing.title !== spec.title ||
    (existing.description ?? "") !== spec.description ||
    (existing.cover_image_url ?? "") !== spec.coverImageUrl;

  if (needsMetaUpdate) {
    const updRes = await apiFn(
      "PUT",
      `/api/v1/seller/collections/${encodeURIComponent(existing.id)}`,
      {
        token: sellerToken,
        body: {
          title: spec.title,
          slug: targetSlug,
          description: spec.description,
          cover_image_url: spec.coverImageUrl,
          sort_order: "MANUAL",
          is_visible: true,
          position: typeof existing.position === "number" ? existing.position : 0,
        },
      }
    );
    current = updRes.data?.collection ?? current;
    updated = true;
  }

  const isManual = String(current.type || existing.type || "").toUpperCase() === "MANUAL";
  if (isManual && spec.productIds.length > 0 && Number(current.product_count ?? 0) === 0) {
    const prodRes = await apiFn(
      "PUT",
      `/api/v1/seller/collections/${encodeURIComponent(existing.id)}/products`,
      {
        token: sellerToken,
        body: { product_ids: spec.productIds },
      }
    );
    current = prodRes.data?.collection ?? current;
    updated = true;
  }

  return { created: false, updated, collection: current };
}

async function fetchPublishedSiteConfig(host, apiFn) {
  if (!host) return null;
  const res = await apiFn("GET", `/api/v1/sites/by-host?host=${encodeURIComponent(host)}`, {
    allowStatuses: [404],
  });
  if (res.status !== 200 || res.data?.site?.status !== "PUBLISHED") return null;
  return res.data.site.config ?? null;
}

/** Approves a submitted site as admin; the first version of every site waits for this. */
async function approveSiteReview(review, adminToken, apiFn) {
  if (!adminToken) throw new Error(`Site review ${review.id} is waiting and no admin token was given`);
  const res = await apiFn(
    "POST",
    `/api/v1/admin/site-publish-reviews/${encodeURIComponent(review.id)}/decide`,
    { token: adminToken, body: { decision: "APPROVE", reason: "" } }
  );
  if (res.data?.review?.status !== "APPROVED") {
    throw new Error(
      `Site review ${review.id} still needs approval (${res.data?.review?.approval_count}/${res.data?.review?.required_approvals}); approve it at /admin/sites/reviews`
    );
  }
}

export async function ensurePublishedSite(sellerToken, spec, siteRootDomain, apiFn, adminToken) {
  const getRes = await apiFn("GET", "/api/v1/seller/site", {
    token: sellerToken,
    allowStatuses: [404],
  });
  const existing = getRes.status === 200 ? (getRes.data?.site ?? null) : null;
  const existingSubdomain = String(existing?.subdomain ?? "").trim().toLowerCase();
  const targetSubdomain = spec.subdomain.trim().toLowerCase();
  const targetHost = `${targetSubdomain}.${siteRootDomain}`;

  if (existing?.status === "SUSPENDED") {
    throw new Error(
      `Site ${existingSubdomain || targetSubdomain} is SUSPENDED by admin; unsuspend it before re-running seed`
    );
  }

  const subdomainMatches = existing !== null && existingSubdomain === targetSubdomain;
  if (subdomainMatches && existing.status === "PUBLISHED") {
    const existingPrimaryHost = String(existing.primary_host ?? "").trim().toLowerCase();
    let publishedCfg = await fetchPublishedSiteConfig(existingPrimaryHost || targetHost, apiFn);
    if (!publishedCfg && existingPrimaryHost && existingPrimaryHost !== targetHost) {
      publishedCfg = await fetchPublishedSiteConfig(targetHost, apiFn);
    }
    if (siteConfigsEqual(publishedCfg, spec.config)) {
      return { created: false, site: existing };
    }
  }

  const draftMatches = subdomainMatches && siteConfigsEqual(existing.config, spec.config);
  if (!draftMatches) {
    await apiFn("PUT", "/api/v1/seller/site/draft", {
      token: sellerToken,
      body: {
        subdomain: targetSubdomain,
        config: spec.config,
      },
    });
  }

  const pubRes = await apiFn("POST", "/api/v1/seller/site/publish", {
    token: sellerToken,
    body: {
      note: spec.publishNote,
    },
  });

  if (pubRes.data?.outcome === "PENDING_REVIEW") {
    await approveSiteReview(pubRes.data.review, adminToken, apiFn);
    const liveRes = await apiFn("GET", "/api/v1/seller/site", { token: sellerToken });
    return { created: true, site: liveRes.data.site };
  }

  const publishedSite = pubRes.data?.site ?? { subdomain: targetSubdomain, status: "PUBLISHED" };
  return { created: true, site: publishedSite };
}

export async function ensureShopVouchers(sellerToken, vouchers, apiFn, nowMs = Date.now()) {
  if (!Array.isArray(vouchers) || vouchers.length === 0) {
    return { created: 0, existing: 0, voucherByCode: new Map() };
  }

  const listRes = await apiFn("GET", "/api/v1/seller/vouchers?include_inactive=true", {
    token: sellerToken,
  });
  const existingList = Array.isArray(listRes.data?.vouchers) ? listRes.data.vouchers : [];
  const existingByCode = new Map();
  for (const v of existingList) {
    if (String(v?.status || "").trim().toUpperCase() === "DELETED") continue;
    const codeUpper = String(v?.code || "").trim().toUpperCase();
    if (codeUpper) existingByCode.set(codeUpper, v);
  }

  const voucherByCode = new Map(existingByCode);
  const startsAt = new Date(nowMs - 60 * 60 * 1000).toISOString();
  let created = 0;
  let existing = 0;

  for (const v of vouchers) {
    const code = String(v?.code || "").trim();
    const codeUpper = code.toUpperCase();
    const name = String(v?.name || "").trim();
    const discountType = String(v?.discount_type || "").trim().toUpperCase();
    if (!code || !name) {
      throw new Error(`Invalid shop voucher spec: code and name are required`);
    }
    if (discountType !== "PERCENT" && discountType !== "FIXED") {
      throw new Error(`Invalid discount_type "${v?.discount_type}" for voucher ${code}`);
    }
    if (discountType === "PERCENT" && (!Number.isInteger(v.value) || v.value < 1 || v.value > 90)) {
      throw new Error(`Invalid PERCENT value ${v.value} for voucher ${code} (expected integer 1..90)`);
    }
    if (discountType === "FIXED" && (!Number.isInteger(v.value) || v.value <= 0)) {
      throw new Error(`Invalid FIXED value ${v.value} for voucher ${code} (expected positive integer VND)`);
    }
    if (!Number.isInteger(v.quota) || v.quota <= 0) {
      throw new Error(`Invalid quota ${v.quota} for voucher ${code}`);
    }
    if (!Number.isInteger(v.days) || v.days <= 0) {
      throw new Error(`Invalid days ${v.days} for voucher ${code}`);
    }

    if (existingByCode.has(codeUpper)) {
      existing += 1;
      continue;
    }

    const endsAt = new Date(nowMs + v.days * 24 * 60 * 60 * 1000).toISOString();
    const payload = {
      code,
      name,
      scope: "SHOP",
      discount_type: discountType,
      value_vnd: discountType === "FIXED" ? v.value : 0,
      discount_percent: discountType === "PERCENT" ? v.value : 0,
      max_discount_vnd: discountType === "PERCENT" ? Math.trunc(v.max_discount_vnd || 0) : 0,
      min_order_vnd: Math.trunc(v.min_order_vnd || 0),
      quota: v.quota,
      per_user_limit: Number.isInteger(v.per_user_limit) && v.per_user_limit > 0 ? v.per_user_limit : 5,
      budget_vnd: 0,
      starts_at: startsAt,
      ends_at: endsAt,
    };

    const createRes = await apiFn("POST", "/api/v1/seller/vouchers", {
      token: sellerToken,
      body: payload,
      allowStatuses: [409],
    });
    if (createRes.status === 409) {
      const refetchRes = await apiFn("GET", "/api/v1/seller/vouchers?include_inactive=true", {
        token: sellerToken,
      });
      const refetched = Array.isArray(refetchRes.data?.vouchers) ? refetchRes.data.vouchers : [];
      for (const item of refetched) {
        if (String(item?.status || "").trim().toUpperCase() === "DELETED") continue;
        const itemCode = String(item?.code || "").trim().toUpperCase();
        if (itemCode) {
          existingByCode.set(itemCode, item);
          voucherByCode.set(itemCode, item);
        }
      }
      existing += 1;
      continue;
    }
    const createdVoucher = createRes.data?.voucher || { ...payload };
    existingByCode.set(codeUpper, createdVoucher);
    voucherByCode.set(codeUpper, createdVoucher);
    created += 1;
  }

  return { created, existing, voucherByCode };
}

/**
 * Resolves, registers (if missing), verifies ownership, and admin-approves a seeded shop.
 * Guards against approving or mutating a real user's shop that happens to share the same slug/name:
 * checks `backendShop.owner_user_id === expectedOwnerUserId` across ALL branches BEFORE calling `/review`,
 * and never leaks the foreign owner's user ID or email in error messages.
 */
export async function ensureOwnedShopAndApprove({
  adminToken,
  sellerToken,
  expectedOwnerUserId,
  shopPayload,
  existingShops = [],
  approvalReason = "Seed shop approval",
  listAllAdminShopsFn = defaultListAllAdminShops,
  apiFn,
}) {
  let shopsList = existingShops;
  const targetSlug = String(shopPayload.slug || "").trim().toLowerCase();
  const targetNameNorm = normalizeText(shopPayload.name);
  const findShop = (list) =>
    list.find((s) => s.owner_user_id === expectedOwnerUserId) ||
    (targetSlug ? list.find((s) => String(s.slug || "").trim().toLowerCase() === targetSlug) : null) ||
    (targetNameNorm ? list.find((s) => normalizeText(s.name) === targetNameNorm) : null) ||
    null;

  let backendShop = findShop(shopsList);
  let created = false;
  if (!backendShop) {
    const regRes = await apiFn("POST", "/api/v1/shops/register", {
      token: sellerToken,
      body: shopPayload,
      allowStatuses: [409],
    });
    if (regRes.status === 409) {
      shopsList = await listAllAdminShopsFn(adminToken, apiFn);
      backendShop = findShop(shopsList);
    } else {
      backendShop = regRes.data.shop;
      created = true;
      shopsList.push(backendShop);
    }
  }
  if (!backendShop) {
    throw new Error(`Failed to resolve shop "${shopPayload.name}" (slug="${shopPayload.slug}")`);
  }

  if (!backendShop.owner_user_id || backendShop.owner_user_id !== expectedOwnerUserId) {
    throw new Error(
      `Shop ownership conflict for "${shopPayload.name}" (slug="${shopPayload.slug}"): existing shop is owned by another user; refusing to approve or modify`
    );
  }

  if (backendShop.status !== "ACTIVE") {
    const reviewRes = await apiFn("POST", `/api/v1/admin/shops/${backendShop.id}/review`, {
      token: adminToken,
      body: {
        decision: "APPROVE",
        reason: approvalReason,
      },
    });
    backendShop = reviewRes.data.shop;
  }

  return { shop: backendShop, created, existingShops: shopsList };
}

function skuAttributesEqual(a, b) {
  const objA = a && typeof a === "object" && !Array.isArray(a) ? a : {};
  const objB = b && typeof b === "object" && !Array.isArray(b) ? b : {};
  const keysA = Object.keys(objA).sort();
  const keysB = Object.keys(objB).sort();
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i += 1) {
    const k = keysA[i];
    if (k !== keysB[i]) return false;
    if (String(objA[k] ?? "") !== String(objB[k] ?? "")) return false;
  }
  return true;
}

function stringArraysEqual(a, b) {
  const arrA = Array.isArray(a) ? a : [];
  const arrB = Array.isArray(b) ? b : [];
  if (arrA.length !== arrB.length) return false;
  for (let i = 0; i < arrA.length; i += 1) {
    if (String(arrA[i] ?? "") !== String(arrB[i] ?? "")) return false;
  }
  return true;
}

function normalizeNonNegativeStock(raw) {
  const num = Number(raw ?? 0);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.trunc(num);
}

function buildDesiredVerticalSkus(prodSpec, shopSlug, desiredImages, urlByKey) {
  return (prodSpec.skus || []).map((sku) => {
    if (!Number.isInteger(sku.price_vnd) || sku.price_vnd <= 0) {
      throw new Error(`Invalid price_vnd for SKU ${sku.sku_code} in shop ${shopSlug}`);
    }
    if (!Number.isInteger(sku.stock) || sku.stock < 0) {
      throw new Error(`Invalid stock for SKU ${sku.sku_code} in shop ${shopSlug}`);
    }
    if (!Number.isInteger(sku.weight_grams) || sku.weight_grams <= 0) {
      throw new Error(`Invalid weight_grams for SKU ${sku.sku_code} in shop ${shopSlug}`);
    }
    return {
      sku_code: String(sku.sku_code ?? "").trim(),
      name: String(sku.name ?? "").trim(),
      attributes: sku.attributes || {},
      price_vnd: sku.price_vnd,
      stock: sku.stock,
      weight_grams: sku.weight_grams,
      image_url: sku.image ? urlByKey.get(stripImgPrefix(sku.image)) : desiredImages[0] || "",
    };
  });
}

/**
 * Compares an existing backend product against the desired vertical spec and returns
 * a PUT /api/v1/seller/products/{id} payload if any converged field differs, or null when identical.
 *
 * Backend UpdateProduct semantics (services/product/internal/server/server.go):
 * - Active SKUs are matched by `id`; any active SKU omitted from `skus` is deactivated.
 * - `stock` is overwritten when `in.Stock != cur.Stock`, so existing SKUs MUST keep backend `stock`.
 * - New SKUs (without `id`) are created with the spec's `stock`.
 * - Extra backend active SKUs not in spec are preserved verbatim so none are deactivated.
 */
export function buildVerticalProductUpdatePayload(backendProd, desired) {
  let changed =
    String(backendProd?.category_id ?? "") !== String(desired.category_id ?? "") ||
    String(backendProd?.name ?? "").trim() !== String(desired.name ?? "").trim() ||
    String(backendProd?.description ?? "").trim() !== String(desired.description ?? "").trim() ||
    !stringArraysEqual(backendProd?.images, desired.images);

  const activeBackendSkus = (Array.isArray(backendProd?.skus) ? backendProd.skus : []).filter(
    (s) => s && s.is_active !== false
  );
  const backendByCode = new Map();
  for (const s of activeBackendSkus) {
    const codeKey = String(s.sku_code ?? "").trim().toUpperCase();
    if (codeKey) backendByCode.set(codeKey, s);
  }

  const matchedBackendSkus = new Set();
  const mergedSkus = [];

  for (const specSku of desired.skus || []) {
    const codeKey = String(specSku.sku_code ?? "").trim().toUpperCase();
    const existingSku = backendByCode.get(codeKey);
    if (!existingSku) {
      changed = true;
      mergedSkus.push({
        sku_code: specSku.sku_code,
        name: specSku.name,
        attributes: specSku.attributes || {},
        price_vnd: specSku.price_vnd,
        stock: specSku.stock,
        weight_grams: specSku.weight_grams,
        image_url: specSku.image_url,
      });
      continue;
    }

    matchedBackendSkus.add(existingSku);
    const skuChanged =
      String(existingSku.sku_code ?? "").trim() !== String(specSku.sku_code ?? "").trim() ||
      String(existingSku.name ?? "").trim() !== String(specSku.name ?? "").trim() ||
      !skuAttributesEqual(existingSku.attributes, specSku.attributes) ||
      Number(existingSku.price_vnd) !== specSku.price_vnd ||
      Number(existingSku.weight_grams) !== specSku.weight_grams ||
      String(existingSku.image_url ?? "").trim() !== String(specSku.image_url ?? "").trim();

    if (skuChanged) {
      changed = true;
    }

    const payloadSku = {
      sku_code: specSku.sku_code,
      name: specSku.name,
      attributes: specSku.attributes || {},
      price_vnd: specSku.price_vnd,
      stock: normalizeNonNegativeStock(existingSku.stock),
      weight_grams: specSku.weight_grams,
      image_url: specSku.image_url,
    };
    if (existingSku.id) {
      payloadSku.id = existingSku.id;
    }
    mergedSkus.push(payloadSku);
  }

  // Keep any active backend SKU absent from spec so UpdateProduct does not deactivate it.
  for (const extraSku of activeBackendSkus) {
    if (matchedBackendSkus.has(extraSku)) continue;
    const payloadSku = {
      sku_code: extraSku.sku_code,
      name: extraSku.name,
      attributes: extraSku.attributes || {},
      price_vnd: Number(extraSku.price_vnd),
      stock: normalizeNonNegativeStock(extraSku.stock),
      weight_grams: Number(extraSku.weight_grams ?? 0),
      image_url: extraSku.image_url ?? "",
    };
    if (extraSku.id) {
      payloadSku.id = extraSku.id;
    }
    mergedSkus.push(payloadSku);
  }

  if (!changed) {
    return null;
  }

  return {
    category_id: desired.category_id,
    name: desired.name,
    description: desired.description,
    images: desired.images,
    skus: mergedSkus,
  };
}

/**
 * Seed a single vertical shop idempotently.
 * Aborts with ZERO API calls if any image key is missing from manifest (always) or from cache
 * (strict in prod / when profile !== "dev"; dev profile uses generated solid-color PNG fallbacks).
 */
export async function seedVerticalShop({
  shopSpec,
  adminToken,
  imagesManifest,
  imageDir,
  profile,
  categoryBySlug,
  shippingDir,
  existingShops,
  templatesByKey = new Map(),
  getSellerPassword,
  ensureUserFn,
  loginFn,
  ensureDefaultAddressFn,
  uploadImageFn = uploadImage,
  listAllAdminShopsFn = defaultListAllAdminShops,
  listAllSellerProductsFn = defaultListAllSellerProducts,
  apiFn,
  siteRootDomain,
  nowMs = Date.now(),
}) {
  const allowFallback = profile === "dev";
  // 0. Pre-flight check ALL image keys BEFORE performing any write or API call.
  const imageKeys = collectShopImageKeys(shopSpec);
  const { missing, missingInManifest, missingFiles, fallbackKeys } = findMissingImageKeys(
    imageKeys,
    imagesManifest,
    imageDir,
    { allowFallback }
  );
  if (missing.length > 0) {
    console.error(
      `  [abort] Skipping vertical shop "${shopSpec.slug}": ${missing.length} image key(s) missing:` +
        (missingInManifest.length > 0 ? ` manifest=[${missingInManifest.join(", ")}]` : "") +
        (missingFiles.length > 0 ? ` cache=[${missingFiles.join(", ")}]` : "")
    );
    return {
      aborted: true,
      slug: shopSpec.slug,
      missingKeys: missing,
      missingInManifest,
      missingFiles,
    };
  }

  const emailLocal = String(shopSpec.seller?.email_local || shopSpec.slug)
    .trim()
    .toLowerCase();
  const sellerEmail = `${emailLocal}@${DEMO_SHOP_EMAIL_DOMAIN}`;
  const sellerPhone = cleanPhone(shopSpec.seller?.phone);
  const sellerPassword = await getSellerPassword(sellerEmail);

  // 1. Seller user.
  let sellerSession = await ensureUserFn(adminToken, {
    fullName: shopSpec.seller.full_name,
    email: sellerEmail,
    phone: sellerPhone,
    password: sellerPassword,
  });
  const sellerCreated = Boolean(sellerSession.created);

  // 2. Pickup address.
  const addrSpec = shopSpec.pickup_address;
  const pickupAddress = await ensureDefaultAddressFn(sellerSession.token, shippingDir, {
    recipientName: addrSpec.recipient_name,
    recipientPhone: cleanPhone(addrSpec.phone || sellerPhone),
    provinceNameHint: addrSpec.province,
    wardHint: addrSpec.ward,
    streetAddress: addrSpec.street,
  });

  // 3. Register shop, verify owner BEFORE admin review, and approve.
  const shopRes = await ensureOwnedShopAndApprove({
    adminToken,
    sellerToken: sellerSession.token,
    expectedOwnerUserId: sellerSession.user.id,
    shopPayload: {
      name: shopSpec.name,
      slug: shopSpec.slug,
      description: ensureSampleShopLabel(shopSpec.description),
      pickup_address_id: pickupAddress.id,
      contact_phone: sellerPhone,
      business_license_doc: `GPKD-SEED-${shopSpec.slug.toUpperCase()}`,
    },
    existingShops,
    approvalReason: "Seed vertical showcase shop approval",
    listAllAdminShopsFn,
    apiFn,
  });
  const backendShop = shopRes.shop;
  const shopCreated = shopRes.created;

  if (sellerSession.user.role !== "seller" || sellerSession.user.shop_id !== backendShop.id) {
    sellerSession = await loginFn(sellerEmail, sellerPassword);
  }
  if (sellerSession.user.role !== "seller" || sellerSession.user.shop_id !== backendShop.id) {
    throw new Error(
      `Seller ${sellerEmail} expected role=seller & shop_id=${backendShop.id}, got role=${sellerSession.user.role} shop_id=${sellerSession.user.shop_id}`
    );
  }

  // 4. Upload all images sequentially for this shop.
  const fallbackUsedKeys = new Set(fallbackKeys);
  const urlByKey = new Map();
  for (const key of imageKeys) {
    const url = await uploadImageFn(apiFn, sellerSession.token, key, imageDir, {
      allowFallback,
      manifest: imagesManifest,
      onFallback: (k) => fallbackUsedKeys.add(k),
    });
    urlByKey.set(key, url);
  }

  // 5. Products (idempotent by slug, sku_code, or normalized name) + admin approval.
  const existingProds = await listAllSellerProductsFn(sellerSession.token, apiFn);
  const existingBySlug = new Map();
  const existingBySkuCode = new Map();
  const existingByName = new Map();
  for (const p of existingProds) {
    if (p.slug) existingBySlug.set(String(p.slug).trim().toLowerCase(), p);
    existingByName.set(normalizeText(p.name), p);
    for (const sku of p.skus || []) {
      if (sku.sku_code) existingBySkuCode.set(String(sku.sku_code).trim().toUpperCase(), p);
    }
  }

  const productByKey = new Map();
  const productStats = { created: 0, existing: 0, updated: 0 };

  for (const prodSpec of shopSpec.products || []) {
    const category = categoryBySlug.get(prodSpec.category_slug);
    if (!category) {
      throw new Error(
        `Unknown category_slug "${prodSpec.category_slug}" for product "${prodSpec.key}" in shop "${shopSpec.slug}"`
      );
    }
    const desiredSlug = String(prodSpec.slug || prodSpec.key).trim().toLowerCase();
    const desiredImages = (prodSpec.images || []).map((k) => urlByKey.get(stripImgPrefix(k)));
    const desiredSkus = buildDesiredVerticalSkus(prodSpec, shopSpec.slug, desiredImages, urlByKey);

    let backendProd =
      existingBySlug.get(desiredSlug) ||
      (prodSpec.skus || [])
        .map((s) => existingBySkuCode.get(String(s.sku_code || "").trim().toUpperCase()))
        .find(Boolean) ||
      existingByName.get(normalizeText(prodSpec.name)) ||
      null;

    if (backendProd) {
      productStats.existing += 1;
      const updatePayload = buildVerticalProductUpdatePayload(backendProd, {
        category_id: category.id,
        name: String(prodSpec.name ?? "").trim(),
        description: String(prodSpec.description ?? "").trim(),
        images: desiredImages,
        skus: desiredSkus,
      });
      if (updatePayload) {
        const updRes = await apiFn(
          "PUT",
          `/api/v1/seller/products/${encodeURIComponent(backendProd.id)}`,
          {
            token: sellerSession.token,
            body: updatePayload,
          }
        );
        backendProd = updRes.data?.product ?? backendProd;
        productStats.updated += 1;
      }
    } else {
      const createRes = await apiFn("POST", "/api/v1/seller/products", {
        token: sellerSession.token,
        body: {
          category_id: category.id,
          name: prodSpec.name,
          slug: desiredSlug,
          description: prodSpec.description,
          images: desiredImages,
          skus: desiredSkus,
        },
      });
      backendProd = createRes.data.product;
      productStats.created += 1;
    }

    if (backendProd.status !== "APPROVED" && backendProd.status !== "OUT_OF_STOCK") {
      const revRes = await apiFn("POST", `/api/v1/admin/products/${backendProd.id}/review`, {
        token: adminToken,
        body: {
          decision: "APPROVE",
          reason: "Seed vertical showcase product approval",
        },
      });
      backendProd = revRes.data.product;
    }

    productByKey.set(prodSpec.key, backendProd);
  }

  // 6. Collections (MANUAL).
  const collectionStats = { created: 0, existing: 0, updated: 0 };
  for (const colSpec of shopSpec.collections || []) {
    const productIds = (colSpec.product_keys || [])
      .map((k) => productByKey.get(k)?.id)
      .filter(Boolean);
    const coverImageUrl = colSpec.cover_image
      ? urlByKey.get(stripImgPrefix(colSpec.cover_image)) || ""
      : "";
    const colRes = await ensureShopCollection(
      sellerSession.token,
      {
        slug: colSpec.slug,
        title: colSpec.title,
        description: colSpec.description || "",
        coverImageUrl,
        productIds,
      },
      apiFn
    );
    if (colRes.created) collectionStats.created += 1;
    else {
      collectionStats.existing += 1;
      if (colRes.updated) collectionStats.updated += 1;
    }
  }

  // 6b. Shop vouchers (showcase layer, idempotent by code).
  const voucherRes = await ensureShopVouchers(
    sellerSession.token,
    shopSpec.vouchers,
    apiFn,
    nowMs
  );
  const voucherStats = { created: voucherRes.created, existing: voucherRes.existing };

  // 7. Site draft + publish (with recursive img: substitution).
  const siteStats = { created: 0, existing: 0 };
  let publishedSite = null;
  if (shopSpec.site && shopSpec.subdomain) {
    const siteConfig = buildVerticalSiteConfig(shopSpec, urlByKey, productByKey, templatesByKey);
    const siteRes = await ensurePublishedSite(
      sellerSession.token,
      {
        subdomain: shopSpec.subdomain,
        publishNote: `Xuất bản giao diện mẫu ${shopSpec.name}`,
        config: siteConfig,
      },
      siteRootDomain,
      apiFn,
      adminToken
    );
    if (siteRes.created) siteStats.created += 1;
    else siteStats.existing += 1;
    publishedSite = siteRes.site;
  }

  const skuByCode = new Map();
  for (const prod of productByKey.values()) {
    for (const sku of prod?.skus || []) {
      if (sku?.sku_code) {
        skuByCode.set(String(sku.sku_code).trim().toUpperCase(), sku);
      }
    }
  }

  const fallbackImages = [...fallbackUsedKeys].sort();

  return {
    aborted: false,
    slug: shopSpec.slug,
    sellerCreated,
    shopCreated,
    imagesUploaded: imageKeys.length,
    fallbackImages,
    fallbackImageCount: fallbackImages.length,
    products: productStats,
    collections: collectionStats,
    vouchers: voucherStats,
    sites: siteStats,
    sellerEntry: {
      shopSpec,
      backendShop,
      subdomain: shopSpec.subdomain || "",
      account: { email: sellerEmail, phone: sellerPhone, fullName: shopSpec.seller.full_name },
      token: sellerSession.token,
      user: sellerSession.user,
      productByKey,
      skuByCode,
      voucherByCode: voucherRes.voucherByCode,
      site: publishedSite,
    },
  };
}

/**
 * Seed all vertical showcase shops sequentially; missing images abort only the affected shop
 * and are reported in failedShops so the caller can exit non-zero after finishing valid shops.
 */
export async function seedVerticalShops({
  shopSpecs,
  adminToken,
  imagesManifest,
  imageDir,
  profile,
  categoryBySlug,
  shippingDir,
  existingShops = [],
  templatesByKey,
  getSellerPassword,
  ensureUserFn,
  loginFn,
  ensureDefaultAddressFn,
  uploadImageFn = uploadImage,
  listAllAdminShopsFn = defaultListAllAdminShops,
  listAllSellerProductsFn = defaultListAllSellerProducts,
  apiFn,
  siteRootDomain,
  nowMs = Date.now(),
}) {
  let resolvedTemplates = templatesByKey;
  if (!resolvedTemplates) {
    resolvedTemplates = new Map();
    const tplRes = await apiFn("GET", "/api/v1/site-templates", {
      allowStatuses: [404, 502, 503],
    });
    if (tplRes.status === 200 && Array.isArray(tplRes.data?.templates)) {
      for (const tpl of tplRes.data.templates) {
        if (tpl?.slug) resolvedTemplates.set(String(tpl.slug).trim().toLowerCase(), tpl);
        if (tpl?.id) resolvedTemplates.set(String(tpl.id).trim().toLowerCase(), tpl);
      }
    }
  }

  const fallbackImageKeys = new Set();
  const result = {
    sellers: { created: 0, existing: 0 },
    shops: { created: 0, existing: 0 },
    products: { created: 0, existing: 0, updated: 0 },
    collections: { created: 0, existing: 0, updated: 0 },
    vouchers: { created: 0, existing: 0 },
    sites: { created: 0, existing: 0 },
    imagesUploaded: 0,
    fallbackImages: [],
    fallbackImageCount: 0,
    failedShops: [],
    sellerByShopSlug: new Map(),
    sellerByBackendShopId: new Map(),
  };

  for (const shopSpec of shopSpecs || []) {
    const res = await seedVerticalShop({
      shopSpec,
      adminToken,
      imagesManifest,
      imageDir,
      profile,
      categoryBySlug,
      shippingDir,
      existingShops,
      templatesByKey: resolvedTemplates,
      getSellerPassword,
      ensureUserFn,
      loginFn,
      ensureDefaultAddressFn,
      uploadImageFn,
      listAllAdminShopsFn,
      listAllSellerProductsFn,
      apiFn,
      siteRootDomain,
      nowMs,
    });

    if (res.aborted) {
      result.failedShops.push({
        slug: res.slug,
        missingKeys: res.missingKeys,
        missingInManifest: res.missingInManifest,
        missingFiles: res.missingFiles,
      });
      continue;
    }

    if (res.sellerCreated) result.sellers.created += 1;
    else result.sellers.existing += 1;
    if (res.shopCreated) result.shops.created += 1;
    else result.shops.existing += 1;
    result.products.created += res.products.created;
    result.products.existing += res.products.existing;
    result.products.updated += res.products.updated;
    result.collections.created += res.collections.created;
    result.collections.existing += res.collections.existing;
    result.collections.updated += res.collections.updated;
    result.vouchers.created += res.vouchers.created;
    result.vouchers.existing += res.vouchers.existing;
    result.sites.created += res.sites.created;
    result.sites.existing += res.sites.existing;
    result.imagesUploaded += res.imagesUploaded;
    for (const k of res.fallbackImages || []) fallbackImageKeys.add(k);
    result.sellerByShopSlug.set(shopSpec.slug, res.sellerEntry);
    result.sellerByBackendShopId.set(res.sellerEntry.backendShop.id, res.sellerEntry);
  }

  result.fallbackImages = [...fallbackImageKeys].sort();
  result.fallbackImageCount = result.fallbackImages.length;

  return result;
}
