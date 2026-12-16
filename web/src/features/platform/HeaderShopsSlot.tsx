import React, { cache } from "react";
import { ArrowUpRight, Store } from "lucide-react";
import { directoryContext, loadSiteDirectory } from "./directory.server";
import { pickHeaderShops, type DirectorySite } from "./directoryModel";

const HEADER_SHOPS_LIMIT = 4;

const loadHeaderShops = cache(async (): Promise<DirectorySite[]> => {
  const ctx = await directoryContext();
  const result = await loadSiteDirectory(1, undefined, ctx);
  if (!result.ok) return [];
  return pickHeaderShops(result.sites, HEADER_SHOPS_LIMIT);
});

export interface HeaderShopsSlotProps {
  variant: "desktop" | "mobile";
}

export async function HeaderShopsSlot({ variant }: HeaderShopsSlotProps) {
  const sites = await loadHeaderShops();
  if (sites.length === 0) return null;

  if (variant === "mobile") {
    return (
      <ul className="flex flex-col gap-1">
        {sites.map((site) => {
          const thumbUrl = site.logoUrl || site.coverUrl;
          return (
            <li key={site.siteId}>
              <a
                href={site.origin}
                className="flex min-h-11 items-center gap-3 rounded-md px-2 py-2 text-sm text-foreground transition-colors hover:bg-accent"
              >
                <span className="inline-flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-muted text-xs font-semibold text-muted-foreground">
                  {thumbUrl ? (
                    <img
                      src={thumbUrl}
                      alt=""
                      width={36}
                      height={36}
                      loading="lazy"
                      className="size-full object-cover"
                      aria-hidden="true"
                    />
                  ) : (
                    site.name.slice(0, 1).toUpperCase()
                  )}
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm font-medium text-foreground">{site.name}</span>
                  <span className="truncate text-xs text-muted-foreground">{site.host}</span>
                </span>
                <ArrowUpRight
                  className="size-4 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
              </a>
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <div className="flex flex-col gap-4 border-b border-border pb-6 group-data-[tone=dark]/panel:border-background/15">
      <p className="text-xs font-semibold text-brand group-data-[tone=dark]/panel:text-topbar-foreground">
        Cửa hàng đang hoạt động
      </p>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {sites.map((site) => (
          <a
            key={site.siteId}
            href={site.origin}
            className="group/shop flex min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-card text-foreground transition-colors hover:border-brand/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none group-data-[tone=dark]/panel:border-background/15 group-data-[tone=dark]/panel:bg-background/10 group-data-[tone=dark]/panel:text-background group-data-[tone=dark]/panel:hover:border-background/35 group-data-[tone=dark]/panel:hover:bg-background/15 group-data-[tone=dark]/panel:focus-visible:ring-background group-data-[tone=dark]/panel:focus-visible:ring-offset-2 group-data-[tone=dark]/panel:focus-visible:ring-offset-foreground"
          >
            <div className="relative aspect-[16/10] w-full overflow-hidden border-b border-border bg-muted group-data-[tone=dark]/panel:border-background/15 group-data-[tone=dark]/panel:bg-background/10">
              {site.coverUrl ? (
                <img
                  src={site.coverUrl}
                  alt={`Ảnh bìa cửa hàng ${site.name}`}
                  width={480}
                  height={300}
                  loading="lazy"
                  className="size-full object-cover object-top transition-transform duration-300 group-hover/shop:scale-105 motion-reduce:transition-none"
                />
              ) : (
                <span
                  className="flex size-full items-center justify-center text-muted-foreground group-data-[tone=dark]/panel:text-background/60"
                  aria-hidden="true"
                >
                  <Store className="size-6" />
                </span>
              )}
            </div>

            <div className="flex min-w-0 flex-1 flex-col gap-1.5 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex min-w-0 items-center gap-2">
                  {site.logoUrl ? (
                    <span className="size-6 shrink-0 overflow-hidden rounded-md border border-border bg-muted group-data-[tone=dark]/panel:border-background/20 group-data-[tone=dark]/panel:bg-background/10">
                      <img
                        src={site.logoUrl}
                        alt=""
                        width={24}
                        height={24}
                        loading="lazy"
                        className="size-full object-cover"
                        aria-hidden="true"
                      />
                    </span>
                  ) : null}
                  <span className="truncate text-sm font-semibold">{site.name}</span>
                </div>
                <ArrowUpRight
                  className="size-3.5 shrink-0 text-muted-foreground transition-transform group-hover/shop:translate-x-0.5 group-hover/shop:-translate-y-0.5 group-hover/shop:text-brand group-data-[tone=dark]/panel:text-background/70 group-data-[tone=dark]/panel:group-hover/shop:text-background motion-reduce:transition-none"
                  aria-hidden="true"
                />
              </div>

              <p className="line-clamp-1 text-xs text-muted-foreground group-data-[tone=dark]/panel:text-background/70">
                {site.tagline || site.host}
              </p>
            </div>
          </a>
        ))}
      </div>
    </div>
  );
}

export function HeaderShopsFallback({ variant }: HeaderShopsSlotProps) {
  if (variant === "mobile") {
    return (
      <div className="flex flex-col gap-2 py-1" aria-hidden="true">
        {Array.from({ length: HEADER_SHOPS_LIMIT }).map((_, idx) => (
          <div
            key={idx}
            className="flex h-11 items-center gap-3 rounded-md px-2 motion-reduce:animate-none"
          >
            <div className="size-9 shrink-0 animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
            <div className="flex flex-1 flex-col gap-1.5">
              <div className="h-3.5 w-28 animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
              <div className="h-3 w-36 animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div
      className="flex flex-col gap-4 border-b border-border pb-6 group-data-[tone=dark]/panel:border-background/15"
      aria-hidden="true"
    >
      <div className="h-4 w-36 animate-pulse rounded-md bg-muted group-data-[tone=dark]/panel:bg-background/15 motion-reduce:animate-none" />
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {Array.from({ length: HEADER_SHOPS_LIMIT }).map((_, idx) => (
          <div
            key={idx}
            className="overflow-hidden rounded-xl border border-border bg-card group-data-[tone=dark]/panel:border-background/15 group-data-[tone=dark]/panel:bg-background/10"
          >
            <div className="aspect-[16/10] w-full animate-pulse bg-muted group-data-[tone=dark]/panel:bg-background/10 motion-reduce:animate-none" />
            <div className="flex flex-col gap-2 p-3.5">
              <div className="h-4 w-3/4 animate-pulse rounded-md bg-muted group-data-[tone=dark]/panel:bg-background/15 motion-reduce:animate-none" />
              <div className="h-3 w-full animate-pulse rounded-md bg-muted group-data-[tone=dark]/panel:bg-background/10 motion-reduce:animate-none" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
