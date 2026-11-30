// Run: node --test web/src/features/seller/site/pages/pageBlockUtils.test.mjs
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MAX_PAGE_BLOCKS,
  PAGE_BLOCK_ID_RE,
  SITE_PAGE_BLOCK_ORDER,
  cleanPageBlocksPayload,
  createDefaultPageBlock,
  ensurePageBlockIds,
  getPublicPathForPageSlug,
  slugifyPageTitle,
  validatePageSlugClient,
  validateSitePageDraftClient,
} from "./pageBlockUtils.ts";

describe("Site page slug normalization & reserved slug protection", () => {
  it("slugifies Vietnamese titles cleanly", () => {
    assert.equal(slugifyPageTitle("Hướng dẫn bảo quản"), "huong-dan-bao-quan");
    assert.equal(slugifyPageTitle("Đổi trả & Bảo hành 2026!"), "doi-tra-bao-hanh-2026");
  });

  it("allows valid slugs and system slugs while blocking reserved route & infra slugs", () => {
    assert.equal(validatePageSlugClient("huong-dan-bao-quan"), null);
    assert.equal(validatePageSlugClient("about"), null);
    assert.equal(validatePageSlugClient("policies"), null);

    for (const reserved of [
      "products",
      "collections",
      "pages",
      "search",
      "flash-sale",
      "vouchers",
      "cart",
      "checkout",
      "orders",
      "track-order",
      "account",
      "login",
      "register",
      "api",
      "s",
      "seller",
      "admin",
      "media",
      "robots",
      "sitemap",
      "new",
      "edit",
    ]) {
      const err = validatePageSlugClient(reserved);
      assert.ok(
        err && err.includes("trùng với trang hệ thống"),
        `expected reserved blocked: ${reserved}`
      );
    }

    assert.notEqual(validatePageSlugClient(""), null);
    assert.notEqual(validatePageSlugClient("co_gach_duoi"), null);
    assert.notEqual(validatePageSlugClient("-leading"), null);
    assert.notEqual(validatePageSlugClient("a".repeat(81)), null);
  });

  it("resolves canonical public path for system and custom pages", () => {
    assert.equal(getPublicPathForPageSlug("about"), "/about");
    assert.equal(getPublicPathForPageSlug("policies"), "/policies");
    assert.equal(getPublicPathForPageSlug("huong-dan-bao-quan"), "/pages/huong-dan-bao-quan");
  });
});

describe("5-block ADR-0001 page editor helpers & strict validation", () => {
  it("creates unique ^[a-z0-9-]{1,40}$ IDs for all 5 block types and preserves them", () => {
    const ids = new Set();
    const blocks = SITE_PAGE_BLOCK_ORDER.map((type) => {
      const b = createDefaultPageBlock(type, ids);
      assert.match(b.id, PAGE_BLOCK_ID_RE);
      assert.equal(ids.has(b.id), false);
      ids.add(b.id);
      return b;
    });
    assert.equal(blocks.length, 5);

    const backfilled = ensurePageBlockIds([
      { type: "heading", props: { text: "A", level: "h2" } },
      { id: "dup", type: "paragraph", props: { text: "B" } },
      { id: "dup", type: "paragraph", props: { text: "C" } },
    ]);
    assert.equal(new Set(backfilled.map((b) => b.id)).size, 3);
    for (const b of backfilled) {
      assert.match(b.id, PAGE_BLOCK_ID_RE);
    }
  });

  it("validates a complete 5-block draft matching s21 flow", () => {
    const sha = "b".repeat(64);
    const cleaned = cleanPageBlocksPayload([
      { id: "blk-h1", type: "heading", props: { text: "  Cách vệ sinh sản phẩm  ", level: "h2" } },
      {
        id: "blk-p1",
        type: "paragraph",
        props: { text: "Rửa nhẹ bằng nước ấm.\n\nTránh va đập mạnh." },
      },
      {
        id: "blk-l1",
        type: "list",
        props: { style: "bullet", items: ["Lau khô sau khi rửa", "Bảo quản nơi thoáng"] },
      },
      {
        id: "blk-img1",
        type: "image",
        props: {
          image_url: `/media/shops/shop-1/${sha}.webp`,
          alt: "Ảnh hướng dẫn",
          caption: "Minh họa bảo quản gốm",
          aspect: "16:9",
        },
      },
      {
        id: "blk-faq1",
        type: "faq",
        props: {
          title: "Câu hỏi thường gặp",
          items: [{ question: "Có dùng lò vi sóng được không?", answer: "Có, ở mức nhiệt vừa." }],
        },
      },
    ]);

    const res = validateSitePageDraftClient({
      slug: "huong-dan-bao-quan",
      title: "Hướng dẫn bảo quản",
      meta_title: "Hướng dẫn bảo quản gốm thủ công",
      meta_description: "Cách vệ sinh và bảo quản sản phẩm bền đẹp theo thời gian.",
      og_image_url: `/media/shops/shop-1/${sha}.webp`,
      blocks: cleaned,
      shopId: "shop-1",
    });
    assert.equal(res.ok, true, JSON.stringify(res.errors));
  });

  it("blocks XSS, SVG, SSRF, cross-shop media, > 40 blocks, and SEO length overflows", () => {
    const xssRes = validateSitePageDraftClient({
      slug: "test-page",
      title: "Trang thử",
      meta_title: "",
      meta_description: "",
      og_image_url: "",
      blocks: [{ id: "b1", type: "paragraph", props: { text: "<script>alert(1)</script>" } }],
    });
    assert.equal(xssRes.ok, false);

    const svgRes = validateSitePageDraftClient({
      slug: "test-page",
      title: "Trang thử",
      meta_title: "",
      meta_description: "",
      og_image_url: "/evil.svg",
      blocks: [],
    });
    assert.equal(svgRes.ok, false);

    const ssrfRes = validateSitePageDraftClient({
      slug: "test-page",
      title: "Trang thử",
      meta_title: "",
      meta_description: "",
      og_image_url: "",
      blocks: [
        {
          id: "img1",
          type: "image",
          props: {
            image_url: "https://169.254.169.254/latest/meta-data",
            alt: "",
            caption: "",
            aspect: "16:9",
          },
        },
      ],
    });
    assert.equal(ssrfRes.ok, false);

    const sha = "c".repeat(64);
    const crossShopRes = validateSitePageDraftClient({
      slug: "test-page",
      title: "Trang thử",
      meta_title: "",
      meta_description: "",
      og_image_url: `/media/shops/other-shop/${sha}.png`,
      blocks: [],
      shopId: "my-shop",
    });
    assert.equal(crossShopRes.ok, false);

    const tooMany = validateSitePageDraftClient({
      slug: "test-page",
      title: "Trang thử",
      meta_title: "",
      meta_description: "",
      og_image_url: "",
      blocks: Array.from({ length: MAX_PAGE_BLOCKS + 1 }, (_, i) => ({
        id: `b-${i}`,
        type: "paragraph",
        props: { text: "Nội dung" },
      })),
    });
    assert.equal(tooMany.ok, false);

    const longSeo = validateSitePageDraftClient({
      slug: "test-page",
      title: "Trang thử",
      meta_title: "x".repeat(71),
      meta_description: "y".repeat(161),
      og_image_url: "",
      blocks: [],
    });
    assert.equal(longSeo.ok, false);
    assert.ok(longSeo.errors.meta_title);
    assert.ok(longSeo.errors.meta_description);
  });
});
