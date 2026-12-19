import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import type { GwSellerShop } from "@/features/seller/sellerApiTypes";
import { assertSellerSession } from "@/features/seller/sellerServer";
import { validateShopVacationInput } from "@/features/seller/sellerShopSettingsHelpers";

const VACATION_ERROR_MESSAGES: Record<string, string> = {
  INVALID_VACATION_MODE: "Vui lòng chọn trạng thái bật hoặc tắt chế độ tạm nghỉ.",
  VACATION_MESSAGE_TOO_LONG: "Lời nhắn chế độ tạm nghỉ tối đa 200 ký tự.",
  INVALID_VACATION_UNTIL: "Thời điểm dự kiến mở lại phải nằm trong tương lai và không quá 90 ngày.",
  VACATION_UNTIL_TOO_FAR: "Thời điểm dự kiến mở lại không được quá 90 ngày kể từ bây giờ.",
  SHOP_SUSPENDED: "Cửa hàng đang bị tạm khóa nên không thể thay đổi chế độ tạm nghỉ.",
  SHOP_NOT_ACTIVE: "Chỉ cửa hàng đang hoạt động mới có thể bật hoặc tắt chế độ tạm nghỉ.",
};

export const PUT = apiRoute(
  async (req) => {
    await assertSellerSession();
    const rawBody = await readJson<unknown>(req);
    const validated = validateShopVacationInput(rawBody);
    if (!validated.ok) {
      throw new GatewayError("invalid", validated.code, "", "", {
        safeMessage: validated.error,
        safeMessageSpecific: true,
      });
    }

    try {
      const data = await gw<{ shop: GwSellerShop }>("/api/v1/seller/shop/vacation", {
        method: "PUT",
        body: validated.value,
      });
      return Response.json(data, { headers: { "Cache-Control": "no-store" } });
    } catch (err) {
      if (err instanceof GatewayError) {
        const upper = `${err.code} ${err.detail}`.toUpperCase();
        if (upper.includes("INVALID_VACATION_UNTIL")) {
          throw new GatewayError("invalid", "INVALID_VACATION_UNTIL", "", err.traceId, {
            safeMessage: VACATION_ERROR_MESSAGES.INVALID_VACATION_UNTIL,
            safeMessageSpecific: true,
          });
        }
        if (upper.includes("SHOP_SUSPENDED")) {
          throw new GatewayError("conflict", "SHOP_SUSPENDED", "", err.traceId, {
            safeMessage: VACATION_ERROR_MESSAGES.SHOP_SUSPENDED,
            safeMessageSpecific: true,
          });
        }
        if (upper.includes("SHOP_NOT_ACTIVE")) {
          throw new GatewayError("conflict", "SHOP_NOT_ACTIVE", "", err.traceId, {
            safeMessage: VACATION_ERROR_MESSAGES.SHOP_NOT_ACTIVE,
            safeMessageSpecific: true,
          });
        }
      }
      throw err;
    }
  },
  { messages: VACATION_ERROR_MESSAGES }
);
