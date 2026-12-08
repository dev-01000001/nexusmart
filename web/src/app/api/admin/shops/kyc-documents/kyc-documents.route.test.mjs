// Route handler behavioral tests for GET /api/admin/shops/kyc-documents/[ownerId]/[filename] (F-03).
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/admin/shops/kyc-documents/kyc-documents.route.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../../../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader();
const { GET } = await import("./[ownerId]/[filename]/route.ts");

const HOST = "nexusmart.localhost";
const OWNER_ID = "11111111-2222-4333-8444-555555555555";
const PDF_FILE = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.pdf";
const JPG_FILE = "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff.jpg";

function makeFakeJwt({ sub = "admin-1", role = "moderator" } = {}) {
  const h = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const p = Buffer.from(
    JSON.stringify({ sub, role, exp: Math.floor(Date.now() / 1000) + 3600 })
  ).toString("base64url");
  return `${h}.${p}.sig`;
}

function makeReq(pathAndQuery, { role = "moderator", authed = true } = {}) {
  mockState.cookieJar.clear();
  if (authed) {
    mockState.cookieJar.set("nm_at", makeFakeJwt({ role }));
  }
  const reqHeaders = new Headers({ host: HOST });
  mockState.headers = reqHeaders;
  const rawUrl = `http://${HOST}${pathAndQuery}`;
  const req = new Request(rawUrl, { method: "GET", headers: reqHeaders });
  Object.defineProperty(req, "nextUrl", { value: new URL(rawUrl) });
  return req;
}

function jsonRes(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("F-03 admin KYC BFF: PDF always returns Content-Disposition: attachment (never inline), while JPG stays inline unless download=1", async () => {
  const origFetch = globalThis.fetch;
  const upstreamUrls = [];

  try {
    globalThis.fetch = async (input) => {
      const url = new URL(
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      );
      if (url.pathname === "/api/v1/users/me") {
        return jsonRes({
          user: { id: "admin-1", role: "moderator", email: "mod@nexusmart.vn", full_name: "Mod" },
        });
      }
      upstreamUrls.push(url.toString());
      if (url.pathname.endsWith(".pdf")) {
        return new Response("%PDF-1.7\n%%EOF", {
          status: 200,
          headers: {
            "Content-Type": "application/pdf",
            "Content-Disposition": `inline; filename="${PDF_FILE}"`,
          },
        });
      }
      return new Response(new Uint8Array([0xff, 0xd8, 0xff]), {
        status: 200,
        headers: { "Content-Type": "image/jpeg" },
      });
    };

    // 1. PDF without ?download=1 MUST force attachment (F-03)
    const pdfRes = await GET(makeReq(`/api/admin/shops/kyc-documents/${OWNER_ID}/${PDF_FILE}`), {
      params: Promise.resolve({ ownerId: OWNER_ID, filename: PDF_FILE }),
    });
    assert.equal(pdfRes.status, 200);
    assert.equal(pdfRes.headers.get("content-type"), "application/pdf");
    assert.equal(pdfRes.headers.get("content-disposition"), `attachment; filename="${PDF_FILE}"`);
    assert.equal(pdfRes.headers.get("cache-control"), "private, no-store");
    assert.equal(pdfRes.headers.get("x-content-type-options"), "nosniff");
    assert.equal(
      pdfRes.headers.get("content-security-policy"),
      "default-src 'none'; frame-ancestors 'none'"
    );
    assert.ok(
      upstreamUrls[0].includes("download=1"),
      `expected PDF upstream fetch to request download=1, got ${upstreamUrls[0]}`
    );

    // 2. JPG without ?download=1 stays inline for thumbnail / image view
    const jpgInlineRes = await GET(
      makeReq(`/api/admin/shops/kyc-documents/${OWNER_ID}/${JPG_FILE}`),
      { params: Promise.resolve({ ownerId: OWNER_ID, filename: JPG_FILE }) }
    );
    assert.equal(jpgInlineRes.status, 200);
    assert.equal(jpgInlineRes.headers.get("content-type"), "image/jpeg");
    assert.equal(jpgInlineRes.headers.get("content-disposition"), `inline; filename="${JPG_FILE}"`);

    // 3. JPG with ?download=1 returns attachment
    const jpgDlRes = await GET(
      makeReq(`/api/admin/shops/kyc-documents/${OWNER_ID}/${JPG_FILE}?download=1`),
      { params: Promise.resolve({ ownerId: OWNER_ID, filename: JPG_FILE }) }
    );
    assert.equal(jpgDlRes.status, 200);
    assert.equal(jpgDlRes.headers.get("content-disposition"), `attachment; filename="${JPG_FILE}"`);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("F-03 admin KYC BFF: blocks staff without shops.review (403) and invalid params (404)", async () => {
  const origFetch = globalThis.fetch;
  let kycGatewayCalls = 0;

  try {
    globalThis.fetch = async (input) => {
      const url = new URL(
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      );
      if (url.pathname === "/api/v1/users/me") {
        return jsonRes({
          user: { id: "cskh-1", role: "cskh", email: "cskh@nexusmart.vn", full_name: "CSKH" },
        });
      }
      kycGatewayCalls += 1;
      return new Response("unexpected", { status: 500 });
    };

    const forbidden = await GET(
      makeReq(`/api/admin/shops/kyc-documents/${OWNER_ID}/${PDF_FILE}`, { role: "cskh" }),
      { params: Promise.resolve({ ownerId: OWNER_ID, filename: PDF_FILE }) }
    );
    assert.equal(forbidden.status, 403);
    assert.equal(kycGatewayCalls, 0);

    // Switch to reviewer role and pass invalid traversal filename -> 404 without calling gateway
    globalThis.fetch = async (input) => {
      const url = new URL(
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      );
      if (url.pathname === "/api/v1/users/me") {
        return jsonRes({
          user: { id: "admin-1", role: "admin", email: "admin@nexusmart.vn", full_name: "Admin" },
        });
      }
      kycGatewayCalls += 1;
      return new Response("unexpected", { status: 500 });
    };
    const notFound = await GET(
      makeReq(`/api/admin/shops/kyc-documents/${OWNER_ID}/bad.svg`, { role: "admin" }),
      { params: Promise.resolve({ ownerId: OWNER_ID, filename: "bad.svg" }) }
    );
    assert.equal(notFound.status, 404);
    assert.equal(kycGatewayCalls, 0);
  } finally {
    globalThis.fetch = origFetch;
  }
});
