"use client";

import React, { useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight, Check, Globe, Lock, Plus, Truck } from "lucide-react";
import { Accordion as AccordionPrimitive } from "radix-ui";
import { Badge } from "@/components/ui/badge";
import { formatVnd } from "@/lib/format";
import { nextCycleId } from "./homeModel";
import { HOME_SECTION_H2, PLATFORM_CONTAINER } from "./platformStyles";
import { VietQrSvg } from "./VietQrSvg";

export interface HomeFeaturesProps {
  rootDomain: string;
}

type FeatureId = "design-domain" | "payments" | "shipping" | "assistant";

interface FeatureItem {
  id: FeatureId;
  title: string;
  description: string;
  imageSrc: string;
  imageAlt: string;
  objectPosition: "object-top" | "object-center";
  bullets: readonly string[];
}

const FEATURE_IDS: readonly FeatureId[] = ["design-domain", "payments", "shipping", "assistant"];

const SHIPPING_FEE_ROWS = [
  { place: "Hà Nội · Phường Hoàn Kiếm", feeVnd: 22000, active: false },
  { place: "Đà Nẵng · Phường Hải Châu", feeVnd: 30000, active: true },
  { place: "TP.HCM · Phường Bến Nghé", feeVnd: 22000, active: false },
  { place: "Cần Thơ · Phường Ninh Kiều", feeVnd: 35000, active: false },
] as const;

const IMAGE_SIZES = "(min-width: 1024px) 50vw, 100vw";
const AUTO_ADVANCE_MS = 6000;

const FEATURES: readonly FeatureItem[] = [
  {
    id: "design-domain",
    title: "Thiết kế website và tên miền riêng",
    description:
      "Mỗi cửa hàng sở hữu giao diện và địa chỉ truy cập riêng, không hiển thị sản phẩm đối thủ trên trang bán hàng của bạn.",
    imageSrc: "/models/model-ao-khoac-gio.jpg",
    imageAlt:
      "Người mẫu mặc áo khoác gió xám tro trên phố minh họa giao diện website cửa hàng thời trang",
    objectPosition: "object-top",
    bullets: [
      "8 mẫu giao diện có sẵn, chỉnh sửa trực tiếp trên bản nháp và xem trước trước khi xuất bản.",
      "Lưu lịch sử giao diện và khôi phục phiên bản cũ bất cứ lúc nào.",
      "Có sẵn tên miền phụ kèm HTTPS hoặc kết nối tên miền riêng.",
    ],
  },
  {
    id: "payments",
    title: "Thanh toán COD và VietQR",
    description:
      "Tích hợp sẵn thu hộ khi nhận hàng và chuyển khoản quét mã VietQR cho mọi cửa hàng ngay khi xuất bản.",
    imageSrc: "/models/model-short-linen-xam.jpg",
    imageAlt:
      "Người mẫu mặc quần short linen xám trên hiên nắng minh họa trải nghiệm mua sắm và thanh toán trên website cửa hàng",
    objectPosition: "object-top",
    bullets: [
      "Hỗ trợ thanh toán tiền mặt khi nhận hàng (COD) trên toàn quốc.",
      "Chuyển khoản VietQR tự động cập nhật trạng thái xác nhận giao dịch.",
      "Ghi nhận doanh thu và đối soát tập trung trong Kênh Người Bán.",
    ],
  },
  {
    id: "shipping",
    title: "Phí vận chuyển theo tỉnh và phường",
    description:
      "Hiển thị phí vận chuyển rõ ràng khắp 34 tỉnh thành ngay khi khách hàng chọn địa chỉ nhận hàng.",
    imageSrc: "/banners/vietnam-workshop.jpg",
    imageAlt:
      "Không gian xưởng dệt may Việt Nam đầy ánh sáng với thợ dệt kiểm tra chất lượng cuộn vải trước khi giao hàng",
    objectPosition: "object-center",
    bullets: [
      "Tính phí tự động theo 34 tỉnh thành và địa giới cấp phường, xã.",
      "Cập nhật hành trình giao nhận từ lúc lấy hàng đến khi giao thành công.",
      "Khách hàng tra cứu đơn hàng trực tiếp ngay trên website cửa hàng.",
    ],
  },
  {
    id: "assistant",
    title: "Trợ lý AI cho khách hàng",
    description:
      "Giải đáp câu hỏi về sản phẩm và đơn hàng ngay trên website cửa hàng, giúp khách hàng chọn đúng phân loại trước khi đặt mua.",
    imageSrc: "/models/model-polo-xanh-da.jpg",
    imageAlt:
      "Người mẫu mặc áo polo vải cá sấu màu xanh đá minh họa sản phẩm được Trợ lý AI tư vấn kích cỡ và chất liệu",
    objectPosition: "object-top",
    bullets: [
      "Tư vấn kích cỡ, chất liệu và tồn kho theo đúng sản phẩm của cửa hàng.",
      "Hỗ trợ khách hàng tra cứu đơn hàng đang xử lý trong khung hội thoại.",
      "Chỉ truy cập đúng phạm vi dữ liệu của khách hàng đang nhắn tin.",
    ],
  },
];

function FeatureOverlayCard({
  featureId,
  rootDomain,
  className,
}: {
  featureId: FeatureId;
  rootDomain: string;
  className: string;
}) {
  if (featureId === "design-domain") {
    return (
      <div className={className} aria-hidden="true">
        <div className="flex items-center justify-between gap-2 rounded-md bg-muted px-3 py-2.5">
          <span className="inline-flex min-w-0 items-center gap-2 text-sm font-medium text-foreground">
            <Lock className="size-3.5 shrink-0 text-brand" />
            <span className="min-w-0 break-words">
              <span>ten-cua-hang</span>
              <span className="inline-block text-muted-foreground">.{rootDomain}</span>
            </span>
          </span>
          <Badge variant="success" className="shrink-0">
            HTTPS
          </Badge>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-border pt-3">
          <span className="inline-flex min-w-0 items-center gap-2 text-xs font-medium text-foreground">
            <Globe className="size-4 shrink-0 text-brand" />
            <span className="truncate">Kết nối tên miền riêng</span>
          </span>
          <Badge variant="info">Đã xác minh</Badge>
        </div>
      </div>
    );
  }

  if (featureId === "payments") {
    return (
      <div className={className} aria-hidden="true">
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-sm font-semibold text-foreground">Tóm tắt đơn hàng</span>
          <span className="text-xs text-muted-foreground tabular-nums">2 sản phẩm</span>
        </div>

        <ul className="flex flex-col gap-1.5 text-xs text-foreground">
          <li className="flex items-baseline justify-between gap-3">
            <span className="truncate">Áo Polo Pique Xanh Đá · Cỡ L</span>
            <span className="shrink-0 tabular-nums" data-demo-price="">
              {formatVnd(299000)}
            </span>
          </li>
          <li className="flex items-baseline justify-between gap-3">
            <span className="truncate">Quần Short Daily Be · Cỡ 31</span>
            <span className="shrink-0 tabular-nums" data-demo-price="">
              {formatVnd(249000)}
            </span>
          </li>
        </ul>

        <div className="flex items-baseline justify-between gap-3 rounded-md bg-muted px-3 py-2 text-xs font-semibold text-foreground">
          <span>Tổng thanh toán</span>
          <span className="text-sm tabular-nums" data-demo-price="">
            {formatVnd(548000)}
          </span>
        </div>

        <div className="flex items-center gap-3.5 border-t border-border pt-3">
          <div className="shrink-0 rounded-md border border-border bg-card p-1.5">
            <VietQrSvg size={64} className="block size-16" decorative />
          </div>
          <div className="flex min-w-0 flex-col items-start gap-1.5">
            <Badge variant="success">
              <Check className="size-3.5" />
              <span>Tự động xác nhận</span>
            </Badge>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Quét mã VietQR hoặc thu hộ COD khi nhận hàng.
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (featureId === "shipping") {
    return (
      <div className={className} aria-hidden="true">
        <div className="inline-flex items-center gap-2 text-sm font-semibold text-foreground">
          <Truck className="size-4 text-brand" />
          <span>Phí vận chuyển</span>
        </div>

        <ul className="flex flex-col gap-1.5">
          {SHIPPING_FEE_ROWS.map((row) => (
            <li
              key={row.place}
              className={`flex items-center justify-between gap-2 rounded-md px-3 py-2 text-xs ${
                row.active
                  ? "bg-badge-info-bg font-semibold text-badge-info-ink"
                  : "bg-muted text-muted-foreground"
              }`}
            >
              <span className="truncate">{row.place}</span>
              <span
                className="shrink-0 font-semibold text-foreground tabular-nums"
                data-demo-price=""
              >
                {formatVnd(row.feeVnd)}
              </span>
            </li>
          ))}
        </ul>

        <div className="flex items-center justify-between gap-1 border-t border-border pt-3 text-xs text-muted-foreground">
          <span className="whitespace-nowrap">Đã lấy hàng</span>
          <span className="text-border">·</span>
          <span className="inline-flex items-center gap-1.5 font-semibold whitespace-nowrap text-brand">
            <span className="size-1.5 rounded-full bg-brand" />
            Đang giao
          </span>
          <span className="text-border">·</span>
          <span className="whitespace-nowrap">Đã giao</span>
        </div>
      </div>
    );
  }

  return (
    <div className={className} aria-hidden="true">
      <div className="max-w-xs self-start rounded-xl bg-muted px-3.5 py-2.5 text-sm font-medium text-foreground">
        Áo polo này còn cỡ L không?
      </div>
      <div className="max-w-xs self-end rounded-xl bg-primary px-3.5 py-2.5 text-sm leading-relaxed text-primary-foreground">
        Hiện còn cỡ L màu xanh đá. Chất liệu vải cá sấu, phù hợp người 68–74 kg.
      </div>
    </div>
  );
}

export function HomeFeatures({ rootDomain }: HomeFeaturesProps) {
  const sectionRef = useRef<HTMLElement | null>(null);
  const [activeId, setActiveId] = useState<FeatureId>("design-domain");
  const [inView, setInView] = useState(false);
  const [autoPlayEnabled, setAutoPlayEnabled] = useState(true);
  const [viewportMode, setViewportMode] = useState<"ssr" | "mobile" | "desktop">("ssr");

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;

    const motionMq = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (motionMq.matches) {
      setAutoPlayEnabled(false);
    }
    const onMotionChange = (event: MediaQueryListEvent) => {
      if (event.matches) setAutoPlayEnabled(false);
    };
    motionMq.addEventListener("change", onMotionChange);

    const desktopMq = window.matchMedia("(min-width: 1024px)");
    const syncViewport = () => setViewportMode(desktopMq.matches ? "desktop" : "mobile");
    syncViewport();
    desktopMq.addEventListener("change", syncViewport);

    return () => {
      motionMq.removeEventListener("change", onMotionChange);
      desktopMq.removeEventListener("change", syncViewport);
    };
  }, []);

  useEffect(() => {
    const el = sectionRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          setInView(entry.isIntersecting);
        }
      },
      { threshold: 0.2 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!inView || !autoPlayEnabled) return;
    const timer = window.setTimeout(() => {
      setActiveId((prev) => nextCycleId(FEATURE_IDS, prev) as FeatureId);
    }, AUTO_ADVANCE_MS);
    return () => window.clearTimeout(timer);
  }, [activeId, inView, autoPlayEnabled]);

  const stopAutoPlay = () => {
    setAutoPlayEnabled(false);
  };

  const handleSelect = (nextValue: string) => {
    stopAutoPlay();
    if (FEATURE_IDS.includes(nextValue as FeatureId)) {
      setActiveId(nextValue as FeatureId);
    }
  };

  const showProgressBar = inView && autoPlayEnabled;

  return (
    <section
      ref={sectionRef}
      id="tinh-nang"
      className="-scroll-mt-4 bg-background py-20 md:py-28"
      aria-labelledby="platform-features-heading"
    >
      <div className={`${PLATFORM_CONTAINER} flex flex-col gap-12 md:gap-16`}>
        <h2
          id="platform-features-heading"
          className={`${HOME_SECTION_H2} max-w-2xl text-foreground`}
          data-reveal=""
        >
          Mọi thứ để bán hàng trên website của riêng bạn
        </h2>

        <div
          className="grid grid-cols-1 items-start gap-10 lg:grid-cols-12 lg:gap-14"
          onMouseEnter={stopAutoPlay}
          onFocus={stopAutoPlay}
        >
          {/* Desktop sticky image stack (unmounted on mobile after hydration to prevent duplicate alt) */}
          {viewportMode !== "mobile" ? (
            <div className="hidden lg:sticky lg:top-24 lg:col-span-6 lg:block">
              <div className="relative aspect-[4/5] w-full overflow-hidden rounded-2xl bg-muted">
                {FEATURES.map((item) => {
                  const isActive = item.id === activeId;
                  return (
                    <div
                      key={item.id}
                      aria-hidden={!isActive || undefined}
                      className={`absolute inset-0 transition-opacity duration-500 motion-reduce:transition-none ${
                        isActive ? "z-10 opacity-100" : "pointer-events-none z-0 opacity-0"
                      }`}
                    >
                      <Image
                        src={item.imageSrc}
                        alt={isActive ? item.imageAlt : ""}
                        fill
                        loading="lazy"
                        sizes={IMAGE_SIZES}
                        className={`object-cover ${item.objectPosition}`}
                      />
                      <FeatureOverlayCard
                        featureId={item.id}
                        rootDomain={rootDomain}
                        className="absolute inset-x-5 bottom-5 z-10 flex flex-col gap-3 rounded-xl bg-card p-5 shadow-overlay"
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}

          {/* Right accordion */}
          <div className="min-w-0 lg:col-span-6">
            <AccordionPrimitive.Root
              type="single"
              collapsible={false}
              value={activeId}
              onValueChange={handleSelect}
              className="border-t border-border"
            >
              {FEATURES.map((item) => {
                const isOpen = item.id === activeId;
                return (
                  <AccordionPrimitive.Item
                    key={item.id}
                    value={item.id}
                    className="border-b border-border"
                  >
                    <AccordionPrimitive.Header asChild>
                      <h3>
                        <AccordionPrimitive.Trigger className="group flex min-h-14 w-full items-center justify-between gap-4 rounded-md py-6 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2">
                          <span className="text-2xl leading-snug font-normal tracking-tight text-foreground transition-colors group-hover:text-brand">
                            {item.title}
                          </span>
                          <span
                            className="inline-flex size-9 shrink-0 items-center justify-center rounded-full border border-border bg-background text-foreground transition-colors group-hover:border-foreground group-data-[state=open]:border-foreground group-data-[state=open]:bg-foreground group-data-[state=open]:text-background"
                            aria-hidden="true"
                          >
                            <Plus className="size-4 transition-transform duration-300 group-data-[state=open]:rotate-45 motion-reduce:transition-none" />
                          </span>
                        </AccordionPrimitive.Trigger>
                      </h3>
                    </AccordionPrimitive.Header>

                    {isOpen && showProgressBar ? (
                      <div
                        className="mb-1 h-0.5 w-full overflow-hidden rounded-full bg-border motion-reduce:hidden"
                        aria-hidden="true"
                      >
                        <div key={item.id} className="nm-feature-progress h-full w-full bg-brand" />
                      </div>
                    ) : null}

                    <AccordionPrimitive.Content className="overflow-hidden data-[state=closed]:animate-accordion-up data-[state=open]:animate-accordion-down">
                      <div className="flex flex-col gap-5 pt-1 pb-7">
                        <p className="max-w-lg text-base leading-relaxed text-muted-foreground">
                          {item.description}
                        </p>

                        <ul className="flex flex-col gap-3 text-sm leading-relaxed text-foreground md:text-base">
                          {item.bullets.map((bullet) => (
                            <li key={bullet} className="flex items-start gap-3">
                              <Check
                                className="mt-1 size-4 shrink-0 text-brand"
                                aria-hidden="true"
                              />
                              <span>{bullet}</span>
                            </li>
                          ))}
                        </ul>

                        <div>
                          <Link
                            href="/help"
                            className="inline-flex min-h-10 items-center gap-1.5 rounded-md text-sm font-medium text-brand underline-offset-4 transition-opacity hover:underline hover:opacity-90"
                          >
                            <span>Xem hướng dẫn</span>
                            <ArrowRight className="size-4" aria-hidden="true" />
                          </Link>
                        </div>

                        {/* Mobile/tablet inline visual (unmounted on desktop after hydration to prevent duplicate alt) */}
                        {viewportMode !== "desktop" ? (
                          <div className="relative mt-2 lg:hidden">
                            <div className="relative aspect-[4/5] w-full overflow-hidden rounded-2xl bg-muted">
                              <Image
                                src={item.imageSrc}
                                alt={item.imageAlt}
                                fill
                                loading="lazy"
                                sizes={IMAGE_SIZES}
                                className={`object-cover ${item.objectPosition}`}
                              />
                            </div>
                            <FeatureOverlayCard
                              featureId={item.id}
                              rootDomain={rootDomain}
                              className="relative z-10 mx-3 -mt-10 flex flex-col gap-3 rounded-xl bg-card p-4 shadow-overlay"
                            />
                          </div>
                        ) : null}
                      </div>
                    </AccordionPrimitive.Content>
                  </AccordionPrimitive.Item>
                );
              })}
            </AccordionPrimitive.Root>
          </div>
        </div>
      </div>
    </section>
  );
}
