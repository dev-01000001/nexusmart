// Pure helpers for Seller Overview counts (L1), CTA labeling (L2), and SetupGuide defaults (C1).
// Kept free of React / Next.js / `@/` alias imports so `node --test` can import directly.

export interface OverviewStatusCountRow {
  status?: string | null;
  count?: number | null;
}

export interface OverviewOrderCounts {
  confirmed: number;
  preparing: number;
  pendingTotal: number;
  total: number;
}

function normalizeNonNegInt(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0;
}

export function normalizeOverviewOrderStatus(status: string | null | undefined): string {
  return (status ?? "")
    .trim()
    .toUpperCase()
    .replace(/^ORDER_STATUS_/, "");
}

/**
 * Resolves Overview "Đơn mới cần xử lý" (`CONFIRMED`), "Đang chuẩn bị" (`PREPARING`),
 * pending sum, and total orders using server `status_counts` whenever available.
 * Falls back to counting the loaded `orders` array only when `status_counts` is absent/empty.
 */
export function resolveSellerOverviewOrderCounts(
  orders: ReadonlyArray<{ status?: string | null }>,
  statusCounts?: readonly OverviewStatusCountRow[] | null,
  fallbackTotal?: number | null
): OverviewOrderCounts {
  const safeFallbackTotal = normalizeNonNegInt(fallbackTotal);

  if (Array.isArray(statusCounts) && statusCounts.length > 0) {
    let confirmed = 0;
    let preparing = 0;
    let sumAll = 0;

    for (const row of statusCounts) {
      const count = normalizeNonNegInt(row?.count);
      const status = normalizeOverviewOrderStatus(row?.status);
      sumAll += count;
      if (status === "CONFIRMED") {
        confirmed += count;
      } else if (status === "PREPARING") {
        preparing += count;
      }
    }

    return {
      confirmed,
      preparing,
      pendingTotal: confirmed + preparing,
      total: Math.max(sumAll, safeFallbackTotal),
    };
  }

  let confirmed = 0;
  let preparing = 0;
  for (const order of orders) {
    const status = normalizeOverviewOrderStatus(order?.status);
    if (status === "CONFIRMED") confirmed += 1;
    else if (status === "PREPARING") preparing += 1;
  }

  return {
    confirmed,
    preparing,
    pendingTotal: confirmed + preparing,
    total: Math.max(orders.length, safeFallbackTotal),
  };
}

/**
 * Optimistically adjusts `status_counts` after a quick order transition on Overview
 * before `router.refresh()` reloads authoritative counts from the server.
 */
export function applyOverviewOrderStatusTransition(
  statusCounts: readonly OverviewStatusCountRow[] | null | undefined,
  fromStatus: string | null | undefined,
  toStatus: string | null | undefined
): OverviewStatusCountRow[] | null {
  if (!Array.isArray(statusCounts) || statusCounts.length === 0) {
    return null;
  }
  const from = normalizeOverviewOrderStatus(fromStatus);
  const to = normalizeOverviewOrderStatus(toStatus);
  if (!from || !to || from === to) {
    return statusCounts.map((row) => ({
      status: normalizeOverviewOrderStatus(row?.status),
      count: normalizeNonNegInt(row?.count),
    }));
  }

  const next = statusCounts.map((row) => ({
    status: normalizeOverviewOrderStatus(row?.status),
    count: normalizeNonNegInt(row?.count),
  }));

  let foundTo = false;
  for (const row of next) {
    if (row.status === from) {
      row.count = Math.max(0, row.count - 1);
    } else if (row.status === to) {
      row.count += 1;
      foundTo = true;
    }
  }
  if (!foundTo) {
    next.push({ status: to, count: 1 });
  }
  return next;
}

const VI_INT_FORMATTER = new Intl.NumberFormat("vi-VN");

/**
 * Primary navigation link CTA on Seller Overview header (never a batch mutation button).
 */
export function resolveOverviewOrdersCta(confirmedCount: number): { label: string; href: string } {
  const count = normalizeNonNegInt(confirmedCount);
  if (count > 0) {
    return {
      label: `Xem ${VI_INT_FORMATTER.format(count)} đơn cần xử lý`,
      href: "/seller/orders?status=CONFIRMED",
    };
  }
  return {
    label: "Xem đơn hàng",
    href: "/seller/orders",
  };
}

export function shouldShowSetupGuide(isActiveShop: boolean, complete: boolean): boolean {
  return isActiveShop && !complete;
}

export function shouldCollapseSetupGuideByDefault(doneCount: number, complete: boolean): boolean {
  return !complete && normalizeNonNegInt(doneCount) >= 1;
}
