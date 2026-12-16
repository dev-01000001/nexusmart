import type { Metadata } from "next";
import React from "react";
import { Store } from "lucide-react";
import { WORKSHOP_MEDIA } from "@/data/media";
import { directoryContext, loadSiteDirectory } from "@/features/platform/directory.server";
import { storesDirectoryPageHref } from "@/features/platform/directoryHref";
import { parseDirectoryPage } from "@/features/platform/directoryModel";
import {
  PLATFORM_CONTAINER,
  PLATFORM_HERO_H1,
  PLATFORM_LEAD,
} from "@/features/platform/platformStyles";
import { PublicCtaBanner } from "@/features/platform/PublicCtaBanner";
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

const SHOPS_CTA_ACTIONS = [
  { label: "Mở cửa hàng", href: "/register?role=seller", variant: "default" as const },
  { label: "Về NexusMart", href: "/about", variant: "outline" as const },
  { label: "Trợ giúp", href: "/help", variant: "secondary" as const },
] as const;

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
      <section className="py-12 md:py-16 lg:py-20" aria-labelledby="stores-directory-heading">
        <div className={`${PLATFORM_CONTAINER} flex flex-col gap-10`}>
          <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-5 border-b border-border pb-8">
            <div className="flex min-w-0 max-w-2xl flex-col gap-3">
              <h1 id="stores-directory-heading" className={`${PLATFORM_HERO_H1} lines`}>
                <span className="line">
                  <span data-line="" style={{ ["--i" as string]: 0 }}>
                    Cửa hàng độc lập
                  </span>
                </span>
                <span className="line">
                  <span data-line="" style={{ ["--i" as string]: 1 }}>
                    trên NexusMart
                  </span>
                </span>
              </h1>
              <p
                className={`${PLATFORM_LEAD} text-sm md:text-base`}
                data-rise=""
                style={{ ["--i" as string]: 2 }}
              >
                Chọn thương hiệu để truy cập trực tiếp website cửa hàng với giao diện, giỏ hàng và
                thanh toán tách bạch.
              </p>
            </div>

            {directory.ok && directory.total > 0 ? (
              <div
                className="flex items-center gap-3 rounded-xl border border-border bg-muted px-4 py-3"
                data-rise=""
                style={{ ["--i" as string]: 2 }}
              >
                <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-card text-brand shadow-card">
                  <Store className="size-4" aria-hidden="true" />
                </span>
                <div className="flex flex-col">
                  <p className="text-sm font-semibold whitespace-nowrap text-foreground tabular-nums">
                    {directory.total} cửa hàng đang bán
                  </p>
                  {directory.totalPages > 1 ? (
                    <p className="text-xs whitespace-nowrap text-muted-foreground tabular-nums">
                      Trang {directory.page} / {directory.totalPages}
                    </p>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>

          {!directory.ok ? (
            <SiteDirectoryErrorBlock />
          ) : isOutOfRangePage ? (
            <SiteDirectoryOutOfRange firstPageHref={storesDirectoryPageHref(1)} />
          ) : !hasRealSites ? (
            <SiteDirectoryEmpty />
          ) : (
            <div className="flex flex-col gap-8">
              <SiteDirectoryGrid sites={directory.sites} highlightFirst={directory.page === 1} />
              <SiteDirectoryPagination
                page={directory.page}
                totalPages={directory.totalPages}
                pageHref={storesDirectoryPageHref}
              />
            </div>
          )}
        </div>
      </section>

      {/* Band 2: Closing CTA overlay card */}
      <PublicCtaBanner
        headingId="stores-cta-heading"
        heading="Mở cửa hàng mang tên thương hiệu của bạn."
        description="Tên miền riêng, giao diện tùy biến, tồn kho đồng bộ, tích hợp sẵn thanh toán COD và VietQR."
        imageSrc={WORKSHOP_MEDIA.greenFiber.src}
        imageAlt={WORKSHOP_MEDIA.greenFiber.alt}
        surface="muted"
        actions={SHOPS_CTA_ACTIONS}
      />
    </div>
  );
}
