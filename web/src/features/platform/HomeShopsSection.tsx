"use client";

import React, { useState } from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { DirectoryResult } from "./directory.server";
import { filterHomeDirectorySites } from "./directoryModel";
import { resolveActiveSiteIndex } from "./homeModel";
import {
  HOME_DARK_FOCUS,
  HOME_PILL_OUTLINE_DARK,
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
  const featuredSites = directory.ok ? filterHomeDirectorySites(directory.sites, 8) : [];
  const [activeSiteId, setActiveSiteId] = useState<string>(featuredSites[0]?.siteId ?? "");

  const activeIdx = resolveActiveSiteIndex(featuredSites, activeSiteId);
  const activeSite = activeIdx >= 0 ? featuredSites[activeIdx] : null;

  return (
    <section
      id="shop-directory"
      className="scroll-mt-16 border-t border-background/10 bg-foreground py-20 text-background md:py-28"
      aria-labelledby="platform-directory-heading"
    >
      <span id="danh-ba-gian-hang" aria-hidden="true" className="sr-only" />

      <div className={`${PLATFORM_CONTAINER} flex flex-col gap-10 md:gap-14`}>
        <div className="flex max-w-2xl flex-col gap-3" data-reveal="">
          <h2 id="platform-directory-heading" className={`${HOME_SECTION_H2} text-background`}>
            Cửa hàng đang bán trên NexusMart
          </h2>
          <p className="text-base leading-relaxed text-background/70">
            Mỗi cửa hàng sở hữu tên miền, giao diện, giỏ hàng và tập khách hàng tách bạch.
          </p>
        </div>

        {!directory.ok ? (
          <DirectoryErrorState tone="dark" />
        ) : featuredSites.length === 0 ? (
          <div
            data-home-cta-guard=""
            className="flex flex-wrap items-center justify-between gap-6 rounded-2xl border border-background/15 bg-background/5 p-6 md:p-8"
          >
            <p className="max-w-lg text-sm leading-relaxed text-background/80 md:text-base">
              Chưa có cửa hàng nào xuất bản. Cửa hàng đầu tiên có thể là của bạn.
            </p>
            <Button size="lg" className={HOME_PILL_PRIMARY_DARK} asChild>
              <Link href="/register?role=seller">Mở cửa hàng</Link>
            </Button>
          </div>
        ) : (
          <>
            {/* Desktop editorial list + sticky cover crossfade */}
            <div
              className="hidden lg:grid lg:grid-cols-12 lg:items-start lg:gap-12"
              data-total={featuredSites.length}
            >
              <ul className="flex min-w-0 flex-col divide-y divide-background/10 border-y border-background/10 lg:col-span-7">
                {featuredSites.map((site, idx) => {
                  const isActive = idx === activeIdx;
                  return (
                    <li key={site.siteId} className="min-w-0">
                      <a
                        href={site.origin}
                        onMouseEnter={() => setActiveSiteId(site.siteId)}
                        onFocus={() => setActiveSiteId(site.siteId)}
                        className={`group flex min-h-16 items-center justify-between gap-4 rounded-md py-5 transition-colors ${HOME_DARK_FOCUS} ${
                          isActive
                            ? "text-background"
                            : "text-background/50 hover:text-background focus-visible:text-background"
                        }`}
                      >
                        <span
                          className={`truncate text-3xl leading-tight font-light tracking-tight xl:text-5xl ${
                            isActive ? "underline decoration-background/50 underline-offset-8" : ""
                          }`}
                        >
                          {site.name}
                        </span>
                        <ArrowUpRight
                          className={`size-6 shrink-0 transition-transform duration-200 motion-reduce:transition-none ${
                            isActive
                              ? "translate-x-0.5 -translate-y-0.5 opacity-100"
                              : "opacity-40 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:opacity-100"
                          }`}
                          aria-hidden="true"
                        />
                      </a>
                    </li>
                  );
                })}
              </ul>

              {activeSite ? (
                <div className="lg:sticky lg:top-24 lg:col-span-5">
                  <div className="overflow-hidden rounded-2xl border border-background/15 bg-topbar">
                    <div className="relative aspect-[4/5] w-full overflow-hidden bg-topbar">
                      {featuredSites.map((site, idx) => {
                        const isActive = idx === activeIdx;
                        const fallbackTpl = SHOWCASE_TEMPLATES[idx % SHOWCASE_TEMPLATES.length];
                        return (
                          <div
                            key={site.siteId}
                            aria-hidden={!isActive || undefined}
                            className={`absolute inset-0 transition-opacity duration-500 motion-reduce:transition-none ${
                              isActive ? "z-10 opacity-100" : "pointer-events-none z-0 opacity-0"
                            }`}
                          >
                            {site.coverUrl ? (
                              <img
                                src={site.coverUrl}
                                alt={isActive ? `Ảnh bìa cửa hàng ${site.name}` : ""}
                                width={960}
                                height={1200}
                                loading="lazy"
                                className="size-full object-cover object-top"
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
                        );
                      })}
                    </div>

                    <div className="flex flex-col gap-3 border-t border-background/15 bg-foreground p-6">
                      <div className="flex min-w-0 items-center gap-3">
                        {activeSite.logoUrl ? (
                          <span className="size-10 shrink-0 overflow-hidden rounded-full border border-background/20 bg-background/10">
                            <img
                              src={activeSite.logoUrl}
                              alt=""
                              width={40}
                              height={40}
                              loading="lazy"
                              className="size-full object-cover"
                              aria-hidden="true"
                            />
                          </span>
                        ) : (
                          <span
                            className="flex size-10 shrink-0 items-center justify-center rounded-full border border-background/20 bg-background/10 text-sm font-medium text-background"
                            aria-hidden="true"
                          >
                            {activeSite.name.slice(0, 1).toUpperCase()}
                          </span>
                        )}
                        <div className="flex min-w-0 flex-col gap-0.5">
                          <p className="truncate text-base font-medium text-background">
                            {activeSite.name}
                          </p>
                          <p className="truncate text-xs text-background/70">{activeSite.host}</p>
                        </div>
                      </div>

                      {activeSite.tagline ? (
                        <p className="line-clamp-2 text-sm leading-relaxed text-background/80">
                          {activeSite.tagline}
                        </p>
                      ) : null}
                    </div>
                  </div>
                </div>
              ) : null}
            </div>

            {/* Mobile/tablet horizontal scroll-snap cards (no hover dependency) */}
            <div className="-mx-4 flex snap-x snap-mandatory gap-4 overflow-x-auto px-4 pb-2 md:-mx-6 md:px-6 lg:hidden">
              {featuredSites.map((site, idx) => {
                const fallbackTpl = SHOWCASE_TEMPLATES[idx % SHOWCASE_TEMPLATES.length];
                return (
                  <a
                    key={site.siteId}
                    href={site.origin}
                    className={`group flex w-72 shrink-0 snap-start flex-col overflow-hidden rounded-2xl border border-background/15 bg-background/5 transition-colors hover:border-background/35 sm:w-80 ${HOME_DARK_FOCUS}`}
                  >
                    <div className="relative aspect-[4/3] w-full overflow-hidden bg-topbar">
                      {site.coverUrl ? (
                        <img
                          src={site.coverUrl}
                          alt={`Ảnh bìa cửa hàng ${site.name}`}
                          width={960}
                          height={720}
                          loading="lazy"
                          className="size-full object-cover object-top"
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

                    <div className="flex flex-1 flex-col gap-2.5 p-5">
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

                      {site.tagline ? (
                        <p className="line-clamp-2 text-sm leading-relaxed text-background/75">
                          {site.tagline}
                        </p>
                      ) : null}
                    </div>
                  </a>
                );
              })}
            </div>
          </>
        )}

        <div className="flex items-center justify-start pt-2">
          <Button variant="outline" size="lg" className={HOME_PILL_OUTLINE_DARK} asChild>
            <Link href="/shops">
              <span>Xem tất cả cửa hàng</span>
              <ArrowUpRight className="size-4" aria-hidden="true" />
            </Link>
          </Button>
        </div>
      </div>
    </section>
  );
}
