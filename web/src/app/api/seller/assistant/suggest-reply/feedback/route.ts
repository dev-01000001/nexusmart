import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import { assertSellerSession } from "@/features/seller/sellerServer";
import {
  normalizeSuggestReplyFeedbackResponse,
  validateSuggestReplyFeedbackInput,
} from "@/features/seller/sellerSuggestReplyHelpers";

export const dynamic = "force-dynamic";

export const POST = apiRoute(
  async (req) => {
    await assertSellerSession();
    const rawBody = await readJson<unknown>(req);
    const validated = validateSuggestReplyFeedbackInput(rawBody);
    if (!validated.ok) {
      throw new GatewayError("invalid", validated.code);
    }

    const raw = await gw<unknown>("/api/v1/seller/assistant/suggest-reply/feedback", {
      method: "POST",
      body: validated.value,
    });

    const normalized = normalizeSuggestReplyFeedbackResponse(raw, validated.value);
    return Response.json(normalized, { status: 200, headers: { "Cache-Control": "no-store" } });
  },
  {
    messages: {
      INVALID_SUGGESTION_ID:
        "Mã gợi ý trả lời không hợp lệ. Vui lòng tải lại hội thoại và thử lại.",
      INVALID_FEEDBACK_OUTCOME:
        "Trạng thái phản hồi gợi ý không hợp lệ. Vui lòng chọn lại phương án đánh giá.",
      INVALID_OPTION_ID: "Mã phương án gợi ý không hợp lệ. Vui lòng tạo lại gợi ý và thử lại.",
      rate_limited: "Gửi phản hồi quá nhanh. Vui lòng thử lại sau ít phút.",
      unavailable: "Không thể ghi nhận phản hồi gợi ý trả lời lúc này. Vui lòng thử lại sau.",
    },
  }
);
