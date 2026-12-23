// Waiting room of a popular product at checkout. Zero Next.js imports so Node unit tests run directly.

import { normalizeFlashSaleQueueResponse, type FlashSaleQueueStatusDTO } from "./flashSaleQueue.ts";

export type CheckoutQueueStatus = Pick<
  FlashSaleQueueStatusDTO,
  "status" | "position" | "total_waiting" | "retry_after_ms"
>;

/** The checkout error carries no place, so the first check comes soon after it. */
export const FIRST_CHECKOUT_QUEUE_CHECK: CheckoutQueueStatus = {
  status: "WAITING",
  position: 0,
  total_waiting: 0,
  retry_after_ms: 300,
};

export function toCheckoutQueueStatus(raw: Record<string, unknown> | null): CheckoutQueueStatus {
  const { status, position, total_waiting, retry_after_ms } = normalizeFlashSaleQueueResponse(
    raw,
    ""
  );
  return { status, position, total_waiting, retry_after_ms };
}
