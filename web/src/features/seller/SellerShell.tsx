"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { AlertCircle, AlertTriangle, Bell } from "lucide-react";
import { toast } from "sonner";
import { AppShell, type AppAccount } from "@/components/app";
import { useSession } from "@/components/SessionProvider";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/sonner";
import { formatDateTimeVi } from "@/lib/format";
import type { SessionUser } from "@/lib/server/session";
import { cn } from "@/lib/utils";
import {
  getShopStatusLabel,
  resolvePresentationShopKey,
  type GwSellerShop,
} from "./sellerApiTypes";
import {
  SELLER_CHAT_UNREAD_SYNC_EVENT,
  SELLER_NOTIFICATIONS_UNREAD_SYNC_EVENT,
  bellBadgeReserveClass,
  extractSellerChatUnreadSync,
  extractSellerNotificationsUnreadSync,
  formatBellAriaLabel,
  formatBellBadge,
} from "./sellerReturns";
import { isSellerRouteAllowedWhenSuspended } from "./sellerValidation";
import { SellerMobileNav } from "./shell/SellerMobileNav";
import {
  SELLER_SIDEBAR_STORAGE_KEY,
  buildSellerCommandItems,
  buildSellerNavGroups,
  buildSellerSearchCommandItems,
} from "./shell/sellerNav";
import { resolveSellerAccountDisplay, resolveSellerShopState } from "./shell/sellerShopState";
import type { SellerSiteSummary } from "./site/siteSummary";

interface SellerContextValue {
  user: SessionUser;
  shop: GwSellerShop | null;
  presentationShopKey: string;
  site: SellerSiteSummary;
  unreadChatCount: number;
  unreadNotificationsCount: number;
  showToast: (message: string) => void;
}

const SellerContext = createContext<SellerContextValue | null>(null);

export function useSellerContext(): SellerContextValue {
  const ctx = useContext(SellerContext);
  if (!ctx) {
    throw new Error("useSellerContext phải được gọi bên trong SellerShell.");
  }
  return ctx;
}

export interface SellerShellProps {
  user: SessionUser;
  shop: GwSellerShop | null;
  shopLoadError?: string | null;
  shellDegraded?: readonly string[] | null;
  pendingOrdersCount: number;
  pendingReturnsCount?: number;
  unreadChatCount?: number;
  unreadNotificationsCount?: number;
  site: SellerSiteSummary;
  children: React.ReactNode;
}

export function SellerShell({
  user,
  shop,
  shopLoadError = null,
  shellDegraded = null,
  pendingOrdersCount,
  pendingReturnsCount = 0,
  unreadChatCount = 0,
  unreadNotificationsCount = 0,
  site,
  children,
}: SellerShellProps) {
  const pathname = usePathname() || "/seller";
  const router = useRouter();
  const { logout } = useSession();

  const [liveUnreadChatCount, setLiveUnreadChatCount] = useState<number>(() =>
    Math.max(0, Math.trunc(unreadChatCount))
  );

  // Fresh SSR unreadChatCount from layout overrides any client-side synced count
  useEffect(() => {
    setLiveUnreadChatCount(Math.max(0, Math.trunc(unreadChatCount)));
  }, [unreadChatCount]);

  useEffect(() => {
    const onUnreadSync = (event: Event) => {
      const nextCount = extractSellerChatUnreadSync((event as CustomEvent).detail);
      if (nextCount === null) return;
      setLiveUnreadChatCount(nextCount);
    };
    window.addEventListener(SELLER_CHAT_UNREAD_SYNC_EVENT, onUnreadSync);
    return () => window.removeEventListener(SELLER_CHAT_UNREAD_SYNC_EVENT, onUnreadSync);
  }, []);

  const [liveUnreadNotificationsCount, setLiveUnreadNotificationsCount] = useState<number>(() =>
    Number.isFinite(unreadNotificationsCount)
      ? Math.max(0, Math.trunc(unreadNotificationsCount))
      : 0
  );

  // Fresh SSR unreadNotificationsCount from layout overrides any client-side synced count
  useEffect(() => {
    setLiveUnreadNotificationsCount(
      Number.isFinite(unreadNotificationsCount)
        ? Math.max(0, Math.trunc(unreadNotificationsCount))
        : 0
    );
  }, [unreadNotificationsCount]);

  useEffect(() => {
    const onNotificationsUnreadSync = (event: Event) => {
      const nextCount = extractSellerNotificationsUnreadSync((event as CustomEvent).detail);
      if (nextCount === null) return;
      setLiveUnreadNotificationsCount(nextCount);
    };
    window.addEventListener(SELLER_NOTIFICATIONS_UNREAD_SYNC_EVENT, onNotificationsUnreadSync);
    return () =>
      window.removeEventListener(SELLER_NOTIFICATIONS_UNREAD_SYNC_EVENT, onNotificationsUnreadSync);
  }, []);

  const presentationShopKey = resolvePresentationShopKey(shop?.name);

  const showToast = useCallback((message: string) => {
    toast(message);
  }, []);

  const shopState = useMemo(
    () =>
      resolveSellerShopState({
        userRole: user.role,
        sessionShopId: user.shopId,
        shop,
        loadError: shopLoadError,
        degraded: shellDegraded,
      }),
    [user.role, user.shopId, shop, shopLoadError, shellDegraded]
  );
  const hasOperationalShop = shopState.hasOperationalNav;
  const isSuspended = shop?.status === "SUSPENDED";
  const blockedBySuspension = isSuspended && !isSellerRouteAllowedWhenSuspended(pathname);

  const navGroups = useMemo(
    () =>
      buildSellerNavGroups({
        hasOperationalShop,
        pendingOrdersCount,
        pendingReturnsCount,
        unreadChatCount: liveUnreadChatCount,
        site,
      }),
    [hasOperationalShop, pendingOrdersCount, pendingReturnsCount, liveUnreadChatCount, site]
  );

  const commandItems = useMemo(
    () => buildSellerCommandItems({ hasOperationalShop }),
    [hasOperationalShop]
  );

  const shopStatus = shop ? getShopStatusLabel(shop.status) : null;
  const userName = user.fullName || user.email;

  const account = useMemo<AppAccount>(() => {
    const menu: AppAccount["menu"] = [];
    if (hasOperationalShop) {
      if (site.url) {
        menu.push({
          label: `Xem website (${site.host})`,
          onSelect: () => {
            window.open(site.url, "_blank", "noopener,noreferrer");
          },
        });
      } else {
        menu.push({
          label: site.state === "suspended" ? "Website tạm khóa" : "Xuất bản website",
          href: "/seller/site",
        });
      }
      menu.push({ label: "Cài đặt cửa hàng", href: "/seller/profile" });
    }
    menu.push({ label: "Về trang chủ NexusMart", href: "/" });
    menu.push({
      label: "Đăng xuất",
      destructive: true,
      onSelect: () => {
        void logout("/login");
      },
    });

    const display = resolveSellerAccountDisplay({
      shopName: shop?.name,
      shopStatusLabel: shopStatus?.label,
      siteHost: site.host,
      userName,
      userEmail: user.email,
      shopState,
    });
    return {
      name: display.name,
      subtitle: display.subtitle,
      menu,
    };
  }, [
    hasOperationalShop,
    site.url,
    site.host,
    site.state,
    shop?.name,
    shopStatus?.label,
    userName,
    user.email,
    shopState,
    logout,
  ]);

  const contextValue = useMemo<SellerContextValue>(
    () => ({
      user,
      shop,
      presentationShopKey,
      site,
      unreadChatCount: liveUnreadChatCount,
      unreadNotificationsCount: liveUnreadNotificationsCount,
      showToast,
    }),
    [
      user,
      shop,
      presentationShopKey,
      site,
      liveUnreadChatCount,
      liveUnreadNotificationsCount,
      showToast,
    ]
  );

  const bellBadge = formatBellBadge(liveUnreadNotificationsCount);
  const bellAriaLabel = formatBellAriaLabel(liveUnreadNotificationsCount);

  return (
    <SellerContext.Provider value={contextValue}>
      <AppShell
        area="seller"
        areaLabel="Người bán"
        homeHref="/seller"
        navGroups={navGroups}
        commandItems={commandItems}
        searchActions={hasOperationalShop ? buildSellerSearchCommandItems : undefined}
        headerActions={
          hasOperationalShop ? (
            <Button
              variant="ghost"
              size="icon-sm"
              asChild
              className={cn(
                "size-10 shrink-0 text-topbar-foreground hover:bg-topbar-input hover:text-white md:size-8",
                bellBadgeReserveClass(bellBadge)
              )}
            >
              <Link href="/seller/engagement?tab=notifications" aria-label={bellAriaLabel}>
                <span className="relative inline-flex items-center justify-center">
                  <Bell className="size-4" aria-hidden="true" />
                  {bellBadge ? (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute -top-2 left-2.5 inline-flex min-w-4 items-center justify-center rounded-full bg-brand px-1 text-xs leading-4 font-semibold text-brand-foreground tabular-nums"
                    >
                      {bellBadge}
                    </span>
                  ) : null}
                </span>
              </Link>
            </Button>
          ) : undefined
        }
        account={account}
        storageKey={SELLER_SIDEBAR_STORAGE_KEY}
        mobileNav={
          hasOperationalShop ? (
            <SellerMobileNav
              navGroups={navGroups}
              pendingOrdersCount={pendingOrdersCount}
              pendingReturnsCount={pendingReturnsCount}
              unreadChatCount={liveUnreadChatCount}
            />
          ) : undefined
        }
      >
        {shopState.state === "transient_error" &&
        shopState.hasOperationalNav &&
        shopState.errorMessage ? (
          <Alert variant="destructive" className="mb-4">
            <AlertCircle className="size-4" aria-hidden="true" />
            <AlertTitle>Không thể tải thông tin cửa hàng</AlertTitle>
            <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
              <span>{shopState.errorMessage}</span>
              <Button type="button" variant="outline" size="sm" onClick={() => router.refresh()}>
                Thử lại
              </Button>
            </AlertDescription>
          </Alert>
        ) : null}

        {isSuspended && shop ? (
          <Alert variant="destructive" className="mb-4">
            <AlertTriangle className="size-4" aria-hidden="true" />
            <AlertTitle>Cửa hàng đang tạm khóa</AlertTitle>
            <AlertDescription>
              {shop.suspended_reason ? <p>Lý do: {shop.suspended_reason}</p> : null}
              <p>
                {shop.suspended_at
                  ? `Thời điểm tạm khóa: ${formatDateTimeVi(shop.suspended_at)} · `
                  : ""}
                Trong thời gian tạm khóa, cửa hàng vẫn có thể xử lý đơn hàng, trả hàng/hoàn tiền và
                theo dõi tài chính.
              </p>
            </AlertDescription>
          </Alert>
        ) : null}

        {blockedBySuspension ? (
          <div
            role="alert"
            className="flex flex-col items-center justify-center rounded-xl bg-card px-6 py-10 text-center shadow-card"
          >
            <div className="mb-3 flex size-10 items-center justify-center rounded-full bg-badge-critical-bg text-badge-critical-ink">
              <AlertCircle className="size-5" aria-hidden="true" />
            </div>
            <h1 className="text-base font-semibold text-foreground">
              Chức năng bị hạn chế do cửa hàng đang tạm khóa
            </h1>
            <p className="mt-1.5 max-w-md text-sm text-muted-foreground">
              Cửa hàng hiện chỉ được phép truy cập Tổng quan, Đơn hàng, Trả hàng/Hoàn tiền và Tài
              chính để hoàn tất các đơn đang phát sinh.
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              <Button size="sm" asChild>
                <Link href="/seller/orders">Xem đơn hàng</Link>
              </Button>
              <Button size="sm" variant="outline" asChild>
                <Link href="/seller/returns">Xem trả hàng/hoàn tiền</Link>
              </Button>
            </div>
          </div>
        ) : (
          children
        )}

        <Toaster />
      </AppShell>
    </SellerContext.Provider>
  );
}
