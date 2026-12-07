import { cookies } from "next/headers";
import { REFRESH_COOKIE } from "@/lib/server/config";
import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import { assertSessionCookie } from "@/lib/server/session";
import type { GatewayRevokeSessionResponse } from "@/lib/gateway-types";

export const dynamic = "force-dynamic";

export const POST = apiRoute(
  async () => {
    await assertSessionCookie();
    const store = await cookies();
    const refreshToken = store.get(REFRESH_COOKIE)?.value;
    if (!refreshToken) {
      throw new GatewayError("unauthenticated");
    }

    const data = await gw<GatewayRevokeSessionResponse>("/api/v1/users/me/sessions/revoke-others", {
      method: "POST",
      headers: { "X-Refresh-Token": refreshToken },
    });

    return Response.json(
      { ok: Boolean(data?.ok ?? true), revoked_count: data?.revoked_count ?? 0 },
      { headers: { "Cache-Control": "no-store" } }
    );
  },
  {
    messages: {
      INVALID_ARGUMENT: "Không thể xác định phiên đăng nhập hiện tại.",
    },
  }
);
