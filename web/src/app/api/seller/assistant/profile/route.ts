import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import { assertSellerSession } from "@/features/seller/sellerServer";
import {
  MODERATION_UNAVAILABLE_MESSAGE,
  extractSafeProfileFieldError,
  normalizeAssistantProfile,
  validateAssistantProfileInput,
} from "@/features/seller/assistant/assistantHelpers";

export const dynamic = "force-dynamic";

export const GET = apiRoute(
  async () => {
    await assertSellerSession();
    const raw = await gw<unknown>("/api/v1/seller/assistant/profile");
    const profile = normalizeAssistantProfile(raw);
    return Response.json({ profile }, { headers: { "Cache-Control": "no-store" } });
  },
  {
    messages: {
      unavailable: "Không thể tải cài đặt Trợ lý AI lúc này. Vui lòng thử lại sau.",
    },
  }
);

export const PUT = apiRoute(
  async (req) => {
    await assertSellerSession();
    const rawBody = await readJson<unknown>(req);
    const validated = validateAssistantProfileInput(rawBody);
    if (!validated.ok) {
      throw new GatewayError("invalid", "INVALID_ASSISTANT_PROFILE", validated.message, "", {
        safeMessage: validated.message,
        safeMessageSpecific: true,
      });
    }

    let raw: unknown;
    try {
      raw = await gw<unknown>("/api/v1/seller/assistant/profile", {
        method: "PUT",
        body: validated.value,
      });
    } catch (err) {
      if (err instanceof GatewayError && err.kind === "invalid" && err.detail) {
        const safeFieldError = extractSafeProfileFieldError(err.detail);
        if (safeFieldError) {
          throw new GatewayError("invalid", err.code, err.detail, err.traceId, {
            safeMessage: safeFieldError,
            safeMessageSpecific: true,
          });
        }
      }
      if (
        err instanceof GatewayError &&
        (err.code === "MODERATION_UNAVAILABLE" ||
          err.detail.toUpperCase().includes("MODERATION_UNAVAILABLE"))
      ) {
        throw new GatewayError("unavailable", "MODERATION_UNAVAILABLE", "", err.traceId, {
          safeMessage: MODERATION_UNAVAILABLE_MESSAGE,
          safeMessageSpecific: true,
        });
      }
      throw err;
    }

    const profile = normalizeAssistantProfile(raw);
    return Response.json({ profile }, { headers: { "Cache-Control": "no-store" } });
  },
  {
    messages: {
      MODERATION_UNAVAILABLE: MODERATION_UNAVAILABLE_MESSAGE,
      unavailable: "Không thể lưu cài đặt Trợ lý AI lúc này. Vui lòng thử lại sau.",
    },
  }
);
