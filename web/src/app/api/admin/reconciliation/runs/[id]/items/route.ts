import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import { assertCapability } from "@/lib/server/session";
import type { GwReconciliationRunSummaryExtended } from "@/features/admin/adminApiTypes";
import { isValidReconciliationRunId } from "@/features/admin/AdminReconciliationHelpers";
import type { ReconciliationRunHistoryItem } from "@/features/admin/codReconciliationHelper";

export const dynamic = "force-dynamic";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

function parsePositiveInt(raw: string | null, max: number): number | undefined {
  const s = (raw ?? "").trim();
  if (!s) return undefined;
  if (!/^\d+$/.test(s)) {
    throw new GatewayError("invalid", "INVALID_ARGUMENT");
  }
  const n = Number.parseInt(s, 10);
  if (!Number.isSafeInteger(n) || n < 1) {
    throw new GatewayError("invalid", "INVALID_ARGUMENT");
  }
  return Math.min(max, n);
}

export const GET = apiRoute<RouteCtx>(
  async (req, ctx) => {
    await assertCapability("ledger.read");
    const { id } = await ctx.params;
    const runId = (id ?? "").trim();
    if (!isValidReconciliationRunId(runId)) {
      throw new GatewayError("invalid", "INVALID_RUN_ID");
    }

    const q = req.nextUrl.searchParams;
    const page = parsePositiveInt(q.get("page"), 10_000);
    const pageSize = parsePositiveInt(q.get("page_size"), 100);

    const data = await gw<{
      run: GwReconciliationRunSummaryExtended;
      items: ReconciliationRunHistoryItem[];
      page: number;
      page_size: number;
      total: number;
    }>(`/api/v1/admin/reconciliation/runs/${encodeURIComponent(runId)}/items`, {
      query: {
        page,
        page_size: pageSize,
      },
    });
    return Response.json(data, { headers: { "Cache-Control": "no-store" } });
  },
  {
    messages: {
      INVALID_RUN_ID: "Mã phiên đối soát không hợp lệ.",
      RECONCILIATION_RUN_NOT_FOUND: "Không tìm thấy phiên đối soát.",
    },
  }
);
