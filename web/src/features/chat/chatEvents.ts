// Lightweight buyer-side chat launcher custom event & context helpers.
// Zero imports so layout/PDP/order bundles don't pull in full chat DTO/media helpers.

export const OPEN_SITE_CHAT_EVENT = "nexusmart:open-chat";

export interface SiteChatProductContext {
  id: string;
  slug?: string;
  name: string;
  priceVnd: number;
  image?: string;
}

export interface SiteChatOrderContext {
  id: string;
  orderCode: string;
}

export interface OpenSiteChatDetail {
  conversationId?: string;
  productContext?: SiteChatProductContext;
  orderContext?: SiteChatOrderContext;
}

export interface ActiveSiteChatContext {
  productContext?: SiteChatProductContext;
  orderContext?: SiteChatOrderContext;
  pathname: string;
}

export function applyOpenSiteChatContext(
  current: ActiveSiteChatContext | null,
  detail: OpenSiteChatDetail | undefined,
  pathname: string
): ActiveSiteChatContext | null {
  const prod = detail?.productContext;
  if (prod && prod.id.trim() && prod.name.trim()) {
    return {
      productContext: {
        ...prod,
        id: prod.id.trim(),
        name: prod.name.trim(),
      },
      pathname,
    };
  }
  const ord = detail?.orderContext;
  if (ord && ord.id.trim() && ord.orderCode.trim()) {
    return {
      orderContext: {
        id: ord.id.trim(),
        orderCode: ord.orderCode.trim(),
      },
      pathname,
    };
  }
  return current && current.pathname === pathname ? current : null;
}

export function pruneSiteChatContextForPath(
  current: ActiveSiteChatContext | null,
  pathname: string
): ActiveSiteChatContext | null {
  if (!current || current.pathname === pathname) return current;
  return null;
}

export function dispatchOpenSiteChat(detail: OpenSiteChatDetail = {}): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<OpenSiteChatDetail>(OPEN_SITE_CHAT_EVENT, { detail }));
}
