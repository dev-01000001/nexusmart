import { cookies } from "next/headers";
import { resolvePostLoginPath } from "@/features/account/authRedirect";
import { safeNextPath } from "@/features/account/accountTypes";
import {
  FACEBOOK_OAUTH_STATE_COOKIE,
  resolveFacebookRedirectUri,
  toFacebookErrorCode,
} from "@/features/account/facebookOAuth";
import {
  buildLoginErrorRedirect,
  decodeOAuthStateCookie,
  isValidOAuthHandoffNonce,
  safeEqualString,
} from "@/features/account/googleOAuth";
import {
  GATEWAY_TIMEOUT_MS,
  GATEWAY_URL,
  baseCookie,
  getAppOrigins,
  getSiteRootDomain,
} from "@/lib/server/config";
import { GatewayError, errorFromResponse } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import {
  apiRoute,
  resolveForwardedClientIp,
  resolveRequestHost,
  resolveRequestProto,
} from "@/lib/server/http";
import { type GatewayUser, toSessionUser } from "@/lib/server/session";
import { lookupPublishedSiteHost } from "@/lib/server/siteLookup";
import { setAuthCookies } from "@/lib/server/tokens";
import { extractTraceId, resolveTraceContext } from "@/lib/server/trace";
import { classifyHost, deriveMarketplaceOrigin, deriveSiteOrigin } from "@/lib/site/host";

export const dynamic = "force-dynamic";

// ponytail: mirrors api/auth/google/callback (state check, site verification, handoff) so the live
// Google flow stays untouched; merge both into one provider-parameterized route after the defense.

interface GatewayFacebookAuthResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in_seconds?: number;
  user?: GatewayUser | null;
  is_new_user?: boolean;
}

interface GatewayHandoffCreateResponse {
  code?: string;
  expires_in_seconds?: number;
  target_host?: string;
}

function redirectNoStore(location: string): Response {
  return new Response(null, {
    status: 302,
    headers: {
      Location: location,
      "Cache-Control": "no-store",
    },
  });
}

async function createSiteHandoffCode(opts: {
  accessToken: string;
  targetHost: string;
  traceparent: string;
  tracestate?: string;
  clientIp?: string | null;
}): Promise<string> {
  const traceId = extractTraceId(opts.traceparent);
  let res: Response;
  try {
    res = await fetch(`${GATEWAY_URL}/api/v1/auth/handoff`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        Authorization: `Bearer ${opts.accessToken}`,
        traceparent: opts.traceparent,
        ...(opts.tracestate ? { tracestate: opts.tracestate } : {}),
        ...(opts.clientIp ? { "X-Forwarded-For": opts.clientIp } : {}),
      },
      body: JSON.stringify({ target_host: opts.targetHost }),
      cache: "no-store",
      signal: AbortSignal.timeout(Math.max(GATEWAY_TIMEOUT_MS, 10_000)),
    });
  } catch {
    throw new GatewayError("unavailable", undefined, "", traceId);
  }
  if (!res.ok) {
    throw await errorFromResponse(res, traceId);
  }
  const body = (await res.json()) as GatewayHandoffCreateResponse;
  const code = (body.code ?? "").trim();
  if (!code) {
    throw new GatewayError("invalid", "HANDOFF_INVALID", "", traceId);
  }
  return code;
}

export const GET = apiRoute(async (req) => {
  const url = new URL(req.url);
  const rawHost = resolveRequestHost(req.headers, url.host);
  const proto = resolveRequestProto(req.headers, req.url) === "https" ? "https" : "http";
  const rootDomain = getSiteRootDomain();
  const appOrigin = getAppOrigins()[0];
  const hostClass = classifyHost(rawHost, rootDomain);

  if (hostClass.kind !== "root") {
    throw new GatewayError("not_found");
  }

  const rootOrigin = deriveMarketplaceOrigin({ rawHost, proto, rootDomain, appOrigin });
  const trace = resolveTraceContext(req.headers);
  const clientIp = resolveForwardedClientIp(req.headers);

  // Read and immediately consume the one-shot OAuth state cookie.
  const store = await cookies();
  const rawStateCookie = store.get(FACEBOOK_OAUTH_STATE_COOKIE)?.value;
  store.set(FACEBOOK_OAUTH_STATE_COOKIE, "", { ...baseCookie, maxAge: 0 });

  const cookieState = decodeOAuthStateCookie(rawStateCookie);
  if (!cookieState) {
    return redirectNoStore(buildLoginErrorRedirect(rootOrigin, "FACEBOOK_INVALID_STATE"));
  }

  const queryState = (url.searchParams.get("state") ?? "").trim();
  if (!safeEqualString(queryState, cookieState.state)) {
    return redirectNoStore(buildLoginErrorRedirect(rootOrigin, "FACEBOOK_INVALID_STATE"));
  }

  // Verify target site before redirecting back to it on either error or success.
  let verifiedSiteOrigin = "";
  if (cookieState.targetHost) {
    const verified = await lookupPublishedSiteHost(cookieState.targetHost, trace, clientIp);
    if (verified.status === "found") {
      verifiedSiteOrigin = deriveSiteOrigin({
        siteHost: cookieState.targetHost,
        rawHost,
        proto,
      });
    } else {
      return redirectNoStore(buildLoginErrorRedirect(rootOrigin, "HANDOFF_INVALID"));
    }
  }
  const errorOrigin = verifiedSiteOrigin || rootOrigin;

  const providerError = (url.searchParams.get("error") ?? "").trim().toLowerCase();
  if (providerError) {
    const code =
      providerError === "access_denied" ? "FACEBOOK_ACCESS_DENIED" : "FACEBOOK_AUTH_FAILED";
    return redirectNoStore(buildLoginErrorRedirect(errorOrigin, code, cookieState.nextPath));
  }

  const authCode = (url.searchParams.get("code") ?? "").trim();
  if (!authCode) {
    return redirectNoStore(
      buildLoginErrorRedirect(errorOrigin, "FACEBOOK_AUTH_FAILED", cookieState.nextPath)
    );
  }

  const redirectUri = resolveFacebookRedirectUri({ rawHost, proto, rootDomain, appOrigin });

  let authRes: GatewayFacebookAuthResponse;
  try {
    authRes = await gw<GatewayFacebookAuthResponse>("/api/v1/auth/facebook", {
      method: "POST",
      auth: "none",
      timeoutMs: Math.max(GATEWAY_TIMEOUT_MS, 12_000),
      body: { code: authCode, redirect_uri: redirectUri },
    });
  } catch (err) {
    const code =
      err instanceof GatewayError
        ? toFacebookErrorCode(err.code, err.detail)
        : "FACEBOOK_AUTH_FAILED";
    return redirectNoStore(buildLoginErrorRedirect(errorOrigin, code, cookieState.nextPath));
  }

  if (!authRes.access_token || !authRes.refresh_token || !authRes.user?.id) {
    return redirectNoStore(
      buildLoginErrorRedirect(errorOrigin, "FACEBOOK_AUTH_FAILED", cookieState.nextPath)
    );
  }

  // Cross-host storefront target: mint single-use handoff code and redirect to site host to redeem.
  if (cookieState.targetHost && verifiedSiteOrigin) {
    if (!isValidOAuthHandoffNonce(cookieState.handoffNonce)) {
      return redirectNoStore(
        buildLoginErrorRedirect(verifiedSiteOrigin, "HANDOFF_INVALID", cookieState.nextPath)
      );
    }
    try {
      const handoffCode = await createSiteHandoffCode({
        accessToken: authRes.access_token,
        targetHost: cookieState.targetHost,
        traceparent: trace.traceparent,
        tracestate: trace.tracestate,
        clientIp,
      });
      const handoffUrl = new URL("/api/auth/handoff", verifiedSiteOrigin);
      handoffUrl.searchParams.set("code", handoffCode);
      handoffUrl.searchParams.set("nonce", cookieState.handoffNonce);
      if (cookieState.nextPath) {
        handoffUrl.searchParams.set("next", cookieState.nextPath);
      }
      return redirectNoStore(handoffUrl.toString());
    } catch (err) {
      const code =
        err instanceof GatewayError ? toFacebookErrorCode(err.code, err.detail) : "HANDOFF_INVALID";
      return redirectNoStore(
        buildLoginErrorRedirect(verifiedSiteOrigin, code, cookieState.nextPath)
      );
    }
  }

  // Root platform host sign-in: set session cookies directly on root host.
  setAuthCookies(store, {
    accessToken: authRes.access_token,
    refreshToken: authRes.refresh_token,
    expiresIn: Number(authRes.expires_in_seconds) || 900,
  });

  const sessionUser = toSessionUser(authRes.user);
  const destPath = safeNextPath(
    resolvePostLoginPath("platform", sessionUser.role, cookieState.nextPath || null, "/", {
      hasShop: Boolean(sessionUser.shopId),
    }),
    "/"
  );
  return redirectNoStore(new URL(destPath, rootOrigin).toString());
});
