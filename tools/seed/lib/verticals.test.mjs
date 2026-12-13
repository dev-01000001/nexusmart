import assert from "node:assert/strict";
import crypto from "node:crypto";
import { mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { findMissingImageKeys } from "./media.mjs";
import {
  collectShopImageKeys,
  ensureShopVouchers,
  loadImagesManifest,
  loadVerticalShopSpecs,
  replaceImageTokens,
  seedVerticalShop,
  seedVerticalShops,
} from "./verticals.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));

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

/**
 * Simulates Go backend ValidateAndCanonicalizeConfigV2ForShop omitempty + normalization behavior
 * (services/user/internal/site/schema_v2.go & validate.go).
 */
function simulateGoCanonicalizeConfigV2(raw) {
  const cfg = structuredClone(raw);
  if (cfg.theme) {
    for (const k of ["bg_color", "surface_color", "text_color", "accent_color", "accent_text_color"]) {
      if (typeof cfg.theme[k] === "string") cfg.theme[k] = cfg.theme[k].trim().toUpperCase();
    }
  }
  const canonicalizeSection = (sec) => {
    const out = {
      id: sec.id,
      type: sec.type,
      visible: sec.visible !== false,
      props: structuredClone(sec.props || {}),
    };
    if (sec.variant) out.variant = sec.variant;
    if (sec.settings) {
      const st = {};
      if (sec.settings.surface) st.surface = sec.settings.surface;
      if (sec.settings.padding) st.padding = sec.settings.padding;
      if (sec.settings.columns) st.columns = sec.settings.columns;
      if (sec.settings.align) st.align = sec.settings.align;
      if (sec.settings.max_items) st.max_items = sec.settings.max_items;
      out.settings = st;
    }
    if (Array.isArray(sec.blocks) && sec.blocks.length > 0) {
      out.blocks = structuredClone(sec.blocks);
    }
    if (sec.type === "hero") {
      out.props = {
        eyebrow: "",
        title: "",
        subtitle: "",
        image_url: "",
        cta_label: "",
        cta_href: "",
        ...out.props,
      };
    }
    if (sec.type === "featured_products") {
      out.props = {
        title: "",
        subtitle: "",
        product_ids: [],
        limit: 0,
        ...out.props,
      };
    }
    return out;
  };
  cfg.sections = (cfg.sections || []).map(canonicalizeSection);
  if (cfg.pages) {
    for (const pageKey of ["catalog", "pdp", "cart", "info"]) {
      const p = cfg.pages[pageKey];
      if (!p) continue;
      if (Array.isArray(p.sections) && p.sections.length === 0) {
        // Go: validatePageSectionsV2 returns nil, json:"sections,omitempty" omits the field.
        delete p.sections;
      } else if (Array.isArray(p.sections)) {
        p.sections = p.sections.map(canonicalizeSection);
      }
    }
  }
  if (cfg.navigation) {
    if (Array.isArray(cfg.navigation.header)) {
      cfg.navigation.header = cfg.navigation.header.map((link) => {
        const next = { ...link };
        if (next.open_in_new_tab === false) delete next.open_in_new_tab;
        return next;
      });
      if (cfg.navigation.header.length === 0) delete cfg.navigation.header;
    }
    if (Array.isArray(cfg.navigation.footer_columns) && cfg.navigation.footer_columns.length === 0) {
      delete cfg.navigation.footer_columns;
    }
  }
  return cfg;
}

test("site publish is idempotent on rerun", async () => {
  const { ensurePublishedSite } = await import(`./verticals.mjs?idem=${Date.now()}`);

  const siteSpec = {
    subdomain: "gom-men-lam",
    publishNote: "Xuất bản giao diện mẫu Gốm Men Lam Bát Tràng",
    config: {
      schema_version: 2,
      template_id: "editorial",
      theme: {
        bg_color: "#f7f5f0",
        surface_color: "#ffffff",
        text_color: "#182230",
        accent_color: "#1b4f8a",
        accent_text_color: "#ffffff",
        font_family: "plus-jakarta-sans",
        logo_url: "/media/shops/s1/logo.webp",
        banner_url: "/media/shops/s1/banner.webp",
        brand_name: "Gốm Men Lam Bát Tràng",
        tagline: "Gốm sứ vẽ lam thủ công",
        radius: "none",
        density: "airy",
      },
      layout: {
        archetype: "editorial",
        header_style: "centered-masthead",
        footer_style: "editorial-cols",
        container_width: "wide",
        card_style: "editorial",
        show_announcement: true,
        announcement_text: "Cửa hàng mẫu minh hoạ nền tảng NexusMart.",
        slots: { search: true, chat: true, assistant: true },
      },
      sections: [
        {
          id: "gml-hero",
          type: "hero",
          visible: true,
          variant: "editorial",
          settings: { surface: "bg", padding: "generous", columns: 0 },
          props: {
            title: "Nét men lam thủ công",
            subtitle: "Cửa hàng mẫu minh hoạ nền tảng NexusMart.",
            image_url: "/media/shops/s1/banner.webp",
            cta_label: "Khám phá",
            cta_href: "/products",
          },
          blocks: [],
        },
        {
          id: "gml-featured",
          type: "featured_products",
          visible: true,
          variant: "editorial-asym",
          settings: { surface: "bg", padding: "generous", columns: 3 },
          props: {
            title: "Tác phẩm tiêu biểu",
            subtitle: "Bình hoa và bộ trà",
            product_ids: [],
            limit: 6,
          },
        },
      ],
      pages: {
        catalog: {
          layout: "editorial-magazine",
          columns: 2,
          show_filters: true,
          show_search: true,
          show_sku_matrix: false,
          intro_title: "Danh mục gốm sứ",
          intro_subtitle: "Bình hoa và ấm chén",
          sections: [],
        },
        pdp: {
          layout: "editorial-tall",
          gallery_style: "stacked",
          show_vouchers: true,
          show_sku_table: false,
          show_story_band: true,
          show_related: true,
          sections: [],
        },
        cart: {
          layout: "editorial-ledger",
          show_vouchers: true,
          show_addons: true,
          trust_note: "Đóng gói chống sốc hai lớp.",
          sections: [],
        },
        info: {
          layout: "editorial-essay",
          show_factory_profile: true,
          show_toc: true,
          show_showcase: true,
          sections: [],
        },
      },
      navigation: {
        header: [{ id: "nav-1", label: "Sản phẩm", href: "/products", open_in_new_tab: false }],
        footer_columns: [],
      },
      seo: {
        meta_title: "Gốm Men Lam Bát Tràng",
        meta_description: "Cửa hàng mẫu minh hoạ nền tảng NexusMart.",
        og_image_url: "/media/shops/s1/banner.webp",
      },
    },
  };

  let storedSite = null;
  let draftPuts = 0;
  let publishPosts = 0;

  const mockApi = async (method, path, { body } = {}) => {
    if (method === "GET" && path === "/api/v1/seller/site") {
      return storedSite
        ? { status: 200, ok: true, data: { site: structuredClone(storedSite) } }
        : { status: 404, ok: false, data: null };
    }
    if (method === "GET" && path.startsWith("/api/v1/sites/by-host")) {
      return storedSite?.status === "PUBLISHED"
        ? { status: 200, ok: true, data: { site: structuredClone(storedSite) } }
        : { status: 404, ok: false, data: null };
    }
    if (method === "PUT" && path === "/api/v1/seller/site/draft") {
      draftPuts += 1;
      const canonical = simulateGoCanonicalizeConfigV2(body.config);
      storedSite = {
        ...(storedSite || {}),
        subdomain: body.subdomain,
        config: canonical,
        status: storedSite?.status || "DRAFT",
      };
      return { status: 200, ok: true, data: { site: structuredClone(storedSite) } };
    }
    if (method === "POST" && path === "/api/v1/seller/site/publish") {
      publishPosts += 1;
      storedSite.status = "PUBLISHED";
      storedSite.primary_host = `${storedSite.subdomain}.nexusmart.localhost`;
      return { status: 200, ok: true, data: { site: structuredClone(storedSite) } };
    }
    throw new Error(`unexpected call: ${method} ${path}`);
  };

  const r1 = await ensurePublishedSite("tok-gml", siteSpec, "nexusmart.localhost", mockApi);
  assert.equal(r1.created, true);
  assert.equal(draftPuts, 1);
  assert.equal(publishPosts, 1);
  // Confirm our Go canonicalizer actually stripped pages.*.sections like the real backend!
  assert.equal("sections" in storedSite.config.pages.catalog, false);

  // Rerun MUST see zero semantic diff and perform 0 PUT draft & 0 POST publish calls!
  const r2 = await ensurePublishedSite("tok-gml", siteSpec, "nexusmart.localhost", mockApi);
  assert.equal(r2.created, false, "rerun must not republish site when only Go omitempty fields differ");
  assert.equal(draftPuts, 1, "rerun must not PUT draft");
  assert.equal(publishPosts, 1, "rerun must not POST publish");

  // Real config change (e.g. toggling show_filters false) MUST still trigger republish.
  const modifiedSpec = structuredClone(siteSpec);
  modifiedSpec.config.pages.catalog.show_filters = false;
  const r3 = await ensurePublishedSite("tok-gml", modifiedSpec, "nexusmart.localhost", mockApi);
  assert.equal(r3.created, true, "real config change must trigger republish");
  assert.equal(draftPuts, 2);
  assert.equal(publishPosts, 2);
});

test("shop vouchers seeded in showcase layer idempotently", async () => {
  const { seedLegacyShopVouchers } = await import(`../seed.mjs?vouchers=${Date.now()}`);
  assert.equal(typeof seedLegacyShopVouchers, "function");

  const dir = mkdtempSync(join(tmpdir(), "nm-vert-vouchers-"));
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
      manifest[allKeys[i]] = { source: "pixabay", id: 200 + i };
      writeFileSync(join(dir, `${allKeys[i]}.webp`), Buffer.from(`webp-${i}`));
    }

    const nowMs = Date.parse("2026-12-01T10:00:00.000Z");
    const shopSpec = makeFixtureShop({
      vouchers: [
        {
          code: "GOMLAM10",
          name: "Giảm 10% gốm Bát Tràng",
          discount_type: "PERCENT",
          value: 10,
          max_discount_vnd: 50000,
          min_order_vnd: 300000,
          quota: 200,
          days: 365,
        },
        {
          code: "GOMLAM40K",
          name: "Giảm 40.000đ đơn từ 500.000đ",
          discount_type: "FIXED",
          value: 40000,
          min_order_vnd: 500000,
          quota: 150,
          days: 180,
        },
      ],
    });

    const shops = [];
    const createdUsers = new Map();
    const productsByShop = new Map();
    const collectionsByShop = new Map();
    const vouchersByToken = new Map();
    const sitesByToken = new Map();
    const createdPayloads = [];

    const mockEnsureUser = async (_adminToken, { email, fullName }) => {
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

    const mockApi = async (method, path, { token, body, rawBody } = {}) => {
      if (method === "GET" && path.startsWith("/api/v1/admin/shops")) {
        return { status: 200, ok: true, data: { items: shops, total: shops.length } };
      }
      if (method === "POST" && path === "/api/v1/shops/register") {
        const shop = { id: "shop-gml-v", owner_user_id: "u-gml", ...body, status: "PENDING" };
        shops.push(shop);
        return { status: 201, ok: true, data: { shop } };
      }
      if (method === "POST" && path === "/api/v1/admin/shops/shop-gml-v/review") {
        shops[0].status = "ACTIVE";
        createdUsers.get("gom-men-lam@shop-mau.nexusmart.invalid").role = "seller";
        createdUsers.get("gom-men-lam@shop-mau.nexusmart.invalid").shop_id = "shop-gml-v";
        return { status: 200, ok: true, data: { shop: shops[0] } };
      }
      if (method === "POST" && path === "/api/v1/seller/media") {
        const hash = crypto.createHash("sha256").update(rawBody).digest("hex");
        return { status: 201, ok: true, data: { media: { url: `/media/shops/shop-gml-v/${hash}.webp` } } };
      }
      if (method === "GET" && path.startsWith("/api/v1/seller/products")) {
        const list = productsByShop.get(token) || [];
        return { status: 200, ok: true, data: { items: list, total: list.length } };
      }
      if (method === "POST" && path === "/api/v1/seller/products") {
        const prod = { id: "p-1", shop_id: "shop-gml-v", status: "PENDING", ...body };
        productsByShop.set(token, [prod]);
        return { status: 201, ok: true, data: { product: prod } };
      }
      if (method === "POST" && path.endsWith("/review")) {
        const prod = (productsByShop.get(token) || productsByShop.get("tok-seller"))[0];
        prod.status = "APPROVED";
        return { status: 200, ok: true, data: { product: prod } };
      }
      if (method === "GET" && path.startsWith("/api/v1/seller/collections")) {
        return { status: 200, ok: true, data: { items: collectionsByShop.get(token) || [] } };
      }
      if (method === "POST" && path === "/api/v1/seller/collections") {
        const col = { id: "c-1", ...body, product_count: 1 };
        collectionsByShop.set(token, [col]);
        return { status: 201, ok: true, data: { collection: col } };
      }
      if (method === "GET" && path.startsWith("/api/v1/seller/vouchers")) {
        return { status: 200, ok: true, data: { vouchers: vouchersByToken.get(token) || [] } };
      }
      if (method === "POST" && path === "/api/v1/seller/vouchers") {
        const list = vouchersByToken.get(token) || [];
        const created = { id: `v-${list.length + 1}`, ...body };
        list.push(created);
        vouchersByToken.set(token, list);
        createdPayloads.push({ token, body });
        return { status: 201, ok: true, data: { voucher: created } };
      }
      if (method === "GET" && path === "/api/v1/site-templates") {
        return { status: 200, ok: true, data: { templates: [] } };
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
        sitesByToken.set(token, { subdomain: body.subdomain, config: body.config, status: "DRAFT" });
        return { status: 200, ok: true, data: { site: sitesByToken.get(token) } };
      }
      if (method === "POST" && path === "/api/v1/seller/site/publish") {
        const cur = sitesByToken.get(token);
        cur.status = "PUBLISHED";
        cur.primary_host = `${cur.subdomain}.nexusmart.localhost`;
        return { status: 200, ok: true, data: { site: cur } };
      }
      throw new Error(`unexpected call: ${method} ${path}`);
    };

    const run1 = await seedVerticalShops({
      shopSpecs: [shopSpec],
      adminToken: "admin-tok",
      imagesManifest: manifest,
      imageDir: dir,
      categoryBySlug: new Map([["gom-su-my-nghe", { id: "cat-1", slug: "gom-su-my-nghe" }]]),
      shippingDir: {},
      existingShops: shops,
      getSellerPassword: async () => "SellerDemo123!",
      ensureUserFn: mockEnsureUser,
      loginFn: mockLogin,
      ensureDefaultAddressFn: async () => ({ id: "addr-1" }),
      apiFn: mockApi,
      siteRootDomain: "nexusmart.localhost",
      nowMs,
    });

    assert.equal(run1.vouchers.created, 2);
    assert.equal(run1.vouchers.existing, 0);
    assert.equal(createdPayloads.length, 2);
    assert.equal(createdPayloads[0].body.code, "GOMLAM10");
    assert.equal(createdPayloads[0].body.discount_type, "PERCENT");
    assert.equal(createdPayloads[0].body.discount_percent, 10);
    assert.equal(createdPayloads[0].body.value_vnd, 0);
    assert.equal(createdPayloads[0].body.max_discount_vnd, 50000);
    assert.equal(
      createdPayloads[0].body.ends_at,
      new Date(nowMs + 365 * 24 * 60 * 60 * 1000).toISOString()
    );
    assert.equal(createdPayloads[1].body.code, "GOMLAM40K");
    assert.equal(createdPayloads[1].body.discount_type, "FIXED");
    assert.equal(createdPayloads[1].body.value_vnd, 40000);
    assert.equal(createdPayloads[1].body.discount_percent, 0);
    assert.equal(
      createdPayloads[1].body.ends_at,
      new Date(nowMs + 180 * 24 * 60 * 60 * 1000).toISOString()
    );

    // Rerun vertical shop: 0 duplicate voucher POSTs.
    const run2 = await seedVerticalShops({
      shopSpecs: [shopSpec],
      adminToken: "admin-tok",
      imagesManifest: manifest,
      imageDir: dir,
      categoryBySlug: new Map([["gom-su-my-nghe", { id: "cat-1", slug: "gom-su-my-nghe" }]]),
      shippingDir: {},
      existingShops: shops,
      getSellerPassword: async () => "SellerDemo123!",
      ensureUserFn: mockEnsureUser,
      loginFn: mockLogin,
      ensureDefaultAddressFn: async () => ({ id: "addr-1" }),
      apiFn: mockApi,
      siteRootDomain: "nexusmart.localhost",
      nowMs,
    });
    assert.equal(run2.vouchers.created, 0);
    assert.equal(run2.vouchers.existing, 2);
    assert.equal(createdPayloads.length, 2);

    // Legacy 4-shop showcase vouchers: only scope === "shop" seeded; platform/freeship ignored.
    const legacySellerMap = new Map([
      ["shop-bach-dang", { token: "tok-bd", backendShop: { id: "s-bd" } }],
      ["shop-sai-gon", { token: "tok-sg", backendShop: { id: "s-sg" } }],
    ]);
    const sampleVouchers = [
      { code: "NEXUS30", title: "Platform", scope: "platform", discountType: "fixed", discountValue: 30000, minOrderValue: 350000, totalUses: 500, expiresAt: "2026-11-30T23:59:59+07:00" },
      { code: "FREESHIP25", title: "Freeship", scope: "freeship", discountType: "fixed", discountValue: 25000, minOrderValue: 249000, totalUses: 1000, expiresAt: "2026-11-30T23:59:59+07:00" },
      { code: "BACHDANG20", title: "Giảm 20k", scope: "shop", shopId: "shop-bach-dang", discountType: "fixed", discountValue: 20000, minOrderValue: 300000, totalUses: 120, expiresAt: "2026-11-28T23:59:59+07:00" },
      { code: "SAIGON25", title: "Giảm 25k", scope: "shop", shopId: "shop-sai-gon", discountType: "fixed", discountValue: 25000, minOrderValue: 350000, totalUses: 150, expiresAt: "2026-11-28T23:59:59+07:00" },
    ];
    const leg1 = await seedLegacyShopVouchers({
      vouchers: sampleVouchers,
      sellerByStaticShopId: legacySellerMap,
      nowMs,
      apiFn: mockApi,
    });
    assert.equal(leg1.created, 2);
    assert.equal(leg1.existing, 0);
    assert.equal(createdPayloads.length, 4);
    assert.ok(!createdPayloads.some((p) => p.body.code === "NEXUS30" || p.body.code === "FREESHIP25"));

    const leg2 = await seedLegacyShopVouchers({
      vouchers: sampleVouchers,
      sellerByStaticShopId: legacySellerMap,
      nowMs,
      apiFn: mockApi,
    });
    assert.equal(leg2.created, 0);
    assert.equal(leg2.existing, 2);
    assert.equal(createdPayloads.length, 4);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("verticals: refuses to approve PENDING shop owned by another user (existing and 409 race)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "nm-vert-owner-"));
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
      manifest[allKeys[i]] = { source: "pixabay", id: 300 + i };
      writeFileSync(join(dir, `${allKeys[i]}.webp`), Buffer.from(`webp-${i}`));
    }

    const shopSpec = makeFixtureShop();
    const strangerUserId = "real-prod-user-999";
    const strangerShop = {
      id: "shop-real-prod-1",
      slug: shopSpec.slug,
      name: shopSpec.name,
      owner_user_id: strangerUserId,
      owner_email: "real.merchant@example.com",
      status: "PENDING",
    };

    // Case A: stranger's PENDING shop with colliding slug already in existingShops -> MUST throw, 0 /review calls.
    const reviewCallsA = [];
    const registerCallsA = [];
    await assert.rejects(
      () =>
        seedVerticalShop({
          shopSpec,
          adminToken: "admin-tok",
          imagesManifest: manifest,
          imageDir: dir,
          categoryBySlug: new Map([["gom-su-my-nghe", { id: "cat-1", slug: "gom-su-my-nghe" }]]),
          shippingDir: {},
          existingShops: [strangerShop],
          templatesByKey: new Map(),
          getSellerPassword: async () => "SellerDemo123!",
          ensureUserFn: async () => ({
            token: "tok-seed-seller",
            user: { id: "u-seed-gml", email: "gom-men-lam@shop-mau.nexusmart.invalid", role: "buyer", shop_id: "" },
            created: true,
          }),
          loginFn: async () => assert.fail("must not re-login on ownership conflict"),
          ensureDefaultAddressFn: async () => ({ id: "addr-1" }),
          apiFn: async (method, path) => {
            if (path.includes("/review")) reviewCallsA.push(`${method} ${path}`);
            if (path === "/api/v1/shops/register") registerCallsA.push(`${method} ${path}`);
            throw new Error(`unexpected API call: ${method} ${path}`);
          },
          siteRootDomain: "nexusmart.localhost",
        }),
      (err) => {
        const msg = err?.message || "";
        assert.ok(msg.includes(shopSpec.slug), `error must mention slug, got: ${msg}`);
        assert.ok(msg.includes(shopSpec.name), `error must mention shop name, got: ${msg}`);
        assert.equal(msg.includes(strangerUserId), false, `error must NOT leak stranger user ID: ${msg}`);
        assert.equal(msg.includes("real.merchant@example.com"), false, `error must NOT leak stranger email: ${msg}`);
        return true;
      }
    );
    assert.deepEqual(reviewCallsA, [], "must NOT call /admin/shops/{id}/review on another user's PENDING shop");
    assert.deepEqual(registerCallsA, [], "must NOT register when conflicting shop already resolved");

    // Case B: stale existingShops=[] -> POST /shops/register returns 409 -> refetch finds stranger's PENDING shop -> MUST throw, 0 /review calls.
    const reviewCallsB = [];
    await assert.rejects(
      () =>
        seedVerticalShop({
          shopSpec,
          adminToken: "admin-tok",
          imagesManifest: manifest,
          imageDir: dir,
          categoryBySlug: new Map([["gom-su-my-nghe", { id: "cat-1", slug: "gom-su-my-nghe" }]]),
          shippingDir: {},
          existingShops: [],
          templatesByKey: new Map(),
          getSellerPassword: async () => "SellerDemo123!",
          ensureUserFn: async () => ({
            token: "tok-seed-seller",
            user: { id: "u-seed-gml", email: "gom-men-lam@shop-mau.nexusmart.invalid", role: "buyer", shop_id: "" },
            created: true,
          }),
          loginFn: async () => assert.fail("must not re-login on ownership conflict"),
          ensureDefaultAddressFn: async () => ({ id: "addr-1" }),
          listAllAdminShopsFn: async () => [strangerShop],
          apiFn: async (method, path) => {
            if (method === "POST" && path === "/api/v1/shops/register") {
              return { status: 409, ok: false, data: { error: { code: "ALREADY_EXISTS" } } };
            }
            if (path.includes("/review")) {
              reviewCallsB.push(`${method} ${path}`);
              return { status: 200, ok: true, data: { shop: { ...strangerShop, status: "ACTIVE" } } };
            }
            throw new Error(`unexpected API call: ${method} ${path}`);
          },
          siteRootDomain: "nexusmart.localhost",
        }),
      (err) => {
        const msg = err?.message || "";
        assert.ok(msg.includes(shopSpec.slug), `error must mention slug, got: ${msg}`);
        assert.ok(msg.includes(shopSpec.name), `error must mention shop name, got: ${msg}`);
        assert.equal(msg.includes(strangerUserId), false, `error must NOT leak stranger user ID: ${msg}`);
        return true;
      }
    );
    assert.deepEqual(reviewCallsB, [], "must NOT call /admin/shops/{id}/review after 409 conflict with stranger's shop");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ensureShopVouchers and seedLegacyShopVouchers ignore DELETED vouchers and refetch on 409", async () => {
  const { seedLegacyShopVouchers } = await import(`../seed.mjs?v409=${Date.now()}`);

  // Part 1: ensureShopVouchers
  let getCount = 0;
  let postCodes = [];
  const res = await ensureShopVouchers(
    "tok-s1",
    [
      { code: "DELCODE", name: "Recreate deleted", discount_type: "FIXED", value: 20000, quota: 10, days: 30 },
      { code: "RACE409", name: "Race condition", discount_type: "PERCENT", value: 10, quota: 10, days: 30 },
    ],
    async (method, path, { body } = {}) => {
      if (method === "GET" && path === "/api/v1/seller/vouchers?include_inactive=true") {
        getCount += 1;
        if (getCount === 1) {
          return {
            status: 200,
            ok: true,
            data: {
              vouchers: [
                { id: "v-old-del", code: "DELCODE", status: "DELETED", scope: "SHOP" },
              ],
            },
          };
        }
        return {
          status: 200,
          ok: true,
          data: {
            vouchers: [
              { id: "v-old-del", code: "DELCODE", status: "DELETED", scope: "SHOP" },
              { id: "v-new-del", code: "DELCODE", status: "ACTIVE", scope: "SHOP" },
              { id: "v-race-id", code: "RACE409", status: "ACTIVE", scope: "SHOP" },
            ],
          },
        };
      }
      if (method === "POST" && path === "/api/v1/seller/vouchers") {
        postCodes.push(body.code);
        if (body.code === "DELCODE") {
          return { status: 201, ok: true, data: { voucher: { id: "v-new-del", code: "DELCODE", status: "ACTIVE", scope: "SHOP" } } };
        }
        if (body.code === "RACE409") {
          return { status: 409, ok: false, data: { error: { code: "ALREADY_EXISTS" } } };
        }
      }
      throw new Error(`unexpected call: ${method} ${path}`);
    }
  );

  assert.deepEqual(postCodes, ["DELCODE", "RACE409"]);
  assert.equal(res.created, 1);
  assert.equal(res.existing, 1);
  assert.equal(res.voucherByCode.get("DELCODE")?.id, "v-new-del");
  assert.equal(res.voucherByCode.get("RACE409")?.id, "v-race-id");

  // Part 2: seedLegacyShopVouchers
  let legGets = 0;
  const sellerEntry = { token: "tok-leg" };
  const sellerByStaticShopId = new Map([["shop-bd", sellerEntry]]);
  const legRes = await seedLegacyShopVouchers({
    vouchers: [
      {
        code: "LEGDEL",
        title: "Recreate deleted",
        scope: "shop",
        shopId: "shop-bd",
        discountType: "fixed",
        discountValue: 15000,
        minOrderValue: 100000,
        totalUses: 50,
        expiresAt: "2027-01-01T00:00:00Z",
      },
      {
        code: "LEGRACE",
        title: "Race 409",
        scope: "shop",
        shopId: "shop-bd",
        discountType: "percent",
        discountValue: 10,
        maxDiscount: 30000,
        minOrderValue: 100000,
        totalUses: 50,
        expiresAt: "2027-01-01T00:00:00Z",
      },
    ],
    sellerByStaticShopId,
    apiFn: async (method, path, { body } = {}) => {
      if (method === "GET" && path === "/api/v1/seller/vouchers?include_inactive=true") {
        legGets += 1;
        if (legGets === 1) {
          return {
            status: 200,
            ok: true,
            data: { vouchers: [{ id: "v-leg-del-old", code: "LEGDEL", status: "DELETED", scope: "SHOP" }] },
          };
        }
        return {
          status: 200,
          ok: true,
          data: {
            vouchers: [
              { id: "v-leg-del-old", code: "LEGDEL", status: "DELETED", scope: "SHOP" },
              { id: "v-leg-del-new", code: "LEGDEL", status: "ACTIVE", scope: "SHOP" },
              { id: "v-leg-race-id", code: "LEGRACE", status: "ACTIVE", scope: "SHOP" },
            ],
          },
        };
      }
      if (method === "POST" && path === "/api/v1/seller/vouchers") {
        if (body.code === "LEGDEL") {
          return { status: 201, ok: true, data: { voucher: { id: "v-leg-del-new", code: "LEGDEL", status: "ACTIVE", scope: "SHOP" } } };
        }
        if (body.code === "LEGRACE") {
          return { status: 409, ok: false, data: { error: { code: "ALREADY_EXISTS" } } };
        }
      }
      throw new Error(`unexpected call: ${method} ${path}`);
    },
  });

  assert.equal(legRes.created, 1);
  assert.equal(legRes.existing, 1);
  assert.equal(sellerEntry.voucherByCode.get("LEGDEL")?.id, "v-leg-del-new");
  assert.equal(sellerEntry.voucherByCode.get("LEGRACE")?.id, "v-leg-race-id");
});

test("T33: empty imageDir in dev profile uses unique fallback PNGs, skips 0 shops, and is idempotent; prod profile aborts with 0 API calls; real cache uses 0 fallbacks", async () => {
  const emptyDir = mkdtempSync(join(tmpdir(), "nm-vert-empty-"));
  const cachedDir = mkdtempSync(join(tmpdir(), "nm-vert-cached-"));
  try {
    const allKeys = [
      "gom-men-lam/logo",
      "gom-men-lam/banner",
      "gom-men-lam/binh-hoa-1",
      "gom-men-lam/binh-hoa-2",
      "gom-men-lam/hero",
    ];
    const manifest = {};
    mkdirSync(join(cachedDir, "gom-men-lam"), { recursive: true });
    for (let i = 0; i < allKeys.length; i += 1) {
      const k = allKeys[i];
      manifest[k] = { source: "pixabay", id: 500 + i };
      writeFileSync(join(cachedDir, `${k}.webp`), Buffer.from(`RIFF\x12\x00\x00\x00WEBPVP8-${i}`));
    }

    const shopSpec = makeFixtureShop();

    // 1. Prod profile with empty imageDir -> aborts shop with ZERO API calls, 0 fallbacks.
    const prodApiCalls = [];
    const prodRun = await seedVerticalShops({
      shopSpecs: [shopSpec],
      adminToken: "admin-tok",
      imagesManifest: manifest,
      imageDir: emptyDir,
      profile: "prod",
      categoryBySlug: new Map([["gom-su-my-nghe", { id: "cat-1", slug: "gom-su-my-nghe" }]]),
      shippingDir: {},
      existingShops: [],
      templatesByKey: new Map(),
      getSellerPassword: async () => "ProdSecretPassword!12345",
      ensureUserFn: async () => {
        prodApiCalls.push("ensureUser");
        throw new Error("must not call ensureUser in prod when images missing");
      },
      loginFn: async () => assert.fail("must not login"),
      ensureDefaultAddressFn: async () => assert.fail("must not create address"),
      apiFn: async (method, path) => {
        prodApiCalls.push(`${method} ${path}`);
        throw new Error(`unexpected prod call: ${method} ${path}`);
      },
      siteRootDomain: "nexusmart.localhost",
    });
    assert.equal(prodRun.failedShops.length, 1);
    assert.equal(prodRun.failedShops[0].slug, shopSpec.slug);
    assert.equal(prodRun.fallbackImageCount, 0);
    assert.deepEqual(prodApiCalls, []);

    // Helper to build a stateful mock gateway for dev runs.
    const makeStatefulMock = () => {
      const shops = [];
      const productsByShop = new Map();
      const collectionsByShop = new Map();
      const sitesByToken = new Map();
      const createdUsers = new Map();
      const mediaUploads = [];
      let publishCalls = 0;
      let productCreateCalls = 0;

      const ensureUserFn = async (_adminToken, { email, fullName }) => {
        const existed = createdUsers.has(email);
        if (!existed) {
          createdUsers.set(email, { id: "u-gml", email, full_name: fullName, role: "buyer", shop_id: "" });
        }
        const user = createdUsers.get(email);
        return { token: `tok-${user.role}`, user: { ...user }, created: !existed };
      };
      const loginFn = async (email) => {
        const user = createdUsers.get(email);
        return { token: `tok-${user.role}`, user: { ...user } };
      };
      const apiFn = async (method, path, { token, body, rawBody, headers } = {}) => {
        if (method === "GET" && path.startsWith("/api/v1/admin/shops")) {
          return { status: 200, ok: true, data: { items: shops, total: shops.length } };
        }
        if (method === "POST" && path === "/api/v1/shops/register") {
          const shop = { id: "shop-gml-dev", owner_user_id: "u-gml", ...body, status: "PENDING" };
          shops.push(shop);
          return { status: 201, ok: true, data: { shop } };
        }
        if (method === "POST" && path === "/api/v1/admin/shops/shop-gml-dev/review") {
          shops[0].status = "ACTIVE";
          createdUsers.get("gom-men-lam@shop-mau.nexusmart.invalid").role = "seller";
          createdUsers.get("gom-men-lam@shop-mau.nexusmart.invalid").shop_id = "shop-gml-dev";
          return { status: 200, ok: true, data: { shop: shops[0] } };
        }
        if (method === "POST" && path === "/api/v1/seller/media") {
          const ct = headers?.["Content-Type"];
          const ext = ct === "image/png" ? "png" : "webp";
          const hash = crypto.createHash("sha256").update(rawBody).digest("hex");
          const url = `/media/shops/shop-gml-dev/${hash}.${ext}`;
          mediaUploads.push({ contentType: ct, bytes: rawBody, url });
          return { status: 201, ok: true, data: { media: { url } } };
        }
        if (method === "GET" && path.startsWith("/api/v1/seller/products")) {
          const list = productsByShop.get(token) || [];
          return { status: 200, ok: true, data: { items: list, total: list.length } };
        }
        if (method === "POST" && path === "/api/v1/seller/products") {
          productCreateCalls += 1;
          const prod = { id: `prod-${productCreateCalls}`, shop_id: "shop-gml-dev", status: "PENDING", ...body };
          const list = productsByShop.get(token) || [];
          list.push(prod);
          productsByShop.set(token, list);
          return { status: 201, ok: true, data: { product: prod } };
        }
        if (method === "POST" && path.startsWith("/api/v1/admin/products/") && path.endsWith("/review")) {
          const prod = productsByShop.get("tok-seller")[0];
          prod.status = "APPROVED";
          return { status: 200, ok: true, data: { product: prod } };
        }
        if (method === "GET" && path.startsWith("/api/v1/seller/collections")) {
          return { status: 200, ok: true, data: { items: collectionsByShop.get(token) || [] } };
        }
        if (method === "POST" && path === "/api/v1/seller/collections") {
          const col = { id: "col-1", ...body, product_count: (body.manual_product_ids || []).length };
          collectionsByShop.set(token, [col]);
          return { status: 201, ok: true, data: { collection: col } };
        }
        if (method === "GET" && path.startsWith("/api/v1/seller/vouchers")) {
          return { status: 200, ok: true, data: { vouchers: [] } };
        }
        if (method === "GET" && path === "/api/v1/site-templates") {
          return { status: 200, ok: true, data: { templates: [] } };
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
        throw new Error(`unexpected call: ${method} ${path}`);
      };
      return {
        shops,
        mediaUploads,
        get publishCalls() { return publishCalls; },
        get productCreateCalls() { return productCreateCalls; },
        ensureUserFn,
        loginFn,
        apiFn,
      };
    };

    // 2. Dev profile with empty imageDir -> succeeds with unique PNG fallbacks and idempotent rerun.
    const devMock = makeStatefulMock();
    const devRun1 = await seedVerticalShops({
      shopSpecs: [shopSpec],
      adminToken: "admin-tok",
      imagesManifest: manifest,
      imageDir: emptyDir,
      profile: "dev",
      categoryBySlug: new Map([["gom-su-my-nghe", { id: "cat-1", slug: "gom-su-my-nghe" }]]),
      shippingDir: {},
      existingShops: devMock.shops,
      templatesByKey: new Map(),
      getSellerPassword: async () => "SellerDemo123!",
      ensureUserFn: devMock.ensureUserFn,
      loginFn: devMock.loginFn,
      ensureDefaultAddressFn: async () => ({ id: "addr-1" }),
      apiFn: devMock.apiFn,
      siteRootDomain: "nexusmart.localhost",
    });

    assert.equal(devRun1.failedShops.length, 0);
    assert.equal(devRun1.shops.created, 1);
    assert.equal(devRun1.products.created, 1);
    assert.equal(devRun1.collections.created, 1);
    assert.equal(devRun1.sites.created, 1);
    assert.equal(devRun1.fallbackImageCount, allKeys.length);
    assert.deepEqual(devRun1.fallbackImages, [...allKeys].sort());
    assert.equal(devMock.mediaUploads.length, allKeys.length);
    assert.ok(devMock.mediaUploads.every((u) => u.contentType === "image/png"));
    assert.equal(
      new Set(devMock.mediaUploads.map((u) => u.url)).size,
      allKeys.length,
      "each image key must upload a distinct PNG with a distinct content hash"
    );
    assert.deepEqual(readdirSync(emptyDir), [], "fallback generation must not pollute empty imageDir");

    // Rerun dev profile with empty imageDir -> deterministic PNGs keep site/collection idempotent.
    const devRun2 = await seedVerticalShops({
      shopSpecs: [shopSpec],
      adminToken: "admin-tok",
      imagesManifest: manifest,
      imageDir: emptyDir,
      profile: "dev",
      categoryBySlug: new Map([["gom-su-my-nghe", { id: "cat-1", slug: "gom-su-my-nghe" }]]),
      shippingDir: {},
      existingShops: devMock.shops,
      templatesByKey: new Map(),
      getSellerPassword: async () => "SellerDemo123!",
      ensureUserFn: devMock.ensureUserFn,
      loginFn: devMock.loginFn,
      ensureDefaultAddressFn: async () => ({ id: "addr-1" }),
      apiFn: devMock.apiFn,
      siteRootDomain: "nexusmart.localhost",
    });
    assert.equal(devRun2.failedShops.length, 0);
    assert.equal(devRun2.shops.created, 0);
    assert.equal(devRun2.products.created, 0);
    assert.equal(devRun2.collections.updated, 0);
    assert.equal(devRun2.sites.created, 0);
    assert.equal(devMock.publishCalls, 1);
    assert.equal(devMock.productCreateCalls, 1);

    // 3. Dev profile with real cache -> uses real WebP files, 0 fallback images used.
    const cachedMock = makeStatefulMock();
    const cachedRun = await seedVerticalShops({
      shopSpecs: [shopSpec],
      adminToken: "admin-tok",
      imagesManifest: manifest,
      imageDir: cachedDir,
      profile: "dev",
      categoryBySlug: new Map([["gom-su-my-nghe", { id: "cat-1", slug: "gom-su-my-nghe" }]]),
      shippingDir: {},
      existingShops: cachedMock.shops,
      templatesByKey: new Map(),
      getSellerPassword: async () => "SellerDemo123!",
      ensureUserFn: cachedMock.ensureUserFn,
      loginFn: cachedMock.loginFn,
      ensureDefaultAddressFn: async () => ({ id: "addr-1" }),
      apiFn: cachedMock.apiFn,
      siteRootDomain: "nexusmart.localhost",
    });
    assert.equal(cachedRun.failedShops.length, 0);
    assert.equal(cachedRun.fallbackImageCount, 0);
    assert.deepEqual(cachedRun.fallbackImages, []);
    assert.equal(cachedMock.mediaUploads.length, allKeys.length);
    assert.ok(cachedMock.mediaUploads.every((u) => u.contentType === "image/webp"));

    // 4. All 10 real vertical shop specs pass pre-flight check in dev with empty imageDir
    //    and fail pre-flight check in prod with empty imageDir.
    const realSpecs = loadVerticalShopSpecs(resolve(__dirname, "../data/shops"));
    const realManifest = loadImagesManifest(resolve(__dirname, "../data/images.json"));
    assert.equal(realSpecs.length, 10);
    for (const spec of realSpecs) {
      const keys = collectShopImageKeys(spec);
      const devCheck = findMissingImageKeys(keys, realManifest, emptyDir, { allowFallback: true });
      assert.deepEqual(devCheck.missing, [], `dev check failed for ${spec.slug}`);
      assert.equal(devCheck.fallbackKeys.length, keys.length);

      const prodCheck = findMissingImageKeys(keys, realManifest, emptyDir, { allowFallback: false });
      assert.equal(prodCheck.missing.length, keys.length, `prod check must reject missing cache for ${spec.slug}`);
      assert.deepEqual(prodCheck.fallbackKeys, []);
    }
  } finally {
    rmSync(emptyDir, { recursive: true, force: true });
    rmSync(cachedDir, { recursive: true, force: true });
  }
});
