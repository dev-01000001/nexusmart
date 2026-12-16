import React from "react";
import { MessageSquare, Package, Printer, Sparkles, Zap } from "lucide-react";
import { HOME_SECTION_H2, PLATFORM_CONTAINER } from "./platformStyles";

const ORDER_PREVIEW_ROWS = [
  {
    code: "#NM-2410",
    detail: "2 sản phẩm · VietQR",
    status: "Đã xác nhận",
    badgeClass: "bg-badge-attention-bg text-badge-attention-ink",
  },
  {
    code: "#NM-2409",
    detail: "1 sản phẩm · COD",
    status: "Đang giao",
    badgeClass: "bg-badge-info-bg text-badge-info-ink",
  },
  {
    code: "#NM-2408",
    detail: "3 sản phẩm · VietQR",
    status: "Hoàn tất",
    badgeClass: "bg-badge-success-bg text-badge-success-ink",
  },
] as const;

const SKU_STOCK_BARS = [
  { sku: "POLO-XD-L", ratio: "38/50", widthClass: "w-3/4", fillClass: "bg-badge-success-bg" },
  { sku: "SHORT-BE-31", ratio: "24/40", widthClass: "w-3/5", fillClass: "bg-badge-info-bg" },
  { sku: "KHOAC-XT-M", ratio: "12/30", widthClass: "w-2/5", fillClass: "bg-badge-warning-bg" },
] as const;

const AI_CHART_DAYS = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"] as const;

const WAYBILL_BARS = [
  { x: 0, w: 3 },
  { x: 6, w: 2 },
  { x: 11, w: 5 },
  { x: 19, w: 2 },
  { x: 24, w: 3 },
  { x: 30, w: 6 },
  { x: 39, w: 2 },
  { x: 44, w: 4 },
  { x: 51, w: 2 },
  { x: 56, w: 5 },
  { x: 64, w: 3 },
  { x: 70, w: 2 },
  { x: 75, w: 6 },
  { x: 84, w: 2 },
  { x: 89, w: 4 },
  { x: 96, w: 2 },
  { x: 101, w: 5 },
  { x: 109, w: 3 },
  { x: 115, w: 4 },
  { x: 122, w: 2 },
  { x: 127, w: 5 },
  { x: 135, w: 3 },
  { x: 141, w: 2 },
  { x: 146, w: 6 },
  { x: 155, w: 2 },
  { x: 160, w: 4 },
  { x: 167, w: 3 },
  { x: 173, w: 5 },
] as const;

const CARD_SHELL =
  "flex min-w-0 flex-col justify-between gap-6 rounded-2xl border border-background/10 bg-background/5 p-6 md:p-8";

const CARD_ICON_WRAP =
  "inline-flex size-10 shrink-0 items-center justify-center rounded-full border border-background/20 bg-background/10 text-background";

export function HomeSellerBento() {
  return (
    <section
      id="kenh-nguoi-ban"
      className="scroll-mt-16 bg-foreground py-20 text-background md:py-28"
      aria-labelledby="platform-seller-heading"
    >
      <div className={`${PLATFORM_CONTAINER} flex flex-col gap-12 md:gap-16`}>
        <div className="flex max-w-2xl flex-col gap-4" data-reveal="">
          <h2 id="platform-seller-heading" className={`${HOME_SECTION_H2} text-background`}>
            Vận hành gọn trong Kênh Người Bán
          </h2>
          <p className="text-base leading-relaxed text-background/75 md:text-lg">
            Đơn hàng, tồn kho theo SKU, vận đơn, tin nhắn và báo cáo AI tập trung trên một màn hình
            quản lý.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
          {/* 1. Báo cáo AI bằng tiếng Việt (thẻ lớn 2 cột) */}
          <article className={`${CARD_SHELL} md:col-span-2 lg:col-span-2`}>
            <div className="flex flex-col gap-3">
              <span className={CARD_ICON_WRAP} aria-hidden="true">
                <Sparkles className="size-4" />
              </span>
              <h3 className="text-xl font-medium tracking-tight text-background">
                Báo cáo AI bằng tiếng Việt
              </h3>
              <p className="max-w-xl text-sm leading-relaxed text-background/75">
                Đặt câu hỏi trực tiếp bằng tiếng Việt về doanh thu, đơn hàng và tỷ lệ hoàn hủy từ dữ
                liệu thực tế của cửa hàng.
              </p>
            </div>

            <div
              className="flex flex-col gap-4 rounded-xl border border-background/10 bg-topbar/70 p-4 sm:p-5"
              aria-hidden="true"
            >
              <div className="flex flex-col gap-2.5" data-reveal="rows">
                <div className="max-w-md self-end rounded-xl bg-background px-3.5 py-2 text-xs font-medium text-foreground">
                  Doanh thu tuần này so với tuần trước thế nào?
                </div>
                <div className="max-w-lg self-start rounded-xl border border-background/15 bg-background/10 px-3.5 py-2.5 text-xs leading-relaxed text-background">
                  Tuần này đạt 148 đơn hoàn tất, tăng 18% so với tuần trước. Nhóm áo polo dẫn đầu
                  với 62 đơn và tỷ lệ hoàn hủy ở mức 1,4%.
                </div>
              </div>

              <div className="flex flex-col gap-2 pt-1" data-reveal="draw">
                <div className="flex items-center justify-between text-xs text-background/70">
                  <span>Xu hướng đơn hoàn tất 7 ngày</span>
                  <span className="font-medium text-badge-success-bg tabular-nums">+18%</span>
                </div>

                <div className="px-2">
                  <div className="relative h-28 w-full">
                    <svg
                      viewBox="0 0 600 112"
                      preserveAspectRatio="none"
                      className="block size-full overflow-visible"
                    >
                      <line
                        x1="0"
                        y1="20"
                        x2="600"
                        y2="20"
                        stroke="currentColor"
                        strokeOpacity="0.12"
                        strokeDasharray="3 4"
                      />
                      <line
                        x1="0"
                        y1="58"
                        x2="600"
                        y2="58"
                        stroke="currentColor"
                        strokeOpacity="0.12"
                        strokeDasharray="3 4"
                      />
                      <line
                        x1="0"
                        y1="96"
                        x2="600"
                        y2="96"
                        stroke="currentColor"
                        strokeOpacity="0.18"
                      />

                      <path
                        d="M 0 86 L 100 72 L 200 78 L 300 52 L 400 42 L 500 28 L 600 14 L 600 96 L 0 96 Z"
                        fill="var(--ui-badge-success-bg)"
                        fillOpacity="0.14"
                        data-draw-area=""
                      />
                      <path
                        d="M 0 86 L 100 72 L 200 78 L 300 52 L 400 42 L 500 28 L 600 14"
                        fill="none"
                        stroke="var(--ui-badge-success-bg)"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        pathLength={1}
                        data-draw-line=""
                      />
                    </svg>

                    <span className="pointer-events-none absolute top-3.5 right-0 flex size-3 translate-x-1/2 -translate-y-1/2 items-center justify-center">
                      <span
                        className="absolute inset-0 rounded-full bg-badge-success-bg/45"
                        data-draw-pulse=""
                      />
                      <span
                        className="relative size-2 rounded-full bg-badge-success-bg"
                        data-draw-dot=""
                      />
                    </span>
                  </div>
                </div>

                <div className="flex items-center justify-between text-xs text-background/60 tabular-nums">
                  {AI_CHART_DAYS.map((day) => (
                    <span key={day}>{day}</span>
                  ))}
                </div>
              </div>
            </div>
          </article>

          {/* 2. In vận đơn (thẻ A6 trượt lên) */}
          <article className={CARD_SHELL}>
            <div className="flex flex-col gap-3">
              <span className={CARD_ICON_WRAP} aria-hidden="true">
                <Printer className="size-4" />
              </span>
              <h3 className="text-xl font-medium tracking-tight text-background">In vận đơn</h3>
              <p className="text-sm leading-relaxed text-background/75">
                Tạo vận đơn hàng loạt và xuất phiếu vận đơn khổ A6 ngay sau khi xác nhận đơn hàng.
              </p>
            </div>

            <div
              className="overflow-hidden rounded-xl border border-background/10 bg-topbar/70 px-4 pt-5 pb-4"
              aria-hidden="true"
            >
              <div
                className="mx-auto flex max-w-xs flex-col gap-3 rounded-lg bg-card p-4 text-foreground shadow-overlay"
                data-reveal="slide-up"
              >
                <div className="flex items-center justify-between gap-2 border-b border-dashed border-border pb-2.5">
                  <span className="text-xs font-semibold tracking-tight text-foreground">
                    Giao Hàng Nhanh (GHN)
                  </span>
                  <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                    A6
                  </span>
                </div>

                <div className="flex flex-col gap-1">
                  <span className="text-xs text-muted-foreground">Mã vận đơn</span>
                  <span className="text-sm font-semibold text-foreground tabular-nums">
                    NM849201VN
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span className="truncate">Phường Hải Châu, Đà Nẵng</span>
                  <span className="shrink-0 rounded-full bg-badge-info-bg px-2 py-0.5 font-medium text-badge-info-ink">
                    COD
                  </span>
                </div>

                <svg viewBox="0 0 180 28" className="h-7 w-full text-foreground">
                  {WAYBILL_BARS.map((bar) => (
                    <rect
                      key={bar.x}
                      x={bar.x}
                      y="2"
                      width={bar.w}
                      height="24"
                      fill="currentColor"
                    />
                  ))}
                </svg>
              </div>
            </div>
          </article>

          {/* 3. Đơn hàng, tồn kho và khuyến mãi */}
          <article className={CARD_SHELL}>
            <div className="flex flex-col gap-3">
              <span className={CARD_ICON_WRAP} aria-hidden="true">
                <Package className="size-4" />
              </span>
              <h3 className="text-xl font-medium tracking-tight text-background">
                Đơn hàng, tồn kho và khuyến mãi
              </h3>
              <p className="text-sm leading-relaxed text-background/75">
                Quản lý đơn hàng, tồn kho theo từng SKU, mã giảm giá và Flash Sale. In vận đơn ngay
                trong Kênh Người Bán.
              </p>
            </div>

            <div
              className="flex flex-col gap-4 rounded-xl border border-background/10 bg-topbar/70 p-4"
              aria-hidden="true"
            >
              <ul className="flex flex-col gap-2" data-reveal="rows">
                {ORDER_PREVIEW_ROWS.map((order) => (
                  <li
                    key={order.code}
                    className="flex items-center justify-between gap-2 rounded-md bg-background/5 px-3 py-2 text-xs"
                  >
                    <div className="flex min-w-0 flex-col">
                      <span className="font-medium text-background tabular-nums">{order.code}</span>
                      <span className="truncate text-background/65">{order.detail}</span>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${order.badgeClass}`}
                    >
                      {order.status}
                    </span>
                  </li>
                ))}
              </ul>

              <div
                className="flex flex-col gap-2.5 border-t border-background/10 pt-3"
                data-reveal="bars"
              >
                <span className="text-xs font-medium text-background/75">Tồn kho theo SKU</span>
                {SKU_STOCK_BARS.map((sku, idx) => (
                  <div key={sku.sku} className="flex flex-col gap-1">
                    <div className="flex items-center justify-between text-xs text-background/70 tabular-nums">
                      <span>{sku.sku}</span>
                      <span>{sku.ratio}</span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-background/15">
                      <div
                        className={`h-full rounded-full ${sku.widthClass} ${sku.fillClass}`}
                        data-bar-fill=""
                        style={{ ["--i" as string]: idx }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </article>

          {/* 4. Tin nhắn với khách hàng */}
          <article className={CARD_SHELL}>
            <div className="flex flex-col gap-3">
              <span className={CARD_ICON_WRAP} aria-hidden="true">
                <MessageSquare className="size-4" />
              </span>
              <h3 className="text-xl font-medium tracking-tight text-background">
                Tin nhắn với khách hàng
              </h3>
              <p className="text-sm leading-relaxed text-background/75">
                Nhận và phản hồi hội thoại từ khách hàng tập trung ngay trong Kênh Người Bán.
              </p>
            </div>

            <div
              className="flex flex-col gap-2.5 rounded-xl border border-background/10 bg-topbar/70 p-4"
              aria-hidden="true"
              data-reveal="rows"
            >
              <div className="max-w-xs self-start rounded-xl bg-background/10 px-3.5 py-2.5 text-xs leading-relaxed text-background">
                Áo polo xanh đá cỡ L có giao trong hôm nay không?
              </div>
              <div className="max-w-xs self-end rounded-xl bg-background px-3.5 py-2.5 text-xs leading-relaxed text-foreground">
                Cửa hàng còn sẵn cỡ L. Đơn xác nhận trước 15:00 sẽ bàn giao đơn vị vận chuyển trong
                ngày.
              </div>
              <div className="inline-flex items-center gap-2 self-start rounded-full bg-background/10 px-3.5 py-2 text-xs text-background/75">
                <span className="inline-flex items-center gap-1">
                  <span
                    className="nm-typing-dot size-1.5 rounded-full bg-background/80"
                    style={{ ["--i" as string]: 0 }}
                  />
                  <span
                    className="nm-typing-dot size-1.5 rounded-full bg-background/80"
                    style={{ ["--i" as string]: 1 }}
                  />
                  <span
                    className="nm-typing-dot size-1.5 rounded-full bg-background/80"
                    style={{ ["--i" as string]: 2 }}
                  />
                </span>
                <span>Đang nhập...</span>
              </div>
            </div>
          </article>

          {/* 5. Flash Sale */}
          <article className={CARD_SHELL}>
            <div className="flex flex-col gap-3">
              <span className={CARD_ICON_WRAP} aria-hidden="true">
                <Zap className="size-4" />
              </span>
              <h3 className="text-xl font-medium tracking-tight text-background">Flash Sale</h3>
              <p className="text-sm leading-relaxed text-background/75">
                Tạo đợt khuyến mãi theo khung giờ với giới hạn suất mua và tồn kho tách bạch từng
                SKU.
              </p>
            </div>

            <div
              className="flex flex-col gap-4 rounded-xl border border-background/10 bg-topbar/70 p-4"
              aria-hidden="true"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-background/75">Khung 20:00 – 22:00</span>
                <div className="inline-flex items-center gap-1 text-xs font-semibold text-background tabular-nums">
                  <span className="rounded-md bg-background/15 px-2 py-1">01</span>
                  <span className="text-background/60">:</span>
                  <span className="rounded-md bg-background/15 px-2 py-1">42</span>
                  <span className="text-background/60">:</span>
                  <span className="rounded-md bg-background/15 px-2 py-1">18</span>
                </div>
              </div>

              <div
                className="flex flex-col gap-2 rounded-lg bg-background/5 p-3"
                data-reveal="bars"
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="truncate text-xs font-medium text-background">
                    Áo Polo Pique Xanh Đá
                  </span>
                  <span className="shrink-0 rounded-full bg-badge-warning-bg px-2 py-0.5 text-xs font-medium text-badge-warning-ink tabular-nums">
                    -20%
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-background/15">
                  <div
                    className="h-full w-4/5 rounded-full bg-badge-warning-bg"
                    data-bar-fill=""
                    style={{ ["--i" as string]: 0 }}
                  />
                </div>
                <div className="flex items-center justify-between text-xs text-background/70 tabular-nums">
                  <span>Đã bán 64/80 suất</span>
                  <span>Còn 16 suất</span>
                </div>
              </div>
            </div>
          </article>
        </div>
      </div>
    </section>
  );
}
