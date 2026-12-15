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

const ROW_TITLE_CLS =
  "text-3xl leading-tight font-normal tracking-tight text-foreground md:text-4xl";

const ROW_DESC_CLS = "max-w-lg text-base leading-relaxed text-muted-foreground md:text-lg";

const CHECK_LIST_CLS =
  "flex flex-col gap-3 pt-1 text-sm leading-relaxed text-foreground md:text-base";

const CHECK_ITEM_CLS = "flex items-start gap-3";

const CHECK_ICON_CLS = "mt-1 size-4 shrink-0 text-brand";

const IMAGE_SIZES = "(min-width: 1024px) 50vw, 100vw";

export function HomeFeatures({ rootDomain }: HomeFeaturesProps) {
  return (
    <section className="bg-background py-20 md:py-28" aria-labelledby="platform-features-heading">
      <div className={`${PLATFORM_CONTAINER} flex flex-col gap-16 md:gap-24`}>
        <h2
          id="platform-features-heading"
          className={`${HOME_SECTION_H2} max-w-2xl text-foreground`}
          data-reveal=""
        >
          Mọi thứ để bán hàng trên website của riêng bạn
        </h2>

        <div className="flex flex-col gap-y-20 md:gap-y-28">
          {/* Hàng 1: Thiết kế website và tên miền riêng (ảnh trái, chữ phải) */}
          <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-2 lg:gap-16">
            <div className="relative min-w-0" data-reveal="scale">
              <div className="relative aspect-[4/5] w-full overflow-hidden rounded-2xl bg-muted">
                <Image
                  src="/models/model-ao-khoac-gio.jpg"
                  alt="Người mẫu mặc áo khoác gió xám tro trên phố minh họa giao diện website cửa hàng thời trang"
                  fill
                  sizes={IMAGE_SIZES}
                  className="object-cover object-top"
                />
              </div>

              <div
                className="relative z-10 mx-4 -mt-12 flex flex-col gap-3 rounded-xl bg-card p-4 shadow-overlay sm:absolute sm:bottom-6 sm:left-6 sm:mx-0 sm:mt-0 sm:w-full sm:max-w-sm sm:p-5"
                aria-hidden="true"
              >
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
            </div>

            <div className="flex min-w-0 flex-col gap-5" data-reveal="">
              <h3 className={ROW_TITLE_CLS}>Thiết kế website và tên miền riêng</h3>
              <p className={ROW_DESC_CLS}>
                Mỗi cửa hàng sở hữu giao diện và địa chỉ truy cập riêng, không hiển thị sản phẩm đối
                thủ trên trang bán hàng của bạn.
              </p>
              <ul className={CHECK_LIST_CLS}>
                <li className={CHECK_ITEM_CLS}>
                  <Check className={CHECK_ICON_CLS} aria-hidden="true" />
                  <span>
                    8 mẫu giao diện có sẵn, chỉnh sửa trực tiếp trên bản nháp và xem trước trước khi
                    xuất bản.
                  </span>
                </li>
                <li className={CHECK_ITEM_CLS}>
                  <Check className={CHECK_ICON_CLS} aria-hidden="true" />
                  <span>Lưu lịch sử giao diện và khôi phục phiên bản cũ bất cứ lúc nào.</span>
                </li>
                <li className={CHECK_ITEM_CLS}>
                  <Check className={CHECK_ICON_CLS} aria-hidden="true" />
                  <span>
                    Khởi tạo sẵn <span>ten-cua-hang</span>
                    <span>.{rootDomain}</span> kèm HTTPS hoặc kết nối tên miền riêng.
                  </span>
                </li>
              </ul>
            </div>
          </div>

          {/* Hàng 2: Thanh toán COD và VietQR (chữ trái, ảnh phải) */}
          <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-2 lg:gap-16">
            <div className="relative min-w-0 lg:order-2" data-reveal="scale">
              <div className="relative aspect-[4/5] w-full overflow-hidden rounded-2xl bg-muted">
                <Image
                  src="/models/model-short-linen-xam.jpg"
                  alt="Người mẫu mặc quần short linen xám trên hiên nắng minh họa trải nghiệm mua sắm và thanh toán trên website cửa hàng"
                  fill
                  sizes={IMAGE_SIZES}
                  className="object-cover object-top"
                />
              </div>

              <div
                className="relative z-10 mx-4 -mt-12 flex flex-col gap-3 rounded-xl bg-card p-4 shadow-overlay sm:absolute sm:right-6 sm:bottom-6 sm:mx-0 sm:mt-0 sm:w-full sm:max-w-sm sm:p-5"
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
            </div>

            <div className="flex min-w-0 flex-col gap-5 lg:order-1" data-reveal="">
              <h3 className={ROW_TITLE_CLS}>Thanh toán COD và VietQR</h3>
              <p className={ROW_DESC_CLS}>
                Tích hợp sẵn thu hộ khi nhận hàng và chuyển khoản quét mã VietQR cho mọi cửa hàng
                ngay khi xuất bản.
              </p>
              <ul className={CHECK_LIST_CLS}>
                <li className={CHECK_ITEM_CLS}>
                  <Check className={CHECK_ICON_CLS} aria-hidden="true" />
                  <span>Hỗ trợ thanh toán tiền mặt khi nhận hàng (COD) trên toàn quốc.</span>
                </li>
                <li className={CHECK_ITEM_CLS}>
                  <Check className={CHECK_ICON_CLS} aria-hidden="true" />
                  <span>Chuyển khoản VietQR tự động cập nhật trạng thái xác nhận giao dịch.</span>
                </li>
                <li className={CHECK_ITEM_CLS}>
                  <Check className={CHECK_ICON_CLS} aria-hidden="true" />
                  <span>Ghi nhận doanh thu và đối soát tập trung trong Kênh Người Bán.</span>
                </li>
              </ul>
            </div>
          </div>

          {/* Hàng 3: Phí vận chuyển theo tỉnh và phường (ảnh trái ngang, chữ phải) */}
          <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-2 lg:gap-16">
            <div className="relative min-w-0 sm:pb-10" data-reveal="scale">
              <div className="relative aspect-[4/3] w-full overflow-hidden rounded-2xl bg-muted">
                <Image
                  src="/banners/vietnam-workshop.jpg"
                  alt="Không gian xưởng dệt may Việt Nam đầy ánh sáng với thợ dệt kiểm tra chất lượng cuộn vải trước khi giao hàng"
                  fill
                  sizes={IMAGE_SIZES}
                  className="object-cover object-center"
                />
              </div>

              <div
                className="relative z-10 mx-4 -mt-12 flex flex-col gap-3 rounded-xl bg-card p-4 shadow-overlay sm:absolute sm:bottom-0 sm:left-6 sm:mx-0 sm:mt-0 sm:w-full sm:max-w-sm sm:p-5"
                aria-hidden="true"
              >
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
            </div>

            <div className="flex min-w-0 flex-col gap-5" data-reveal="">
              <h3 className={ROW_TITLE_CLS}>Phí vận chuyển theo tỉnh và phường</h3>
              <p className={ROW_DESC_CLS}>
                Hiển thị phí vận chuyển rõ ràng khắp 34 tỉnh thành ngay khi khách hàng chọn địa chỉ
                nhận hàng.
              </p>
              <ul className={CHECK_LIST_CLS}>
                <li className={CHECK_ITEM_CLS}>
                  <Check className={CHECK_ICON_CLS} aria-hidden="true" />
                  <span>Tính phí tự động theo 34 tỉnh thành và địa giới cấp phường, xã.</span>
                </li>
                <li className={CHECK_ITEM_CLS}>
                  <Check className={CHECK_ICON_CLS} aria-hidden="true" />
                  <span>
                    Cập nhật hành trình giao nhận từ lúc lấy hàng đến khi giao thành công.
                  </span>
                </li>
                <li className={CHECK_ITEM_CLS}>
                  <Check className={CHECK_ICON_CLS} aria-hidden="true" />
                  <span>Khách hàng tra cứu đơn hàng trực tiếp ngay trên website cửa hàng.</span>
                </li>
              </ul>
            </div>
          </div>

          {/* Hàng 4: Trợ lý AI cho khách hàng (chữ trái, ảnh phải) */}
          <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-2 lg:gap-16">
            <div className="relative min-w-0 lg:order-2" data-reveal="scale">
              <div className="relative aspect-[4/5] w-full overflow-hidden rounded-2xl bg-muted">
                <Image
                  src="/models/model-polo-xanh-da.jpg"
                  alt="Người mẫu mặc áo polo vải cá sấu màu xanh đá minh họa sản phẩm được Trợ lý AI tư vấn kích cỡ và chất liệu"
                  fill
                  sizes={IMAGE_SIZES}
                  className="object-cover object-top"
                />
              </div>

              <div
                className="relative z-10 mx-4 -mt-12 flex flex-col gap-2.5 rounded-xl bg-card p-4 shadow-overlay sm:absolute sm:right-6 sm:bottom-6 sm:mx-0 sm:mt-0 sm:w-full sm:max-w-sm sm:p-5"
                aria-hidden="true"
              >
                <div className="max-w-xs self-start rounded-xl bg-muted px-3.5 py-2.5 text-sm font-medium text-foreground">
                  Áo polo này còn cỡ L không?
                </div>

                <div className="max-w-xs self-end rounded-xl bg-primary px-3.5 py-2.5 text-sm leading-relaxed text-primary-foreground">
                  Hiện còn cỡ L màu xanh đá. Chất liệu vải cá sấu, phù hợp người 68–74 kg.
                </div>
              </div>
            </div>

            <div className="flex min-w-0 flex-col gap-5 lg:order-1" data-reveal="">
              <h3 className={ROW_TITLE_CLS}>Trợ lý AI cho khách hàng</h3>
              <p className={ROW_DESC_CLS}>
                Giải đáp câu hỏi về sản phẩm và đơn hàng ngay trên website cửa hàng, giúp khách hàng
                chọn đúng phân loại trước khi đặt mua.
              </p>
              <ul className={CHECK_LIST_CLS}>
                <li className={CHECK_ITEM_CLS}>
                  <Check className={CHECK_ICON_CLS} aria-hidden="true" />
                  <span>Tư vấn kích cỡ, chất liệu và tồn kho theo đúng sản phẩm của cửa hàng.</span>
                </li>
                <li className={CHECK_ITEM_CLS}>
                  <Check className={CHECK_ICON_CLS} aria-hidden="true" />
                  <span>Hỗ trợ khách hàng tra cứu đơn hàng đang xử lý trong khung hội thoại.</span>
                </li>
                <li className={CHECK_ITEM_CLS}>
                  <Check className={CHECK_ICON_CLS} aria-hidden="true" />
                  <span>Chỉ truy cập đúng phạm vi dữ liệu của khách hàng đang nhắn tin.</span>
                </li>
              </ul>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
