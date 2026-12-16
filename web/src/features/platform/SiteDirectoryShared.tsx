import React from "react";
import Link from "next/link";
import { ArrowRight, Globe } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { buildPageList, type DirectorySite } from "./directoryModel";
import { SHOWCASE_TEMPLATES } from "./showcaseTemplates";
import { DirectoryErrorState } from "./SiteDirectoryDoors";
import { StorefrontStageMini } from "./StorefrontStageMini";

export const SITE_CARD_MEDIA_CLS =
  "relative aspect-[4/3] w-full overflow-hidden border-b border-border bg-muted";

export const SITE_GRID_MEDIA_CLS = SITE_CARD_MEDIA_CLS;

const MOSAIC_TEMPLATES = [
  { template: SHOWCASE_TEMPLATES[0], variant: "desktop" as const },
  { template: SHOWCASE_TEMPLATES[1], variant: "mobile" as const },
  { template: SHOWCASE_TEMPLATES[2], variant: "desktop" as const },
] as const;

export interface SiteDirectoryCardProps {
  site: DirectorySite;
  fallbackIndex: number;
  className?: string;
  mediaClassName?: string;
  imageLoading?: "lazy" | "eager";
  featured?: boolean;
  headingAs?: "h2" | "h3";
}

export function SiteDirectoryCard({
  site,
  fallbackIndex,
  className,
  mediaClassName = SITE_CARD_MEDIA_CLS,
  imageLoading = "lazy",
  featured = false,
  headingAs = "h2",
}: SiteDirectoryCardProps) {
  const fallbackTpl = SHOWCASE_TEMPLATES[fallbackIndex % SHOWCASE_TEMPLATES.length];
  const HeadingTag = headingAs;

  return (
    <a
      href={site.origin}
      className={cn(
        "group block min-w-0 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
        featured && "lg:col-span-2",
        className
      )}
    >
      <Card
        className={cn(
          "h-full gap-0 overflow-hidden border border-border py-0 transition-[transform,box-shadow,border-color] duration-200 group-hover:-translate-y-1 group-hover:border-brand/50 group-hover:shadow-overlay group-focus-visible:border-brand/50 group-focus-visible:shadow-overlay motion-reduce:transition-none motion-reduce:group-hover:translate-y-0",
          featured && "lg:grid lg:grid-cols-12"
        )}
      >
        <div
          className={cn(
            mediaClassName,
            featured &&
              "lg:col-span-7 lg:aspect-auto lg:h-full lg:min-h-72 lg:border-r lg:border-b-0"
          )}
        >
          {site.coverUrl ? (
            <img
              src={site.coverUrl}
              alt={`Ảnh bìa cửa hàng ${site.name}`}
              width={960}
              height={720}
              loading={imageLoading}
              className="size-full object-cover object-top transition-transform duration-300 group-hover:scale-105 group-focus-visible:scale-105 motion-reduce:transition-none motion-reduce:group-hover:scale-100 motion-reduce:group-focus-visible:scale-100"
            />
          ) : (
            <StorefrontStageMini
              template={fallbackTpl}
              variant="site-fallback"
              brandName={site.name}
              headline={site.tagline || undefined}
              decorative
            />
          )}

          <span
            className="absolute bottom-3 left-3 z-10 flex size-11 items-center justify-center overflow-hidden rounded-full border-2 border-card bg-card shadow-overlay"
            aria-hidden="true"
          >
            {site.logoUrl ? (
              <img
                src={site.logoUrl}
                alt=""
                width={44}
                height={44}
                loading={imageLoading}
                className="size-full object-cover"
              />
            ) : (
              <span className="text-sm font-semibold text-foreground">
                {site.name.slice(0, 1).toUpperCase()}
              </span>
            )}
          </span>
        </div>

        <div
          className={cn(
            "flex min-w-0 flex-1 flex-col gap-3 p-5",
            featured && "lg:col-span-5 lg:justify-between lg:p-6"
          )}
        >
          <div className="flex min-w-0 flex-col gap-2">
            <HeadingTag
              className={cn(
                "truncate font-semibold tracking-tight text-foreground transition-colors group-hover:text-brand",
                featured ? "text-lg lg:text-xl" : "text-base"
              )}
            >
              {site.name}
            </HeadingTag>

            {site.tagline ? (
              <p
                className={cn(
                  "text-sm leading-relaxed text-muted-foreground",
                  featured ? "line-clamp-3" : "line-clamp-2"
                )}
              >
                {site.tagline}
              </p>
            ) : null}

            <p className="inline-flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
              <Globe className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="truncate">{site.host}</span>
            </p>
          </div>

          <div className="mt-auto flex items-center justify-between gap-2 border-t border-border pt-3 text-sm font-medium text-brand">
            <span>Ghé cửa hàng</span>
            <ArrowRight
              className="size-4 shrink-0 transition-transform duration-200 group-hover:translate-x-1 group-focus-visible:translate-x-1 motion-reduce:transition-none motion-reduce:group-hover:translate-x-0 motion-reduce:group-focus-visible:translate-x-0"
              aria-hidden="true"
            />
          </div>
        </div>
      </Card>
    </a>
  );
}

export interface SiteDirectoryGridProps {
  sites: readonly DirectorySite[];
  imageLoading?: "lazy" | "eager";
  highlightFirst?: boolean;
}

export function SiteDirectoryGrid({
  sites,
  imageLoading = "eager",
  highlightFirst = false,
}: SiteDirectoryGridProps) {
  const canHighlightFirst = highlightFirst && sites.length >= 2;

  return (
    <div
      className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3"
      data-total={sites.length}
      data-reveal="rows"
    >
      {sites.map((site, idx) => (
        <SiteDirectoryCard
          key={site.siteId}
          site={site}
          fallbackIndex={idx}
          mediaClassName={SITE_GRID_MEDIA_CLS}
          imageLoading={idx < 3 ? imageLoading : "lazy"}
          featured={canHighlightFirst && idx === 0}
        />
      ))}
    </div>
  );
}

export interface TemplateShowcaseMosaicProps {
  reveal?: "rows" | "scale";
}

export function TemplateShowcaseMosaic({ reveal = "rows" }: TemplateShowcaseMosaicProps = {}) {
  return (
    <div
      className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3"
      data-total="3"
      data-reveal={reveal}
    >
      {MOSAIC_TEMPLATES.map(({ template, variant }) => (
        <Card
          key={template.key}
          className="gap-0 overflow-hidden border border-border py-0 transition-[transform,box-shadow,border-color] duration-200 hover:-translate-y-1 hover:border-brand/40 hover:shadow-overlay motion-reduce:transition-none motion-reduce:hover:translate-y-0"
        >
          <div className={SITE_CARD_MEDIA_CLS}>
            <StorefrontStageMini
              template={template}
              variant={variant}
              ariaLabel={`Minh họa cửa hàng theo mẫu giao diện ${template.label}`}
            />
          </div>

          <div className="flex items-center justify-between gap-2 px-4 py-3">
            <p className="text-xs font-medium text-foreground">{template.label}</p>
            <span className="text-xs text-muted-foreground">Mẫu giao diện</span>
          </div>
        </Card>
      ))}
    </div>
  );
}

export function SiteDirectoryErrorBlock() {
  return (
    <div className="flex flex-col gap-6">
      <DirectoryErrorState />
      <TemplateShowcaseMosaic />
    </div>
  );
}

export function SiteDirectoryOutOfRange({ firstPageHref }: { firstPageHref: string }) {
  return (
    <Card className="border border-border">
      <CardContent className="flex flex-wrap items-center justify-between gap-4 py-1">
        <p className="text-sm text-muted-foreground">Trang này không có cửa hàng nào.</p>
        <Button asChild>
          <Link href={firstPageHref}>Về trang đầu</Link>
        </Button>
      </CardContent>
    </Card>
  );
}

export function SiteDirectoryEmpty() {
  return (
    <div className="flex flex-col gap-6">
      <TemplateShowcaseMosaic />
      <Card className="border border-border">
        <CardContent className="flex flex-wrap items-center justify-between gap-4 py-1">
          <p className="text-sm text-muted-foreground">
            Chưa có cửa hàng nào xuất bản. Cửa hàng đầu tiên có thể là của bạn.
          </p>
          <Button asChild>
            <Link href="/register?role=seller">Mở cửa hàng</Link>
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}

export interface SiteDirectoryPaginationProps {
  page: number;
  totalPages: number;
  pageHref: (page: number) => string;
}

export function SiteDirectoryPagination({
  page,
  totalPages,
  pageHref,
}: SiteDirectoryPaginationProps) {
  if (totalPages <= 1) return null;

  return (
    <nav
      className="flex flex-wrap items-center justify-between gap-3 pt-2"
      aria-label="Phân trang danh sách cửa hàng"
    >
      {page > 1 ? (
        <Button variant="outline" size="default" className="min-h-10" asChild>
          <Link href={pageHref(page - 1)}>Trang trước</Link>
        </Button>
      ) : (
        <Button type="button" variant="outline" size="default" className="min-h-10" disabled>
          Trang trước
        </Button>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        {buildPageList(page, totalPages).map((item, idx) =>
          item === null ? (
            <span
              key={`gap-${idx}`}
              className="px-2 text-sm text-muted-foreground"
              aria-hidden="true"
            >
              …
            </span>
          ) : item === page ? (
            <span
              key={item}
              className="inline-flex h-10 min-w-10 items-center justify-center rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground tabular-nums"
              aria-current="page"
            >
              {item}
            </span>
          ) : (
            <Button
              key={item}
              variant="outline"
              size="default"
              className="h-10 min-w-10 px-3 tabular-nums"
              asChild
            >
              <Link href={pageHref(item)}>{item}</Link>
            </Button>
          )
        )}
      </div>

      {page < totalPages ? (
        <Button variant="outline" size="default" className="min-h-10" asChild>
          <Link href={pageHref(page + 1)}>Trang sau</Link>
        </Button>
      ) : (
        <Button type="button" variant="outline" size="default" className="min-h-10" disabled>
          Trang sau
        </Button>
      )}
    </nav>
  );
}
