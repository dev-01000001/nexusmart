import React from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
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
}

export function SiteDirectoryCard({
  site,
  fallbackIndex,
  className,
  mediaClassName = SITE_CARD_MEDIA_CLS,
  imageLoading = "lazy",
}: SiteDirectoryCardProps) {
  const fallbackTpl = SHOWCASE_TEMPLATES[fallbackIndex % SHOWCASE_TEMPLATES.length];

  return (
    <a href={site.origin} className={cn("group block min-w-0", className)}>
      <Card className="h-full gap-0 overflow-hidden border border-border py-0 transition-colors hover:border-brand/50">
        <div className={mediaClassName}>
          {site.coverUrl ? (
            <img
              src={site.coverUrl}
              alt={`Ảnh bìa cửa hàng ${site.name}`}
              width={960}
              height={720}
              loading={imageLoading}
              className="size-full object-cover object-top transition-transform duration-300 group-hover:scale-105 group-focus-visible:scale-105"
            />
          ) : (
            <StorefrontStageMini
              template={fallbackTpl}
              variant="site-fallback"
              brandName={site.name}
              headline={site.tagline || undefined}
              logoUrl={site.logoUrl || undefined}
              decorative
            />
          )}
        </div>

        <div className="flex min-w-0 flex-col gap-1 p-4">
          <div className="flex items-center justify-between gap-3">
            <div className="inline-flex min-w-0 items-center gap-2.5">
              {site.logoUrl && (
                <span className="size-7 shrink-0 overflow-hidden rounded-md border border-border bg-muted">
                  <img
                    src={site.logoUrl}
                    alt=""
                    width={28}
                    height={28}
                    loading={imageLoading}
                    className="size-full object-cover"
                    aria-hidden="true"
                  />
                </span>
              )}
              <h3 className="truncate text-sm font-semibold text-foreground">{site.name}</h3>
            </div>
            <ArrowUpRight
              className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-brand"
              aria-hidden="true"
            />
          </div>
          <p className="truncate text-xs text-muted-foreground">{site.host}</p>
        </div>
      </Card>
    </a>
  );
}

export interface SiteDirectoryGridProps {
  sites: readonly DirectorySite[];
  imageLoading?: "lazy" | "eager";
}

export function SiteDirectoryGrid({ sites, imageLoading = "eager" }: SiteDirectoryGridProps) {
  return (
    <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3" data-total={sites.length}>
      {sites.map((site, idx) => (
        <SiteDirectoryCard
          key={site.siteId}
          site={site}
          fallbackIndex={idx}
          mediaClassName={SITE_GRID_MEDIA_CLS}
          imageLoading={imageLoading}
        />
      ))}
    </div>
  );
}

export function TemplateShowcaseMosaic() {
  return (
    <div
      className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3"
      data-total="3"
      data-reveal="rows"
    >
      {MOSAIC_TEMPLATES.map(({ template, variant }) => (
        <Card key={template.key} className="gap-0 overflow-hidden border border-border py-0">
          <div className={SITE_CARD_MEDIA_CLS}>
            <StorefrontStageMini
              template={template}
              variant={variant}
              ariaLabel={`Minh họa cửa hàng theo mẫu giao diện ${template.label}`}
            />
          </div>

          <div className="px-4 py-3">
            <p className="text-xs text-muted-foreground">Mẫu giao diện · {template.label}</p>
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
        <Button variant="outline" size="sm" asChild>
          <Link href={pageHref(page - 1)}>Trang trước</Link>
        </Button>
      ) : (
        <Button type="button" variant="outline" size="sm" disabled>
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
              className="inline-flex h-8 min-w-8 items-center justify-center rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground tabular-nums"
              aria-current="page"
            >
              {item}
            </span>
          ) : (
            <Button key={item} variant="outline" size="sm" className="tabular-nums" asChild>
              <Link href={pageHref(item)}>{item}</Link>
            </Button>
          )
        )}
      </div>

      {page < totalPages ? (
        <Button variant="outline" size="sm" asChild>
          <Link href={pageHref(page + 1)}>Trang sau</Link>
        </Button>
      ) : (
        <Button type="button" variant="outline" size="sm" disabled>
          Trang sau
        </Button>
      )}
    </nav>
  );
}
