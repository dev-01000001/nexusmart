// Server-side Google OAuth 2.0 Authorization Code + PKCE + state/nonce cookie helpers (UC-B11).
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { COOKIE_SECURE } from "@/lib/server/config";
import { deriveMarketplaceOrigin } from "@/lib/site/host";
import { sanitizeNextPath } from "@/lib/redirect";

export {
  GOOGLE_OAUTH_ERROR_MESSAGES,
  getGoogleOAuthErrorMessage,
  normalizeGoogleOAuthErrorCode,
} from "./googleOAuthErrors";

export const OAUTH_STATE_COOKIE = COOKIE_SECURE ? "__Host-nm_goauth" : "nm_goauth";
export const OAUTH_HANDOFF_NONCE_COOKIE = COOKIE_SECURE
  ? "__Secure-nm_oauth_handoff"
  : "nm_oauth_handoff";
export const OAUTH_HANDOFF_COOKIE_PATH = "/api/auth/handoff";
export const OAUTH_STATE_TTL_SECONDS = 600;
export const DEFAULT_GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";

const HANDOFF_NONCE_RE = /^[A-Za-z0-9_-]{16,128}$/;

export function isValidOAuthHandoffNonce(value: string | null | undefined): boolean {
  return HANDOFF_NONCE_RE.test((value ?? "").trim());
}

export interface OAuthStateCookiePayload {
  state: string;
  codeVerifier: string;
  nonce: string;
  /** Verified PUBLISHED site hostname (without port), or "" when signing in on the root host. */
  targetHost: string;
  /** Browser-bound nonce set on targetHost by site /start to prevent Login CSRF on /handoff. */
  handoffNonce: string;
  /** Sanitized relative return path (or ""). */
  nextPath: string;
  /** Unix ms when issued. */
  createdAt: number;
}

export function getGoogleOAuthClientId(
  env: Record<string, string | undefined> = process.env
): string {
  return (env.GOOGLE_OAUTH_CLIENT_ID ?? "").trim();
}

export function isGoogleOAuthEnabled(
  env: Record<string, string | undefined> = process.env
): boolean {
  return Boolean(getGoogleOAuthClientId(env));
}

export function generateOAuthRandomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

export function generatePkceChallenge(codeVerifier: string): string {
  return createHash("sha256").update(codeVerifier).digest("base64url");
}

export function safeEqualString(a: string, b: string): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function encodeOAuthStateCookie(payload: OAuthStateCookiePayload): string {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

export function decodeOAuthStateCookie(
  raw: string | null | undefined,
  nowMs = Date.now()
): OAuthStateCookiePayload | null {
  if (!raw || raw.length > 4096) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as Record<
      string,
      unknown
    >;
    if (!parsed || typeof parsed !== "object") return null;
    const state = typeof parsed.state === "string" ? parsed.state : "";
    const codeVerifier = typeof parsed.codeVerifier === "string" ? parsed.codeVerifier : "";
    const nonce = typeof parsed.nonce === "string" ? parsed.nonce : "";
    const targetHost =
      typeof parsed.targetHost === "string" ? parsed.targetHost.trim().toLowerCase() : "";
    const rawHandoffNonce =
      typeof parsed.handoffNonce === "string" ? parsed.handoffNonce.trim() : "";
    const handoffNonce =
      targetHost && isValidOAuthHandoffNonce(rawHandoffNonce) ? rawHandoffNonce : "";
    const nextPath =
      typeof parsed.nextPath === "string" ? sanitizeNextPath(parsed.nextPath, "") : "";
    const createdAt = typeof parsed.createdAt === "number" ? parsed.createdAt : Number.NaN;

    if (!state || !codeVerifier || !nonce || !Number.isFinite(createdAt)) return null;
    if (nowMs - createdAt > OAUTH_STATE_TTL_SECONDS * 1000) return null;
    if (createdAt > nowMs + 60_000) return null;

    return { state, codeVerifier, nonce, targetHost, handoffNonce, nextPath, createdAt };
  } catch {
    return null;
  }
}

export function resolveGoogleRedirectUri(opts: {
  rawHost: string;
  proto: string;
  rootDomain: string;
  appOrigin?: string;
  env?: Record<string, string | undefined>;
}): string {
  const explicit = (
    opts.env?.GOOGLE_OAUTH_REDIRECT_URI ??
    process.env.GOOGLE_OAUTH_REDIRECT_URI ??
    ""
  ).trim();
  if (explicit) return explicit;
  const rootOrigin = deriveMarketplaceOrigin({
    rawHost: opts.rawHost,
    proto: opts.proto,
    rootDomain: opts.rootDomain,
    appOrigin: opts.appOrigin,
  });
  return `${rootOrigin}/api/auth/google/callback`;
}

export function buildGoogleAuthorizeUrl(opts: {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  nonce: string;
  authUrl?: string;
}): string {
  const base = (opts.authUrl || DEFAULT_GOOGLE_AUTH_URL).trim() || DEFAULT_GOOGLE_AUTH_URL;
  const url = new URL(base);
  url.searchParams.set("client_id", opts.clientId);
  url.searchParams.set("redirect_uri", opts.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "openid email profile");
  url.searchParams.set("state", opts.state);
  url.searchParams.set("nonce", opts.nonce);
  url.searchParams.set("code_challenge", opts.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("prompt", "select_account");
  return url.toString();
}

export function buildLoginErrorRedirect(
  origin: string,
  errorCode: string,
  nextPath?: string
): string {
  const url = new URL("/login", origin);
  url.searchParams.set("oauthError", errorCode);
  const safeNext = sanitizeNextPath(nextPath, "");
  if (safeNext) {
    url.searchParams.set("next", safeNext);
  }
  return url.toString();
}
