import React from "react";
import { Calendar, MessageSquare, Star } from "lucide-react";
import { cn } from "@/lib/utils";
import { ShopFollowButton } from "./ShopFollowButton";
import {
  resolveShopTrustSignals,
  type ShopRatingSummary,
  type ShopResponseStats,
} from "./shopTrustSignals";

export interface ShopTrustSignalsStripProps {
  shopCreatedAt?: string | null;
  ratingSummary?: ShopRatingSummary | null;
  responseStats?: ShopResponseStats | null;
  followerCount?: number | null;
  showFollowAction?: boolean;
  previewMode?: boolean;
  /** `"on-band"` adapts contrast when rendered inside dark brand hero bands (e.g. athletic-manifesto). */
  tone?: "default" | "on-band";
  align?: "left" | "center";
  className?: string;
}

/**
 * Compact, flat storefront trust indicators (UC-B21): aggregate rating, chat response rate/time,
 * shop join month/year, follower count, and interactive follow button.
 */
export function ShopTrustSignalsStrip({
  shopCreatedAt,
  ratingSummary,
  responseStats,
  followerCount = null,
  showFollowAction = false,
  previewMode = false,
  tone = "default",
  align = "left",
  className,
}: ShopTrustSignalsStripProps) {
  const signals = resolveShopTrustSignals({
    createdAt: shopCreatedAt,
    ratingSummary,
    responseStats,
    followerCount,
  });
  if (!signals && !showFollowAction) return null;

  const isOnBand = tone === "on-band";
  const pillCls = isOnBand
    ? "border-current/25 bg-transparent text-inherit"
    : "border-border bg-card text-foreground";
  const mutedCls = isOnBand ? "opacity-85" : "text-muted-foreground";

  return (
    <div
      aria-label="Thông tin cửa hàng"
      className={cn(
        "flex flex-wrap items-center gap-2 text-[13px] leading-5 tabular-nums",
        align === "center" && "justify-center",
        className
      )}
    >
      {signals?.rating && (
        <span
          className={cn(
            "inline-flex min-h-8 items-center gap-1.5 rounded-md border px-2.5 py-1 font-medium",
            pillCls
          )}
        >
          {signals.rating.hasRatings ? (
            <>
              <Star
                className={cn(
                  "size-3.5 shrink-0 fill-current",
                  isOnBand ? "text-inherit" : "text-brand"
                )}
                aria-hidden="true"
              />
              <span>
                {signals.rating.scoreText}
                <span className={cn("mx-1.5 font-normal", mutedCls)} aria-hidden="true">
                  ·
                </span>
                <span className={cn("font-normal", mutedCls)}>
                  {signals.rating.countText} đánh giá
                </span>
              </span>
            </>
          ) : (
            <>
              <Star className={cn("size-3.5 shrink-0", mutedCls)} aria-hidden="true" />
              <span className={cn("font-normal", mutedCls)}>{signals.rating.label}</span>
            </>
          )}
        </span>
      )}

      {signals?.response && (
        <span
          className={cn(
            "inline-flex min-h-8 items-center gap-1.5 rounded-md border px-2.5 py-1",
            pillCls
          )}
        >
          <MessageSquare
            className={cn(
              "size-3.5 shrink-0",
              signals.response.hasStats && !isOnBand ? "text-brand" : mutedCls
            )}
            aria-hidden="true"
          />
          {signals.response.hasStats ? (
            <span>
              <span className="font-medium">Phản hồi {signals.response.rateText}</span>
              {signals.response.timeText ? (
                <>
                  <span className={cn("mx-1.5 font-normal", mutedCls)} aria-hidden="true">
                    ·
                  </span>
                  <span className={cn("font-normal", mutedCls)}>{signals.response.timeText}</span>
                </>
              ) : null}
            </span>
          ) : (
            <span className={cn("font-normal", mutedCls)}>{signals.response.label}</span>
          )}
        </span>
      )}

      {signals?.joinedLabel && (
        <span
          className={cn(
            "inline-flex min-h-8 items-center gap-1.5 rounded-md border px-2.5 py-1",
            pillCls
          )}
        >
          <Calendar className={cn("size-3.5 shrink-0", mutedCls)} aria-hidden="true" />
          <span className={mutedCls}>{signals.joinedLabel}</span>
        </span>
      )}

      {(showFollowAction || followerCount !== null) && (
        <ShopFollowButton
          initialFollowerCount={followerCount}
          tone={tone}
          previewMode={previewMode || !showFollowAction}
        />
      )}
    </div>
  );
}
