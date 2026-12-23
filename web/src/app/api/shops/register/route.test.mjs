// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/shops/register/route.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader();
const { POST } = await import("./route.ts");
const { ACCESS_COOKIE } = await import("@/lib/server/config");
const { PLATFORM_TEMPLATES } = await import("@/features/site/templateCatalog");
const { validateSiteTemplateJson } = await import("@/features/site/templateValidator");

const HOST = "nexusmart.localhost";
const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const shop = {
  name: "Gốm Nhà Mây",
  pickup_address_id: "addr-1",
  contact_phone: "0901234567",
  business_license_doc: "GPKD-010203",
};
const design = PLATFORM_TEMPLATES[0].config;
const REFUSED = "Không thể dùng mẫu website đã chọn. Vui lòng đổi mẫu hoặc bỏ chọn rồi gửi lại.";

/** Registers as a buyer; the gateway answers with `answer`. */
async function register(body, answer = { status: 201, json: { shop: { id: "shop-1" } } }) {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  mockState.cookieJar.clear();
  mockState.cookieJar.set(
    ACCESS_COOKIE,
    `${encode({ alg: "EdDSA" })}.${encode({ sub: "u1", role: "buyer", exp })}.sig`
  );
  mockState.headers = new Headers({
    host: HOST,
    origin: `http://${HOST}`,
    "content-type": "application/json",
  });
  const realFetch = globalThis.fetch;
  const sent = [];
  globalThis.fetch = async (url, init) => {
    const { pathname } = new URL(url);
    if (pathname === "/api/v1/users/me") {
      return Response.json({ user: { id: "u1", role: "buyer" } });
    }
    if (pathname === "/api/v1/shops/me") return Response.json({ shop: null });
    assert.equal(pathname, "/api/v1/shops/register");
    sent.push(JSON.parse(init.body));
    return Response.json(answer.json, { status: answer.status });
  };
  try {
    const res = await POST(
      new Request(`http://${HOST}/api/shops/register`, {
        method: "POST",
        headers: mockState.headers,
        body: JSON.stringify(body),
      })
    );
    return { status: res.status, body: await res.json(), sent };
  } finally {
    globalThis.fetch = realFetch;
  }
}

test("a chosen design is sent in its normal form, and no design means no key", async () => {
  const chosen = await register({ ...shop, site_config: design, shop_id: "shop-9" });
  assert.equal(chosen.status, 201);
  assert.deepEqual(chosen.sent[0].site_config, validateSiteTemplateJson(design).config);
  assert.notDeepEqual(chosen.sent[0].site_config, design);
  assert.equal("shop_id" in chosen.sent[0], false);

  for (const none of [{}, { site_config: null }]) {
    const res = await register({ ...shop, ...none });
    assert.equal(res.status, 201);
    assert.equal("site_config" in res.sent[0], false);
  }
});

test("a design that cannot be saved is refused before the shop is created", async () => {
  const badColour = { ...design, theme: { ...design.theme, accent_color: "url(x)" } };
  for (const site_config of [badColour, {}, [], "", 0, false]) {
    const res = await register({ ...shop, site_config });
    assert.equal(res.status, 400, JSON.stringify(site_config).slice(0, 40));
    assert.deepEqual(res.body.error, { code: "INVALID_SITE_CONFIG", message: REFUSED });
    assert.deepEqual(res.sent, []);
  }
});

test("the service's refusals keep their meaning", async () => {
  const refuse = (status, code, message) =>
    register({ ...shop, site_config: design }, { status, json: { error: { code, message } } });

  const inactive = await refuse(
    400,
    "INVALID_ARGUMENT",
    "INVALID_SITE_CONFIG: template_id is not an active platform template"
  );
  assert.equal(inactive.status, 400);
  assert.deepEqual(inactive.body.error, { code: "INVALID_SITE_CONFIG", message: REFUSED });

  const taken = await refuse(409, "ALREADY_EXISTS", "user already owns a shop");
  assert.equal(taken.status, 409);
  assert.match(taken.body.error.message, /đã đăng ký cửa hàng/);
});
