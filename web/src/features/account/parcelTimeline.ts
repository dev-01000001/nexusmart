import type { GatewayShipmentEvent } from "../../lib/gateway-types.ts";
import type { OrderView } from "./orderView.ts";

type TimelineEntry = Pick<OrderView["timeline"][number], "timestamp" | "title" | "note">;

/**
 * Adds "Đang lấy hàng" to the buyer's order timeline. It is the one parcel step the order itself does not
 * record: every other carrier update already reaches `order.timeline`, so merging them would show them twice.
 */
export function withPickupEvent(
  timeline: TimelineEntry[],
  events: readonly GatewayShipmentEvent[] | null | undefined
): TimelineEntry[] {
  const pickup = (events ?? [])
    .filter((ev) => ev.status === "PICKING" && !Number.isNaN(Date.parse(ev.occurred_at ?? "")))
    .sort((a, b) => Date.parse(a.occurred_at!) - Date.parse(b.occurred_at!))[0];
  if (!pickup?.occurred_at) return timeline;
  const at = Date.parse(pickup.occurred_at);
  const later = timeline.findIndex((ev) => Date.parse(ev.timestamp) > at);
  const index = later === -1 ? timeline.length : later;
  return [
    ...timeline.slice(0, index),
    {
      timestamp: pickup.occurred_at,
      title: "Đang lấy hàng",
      note: "Đơn vị vận chuyển đang đến cửa hàng lấy kiện hàng.",
    },
    ...timeline.slice(index),
  ];
}
