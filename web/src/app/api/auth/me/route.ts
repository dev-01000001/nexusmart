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
import {
  INVALID_DATE_OF_BIRTH_MESSAGE,
  parseOptionalDateOfBirth,
  parseOptionalHttpsAvatarUrl,
} from "@/features/account/accountTypes";

interface UpdateMeInput {
  fullName?: string;
  full_name?: string;
  phone?: string;
  avatarUrl?: string | null;
  avatar_url?: string | null;
  dateOfBirth?: string | null;
  date_of_birth?: string | null;
}

interface GatewayUserWithDob extends GatewayUser {
  date_of_birth?: string;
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

    const hasDobField = body.dateOfBirth !== undefined || body.date_of_birth !== undefined;
    const rawDob = body.dateOfBirth !== undefined ? body.dateOfBirth : body.date_of_birth;
    if (hasDobField && rawDob !== null && typeof rawDob !== "string") {
      throw new GatewayError(
        "invalid",
        "INVALID_DATE_OF_BIRTH",
        "date_of_birth must be a string",
        "",
        {
          safeMessage: INVALID_DATE_OF_BIRTH_MESSAGE,
          safeMessageSpecific: true,
        }
      );
    }
    const dobCheck = hasDobField
      ? parseOptionalDateOfBirth(rawDob)
      : { ok: true as const, dateOfBirth: "" };
    if (!dobCheck.ok) {
      throw new GatewayError("invalid", "INVALID_DATE_OF_BIRTH", dobCheck.error, "", {
        safeMessage: dobCheck.error,
        safeMessageSpecific: true,
      });
    }

    const payload: {
      full_name: string;
      phone: string;
      avatar_url?: string;
      date_of_birth?: string;
    } = {
      full_name: (body.fullName ?? body.full_name ?? "").trim(),
      phone: (body.phone ?? "").trim(),
      ...(hasAvatarField ? { avatar_url: avatarCheck.url } : {}),
      ...(hasDobField ? { date_of_birth: dobCheck.dateOfBirth } : {}),
    };

    const res = await gw<{ user: GatewayUserWithDob }>("/api/v1/users/me", {
      method: "PATCH",
      body: payload,
    });

    const userPayload = {
      ...toSessionUser(res.user),
      ...(typeof res.user.date_of_birth === "string"
        ? { dateOfBirth: res.user.date_of_birth }
        : hasDobField
          ? { dateOfBirth: dobCheck.dateOfBirth }
          : {}),
    };

    return Response.json({ user: userPayload }, { headers: { "Cache-Control": "no-store" } });
  },
  {
    messages: {
      ALREADY_EXISTS: "Số điện thoại này đã được sử dụng cho tài khoản khác.",
      INVALID_DATE_OF_BIRTH: INVALID_DATE_OF_BIRTH_MESSAGE,
      INVALID_ARGUMENT: "Thông tin cập nhật chưa hợp lệ. Vui lòng kiểm tra lại.",
    },
  }
);
