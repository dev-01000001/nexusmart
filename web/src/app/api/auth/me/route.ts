import { cookies } from "next/headers";
import { ACCESS_COOKIE, REFRESH_COOKIE } from "@/lib/server/config";
import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import {
  type GatewayUser,
  assertSessionCookie,
  getSession,
  refreshStaleSessionCookiesOnce,
  toSessionUser,
} from "@/lib/server/session";
import { clearAuthCookies } from "@/lib/server/tokens";
import { parseOptionalHttpsAvatarUrl } from "@/features/account/accountTypes";

interface UpdateMeInput {
  fullName?: string;
  full_name?: string;
  phone?: string;
  avatarUrl?: string | null;
  avatar_url?: string | null;
}

export const GET = apiRoute(async () => {
  const store = await cookies();
  const hadCookies = Boolean(store.get(ACCESS_COOKIE)?.value || store.get(REFRESH_COOKIE)?.value);
  const session = await getSession();
  if (!session && hadCookies) {
    clearAuthCookies(store);
  } else if (session) {
    await refreshStaleSessionCookiesOnce(session.user);
  }
  return Response.json(
    { user: session?.user ?? null },
    { headers: { "Cache-Control": "no-store" } }
  );
});

export const PATCH = apiRoute(
  async (req) => {
    await assertSessionCookie();
    const body = await readJson<UpdateMeInput>(req);
    const hasAvatarField = body.avatarUrl !== undefined || body.avatar_url !== undefined;
    const rawAvatar = body.avatarUrl !== undefined ? body.avatarUrl : body.avatar_url;
    if (hasAvatarField && rawAvatar !== null && typeof rawAvatar !== "string") {
      throw new GatewayError("invalid", "INVALID_AVATAR_URL", "avatar_url must be a string", "", {
        safeMessage:
          "Đường dẫn ảnh đại diện không hợp lệ (chỉ chấp nhận /media/... hoặc URL https:// tối đa 500 ký tự).",
        safeMessageSpecific: true,
      });
    }
    const avatarCheck = hasAvatarField
      ? parseOptionalHttpsAvatarUrl(rawAvatar)
      : { ok: true as const, url: "" };
    if (!avatarCheck.ok) {
      throw new GatewayError("invalid", "INVALID_AVATAR_URL", avatarCheck.error, "", {
        safeMessage: avatarCheck.error,
        safeMessageSpecific: true,
      });
    }
    const payload: { full_name: string; phone: string; avatar_url?: string } = {
      full_name: (body.fullName ?? body.full_name ?? "").trim(),
      phone: (body.phone ?? "").trim(),
      ...(hasAvatarField ? { avatar_url: avatarCheck.url } : {}),
    };

    const res = await gw<{ user: GatewayUser }>("/api/v1/users/me", {
      method: "PATCH",
      body: payload,
    });

    return Response.json(
      { user: toSessionUser(res.user) },
      { headers: { "Cache-Control": "no-store" } }
    );
  },
  {
    messages: {
      ALREADY_EXISTS: "Số điện thoại này đã được sử dụng cho tài khoản khác.",
      INVALID_ARGUMENT: "Thông tin cập nhật chưa hợp lệ. Vui lòng kiểm tra lại.",
    },
  }
);
