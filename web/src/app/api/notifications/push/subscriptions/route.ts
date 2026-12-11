import { PUSH_ERROR_MESSAGES, isValidPushEndpoint } from "@/features/account/pushSubscription";
import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import { assertSessionCookie } from "@/lib/server/session";

export const dynamic = "force-dynamic";

function mapPushDomainError(err: GatewayError): Response | null {
  const candidates = [
    "INVALID_PUSH_ENDPOINT",
    "INVALID_PUSH_KEYS",
    "PUSH_SUBSCRIPTION_LIMIT_REACHED",
    "PUSH_DISABLED",
  ] as const;

  const upperCode = (err.code ?? "").trim().toUpperCase();
  const upperDetail = (err.detail ?? "").trim().toUpperCase();
  for (const code of candidates) {
    if (upperCode === code || upperDetail.includes(code)) {
      const status = code === "INVALID_PUSH_ENDPOINT" || code === "INVALID_PUSH_KEYS" ? 400 : 409;
      return Response.json(
        { error: { code, message: PUSH_ERROR_MESSAGES[code] } },
        { status, headers: { "Cache-Control": "no-store" } }
      );
    }
  }
  return null;
}

export const POST = apiRoute(
  async (req) => {
    await assertSessionCookie();
    const body = await readJson<{
      endpoint?: unknown;
      p256dh?: unknown;
      auth?: unknown;
      user_agent?: unknown;
    }>(req);

    const endpoint = typeof body?.endpoint === "string" ? body.endpoint.trim() : "";
    if (!isValidPushEndpoint(endpoint)) {
      throw new GatewayError("invalid", "INVALID_PUSH_ENDPOINT");
    }

    const p256dh = typeof body?.p256dh === "string" ? body.p256dh.trim() : "";
    const auth = typeof body?.auth === "string" ? body.auth.trim() : "";
    if (!p256dh || !auth || p256dh.length > 512 || auth.length > 256) {
      throw new GatewayError("invalid", "INVALID_PUSH_KEYS");
    }

    const userAgent =
      typeof body?.user_agent === "string"
        ? body.user_agent.trim().slice(0, 256)
        : (req.headers.get("user-agent") ?? "").trim().slice(0, 256);

    try {
      const data = await gw<{ subscription?: Record<string, unknown> }>(
        "/api/v1/notifications/push/subscriptions",
        {
          method: "POST",
          body: { endpoint, p256dh, auth, user_agent: userAgent },
        }
      );
      return Response.json(data, { status: 201, headers: { "Cache-Control": "no-store" } });
    } catch (err) {
      if (err instanceof GatewayError) {
        const mapped = mapPushDomainError(err);
        if (mapped) return mapped;
      }
      throw err;
    }
  },
  {
    messages: {
      INVALID_PUSH_ENDPOINT: PUSH_ERROR_MESSAGES.INVALID_PUSH_ENDPOINT,
      INVALID_PUSH_KEYS: PUSH_ERROR_MESSAGES.INVALID_PUSH_KEYS,
      PUSH_SUBSCRIPTION_LIMIT_REACHED: PUSH_ERROR_MESSAGES.PUSH_SUBSCRIPTION_LIMIT_REACHED,
      PUSH_DISABLED: PUSH_ERROR_MESSAGES.PUSH_DISABLED,
    },
  }
);

export const DELETE = apiRoute(
  async (req) => {
    await assertSessionCookie();
    const body = await readJson<{ endpoint?: unknown }>(req);
    const endpoint = typeof body?.endpoint === "string" ? body.endpoint.trim() : "";
    if (!isValidPushEndpoint(endpoint)) {
      throw new GatewayError("invalid", "INVALID_PUSH_ENDPOINT");
    }

    const data = await gw<{ ok?: boolean; removed?: boolean }>(
      "/api/v1/notifications/push/subscriptions",
      {
        method: "DELETE",
        body: { endpoint },
      }
    );
    return Response.json(
      { ok: true, removed: Boolean(data?.removed) },
      { headers: { "Cache-Control": "no-store" } }
    );
  },
  {
    messages: {
      INVALID_PUSH_ENDPOINT: PUSH_ERROR_MESSAGES.INVALID_PUSH_ENDPOINT,
    },
  }
);
