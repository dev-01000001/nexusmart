import React from "react";
import Image from "next/image";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import type { DirectoryResult } from "./directory.server";
import { filterHomeDirectorySites } from "./directoryModel";
import { HomeHeroVideo } from "./HomeHeroVideo";
import {
  HOME_DARK_FOCUS,
  HOME_HERO_H1,
  HOME_PILL_OUTLINE_DARK,
  HOME_PILL_PRIMARY_DARK,
  PLATFORM_CONTAINER,
} from "./platformStyles";

export interface HomeHeroProps {
  directory: DirectoryResult;
}

export function HomeHero({ directory }: HomeHeroProps) {
  const brandStripSites = directory.ok ? filterHomeDirectorySites(directory.sites, 8) : [];

  return (
    <>
      <section
        className="relative flex min-h-[calc(100svh-4rem)] flex-col justify-end overflow-hidden bg-foreground text-background"
        aria-labelledby="platform-hero-heading"
      >
        <Image
          src="/atmosphere/jacquard-loom-poster.jpg"
          alt=""
          fill
          priority
          sizes="100vw"
          className="pointer-events-none object-cover object-center"
          aria-hidden="true"
        />

        <HomeHeroVideo />

        <div className={`${PLATFORM_CONTAINER} relative z-10 pt-24 pb-24 md:pt-32 md:pb-24`}>
          <div className="flex max-w-4xl flex-col items-start gap-6">
            <h1 id="platform-hero-heading" className={HOME_HERO_H1}>
              Cửa hàng mang tên bạn
            </h1>

            <p className="max-w-xl text-lg leading-relaxed text-background md:text-xl">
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
        </div>
      </section>

      {brandStripSites.length > 0 ? (
        <section
          className="border-t border-background/15 bg-foreground py-8 text-background md:py-10"
          aria-labelledby="platform-active-brands-heading"
        >
          <div className={PLATFORM_CONTAINER}>
            <p
              id="platform-active-brands-heading"
              className="text-xs font-medium text-background/70"
            >
              Đang bán trên NexusMart
            </p>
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
        </section>
      ) : null}
    </>
  );
}
