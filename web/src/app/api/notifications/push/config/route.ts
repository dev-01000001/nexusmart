import { gw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import { assertSessionCookie } from "@/lib/server/session";

export const dynamic = "force-dynamic";

export const GET = apiRoute(async () => {
  await assertSessionCookie();
  const data = await gw<{ enabled?: boolean; vapid_public_key?: string }>(
    "/api/v1/notifications/push/config"
  );
  return Response.json(
    {
      enabled: Boolean(data?.enabled),
      vapid_public_key:
        typeof data?.vapid_public_key === "string" ? data.vapid_public_key.trim() : "",
    },
    { headers: { "Cache-Control": "no-store" } }
  );
});
