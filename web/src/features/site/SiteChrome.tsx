"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell, Menu, Search, ShoppingBag } from "lucide-react";
import { useSession } from "@/components/SessionProvider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useStore } from "@/context/StoreContext";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { normalizeBuyerNotificationsResponse } from "@/features/account/accountTypes";
import {
  DEFAULT_NAV_ITEMS,
  SITE_NAV_ITEMS,
  stripInternalSitePrefix,
  type ResolvedSiteNavItem,
  type SiteNavKey,
} from "./siteNav";

export {
  DEFAULT_NAV_ITEMS,
  SITE_NAV_ITEMS,
  stripInternalSitePrefix,
  type ResolvedSiteNavItem,
  type SiteNavKey,
};

const SiteMobileDrawer = dynamic(
  () => import("./shell/SiteMobileDrawer").then((mod) => mod.SiteMobileDrawer),
  { ssr: false }
);

const SiteSearchModal = dynamic(
  () => import("./shell/SiteSearchModal").then((mod) => mod.SiteSearchModal),
  { ssr: false }
);

const SiteNotificationSheet = dynamic(
  () => import("./shell/SiteNotificationSheet").then((mod) => mod.SiteNotificationSheet),
  { ssr: false }
);

const NOTIFICATION_POLL_INTERVAL_MS = 60_000;

/**
 * Visible pathname on a site host. The middleware rewrites `/<path>` to `/s/<host>/<path>`;
 * strip that internal prefix if the router ever exposes it.
 */
export function useSitePathname(): string {
  return stripInternalSitePrefix(usePathname());
}

function isActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function SiteNav({
  previewMode = false,
  items,
}: {
  previewMode?: boolean;
  items?: ReadonlyArray<ResolvedSiteNavItem>;
}) {
  const pathname = useSitePathname();
  const navItems = items && items.length > 0 ? items : DEFAULT_NAV_ITEMS;
  return (
    <nav
      className={cn(
        "items-center gap-x-5 gap-y-1.5",
        previewMode ? "flex flex-wrap" : "hidden shrink-0 flex-nowrap lg:flex"
      )}
      aria-label="Điều hướng cửa hàng"
    >
      {navItems.map((item) => {
        const active = !previewMode && !item.external && isActive(pathname, item.href);
        const linkCls = cn(
          "relative inline-flex items-center py-1.5 text-base font-medium whitespace-nowrap transition-colors",
          active
            ? "text-brand after:scale-x-100"
            : "text-foreground hover:text-brand after:scale-x-0 hover:after:scale-x-100",
          "after:absolute after:inset-x-0 after:bottom-0.5 after:h-0.5 after:origin-left after:bg-brand after:transition-transform after:duration-200"
        );
        if (previewMode) {
          return (
            <span key={item.id} className={linkCls}>
              {item.label}
            </span>
          );
        }
        if (item.external) {
          return (
            <a
              key={item.id}
              href={item.href}
              target={item.openInNewTab ? "_blank" : undefined}
              rel="noopener noreferrer"
              className={linkCls}
            >
              {item.label}
            </a>
          );
        }
        return (
          <Link
            key={item.id}
            href={item.href}
            target={item.openInNewTab ? "_blank" : undefined}
            rel={item.openInNewTab ? "noopener noreferrer" : undefined}
            className={linkCls}
            aria-current={active ? "page" : undefined}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

export interface SiteHeaderActionsProps {
  brandName?: string;
  shopId?: string;
  /** Configured platform root origin or hostname (passed from server config). */
  rootHost?: string;
  /** When true (default), renders Swarm G `SiteSearchBar` inside search modal; when false, plain form. */
  showSearchSlot?: boolean;
  /** Optional custom header navigation items resolved from `ConfigV2.navigation.header`. */
  navItems?: ReadonlyArray<ResolvedSiteNavItem>;
  /** Whether the shop currently has live or upcoming Flash Sales (default true). */
  hasFlashSale?: boolean;
}

/**
 * Header actions: Search button (lazy Dialog), authenticated account/order links,
 * Cart button with live count badge, and mobile left Sheet (lazy-loaded via next/dynamic).
 */
export function SiteHeaderActions({
  brandName = "Cửa hàng",
  shopId,
  rootHost,
  showSearchSlot = true,
  navItems,
  hasFlashSale = true,
}: SiteHeaderActionsProps) {
  const pathname = useSitePathname();
  const { user, isAuthenticated } = useSession();
  const { cartCount } = useStore();

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerMounted, setDrawerMounted] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchMounted, setSearchMounted] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifMounted, setNotifMounted] = useState(false);
  const [unreadNotifCount, setUnreadNotifCount] = useState(0);
  const [badgePop, setBadgePop] = useState(false);

  const prevCartRef = useRef<number>(cartCount);
  const actionsRef = useRef<HTMLDivElement>(null);
  const authed = Boolean(isAuthenticated && user);

  // Storefront headers have one or two rows and a long shop name wraps on phones, so sticky bars
  // and anchors take the measured height from --ui-header-height.
  useEffect(() => {
    const header = actionsRef.current?.closest("header");
    if (!header || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      document.documentElement.style.setProperty("--ui-header-height", `${header.offsetHeight}px`);
    });
    observer.observe(header);
    return () => observer.disconnect();
  }, []);

  const fetchUnreadCount = useCallback(async () => {
    try {
      const res = await api<unknown>("/api/notifications?page=1&page_size=1", {
        retryOn401: false,
      });
      setUnreadNotifCount(normalizeBuyerNotificationsResponse(res).unreadCount);
    } catch {
      // Non-fatal: keep last known badge count
    }
  }, []);

  useEffect(() => {
    if (!authed) {
      setUnreadNotifCount(0);
      setNotifOpen(false);
      return;
    }
    void fetchUnreadCount();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void fetchUnreadCount();
      }
    }, NOTIFICATION_POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [authed, fetchUnreadCount]);

  const isAuthPage = ["/login", "/register", "/forgot-password", "/reset-password"].some(
    (p) => pathname === p || pathname.startsWith(`${p}/`)
  );
  const loginHref =
    pathname === "/" || isAuthPage ? "/login" : `/login?next=${encodeURIComponent(pathname)}`;

  useEffect(() => {
    if (cartCount > prevCartRef.current) {
      setBadgePop(true);
      const timer = window.setTimeout(() => setBadgePop(false), 260);
      prevCartRef.current = cartCount;
      return () => window.clearTimeout(timer);
    }
    prevCartRef.current = cartCount;
  }, [cartCount]);

  useEffect(() => {
    setDrawerOpen(false);
    setSearchOpen(false);
    setNotifOpen(false);
  }, [pathname]);

  const handleOpenSearch = () => {
    setSearchMounted(true);
    setSearchOpen(true);
  };

  const handleOpenNotifications = () => {
    setNotifMounted(true);
    setNotifOpen(true);
  };

  const handleOpenDrawer = () => {
    setDrawerMounted(true);
    setDrawerOpen(true);
  };

  const notifBadgeLabel = unreadNotifCount > 99 ? "99+" : String(unreadNotifCount);
  const renderNotificationBell = () =>
    authed ? (
      <Button
        type="button"
        variant="ghost"
        size="icon-lg"
        onClick={handleOpenNotifications}
        aria-expanded={notifOpen}
        aria-label={unreadNotifCount > 0 ? `Thông báo, ${unreadNotifCount} chưa đọc` : "Thông báo"}
        className="relative text-foreground hover:bg-accent hover:text-brand"
      >
        <Bell className="size-4" aria-hidden="true" />
        {unreadNotifCount > 0 && (
          <span
            aria-hidden="true"
            className="absolute top-1 right-1 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-xs leading-none font-bold text-destructive-foreground tabular-nums"
          >
            {notifBadgeLabel}
          </span>
        )}
      </Button>
    ) : null;

  const cartBadge =
    cartCount > 0 ? (
      <Badge
        variant="secondary"
        className={cn(
          "h-5 min-w-5 rounded-full bg-primary-foreground px-1.5 text-xs font-bold text-primary tabular-nums transition-transform duration-200",
          badgePop && "scale-110"
        )}
      >
        {cartCount}
      </Badge>
    ) : null;

  return (
    <>
      <div ref={actionsRef} className="hidden shrink-0 items-center gap-2 lg:flex xl:gap-3">
        <Button
          type="button"
          variant="ghost"
          size="icon-lg"
          onClick={handleOpenSearch}
          aria-expanded={searchOpen}
          aria-label={`Tìm kiếm tại ${brandName}`}
          className="text-foreground hover:bg-accent hover:text-brand"
        >
          <Search className="size-4" aria-hidden="true" />
        </Button>

        {isAuthenticated && user ? (
          <>
            {renderNotificationBell()}
            <Link
              href="/orders"
              className="inline-flex min-h-10 items-center px-1 text-sm font-medium whitespace-nowrap text-foreground transition-colors hover:text-brand"
            >
              Đơn hàng
            </Link>
            <Link
              href="/account"
              className="inline-flex min-h-10 items-center px-1 text-sm font-medium whitespace-nowrap text-foreground transition-colors hover:text-brand"
            >
              Tài khoản
            </Link>
          </>
        ) : (
          <Link
            href={loginHref}
            className="inline-flex min-h-10 items-center px-1 text-sm font-medium whitespace-nowrap text-foreground transition-colors hover:text-brand"
          >
            Đăng nhập
          </Link>
        )}

        <Button asChild size="lg" className="px-4 font-semibold">
          <Link
            href="/cart"
            aria-label={cartCount > 0 ? `Giỏ hàng, ${cartCount} sản phẩm` : "Giỏ hàng"}
          >
            <ShoppingBag className="size-4" aria-hidden="true" />
            <span>Giỏ</span>
            {cartBadge}
          </Link>
        </Button>
      </div>

      <div className="flex shrink-0 items-center gap-1 lg:hidden">
        <Button
          type="button"
          variant="ghost"
          size="icon-lg"
          onClick={handleOpenSearch}
          aria-expanded={searchOpen}
          aria-label={`Tìm kiếm tại ${brandName}`}
          className="text-foreground hover:bg-accent hover:text-brand"
        >
          <Search className="size-4" aria-hidden="true" />
        </Button>

        {renderNotificationBell()}

        <Button asChild size="lg" className="min-w-10 gap-1.5 px-2.5">
          <Link
            href="/cart"
            aria-label={cartCount > 0 ? `Giỏ hàng, ${cartCount} sản phẩm` : "Giỏ hàng"}
          >
            <ShoppingBag className="size-4" aria-hidden="true" />
            {cartBadge}
          </Link>
        </Button>

        <Button
          type="button"
          variant="secondary"
          size="icon-lg"
          onClick={handleOpenDrawer}
          aria-expanded={drawerOpen}
          aria-label="Mở trình đơn cửa hàng"
        >
          <Menu className="size-4" aria-hidden="true" />
        </Button>
      </div>

      {searchMounted && (
        <SiteSearchModal
          open={searchOpen}
          onOpenChange={setSearchOpen}
          brandName={brandName}
          shopId={shopId}
          showSearchSlot={showSearchSlot}
          hasFlashSale={hasFlashSale}
        />
      )}

      {notifMounted && authed && (
        <SiteNotificationSheet
          open={notifOpen}
          onOpenChange={setNotifOpen}
          onUnreadCountChange={setUnreadNotifCount}
          rootHost={rootHost}
        />
      )}

      {drawerMounted && (
        <SiteMobileDrawer
          open={drawerOpen}
          onOpenChange={setDrawerOpen}
          brandName={brandName}
          pathname={pathname}
          isAuthenticated={Boolean(isAuthenticated && user)}
          loginHref={loginHref}
          navItems={navItems}
          hasFlashSale={hasFlashSale}
        />
      )}
    </>
  );
}

/**
 * Compatibility export: store toasts are now bridged into the lazy-loaded Sonner
 * `<SiteToaster />` mounted in `s/[host]/layout.tsx`.
 */
export function SiteToast() {
  return null;
}
