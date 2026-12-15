"use client";

import React, { useMemo } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { HOME_PILL_PRIMARY_DARK } from "./platformStyles";
import { checkSubdomain, suggestSubdomain } from "./subdomain";

export interface SubdomainPreviewProps {
  rootDomain: string;
  value?: string;
  onValueChange?: (next: string) => void;
}

const CHECK_COPY: Record<Exclude<ReturnType<typeof checkSubdomain>, "empty">, string> = {
  short: "Cần ít nhất 3 ký tự chữ thường hoặc số.",
  reserved: "Tên miền này được hệ thống giữ riêng. Vui lòng chọn tên khác.",
  ok: "Địa chỉ hợp lệ.",
};

export function SubdomainPreview({ rootDomain, value, onValueChange }: SubdomainPreviewProps) {
  const [internalValue, setInternalValue] = React.useState("");
  const shopName = value !== undefined ? value : internalValue;
  const setShopName = onValueChange ?? setInternalValue;

  const suggested = useMemo(() => suggestSubdomain(shopName), [shopName]);
  const status = useMemo(() => checkSubdomain(suggested), [suggested]);

  const ctaHref =
    status === "ok" && shopName.trim()
      ? `/register?role=seller&name=${encodeURIComponent(shopName.trim())}`
      : "/register?role=seller";

  const statusText =
    status === "empty"
      ? ""
      : status === "ok"
        ? `${suggested}.${rootDomain} — ${CHECK_COPY.ok}`
        : CHECK_COPY[status];

  return (
    <div className="flex w-full flex-col gap-2.5">
      <div className="flex w-full flex-col items-stretch gap-3 sm:flex-row sm:items-center">
        <label htmlFor="platform-shop-name-input" className="sr-only">
          Tên thương hiệu của bạn
        </label>

        <div className="flex h-11 min-w-0 flex-1 items-center gap-1 rounded-md border border-background/25 bg-background/10 px-4 transition-colors focus-within:border-background focus-within:ring-2 focus-within:ring-background/50">
          <input
            id="platform-shop-name-input"
            type="text"
            value={shopName}
            onChange={(e) => setShopName(e.target.value)}
            placeholder="ten-thuong-hieu"
            maxLength={64}
            autoComplete="organization"
            className="h-full min-w-0 flex-1 border-0 bg-transparent p-0 text-sm font-normal text-background outline-none placeholder:text-background/70"
            aria-describedby="platform-subdomain-status"
          />
          <span
            className="flex-none text-xs font-medium whitespace-nowrap text-background/75 select-none"
            aria-hidden="true"
          >
            .{rootDomain}
          </span>
        </div>

        <Button size="lg" className={`w-full sm:w-auto ${HOME_PILL_PRIMARY_DARK}`} asChild>
          <Link href={ctaHref}>Mở cửa hàng</Link>
        </Button>
      </div>

      <p
        id="platform-subdomain-status"
        aria-live="polite"
        className={`min-h-5 text-xs break-words transition-opacity ${
          status === "ok"
            ? "font-medium text-background"
            : status === "reserved" || status === "short"
              ? "font-medium text-background/90"
              : "opacity-0"
        }`}
      >
        {statusText}
      </p>
    </div>
  );
}
