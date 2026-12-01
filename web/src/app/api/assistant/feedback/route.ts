import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import { assertSessionCookie } from "@/lib/server/session";
import { requireRequestSite } from "@/lib/server/sites";
import { validateAssistantFeedbackInput } from "@/features/assistant/assistantTypes";

export const dynamic = "force-dynamic";

export const POST = apiRoute(
  async (req) => {
    await requireRequestSite(req);
    await assertSessionCookie();

    const body = await readJson<unknown>(req);
    const validated = validateAssistantFeedbackInput(body);
    if (!validated.ok) {
      throw new GatewayError("invalid", validated.code, validated.reason, "", {
        safeMessage: validated.reason,
      });
    }

    const data = await gw<{ ok?: boolean }>("/api/v1/assistant/feedback", {
      method: "POST",
      body: validated.data,
    });

    return Response.json(
      { ok: data?.ok !== false },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  },
  {
    messages: {
      unauthenticated: "Vui lòng đăng nhập để gửi phản hồi về câu trả lời.",
      rate_limited: "Bạn gửi phản hồi quá nhanh. Vui lòng thử lại sau ít phút.",
      unavailable: "Không thể gửi phản hồi lúc này. Vui lòng thử lại sau.",
    },
  }
);
