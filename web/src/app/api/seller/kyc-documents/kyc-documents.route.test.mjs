// Route handler behavioral tests for GET /api/seller/kyc-documents/[ownerId]/[filename] (F-03).
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/seller/kyc-documents/kyc-documents.route.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader();
const { GET } = await import("./[ownerId]/[filename]/route.ts");

const HOST = "nexusmart.localhost";
const OWNER_ID = "11111111-2222-4333-8444-555555555555";
const OTHER_USER_ID = "99999999-8888-4777-8666-555555555555";
const PDF_FILE = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.pdf";
const PNG_FILE = "cccccccc-dddd-4eee-8fff-111111111111.png";

function makeFakeJwt({ sub = OWNER_ID, role = "buyer" } = {}) {
  const h = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const p = Buffer.from(
    JSON.stringify({ sub, role, exp: Math.floor(Date.now() / 1000) + 3600 })
  ).toString("base64url");
  return `${h}.${p}.sig`;
}

function makeReq(pathAndQuery, { sub = OWNER_ID, role = "buyer" } = {}) {
  mockState.cookieJar.clear();
  mockState.cookieJar.set("nm_at", makeFakeJwt({ sub, role }));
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

test("F-03 seller KYC BFF: PDF always returns Content-Disposition: attachment (never inline), while PNG stays inline unless download=1", async () => {
  const origFetch = globalThis.fetch;
  const upstreamUrls = [];

  try {
    globalThis.fetch = async (input) => {
      const url = new URL(
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      );
      if (url.pathname === "/api/v1/users/me") {
        return jsonRes({
          user: { id: OWNER_ID, role: "buyer", email: "owner@nexusmart.vn", full_name: "Owner" },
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
      return new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), {
        status: 200,
        headers: { "Content-Type": "image/png" },
      });
    };

    // 1. PDF without ?download=1 MUST force attachment (F-03)
    const pdfRes = await GET(makeReq(`/api/seller/kyc-documents/${OWNER_ID}/${PDF_FILE}`), {
      params: Promise.resolve({ ownerId: OWNER_ID, filename: PDF_FILE }),
    });
    assert.equal(pdfRes.status, 200);
    assert.equal(pdfRes.headers.get("content-type"), "application/pdf");
    assert.equal(pdfRes.headers.get("content-disposition"), `attachment; filename="${PDF_FILE}"`);
    assert.equal(pdfRes.headers.get("cache-control"), "private, no-store");
    assert.equal(pdfRes.headers.get("x-content-type-options"), "nosniff");
    assert.ok(
      upstreamUrls[0].includes("download=1"),
      `expected PDF upstream fetch to request download=1, got ${upstreamUrls[0]}`
    );

    // 2. PNG without ?download=1 stays inline
    const pngInlineRes = await GET(makeReq(`/api/seller/kyc-documents/${OWNER_ID}/${PNG_FILE}`), {
      params: Promise.resolve({ ownerId: OWNER_ID, filename: PNG_FILE }),
    });
    assert.equal(pngInlineRes.status, 200);
    assert.equal(pngInlineRes.headers.get("content-type"), "image/png");
    assert.equal(pngInlineRes.headers.get("content-disposition"), `inline; filename="${PNG_FILE}"`);

    // 3. PNG with ?download=1 returns attachment
    const pngDlRes = await GET(
      makeReq(`/api/seller/kyc-documents/${OWNER_ID}/${PNG_FILE}?download=1`),
      { params: Promise.resolve({ ownerId: OWNER_ID, filename: PNG_FILE }) }
    );
    assert.equal(pngDlRes.status, 200);
    assert.equal(pngDlRes.headers.get("content-disposition"), `attachment; filename="${PNG_FILE}"`);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("F-03 seller KYC BFF: blocks non-owner user with 403 before calling gateway", async () => {
  const origFetch = globalThis.fetch;
  let kycGatewayCalls = 0;

  try {
    globalThis.fetch = async (input) => {
      const url = new URL(
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      );
      if (url.pathname === "/api/v1/users/me") {
        return jsonRes({
          user: {
            id: OTHER_USER_ID,
            role: "seller",
            email: "other@nexusmart.vn",
            full_name: "Other",
          },
        });
      }
      kycGatewayCalls += 1;
      return new Response("unexpected", { status: 500 });
    };

    const res = await GET(
      makeReq(`/api/seller/kyc-documents/${OWNER_ID}/${PDF_FILE}`, {
        sub: OTHER_USER_ID,
        role: "seller",
      }),
      { params: Promise.resolve({ ownerId: OWNER_ID, filename: PDF_FILE }) }
    );
    assert.equal(res.status, 403);
    assert.equal(kycGatewayCalls, 0);
  } finally {
    globalThis.fetch = origFetch;
  }
});
