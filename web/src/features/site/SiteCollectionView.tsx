"use client";

import React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PackageOpen } from "lucide-react";
import { EmptyState } from "@/components/app/EmptyState";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
} from "@/components/ui/pagination";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { Product } from "@/data/products";
import { formatInt } from "@/lib/format";
import type { GatewayCollection } from "@/lib/gateway-types";
import { cn } from "@/lib/utils";
import { SiteProductCard } from "./SiteProductCard";
import { archetypeTitleTone, containerWidthClass, SITE_PX } from "./shell/siteStyleVars";
import type { SiteArchetype, SiteCardStyle, SiteTemplateConfig } from "./templateTypes";
import { sanitizeSafeImageUrl } from "./templateValidator";

export interface SiteCollectionViewProps {
  collection: GatewayCollection;
  products: Product[];
  total: number;
  page: number;
  pageSize: number;
  /** Active sort query value (`manual`, `newest`, `price_asc`, `price_desc`, `rating_desc`). */
  activeSort: string;
  templateConfig: SiteTemplateConfig;
}

interface SortChoice {
  value: string;
  label: string;
}

function getStorefrontSortChoices(collectionType: string): SortChoice[] {
  const isManual = collectionType.toUpperCase() === "MANUAL";
  const choices: SortChoice[] = [];
  if (isManual) {
    choices.push({ value: "manual", label: "Thứ tự bộ sưu tập" });
  }
  choices.push(
    { value: "newest", label: "Mới nhất" },
    { value: "price_asc", label: "Giá tăng dần" },
    { value: "price_desc", label: "Giá giảm dần" },
    { value: "rating_desc", label: "Đánh giá cao nhất" }
  );
  return choices;
}

function resolveDefaultSortKey(collection: GatewayCollection): string {
  const raw = (collection.sort_order || "").trim().toLowerCase();
  const isSmart = String(collection.type).toUpperCase() === "SMART";
  if (raw === "manual" && !isSmart) return "manual";
  if (raw === "price_asc" || raw === "price_desc" || raw === "rating_desc" || raw === "newest") {
    return raw;
  }
  return isSmart ? "newest" : "manual";
}

function buildCollectionPageHref(
  slug: string,
  sort: string,
  defaultSort: string,
  page: number
): string {
  const sp = new URLSearchParams();
  if (sort && sort !== defaultSort) {
    sp.set("sort", sort);
  }
  if (page > 1) {
    sp.set("page", String(page));
  }
  const qs = sp.toString();
  const base = `/collections/${encodeURIComponent(slug)}`;
  return qs ? `${base}?${qs}` : base;
}

function buildPageNumbers(current: number, totalPages: number): Array<number | "ellipsis"> {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, idx) => idx + 1);
  }
  const pages: Array<number | "ellipsis"> = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(totalPages - 1, current + 1);
  if (start > 2) pages.push("ellipsis");
  for (let p = start; p <= end; p += 1) {
    pages.push(p);
  }
  if (end < totalPages - 1) pages.push("ellipsis");
  pages.push(totalPages);
  return pages;
}

function resolveCollectionGridClass(
  archetype: SiteArchetype,
  columns: number,
  count: number
): string {
  if (count <= 1) return "grid grid-cols-1";
  if (count === 2) return "grid grid-cols-1 gap-5 sm:grid-cols-2 lg:gap-8";
  if (archetype === "luxury-maison" || columns === 2) {
    return "grid grid-cols-1 gap-5 sm:grid-cols-2 lg:gap-9";
  }
  if (archetype === "minimal-fashion") {
    return "grid grid-cols-2 items-start gap-4 lg:grid-cols-3 lg:gap-8";
  }
  if (columns === 5 || archetype === "dense-grid") {
    if (count === 3) return "grid grid-cols-2 gap-3.5 lg:grid-cols-3 lg:gap-5";
    if (count === 4) return "grid grid-cols-2 gap-3.5 md:grid-cols-4 lg:gap-4";
    return "grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5 lg:gap-4";
  }
  if (columns === 3 || count === 3) {
    return "grid grid-cols-2 gap-4 lg:grid-cols-3 lg:gap-6";
  }
  return "grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4 lg:gap-6";
}

export function SiteCollectionView({
  collection,
  products,
  total,
  page,
  pageSize,
  activeSort,
  templateConfig,
}: SiteCollectionViewProps) {
  const router = useRouter();

  const archetype = templateConfig.layout.archetype;
  const cardStyle: SiteCardStyle = templateConfig.layout.card_style;
  const catalogColumns = templateConfig.pages.catalog.columns ?? 4;
  const containerCls = containerWidthClass(templateConfig.layout.container_width);
  const titleTone = archetypeTitleTone(archetype);

  const safeCover = sanitizeSafeImageUrl(collection.cover_image_url);
  const defaultSort = resolveDefaultSortKey(collection);
  const currentSort = activeSort || defaultSort;
  const sortChoices = getStorefrontSortChoices(collection.type);

  const totalPages = Math.max(1, Math.ceil(total / Math.max(1, pageSize)));
  const safePage = Math.max(1, Math.min(page, totalPages));
  const pageNumbers = buildPageNumbers(safePage, totalPages);
  const startIndex = total > 0 ? (safePage - 1) * pageSize + 1 : 0;
  const endIndex = Math.min(safePage * pageSize, total);
  const gridClass = resolveCollectionGridClass(archetype, catalogColumns, products.length);

  const navigateTo = (nextSort: string, nextPage: number) => {
    const href = buildCollectionPageHref(collection.slug, nextSort, defaultSort, nextPage);
    router.push(href);
  };

  return (
    <div
      className={cn("w-full py-[clamp(24px,3.2vw,44px)]", SITE_PX)}
      data-collection-slug={collection.slug}
    >
      <div className={cn(containerCls, "space-y-6")}>
        {/* Breadcrumb */}
        <Breadcrumb>
          <BreadcrumbList className="text-[13px]">
            <BreadcrumbItem>
              <BreadcrumbLink asChild>
                <Link href="/">Trang chủ</Link>
              </BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator />
            <BreadcrumbItem>
              <BreadcrumbLink asChild>
                <Link href="/products">Sản phẩm</Link>
              </BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator />
            <BreadcrumbItem>
              <BreadcrumbPage className="font-medium text-foreground">
                {collection.title}
              </BreadcrumbPage>
            </BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>

        {/* Editorial header with optional cover banner */}
        {safeCover ? (
          <header className="grid grid-cols-1 overflow-hidden rounded-lg border border-border bg-card text-card-foreground lg:grid-cols-12">
            <div className="flex min-w-0 flex-col justify-center gap-3 p-[clamp(20px,3vw,40px)] lg:col-span-5">
              <h1
                className={cn(
                  "text-[clamp(26px,3.2vw,42px)] break-words text-foreground",
                  titleTone
                )}
              >
                {collection.title}
              </h1>
              {collection.description?.trim() ? (
                <p className="max-w-[54ch] text-[15px] leading-[1.6] whitespace-pre-line text-muted-foreground">
                  {collection.description.trim()}
                </p>
              ) : null}
              <p className="text-sm text-muted-foreground tabular-nums">
                {formatInt(total)} sản phẩm
              </p>
            </div>
            <div className="aspect-video min-w-0 bg-muted lg:col-span-7 lg:aspect-auto lg:min-h-[280px]">
              <img
                src={safeCover}
                alt={collection.title}
                width={1280}
                height={720}
                className="block size-full object-cover"
              />
            </div>
          </header>
        ) : (
          <header className="space-y-2.5 border-b border-border pb-6">
            <h1
              className={cn("text-[clamp(28px,3.4vw,44px)] break-words text-foreground", titleTone)}
            >
              {collection.title}
            </h1>
            {collection.description?.trim() ? (
              <p className="max-w-[62ch] text-[15px] leading-[1.6] whitespace-pre-line text-muted-foreground">
                {collection.description.trim()}
              </p>
            ) : null}
          </header>
        )}

        {/* Toolbar: count + sort */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground tabular-nums">
            {total > 0
              ? `Hiển thị ${formatInt(startIndex)}–${formatInt(endIndex)} trong ${formatInt(total)} sản phẩm`
              : "0 sản phẩm"}
          </p>

          <div className="flex items-center gap-2">
            <label htmlFor="collection-sort" className="text-sm text-muted-foreground">
              Sắp xếp
            </label>
            <Select value={currentSort} onValueChange={(nextSort) => navigateTo(nextSort, 1)}>
              <SelectTrigger
                id="collection-sort"
                aria-label="Sắp xếp sản phẩm trong bộ sưu tập"
                className="h-10 min-w-[180px] bg-card text-sm"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {sortChoices.map((choice) => (
                  <SelectItem key={choice.value} value={choice.value}>
                    {choice.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {/* Product grid or empty state */}
        {products.length > 0 ? (
          <div className={gridClass} data-reveal="rows">
            {products.map((product, idx) => (
              <SiteProductCard
                key={product.id}
                product={product}
                index={idx}
                cardStyle={cardStyle}
                layoutMode={products.length === 1 ? "single-wide" : "default"}
              />
            ))}
          </div>
        ) : (
          <EmptyState
            icon={PackageOpen}
            title="Bộ sưu tập chưa có sản phẩm"
            description="Cửa hàng đang cập nhật sản phẩm cho bộ sưu tập này. Bạn có thể xem toàn bộ sản phẩm hiện có."
            action={
              <Button variant="outline" size="sm" asChild>
                <Link href="/products">Xem tất cả sản phẩm</Link>
              </Button>
            }
            className="border border-border shadow-none"
          />
        )}

        {/* Pagination */}
        {totalPages > 1 ? (
          <Pagination className="pt-2">
            <PaginationContent>
              <PaginationItem>
                {safePage > 1 ? (
                  <PaginationPrevious
                    href={buildCollectionPageHref(
                      collection.slug,
                      currentSort,
                      defaultSort,
                      safePage - 1
                    )}
                    onClick={(e) => {
                      e.preventDefault();
                      navigateTo(currentSort, safePage - 1);
                    }}
                    className="min-h-10"
                  />
                ) : (
                  <PaginationPrevious
                    aria-disabled="true"
                    tabIndex={-1}
                    className="pointer-events-none min-h-10 opacity-50"
                  />
                )}
              </PaginationItem>

              {pageNumbers.map((item, idx) =>
                item === "ellipsis" ? (
                  <PaginationItem key={`ellipsis-${idx}`}>
                    <PaginationEllipsis />
                  </PaginationItem>
                ) : (
                  <PaginationItem key={item}>
                    <PaginationLink
                      href={buildCollectionPageHref(
                        collection.slug,
                        currentSort,
                        defaultSort,
                        item
                      )}
                      isActive={item === safePage}
                      onClick={(e) => {
                        e.preventDefault();
                        if (item !== safePage) navigateTo(currentSort, item);
                      }}
                      className="min-h-10 min-w-10 tabular-nums"
                    >
                      {item}
                    </PaginationLink>
                  </PaginationItem>
                )
              )}

              <PaginationItem>
                {safePage < totalPages ? (
                  <PaginationNext
                    href={buildCollectionPageHref(
                      collection.slug,
                      currentSort,
                      defaultSort,
                      safePage + 1
                    )}
                    onClick={(e) => {
                      e.preventDefault();
                      navigateTo(currentSort, safePage + 1);
                    }}
                    className="min-h-10"
                  />
                ) : (
                  <PaginationNext
                    aria-disabled="true"
                    tabIndex={-1}
                    className="pointer-events-none min-h-10 opacity-50"
                  />
                )}
              </PaginationItem>
            </PaginationContent>
          </Pagination>
        ) : null}
      </div>
    </div>
  );
}
