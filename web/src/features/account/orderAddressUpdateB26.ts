// UC-B26 buyer shipping address update helpers: PENDING status support + prepaid surcharge choice.
import type { UpdateOrderAddressResponse } from "../../lib/a8-types.ts";
import { extractSafeAddressFeeQuote, isPrepaidOrderMethod } from "../../lib/a8-types.ts";
import { sanitizeSafeUrl } from "../../lib/site/theme.ts";

export interface UpdateOrderAddressResponseB26 extends UpdateOrderAddressResponse {
  address_change_payment_id?: string;
  surcharge_amount_vnd?: number;
  surcharge_qr_url?: string;
  surcharge_qr_code?: string;
  surcharge_pay_url?: string;
  surcharge_expires_at?: string | null;
}

export type AddressPreviewClassificationB26 =
  | "cod_increase"
  | "cod_decrease"
  | "no_fee_change"
  | "prepaid_surcharge_required"
  | "pending_online_increase"
  | "prepaid_increase_blocked"
  | "prepaid_unchanged";

export interface SurchargePaymentInfo {
  paymentId: string;
  amountVnd: number;
  qrUrl: string;
  qrCode: string;
  payUrl: string;
  expiresAt: string;
}

/**
 * UC-B26: buyer can edit shipping address while order is PENDING, CONFIRMED, or PREPARING
 * (before carrier pickup) as long as no async shipment job is actively QUEUED.
 */
export function canBuyerUpdateOrderAddressB26(
  order?: { status?: string | null; shipment_job_status?: string | null } | null
): boolean {
  if (!order) return false;
  const st = (order.status ?? "").trim().toUpperCase();
  if (st !== "PENDING" && st !== "CONFIRMED" && st !== "PREPARING") return false;
  const jobSt = (order.shipment_job_status ?? "").trim().toUpperCase();
  return jobSt !== "QUEUED";
}

export function classifyAddressUpdatePreviewB26(input: {
  paymentMethod: string | null | undefined;
  paymentStatus?: string | null | undefined;
  orderStatus?: string | null | undefined;
  preview: Pick<
    UpdateOrderAddressResponseB26,
    "fee_delta_vnd" | "requires_fee_confirmation" | "blocked_prepaid_increase"
  >;
}): AddressPreviewClassificationB26 {
  const prepaid = isPrepaidOrderMethod(input.paymentMethod);
  const delta = Math.trunc(input.preview.fee_delta_vnd ?? 0);
  const orderStatus = (input.orderStatus ?? "").trim().toUpperCase();
  const paymentStatus = (input.paymentStatus ?? "").trim().toUpperCase();

  if (prepaid) {
    if (input.preview.blocked_prepaid_increase) {
      return "prepaid_increase_blocked";
    }
    if (delta > 0) {
      const isPaid = paymentStatus === "SUCCEEDED" || paymentStatus === "PAID";
      if (orderStatus === "PENDING" && !isPaid) {
        return "pending_online_increase";
      }
      return "prepaid_surcharge_required";
    }
    return "prepaid_unchanged";
  }

  if (input.preview.requires_fee_confirmation || delta > 0) {
    return "cod_increase";
  }
  if (delta < 0) {
    return "cod_decrease";
  }
  return "no_fee_change";
}

export function applyTopLevelAddressFeeQuoteB26(
  rawBody: unknown,
  previousPreview: UpdateOrderAddressResponseB26
): UpdateOrderAddressResponseB26 | null {
  const safeQuote = extractSafeAddressFeeQuote(rawBody);
  if (!safeQuote) return null;
  const feeDelta = safeQuote.fee_delta_vnd;
  return {
    ...previousPreview,
    old_shipping_fee_vnd: safeQuote.old_shipping_fee_vnd,
    new_shipping_fee_vnd: safeQuote.new_shipping_fee_vnd,
    fee_delta_vnd: feeDelta,
    new_total_payable_vnd: safeQuote.new_total_payable_vnd,
    preview_only: true,
    requires_fee_confirmation: feeDelta > 0,
    blocked_prepaid_increase: false,
  };
}

export function extractSurchargePaymentInfo(
  res: Partial<UpdateOrderAddressResponseB26> | null | undefined
): SurchargePaymentInfo | null {
  const paymentId = (res?.address_change_payment_id ?? "").trim();
  const amountVnd =
    typeof res?.surcharge_amount_vnd === "number" && Number.isFinite(res.surcharge_amount_vnd)
      ? Math.trunc(res.surcharge_amount_vnd)
      : 0;
  if (!paymentId || amountVnd <= 0) return null;

  return {
    paymentId,
    amountVnd,
    qrUrl: sanitizeSafeUrl(res?.surcharge_qr_url),
    qrCode: (res?.surcharge_qr_code ?? "").trim(),
    payUrl: sanitizeSafeUrl(res?.surcharge_pay_url),
    expiresAt: typeof res?.surcharge_expires_at === "string" ? res.surcharge_expires_at.trim() : "",
  };
}

/**
 * Builds the `/checkout/pending/<paymentId>?order=<orderId>` link for an existing
 * pending address-change surcharge payment persisted on the order (survives page reload).
 */
export function buildPendingAddressSurchargeHref(
  order:
    | { id?: string | null; pendingAddressChangePaymentId?: string | null; backendStatus?: string }
    | null
    | undefined
): string | null {
  const orderId = (order?.id ?? "").trim();
  const paymentId = (order?.pendingAddressChangePaymentId ?? "").trim();
  if (!orderId || !paymentId) return null;
  const status = (order?.backendStatus ?? "").trim().toUpperCase();
  if (status === "CANCELLED" || status === "COMPLETED" || status === "RETURNED") {
    return null;
  }
  return `/checkout/pending/${encodeURIComponent(paymentId)}?order=${encodeURIComponent(orderId)}`;
}
