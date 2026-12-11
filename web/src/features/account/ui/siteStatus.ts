import { orderStatusTone, type StatusTone } from "@/components/app/statusTone";
import { formatDateTimeVi } from "@/lib/format";
import {
  RETURN_MAIN_MILESTONES,
  RETURN_REFUND_ONLY_MILESTONES,
  type BadgeTone,
  type PaymentRefundContext,
  type ReturnLifecycleStep,
  getPaymentStatusInfo,
  getReturnLifecycleProgress,
  normalizeEnumSuffix,
} from "../orderMeta";

export {
  RETURN_MAIN_MILESTONES,
  RETURN_REFUND_ONLY_MILESTONES,
  getReturnLifecycleProgress,
  orderStatusTone,
  type ReturnLifecycleStep,
};

export const SITE_PAGE_CONTAINER =
  "mx-auto w-full max-w-[var(--site-max-w,1260px)] px-[clamp(1rem,2.2vw,2rem)] py-6 md:py-8";

export function badgeToneToStatusTone(tone: BadgeTone): StatusTone {
  switch (tone) {
    case "pos":
      return "success";
    case "warn":
      return "warning";
    case "neg":
      return "critical";
    default:
      return "neutral";
  }
}

export function paymentStatusTone(
  paymentStatus: string,
  paymentMethod: string,
  orderStatus?: string,
  refundContext?: PaymentRefundContext | null
): StatusTone {
  return badgeToneToStatusTone(
    getPaymentStatusInfo(paymentStatus, paymentMethod, orderStatus, refundContext).tone
  );
}

export function shipmentStatusTone(rawStatus: string | undefined): StatusTone {
  const key = normalizeEnumSuffix(rawStatus, "SHIPMENT_STATUS_");
  switch (key) {
    case "DELIVERED":
      return "success";
    case "PICKED_UP":
    case "IN_TRANSIT":
    case "OUT_FOR_DELIVERY":
    case "SHIPPING":
      return "info";
    case "CREATED":
    case "PENDING":
    case "READY_TO_PICK":
    case "READY_TO_SHIP":
    case "AWAITING_PICKUP":
      return "attention";
    case "FAILED":
    case "DELIVERY_FAILED":
    case "LOST":
      return "critical";
    case "RETURNED":
    case "RETURNING":
    case "CANCELLED":
    default:
      return "neutral";
  }
}

export function returnStatusTone(rawStatus: string | undefined): StatusTone {
  const key = normalizeEnumSuffix(rawStatus, "RETURN_STATUS_");
  switch (key) {
    case "PENDING":
    case "AWAITING_SHIPMENT":
    case "ESCALATED":
      return "attention";
    case "EVIDENCE_REQUESTED":
      return "warning";
    case "IN_TRANSIT":
    case "RECEIVED":
    case "REFUNDING":
      return "info";
    case "REFUNDED":
    case "EXCHANGED":
      return "success";
    case "REJECTED":
      return "critical";
    case "CLOSED":
    default:
      return "neutral";
  }
}

export function refundStatusTone(
  rawStatus: string | undefined,
  refund?: { provider_m_refund_id?: string | null } | null
): StatusTone {
  const key = normalizeEnumSuffix(rawStatus, "REFUND_STATUS_");
  switch (key) {
    case "DONE":
    case "COMPLETED":
      return "success";
    case "MANUAL_REVIEW":
      return "warning";
    case "PENDING":
      return refund?.provider_m_refund_id ? "info" : "attention";
    case "PENDING_APPROVAL":
      return "attention";
    case "FAILED":
    case "REJECTED":
      return "critical";
    default:
      return "neutral";
  }
}

export function splitDateTimeVi(iso: string): { date: string; time: string } | null {
  const formatted = formatDateTimeVi(iso);
  if (!formatted) return null;
  const parts = formatted.includes(", ") ? formatted.split(", ") : formatted.split(" · ");
  if (parts.length !== 2) return null;
  return { date: parts[0], time: parts[1] };
}
