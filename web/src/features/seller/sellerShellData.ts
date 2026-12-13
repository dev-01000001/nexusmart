// Pure mapper translating gateway GET /api/v1/seller/shell into SellerShell chrome props,
// preserving exact legacy badge and site-summary semantics.
import {
  resolveSellerPendingOrdersCount,
  type SellerOrderStatusCount,
} from "../../lib/a8-types.ts";
import { extractSellerUnreadChatCount, type GwSellerShop } from "./sellerApiTypes.ts";
import { summarizeSellerSite, type SellerSiteSummary } from "./site/siteSummary.ts";

export interface GwSellerShellOrderItem {
  status?: string | null;
}

export interface GwSellerShellOrders {
  items?: ReadonlyArray<GwSellerShellOrderItem> | null;
  total?: number;
  status_counts?: readonly SellerOrderStatusCount[] | null;
}

export interface GwSellerShellSite {
  id?: string;
  shop_id?: string;
  subdomain?: string;
  primary_host?: string;
  host?: string;
  status?: string;
  suspended_reason?: string;
}

export interface GwSellerShellResponse {
  shop?: GwSellerShop | null;
  orders?: GwSellerShellOrders | null;
  pending_returns_count?: number | null;
  unread_conversations_count?: number | null;
  unread_chat_count?: number | null;
  unread_notifications_count?: number | null;
  site?: GwSellerShellSite | null;
  degraded?: string[];
}

export interface SellerShellMapOptions {
  rootDomain?: string | null;
  requestHost?: string | null;
  proto?: string | null;
}

export interface SellerShellMappedData {
  shop: GwSellerShop | null;
  pendingOrdersCount: number;
  pendingReturnsCount: number;
  unreadChatCount: number;
  unreadNotificationsCount: number;
  site: SellerSiteSummary;
}

function normalizeShellSiteForSummary(
  raw: GwSellerShellSite | null | undefined,
  rootDomain?: string | null
): { status: string; primary_host: string; suspended_reason: string } | null {
  if (!raw || !raw.id) return null;
  const subdomain = (raw.subdomain ?? "").trim().toLowerCase();
  const cleanRoot = (rootDomain ?? "").trim().toLowerCase();
  const primaryHost = (
    raw.primary_host ||
    raw.host ||
    (subdomain && cleanRoot ? `${subdomain}.${cleanRoot}` : "")
  )
    .trim()
    .toLowerCase();
  return {
    status: raw.status || "DRAFT",
    primary_host: primaryHost,
    suspended_reason: raw.suspended_reason ?? "",
  };
}

function normalizeNonNegInt(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0;
}

/**
 * Maps gateway `GET /api/v1/seller/shell` response into the exact props required by `SellerShell`.
 * Safe on null/undefined or partially degraded payloads: missing sections fall back to the same
 * defaults as the legacy 5 individual loaders (`shop=null`, badge counts `0`, `site.state="none"`).
 */
export function mapSellerShellResponse(
  payload: GwSellerShellResponse | null | undefined,
  options: SellerShellMapOptions = {}
): SellerShellMappedData {
  const shop = payload?.shop ?? null;
  const pendingOrdersCount = resolveSellerPendingOrdersCount(
    payload?.orders
      ? {
          items: payload.orders.items ?? undefined,
          status_counts: payload.orders.status_counts,
        }
      : null
  );
  const pendingReturnsCount = normalizeNonNegInt(payload?.pending_returns_count);
  const unreadChatCount =
    payload &&
    typeof payload.unread_conversations_count === "number" &&
    Number.isFinite(payload.unread_conversations_count)
      ? normalizeNonNegInt(payload.unread_conversations_count)
      : extractSellerUnreadChatCount(
          payload && typeof payload.unread_chat_count === "number"
            ? { total_unread: payload.unread_chat_count }
            : null
        );
  const unreadNotificationsCount = normalizeNonNegInt(payload?.unread_notifications_count);
  const site = summarizeSellerSite(
    normalizeShellSiteForSummary(payload?.site, options.rootDomain),
    options.requestHost,
    options.proto
  );

  return {
    shop,
    pendingOrdersCount,
    pendingReturnsCount,
    unreadChatCount,
    unreadNotificationsCount,
    site,
  };
}
