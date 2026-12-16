import React from "react";
import Image from "next/image";
import type { DirectoryResult } from "./directory.server";
import { HomeBrandMarquee } from "./HomeBrandMarquee";
import { HomeFaq } from "./HomeFaq";
import { HomeFeatures } from "./HomeFeatures";
import { HomeHero } from "./HomeHero";
import { HomePinnedShop } from "./HomePinnedShop";
import { HomeSellerBento } from "./HomeSellerBento";
import { HomeShopsSection } from "./HomeShopsSection";
import { HomeStats } from "./HomeStats";
import { HomeStickyCta } from "./HomeStickyCta";
import { PLATFORM_CONTAINER } from "./platformStyles";
import { SubdomainPreview } from "./SubdomainPreview";

export interface PlatformHomeProps {
  directory: DirectoryResult;
  rootDomain: string;
}

const LAUNCH_STEPS = [
  { num: "01", title: "Thiết kế giao diện cửa hàng" },
  { num: "02", title: "Đăng bán sản phẩm" },
  { num: "03", title: "Nhận đơn và thanh toán VietQR" },
] as const;

const PANEL_IMAGE_SIZES = "(max-width: 1280px) calc(100vw - 2rem), 1216px";

export function PlatformHome({ directory, rootDomain }: PlatformHomeProps) {
  return (
    <div className="w-full overflow-x-clip bg-background text-foreground">
      {/* 1. Hero video tràn màn hình kéo lên dưới header trong suốt */}
      <HomeHero />

      {/* 2. Dải "Đang bán trên NexusMart" chạy vô tận */}
      <HomeBrandMarquee directory={directory} />

      {/* 3. Dải số liệu thật, đếm lên */}
      <HomeStats directory={directory} />

      {/* 4. Cửa hàng ghim */}
      <HomePinnedShop directory={directory} />

      {/* 5. Tính năng: accordion đổi ảnh (id="tinh-nang") */}
      <HomeFeatures rootDomain={rootDomain} />

      {/* 6. Kênh Người Bán: lưới bento tối có mini UI chuyển động (id="kenh-nguoi-ban") */}
      <HomeSellerBento />

      {/* 7. Cửa hàng đang bán: tên chữ lớn rê chuột đổi ảnh bìa (id="shop-directory") */}
      <HomeShopsSection directory={directory} />

      {/* 8. Câu hỏi thường gặp (id="cau-hoi") */}
      <HomeFaq />

      {/* 9. CTA cuối "Mở cửa hàng trong ba bước" */}
      <section
        data-home-final-cta=""
        className="bg-background pt-4 pb-20 md:pt-8 md:pb-28"
        aria-labelledby="platform-steps-heading"
      >
        <div className={PLATFORM_CONTAINER}>
          <div className="relative overflow-hidden rounded-2xl bg-foreground p-8 text-background md:p-16">
            <Image
              src="/atmosphere/cotton-jersey-drape.webp"
              alt=""
              fill
              loading="lazy"
              sizes={PANEL_IMAGE_SIZES}
              className="pointer-events-none object-cover object-center"
              aria-hidden="true"
            />
            <div
              className="pointer-events-none absolute inset-0 bg-foreground/75"
              aria-hidden="true"
            />

            <div className="relative z-10 flex flex-col gap-10 md:gap-12">
              <h2
                id="platform-steps-heading"
                className="max-w-2xl text-3xl leading-tight font-light tracking-tight text-background sm:text-4xl lg:text-5xl"
                data-reveal=""
              >
                Mở cửa hàng trong ba bước
              </h2>

              <ol
                className="grid grid-cols-1 gap-6 border-y border-background/20 py-8 md:grid-cols-3 md:gap-8"
                data-reveal="rows"
              >
                {LAUNCH_STEPS.map((step) => (
                  <li key={step.num} className="flex flex-col gap-2">
                    <span className="text-xs font-medium text-background tabular-nums">
                      {step.num}
                    </span>
                    <span className="text-lg font-normal text-background">{step.title}</span>
                  </li>
                ))}
              </ol>

              <div className="w-full max-w-xl">
                <SubdomainPreview rootDomain={rootDomain} />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Thanh "Mở cửa hàng" nổi dính đáy */}
      <HomeStickyCta />
    </div>
  );
}
