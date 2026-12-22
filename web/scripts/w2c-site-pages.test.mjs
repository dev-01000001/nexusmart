// Run: node --test web/scripts/w2c-site-pages.test.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { createDefaultSiteConfig } from "../src/lib/site/types.ts";
import { buildSiteMetadata, buildSitePageMetadata } from "../src/lib/site/seo.ts";

const WEB_ROOT = path.resolve(import.meta.dirname, "..");

function readWebFile(relPath) {
  return fs.readFileSync(path.join(WEB_ROOT, relPath), "utf8");
}

describe("Wave 2-C SEO helpers (homepage config.seo & site_pages metadata)", () => {
  it("applies homepage config.seo meta_title, meta_description, and og_image_url to openGraph & twitter", () => {
    const cfg = createDefaultSiteConfig("Xưởng Gốm Bát Tràng");
    cfg.seo = {
      meta_title: "Gốm Bát Tràng Thủ Công Chính Hãng",
      meta_description: "Sản phẩm gốm men rạn và men ngọc giao hàng toàn quốc.",
      og_image_url: "/media/shops/shop-1/" + "a".repeat(64) + ".jpg",
    };

    const meta = buildSiteMetadata({
      config: cfg,
      siteOrigin: "https://gom-bat-trang.nexusmart.vn",
      pathname: "/",
    });

    assert.deepEqual(meta.title, { absolute: "Gốm Bát Tràng Thủ Công Chính Hãng" });
    assert.equal(meta.description, "Sản phẩm gốm men rạn và men ngọc giao hàng toàn quốc.");
    assert.equal(meta.alternates?.canonical, "https://gom-bat-trang.nexusmart.vn/");

    const expectedOgImg = `https://gom-bat-trang.nexusmart.vn/media/shops/shop-1/${"a".repeat(64)}.jpg`;
    assert.deepEqual(meta.openGraph?.images, [{ url: expectedOgImg }]);
    assert.equal(meta.twitter?.card, "summary_large_image");
    assert.deepEqual(meta.twitter?.images, [expectedOgImg]);
  });

  it("drops unsafe or SVG og_image_url values defensively", () => {
    const cfg = createDefaultSiteConfig("Xưởng Gốm");
    cfg.seo = {
      meta_title: "Gốm",
      og_image_url: "https://cdn.example.com/evil.svg",
    };
    const meta = buildSiteMetadata({
      config: cfg,
      siteOrigin: "https://gom.nexusmart.vn",
      pathname: "/",
    });
    assert.equal(meta.openGraph?.images, undefined);
    assert.equal(meta.twitter?.card, "summary");
  });

  it("builds site page metadata preferring page SEO fields with site-own canonical", () => {
    const cfg = createDefaultSiteConfig("Xưởng Gốm Bát Tràng");
    cfg.seo = {
      meta_title: "Trang chủ Gốm",
      meta_description: "Mô tả trang chủ",
      og_image_url: "/banners/vietnam-workshop.jpg",
    };

    const meta = buildSitePageMetadata({
      config: cfg,
      page: {
        title: "Hướng dẫn bảo quản",
        meta_title: "Cách bảo quản gốm thủ công bền đẹp",
        meta_description: "Các bước vệ sinh và bảo quản đồ gốm không bị nứt men.",
        og_image_url: "https://cdn.nexusmart.vn/care.webp",
      },
      siteOrigin: "https://gom.nexusmart.vn",
      pathname: "/pages/huong-dan-bao-quan",
    });

    assert.deepEqual(meta.title, { absolute: "Cách bảo quản gốm thủ công bền đẹp" });
    assert.equal(meta.description, "Các bước vệ sinh và bảo quản đồ gốm không bị nứt men.");
    assert.equal(meta.alternates?.canonical, "https://gom.nexusmart.vn/pages/huong-dan-bao-quan");
    assert.deepEqual(meta.openGraph?.images, [{ url: "https://cdn.nexusmart.vn/care.webp" }]);

    // Fallback when page has no explicit meta_title
    const fallbackMeta = buildSitePageMetadata({
      config: cfg,
      page: { title: "Giới thiệu" },
      siteOrigin: "https://gom.nexusmart.vn",
      pathname: "/about",
    });
    assert.equal(fallbackMeta.title, "Giới thiệu · Xưởng Gốm Bát Tràng");
    assert.equal(fallbackMeta.alternates?.canonical, "https://gom.nexusmart.vn/about");
  });
});

describe("Wave 2-C structural, security, and performance invariants", () => {
  it("keeps storefront files free of dangerouslySetInnerHTML and barrel imports", () => {
    const siteFiles = [
      "src/features/site/SiteContentBlocks.tsx",
      "src/features/site/SiteShell.tsx",
      "src/features/site/SiteChrome.tsx",
      "src/features/site/shell/SiteMobileDrawer.tsx",
      "src/app/(site)/s/[host]/pages/[slug]/page.tsx",
      "src/app/(site)/s/[host]/about/page.tsx",
      "src/app/(site)/s/[host]/policies/page.tsx",
    ];
    for (const rel of siteFiles) {
      const src = readWebFile(rel);
      assert.equal(
        src.includes("dangerouslySetInnerHTML"),
        false,
        `forbidden HTML injection in ${rel}`
      );
      assert.equal(
        /from\s+["']@\/components\/app["']/.test(src),
        false,
        `forbidden @/components/app barrel import in ${rel}`
      );
      assert.equal(
        /from\s+["']@\/features\/site["']/.test(src),
        false,
        `forbidden @/features/site barrel import in ${rel}`
      );
    }
  });

  it("enforces rel=noopener noreferrer on external nav links in chrome and drawer", () => {
    for (const rel of [
      "src/features/site/SiteShell.tsx",
      "src/features/site/SiteChrome.tsx",
      "src/features/site/shell/SiteMobileDrawer.tsx",
    ]) {
      const src = readWebFile(rel);
      assert.ok(src.includes('rel="noopener noreferrer"'), `missing noopener noreferrer in ${rel}`);
    }
  });

  it("redirects /pages/about and /pages/policies with permanentRedirect (308)", () => {
    const src = readWebFile("src/app/(site)/s/[host]/pages/[slug]/page.tsx");
    assert.ok(src.includes('permanentRedirect("/about")'));
    assert.ok(src.includes('permanentRedirect("/policies")'));
  });

  it("enforces auth, tenant isolation, and cache revalidation on all 6 BFF routes", () => {
    const sellerList = readWebFile("src/app/api/seller/site/pages/route.ts");
    assert.ok(sellerList.includes("assertSellerSession"));

    const sellerItem = readWebFile("src/app/api/seller/site/pages/[id]/route.ts");
    assert.ok(sellerItem.includes("assertSellerSession"));
    assert.ok(sellerItem.includes("assertValidId"));
    assert.ok(sellerItem.includes("revalidateSellerSitePagesCache"));

    const sellerPub = readWebFile("src/app/api/seller/site/pages/[id]/publish/route.ts");
    assert.ok(sellerPub.includes("assertSellerSession"));
    assert.ok(sellerPub.includes("revalidateSellerSitePagesCache"));

    const sellerUnpub = readWebFile("src/app/api/seller/site/pages/[id]/unpublish/route.ts");
    assert.ok(sellerUnpub.includes("assertSellerSession"));
    assert.ok(sellerUnpub.includes("revalidateSellerSitePagesCache"));

    const pubList = readWebFile("src/app/api/site-pages/route.ts");
    assert.ok(pubList.includes("requireRequestSite"));
    assert.ok(pubList.includes('auth: "none"'));

    const pubSlug = readWebFile("src/app/api/site-pages/[slug]/route.ts");
    assert.ok(pubSlug.includes("requireRequestSite"));
    assert.ok(pubSlug.includes('auth: "none"'));
  });

  it("removes hardcoded collection_slug sample from siteEditorUtils and wires navigation & seo tabs", () => {
    const utilsSrc = readWebFile("src/features/seller/site/siteEditorUtils.ts");
    assert.equal(utilsSrc.includes("co-ban-hang-ngay"), false);

    const editorSrc = readWebFile("src/features/seller/site/SellerSiteEditorClient.tsx");
    assert.ok(editorSrc.includes('value="navigation"'));
    assert.ok(editorSrc.includes('value="seo"'));
    assert.ok(editorSrc.includes("Điều hướng"));
    assert.ok(editorSrc.includes("<SiteNavigationEditor"));
    assert.ok(editorSrc.includes("<SiteSeoEditor"));
  });
});
