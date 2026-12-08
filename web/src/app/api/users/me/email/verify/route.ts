import { cookies } from "next/headers";
import { REFRESH_COOKIE } from "@/lib/server/config";
import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import { assertSessionCookie, type GatewayUser, toSessionUser } from "@/lib/server/session";
import { clearAuthCookies, invalidateRefreshCache } from "@/lib/server/tokens";

export const dynamic = "force-dynamic";

export const POST = apiRoute(
  async (req) => {
    await assertSessionCookie();
    const body = await readJson<{ new_email?: unknown; otp?: unknown }>(req);
    const newEmail = typeof body?.new_email === "string" ? body.new_email.trim() : "";
    const otp = typeof body?.otp === "string" ? body.otp.trim() : "";
    if (!newEmail || !otp) {
      throw new GatewayError("invalid", "INVALID_ARGUMENT");
    }

    const store = await cookies();
    const initialRefresh = store.get(REFRESH_COOKIE)?.value;

    const data = await gw<{ verified?: boolean; user?: GatewayUser | null }>(
      "/api/v1/users/me/email/verify",
      {
        method: "POST",
        body: { new_email: newEmail, otp },
      }
    );

    const verified = Boolean(data?.verified ?? true);
    if (verified) {
      const latestRefresh = store.get(REFRESH_COOKIE)?.value || initialRefresh;
      await invalidateRefreshCache(initialRefresh);
      if (latestRefresh && latestRefresh !== initialRefresh) {
        await invalidateRefreshCache(latestRefresh);
      }
      clearAuthCookies(store);
    }

    return Response.json(
      {
        verified,
        reauth_required: verified,
        user: data?.user?.id ? toSessionUser(data.user) : null,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  },
  {
    messages: {
      INVALID_ARGUMENT: "Mã OTP không chính xác hoặc đã hết hạn.",
      ALREADY_EXISTS: "Địa chỉ email này đã được sử dụng bởi tài khoản khác.",
    },
  }
);
