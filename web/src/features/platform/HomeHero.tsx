import React from "react";
import Link from "next/link";
import { ArrowUpRight, Lock, ShoppingBag } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { DirectoryResult } from "./directory.server";
import type { DirectorySite } from "./directoryModel";
import {
  HOME_DARK_FOCUS,
  HOME_HERO_H1,
  HOME_PILL_OUTLINE_DARK,
  HOME_PILL_PRIMARY_DARK,
  PLATFORM_CONTAINER,
} from "./platformStyles";
import { SHOWCASE_TEMPLATES } from "./showcaseTemplates";
import { StorefrontStageMini } from "./StorefrontStageMini";

export interface HomeHeroProps {
  directory: DirectoryResult;
  rootDomain: string;
}

function pickHeroPreviewSites(directory: DirectoryResult): {
  primarySite: DirectorySite | null;
  secondarySite: DirectorySite | null;
  brandStripSites: DirectorySite[];
} {
  if (!directory.ok || directory.sites.length === 0) {
    return { primarySite: null, secondarySite: null, brandStripSites: [] };
  }

  const sites = directory.sites;
  const sitesWithCover = sites.filter((site) => Boolean(site.coverUrl));
  const primarySite = sitesWithCover[0] ?? sites[0] ?? null;

  const secondarySite =
    sitesWithCover.find(
      (site) => site.siteId !== primarySite?.siteId && site.coverUrl !== primarySite?.coverUrl
    ) ??
    sitesWithCover.find((site) => site.siteId !== primarySite?.siteId) ??
    null;

  return {
    primarySite,
    secondarySite,
    brandStripSites: sites.slice(0, 8),
  };
}

function HeroBrowserBar({ address }: { address: React.ReactNode }) {
  return (
    <div
      className="flex items-center gap-3 border-b border-background/10 px-4 py-3"
      aria-hidden="true"
    >
      <div className="inline-flex shrink-0 items-center gap-1.5">
        <span className="size-2.5 rounded-full bg-background/25" />
        <span className="size-2.5 rounded-full bg-background/25" />
        <span className="size-2.5 rounded-full bg-background/25" />
      </div>
      <div className="flex min-w-0 flex-1 items-center gap-2 rounded-full bg-background/10 px-3 py-1 text-xs text-background/80">
        <Lock className="size-3 shrink-0 text-background/70" />
        <span className="truncate">{address}</span>
      </div>
    </div>
  );
}

export function HomeHero({ directory, rootDomain }: HomeHeroProps) {
  const { primarySite, secondarySite, brandStripSites } = pickHeroPreviewSites(directory);
  const hasPrimaryCover = Boolean(primarySite && primarySite.coverUrl);
  const hasSecondaryPhone = Boolean(secondarySite && secondarySite.coverUrl);

  return (
    <section className="bg-foreground text-background" aria-labelledby="platform-hero-heading">
      <div className={`${PLATFORM_CONTAINER} pt-14 pb-12 md:pt-20 md:pb-16 lg:pt-24 lg:pb-16`}>
        <div className="grid grid-cols-1 items-center gap-12 lg:grid-cols-12 lg:gap-12">
          {/* Left column: Headline, lead, CTAs */}
          <div className="flex flex-col items-start gap-6 lg:col-span-6">
            <h1 id="platform-hero-heading" className={HOME_HERO_H1}>
              Cửa hàng mang tên bạn
            </h1>

            <p className="max-w-lg text-base leading-relaxed text-background/75 md:text-lg">
              Khởi tạo website cửa hàng mang tên thương hiệu. Giao diện tùy biến, tích hợp COD và
              VietQR.
            </p>

            <div className="flex w-full flex-col gap-3 pt-2 sm:w-auto sm:flex-row sm:items-center">
              <Button size="lg" className={HOME_PILL_PRIMARY_DARK} asChild>
                <Link href="/register?role=seller">Mở cửa hàng</Link>
              </Button>
              <Button variant="outline" size="lg" className={HOME_PILL_OUTLINE_DARK} asChild>
                <a href="#shop-directory">Xem các cửa hàng</a>
              </Button>
            </div>
          </div>

          {/* Right column: Live storefront preview in browser + overlapping phone */}
          <div className="min-w-0 lg:col-span-6">
            <div className={hasSecondaryPhone ? "relative sm:pr-6 sm:pb-8" : "relative"}>
              {hasPrimaryCover && primarySite ? (
                <a
                  href={primarySite.origin}
                  aria-label={`Mở website cửa hàng ${primarySite.name}`}
                  className={`group block overflow-hidden rounded-2xl border border-background/15 bg-topbar shadow-overlay transition-colors hover:border-background/35 ${HOME_DARK_FOCUS}`}
                >
                  <HeroBrowserBar address={primarySite.host} />

                  <div className="bg-card text-foreground">
                    <div
                      className="flex items-center justify-between gap-3 border-b border-border bg-card px-4 py-2.5"
                      aria-hidden="true"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        {primarySite.logoUrl ? (
                          <span className="size-6 shrink-0 overflow-hidden rounded-md border border-border bg-muted">
                            <img
                              src={primarySite.logoUrl}
                              alt=""
                              width={24}
                              height={24}
                              loading="eager"
                              className="size-full object-cover"
                            />
                          </span>
                        ) : null}
                        <span className="truncate text-xs font-semibold text-foreground">
                          {primarySite.name}
                        </span>
                      </div>
                      <div className="inline-flex shrink-0 items-center gap-3 text-xs text-muted-foreground">
                        <span className="hidden sm:inline">Sản phẩm</span>
                        <span className="hidden sm:inline">Bộ sưu tập</span>
                        <ShoppingBag className="size-3.5" />
                      </div>
                    </div>

                    <div className="relative aspect-[4/3] w-full overflow-hidden bg-muted">
                      <img
                        src={primarySite.coverUrl}
                        alt={`Ảnh bìa website cửa hàng ${primarySite.name}`}
                        width={960}
                        height={720}
                        loading="eager"
                        className="size-full object-cover object-top transition-transform duration-300 group-hover:scale-105"
                      />
                    </div>

                    <div
                      className="flex items-center justify-between gap-3 border-t border-border bg-card px-4 py-2.5 text-xs"
                      aria-hidden="true"
                    >
                      <span className="truncate text-muted-foreground">
                        {primarySite.tagline || primarySite.host}
                      </span>
                      <span className="inline-flex shrink-0 items-center gap-1 font-medium text-brand">
                        <span>Xem website</span>
                        <ArrowUpRight className="size-3.5" />
                      </span>
                    </div>
                  </div>
                </a>
              ) : (
                <div
                  className="overflow-hidden rounded-2xl border border-background/15 bg-topbar shadow-overlay"
                  role="img"
                  aria-label="Minh họa website cửa hàng độc lập trên NexusMart"
                >
                  <HeroBrowserBar
                    address={
                      primarySite ? (
                        primarySite.host
                      ) : (
                        <>
                          <span>ten-cua-hang</span>
                          <span>.{rootDomain}</span>
                        </>
                      )
                    }
                  />
                  <div className="aspect-[4/3] w-full bg-background p-3" aria-hidden="true">
                    <StorefrontStageMini
                      template={SHOWCASE_TEMPLATES[2]}
                      variant="desktop"
                      brandName={primarySite?.name || undefined}
                      headline={primarySite?.tagline || undefined}
                      decorative
                    />
                  </div>
                </div>
              )}

              {hasSecondaryPhone && secondarySite ? (
                <a
                  href={secondarySite.origin}
                  aria-label={`Mở website cửa hàng ${secondarySite.name}`}
                  className={`group absolute right-0 bottom-0 hidden w-44 overflow-hidden rounded-2xl border border-background/20 bg-topbar p-1.5 shadow-overlay transition-colors hover:border-background/40 sm:block md:w-48 ${HOME_DARK_FOCUS}`}
                >
                  <div className="overflow-hidden rounded-xl bg-card text-foreground">
                    <div
                      className="flex items-center gap-2 border-b border-border bg-card px-2.5 py-2"
                      aria-hidden="true"
                    >
                      {secondarySite.logoUrl ? (
                        <span className="size-5 shrink-0 overflow-hidden rounded-md border border-border bg-muted">
                          <img
                            src={secondarySite.logoUrl}
                            alt=""
                            width={20}
                            height={20}
                            loading="eager"
                            className="size-full object-cover"
                          />
                        </span>
                      ) : null}
                      <span className="truncate text-xs font-semibold text-foreground">
                        {secondarySite.name}
                      </span>
                    </div>
                    <div className="relative aspect-[4/5] w-full overflow-hidden bg-muted">
                      <img
                        src={secondarySite.coverUrl}
                        alt={`Giao diện di động cửa hàng ${secondarySite.name}`}
                        width={320}
                        height={400}
                        loading="eager"
                        className="size-full object-cover object-top transition-transform duration-300 group-hover:scale-105"
                      />
                    </div>
                    <div
                      className="border-t border-border bg-card px-2.5 py-1.5"
                      aria-hidden="true"
                    >
                      <span className="block truncate text-xs text-muted-foreground">
                        {secondarySite.host}
                      </span>
                    </div>
                  </div>
                </a>
              ) : null}
            </div>
          </div>
        </div>

        {/* Bottom brand strip: up to 8 real stores currently selling */}
        {brandStripSites.length > 0 ? (
          <div className="mt-14 border-t border-background/15 pt-8 md:mt-20">
            <p className="text-xs font-medium text-background/70">Đang bán trên NexusMart</p>
            <ul className="mt-4 grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-4 lg:flex lg:flex-wrap lg:items-center lg:gap-x-8 lg:gap-y-3">
              {brandStripSites.map((site) => (
                <li key={site.siteId} className="min-w-0">
                  <a
                    href={site.origin}
                    className={`group inline-flex min-h-10 max-w-full items-center gap-2.5 rounded-md text-sm text-background/70 transition-colors hover:text-background ${HOME_DARK_FOCUS}`}
                  >
                    <span className="size-7 shrink-0 overflow-hidden rounded-full border border-background/20 bg-background/10">
                      {site.logoUrl ? (
                        <img
                          src={site.logoUrl}
                          alt=""
                          width={28}
                          height={28}
                          loading="lazy"
                          className="size-full object-cover"
                          aria-hidden="true"
                        />
                      ) : (
                        <span
                          className="flex size-full items-center justify-center text-xs font-medium text-background"
                          aria-hidden="true"
                        >
                          {site.name.slice(0, 1).toUpperCase()}
                        </span>
                      )}
                    </span>
                    <span className="truncate">{site.name}</span>
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </section>
  );
}
