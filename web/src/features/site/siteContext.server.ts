// Server-only helpers shared by every page under `app/(site)/s/[host]/` (site host pages).
import { cache } from "react";
import { headers } from "next/headers";
import { CATEGORIES, PRODUCTS, type CategoryInfo, type Product } from "@/data/products";
import { extractQueueEnabledByFlashSaleId } from "@/features/checkout/flashSaleQueue";
import { SHOPS, type Shop } from "@/data/shops";
import { VOUCHERS, type Voucher } from "@/data/vouchers";
import {
  mergeShops,
  mergeVouchers,
  resolveFreshShopFlashSales,
  type GwCategory,
  type GwFlashSale,
  type GwProduct,
  type GwShop,
  type SiteFlashSaleSlot,
} from "@/lib/catalog-map";
import type { GwVoucher as CommerceGwVoucher } from "@/features/commerce/types";
import { APP_ORIGINS, getSiteRootDomain } from "@/lib/server/config";
import { GatewayError, SAFE_MESSAGES, logServer } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { resolveRequestHost, resolveRequestProto } from "@/lib/server/http";
import { loadShopSiteRenderData } from "@/lib/server/sites";
import { STOREFRONT_CHANNEL } from "@/lib/server/storefront";
import { deriveMarketplaceOrigin, deriveSiteOrigin, normalizeHostHeader } from "@/lib/site/host";
import {
  parseSiteConfig,
  type PublicSitePayload,
  type SiteConfig,
  type SiteDTO,
  type SitePublicShopDTO,
} from "@/lib/site/types";
import { annotateVouchersNewUserOnly } from "./pdpVoucherHelpers";
import {
  fetchShopRatingSummaryWith,
  fetchShopResponseStatsWith,
  resolveShopVacationState,
  type ShopRatingSummary,
  type ShopResponseStats,
  type ShopVacationState,
} from "./shopTrustSignals";
import type { SiteTemplateConfig } from "./templateTypes";
import { normalizeSiteTemplateConfig } from "./templateValidator";

const SITE_REVALIDATE_SECONDS = 30;
const SHOP_RATING_SUMMARY_TIMEOUT_MS = 2_500;

interface RawPublicShopFields extends Partial<SitePublicShopDTO> {
  follower_count?: number;
  vacation_mode?: boolean;
  vacation_message?: string;
  vacation_until?: string | null;
}

interface RawPublicSiteResponse {
  site?: Partial<SiteDTO> & {
    config?: unknown;
    published_config?: unknown;
    config_json?: unknown;
  };
  shop?: RawPublicShopFields;
  config?: unknown;
}

interface PublishedSiteTemplateRecord {
  payload: PublicSitePayload;
  templateConfig: SiteTemplateConfig;
  followerCount: number | null;
  vacation: ShopVacationState;
}

function normalizePublishedSiteTemplate(
  raw: RawPublicSiteResponse | null | undefined
): PublishedSiteTemplateRecord | null {
  if (!raw || !raw.site) return null;
  const s = raw.site;
  if (!s.id || !s.shop_id) return null;
  if (String(s.status ?? "").toUpperCase() !== "PUBLISHED") return null;

  const shopStatus = raw.shop?.status ? String(raw.shop.status).toUpperCase() : "ACTIVE";
  if (shopStatus && shopStatus !== "ACTIVE") return null;

  const shop: SitePublicShopDTO = {
    id: raw.shop?.id || s.shop_id,
    name: raw.shop?.name || s.shop_name || "Cửa hàng trên NexusMart",
    description: raw.shop?.description || "",
    status: shopStatus || "ACTIVE",
    ...(typeof raw.shop?.created_at === "string" && raw.shop.created_at.trim()
      ? { created_at: raw.shop.created_at.trim() }
      : {}),
  };

  const configSource = s.config ?? s.published_config ?? s.config_json ?? raw.config;
  const templateConfig = normalizeSiteTemplateConfig(configSource, shop.name);
  if (!templateConfig) return null;

  const v1Config: SiteConfig = parseSiteConfig(configSource, shop.name) ?? {
    theme: templateConfig.theme,
    sections: [],
  };

  const site: SiteDTO = {
    id: s.id,
    shop_id: s.shop_id,
    shop_name: shop.name,
    subdomain: s.subdomain || "",
    primary_host: (s.primary_host || "").toLowerCase(),
    status: "PUBLISHED",
    config: v1Config,
    published_version_id: s.published_version_id ?? null,
    published_version_number: s.published_version_number,
    published_at: s.published_at ?? null,
    created_at: s.created_at,
    updated_at: s.updated_at,
  };

  const rawFollowerCount = raw.shop?.follower_count;
  const followerCount =
    typeof rawFollowerCount === "number" &&
    Number.isFinite(rawFollowerCount) &&
    Number.isInteger(rawFollowerCount) &&
    rawFollowerCount >= 0
      ? rawFollowerCount
      : null;
  const vacation = resolveShopVacationState(raw.shop);

  return {
    payload: { site, shop, config: v1Config },
    templateConfig,
    followerCount,
    vacation,
  };
}

/**
 * Anonymous, tagged fetch of a PUBLISHED site preserving FULL v2 `SiteTemplateConfig`
 * (including `layout`, `sections` with `variant`/`settings`/`blocks`, and `pages.*`),
 * while auto-upgrading legacy v1 configs seamlessly.
 */
export const fetchPublishedSiteTemplateByHost = cache(
  async (rawHost: string): Promise<PublishedSiteTemplateRecord | null> => {
    const { hostname } = normalizeHostHeader(rawHost);
    if (!hostname) return null;

    try {
      const data = await gw<RawPublicSiteResponse>("/api/v1/sites/by-host", {
        auth: "none",
        query: { host: hostname },
        revalidate: SITE_REVALIDATE_SECONDS,
        tags: [`site-host:${hostname}`],
      });
      return normalizePublishedSiteTemplate(data);
    } catch (err) {
      if (err instanceof GatewayError && err.kind === "not_found") {
        return null;
      }
      logServer("warn", "site_template_by_host_fetch_failed", {
        host: hostname,
        kind: err instanceof GatewayError ? err.kind : "unknown",
        trace_id: err instanceof GatewayError ? err.traceId : "",
      });
      throw err;
    }
  }
);

/**
 * Public, short-cached server fetch of a shop's aggregate rating summary (UC-B21).
 * Uses a short timeout and swallows errors/404 into `null` so storefront pages degrade cleanly.
 */
export const loadShopRatingSummary = cache(
  async (shopId: string): Promise<ShopRatingSummary | null> =>
    fetchShopRatingSummaryWith(shopId, (cleanShopId) =>
      gw<unknown>(`/api/v1/shops/${encodeURIComponent(cleanShopId)}/rating-summary`, {
        auth: "none",
        revalidate: SITE_REVALIDATE_SECONDS,
        timeoutMs: SHOP_RATING_SUMMARY_TIMEOUT_MS,
      })
    )
);

/**
 * Public, short-cached server fetch of a shop's chat response stats (UC-B21).
 */
export const loadShopResponseStats = cache(
  async (shopId: string): Promise<ShopResponseStats | null> =>
    fetchShopResponseStatsWith(shopId, (cleanShopId) =>
      gw<unknown>(`/api/v1/shops/${encodeURIComponent(cleanShopId)}/response-stats`, {
        auth: "none",
        revalidate: SITE_REVALIDATE_SECONDS,
        timeoutMs: SHOP_RATING_SUMMARY_TIMEOUT_MS,
      })
    )
);

export interface SiteRequestContext {
  payload: PublicSitePayload;
  /** Full v2 template config (legacy v1 configs are upgraded losslessly). */
  templateConfig: SiteTemplateConfig;
  /** Normalized site hostname (primary host when the backend reports one). */
  siteHost: string;
  /** Public origin of this site, e.g. `http://bach-dang.nexusmart.localhost:3402`. */
  siteOrigin: string;
  /** Origin of the NexusMart root host. */
  platformOrigin: string;
  brandName: string;
  followerCount: number | null;
  vacation: ShopVacationState;
}

/**
 * The PUBLISHED site behind a `[host]` route segment (set by the middleware rewrite from the
 * request `Host`, never from client input). Null when the site is unknown, draft or suspended.
 */
export const loadSiteContext = cache(
  async (hostParam: string): Promise<SiteRequestContext | null> => {
    const decodedHost = decodeURIComponent(hostParam);
    const record = await fetchPublishedSiteTemplateByHost(decodedHost);
    if (!record) return null;

    const { payload, templateConfig, followerCount, vacation } = record;
    const siteHost = payload.site.primary_host || decodedHost;
    const h = await headers();
    const rawHost = resolveRequestHost(h, siteHost);
    const proto = resolveRequestProto(h, "http://localhost");
    return {
      payload,
      templateConfig,
      siteHost,
      siteOrigin: deriveSiteOrigin({ siteHost, rawHost, proto }),
      platformOrigin: deriveMarketplaceOrigin({
        rawHost,
        proto,
        rootDomain: getSiteRootDomain(),
        appOrigin: APP_ORIGINS[0],
      }),
      brandName: templateConfig.theme.brand_name?.trim() || payload.shop.name,
      followerCount,
      vacation,
    };
  }
);

export interface SiteTemplateBundle {
  payload: PublicSitePayload;
  templateConfig: SiteTemplateConfig;
  shopProfile: Shop | null;
  categories: CategoryInfo[];
  products: Product[];
  vouchers: Voucher[];
  flashSlots: SiteFlashSaleSlot[];
  followerCount: number | null;
  vacation: ShopVacationState;
}

/**
 * Full multi-template storefront bundle for public site pages (`/`, `/products`, `/cart`,
 * `/about`, `/policies`, `/search`), preserving full v2 `SiteTemplateConfig`.
 */
export const loadSiteTemplateBundle = cache(
  async (hostParam: string): Promise<SiteTemplateBundle | null> => {
    const decodedHost = decodeURIComponent(hostParam);
    const record = await fetchPublishedSiteTemplateByHost(decodedHost);
    if (!record) return null;

    const { payload, templateConfig, followerCount, vacation } = record;
    const renderData = await loadShopSiteRenderData(payload.shop, {
      siteId: payload.site.id,
      siteHost: payload.site.primary_host || decodedHost,
    });

    return {
      payload,
      templateConfig,
      followerCount,
      vacation,
      ...renderData,
    };
  }
);

/**
 * Live + upcoming flash sales strictly filtered to this site's shop using fresh product fetches
 * (no bundle product cache, bounded batch `sku_ids` queries, excludes hidden/deleted/foreign items).
 */
export async function loadSiteFlashSales(hostParam: string): Promise<{
  brandName: string;
  shopName: string;
  slots: SiteFlashSaleSlot[];
  queueEnabledBySlotId: Record<string, boolean>;
  products: Product[];
  vacation: ShopVacationState;
  error: string | null;
} | null> {
  const decodedHost = decodeURIComponent(hostParam);
  const record = await fetchPublishedSiteTemplateByHost(decodedHost);
  if (!record) return null;

  const { payload, templateConfig, vacation } = record;
  const shop = payload.shop;
  const shopId = payload.site.shop_id;
  const brandName = templateConfig.theme.brand_name?.trim() || shop.name;

  try {
    const res = await gw<{ flash_sales?: GwFlashSale[] | null }>("/api/v1/flash-sales", {
      auth: "none",
      query: { include_upcoming: true },
    });

    const gwShop: GwShop = {
      id: shopId,
      name: shop.name,
      description: shop.description,
      status: shop.status ?? "ACTIVE",
    };
    const shopProfile = mergeShops([gwShop], SHOPS)[0] ?? null;
    const shopIdByBackend = new Map<string, string>();
    if (shopProfile) {
      shopIdByBackend.set(shopId, shopProfile.id);
    }

    const { slots, products } = await resolveFreshShopFlashSales({
      shopId,
      flashSales: res.flash_sales ?? [],
      shopIdByBackend,
      contentProducts: PRODUCTS,
      contentCategories: CATEGORIES,
      fetchCategories: async () => {
        const catsRes = await gw<{ categories?: GwCategory[] | null }>("/api/v1/categories", {
          auth: "none",
          revalidate: SITE_REVALIDATE_SECONDS,
        });
        return catsRes.categories ?? [];
      },
      fetchProductsBySkuIds: async (skuIds) => {
        const prodRes = await gw<{ items?: GwProduct[] | null }>("/api/v1/products", {
          auth: "none",
          query: { shop_id: shopId, sku_ids: skuIds.join(","), page: 1, page_size: 100 },
        });
        return prodRes.items ?? [];
      },
    });

    const queueEnabledBySlotId = extractQueueEnabledByFlashSaleId(
      res.flash_sales as Array<{ id?: string; queue_enabled?: boolean }> | null | undefined
    );

    return {
      brandName,
      shopName: shop.name,
      slots,
      queueEnabledBySlotId,
      products,
      vacation,
      error: null,
    };
  } catch (err) {
    return {
      brandName,
      shopName: shop.name,
      slots: [],
      queueEnabledBySlotId: {},
      products: [],
      vacation,
      error: err instanceof GatewayError ? SAFE_MESSAGES[err.kind] : SAFE_MESSAGES.unavailable,
    };
  }
}

/**
 * Live `SHOP`-scoped vouchers for this site only, preserving the signed-in buyer's `saved` state.
 */
export async function loadSiteVouchers(hostParam: string): Promise<{
  brandName: string;
  shopId: string;
  vouchers: Voucher[];
  rawVouchers: CommerceGwVoucher[];
  error: string | null;
} | null> {
  const bundle = await loadSiteTemplateBundle(hostParam);
  if (!bundle) return null;

  const shopId = bundle.payload.site.shop_id;
  const brandName = bundle.templateConfig.theme.brand_name?.trim() || bundle.payload.shop.name;

  try {
    const voucherQuery = {
      shop_id: shopId,
      scope: "SHOP",
      sales_channel: STOREFRONT_CHANNEL,
      storefront_shop_id: shopId,
    };
    let gwVouchers: CommerceGwVoucher[] = [];
    try {
      const res = await gw<{ vouchers?: CommerceGwVoucher[] | null }>("/api/v1/vouchers", {
        auth: "user",
        query: voucherQuery,
      });
      gwVouchers = res.vouchers ?? [];
    } catch (err) {
      if (err instanceof GatewayError && err.kind === "unauthenticated") {
        const res = await gw<{ vouchers?: CommerceGwVoucher[] | null }>("/api/v1/vouchers", {
          auth: "none",
          query: voucherQuery,
        });
        gwVouchers = res.vouchers ?? [];
      } else {
        throw err;
      }
    }

    const strictlyShop = gwVouchers.filter(
      (v) =>
        String(v.scope ?? "").toUpperCase() === "SHOP" &&
        v.shop_id === shopId &&
        v.is_active !== false
    );
    const shopIdByBackend = new Map<string, string>();
    const catalogShopId = bundle.shopProfile?.id ?? shopId;
    shopIdByBackend.set(shopId, catalogShopId);
    const vouchers = annotateVouchersNewUserOnly(
      mergeVouchers(strictlyShop, VOUCHERS, shopIdByBackend, new Set([catalogShopId])).filter(
        (v) => v.scope === "shop" && v.shopId === catalogShopId
      ),
      strictlyShop
    );

    return {
      brandName,
      shopId,
      vouchers,
      rawVouchers: strictlyShop,
      error: null,
    };
  } catch (err) {
    return {
      brandName,
      shopId,
      vouchers: bundle.vouchers,
      rawVouchers: [],
      error: err instanceof GatewayError ? SAFE_MESSAGES[err.kind] : SAFE_MESSAGES.unavailable,
    };
  }
}

/**
 * Fetches raw SKU `attributes` maps for a single product (`sku.id` and `sku.sku_code` keys)
 * so PDP dynamic option selectors render arbitrary seller-defined option names verbatim.
 */
export const loadProductSkuAttributes = cache(
  async (productId: string): Promise<Record<string, Record<string, string>>> => {
    const cleanId = productId.trim();
    if (!cleanId) return {};
    try {
      const res = await gw<{ product?: GwProduct | null }>(
        `/api/v1/products/${encodeURIComponent(cleanId)}`,
        {
          auth: "none",
          revalidate: SITE_REVALIDATE_SECONDS,
        }
      );
      const out: Record<string, Record<string, string>> = {};
      for (const sku of res.product?.skus ?? []) {
        const attrs = sku.attributes && typeof sku.attributes === "object" ? sku.attributes : {};
        if (sku.id) out[sku.id] = attrs;
        if (sku.sku_code) out[sku.sku_code] = attrs;
      }
      return out;
    } catch {
      return {};
    }
  }
);

/**
 * Fetches raw SKU `attributes` maps across a shop's active catalog (`sku.id` -> `attributes`),
 * used by Cart, Checkout, and Buyer Orders to format custom & legacy variants consistently.
 */
export const loadShopSkuAttributesMap = cache(
  async (shopId: string): Promise<Record<string, Record<string, string>>> => {
    const cleanShopId = shopId.trim();
    if (!cleanShopId) return {};
    const out: Record<string, Record<string, string>> = {};
    const PAGE_SIZE = 100;
    const MAX_PAGES = 5;
    try {
      for (let page = 1; page <= MAX_PAGES; page++) {
        const res = await gw<{ items?: GwProduct[] | null; total?: number }>("/api/v1/products", {
          auth: "none",
          query: { shop_id: cleanShopId, page, page_size: PAGE_SIZE },
          revalidate: SITE_REVALIDATE_SECONDS,
        });
        const items = res.items ?? [];
        for (const p of items) {
          for (const sku of p.skus ?? []) {
            const attrs =
              sku.attributes && typeof sku.attributes === "object" ? sku.attributes : {};
            if (sku.id) out[sku.id] = attrs;
            if (sku.sku_code && !(sku.sku_code in out)) out[sku.sku_code] = attrs;
          }
        }
        const total = typeof res.total === "number" ? res.total : items.length;
        if (items.length < PAGE_SIZE || page * PAGE_SIZE >= total) break;
      }
    } catch {
      // Best-effort enrichment; UI falls back gracefully to sku_name.
    }
    return out;
  }
);
