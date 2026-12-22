"use client";

import { useEffect, useState } from "react";
import { StatusBadge } from "@/components/app";
import { formatDateTimeVi } from "@/lib/format";
import { describeSellerDeadline } from "./sellerDeadlineText";
import type { GwSellerOrder } from "./sellerApiTypes";

/** Time left before the order is cancelled automatically. `detailed` adds what happens then. */
export function SellerDeadline({
  order,
  detailed = false,
}: {
  order: Pick<GwSellerOrder, "status" | "action_deadline_at">;
  detailed?: boolean;
}) {
  // The server cannot know the time in the browser, so the countdown starts after mount.
  const [nowMs, setNowMs] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNowMs(Date.now());
    tick();
    const timer = window.setInterval(tick, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const deadline = nowMs === null ? null : describeSellerDeadline(order, nowMs);
  if (!deadline) return null;
  const badge = <StatusBadge tone={deadline.tone}>{deadline.text}</StatusBadge>;
  if (!detailed || !order.action_deadline_at) return badge;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-border bg-card px-4 py-3 text-sm text-muted-foreground">
      {badge}
      <span>
        Sau {formatDateTimeVi(order.action_deadline_at)}, đơn sẽ tự động hủy và cửa hàng bị ghi nhận
        vi phạm.
      </span>
    </div>
  );
}
