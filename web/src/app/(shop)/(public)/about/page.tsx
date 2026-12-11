import type { Metadata } from "next";
import React from "react";
import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Button } from "@/components/ui/button";
import { FABRIC_MEDIA, MODEL_SHOTS, WORKSHOP_MEDIA } from "@/data/media";
import {
  PLATFORM_CONTAINER,
  PLATFORM_HERO_H1,
  PLATFORM_SECTION_H2,
} from "@/features/platform/platformStyles";

export const metadata: Metadata = {
  title: "Về NexusMart",
  description:
    "Nền tảng trao cho mỗi thương hiệu và xưởng sản xuất Việt Nam một cửa hàng độc lập trên tên miền riêng.",
};

interface AboutNexusMartPageProps {
  searchParams?: Promise<{ tab?: string | string[] }>;
}

export default async function AboutNexusMartPage({ searchParams }: AboutNexusMartPageProps) {
  const params = searchParams ? await searchParams : {};
  const rawTab = Array.isArray(params.tab) ? params.tab[0] : params.tab;
  const tab = rawTab?.trim().toLowerCase() ?? "";
  if (tab === "stores") {
    redirect("/shops");
  }
  if (tab === "onboarding") {
    redirect("/register?role=seller");
  }

  return (
    <div className="w-full overflow-x-clip bg-background text-foreground">
      {/* Band 1: Opening manifesto + workshop photo frame */}
      <section className="py-12 md:py-16 lg:py-20" aria-label="Tuyên ngôn mở đầu">
        <div className={PLATFORM_CONTAINER}>
          <div className="grid grid-cols-1 items-center gap-8 lg:grid-cols-12 lg:gap-12">
            <div className="lg:col-span-6">
              <h1 className={`${PLATFORM_HERO_H1} max-w-xl`}>
                Mỗi thương hiệu Việt xứng đáng một cửa hàng của riêng mình.
              </h1>
            </div>

            <figure className="relative aspect-[4/3] w-full overflow-hidden rounded-xl border border-border bg-card shadow-card lg:col-span-6">
              <Image
                src={WORKSHOP_MEDIA.src}
                alt={WORKSHOP_MEDIA.alt}
                fill
                priority
                sizes="(max-width: 1024px) 92vw, 600px"
                className="object-cover object-center"
              />
            </figure>
          </div>
        </div>
      </section>

      {/* Band 2: Brand independence */}
      <section
        className="border-t border-border bg-muted py-12 md:py-16 lg:py-20"
        aria-label="Website cửa hàng độc lập"
      >
        <div className={PLATFORM_CONTAINER}>
          <div className="grid grid-cols-1 items-center gap-8 lg:grid-cols-12 lg:gap-12">
            <figure
              className="relative aspect-[4/5] w-full overflow-hidden rounded-xl border border-border bg-card shadow-card sm:aspect-[5/4] lg:col-span-5 lg:aspect-[4/5]"
              data-reveal="scale"
            >
              <Image
                src={MODEL_SHOTS["prod-at-xamda"].src}
                alt={MODEL_SHOTS["prod-at-xamda"].alt}
                fill
                sizes="(max-width: 1024px) 92vw, 520px"
                className="object-cover object-top"
              />
            </figure>

            <div className="flex min-w-0 flex-col justify-center lg:col-span-7" data-reveal="">
              <h2 className={`${PLATFORM_SECTION_H2} max-w-xl border-l-2 border-brand pl-6`}>
                Độc lập thương hiệu, không hiển thị sản phẩm đối thủ trên trang của bạn.
              </h2>
            </div>
          </div>
        </div>
      </section>

      {/* Band 3: Domain isolation + fabric frame */}
      <section
        className="border-t border-border bg-background py-12 md:py-16 lg:py-20"
        aria-label="Tách bạch dữ liệu theo tên miền"
      >
        <div className={PLATFORM_CONTAINER}>
          <div className="flex flex-col gap-8">
            <h2 className={`${PLATFORM_SECTION_H2} max-w-2xl`} data-reveal="">
              Giao diện, giỏ hàng, thanh toán và đơn hàng tách bạch hoàn toàn theo tên miền.
            </h2>

            <figure
              className="relative aspect-[16/10] w-full overflow-hidden rounded-xl border border-border bg-card shadow-card lg:aspect-[21/10]"
              data-reveal="scale"
            >
              <Image
                src={FABRIC_MEDIA.src}
                alt={FABRIC_MEDIA.alt}
                fill
                sizes="(max-width: 768px) 92vw, 1260px"
                className="object-cover object-center"
              />
            </figure>
          </div>
        </div>
      </section>

      {/* Band 4: Closing CTA */}
      <section
        className="border-t border-border bg-muted py-12 md:py-16 lg:py-20"
        aria-label="Hạ tầng sẵn sàng"
      >
        <div className={PLATFORM_CONTAINER}>
          <div className="grid grid-cols-1 items-center gap-8 lg:grid-cols-12 lg:gap-12">
            <div className="flex min-w-0 flex-col items-start gap-6 lg:col-span-6" data-reveal="">
              <h2 className={`${PLATFORM_SECTION_H2} max-w-lg`}>
                Tồn kho, VietQR và đối soát sẵn sàng cho thương hiệu Việt.
              </h2>

              <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center">
                <Button size="lg" asChild>
                  <Link href="/register?role=seller">Mở cửa hàng</Link>
                </Button>
                <Button variant="outline" size="lg" asChild>
                  <Link href="/shops">Danh sách cửa hàng</Link>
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
