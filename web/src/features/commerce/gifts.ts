import { formatInt, formatVnd } from "../../lib/format.ts";
import type { GwCart } from "./types.ts";

/** One gift of a previewed order, or what the order still misses to earn it (`entitled_quantity` 0). */
export interface GwGiftItem {
  gift_program_id: string;
  program_name: string;
  sku_id: string;
  product_id: string;
  product_name: string;
  sku_name: string;
  image_url: string;
  unit_price_vnd: number;
  buy_quantity: number;
  gift_quantity: number;
  quantity: number;
  entitled_quantity: number;
  shortage_reason: string;
  missing_quantity: number;
  missing_order_vnd: number;
  same_sku: boolean;
}

export interface GwGiftProgram {
  id: string;
  shop_id: string;
  name: string;
  status: string;
  starts_at: string;
  ends_at: string;
  skus: Array<{ sku_id: string; product_id: string }>;
  buy_quantity: number;
  gift_quantity: number;
  /** null: the gift is the bought SKU itself. */
  gift: Pick<
    GwGiftItem,
    "sku_id" | "product_id" | "product_name" | "sku_name" | "image_url" | "unit_price_vnd"
  > | null;
  min_order_vnd: number;
  max_gifts_per_order: number;
  per_user_limit: number;
  total_limit: number;
  gifted_count: number;
}

export function giftProductLabel(gift: { product_name: string; sku_name: string }): string {
  const name = gift.product_name || "Quà tặng";
  return gift.sku_name && gift.sku_name !== "Mặc định" ? `${name} (${gift.sku_name})` : name;
}

/** "Mua 2 tặng 1", or "Mua 2 tặng 1 Túi vải (Trắng)" when the gift is another product. */
export function giftRuleLabel(
  p: Pick<GwGiftProgram, "buy_quantity" | "gift_quantity" | "gift">
): string {
  const rule = `Mua ${formatInt(p.buy_quantity)} tặng ${formatInt(p.gift_quantity)}`;
  return p.gift ? `${rule} ${giftProductLabel(p.gift)}` : rule;
}

/** Why the buyer gets fewer gifts than earned, or what is missing for the first one. */
export function giftNotice(g: GwGiftItem): string | null {
  const label = giftProductLabel(g);
  if (g.entitled_quantity <= 0) {
    const missingUnits =
      g.missing_quantity > 0
        ? g.same_sku
          ? `${formatInt(g.missing_quantity)} ${label}`
          : `${formatInt(g.missing_quantity)} sản phẩm trong chương trình “${g.program_name}”`
        : "";
    const missingValue =
      g.missing_order_vnd > 0 ? `${formatVnd(g.missing_order_vnd)} tiền hàng` : "";
    if (!missingUnits && !missingValue) return null;
    // The missing units already name the product; a missing order value alone does not.
    const reward =
      g.same_sku && missingUnits
        ? `tặng thêm ${formatInt(g.gift_quantity)}`
        : `tặng ${formatInt(g.gift_quantity)} ${label}`;
    if (missingUnits && missingValue) {
      return `Còn thiếu ${missingUnits} và ${missingValue} để được ${reward}.`;
    }
    return `Mua thêm ${missingUnits || missingValue} để được ${reward}.`;
  }
  if (g.quantity >= g.entitled_quantity) return null;
  const given = `${formatInt(g.quantity)}/${formatInt(g.entitled_quantity)}`;
  if (g.shortage_reason === "USER_LIMIT") {
    return g.quantity > 0
      ? `Đơn này được tặng ${given} quà vì bạn đã đạt giới hạn quà của chương trình.`
      : `Bạn đã nhận đủ số quà của chương trình “${g.program_name}”.`;
  }
  return g.quantity > 0
    ? `Quà sắp hết nên đơn này được tặng ${given} quà.`
    : `Quà tặng ${label} của chương trình “${g.program_name}” đã hết.`;
}

/** Gifts the buyer was shown; checkout refuses to place the order with fewer. */
export function toExpectedGifts(gifts: readonly GwGiftItem[] | null | undefined) {
  return (gifts ?? [])
    .filter((g) => g.quantity > 0)
    .map((g) => ({
      gift_program_id: g.gift_program_id,
      sku_id: g.sku_id,
      quantity: g.quantity,
    }));
}

/** Adds the short card label ("Mua 2 tặng 1") to products with a SKU in a running program. */
export function withGiftLabels<T extends { id: string; backendId?: string }>(
  products: readonly T[],
  programs: readonly GwGiftProgram[]
): Array<T & { giftLabel?: string }> {
  const labels = new Map<string, string>();
  for (const p of programs) {
    const label = p.gift
      ? `Mua ${formatInt(p.buy_quantity)} tặng quà`
      : giftRuleLabel({ ...p, gift: null });
    for (const s of p.skus) labels.set(s.product_id, label);
  }
  return products.map((product) => {
    const giftLabel = labels.get(product.backendId || product.id);
    return giftLabel ? { ...product, giftLabel } : product;
  });
}

/**
 * What `quantity` paid units of one SKU earn on their own. `stock` caps gifts taken from the same
 * SKU; per-customer limits and the rest of the cart are only known to the preview.
 */
export function giftsForQuantity(p: GwGiftProgram, quantity: number, stock: number): number {
  let gifts = Math.floor(quantity / p.buy_quantity) * p.gift_quantity;
  if (p.max_gifts_per_order > 0) gifts = Math.min(gifts, p.max_gifts_per_order);
  if (!p.gift) gifts = Math.min(gifts, Math.max(0, stock - quantity));
  return gifts;
}

/** What the gift box says about the chosen SKU and quantity. */
export function giftOfferStatus(
  p: GwGiftProgram,
  { quantity, stock, isFlashPrice }: { quantity: number; stock: number; isFlashPrice: boolean }
): string {
  if (isFlashPrice) return "Không áp dụng khi mua với giá Flash Sale.";
  const gifts = giftsForQuantity(p, Math.max(quantity, p.buy_quantity), stock);
  if (gifts <= 0) return "Phân loại này không còn đủ hàng để tặng.";
  return quantity >= p.buy_quantity
    ? `Mua ${formatInt(quantity)}, bạn được tặng ${formatInt(gifts)}.`
    : `Chọn thêm ${formatInt(p.buy_quantity - quantity)} sản phẩm để được tặng ${formatInt(gifts)}.`;
}

/** The cart line of `skuId` as the gift box needs it; null when no program covers this SKU. */
export function cartLineGiftOffer(
  programs: readonly GwGiftProgram[],
  cart: GwCart | null | undefined,
  skuId: string
): { skuId: string; quantity: number; stock: number } | null {
  if (!programs.some((p) => p.skus.some((s) => s.sku_id === skuId))) return null;
  const line = (cart?.shop_groups ?? [])
    .flatMap((group) => group.items ?? [])
    .find((item) => item.sku_id === skuId);
  return line ? { skuId, quantity: line.quantity, stock: line.available_stock } : null;
}
