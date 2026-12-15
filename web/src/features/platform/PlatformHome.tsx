import React from "react";
import Image from "next/image";
import { ChevronDown, MessageSquare, Package, Sparkles } from "lucide-react";
import type { DirectoryResult } from "./directory.server";
import { HomeFeatures } from "./HomeFeatures";
import { HomeHero } from "./HomeHero";
import { HomePinnedShop } from "./HomePinnedShop";
import { HomeShopsSection } from "./HomeShopsSection";
import { HOME_SECTION_H2, PLATFORM_CONTAINER } from "./platformStyles";
import { SubdomainPreview } from "./SubdomainPreview";

export interface PlatformHomeProps {
  directory: DirectoryResult;
  rootDomain: string;
}

const SELLER_CAPABILITIES = [
  {
    id: "operations",
    icon: Package,
    title: "Đơn hàng, tồn kho và khuyến mãi",
    description:
      "Quản lý đơn hàng, tồn kho theo từng SKU, mã giảm giá và Flash Sale. In vận đơn ngay trong Kênh Người Bán.",
  },
  {
    id: "ai-reports",
    icon: Sparkles,
    title: "Báo cáo AI bằng tiếng Việt",
    description:
      "Đặt câu hỏi trực tiếp bằng tiếng Việt về doanh thu, đơn hàng và tỷ lệ hoàn hủy từ dữ liệu thực tế của cửa hàng.",
  },
  {
    id: "messages",
    icon: MessageSquare,
    title: "Tin nhắn với khách hàng",
    description: "Nhận và phản hồi hội thoại từ khách hàng tập trung ngay trong Kênh Người Bán.",
  },
] as const;

const PLATFORM_FAQS = [
  {
    id: "diff",
    question: "NexusMart khác gì sàn thương mại điện tử?",
    answer:
      "Mỗi thương hiệu sở hữu website riêng, giao diện riêng và tập khách hàng riêng, không hiển thị sản phẩm đối thủ trên trang bán hàng của bạn.",
  },
  {
    id: "buyer",
    question: "Khách hàng mua sắm và theo dõi đơn hàng ở đâu?",
    answer:
      "Khách hàng truy cập trực tiếp website của từng cửa hàng từ danh sách cửa hàng. Giỏ hàng, thanh toán và tra cứu đơn hàng được tách bạch theo từng cửa hàng.",
  },
  {
    id: "theme",
    question: "Có thể thay đổi giao diện sau khi xuất bản không?",
    answer:
      "Có. Bạn chỉnh sửa trên bản nháp, xem trước rồi xuất bản phiên bản mới, đồng thời có thể khôi phục phiên bản cũ bất cứ lúc nào.",
  },
  {
    id: "payment",
    question: "Website cửa hàng hỗ trợ những phương thức thanh toán nào?",
    answer:
      "Mỗi cửa hàng tích hợp sẵn thanh toán khi nhận hàng (COD) và chuyển khoản VietQR tự động xác nhận trạng thái giao dịch.",
  },
  {
    id: "directory",
    question: "Khi nào cửa hàng hiển thị trong danh sách cửa hàng?",
    answer:
      "Ngay khi hồ sơ cửa hàng được duyệt và bạn chọn Xuất bản trong Kênh Người Bán. Website ở trạng thái bản nháp hoặc tạm khóa sẽ tự động ẩn.",
  },
] as const;

const LAUNCH_STEPS = [
  { num: "01", title: "Thiết kế giao diện cửa hàng" },
  { num: "02", title: "Đăng bán sản phẩm" },
  { num: "03", title: "Nhận đơn và thanh toán VietQR" },
] as const;

const PANEL_IMAGE_SIZES = "(max-width: 1280px) calc(100vw - 2rem), 1216px";

export function PlatformHome({ directory, rootDomain }: PlatformHomeProps) {
  return (
    <div className="w-full overflow-x-clip bg-background text-foreground">
      {/* 1. Hero video tràn màn hình + dải thương hiệu đang bán */}
      <HomeHero directory={directory} />

      {/* 2. Dải cửa hàng ghim */}
      <HomePinnedShop directory={directory} />

      {/* 3. Tính năng (4 hàng ảnh thật zig-zag có mảnh UI nổi) */}
      <HomeFeatures rootDomain={rootDomain} />

      {/* 4. Kênh Người Bán (tấm ảnh tối trong container) */}
      <section className="bg-background py-20 md:py-28" aria-labelledby="platform-seller-heading">
        <div className={PLATFORM_CONTAINER}>
          <div className="relative flex flex-col justify-between gap-12 overflow-hidden rounded-2xl bg-foreground p-8 text-background md:p-12 lg:min-h-140 lg:p-16">
            <Image
              src="/banners/campaign-green-fiber.jpg"
              alt=""
              fill
              sizes={PANEL_IMAGE_SIZES}
              className="pointer-events-none object-cover object-center"
              aria-hidden="true"
            />
            <div
              className="pointer-events-none absolute inset-0 bg-foreground/75"
              aria-hidden="true"
            />

            <h2
              id="platform-seller-heading"
              className={`${HOME_SECTION_H2} relative z-10 max-w-2xl text-background`}
              data-reveal=""
            >
              Vận hành gọn trong Kênh Người Bán
            </h2>

            <div
              className="relative z-10 grid grid-cols-1 gap-8 border-t border-background/20 pt-8 md:grid-cols-3 md:gap-10"
              data-reveal="rows"
            >
              {SELLER_CAPABILITIES.map(({ id, icon: Icon, title, description }) => (
                <div key={id} className="flex min-w-0 flex-col gap-4">
                  <span className="inline-flex size-11 items-center justify-center rounded-full border border-background/30 text-background">
                    <Icon className="size-5" aria-hidden="true" />
                  </span>
                  <div className="flex flex-col gap-2">
                    <h3 className="text-lg font-medium tracking-tight text-background">{title}</h3>
                    <p className="text-sm leading-relaxed text-background">{description}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* 5. Cửa hàng đang bán (dải tối, id="shop-directory") */}
      <HomeShopsSection directory={directory} />

      {/* 6. Câu hỏi thường gặp */}
      <section className="bg-background py-20 md:py-28" aria-labelledby="platform-faq-heading">
        <div className={PLATFORM_CONTAINER}>
          <div className="grid grid-cols-1 items-start gap-10 lg:grid-cols-12 lg:gap-12">
            <div className="lg:sticky lg:top-24 lg:col-span-4">
              <h2
                id="platform-faq-heading"
                className={`${HOME_SECTION_H2} text-foreground`}
                data-reveal=""
              >
                Câu hỏi thường gặp
              </h2>
            </div>

            <div className="border-t border-border lg:col-span-8" data-reveal="rows">
              {PLATFORM_FAQS.map((item) => (
                <details key={item.id} name="platform-faq" className="group border-b border-border">
                  <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 py-5 [&::-webkit-details-marker]:hidden">
                    <span className="text-base font-medium text-foreground transition-colors group-hover:text-brand">
                      {item.question}
                    </span>
                    <ChevronDown
                      className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180"
                      aria-hidden="true"
                    />
                  </summary>
                  <div className="pr-6 pb-5">
                    <p className="max-w-prose text-sm leading-relaxed text-muted-foreground">
                      {item.answer}
                    </p>
                  </div>
                </details>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* 7. CTA cuối (tấm ảnh tối trong container) */}
      <section
        className="bg-background pt-4 pb-20 md:pt-8 md:pb-28"
        aria-labelledby="platform-steps-heading"
      >
        <div className={PLATFORM_CONTAINER}>
          <div className="relative overflow-hidden rounded-2xl bg-foreground p-8 text-background md:p-16">
            <Image
              src="/atmosphere/cotton-jersey-drape.webp"
              alt=""
              fill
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
    </div>
  );
}
