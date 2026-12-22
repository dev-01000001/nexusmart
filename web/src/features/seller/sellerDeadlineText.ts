import type { StatusTone } from "../../components/app/statusTone.ts";

const HOUR_MS = 3_600_000;

/** What the seller must do before `action_deadline_at`, or null when nothing is due. */
export function describeSellerDeadline(
  order: { status: string; action_deadline_at?: string },
  nowMs: number
): { text: string; tone: StatusTone } | null {
  const leftMs = Date.parse(order.action_deadline_at ?? "") - nowMs;
  if (Number.isNaN(leftMs)) return null;
  if (leftMs <= 0) return { text: "Quá hạn xử lý", tone: "critical" };
  const hours = Math.floor(leftMs / HOUR_MS);
  const left =
    hours >= 48
      ? `${Math.floor(hours / 24)} ngày`
      : hours >= 1
        ? `${hours} giờ`
        : `${Math.max(1, Math.floor(leftMs / 60_000))} phút`;
  const action = order.status === "CONFIRMED" ? "chuẩn bị hàng" : "tạo vận đơn";
  return { text: `Còn ${left} để ${action}`, tone: hours < 12 ? "warning" : "neutral" };
}
