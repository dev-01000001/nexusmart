"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import type { Voucher } from "@/data/vouchers";
import { useSession } from "@/components/SessionProvider";
import { useStore } from "@/context/StoreContext";
import { api } from "@/lib/api";
import { formatInt, formatVnd } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  NEW_USER_VOUCHER_BADGE_LABEL,
  executeInlineVoucherSave,
  extractExhaustedVoucherKeys,
  extractNewUserOnlyVoucherKeys,
  extractSavedVoucherKeys,
  getPdpVoucherKey,
  isNewUserOnlyVoucher,
  resolvePdpVoucherButtonState,
  type PdpVoucherButtonState,
} from "../pdpVoucherHelpers";
import { useSitePathname } from "../SiteChrome";
import { SITE_PRIMARY_BTN_CLS, SITE_SECTION_LINK_CLS } from "./SiteSectionBlocks";

export interface SiteVoucherStripClientProps {
  vouchers: Voucher[];
  variant?: string;
  previewMode?: boolean;
}

function formatVoucherBenefit(v: Voucher): string {
  if (v.scope === "freeship") {
    return `Hỗ trợ phí vận chuyển đến ${formatVnd(v.maxDiscount ?? v.discountValue)}`;
  }
  if (v.discountType === "percent") {
    const cap = v.maxDiscount ? `, tối đa ${formatVnd(v.maxDiscount)}` : "";
    return `Giảm ${v.discountValue}%${cap}`;
  }
  return `Giảm ${formatVnd(v.discountValue)}`;
}

function renderActionLabel(state: PdpVoucherButtonState) {
  if (state === "saved") {
    return (
      <span className="inline-flex items-center gap-1">
        <Check className="size-3.5" aria-hidden="true" />
        <span>Đã lưu</span>
      </span>
    );
  }
  if (state === "saving") return "Đang lưu...";
  if (state === "exhausted") return "Hết lượt";
  return "Lưu mã";
}

function actionAriaLabel(state: PdpVoucherButtonState, code: string): string {
  if (state === "saved") return `Đã lưu mã giảm giá ${code}`;
  if (state === "exhausted") return `Mã giảm giá ${code} đã hết lượt`;
  return `Lưu mã giảm giá ${code}`;
}

export function SiteVoucherStripClient({
  vouchers,
  variant,
  previewMode = false,
}: SiteVoucherStripClientProps) {
  const router = useRouter();
  const pathname = useSitePathname();
  const { isAuthenticated } = useSession();
  const { saveVoucher, showToast } = useStore();

  const [savedVoucherKeys, setSavedVoucherKeys] = useState<Set<string>>(() =>
    extractSavedVoucherKeys(vouchers)
  );
  const [exhaustedVoucherKeys, setExhaustedVoucherKeys] = useState<Set<string>>(() =>
    extractExhaustedVoucherKeys(vouchers)
  );
  const [newUserOnlyKeys, setNewUserOnlyKeys] = useState<Set<string>>(() =>
    extractNewUserOnlyVoucherKeys(vouchers)
  );
  const [savingVoucherKey, setSavingVoucherKey] = useState<string | null>(null);

  useEffect(() => {
    if (previewMode || !isAuthenticated || vouchers.length === 0) {
      setSavedVoucherKeys(extractSavedVoucherKeys(vouchers));
      setExhaustedVoucherKeys(extractExhaustedVoucherKeys(vouchers));
      setNewUserOnlyKeys(extractNewUserOnlyVoucherKeys(vouchers));
      return;
    }
    let cancelled = false;
    api<{
      vouchers?: Array<{
        id?: string;
        code: string;
        saved?: boolean;
        remaining_quota?: number;
        new_user_only?: boolean;
      }>;
    }>("/api/vouchers", { retryOn401: false })
      .then((res) => {
        if (cancelled || !Array.isArray(res.vouchers)) return;
        const hydratedSaved = extractSavedVoucherKeys(res.vouchers);
        const hydratedExhausted = extractExhaustedVoucherKeys(res.vouchers);
        const hydratedNewUser = extractNewUserOnlyVoucherKeys(res.vouchers);
        setSavedVoucherKeys((prev) => new Set([...prev, ...hydratedSaved]));
        setExhaustedVoucherKeys(hydratedExhausted);
        setNewUserOnlyKeys((prev) => new Set([...prev, ...hydratedNewUser]));
      })
      .catch(() => {
        // Keep initial SSR voucher state on transient error
      });
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, previewMode, vouchers]);

  const handleSave = async (voucher: Voucher) => {
    if (previewMode || savingVoucherKey) return;
    if (!isAuthenticated) {
      showToast("Vui lòng đăng nhập để lưu mã giảm giá.");
    }
    const key = getPdpVoucherKey(voucher);
    if (isAuthenticated) {
      setSavingVoucherKey(key);
    }
    try {
      const outcome = await executeInlineVoucherSave({
        voucher,
        isAuthenticated,
        previewMode,
        pathname: pathname || "/",
        saveVoucher,
      });
      if (outcome.outcome === "login") {
        router.push(outcome.href);
        return;
      }
      if (outcome.outcome === "saved") {
        setSavedVoucherKeys((prev) => new Set([...prev, ...outcome.addedKeys]));
      }
    } finally {
      setSavingVoucherKey(null);
    }
  };

  const renderSaveButton = (voucher: Voucher, style: "primary" | "link") => {
    if (previewMode) {
      return (
        <span className={style === "primary" ? SITE_PRIMARY_BTN_CLS : SITE_SECTION_LINK_CLS}>
          Lưu mã
        </span>
      );
    }
    const state = resolvePdpVoucherButtonState({
      voucher,
      savedKeys: savedVoucherKeys,
      exhaustedKeys: exhaustedVoucherKeys,
      savingKey: savingVoucherKey,
    });
    const disabled = state !== "available" || savingVoucherKey !== null;
    const baseCls =
      style === "primary"
        ? cn(SITE_PRIMARY_BTN_CLS, "cursor-pointer disabled:cursor-default disabled:opacity-65")
        : cn(
            SITE_SECTION_LINK_CLS,
            "min-h-10 cursor-pointer disabled:cursor-default disabled:no-underline disabled:opacity-65",
            state === "saved" && "text-badge-success-ink no-underline",
            state === "exhausted" && "text-muted-foreground no-underline"
          );

    return (
      <button
        type="button"
        className={baseCls}
        disabled={disabled}
        aria-label={actionAriaLabel(state, voucher.code)}
        onClick={() => void handleSave(voucher)}
      >
        {renderActionLabel(state)}
      </button>
    );
  };

  const renderNewUserBadge = (voucher: Voucher) =>
    isNewUserOnlyVoucher(voucher, newUserOnlyKeys) ? (
      <span
        data-voucher-new-user-badge="true"
        className="inline-flex shrink-0 items-center rounded-full bg-badge-info-bg px-2 py-0.5 text-[11px] font-medium text-badge-info-ink"
      >
        {NEW_USER_VOUCHER_BADGE_LABEL}
      </span>
    ) : null;

  if (vouchers.length === 1) {
    const voucher = vouchers[0];
    return (
      <article className="grid grid-cols-1 items-center gap-x-8 gap-y-3.5 rounded-lg border border-border bg-background p-[clamp(22px,3vw,36px)] text-foreground md:grid-cols-[auto_minmax(0,1fr)_auto]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[clamp(28px,3.6vw,44px)] leading-[1.04] font-extrabold tracking-[0.02em] text-brand">
            {voucher.code}
          </span>
          {renderNewUserBadge(voucher)}
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <h3 className="text-lg font-semibold text-foreground">{formatVoucherBenefit(voucher)}</h3>
          <p className="text-sm leading-[1.5] text-muted-foreground tabular-nums">
            {voucher.minOrderValue > 0
              ? `Đơn từ ${formatVnd(voucher.minOrderValue)}`
              : "Áp dụng toàn cửa hàng"}
            {`, còn ${formatInt(voucher.remainingUses)} lượt`}
          </p>
        </div>
        <div className="flex items-center">{renderSaveButton(voucher, "primary")}</div>
      </article>
    );
  }

  if (variant === "compact-bar") {
    return (
      <div
        className={cn(
          "grid grid-cols-1 gap-3 sm:grid-cols-2",
          vouchers.length === 2 ? "lg:grid-cols-2" : "lg:grid-cols-3"
        )}
        data-reveal="rows"
      >
        {vouchers.map((voucher) => (
          <article
            key={voucher.id || voucher.code}
            className="flex items-center justify-between gap-3 rounded-lg border border-border bg-card px-4 py-3.5 text-card-foreground"
          >
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <p className="text-lg font-bold tracking-[0.02em] text-brand">{voucher.code}</p>
                {renderNewUserBadge(voucher)}
              </div>
              <p className="text-sm leading-[1.5] text-muted-foreground">
                {formatVoucherBenefit(voucher)}
              </p>
            </div>
            {renderSaveButton(voucher, "link")}
          </article>
        ))}
      </div>
    );
  }

  return (
    <div
      className={cn(
        "grid grid-cols-1 gap-4 sm:grid-cols-2",
        vouchers.length === 2 ? "lg:grid-cols-2" : "lg:grid-cols-3"
      )}
      data-reveal="rows"
    >
      {vouchers.map((voucher) => (
        <article
          key={voucher.id || voucher.code}
          className="flex min-w-0 flex-col gap-2.5 rounded-lg border border-border bg-background p-[clamp(20px,2.4vw,28px)] text-foreground"
        >
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-xl font-bold tracking-[0.02em] text-brand">{voucher.code}</p>
            {renderNewUserBadge(voucher)}
          </div>
          <h3 className="text-lg font-semibold text-foreground">{formatVoucherBenefit(voucher)}</h3>
          <p className="text-sm leading-[1.5] text-muted-foreground">
            {voucher.minOrderValue > 0
              ? `Đơn từ ${formatVnd(voucher.minOrderValue)}`
              : "Áp dụng toàn cửa hàng"}
          </p>
          <div className="mt-auto flex flex-wrap items-center justify-between gap-2.5 pt-2">
            <span className="text-sm text-muted-foreground tabular-nums">
              Còn {formatInt(voucher.remainingUses)} lượt
            </span>
            {renderSaveButton(voucher, "link")}
          </div>
        </article>
      ))}
    </div>
  );
}
