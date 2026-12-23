import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import { assertRole } from "@/lib/server/session";
import { loadPlatformTemplatesServer } from "@/features/seller/site/siteServer";
import { readSuggestSitesInput, suggestSitesInputError } from "@/features/seller/site/siteSuggest";
import { buildSiteSuggestions } from "./buildSiteSuggestions";

export const dynamic = "force-dynamic";

const OUT_OF_TURNS =
  "Đã hết lượt gợi ý hôm nay. Vui lòng thử lại vào ngày mai. Vẫn có thể gửi đăng ký mở cửa hàng.";

export const POST = apiRoute(
  async (req) => {
    // Same roles as `register`: the shop does not exist yet.
    await assertRole("buyer", "seller", "admin", "super_admin");
    const input = readSuggestSitesInput(await readJson<unknown>(req));
    const inputError = suggestSitesInputError(input);
    if (inputError) {
      throw new GatewayError("invalid", "INVALID_SITE_SUGGEST_INPUT", "", "", {
        safeMessage: inputError,
      });
    }

    const [upstream, { templates }] = await Promise.all([
      gw<unknown>("/api/v1/assistant/suggest-site-templates", {
        method: "POST",
        body: input,
        timeoutMs: 45_000,
      }),
      loadPlatformTemplatesServer(),
    ]);
    return Response.json(
      { suggestions: buildSiteSuggestions(upstream, templates, input.shop_name) },
      { headers: { "Cache-Control": "no-store" } }
    );
  },
  {
    messages: {
      GUARDRAIL_BLOCKED:
        "Tên, mô tả hoặc phong cách có nội dung không được phép. Vui lòng sửa lại rồi thử lại. Vẫn có thể gửi đăng ký mở cửa hàng.",
      ABUSE_LOCKED:
        "Gợi ý AI đang tạm khóa vì có nhiều nội dung không được phép. Vui lòng thử lại sau. Vẫn có thể gửi đăng ký mở cửa hàng.",
      RESOURCE_EXHAUSTED: OUT_OF_TURNS,
      SHOP_BUDGET_EXCEEDED: OUT_OF_TURNS,
      unavailable:
        "AI đang tạm gián đoạn. Vui lòng thử lại sau. Vẫn có thể gửi đăng ký mở cửa hàng.",
    },
  }
);
