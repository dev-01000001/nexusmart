import type { GatewayListPublicSitePagesResponse } from "@/lib/gateway-types";
import { gw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import { requireRequestSite } from "@/lib/server/sites";

/** Published content pages list for THIS site host (host derived strictly from HTTP Host). */
export const GET = apiRoute(async (req) => {
  const site = await requireRequestSite(req);
  const data = await gw<GatewayListPublicSitePagesResponse>("/api/v1/sites/by-host/pages", {
    auth: "none",
    query: { host: site.host },
  });
  return Response.json({ pages: data.pages ?? [] }, { headers: { "Cache-Control": "no-store" } });
});
