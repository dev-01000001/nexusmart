import React from "react";
import Link from "next/link";
import type { Product } from "@/data/products";
import { Money } from "@/components/app/Money";
import { Badge } from "@/components/ui/badge";
import {
  formatDiscountPercent,
  formatInt,
  formatVnd,
  hasValidCompareAtPrice,
  resolveProductMaxPrice,
} from "@/lib/format";
import { cn } from "@/lib/utils";
import { cardPrimaryPriceVnd } from "./cardPricing";
import {
  buildProductHref,
  resolveProductCardFlashDisplay,
  resolveProductCardShopDiscountDisplay,
  type ProductFlashSalePreview,
  type ProductWithFlashPreview,
} from "./homeDiscovery";
import type { SiteCardStyle } from "./templateTypes";
import { sanitizeSafeImageUrl } from "./safeImageUrl";

export interface SiteProductCardProps {
  product: Product;
  previewMode?: boolean;
  index?: number;
  cardStyle?: SiteCardStyle;
  /** Shows a short description snippet on editorial / magazine cards. */
  showExcerpt?: boolean;
  /** Expands to a full-row horizontal layout when a section only contains 1 product (zero orphan). */
  layoutMode?: "default" | "single-wide";
  /** Optional live Flash Sale preview for this product (overrides product-level enrichment). */
  flashSale?: ProductFlashSalePreview | null;
  /** True when shop is on vacation (UC-B21): surfaces pause notice on card. */
  shopOnVacation?: boolean;
}

export function SiteProductCard({
  product,
  previewMode = false,
  index = 0,
  cardStyle = "minimal",
  showExcerpt = false,
  layoutMode = "default",
  flashSale,
  shopOnVacation = false,
}: SiteProductCardProps) {
  const candidates = Array.from(
    new Set(
      [
        product.onModelImage,
        product.image,
        ...(product.gallery ?? []),
        ...product.colors.map((c) => c.image),
      ]
        .map((u) => sanitizeSafeImageUrl(u))
        .filter(Boolean)
    )
  );
  const primaryImg = candidates[0] || "/banners/fabric-closeup.jpg";
  const secondaryImg = candidates.length > 1 ? candidates[1] : null;

  const rawFlashPreview =
    flashSale !== undefined
      ? flashSale
      : ((product as ProductWithFlashPreview).flashSalePreview ?? null);
  const flashDisplay = resolveProductCardFlashDisplay(rawFlashPreview);
  const flashPreview = flashDisplay ? rawFlashPreview : null;

  const shopDiscountDisplay =
    !flashDisplay && !product.isFlashSale
      ? resolveProductCardShopDiscountDisplay(
          (product as ProductWithFlashPreview).shopDiscountPreview
        )
      : null;

  const displayPrice = cardPrimaryPriceVnd(product, flashSale);
  const maxDisplayPrice = resolveProductMaxPrice(product);
  const comparePrice = product.originalPrice;
  const hasDiscount = hasValidCompareAtPrice(displayPrice, comparePrice, maxDisplayPrice);
  const discountLabel = shopDiscountDisplay
    ? formatDiscountPercent(
        shopDiscountDisplay.badgeOriginalVnd,
        shopDiscountDisplay.badgeDiscountedVnd
      )
    : hasDiscount
      ? formatDiscountPercent(comparePrice, displayPrice)
      : "";

  const totalStock = product.skus.reduce((sum, sku) => sum + Math.max(0, sku.stock), 0);
  const stockNotice = shopOnVacation
    ? "Cửa hàng tạm nghỉ"
    : totalStock <= 0
      ? "Hết hàng"
      : totalStock <= 5
        ? `Còn ${formatInt(totalStock)}`
        : "";

  const realColors = product.colors.filter((c) => c.code !== "mac-dinh" && c.name !== "Mặc định");
  const availableSizes = Array.from(
    new Set(
      product.skus
        .filter((s) => {
          const sz = String(s.size ?? "").trim();
          return s.stock > 0 && Boolean(sz) && sz !== "Mặc định";
        })
        .map((s) => s.size)
    )
  );
  const href = buildProductHref(product.slug, flashPreview?.skuId);
  const isSingleWide = layoutMode === "single-wide";
  const isCompactRow = !isSingleWide && cardStyle === "compact-row";
  const isLuxury = !isSingleWide && cardStyle === "luxury";
  const isDense = !isSingleWide && cardStyle === "dense";
  const isAtelier = !isSingleWide && cardStyle === "atelier";
  const isSport = !isSingleWide && cardStyle === "sport";
  const isEditorial = !isSingleWide && cardStyle === "editorial";

  const promoBadge = flashPreview ? (
    <Badge variant="warning" className="px-2 py-0.5 text-xs font-semibold">
      Flash Sale
    </Badge>
  ) : product.isFlashSale ? (
    <Badge variant="warning" className="px-2 py-0.5 text-xs font-semibold">
      Flash Sale một số phân loại
    </Badge>
  ) : discountLabel ? (
    <Badge variant="default" className="px-2 py-0.5 text-xs font-semibold tabular-nums">
      {discountLabel}
    </Badge>
  ) : null;

  // Units bought at the Flash Sale price earn no gift, so a flash card does not promise one.
  const giftLabel = flashPreview ? undefined : (product as ProductWithFlashPreview).giftLabel;
  const badges =
    promoBadge || giftLabel ? (
      <>
        {promoBadge}
        {giftLabel && (
          <Badge variant="success" className="px-2 py-0.5 text-xs font-semibold tabular-nums">
            {giftLabel}
          </Badge>
        )}
      </>
    ) : null;

  const articleClass = cn(
    "group relative min-w-0",
    isSingleWide
      ? "grid grid-cols-1 items-center gap-5 rounded-xl border border-border bg-card p-4 shadow-card md:grid-cols-2 md:gap-8 md:p-6"
      : isCompactRow
        ? "flex flex-col overflow-hidden rounded-xl border border-border bg-card shadow-card sm:flex-row sm:items-stretch"
        : isLuxury
          ? "flex flex-col bg-transparent"
          : isEditorial
            ? "flex flex-col overflow-hidden rounded-xl border border-border bg-card shadow-card"
            : isDense
              ? "flex flex-col overflow-hidden rounded-xl border border-border bg-card shadow-card"
              : isAtelier
                ? "flex flex-col overflow-hidden rounded-xl border border-border bg-card p-2 shadow-card"
                : isSport
                  ? "flex flex-col overflow-hidden rounded-xl border border-border bg-card shadow-card"
                  : "flex flex-col bg-transparent"
  );

  const mediaWrapClass = cn(
    "relative block overflow-hidden bg-muted",
    isSingleWide
      ? "aspect-[4/3] w-full rounded-xl"
      : isCompactRow
        ? "aspect-[4/3] w-full shrink-0 sm:aspect-[3/4] sm:w-28"
        : isLuxury
          ? "aspect-[3/4] w-full rounded-xl border border-border/70 bg-card p-3 shadow-card"
          : isDense
            ? "aspect-[4/5] w-full"
            : isAtelier
              ? "aspect-[3/4] w-full rounded-md"
              : isEditorial || isSport
                ? "aspect-[3/4] w-full"
                : "aspect-[3/4] w-full rounded-xl"
  );

  const mediaInner = (
    <>
      <img
        src={primaryImg}
        alt={product.name}
        width={896}
        height={1200}
        loading={index < 4 ? "eager" : "lazy"}
        className={cn(
          "absolute inset-0 block size-full object-cover object-[center_16%] transition-all duration-300 ease-out",
          secondaryImg
            ? "group-hover:opacity-0 group-focus-within:opacity-0"
            : "group-hover:scale-105"
        )}
      />
      {secondaryImg && (
        <img
          src={secondaryImg}
          alt=""
          aria-hidden="true"
          width={896}
          height={1200}
          loading="lazy"
          className="absolute inset-0 block size-full scale-105 object-cover object-[center_16%] opacity-0 transition-all duration-300 ease-out group-hover:scale-100 group-hover:opacity-100 group-focus-within:scale-100 group-focus-within:opacity-100"
        />
      )}
      {badges && !isCompactRow && (
        <div className="pointer-events-none absolute top-2.5 left-2.5 z-10 flex flex-col items-start gap-1">
          {badges}
        </div>
      )}
    </>
  );

  const mediaContent = isLuxury ? (
    <div className="relative size-full overflow-hidden rounded-md bg-muted">{mediaInner}</div>
  ) : (
    mediaInner
  );

  const bodyClass = cn(
    "flex min-w-0 flex-1 flex-col",
    isSingleWide
      ? "gap-3 p-1"
      : isCompactRow
        ? "justify-center gap-2 p-3.5"
        : isLuxury
          ? "items-center gap-2 px-2 pt-4 pb-1 text-center"
          : isDense
            ? "gap-1.5 p-2.5"
            : isEditorial
              ? "gap-2 p-4"
              : isAtelier
                ? "gap-2 px-2 pt-3 pb-2"
                : isSport
                  ? "gap-2 p-3.5"
                  : "gap-1.5 px-0.5 pt-3 pb-1"
  );

  const titleClass = cn(
    "order-first line-clamp-2 text-foreground transition-colors hover:text-brand focus-visible:text-brand",
    isSingleWide
      ? "text-lg leading-snug font-semibold"
      : isDense
        ? "text-sm leading-5 font-medium"
        : isLuxury
          ? "text-base leading-snug font-normal"
          : isSport
            ? "text-base leading-snug font-bold"
            : isEditorial
              ? "text-base leading-snug font-semibold"
              : "text-base leading-snug font-medium"
  );

  const hasMetaRow = realColors.length > 0 || (isCompactRow && Boolean(badges));

  return (
    <article
      className={articleClass}
      data-card-style={cardStyle}
      data-has-hover={secondaryImg ? "true" : "false"}
    >
      {previewMode ? (
        <div className={mediaWrapClass}>{mediaContent}</div>
      ) : (
        <Link href={href} className={mediaWrapClass} tabIndex={-1} aria-hidden="true">
          {mediaContent}
        </Link>
      )}

      <div className={bodyClass}>
        {hasMetaRow && (
          <div
            className={cn(
              "flex min-h-5 flex-wrap items-center gap-2",
              isLuxury ? "justify-center" : "justify-between"
            )}
          >
            {realColors.length > 0 && (
              <div
                className="inline-flex items-center gap-1.5"
                aria-label={`${realColors.length} màu`}
              >
                {realColors.slice(0, 5).map((c) => (
                  <span
                    key={c.code}
                    className="size-2.5 shrink-0 rounded-full border border-foreground/25"
                    style={{ backgroundColor: c.hex }}
                    title={c.name}
                  />
                ))}
                {realColors.length > 5 && (
                  <span className="text-xs text-muted-foreground tabular-nums">
                    +{realColors.length - 5}
                  </span>
                )}
              </div>
            )}
            {isCompactRow && badges}
          </div>
        )}

        {(showExcerpt || isSingleWide) && product.description && (
          <p className="line-clamp-2 text-sm leading-5 text-muted-foreground">
            {product.description}
          </p>
        )}

        {cardStyle === "compact-row" && availableSizes.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {availableSizes.slice(0, 5).map((sz) => (
              <Badge
                key={sz}
                variant="secondary"
                className="rounded-md px-2 py-0.5 text-xs font-medium"
              >
                {sz}
              </Badge>
            ))}
          </div>
        )}

        <div className="mt-auto flex flex-col gap-0.5 pt-0.5">
          <div
            className={cn(
              "flex flex-wrap items-baseline gap-x-2.5 gap-y-1",
              isLuxury ? "justify-center" : "justify-between"
            )}
          >
            {flashDisplay ? (
              <span className="inline-flex flex-wrap items-baseline gap-1.5 tabular-nums">
                <span
                  className={cn(
                    "font-medium text-foreground",
                    isSingleWide ? "text-lg leading-7 font-semibold" : "text-sm leading-5"
                  )}
                >
                  {flashDisplay.primaryPrefix}
                  {formatVnd(displayPrice)}
                </span>
                {flashDisplay.primaryCompareAtVnd ? (
                  <span className="text-xs text-muted-foreground line-through">
                    {formatVnd(flashDisplay.primaryCompareAtVnd)}
                  </span>
                ) : null}
              </span>
            ) : shopDiscountDisplay?.primaryPrefix ? (
              <span className="inline-flex flex-wrap items-baseline gap-1.5 tabular-nums">
                <span
                  className={cn(
                    "font-medium text-foreground",
                    isSingleWide ? "text-lg leading-7 font-semibold" : "text-sm leading-5"
                  )}
                >
                  {shopDiscountDisplay.primaryPrefix}
                  {formatVnd(displayPrice)}
                </span>
                {shopDiscountDisplay.primaryCompareAtVnd ? (
                  <span className="text-xs text-muted-foreground line-through">
                    {formatVnd(shopDiscountDisplay.primaryCompareAtVnd)}
                  </span>
                ) : null}
              </span>
            ) : (
              <Money
                vnd={displayPrice}
                maxVnd={maxDisplayPrice}
                compareAtVnd={hasDiscount ? comparePrice : undefined}
                size={isDense ? "sm" : isSingleWide ? "lg" : "md"}
              />
            )}
            {stockNotice && (
              <span
                className={cn(
                  "text-xs font-medium tabular-nums",
                  totalStock <= 0 ? "text-destructive" : "text-brand"
                )}
              >
                {stockNotice}
              </span>
            )}
          </div>
          {flashDisplay?.flashNote && (
            <p
              className={cn(
                "text-xs leading-4 text-muted-foreground tabular-nums",
                isLuxury && "text-center",
                flashDisplay.flashNote.kind === "variant-label" && "truncate"
              )}
            >
              {flashDisplay.flashNote.kind === "flash-variant-price" ? (
                <span className="inline-flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                  <span className="font-medium text-badge-warning-ink">
                    Flash {formatVnd(flashDisplay.flashNote.flashPriceVnd ?? 0)}
                  </span>
                  {flashDisplay.flashNote.compareAtVnd ? (
                    <span className="line-through">
                      {formatVnd(flashDisplay.flashNote.compareAtVnd)}
                    </span>
                  ) : null}
                  {flashDisplay.flashNote.label ? (
                    <span>· {flashDisplay.flashNote.label}</span>
                  ) : null}
                </span>
              ) : (
                `Flash Sale: ${flashDisplay.flashNote.label}`
              )}
            </p>
          )}
        </div>

        {/* Keep product title link as the LAST a[href^="/products/"] inside article (buyer-flow E2E invariant). */}
        {previewMode ? (
          <h3 className={titleClass}>{product.name}</h3>
        ) : (
          <Link href={href} className={titleClass}>
            {product.name}
          </Link>
        )}
      </div>
    </article>
  );
}
