import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import { assertSellerSession } from "@/features/seller/sellerServer";
import {
  normalizeSuggestReplyStats,
  parseSuggestReplyStatsDaysParam,
} from "@/features/seller/sellerSuggestReplyHelpers";

export const dynamic = "force-dynamic";

export const GET = apiRoute(
  async (req) => {
    await assertSellerSession();
    const searchParams = req.nextUrl?.searchParams ?? new URL(req.url).searchParams;
    const parsedDays = parseSuggestReplyStatsDaysParam(searchParams.get("days"));
    if (!parsedDays.ok) {
      throw new GatewayError("invalid", parsedDays.code);
    }

    const raw = await gw<unknown>(
      "/api/v1/seller/assistant/suggest-reply/stats",
      parsedDays.days !== undefined ? { query: { days: parsedDays.days } } : undefined
    );
    const normalized = normalizeSuggestReplyStats(raw);
    return Response.json(normalized, { headers: { "Cache-Control": "no-store" } });
  },
  {
    messages: {
      INVALID_STATS_DAYS: "Khoảng thời gian thống kê hợp lệ từ 0 đến 365 ngày.",
      unavailable: "Không thể tải thống kê gợi ý trả lời AI lúc này. Vui lòng thử lại sau.",
    },
  }
);
