import assert from "node:assert/strict";
import test from "node:test";
import { setupRouteTestLoader } from "../../../../test-utils/routeLoader.mjs";

const loaderState = setupRouteTestLoader();

test("SHIP01 PUT /api/auth/addresses/[id] forwards legacy_*_code fields and returns them on address", async (t) => {
  const { PUT } = await import("./[id]/route.ts");
  const { ACCESS_COOKIE } = await import("@/lib/server/config");

  const origFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  loaderState.cookieJar.clear();
  loaderState.cookieJar.set(ACCESS_COOKIE, "buyer-jwt");
  const headers = {
    host: "bach-dang.nexusmart.localhost:3300",
    origin: "http://bach-dang.nexusmart.localhost:3300",
    "content-type": "application/json",
  };
  loaderState.headers = new Headers(headers);

  let sentGatewayBody = null;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.endsWith("/api/v1/users/me/addresses/addr-1") && init.method === "PUT") {
      sentGatewayBody = JSON.parse(String(init.body));
      return new Response(
        JSON.stringify({
          address: {
            id: "addr-1",
            recipient_name: sentGatewayBody.recipient_name,
            recipient_phone: sentGatewayBody.recipient_phone,
            province_code: sentGatewayBody.province_code,
            province_name: sentGatewayBody.province_name,
            ward_code: sentGatewayBody.ward_code,
            ward_name: sentGatewayBody.ward_name,
            street_address: sentGatewayBody.street_address,
            legacy_province_code: sentGatewayBody.legacy_province_code,
            legacy_district_code: sentGatewayBody.legacy_district_code,
            legacy_ward_code: sentGatewayBody.legacy_ward_code,
            is_default: sentGatewayBody.is_default,
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    throw new Error(`unexpected fetch: ${u}`);
  };

  const req = new Request("http://bach-dang.nexusmart.localhost:3300/api/auth/addresses/addr-1", {
    method: "PUT",
    headers,
    body: JSON.stringify({
      recipientName: "Nguyễn Văn A",
      recipientPhone: "0901234567",
      provinceCode: "79",
      provinceName: "TP. Hồ Chí Minh",
      wardCode: "26734",
      wardName: "Phường Sài Gòn",
      streetAddress: "12 Lê Lợi",
      isDefault: true,
      legacy_province_code: "79",
      legacy_district_code: "760",
      legacy_ward_code: "26734",
    }),
  });
  const res = await PUT(req, { params: Promise.resolve({ id: "addr-1" }) });
  assert.equal(res.status, 200);
  assert.equal(sentGatewayBody.legacy_province_code, "79");
  assert.equal(sentGatewayBody.legacy_district_code, "760");
  assert.equal(sentGatewayBody.legacy_ward_code, "26734");

  const body = await res.json();
  assert.equal(body.address.legacyProvinceCode, "79");
  assert.equal(body.address.legacyDistrictCode, "760");
  assert.equal(body.address.legacyWardCode, "26734");
});
