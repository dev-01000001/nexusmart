import React from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { DirectoryResult } from "./directory.server";
import { filterHomeDirectorySites } from "./directoryModel";
import {
  HOME_DARK_FOCUS,
  HOME_PILL_PRIMARY_DARK,
  HOME_SECTION_H2,
  PLATFORM_CONTAINER,
} from "./platformStyles";
import { SHOWCASE_TEMPLATES } from "./showcaseTemplates";
import { DirectoryErrorState } from "./SiteDirectoryDoors";
import { StorefrontStageMini } from "./StorefrontStageMini";

export interface HomeShopsSectionProps {
  directory: DirectoryResult;
}

export function HomeShopsSection({ directory }: HomeShopsSectionProps) {
  const featuredSites = directory.ok ? filterHomeDirectorySites(directory.sites, 6) : [];

  return (
    <section
      id="shop-directory"
      className="scroll-mt-20 bg-foreground py-20 text-background md:py-28"
      aria-labelledby="platform-directory-heading"
    >
      <span id="danh-ba-gian-hang" aria-hidden="true" className="sr-only" />

      <div className={`${PLATFORM_CONTAINER} flex flex-col gap-10 md:gap-12`}>
        <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4" data-reveal="">
          <div className="flex max-w-2xl flex-col gap-3">
            <h2 id="platform-directory-heading" className={`${HOME_SECTION_H2} text-background`}>
              Cửa hàng đang bán trên NexusMart
            </h2>
            <p className="text-base leading-relaxed text-background/70">
              Mỗi cửa hàng sở hữu tên miền, giao diện, giỏ hàng và tập khách hàng tách bạch.
            </p>
          </div>

          <Link
            href="/shops"
            className={`inline-flex min-h-10 items-center gap-1.5 rounded-md text-sm font-medium text-background underline-offset-4 transition-opacity hover:underline hover:opacity-90 ${HOME_DARK_FOCUS}`}
          >
            <span>Xem tất cả cửa hàng</span>
            <ArrowUpRight className="size-4" aria-hidden="true" />
          </Link>
        </div>

        {!directory.ok ? (
          <DirectoryErrorState tone="dark" />
        ) : featuredSites.length === 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-6 rounded-2xl border border-background/15 bg-background/5 p-6 md:p-8">
            <p className="max-w-lg text-sm leading-relaxed text-background/80 md:text-base">
              Chưa có cửa hàng nào xuất bản. Cửa hàng đầu tiên có thể là của bạn.
            </p>
            <Button size="lg" className={HOME_PILL_PRIMARY_DARK} asChild>
              <Link href="/register?role=seller">Mở cửa hàng</Link>
            </Button>
          </div>
        ) : (
          <div
            className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3"
            data-total={featuredSites.length}
            data-reveal="rows"
          >
            {featuredSites.map((site, idx) => {
              const fallbackTpl = SHOWCASE_TEMPLATES[idx % SHOWCASE_TEMPLATES.length];
              return (
                <a
                  key={site.siteId}
                  href={site.origin}
                  className={`group min-w-0 flex-col overflow-hidden rounded-2xl border border-background/15 bg-background/5 transition-colors hover:border-background/35 hover:bg-background/10 ${HOME_DARK_FOCUS} ${idx >= 3 ? "hidden sm:flex" : "flex"}`}
                >
                  <div className="relative aspect-[4/3] w-full overflow-hidden bg-topbar">
                    {site.coverUrl ? (
                      <img
                        src={site.coverUrl}
                        alt={`Ảnh bìa cửa hàng ${site.name}`}
                        width={960}
                        height={720}
                        loading="lazy"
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

                  <div className="flex min-w-0 items-center justify-between gap-3 p-5">
                    <div className="flex min-w-0 items-center gap-3">
                      {site.logoUrl ? (
                        <span className="size-9 shrink-0 overflow-hidden rounded-full border border-background/20 bg-background/10">
                          <img
                            src={site.logoUrl}
                            alt=""
                            width={36}
                            height={36}
                            loading="lazy"
                            className="size-full object-cover"
                            aria-hidden="true"
                          />
                        </span>
                      ) : null}
                      <div className="flex min-w-0 flex-col gap-0.5">
                        <h3 className="truncate text-base font-medium text-background">
                          {site.name}
                        </h3>
                        <p className="truncate text-xs text-background/70">{site.host}</p>
                      </div>
                    </div>

                    <ArrowUpRight
                      className="size-4 shrink-0 text-background/60 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-background"
                      aria-hidden="true"
                    />
                  </div>
                </a>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
