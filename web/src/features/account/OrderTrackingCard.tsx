"use client";

import { useState, type ReactNode } from "react";
import {
  AlertCircle,
  ClipboardCheck,
  Copy,
  House,
  Package,
  Truck,
  type LucideIcon,
} from "lucide-react";
import { StatusBadge } from "@/components/app/StatusBadge";
import { Timeline, type TimelineItem } from "@/components/app/Timeline";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { GATEWAY_ORDER_STATUS_LABELS, formatCarrierLabel, formatDateTimeVi } from "@/lib/format";
import type { GatewayShipment, GatewayShipmentEvent } from "@/lib/gateway-types";
import { cn } from "@/lib/utils";
import { describeDeliveryEstimate } from "./deliveryEstimate";
import { getShipmentStatusInfo } from "./orderMeta";
import type { OrderView } from "./orderView";
import { withPickupEvent } from "./parcelTimeline";
import { shipmentStatusTone } from "./ui/siteStatus";

const LATEST_EVENTS = 3;
/** Parcel states the order status does not tell the buyer about. */
const PARCEL_PROBLEMS = ["FAILED", "RETURNING", "RETURNED"];

const STEP_BY_STATUS: Record<string, number> = {
  PENDING: 0,
  CONFIRMED: 0,
  PREPARING: 1,
  SHIPPING: 2,
  DELIVERED: 3,
  COMPLETED: 3,
};

function orderSteps(status: string): Array<{ label: string; icon: LucideIcon }> {
  return [
    {
      label: GATEWAY_ORDER_STATUS_LABELS[status === "PENDING" ? "PENDING" : "CONFIRMED"],
      icon: ClipboardCheck,
    },
    { label: GATEWAY_ORDER_STATUS_LABELS.PREPARING, icon: Package },
    { label: GATEWAY_ORDER_STATUS_LABELS.SHIPPING, icon: Truck },
    {
      label: GATEWAY_ORDER_STATUS_LABELS[status === "COMPLETED" ? "COMPLETED" : "DELIVERED"],
      icon: House,
    },
  ];
}

export interface OrderTrackingCardProps {
  order: OrderView;
  shipment: GatewayShipment | null;
  shipmentEvents: GatewayShipmentEvent[];
  statusMeta: { label: string; description: string };
  onCopy: (value: string, label: string) => void;
  /** Shown under the tracking code, for example the redelivery form. */
  children?: ReactNode;
}

/** Everything a buyer checks while waiting: arrival date, current step, tracking code, latest updates. */
export function OrderTrackingCard({
  order,
  shipment,
  shipmentEvents,
  statusMeta,
  onCopy,
  children,
}: OrderTrackingCardProps) {
  const [showAll, setShowAll] = useState(false);

  const status = order.backendStatus.toUpperCase();
  const currentStep = STEP_BY_STATUS[status];
  const estimate =
    status === "PREPARING" || status === "SHIPPING"
      ? describeDeliveryEstimate(shipment?.estimated_delivery_at)
      : null;
  const trackingCode = shipment?.tracking_code || order.trackingCode;
  const carrier = shipment?.carrier_code
    ? formatCarrierLabel(shipment.carrier_code)
    : order.carrier;
  const parcelProblem =
    shipment && PARCEL_PROBLEMS.includes(shipment.status.toUpperCase()) ? shipment.status : null;

  const events: TimelineItem[] = withPickupEvent(order.timeline, shipmentEvents)
    .map((ev, idx) => ({
      id: `${ev.timestamp}-${idx}`,
      at: ev.timestamp ? formatDateTimeVi(ev.timestamp) : "",
      title: ev.title,
      description: ev.note || undefined,
    }))
    .reverse();

  return (
    <Card className="border border-border">
      <CardHeader className="border-b border-border pb-4">
        <CardTitle>Theo dõi đơn hàng</CardTitle>
        {parcelProblem && (
          <CardAction>
            <StatusBadge tone={shipmentStatusTone(parcelProblem)}>
              {getShipmentStatusInfo(parcelProblem, shipment?.exception_kind).label}
            </StatusBadge>
          </CardAction>
        )}
      </CardHeader>
      <CardContent className="space-y-5">
        {estimate && (
          <div className="space-y-0.5">
            <p
              className={cn(
                "text-lg font-semibold",
                estimate.late ? "text-badge-warning-ink" : "text-foreground"
              )}
            >
              {estimate.text}
            </p>
            {estimate.late && (
              <p className="text-sm text-muted-foreground">
                Bạn có thể nhắn cửa hàng để hỏi tình hình giao hàng.
              </p>
            )}
          </div>
        )}

        {currentStep === undefined ? (
          <Alert variant={status === "CANCELLED" ? "destructive" : "default"}>
            <AlertCircle className="size-4" aria-hidden="true" />
            <AlertTitle>{statusMeta.label}</AlertTitle>
            <AlertDescription>
              {order.returnReason ?? order.cancelReason ?? statusMeta.description}
            </AlertDescription>
          </Alert>
        ) : (
          <ol className="grid grid-cols-4" aria-label="Các bước xử lý đơn hàng">
            {orderSteps(status).map(({ label, icon: Icon }, idx) => {
              const reached = idx <= currentStep;
              return (
                <li
                  key={label}
                  aria-current={idx === currentStep ? "step" : undefined}
                  className="relative flex flex-col items-center gap-2 px-1 text-center"
                >
                  {idx > 0 && (
                    <span
                      aria-hidden="true"
                      className={cn(
                        "absolute top-4 right-1/2 h-0.5 w-full",
                        reached ? "bg-brand" : "bg-border"
                      )}
                    />
                  )}
                  <span
                    aria-hidden="true"
                    className={cn(
                      "relative z-10 flex size-8 items-center justify-center rounded-full border",
                      reached
                        ? "border-brand bg-brand text-brand-foreground"
                        : "border-border bg-card text-muted-foreground"
                    )}
                  >
                    <Icon className="size-4" />
                  </span>
                  <span
                    className={cn(
                      "text-xs",
                      idx === currentStep
                        ? "font-semibold text-foreground"
                        : reached
                          ? "text-foreground"
                          : "text-muted-foreground"
                    )}
                  >
                    {label}
                  </span>
                </li>
              );
            })}
          </ol>
        )}

        {trackingCode && (
          <div className="flex items-center justify-between gap-3 rounded-md border border-border bg-muted/40 py-1.5 pr-1.5 pl-3">
            <div className="min-w-0 text-sm">
              {carrier && <span className="block text-xs text-muted-foreground">{carrier}</span>}
              <span className="block truncate font-mono font-medium text-foreground tabular-nums">
                {trackingCode}
              </span>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="min-h-10 shrink-0 sm:min-h-8"
              aria-label="Sao chép mã vận đơn"
              onClick={() => onCopy(trackingCode, "mã vận đơn")}
            >
              <Copy className="size-3.5" aria-hidden="true" />
              <span>Sao chép</span>
            </Button>
          </div>
        )}

        {shipment?.exception_kind && (
          <p className="text-sm text-foreground">
            Đơn vị vận chuyển không thể giao lại kiện hàng này. Vui lòng nhắn cửa hàng để được gửi
            lại hoặc hoàn tiền.
          </p>
        )}

        {children}

        {events.length > 0 && (
          <div className="space-y-3 border-t border-border pt-4">
            <h3 className="text-sm font-semibold text-foreground">Hành trình</h3>
            <Timeline items={showAll ? events : events.slice(0, LATEST_EVENTS)} />
            {events.length > LATEST_EVENTS && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="min-h-10 sm:min-h-8"
                aria-expanded={showAll}
                onClick={() => setShowAll((v) => !v)}
              >
                {showAll ? "Thu gọn" : `Xem đủ ${events.length} mốc`}
              </Button>
            )}
          </div>
        )}

        {status === "SHIPPING" && !shipment?.exception_kind && (
          <p className="border-t border-border pt-4 text-sm text-muted-foreground">
            Đơn đã giao cho đơn vị vận chuyển nên không thể hủy hoặc đổi địa chỉ. Nếu không còn nhu
            cầu, bạn nhận hàng rồi gửi yêu cầu trả hàng/hoàn tiền tại trang này.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
