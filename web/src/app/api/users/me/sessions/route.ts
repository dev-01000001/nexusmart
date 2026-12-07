import { cookies } from "next/headers";
import { REFRESH_COOKIE } from "@/lib/server/config";
import { gw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import { assertSessionCookie } from "@/lib/server/session";
import type { GatewayListSessionsResponse } from "@/lib/gateway-types";

export const dynamic = "force-dynamic";

export const GET = apiRoute(async () => {
  await assertSessionCookie();
  const store = await cookies();
  const refreshToken = store.get(REFRESH_COOKIE)?.value;

  const data = await gw<GatewayListSessionsResponse>("/api/v1/users/me/sessions", {
    headers: refreshToken ? { "X-Refresh-Token": refreshToken } : undefined,
  });

  return Response.json(
    { sessions: data?.sessions ?? [] },
    { headers: { "Cache-Control": "no-store" } }
  );
});
