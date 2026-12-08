import { cookies } from "next/headers";
import { REFRESH_COOKIE } from "@/lib/server/config";
import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import { assertSessionCookie } from "@/lib/server/session";
import { clearAuthCookies, invalidateRefreshCache } from "@/lib/server/tokens";
import type { GatewayRevokeSessionResponse } from "@/lib/gateway-types";
import { parseSessionIdParam } from "@/features/account/accountSecurityHelpers";

export const dynamic = "force-dynamic";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

export const DELETE = apiRoute<RouteCtx>(
  async (_req, ctx) => {
    await assertSessionCookie();
    const { id } = await ctx.params;
    const sessionId = parseSessionIdParam(id);
    if (!sessionId) {
      throw new GatewayError("invalid", "INVALID_SESSION_ID");
    }

    const store = await cookies();
    const initialRefresh = store.get(REFRESH_COOKIE)?.value;

    const data = await gw<GatewayRevokeSessionResponse>(
      `/api/v1/users/me/sessions/${encodeURIComponent(sessionId)}`,
      {
        method: "DELETE",
        forwardRefreshTokenHeader: true,
      }
    );

    const revokedCurrent = Boolean(data?.revoked_current);
    if (revokedCurrent) {
      const latestRefresh = store.get(REFRESH_COOKIE)?.value || initialRefresh;
      await invalidateRefreshCache(initialRefresh);
      if (latestRefresh && latestRefresh !== initialRefresh) {
        await invalidateRefreshCache(latestRefresh);
      }
      clearAuthCookies(store);
    }

    return Response.json(
      {
        ok: Boolean(data?.ok ?? true),
        revoked_count: data?.revoked_count ?? 1,
        revoked_current: revokedCurrent,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  },
  {
    messages: {
      INVALID_SESSION_ID: "Mã phiên đăng nhập không hợp lệ.",
      NOT_FOUND: "Phiên đăng nhập không tồn tại hoặc đã được đăng xuất.",
    },
  }
);
