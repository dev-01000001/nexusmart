import { GatewayError } from "../../lib/server/errors.ts";
import { isValidResourceId } from "./sellerValidation.ts";

/**
 * Shapes the create/update body for the gateway. The promotion service owns the rules and answers
 * with a Vietnamese reason, so nothing is clamped or guessed here.
 */
export function readGiftProgramBody(raw: Record<string, unknown> | null) {
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const int = (v: unknown) => {
    const n = v === undefined || v === null || v === "" ? 0 : Number(v);
    if (!Number.isInteger(n)) throw new GatewayError("invalid", "INVALID_GIFT_PROGRAM_BODY");
    return n;
  };
  const skuIds = Array.isArray(raw?.sku_ids) ? raw.sku_ids : [];
  const giftSkuId = text(raw?.gift_sku_id);
  if (!skuIds.every(isValidResourceId) || (giftSkuId && !isValidResourceId(giftSkuId))) {
    throw new GatewayError("invalid", "INVALID_GIFT_PROGRAM_BODY");
  }
  return {
    name: text(raw?.name),
    starts_at: text(raw?.starts_at),
    ends_at: text(raw?.ends_at),
    sku_ids: skuIds,
    buy_quantity: int(raw?.buy_quantity),
    gift_quantity: int(raw?.gift_quantity),
    gift_sku_id: giftSkuId,
    min_order_vnd: int(raw?.min_order_vnd),
    max_gifts_per_order: int(raw?.max_gifts_per_order),
    per_user_limit: int(raw?.per_user_limit),
    total_limit: int(raw?.total_limit),
  };
}

export const GIFT_PROGRAM_BODY_MESSAGES = {
  INVALID_GIFT_PROGRAM_BODY:
    "Vui lòng chọn sản phẩm và nhập số lượng, giới hạn bằng số nguyên hợp lệ.",
};
