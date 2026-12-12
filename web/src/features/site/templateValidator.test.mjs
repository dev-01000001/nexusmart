import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkThemeContrast } from "../../lib/site/theme.ts";
import { PLATFORM_TEMPLATES } from "./templateCatalog.ts";
import { MAX_BLOCKS_PER_SECTION, MAX_CONFIG_BYTES, MAX_HOME_SECTIONS } from "./templateTypes.ts";
import {
  convertV1ToV2,
  normalizeSiteTemplateConfig,
  resolveCollectionSectionHref,
  resolveNavigationLinkHref,
  sanitizeSafeImageUrl,
  validateExternalNavUrlStrict,
  validateImageUrlStrict,
  validateSafeHrefStrict,
  validateShopMediaOwnership,
  validateSiteTemplateJson,
} from "./templateValidator.ts";

function cloneBaseTemplate() {
  return JSON.parse(JSON.stringify(PLATFORM_TEMPLATES[0].config));
}

describe("PLATFORM_TEMPLATES library", () => {
  it("contains >= 8 templates with distinct archetypes covering all 5 views and WCAG >= 4.5:1", () => {
    assert.ok(PLATFORM_TEMPLATES.length >= 8, "expected at least 8 platform templates");

    const archetypes = new Set();
    const ids = new Set();

    for (const tpl of PLATFORM_TEMPLATES) {
      assert.ok(!ids.has(tpl.id), `duplicate template id: ${tpl.id}`);
      ids.add(tpl.id);
      archetypes.add(tpl.archetype);

      const json = JSON.stringify(tpl.config, null, 2);
      const res = validateSiteTemplateJson(json);
      assert.equal(
        res.ok,
        true,
        `template ${tpl.id} failed validation: ${JSON.stringify(res.issues)}`
      );
      assert.ok(res.config);

      // Must cover all 5 views: home (sections), catalog, pdp, cart, info
      assert.ok(res.config.sections.length >= 3, `${tpl.id} should define rich home sections`);
      assert.ok(res.config.pages.catalog.layout);
      assert.ok(res.config.pages.pdp.layout);
      assert.ok(res.config.pages.cart.layout);
      assert.ok(res.config.pages.info.layout);

      // WCAG AA >= 4.5:1 across all pairs
      const contrast = checkThemeContrast(res.config.theme, 4.5);
      assert.equal(
        contrast.ok,
        true,
        `template ${tpl.id} failed WCAG contrast: ${JSON.stringify(contrast)}`
      );
    }

    assert.equal(
      archetypes.size,
      PLATFORM_TEMPLATES.length,
      "each platform template must have a distinct layout archetype"
    );
  });
});

describe("XSS, style injection & SVG defense", () => {
  const xssPayloads = [
    "<script>alert(1)</script>",
    "javascript:alert(1)",
    "vbscript:x",
    "data:text/html,<script>alert(1)</script>",
    "onerror=alert(1)",
    "<style>body{color:red}</style>",
    "expression(alert(1))",
    "url(javascript:1)",
    "@import url(x)",
    "<svg onload=alert(1)>",
  ];

  for (const payload of xssPayloads) {
    it(`rejects XSS/style injection payload in text fields: ${payload}`, () => {
      const cfg = cloneBaseTemplate();
      cfg.theme.tagline = payload;
      const res = validateSiteTemplateJson(JSON.stringify(cfg, null, 2));
      assert.equal(res.ok, false, `expected rejection for payload: ${payload}`);
      assert.ok(
        res.issues.some((i) => i.code === "XSS_REJECTED"),
        `expected XSS_REJECTED for ${payload}, got ${JSON.stringify(res.issues)}`
      );
    });
  }

  const dangerousHrefs = ["javascript:alert(1)", "vbscript:x", "data:text/html,<h1>x</h1>"];
  for (const href of dangerousHrefs) {
    it(`rejects dangerous href protocol: ${href}`, () => {
      assert.ok(validateSafeHrefStrict(href) !== null);
      const cfg = cloneBaseTemplate();
      cfg.sections[0].props.cta_href = href;
      const res = validateSiteTemplateJson(JSON.stringify(cfg, null, 2));
      assert.equal(res.ok, false);
      assert.ok(res.issues.some((i) => i.code === "UNSAFE_URL"));
    });
  }

  const svgUrls = [
    "/icons/logo.svg",
    "https://cdn.example.com/a.SVG?x=1",
    "/a.svgz",
    "data:image/svg+xml,<svg/>",
  ];

  for (const svgUrl of svgUrls) {
    it(`rejects SVG image URL: ${svgUrl}`, () => {
      assert.ok(validateImageUrlStrict(svgUrl) !== null);
      assert.equal(sanitizeSafeImageUrl(svgUrl), "");

      const cfg = cloneBaseTemplate();
      cfg.theme.logo_url = svgUrl;
      const res = validateSiteTemplateJson(JSON.stringify(cfg, null, 2));
      assert.equal(res.ok, false);
      assert.ok(res.issues.some((i) => i.code === "UNSAFE_IMAGE_URL"));
    });
  }
});

describe("SSRF defense on image URLs", () => {
  const ssrfUrls = [
    "https://127.0.0.1/a.png",
    "https://localhost/a.png",
    "https://169.254.169.254/latest/meta-data",
    "https://10.0.0.1/a.png",
    "https://192.168.1.1/a.png",
    "https://172.16.0.1/a.png",
    "https://[::1]/a.png",
    "https://[::ffff:127.0.0.1]/a.png",
    "https://metadata.google.internal/a.png",
    "https://redis.internal/a.png",
    "https://2130706433/a.png",
    "https://intranet/a.png",
  ];

  for (const badUrl of ssrfUrls) {
    it(`blocks SSRF image target: ${badUrl}`, () => {
      assert.ok(validateImageUrlStrict(badUrl) !== null, `should block ${badUrl}`);
      assert.equal(sanitizeSafeImageUrl(badUrl), "");

      const cfg = cloneBaseTemplate();
      cfg.theme.banner_url = badUrl;
      const res = validateSiteTemplateJson(JSON.stringify(cfg, null, 2));
      assert.equal(res.ok, false);
      assert.ok(res.issues.some((i) => i.code === "UNSAFE_IMAGE_URL"));
    });
  }

  it("allows safe public https and single-slash relative raster images", () => {
    assert.equal(validateImageUrlStrict("/banners/vietnam-workshop.jpg"), null);
    assert.equal(validateImageUrlStrict("https://cdn.nexusmart.vn/assets/hero.webp"), null);
    assert.equal(
      sanitizeSafeImageUrl("https://cdn.nexusmart.vn/assets/hero.webp"),
      "https://cdn.nexusmart.vn/assets/hero.webp"
    );
  });
});

describe("Structural limits & parser hardening", () => {
  it("rejects payload larger than 128 KiB", () => {
    const huge = `{"padding":"${"a".repeat(MAX_CONFIG_BYTES + 100)}"}`;
    const res = validateSiteTemplateJson(huge);
    assert.equal(res.ok, false);
    assert.ok(res.issues.some((i) => i.code === "CONFIG_TOO_LARGE"));
  });

  it("rejects JSON nesting depth > 8", () => {
    const deep = '{"a":{"b":{"c":{"d":{"e":{"f":{"g":{"h":{"i":1}}}}}}}}}';
    const res = validateSiteTemplateJson(deep);
    assert.equal(res.ok, false);
    assert.ok(res.issues.some((i) => i.code === "MAX_DEPTH_EXCEEDED"));
  });

  it("rejects duplicate keys in the same JSON object", () => {
    const cfg = cloneBaseTemplate();
    const formatted = JSON.stringify(cfg, null, 2).replace(
      '"template_id": "minimal-fashion",',
      '"template_id": "minimal-fashion",\n  "template_id": "editorial",'
    );
    const res = validateSiteTemplateJson(formatted);
    assert.equal(res.ok, false);
    assert.ok(res.issues.some((i) => i.code === "DUPLICATE_KEY"));
  });

  it("rejects unknown fields strictly", () => {
    const cfg = cloneBaseTemplate();
    cfg.unexpected_root_field = true;
    const res = validateSiteTemplateJson(JSON.stringify(cfg, null, 2));
    assert.equal(res.ok, false);
    assert.ok(res.issues.some((i) => i.code === "UNKNOWN_FIELD"));
  });

  it("rejects trailing tokens after root JSON object", () => {
    const cfg = cloneBaseTemplate();
    const res = validateSiteTemplateJson(`${JSON.stringify(cfg)} {"extra":1}`);
    assert.equal(res.ok, false);
    assert.ok(res.issues.some((i) => i.code === "TRAILING_TOKEN"));
  });

  it("rejects > 20 home sections", () => {
    const cfg = cloneBaseTemplate();
    while (cfg.sections.length <= MAX_HOME_SECTIONS) {
      cfg.sections.push({
        id: `extra-sec-${cfg.sections.length}`,
        type: "text",
        visible: true,
        props: { title: "Mục thêm", body: "Nội dung kiểm thử giới hạn section." },
      });
    }
    const res = validateSiteTemplateJson(JSON.stringify(cfg, null, 2));
    assert.equal(res.ok, false);
    assert.ok(res.issues.some((i) => i.code === "TOO_MANY_SECTIONS"));
  });

  it("rejects > 12 blocks in a section", () => {
    const cfg = cloneBaseTemplate();
    cfg.sections[0].blocks = Array.from({ length: MAX_BLOCKS_PER_SECTION + 1 }, (_, i) => ({
      id: `blk-${i}`,
      type: "badge",
      props: { label: `Nhãn ${i + 1}`, tone: "neutral" },
    }));
    const res = validateSiteTemplateJson(JSON.stringify(cfg, null, 2));
    assert.equal(res.ok, false);
    assert.ok(res.issues.some((i) => i.code === "TOO_MANY_BLOCKS"));
  });
});

describe("Line & column diagnostic accuracy", () => {
  it("reports exact 1-based line and column for schema & security errors", () => {
    const cfg = cloneBaseTemplate();
    cfg.theme.bg_color = "not-a-hex";
    cfg.sections[0].props.title = "<script>alert(1)</script>";
    const formatted = JSON.stringify(cfg, null, 2);
    const lines = formatted.split("\n");

    const bgLineIdx = lines.findIndex((l) => l.includes('"bg_color"'));
    const titleLineIdx = lines.findIndex((l) => l.includes('"<script>alert(1)</script>"'));
    assert.ok(bgLineIdx >= 0 && titleLineIdx >= 0);

    const res = validateSiteTemplateJson(formatted);
    assert.equal(res.ok, false);

    const bgIssue = res.issues.find((i) => i.path === "theme.bg_color");
    assert.ok(bgIssue, "expected theme.bg_color issue");
    assert.equal(bgIssue.line, bgLineIdx + 1);
    assert.equal(bgIssue.column, lines[bgLineIdx].indexOf('"bg_color"') + 1);

    const xssIssue = res.issues.find((i) => i.path === "sections[0].props.title");
    assert.ok(xssIssue, "expected sections[0].props.title XSS issue");
    assert.equal(xssIssue.line, titleLineIdx + 1);
    assert.equal(xssIssue.column, lines[titleLineIdx].indexOf('"title"') + 1);
  });
});

describe("Legacy v1 -> v2 conversion for all 4 seeded sites", () => {
  const seededV1Sites = [
    {
      subdomain: "bach-dang",
      config: {
        theme: {
          bg_color: "#F8F6F1",
          surface_color: "#FFFFFF",
          text_color: "#182026",
          accent_color: "#1D4ED8",
          accent_text_color: "#FFFFFF",
          font_family: "work-sans",
          logo_url: "/banners/vietnam-workshop.jpg",
          banner_url: "/banners/campaign-everyday.jpg",
          brand_name: "Xưởng Dệt Bạch Đằng",
          tagline: "Áo thun cotton Compact 220gsm và trang phục cơ bản từ xưởng dệt Hải Phòng.",
        },
        sections: [
          {
            id: "hero-bd",
            type: "hero",
            visible: true,
            props: {
              eyebrow: "Xưởng Dệt Hải Phòng",
              title: "Cotton Compact 220gsm giữ phom bền bỉ",
              subtitle: "Sản xuất trực tiếp tại xưởng Bạch Đằng, giao nhanh toàn quốc.",
              image_url: "/banners/campaign-everyday.jpg",
              cta_label: "Xem sản phẩm",
              cta_href: "/products",
            },
          },
          {
            id: "featured-bd",
            type: "featured_products",
            visible: true,
            props: { title: "Sản phẩm bán chạy", limit: 8 },
          },
          {
            id: "policies-bd",
            type: "policies",
            visible: true,
            props: {
              title: "Cam kết xưởng",
              items: [{ heading: "Đổi size 45 ngày", detail: "Hỗ trợ đổi cỡ tận nhà hai chiều." }],
            },
          },
        ],
      },
    },
    {
      subdomain: "sai-gon",
      config: {
        theme: {
          bg_color: "#14181C",
          surface_color: "#1E242B",
          text_color: "#F4F6F8",
          accent_color: "#D97706",
          accent_text_color: "#111418",
          font_family: "be-vietnam-pro",
          logo_url: "/banners/campaign-running.jpg",
          banner_url: "/banners/campaign-running.jpg",
          brand_name: "Sài Gòn Active Wear",
          tagline: "Trang phục thể thao Dry-Fit thoát ẩm nhanh cho chạy bộ và phòng tập.",
        },
        sections: [
          {
            id: "hero-sg",
            type: "hero",
            visible: true,
            props: {
              title: "Đồ tập Dry-Fit siêu nhẹ cho khí hậu nhiệt đới",
              image_url: "/banners/campaign-running.jpg",
              cta_label: "Chọn đồ tập",
              cta_href: "/products",
            },
          },
          {
            id: "vouchers-sg",
            type: "voucher_strip",
            visible: true,
            props: { title: "Mã ưu đãi Sài Gòn Active", limit: 4 },
          },
        ],
      },
    },
    {
      subdomain: "da-nang",
      config: {
        theme: {
          bg_color: "#EEF2EA",
          surface_color: "#FFFFFF",
          text_color: "#1A2B22",
          accent_color: "#3F6B4F",
          accent_text_color: "#FFFFFF",
          font_family: "ibm-plex-sans",
          logo_url: "/banners/campaign-green-fiber.jpg",
          banner_url: "/banners/campaign-green-fiber.jpg",
          brand_name: "Sợi Xanh Đà Nẵng",
          tagline: "Chất liệu linen, bamboo và modal tự nhiên thoáng mát quanh năm.",
        },
        sections: [
          {
            id: "hero-dn",
            type: "hero",
            visible: true,
            props: {
              title: "Sợi tự nhiên thoáng nhẹ cho ngày nắng miền Trung",
              image_url: "/banners/campaign-green-fiber.jpg",
              cta_label: "Khám phá chất liệu",
              cta_href: "/products",
            },
          },
          {
            id: "text-dn",
            type: "text",
            visible: true,
            props: {
              title: "Triết lý sợi lành tính",
              body: "Ưu tiên sợi tái tạo và quy trình nhuộm ít nước để bảo vệ làn da.",
              align: "left",
            },
          },
        ],
      },
    },
    {
      subdomain: "ha-noi",
      config: {
        theme: {
          bg_color: "#2B1A1E",
          surface_color: "#3A2429",
          text_color: "#F7F3EE",
          accent_color: "#E9B949",
          accent_text_color: "#1C1114",
          font_family: "plus-jakarta-sans",
          logo_url: "/banners/fabric-closeup.jpg",
          banner_url: "/banners/campaign-office.jpg",
          brand_name: "Dệt Kim Hà Nội",
          tagline: "Áo polo dệt kim, jogger nỉ chân cua và tất cotton gân theo tay nghề miền Bắc.",
        },
        sections: [
          {
            id: "hero-hn",
            type: "hero",
            visible: true,
            props: {
              title: "Dệt kim chuẩn phom từ tay nghề Hà Nội",
              image_url: "/banners/campaign-office.jpg",
              cta_label: "Xem bộ sưu tập",
              cta_href: "/products",
            },
          },
          {
            id: "banner-hn",
            type: "banner",
            visible: true,
            props: {
              title: "Bộ sưu tập Thu Đông dệt kim",
              cta_label: "Khám phá ngay",
              cta_href: "/products",
            },
          },
        ],
      },
    },
  ];

  for (const seed of seededV1Sites) {
    it(`converts legacy v1 config for ${seed.subdomain} cleanly to canonical v2`, () => {
      const converted = convertV1ToV2(JSON.stringify(seed.config, null, 2));
      assert.equal(
        converted.ok,
        true,
        `${seed.subdomain} v1->v2 failed: ${JSON.stringify(converted.issues)}`
      );
      assert.ok(converted.config);
      assert.equal(converted.config.schema_version, 2);
      assert.equal(converted.config.template_id, "legacy-v1");
      assert.equal(converted.config.theme.brand_name, seed.config.theme.brand_name);
      assert.equal(converted.config.theme.font_family, seed.config.theme.font_family);
      assert.equal(converted.config.theme.bg_color, seed.config.theme.bg_color);
      assert.equal(converted.config.theme.accent_color, seed.config.theme.accent_color);
      assert.equal(converted.config.sections.length, seed.config.sections.length);
      assert.ok(converted.config.layout.archetype);
      assert.ok(converted.config.pages.catalog.layout);
      assert.ok(converted.config.pages.pdp.layout);
      assert.ok(converted.config.pages.cart.layout);
      assert.ok(converted.config.pages.info.layout);

      // Re-validating the converted v2 JSON must pass cleanly as v2
      const roundTrip = validateSiteTemplateJson(JSON.stringify(converted.config, null, 2));
      assert.equal(roundTrip.ok, true, `${seed.subdomain} v2 round-trip failed`);

      // normalizeSiteTemplateConfig preserves everything without throwing
      const normalized = normalizeSiteTemplateConfig(seed.config, seed.config.theme.brand_name);
      assert.ok(normalized);
      assert.equal(normalized.theme.brand_name, seed.config.theme.brand_name);
      assert.equal(normalized.sections.length, seed.config.sections.length);
    });
  }
});

describe("Wave 2 ConfigV2 navigation & seo parity with Go validator", () => {
  it("accepts valid header links, footer columns (with optional column id), and seo metadata", () => {
    const cfg = cloneBaseTemplate();
    cfg.navigation = {
      header: [
        { id: "h-1", label: "Sản phẩm", kind: "builtin", target: "/products" },
        { id: "h-2", label: "Bộ sưu tập", kind: "collection", target: "gom-tuyen-chon" },
        { id: "h-3", label: "Bảo quản", kind: "page", target: "huong-dan-bao-quan" },
        { id: "h-4", label: "Bình hoa", kind: "product", target: "binh-hoa-men-ngoc" },
        {
          id: "h-5",
          label: "Blog gốm",
          kind: "external",
          target: "https://example.com/blog",
          open_in_new_tab: true,
        },
      ],
      footer_columns: [
        {
          id: "col-support",
          title: "Hỗ trợ",
          links: [
            { id: "f-1", label: "Giới thiệu", kind: "page", target: "about" },
            { id: "f-2", label: "Chính sách", kind: "page", target: "policies" },
            { id: "f-3", label: "Tra cứu đơn", kind: "builtin", target: "/track-order" },
          ],
        },
      ],
    };
    cfg.seo = {
      meta_title: "Gốm Bát Tràng Chính Hãng",
      meta_description: "Sản phẩm gốm thủ công, minh bạch tồn kho và giao toàn quốc.",
      og_image_url: "/banners/vietnam-workshop.jpg",
    };

    const res = validateSiteTemplateJson(JSON.stringify(cfg, null, 2));
    assert.equal(res.ok, true, `unexpected issues: ${JSON.stringify(res.issues)}`);
    assert.equal(res.config?.navigation?.header.length, 5);
    assert.equal(res.config?.navigation?.footer_columns.length, 1);
    assert.equal(res.config?.seo?.meta_title, "Gốm Bát Tràng Chính Hãng");
    assert.equal(res.config?.seo?.og_image_url, "/banners/vietnam-workshop.jpg");
  });

  it("rejects navigation limits, invalid targets, duplicate IDs, http://, and SSRF hosts", () => {
    const tooManyHeader = cloneBaseTemplate();
    tooManyHeader.navigation = {
      header: Array.from({ length: 9 }, (_, i) => ({
        id: `nav-${i}`,
        label: `Mục ${i}`,
        kind: "builtin",
        target: "/products",
      })),
    };
    assert.equal(validateSiteTemplateJson(tooManyHeader).ok, false);

    const dupIds = cloneBaseTemplate();
    dupIds.navigation = {
      header: [
        { id: "dup", label: "A", kind: "builtin", target: "/products" },
        { id: "dup", label: "B", kind: "builtin", target: "/about" },
      ],
    };
    const dupRes = validateSiteTemplateJson(dupIds);
    assert.equal(dupRes.ok, false);
    assert.ok(dupRes.issues.some((i) => i.code === "DUPLICATE_ID"));

    const emptyFooterCol = cloneBaseTemplate();
    emptyFooterCol.navigation = {
      footer_columns: [{ title: "Rỗng", links: [] }],
    };
    assert.equal(validateSiteTemplateJson(emptyFooterCol).ok, false);

    const badBuiltin = cloneBaseTemplate();
    badBuiltin.navigation = {
      header: [{ id: "h1", label: "Admin", kind: "builtin", target: "/admin" }],
    };
    assert.equal(validateSiteTemplateJson(badBuiltin).ok, false);

    for (const badExt of [
      "http://example.com",
      "/relative-path",
      "javascript:alert(1)",
      "https://user:pass@example.com",
      "https://127.0.0.1/admin",
      "https://localhost/internal",
      "https://169.254.169.254/latest/meta-data",
      "https://metadata.google.internal/x",
    ]) {
      assert.notEqual(
        validateExternalNavUrlStrict(badExt),
        null,
        `expected external URL rejected: ${badExt}`
      );
      const extCfg = cloneBaseTemplate();
      extCfg.navigation = {
        header: [{ id: "ext-1", label: "Ngoài", kind: "external", target: badExt }],
      };
      assert.equal(validateSiteTemplateJson(extCfg).ok, false);
    }
  });

  it("rejects SEO length overflows, XSS payloads, SVG, and SSRF og_image_url", () => {
    const longTitle = cloneBaseTemplate();
    longTitle.seo = { meta_title: "a".repeat(71) };
    assert.equal(validateSiteTemplateJson(longTitle).ok, false);

    const longDesc = cloneBaseTemplate();
    longDesc.seo = { meta_description: "a".repeat(161) };
    assert.equal(validateSiteTemplateJson(longDesc).ok, false);

    const xssSeo = cloneBaseTemplate();
    xssSeo.seo = { meta_title: "<script>alert(1)</script>" };
    const xssRes = validateSiteTemplateJson(xssSeo);
    assert.equal(xssRes.ok, false);
    assert.ok(xssRes.issues.some((i) => i.code === "XSS_REJECTED"));

    const svgSeo = cloneBaseTemplate();
    svgSeo.seo = { og_image_url: "/icons/logo.svg" };
    assert.equal(validateSiteTemplateJson(svgSeo).ok, false);

    const ssrfSeo = cloneBaseTemplate();
    ssrfSeo.seo = { og_image_url: "https://169.254.169.254/latest/meta-data" };
    assert.equal(validateSiteTemplateJson(ssrfSeo).ok, false);
  });

  it("resolves navigation link hrefs and enforces /media/shops/<own_shop_id>/ ownership", () => {
    assert.deepEqual(resolveNavigationLinkHref({ kind: "page", target: "about" }), {
      href: "/about",
      external: false,
    });
    assert.deepEqual(resolveNavigationLinkHref({ kind: "page", target: "policies" }), {
      href: "/policies",
      external: false,
    });
    assert.deepEqual(resolveNavigationLinkHref({ kind: "page", target: "huong-dan-bao-quan" }), {
      href: "/pages/huong-dan-bao-quan",
      external: false,
    });
    assert.deepEqual(resolveNavigationLinkHref({ kind: "collection", target: "gom-tuyen-chon" }), {
      href: "/collections/gom-tuyen-chon",
      external: false,
    });
    assert.deepEqual(resolveNavigationLinkHref({ kind: "product", target: "binh-gom-xanh" }), {
      href: "/products/binh-gom-xanh",
      external: false,
    });
    assert.deepEqual(
      resolveNavigationLinkHref({ kind: "external", target: "https://example.com" }),
      {
        href: "https://example.com",
        external: true,
      }
    );
    assert.equal(resolveNavigationLinkHref({ kind: "builtin", target: "/seller" }), null);
    assert.equal(
      resolveNavigationLinkHref({ kind: "external", target: "http://example.com" }),
      null
    );

    const sha = "a".repeat(64);
    assert.equal(validateShopMediaOwnership(`/media/shops/shop-1/${sha}.jpg`, "shop-1"), null);
    assert.notEqual(validateShopMediaOwnership(`/media/shops/shop-2/${sha}.jpg`, "shop-1"), null);
    assert.notEqual(
      validateShopMediaOwnership(`/media/shops/shop-1/../shop-2/${sha}.jpg`, "shop-1"),
      null
    );
    assert.equal(validateShopMediaOwnership("/banners/vietnam-workshop.jpg", "shop-1"), null);
  });

  it("F-01: resolveCollectionSectionHref links to /collections/<slug> only when public collection exists", () => {
    const loaded = {
      "bst-mua-he": [{ id: "p1" }],
      "bst-rong": [],
    };
    // Existing public collection (with products or empty array) -> /collections/<slug>
    assert.equal(
      resolveCollectionSectionHref("bst-mua-he", "ao-thun", loaded),
      "/collections/bst-mua-he"
    );
    assert.equal(
      resolveCollectionSectionHref("BST-MUA-HE", "ao-thun", loaded),
      "/collections/bst-mua-he"
    );
    assert.equal(
      resolveCollectionSectionHref("bst-rong", "ao-thun", loaded),
      "/collections/bst-rong"
    );

    // Missing/unpublished collection slug -> falls back to category_slug or /products (never 404)
    assert.equal(
      resolveCollectionSectionHref("khong-ton-tai", "ao-thun", loaded),
      "/products?cat=ao-thun"
    );
    assert.equal(resolveCollectionSectionHref("khong-ton-tai", "", loaded), "/products");
    assert.equal(
      resolveCollectionSectionHref("khong-ton-tai", "ao-thun", undefined),
      "/products?cat=ao-thun"
    );
    assert.equal(resolveCollectionSectionHref("toString", undefined, loaded), "/products");
    assert.equal(
      resolveCollectionSectionHref("", "quan-short", loaded),
      "/products?cat=quan-short"
    );
    assert.equal(resolveCollectionSectionHref("", "", loaded), "/products");
  });
});

describe("G4: seller-facing validator messages avoid internal technical jargon", () => {
  const FORBIDDEN_JARGON_RE =
    /\b(schema|pdp|props|settings|CTA|theme|HTML|CSS|IP|JSON|byte|slug)\b|layout\.slots|on\*=|\bdata:/i;

  it("produces jargon-free messages across parser, schema, color, navigation, and XSS errors while keeping codes", () => {
    const cases = [
      {
        label: "syntax unclosed string",
        input: '{"a": "unterminated',
        expectedCode: "JSON_SYNTAX",
      },
      { label: "syntax bad number", input: '{"a": 1.}', expectedCode: "JSON_SYNTAX" },
      { label: "syntax trailing token", input: "{} extra", expectedCode: "TRAILING_TOKEN" },
      {
        label: "max depth",
        input: '{"a":{"b":{"c":{"d":{"e":{"f":{"g":{"h":{"i":1}}}}}}}}}',
        expectedCode: "MAX_DEPTH_EXCEEDED",
      },
      {
        label: "duplicate key",
        input: '{"a":1,"a":2}',
        expectedCode: "DUPLICATE_KEY",
      },
      {
        label: "oversized config",
        input: `{"a":"${"x".repeat(MAX_CONFIG_BYTES + 16)}"}`,
        expectedCode: "CONFIG_TOO_LARGE",
      },
      {
        label: "missing v2 root blocks + bad color + unknown field",
        input: JSON.stringify({
          schema_version: 2,
          template_id: "minimal-fashion",
          unknown_key: 1,
          theme: { bg_color: "red" },
          navigation: "bad",
          seo: "bad",
        }),
        expectedCode: "UNKNOWN_FIELD",
      },
      {
        label: "missing pages.pdp + bad section props/settings/blocks + missing cta href",
        input: JSON.stringify({
          ...cloneBaseTemplate(),
          layout: { ...cloneBaseTemplate().layout, slots: "bad" },
          pages: { ...cloneBaseTemplate().pages, pdp: null },
          sections: [
            {
              id: "s1",
              type: "text",
              visible: true,
              settings: "bad",
              props: "bad",
              blocks: [{ id: "b1", type: "cta", props: { label: "Mua", href: "" } }],
            },
          ],
          navigation: {
            header: [{ id: "n1", label: "Trang", kind: "page", target: "INVALID SLUG!" }],
            footer_columns: ["bad"],
          },
        }),
        expectedCode: "REQUIRED",
      },
      {
        label: "XSS/CSS/HTML payloads",
        input: JSON.stringify({
          ...cloneBaseTemplate(),
          theme: {
            ...cloneBaseTemplate().theme,
            tagline: "onerror=alert(1)",
            brand_name: "expression(1)",
          },
        }),
        expectedCode: "XSS_REJECTED",
      },
    ];

    for (const tc of cases) {
      const res = validateSiteTemplateJson(tc.input);
      assert.equal(res.ok, false, `${tc.label} should fail`);
      assert.ok(
        res.issues.some((i) => i.code === tc.expectedCode),
        `${tc.label}: expected code ${tc.expectedCode}, got ${JSON.stringify(res.issues)}`
      );
      for (const issue of res.issues) {
        assert.equal(
          FORBIDDEN_JARGON_RE.test(issue.message),
          false,
          `${tc.label} (${issue.path}/${issue.code}): unexpected jargon in "${issue.message}"`
        );
      }
    }

    const extIpErr = validateExternalNavUrlStrict("https://127.0.0.1/test");
    assert.ok(extIpErr);
    assert.equal(FORBIDDEN_JARGON_RE.test(extIpErr), false, `unexpected jargon in "${extIpErr}"`);
  });
});
