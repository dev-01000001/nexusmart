import type { GatewayListCollectionsResponse } from "@/lib/gateway-types";
import { clampPositiveIntParam } from "@/lib/server/collections";
import { gw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import { requireRequestSite } from "@/lib/server/sites";

/** Public visible collections owned by THIS site's shop (shopId derived strictly from Host). */
export const GET = apiRoute(async (req) => {
  const site = await requireRequestSite(req);
  const q = req.nextUrl.searchParams;
  const page = clampPositiveIntParam(q.get("page"), 1, 1000);
  const pageSize = clampPositiveIntParam(q.get("page_size"), 20, 100);

  // Never trust any client-supplied shop_id; lock strictly to the site resolved from Host.
  const data = await gw<GatewayListCollectionsResponse>("/api/v1/collections", {
    auth: "none",
    query: {
      shop_id: site.shopId,
      page,
      page_size: pageSize,
    },
  });

  const items = (data.items ?? []).filter((c) => c.shop_id === site.shopId && c.is_visible);
  return Response.json(
    {
      items,
      page: data.page ?? page,
      page_size: data.page_size ?? pageSize,
      total: data.total ?? items.length,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
});
