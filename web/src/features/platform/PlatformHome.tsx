import React from "react";
import Image from "next/image";
import Link from "next/link";
import {
  Check,
  ChevronDown,
  Clock,
  FileText,
  Gift,
  Globe,
  Heart,
  LayoutDashboard,
  MessageSquare,
  Package,
  RefreshCw,
  Search,
  Send,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Star,
  Store,
  Tag,
  Truck,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { formatVnd } from "@/lib/format";
import type { DirectoryResult } from "./directory.server";
import { PlatformGlobe } from "./PlatformGlobe";
import {
  PLATFORM_CONTAINER,
  PLATFORM_HERO_H1,
  PLATFORM_LEAD,
  PLATFORM_SECTION_H2,
  PLATFORM_SUB_H2,
} from "./platformStyles";
import { SHOWCASE_TEMPLATES } from "./showcaseTemplates";
import { SiteDirectorySection } from "./SiteDirectorySection";
import { StorefrontStageMini } from "./StorefrontStageMini";
import { SubdomainPreview } from "./SubdomainPreview";
import { VietQrSvg } from "./VietQrSvg";

export interface PlatformHomeProps {
  directory: DirectoryResult;
  rootDomain: string;
}

const SHIPPING_PROVINCES = [
  { name: "Hà Nội", active: false },
  { name: "Hải Phòng", active: false },
  { name: "Đà Nẵng", active: true },
  { name: "TP.HCM", active: false },
  { name: "Cần Thơ", active: false },
] as const;

const SHIPPING_FEE_ROWS = [
  { place: "Hà Nội · P. Hoàn Kiếm", feeVnd: 22000, active: false },
  { place: "Đà Nẵng · P. Hải Châu", feeVnd: 30000, active: true },
  { place: "TP.HCM · P. Bến Nghé", feeVnd: 22000, active: false },
  { place: "Cần Thơ · P. Ninh Kiều", feeVnd: 35000, active: false },
] as const;

const SCALE_CARDS = [
  {
    id: "starter-shop",
    title: "Cửa hàng mới khởi tạo",
    description: "Bắt đầu với danh mục gọn nhẹ, dễ dàng mở rộng khi lượng đơn tăng.",
    image: "/banners/campaign-green-fiber.jpg",
    alt: "Cuộn vải tự nhiên và mẫu sợi chuẩn bị cho cửa hàng mới bắt đầu",
  },
  {
    id: "fashion-brand",
    title: "Thương hiệu thời trang",
    description: "Duy trì nhận diện thương hiệu đồng nhất trên mọi trang sản phẩm.",
    image: "/banners/campaign-everyday.jpg",
    alt: "Trang phục thường ngày của thương hiệu thời trang Việt",
  },
  {
    id: "workshop",
    title: "Xưởng sản xuất",
    description: "Phân phối trực tiếp sản phẩm từ xưởng đến tay khách hàng.",
    image: "/banners/vietnam-workshop.jpg",
    alt: "Xưởng may Việt Nam kiểm tra chất liệu vải trên bàn cắt",
  },
] as const;

const STUDIO_SECTIONS = [
  { label: "Đầu trang", active: false },
  { label: "Ảnh bìa", active: true },
  { label: "Bộ sưu tập", active: false },
  { label: "Sản phẩm nổi bật", active: false },
  { label: "Chân trang", active: false },
] as const;

const WALL_ICONS: ReadonlyArray<LucideIcon> = [
  Package,
  Tag,
  Truck,
  Wallet,
  MessageSquare,
  Gift,
  FileText,
  RefreshCw,
  LayoutDashboard,
  Store,
  Shield,
  Clock,
  Sparkles,
  Search,
  Star,
  Heart,
];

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

export function PlatformHome({ directory, rootDomain }: PlatformHomeProps) {
  return (
    <div className="w-full overflow-x-clip bg-background text-foreground">
      {/* S1. Hero */}
      <section className="py-12 md:py-16 lg:py-24" aria-labelledby="platform-hero-heading">
        <div className={PLATFORM_CONTAINER}>
          <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12 lg:gap-12">
            <div className="flex flex-col items-start gap-6 lg:col-span-6">
              <h1 id="platform-hero-heading" className={PLATFORM_HERO_H1}>
                Cửa hàng mang tên bạn
              </h1>

              <p className="max-w-lg text-base leading-relaxed text-muted-foreground md:text-lg">
                Khởi tạo website cửa hàng mang tên thương hiệu. Giao diện tùy biến, tích hợp COD và
                VietQR.
              </p>

              <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row sm:items-center">
                <Button size="lg" asChild>
                  <Link href="/register?role=seller">Mở cửa hàng</Link>
                </Button>
                <Button variant="outline" size="lg" asChild>
                  <a href="#shop-directory">Xem danh sách cửa hàng</a>
                </Button>
              </div>
            </div>

            <div className="lg:col-span-6">
              <div className="relative aspect-[4/3] w-full overflow-hidden rounded-xl border border-border bg-card shadow-card">
                <Image
                  src="/banners/campaign-office.jpg"
                  alt="Chủ thương hiệu Việt trao đổi kế hoạch vận hành cửa hàng trực tuyến"
                  fill
                  priority
                  sizes="(max-width: 1024px) 92vw, 620px"
                  className="object-cover object-center"
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* S2. Danh sách cửa hàng */}
      <SiteDirectorySection directory={directory} />

      {/* S3. Thẻ Trợ lý AI */}
      <section
        className="border-t border-border bg-background py-12 md:py-16 lg:py-20"
        aria-labelledby="platform-ai-heading"
      >
        <div className={PLATFORM_CONTAINER}>
          <Card className="border border-border p-6 md:p-10" data-reveal="">
            <div className="grid grid-cols-1 items-center gap-8 lg:grid-cols-12 lg:gap-12">
              <div className="flex min-w-0 flex-col items-start gap-4 lg:col-span-6">
                <Badge variant="info" className="gap-1.5 px-3 py-1">
                  <Sparkles className="size-3.5" aria-hidden="true" />
                  <span>Trợ lý AI</span>
                </Badge>

                <h2 id="platform-ai-heading" className={PLATFORM_SECTION_H2}>
                  Trợ lý AI hỗ trợ khách hàng tức thì
                </h2>

                <p className={`${PLATFORM_LEAD} max-w-prose`}>
                  Giải đáp kích cỡ, chất liệu và tra cứu đơn hàng ngay trên website cửa hàng. Trợ lý
                  chỉ truy cập đúng phạm vi dữ liệu của khách hàng đang trò chuyện.
                </p>
              </div>

              <div
                className="flex flex-col gap-4 rounded-xl border border-border bg-muted p-4 sm:p-6 lg:col-span-6"
                role="img"
                aria-label="Minh họa Trợ lý AI giải đáp kích cỡ và chất liệu áo polo ngay trên website cửa hàng"
              >
                <div
                  className="max-w-xs self-start rounded-xl border border-border bg-card px-4 py-3 text-sm font-medium text-foreground shadow-card"
                  aria-hidden="true"
                >
                  Áo polo này còn size L không?
                </div>

                <div
                  className="flex items-center gap-3 self-start rounded-xl border border-border bg-card p-2.5 shadow-card"
                  aria-hidden="true"
                >
                  <div className="relative size-16 shrink-0 overflow-hidden rounded-md bg-muted">
                    <Image
                      src="/models/model-polo-xanh-da.jpg"
                      alt=""
                      fill
                      sizes="64px"
                      className="object-cover object-top"
                    />
                  </div>
                  <p className="text-xs font-medium text-foreground">Áo Polo Pique Xanh Đá</p>
                </div>

                <div
                  className="max-w-sm self-end rounded-xl bg-primary px-4 py-3 text-sm leading-relaxed text-primary-foreground shadow-card"
                  aria-hidden="true"
                >
                  Hiện còn size L màu xanh đá. Chất liệu cotton pique, phù hợp người 68–74 kg.
                </div>
              </div>
            </div>
          </Card>
        </div>
      </section>

      {/* S4. Một nền tảng vận hành trọn vẹn */}
      <section
        className="border-t border-border bg-muted py-12 md:py-16 lg:py-20"
        aria-labelledby="platform-all-in-one-heading"
      >
        <div className={`${PLATFORM_CONTAINER} flex flex-col gap-8`}>
          <h2 id="platform-all-in-one-heading" className={PLATFORM_SECTION_H2} data-reveal="">
            Một nền tảng vận hành trọn vẹn.
            <br />
            Không cần tích hợp rời rạc.
          </h2>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3" data-reveal="rows">
            {/* Card 1: Storefront preview */}
            <Card className="flex flex-col justify-between gap-0 overflow-hidden border border-border py-0">
              <div
                className="h-72 border-b border-border bg-muted p-4"
                role="img"
                aria-label="Minh họa trình chỉnh sửa giao diện với khối Ảnh bìa đang được chọn"
              >
                <StorefrontStageMini
                  template={SHOWCASE_TEMPLATES[0]}
                  variant="studio"
                  brandName="Phố Thời Trang"
                  headline="Áo khoác nhẹ giữa phố"
                  imageSrc="/models/model-ao-khoac-gio.jpg"
                  selectedLabel="Ảnh bìa"
                  decorative
                />
              </div>
              <div className="flex flex-col gap-1.5 p-5">
                <h3 className="text-sm font-semibold text-foreground">
                  Giao diện mang dấu ấn riêng
                </h3>
                <p className="text-sm text-muted-foreground">
                  8 mẫu chuyên nghiệp trong trình chỉnh sửa giao diện, xem trước bản nháp trước khi
                  xuất bản.
                </p>
              </div>
            </Card>

            {/* Card 2: Centralized order & modules */}
            <Card className="flex flex-col justify-between gap-0 overflow-hidden border border-border py-0">
              <div
                className="flex h-72 flex-col items-center justify-center gap-3 border-b border-border bg-muted p-4"
                role="img"
                aria-label="Minh họa thẻ xác nhận đơn hàng hoàn tất ở trung tâm cùng sáu phân hệ vận hành của Kênh Người Bán"
              >
                <div className="flex flex-wrap justify-center gap-1.5" aria-hidden="true">
                  <Badge variant="default">Thanh toán</Badge>
                  <Badge variant="secondary">Vận chuyển</Badge>
                  <Badge variant="secondary">Sản phẩm</Badge>
                  <Badge variant="secondary">Khách hàng</Badge>
                  <Badge variant="secondary">Tồn kho</Badge>
                  <Badge variant="secondary">Khuyến mãi</Badge>
                </div>

                <div
                  className="flex w-full max-w-xs flex-col gap-3 rounded-xl border border-border bg-card p-4 shadow-card"
                  aria-hidden="true"
                >
                  <div className="flex items-center gap-2.5">
                    <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-badge-success-bg text-badge-success-ink">
                      <Check className="size-4" />
                    </span>
                    <div>
                      <p className="text-xs font-semibold text-foreground">Cảm ơn bạn, Minh.</p>
                      <p className="text-xs text-muted-foreground">Chi tiết đơn hàng</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5 rounded-md bg-muted p-2">
                    <div className="relative size-10 shrink-0 overflow-hidden rounded-md bg-card">
                      <Image
                        src="/products/ao-polo-pique-xanh-da.png"
                        alt=""
                        fill
                        sizes="40px"
                        className="object-contain"
                      />
                    </div>
                    <div className="flex min-w-0 flex-col">
                      <p className="truncate text-xs font-medium text-foreground">
                        Áo Polo Pique Xanh Đá · Size L
                      </p>
                      <p
                        className="text-xs font-semibold text-brand tabular-nums"
                        data-demo-price=""
                      >
                        {formatVnd(299000)}
                      </p>
                    </div>
                  </div>

                  <div className="rounded-full bg-badge-success-bg px-3 py-1 text-center text-xs font-medium text-badge-success-ink">
                    Đơn hàng đã hoàn tất
                  </div>
                </div>
              </div>
              <div className="flex flex-col gap-1.5 p-5">
                <h3 className="text-sm font-semibold text-foreground">
                  Quản lý tập trung tại một nơi
                </h3>
                <p className="text-sm text-muted-foreground">
                  Đơn hàng, tồn kho, thanh toán và khuyến mãi đồng bộ trong Kênh Người Bán.
                </p>
              </div>
            </Card>

            {/* Card 3: Brand domain */}
            <Card className="flex flex-col justify-between gap-0 overflow-hidden border border-border py-0">
              <div
                className="flex h-72 items-center justify-center border-b border-border bg-muted p-5"
                role="img"
                aria-label="Minh họa tên miền phụ và tên miền riêng của website cửa hàng"
              >
                <div className="grid w-full max-w-xs grid-cols-2 gap-3" aria-hidden="true">
                  <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-border bg-card p-4 text-center shadow-card">
                    <Store className="size-5 text-brand" />
                    <span className="text-xs font-medium text-foreground">Cửa hàng</span>
                  </div>
                  <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-brand bg-card p-4 text-center shadow-card">
                    <Globe className="size-5 text-brand" />
                    <span className="text-xs font-medium text-foreground">Tên miền riêng</span>
                  </div>
                  <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-border bg-card p-4 text-center shadow-card">
                    <Shield className="size-5 text-brand" />
                    <span className="text-xs font-medium text-foreground">HTTPS</span>
                  </div>
                  <div className="flex items-center justify-center rounded-xl border border-border bg-card p-4 text-center shadow-card">
                    <span className="max-w-full truncate text-xs font-medium text-brand">
                      .{rootDomain}
                    </span>
                  </div>
                </div>
              </div>
              <div className="flex flex-col gap-1.5 p-5">
                <h3 className="text-sm font-semibold text-foreground">
                  Tên miền mang thương hiệu riêng
                </h3>
                <p className="text-sm text-muted-foreground">
                  Khởi tạo sẵn ten-cua-hang.{rootDomain} hoặc kết nối tên miền riêng của bạn.
                </p>
              </div>
            </Card>
          </div>
        </div>
      </section>

      {/* S5. Giao hàng khắp 34 tỉnh thành */}
      <section
        className="border-t border-border bg-background py-12 md:py-16 lg:py-20"
        aria-labelledby="platform-shipping-heading"
      >
        <div className={`${PLATFORM_CONTAINER} flex flex-col gap-8`}>
          <h2 id="platform-shipping-heading" className={PLATFORM_SECTION_H2} data-reveal="">
            Giao hàng khắp 34 tỉnh thành
          </h2>

          <Card className="border border-border bg-muted p-6 md:p-8" data-reveal="">
            <div
              className="grid grid-cols-1 items-center gap-6 lg:grid-cols-12"
              role="img"
              aria-label="Minh họa đơn hàng giao tới Đà Nẵng, danh sách tỉnh thành, bảng phí vận chuyển theo phường và trạng thái đang giao"
            >
              {/* Left: 5 province chips */}
              <div className="flex flex-wrap gap-2 lg:col-span-3 lg:flex-col" aria-hidden="true">
                {SHIPPING_PROVINCES.map((prov) => (
                  <span
                    key={prov.name}
                    className={`inline-flex items-center gap-2 rounded-md border px-3 py-2 text-sm whitespace-nowrap ${
                      prov.active
                        ? "border-brand bg-card font-semibold text-foreground shadow-card"
                        : "border-border bg-card/70 text-muted-foreground"
                    }`}
                  >
                    {prov.active ? (
                      <span className="size-2 shrink-0 rounded-full bg-brand" />
                    ) : null}
                    <span>{prov.name}</span>
                  </span>
                ))}
              </div>

              {/* Center: product card + order pill */}
              <div className="flex flex-col items-center gap-3 lg:col-span-4" aria-hidden="true">
                <div className="flex w-full max-w-60 flex-col gap-3 rounded-xl border border-border bg-card p-3 shadow-card">
                  <div className="relative aspect-[4/5] w-full overflow-hidden rounded-md bg-muted">
                    <Image
                      src="/models/model-short-linen-xam.jpg"
                      alt=""
                      fill
                      sizes="240px"
                      className="object-cover object-top"
                    />
                  </div>
                  <span className="flex h-9 items-center justify-center rounded-md bg-primary text-sm font-medium text-primary-foreground">
                    Mua ngay
                  </span>
                </div>

                <div className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3.5 py-1.5 text-xs font-medium whitespace-nowrap text-foreground shadow-card">
                  <span className="size-2 shrink-0 rounded-full bg-brand" />
                  <span className="tabular-nums" data-demo-price="">
                    Đơn hàng {formatVnd(349000)} · Đà Nẵng
                  </span>
                </div>
              </div>

              {/* Right: shipping fees table + delivery statuses */}
              <div className="lg:col-span-5" aria-hidden="true">
                <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 shadow-card">
                  <div className="inline-flex items-center gap-2 text-sm font-semibold text-foreground">
                    <Truck className="size-4 text-brand" />
                    <span>Phí vận chuyển</span>
                  </div>

                  <ul className="flex flex-col gap-2">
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
              </div>
            </div>

            <div className="mt-6 flex max-w-2xl flex-col gap-1.5 border-t border-border pt-6">
              <h3 className="text-base font-semibold text-foreground">
                Tính phí vận chuyển theo tỉnh và phường
              </h3>
              <p className="text-sm leading-relaxed text-muted-foreground">
                Khách hàng thấy phí vận chuyển ngay khi nhập địa chỉ. In nhãn và theo dõi hành trình
                giao hàng trong Kênh Người Bán.
              </p>
            </div>
          </Card>
        </div>
      </section>

      {/* S6. Phù hợp mọi quy mô */}
      <section
        className="border-t border-border bg-muted py-12 md:py-16 lg:py-20"
        aria-labelledby="platform-scale-heading"
      >
        <div className={`${PLATFORM_CONTAINER} flex flex-col gap-8`}>
          <h2
            id="platform-scale-heading"
            className={`${PLATFORM_SECTION_H2} max-w-2xl`}
            data-reveal=""
          >
            Phù hợp mọi quy mô, từ cửa hàng mới mở đến xưởng sản xuất
          </h2>

          <div className="grid grid-cols-1 gap-6 md:grid-cols-3" data-reveal="rows">
            {SCALE_CARDS.map((card) => (
              <Card key={card.id} className="gap-0 overflow-hidden border border-border py-0">
                <div className="relative aspect-[4/3] w-full overflow-hidden border-b border-border bg-muted">
                  <Image
                    src={card.image}
                    alt={card.alt}
                    fill
                    sizes="(max-width: 768px) 92vw, 404px"
                    className="object-cover object-center"
                  />
                </div>
                <div className="flex flex-col gap-1.5 p-5">
                  <h3 className="text-sm font-semibold text-foreground">{card.title}</h3>
                  <p className="text-sm text-muted-foreground">{card.description}</p>
                </div>
              </Card>
            ))}
          </div>

          <div className="flex justify-center pt-2">
            <Button size="lg" variant="outline" className="w-full sm:w-auto" asChild>
              <Link href="/register?role=seller">Mở cửa hàng</Link>
            </Button>
          </div>
        </div>
      </section>

      {/* S7. Kênh Người Bán đồng hành cùng AI */}
      <section
        className="border-t border-border bg-background py-12 md:py-16 lg:py-20"
        aria-labelledby="platform-seller-ai-heading"
      >
        <div className={`${PLATFORM_CONTAINER} flex flex-col gap-8`}>
          <h2 id="platform-seller-ai-heading" className={PLATFORM_SECTION_H2} data-reveal="">
            Kênh Người Bán đồng hành cùng AI
          </h2>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12" data-reveal="rows">
            {/* Wide card: Báo cáo AI */}
            <Card className="flex flex-col justify-between gap-0 overflow-hidden border border-border py-0 lg:col-span-7">
              <div
                className="flex flex-col justify-between gap-5 border-b border-border bg-muted p-6"
                role="img"
                aria-label="Minh họa ô hỏi Báo cáo AI bằng tiếng Việt về tỷ lệ hoàn hủy trong 30 ngày qua"
              >
                <div
                  className="flex flex-wrap items-center justify-between gap-4"
                  aria-hidden="true"
                >
                  <div className="flex items-center gap-2">
                    <div className="relative size-14 overflow-hidden rounded-md border border-border bg-card">
                      <Image
                        src="/models/model-ao-thun-oversize.jpg"
                        alt=""
                        fill
                        sizes="56px"
                        className="object-cover object-top"
                      />
                    </div>
                    <div className="relative size-14 overflow-hidden rounded-md border border-border bg-card">
                      <Image
                        src="/models/model-polo-kem.jpg"
                        alt=""
                        fill
                        sizes="56px"
                        className="object-cover object-top"
                      />
                    </div>
                    <div className="relative size-14 overflow-hidden rounded-md border border-border bg-card">
                      <Image
                        src="/products/quan-jogger-tech-den.png"
                        alt=""
                        fill
                        sizes="56px"
                        className="object-contain"
                      />
                    </div>
                  </div>

                  <div className="flex flex-col gap-2 rounded-xl border border-border bg-card px-4 py-3 shadow-card">
                    <span className="text-xs font-medium text-muted-foreground">
                      Doanh thu 30 ngày
                    </span>
                    <div className="flex h-8 items-end gap-1.5">
                      <span className="h-2/5 w-2.5 rounded-sm bg-brand/60" />
                      <span className="h-3/5 w-2.5 rounded-sm bg-brand/70" />
                      <span className="h-1/2 w-2.5 rounded-sm bg-brand/70" />
                      <span className="h-4/5 w-2.5 rounded-sm bg-brand/85" />
                      <span className="h-full w-2.5 rounded-sm bg-brand" />
                    </div>
                  </div>
                </div>

                <div
                  className="flex flex-col gap-4 rounded-xl border border-border bg-card p-5 shadow-card"
                  aria-hidden="true"
                >
                  <p className="text-sm font-medium text-foreground">
                    Sản phẩm nào có tỷ lệ hoàn hủy cao nhất trong 30 ngày qua?
                  </p>
                  <div className="flex items-center justify-between">
                    <span className="inline-flex size-8 items-center justify-center rounded-full bg-badge-info-bg text-brand">
                      <Sparkles className="size-4" />
                    </span>
                    <span className="inline-flex size-9 items-center justify-center rounded-full bg-primary text-primary-foreground">
                      <Send className="size-4" />
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex flex-col gap-1.5 p-6">
                <h3 className="inline-flex items-center gap-2 text-sm font-semibold text-foreground">
                  <span>Báo cáo AI cho người bán</span>
                  <Sparkles className="size-4 shrink-0 text-brand" aria-hidden="true" />
                </h3>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  Đặt câu hỏi bằng tiếng Việt về doanh thu, đơn hàng và tỷ lệ hoàn hủy, nhận phân
                  tích từ dữ liệu thực tế của cửa hàng.
                </p>
              </div>
            </Card>

            {/* Narrow card: Tin nhắn với khách hàng */}
            <Card className="flex flex-col justify-between gap-0 overflow-hidden border border-border py-0 lg:col-span-5">
              <div
                className="flex flex-1 items-center justify-center border-b border-border bg-muted p-6"
                role="img"
                aria-label="Minh họa khung tin nhắn hai chiều giữa khách hàng và người bán trong Kênh Người Bán"
              >
                <div className="flex w-full flex-col gap-3" aria-hidden="true">
                  <div className="max-w-xs self-start rounded-xl border border-border bg-card px-4 py-3 text-sm text-foreground shadow-card">
                    Cho tôi hỏi đơn hàng áo polo đã được bàn giao đơn vị vận chuyển chưa?
                  </div>
                  <div className="max-w-xs self-end rounded-xl bg-brand px-4 py-3 text-sm text-brand-foreground shadow-card">
                    Đơn hàng đã bàn giao đơn vị vận chuyển lúc 14:00, dự kiến giao ngày mai.
                  </div>
                  <div className="max-w-xs self-start rounded-xl border border-border bg-card px-4 py-3 text-sm text-foreground shadow-card">
                    Cảm ơn cửa hàng đã hỗ trợ nhanh.
                  </div>
                </div>
              </div>

              <div className="flex flex-col gap-1.5 p-6">
                <h3 className="text-sm font-semibold text-foreground">Tin nhắn với khách hàng</h3>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  Phản hồi tin nhắn của khách hàng tập trung ngay trong Kênh Người Bán.
                </p>
              </div>
            </Card>
          </div>
        </div>
      </section>

      {/* S8. Đầy đủ công cụ vận hành cửa hàng */}
      <section
        className="border-t border-border bg-muted py-12 md:py-16 lg:py-20"
        aria-labelledby="platform-tools-heading"
      >
        <div className={PLATFORM_CONTAINER}>
          <div className="grid grid-cols-1 items-center gap-8 lg:grid-cols-12 lg:gap-12">
            <div className="flex min-w-0 flex-col gap-4 lg:col-span-5" data-reveal="">
              <h2 id="platform-tools-heading" className={PLATFORM_SECTION_H2}>
                Đầy đủ công cụ vận hành cửa hàng
              </h2>
              <p className={`${PLATFORM_LEAD} max-w-prose`}>
                Sản phẩm, nhập CSV, tồn kho, đơn hàng, in vận đơn, trả hàng/hoàn tiền, mã giảm giá,
                Flash Sale và báo cáo. Tích hợp sẵn trong Kênh Người Bán.
              </p>
            </div>

            <div className="grid grid-cols-4 gap-3 sm:grid-cols-8 lg:col-span-7" aria-hidden="true">
              {WALL_ICONS.map((Icon, idx) => (
                <div
                  key={idx}
                  className="flex aspect-square items-center justify-center rounded-xl border border-border bg-card text-brand shadow-card"
                >
                  <Icon className="size-5" />
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* S9. Thiết kế website */}
      <section
        className="border-t border-border bg-background py-12 md:py-16 lg:py-20"
        aria-labelledby="platform-studio-heading"
      >
        <div className={`${PLATFORM_CONTAINER} flex flex-col gap-8`}>
          <div className="flex flex-col gap-3" data-reveal="">
            <h2 id="platform-studio-heading" className={PLATFORM_SECTION_H2}>
              Tùy chỉnh giao diện.
              <br />
              Không cần lập trình.
            </h2>
            <p className={`${PLATFORM_LEAD} max-w-2xl`}>
              Trình chỉnh sửa giao diện cung cấp 8 mẫu thiết kế. Chỉnh sửa bản nháp, xem trước, xuất
              bản và khôi phục phiên bản cũ linh hoạt, đồng thời quản lý tên miền riêng tại một nơi.
            </p>
          </div>

          <Card
            className="border border-border bg-muted p-4 sm:p-6 lg:p-8"
            role="img"
            aria-label="Minh họa trình chỉnh sửa giao diện ở trạng thái bản nháp gồm danh sách khối bên trái và khung xem trước website bên phải"
            data-reveal="scale"
          >
            <div className="flex flex-wrap items-center gap-2" aria-hidden="true">
              <Badge variant="outline" className="gap-1.5 bg-card px-3 py-1 text-foreground">
                <span className="size-1.5 rounded-full bg-brand" />
                Chọn mẫu giao diện
              </Badge>
              <Badge variant="outline" className="gap-1.5 bg-card px-3 py-1 text-foreground">
                <span className="size-1.5 rounded-full bg-brand" />
                Xem trước rồi xuất bản
              </Badge>
              <Badge variant="outline" className="gap-1.5 bg-card px-3 py-1 text-foreground">
                <span className="size-1.5 rounded-full bg-brand" />
                Khôi phục phiên bản cũ
              </Badge>
            </div>

            <div
              className="overflow-hidden rounded-xl border border-border bg-card shadow-card"
              aria-hidden="true"
            >
              <div className="flex items-center justify-between border-b border-border bg-muted px-4 py-3">
                <div className="inline-flex items-center gap-1.5">
                  <span className="size-2.5 rounded-full bg-border" />
                  <span className="size-2.5 rounded-full bg-border" />
                  <span className="size-2.5 rounded-full bg-border" />
                </div>
                <span className="text-xs font-medium text-muted-foreground">
                  Thiết kế website · Bản nháp
                </span>
                <SlidersHorizontal className="size-4 text-brand" />
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-[220px_minmax(0,1fr)]">
                <div className="flex flex-col gap-3 border-b border-border bg-card p-4 lg:border-r lg:border-b-0">
                  <p className="text-xs font-medium text-muted-foreground">Bố cục trang chủ</p>
                  <ul className="flex flex-wrap gap-1.5 lg:flex-col">
                    {STUDIO_SECTIONS.map((item) => (
                      <li
                        key={item.label}
                        className={`flex items-center gap-2 rounded-md px-3 py-2 text-sm ${
                          item.active
                            ? "bg-secondary font-medium text-foreground"
                            : "text-muted-foreground"
                        }`}
                      >
                        <span
                          className={`size-1.5 flex-none rounded-full ${
                            item.active ? "bg-brand" : "bg-muted-foreground/50"
                          }`}
                        />
                        <span>{item.label}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="flex min-h-80 bg-muted p-4">
                  <StorefrontStageMini
                    template={SHOWCASE_TEMPLATES[3]}
                    variant="studio"
                    selectedLabel="Ảnh bìa"
                    decorative
                  />
                </div>
              </div>
            </div>
          </Card>
        </div>
      </section>

      {/* S10. Thanh toán */}
      <section
        className="border-t border-border bg-muted py-12 md:py-16 lg:py-20"
        aria-labelledby="platform-payment-heading"
      >
        <div className={`${PLATFORM_CONTAINER} flex flex-col gap-10`}>
          <h2
            id="platform-payment-heading"
            className={`${PLATFORM_SECTION_H2} mx-auto max-w-2xl text-center`}
            data-reveal=""
          >
            Tối ưu thanh toán cho khách hàng Việt Nam
          </h2>

          <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12 lg:gap-12">
            <div className="flex min-w-0 flex-col gap-6 lg:col-span-5" data-reveal="">
              <h3 className={PLATFORM_SUB_H2}>Thanh toán thuận tiện cho khách hàng Việt</h3>

              <div className="grid grid-cols-2 gap-6 border-t border-border pt-6">
                <div className="flex flex-col justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-brand">
                    <Truck className="size-4 shrink-0" aria-hidden="true" />
                    <span>Thu hộ khi giao hàng</span>
                  </span>
                  <span className="text-2xl font-semibold tracking-tight text-foreground md:text-3xl">
                    COD
                  </span>
                </div>

                <div className="flex flex-col justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-brand">
                    <Check className="size-4 shrink-0" aria-hidden="true" />
                    <span>Tự động xác nhận thanh toán</span>
                  </span>
                  <span className="text-2xl font-semibold tracking-tight text-foreground md:text-3xl">
                    VietQR
                  </span>
                </div>
              </div>

              <p className="max-w-prose border-l-2 border-brand pl-4 text-sm leading-relaxed text-muted-foreground md:text-base">
                Khách hàng thanh toán khi nhận hàng (COD) hoặc chuyển khoản quét mã VietQR. Hệ thống
                tự động xác nhận giao dịch ngay khi nhận thanh toán, giảm thao tác đối soát thủ
                công.
              </p>
            </div>

            <div
              className="lg:col-span-7"
              role="img"
              aria-label="Minh họa trang thanh toán tóm tắt đơn hàng với lựa chọn COD và mã VietQR"
              data-reveal="scale"
            >
              <Card
                className="mx-auto w-full max-w-lg border border-border p-5 sm:p-6"
                aria-hidden="true"
              >
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-sm font-semibold text-foreground">Tóm tắt đơn hàng</span>
                  <span className="text-xs text-muted-foreground tabular-nums">2 sản phẩm</span>
                </div>

                <ul className="flex flex-col gap-2">
                  <li className="flex items-baseline justify-between gap-3 text-sm text-foreground">
                    <span>Áo Polo Pique Xanh Đá · Size L</span>
                    <span className="tabular-nums" data-demo-price="">
                      {formatVnd(299000)}
                    </span>
                  </li>
                  <li className="flex items-baseline justify-between gap-3 text-sm text-foreground">
                    <span>Quần Short Daily Be · Size 31</span>
                    <span className="tabular-nums" data-demo-price="">
                      {formatVnd(249000)}
                    </span>
                  </li>
                  <li className="flex items-baseline justify-between gap-3 text-sm text-muted-foreground">
                    <span>Phí vận chuyển (Hà Nội)</span>
                    <span className="tabular-nums" data-demo-price="">
                      {formatVnd(22000)}
                    </span>
                  </li>
                </ul>

                <div className="flex items-baseline justify-between gap-3 rounded-md bg-muted px-4 py-3 text-sm font-semibold text-foreground">
                  <span>Tổng thanh toán</span>
                  <span className="text-base font-bold tabular-nums" data-demo-price="">
                    {formatVnd(570000)}
                  </span>
                </div>

                <div className="flex flex-col gap-2">
                  <div className="flex items-center gap-3 rounded-md border border-border bg-card px-4 py-3 text-sm font-medium text-muted-foreground">
                    <span className="inline-block size-4 shrink-0 rounded-full border-2 border-input" />
                    <span>COD · Thanh toán khi nhận hàng</span>
                  </div>
                  <div className="flex items-center gap-3 rounded-md border border-brand bg-badge-info-bg/40 px-4 py-3 text-sm font-medium text-foreground">
                    <span className="inline-block size-4 shrink-0 rounded-full border-4 border-brand bg-card" />
                    <span>VietQR · Chuyển khoản quét mã</span>
                  </div>
                </div>

                <div className="flex flex-col items-start gap-4 rounded-xl border border-border bg-muted p-4 sm:flex-row sm:items-center">
                  <div className="shrink-0 rounded-md border border-border bg-card p-2">
                    <VietQrSvg size={96} className="block size-24" decorative />
                  </div>
                  <div className="flex min-w-0 flex-col items-start gap-2">
                    <Badge variant="success">
                      <Check className="size-3.5" />
                      <span>Tự động xác nhận</span>
                    </Badge>
                    <p className="text-sm text-muted-foreground">
                      Quét mã bằng ứng dụng ngân hàng để hoàn tất đơn hàng{" "}
                      <span className="font-medium text-foreground tabular-nums" data-demo-price="">
                        {formatVnd(570000)}
                      </span>
                      .
                    </p>
                  </div>
                </div>
              </Card>
            </div>
          </div>
        </div>
      </section>

      {/* S10b. Quả địa cầu */}
      <section
        className="border-t border-border bg-background py-12 md:py-16 lg:py-20"
        aria-labelledby="platform-globe-heading"
      >
        <div className={PLATFORM_CONTAINER}>
          <div className="grid grid-cols-1 items-center gap-8 lg:grid-cols-12 lg:gap-12">
            <div className="min-w-0 lg:col-span-7">
              <PlatformGlobe className="w-full" />
            </div>

            <div
              className="order-first flex min-w-0 flex-col gap-4 lg:order-none lg:col-span-5"
              data-reveal=""
            >
              <h2 id="platform-globe-heading" className={PLATFORM_SECTION_H2}>
                Ổn định khi lưu lượng cao.
                <br />
                Chính xác từng đơn hàng.
              </h2>
              <p className={`${PLATFORM_LEAD} max-w-prose`}>
                Flash Sale và mã giảm giá trừ suất tức thời khi đặt hàng, tồn kho được giữ chính xác
                theo từng SKU, ngăn ngừa bán vượt tồn ngay cả trong khung giờ cao điểm.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* S11. FAQ */}
      <section
        className="border-t border-border bg-muted py-12 md:py-16 lg:py-20"
        aria-labelledby="platform-faq-heading"
      >
        <div className={PLATFORM_CONTAINER}>
          <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-12 lg:gap-12">
            <div className="lg:sticky lg:top-24 lg:col-span-4">
              <h2 id="platform-faq-heading" className={PLATFORM_SECTION_H2} data-reveal="">
                Câu hỏi thường gặp
              </h2>
            </div>

            <Card
              className="gap-0 border border-border px-5 py-1 sm:px-6 lg:col-span-8"
              data-reveal="rows"
            >
              {PLATFORM_FAQS.map((item) => (
                <details
                  key={item.id}
                  name="platform-faq"
                  className="group border-b border-border last:border-b-0"
                >
                  <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 py-4 [&::-webkit-details-marker]:hidden">
                    <span className="text-base font-medium text-foreground transition-colors group-hover:text-brand">
                      {item.question}
                    </span>
                    <ChevronDown
                      className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180"
                      aria-hidden="true"
                    />
                  </summary>
                  <div className="pb-5 pr-6">
                    <p className="max-w-prose text-sm leading-relaxed text-muted-foreground">
                      {item.answer}
                    </p>
                  </div>
                </details>
              ))}
            </Card>
          </div>
        </div>
      </section>

      {/* S12. Khởi tạo website trong ba bước */}
      <section
        className="border-t border-border bg-background py-12 md:py-16 lg:py-20"
        aria-labelledby="platform-steps-heading"
      >
        <div className={`${PLATFORM_CONTAINER} flex flex-col gap-10`}>
          <h2
            id="platform-steps-heading"
            className={`${PLATFORM_SECTION_H2} mx-auto max-w-2xl text-center`}
            data-reveal=""
          >
            Khởi tạo website trong ba bước
          </h2>

          <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12 lg:gap-12">
            <div className="grid grid-cols-2 items-start gap-4 lg:col-span-5" data-reveal="rows">
              <div className="relative aspect-[3/4] w-full overflow-hidden rounded-xl border border-border bg-card shadow-card">
                <Image
                  src="/models/model-ao-thun-trang.jpg"
                  alt="Sản phẩm áo thun cotton trưng bày trên cửa hàng trực tuyến"
                  fill
                  sizes="(max-width: 900px) 46vw, 280px"
                  className="object-cover object-top"
                />
              </div>
              <div className="relative mt-8 aspect-[3/4] w-full overflow-hidden rounded-xl border border-border bg-card shadow-card sm:mt-12">
                <Image
                  src="/banners/fabric-closeup.jpg"
                  alt="Bề mặt vải dệt tinh chọn của sản phẩm Việt"
                  fill
                  sizes="(max-width: 900px) 46vw, 280px"
                  className="object-cover object-center"
                />
              </div>
            </div>

            <div className="flex min-w-0 flex-col gap-8 lg:col-span-7">
              <ol
                className="flex flex-col divide-y divide-border rounded-xl border border-border bg-card px-5 shadow-card sm:px-6"
                data-reveal="rows"
              >
                {LAUNCH_STEPS.map((step) => (
                  <li key={step.num} className="flex items-baseline gap-4 py-5">
                    <span className="w-7 shrink-0 text-sm font-semibold text-brand tabular-nums">
                      {step.num}
                    </span>
                    <span className="text-lg font-semibold text-foreground md:text-xl">
                      {step.title}
                    </span>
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
