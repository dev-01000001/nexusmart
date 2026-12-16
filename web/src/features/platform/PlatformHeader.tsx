"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowRight, ChevronDown, LogOut, Shield, Store, User } from "lucide-react";
import { NexusMark } from "@/components/Icons";
import { useSession } from "@/components/SessionProvider";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  NavigationMenu,
  NavigationMenuContent,
  NavigationMenuItem,
  NavigationMenuLink,
  NavigationMenuList,
  NavigationMenuTrigger,
} from "@/components/ui/navigation-menu";
import { UiScope } from "@/components/ui/ui-scope";
import { cn } from "@/lib/utils";
import { HeaderFeaturesPanel } from "./HeaderFeaturesPanel";
import { HeaderMobileDrawer } from "./HeaderMobileDrawer";
import {
  HOME_DARK_FOCUS,
  HOME_DARK_GHOST,
  HOME_DARK_OUTLINE,
  HOME_DARK_PILL,
  PLATFORM_CONTAINER,
} from "./platformStyles";

interface NavItem {
  label: string;
  href: string;
  matchPath?: string;
}

const NAV_ITEMS: readonly NavItem[] = [
  { label: "Cửa hàng", href: "/shops", matchPath: "/shops" },
  { label: "Về NexusMart", href: "/about", matchPath: "/about" },
  { label: "Trợ giúp", href: "/help", matchPath: "/help" },
];

const SHOPS_NAV_ITEM = NAV_ITEMS[0];
const DIRECT_NAV_ITEMS = NAV_ITEMS.slice(1);

const MEGA_CONTENT_CLS =
  "w-full p-0 lg:relative lg:w-full data-[motion^=to-]:lg:absolute data-[motion^=to-]:lg:inset-x-0 data-[motion^=to-]:lg:top-0";

function shortName(fullName: string, email: string): string {
  const clean = fullName.trim();
  if (clean) {
    const parts = clean.split(/\s+/);
    return parts.length <= 2 ? clean : parts.slice(-2).join(" ");
  }
  return email.split("@")[0]?.trim() || "Tài khoản";
}

export interface PlatformHeaderProps {
  shopsSlot?: React.ReactNode;
  mobileShopsSlot?: React.ReactNode;
}

export function PlatformHeader({ shopsSlot, mobileShopsSlot }: PlatformHeaderProps = {}) {
  const pathname = usePathname();
  const { user, isAuthenticated, loading: sessionLoading, logout } = useSession();

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [menuValue, setMenuValue] = useState("");
  const [scrolled, setScrolled] = useState(false);

  const isSeller = user?.role === "seller";
  const isAdmin = user?.role === "admin" || user?.role === "super_admin";
  const displayName = user ? shortName(user.fullName, user.email) : "";

  const isLoginRoute = pathname === "/login";
  const isHomeRoute = pathname === "/";
  const menuOpen = menuValue !== "";
  const isSolidDarkHeader = isHomeRoute && (scrolled || menuOpen);

  useEffect(() => {
    setDrawerOpen(false);
    setUserMenuOpen(false);
    setMenuValue("");
  }, [pathname]);

  useEffect(() => {
    if (!isHomeRoute) {
      setScrolled(false);
      return;
    }
    const handleScroll = () => {
      const next = window.scrollY >= 16;
      setScrolled((prev) => (prev === next ? prev : next));
    };
    handleScroll();
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, [isHomeRoute]);

  const isActive = (matchPath?: string) =>
    Boolean(matchPath && (pathname === matchPath || pathname.startsWith(`${matchPath}/`)));

  const closeMenu = () => setMenuValue("");

  const handleLogout = async () => {
    setUserMenuOpen(false);
    setDrawerOpen(false);
    setMenuValue("");
    await logout("/");
  };

  const handleSkipToMain = (e: React.MouseEvent<HTMLAnchorElement>) => {
    const mainEl = document.querySelector<HTMLElement>("main");
    if (mainEl) {
      e.preventDefault();
      mainEl.focus();
      mainEl.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  const triggerClass = (active = false) =>
    cn(
      "min-h-10 rounded-md bg-transparent px-3 text-sm font-medium whitespace-nowrap",
      isHomeRoute
        ? `text-background/85 hover:bg-background/10 hover:text-background focus:bg-background/10 focus:text-background data-[state=open]:bg-background/15 data-[state=open]:text-background ${HOME_DARK_FOCUS}`
        : cn(
            "hover:bg-accent hover:text-foreground focus:bg-accent focus:text-foreground data-[state=open]:bg-accent data-[state=open]:text-foreground",
            active ? "text-brand" : "text-muted-foreground"
          )
    );

  const shopsActive = isActive(SHOPS_NAV_ITEM.matchPath);

  return (
    <UiScope className="contents">
      <a
        href="#main-content"
        className={cn(
          "sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-4 focus:z-50 focus:rounded-md focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:shadow-overlay",
          isHomeRoute
            ? "focus:bg-background focus:text-foreground"
            : "focus:bg-primary focus:text-primary-foreground"
        )}
        onClick={handleSkipToMain}
      >
        Chuyển đến nội dung chính
      </a>

      <header
        className={cn(
          "sticky top-0 z-40 h-16 w-full shrink-0 border-b transition-colors duration-200 motion-reduce:transition-none",
          isHomeRoute
            ? isSolidDarkHeader
              ? "border-background/15 bg-foreground text-background"
              : "border-transparent bg-transparent text-background"
            : "border-border bg-card text-foreground"
        )}
      >
        <div
          className={`${PLATFORM_CONTAINER} flex h-full items-center justify-between gap-4 lg:gap-8`}
        >
          <div className="flex min-w-0 items-center gap-4 lg:gap-6">
            <Link
              href="/"
              className={cn(
                "inline-flex min-h-10 shrink-0 items-center gap-2 transition-opacity hover:opacity-80",
                isHomeRoute ? `rounded-md text-background ${HOME_DARK_FOCUS}` : "text-foreground"
              )}
              aria-label="NexusMart trang chủ"
            >
              <NexusMark
                size={20}
                accentColor={isHomeRoute ? "var(--ui-topbar-foreground)" : "var(--ui-brand)"}
              />
              <span className="text-base font-semibold tracking-tight">NexusMart</span>
            </Link>

            <NavigationMenu
              value={menuValue}
              onValueChange={setMenuValue}
              delayDuration={120}
              viewportVariant="full"
              viewportClassName={cn(
                "border-b",
                isHomeRoute
                  ? "border-background/15 bg-foreground text-background"
                  : "border-border bg-card text-foreground"
              )}
              className="static hidden max-w-none flex-none justify-start lg:flex"
              aria-label="Điều hướng nền tảng"
            >
              <NavigationMenuList className="gap-1">
                <NavigationMenuItem value="features" className="static">
                  <NavigationMenuTrigger className={triggerClass(false)}>
                    Tính năng
                  </NavigationMenuTrigger>
                  <NavigationMenuContent className={MEGA_CONTENT_CLS}>
                    <HeaderFeaturesPanel dark={isHomeRoute} onNavigate={closeMenu} />
                  </NavigationMenuContent>
                </NavigationMenuItem>

                <NavigationMenuItem value="shops" className="static">
                  <NavigationMenuTrigger className={triggerClass(shopsActive)}>
                    {SHOPS_NAV_ITEM.label}
                  </NavigationMenuTrigger>
                  <NavigationMenuContent className={MEGA_CONTENT_CLS}>
                    <div
                      className={`${PLATFORM_CONTAINER} group/panel max-h-[calc(100svh-5rem)] overflow-y-auto py-8`}
                      data-tone={isHomeRoute ? "dark" : "light"}
                    >
                      <div className="flex flex-col gap-5">
                        {shopsSlot}

                        <div className="flex items-center justify-between">
                          <NavigationMenuLink asChild>
                            <Link
                              href="/shops"
                              onClick={closeMenu}
                              className={cn(
                                "-ml-3 inline-flex min-h-10 flex-row items-center gap-1.5 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                                isHomeRoute
                                  ? `text-background hover:bg-background/10 hover:text-background focus:bg-background/10 focus:text-background ${HOME_DARK_FOCUS}`
                                  : "text-brand hover:bg-accent hover:text-brand focus:bg-accent focus:text-brand"
                              )}
                            >
                              <span>Xem tất cả cửa hàng</span>
                              <ArrowRight className="size-4 text-current" aria-hidden="true" />
                            </Link>
                          </NavigationMenuLink>
                        </div>
                      </div>
                    </div>
                  </NavigationMenuContent>
                </NavigationMenuItem>

                {DIRECT_NAV_ITEMS.map((item) => {
                  const active = isActive(item.matchPath);
                  return (
                    <NavigationMenuItem key={item.href}>
                      <NavigationMenuLink asChild active={active}>
                        <Link
                          href={item.href}
                          aria-current={active ? "page" : undefined}
                          className={cn(
                            "relative inline-flex min-h-10 flex-row items-center rounded-md px-3 py-2 text-sm font-medium whitespace-nowrap transition-colors",
                            isHomeRoute
                              ? `text-background/85 hover:bg-background/10 hover:text-background focus:bg-background/10 focus:text-background ${HOME_DARK_FOCUS}`
                              : active
                                ? "bg-transparent text-brand hover:bg-accent hover:text-brand after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:rounded-full after:bg-brand"
                                : "bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground"
                          )}
                        >
                          {item.label}
                        </Link>
                      </NavigationMenuLink>
                    </NavigationMenuItem>
                  );
                })}
              </NavigationMenuList>
            </NavigationMenu>
          </div>

          <div className="hidden items-center justify-end gap-2 lg:flex">
            {isAuthenticated && user ? (
              <>
                {isSeller && (
                  <Button
                    variant="ghost"
                    className={isHomeRoute ? HOME_DARK_GHOST : undefined}
                    asChild
                  >
                    <Link href="/seller">Kênh Người Bán</Link>
                  </Button>
                )}
                {isAdmin && (
                  <Button
                    variant="ghost"
                    className={isHomeRoute ? HOME_DARK_GHOST : undefined}
                    asChild
                  >
                    <Link href="/admin">Trang quản trị</Link>
                  </Button>
                )}

                <DropdownMenu open={userMenuOpen} onOpenChange={setUserMenuOpen}>
                  <DropdownMenuTrigger asChild>
                    <Button
                      type="button"
                      variant="outline"
                      aria-label="Tài khoản của bạn"
                      className={isHomeRoute ? HOME_DARK_OUTLINE : undefined}
                    >
                      <User className="size-4 shrink-0" aria-hidden="true" />
                      <span className="max-w-32 truncate">{displayName}</span>
                      <ChevronDown
                        className={cn(
                          "size-4 shrink-0 transition-transform",
                          isHomeRoute ? "text-background/70" : "text-muted-foreground",
                          userMenuOpen && "rotate-180"
                        )}
                        aria-hidden="true"
                      />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" sideOffset={8} className="w-60 shadow-overlay">
                    <DropdownMenuLabel className="flex flex-col gap-0.5 px-2.5 py-2 font-normal">
                      <span className="truncate text-sm font-semibold text-foreground">
                        {user.fullName || "Tài khoản"}
                      </span>
                      <span className="truncate text-xs text-muted-foreground">{user.email}</span>
                    </DropdownMenuLabel>
                    <DropdownMenuSeparator />
                    {isSeller && (
                      <DropdownMenuItem asChild className="cursor-pointer">
                        <Link href="/seller">
                          <Store className="size-4" aria-hidden="true" />
                          Kênh Người Bán
                        </Link>
                      </DropdownMenuItem>
                    )}
                    {isAdmin && (
                      <DropdownMenuItem asChild className="cursor-pointer">
                        <Link href="/admin">
                          <Shield className="size-4" aria-hidden="true" />
                          Trang quản trị
                        </Link>
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuItem asChild className="cursor-pointer">
                      <Link href="/shops">
                        <Store className="size-4" aria-hidden="true" />
                        Danh sách cửa hàng
                      </Link>
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      variant="destructive"
                      className="cursor-pointer"
                      disabled={sessionLoading}
                      onSelect={() => {
                        void handleLogout();
                      }}
                    >
                      <LogOut className="size-4" aria-hidden="true" />
                      {sessionLoading ? "Đang đăng xuất..." : "Đăng xuất"}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>

                {!isSeller && !isAdmin && (
                  <Button className={isHomeRoute ? HOME_DARK_PILL : undefined} asChild>
                    <Link href="/register?role=seller">Mở cửa hàng</Link>
                  </Button>
                )}
              </>
            ) : (
              <>
                <Button
                  variant="ghost"
                  className={isHomeRoute ? HOME_DARK_GHOST : undefined}
                  asChild
                >
                  <Link href="/login" aria-current={isLoginRoute ? "page" : undefined}>
                    Đăng nhập
                  </Link>
                </Button>
                <Button className={isHomeRoute ? HOME_DARK_PILL : undefined} asChild>
                  <Link href="/register?role=seller">Mở cửa hàng</Link>
                </Button>
              </>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 lg:hidden">
            <Button size="lg" className={isHomeRoute ? HOME_DARK_PILL : undefined} asChild>
              {isAuthenticated && isSeller ? (
                <Link href="/seller">Kênh Người Bán</Link>
              ) : (
                <Link href="/register?role=seller">Mở cửa hàng</Link>
              )}
            </Button>

            <HeaderMobileDrawer
              open={drawerOpen}
              onOpenChange={setDrawerOpen}
              isHomeRoute={isHomeRoute}
              isAuthenticated={isAuthenticated}
              userName={user ? user.fullName || "Tài khoản" : undefined}
              userEmail={user?.email}
              isSeller={isSeller}
              isAdmin={isAdmin}
              sessionLoading={sessionLoading}
              onLogout={() => {
                void handleLogout();
              }}
              isActive={isActive}
              directLinks={DIRECT_NAV_ITEMS}
              mobileShopsSlot={mobileShopsSlot}
            />
          </div>
        </div>
      </header>
    </UiScope>
  );
}
