// Route tests for PATCH /api/auth/me avatar_url validation & forwarding (Item 33 / UC-B19).
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/auth/me/route.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader();

const { PATCH } = await import("./route.ts");

const SITE_HOST = "gom-men-lam.nexusmart.localhost";

function makeFakeJwt() {
  const h = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const p = Buffer.from(
    JSON.stringify({ sub: "buyer-1", role: "buyer", exp: Math.floor(Date.now() / 1000) + 3600 })
  ).toString("base64url");
  return `${h}.${p}.sig`;
}

function makeReq(body) {
  mockState.cookieJar.clear();
  mockState.cookieJar.set("nm_at", makeFakeJwt());
  const reqHeaders = new Headers({
    host: SITE_HOST,
    origin: `http://${SITE_HOST}`,
    "content-type": "application/json",
  });
  mockState.headers = reqHeaders;
  return new Request(`http://${SITE_HOST}/api/auth/me`, {
    method: "PATCH",
    headers: reqHeaders,
    body: JSON.stringify(body),
  });
}

test("PATCH /api/auth/me validates optional https avatar_url and forwards clean payload to gateway", async () => {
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
            avatar_url: parsed.avatar_url,
            phone_verified: true,
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    throw new Error(`Unexpected upstream URL: ${url}`);
  };

  try {
    const okRes = await PATCH(
      makeReq({
        fullName: "Nguyễn Minh Quân",
        phone: "0912345678",
        avatarUrl: "  https://cdn.example.com/avatars/quan.jpg  ",
      })
    );
    assert.equal(okRes.status, 200);
    const okData = await okRes.json();
    assert.equal(okData.user.avatarUrl, "https://cdn.example.com/avatars/quan.jpg");
    assert.deepEqual(captured[0], {
      full_name: "Nguyễn Minh Quân",
      phone: "0912345678",
      avatar_url: "https://cdn.example.com/avatars/quan.jpg",
    });

    // Omitted avatarUrl does not send avatar_url key to gateway (preserves existing avatar)
    const omitRes = await PATCH(makeReq({ fullName: "Nguyễn Minh Quân", phone: "0912345678" }));
    assert.equal(omitRes.status, 200);
    assert.deepEqual(captured[1], {
      full_name: "Nguyễn Minh Quân",
      phone: "0912345678",
    });
    assert.equal("avatar_url" in captured[1], false);

    // Explicit empty string or null forwards avatar_url: "" to clear avatar (Item 42)
    for (const clearVal of ["", "   ", null]) {
      const clearRes = await PATCH(
        makeReq({ fullName: "Nguyễn Minh Quân", phone: "0912345678", avatarUrl: clearVal })
      );
      assert.equal(clearRes.status, 200);
      const clearData = await clearRes.json();
      assert.equal(clearData.user.avatarUrl, "");
      const sent = captured[captured.length - 1];
      assert.deepEqual(sent, {
        full_name: "Nguyễn Minh Quân",
        phone: "0912345678",
        avatar_url: "",
      });
      assert.equal("avatar_url" in sent, true);
    }

    // Rejects http://, javascript:, whitespace, and empty userinfo avatar URLs before calling gateway
    for (const badAvatar of [
      "http://evil.example/a.jpg",
      "javascript:alert(1)",
      "https://@cdn.example.com/a.jpg",
      "https://:@cdn.example.com/a.jpg",
    ]) {
      const badRes = await PATCH(
        makeReq({ fullName: "Nguyễn Minh Quân", phone: "0912345678", avatarUrl: badAvatar })
      );
      assert.equal(badRes.status, 400);
      const errBody = await badRes.json();
      assert.match(errBody.error.message, /https:\/\//i);
    }

    const spaceRes = await PATCH(
      makeReq({
        fullName: "Nguyễn Minh Quân",
        phone: "0912345678",
        avatarUrl: "https://cdn.example.com/my avatar.jpg",
      })
    );
    assert.equal(spaceRes.status, 400);
    const spaceBody = await spaceRes.json();
    assert.match(spaceBody.error.message, /ảnh đại diện.*khoảng trắng/i);

    assert.equal(captured.length, 5);

    // Run7 #5: backend 400 INVALID_ARGUMENT mentioning avatar returns specific avatar Vietnamese message
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          error: {
            code: "INVALID_ARGUMENT",
            message:
              "đường dẫn ảnh đại diện phải là đường dẫn nội bộ /media/... hoặc URL https:// hợp lệ",
            trace_id: "t-avatar-400",
          },
        }),
        { status: 400, headers: { "Content-Type": "application/json" } }
      );
    const backendAvatarErrRes = await PATCH(
      makeReq({
        fullName: "Nguyễn Minh Quân",
        phone: "0912345678",
        avatarUrl: "https://cdn.example.com/ok.jpg",
      })
    );
    assert.equal(backendAvatarErrRes.status, 400);
    const backendAvatarErrBody = await backendAvatarErrRes.json();
    assert.match(backendAvatarErrBody.error.message, /Đường dẫn ảnh đại diện không hợp lệ/);

    // Non-avatar backend 400 INVALID_ARGUMENT still uses route generic fallback
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          error: {
            code: "INVALID_ARGUMENT",
            message: "some other profile validation error",
            trace_id: "t-other-400",
          },
        }),
        { status: 400, headers: { "Content-Type": "application/json" } }
      );
    const otherErrRes = await PATCH(makeReq({ fullName: "Nguyễn Minh Quân", phone: "0912345678" }));
    assert.equal(otherErrRes.status, 400);
    const otherErrBody = await otherErrRes.json();
    assert.equal(
      otherErrBody.error.message,
      "Thông tin cập nhật chưa hợp lệ. Vui lòng kiểm tra lại."
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});
