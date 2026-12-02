import { gw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import { assertCapability } from "@/lib/server/session";
import { parseAdminShopNameIds } from "@/features/admin/adminShopNames";

const FETCH_CONCURRENCY = 6;

interface GwShopSummaryResponse {
  shop?: {
    id?: string;
    name?: string;
  } | null;
}

export const GET = apiRoute(async (req) => {
  await assertCapability("shops.read");
  const ids = parseAdminShopNameIds(req.nextUrl.searchParams.getAll("ids"));
  if (ids.length === 0) {
    return Response.json({ names: {} }, { headers: { "Cache-Control": "no-store" } });
  }

  const names: Record<string, string> = {};
  for (let i = 0; i < ids.length; i += FETCH_CONCURRENCY) {
    const batch = ids.slice(i, i + FETCH_CONCURRENCY);
    const settled = await Promise.allSettled(
      batch.map(async (id) => {
        const res = await gw<GwShopSummaryResponse>(`/api/v1/shops/${encodeURIComponent(id)}`);
        const name = res?.shop?.name?.trim() ?? "";
        return { id, name };
      })
    );
    for (const outcome of settled) {
      if (outcome.status === "fulfilled" && outcome.value.name) {
        names[outcome.value.id] = outcome.value.name;
      }
    }
  }

  return Response.json({ names }, { headers: { "Cache-Control": "no-store" } });
});
