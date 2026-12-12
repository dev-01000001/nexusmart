import type { Metadata } from "next";
import React from "react";
import Image from "next/image";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { WORKSHOP_MEDIA } from "@/data/media";
import { directoryContext, loadSiteDirectory } from "@/features/platform/directory.server";
import { storesDirectoryPageHref } from "@/features/platform/directoryHref";
import { parseDirectoryPage } from "@/features/platform/directoryModel";
import {
  PLATFORM_CONTAINER,
  PLATFORM_LEAD,
  PLATFORM_PAGE_H1,
  PLATFORM_SECTION_H2,
} from "@/features/platform/platformStyles";
import {
  SiteDirectoryEmpty,
  SiteDirectoryErrorBlock,
  SiteDirectoryGrid,
  SiteDirectoryOutOfRange,
  SiteDirectoryPagination,
} from "@/features/platform/SiteDirectoryShared";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Danh sách cửa hàng",
  description:
    "Danh sách các cửa hàng độc lập đã xuất bản trên NexusMart. Chọn thương hiệu để truy cập trực tiếp website cửa hàng.",
};

interface StoresDirectoryPageProps {
  searchParams?: Promise<{ page?: string | string[]; trang?: string | string[] }>;
}

export default async function StoresDirectoryPage({ searchParams }: StoresDirectoryPageProps) {
  const params = searchParams ? await searchParams : {};
  const page = parseDirectoryPage(params.page ?? params.trang);
  const ctx = await directoryContext();
  const directory = await loadSiteDirectory(page, undefined, ctx);

  const hasRealSites = directory.ok && directory.sites.length > 0;
  const isOutOfRangePage = directory.ok && directory.total > 0 && directory.sites.length === 0;

  return (
    <div className="w-full overflow-x-clip bg-background text-foreground">
      {/* Band 1: Directory header + grid of published sites */}
      <section className="py-12 md:py-16" aria-labelledby="stores-directory-heading">
        <div className={`${PLATFORM_CONTAINER} flex flex-col gap-8`}>
          <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4 border-b border-border pb-6">
            <div className="flex min-w-0 max-w-2xl flex-col gap-2">
              <h1 id="stores-directory-heading" className={PLATFORM_PAGE_H1}>
                Cửa hàng trên NexusMart
              </h1>
              <p className={`${PLATFORM_LEAD} text-sm md:text-base`}>
                Chọn thương hiệu để truy cập trực tiếp website cửa hàng với giao diện, giỏ hàng và
                thanh toán tách bạch.
              </p>
            </div>

            {directory.ok && directory.total > 0 && (
              <div className="flex flex-col items-start gap-1 sm:items-end">
                <p className="text-sm font-medium whitespace-nowrap text-muted-foreground tabular-nums">
                  {directory.total} cửa hàng đang mở
                </p>
                {directory.totalPages > 1 && (
                  <p className="text-xs whitespace-nowrap text-muted-foreground tabular-nums">
                    Trang {directory.page} / {directory.totalPages}
                  </p>
                )}
              </div>
            )}
          </div>

          {!directory.ok ? (
            <SiteDirectoryErrorBlock />
          ) : isOutOfRangePage ? (
            <SiteDirectoryOutOfRange firstPageHref={storesDirectoryPageHref(1)} />
          ) : !hasRealSites ? (
            <SiteDirectoryEmpty />
          ) : (
            <div className="flex flex-col gap-8">
              <SiteDirectoryGrid sites={directory.sites} />
              <SiteDirectoryPagination
                page={directory.page}
                totalPages={directory.totalPages}
                pageHref={storesDirectoryPageHref}
              />
            </div>
          )}
        </div>
      </section>

      {/* Band 2: Closing CTA */}
      <section
        className="border-t border-border bg-muted py-12 md:py-16 lg:py-20"
        aria-labelledby="stores-cta-heading"
      >
        <div className={PLATFORM_CONTAINER}>
          <div className="grid grid-cols-1 items-center gap-8 lg:grid-cols-12 lg:gap-12">
            <div className="flex min-w-0 flex-col items-start gap-6 lg:col-span-6" data-reveal="">
              <div className="flex flex-col gap-3">
                <h2 id="stores-cta-heading" className={`${PLATFORM_SECTION_H2} max-w-lg`}>
                  Mở cửa hàng mang tên thương hiệu của bạn.
                </h2>
                <p className={`${PLATFORM_LEAD} max-w-prose text-sm md:text-base`}>
                  Tên miền riêng, giao diện tùy biến, tồn kho đồng bộ, tích hợp sẵn thanh toán COD
                  và VietQR.
                </p>
              </div>

              <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center">
                <Button size="lg" asChild>
                  <Link href="/register?role=seller">Mở cửa hàng</Link>
                </Button>
                <Button variant="outline" size="lg" asChild>
                  <Link href="/about">Về NexusMart</Link>
                </Button>
                <Button variant="secondary" size="lg" asChild>
                  <Link href="/help">Trợ giúp</Link>
                </Button>
              </div>
            </div>

            <figure
              className="relative aspect-[4/3] w-full overflow-hidden rounded-xl border border-border bg-card shadow-card lg:col-span-6"
              data-reveal="scale"
            >
              <Image
                src={WORKSHOP_MEDIA.greenFiber.src}
                alt={WORKSHOP_MEDIA.greenFiber.alt}
                fill
                loading="eager"
                sizes="(max-width: 1024px) 92vw, 620px"
                className="object-cover object-center"
              />
            </figure>
          </div>
        </div>
      </section>
    </div>
  );
}
