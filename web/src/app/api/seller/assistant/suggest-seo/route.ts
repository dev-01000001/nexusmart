import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import { assertSellerSession } from "@/features/seller/sellerServer";
import {
  normalizeSeoSuggestions,
  readSuggestSeoInput,
  suggestSeoInputError,
} from "@/features/seller/site/seoHelpers";

export const dynamic = "force-dynamic";

export const POST = apiRoute(
  async (req) => {
    await assertSellerSession();
    const input = readSuggestSeoInput(await readJson<unknown>(req));
    const inputError = suggestSeoInputError(input);
    if (inputError) {
      throw new GatewayError("invalid", "INVALID_SEO_INPUT", inputError);
    }

    const upstream = await gw<unknown>("/api/v1/seller/assistant/suggest-seo", {
      method: "POST",
      body: input,
      timeoutMs: 45_000,
    });
    return Response.json(
      { suggestions: normalizeSeoSuggestions(upstream) },
      { headers: { "Cache-Control": "no-store" } }
    );
  },
  {
    messages: {
      INVALID_SEO_INPUT:
        "Thêm nội dung trang hoặc nhập từ 1 đến 5 từ khóa, mỗi từ khóa tối đa 60 ký tự.",
      GUARDRAIL_BLOCKED: "Từ khóa có nội dung không được phép. Vui lòng sửa lại rồi thử lại.",
      ABUSE_LOCKED: "Tính năng AI đang tạm khóa vì có nhiều từ khóa vi phạm. Vui lòng thử lại sau.",
      rate_limited: "Cửa hàng đã dùng hết lượt AI hôm nay. Vui lòng thử lại vào ngày mai.",
      unavailable: "AI đang tạm gián đoạn. Vui lòng thử lại sau.",
    },
  }
);
