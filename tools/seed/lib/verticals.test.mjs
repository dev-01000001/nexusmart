import assert from "node:assert/strict";
import crypto from "node:crypto";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  collectShopImageKeys,
  replaceImageTokens,
  seedVerticalShop,
  seedVerticalShops,
} from "./verticals.mjs";

function makeFixtureShop(overrides = {}) {
  return {
    slug: "gom-men-lam-bat-trang",
    name: "Gốm Men Lam Bát Tràng",
    subdomain: "gom-men-lam",
    description: "Cửa hàng mẫu minh hoạ nền tảng NexusMart. Gốm men lam thủ công làng nghề Bát Tràng.",
    tagline: "Gốm men lam vẽ tay truyền thống Bát Tràng",
    seller: {
      full_name: "Nguyễn Văn An",
      phone: "0912345601",
      email_local: "gom-men-lam",
    },
    pickup_address: {
      recipient_name: "Gốm Men Lam Bát Tràng",
      phone: "0912345601",
      province: "Hà Nội",
      ward: "Bát Tràng",
      street: "Số 15 thôn Giang Cao",
    },
    logo_image: "gom-men-lam/logo",
    banner_image: "gom-men-lam/banner",
    products: [
      {
        key: "binh-hoa-men-lam",
        name: "Bình hoa men lam vẽ sen",
        category_slug: "gom-su-my-nghe",
        description: "Bình hoa gốm men lam nung 1250 độ C.",
        images: ["gom-men-lam/binh-hoa-1", "gom-men-lam/binh-hoa-2"],
        skus: [
          {
            sku_code: "GML-BH01-L",
            name: "Cỡ lớn 1,2 lít",
            attributes: { "Dung tích": "1,2 lít" },
            price_vnd: 450000,
            stock: 24,
            weight_grams: 1200,
            image: "gom-men-lam/binh-hoa-1",
          },
        ],
      },
    ],
    collections: [
      {
        slug: "gom-trang-tri",
        title: "Gốm trang trí phòng khách",
        description: "Các mẫu bình hoa và lọ trang trí men lam.",
        cover_image: "gom-men-lam/binh-hoa-1",
        product_keys: ["binh-hoa-men-lam"],
      },
    ],
    site: {
      template_key: "craft-atelier",
      config: {
        theme: {
          bg_color: "#F8F6F1",
          surface_color: "#FFFFFF",
          text_color: "#182026",
          accent_color: "#1D4ED8",
          accent_text_color: "#FFFFFF",
          font_family: "work-sans",
          logo_url: "img:gom-men-lam/logo",
          banner_url: "img:gom-men-lam/banner",
          brand_name: "Gốm Men Lam Bát Tràng",
          tagline: "Gốm men lam vẽ tay truyền thống Bát Tràng",
        },
        sections: [
          {
            id: "gml-hero",
            type: "hero",
            visible: true,
            props: {
              title: "Gốm men lam thủ công",
              subtitle: "Cửa hàng mẫu minh hoạ nền tảng NexusMart.",
              image_url: "img:gom-men-lam/hero",
              cta_label: "Xem sản phẩm",
              cta_href: "/products",
            },
          },
          {
            id: "gml-story",
            type: "text",
            visible: true,
            props: {
              title: "Giới thiệu",
              body: "Cửa hàng mẫu minh hoạ nền tảng NexusMart. Ảnh minh hoạ: Pixabay.",
              align: "left",
            },
          },
        ],
      },
    },
    ...overrides,
  };
}

test("replaces img: strings in site config recursively", () => {
  const input = {
    theme: {
      logo_url: "img:gom-men-lam/logo",
      banner_url: "img:gom-men-lam/banner",
      brand_name: "Gốm Men Lam",
      count: 2,
      active: true,
      empty: null,
    },
    sections: [
      {
        id: "hero",
        props: {
          image_url: "img:gom-men-lam/hero",
          cta_href: "/products",
        },
        blocks: [
          {
            id: "b1",
            props: {
              gallery: ["img:gom-men-lam/binh-hoa-1", "plain-text"],
              nested: { deep: "img:gom-men-lam/binh-hoa-2" },
            },
          },
        ],
      },
    ],
    pages: {
      info: {
        sections: [{ props: { image_url: "img:gom-men-lam/about" } }],
      },
    },
  };

  const urlByKey = new Map([
    ["gom-men-lam/logo", "/media/shops/s1/logo.webp"],
    ["gom-men-lam/banner", "/media/shops/s1/banner.webp"],
    ["gom-men-lam/hero", "/media/shops/s1/hero.webp"],
    ["gom-men-lam/binh-hoa-1", "/media/shops/s1/bh1.webp"],
    ["gom-men-lam/binh-hoa-2", "/media/shops/s1/bh2.webp"],
    ["gom-men-lam/about", "/media/shops/s1/about.webp"],
  ]);

  const replaced = replaceImageTokens(input, urlByKey);

  // Must not mutate input.
  assert.equal(input.theme.logo_url, "img:gom-men-lam/logo");

  assert.equal(replaced.theme.logo_url, "/media/shops/s1/logo.webp");
  assert.equal(replaced.theme.banner_url, "/media/shops/s1/banner.webp");
  assert.equal(replaced.theme.brand_name, "Gốm Men Lam");
  assert.equal(replaced.theme.count, 2);
  assert.equal(replaced.theme.active, true);
  assert.equal(replaced.theme.empty, null);
  assert.equal(replaced.sections[0].props.image_url, "/media/shops/s1/hero.webp");
  assert.equal(replaced.sections[0].props.cta_href, "/products");
  assert.deepEqual(replaced.sections[0].blocks[0].props.gallery, [
    "/media/shops/s1/bh1.webp",
    "plain-text",
  ]);
  assert.equal(
    replaced.sections[0].blocks[0].props.nested.deep,
    "/media/shops/s1/bh2.webp"
  );
  assert.equal(
    replaced.pages.info.sections[0].props.image_url,
    "/media/shops/s1/about.webp"
  );

  // Unknown img: key must throw explicitly.
  assert.throws(
    () => replaceImageTokens({ a: "img:gom-men-lam/unknown" }, urlByKey),
    /gom-men-lam\/unknown/
  );
});

test("aborts shop when image keys missing", async () => {
  const dir = mkdtempSync(join(tmpdir(), "nm-vert-missing-"));
  try {
    mkdirSync(join(dir, "gom-men-lam"), { recursive: true });
    // Only write logo; banner, binh-hoa-1, binh-hoa-2, hero are missing from cache or manifest.
    writeFileSync(join(dir, "gom-men-lam", "logo.webp"), Buffer.from("webp"));

    const manifest = {
      "gom-men-lam/logo": { source: "pixabay", id: 1 },
      "gom-men-lam/banner": { source: "pixabay", id: 2 },
      // binh-hoa-1, binh-hoa-2, hero omitted from manifest too
    };

    const shopSpec = makeFixtureShop();
    const collected = collectShopImageKeys(shopSpec);
    assert.deepEqual(
      [...collected].sort(),
      [
        "gom-men-lam/banner",
        "gom-men-lam/binh-hoa-1",
        "gom-men-lam/binh-hoa-2",
        "gom-men-lam/hero",
        "gom-men-lam/logo",
      ]
    );

    const apiCalls = [];
    const mockApi = async (method, path) => {
      apiCalls.push(`${method} ${path}`);
      throw new Error(`must not call API when images missing: ${method} ${path}`);
    };
    const mockEnsureUser = async () => {
      apiCalls.push("ensureUser");
      throw new Error("must not call ensureUser when images missing");
    };

    const result = await seedVerticalShop({
      shopSpec,
      adminToken: "admin-tok",
      imagesManifest: manifest,
      imageDir: dir,
      categoryBySlug: new Map([["gom-su-my-nghe", { id: "cat-1", slug: "gom-su-my-nghe" }]]),
      shippingDir: { resolveLocation: async () => assert.fail("must not resolve location") },
      existingShops: [],
      templatesByKey: new Map(),
      getSellerPassword: async () => "SellerDemo123!",
      ensureUserFn: mockEnsureUser,
      loginFn: async () => assert.fail("must not login"),
      ensureDefaultAddressFn: async () => assert.fail("must not create address"),
      apiFn: mockApi,
      siteRootDomain: "nexusmart.localhost",
    });

    assert.equal(result.aborted, true);
    assert.equal(apiCalls.length, 0, `expected 0 write/API calls, got: ${apiCalls.join(", ")}`);
    assert.ok(result.missingKeys.includes("gom-men-lam/banner"));
    assert.ok(result.missingKeys.includes("gom-men-lam/hero"));
    assert.ok(result.missingKeys.includes("gom-men-lam/binh-hoa-1"));
    assert.ok(result.missingKeys.includes("gom-men-lam/binh-hoa-2"));
    assert.ok(!result.missingKeys.includes("gom-men-lam/logo"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("verticals: seedVerticalShops creates shop, uploads sequentially, publishes site, and is idempotent on rerun", async () => {
  const dir = mkdtempSync(join(tmpdir(), "nm-vert-ok-"));
  try {
    mkdirSync(join(dir, "gom-men-lam"), { recursive: true });
    const allKeys = [
      "gom-men-lam/logo",
      "gom-men-lam/banner",
      "gom-men-lam/binh-hoa-1",
      "gom-men-lam/binh-hoa-2",
      "gom-men-lam/hero",
    ];
    const manifest = {};
    for (let i = 0; i < allKeys.length; i += 1) {
      const k = allKeys[i];
      manifest[k] = { source: "pixabay", id: 100 + i };
      writeFileSync(join(dir, `${k}.webp`), Buffer.from(`webp-${i}`));
    }

    const okShop = makeFixtureShop();
    const brokenShop = makeFixtureShop({
      slug: "shop-thieu-anh",
      name: "Shop Thiếu Ảnh",
      subdomain: "shop-thieu-anh",
      logo_image: "shop-thieu-anh/missing-logo",
    });

    const shops = [];
    const productsByShop = new Map();
    const collectionsByShop = new Map();
    const sitesByToken = new Map();
    const createdUsers = new Map();
    let activeUploads = 0;
    let maxConcurrentUploads = 0;
    let createProductCalls = 0;
    let publishCalls = 0;

    const mockEnsureUser = async (_adminToken, { email, fullName }) => {
      assert.equal(email, "gom-men-lam@shop-mau.nexusmart.invalid");
      const existed = createdUsers.has(email);
      if (!existed) {
        createdUsers.set(email, { id: "u-gml", email, full_name: fullName, role: "buyer", shop_id: "" });
      }
      const user = createdUsers.get(email);
      return { token: `tok-${user.role}`, user: { ...user }, created: !existed };
    };
    const mockLogin = async (email) => {
      const user = createdUsers.get(email);
      return { token: `tok-${user.role}`, user: { ...user } };
    };
    const mockEnsureAddr = async () => ({ id: "addr-gml" });

    const mockApi = async (method, path, { token, body, rawBody } = {}) => {
      if (method === "GET" && path.startsWith("/api/v1/admin/shops")) {
        return { status: 200, ok: true, data: { items: shops, total: shops.length } };
      }
      if (method === "POST" && path === "/api/v1/shops/register") {
        const shop = { id: "shop-gml-1", owner_user_id: "u-gml", ...body, status: "PENDING" };
        shops.push(shop);
        return { status: 201, ok: true, data: { shop } };
      }
      if (method === "POST" && path === "/api/v1/admin/shops/shop-gml-1/review") {
        shops[0].status = "ACTIVE";
        createdUsers.get("gom-men-lam@shop-mau.nexusmart.invalid").role = "seller";
        createdUsers.get("gom-men-lam@shop-mau.nexusmart.invalid").shop_id = "shop-gml-1";
        return { status: 200, ok: true, data: { shop: shops[0] } };
      }
      if (method === "POST" && path === "/api/v1/seller/media") {
        activeUploads += 1;
        maxConcurrentUploads = Math.max(maxConcurrentUploads, activeUploads);
        await new Promise((r) => setTimeout(r, 2));
        activeUploads -= 1;
        const hash = crypto.createHash("sha256").update(rawBody).digest("hex");
        return {
          status: 201,
          ok: true,
          data: { media: { url: `/media/shops/shop-gml-1/${hash}.webp` } },
        };
      }
      if (method === "GET" && path.startsWith("/api/v1/seller/products")) {
        const list = productsByShop.get(token) || [];
        return { status: 200, ok: true, data: { items: list, total: list.length } };
      }
      if (method === "POST" && path === "/api/v1/seller/products") {
        createProductCalls += 1;
        assert.ok(body.images.every((u) => u.startsWith("/media/shops/shop-gml-1/")));
        assert.ok(body.skus.every((s) => s.image_url.startsWith("/media/shops/shop-gml-1/")));
        const prod = { id: `prod-${createProductCalls}`, shop_id: "shop-gml-1", status: "PENDING", ...body };
        const list = productsByShop.get(token) || [];
        list.push(prod);
        productsByShop.set(token, list);
        return { status: 201, ok: true, data: { product: prod } };
      }
      if (method === "POST" && path.startsWith("/api/v1/admin/products/") && path.endsWith("/review")) {
        const id = path.split("/")[5];
        for (const list of productsByShop.values()) {
          const found = list.find((p) => p.id === id);
          if (found) {
            found.status = "APPROVED";
            return { status: 200, ok: true, data: { product: found } };
          }
        }
      }
      if (method === "GET" && path.startsWith("/api/v1/seller/collections")) {
        const list = collectionsByShop.get(token) || [];
        return { status: 200, ok: true, data: { items: list, total: list.length } };
      }
      if (method === "POST" && path === "/api/v1/seller/collections") {
        const col = {
          id: "col-1",
          ...body,
          product_count: (body.manual_product_ids || []).length,
        };
        collectionsByShop.set(token, [col]);
        return { status: 201, ok: true, data: { collection: col } };
      }
      if (method === "GET" && path === "/api/v1/site-templates") {
        return {
          status: 200,
          ok: true,
          data: {
            templates: [
              {
                id: "craft-atelier",
                slug: "craft-atelier",
                config: {
                  schema_version: 2,
                  template_id: "craft-atelier",
                  theme: { radius: "sm", density: "balanced" },
                  layout: { archetype: "craft-atelier", slots: { search: true, chat: true, assistant: true } },
                  pages: { catalog: { layout: "editorial-magazine" }, pdp: {}, cart: {}, info: {} },
                },
              },
            ],
          },
        };
      }
      if (method === "GET" && path === "/api/v1/seller/site") {
        const s = sitesByToken.get(token);
        return s ? { status: 200, ok: true, data: { site: s } } : { status: 404, ok: false, data: null };
      }
      if (method === "GET" && path.startsWith("/api/v1/sites/by-host")) {
        const s = sitesByToken.get("tok-seller");
        return s?.status === "PUBLISHED"
          ? { status: 200, ok: true, data: { site: s } }
          : { status: 404, ok: false, data: null };
      }
      if (method === "PUT" && path === "/api/v1/seller/site/draft") {
        const serialized = JSON.stringify(body.config);
        assert.equal(serialized.includes("img:"), false, "site draft must not contain unresolved img: tokens");
        const prev = sitesByToken.get(token) || {};
        sitesByToken.set(token, { ...prev, subdomain: body.subdomain, config: body.config, status: prev.status || "DRAFT" });
        return { status: 200, ok: true, data: { site: sitesByToken.get(token) } };
      }
      if (method === "POST" && path === "/api/v1/seller/site/publish") {
        publishCalls += 1;
        const cur = sitesByToken.get(token);
        cur.status = "PUBLISHED";
        cur.primary_host = `${cur.subdomain}.nexusmart.localhost`;
        return { status: 200, ok: true, data: { site: cur } };
      }
      throw new Error(`unexpected mock call: ${method} ${path}`);
    };

    const run1 = await seedVerticalShops({
      shopSpecs: [brokenShop, okShop],
      adminToken: "admin-tok",
      imagesManifest: manifest,
      imageDir: dir,
      categoryBySlug: new Map([["gom-su-my-nghe", { id: "cat-1", slug: "gom-su-my-nghe" }]]),
      shippingDir: {},
      existingShops: shops,
      getSellerPassword: async () => "SellerDemo123!",
      ensureUserFn: mockEnsureUser,
      loginFn: mockLogin,
      ensureDefaultAddressFn: mockEnsureAddr,
      apiFn: mockApi,
      siteRootDomain: "nexusmart.localhost",
    });

    // Broken shop aborted, okShop succeeded!
    assert.equal(run1.failedShops.length, 1);
    assert.equal(run1.failedShops[0].slug, "shop-thieu-anh");
    assert.equal(run1.shops.created, 1);
    assert.equal(run1.products.created, 1);
    assert.equal(run1.collections.created, 1);
    assert.equal(run1.sites.created, 1);
    assert.equal(maxConcurrentUploads, 1, "image uploads must run sequentially");
    assert.ok(run1.sellerByShopSlug.has("gom-men-lam-bat-trang"));

    // Run 2 must be 100% idempotent with 0 duplicate writes.
    const pubBefore = publishCalls;
    const prodBefore = createProductCalls;

    const rerun = await seedVerticalShops({
      shopSpecs: [okShop],
      adminToken: "admin-tok",
      imagesManifest: manifest,
      imageDir: dir,
      categoryBySlug: new Map([["gom-su-my-nghe", { id: "cat-1", slug: "gom-su-my-nghe" }]]),
      shippingDir: {},
      existingShops: shops,
      getSellerPassword: async () => "SellerDemo123!",
      ensureUserFn: mockEnsureUser,
      loginFn: mockLogin,
      ensureDefaultAddressFn: mockEnsureAddr,
      apiFn: mockApi,
      siteRootDomain: "nexusmart.localhost",
    });

    assert.equal(rerun.failedShops.length, 0);
    assert.equal(rerun.shops.created, 0);
    assert.equal(rerun.shops.existing, 1);
    assert.equal(rerun.products.created, 0);
    assert.equal(rerun.products.existing, 1);
    assert.equal(rerun.collections.created, 0);
    assert.equal(rerun.collections.existing, 1);
    assert.equal(rerun.sites.created, 0);
    assert.equal(rerun.sites.existing, 1);
    assert.equal(createProductCalls, prodBefore);
    assert.equal(publishCalls, pubBefore);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
