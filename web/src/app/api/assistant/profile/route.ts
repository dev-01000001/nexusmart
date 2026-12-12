import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import {
  isSafeAssistantShopId,
  normalizePublicAssistantProfile,
  toPublicAssistantProfileWire,
} from "@/features/assistant/publicProfile";
import { mapAssistantUpstreamError } from "../_rateLimit";

const PROFILE_RATE_LIMITED_MESSAGE =
  "Bạn gửi quá nhiều yêu cầu tải thông tin trợ lý. Vui lòng thử lại sau.";

export const dynamic = "force-dynamic";

export const GET = apiRoute(
  async (req) => {
    const rawShopId = req.nextUrl.searchParams.get("shop_id") ?? "";
    const shopId = rawShopId.trim();
    if (!isSafeAssistantShopId(shopId)) {
      throw new GatewayError("invalid", "INVALID_SHOP_ID", "", "", {
        safeMessage: "Mã cửa hàng không hợp lệ. Vui lòng tải lại trang và thử lại.",
        safeMessageSpecific: true,
      });
    }

    let raw: unknown;
    try {
      raw = await gw<unknown>(`/api/v1/assistant/shops/${encodeURIComponent(shopId)}/profile`, {
        auth: "none",
      });
    } catch (err) {
      mapAssistantUpstreamError(err, PROFILE_RATE_LIMITED_MESSAGE);
    }

    // Strict 4-field whitelist: never forward knowledge, handoff topics, limits, or admin flags.
    const safeProfile = toPublicAssistantProfileWire(normalizePublicAssistantProfile(raw));
    return Response.json(safeProfile, {
      headers: { "Cache-Control": "no-store" },
    });
  },
  {
    messages: {
      INVALID_SHOP_ID: "Mã cửa hàng không hợp lệ. Vui lòng tải lại trang và thử lại.",
      rate_limited: PROFILE_RATE_LIMITED_MESSAGE,
    },
  }
);
