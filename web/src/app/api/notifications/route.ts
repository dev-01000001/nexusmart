import { gw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import { assertSessionCookie } from "@/lib/server/session";
import { requireRequestSite } from "@/lib/server/sites";
import type { GatewayNotificationsResponse } from "@/lib/gateway-types";

export const dynamic = "force-dynamic";

const VALID_CATEGORIES = new Set(["ORDER", "PROMOTION", "SYSTEM"]);

export const GET = apiRoute(async (req) => {
  await requireRequestSite(req);
  await assertSessionCookie();

  const params = req.nextUrl.searchParams;
  const rawCategory = (params.get("category") ?? "").trim().toUpperCase();
  const category = VALID_CATEGORIES.has(rawCategory) ? rawCategory : undefined;
  const unreadOnlyRaw = (params.get("unread_only") ?? "").trim().toLowerCase();
  const unreadOnly = unreadOnlyRaw === "true" || unreadOnlyRaw === "1" ? true : undefined;

  const parsedPage = Number.parseInt(params.get("page") ?? "1", 10);
  const page = Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;
  const parsedSize = Number.parseInt(params.get("page_size") ?? "20", 10);
  const pageSize = Number.isFinite(parsedSize) && parsedSize >= 1 ? Math.min(100, parsedSize) : 20;

  // Forward gateway JSON unchanged (snake_case with items, unread_count, total, page, page_size).
  const data = await gw<GatewayNotificationsResponse>("/api/v1/notifications", {
    query: {
      category,
      unread_only: unreadOnly,
      page,
      page_size: pageSize,
    },
  });

  return Response.json(data, { headers: { "Cache-Control": "no-store" } });
});
