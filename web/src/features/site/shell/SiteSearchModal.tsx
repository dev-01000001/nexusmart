"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { SiteSearchBar } from "@/features/search/SiteSearchBar";
import { withoutFlashSaleLinks } from "../siteNav";

const SEARCH_QUICK_LINKS: ReadonlyArray<{ label: string; href: string }> = [
  { label: "Tất cả sản phẩm", href: "/products" },
  { label: "Flash Sale", href: "/flash-sale" },
  { label: "Mã giảm giá", href: "/vouchers" },
];

export interface SiteSearchModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  brandName: string;
  shopId?: string;
  showSearchSlot: boolean;
  hasFlashSale?: boolean;
}

export function SiteSearchModal({
  open,
  onOpenChange,
  brandName,
  shopId,
  showSearchSlot,
  hasFlashSale = true,
}: SiteSearchModalProps) {
  const close = () => onOpenChange(false);
  const quickLinks = hasFlashSale ? SEARCH_QUICK_LINKS : withoutFlashSaleLinks(SEARCH_QUICK_LINKS);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="top-10 flex max-h-5/6 translate-y-0 flex-col gap-4 overflow-hidden rounded-xl border border-border bg-card p-5 text-card-foreground sm:top-16 sm:max-w-2xl sm:gap-5 sm:p-6"
        aria-label={`Tìm kiếm sản phẩm tại ${brandName}`}
      >
        <DialogHeader className="shrink-0 pr-8 text-left">
          <DialogTitle className="text-xl font-semibold tracking-tight text-foreground">
            Tìm trong {brandName}
          </DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            Nhập tên sản phẩm, danh mục hoặc phân loại cần tìm.
          </DialogDescription>
        </DialogHeader>

        <div className="-m-0.5 min-h-0 flex-1 overflow-y-auto p-0.5">
          {showSearchSlot ? (
            <SiteSearchBar
              brandName={brandName}
              shopId={shopId}
              placeholder="Tên sản phẩm, danh mục, phân loại..."
              dropdownMode="inline"
              autoFocus
              onNavigate={close}
            />
          ) : (
            <form
              action="/search"
              method="get"
              role="search"
              className="flex gap-2"
              onSubmit={close}
            >
              <label htmlFor="site-overlay-search" className="sr-only">
                Tìm sản phẩm trong {brandName}
              </label>
              <Input
                id="site-overlay-search"
                name="q"
                type="search"
                placeholder="Tên sản phẩm, danh mục..."
                className="min-h-10 flex-1"
                enterKeyHint="search"
                autoFocus
              />
              <Button type="submit" size="lg">
                Tìm
              </Button>
            </form>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-x-5 gap-y-1 border-t border-border pt-3 text-sm">
          {quickLinks.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              onClick={close}
              className="inline-flex min-h-10 items-center py-1 font-medium text-muted-foreground transition-colors hover:text-brand"
            >
              {item.label}
            </Link>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
