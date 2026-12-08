import { cookies } from "next/headers";
import { REFRESH_COOKIE } from "@/lib/server/config";
import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import { assertSessionCookie } from "@/lib/server/session";
import { clearAuthCookies, invalidateRefreshCache } from "@/lib/server/tokens";
import {
  PASSWORD_MIN_LENGTH_MESSAGE,
  parseChangePasswordRequest,
} from "@/features/account/accountTypes";

export const dynamic = "force-dynamic";

interface GatewayChangePasswordResponse {
  ok?: boolean;
  reauth_required?: boolean;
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
    });

    const latestRefresh = store.get(REFRESH_COOKIE)?.value || initialRefresh;
    await invalidateRefreshCache(initialRefresh);
    if (latestRefresh && latestRefresh !== initialRefresh) {
      await invalidateRefreshCache(latestRefresh);
    }
    clearAuthCookies(store);

    return Response.json(
      {
        ok: Boolean(res.ok ?? true),
        reauth_required: Boolean(res.reauth_required ?? true),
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
