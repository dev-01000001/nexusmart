// Server-side Facebook Login (manual web flow) helpers. Reuses the Google OAuth state-cookie
// format and the cross-host handoff from googleOAuth.ts; only the provider-specific parts live here.
import { COOKIE_SECURE } from "@/lib/server/config";
import { deriveMarketplaceOrigin } from "@/lib/site/host";
import { normalizeGoogleOAuthErrorCode } from "./googleOAuthErrors";

export const FACEBOOK_OAUTH_STATE_COOKIE = COOKIE_SECURE ? "__Host-nm_fboauth" : "nm_fboauth";
export const DEFAULT_FACEBOOK_AUTH_URL = "https://www.facebook.com/dialog/oauth";

export function getFacebookAppId(env: Record<string, string | undefined> = process.env): string {
  return (env.FACEBOOK_APP_ID ?? "").trim();
}

export function isFacebookOAuthEnabled(
  env: Record<string, string | undefined> = process.env
): boolean {
  return Boolean(getFacebookAppId(env));
}

export function resolveFacebookRedirectUri(opts: {
  rawHost: string;
  proto: string;
  rootDomain: string;
  appOrigin?: string;
}): string {
  const explicit = (process.env.FACEBOOK_OAUTH_REDIRECT_URI ?? "").trim();
  if (explicit) return explicit;
  return `${deriveMarketplaceOrigin(opts)}/api/auth/facebook/callback`;
}

export function buildFacebookAuthorizeUrl(opts: {
  appId: string;
  redirectUri: string;
  state: string;
}): string {
  const url = new URL((process.env.FACEBOOK_AUTH_URL ?? "").trim() || DEFAULT_FACEBOOK_AUTH_URL);
  url.searchParams.set("client_id", opts.appId);
  url.searchParams.set("redirect_uri", opts.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "email,public_profile");
  url.searchParams.set("state", opts.state);
  return url.toString();
}

const FACEBOOK_CODES: Readonly<Record<string, string>> = {
  OAUTH_DISABLED: "FACEBOOK_DISABLED",
  INVALID_STATE: "FACEBOOK_INVALID_STATE",
  ACCESS_DENIED: "FACEBOOK_ACCESS_DENIED",
  GOOGLE_AUTH_FAILED: "FACEBOOK_AUTH_FAILED",
};

/** Maps a gateway error to a /login?oauthError= code with Facebook wording. */
export function toFacebookErrorCode(
  rawCode: string | null | undefined,
  rawDetail?: string | null
): string {
  const code = normalizeGoogleOAuthErrorCode(rawCode, rawDetail);
  return FACEBOOK_CODES[code] ?? code;
}
