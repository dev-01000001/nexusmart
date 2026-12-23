import { toCheckoutQueueStatus } from "@/features/checkout/checkoutQueue";
import { gw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import { assertSessionCookie } from "@/lib/server/session";
import { requireRequestSite } from "@/lib/server/sites";

export const dynamic = "force-dynamic";

export const GET = apiRoute(async (req) => {
  await requireRequestSite(req);
  await assertSessionCookie();
  const raw = await gw<Record<string, unknown>>("/api/v1/checkout/queue");
  return Response.json(toCheckoutQueueStatus(raw), { headers: { "Cache-Control": "no-store" } });
});
