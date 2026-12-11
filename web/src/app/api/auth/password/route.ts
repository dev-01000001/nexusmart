import { cookies } from "next/headers";
import { REFRESH_COOKIE } from "@/lib/server/config";
import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import { assertSessionCookie } from "@/lib/server/session";
import { clearAuthCookies, invalidateRefreshCache, setAuthCookies } from "@/lib/server/tokens";
import {
  PASSWORD_MIN_LENGTH_MESSAGE,
  parseChangePasswordRequest,
} from "@/features/account/accountTypes";

export const dynamic = "force-dynamic";

interface GatewayChangePasswordResponse {
  ok?: boolean;
  reauth_required?: boolean;
  access_token?: string;
  refresh_token?: string;
  expires_in_seconds?: number;
}

export const POST = apiRoute(
  async (req) => {
    await assertSessionCookie();
    const body = await readJson<unknown>(req);
    const parsed = parseChangePasswordRequest(body);
    if (!parsed.ok) {
      throw new GatewayError("invalid", "INVALID_ARGUMENT", "", "", {
        safeMessage: parsed.error,
        safeMessageSpecific: true,
      });
    }

    const store = await cookies();
    const initialRefresh = store.get(REFRESH_COOKIE)?.value;

    const res = await gw<GatewayChangePasswordResponse>("/api/v1/users/me/password", {
      method: "POST",
      body: parsed.payload,
      forwardRefreshTokenHeader: true,
    });

    const latestRefresh = store.get(REFRESH_COOKIE)?.value || initialRefresh;
    await invalidateRefreshCache(initialRefresh);
    if (latestRefresh && latestRefresh !== initialRefresh) {
      await invalidateRefreshCache(latestRefresh);
    }

    const canKeepSession =
      res.reauth_required === false &&
      typeof res.access_token === "string" &&
      res.access_token.trim().length > 0 &&
      typeof res.refresh_token === "string" &&
      res.refresh_token.trim().length > 0;

    if (canKeepSession) {
      setAuthCookies(store, {
        accessToken: res.access_token!.trim(),
        refreshToken: res.refresh_token!.trim(),
        expiresIn: Number(res.expires_in_seconds) || 900,
      });
      return Response.json(
        {
          ok: Boolean(res.ok ?? true),
          reauth_required: false,
        },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    clearAuthCookies(store);

    return Response.json(
      {
        ok: Boolean(res.ok ?? true),
        reauth_required: true,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  },
  {
    messages: {
      INVALID_CURRENT_PASSWORD: "Mật khẩu hiện tại không đúng.",
      INVALID_ARGUMENT: PASSWORD_MIN_LENGTH_MESSAGE,
      UNAUTHENTICATED: "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.",
      PERMISSION_DENIED: "Tài khoản đang bị khóa hoặc không có quyền thực hiện thao tác này.",
      RESOURCE_EXHAUSTED: "Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút.",
      rate_limited: "Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút.",
    },
  }
);
