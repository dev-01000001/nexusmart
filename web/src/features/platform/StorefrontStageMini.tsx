import React from "react";
import Image from "next/image";
import { Menu, ShoppingBag } from "lucide-react";
import { formatVnd } from "@/lib/format";
import {
  buildShowcaseStageVars,
  SHOWCASE_TEMPLATES,
  type ShowcaseTemplateSpec,
} from "./showcaseTemplates";

export interface StorefrontStageMiniProps {
  template?: ShowcaseTemplateSpec;
  variant?: "desktop" | "mobile" | "studio" | "site-fallback";
  brandName?: string;
  headline?: string;
  imageSrc?: string;
  logoUrl?: string;
  selectedLabel?: string;
  ariaLabel?: string;
  decorative?: boolean;
}

const STAGE_BASE =
  "relative flex h-full w-full select-none flex-col overflow-hidden rounded-xl border border-border bg-background text-foreground";

const DESKTOP_NAV_CLS =
  "flex flex-none items-center justify-between gap-3 border-b border-border bg-card px-4 py-2.5";

const NAV_BRAND_CLS = "truncate text-xs font-semibold tracking-tight text-foreground";

const NAV_LINKS_CLS =
  "inline-flex flex-none items-center gap-3 whitespace-nowrap text-xs text-muted-foreground";

const HERO_CTA_CLS =
  "inline-flex items-center justify-center whitespace-nowrap rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground";

const SIZE_CHIP_BASE =
  "inline-flex size-6 flex-none items-center justify-center rounded-md text-xs text-foreground";

const STRIP_TILE_CLS =
  "inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-border bg-muted px-2.5 py-1 text-xs text-foreground";

export function StorefrontStageMini({
  template = SHOWCASE_TEMPLATES[0],
  variant = "desktop",
  brandName,
  headline,
  imageSrc,
  logoUrl,
  selectedLabel,
  ariaLabel,
  decorative = false,
}: StorefrontStageMiniProps) {
  const title = brandName || template.defaultBrand;
  const heroCopy = headline || template.headline;
  const photo = imageSrc || template.primaryImg;
  const stageStyle = buildShowcaseStageVars(template);

  const wrapperA11y = decorative
    ? { "aria-hidden": true as const }
    : {
        role: "img" as const,
        "aria-label": ariaLabel || `Minh họa cửa hàng theo mẫu giao diện ${template.label}`,
      };

  if (variant === "mobile") {
    return (
      <div className={STAGE_BASE} style={stageStyle} {...wrapperA11y}>
        <div
          className="flex flex-none items-center justify-between border-b border-border bg-card p-3 text-foreground"
          aria-hidden="true"
        >
          <Menu className="size-4" aria-hidden="true" />
          <span className="truncate text-xs font-semibold tracking-tight">{title}</span>
          <ShoppingBag className="size-4" aria-hidden="true" />
        </div>

        <div className="relative min-h-0 w-full flex-1 overflow-hidden bg-muted" aria-hidden="true">
          <Image
            src={photo}
            alt=""
            fill
            sizes="(max-width: 900px) 78vw, 240px"
            className="object-cover object-top"
          />
        </div>

        <div
          className="flex flex-none flex-col gap-2 border-t border-border bg-card p-3"
          aria-hidden="true"
        >
          <div className="flex flex-col gap-0.5">
            <span className="truncate text-xs font-medium text-foreground">
              {template.sampleProduct}
            </span>
            <span className="text-xs font-semibold text-brand tabular-nums" data-demo-price="">
              {formatVnd(template.samplePriceVnd)}
            </span>
          </div>
          <div className="flex items-center gap-1">
            <span className={`${SIZE_CHIP_BASE} border border-border`}>S</span>
            <span className={`${SIZE_CHIP_BASE} border border-brand bg-muted font-semibold`}>
              M
            </span>
            <span className={`${SIZE_CHIP_BASE} border border-border`}>L</span>
            <span className="ml-auto inline-flex h-6 items-center justify-center rounded-md bg-primary px-2 text-xs font-medium whitespace-nowrap text-primary-foreground">
              Thêm vào giỏ
            </span>
          </div>
        </div>
      </div>
    );
  }

  if (variant === "site-fallback") {
    return (
      <div className={`${STAGE_BASE} justify-between`} style={stageStyle} {...wrapperA11y}>
        <div className={DESKTOP_NAV_CLS} aria-hidden="true">
          <span className={NAV_BRAND_CLS}>{title}</span>
          <div className={NAV_LINKS_CLS}>
            <span>Sản phẩm</span>
            <span>Bộ sưu tập</span>
            <ShoppingBag className="size-4" aria-hidden="true" />
          </div>
        </div>
        <div
          className="flex flex-1 flex-col items-start justify-end gap-3 bg-background px-5 py-6"
          aria-hidden="true"
        >
          {logoUrl ? (
            <span className="size-12 overflow-hidden rounded-md border border-border bg-card">
              <img
                src={logoUrl}
                alt=""
                width={48}
                height={48}
                loading="lazy"
                className="size-full object-cover"
              />
            </span>
          ) : null}
          <span className="text-xl font-semibold tracking-tight text-foreground">{title}</span>
          {heroCopy ? (
            <span className="max-w-xs text-sm text-muted-foreground">{heroCopy}</span>
          ) : null}
          <span className={HERO_CTA_CLS}>Xem cửa hàng</span>
        </div>
      </div>
    );
  }

  const isStudio = variant === "studio";

  return (
    <div className={STAGE_BASE} style={stageStyle} {...wrapperA11y}>
      <div className={DESKTOP_NAV_CLS} aria-hidden="true">
        <span className={NAV_BRAND_CLS}>{title}</span>
        <div className={NAV_LINKS_CLS}>
          <span>Hàng mới</span>
          <span>Bộ sưu tập</span>
          {!isStudio ? <span>Giới thiệu</span> : null}
          <ShoppingBag className="size-4" aria-hidden="true" />
        </div>
      </div>

      <div
        className={`relative flex min-h-0 flex-1 items-end overflow-hidden p-4 ${
          selectedLabel ? "m-2 rounded-xl ring-2 ring-brand" : "w-full"
        }`}
        aria-hidden="true"
      >
        <Image
          src={photo}
          alt=""
          fill
          sizes={isStudio ? "(max-width: 900px) 85vw, 560px" : "(max-width: 900px) 85vw, 520px"}
          className="object-cover object-top"
        />

        {selectedLabel ? (
          <span className="absolute top-3 left-3 z-10 inline-flex items-center rounded-md bg-brand px-2.5 py-1 text-xs font-medium text-brand-foreground">
            {selectedLabel}
          </span>
        ) : null}

        <div className="relative z-10 flex max-w-xs flex-col items-start gap-2 rounded-xl border border-border bg-card/95 p-3 shadow-card">
          <span className="text-sm font-semibold tracking-tight text-foreground">{heroCopy}</span>
          <span className={HERO_CTA_CLS}>Xem bộ sưu tập</span>
        </div>
      </div>

      <div
        className="flex flex-none items-center gap-2 overflow-hidden border-t border-border bg-card px-3 py-2.5"
        aria-hidden="true"
      >
        {template.chips.map((chip) => (
          <span key={chip} className={STRIP_TILE_CLS}>
            <span className="size-1.5 flex-none rounded-full bg-brand" />
            <span className="truncate">{chip}</span>
          </span>
        ))}
        <span className={STRIP_TILE_CLS}>
          <span className="truncate">{template.sampleProduct}</span>
          <span className="font-semibold text-brand tabular-nums" data-demo-price="">
            {formatVnd(template.samplePriceVnd)}
          </span>
        </span>
      </div>
    </div>
  );
}
