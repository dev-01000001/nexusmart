import { formatDayMonthVi, formatVnDateOffset, formatVnDayKey } from "../../lib/format.ts";

const WEEKDAYS = ["chủ nhật", "thứ hai", "thứ ba", "thứ tư", "thứ năm", "thứ sáu", "thứ bảy"];

/**
 * One line about when the parcel should arrive, or null when no date is known.
 * Compares Vietnam calendar days, so an estimate is only late from the next day on.
 */
export function describeDeliveryEstimate(
  estimatedAt: string | null | undefined,
  nowMs = Date.now()
): { text: string; late: boolean } | null {
  if (!estimatedAt || Number.isNaN(Date.parse(estimatedAt))) return null;
  const day = formatVnDayKey(estimatedAt);
  const today = formatVnDayKey(nowMs);
  const date = formatDayMonthVi(estimatedAt);
  if (day < today) return { text: `Giao chậm hơn dự kiến (${date})`, late: true };
  if (day === today) return { text: "Dự kiến giao hôm nay", late: false };
  if (day === formatVnDateOffset(1, nowMs)) {
    return { text: `Dự kiến giao ngày mai, ${date}`, late: false };
  }
  const weekday = WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()];
  return { text: `Dự kiến giao ${weekday}, ${date}`, late: false };
}
