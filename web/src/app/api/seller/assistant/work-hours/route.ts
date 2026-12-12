import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import { assertSellerSession } from "@/features/seller/sellerServer";
import { SELLER_AUTO_REPLY_GATEWAY_PATH } from "@/features/chat/chatTypes";
import { extractRawAutoReplyConfig } from "@/features/seller/sellerChatHelpers";
import {
  mergeWorkHoursIntoAutoReplyConfig,
  normalizeWorkHoursConfig,
  validateWorkHoursInput,
} from "@/features/seller/assistant/assistantHelpers";

export const dynamic = "force-dynamic";

export const GET = apiRoute(
  async () => {
    await assertSellerSession();
    const raw = await gw<unknown>(SELLER_AUTO_REPLY_GATEWAY_PATH);
    const existing = extractRawAutoReplyConfig(raw);
    const workHours = normalizeWorkHoursConfig(existing);
    return Response.json(workHours, { headers: { "Cache-Control": "no-store" } });
  },
  {
    messages: {
      unavailable: "Không thể tải cài đặt giờ làm việc lúc này. Vui lòng thử lại sau.",
    },
  }
);

export const PUT = apiRoute(
  async (req) => {
    await assertSellerSession();
    const rawBody = await readJson<unknown>(req);
    const validated = validateWorkHoursInput(rawBody);
    if (!validated.ok) {
      throw new GatewayError("invalid", validated.code, validated.message, "", {
        safeMessage: validated.message,
        safeMessageSpecific: true,
      });
    }

    // Read existing chat auto-reply config so greeting, keyword_rules, and quick_replies
    // are strictly preserved when updating work hours.
    let existingConfig: Record<string, unknown> = {};
    try {
      const currentRaw = await gw<unknown>(SELLER_AUTO_REPLY_GATEWAY_PATH);
      existingConfig = extractRawAutoReplyConfig(currentRaw);
    } catch (err) {
      if (!(err instanceof GatewayError && err.kind === "not_found")) {
        throw err;
      }
    }

    const mergedPayload = mergeWorkHoursIntoAutoReplyConfig(existingConfig, validated.value);

    const raw = await gw<unknown>(SELLER_AUTO_REPLY_GATEWAY_PATH, {
      method: "PUT",
      body: mergedPayload,
    });

    const savedConfig = extractRawAutoReplyConfig(raw);
    const workHours =
      Object.keys(savedConfig).length > 0 ? normalizeWorkHoursConfig(savedConfig) : validated.value;

    return Response.json(workHours, { headers: { "Cache-Control": "no-store" } });
  },
  {
    messages: {
      BANNED_CONTENT:
        "offline_message: Nội dung chứa từ khóa không được phép trên nền tảng. Vui lòng chỉnh sửa và thử lại.",
      unavailable: "Không thể lưu cài đặt giờ làm việc lúc này. Vui lòng thử lại sau.",
    },
  }
);
