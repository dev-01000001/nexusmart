import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import { assertSellerSession } from "@/features/seller/sellerServer";
import {
  SELLER_AUTO_REPLY_GATEWAY_PATH,
  normalizeAutoReplyConfig,
  validateAutoReplyInput,
} from "@/features/chat/chatTypes";
import {
  extractRawAutoReplyConfig,
  normalizeQuickReplies,
  validateQuickReplies,
  type SellerQuickReply,
} from "@/features/seller/sellerChatHelpers";

export const GET = apiRoute(async () => {
  await assertSellerSession();
  const raw = await gw<unknown>(SELLER_AUTO_REPLY_GATEWAY_PATH);
  const normalized = normalizeAutoReplyConfig(raw);
  const quickReplies = normalizeQuickReplies(raw);
  return Response.json(
    {
      ...normalized,
      quick_replies: quickReplies,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
});

export const PUT = apiRoute(
  async (req) => {
    await assertSellerSession();
    const rawBody = await readJson<unknown>(req);
    const bodyObj =
      rawBody && typeof rawBody === "object" && !Array.isArray(rawBody)
        ? (rawBody as Record<string, unknown>)
        : {};

    const hasAutoReplyToggle = typeof bodyObj.enabled === "boolean";
    const hasQuickReplies = Object.prototype.hasOwnProperty.call(bodyObj, "quick_replies");

    if (!hasAutoReplyToggle && !hasQuickReplies) {
      throw new GatewayError("invalid", "INVALID_AUTO_REPLY");
    }

    let validatedAutoReply: { enabled: boolean; message: string } | null = null;
    if (hasAutoReplyToggle) {
      const checked = validateAutoReplyInput(bodyObj);
      if (!checked.ok) {
        throw new GatewayError("invalid", checked.code, "", "", {
          safeMessage: checked.message,
          safeMessageSpecific: true,
        });
      }
      validatedAutoReply = checked.value;
    }

    let validatedQuickReplies: SellerQuickReply[] | null = null;
    if (hasQuickReplies) {
      const checked = validateQuickReplies(bodyObj.quick_replies);
      if (!checked.ok) {
        throw new GatewayError("invalid", checked.code, "", "", {
          safeMessage: checked.message,
          safeMessageSpecific: true,
        });
      }
      validatedQuickReplies = checked.value;
    }

    // Preserve existing config fields (e.g. quick_replies when toggling auto-reply,
    // or auto-reply greeting when editing quick_replies).
    let existingConfig: Record<string, unknown> = {};
    try {
      const currentRaw = await gw<unknown>(SELLER_AUTO_REPLY_GATEWAY_PATH);
      existingConfig = extractRawAutoReplyConfig(currentRaw);
    } catch {
      existingConfig = {};
    }

    const mergedPayload: Record<string, unknown> = {
      ...existingConfig,
      enabled: validatedAutoReply ? validatedAutoReply.enabled : Boolean(existingConfig.enabled),
      greeting_message: validatedAutoReply
        ? validatedAutoReply.message
        : typeof existingConfig.greeting_message === "string"
          ? existingConfig.greeting_message
          : "",
      quick_replies: validatedQuickReplies ?? normalizeQuickReplies({ config: existingConfig }),
    };

    const raw = await gw<unknown>(SELLER_AUTO_REPLY_GATEWAY_PATH, {
      method: "PUT",
      body: mergedPayload,
    });

    const normalized = normalizeAutoReplyConfig(raw);
    const savedQuickReplies = normalizeQuickReplies(raw);
    return Response.json(
      {
        enabled: normalized.enabled,
        message: normalized.message || (validatedAutoReply?.message ?? ""),
        quick_replies: savedQuickReplies,
        ...(normalized.updated_at ? { updated_at: normalized.updated_at } : {}),
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  },
  {
    messages: {
      INVALID_AUTO_REPLY: "Vui lòng chọn trạng thái bật hoặc tắt trả lời tự động.",
      EMPTY_AUTO_REPLY: "Vui lòng nhập lời chào tự động khi bật tính năng này.",
      AUTO_REPLY_TOO_LONG: "Tin nhắn trả lời tự động tối đa 500 ký tự.",
      INVALID_QUICK_REPLIES: "Danh sách câu trả lời nhanh không hợp lệ.",
      TOO_MANY_QUICK_REPLIES: "Tối đa 20 câu trả lời nhanh cho mỗi cửa hàng.",
      BANNED_CONTENT: "Nội dung chứa từ khóa không được phép trên nền tảng.",
    },
  }
);
