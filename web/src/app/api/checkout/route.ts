import { randomUUID } from "node:crypto";
import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import { assertSessionCookie } from "@/lib/server/session";
import { requireRequestSite } from "@/lib/server/sites";
import {
  FLASH_SALE_ADMISSION_INVALID_MESSAGE,
  FLASH_SALE_ADMISSION_REQUIRED_MESSAGE,
} from "@/features/checkout/flashSaleQueue";
import { resolveCheckoutRouteError } from "@/features/commerce/checkoutErrors";
import {
  buildStorefrontCheckoutPayload,
  type CheckoutBody,
} from "@/features/commerce/checkoutPayload";
import type { GwCheckoutResponse } from "@/features/commerce/types";

export const POST = apiRoute(
  async (req) => {
    // Fresh lookup: a site suspended a moment ago can no longer take orders.
    const site = await requireRequestSite(req, { fresh: true });
    await assertSessionCookie();
    const body = await readJson<CheckoutBody & { admission_token?: unknown }>(req);

    // STOREFRONT + storefront_shop_id of the Host's site; client channel/shop fields are ignored.
    const built = buildStorefrontCheckoutPayload(body, site.shopId);
    if (!built.ok) {
      throw new GatewayError("invalid", built.code);
    }

    const admissionToken =
      typeof body.admission_token === "string" ? body.admission_token.trim().slice(0, 256) : "";
    const gatewayBody = admissionToken
      ? { ...built.payload, admission_token: admissionToken }
      : built.payload;

    const headerKey = (req.headers.get("idempotency-key") ?? "").trim();
    const bodyKey = typeof body.idempotency_key === "string" ? body.idempotency_key.trim() : "";
    const idempotencyKey = headerKey || bodyKey || randomUUID();

    try {
      const data = await gw<GwCheckoutResponse>("/api/v1/checkout", {
        method: "POST",
        idempotencyKey,
        body: gatewayBody,
      });

      const status = data.idempotent_replay ? 200 : 201;
      return Response.json(
        { ...data, idempotency_key: idempotencyKey },
        { status, headers: { "Cache-Control": "no-store" } }
      );
    } catch (err) {
      if (err instanceof GatewayError) {
        const rawCode = (err.code ?? "").trim().toUpperCase();
        const detailUpper = (err.detail ?? "").toUpperCase();
        if (rawCode === "SHOP_ON_VACATION" || detailUpper.includes("SHOP_ON_VACATION")) {
          return Response.json(
            {
              error: {
                code: "SHOP_ON_VACATION",
                message: "Cửa hàng đang tạm nghỉ, hiện chưa nhận đơn hàng mới.",
              },
            },
            { status: 409, headers: { "Cache-Control": "no-store" } }
          );
        }
        if (
          rawCode === "FLASH_SALE_ADMISSION_REQUIRED" ||
          detailUpper.includes("FLASH_SALE_ADMISSION_REQUIRED")
        ) {
          return Response.json(
            {
              error: {
                code: "FLASH_SALE_ADMISSION_REQUIRED",
                message: FLASH_SALE_ADMISSION_REQUIRED_MESSAGE,
              },
            },
            { status: 409, headers: { "Cache-Control": "no-store" } }
          );
        }
        if (
          rawCode === "FLASH_SALE_ADMISSION_INVALID" ||
          detailUpper.includes("FLASH_SALE_ADMISSION_INVALID")
        ) {
          return Response.json(
            {
              error: {
                code: "FLASH_SALE_ADMISSION_INVALID",
                message: FLASH_SALE_ADMISSION_INVALID_MESSAGE,
              },
            },
            { status: 409, headers: { "Cache-Control": "no-store" } }
          );
        }
        const decision = resolveCheckoutRouteError(err);
        if (decision.action === "respond") {
          const headers: Record<string, string> = { "Cache-Control": "no-store" };
          if (decision.retryAfter && decision.status === 429) {
            headers["Retry-After"] = decision.retryAfter;
          }
          return Response.json(
            { error: { code: decision.code, message: decision.message } },
            { status: decision.status, headers }
          );
        }
      }
      throw err;
    }
  },
  {
    messages: {
      MISSING_ADDRESS: "Vui lòng chọn hoặc thêm địa chỉ nhận hàng trước khi đặt hàng.",
      INVALID_PAYMENT_METHOD:
        "Phương thức thanh toán hiện hỗ trợ COD, chuyển khoản VietQR hoặc Ví ZaloPay.",
      SITE_NOT_PUBLISHED: "Cửa hàng này hiện chưa nhận đơn trực tuyến.",
      PLATFORM_PROMO_NOT_ALLOWED:
        "Đơn hàng tại cửa hàng này chỉ hỗ trợ mã giảm giá riêng của cửa hàng.",
      FOREIGN_SHOP_VOUCHER: "Mã giảm giá không thuộc cửa hàng bạn đang đặt hàng.",
    },
  }
);
