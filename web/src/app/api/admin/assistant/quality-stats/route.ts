import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import { assertCapability } from "@/lib/server/session";
import {
  validateQualityStatsRange,
  type AssistantQualityStatsResponse,
} from "@/features/admin/adminAssistantHelpers";

export const GET = apiRoute(
  async (req) => {
    await assertCapability("support_tickets.read");
    const url = new URL(req.url);
    const range = validateQualityStatsRange(
      url.searchParams.get("from"),
      url.searchParams.get("to")
    );
    if (!range.ok) {
      throw new GatewayError("invalid", range.code, "", "", {
        safeMessage: range.error,
        safeMessageSpecific: true,
      });
    }

    const query: Record<string, string | undefined> = {};
    if (range.value.from) query.from = range.value.from;
    if (range.value.to) query.to = range.value.to;

    try {
      const data = await gw<AssistantQualityStatsResponse>(
        "/api/v1/admin/assistant/quality-stats",
        { query }
      );
      return Response.json(
        {
          ...data,
          prompt_version: typeof data.prompt_version === "string" ? data.prompt_version : "",
          model: typeof data.model === "string" ? data.model : "",
          effort: typeof data.effort === "string" ? data.effort : "",
          fallback_model: typeof data.fallback_model === "string" ? data.fallback_model : "",
        },
        { headers: { "Cache-Control": "no-store" } }
      );
    } catch (err) {
      if (
        err instanceof GatewayError &&
        `${err.code} ${err.detail}`.toUpperCase().includes("INVALID_DATE_RANGE")
      ) {
        throw new GatewayError("invalid", "INVALID_DATE_RANGE", "", err.traceId, {
          safeMessage: "Khoảng ngày thống kê không hợp lệ (tối đa 366 ngày).",
          safeMessageSpecific: true,
        });
      }
      throw err;
    }
  },
  {
    messages: {
      INVALID_DATE_RANGE: "Khoảng ngày thống kê không hợp lệ (tối đa 366 ngày).",
    },
  }
);
