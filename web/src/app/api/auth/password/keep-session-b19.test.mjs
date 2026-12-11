// Route & helper tests for UC-B19: date_of_birth + keep-session password change.
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/auth/password/keep-session-b19.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader();

const { POST: postPassword } = await import("./route.ts");
const { PATCH: patchMe } = await import("../me/route.ts");
const ACCOUNT_TYPES = await import("../../../../features/account/accountTypes.ts");

const SITE_HOST = "gom-men-lam.nexusmart.localhost";

function makeFakeJwt(sub = "buyer-1") {
  const h = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const p = Buffer.from(
    JSON.stringify({ sub, role: "buyer", exp: Math.floor(Date.now() / 1000) + 3600 })
  ).toString("base64url");
  return `${h}.${p}.sig`;
}

function makeReq(path, method, body) {
  mockState.cookieJar.clear();
  mockState.cookieJar.set("nm_at", makeFakeJwt());
  mockState.cookieJar.set("nm_rt", "old-refresh-token-1");
  const headers = new Headers({
    host: SITE_HOST,
    origin: `http://${SITE_HOST}`,
    "content-type": "application/json",
  });
  mockState.headers = headers;
  return new Request(`http://${SITE_HOST}${path}`, {
    method,
    headers,
    body: JSON.stringify(body),
  });
}

test("UC-B19: date_of_birth validation enforces YYYY-MM-DD and age 13..120 in VN timezone", () => {
  const {
    parseOptionalDateOfBirth,
    resolveProfileDateOfBirthSubmission,
    formatDateOfBirthDisplay,
  } = ACCOUNT_TYPES;

  assert.equal(typeof parseOptionalDateOfBirth, "function");
  const refNowMs = Date.parse("2026-12-11T05:00:00Z");

  assert.deepEqual(parseOptionalDateOfBirth("", refNowMs), { ok: true, dateOfBirth: "" });
  assert.deepEqual(parseOptionalDateOfBirth(null, refNowMs), { ok: true, dateOfBirth: "" });
  assert.deepEqual(parseOptionalDateOfBirth("1995-05-20", refNowMs), {
    ok: true,
    dateOfBirth: "1995-05-20",
  });

  // Invalid format or calendar date
  assert.equal(parseOptionalDateOfBirth("20/05/1995", refNowMs).ok, false);
  assert.equal(parseOptionalDateOfBirth("2020-02-31", refNowMs).ok, false);
  // Too young (< 13) or too old (> 120)
  assert.equal(parseOptionalDateOfBirth("2015-01-01", refNowMs).ok, false);
  assert.equal(parseOptionalDateOfBirth("1890-01-01", refNowMs).ok, false);

  // Unchanged omits field; cleared sends ""
  assert.deepEqual(resolveProfileDateOfBirthSubmission("1995-05-20", "1995-05-20", refNowMs), {
    ok: true,
  });
  assert.deepEqual(resolveProfileDateOfBirthSubmission("", "1995-05-20", refNowMs), {
    ok: true,
    dateOfBirth: "",
  });
  assert.equal(formatDateOfBirthDisplay("1995-05-20"), "20/05/1995");
});

test("UC-B19: PATCH /api/auth/me forwards optional date_of_birth, supports clearing, and returns dateOfBirth", async () => {
  const origFetch = globalThis.fetch;
  const captured = [];

  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.includes("/api/v1/users/me")) {
      const parsed = JSON.parse(String(init?.body ?? "{}"));
      captured.push(parsed);
      return new Response(
        JSON.stringify({
          user: {
            id: "buyer-1",
            full_name: parsed.full_name,
            email: "buyer@example.com",
            phone: parsed.phone,
            role: "buyer",
            avatar_url: "",
            date_of_birth: parsed.date_of_birth ?? "",
            phone_verified: true,
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    throw new Error(`Unexpected upstream URL: ${url}`);
  };

  try {
    const setRes = await patchMe(
      makeReq("/api/auth/me", "PATCH", {
        fullName: "Nguyễn Minh Quân",
        phone: "0912345678",
        dateOfBirth: "1996-08-15",
      })
    );
    assert.equal(setRes.status, 200);
    const setData = await setRes.json();
    assert.equal(setData.user.dateOfBirth, "1996-08-15");
    assert.equal(captured[0].date_of_birth, "1996-08-15");

    // Clear with empty string
    const clearRes = await patchMe(
      makeReq("/api/auth/me", "PATCH", {
        fullName: "Nguyễn Minh Quân",
        phone: "0912345678",
        dateOfBirth: "",
      })
    );
    assert.equal(clearRes.status, 200);
    assert.equal(captured[1].date_of_birth, "");
    assert.equal("date_of_birth" in captured[1], true);

    // Invalid DOB rejected 400 before gateway
    const badRes = await patchMe(
      makeReq("/api/auth/me", "PATCH", {
        fullName: "Nguyễn Minh Quân",
        phone: "0912345678",
        dateOfBirth: "2024-01-01",
      })
    );
    assert.equal(badRes.status, 400);
    const badBody = await badRes.json();
    assert.equal(badBody.error.code, "INVALID_DATE_OF_BIRTH");
    assert.equal(captured.length, 2);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("UC-B19: POST /api/auth/password forwards X-Refresh-Token and rotates cookies without logging out when reauth_required=false", async () => {
  const origFetch = globalThis.fetch;
  const capturedHeaders = [];

  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.includes("/api/v1/users/me/password")) {
      capturedHeaders.push(init?.headers ?? {});
      return new Response(
        JSON.stringify({
          ok: true,
          reauth_required: false,
          access_token: "fresh-access-token-2",
          refresh_token: "fresh-refresh-token-2",
          expires_in_seconds: 900,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    throw new Error(`Unexpected upstream URL: ${url}`);
  };

  try {
    const res = await postPassword(
      makeReq("/api/auth/password", "POST", {
        current_password: "OldPassword#1",
        new_password: "NewPassword#2",
      })
    );
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body, { ok: true, reauth_required: false });
    // Never leak raw tokens in JSON body to the browser
    assert.equal("access_token" in body, false);
    assert.equal("refresh_token" in body, false);

    // Forwarded current refresh token via X-Refresh-Token
    assert.equal(capturedHeaders.length, 1);
    assert.equal(capturedHeaders[0]["X-Refresh-Token"], "old-refresh-token-1");

    // Cookies rotated in place (session kept alive!)
    assert.equal(mockState.cookieJar.get("nm_at"), "fresh-access-token-2");
    assert.equal(mockState.cookieJar.get("nm_rt"), "fresh-refresh-token-2");
  } finally {
    globalThis.fetch = origFetch;
  }
});
