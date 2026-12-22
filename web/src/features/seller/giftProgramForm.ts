import {
  isoToVnLocalInput,
  localVnInputToIso,
  resolveSubmitVnDatetimeLocal,
} from "../admin/adminMeta.ts";
import { formatInt, formatVnd } from "../../lib/format.ts";
import { giftProductLabel, type GwGiftProgram } from "../commerce/gifts.ts";

const DAY_MS = 24 * 3600 * 1000;

/** Form state: numbers stay strings so an empty limit field can mean "no limit". */
export interface GiftProgramForm {
  name: string;
  startsAt: string;
  endsAt: string;
  skuIds: string[];
  buyQuantity: string;
  giftQuantity: string;
  /** "" gives more of the bought SKU. */
  giftSkuId: string;
  minOrderVnd: string;
  maxGiftsPerOrder: string;
  perUserLimit: string;
  totalLimit: string;
}

export function newGiftProgramForm(nowMs: number): GiftProgramForm {
  return {
    name: "",
    startsAt: isoToVnLocalInput(new Date(nowMs).toISOString()),
    endsAt: isoToVnLocalInput(new Date(nowMs + 7 * DAY_MS).toISOString()),
    skuIds: [],
    buyQuantity: "1",
    giftQuantity: "1",
    giftSkuId: "",
    minOrderVnd: "",
    maxGiftsPerOrder: "",
    perUserLimit: "",
    totalLimit: "",
  };
}

export function giftProgramToForm(p: GwGiftProgram): GiftProgramForm {
  const limit = (n: number) => (n > 0 ? String(n) : "");
  return {
    name: p.name,
    startsAt: isoToVnLocalInput(p.starts_at),
    endsAt: isoToVnLocalInput(p.ends_at),
    skuIds: p.skus.map((s) => s.sku_id),
    buyQuantity: String(p.buy_quantity),
    giftQuantity: String(p.gift_quantity),
    giftSkuId: p.gift?.sku_id ?? "",
    minOrderVnd: limit(p.min_order_vnd),
    maxGiftsPerOrder: limit(p.max_gifts_per_order),
    perUserLimit: limit(p.per_user_limit),
    totalLimit: limit(p.total_limit),
  };
}

/** Request body. The time inputs only hold minutes, so an untouched time keeps the stored value. */
export function giftProgramPayload(form: GiftProgramForm, editing: GwGiftProgram | null) {
  const time = (local: string, stored: string | undefined) =>
    editing ? (resolveSubmitVnDatetimeLocal(local, stored) ?? stored) : localVnInputToIso(local);
  return {
    name: form.name.trim(),
    starts_at: time(form.startsAt, editing?.starts_at),
    ends_at: time(form.endsAt, editing?.ends_at),
    sku_ids: form.skuIds,
    buy_quantity: form.buyQuantity,
    gift_quantity: form.giftQuantity,
    gift_sku_id: form.giftSkuId,
    min_order_vnd: form.minOrderVnd,
    max_gifts_per_order: form.maxGiftsPerOrder,
    per_user_limit: form.perUserLimit,
    total_limit: form.totalLimit,
  };
}

/** Explains the rule with a worked example, so the seller sees what customers will really get. */
export function describeGiftRule(
  form: Pick<GiftProgramForm, "buyQuantity" | "giftQuantity">,
  gift: { product_name: string; sku_name: string; unit_price_vnd: number } | null
): string {
  const buy = Number(form.buyQuantity);
  const free = Number(form.giftQuantity);
  if (!Number.isInteger(buy) || !Number.isInteger(free) || buy < 1 || free < 1) return "";
  if (gift) {
    return `Mua ${formatInt(buy)} sản phẩm bất kỳ trong danh sách, tặng ${formatInt(free)} ${giftProductLabel(gift)} (trị giá ${formatVnd(gift.unit_price_vnd * free)}).`;
  }
  const percent = Math.round((free * 100) / (buy + free));
  return `Mua ${formatInt(buy)} sản phẩm cùng phân loại, nhận ${formatInt(buy + free)} và trả tiền ${formatInt(buy)}. Tương đương giảm ${formatInt(percent)}% mỗi sản phẩm.`;
}

/** "Đơn từ 200.000₫ · Tối đa 3 quà mỗi đơn · …" */
export function giftLimitSummary(p: GwGiftProgram): string {
  return [
    p.min_order_vnd > 0 && `Đơn từ ${formatVnd(p.min_order_vnd)}`,
    p.max_gifts_per_order > 0 && `Tối đa ${formatInt(p.max_gifts_per_order)} quà mỗi đơn`,
    p.per_user_limit > 0 && `${formatInt(p.per_user_limit)} quà mỗi khách hàng`,
  ]
    .filter(Boolean)
    .join(" · ");
}
