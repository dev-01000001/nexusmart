import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import { assertSellerSession } from "@/features/seller/sellerServer";
import {
  normalizeConversationsPage,
  parseConversationsQuery,
} from "@/features/seller/assistant/assistantHelpers";

export const dynamic = "force-dynamic";

export const GET = apiRoute(
  async (req) => {
    await assertSellerSession();
    const url = new URL(req.url);
    const parsed = parseConversationsQuery(url.searchParams);
    if (!parsed.ok) {
      throw new GatewayError("invalid", parsed.code, parsed.message, "", {
        safeMessage: parsed.message,
        safeMessageSpecific: true,
      });
    }

    const { filter, days, page, page_size } = parsed.value;
    const raw = await gw<unknown>("/api/v1/seller/assistant/conversations", {
      query: {
        filter: filter || undefined,
        days,
        page,
        page_size,
      },
    });

    const data = normalizeConversationsPage(raw);
    return Response.json(data, { headers: { "Cache-Control": "no-store" } });
  },
  {
    messages: {
      unavailable: "Không thể tải danh sách hội thoại Trợ lý AI lúc này. Vui lòng thử lại sau.",
    },
  }
);
