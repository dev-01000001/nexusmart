import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import { assertSellerSession } from "@/features/seller/sellerServer";
import {
  normalizeSuggestReplySettings,
  validateSuggestReplySettingsInput,
} from "@/features/seller/sellerSuggestReplyHelpers";

export const dynamic = "force-dynamic";

export const GET = apiRoute(
  async () => {
    await assertSellerSession();
    const raw = await gw<unknown>("/api/v1/seller/assistant/settings");
    const normalized = normalizeSuggestReplySettings(raw);
    return Response.json(normalized, { headers: { "Cache-Control": "no-store" } });
  },
  {
    messages: {
      unavailable: "Không thể tải cài đặt gợi ý trả lời AI lúc này. Vui lòng thử lại sau.",
    },
  }
);

export const PUT = apiRoute(
  async (req) => {
    await assertSellerSession();
    const rawBody = await readJson<unknown>(req);
    const validated = validateSuggestReplySettingsInput(rawBody);
    if (!validated.ok) {
      throw new GatewayError("invalid", validated.code);
    }

    const raw = await gw<unknown>("/api/v1/seller/assistant/settings", {
      method: "PUT",
      body: { suggest_reply_enabled: validated.value.suggest_reply_enabled },
    });

    const normalized = normalizeSuggestReplySettings(raw, validated.value.suggest_reply_enabled);
    return Response.json(normalized, { headers: { "Cache-Control": "no-store" } });
  },
  {
    messages: {
      INVALID_SUGGEST_REPLY_SETTINGS: "Vui lòng chọn trạng thái bật hoặc tắt gợi ý trả lời AI.",
      unavailable: "Không thể lưu cài đặt gợi ý trả lời AI lúc này. Vui lòng thử lại sau.",
    },
  }
);
