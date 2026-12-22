// Extended normalizer for Seller AI Report responses (adds intent, low_stock,
// current_metrics, previous_metrics, and previous_period_label on top of normalizeSellerReport).
// Zero React or Next.js imports so Node unit tests and BFF routes share the exact same logic.
import {
  normalizeSellerReport,
  type SellerReportPeriod,
  type SellerReportResult,
} from "../../assistant/assistantTypes.ts";

export type SellerReportIntent =
  | ""
  | "top_products"
  | "revenue_cancel"
  | "low_stock"
  | "compare"
  | "free"
  | "other_shop"
  | "unsupported";

export interface SellerReportLowStockItem {
  product_id: string;
  product_name: string;
  variant_label: string;
  available: number;
}

export interface SellerReportNumericMetrics {
  total_orders: number;
  completed_orders: number;
  cancelled_orders: number;
  cancel_rate_pct: number;
  gross_revenue_vnd: number;
  available_balance_vnd?: number;
  pending_balance_vnd?: number;
}

export interface SellerAssistantReportResult extends SellerReportResult {
  intent: SellerReportIntent;
  low_stock: SellerReportLowStockItem[];
  current_metrics: SellerReportNumericMetrics | null;
  previous_metrics: SellerReportNumericMetrics | null;
  previous_period_label: string;
}

const VALID_INTENTS = new Set<SellerReportIntent>([
  "top_products",
  "revenue_cancel",
  "low_stock",
  "compare",
  "free",
  "other_shop",
  "unsupported",
]);

function isRecord(raw: unknown): raw is Record<string, unknown> {
  return typeof raw === "object" && raw !== null && !Array.isArray(raw);
}

function asStr(raw: unknown): string {
  return typeof raw === "string" ? raw.trim() : "";
}

function asInt(raw: unknown): number | undefined {
  if (typeof raw === "number" && Number.isFinite(raw)) return Math.trunc(raw);
  if (typeof raw === "string" && raw.trim() !== "") {
    const num = Number(raw);
    if (Number.isFinite(num)) return Math.trunc(num);
  }
  return undefined;
}

function asNum(raw: unknown): number | undefined {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw === "string" && raw.trim() !== "") {
    const num = Number(raw);
    if (Number.isFinite(num)) return num;
  }
  return undefined;
}

function normalizeIntent(raw: unknown): SellerReportIntent {
  const clean = asStr(raw).toLowerCase() as SellerReportIntent;
  return VALID_INTENTS.has(clean) ? clean : "";
}

function normalizeNumericMetrics(raw: unknown): SellerReportNumericMetrics | null {
  if (!isRecord(raw)) return null;
  const grossRevenue = asInt(
    raw.gross_revenue_vnd ?? raw.grossRevenueVnd ?? raw.gmv_vnd ?? raw.gmvVnd
  );
  const totalOrders = asInt(raw.total_orders ?? raw.totalOrders);
  const completedOrders = asInt(raw.completed_orders ?? raw.completedOrders);
  const cancelledOrders = asInt(raw.cancelled_orders ?? raw.cancelledOrders);
  const cancelRateBps = asNum(raw.cancel_rate_bps ?? raw.cancelRateBps);
  const cancelRatePct =
    asNum(raw.cancel_rate_pct ?? raw.cancelRatePct) ??
    (typeof cancelRateBps === "number" ? cancelRateBps / 100 : undefined);
  const availableBal = asInt(
    raw.available_balance_vnd ?? raw.availableBalanceVnd ?? raw.available_vnd
  );
  const pendingBal = asInt(raw.pending_balance_vnd ?? raw.pendingBalanceVnd ?? raw.pending_vnd);

  if (
    grossRevenue === undefined &&
    totalOrders === undefined &&
    completedOrders === undefined &&
    cancelledOrders === undefined &&
    cancelRatePct === undefined
  ) {
    return null;
  }

  return {
    total_orders: Math.max(0, totalOrders ?? 0),
    completed_orders: Math.max(0, completedOrders ?? 0),
    cancelled_orders: Math.max(0, cancelledOrders ?? 0),
    cancel_rate_pct:
      typeof cancelRatePct === "number"
        ? Math.round(Math.min(100, Math.max(0, cancelRatePct)) * 100) / 100
        : 0,
    gross_revenue_vnd: grossRevenue ?? 0,
    ...(typeof availableBal === "number" ? { available_balance_vnd: availableBal } : {}),
    ...(typeof pendingBal === "number" ? { pending_balance_vnd: pendingBal } : {}),
  };
}

function normalizeLowStock(raw: unknown): SellerReportLowStockItem[] {
  if (!Array.isArray(raw)) return [];
  const items: SellerReportLowStockItem[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    const productName = asStr(entry.product_name ?? entry.productName ?? entry.name);
    if (!productName) continue;
    const productId = asStr(entry.product_id ?? entry.productId);
    const variantLabel = asStr(entry.variant_label ?? entry.variantLabel);
    const available = Math.max(0, asInt(entry.available) ?? 0);
    items.push({
      product_id: productId,
      product_name: productName,
      variant_label: variantLabel,
      available,
    });
  }
  return items;
}

export function normalizeSellerAssistantReport(
  raw: unknown,
  fallback: { period?: SellerReportPeriod; question?: string } = {}
): SellerAssistantReportResult {
  const base = normalizeSellerReport(raw, fallback);
  const src = isRecord(raw) && isRecord(raw.report) ? raw.report : isRecord(raw) ? raw : {};

  const intent = normalizeIntent(src.intent);
  const lowStock = normalizeLowStock(src.low_stock ?? src.lowStock);
  const currentMetrics = normalizeNumericMetrics(
    src.current_metrics ?? src.metrics ?? (src.gross_revenue_vnd !== undefined ? src : null)
  );
  const previousMetrics = normalizeNumericMetrics(src.previous_metrics ?? src.previousMetrics);
  const previousPeriodLabel = asStr(src.previous_period_label ?? src.previousPeriodLabel);

  return {
    ...base,
    intent,
    low_stock: lowStock,
    current_metrics: currentMetrics,
    previous_metrics: previousMetrics,
    previous_period_label: previousPeriodLabel,
  };
}

/** A refused question has no numbers: the seller reads only the sentence that says why. */
export function isRefusedReport(intent: SellerReportIntent): boolean {
  return intent === "other_shop" || intent === "unsupported";
}
