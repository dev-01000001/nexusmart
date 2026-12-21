import assert from "node:assert/strict";
import test from "node:test";
import { setupRouteTestLoader } from "../../../../test-utils/routeLoader.mjs";

const loaderState = setupRouteTestLoader();

const ROOT = "http://nexusmart.localhost:3300";
const SITE = "http://bach-dang.nexusmart.localhost:3300";

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const PUBLISHED_SITE = {
  site: {
    id: "site-1",
    shop_id: "shop-1",
    status: "PUBLISHED",
    primary_host: "bach-dang.nexusmart.localhost",
  },
  shop: { status: "ACTIVE" },
};

test("Facebook login config, start, callback, handoff and error mapping", async (t) => {
  const { GET: getConfig } = await import("./config/route.ts");
  const { GET: getStart } = await import("./start/route.ts");
  const { GET: getCallback } = await import("./callback/route.ts");
  const { FACEBOOK_OAUTH_STATE_COOKIE } = await import("@/features/account/facebookOAuth");
  const { OAUTH_HANDOFF_NONCE_COOKIE, OAUTH_STATE_COOKIE, decodeOAuthStateCookie } =
    await import("@/features/account/googleOAuth");
  const { getGoogleOAuthErrorMessage } = await import("@/features/account/googleOAuthErrors");
  const { ACCESS_COOKIE, REFRESH_COOKIE } = await import("@/lib/server/config");

  const saved = {
    fetch: globalThis.fetch,
    appId: process.env.FACEBOOK_APP_ID,
    authUrl: process.env.FACEBOOK_AUTH_URL,
    redirect: process.env.FACEBOOK_OAUTH_REDIRECT_URI,
    root: process.env.SITE_ROOT_DOMAIN,
  };
  const restore = (key, value) =>
    value === undefined ? delete process.env[key] : (process.env[key] = value);
  t.after(() => {
    globalThis.fetch = saved.fetch;
    restore("FACEBOOK_APP_ID", saved.appId);
    restore("FACEBOOK_AUTH_URL", saved.authUrl);
    restore("FACEBOOK_OAUTH_REDIRECT_URI", saved.redirect);
    restore("SITE_ROOT_DOMAIN", saved.root);
  });
  process.env.SITE_ROOT_DOMAIN = "nexusmart.localhost";
  delete process.env.FACEBOOK_OAUTH_REDIRECT_URI;
  delete process.env.FACEBOOK_AUTH_URL;

  const get = (handler, url) => {
    loaderState.headers = new Headers({ host: new URL(url).host });
    return handler(new Request(url, { headers: { host: new URL(url).host } }), {});
  };

  await t.test(
    "disabled: config false, start redirects to /login with FACEBOOK_DISABLED",
    async () => {
      delete process.env.FACEBOOK_APP_ID;
      const cfg = await get(getConfig, `${ROOT}/api/auth/facebook/config`);
      assert.equal((await cfg.json()).enabled, false);
      const res = await get(getStart, `${ROOT}/api/auth/facebook/start?next=/shops`);
      assert.equal(res.status, 302);
      const loc = new URL(res.headers.get("location") ?? "");
      assert.equal(loc.pathname, "/login");
      assert.equal(loc.searchParams.get("oauthError"), "FACEBOOK_DISABLED");
      assert.equal(loc.searchParams.get("next"), "/shops");
    }
  );

  process.env.FACEBOOK_APP_ID = "fb-app-123";

  await t.test(
    "root start sets its own state cookie and redirects to the Facebook dialog",
    async () => {
      loaderState.cookieJar.clear();
      const res = await get(getStart, `${ROOT}/api/auth/facebook/start?next=/shops`);
      assert.equal(res.status, 302);
      const loc = new URL(res.headers.get("location") ?? "");
      assert.equal(`${loc.origin}${loc.pathname}`, "https://www.facebook.com/dialog/oauth");
      assert.equal(loc.searchParams.get("client_id"), "fb-app-123");
      assert.equal(loc.searchParams.get("scope"), "email,public_profile");
      assert.equal(loc.searchParams.get("redirect_uri"), `${ROOT}/api/auth/facebook/callback`);
      assert.equal(loaderState.cookieJar.has(OAUTH_STATE_COOKIE), false, "Google cookie untouched");
      const decoded = decodeOAuthStateCookie(
        loaderState.cookieJar.get(FACEBOOK_OAUTH_STATE_COOKIE)
      );
      assert.equal(decoded?.state, loc.searchParams.get("state"));
      assert.equal(decoded?.nextPath, "/shops");
    }
  );

  await t.test("callback: bad state, user cancel, email taken, root success", async () => {
    const calls = [];
    let authReply = () =>
      json({
        access_token: "fb-at",
        refresh_token: "fb-rt",
        expires_in_seconds: 900,
        user: { id: "u-1", email: "b@example.com", role: "buyer", full_name: "B" },
        is_new_user: true,
      });
    globalThis.fetch = async (url, init = {}) => {
      const u = String(url);
      calls.push({ url: u, body: init.body ? JSON.parse(String(init.body)) : null });
      if (u.endsWith("/api/v1/auth/facebook")) return authReply();
      throw new Error(`unexpected fetch: ${u}`);
    };
    const startFresh = async () => {
      loaderState.cookieJar.clear();
      const res = await get(getStart, `${ROOT}/api/auth/facebook/start`);
      return new URL(res.headers.get("location") ?? "").searchParams.get("state");
    };
    const errorOf = (res) =>
      new URL(res.headers.get("location") ?? "").searchParams.get("oauthError");

    await startFresh();
    const bad = await get(getCallback, `${ROOT}/api/auth/facebook/callback?code=c&state=wrong`);
    assert.equal(errorOf(bad), "FACEBOOK_INVALID_STATE");
    assert.equal(loaderState.cookieJar.has(FACEBOOK_OAUTH_STATE_COOKIE), false);

    let state = await startFresh();
    const cancel = await get(
      getCallback,
      `${ROOT}/api/auth/facebook/callback?error=access_denied&error_reason=user_denied&state=${state}`
    );
    assert.equal(errorOf(cancel), "FACEBOOK_ACCESS_DENIED");

    authReply = () =>
      json(
        {
          error: {
            code: "OAUTH_EMAIL_TAKEN",
            message: "OAUTH_EMAIL_TAKEN: Email này đã có tài khoản",
          },
        },
        409
      );
    state = await startFresh();
    const taken = await get(
      getCallback,
      `${ROOT}/api/auth/facebook/callback?code=c2&state=${state}`
    );
    assert.equal(errorOf(taken), "OAUTH_EMAIL_TAKEN");
    assert.match(getGoogleOAuthErrorMessage("OAUTH_EMAIL_TAKEN") ?? "", /đã có tài khoản/);

    authReply = () => json({ error: { code: "UNAVAILABLE", message: "down" } }, 503);
    state = await startFresh();
    const down = await get(
      getCallback,
      `${ROOT}/api/auth/facebook/callback?code=c3&state=${state}`
    );
    assert.equal(errorOf(down), "FACEBOOK_AUTH_FAILED");

    authReply = () =>
      json({
        access_token: "fb-at",
        refresh_token: "fb-rt",
        expires_in_seconds: 900,
        user: { id: "u-1", email: "b@example.com", role: "buyer", full_name: "B" },
        is_new_user: true,
      });
    state = await startFresh();
    const ok = await get(getCallback, `${ROOT}/api/auth/facebook/callback?code=c4&state=${state}`);
    assert.equal(ok.status, 302);
    assert.equal(new URL(ok.headers.get("location") ?? "").origin, ROOT);
    assert.equal(loaderState.cookieJar.get(ACCESS_COOKIE), "fb-at");
    assert.equal(loaderState.cookieJar.get(REFRESH_COOKIE), "fb-rt");
    const fbCall = calls.findLast((c) => c.url.endsWith("/api/v1/auth/facebook"));
    assert.deepEqual(fbCall.body, {
      code: "c4",
      redirect_uri: `${ROOT}/api/auth/facebook/callback`,
    });
  });

  await t.test("site start -> root start -> callback hands off to the store host", async () => {
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes("/api/v1/sites/by-host?host=bach-dang.nexusmart.localhost")) {
        return json(PUBLISHED_SITE);
      }
      if (u.endsWith("/api/v1/auth/facebook")) {
        return json({
          access_token: "fb-at",
          refresh_token: "fb-rt",
          expires_in_seconds: 900,
          user: { id: "u-1", email: "b@example.com", role: "buyer" },
        });
      }
      if (u.endsWith("/api/v1/auth/handoff")) return json({ code: "handoff-fb" }, 201);
      throw new Error(`unexpected fetch: ${u}`);
    };
    loaderState.cookieJar.clear();
    const siteRes = await get(getStart, `${SITE}/api/auth/facebook/start?next=/checkout`);
    const rootStart = new URL(siteRes.headers.get("location") ?? "");
    assert.equal(`${rootStart.origin}${rootStart.pathname}`, `${ROOT}/api/auth/facebook/start`);
    const siteNonce = loaderState.cookieJar.get(OAUTH_HANDOFF_NONCE_COOKIE);
    assert.equal(rootStart.searchParams.get("handoff_nonce"), siteNonce);

    loaderState.cookieJar.clear();
    const rootRes = await get(getStart, rootStart.toString());
    const state = new URL(rootRes.headers.get("location") ?? "").searchParams.get("state");
    const cb = await get(getCallback, `${ROOT}/api/auth/facebook/callback?code=c5&state=${state}`);
    const loc = new URL(cb.headers.get("location") ?? "");
    assert.equal(`${loc.origin}${loc.pathname}`, `${SITE}/api/auth/handoff`);
    assert.equal(loc.searchParams.get("code"), "handoff-fb");
    assert.equal(loc.searchParams.get("nonce"), siteNonce);
    assert.equal(loc.searchParams.get("next"), "/checkout");
  });
});
