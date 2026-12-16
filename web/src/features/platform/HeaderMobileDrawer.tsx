"use client";

import React from "react";
import Link from "next/link";
import { ArrowRight, Menu, X } from "lucide-react";
import { NexusMark } from "@/components/Icons";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { HEADER_FEATURE_ICONS } from "./HeaderFeaturesPanel";
import { HEADER_FEATURE_GROUPS } from "./headerNav";
import { HOME_DARK_GHOST } from "./platformStyles";

export interface HeaderMobileNavLink {
  label: string;
  href: string;
  matchPath?: string;
}

export interface HeaderMobileDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isHomeRoute: boolean;
  isAuthenticated: boolean;
  userName?: string;
  userEmail?: string;
  isSeller: boolean;
  isAdmin: boolean;
  sessionLoading: boolean;
  onLogout: () => void;
  isActive: (matchPath?: string) => boolean;
  directLinks: readonly HeaderMobileNavLink[];
  mobileShopsSlot?: React.ReactNode;
}

export function HeaderMobileDrawer({
  open,
  onOpenChange,
  isHomeRoute,
  isAuthenticated,
  userName,
  userEmail,
  isSeller,
  isAdmin,
  sessionLoading,
  onLogout,
  isActive,
  directLinks,
  mobileShopsSlot,
}: HeaderMobileDrawerProps) {
  const closeDrawer = () => onOpenChange(false);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-lg"
          className={isHomeRoute ? HOME_DARK_GHOST : undefined}
          aria-label="Mở trình đơn điều hướng"
        >
          <Menu className="size-5" aria-hidden="true" />
        </Button>
      </SheetTrigger>

      <SheetContent
        side="right"
        showCloseButton={false}
        className="flex w-full max-w-sm flex-col gap-0 border-border bg-card p-0 text-foreground shadow-overlay"
      >
        <SheetHeader className="flex-row items-center justify-between border-b border-border px-6 py-4">
          <SheetTitle asChild className="text-foreground">
            <Link
              href="/"
              className="inline-flex min-h-10 items-center gap-2 text-base font-semibold tracking-tight text-foreground"
              onClick={closeDrawer}
            >
              <NexusMark size={20} accentColor="var(--ui-brand)" />
              <span>NexusMart</span>
            </Link>
          </SheetTitle>
          <Button
            type="button"
            variant="ghost"
            size="icon-lg"
            onClick={closeDrawer}
            aria-label="Đóng trình đơn"
          >
            <X className="size-5" aria-hidden="true" />
          </Button>
        </SheetHeader>

        <nav className="flex-1 overflow-y-auto px-6 py-3" aria-label="Điều hướng di động">
          <Accordion type="multiple" className="w-full">
            <AccordionItem value="features" className="border-border">
              <AccordionTrigger className="min-h-11 items-center py-3 text-base font-medium text-foreground hover:text-brand hover:no-underline">
                Tính năng
              </AccordionTrigger>
              <AccordionContent className="pb-4">
                <div className="flex flex-col gap-4 pt-1">
                  {HEADER_FEATURE_GROUPS.map((group) => (
                    <div key={group.id} className="flex flex-col gap-1">
                      <p className="px-2 text-xs font-semibold text-brand">{group.title}</p>
                      <ul className="flex flex-col gap-0.5">
                        {group.items.map((item) => {
                          const Icon = HEADER_FEATURE_ICONS[item.icon];
                          return (
                            <li key={item.id}>
                              <Link
                                href={item.href}
                                onClick={closeDrawer}
                                className="flex min-h-10 items-center gap-3 rounded-md px-2 py-2 text-sm text-foreground transition-colors hover:bg-accent"
                              >
                                <span
                                  className="inline-flex size-7 shrink-0 items-center justify-center rounded-md border border-border bg-muted text-brand"
                                  aria-hidden="true"
                                >
                                  <Icon className="size-3.5" />
                                </span>
                                <span className="min-w-0 flex-1 leading-snug">{item.title}</span>
                              </Link>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ))}
                </div>
              </AccordionContent>
            </AccordionItem>

            <AccordionItem value="shops" className="border-border">
              <AccordionTrigger className="min-h-11 items-center py-3 text-base font-medium text-foreground hover:text-brand hover:no-underline">
                Cửa hàng
              </AccordionTrigger>
              <AccordionContent className="pb-4">
                <div className="flex flex-col gap-1 pt-1">
                  {mobileShopsSlot}
                  <Link
                    href="/shops"
                    onClick={closeDrawer}
                    className="mt-1 flex min-h-10 items-center justify-between rounded-md px-2 py-2 text-sm font-medium text-brand transition-colors hover:bg-accent"
                  >
                    <span>Xem tất cả cửa hàng</span>
                    <ArrowRight className="size-4 shrink-0" aria-hidden="true" />
                  </Link>
                </div>
              </AccordionContent>
            </AccordionItem>
          </Accordion>

          <div className="mt-2 flex flex-col gap-1 border-t border-border pt-2">
            {directLinks.map((item) => {
              const active = isActive(item.matchPath);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex min-h-11 items-center rounded-md px-2 text-base font-medium transition-colors",
                    active
                      ? "bg-secondary text-foreground"
                      : "text-muted-foreground hover:bg-accent hover:text-foreground"
                  )}
                  onClick={closeDrawer}
                >
                  {item.label}
                </Link>
              );
            })}
          </div>
        </nav>

        <div className="flex shrink-0 flex-col gap-2.5 border-t border-border px-6 py-5">
          {isAuthenticated && (userName || userEmail) ? (
            <>
              <div className="mb-1 flex flex-col gap-0.5">
                {userName && (
                  <p className="truncate text-sm font-semibold text-foreground">{userName}</p>
                )}
                {userEmail && <p className="truncate text-xs text-muted-foreground">{userEmail}</p>}
              </div>
              {isSeller && (
                <Button size="lg" className="w-full" asChild>
                  <Link href="/seller" onClick={closeDrawer}>
                    Kênh Người Bán
                  </Link>
                </Button>
              )}
              {isAdmin && (
                <Button size="lg" className="w-full" asChild>
                  <Link href="/admin" onClick={closeDrawer}>
                    Trang quản trị
                  </Link>
                </Button>
              )}
              {!isSeller && !isAdmin && (
                <Button size="lg" className="w-full" asChild>
                  <Link href="/register?role=seller" onClick={closeDrawer}>
                    Mở cửa hàng
                  </Link>
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                size="lg"
                className="w-full"
                onClick={onLogout}
                disabled={sessionLoading}
              >
                {sessionLoading ? "Đang đăng xuất..." : "Đăng xuất"}
              </Button>
            </>
          ) : (
            <>
              <Button size="lg" className="w-full" asChild>
                <Link href="/register?role=seller" onClick={closeDrawer}>
                  Mở cửa hàng
                </Link>
              </Button>
              <Button variant="outline" size="lg" className="w-full" asChild>
                <Link href="/login" onClick={closeDrawer}>
                  Đăng nhập
                </Link>
              </Button>
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
