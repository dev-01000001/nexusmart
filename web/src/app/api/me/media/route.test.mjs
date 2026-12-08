// Route tests for POST /api/me/media (Vòng 5 — buyer media upload BFF):
// 401 unauthenticated, 403 CSRF, 415 unsupported MIME, 413 header & chunked stream cap,
// and 201 / 429 (+Retry-After) / 503 (+Retry-After) forwarding to gateway /api/v1/me/media.
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../../../test-utils/routeLoader.mjs";
import { MEDIA_MAX_BYTES } from "../../../../components/app/mediaUploadUtils.ts";

const mockState = setupRouteTestLoader();
const { POST } = await import("./route.ts");

const SITE_HOST = "gom-men-lam.nexusmart.localhost";
const ROOT_HOST = "nexusmart.localhost";
const VALID_USER_ID = "11111111-2222-4333-8444-555555555555";
const VALID_HASH = "b".repeat(64);

function makeUploadReq({
  host = SITE_HOST,
  origin = `http://${host}`,
  contentType = "image/png",
  contentLength,
  body = new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
  token = "buyer-jwt-token",
} = {}) {
  mockState.cookieJar.clear();
  if (token) {
    mockState.cookieJar.set("nm_at", token);
  }
  const headers = new Headers({ host });
  if (origin !== null) headers.set("origin", origin);
  if (contentType !== null) headers.set("content-type", contentType);
  if (contentLength !== undefined) headers.set("content-length", String(contentLength));
  mockState.headers = headers;

  const init = {
    method: "POST",
    headers,
    ...(body !== null ? { body } : {}),
  };
  if (body instanceof ReadableStream) {
    init.duplex = "half";
  }
  const req = new Request(`http://${host}/api/me/media`, init);
  return Object.assign(req, { nextUrl: new URL(`http://${host}/api/me/media`) });
}

function jsonRes(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...extraHeaders },
  });
}

function mockAuthenticatedUser(url, role = "buyer") {
  if (url.pathname === "/api/v1/users/me") {
    return jsonRes({
      user: {
        id: VALID_USER_ID,
        email: "buyer@example.com",
        full_name: "Nguyễn Minh Quân",
        role,
      },
    });
  }
  return null;
}

test("POST /api/me/media returns 401 when unauthenticated and never forwards upload to gateway", async () => {
  const origFetch = globalThis.fetch;
  let mediaCalls = 0;
  globalThis.fetch = async (rawUrl) => {
    const url = new URL(String(rawUrl));
    if (url.pathname === "/api/v1/me/media") mediaCalls += 1;
    return jsonRes({ error: { code: "UNAUTHENTICATED" } }, 401);
  };

  try {
    const res = await POST(makeUploadReq({ token: "" }));
    assert.equal(res.status, 401);
    assert.equal(mediaCalls, 0);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("POST /api/me/media blocks cross-origin CSRF with 403 before hitting gateway", async () => {
  const origFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return jsonRes({}, 200);
  };

  try {
    const res = await POST(makeUploadReq({ origin: "https://evil.example.com" }));
    assert.equal(res.status, 403);
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("POST /api/me/media rejects unsupported MIME types (SVG, GIF, HTML) with 415", async () => {
  const origFetch = globalThis.fetch;
  let mediaCalls = 0;
  globalThis.fetch = async (rawUrl) => {
    const url = new URL(String(rawUrl));
    const userRes = mockAuthenticatedUser(url);
    if (userRes) return userRes;
    if (url.pathname === "/api/v1/me/media") mediaCalls += 1;
    throw new Error(`Unexpected upstream call: ${url.pathname}`);
  };

  try {
    for (const badMime of ["image/svg+xml", "image/gif", "text/html", ""]) {
      const res = await POST(makeUploadReq({ contentType: badMime }));
      assert.equal(res.status, 415, `expected 415 for ${badMime}`);
      const data = await res.json();
      assert.equal(data.error.code, "UNSUPPORTED_MEDIA_TYPE");
      assert.match(data.error.message, /JPEG, PNG hoặc WebP/);
    }
    assert.equal(mediaCalls, 0);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("POST /api/me/media enforces 5 MiB cap via both Content-Length header and chunked stream (413)", async () => {
  const origFetch = globalThis.fetch;
  let mediaCalls = 0;
  globalThis.fetch = async (rawUrl, init) => {
    const url = new URL(String(rawUrl));
    const userRes = mockAuthenticatedUser(url);
    if (userRes) return userRes;
    if (url.pathname === "/api/v1/me/media") {
      mediaCalls += 1;
      // Consume the bounded stream like real fetch does until it aborts on overflow
      const reader = init.body.getReader();
      while (true) {
        const { done } = await reader.read();
        if (done) break;
      }
      return jsonRes({ media: { url: "/media/users/should-not-reach.png" } }, 201);
    }
    throw new Error(`Unexpected upstream call: ${url.pathname}`);
  };

  try {
    // 1. Oversized Content-Length rejected before gateway upload
    const headerOver = await POST(makeUploadReq({ contentLength: MEDIA_MAX_BYTES + 1 }));
    assert.equal(headerOver.status, 413);
    const headerErr = await headerOver.json();
    assert.equal(headerErr.error.code, "PAYLOAD_TOO_LARGE");
    assert.match(headerErr.error.message, /5 MB/);
    assert.equal(mediaCalls, 0);

    // 2. Chunked stream without Content-Length exceeding 5 MiB aborts with 413
    const overStream = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(MEDIA_MAX_BYTES));
        controller.enqueue(new Uint8Array(1));
        controller.close();
      },
    });
    const streamOver = await POST(makeUploadReq({ body: overStream }));
    assert.equal(streamOver.status, 413);
    const streamErr = await streamOver.json();
    assert.equal(streamErr.error.code, "PAYLOAD_TOO_LARGE");
    assert.match(streamErr.error.message, /5 MB/);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("POST /api/me/media forwards 201 for any authenticated buyer on site/root host, and forwards 429/503 with Retry-After", async () => {
  const origFetch = globalThis.fetch;
  let mode = "ok";
  let lastAuthHeader = "";
  let lastContentType = "";

  globalThis.fetch = async (rawUrl, init) => {
    const url = new URL(String(rawUrl));
    const userRes = mockAuthenticatedUser(url, "buyer");
    if (userRes) return userRes;
    if (url.pathname === "/api/v1/me/media") {
      lastAuthHeader = init?.headers?.Authorization ?? "";
      lastContentType = init?.headers?.["Content-Type"] ?? "";
      if (init?.body && typeof init.body.getReader === "function") {
        const reader = init.body.getReader();
        while (true) {
          const { done } = await reader.read();
          if (done) break;
        }
      }
      if (mode === "ok") {
        return jsonRes(
          {
            media: {
              url: `/media/users/${VALID_USER_ID}/${VALID_HASH}.webp`,
              width: 800,
              height: 600,
              bytes: 12345,
              content_type: "image/webp",
            },
          },
          201
        );
      }
      if (mode === "429") {
        return jsonRes({ error: { code: "RATE_LIMITED", message: "too fast" } }, 429, {
          "Retry-After": "42",
        });
      }
      if (mode === "503") {
        return jsonRes({ error: { code: "UNAVAILABLE", message: "redis down" } }, 503, {
          "Retry-After": "10",
        });
      }
      throw new TypeError("fetch failed");
    }
    throw new Error(`Unexpected upstream call: ${url.pathname}`);
  };

  try {
    // 201 on tenant site host
    mode = "ok";
    const okRes = await POST(
      makeUploadReq({ host: SITE_HOST, contentType: "image/webp; charset=binary" })
    );
    assert.equal(okRes.status, 201);
    assert.equal(okRes.headers.get("cache-control"), "no-store");
    assert.equal(lastAuthHeader, "Bearer buyer-jwt-token");
    assert.equal(lastContentType, "image/webp");
    const okData = await okRes.json();
    assert.equal(okData.media.url, `/media/users/${VALID_USER_ID}/${VALID_HASH}.webp`);
    assert.equal(okData.media.bytes, 12345);
    assert.equal(okData.media.content_type, "image/webp");

    // 201 also works on root host for any authenticated user
    const rootOk = await POST(makeUploadReq({ host: ROOT_HOST, contentType: "image/jpeg" }));
    assert.equal(rootOk.status, 201);

    // 429 preserves Retry-After and maps Vietnamese message
    mode = "429";
    const rlRes = await POST(makeUploadReq());
    assert.equal(rlRes.status, 429);
    assert.equal(rlRes.headers.get("retry-after"), "42");
    const rlData = await rlRes.json();
    assert.equal(rlData.error.code, "RATE_LIMITED");
    assert.match(rlData.error.message, /quá nhanh/);

    // 503 preserves Retry-After and maps Vietnamese message
    mode = "503";
    const unavailRes = await POST(makeUploadReq());
    assert.equal(unavailRes.status, 503);
    assert.equal(unavailRes.headers.get("retry-after"), "10");
    const unavailData = await unavailRes.json();
    assert.equal(unavailData.error.code, "UNAVAILABLE");
    assert.match(unavailData.error.message, /thử lại sau/);

    // Network failure -> safe 503
    mode = "throw";
    const netRes = await POST(makeUploadReq());
    assert.equal(netRes.status, 503);
    const netData = await netRes.json();
    assert.equal(netData.error.code, "UNAVAILABLE");
  } finally {
    globalThis.fetch = origFetch;
  }
});
