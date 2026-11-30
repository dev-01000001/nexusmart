import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { ROOT_HOST, siteHost } from "./lib/config.mjs";
import { Browser, expectStatus, gw, hasObjectKeyDeep, pollUntil, uid } from "./lib/http.mjs";
import { resetRateLimitKeys } from "./lib/redis.mjs";
import {
  SEEDED,
  assertNoInternalErrorLeak,
  checkout,
  createApprovedProduct,
  createEphemeralSeller,
  createShippingAddress,
  demoCredentials,
  extractCanonicalHref,
  extractMetaContent,
  fillCart,
  loginOn,
  quoteShipping,
  registerBuyer,
  verifyBuyerPhone,
} from "./lib/fixtures.mjs";

const SEEDED_SITE_HOST = siteHost(SEEDED.bachDang.sub);

function extractMetaProperty(html, prop) {
  const metas = html.match(/<meta\b[^>]*>/gi) ?? [];
  for (const tag of metas) {
    const propMatch = tag.match(/\bproperty=["']([^"']+)["']/i);
    if (propMatch && propMatch[1].toLowerCase() === prop.toLowerCase()) {
      const contentMatch = tag.match(/\bcontent=["']([^"']*)["']/i);
      if (contentMatch) return contentMatch[1];
    }
  }
  return null;
}

describe("23. Wave 2 (Customers CRM, Collections, Site Pages, Navigation, SEO & Tenant Isolation)", () => {
  before(async () => {
    await resetRateLimitKeys();
  });

  after(async () => {
    await resetRateLimitKeys();
  });

  it("1. Root host rejects /api/collections* and /api/site-pages* with 404; seller BFF routes require seller auth", async () => {
    const anonRoot = new Browser("w2-root-anon").at(ROOT_HOST);

    for (const path of [
      "/api/collections",
      "/api/collections/gom-tuyen-chon",
      "/api/site-pages",
      "/api/site-pages/about",
      "/api/site-pages/huong-dan-bao-quan",
    ]) {
      const res = await anonRoot.get(path, { headers: { accept: "*/*" } });
      assert.equal(res.status, 404, `root ${path} must return 404, got ${res.status}`);
    }

    for (const path of [
      "/api/seller/customers",
      "/api/seller/collections",
      "/api/seller/site/pages",
    ]) {
      const res = await anonRoot.get(path);
      assert.equal(res.status, 401, `anon root ${path} must return 401, got ${res.status}`);
    }
  });

  it("2. Site host serves /collections/[slug], /pages/[slug], /about, /policies, /sitemap.xml, SEO/nav & tenant BFF; seller customers CRM works with cross-shop isolation", async () => {
    const runTag = uid().toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 10);
    const subTest = `e2e-w2-${runTag}`;
    const testHost = siteHost(subTest);

    const sellerA = await createEphemeralSeller("w2-web", ROOT_HOST);
    const admin = new Browser("w2-admin-root").at(ROOT_HOST);
    await loginOn(admin, demoCredentials.admin.email, demoCredentials.admin.password, "w2-admin");
    const sellerOther = new Browser("w2-seller-other").at(ROOT_HOST);
    await loginOn(
      sellerOther,
      demoCredentials.sellerHanoi.email,
      demoCredentials.sellerHanoi.password,
      "w2-seller-other"
    );

    const siteVisitor = new Browser("w2-site-visitor").at(testHost);
    const foreignVisitor = new Browser("w2-foreign-site").at(SEEDED_SITE_HOST);
    const buyerBrowser = new Browser("w2-buyer-session");
    const buyerOnSite = buyerBrowser.at(testHost);
    const buyerOnRoot = buyerBrowser.at(ROOT_HOST);

    let createdSiteId = "";
    try {
      // 1. Create an approved product for sellerA.
      const { product: prodA, sku: skuA } = await createApprovedProduct(sellerA.client, admin, {
        name: `Ấm chén W2 ${runTag}`,
        priceVnd: 240_000,
        stock: 20,
        weightGrams: 400,
      });

      // 2. Fetch a real v2 template config, attach custom navigation & SEO, save draft & publish.
      const tplRes = await gw("GET", "/api/v1/site-templates");
      assert.equal(tplRes.status, 200, `GET /api/v1/site-templates: ${tplRes.text}`);
      const baseCfg = structuredClone(tplRes.data?.templates?.[0]?.config);
      assert.ok(baseCfg && baseCfg.schema_version === 2, "expected v2 site template config");

      const manualSlug = `gom-tuyen-chon-${runTag}`;
      const smartSlug = `san-pham-san-hang-${runTag}`;
      const customPageSlug = `huong-dan-${runTag}`;
      const draftOnlySlug = `nhap-bi-mat-${runTag}`;

      const seoTitle = `Xưởng Gốm W2 ${runTag} — Chính Hãng`;
      const seoDesc = `Khám phá gốm sứ thủ công ${runTag} giao nhanh toàn quốc.`;
      baseCfg.theme.brand_name = `Gốm W2 ${runTag}`;
      baseCfg.navigation = {
        header: [
          { id: "nav-1", label: "Sản phẩm", kind: "builtin", target: "/products" },
          { id: "nav-2", label: "Bộ sưu tập W2", kind: "collection", target: manualSlug },
          { id: "nav-3", label: "Bảo quản W2", kind: "page", target: customPageSlug },
        ],
        footer_columns: [
          {
            id: "fcol-1",
            title: "Thông tin W2",
            links: [
              { id: "fl-1", label: "Giới thiệu", kind: "builtin", target: "/about" },
              { id: "fl-2", label: "Chính sách", kind: "builtin", target: "/policies" },
            ],
          },
        ],
      };
      baseCfg.seo = {
        meta_title: seoTitle,
        meta_description: seoDesc,
        og_image_url: "/banners/vietnam-workshop.jpg",
      };

      const draftOut = expectStatus(
        await sellerA.client.put("/api/seller/site/draft", {
          subdomain: subTest,
          config: baseCfg,
        }),
        200,
        "PUT /api/seller/site/draft (W2 nav+seo)"
      );
      createdSiteId = draftOut.site.id;

      expectStatus(
        await sellerA.client.post("/api/seller/site/publish", { note: "Publish W2 web e2e" }),
        200,
        "POST /api/seller/site/publish (W2)"
      );

      // 3. Create MANUAL and SMART collections via seller BFF.
      expectStatus(
        await sellerA.client.post("/api/seller/collections", {
          title: `Gốm tuyển chọn ${runTag}`,
          slug: manualSlug,
          description: "Bộ sưu tập thủ công dành riêng cho kiểm thử Wave 2.",
          cover_image_url: "/banners/vietnam-workshop.jpg",
          type: "MANUAL",
          sort_order: "MANUAL",
          is_visible: true,
          manual_product_ids: [prodA.id],
        }),
        201,
        "POST /api/seller/collections (MANUAL)"
      );

      expectStatus(
        await sellerA.client.post("/api/seller/collections", {
          title: `Sản phẩm sẵn hàng ${runTag}`,
          slug: smartSlug,
          description: "Tự động lọc sản phẩm còn tồn kho.",
          type: "SMART",
          sort_order: "NEWEST",
          is_visible: true,
          smart_rules: {
            match: "ALL",
            category_ids: [],
            min_price_vnd: 0,
            max_price_vnd: 0,
            in_stock_only: true,
          },
        }),
        201,
        "POST /api/seller/collections (SMART)"
      );

      // 4. Create & publish custom page, about, policies; also leave one page in DRAFT.
      const customPageCreated = expectStatus(
        await sellerA.client.post("/api/seller/site/pages", {
          slug: customPageSlug,
          title: `Hướng dẫn bảo quản ${runTag}`,
          meta_title: `Bảo quản gốm ${runTag}`,
          meta_description: "Hướng dẫn vệ sinh và bảo quản sản phẩm bền đẹp.",
          og_image_url: "/banners/vietnam-workshop.jpg",
          blocks: [
            { id: "h1", type: "heading", props: { text: "Quy tắc rửa gốm", level: "h2" } },
            {
              id: "p1",
              type: "paragraph",
              props: { text: `Rửa bằng nước ấm và khăn mềm cho lô ${runTag}.` },
            },
            {
              id: "l1",
              type: "list",
              props: { style: "bullet", items: ["Tránh va đập mạnh", "Để ráo tự nhiên"] },
            },
            {
              id: "f1",
              type: "faq",
              props: {
                title: "Câu hỏi thường gặp",
                items: [
                  {
                    question: "Có dùng được máy rửa bát không?",
                    answer: "Khuyến nghị rửa tay để giữ lớp men sáng bóng.",
                  },
                ],
              },
            },
          ],
        }),
        201,
        "POST /api/seller/site/pages (custom)"
      );
      expectStatus(
        await sellerA.client.post(
          `/api/seller/site/pages/${encodeURIComponent(customPageCreated.page.id)}/publish`,
          {}
        ),
        200,
        "POST publish custom page"
      );

      const aboutCreated = expectStatus(
        await sellerA.client.post("/api/seller/site/pages", {
          slug: "about",
          title: `Câu chuyện xưởng ${runTag}`,
          meta_title: `Giới thiệu ${runTag}`,
          meta_description: "Hành trình gìn giữ nghề gốm thủ công.",
          blocks: [
            {
              id: "ab1",
              type: "paragraph",
              props: { text: `Nội dung tùy chỉnh trang giới thiệu ${runTag}.` },
            },
          ],
        }),
        201,
        "POST /api/seller/site/pages (about)"
      );
      expectStatus(
        await sellerA.client.post(
          `/api/seller/site/pages/${encodeURIComponent(aboutCreated.page.id)}/publish`,
          {}
        ),
        200,
        "POST publish about page"
      );

      const policiesCreated = expectStatus(
        await sellerA.client.post("/api/seller/site/pages", {
          slug: "policies",
          title: `Chính sách bán hàng ${runTag}`,
          blocks: [
            {
              id: "pol1",
              type: "paragraph",
              props: { text: `Đổi trả minh bạch trong 7 ngày của xưởng ${runTag}.` },
            },
          ],
        }),
        201,
        "POST /api/seller/site/pages (policies)"
      );
      expectStatus(
        await sellerA.client.post(
          `/api/seller/site/pages/${encodeURIComponent(policiesCreated.page.id)}/publish`,
          {}
        ),
        200,
        "POST publish policies page"
      );

      expectStatus(
        await sellerA.client.post("/api/seller/site/pages", {
          slug: draftOnlySlug,
          title: "Bản nháp chưa công khai",
          blocks: [{ id: "d1", type: "paragraph", props: { text: "Chỉ hiển thị với người bán." } }],
        }),
        201,
        "POST /api/seller/site/pages (draft-only)"
      );

      // 5. Verify tenant homepage SEO + custom navigation.
      const home = await pollUntil(
        `site ${testHost} renders published SEO and navigation`,
        async () => {
          const r = await siteVisitor.page("/");
          return [r.status === 200 && r.text.includes(seoTitle), `status=${r.status}`, r];
        },
        { timeoutMs: 8000, intervalMs: 300 }
      );
      assertNoInternalErrorLeak(home.text, "site / SSR");
      assert.equal(extractMetaContent(home.text, "description"), seoDesc);
      const ogImg = extractMetaProperty(home.text, "og:image") ?? "";
      assert.ok(
        ogImg.includes("/banners/vietnam-workshop.jpg"),
        `expected og:image to include /banners/vietnam-workshop.jpg, got "${ogImg}"`
      );
      assert.ok(home.text.includes("Bộ sưu tập W2"), "homepage must render custom header nav item");
      assert.ok(home.text.includes("Bảo quản W2"), "homepage must render custom page nav item");

      // 6. Verify /collections/[slug] SSR + canonical + public BFF APIs.
      const colManualPage = await siteVisitor.page(`/collections/${manualSlug}`);
      expectStatus(colManualPage, 200, `GET ${testHost}/collections/${manualSlug}`);
      assertNoInternalErrorLeak(colManualPage.text, "site /collections/[manual] SSR");
      assert.ok(colManualPage.text.includes(`Gốm tuyển chọn ${runTag}`));
      assert.ok(colManualPage.text.includes(prodA.name));
      const colCanonical = extractCanonicalHref(colManualPage.text) ?? "";
      assert.ok(
        colCanonical.endsWith(`/collections/${manualSlug}`),
        `expected canonical ending with /collections/${manualSlug}, got "${colCanonical}"`
      );

      const colSmartPage = await siteVisitor.page(`/collections/${smartSlug}`);
      expectStatus(colSmartPage, 200, `GET ${testHost}/collections/${smartSlug}`);
      assertNoInternalErrorLeak(colSmartPage.text, "site /collections/[smart] SSR");
      assert.ok(colSmartPage.text.includes(`Sản phẩm sẵn hàng ${runTag}`));
      assert.ok(colSmartPage.text.includes(prodA.name));

      const colApiList = expectStatus(
        await siteVisitor.get(`/api/collections?shop_id=${encodeURIComponent("00000000-0000-0000-0000-000000000000")}`),
        200,
        `GET ${testHost}/api/collections`
      );
      assert.ok(
        (colApiList.items ?? []).some((c) => c.slug === manualSlug) &&
          (colApiList.items ?? []).some((c) => c.slug === smartSlug),
        "tenant /api/collections must list both visible collections"
      );
      for (const c of colApiList.items ?? []) {
        assert.equal(c.shop_id, sellerA.shopId, "tenant /api/collections leaked foreign shop");
      }

      const colApiDetail = expectStatus(
        await siteVisitor.get(`/api/collections/${manualSlug}`),
        200,
        `GET ${testHost}/api/collections/${manualSlug}`
      );
      assert.equal(colApiDetail.collection?.slug, manualSlug);
      assert.ok(
        (colApiDetail.products ?? []).some((p) => p.id === prodA.id),
        "tenant /api/collections/[slug] must include product A"
      );
      assert.equal(hasObjectKeyDeep(colApiDetail, "commission_rate_bps"), false);
      assert.equal(hasObjectKeyDeep(colApiDetail, "flagged_keywords"), false);

      // 7. Verify /pages/[slug], /about, /policies, 308 redirects, DRAFT 404, and /api/site-pages.
      const customPageRes = await siteVisitor.page(`/pages/${customPageSlug}`);
      expectStatus(customPageRes, 200, `GET ${testHost}/pages/${customPageSlug}`);
      assertNoInternalErrorLeak(customPageRes.text, "site /pages/[slug] SSR");
      assert.ok(customPageRes.text.includes(`Hướng dẫn bảo quản ${runTag}`));
      assert.ok(customPageRes.text.includes(`Rửa bằng nước ấm và khăn mềm cho lô ${runTag}.`));
      assert.ok(customPageRes.text.includes("Có dùng được máy rửa bát không?"));

      const aboutPageRes = await siteVisitor.page("/about");
      expectStatus(aboutPageRes, 200, `GET ${testHost}/about`);
      assertNoInternalErrorLeak(aboutPageRes.text, "site /about SSR");
      assert.ok(aboutPageRes.text.includes(`Câu chuyện xưởng ${runTag}`));
      assert.ok(aboutPageRes.text.includes(`Nội dung tùy chỉnh trang giới thiệu ${runTag}.`));

      const policiesPageRes = await siteVisitor.page("/policies");
      expectStatus(policiesPageRes, 200, `GET ${testHost}/policies`);
      assertNoInternalErrorLeak(policiesPageRes.text, "site /policies SSR");
      assert.ok(policiesPageRes.text.includes(`Chính sách bán hàng ${runTag}`));
      assert.ok(policiesPageRes.text.includes(`Đổi trả minh bạch trong 7 ngày của xưởng ${runTag}.`));

      // /pages/about and /pages/policies permanentRedirect (308) to /about and /policies.
      const redirAbout = await siteVisitor.page("/pages/about");
      expectStatus(redirAbout, [301, 308], "GET /pages/about redirect");
      assert.ok(
        redirAbout.location.endsWith("/about"),
        `expected /pages/about redirect to /about, got ${redirAbout.location}`
      );
      const redirPolicies = await siteVisitor.page("/pages/policies");
      expectStatus(redirPolicies, [301, 308], "GET /pages/policies redirect");
      assert.ok(
        redirPolicies.location.endsWith("/policies"),
        `expected /pages/policies redirect to /policies, got ${redirPolicies.location}`
      );

      // Unpublished DRAFT page returns 404 on both SSR and BFF API.
      assert.equal((await siteVisitor.page(`/pages/${draftOnlySlug}`)).status, 404);
      assert.equal((await siteVisitor.get(`/api/site-pages/${draftOnlySlug}`)).status, 404);

      const sitePagesApi = expectStatus(
        await siteVisitor.get("/api/site-pages"),
        200,
        `GET ${testHost}/api/site-pages`
      );
      const pageSlugs = (sitePagesApi.pages ?? []).map((p) => p.slug);
      assert.ok(pageSlugs.includes("about") && pageSlugs.includes("policies") && pageSlugs.includes(customPageSlug));
      assert.equal(pageSlugs.includes(draftOnlySlug), false, "DRAFT page must not appear in /api/site-pages");

      const sitePageDetailApi = expectStatus(
        await siteVisitor.get(`/api/site-pages/${customPageSlug}`),
        200,
        `GET ${testHost}/api/site-pages/${customPageSlug}`
      );
      assert.equal(sitePageDetailApi.page?.slug, customPageSlug);
      assert.ok(Array.isArray(sitePageDetailApi.page?.blocks) && sitePageDetailApi.page.blocks.length === 4);

      // 8. Verify /sitemap.xml includes collections, custom pages, /about, /policies, and excludes DRAFT page.
      const sitemapRes = await siteVisitor.get("/sitemap.xml", {
        headers: { accept: "application/xml,text/xml,*/*" },
      });
      expectStatus(sitemapRes, 200, `GET ${testHost}/sitemap.xml`);
      assert.ok(sitemapRes.text.includes(`/collections/${manualSlug}`), "sitemap missing manual collection");
      assert.ok(sitemapRes.text.includes(`/collections/${smartSlug}`), "sitemap missing smart collection");
      assert.ok(sitemapRes.text.includes(`/pages/${customPageSlug}`), "sitemap missing published custom page");
      assert.ok(sitemapRes.text.includes("/about"), "sitemap missing /about");
      assert.ok(sitemapRes.text.includes("/policies"), "sitemap missing /policies");
      assert.equal(sitemapRes.text.includes(draftOnlySlug), false, "sitemap leaked DRAFT page");

      // 9. Cross-tenant isolation: seeded site B must NOT see sellerA's collection or page.
      assert.equal((await foreignVisitor.get(`/api/collections/${manualSlug}`)).status, 404);
      assert.equal((await foreignVisitor.get(`/api/site-pages/${customPageSlug}`)).status, 404);

      // 10. Buyer places a COD order on testHost -> Seller A manages customer CRM via Root BFF; cookie & cross-shop isolation hold.
      const buyerAcct = await registerBuyer(buyerOnSite, `w2c-${runTag}`);
      await verifyBuyerPhone(buyerOnSite, buyerAcct);
      const addr = await createShippingAddress(buyerOnSite, `w2c-${runTag}`, {
        recipientName: `Khách W2 ${runTag}`,
        recipientPhone: buyerAcct.creds.phone,
      });

      // Site buyer session cookie MUST NOT authenticate root seller BFF routes.
      assert.equal(
        (await buyerOnRoot.get("/api/seller/customers")).status,
        401,
        "site buyer cookie must not authenticate root /api/seller/customers"
      );

      const cart = await fillCart(buyerOnSite, skuA.id, 1);
      const { shippingChoices } = await quoteShipping(buyerOnSite, addr, cart.shop_groups, true);
      const coRes = await checkout(buyerOnSite, {
        addressId: addr.id,
        shippingChoices,
        paymentMethod: "COD",
      });
      expectStatus(coRes, [200, 201], "buyer COD checkout on W2 site");

      const custList = expectStatus(
        await sellerA.client.get("/api/seller/customers"),
        200,
        "GET /api/seller/customers"
      );
      assert.equal(custList.total, 1, `expected 1 customer for ephemeral shop, got ${custList.total}`);
      const cust = custList.items[0];
      assert.equal(cust.orders_count, 1);
      assert.ok(cust.phone_masked.includes("*"), `expected masked phone, got ${cust.phone_masked}`);
      assert.equal(
        JSON.stringify(custList).includes(buyerAcct.creds.phone),
        false,
        "seller customers list leaked raw phone"
      );

      const patched = expectStatus(
        await sellerA.client.patch(`/api/seller/customers/${encodeURIComponent(cust.buyer_id)}`, {
          note: `Khách VIP BFF ${runTag}`,
          tags: ["vip"],
        }),
        200,
        "PATCH /api/seller/customers/[buyerId]"
      );
      assert.equal(patched.customer.note, `Khách VIP BFF ${runTag}`);
      assert.deepEqual(patched.customer.tags, ["vip"]);

      const byTag = expectStatus(
        await sellerA.client.get("/api/seller/customers?tag=vip"),
        200,
        "GET /api/seller/customers?tag=vip"
      );
      assert.equal(byTag.total, 1);
      assert.equal(byTag.items[0].buyer_id, cust.buyer_id);

      // Cross-shop isolation via Root BFF: another seller gets 404.
      assert.equal(
        (await sellerOther.get(`/api/seller/customers/${encodeURIComponent(cust.buyer_id)}`)).status,
        404,
        "other seller GET /api/seller/customers/[buyerId] must return 404"
      );

      // Seller SSR screens render 200 with no internal error leak.
      for (const sellerPath of [
        "/seller/customers",
        `/seller/customers/${encodeURIComponent(cust.buyer_id)}`,
        "/seller/products/collections",
        "/seller/site/pages",
        "/seller/site?tab=navigation",
        "/seller/site?tab=seo",
      ]) {
        const ssr = await sellerA.client.page(sellerPath);
        expectStatus(ssr, 200, `GET ${ROOT_HOST}${sellerPath}`);
        assertNoInternalErrorLeak(ssr.text, `seller SSR ${sellerPath}`);
      }
    } finally {
      if (createdSiteId) {
        await admin
          .post(`/api/admin/sites/${encodeURIComponent(createdSiteId)}/suspend`, {
            suspend: true,
            reason: "E2E Web Wave 2 cleanup",
          })
          .catch(() => {});
      }
      await buyerOnSite.post("/api/auth/logout", {}).catch(() => {});
      await sellerA.client.post("/api/auth/logout", {}).catch(() => {});
      await sellerOther.post("/api/auth/logout", {}).catch(() => {});
      await admin.post("/api/auth/logout", {}).catch(() => {});
    }
  });
});
