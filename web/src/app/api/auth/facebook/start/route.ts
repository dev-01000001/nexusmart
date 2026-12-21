import { cookies } from "next/headers";
import {
  FACEBOOK_OAUTH_STATE_COOKIE,
  buildFacebookAuthorizeUrl,
  getFacebookAppId,
  resolveFacebookRedirectUri,
} from "@/features/account/facebookOAuth";
import {
  GOOGLE_OAUTH_ERROR_MESSAGES,
  OAUTH_HANDOFF_COOKIE_PATH,
  OAUTH_HANDOFF_NONCE_COOKIE,
  OAUTH_STATE_TTL_SECONDS,
  buildLoginErrorRedirect,
  encodeOAuthStateCookie,
  generateOAuthRandomToken,
  isValidOAuthHandoffNonce,
} from "@/features/account/googleOAuth";
import { sanitizeNextPath } from "@/lib/redirect";
import { baseCookie, getAppOrigins, getSiteRootDomain } from "@/lib/server/config";
import { GatewayError } from "@/lib/server/errors";
import {
  apiRoute,
  resolveForwardedClientIp,
  resolveRequestHost,
  resolveRequestProto,
} from "@/lib/server/http";
import { lookupPublishedSiteHost } from "@/lib/server/siteLookup";
import { resolveTraceContext } from "@/lib/server/trace";
import {
  classifyHost,
  deriveMarketplaceOrigin,
  deriveSiteOrigin,
  isTenantSiteHost,
  normalizeHostHeader,
} from "@/lib/site/host";

export const dynamic = "force-dynamic";

// ponytail: mirrors api/auth/google/start (same handoff + anti-open-redirect checks) so the live
// Google flow stays untouched; merge both into one provider-parameterized route after the defense.

function redirectNoStore(location: string): Response {
  return new Response(null, {
    status: 302,
    headers: {
      Location: location,
      "Cache-Control": "no-store",
    },
  });
}

export const GET = apiRoute(
  async (req) => {
    const url = new URL(req.url);
    const rawHost = resolveRequestHost(req.headers, url.host);
    const proto = resolveRequestProto(req.headers, req.url) === "https" ? "https" : "http";
    const rootDomain = getSiteRootDomain();
    const appOrigin = getAppOrigins()[0];
    const hostClass = classifyHost(rawHost, rootDomain);
    const trace = resolveTraceContext(req.headers);
    const clientIp = resolveForwardedClientIp(req.headers);
    const nextPath = sanitizeNextPath(url.searchParams.get("next"), "");
    const clientId = getFacebookAppId();

    // Site host entry: verify current published site and hand off to root host /start so
    // Facebook's single registered callback + state cookie stay bound to the platform root host.
    if (isTenantSiteHost(hostClass)) {
      const siteLookup = await lookupPublishedSiteHost(hostClass.hostname, trace, clientIp);
      if (siteLookup.status !== "found") {
        throw new GatewayError("not_found");
      }
      const currentOrigin = deriveSiteOrigin({ siteHost: hostClass.hostname, rawHost, proto });
      if (!clientId) {
        return redirectNoStore(
          buildLoginErrorRedirect(currentOrigin, "FACEBOOK_DISABLED", nextPath)
        );
      }
      const rootOrigin = deriveMarketplaceOrigin({ rawHost, proto, rootDomain, appOrigin });
      const handoffNonce = generateOAuthRandomToken(32);
      const siteStore = await cookies();
      siteStore.set(OAUTH_HANDOFF_NONCE_COOKIE, handoffNonce, {
        ...baseCookie,
        path: OAUTH_HANDOFF_COOKIE_PATH,
        maxAge: OAUTH_STATE_TTL_SECONDS,
      });

      const rootStart = new URL("/api/auth/facebook/start", rootOrigin);
      rootStart.searchParams.set("target_host", hostClass.hostname);
      rootStart.searchParams.set("handoff_nonce", handoffNonce);
      if (nextPath) rootStart.searchParams.set("next", nextPath);
      return redirectNoStore(rootStart.toString());
    }

    if (hostClass.kind !== "root") {
      throw new GatewayError("not_found");
    }

    const rootOrigin = deriveMarketplaceOrigin({ rawHost, proto, rootDomain, appOrigin });
    if (!clientId) {
      return redirectNoStore(buildLoginErrorRedirect(rootOrigin, "FACEBOOK_DISABLED", nextPath));
    }

    // Validate optional target_host strictly against PUBLISHED sites (anti-open-redirect),
    // and bind a valid handoff_nonce from the site host (anti-Login-CSRF).
    const rawTargetHost = (url.searchParams.get("target_host") ?? "").trim();
    const rawHandoffNonce = (url.searchParams.get("handoff_nonce") ?? "").trim();
    let targetHost = "";
    let handoffNonce = "";
    if (rawTargetHost) {
      const parsedTarget = normalizeHostHeader(rawTargetHost);
      const targetClass = classifyHost(rawTargetHost, rootDomain);
      if (targetClass.kind === "root") {
        targetHost = "";
      } else if (isTenantSiteHost(targetClass) && parsedTarget.hostname) {
        const verified = await lookupPublishedSiteHost(parsedTarget.hostname, trace, clientIp);
        if (verified.status !== "found") {
          throw new GatewayError("invalid", "HANDOFF_INVALID");
        }
        if (!isValidOAuthHandoffNonce(rawHandoffNonce)) {
          throw new GatewayError("invalid", "HANDOFF_INVALID");
        }
        targetHost = parsedTarget.hostname;
        handoffNonce = rawHandoffNonce;
      } else {
        throw new GatewayError("invalid", "HANDOFF_INVALID");
      }
    }

    const state = generateOAuthRandomToken(32);
    // Facebook's manual flow uses neither PKCE nor an OIDC nonce; the shared cookie format
    // still requires both fields, so fill them with unused random values.
    const codeVerifier = generateOAuthRandomToken(16);
    const nonce = generateOAuthRandomToken(16);

    const store = await cookies();
    store.set(
      FACEBOOK_OAUTH_STATE_COOKIE,
      encodeOAuthStateCookie({
        state,
        codeVerifier,
        nonce,
        targetHost,
        handoffNonce,
        nextPath,
        createdAt: Date.now(),
      }),
      { ...baseCookie, maxAge: OAUTH_STATE_TTL_SECONDS }
    );

    const redirectUri = resolveFacebookRedirectUri({ rawHost, proto, rootDomain, appOrigin });
    const authorizeUrl = buildFacebookAuthorizeUrl({ appId: clientId, redirectUri, state });

    return redirectNoStore(authorizeUrl);
  },
  {
    messages: {
      HANDOFF_INVALID: GOOGLE_OAUTH_ERROR_MESSAGES.HANDOFF_INVALID,
    },
  }
);
