import React from "react";
import { Gift } from "lucide-react";
import { Money } from "@/components/app/Money";
import { StatusBadge } from "@/components/app/StatusBadge";
import { formatInt } from "@/lib/format";
import { cn } from "@/lib/utils";
import { sanitizeSafeImageUrl } from "@/features/site/safeImageUrl";
import { giftNotice, giftProductLabel, type GwGiftItem } from "./gifts";

/** Gifts of the previewed order, and what is still missing for the next one. */
export function GiftLines({
  gifts,
  className,
}: {
  gifts: readonly GwGiftItem[] | null | undefined;
  className?: string;
}) {
  if (!gifts || gifts.length === 0) return null;
  return (
    <ul className={cn("space-y-3", className)} aria-label="Quà tặng" data-gift-lines="">
      {gifts.map((g) => {
        const notice = giftNotice(g);
        const image = sanitizeSafeImageUrl(g.image_url);
        return (
          <li key={`${g.gift_program_id}:${g.sku_id}`} className="space-y-1.5">
            {g.quantity > 0 && (
              <div className="flex items-center gap-3">
                {image ? (
                  <img
                    src={image}
                    alt=""
                    width={44}
                    height={56}
                    className="h-14 w-11 shrink-0 rounded-md border border-border bg-muted object-cover"
                  />
                ) : (
                  <span className="flex h-14 w-11 shrink-0 items-center justify-center rounded-md border border-border bg-muted text-muted-foreground">
                    <Gift className="size-5" aria-hidden="true" />
                  </span>
                )}
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="line-clamp-2 text-sm font-medium text-foreground">
                    {giftProductLabel(g)}
                  </p>
                  <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <StatusBadge tone="success">Quà tặng</StatusBadge>
                    <span>{g.program_name}</span>
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <Money vnd={0} compareAtVnd={g.unit_price_vnd * g.quantity} size="sm" />
                  <p className="text-xs text-muted-foreground tabular-nums">
                    x{formatInt(g.quantity)}
                  </p>
                </div>
              </div>
            )}
            {notice && (
              <p className="flex items-start gap-2 text-sm text-foreground">
                {g.quantity > 0 ? null : (
                  <Gift className="mt-0.5 size-4 shrink-0 text-brand" aria-hidden="true" />
                )}
                <span>{notice}</span>
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}
