import { GATEWAY_TIMEOUT_MS, getSiteRootDomain } from "@/lib/server/config";
import { gw } from "@/lib/server/gateway";
import { GatewayError } from "@/lib/server/errors";
import { apiRoute, readJson, resolveRequestHost } from "@/lib/server/http";
import { classifyHost, isTenantSiteHost } from "@/lib/site/host";

export const dynamic = "force-dynamic";

interface ForgotPasswordInput {
  email?: string;
}

interface GatewayForgotPasswordResponse {
  sent?: boolean;
  message?: string;
}

export const POST = apiRoute(
  async (req) => {
    const body = await readJson<ForgotPasswordInput>(req);
    const email = (body.email ?? "").trim();
    if (!email) {
      throw new GatewayError("invalid", "INVALID_ARGUMENT");
    }

    // Derive site_host strictly from the verified HTTP Host header (never X-Forwarded-Host or body).
    const hostClass = classifyHost(resolveRequestHost(req.headers), getSiteRootDomain());
    const siteHost = isTenantSiteHost(hostClass) ? hostClass.hostname : undefined;

    const res = await gw<GatewayForgotPasswordResponse>("/api/v1/auth/forgot-password", {
      method: "POST",
      auth: "none",
      body: siteHost ? { email, site_host: siteHost } : { email },
      timeoutMs: Math.max(GATEWAY_TIMEOUT_MS, 12_000),
    });

    return Response.json(
      { sent: Boolean(res.sent ?? true), message: res.message ?? "" },
      { headers: { "Cache-Control": "no-store" } }
    );
  },
  {
    messages: {
      INVALID_ARGUMENT: "Vui lòng nhập địa chỉ email hợp lệ.",
      RESOURCE_EXHAUSTED: "Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút.",
    },
  }
);
