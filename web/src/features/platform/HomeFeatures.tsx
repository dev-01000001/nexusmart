import React from "react";
import Image from "next/image";
import { Check, Globe, Lock, Truck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { formatVnd } from "@/lib/format";
import { HOME_SECTION_H2, PLATFORM_CONTAINER } from "./platformStyles";
import { VietQrSvg } from "./VietQrSvg";

export interface HomeFeaturesProps {
  rootDomain: string;
}

const SHIPPING_FEE_ROWS = [
  { place: "Hà Nội · Phường Hoàn Kiếm", feeVnd: 22000, active: false },
  { place: "Đà Nẵng · Phường Hải Châu", feeVnd: 30000, active: true },
  { place: "TP.HCM · Phường Bến Nghé", feeVnd: 22000, active: false },
  { place: "Cần Thơ · Phường Ninh Kiều", feeVnd: 35000, active: false },
] as const;

const PLATE_CLS =
  "flex min-h-80 items-center justify-center rounded-2xl bg-muted p-6 sm:min-h-96 sm:p-8";

const FEATURE_TITLE_CLS = "text-xl font-medium tracking-tight text-foreground md:text-2xl";

const FEATURE_DESC_CLS = "max-w-lg text-sm leading-relaxed text-muted-foreground md:text-base";

export function HomeFeatures({ rootDomain }: HomeFeaturesProps) {
  return (
    <section className="bg-background py-20 md:py-28" aria-labelledby="platform-features-heading">
      <div className={`${PLATFORM_CONTAINER} flex flex-col gap-12 md:gap-16`}>
        <h2
          id="platform-features-heading"
          className={`${HOME_SECTION_H2} max-w-2xl text-foreground`}
          data-reveal=""
        >
          Mọi thứ để bán hàng trên website của riêng bạn
        </h2>

        <div className="grid grid-cols-1 gap-x-8 gap-y-12 md:grid-cols-2" data-reveal="rows">
          {/* 1. Website & tên miền riêng */}
          <div className="flex min-w-0 flex-col gap-5">
            <div
              className={PLATE_CLS}
              role="img"
              aria-label="Minh họa tên miền phụ kèm chứng chỉ HTTPS và tùy chọn kết nối tên miền riêng"
            >
              <div className="flex w-full max-w-sm flex-col gap-3" aria-hidden="true">
                <div className="flex flex-col gap-3 rounded-xl bg-card p-4 shadow-card">
                  <div className="flex items-center justify-between gap-2 rounded-md bg-muted px-3 py-2.5">
                    <span className="inline-flex min-w-0 items-center gap-2 text-sm font-medium text-foreground">
                      <Lock className="size-3.5 shrink-0 text-brand" />
                      <span className="truncate">
                        <span>ten-cua-hang</span>
                        <span className="text-muted-foreground">.{rootDomain}</span>
                      </span>
                    </span>
                    <Badge variant="success">HTTPS</Badge>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span>Tên miền phụ khởi tạo sẵn</span>
                    <span className="font-medium text-brand">Đang hoạt động</span>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3 rounded-xl bg-card px-4 py-3.5 shadow-card">
                  <span className="inline-flex min-w-0 items-center gap-2.5 text-sm font-medium text-foreground">
                    <Globe className="size-4 shrink-0 text-brand" />
                    <span className="truncate">Kết nối tên miền riêng</span>
                  </span>
                  <Badge variant="info">Đã xác minh</Badge>
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <h3 className={FEATURE_TITLE_CLS}>Website và tên miền riêng</h3>
              <p className={FEATURE_DESC_CLS}>
                Khởi tạo sẵn <span>ten-cua-hang</span>
                <span>.{rootDomain}</span> kèm chứng chỉ HTTPS, hoặc kết nối tên miền riêng mang
                thương hiệu của bạn.
              </p>
            </div>
          </div>

          {/* 2. Thanh toán COD và VietQR */}
          <div className="flex min-w-0 flex-col gap-5">
            <div
              className={PLATE_CLS}
              role="img"
              aria-label="Minh họa tóm tắt đơn hàng với thanh toán tiền mặt COD và mã VietQR tự động xác nhận"
            >
              <div
                className="flex w-full max-w-sm flex-col gap-3 rounded-xl bg-card p-5 shadow-card"
                aria-hidden="true"
              >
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

                <div className="flex items-center gap-4 border-t border-border pt-3">
                  <div className="shrink-0 rounded-md border border-border bg-card p-1.5">
                    <VietQrSvg size={72} className="block size-16" decorative />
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
            </div>

            <div className="flex flex-col gap-2">
              <h3 className={FEATURE_TITLE_CLS}>Thanh toán COD và VietQR</h3>
              <p className={FEATURE_DESC_CLS}>
                Tích hợp sẵn thu hộ khi nhận hàng (COD) và chuyển khoản quét mã VietQR tự động xác
                nhận giao dịch.
              </p>
            </div>
          </div>

          {/* 3. Phí vận chuyển theo tỉnh và phường */}
          <div className="flex min-w-0 flex-col gap-5">
            <div
              className={PLATE_CLS}
              role="img"
              aria-label="Minh họa bảng phí vận chuyển theo tỉnh và phường tại 34 tỉnh thành cùng trạng thái đang giao"
            >
              <div
                className="flex w-full max-w-sm flex-col gap-3 rounded-xl bg-card p-5 shadow-card"
                aria-hidden="true"
              >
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

            <div className="flex flex-col gap-2">
              <h3 className={FEATURE_TITLE_CLS}>Phí vận chuyển theo tỉnh và phường</h3>
              <p className={FEATURE_DESC_CLS}>
                Khách hàng thấy phí vận chuyển 34 tỉnh thành ngay khi nhập địa chỉ và theo dõi trạng
                thái giao hàng trực tiếp.
              </p>
            </div>
          </div>

          {/* 4. Trợ lý AI cho khách hàng */}
          <div className="flex min-w-0 flex-col gap-5">
            <div
              className={PLATE_CLS}
              role="img"
              aria-label="Minh họa Trợ lý AI tư vấn kích cỡ và chất liệu áo polo ngay trên website cửa hàng"
            >
              <div className="flex w-full max-w-sm flex-col gap-3" aria-hidden="true">
                <div className="max-w-xs self-start rounded-xl bg-card px-4 py-3 text-sm font-medium text-foreground shadow-card">
                  Áo polo này còn cỡ L không?
                </div>

                <div className="flex items-center gap-3 self-start rounded-xl bg-card p-2.5 shadow-card">
                  <div className="relative size-14 shrink-0 overflow-hidden rounded-md bg-muted">
                    <Image
                      src="/models/model-polo-xanh-da.jpg"
                      alt=""
                      fill
                      sizes="56px"
                      className="object-cover object-top"
                    />
                  </div>
                  <p className="pr-2 text-xs font-medium text-foreground">Áo Polo Pique Xanh Đá</p>
                </div>

                <div className="max-w-xs self-end rounded-xl bg-primary px-4 py-3 text-sm leading-relaxed text-primary-foreground shadow-card">
                  Hiện còn cỡ L màu xanh đá. Chất liệu vải cá sấu, phù hợp người 68–74 kg.
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <h3 className={FEATURE_TITLE_CLS}>Trợ lý AI cho khách hàng</h3>
              <p className={FEATURE_DESC_CLS}>
                Giải đáp kích cỡ, chất liệu và tra cứu đơn hàng ngay trên website cửa hàng, chỉ truy
                cập đúng phạm vi dữ liệu của khách hàng đang nhắn tin.
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
