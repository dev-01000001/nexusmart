// Shared upstream 429 error normalization for buyer assistant BFF routes.
// Preserves allowlisted assistant quota/budget/abuse codes and Retry-After headers instead of
// collapsing every 429 into generic RATE_LIMITED.
import { GatewayError } from "@/lib/server/errors";
import {
  resolveAssistantRateLimitCode,
  sanitizeAssistantError,
} from "@/features/assistant/assistantTypes";

export function mapAssistantUpstreamError(err: unknown, defaultRateLimitedMessage: string): never {
  if (err instanceof GatewayError && err.kind === "rate_limited") {
    const code = resolveAssistantRateLimitCode(err.code, err.detail);
    const safeMessage =
      code === "RATE_LIMITED" ? defaultRateLimitedMessage : sanitizeAssistantError(code);
    throw new GatewayError("rate_limited", code, err.detail, err.traceId, {
      retryAfter: err.retryAfter,
      safeMessage,
      safeMessageSpecific: true,
    });
  }
  if (err instanceof GatewayError && err.kind === "forbidden") {
    const combined = `${err.code} ${err.detail}`.toUpperCase();
    if (combined.includes("ASSISTANT_DISABLED")) {
      throw new GatewayError("forbidden", "ASSISTANT_DISABLED", err.detail, err.traceId, {
        safeMessage: sanitizeAssistantError("ASSISTANT_DISABLED"),
        safeMessageSpecific: true,
      });
    }
  }
  throw err;
}
