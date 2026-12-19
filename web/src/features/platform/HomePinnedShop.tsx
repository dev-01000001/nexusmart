import React from "react";
import Image from "next/image";
import { ArrowUpRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { DirectoryResult } from "./directory.server";
import { findHomePinnedSite } from "./directoryModel";
import { HOME_SECTION_H2, PLATFORM_CONTAINER } from "./platformStyles";

export interface HomePinnedShopProps {
  directory: DirectoryResult;
}

export function HomePinnedShop({ directory }: HomePinnedShopProps) {
  const pinnedSite = directory.ok ? findHomePinnedSite(directory.sites) : null;

  return (
    <section
      className="border-b border-border bg-background py-20 md:py-28"
      aria-labelledby="platform-pinned-shop-heading"
    >
      <div className={`${PLATFORM_CONTAINER} flex flex-col gap-10 md:gap-12`}>
        <div className="flex max-w-2xl flex-col gap-4" data-reveal="">
          <h2 id="platform-pinned-shop-heading" className={`${HOME_SECTION_H2} text-foreground`}>
            Một thương hiệu, một website riêng
          </h2>
          <p className="text-base leading-relaxed text-muted-foreground md:text-lg">
            Cửa hàng bán trên tên miền phụ riêng, giao diện riêng, giỏ hàng và thanh toán tách bạch.
          </p>
        </div>

        <div className="group relative">
          <div
            className="relative aspect-[4/5] w-full overflow-hidden rounded-2xl bg-muted md:aspect-video"
            data-reveal="clip"
          >
            <div className="relative size-full transition-transform duration-700 group-hover:scale-105 motion-reduce:transition-none motion-reduce:group-hover:scale-100">
              <Image
                src="/banners/campaign-running.jpg"
                alt="Hai vận động viên chạy bộ sáng sớm trong trang phục thể thao bán trên website cửa hàng"
                fill
                loading="lazy"
                sizes="(max-width: 768px) calc(100vw - 2rem), (max-width: 1280px) calc(100vw - 3rem), 1216px"
                className="object-cover object-center"
              />
            </div>
          </div>

          <div
            data-home-cta-guard=""
            className="relative z-10 mx-4 -mt-12 flex flex-col gap-4 rounded-xl bg-card p-5 text-foreground shadow-overlay md:absolute md:bottom-6 md:left-6 md:mx-0 md:mt-0 md:w-full md:max-w-md md:p-6 lg:bottom-8 lg:left-8"
          >
            {pinnedSite ? (
              <>
                <div className="flex min-w-0 items-center gap-3">
                  {pinnedSite.logoUrl ? (
                    <span className="size-10 shrink-0 overflow-hidden rounded-md border border-border bg-muted">
                      <img
                        src={pinnedSite.logoUrl}
                        alt=""
                        width={40}
                        height={40}
                        loading="lazy"
                        className="size-full object-cover"
                        aria-hidden="true"
                      />
                    </span>
                  ) : null}
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <h3 className="truncate text-lg font-semibold tracking-tight text-foreground">
                      {pinnedSite.name}
                    </h3>
                    <p className="truncate text-xs text-muted-foreground">{pinnedSite.host}</p>
                  </div>
                </div>

                {pinnedSite.tagline ? (
                  <p className="text-sm leading-relaxed text-muted-foreground">
                    {pinnedSite.tagline}
                  </p>
                ) : null}

                <div className="pt-1">
                  <Button size="lg" className="group/btn rounded-full px-6" asChild>
                    <a href={pinnedSite.origin}>
                      <span>Xem website</span>
                      <ArrowUpRight
                        className="size-4 transition-transform duration-200 group-hover/btn:translate-x-0.5 group-hover/btn:-translate-y-0.5 motion-reduce:transition-none"
                        aria-hidden="true"
                      />
                    </a>
                  </Button>
                </div>
              </>
            ) : (
              <div className="flex flex-col gap-1.5">
                <h3 className="text-lg font-semibold tracking-tight text-foreground">
                  Website cửa hàng độc lập
                </h3>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  Giao diện riêng, giỏ hàng và thanh toán tách bạch theo từng thương hiệu.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
