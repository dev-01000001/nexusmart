import type { GatewayPaymentMethodConfig } from "@/lib/gateway-types";
import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import { assertCapability } from "@/lib/server/session";
import {
  parsePaymentMethodCode,
  validatePaymentMethodConfigInput,
} from "@/features/admin/AdminConfigValidators";

interface RouteCtx {
  params: Promise<{ method: string }>;
}

export const PUT = apiRoute<RouteCtx>(
  async (req, ctx) => {
    await assertCapability("payment_methods.write");
    const { method: rawMethod } = await ctx.params;
    const method = parsePaymentMethodCode(rawMethod);
    if (!method) {
      throw new GatewayError("invalid", "INVALID_PAYMENT_METHOD");
    }

    const raw = await readJson<unknown>(req);
    const parsed = validatePaymentMethodConfigInput(raw, { method });
    if (!parsed.ok) {
      throw new GatewayError("invalid", parsed.code, "", "", { safeMessage: parsed.message });
    }

    const bodyPayload: Record<string, unknown> = {
      enabled: parsed.value.enabled,
      min_order_vnd: parsed.value.min_order_vnd,
      max_order_vnd: parsed.value.max_order_vnd,
      expiry_minutes: parsed.value.expiry_minutes,
      note: parsed.value.note,
      expected_version: parsed.value.expected_version,
    };
    if (parsed.value.credentials) {
      bodyPayload.credentials = parsed.value.credentials;
    }

    try {
      const data = await gw<{ method: GatewayPaymentMethodConfig }>(
        `/api/v1/admin/payment-methods/${encodeURIComponent(method)}`,
        {
          method: "PUT",
          body: bodyPayload,
        }
      );
      return Response.json(data, { headers: { "Cache-Control": "no-store" } });
    } catch (err) {
      if (
        err instanceof GatewayError &&
        (err.code === "CREDENTIALS_ENCRYPTION_UNAVAILABLE" ||
          err.detail.toUpperCase().includes("CREDENTIALS_ENCRYPTION_UNAVAILABLE"))
      ) {
        throw new GatewayError(
          "unavailable",
          "CREDENTIALS_ENCRYPTION_UNAVAILABLE",
          "",
          err.traceId,
          {
            safeMessage:
              "Chưa cấu hình khóa bảo mật để lưu thông tin cổng thanh toán. Vui lòng liên hệ quản trị hệ thống.",
            safeMessageSpecific: true,
          }
        );
      }
      throw err;
    }
  },
  {
    messages: {
      INVALID_PAYMENT_METHOD: "Phương thức thanh toán không hợp lệ.",
      INVALID_CREDENTIAL_KEY: "Tên khóa kết nối không hợp lệ cho phương thức thanh toán này.",
      CREDENTIALS_ENCRYPTION_UNAVAILABLE:
        "Chưa cấu hình khóa bảo mật để lưu thông tin cổng thanh toán. Vui lòng liên hệ quản trị hệ thống.",
    },
  }
);
