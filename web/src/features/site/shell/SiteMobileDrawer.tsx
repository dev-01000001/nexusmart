"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { DEFAULT_NAV_ITEMS, withoutFlashSaleLinks, type ResolvedSiteNavItem } from "../siteNav";

const DEFAULT_MOBILE_NAV_ITEMS: ReadonlyArray<ResolvedSiteNavItem> = [
  ...DEFAULT_NAV_ITEMS,
  {
    id: "policies",
    label: "Chính sách",
    href: "/policies",
    external: false,
    openInNewTab: false,
  },
];

export interface SiteMobileDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  brandName: string;
  pathname: string;
  isAuthenticated: boolean;
  loginHref: string;
  navItems?: ReadonlyArray<ResolvedSiteNavItem>;
  hasFlashSale?: boolean;
}

function isActivePath(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function SiteMobileDrawer({
  open,
  onOpenChange,
  brandName,
  pathname,
  isAuthenticated,
  loginHref,
  navItems,
  hasFlashSale = true,
}: SiteMobileDrawerProps) {
  const close = () => onOpenChange(false);
  const hasCustomNav = Boolean(navItems && navItems.length > 0);
  const filteredCustomItems = hasCustomNav
    ? hasFlashSale
      ? (navItems ?? [])
      : withoutFlashSaleLinks(navItems ?? [])
    : [];
  const resolvedItems: ReadonlyArray<ResolvedSiteNavItem> =
    filteredCustomItems.length > 0
      ? filteredCustomItems
      : hasFlashSale
        ? DEFAULT_MOBILE_NAV_ITEMS
        : withoutFlashSaleLinks(DEFAULT_MOBILE_NAV_ITEMS);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="left"
        className="flex w-5/6 max-w-sm flex-col gap-0 border-r border-border bg-card p-0 text-card-foreground"
        aria-label={`Điều hướng ${brandName}`}
      >
        <SheetHeader className="border-b border-border px-5 py-4 text-left">
          <SheetTitle className="truncate pr-8 text-base font-semibold text-foreground">
            {brandName}
          </SheetTitle>
        </SheetHeader>

        <nav
          className="flex flex-1 flex-col gap-1.5 overflow-y-auto px-4 py-4"
          aria-label="Điều hướng di động"
        >
          {resolvedItems.map((item) => {
            const active = !item.external && isActivePath(pathname, item.href);
            const itemCls = cn(
              "flex min-h-11 items-center rounded-md px-3.5 text-base font-medium transition-colors",
              active
                ? "bg-primary text-primary-foreground"
                : "bg-background text-foreground hover:bg-accent hover:text-accent-foreground"
            );
            if (item.external) {
              return (
                <a
                  key={item.id}
                  href={item.href}
                  target={item.openInNewTab ? "_blank" : undefined}
                  rel="noopener noreferrer"
                  onClick={close}
                  className={itemCls}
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
                onClick={close}
                aria-current={active ? "page" : undefined}
                className={itemCls}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>

        <Separator />

        <div className="flex flex-col gap-2.5 p-4">
          {isAuthenticated ? (
            <>
              <Button asChild size="lg" className="w-full">
                <Link href="/orders" onClick={close}>
                  Đơn hàng
                </Link>
              </Button>
              <Button asChild variant="secondary" size="lg" className="w-full">
                <Link href="/account" onClick={close}>
                  Tài khoản
                </Link>
              </Button>
            </>
          ) : (
            <>
              <Button asChild size="lg" className="w-full">
                <Link href={loginHref} onClick={close}>
                  Đăng nhập
                </Link>
              </Button>
              <Button asChild variant="secondary" size="lg" className="w-full">
                <Link href="/register" onClick={close}>
                  Tạo tài khoản
                </Link>
              </Button>
            </>
          )}
          <Button asChild variant="outline" size="lg" className="w-full">
            <Link href="/track-order" onClick={close}>
              Tra cứu đơn hàng
            </Link>
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
