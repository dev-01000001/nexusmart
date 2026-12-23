"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useVisibleRefresh } from "@/hooks/use-visible-refresh";
import { api, getErrorMessage } from "@/lib/api";
import type { GwSellerOrder, SellerShipmentOptions } from "./sellerApiTypes";
import { useSellerContext } from "./SellerShell";

const EARLIEST = "earliest";

/** Pickup slot and delay notice from GHN. When GHN does not answer, the seller ships without them. */
export function GhnPickupOptions({
  address,
  value,
  onChange,
  disabled,
}: {
  address: GwSellerOrder["shipping_address"];
  /** Title of a slot, or "" for the earliest one. */
  value: string;
  onChange: (shift: string) => void;
  disabled: boolean;
}) {
  const [options, setOptions] = useState<SellerShipmentOptions | null>(null);
  const wardCode = address?.ward_code ?? "";
  const street = address?.street_address ?? "";

  const load = useCallback(
    (signal?: AbortSignal) => {
      api<SellerShipmentOptions>("/api/seller/shipping/options", {
        method: "POST",
        body: { carrier_code: "ghn", to_ward_code: wardCode, to_street_address: street },
        signal,
      }).then(
        (next) => setOptions((cur) => (cur && next.pickup_shifts.length === 0 ? cur : next)),
        () => {}
      );
    },
    [wardCode, street]
  );
  useEffect(() => {
    const ctrl = new AbortController();
    load(ctrl.signal);
    return () => ctrl.abort();
  }, [load]);

  // A slot that has passed would silently become the earliest one, so show that before the seller ships.
  const shifts = options?.pickup_shifts ?? [];
  const passed = value !== "" && shifts.length > 0 && !shifts.includes(value);
  useVisibleRefresh(load, value !== "");
  useEffect(() => {
    if (passed) onChange("");
  }, [passed, onChange]);
  return (
    <>
      <Field>
        <FieldLabel htmlFor="detail-pickup-shift">Ca lấy hàng</FieldLabel>
        <Select
          value={value || EARLIEST}
          disabled={disabled || shifts.length === 0}
          onValueChange={(next) => onChange(next === EARLIEST ? "" : next)}
        >
          <SelectTrigger id="detail-pickup-shift" className="w-full bg-card">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={EARLIEST}>Sớm nhất có thể</SelectItem>
            {shifts.map((title) => (
              <SelectItem key={title} value={title}>
                {title}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {options?.delivery_warning ? (
        <Alert className="sm:col-span-2">
          <AlertTriangle className="size-4 text-badge-warning-ink" aria-hidden="true" />
          <AlertTitle>Giao Hàng Nhanh báo khu vực này có thể giao chậm</AlertTitle>
          <AlertDescription>{options.delivery_warning}</AlertDescription>
        </Alert>
      ) : null}
    </>
  );
}

/** Asks GHN to stop trying and bring the parcel back to the shop. */
export function GhnReturnRequest({
  orderId,
  onRequested,
}: {
  orderId: string;
  onRequested: () => void;
}) {
  const { showToast } = useSellerContext();
  const [busy, setBusy] = useState(false);

  const handleRequest = async () => {
    setBusy(true);
    try {
      await api(`/api/seller/orders/${encodeURIComponent(orderId)}/shipment/return`, {
        method: "POST",
      });
      showToast("Đã gửi yêu cầu hoàn hàng cho Giao Hàng Nhanh.");
      onRequested();
    } catch (err) {
      showToast(getErrorMessage(err, "Không thể gửi yêu cầu hoàn hàng. Vui lòng thử lại."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2">
      <p className="text-muted-foreground">
        Giao Hàng Nhanh đang giữ kiện hàng. Nếu không muốn giao tiếp, bạn có thể yêu cầu hoàn hàng.
      </p>
      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Button type="button" variant="outline" size="sm" disabled={busy}>
            {busy ? "Đang gửi..." : "Yêu cầu hoàn hàng"}
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Yêu cầu hoàn hàng về cửa hàng?</AlertDialogTitle>
            <AlertDialogDescription>
              Giao Hàng Nhanh sẽ ngừng giao đơn này và trả kiện hàng về địa chỉ lấy hàng của cửa
              hàng. Bạn không thể hoàn tác, và có thể phát sinh phí hoàn hàng.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Để sau</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleRequest()}>
              Yêu cầu hoàn hàng
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
