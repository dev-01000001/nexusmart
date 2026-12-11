"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronDown, LogOut, Menu, Shield, Store, User, X } from "lucide-react";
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
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { UiScope } from "@/components/ui/ui-scope";
import { cn } from "@/lib/utils";
import { PLATFORM_CONTAINER } from "./platformStyles";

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

function shortName(fullName: string, email: string): string {
  const clean = fullName.trim();
  if (clean) {
    const parts = clean.split(/\s+/);
    return parts.length <= 2 ? clean : parts.slice(-2).join(" ");
  }
  return email.split("@")[0]?.trim() || "Tài khoản";
}

export function PlatformHeader() {
  const pathname = usePathname();
  const { user, isAuthenticated, loading: sessionLoading, logout } = useSession();

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);

  const isSeller = user?.role === "seller";
  const isAdmin = user?.role === "admin" || user?.role === "super_admin";
  const displayName = user ? shortName(user.fullName, user.email) : "";

  useEffect(() => {
    setDrawerOpen(false);
    setUserMenuOpen(false);
  }, [pathname]);

  const isActive = (matchPath?: string) =>
    Boolean(matchPath && (pathname === matchPath || pathname.startsWith(`${matchPath}/`)));

  const handleLogout = async () => {
    setUserMenuOpen(false);
    setDrawerOpen(false);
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

  const isLoginRoute = pathname === "/login";

  return (
    <UiScope>
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-4 focus:z-50 focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-primary-foreground focus:shadow-overlay"
        onClick={handleSkipToMain}
      >
        Chuyển đến nội dung chính
      </a>

      <header className="sticky top-0 z-40 h-16 w-full border-b border-border bg-card text-foreground">
        <div
          className={`${PLATFORM_CONTAINER} flex h-full items-center justify-between gap-4 lg:gap-8`}
        >
          <div className="flex min-w-0 items-center gap-8">
            <Link
              href="/"
              className="inline-flex min-h-10 shrink-0 items-center gap-2 text-foreground transition-opacity hover:opacity-80"
              aria-label="NexusMart trang chủ"
            >
              <NexusMark size={20} accentColor="var(--ui-brand)" />
              <span className="text-base font-semibold tracking-tight">NexusMart</span>
            </Link>

            <nav className="hidden items-center gap-6 md:flex" aria-label="Điều hướng nền tảng">
              {NAV_ITEMS.map((item) => {
                const active = isActive(item.matchPath);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "relative inline-flex min-h-10 items-center text-sm font-medium whitespace-nowrap transition-colors",
                      active
                        ? "text-brand after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:rounded-full after:bg-brand"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          </div>

          <div className="hidden items-center justify-end gap-2 md:flex">
            {isAuthenticated && user ? (
              <>
                {isSeller && (
                  <Button variant="ghost" asChild>
                    <Link href="/seller">Kênh Người Bán</Link>
                  </Button>
                )}
                {isAdmin && (
                  <Button variant="ghost" asChild>
                    <Link href="/admin">Trang quản trị</Link>
                  </Button>
                )}

                <DropdownMenu open={userMenuOpen} onOpenChange={setUserMenuOpen}>
                  <DropdownMenuTrigger asChild>
                    <Button type="button" variant="outline" aria-label="Tài khoản của bạn">
                      <User className="size-4 shrink-0" aria-hidden="true" />
                      <span className="max-w-32 truncate">{displayName}</span>
                      <ChevronDown
                        className={cn(
                          "size-4 shrink-0 text-muted-foreground transition-transform",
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
                  <Button asChild>
                    <Link href="/register?role=seller">Mở cửa hàng</Link>
                  </Button>
                )}
              </>
            ) : (
              <>
                <Button variant="ghost" asChild>
                  <Link href="/login" aria-current={isLoginRoute ? "page" : undefined}>
                    Đăng nhập
                  </Link>
                </Button>
                <Button asChild>
                  <Link href="/register?role=seller">Mở cửa hàng</Link>
                </Button>
              </>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 md:hidden">
            <Button size="lg" asChild>
              <Link href="/register?role=seller">Mở cửa hàng</Link>
            </Button>

            <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
              <SheetTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-lg"
                  aria-label="Mở trình đơn điều hướng"
                >
                  <Menu className="size-5" aria-hidden="true" />
                </Button>
              </SheetTrigger>

              <SheetContent
                side="right"
                showCloseButton={false}
                className="flex w-full max-w-sm flex-col justify-between border-border bg-card p-6 text-foreground shadow-overlay"
              >
                <div>
                  <SheetHeader className="flex-row items-center justify-between p-0">
                    <SheetTitle asChild className="text-foreground">
                      <Link
                        href="/"
                        className="inline-flex min-h-10 items-center gap-2 text-base font-semibold tracking-tight text-foreground"
                        onClick={() => setDrawerOpen(false)}
                      >
                        <NexusMark size={20} accentColor="var(--ui-brand)" />
                        <span>NexusMart</span>
                      </Link>
                    </SheetTitle>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-lg"
                      onClick={() => setDrawerOpen(false)}
                      aria-label="Đóng trình đơn"
                    >
                      <X className="size-5" aria-hidden="true" />
                    </Button>
                  </SheetHeader>

                  <nav className="mt-6 flex flex-col gap-1" aria-label="Điều hướng di động">
                    {NAV_ITEMS.map((item) => {
                      const active = isActive(item.matchPath);
                      return (
                        <Link
                          key={item.href}
                          href={item.href}
                          aria-current={active ? "page" : undefined}
                          className={cn(
                            "flex min-h-11 items-center rounded-md px-3 text-base font-medium transition-colors",
                            active
                              ? "bg-secondary text-foreground"
                              : "text-muted-foreground hover:bg-accent hover:text-foreground"
                          )}
                          onClick={() => setDrawerOpen(false)}
                        >
                          {item.label}
                        </Link>
                      );
                    })}
                  </nav>
                </div>

                <div className="flex flex-col gap-2.5 border-t border-border pt-5">
                  {isAuthenticated && user ? (
                    <>
                      <p className="mb-1 truncate text-xs text-muted-foreground">{user.email}</p>
                      {isSeller && (
                        <Button size="lg" className="w-full" asChild>
                          <Link href="/seller" onClick={() => setDrawerOpen(false)}>
                            Kênh Người Bán
                          </Link>
                        </Button>
                      )}
                      {isAdmin && (
                        <Button size="lg" className="w-full" asChild>
                          <Link href="/admin" onClick={() => setDrawerOpen(false)}>
                            Trang quản trị
                          </Link>
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="outline"
                        size="lg"
                        className="w-full"
                        onClick={() => void handleLogout()}
                        disabled={sessionLoading}
                      >
                        {sessionLoading ? "Đang đăng xuất..." : "Đăng xuất"}
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button size="lg" className="w-full" asChild>
                        <Link href="/register?role=seller" onClick={() => setDrawerOpen(false)}>
                          Mở cửa hàng
                        </Link>
                      </Button>
                      <Button variant="outline" size="lg" className="w-full" asChild>
                        <Link href="/login" onClick={() => setDrawerOpen(false)}>
                          Đăng nhập
                        </Link>
                      </Button>
                    </>
                  )}
                </div>
              </SheetContent>
            </Sheet>
          </div>
        </div>
      </header>
    </UiScope>
  );
}
