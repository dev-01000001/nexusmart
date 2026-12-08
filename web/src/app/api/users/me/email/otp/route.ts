import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import { assertSessionCookie } from "@/lib/server/session";
import type { GatewayRequestEmailOTPResponse } from "@/lib/gateway-types";

export const dynamic = "force-dynamic";

export const POST = apiRoute(
  async (req) => {
    await assertSessionCookie();
    const body = await readJson<{ new_email?: unknown; current_password?: unknown }>(req);
    const newEmail = typeof body?.new_email === "string" ? body.new_email.trim() : "";
    const currentPassword = typeof body?.current_password === "string" ? body.current_password : "";
    if (!newEmail || !currentPassword) {
      throw new GatewayError("invalid", "INVALID_ARGUMENT");
    }

    const data = await gw<GatewayRequestEmailOTPResponse>("/api/v1/users/me/email/otp", {
      method: "POST",
      body: { new_email: newEmail, current_password: currentPassword },
    });

    return Response.json(data, { headers: { "Cache-Control": "no-store" } });
  },
  {
    messages: {
      INVALID_ARGUMENT:
        "Vui lòng nhập đúng mật khẩu hiện tại và địa chỉ email mới hợp lệ (khác email hiện tại).",
      ALREADY_EXISTS: "Địa chỉ email này đã được sử dụng bởi tài khoản khác.",
      RESOURCE_EXHAUSTED:
        "Bạn yêu cầu mã OTP hoặc nhập sai mật khẩu quá nhanh. Vui lòng thử lại sau.",
    },
  }
);
