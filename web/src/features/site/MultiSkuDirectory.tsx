"use client";

import React, { useState } from "react";
import Link from "next/link";
import type { Product } from "@/data/products";
import { Money } from "@/components/app/Money";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { formatInt, resolveProductMaxPrice } from "@/lib/format";
import { cn } from "@/lib/utils";
import { catalogCountLabel } from "./catalogCountLabel";
import { SafeActionLink } from "./SafeActionLink";
import { sanitizeSafeImageUrl } from "./safeImageUrl";

export interface MultiSkuDirectoryProps {
  title: string;
  subtitle?: string;
  ctaLabel: string;
  ctaHref: string;
  products: Product[];
  productTotal?: number | null;
  fallbackImage: string;
  isFirstHeading: boolean;
  previewMode?: boolean;
}

/**
 * Signature hero for `multi-sku-catalog`:
 * Typographic row-by-row product directory where hovering or focusing any row
 * swaps the anchored preview image on the right.
 */
export function MultiSkuDirectory({
  title,
  subtitle,
  ctaLabel,
  ctaHref,
  products,
  productTotal,
  fallbackImage,
  isFirstHeading,
  previewMode = false,
}: MultiSkuDirectoryProps) {
  const listed = products.slice(0, 7);
  const [activeIdx, setActiveIdx] = useState(0);
  const HeadingTag = isFirstHeading ? "h1" : "h2";

  const activeProduct = listed[activeIdx] ?? listed[0];
  const previewImg =
    sanitizeSafeImageUrl(activeProduct?.onModelImage) ||
    sanitizeSafeImageUrl(activeProduct?.image) ||
    fallbackImage;

  const countLabel = catalogCountLabel(products, productTotal);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <div className="flex flex-col gap-1.5">
          <HeadingTag className="text-2xl leading-tight font-semibold tracking-tight text-foreground md:text-3xl lg:text-4xl">
            {title}
          </HeadingTag>
          {subtitle?.trim() && <p className="text-base text-muted-foreground">{subtitle}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-4">
          {countLabel && (
            <Badge variant="secondary" className="px-2.5 py-1 text-xs font-semibold tabular-nums">
              {countLabel}
            </Badge>
          )}
          <SafeActionLink
            href={ctaHref}
            fallbackHref="/products"
            label={ctaLabel}
            className={buttonVariants({ variant: "default", size: "lg" })}
            previewMode={previewMode}
          />
        </div>
      </div>

      {listed.length > 0 && (
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,7.5fr)_minmax(240px,4.5fr)] lg:gap-10">
          <ul
            className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card shadow-card"
            data-reveal="rows"
          >
            {listed.map((prod, idx) => {
              const totalStock = prod.skus.reduce((s, k) => s + Math.max(0, k.stock), 0);
              const sizeRange =
                prod.sizes.length > 1
                  ? `${prod.sizes[0]} tới ${prod.sizes[prod.sizes.length - 1]}`
                  : prod.sizes[0] || "Tiêu chuẩn";
              const isActive = idx === activeIdx;
              const rowBtnCls = cn(
                "grid min-h-15 w-full grid-cols-1 items-start gap-x-4 gap-y-1.5 px-4 py-3.5 text-left transition-colors sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center md:gap-x-5",
                isActive
                  ? "bg-accent text-accent-foreground"
                  : "text-foreground hover:bg-accent/70 hover:text-accent-foreground"
              );

              const rowInner = (
                <>
                  <span className="flex min-w-0 flex-col gap-1">
                    <span className="text-base leading-snug font-semibold break-words">
                      {prod.name}
                    </span>
                    <span className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs leading-relaxed text-muted-foreground">
                      <span className="shrink-0">{prod.colors.length} màu</span>
                      <span className="min-w-0 break-words">{sizeRange}</span>
                      <span className="shrink-0 tabular-nums">
                        Tồn kho: {formatInt(totalStock)}
                      </span>
                    </span>
                  </span>
                  <Money
                    vnd={prod.price}
                    maxVnd={resolveProductMaxPrice(prod)}
                    size="sm"
                    className="shrink-0 sm:justify-self-end"
                  />
                </>
              );

              return (
                <li
                  key={prod.id}
                  onMouseEnter={() => setActiveIdx(idx)}
                  onFocus={() => setActiveIdx(idx)}
                >
                  {previewMode ? (
                    <button type="button" className={rowBtnCls} onClick={() => setActiveIdx(idx)}>
                      {rowInner}
                    </button>
                  ) : (
                    <Link href={`/products/${encodeURIComponent(prod.slug)}`} className={rowBtnCls}>
                      {rowInner}
                    </Link>
                  )}
                </li>
              );
            })}
          </ul>

          <aside
            className="order-first flex flex-col gap-2.5 lg:sticky lg:top-below-header lg:order-none"
            aria-live="polite"
          >
            <div className="aspect-[4/5] max-h-112 w-full overflow-hidden rounded-xl border border-border bg-card shadow-card">
              <img
                key={previewImg}
                src={previewImg}
                alt={activeProduct?.name || title}
                width={896}
                height={1200}
                className="size-full object-cover object-[center_16%] transition-opacity duration-200"
              />
            </div>
            {activeProduct && (
              <div className="flex items-baseline justify-between gap-3">
                <span className="truncate text-base font-semibold text-foreground">
                  {activeProduct.name}
                </span>
                <Money
                  vnd={activeProduct.price}
                  maxVnd={resolveProductMaxPrice(activeProduct)}
                  size="md"
                  className="shrink-0"
                />
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
