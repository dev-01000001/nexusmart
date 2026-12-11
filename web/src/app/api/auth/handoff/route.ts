import { cookies } from "next/headers";
import { resolvePostLoginPath } from "@/features/account/authRedirect";
import { safeNextPath } from "@/features/account/accountTypes";
import {
  OAUTH_HANDOFF_COOKIE_PATH,
  OAUTH_HANDOFF_NONCE_COOKIE,
  buildLoginErrorRedirect,
  isValidOAuthHandoffNonce,
  normalizeGoogleOAuthErrorCode,
  safeEqualString,
} from "@/features/account/googleOAuth";
import { sanitizeNextPath } from "@/lib/redirect";
import {
  GATEWAY_TIMEOUT_MS,
  baseCookie,
  getAppOrigins,
  getSiteRootDomain,
} from "@/lib/server/config";
import { GatewayError } from "@/lib/server/errors";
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
import { resolveTraceContext } from "@/lib/server/trace";
import {
  classifyHost,
  deriveMarketplaceOrigin,
  deriveSiteOrigin,
  isTenantSiteHost,
} from "@/lib/site/host";

export const dynamic = "force-dynamic";

interface GatewayHandoffRedeemResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in_seconds?: number;
  user?: GatewayUser | null;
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

export const GET = apiRoute(async (req) => {
  const url = new URL(req.url);
  const rawHost = resolveRequestHost(req.headers, url.host);
  const proto = resolveRequestProto(req.headers, req.url) === "https" ? "https" : "http";
  const rootDomain = getSiteRootDomain();
  const appOrigin = getAppOrigins()[0];
  const hostClass = classifyHost(rawHost, rootDomain);
  const trace = resolveTraceContext(req.headers);
  const clientIp = resolveForwardedClientIp(req.headers);

  if (hostClass.kind === "unknown") {
    throw new GatewayError("not_found");
  }

  let currentOrigin: string;
  const isSite = isTenantSiteHost(hostClass);
  if (isSite) {
    const lookup = await lookupPublishedSiteHost(hostClass.hostname, trace, clientIp);
    if (lookup.status !== "found") {
      throw new GatewayError("not_found");
    }
    currentOrigin = deriveSiteOrigin({ siteHost: hostClass.hostname, rawHost, proto });
  } else {
    currentOrigin = deriveMarketplaceOrigin({ rawHost, proto, rootDomain, appOrigin });
  }

  const nextPath = sanitizeNextPath(url.searchParams.get("next"), "");
  const store = await cookies();

  // Anti-Login-CSRF: require browser-bound handoff nonce cookie set by site /start and consume it
  // immediately (even on error) BEFORE touching the backend handoff code.
  const cookieNonce = (store.get(OAUTH_HANDOFF_NONCE_COOKIE)?.value ?? "").trim();
  store.set(OAUTH_HANDOFF_NONCE_COOKIE, "", {
    ...baseCookie,
    path: OAUTH_HANDOFF_COOKIE_PATH,
    maxAge: 0,
  });

  const queryNonce = (url.searchParams.get("nonce") ?? "").trim();
  if (
    !isValidOAuthHandoffNonce(cookieNonce) ||
    !isValidOAuthHandoffNonce(queryNonce) ||
    !safeEqualString(cookieNonce, queryNonce)
  ) {
    return redirectNoStore(buildLoginErrorRedirect(currentOrigin, "HANDOFF_INVALID", nextPath));
  }

  const code = (url.searchParams.get("code") ?? "").trim();
  if (!code) {
    return redirectNoStore(buildLoginErrorRedirect(currentOrigin, "HANDOFF_INVALID", nextPath));
  }

  let res: GatewayHandoffRedeemResponse;
  try {
    res = await gw<GatewayHandoffRedeemResponse>("/api/v1/auth/handoff/redeem", {
      method: "POST",
      auth: "none",
      timeoutMs: Math.max(GATEWAY_TIMEOUT_MS, 12_000),
      body: { code, host: hostClass.hostname },
    });
  } catch (err) {
    const errCode =
      err instanceof GatewayError
        ? normalizeGoogleOAuthErrorCode(err.code, err.detail)
        : "HANDOFF_INVALID";
    return redirectNoStore(buildLoginErrorRedirect(currentOrigin, errCode, nextPath));
  }

  if (!res.access_token || !res.refresh_token || !res.user?.id) {
    return redirectNoStore(buildLoginErrorRedirect(currentOrigin, "HANDOFF_INVALID", nextPath));
  }

  setAuthCookies(store, {
    accessToken: res.access_token,
    refreshToken: res.refresh_token,
    expiresIn: Number(res.expires_in_seconds) || 900,
  });

  const sessionUser = toSessionUser(res.user);
  const destPath = isSite
    ? safeNextPath(nextPath, "/account")
    : safeNextPath(
        resolvePostLoginPath("platform", sessionUser.role, nextPath || null, "/", {
          hasShop: Boolean(sessionUser.shopId),
        }),
        "/"
      );

  return redirectNoStore(new URL(destPath, currentOrigin).toString());
});
