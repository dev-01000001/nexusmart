// Route tests for POST /api/shipping/addresses/map-legacy (UC-SHIP01):
// preserves ambiguous, match_level, and 12-field candidates[] and stays backward-compatible when omitted.
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader();
const { POST } = await import("./map-legacy/route.ts");

const SITE_HOST = "gom-men-lam.nexusmart.localhost";

function makePostReq(body, { host = SITE_HOST } = {}) {
  mockState.cookieJar.clear();
  const headers = new Headers({
    host,
    origin: `http://${host}`,
    "content-type": "application/json",
  });
  mockState.headers = headers;
  const req = new Request(`http://${host}/api/shipping/addresses/map-legacy`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  return Object.assign(req, {
    nextUrl: new URL(`http://${host}/api/shipping/addresses/map-legacy`),
  });
}

function jsonRes(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("UC-SHIP01: POST /api/shipping/addresses/map-legacy passes through ambiguous, match_level, and candidates[]", async () => {
  const origFetch = globalThis.fetch;

  globalThis.fetch = async (rawUrl) => {
    const url = new URL(String(rawUrl));
    if (url.pathname === "/api/v1/sites/by-host") {
      return jsonRes({
        site: {
          id: "site-a",
          shop_id: "shop-a",
          status: "PUBLISHED",
          subdomain: "gom-men-lam",
          custom_domain: "",
        },
        shop: { id: "shop-a", name: "Gốm Men Lam", status: "ACTIVE" },
        config: { version: 2, theme: { brand_name: "Gốm Men Lam" }, sections: [] },
      });
    }
    if (url.pathname === "/api/v1/shipping/addresses/map-legacy") {
      return jsonRes({
        found: false,
        province_code: "01",
        province_name: "Thành phố Hà Nội",
        ward_code: "",
        ward_name: "",
        legacy_province_code: "01",
        legacy_district_code: "019",
        legacy_ward_code: "00634",
        ambiguous: true,
        match_level: "ward",
        candidates: [
          {
            province_code: "01",
            province_name: "Thành phố Hà Nội",
            ward_code: "00622",
            ward_name: "Phường Từ Liêm",
            legacy_province: "Thành phố Hà Nội",
            legacy_district: "Quận Nam Từ Liêm",
            legacy_ward: "Phường Đại Mỗ",
            legacy_province_code: "01",
            legacy_district_code: "019",
            legacy_ward_code: "00634",
            merge_scope: "PARTIAL",
            is_default: false,
          },
          {
            province_code: "01",
            province_name: "Thành phố Hà Nội",
            ward_code: "00634",
            ward_name: "Phường Đại Mỗ",
            legacy_province: "Thành phố Hà Nội",
            legacy_district: "Quận Nam Từ Liêm",
            legacy_ward: "Phường Đại Mỗ",
            legacy_province_code: "01",
            legacy_district_code: "019",
            legacy_ward_code: "00634",
            merge_scope: "PARTIAL",
            is_default: false,
          },
        ],
      });
    }
    throw new Error(`Unexpected upstream call: ${url.pathname}`);
  };

  try {
    const res = await POST(
      makePostReq({
        legacy_province: "Thành phố Hà Nội",
        legacy_district: "Quận Nam Từ Liêm",
        legacy_ward: "Phường Đại Mỗ",
      })
    );
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.found, false);
    assert.equal(data.ambiguous, true);
    assert.equal(data.match_level, "ward");
    assert.equal(data.candidates.length, 2);
    assert.equal(data.candidates[0].legacy_district, "Quận Nam Từ Liêm");
    assert.equal(data.candidates[0].merge_scope, "PARTIAL");
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("UC-SHIP01: POST /api/shipping/addresses/map-legacy remains backward-compatible when gateway omits new fields", async () => {
  const origFetch = globalThis.fetch;

  globalThis.fetch = async (rawUrl) => {
    const url = new URL(String(rawUrl));
    if (url.pathname === "/api/v1/sites/by-host") {
      return jsonRes({
        site: {
          id: "site-a",
          shop_id: "shop-a",
          status: "PUBLISHED",
          subdomain: "gom-men-lam",
          custom_domain: "",
        },
        shop: { id: "shop-a", name: "Gốm Men Lam", status: "ACTIVE" },
        config: { version: 2, theme: { brand_name: "Gốm Men Lam" }, sections: [] },
      });
    }
    if (url.pathname === "/api/v1/shipping/addresses/map-legacy") {
      return jsonRes({
        found: true,
        province_code: "79",
        province_name: "Thành phố Hồ Chí Minh",
        ward_code: "26800",
        ward_name: "Phường Linh Xuân",
      });
    }
    throw new Error(`Unexpected upstream call: ${url.pathname}`);
  };

  try {
    const res = await POST(
      makePostReq({
        legacy_province: "TP. Hồ Chí Minh",
        legacy_ward: "Phường Linh Trung",
      })
    );
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.found, true);
    assert.equal(data.ambiguous, false);
    assert.equal(data.match_level, "");
    assert.deepEqual(data.candidates, []);
  } finally {
    globalThis.fetch = origFetch;
  }
});
