import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { ROOT_HOST, siteHost } from "./lib/config.mjs";
import { Browser, expectStatus, getBffError, normalizeStatus, uid } from "./lib/http.mjs";
import { resetRateLimitKeys } from "./lib/redis.mjs";
import { SEEDED, demoCredentials, loginOn, registerBuyer } from "./lib/fixtures.mjs";

const SUGGEST_PATH = "/api/shops/suggest-site-templates";

describe("26. AI website suggestions for a new shop", () => {
  const input = {
    shop_name: `Gốm Bát Tràng ${uid()}`,
    description: "Gốm sứ thủ công: ấm chén, bình hoa, bát đĩa men lam.",
    style: "Mộc mạc, ấm áp",
    seen_template_ids: [],
  };
  const buyerRoot = new Browser("suggest-buyer").at(ROOT_HOST);
  const adminRoot = new Browser("suggest-admin").at(ROOT_HOST);
  let buyer;

  before(async () => {
    await resetRateLimitKeys();
    buyer = await registerBuyer(buyerRoot, "suggest");
    await loginOn(adminRoot, demoCredentials.admin.email, demoCredentials.admin.password, "suggest-admin");
  });

  after(async () => {
    await Promise.allSettled([buyerRoot, adminRoot].map((client) => client.post("/api/auth/logout", {})));
    await resetRateLimitKeys();
  });

  it("refuses a request without a session", async () => {
    const anon = new Browser("suggest-anon").at(ROOT_HOST);
    expectStatus(await anon.post(SUGGEST_PATH, input), 401, `anonymous POST ${SUGGEST_PATH}`);
  });

  it("refuses a request from another origin", async () => {
    const res = await buyerRoot.post(SUGGEST_PATH, input, { origin: "https://evil.example" });
    expectStatus(res, 403, `cross-origin POST ${SUGGEST_PATH}`);
    assert.equal(getBffError(res).code, "BAD_ORIGIN");
  });

  it("is 404 on a storefront host, like the other /api/shops routes", async () => {
    const site = new Browser("suggest-site").at(siteHost(SEEDED.bachDang.sub));
    for (const path of [SUGGEST_PATH, "/api/shops/register"]) {
      expectStatus(await site.post(path, input), 404, `storefront POST ${path}`);
    }
  });

  it("puts the shop name in every design, and the design sent with the registration is the draft that the seller gets", async () => {
    const { suggestions } = expectStatus(await buyerRoot.post(SUGGEST_PATH, input), 200, `POST ${SUGGEST_PATH}`);
    assert.ok(
      suggestions.length >= 1 && suggestions.length <= 3,
      `expected 1 to 3 suggestions, got ${suggestions.length}`
    );
    for (const s of suggestions) {
      assert.equal(s.config.template_id, s.template_id, "the design must be made from the suggested template");
      assert.equal(s.config.theme.brand_name, input.shop_name, `design ${s.template_id} must carry the shop name`);
    }

    const { provinces } = expectStatus(await buyerRoot.get("/api/shops/locations"), 200, "GET provinces");
    const { wards } = expectStatus(
      await buyerRoot.get(`/api/shops/locations?province_code=${encodeURIComponent(provinces[0].code)}`),
      200,
      "GET wards"
    );
    const { address } = expectStatus(
      await buyerRoot.post("/api/auth/addresses", {
        recipientName: buyer.creds.fullName,
        recipientPhone: buyer.creds.phone,
        provinceCode: provinces[0].code,
        provinceName: provinces[0].name,
        wardCode: wards[0].code,
        wardName: wards[0].name,
        streetAddress: "26 Đường Gợi Ý",
        isDefault: true,
      }),
      [200, 201],
      "POST pickup address"
    );
    const design = suggestions[0].config;
    const register = (site_config) =>
      buyerRoot.post("/api/shops/register", {
        name: input.shop_name,
        description: input.description,
        pickup_address_id: address.id,
        contact_phone: buyer.creds.phone,
        business_license_doc: "https://example.com/gpkd-goi-y.pdf",
        site_config,
      });

    // Only the user service knows the templates. A shop left behind here turns the next call into a 409.
    const refused = await register({ ...design, template_id: "khong-ton-tai" });
    expectStatus(refused, 400, "POST /api/shops/register with an unknown template");
    assert.equal(getBffError(refused).code, "INVALID_SITE_CONFIG");

    const { shop } = expectStatus(await register(design), 201, "POST /api/shops/register with the first design");
    assert.equal(normalizeStatus(shop.status), "PENDING");

    expectStatus(
      await adminRoot.post(`/api/admin/shops/${encodeURIComponent(shop.id)}/review`, {
        decision: "APPROVE",
        reason: "E2E shop approval",
        expected_owner_name: buyer.creds.fullName,
      }),
      200,
      "admin approves the shop"
    );
    expectStatus(await buyerRoot.post("/api/auth/refresh", {}), 200, "refresh to get the seller role");
    const { site } = expectStatus(await buyerRoot.get("/api/seller/site"), 200, "GET /api/seller/site");
    assert.equal(site.status, "DRAFT");
    assert.deepEqual(site.draft_config, design);
  });
});
