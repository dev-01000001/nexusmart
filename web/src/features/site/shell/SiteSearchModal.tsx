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

export interface SiteSearchModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  brandName: string;
  shopId?: string;
  showSearchSlot: boolean;
}

export function SiteSearchModal({
  open,
  onOpenChange,
  brandName,
  shopId,
  showSearchSlot,
}: SiteSearchModalProps) {
  const close = () => onOpenChange(false);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="top-[min(10%,4.5rem)] flex max-h-[calc(100dvh-6rem)] translate-y-0 flex-col gap-4 overflow-hidden rounded-xl border border-border bg-card p-5 text-card-foreground sm:top-[12%] sm:max-w-2xl sm:gap-5 sm:p-6"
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
                className="min-h-11 flex-1"
                enterKeyHint="search"
                autoFocus
              />
              <Button type="submit" className="min-h-11 px-5 shadow-none">
                Tìm
              </Button>
            </form>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-x-5 gap-y-1 border-t border-border pt-3 text-sm">
          <Link
            href="/products"
            onClick={close}
            className="inline-flex min-h-10 items-center py-1 font-medium text-muted-foreground transition-colors hover:text-brand"
          >
            Tất cả sản phẩm
          </Link>
          <Link
            href="/flash-sale"
            onClick={close}
            className="inline-flex min-h-10 items-center py-1 font-medium text-muted-foreground transition-colors hover:text-brand"
          >
            Flash Sale
          </Link>
          <Link
            href="/vouchers"
            onClick={close}
            className="inline-flex min-h-10 items-center py-1 font-medium text-muted-foreground transition-colors hover:text-brand"
          >
            Mã giảm giá
          </Link>
        </div>
      </DialogContent>
    </Dialog>
  );
}
