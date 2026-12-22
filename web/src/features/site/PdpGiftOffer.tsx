import React from "react";
import { Gift } from "lucide-react";
import { giftRuleLabel, giftsForQuantity, type GwGiftProgram } from "@/features/commerce/gifts";
import { formatDateVi, formatInt, formatVnd } from "@/lib/format";
import { sanitizeSafeImageUrl } from "./safeImageUrl";

export interface PdpGiftOfferProps {
  /** Programs that include at least one SKU of this product. */
  programs: readonly GwGiftProgram[];
  /** "" until the shopper has picked every option. */
  skuId: string;
  quantity: number;
  stock: number;
  /** The chosen SKU currently sells at the Flash Sale price, which earns no gift. */
  isFlashPrice: boolean;
}

function offerStatus(p: GwGiftProgram, { quantity, stock, isFlashPrice }: PdpGiftOfferProps) {
  if (isFlashPrice) return "Không áp dụng khi mua với giá Flash Sale.";
  const gifts = giftsForQuantity(p, quantity, stock);
  if (gifts > 0) return `Mua ${formatInt(quantity)}, bạn được tặng ${formatInt(gifts)}.`;
  if (quantity >= p.buy_quantity) return "Phân loại này không còn đủ hàng để tặng.";
  return `Chọn thêm ${formatInt(p.buy_quantity - quantity)} sản phẩm để được tặng ${formatInt(p.gift_quantity)}.`;
}

/** "Mua X tặng Y" box of the product page. The cart preview has the final word on what is given. */
export function PdpGiftOffer(props: PdpGiftOfferProps) {
  const { programs, skuId } = props;
  const program = skuId
    ? programs.find((p) => p.skus.some((s) => s.sku_id === skuId))
    : programs[0];
  if (!program) {
    return programs.length > 0 ? (
      <p className="text-sm text-muted-foreground">
        {giftRuleLabel(programs[0])} áp dụng cho phân loại khác của sản phẩm này.
      </p>
    ) : null;
  }

  const image = sanitizeSafeImageUrl(program.gift?.image_url);
  const conditions = [
    program.min_order_vnd > 0 && `Đơn từ ${formatVnd(program.min_order_vnd)}`,
    program.max_gifts_per_order > 0 &&
      `Tối đa ${formatInt(program.max_gifts_per_order)} quà mỗi đơn`,
    `Đến hết ngày ${formatDateVi(program.ends_at)}`,
  ].filter(Boolean);

  return (
    <div
      className="flex items-start gap-3 rounded-xl border border-badge-success-ink/25 bg-badge-success-bg p-3.5"
      data-slot="pdp-gift-offer"
    >
      {image ? (
        <img
          src={image}
          alt=""
          width={44}
          height={56}
          className="h-14 w-11 shrink-0 rounded-md border border-border bg-card object-cover"
        />
      ) : (
        <Gift className="mt-0.5 size-5 shrink-0 text-badge-success-ink" aria-hidden="true" />
      )}
      <div className="min-w-0 space-y-1 text-sm">
        <p className="font-semibold text-badge-success-ink">{giftRuleLabel(program)}</p>
        {skuId ? (
          <p className="text-foreground" role="status">
            {offerStatus(program, props)}
          </p>
        ) : null}
        <p className="text-xs text-muted-foreground tabular-nums">{conditions.join(" · ")}</p>
      </div>
    </div>
  );
}
