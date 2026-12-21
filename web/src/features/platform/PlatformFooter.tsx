import React from "react";
import Link from "next/link";
import { Mail } from "lucide-react";
import { NexusMark } from "@/components/Icons";
import { UiScope } from "@/components/ui/ui-scope";
import { PLATFORM_SUPPORT_EMAIL, PLATFORM_SUPPORT_MAILTO } from "./platformConfig";
import { PLATFORM_CONTAINER } from "./platformStyles";

const LINK_CLASS =
  "inline-flex min-h-10 items-center text-sm text-muted-foreground break-words transition-colors hover:text-foreground";

const BOTTOM_LINK_CLASS =
  "inline-flex min-h-10 items-center text-xs text-muted-foreground transition-colors hover:text-foreground";

const COL_TITLE_CLASS = "text-sm font-semibold text-foreground";

export function PlatformFooter() {
  return (
    <UiScope>
      <footer className="w-full border-t border-border bg-card text-foreground">
        <div className={`${PLATFORM_CONTAINER} flex flex-col gap-10 py-12 lg:py-16`}>
          <div className="grid grid-cols-1 items-start gap-10 lg:grid-cols-12 lg:gap-12">
            <div className="flex min-w-0 flex-col items-start gap-4 lg:col-span-4">
              <Link
                href="/"
                className="inline-flex min-h-10 items-center gap-2 text-foreground transition-opacity hover:opacity-80"
                aria-label="NexusMart trang chủ"
              >
                <NexusMark size={24} accentColor="var(--ui-brand)" />
                <span className="text-base font-semibold tracking-tight">NexusMart</span>
              </Link>

              <p className="max-w-xs text-sm leading-relaxed text-muted-foreground">
                Nền tảng giúp mỗi thương hiệu tự vận hành website cửa hàng độc lập trên tên miền
                riêng.
              </p>

              <a
                href={PLATFORM_SUPPORT_MAILTO}
                className="inline-flex min-h-10 items-center gap-2 text-sm font-medium text-foreground transition-colors hover:text-brand"
              >
                <Mail className="size-4 shrink-0 text-brand" aria-hidden="true" />
                <span>{PLATFORM_SUPPORT_EMAIL}</span>
              </a>
            </div>

            <nav
              className="grid grid-cols-2 gap-x-6 gap-y-8 sm:grid-cols-3 sm:gap-x-8 lg:col-span-8"
              aria-label="Liên kết chân trang"
            >
              <div className="flex min-w-0 flex-col gap-2">
                <p className={COL_TITLE_CLASS}>Tính năng</p>
                <ul className="flex flex-col">
                  <li>
                    <Link href="/#tinh-nang" className={LINK_CLASS}>
                      Thiết kế website
                    </Link>
                  </li>
                  <li>
                    <Link href="/#tinh-nang" className={LINK_CLASS}>
                      Sản phẩm và khuyến mãi
                    </Link>
                  </li>
                  <li>
                    <Link href="/#tinh-nang" className={LINK_CLASS}>
                      Thanh toán và vận chuyển
                    </Link>
                  </li>
                  <li>
                    <Link href="/#kenh-nguoi-ban" className={LINK_CLASS}>
                      Vận hành Kênh Người Bán
                    </Link>
                  </li>
                </ul>
              </div>

              <div className="flex min-w-0 flex-col gap-2">
                <p className={COL_TITLE_CLASS}>Cửa hàng</p>
                <ul className="flex flex-col">
                  <li>
                    <Link href="/shops" className={LINK_CLASS}>
                      Danh sách cửa hàng
                    </Link>
                  </li>
                  <li>
                    <Link href="/register?role=seller" className={LINK_CLASS}>
                      Mở cửa hàng
                    </Link>
                  </li>
                  <li>
                    <Link href="/seller" className={LINK_CLASS}>
                      Kênh Người Bán
                    </Link>
                  </li>
                </ul>
              </div>

              <div className="flex min-w-0 flex-col gap-2">
                <p className={COL_TITLE_CLASS}>Hỗ trợ</p>
                <ul className="flex flex-col">
                  <li>
                    <Link href="/help" className={LINK_CLASS}>
                      Trợ giúp
                    </Link>
                  </li>
                  <li>
                    <Link href="/#cau-hoi" className={LINK_CLASS}>
                      Câu hỏi thường gặp
                    </Link>
                  </li>
                  <li>
                    <Link href="/help#payment-reconciliation" className={LINK_CLASS}>
                      Đối soát thanh toán
                    </Link>
                  </li>
                  <li>
                    <Link href="/about" className={LINK_CLASS}>
                      Về NexusMart
                    </Link>
                  </li>
                  <li>
                    <Link href="/login" className={LINK_CLASS}>
                      Đăng nhập
                    </Link>
                  </li>
                </ul>
              </div>
            </nav>
          </div>

          <div className="flex flex-col gap-3 border-t border-border pt-6 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-muted-foreground tabular-nums">
              © 2026 NexusMart · Nền tảng cửa hàng độc lập
            </p>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
              <Link href="/help#security" className={BOTTOM_LINK_CLASS}>
                Bảo mật
              </Link>
              <Link href="/privacy" className={BOTTOM_LINK_CLASS}>
                Chính sách quyền riêng tư
              </Link>
            </div>
          </div>
        </div>
      </footer>
    </UiScope>
  );
}
