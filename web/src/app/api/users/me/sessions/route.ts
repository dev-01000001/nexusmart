import { gw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import { assertSessionCookie } from "@/lib/server/session";
import type { GatewayListSessionsResponse } from "@/lib/gateway-types";

export const dynamic = "force-dynamic";

export const GET = apiRoute(async () => {
  await assertSessionCookie();

  const data = await gw<GatewayListSessionsResponse>("/api/v1/users/me/sessions", {
    forwardRefreshTokenHeader: true,
  });

  return Response.json(
    { sessions: data?.sessions ?? [] },
    { headers: { "Cache-Control": "no-store" } }
  );
});
