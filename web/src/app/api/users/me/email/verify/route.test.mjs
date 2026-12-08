// Route & re-auth tests for POST /api/users/me/email/verify (S2 / UC-B19).
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/users/me/email/verify/route.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../../../../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader();

const { POST } = await import("./route.ts");
const ACCOUNT_TYPES = await import("../../../../../../features/account/accountTypes.ts");

const SITE_HOST = "gom-men-lam.nexusmart.localhost";

function makeFakeJwt() {
  const h = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const p = Buffer.from(
    JSON.stringify({ sub: "buyer-1", role: "buyer", exp: Math.floor(Date.now() / 1000) + 3600 })
  ).toString("base64url");
  return `${h}.${p}.sig`;
}

function makeReq(body, { authed = true, host = SITE_HOST } = {}) {
  mockState.cookieJar.clear();
  if (authed) {
    mockState.cookieJar.set("nm_at", makeFakeJwt());
    mockState.cookieJar.set("nm_rt", "refresh-token-email-1");
  }
  const reqHeaders = new Headers({
    host,
    origin: `http://${host}`,
    "content-type": "application/json",
  });
  mockState.headers = reqHeaders;
  return new Request(`http://${host}/api/users/me/email/verify`, {
    method: "POST",
    headers: reqHeaders,
    body: JSON.stringify(body),
  });
}

test("S2 (UC-B19): POST /api/users/me/email/verify clears auth cookies and flags reauth_required on success", async () => {
  const origFetch = globalThis.fetch;
  const captured = [];

  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.includes("/api/v1/users/me/email/verify")) {
      captured.push({
        method: init?.method,
        body: JSON.parse(String(init?.body ?? "{}")),
      });
      return new Response(
        JSON.stringify({
          verified: true,
          user: {
            id: "buyer-1",
            email: "new.buyer@example.com",
            full_name: "Nguyễn Văn A",
            role: "buyer",
            status: "active",
            phone_verified: true,
            cod_rejected_count: 0,
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    throw new Error(`Unexpected upstream URL: ${url}`);
  };

  try {
    const res = await POST(makeReq({ new_email: "new.buyer@example.com", otp: "123456" }));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    const data = await res.json();
    assert.equal(data.verified, true);
    assert.equal(data.reauth_required, true);
    assert.equal(data.user?.email, "new.buyer@example.com");

    assert.equal(captured.length, 1);
    assert.deepEqual(captured[0].body, {
      new_email: "new.buyer@example.com",
      otp: "123456",
    });

    // Dead cookies MUST be cleared on the current host (root or site)
    assert.equal(mockState.cookieJar.has("nm_at"), false);
    assert.equal(mockState.cookieJar.has("nm_rt"), false);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("S2 (UC-B19): POST /api/users/me/email/verify keeps session cookies intact on invalid OTP or conflict errors", async () => {
  const origFetch = globalThis.fetch;

  try {
    // Unauthenticated -> 401
    let calls = 0;
    globalThis.fetch = async () => {
      calls += 1;
      throw new Error("should not reach gateway");
    };
    const unauth = await POST(
      makeReq({ new_email: "new.buyer@example.com", otp: "123456" }, { authed: false })
    );
    assert.equal(unauth.status, 401);
    assert.equal(calls, 0);

    // Wrong OTP -> 400, cookies stay intact
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          error: { code: "INVALID_ARGUMENT", message: "invalid otp", trace_id: "t-otp" },
        }),
        { status: 400, headers: { "Content-Type": "application/json" } }
      );
    const badOtp = await POST(makeReq({ new_email: "new.buyer@example.com", otp: "000000" }));
    assert.equal(badOtp.status, 400);
    assert.equal(mockState.cookieJar.has("nm_at"), true);
    assert.equal(mockState.cookieJar.has("nm_rt"), true);

    // Email already exists -> 409, cookies stay intact
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          error: { code: "ALREADY_EXISTS", message: "email taken", trace_id: "t-dup" },
        }),
        { status: 409, headers: { "Content-Type": "application/json" } }
      );
    const dupRes = await POST(makeReq({ new_email: "taken@example.com", otp: "123456" }));
    assert.equal(dupRes.status, 409);
    assert.equal(mockState.cookieJar.has("nm_at"), true);
    assert.equal(mockState.cookieJar.has("nm_rt"), true);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("S2 (UC-B19): email-changed and password-changed reauth targets stay host-relative with Vietnamese notices", () => {
  assert.equal(ACCOUNT_TYPES.EMAIL_CHANGED_LOGIN_HREF, "/login?emailChanged=1");
  assert.equal(
    ACCOUNT_TYPES.EMAIL_CHANGED_NOTICE,
    "Email đã đổi, vui lòng đăng nhập lại bằng email mới."
  );
  assert.equal(ACCOUNT_TYPES.PASSWORD_CHANGED_LOGIN_HREF, "/login?passwordChanged=1");
  assert.equal(
    ACCOUNT_TYPES.PASSWORD_CHANGED_NOTICE,
    "Đã đổi mật khẩu. Vui lòng đăng nhập lại."
  );
});
