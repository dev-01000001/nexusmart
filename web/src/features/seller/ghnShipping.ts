import type { GwOrderShipment } from "./sellerApiTypes.ts";

/** Paper sizes GHN prints its own label on (`ghnLabelPages` in shipping-service). */
export const GHN_LABEL_SIZES = [
  { size: "A5", label: "In nhãn GHN khổ A5" },
  { size: "80x80", label: "In nhãn GHN khổ 80 × 80 mm" },
  { size: "52x70", label: "In nhãn GHN khổ 52 × 70 mm" },
] as const;

export function isGhn(carrierCode: string | null | undefined): boolean {
  return (carrierCode ?? "").trim().toLowerCase() === "ghn";
}

export function buildGhnLabelHref(trackingCode: string, size: string): string {
  return `/api/shipping/labels/ghn?${new URLSearchParams({ code: trackingCode.trim(), size })}`;
}

/** GHN could not deliver the parcel and still holds it, so the shop may ask for it back. */
export function canRequestGhnReturn(
  shipment: Pick<GwOrderShipment, "carrier_code" | "status" | "exception_kind"> | null
): boolean {
  return Boolean(
    shipment &&
    isGhn(shipment.carrier_code) &&
    shipment.status.toUpperCase() === "FAILED" &&
    !shipment.exception_kind
  );
}

/** What the shop lets a buyer do with the parcel before paying the courier. */
export const INSPECTION_POLICIES = [
  { value: "NOT_ALLOWED", label: "Không cho xem hàng" },
  { value: "VIEW_ONLY", label: "Cho xem hàng, không cho thử" },
  { value: "TRY_ON", label: "Cho xem và thử hàng" },
] as const;

export const DEFAULT_INSPECTION_POLICY = "VIEW_ONLY";
