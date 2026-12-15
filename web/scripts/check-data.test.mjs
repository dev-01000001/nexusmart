// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test web/scripts/check-data.test.mjs
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  DEMO_SHOP_LABEL_PREFIX,
  loadApparelAllowedImageKeys,
  normalizeForModeration,
  validateApparelProductImages,
  validateSeedDataDir,
} from "./check-data.mjs";

function makeValidFixture() {
  const images = {
    "test-shop/logo": {
      source: "pixabay",
      id: 100001,
      page_url: "https://pixabay.com/photos/test-logo-100001/",
      author: "tester",
      license: "Pixabay Content License",
    },
    "test-shop/banner": {
      source: "pixabay",
      id: 100002,
      page_url: "https://pixabay.com/photos/test-banner-100002/",
      author: "tester",
      license: "Pixabay Content License",
    },
    "test-shop/prod-1": {
      source: "pixabay",
      id: 100003,
      page_url: "https://pixabay.com/photos/test-prod-100003/",
      author: "tester",
      license: "Pixabay Content License",
    },
    "test-shop/prod-2": {
      source: "openverse",
      id: "11111111-2222-3333-4444-555555555555",
      download_url: "https://example.org/prod-2.jpg",
      page_url: "https://openverse.org/image/11111111-2222-3333-4444-555555555555",
      author: "tester2",
      license: "cc0",
    },
  };

  const categories = {
    roots: [
      {
        slug: "thu-cong-my-nghe",
        name: "Thủ công mỹ nghệ",
        commission_rate_bps: 500,
        children: [
          { slug: "gom-su-my-nghe", name: "Gốm sứ mỹ nghệ" },
          { slug: "may-tre-dan", name: "Mây tre đan" },
        ],
      },
    ],
  };

  const bannedKeywords = [
    { term: "hàng giả mạo", category: "COUNTERFEIT", action: "BLOCK" },
    { term: "chữa khỏi", category: "MEDICAL_CLAIM", action: "REVIEW" },
  ];

  const shop = {
    slug: "test-gom",
    name: "Gốm Thử Nghiệm",
    subdomain: "test-gom",
    description: `${DEMO_SHOP_LABEL_PREFIX} Cửa hàng gốm nung 1.250 độ C cho bàn trà.`,
    tagline: "Gốm men lam thủ công nung ở 1.250 độ C, giao toàn quốc",
    seller: {
      full_name: "Nguyễn Văn An",
      phone: "0912345678",
      email_local: "test-gom",
    },
    pickup_address: {
      recipient_name: "Xưởng Gốm Thử Nghiệm",
      phone: "0912345678",
      province: "Thành phố Hà Nội",
      ward: "Xã Bát Tràng",
      street: "Số 10 đường Gốm Cổ",
    },
    logo_image: "test-shop/logo",
    banner_image: "test-shop/banner",
    products: [
      {
        key: "binh-hoa-men-lam",
        name: "Bình hoa men lam dáng bầu",
        category_slug: "gom-su-my-nghe",
        description: "Bình hoa gốm đất sét trắng phủ men lam vẽ tay truyền thống.",
        images: ["test-shop/prod-1", "test-shop/prod-2"],
        skus: [
          {
            sku_code: "TG-BH01-M",
            name: "Cỡ vừa 22 cm",
            attributes: { "Kích thước": "Cao 22 cm" },
            price_vnd: 450000,
            stock: 15,
            weight_grams: 950,
            image: "test-shop/prod-1",
          },
        ],
      },
    ],
    collections: [
      {
        slug: "gom-men-lam-tuyen-chon",
        title: "Gốm men lam tuyển chọn",
        description: "Bộ sưu tập bình hoa men lam.",
        cover_image: "test-shop/banner",
        product_keys: ["binh-hoa-men-lam"],
      },
    ],
    vouchers: [
      {
        code: "TESTGOM10",
        name: "Giảm 10% cho đơn gốm từ 300.000₫",
        discount_type: "PERCENT",
        value: 10,
        max_discount_vnd: 50000,
        min_order_vnd: 300000,
        quota: 200,
        days: 365,
      },
      {
        code: "TESTGOM25",
        name: "Giảm 25.000₫ cho đơn từ 200.000₫",
        discount_type: "FIXED",
        value: 25000,
        max_discount_vnd: 25000,
        min_order_vnd: 200000,
        quota: 150,
        days: 365,
      },
    ],
    site: {
      template_key: "editorial",
      config: {
        schema_version: 2,
        template_id: "editorial",
        theme: {
          bg_color: "#F6F4EF",
          surface_color: "#FFFFFF",
          text_color: "#1B2430",
          accent_color: "#1D4E89",
          accent_text_color: "#FFFFFF",
          font_family: "plus-jakarta-sans",
          logo_url: "img:test-shop/logo",
          banner_url: "img:test-shop/banner",
          brand_name: "Gốm Thử Nghiệm",
          tagline: "Gốm men lam thủ công nung 1.250 độ C cho bàn trà",
          radius: "none",
          density: "airy",
        },
        layout: {
          archetype: "editorial",
          header_style: "centered-masthead",
          footer_style: "editorial-cols",
          container_width: "wide",
          card_style: "editorial",
          show_announcement: false,
          announcement_text: "",
          slots: { search: true, chat: true, assistant: true },
        },
        sections: [
          {
            id: "tg-hero",
            type: "hero",
            visible: true,
            variant: "editorial",
            props: {
              eyebrow: "Cửa hàng mẫu",
              title: "Gốm men lam thủ công",
              subtitle: `${DEMO_SHOP_LABEL_PREFIX} Bộ sưu tập bình hoa men lam vẽ tay.`,
              image_url: "img:test-shop/banner",
              cta_label: "Xem sản phẩm",
              cta_href: "/products",
            },
          },
          {
            id: "tg-about",
            type: "text",
            visible: true,
            props: {
              title: "Về xưởng gốm",
              body: `${DEMO_SHOP_LABEL_PREFIX} Ảnh minh hoạ: Pixabay, Openverse.`,
              align: "left",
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
            intro_title: "Danh mục gốm men lam",
            intro_subtitle: "",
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
      },
    },
  };

  const activity = {
    buyers: [
      {
        key: "b01",
        full_name: "Trần Thị Bình",
        email_local: "b01",
        phone: "0987654321",
        coins: 20000,
        address: {
          recipient_name: "Trần Thị Bình",
          phone: "0987654321",
          province: "Thành phố Hà Nội",
          ward: "Phường Hoàn Kiếm",
          street: "Số 12 Hàng Bạc",
        },
      },
    ],
    orders: [
      {
        key: "o01",
        buyer: "b01",
        shop_slug: "test-gom",
        items: [{ sku_code: "TG-BH01-M", quantity: 1 }],
        payment_method: "COD",
        voucher_code: "TESTGOM10",
        target_status: "COMPLETED",
        review: { rating: 5, comment: "Men gốm sáng đẹp, đóng gói rất cẩn thận." },
      },
    ],
    chats: [
      {
        shop_slug: "test-gom",
        buyer: "b01",
        messages: [
          { from: "buyer", text: "Bình cỡ vừa cao 24 cm còn hàng không cửa hàng?" },
          { from: "seller", text: "Sản phẩm hiện còn sẵn kho, đóng gói chống sốc hai lớp." },
        ],
      },
    ],
    moderation_products: [],
  };

  return { images, categories, bannedKeywords, shops: { "test-gom.json": shop }, activity };
}

function withFixtureDir(fixture, fn) {
  const dir = mkdtempSync(join(tmpdir(), "nm-check-data-"));
  try {
    writeFileSync(join(dir, "images.json"), JSON.stringify(fixture.images, null, 2));
    writeFileSync(join(dir, "categories.json"), JSON.stringify(fixture.categories, null, 2));
    writeFileSync(
      join(dir, "banned-keywords.json"),
      JSON.stringify(fixture.bannedKeywords, null, 2)
    );
    mkdirSync(join(dir, "shops"), { recursive: true });
    for (const [fileName, shopData] of Object.entries(fixture.shops)) {
      writeFileSync(join(dir, "shops", fileName), JSON.stringify(shopData, null, 2));
    }
    if (fixture.activity) {
      writeFileSync(join(dir, "activity.json"), JSON.stringify(fixture.activity, null, 2));
    }
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("check:data — tools/seed/data validation", () => {
  it("passes on a valid dataset", () => {
    const fixture = makeValidFixture();
    const res = withFixtureDir(fixture, (dir) => validateSeedDataDir(dir));
    assert.equal(res.ok, true, `Unexpected errors: ${res.errors.join("; ")}`);
    assert.deepEqual(res.errors, []);
  });

  it("rejects image keys missing from images.json (product, sku, logo, collection, site img:)", () => {
    const fixture = makeValidFixture();
    const shop = fixture.shops["test-gom.json"];
    shop.logo_image = "test-shop/missing-logo";
    shop.products[0].images.push("test-shop/missing-prod");
    shop.products[0].skus[0].image = "test-shop/missing-sku";
    shop.collections[0].cover_image = "test-shop/missing-col";
    shop.site.config.sections[0].props.image_url = "img:test-shop/missing-hero";

    const res = withFixtureDir(fixture, (dir) => validateSeedDataDir(dir));
    assert.equal(res.ok, false);
    const joined = res.errors.join("\n");
    assert.match(joined, /test-shop\/missing-logo/);
    assert.match(joined, /test-shop\/missing-prod/);
    assert.match(joined, /test-shop\/missing-sku/);
    assert.match(joined, /test-shop\/missing-col/);
    assert.match(joined, /test-shop\/missing-hero/);
  });

  it("rejects non-integer or non-positive price_vnd", () => {
    const fixture = makeValidFixture();
    fixture.shops["test-gom.json"].products[0].skus[0].price_vnd = 450000.5;
    const resFloat = withFixtureDir(fixture, (dir) => validateSeedDataDir(dir));
    assert.equal(resFloat.ok, false);
    assert.match(resFloat.errors.join("\n"), /price_vnd/i);

    const fixtureZero = makeValidFixture();
    fixtureZero.shops["test-gom.json"].products[0].skus[0].price_vnd = 0;
    const resZero = withFixtureDir(fixtureZero, (dir) => validateSeedDataDir(dir));
    assert.equal(resZero.ok, false);
    assert.match(resZero.errors.join("\n"), /price_vnd/i);
  });

  it("rejects duplicate sku_code within shops and against legacy SKU codes", () => {
    const fixture = makeValidFixture();
    fixture.shops["test-gom.json"].products[0].skus.push({
      sku_code: "TG-BH01-M",
      name: "Bản trùng",
      attributes: { "Kích thước": "Cao 25 cm" },
      price_vnd: 500000,
      stock: 5,
      weight_grams: 1000,
      image: "test-shop/prod-1",
    });
    const resDup = withFixtureDir(fixture, (dir) => validateSeedDataDir(dir));
    assert.equal(resDup.ok, false);
    assert.match(resDup.errors.join("\n"), /TG-BH01-M/);

    const fixtureLegacy = makeValidFixture();
    const resLegacy = withFixtureDir(fixtureLegacy, (dir) =>
      validateSeedDataDir(dir, { legacySkuCodes: new Set(["TG-BH01-M"]) })
    );
    assert.equal(resLegacy.ok, false);
    assert.match(resLegacy.errors.join("\n"), /TG-BH01-M/);
  });

  it("rejects category_slug not in categories.json or pointing to a non-leaf category", () => {
    const fixtureMissing = makeValidFixture();
    fixtureMissing.shops["test-gom.json"].products[0].category_slug = "khong-ton-tai";
    const resMissing = withFixtureDir(fixtureMissing, (dir) => validateSeedDataDir(dir));
    assert.equal(resMissing.ok, false);
    assert.match(resMissing.errors.join("\n"), /khong-ton-tai/);

    const fixtureParent = makeValidFixture();
    fixtureParent.shops["test-gom.json"].products[0].category_slug = "thu-cong-my-nghe";
    const resParent = withFixtureDir(fixtureParent, (dir) => validateSeedDataDir(dir));
    assert.equal(resParent.ok, false);
    assert.match(resParent.errors.join("\n"), /thu-cong-my-nghe/);
  });

  it("rejects review attached to a non-COMPLETED order in activity.json", () => {
    const fixture = makeValidFixture();
    fixture.activity.orders[0].target_status = "DELIVERED";
    const res = withFixtureDir(fixture, (dir) => validateSeedDataDir(dir));
    assert.equal(res.ok, false);
    assert.match(res.errors.join("\n"), /COMPLETED/i);
  });

  it("rejects shop description missing the required demo shop label prefix", () => {
    const fixture = makeValidFixture();
    fixture.shops["test-gom.json"].description = "Cửa hàng gốm men lam truyền thống.";
    const res = withFixtureDir(fixture, (dir) => validateSeedDataDir(dir));
    assert.equal(res.ok, false);
    assert.match(res.errors.join("\n"), /Cửa hàng mẫu minh hoạ nền tảng NexusMart\./);
  });

  it("rejects product text matching banned-keywords.json after diacritic-folding and lowercasing", () => {
    assert.equal(normalizeForModeration("Chữa Khỏi Đau"), "chua khoi dau");

    const fixture = makeValidFixture();
    fixture.shops["test-gom.json"].products[0].description =
      "Ấm pha trà gốm giúp CHUA KHOI mất ngủ hiệu quả.";
    const res = withFixtureDir(fixture, (dir) => validateSeedDataDir(dir));
    assert.equal(res.ok, false);
    assert.match(res.errors.join("\n"), /chữa khỏi/i);
  });

  it("rejects price strings in shop tagline, shop description, or site tagline", () => {
    const f1 = makeValidFixture();
    f1.shops["test-gom.json"].tagline = "Bình gốm chỉ 199.000₫ giao toàn quốc";
    const r1 = withFixtureDir(f1, (dir) => validateSeedDataDir(dir));
    assert.equal(r1.ok, false);
    assert.match(r1.errors.join("\n"), /giá|price/i);

    const f2 = makeValidFixture();
    f2.shops["test-gom.json"].description = `${DEMO_SHOP_LABEL_PREFIX} Bộ ấm trà từ 450,000 VND.`;
    const r2 = withFixtureDir(f2, (dir) => validateSeedDataDir(dir));
    assert.equal(r2.ok, false);
    assert.match(r2.errors.join("\n"), /giá|price/i);

    const f3 = makeValidFixture();
    f3.shops["test-gom.json"].site.config.theme.tagline = "Ưu đãi 250.000 đ mỗi đơn";
    const r3 = withFixtureDir(f3, (dir) => validateSeedDataDir(dir));
    assert.equal(r3.ok, false);
    assert.match(r3.errors.join("\n"), /giá|price/i);
  });

  it("rejects leftover default static template image paths inside site.config", () => {
    const fixture = makeValidFixture();
    fixture.shops["test-gom.json"].site.config.sections[0].props.image_url =
      "/banners/vietnam-workshop.jpg";
    const res = withFixtureDir(fixture, (dir) => validateSeedDataDir(dir));
    assert.equal(res.ok, false);
    assert.match(res.errors.join("\n"), /vietnam-workshop\.jpg/);
  });

  it("rejects craft-atelier template for new shops", () => {
    const fixture = makeValidFixture();
    fixture.shops["test-gom.json"].site.template_key = "craft-atelier";
    const res = withFixtureDir(fixture, (dir) => validateSeedDataDir(dir));
    assert.equal(res.ok, false);
    assert.match(res.errors.join("\n"), /craft-atelier/);
  });

  it("validates shop vouchers (unique code vs shops & legacy, PERCENT 1..90, FIXED > 0, min_order_vnd >= 0)", () => {
    const dupLegacy = makeValidFixture();
    dupLegacy.shops["test-gom.json"].vouchers[0].code = "BACHDANG20";
    const rLegacy = withFixtureDir(dupLegacy, (dir) =>
      validateSeedDataDir(dir, { legacyVoucherCodes: new Set(["BACHDANG20"]) })
    );
    assert.equal(rLegacy.ok, false);
    assert.match(rLegacy.errors.join("\n"), /BACHDANG20/);

    const badPct = makeValidFixture();
    badPct.shops["test-gom.json"].vouchers[0].value = 95;
    const rPct = withFixtureDir(badPct, (dir) => validateSeedDataDir(dir));
    assert.equal(rPct.ok, false);
    assert.match(rPct.errors.join("\n"), /PERCENT/i);

    const badFixed = makeValidFixture();
    badFixed.shops["test-gom.json"].vouchers[1].value = 0;
    const rFixed = withFixtureDir(badFixed, (dir) => validateSeedDataDir(dir));
    assert.equal(rFixed.ok, false);
    assert.match(rFixed.errors.join("\n"), /FIXED/i);

    const badMin = makeValidFixture();
    badMin.shops["test-gom.json"].vouchers[0].min_order_vnd = -1;
    const rMin = withFixtureDir(badMin, (dir) => validateSeedDataDir(dir));
    assert.equal(rMin.ok, false);
    assert.match(rMin.errors.join("\n"), /min_order_vnd/);
  });

  it("rejects unknown 2025 province/ward in shop pickup_address and activity buyers", () => {
    const badShopAddr = makeValidFixture();
    badShopAddr.shops["test-gom.json"].pickup_address = {
      recipient_name: "Xưởng",
      phone: "0912345678",
      province: "Thành phố Hồ Chí Minh",
      ward: "Phường Thảo Điền",
      street: "Số 1",
    };
    const rShop = withFixtureDir(badShopAddr, (dir) => validateSeedDataDir(dir));
    assert.equal(rShop.ok, false);
    assert.match(rShop.errors.join("\n"), /Thảo Điền/);

    const badBuyerAddr = makeValidFixture();
    badBuyerAddr.activity.buyers[0].address.ward = "Phường Không Tồn Tại";
    const rBuyer = withFixtureDir(badBuyerAddr, (dir) => validateSeedDataDir(dir));
    assert.equal(rBuyer.ok, false);
    assert.match(rBuyer.errors.join("\n"), /Không Tồn Tại/);
  });

  it("rejects legacy shop_vouchers key in activity.json and bad order voucher/sku references", () => {
    const withOldKey = makeValidFixture();
    withOldKey.activity.shop_vouchers = [];
    const rOld = withFixtureDir(withOldKey, (dir) => validateSeedDataDir(dir));
    assert.equal(rOld.ok, false);
    assert.match(rOld.errors.join("\n"), /shop_vouchers/);

    const badVoucher = makeValidFixture();
    badVoucher.activity.orders[0].voucher_code = "NO_SUCH_CODE";
    const rVoucher = withFixtureDir(badVoucher, (dir) => validateSeedDataDir(dir));
    assert.equal(rVoucher.ok, false);
    assert.match(rVoucher.errors.join("\n"), /NO_SUCH_CODE/);

    const lowSubtotal = makeValidFixture();
    lowSubtotal.shops["test-gom.json"].vouchers[0].min_order_vnd = 900000;
    const rLow = withFixtureDir(lowSubtotal, (dir) => validateSeedDataDir(dir));
    assert.equal(rLow.ok, false);
    assert.match(rLow.errors.join("\n"), /min_order_vnd|tối thiểu/i);
  });

  it("counts RETURNED orders (ACCEPT_REFUND does not restock) toward SKU stock check while excluding CANCELLED", () => {
    const fixture = makeValidFixture();
    fixture.shops["test-gom.json"].products[0].skus[0].stock = 2;
    fixture.activity.orders = [
      {
        key: "o-comp",
        buyer: "b01",
        shop_slug: "test-gom",
        items: [{ sku_code: "TG-BH01-M", quantity: 1 }],
        payment_method: "COD",
        target_status: "COMPLETED",
      },
      {
        key: "o-ret",
        buyer: "b01",
        shop_slug: "test-gom",
        items: [{ sku_code: "TG-BH01-M", quantity: 2 }],
        payment_method: "COD",
        target_status: "RETURNED",
      },
    ];
    const rOver = withFixtureDir(fixture, (dir) => validateSeedDataDir(dir));
    assert.equal(rOver.ok, false, "RETURNED orders must consume stock in check:data");
    assert.match(rOver.errors.join("\n"), /TG-BH01-M/);

    const fixtureCancelled = makeValidFixture();
    fixtureCancelled.shops["test-gom.json"].products[0].skus[0].stock = 2;
    fixtureCancelled.activity.orders = [
      {
        key: "o-comp",
        buyer: "b01",
        shop_slug: "test-gom",
        items: [{ sku_code: "TG-BH01-M", quantity: 2 }],
        payment_method: "COD",
        target_status: "COMPLETED",
      },
      {
        key: "o-canc",
        buyer: "b01",
        shop_slug: "test-gom",
        items: [{ sku_code: "TG-BH01-M", quantity: 5 }],
        payment_method: "COD",
        target_status: "CANCELLED",
      },
    ];
    const rCancelledOk = withFixtureDir(fixtureCancelled, (dir) => validateSeedDataDir(dir));
    assert.equal(
      rCancelledOk.ok,
      true,
      `CANCELLED should be excluded: ${rCancelledOk.errors.join("; ")}`
    );
  });

  it("enforces backend length/count caps (images, name, slug, sku_code, collection, review) and email_local format", () => {
    const fixture = makeValidFixture();
    const shop = fixture.shops["test-gom.json"];
    const prod = shop.products[0];
    prod.images = Array.from({ length: 21 }, () => "test-shop/prod-1");
    prod.name = "A".repeat(501);
    prod.key = "a".repeat(201);
    prod.skus[0].sku_code = "S".repeat(101);
    shop.collections[0].title = "T".repeat(121);
    shop.collections[0].slug = "c".repeat(81);
    shop.collections[0].product_keys = [prod.key];
    shop.seller.email_local = "Bad_Email!";
    fixture.activity.buyers[0].email_local = "Buyer.One";
    fixture.activity.orders[0].items[0].sku_code = prod.skus[0].sku_code;
    fixture.activity.orders[0].review.comment = "Đ".repeat(2001);

    const res = withFixtureDir(fixture, (dir) => validateSeedDataDir(dir));
    assert.equal(res.ok, false);
    const joined = res.errors.join("\n");
    assert.match(joined, /20/);
    assert.match(joined, /500/);
    assert.match(joined, /200/);
    assert.match(joined, /100/);
    assert.match(joined, /120/);
    assert.match(joined, /80/);
    assert.match(joined, /2000/);
    assert.match(joined, /seller\.email_local/);
    assert.match(joined, /activity\.buyers\[0\].*email_local/);
  });

  it("accepts img:<key> on apparel products when key is in images.json or unmerged apparel.json fragment and rejects unknown keys", () => {
    const root = mkdtempSync(join(tmpdir(), "nm-apparel-check-"));
    try {
      const publicDir = join(root, "public");
      const seedDataDir = join(root, "seed-data");
      const fragPath = join(root, "apparel.json");
      mkdirSync(join(publicDir, "products"), { recursive: true });
      mkdirSync(seedDataDir, { recursive: true });
      writeFileSync(join(publicDir, "products", "legacy.png"), Buffer.from("png"));
      writeFileSync(
        join(seedDataDir, "images.json"),
        JSON.stringify({ "apparel/from-main": { source: "pixabay", id: 1 } })
      );
      writeFileSync(
        fragPath,
        JSON.stringify({ "apparel/from-fragment": { source: "pixabay", id: 2 } })
      );

      const loaded = loadApparelAllowedImageKeys(seedDataDir, fragPath);
      assert.deepEqual(loaded.errors, []);
      assert.equal(loaded.imageKeys.has("apparel/from-main"), true);
      assert.equal(loaded.imageKeys.has("apparel/from-fragment"), true);

      const validRes = validateApparelProductImages(
        [
          {
            id: "prod-legacy",
            image: "/products/legacy.png",
            gallery: ["/products/legacy.png"],
            colors: [{ code: "c1", image: "/products/legacy.png" }],
          },
          {
            id: "prod-new-img",
            image: "img:apparel/from-main",
            onModelImage: "img:apparel/from-fragment",
            gallery: ["img:apparel/from-main", "img:apparel/from-fragment"],
            colors: [{ code: "c2", image: "img:apparel/from-fragment" }],
          },
        ],
        { publicDir, imageKeys: loaded.imageKeys }
      );
      assert.equal(validRes.ok, true, `unexpected errors: ${validRes.errors.join("; ")}`);

      const badRes = validateApparelProductImages(
        [
          {
            id: "prod-bad-img",
            image: "img:apparel/unknown-primary",
            onModelImage: "img:apparel/unknown-model",
            gallery: ["img:apparel/unknown-gallery", "img:Bad_Format"],
            colors: [
              { code: "c1", image: "img:apparel/unknown-color" },
              { code: "c2", image: "/products/missing-file.png" },
            ],
          },
        ],
        { publicDir, imageKeys: loaded.imageKeys }
      );
      assert.equal(badRes.ok, false);
      const msg = badRes.errors.join("\n");
      assert.match(msg, /apparel\/unknown-primary/);
      assert.match(msg, /apparel\/unknown-model/);
      assert.match(msg, /apparel\/unknown-gallery/);
      assert.match(msg, /Bad_Format/);
      assert.match(msg, /apparel\/unknown-color/);
      assert.match(msg, /missing-file\.png/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
