import type { Metadata } from "next";
import React from "react";
import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Globe, Layers, QrCode, Truck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FABRIC_MEDIA, MODEL_SHOTS, WORKSHOP_MEDIA } from "@/data/media";
import {
  PLATFORM_CONTAINER,
  PLATFORM_HERO_H1,
  PLATFORM_LEAD,
  PLATFORM_SECTION_H2,
} from "@/features/platform/platformStyles";
import { PublicCtaBanner } from "@/features/platform/PublicCtaBanner";
import { TemplateShowcaseMosaic } from "@/features/platform/SiteDirectoryShared";

export const metadata: Metadata = {
  title: "Về NexusMart",
  description:
    "Nền tảng trao cho mỗi thương hiệu và xưởng sản xuất Việt Nam một cửa hàng độc lập trên tên miền riêng.",
};

interface AboutNexusMartPageProps {
  searchParams?: Promise<{ tab?: string | string[] }>;
}

const PLATFORM_CAPABILITIES = [
  {
    id: "domain",
    label: "Tên miền riêng",
    icon: Globe,
    title: "Website cửa hàng độc lập",
    description:
      "Mỗi cửa hàng sở hữu tên miền phụ kèm HTTPS hoặc kết nối tên miền riêng. Giao diện, giỏ hàng và đơn hàng tách bạch theo từng thương hiệu.",
  },
  {
    id: "design",
    label: "Thiết kế giao diện",
    icon: Layers,
    title: "Chỉnh sửa trên bản nháp và xem trước",
    description:
      "Chọn mẫu giao diện có sẵn, tùy chỉnh màu nhấn và các khối trang chủ trên bản nháp trước khi xuất bản, đồng thời lưu lịch sử để khôi phục khi cần.",
  },
  {
    id: "payment",
    label: "Thanh toán & đối soát",
    icon: QrCode,
    title: "Tồn kho, VietQR và đối soát sẵn sàng",
    description:
      "Quản lý tồn kho theo từng SKU, hỗ trợ thu hộ COD và chuyển khoản VietQR tự động xác nhận, ghi nhận tập trung trong Kênh Người Bán.",
  },
  {
    id: "shipping",
    label: "Vận hành & chăm sóc",
    icon: Truck,
    title: "Vận chuyển 34 tỉnh thành và Trợ lý AI",
    description:
      "Hiển thị phí vận chuyển theo địa chỉ tỉnh thành, phường xã, cập nhật hành trình giao nhận và hỗ trợ khách hàng trực tiếp trên website cửa hàng.",
  },
] as const;

const ABOUT_CTA_ACTIONS = [
  { label: "Mở cửa hàng", href: "/register?role=seller", variant: "default" as const },
  { label: "Danh sách cửa hàng", href: "/shops", variant: "outline" as const },
  { label: "Trợ giúp", href: "/help", variant: "secondary" as const },
] as const;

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
      {/* Band 1: Opening headline reveal + workshop photo clip reveal */}
      <section className="py-12 md:py-16 lg:py-20" aria-labelledby="about-hero-heading">
        <div className={PLATFORM_CONTAINER}>
          <div className="grid grid-cols-1 items-center gap-8 lg:grid-cols-12 lg:gap-12">
            <div className="flex min-w-0 flex-col items-start gap-6 lg:col-span-6">
              <h1 id="about-hero-heading" className={`${PLATFORM_HERO_H1} lines max-w-xl`}>
                <span className="line">
                  <span data-line="" style={{ ["--i" as string]: 0 }}>
                    Mỗi thương hiệu Việt xứng đáng
                  </span>
                </span>
                <span className="line">
                  <span data-line="" style={{ ["--i" as string]: 1 }}>
                    một cửa hàng của riêng mình.
                  </span>
                </span>
              </h1>

              <p
                className={`${PLATFORM_LEAD} max-w-prose`}
                data-rise=""
                style={{ ["--i" as string]: 2 }}
              >
                Nền tảng trao cho mỗi thương hiệu và xưởng sản xuất Việt Nam một cửa hàng độc lập
                trên tên miền riêng.
              </p>

              <div
                className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center"
                data-rise=""
                style={{ ["--i" as string]: 3 }}
              >
                <Button size="lg" asChild>
                  <Link href="/register?role=seller">Mở cửa hàng</Link>
                </Button>
                <Button variant="outline" size="lg" asChild>
                  <Link href="/shops">Danh sách cửa hàng</Link>
                </Button>
              </div>
            </div>

            <figure
              className="relative aspect-[4/3] w-full overflow-hidden rounded-xl border border-border bg-card shadow-card lg:col-span-6"
              data-reveal="clip"
            >
              <Image
                src={WORKSHOP_MEDIA.src}
                alt={WORKSHOP_MEDIA.alt}
                fill
                priority
                sizes="(max-width: 1024px) 92vw, 600px"
                className="object-cover object-center"
              />
              <figcaption className="absolute bottom-3 left-3 z-10 rounded-full border border-border bg-card/95 px-3 py-1 text-xs font-medium text-foreground shadow-card">
                Xưởng sản xuất và thương hiệu Việt Nam
              </figcaption>
            </figure>
          </div>
        </div>
      </section>

      {/* Band 2: Sticky manifesto left + long-form principles & photography right */}
      <section
        className="border-t border-border bg-muted py-14 md:py-20 lg:py-24"
        aria-labelledby="about-manifesto-heading"
      >
        <div className={PLATFORM_CONTAINER}>
          <div className="grid grid-cols-1 items-start gap-10 lg:grid-cols-12 lg:gap-12">
            <div className="flex min-w-0 flex-col gap-4 lg:sticky lg:top-24 lg:col-span-5">
              <h2
                id="about-manifesto-heading"
                className={`${PLATFORM_SECTION_H2} max-w-md`}
                data-reveal="lines"
              >
                <span className="line">
                  <span data-line="" style={{ ["--i" as string]: 0 }}>
                    Độc lập thương hiệu,
                  </span>
                </span>
                <span className="line">
                  <span data-line="" style={{ ["--i" as string]: 1 }}>
                    làm chủ từng điểm chạm.
                  </span>
                </span>
              </h2>

              <p className="max-w-prose border-l-2 border-brand pl-4 text-sm leading-relaxed text-muted-foreground">
                Toàn bộ không gian bán hàng thuộc về một thương hiệu duy nhất: từ giao diện trang
                chủ, giỏ hàng đến lịch sử đơn hàng của khách.
              </p>
            </div>

            <div className="flex min-w-0 flex-col gap-12 lg:col-span-7">
              <article className="flex flex-col gap-5">
                <div className="flex flex-col gap-2.5" data-reveal="">
                  <h3 className="text-xl font-semibold tracking-tight text-foreground md:text-2xl">
                    Độc lập thương hiệu, không hiển thị sản phẩm đối thủ trên trang của bạn.
                  </h3>
                  <p className="max-w-prose text-sm leading-relaxed text-muted-foreground md:text-base">
                    Khách hàng vào website cửa hàng sẽ thấy trọn vẹn danh mục, bộ sưu tập và câu
                    chuyện sản phẩm của riêng thương hiệu, không bị chen ngang bởi đề xuất từ cửa
                    hàng khác.
                  </p>
                </div>

                <figure
                  className="relative aspect-[4/3] w-full overflow-hidden rounded-xl border border-border bg-card shadow-card sm:aspect-[16/10]"
                  data-reveal="clip"
                >
                  <Image
                    src={MODEL_SHOTS["prod-at-xamda"].src}
                    alt={MODEL_SHOTS["prod-at-xamda"].alt}
                    fill
                    loading="lazy"
                    sizes="(max-width: 1024px) 92vw, 720px"
                    className="object-cover object-top"
                  />
                  <figcaption className="absolute bottom-3 left-3 z-10 rounded-full border border-border bg-card/95 px-3 py-1 text-xs font-medium text-foreground shadow-card">
                    Website cửa hàng độc lập
                  </figcaption>
                </figure>
              </article>

              <article className="flex flex-col gap-5 border-t border-border pt-10">
                <div className="flex flex-col gap-2.5" data-reveal="">
                  <h3 className="text-xl font-semibold tracking-tight text-foreground md:text-2xl">
                    Giao diện, giỏ hàng, thanh toán và đơn hàng tách bạch hoàn toàn theo tên miền.
                  </h3>
                  <p className="max-w-prose text-sm leading-relaxed text-muted-foreground md:text-base">
                    Mỗi tên miền phụ hoặc tên miền riêng vận hành tách biệt phiên mua sắm và tập
                    khách hàng, trong khi người bán theo dõi tồn kho, đơn hàng và đối soát tập trung
                    tại Kênh Người Bán.
                  </p>
                </div>

                <figure
                  className="relative aspect-[16/10] w-full overflow-hidden rounded-xl border border-border bg-card shadow-card"
                  data-reveal="clip"
                >
                  <Image
                    src={FABRIC_MEDIA.src}
                    alt={FABRIC_MEDIA.alt}
                    fill
                    loading="lazy"
                    sizes="(max-width: 1024px) 92vw, 720px"
                    className="object-cover object-center"
                  />
                  <figcaption className="absolute bottom-3 left-3 z-10 rounded-full border border-border bg-card/95 px-3 py-1 text-xs font-medium text-foreground shadow-card">
                    Tách bạch dữ liệu theo tên miền
                  </figcaption>
                </figure>
              </article>
            </div>
          </div>
        </div>
      </section>

      {/* Band 3: Capabilities grid with left tag, icon, and hover lift */}
      <section
        className="border-t border-border bg-background py-14 md:py-20 lg:py-24"
        aria-labelledby="about-capabilities-heading"
      >
        <div className={`${PLATFORM_CONTAINER} flex flex-col gap-10`}>
          <div className="flex max-w-2xl flex-col gap-3" data-reveal="">
            <h2 id="about-capabilities-heading" className={PLATFORM_SECTION_H2}>
              Năng lực cốt lõi cho cửa hàng trực tuyến
            </h2>
            <p className={`${PLATFORM_LEAD} text-sm md:text-base`}>
              Từ khởi tạo website trên tên miền riêng đến thanh toán COD, VietQR và vận chuyển trên
              toàn quốc.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-6 md:grid-cols-2" data-reveal="rows">
            {PLATFORM_CAPABILITIES.map(({ id, label, icon: Icon, title, description }) => (
              <div
                key={id}
                className="flex min-w-0 flex-col gap-4 rounded-xl border border-border bg-card p-6 shadow-card transition-[transform,box-shadow,border-color] duration-200 hover:-translate-y-1 hover:border-brand/40 hover:shadow-overlay motion-reduce:transition-none motion-reduce:hover:translate-y-0"
              >
                <div className="flex items-center justify-between gap-3">
                  <Badge variant="neutral">{label}</Badge>
                  <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-muted text-brand">
                    <Icon className="size-5" aria-hidden="true" />
                  </span>
                </div>

                <div className="flex flex-col gap-2">
                  <h3 className="text-lg font-semibold tracking-tight text-foreground">{title}</h3>
                  <p className="text-sm leading-relaxed text-muted-foreground">{description}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Band 4: Showcase mosaic */}
      <section
        className="border-t border-border bg-muted py-14 md:py-20 lg:py-24"
        aria-labelledby="about-templates-heading"
      >
        <div className={`${PLATFORM_CONTAINER} flex flex-col gap-10`}>
          <div className="flex max-w-2xl flex-col gap-3" data-reveal="">
            <h2 id="about-templates-heading" className={PLATFORM_SECTION_H2}>
              Mẫu giao diện phù hợp nhiều phong cách thương hiệu
            </h2>
            <p className={`${PLATFORM_LEAD} text-sm md:text-base`}>
              Tùy chọn chế độ sáng hoặc tối, màu nhấn thương hiệu và phông chữ phù hợp với sản phẩm
              của bạn.
            </p>
          </div>

          <TemplateShowcaseMosaic reveal="scale" />
        </div>
      </section>

      {/* Band 5: Closing CTA overlay card */}
      <PublicCtaBanner
        headingId="about-cta-heading"
        heading="Tồn kho, VietQR và đối soát sẵn sàng cho thương hiệu Việt."
        description="Mở cửa hàng trên tên miền riêng, tùy chỉnh giao diện trên bản nháp và bắt đầu nhận đơn trực tiếp."
        imageSrc={WORKSHOP_MEDIA.greenFiber.src}
        imageAlt={WORKSHOP_MEDIA.greenFiber.alt}
        surface="background"
        actions={ABOUT_CTA_ACTIONS}
      />
    </div>
  );
}
