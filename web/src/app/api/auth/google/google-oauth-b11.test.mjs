import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { setupRouteTestLoader } from "../../../../test-utils/routeLoader.mjs";

const loaderState = setupRouteTestLoader();

function makeReq(url, init = {}) {
  return new Request(url, init);
}

test("B11 Google OAuth config, start PKCE/anti-open-redirect, callback, and cross-host handoff", async (t) => {
  const { GET: getConfig } = await import("./config/route.ts");
  const { GET: getStart } = await import("./start/route.ts");
  const { GET: getCallback } = await import("./callback/route.ts");
  const { GET: getHandoff } = await import("../handoff/route.ts");
  const {
    OAUTH_HANDOFF_COOKIE_PATH,
    OAUTH_HANDOFF_NONCE_COOKIE,
    OAUTH_STATE_COOKIE,
    OAUTH_STATE_TTL_SECONDS,
    decodeOAuthStateCookie,
  } = await import("@/features/account/googleOAuth");
  const { ACCESS_COOKIE, REFRESH_COOKIE } = await import("@/lib/server/config");

  const origFetch = globalThis.fetch;
  const origCookiesFactory = loaderState.cookiesFactory;
  const origClientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
  const origAuthUrl = process.env.GOOGLE_OAUTH_AUTH_URL;
  const origRedirectUri = process.env.GOOGLE_OAUTH_REDIRECT_URI;
  const origRootDomain = process.env.SITE_ROOT_DOMAIN;

  t.after(() => {
    globalThis.fetch = origFetch;
    loaderState.cookiesFactory = origCookiesFactory;
    if (origClientId === undefined) delete process.env.GOOGLE_OAUTH_CLIENT_ID;
    else process.env.GOOGLE_OAUTH_CLIENT_ID = origClientId;
    if (origAuthUrl === undefined) delete process.env.GOOGLE_OAUTH_AUTH_URL;
    else process.env.GOOGLE_OAUTH_AUTH_URL = origAuthUrl;
    if (origRedirectUri === undefined) delete process.env.GOOGLE_OAUTH_REDIRECT_URI;
    else process.env.GOOGLE_OAUTH_REDIRECT_URI = origRedirectUri;
    if (origRootDomain === undefined) delete process.env.SITE_ROOT_DOMAIN;
    else process.env.SITE_ROOT_DOMAIN = origRootDomain;
  });

  function installCookieRecorder() {
    const writes = [];
    const jar = loaderState.cookieJar;
    loaderState.cookiesFactory = () => ({
      get(name) {
        const val = jar.get(name);
        return val !== undefined ? { value: val } : undefined;
      },
      set(name, value, opts = {}) {
        writes.push({ name, value, opts });
        if (opts?.maxAge === 0 || value === "") {
          jar.delete(name);
        } else {
          jar.set(name, String(value));
        }
      },
    });
    return writes;
  }

  process.env.SITE_ROOT_DOMAIN = "nexusmart.localhost";
  delete process.env.GOOGLE_OAUTH_REDIRECT_URI;

  await t.test("config returns enabled=false when GOOGLE_OAUTH_CLIENT_ID is empty", async () => {
    delete process.env.GOOGLE_OAUTH_CLIENT_ID;
    const req = makeReq("http://nexusmart.localhost:3300/api/auth/google/config", {
      headers: { host: "nexusmart.localhost:3300" },
    });
    const res = await getConfig(req, {});
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.enabled, false);
  });

  await t.test(
    "start rejects untrusted or unpublished target_host (anti-open-redirect)",
    async () => {
      process.env.GOOGLE_OAUTH_CLIENT_ID = "client-123.apps.googleusercontent.com";
      process.env.GOOGLE_OAUTH_AUTH_URL = "http://127.0.0.1:19999/oauth/authorize";
      loaderState.cookieJar.clear();
      loaderState.headers = new Headers({ host: "nexusmart.localhost:3300" });

      globalThis.fetch = async (url) => {
        const u = String(url);
        if (u.includes("/api/v1/sites/by-host")) {
          return new Response(JSON.stringify({ error: { code: "NOT_FOUND" } }), {
            status: 404,
            headers: { "Content-Type": "application/json" },
          });
        }
        throw new Error(`unexpected fetch: ${u}`);
      };

      const req = makeReq(
        "http://nexusmart.localhost:3300/api/auth/google/start?target_host=evil.example.com&next=/account",
        { headers: { host: "nexusmart.localhost:3300" } }
      );
      const res = await getStart(req, {});
      assert.equal(res.status, 400);
      const body = await res.json();
      assert.equal(body.error.code, "HANDOFF_INVALID");
      assert.equal(loaderState.cookieJar.has(OAUTH_STATE_COOKIE), false);
    }
  );

  await t.test(
    "site host start sets httpOnly handoff nonce cookie and redirects to root host start",
    async () => {
      process.env.GOOGLE_OAUTH_CLIENT_ID = "client-123.apps.googleusercontent.com";
      loaderState.cookieJar.clear();
      const writes = installCookieRecorder();
      loaderState.headers = new Headers({ host: "bach-dang.nexusmart.localhost:3300" });

      globalThis.fetch = async (url) => {
        const u = String(url);
        if (u.includes("/api/v1/sites/by-host?host=bach-dang.nexusmart.localhost")) {
          return new Response(
            JSON.stringify({
              site: {
                id: "site-1",
                shop_id: "shop-1",
                status: "PUBLISHED",
                primary_host: "bach-dang.nexusmart.localhost",
              },
              shop: { status: "ACTIVE" },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        throw new Error(`unexpected fetch: ${u}`);
      };

      const req = makeReq(
        "http://bach-dang.nexusmart.localhost:3300/api/auth/google/start?next=/checkout",
        { headers: { host: "bach-dang.nexusmart.localhost:3300" } }
      );
      const res = await getStart(req, {});
      assert.equal(res.status, 302);
      const loc = new URL(res.headers.get("location") ?? "");
      assert.equal(loc.origin, "http://nexusmart.localhost:3300");
      assert.equal(loc.pathname, "/api/auth/google/start");
      assert.equal(loc.searchParams.get("target_host"), "bach-dang.nexusmart.localhost");
      assert.equal(loc.searchParams.get("next"), "/checkout");
      const queryNonce = loc.searchParams.get("handoff_nonce");
      assert.ok(queryNonce && queryNonce.length >= 16);

      const nonceWrite = writes.find((w) => w.name === OAUTH_HANDOFF_NONCE_COOKIE);
      assert.ok(nonceWrite, "handoff nonce cookie must be written on site host");
      assert.equal(nonceWrite.value, queryNonce);
      assert.equal(nonceWrite.opts.httpOnly, true);
      assert.equal(nonceWrite.opts.sameSite, "lax");
      assert.equal(nonceWrite.opts.path, OAUTH_HANDOFF_COOKIE_PATH);
      assert.equal(nonceWrite.opts.maxAge, OAUTH_STATE_TTL_SECONDS);
      loaderState.cookiesFactory = origCookiesFactory;
    }
  );

  await t.test("root start rejects valid target_host when handoff_nonce is missing", async () => {
    process.env.GOOGLE_OAUTH_CLIENT_ID = "client-123.apps.googleusercontent.com";
    loaderState.cookieJar.clear();
    loaderState.headers = new Headers({ host: "nexusmart.localhost:3300" });

    globalThis.fetch = async (url) => {
      if (String(url).includes("/api/v1/sites/by-host?host=bach-dang.nexusmart.localhost")) {
        return new Response(
          JSON.stringify({
            site: { id: "site-1", shop_id: "shop-1", status: "PUBLISHED" },
            shop: { status: "ACTIVE" },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      throw new Error(`unexpected fetch: ${url}`);
    };

    const req = makeReq(
      "http://nexusmart.localhost:3300/api/auth/google/start?target_host=bach-dang.nexusmart.localhost&next=/checkout",
      { headers: { host: "nexusmart.localhost:3300" } }
    );
    const res = await getStart(req, {});
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error.code, "HANDOFF_INVALID");
    assert.equal(loaderState.cookieJar.has(OAUTH_STATE_COOKIE), false);
  });

  await t.test(
    "full start(site) -> start(root) -> callback -> handoff flow binds nonce, redeems once, and clears nonce cookie",
    async () => {
      process.env.GOOGLE_OAUTH_CLIENT_ID = "client-123.apps.googleusercontent.com";
      process.env.GOOGLE_OAUTH_AUTH_URL = "http://127.0.0.1:19999/oauth/authorize";
      loaderState.cookieJar.clear();

      const gatewayCalls = [];
      globalThis.fetch = async (url, init = {}) => {
        const u = String(url);
        const rawBody = init.body ? JSON.parse(String(init.body)) : null;
        gatewayCalls.push({
          url: u,
          method: init.method ?? "GET",
          headers: init.headers,
          body: rawBody,
        });

        if (u.includes("/api/v1/sites/by-host?host=bach-dang.nexusmart.localhost")) {
          return new Response(
            JSON.stringify({
              site: {
                id: "site-1",
                shop_id: "shop-1",
                status: "PUBLISHED",
                primary_host: "bach-dang.nexusmart.localhost",
              },
              shop: { status: "ACTIVE" },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        if (u.endsWith("/api/v1/auth/google")) {
          return new Response(
            JSON.stringify({
              access_token: "root-at-1",
              refresh_token: "root-rt-1",
              expires_in_seconds: 900,
              user: { id: "u-1", email: "buyer@example.com", role: "buyer", full_name: "Minh" },
              is_new_user: false,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        if (u.endsWith("/api/v1/auth/handoff")) {
          return new Response(
            JSON.stringify({
              code: "handoff-code-xyz",
              expires_in_seconds: 60,
              target_host: "bach-dang.nexusmart.localhost",
            }),
            { status: 201, headers: { "Content-Type": "application/json" } }
          );
        }
        if (u.endsWith("/api/v1/auth/handoff/redeem")) {
          return new Response(
            JSON.stringify({
              access_token: "site-at-2",
              refresh_token: "site-rt-2",
              expires_in_seconds: 900,
              user: { id: "u-1", email: "buyer@example.com", role: "buyer", full_name: "Minh" },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        throw new Error(`unexpected fetch: ${u}`);
      };

      // Step 1: Site host start sets site handoff nonce cookie and redirects to root start
      loaderState.headers = new Headers({ host: "bach-dang.nexusmart.localhost:3300" });
      const siteStartRes = await getStart(
        makeReq("http://bach-dang.nexusmart.localhost:3300/api/auth/google/start?next=/checkout", {
          headers: { host: "bach-dang.nexusmart.localhost:3300" },
        }),
        {}
      );
      assert.equal(siteStartRes.status, 302);
      const siteHandoffNonce = loaderState.cookieJar.get(OAUTH_HANDOFF_NONCE_COOKIE);
      assert.ok(siteHandoffNonce, "site handoff nonce cookie must be stored");
      const rootStartUrl = siteStartRes.headers.get("location") ?? "";

      // Step 2: Root host start validates target_host + handoff_nonce and stores both in root state cookie
      loaderState.cookieJar.clear(); // separate host cookie jar for root host
      loaderState.headers = new Headers({ host: "nexusmart.localhost:3300" });
      const startRes = await getStart(
        makeReq(rootStartUrl, { headers: { host: "nexusmart.localhost:3300" } }),
        {}
      );
      assert.equal(startRes.status, 302);
      const authLoc = new URL(startRes.headers.get("location") ?? "");
      assert.equal(authLoc.origin, "http://127.0.0.1:19999");
      assert.equal(authLoc.searchParams.get("client_id"), "client-123.apps.googleusercontent.com");
      assert.equal(authLoc.searchParams.get("code_challenge_method"), "S256");
      assert.equal(
        authLoc.searchParams.get("redirect_uri"),
        "http://nexusmart.localhost:3300/api/auth/google/callback"
      );

      const stateRaw = loaderState.cookieJar.get(OAUTH_STATE_COOKIE);
      assert.ok(stateRaw, "state cookie should be set");
      const decoded = decodeOAuthStateCookie(stateRaw);
      assert.ok(decoded);
      assert.equal(decoded.state, authLoc.searchParams.get("state"));
      assert.equal(decoded.nonce, authLoc.searchParams.get("nonce"));
      assert.equal(decoded.targetHost, "bach-dang.nexusmart.localhost");
      assert.equal(decoded.handoffNonce, siteHandoffNonce);
      assert.equal(decoded.nextPath, "/checkout");
      const expectedChallenge = createHash("sha256")
        .update(decoded.codeVerifier)
        .digest("base64url");
      assert.equal(authLoc.searchParams.get("code_challenge"), expectedChallenge);

      // Step 3: Callback with wrong state is rejected and clears cookie
      const badCbReq = makeReq(
        "http://nexusmart.localhost:3300/api/auth/google/callback?code=google-code&state=wrong-state",
        { headers: { host: "nexusmart.localhost:3300" } }
      );
      const badCbRes = await getCallback(badCbReq, {});
      assert.equal(badCbRes.status, 302);
      assert.match(badCbRes.headers.get("location") ?? "", /\/login\?.*oauthError=INVALID_STATE/);
      assert.equal(loaderState.cookieJar.has(OAUTH_STATE_COOKIE), false);

      // Step 4: Callback with valid state exchanges Google code, creates handoff, redirects to site with nonce
      loaderState.cookieJar.set(OAUTH_STATE_COOKIE, stateRaw);
      const cbReq = makeReq(
        `http://nexusmart.localhost:3300/api/auth/google/callback?code=google-code-1&state=${encodeURIComponent(decoded.state)}`,
        { headers: { host: "nexusmart.localhost:3300" } }
      );
      const cbRes = await getCallback(cbReq, {});
      assert.equal(cbRes.status, 302);
      const handoffLoc = new URL(cbRes.headers.get("location") ?? "");
      assert.equal(handoffLoc.origin, "http://bach-dang.nexusmart.localhost:3300");
      assert.equal(handoffLoc.pathname, "/api/auth/handoff");
      assert.equal(handoffLoc.searchParams.get("code"), "handoff-code-xyz");
      assert.equal(handoffLoc.searchParams.get("nonce"), siteHandoffNonce);
      assert.equal(handoffLoc.searchParams.get("next"), "/checkout");
      assert.equal(loaderState.cookieJar.has(OAUTH_STATE_COOKIE), false);

      const googleCall = gatewayCalls.find((c) => c.url.endsWith("/api/v1/auth/google"));
      assert.ok(googleCall);
      assert.equal(googleCall.body.code, "google-code-1");
      assert.equal(googleCall.body.code_verifier, decoded.codeVerifier);
      assert.equal(googleCall.body.nonce, decoded.nonce);
      assert.equal(
        googleCall.body.redirect_uri,
        "http://nexusmart.localhost:3300/api/auth/google/callback"
      );

      const handoffCreateCall = gatewayCalls.find((c) => c.url.endsWith("/api/v1/auth/handoff"));
      assert.ok(handoffCreateCall);
      assert.equal(handoffCreateCall.body.target_host, "bach-dang.nexusmart.localhost");
      const authHeader = new Headers(handoffCreateCall.headers).get("authorization");
      assert.equal(authHeader, "Bearer root-at-1");

      // Step 5: Site host redeems handoff code when site cookie matches nonce, clears nonce cookie, sets session cookies
      loaderState.cookieJar.clear();
      loaderState.cookieJar.set(OAUTH_HANDOFF_NONCE_COOKIE, siteHandoffNonce);
      const handoffWrites = installCookieRecorder();
      loaderState.headers = new Headers({ host: "bach-dang.nexusmart.localhost:3300" });
      const redeemReq = makeReq(handoffLoc.toString(), {
        headers: { host: "bach-dang.nexusmart.localhost:3300" },
      });
      const redeemRes = await getHandoff(redeemReq, {});
      assert.equal(redeemRes.status, 302);
      assert.equal(
        redeemRes.headers.get("location"),
        "http://bach-dang.nexusmart.localhost:3300/checkout"
      );
      assert.equal(loaderState.cookieJar.get(ACCESS_COOKIE), "site-at-2");
      assert.equal(loaderState.cookieJar.get(REFRESH_COOKIE), "site-rt-2");
      assert.equal(loaderState.cookieJar.has(OAUTH_HANDOFF_NONCE_COOKIE), false);
      const clearedWrite = handoffWrites.find((w) => w.name === OAUTH_HANDOFF_NONCE_COOKIE);
      assert.equal(clearedWrite?.opts.maxAge, 0);
      assert.equal(clearedWrite?.opts.path, OAUTH_HANDOFF_COOKIE_PATH);

      const redeemCalls = gatewayCalls.filter((c) => c.url.endsWith("/api/v1/auth/handoff/redeem"));
      assert.equal(redeemCalls.length, 1);
      assert.equal(redeemCalls[0].body.code, "handoff-code-xyz");
      assert.equal(redeemCalls[0].body.host, "bach-dang.nexusmart.localhost");

      // Step 6: Replaying the same handoff link fails because the one-shot nonce cookie was cleared (no extra redeem)
      const replayRes = await getHandoff(
        makeReq(handoffLoc.toString(), {
          headers: { host: "bach-dang.nexusmart.localhost:3300" },
        }),
        {}
      );
      assert.equal(replayRes.status, 302);
      assert.match(
        replayRes.headers.get("location") ?? "",
        /\/login\?.*oauthError=HANDOFF_INVALID/
      );
      assert.equal(
        gatewayCalls.filter((c) => c.url.endsWith("/api/v1/auth/handoff/redeem")).length,
        1
      );
      loaderState.cookiesFactory = origCookiesFactory;
    }
  );

  await t.test(
    "handoff blocks Login CSRF when nonce cookie is missing or mismatched without calling gateway redeem",
    async () => {
      let redeemAttempts = 0;
      globalThis.fetch = async (url) => {
        const u = String(url);
        if (u.includes("/api/v1/sites/by-host")) {
          return new Response(
            JSON.stringify({
              site: { id: "site-1", shop_id: "shop-1", status: "PUBLISHED" },
              shop: { status: "ACTIVE" },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        if (u.endsWith("/api/v1/auth/handoff/redeem")) {
          redeemAttempts += 1;
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        throw new Error(`unexpected fetch: ${u}`);
      };

      // Case A: Victim opens attacker's handoff link with NO nonce cookie
      loaderState.cookieJar.clear();
      loaderState.headers = new Headers({ host: "bach-dang.nexusmart.localhost:3300" });
      const noCookieRes = await getHandoff(
        makeReq(
          "http://bach-dang.nexusmart.localhost:3300/api/auth/handoff?code=attacker-code&nonce=attacker-nonce-1234567890",
          { headers: { host: "bach-dang.nexusmart.localhost:3300" } }
        ),
        {}
      );
      assert.equal(noCookieRes.status, 302);
      assert.match(
        noCookieRes.headers.get("location") ?? "",
        /\/login\?.*oauthError=HANDOFF_INVALID/
      );
      assert.equal(redeemAttempts, 0);
      assert.equal(loaderState.cookieJar.has(ACCESS_COOKIE), false);

      // Case B: Victim has a DIFFERENT nonce cookie than attacker's query nonce -> rejected & cookie cleared
      loaderState.cookieJar.clear();
      loaderState.cookieJar.set(OAUTH_HANDOFF_NONCE_COOKIE, "victim-own-nonce-1234567890");
      const writes = installCookieRecorder();
      const mismatchRes = await getHandoff(
        makeReq(
          "http://bach-dang.nexusmart.localhost:3300/api/auth/handoff?code=attacker-code&nonce=attacker-nonce-9876543210",
          { headers: { host: "bach-dang.nexusmart.localhost:3300" } }
        ),
        {}
      );
      assert.equal(mismatchRes.status, 302);
      assert.match(
        mismatchRes.headers.get("location") ?? "",
        /\/login\?.*oauthError=HANDOFF_INVALID/
      );
      assert.equal(redeemAttempts, 0);
      assert.equal(loaderState.cookieJar.has(OAUTH_HANDOFF_NONCE_COOKIE), false);
      assert.equal(loaderState.cookieJar.has(ACCESS_COOKIE), false);
      const cleared = writes.find((w) => w.name === OAUTH_HANDOFF_NONCE_COOKIE);
      assert.equal(cleared?.opts.maxAge, 0);
      assert.equal(cleared?.opts.path, OAUTH_HANDOFF_COOKIE_PATH);
      loaderState.cookiesFactory = origCookiesFactory;
    }
  );

  await t.test(
    "callback on root host (no site target) sets root cookies and redirects",
    async () => {
      process.env.GOOGLE_OAUTH_CLIENT_ID = "client-123.apps.googleusercontent.com";
      process.env.GOOGLE_OAUTH_AUTH_URL = "http://127.0.0.1:19999/oauth/authorize";
      loaderState.cookieJar.clear();
      loaderState.headers = new Headers({ host: "nexusmart.localhost:3300" });

      globalThis.fetch = async (url) => {
        if (String(url).endsWith("/api/v1/auth/google")) {
          return new Response(
            JSON.stringify({
              access_token: "root-at-9",
              refresh_token: "root-rt-9",
              expires_in_seconds: 900,
              user: { id: "u-2", email: "seller@example.com", role: "seller", shop_id: "shop-9" },
              is_new_user: false,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        throw new Error(`unexpected fetch: ${url}`);
      };

      const startReq = makeReq("http://nexusmart.localhost:3300/api/auth/google/start", {
        headers: { host: "nexusmart.localhost:3300" },
      });
      await getStart(startReq, {});
      const decoded = decodeOAuthStateCookie(loaderState.cookieJar.get(OAUTH_STATE_COOKIE));
      assert.ok(decoded);

      const cbReq = makeReq(
        `http://nexusmart.localhost:3300/api/auth/google/callback?code=abc&state=${encodeURIComponent(decoded.state)}`,
        { headers: { host: "nexusmart.localhost:3300" } }
      );
      const cbRes = await getCallback(cbReq, {});
      assert.equal(cbRes.status, 302);
      assert.equal(cbRes.headers.get("location"), "http://nexusmart.localhost:3300/seller");
      assert.equal(loaderState.cookieJar.get(ACCESS_COOKIE), "root-at-9");
      assert.equal(loaderState.cookieJar.get(REFRESH_COOKIE), "root-rt-9");
    }
  );

  await t.test(
    "callback maps OAUTH_EMAIL_UNVERIFIED cleanly to login oauthError param",
    async () => {
      process.env.GOOGLE_OAUTH_CLIENT_ID = "client-123.apps.googleusercontent.com";
      process.env.GOOGLE_OAUTH_AUTH_URL = "http://127.0.0.1:19999/oauth/authorize";
      loaderState.cookieJar.clear();
      loaderState.headers = new Headers({ host: "nexusmart.localhost:3300" });

      globalThis.fetch = async (url) => {
        if (String(url).endsWith("/api/v1/auth/google")) {
          return new Response(
            JSON.stringify({ error: { code: "OAUTH_EMAIL_UNVERIFIED", message: "unverified" } }),
            { status: 403, headers: { "Content-Type": "application/json" } }
          );
        }
        throw new Error(`unexpected fetch: ${url}`);
      };

      const startReq = makeReq("http://nexusmart.localhost:3300/api/auth/google/start", {
        headers: { host: "nexusmart.localhost:3300" },
      });
      await getStart(startReq, {});
      const decoded = decodeOAuthStateCookie(loaderState.cookieJar.get(OAUTH_STATE_COOKIE));
      assert.ok(decoded);

      const cbReq = makeReq(
        `http://nexusmart.localhost:3300/api/auth/google/callback?code=abc&state=${encodeURIComponent(decoded.state)}`,
        { headers: { host: "nexusmart.localhost:3300" } }
      );
      const cbRes = await getCallback(cbReq, {});
      assert.equal(cbRes.status, 302);
      assert.match(
        cbRes.headers.get("location") ?? "",
        /\/login\?.*oauthError=OAUTH_EMAIL_UNVERIFIED/
      );
    }
  );

  await t.test(
    "handoff redeem maps gateway HANDOFF_INVALID to login redirect without setting cookies",
    async () => {
      loaderState.cookieJar.clear();
      const validNonce = "valid-handoff-nonce-1234567890";
      loaderState.cookieJar.set(OAUTH_HANDOFF_NONCE_COOKIE, validNonce);
      loaderState.headers = new Headers({ host: "bach-dang.nexusmart.localhost:3300" });

      let redeemCalled = false;
      globalThis.fetch = async (url) => {
        const u = String(url);
        if (u.includes("/api/v1/sites/by-host")) {
          return new Response(
            JSON.stringify({
              site: { id: "site-1", shop_id: "shop-1", status: "PUBLISHED" },
              shop: { status: "ACTIVE" },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        if (u.endsWith("/api/v1/auth/handoff/redeem")) {
          redeemCalled = true;
          return new Response(
            JSON.stringify({ error: { code: "HANDOFF_INVALID", message: "expired" } }),
            { status: 400, headers: { "Content-Type": "application/json" } }
          );
        }
        throw new Error(`unexpected fetch: ${u}`);
      };

      const req = makeReq(
        `http://bach-dang.nexusmart.localhost:3300/api/auth/handoff?code=expired-code&nonce=${validNonce}`,
        { headers: { host: "bach-dang.nexusmart.localhost:3300" } }
      );
      const res = await getHandoff(req, {});
      assert.equal(redeemCalled, true);
      assert.equal(res.status, 302);
      assert.match(res.headers.get("location") ?? "", /\/login\?.*oauthError=HANDOFF_INVALID/);
      assert.equal(loaderState.cookieJar.has(ACCESS_COOKIE), false);
      assert.equal(loaderState.cookieJar.has(OAUTH_HANDOFF_NONCE_COOKIE), false);
    }
  );
});
