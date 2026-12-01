// Pure fee schedule status helpers for AdminFeesPanel.
// Matches backend selection order (`effective_from <= now`, `ORDER BY effective_from DESC, seq DESC`)
// in services/product/queries/product.sql and services/payment/src/service.rs.

export type FeeScheduleStatus = "active" | "upcoming" | "expired";

export interface FeeScheduleStatusMeta {
  status: FeeScheduleStatus;
  label: "Đang áp dụng" | "Chờ hiệu lực" | "Hết hiệu lực";
  tone: "success" | "attention" | "neutral";
}

export const FEE_SCHEDULE_STATUS_META: Record<FeeScheduleStatus, FeeScheduleStatusMeta> = {
  active: { status: "active", label: "Đang áp dụng", tone: "success" },
  upcoming: { status: "upcoming", label: "Chờ hiệu lực", tone: "attention" },
  expired: { status: "expired", label: "Hết hiệu lực", tone: "neutral" },
};

export interface FeeScheduleLike {
  id: string;
  effective_from?: string | null;
  seq?: number | null;
}

/**
 * Classifies fee schedules per group (`category_id` or `payment_method`):
 * - `"active"` ("Đang áp dụng"): latest schedule with `effective_from <= nowMs` in its group
 *   (or present in `explicitActiveIds` when backend provides `active_configs`).
 *   Ties on identical `effective_from` follow backend `ORDER BY effective_from DESC, seq DESC`
 *   (higher `seq` wins when present; otherwise earlier index in backend-ordered list wins).
 * - `"expired"` ("Hết hiệu lực"): older schedule with `effective_from <= nowMs`.
 * - `"upcoming"` ("Chờ hiệu lực"): schedule with `effective_from > nowMs`.
 */
export function resolveFeeScheduleStatuses<T extends FeeScheduleLike>(
  schedules: readonly T[],
  options: {
    groupKey: (item: T) => string;
    nowMs?: number;
    explicitActiveIds?: ReadonlySet<string> | null;
  }
): Map<string, FeeScheduleStatusMeta> {
  const nowMs = options.nowMs ?? Date.now();
  const activeIds = new Set<string>();

  if (options.explicitActiveIds) {
    for (const id of options.explicitActiveIds) {
      activeIds.add(id);
    }
  } else {
    const bestByGroup = new Map<string, { id: string; effectiveMs: number; seq: number | null }>();
    for (const item of schedules) {
      if (!item.id) continue;
      const effMs = item.effective_from ? Date.parse(item.effective_from) : Number.NaN;
      if (!Number.isFinite(effMs) || effMs > nowMs) continue;
      const group = options.groupKey(item);
      const seq = typeof item.seq === "number" && Number.isFinite(item.seq) ? item.seq : null;
      const prev = bestByGroup.get(group);
      if (!prev || effMs > prev.effectiveMs) {
        bestByGroup.set(group, { id: item.id, effectiveMs: effMs, seq });
      } else if (
        effMs === prev.effectiveMs &&
        seq !== null &&
        prev.seq !== null &&
        seq > prev.seq
      ) {
        bestByGroup.set(group, { id: item.id, effectiveMs: effMs, seq });
      }
    }
    for (const winner of bestByGroup.values()) {
      activeIds.add(winner.id);
    }
  }

  const result = new Map<string, FeeScheduleStatusMeta>();
  for (const item of schedules) {
    if (!item.id) continue;
    if (activeIds.has(item.id)) {
      result.set(item.id, FEE_SCHEDULE_STATUS_META.active);
      continue;
    }
    const effMs = item.effective_from ? Date.parse(item.effective_from) : Number.NaN;
    if (Number.isFinite(effMs) && effMs > nowMs) {
      result.set(item.id, FEE_SCHEDULE_STATUS_META.upcoming);
    } else {
      result.set(item.id, FEE_SCHEDULE_STATUS_META.expired);
    }
  }
  return result;
}
