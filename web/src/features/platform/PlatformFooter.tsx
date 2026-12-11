import React from "react";
import Link from "next/link";
import { NexusMark } from "@/components/Icons";
import { UiScope } from "@/components/ui/ui-scope";
import { PLATFORM_SUPPORT_EMAIL, PLATFORM_SUPPORT_MAILTO } from "./platformConfig";
import { PLATFORM_CONTAINER } from "./platformStyles";

const LINK_CLASS =
  "inline-flex min-h-6 items-center text-sm text-muted-foreground break-words transition-colors hover:text-foreground";

const COL_TITLE_CLASS = "text-sm font-semibold text-foreground";

export function PlatformFooter() {
  return (
    <UiScope>
      <footer className="w-full border-t border-border bg-card text-foreground">
        <div className={`${PLATFORM_CONTAINER} flex flex-col gap-10 py-12 lg:py-16`}>
          <div className="grid grid-cols-1 items-start gap-10 lg:grid-cols-5">
            <div className="flex items-start lg:col-span-1">
              <Link
                href="/"
                className="inline-flex min-h-10 items-center gap-2 text-foreground transition-opacity hover:opacity-80"
                aria-label="NexusMart trang chủ"
              >
                <NexusMark size={24} accentColor="var(--ui-brand)" />
                <span className="text-base font-semibold tracking-tight">NexusMart</span>
              </Link>
            </div>

            <nav
              className="grid grid-cols-2 gap-x-6 gap-y-8 sm:grid-cols-4 lg:col-span-4"
              aria-label="Liên kết chân trang"
            >
              <div className="flex min-w-0 flex-col gap-3">
                <p className={COL_TITLE_CLASS}>NexusMart</p>
                <ul className="flex flex-col gap-2.5">
                  <li>
                    <Link href="/about" className={LINK_CLASS}>
                      Về NexusMart
                    </Link>
                  </li>
                  <li>
                    <Link href="/help" className={LINK_CLASS}>
                      Trợ giúp
                    </Link>
                  </li>
                </ul>
              </div>

              <div className="flex min-w-0 flex-col gap-3">
                <p className={COL_TITLE_CLASS}>Người bán</p>
                <ul className="flex flex-col gap-2.5">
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
                  <li>
                    <Link href="/login" className={LINK_CLASS}>
                      Đăng nhập
                    </Link>
                  </li>
                </ul>
              </div>

              <div className="flex min-w-0 flex-col gap-3">
                <p className={COL_TITLE_CLASS}>Mua sắm</p>
                <ul className="flex flex-col gap-2.5">
                  <li>
                    <Link href="/shops" className={LINK_CLASS}>
                      Danh sách cửa hàng
                    </Link>
                  </li>
                </ul>
              </div>

              <div className="flex min-w-0 flex-col gap-3">
                <p className={COL_TITLE_CLASS}>Liên hệ</p>
                <ul className="flex flex-col gap-2.5">
                  <li>
                    <a href={PLATFORM_SUPPORT_MAILTO} className={LINK_CLASS}>
                      {PLATFORM_SUPPORT_EMAIL}
                    </a>
                  </li>
                </ul>
              </div>
            </nav>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border pt-6">
            <p className="text-xs text-muted-foreground tabular-nums">
              © 2026 NexusMart · Nền tảng cửa hàng độc lập
            </p>
          </div>
        </div>
      </footer>
    </UiScope>
  );
}
