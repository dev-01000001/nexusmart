import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("P1-3: listAllAdminProducts queries /api/v1/admin/products and returns non-APPROVED products across pages", async () => {
  const allProducts = [
    { id: "p-1", shop_id: "s-1", name: "Ao Thun", slug: "ao-thun", status: "APPROVED" },
    { id: "p-2", shop_id: "s-1", name: "Ao Polo", slug: "ao-polo", status: "PENDING" },
    { id: "p-3", shop_id: "s-1", name: "Quan Short", slug: "quan-short", status: "HIDDEN" },
    { id: "p-4", shop_id: "s-1", name: "Quan Jogger", slug: "quan-jogger", status: "REJECTED" },
  ];
  const requestedPaths = [];

  const server = http.createServer((req, res) => {
    const parsed = new URL(req.url, "http://127.0.0.1");
    requestedPaths.push(parsed.pathname);

    if (parsed.pathname === "/api/v1/products") {
      // CAT-B2: public endpoint strips auth and returns APPROVED/OUT_OF_STOCK only.
      const pub = allProducts.filter((p) => p.status === "APPROVED");
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ items: pub, page: 1, page_size: 100, total: pub.length }));
      return;
    }

    if (parsed.pathname === "/api/v1/admin/products") {
      if (req.headers.authorization !== "Bearer admin-jwt-test") {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { code: "UNAUTHENTICATED" } }));
        return;
      }
      const page = Number(parsed.searchParams.get("page") || "1");
      // Return 2 items per page to exercise pagination against gateway response shape.
      const slice = allProducts.slice((page - 1) * 2, page * 2);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          items: slice,
          page,
          page_size: Number(parsed.searchParams.get("page_size") || "100"),
          total: allProducts.length,
        })
      );
      return;
    }

    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });

  try {
    const { port } = server.address();
    process.env.SEED_GATEWAY_URL = `http://127.0.0.1:${port}`;
    const { listAllAdminProducts } = await import(`./seed.mjs?t=${Date.now()}`);
    const products = await listAllAdminProducts("admin-jwt-test");

    assert.ok(
      requestedPaths.every((p) => p === "/api/v1/admin/products"),
      `expected only /api/v1/admin/products calls, got: ${requestedPaths.join(", ")}`
    );
    assert.equal(
      products.length,
      4,
      `expected all 4 products including non-APPROVED, got ${products.length}`
    );
    assert.deepEqual(
      products.map((p) => p.status),
      ["APPROVED", "PENDING", "HIDDEN", "REJECTED"]
    );
  } finally {
    delete process.env.SEED_GATEWAY_URL;
    await new Promise((resolve) => server.close(resolve));
  }
});

test("PRM-D1: computeFlashSaleRegistration selects highest available_stock active SKU and clamps total_slots <= available_stock", async () => {
  const { computeFlashSaleRegistration } = await import(`./seed.mjs?prm=${Date.now()}`);
  assert.equal(typeof computeFlashSaleRegistration, "function");

  const product = {
    id: "prod-1",
    skus: [
      { id: "sku-2xl", price_vnd: 179000, min_price_30d_vnd: 179000, stock: 5, reserved_stock: 1, available_stock: 4, is_active: true },
      { id: "sku-inactive", price_vnd: 179000, min_price_30d_vnd: 179000, stock: 100, reserved_stock: 0, available_stock: 100, is_active: false },
      { id: "sku-m", price_vnd: 179000, min_price_30d_vnd: 179000, stock: 34, reserved_stock: 4, available_stock: 30, is_active: true },
      { id: "sku-l", price_vnd: 179000, min_price_30d_vnd: 179000, stock: 26, reserved_stock: 0, available_stock: 26, is_active: true },
    ],
  };

  // Quota exceeds stock (120 > 30): must pick sku-m and clamp total_slots to 30.
  const reg = computeFlashSaleRegistration(product, {
    flashPrice: 149000,
    totalQuota: 120,
    limitPerBuyer: 2,
  });
  assert.equal(reg.sku.id, "sku-m");
  assert.equal(reg.total_slots, 30);
  assert.equal(reg.per_user_limit, 2);
  assert.equal(reg.flash_price_vnd, 149000);

  // Low stock SKU where per_user_limit > available_stock and flashPrice >= min_price_30d_vnd.
  const lowStockProd = {
    id: "prod-2",
    skus: [
      { id: "sku-low", price_vnd: 180000, min_price_30d_vnd: 150000, stock: 2, reserved_stock: 0, available_stock: 2, is_active: true },
    ],
  };
  const regLow = computeFlashSaleRegistration(lowStockProd, {
    flashPrice: 155000,
    totalQuota: 50,
    limitPerBuyer: 5,
  });
  assert.equal(regLow.sku.id, "sku-low");
  assert.equal(regLow.total_slots, 2);
  assert.equal(regLow.per_user_limit, 2);
  assert.ok(regLow.flash_price_vnd < 150000, `expected flash_price_vnd < 150000, got ${regLow.flash_price_vnd}`);
  assert.ok(Number.isInteger(regLow.flash_price_vnd) && regLow.flash_price_vnd > 0);
});

test("CAT-D3 + F2: buildCategorySeedPlanFromTree inherits commission_rate_bps and resolveLegacyProductCategorySlug maps all 18 legacy products to leaf slugs", async () => {
  const { buildCategorySeedPlanFromTree, resolveLegacyProductCategorySlug } = await import(
    `./seed.mjs?cat=${Date.now()}`
  );
  assert.equal(typeof buildCategorySeedPlanFromTree, "function");
  assert.equal(typeof resolveLegacyProductCategorySlug, "function");

  const tree = {
    roots: [
      {
        slug: "thoi-trang",
        name: "Thời trang",
        commission_rate_bps: 550,
        children: [
          {
            slug: "ao-thun",
            name: "Áo thun",
            commission_rate_bps: 500,
            children: [{ slug: "cotton-compact", name: "Cotton Compact 220gsm" }],
          },
          {
            slug: "ao-khoac",
            name: "Áo khoác",
            children: [{ slug: "ao-khoac-gio", name: "Áo khoác gió gấp gọn" }],
          },
        ],
      },
      {
        slug: "thu-cong-my-nghe",
        name: "Thủ công mỹ nghệ",
        commission_rate_bps: 450,
        children: [{ slug: "gom-su-my-nghe", name: "Gốm sứ mỹ nghệ" }],
      },
    ],
  };

  const plan = buildCategorySeedPlanFromTree(tree);
  const bySlug = new Map(plan.nodes.map((n) => [n.slug, n]));

  assert.equal(bySlug.get("thoi-trang").parentSlug, "");
  assert.equal(bySlug.get("thoi-trang").commission_rate_bps, 550);
  assert.equal(bySlug.get("ao-thun").parentSlug, "thoi-trang");
  assert.equal(bySlug.get("ao-thun").commission_rate_bps, 500);
  assert.equal(bySlug.get("cotton-compact").parentSlug, "ao-thun");
  assert.equal(bySlug.get("cotton-compact").commission_rate_bps, 500);
  assert.equal(bySlug.get("ao-khoac").parentSlug, "thoi-trang");
  assert.equal(bySlug.get("ao-khoac").commission_rate_bps, 550);
  assert.equal(bySlug.get("ao-khoac-gio").parentSlug, "ao-khoac");
  assert.equal(bySlug.get("ao-khoac-gio").commission_rate_bps, 550);
  assert.equal(bySlug.get("gom-su-my-nghe").parentSlug, "thu-cong-my-nghe");
  assert.equal(bySlug.get("gom-su-my-nghe").commission_rate_bps, 450);

  assert.deepEqual([...plan.leafSlugs].sort(), [
    "ao-khoac-gio",
    "cotton-compact",
    "gom-su-my-nghe",
  ]);

  // Every showcase product must resolve to a valid leaf subcategory slug.
  const { CATEGORIES, PRODUCTS } = await import("../../web/src/data/products.ts");
  assert.ok(PRODUCTS.length >= 18, `expected at least 18 apparel products, got ${PRODUCTS.length}`);
  const expectedLeaves = new Set([
    "cotton-compact",
    "the-thao-dryfit",
    "oversize-260gsm",
    "polo-pique",
    "polo-det-kim",
    "short-daily",
    "short-chay-bo",
    "short-linen",
    "jogger-terry",
    "jogger-tech",
    "boxer-modal",
    "brief-tre",
    "tat-co-trung",
    "tat-the-thao",
    "ao-khoac-gio",
  ]);
  for (const prod of PRODUCTS) {
    const leaf = resolveLegacyProductCategorySlug(prod, CATEGORIES);
    assert.ok(expectedLeaves.has(leaf), `unexpected leaf "${leaf}" for legacy product ${prod.id}`);
  }
  const jacket = PRODUCTS.find((p) => p.id === "prod-aokhoac-gio");
  assert.equal(resolveLegacyProductCategorySlug(jacket, CATEGORIES), "ao-khoac-gio");
});

test("W2b seed helpers: shop discount programs and fee schedules are valid and idempotent", async () => {
  const { seedShopDiscountPrograms, seedFeeSchedules } = await import(`./seed.mjs?promo=${Date.now()}`);
  assert.equal(typeof seedShopDiscountPrograms, "function");
  assert.equal(typeof seedFeeSchedules, "function");

  const createdPrograms = [];
  const createdCatFees = [];
  const createdPayFees = [];

  const mockApi = async (method, path, { body } = {}) => {
    if (method === "GET" && path.startsWith("/api/v1/seller/discount-programs")) {
      return { status: 200, ok: true, data: { items: createdPrograms, total: createdPrograms.length } };
    }
    if (method === "POST" && path === "/api/v1/seller/discount-programs") {
      // Enforce UC-S18 XOR rule: each item must set exactly one of discounted_price_vnd or discount_percent.
      for (const it of body.items || []) {
        const hasPrice = Number(it.discounted_price_vnd || 0) > 0;
        const hasPct = Number(it.discount_percent || 0) > 0;
        assert.notEqual(hasPrice, hasPct, `item ${it.sku_id} must set exactly one of discounted_price_vnd or discount_percent`);
      }
      const prog = { id: `prog-${createdPrograms.length + 1}`, name: body.name, status: "ACTIVE", items: body.items };
      createdPrograms.push(prog);
      return { status: 201, ok: true, data: { program: prog, warnings: [] } };
    }
    if (method === "GET" && path.startsWith("/api/v1/admin/fees/categories")) {
      const catId = new URL(path, "http://x").searchParams.get("category_id");
      const items = createdCatFees.filter((f) => f.category_id === catId);
      return { status: 200, ok: true, data: { items, total: items.length } };
    }
    if (method === "POST" && path.startsWith("/api/v1/admin/fees/categories/")) {
      const catId = path.split("/").pop();
      assert.ok(Date.parse(body.effective_from) > Date.now(), "category fee schedule effective_from must be in the future");
      const sched = { id: `cf-${createdCatFees.length + 1}`, category_id: catId, ...body };
      createdCatFees.push(sched);
      return { status: 201, ok: true, data: { schedule: sched } };
    }
    if (method === "GET" && path.startsWith("/api/v1/admin/fees/payment")) {
      return {
        status: 200,
        ok: true,
        data: {
          active_configs: [
            { payment_method: "COD", fee_bps: 0, note: "Default baseline payment fee (0 bps)" },
            { payment_method: "VIETQR", fee_bps: 0, note: "Default baseline payment fee (0 bps)" },
          ],
          history: createdPayFees,
        },
      };
    }
    if (method === "POST" && path === "/api/v1/admin/fees/payment") {
      assert.ok(Date.parse(body.effective_from) > Date.now(), "payment fee schedule effective_from must be in the future so active baseline stays 0 bps");
      const cfg = { id: `pf-${createdPayFees.length + 1}`, ...body };
      createdPayFees.push(cfg);
      return { status: 201, ok: true, data: { config: cfg } };
    }
    throw new Error(`unexpected mock call: ${method} ${path}`);
  };

  const sellerByStaticShopId = new Map([
    ["shop-bach-dang", { token: "tok-bd", backendShop: { id: "s-bd" } }],
    ["shop-sai-gon", { token: "tok-sg", backendShop: { id: "s-sg" } }],
    ["shop-da-nang", { token: "tok-dn", backendShop: { id: "s-dn" } }],
    ["shop-ha-noi", { token: "tok-hn", backendShop: { id: "s-hn" } }],
  ]);
  const productByStaticId = new Map([
    ["prod-at-xamda", { skus: [{ id: "sku-x1", price_vnd: 189000, available_stock: 20, is_active: true }, { id: "sku-x2", price_vnd: 189000, available_stock: 15, is_active: true }] }],
    ["prod-short-run", { skus: [{ id: "sku-r1", price_vnd: 219000, available_stock: 25, is_active: true }] }],
    ["prod-short-linen", { skus: [{ id: "sku-l1", price_vnd: 279000, available_stock: 18, is_active: true }] }],
    ["prod-tat-cothap", { skus: [{ id: "sku-t1", price_vnd: 109000, available_stock: 30, is_active: true }] }],
  ]);

  const nowMs = Date.parse("2026-11-23T10:00:00.000Z");
  const expectedEffectiveIso = new Date(nowMs + 365 * 24 * 60 * 60 * 1000).toISOString();
  const pRun1 = await seedShopDiscountPrograms({
    sellerByStaticShopId,
    productByStaticId,
    liveFlashSkuIds: new Set(["sku-x2"]), // sku-x2 excluded because it is in a live flash sale
    nowMs,
    apiFn: mockApi,
  });
  assert.equal(pRun1.created, 4);
  assert.equal(pRun1.existing, 0);
  assert.ok(createdPrograms[0].items.every((it) => it.sku_id !== "sku-x2"));

  // Second run must be 100% idempotent.
  const pRun2 = await seedShopDiscountPrograms({
    sellerByStaticShopId,
    productByStaticId,
    liveFlashSkuIds: new Set(["sku-x2"]),
    nowMs,
    apiFn: mockApi,
  });
  assert.equal(pRun2.created, 0);
  assert.equal(pRun2.existing, 4);

  const categoryBySlug = new Map([
    ["ao-thun", { id: "cat-at", slug: "ao-thun" }],
    ["ao-polo", { id: "cat-ap", slug: "ao-polo" }],
    ["tat-phu-kien", { id: "cat-tp", slug: "tat-phu-kien" }],
  ]);
  const fRun1 = await seedFeeSchedules({ adminToken: "admin-tok", categoryBySlug, nowMs, apiFn: mockApi });
  assert.equal(fRun1.categoryFees.created, 3);
  assert.equal(fRun1.paymentFees.created, 2);
  for (const sched of createdCatFees) {
    assert.equal(sched.effective_from, expectedEffectiveIso, "category fee effective_from must be now + 365d");
  }
  for (const cfg of createdPayFees) {
    assert.equal(cfg.effective_from, expectedEffectiveIso, "payment fee effective_from must be now + 365d");
  }

  // Re-run at a later timestamp must still skip by note without duplicating.
  const fRun2 = await seedFeeSchedules({
    adminToken: "admin-tok",
    categoryBySlug,
    nowMs: nowMs + 7 * 24 * 60 * 60 * 1000,
    apiFn: mockApi,
  });
  assert.equal(fRun2.categoryFees.created, 0);
  assert.equal(fRun2.categoryFees.existing, 3);
  assert.equal(fRun2.paymentFees.created, 0);
  assert.equal(fRun2.paymentFees.existing, 2);
});

test("W2b seedDemoOrders: skips 409 IDEMPOTENCY_KEY_CONFLICT with warning as existing, still throws other 409/5xx errors", async () => {
  const { seedDemoOrders } = await import(`./seed.mjs?conflict=${Date.now()}`);

  const sellerByStaticShopId = new Map([
    ["shop-bach-dang", { token: "tok-bd", backendShop: { id: "s-bd" } }],
    ["shop-sai-gon", { token: "tok-sg", backendShop: { id: "s-sg" } }],
    ["shop-da-nang", { token: "tok-dn", backendShop: { id: "s-dn" } }],
    ["shop-ha-noi", { token: "tok-hn", backendShop: { id: "s-hn" } }],
  ]);
  const makeProd = (skuCode) => ({
    skus: [{ id: `sku-${skuCode}`, sku_code: skuCode, stock: 25, available_stock: 25, is_active: true }],
  });
  const productByStaticId = new Map([
    ["prod-at-xamda", makeProd("BD-AT02-XAMDA-L")],
    ["prod-tat-cothap", makeProd("HN-TT17-COMBO-5MAU-L")],
    ["prod-short-run", makeProd("SG-SR10-XAMDAM-L")],
    ["prod-aokhoac-gio", makeProd("SG-AK18-XAMTRO-L")],
    ["prod-dolot-brief", makeProd("DN-DL15-COMBO-3MAU-L")],
    ["prod-jogger-tech", makeProd("HN-JK13-DEN-L")],
  ]);

  const warnings = [];
  const origWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(" "));
  try {
    // 1. Order 1 returns Gateway 409 FAILED_PRECONDITION + IDEMPOTENCY_KEY_CONFLICT message,
    //    Order 2 returns direct 409 IDEMPOTENCY_KEY_CONFLICT code, remaining 4 succeed already at target.
    const targetByIdem = {
      "seed:demo-order:completed:v1": "COMPLETED",
      "seed:demo-order:cancelled:v1": "CANCELLED",
      "seed:demo-order:return-requested:v1": "RETURN_REQUESTED",
      "seed:demo-order:returned:v1": "RETURNED",
    };
    const conflictMockApi = async (method, path, { headers = {} } = {}) => {
      if (method === "POST" && path === "/api/v1/checkout") {
        const idem = headers["Idempotency-Key"];
        if (idem === "seed:demo-order:preparing:v1") {
          return {
            status: 409,
            ok: false,
            data: {
              error: {
                code: "FAILED_PRECONDITION",
                message: "IDEMPOTENCY_KEY_CONFLICT: idempotency_key was already used with a different checkout payload",
              },
            },
          };
        }
        if (idem === "seed:demo-order:shipping:v1") {
          return {
            status: 409,
            ok: false,
            data: { error: { code: "IDEMPOTENCY_KEY_CONFLICT", message: "conflict" } },
          };
        }
        return {
          status: 200,
          ok: true,
          data: { idempotent_replay: true, orders: [{ id: `ord-${idem}`, status: targetByIdem[idem] }] },
        };
      }
      if (method === "GET" && path.startsWith("/api/v1/orders/")) {
        const id = decodeURIComponent(path.split("/").pop());
        const idem = id.replace(/^ord-/, "");
        return { status: 200, ok: true, data: { order: { id, status: targetByIdem[idem] } } };
      }
      throw new Error(`unexpected call: ${method} ${path}`);
    };

    const res = await seedDemoOrders({
      buyerToken: "buyer-tok",
      buyerAddress: { id: "addr-1" },
      sellerByStaticShopId,
      productByStaticId,
      paymentWebhookSecret: "s1",
      shippingWebhookSecret: "s2",
      apiFn: conflictMockApi,
      pollIntervalMs: 1,
    });
    assert.equal(res.created, 0);
    assert.equal(res.existing, 6);
    assert.equal(warnings.length, 2, `expected 2 conflict warnings, got: ${warnings.join(" | ")}`);
    assert.ok(warnings.every((w) => w.includes("IDEMPOTENCY_KEY_CONFLICT")));
  } finally {
    console.warn = origWarn;
  }

  // 2. Non-idempotency 409 (e.g. INSUFFICIENT_STOCK) MUST still throw!
  const other409Api = async (method, path) => {
    if (method === "POST" && path === "/api/v1/checkout") {
      return {
        status: 409,
        ok: false,
        data: { error: { code: "INSUFFICIENT_STOCK", message: "not enough stock" } },
      };
    }
    throw new Error(`unexpected call: ${method} ${path}`);
  };
  await assert.rejects(
    () =>
      seedDemoOrders({
        buyerToken: "buyer-tok",
        buyerAddress: { id: "addr-1" },
        sellerByStaticShopId,
        productByStaticId,
        paymentWebhookSecret: "s1",
        shippingWebhookSecret: "s2",
        apiFn: other409Api,
        pollIntervalMs: 1,
      }),
    /INSUFFICIENT_STOCK/
  );
});

test("CAT-D3: buildCategoryUpdatePatch sends only changed fields so gateway has_* flags preserve untouched fields", async () => {
  const { buildCategoryUpdatePatch } = await import(`./seed.mjs?catpatch=${Date.now()}`);
  assert.equal(typeof buildCategoryUpdatePatch, "function");

  // Unchanged root -> null (no PUT needed)
  assert.equal(
    buildCategoryUpdatePatch(
      { id: "c1", name: "Áo polo", slug: "ao-polo", parent_id: "", commission_rate_bps: 550, sort_order: 2 },
      { commission_rate_bps: 550 }
    ),
    null
  );

  // Root commission change ONLY -> must NOT send parent_id, name, slug, or sort_order
  assert.deepEqual(
    buildCategoryUpdatePatch(
      { id: "c1", name: "Áo polo", slug: "ao-polo", parent_id: "existing-parent", commission_rate_bps: 500, sort_order: 2 },
      { commission_rate_bps: 550 }
    ),
    { commission_rate_bps: 550 }
  );

  // Child parent_id change ONLY -> must NOT send commission_rate_bps, name, slug, or sort_order
  assert.deepEqual(
    buildCategoryUpdatePatch(
      { id: "c2", name: "Polo Pique", slug: "polo-pique", parent_id: "", commission_rate_bps: 550, sort_order: 201 },
      { parent_id: "c1", commission_rate_bps: 550 }
    ),
    { parent_id: "c1" }
  );

  // Both parent_id and commission_rate_bps changed -> sends both, still omits name/slug/sort_order
  assert.deepEqual(
    buildCategoryUpdatePatch(
      { id: "c2", name: "Polo Pique", slug: "polo-pique", parent_id: "", commission_rate_bps: 500, sort_order: 201 },
      { parent_id: "c1", commission_rate_bps: 550 }
    ),
    { parent_id: "c1", commission_rate_bps: 550 }
  );
});

test("W2b seedDemoOrders: creates multi-state orders via API + signed webhooks and is idempotent on replay", async () => {
  const { signWebhookPayload, seedDemoOrders } = await import(`./seed.mjs?ord=${Date.now()}`);
  assert.equal(typeof signWebhookPayload, "function");
  assert.equal(typeof seedDemoOrders, "function");

  const paySecret = "test-pay-secret";
  const shipSecret = "test-ship-secret";
  const sigHeaders = signWebhookPayload(paySecret, '{"ok":true}', 1700000000);
  const expectedSig = crypto
    .createHmac("sha256", paySecret)
    .update('1700000000.{"ok":true}')
    .digest("hex");
  assert.equal(sigHeaders["X-Signature"], expectedSig);
  assert.equal(sigHeaders["X-Timestamp"], "1700000000");

  // Stateful mock gateway simulating checkout idempotency + order/return state transitions.
  const ordersById = new Map();
  const checkoutByIdem = new Map();
  const returnsById = new Map();
  let seq = 0;

  const mockApi = async (method, path, { body, headers = {} } = {}) => {
    if (method === "POST" && path === "/api/v1/checkout") {
      const idem = headers["Idempotency-Key"];
      assert.ok(idem, "checkout must send Idempotency-Key");
      assert.equal(body.from_cart, false);
      assert.equal(body.sales_channel, "STOREFRONT", "demo checkout must default to STOREFRONT channel");
      assert.ok(body.storefront_shop_id, "STOREFRONT checkout must include storefront_shop_id");
      assert.equal(
        body.storefront_shop_id,
        body.shipping_choices?.[0]?.shop_id,
        "storefront_shop_id must match shipping shop_id"
      );
      if (checkoutByIdem.has(idem)) {
        return { status: 200, ok: true, data: { ...checkoutByIdem.get(idem), idempotent_replay: true } };
      }
      seq += 1;
      const ordId = `ord-${seq}`;
      const grpId = `grp-${seq}`;
      const payId = `pay-${seq}`;
      const initialStatus = body.payment_method === "COD" ? "CONFIRMED" : "PENDING";
      const ord = {
        id: ordId,
        checkout_group_id: grpId,
        payment_id: payId,
        payment_method: body.payment_method,
        status: initialStatus,
        total_payable_vnd: 220000,
        tracking_code: "",
        return_request_id: "",
      };
      ordersById.set(ordId, ord);
      const resp = {
        checkout_group_id: grpId,
        payment_id: payId,
        total_payable_vnd: 220000,
        orders: [ord],
        idempotent_replay: false,
      };
      checkoutByIdem.set(idem, resp);
      return { status: 201, ok: true, data: resp };
    }
    if (method === "GET" && path.startsWith("/api/v1/orders/")) {
      const id = path.split("/").pop();
      return { status: 200, ok: true, data: { order: { ...ordersById.get(id) } } };
    }
    if (method === "POST" && path === "/webhooks/payment") {
      assert.ok(headers["X-Signature"] && headers["X-Timestamp"], "payment webhook must be signed");
      for (const ord of ordersById.values()) {
        if (ord.checkout_group_id === body.order_group_id && ord.status === "PENDING") {
          ord.status = "CONFIRMED";
        }
      }
      return { status: 200, ok: true, data: { ok: true } };
    }
    if (method === "POST" && path.endsWith("/confirm")) {
      const id = path.split("/")[5];
      ordersById.get(id).status = "PREPARING";
      return { status: 200, ok: true, data: { order: { ...ordersById.get(id) } } };
    }
    if (method === "POST" && path.endsWith("/ship")) {
      const id = path.split("/")[5];
      const ord = ordersById.get(id);
      ord.tracking_code = `GHN-${id}`;
      return { status: 200, ok: true, data: { order: { ...ord }, tracking_code: ord.tracking_code } };
    }
    if (method === "POST" && path === "/webhooks/shipping/ghn") {
      assert.ok(headers["X-Signature"] && headers["X-Timestamp"], "shipping webhook must be signed");
      const ord = ordersById.get(body.order_id);
      if (body.raw_status === "delivering") ord.status = "SHIPPING";
      if (body.raw_status === "delivered") ord.status = "DELIVERED";
      return { status: 200, ok: true, data: { ok: true } };
    }
    if (method === "POST" && path.endsWith("/confirm-received")) {
      const id = path.split("/")[4];
      ordersById.get(id).status = "COMPLETED";
      return { status: 200, ok: true, data: { order: { ...ordersById.get(id) } } };
    }
    if (method === "POST" && path.endsWith("/cancel")) {
      const id = path.split("/")[4];
      ordersById.get(id).status = "CANCELLED";
      return { status: 200, ok: true, data: { order: { ...ordersById.get(id) } } };
    }
    if (method === "POST" && path.endsWith("/return")) {
      for (const u of body.evidence_urls || []) {
        assert.match(u, /^https?:\/\//, `evidence URL must be http(s): ${u}`);
      }
      const id = path.split("/")[4];
      const ord = ordersById.get(id);
      const retId = `ret-${id}`;
      ord.status = "RETURN_REQUESTED";
      ord.return_request_id = retId;
      returnsById.set(retId, { id: retId, order_id: id, status: "PENDING" });
      return { status: 200, ok: true, data: { order: { ...ord }, return_request_id: retId } };
    }
    if (method === "POST" && path.endsWith("/respond")) {
      const retId = path.split("/")[5];
      const ret = returnsById.get(retId);
      ret.status = "REFUNDED";
      ordersById.get(ret.order_id).status = "RETURNED";
      return { status: 200, ok: true, data: { return_request: { ...ret } } };
    }
    throw new Error(`unexpected mock order call: ${method} ${path}`);
  };

  const sellerByStaticShopId = new Map([
    ["shop-bach-dang", { token: "tok-bd", backendShop: { id: "s-bd" } }],
    ["shop-sai-gon", { token: "tok-sg", backendShop: { id: "s-sg" } }],
    ["shop-da-nang", { token: "tok-dn", backendShop: { id: "s-dn" } }],
    ["shop-ha-noi", { token: "tok-hn", backendShop: { id: "s-hn" } }],
  ]);
  const makeProd = (skuCode) => ({
    skus: [{ id: `sku-${skuCode}`, sku_code: skuCode, stock: 25, available_stock: 25, is_active: true }],
  });
  const productByStaticId = new Map([
    ["prod-at-xamda", makeProd("BD-AT02-XAMDA-L")],
    ["prod-tat-cothap", makeProd("HN-TT17-COMBO-5MAU-L")],
    ["prod-short-run", makeProd("SG-SR10-XAMDAM-L")],
    ["prod-aokhoac-gio", makeProd("SG-AK18-XAMTRO-L")],
    ["prod-dolot-brief", makeProd("DN-DL15-COMBO-3MAU-L")],
    ["prod-jogger-tech", makeProd("HN-JK13-DEN-L")],
  ]);

  const run1 = await seedDemoOrders({
    buyerToken: "buyer-tok",
    buyerAddress: { id: "addr-1" },
    sellerByStaticShopId,
    productByStaticId,
    paymentWebhookSecret: paySecret,
    shippingWebhookSecret: shipSecret,
    apiFn: mockApi,
    pollIntervalMs: 1,
  });
  assert.equal(run1.created, 6);
  assert.equal(run1.existing, 0);

  const statuses = new Set([...ordersById.values()].map((o) => o.status));
  for (const want of ["PREPARING", "SHIPPING", "COMPLETED", "CANCELLED", "RETURN_REQUESTED", "RETURNED"]) {
    assert.ok(statuses.has(want), `expected seeded order in status ${want}, got: ${[...statuses].join(", ")}`);
  }

  // Re-run must be 100% idempotent with zero new orders created.
  const run2 = await seedDemoOrders({
    buyerToken: "buyer-tok",
    buyerAddress: { id: "addr-1" },
    sellerByStaticShopId,
    productByStaticId,
    paymentWebhookSecret: paySecret,
    shippingWebhookSecret: shipSecret,
    apiFn: mockApi,
    pollIntervalMs: 1,
  });
  assert.equal(run2.created, 0);
  assert.equal(run2.existing, 6);
  assert.equal(ordersById.size, 6);
});

test("W3A D1: listAllAdminCategories queries /api/v1/admin/categories with admin JWT so seed stays idempotent when public /categories omits commission_rate_bps", async () => {
  const { readFileSync } = await import("node:fs");
  const { resolve, dirname } = await import("node:path");
  const { fileURLToPath } = await import("node:url");

  const seedSource = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "seed.mjs"), "utf8");
  assert.equal(
    /["'`]\/api\/v1\/categories["'`]/.test(seedSource),
    false,
    "seed.mjs must NOT fetch public /api/v1/categories (which omits commission_rate_bps under D1)"
  );

  const requestedPaths = [];
  const server = http.createServer((req, res) => {
    const parsed = new URL(req.url, "http://127.0.0.1");
    requestedPaths.push(parsed.pathname);

    if (parsed.pathname === "/api/v1/categories") {
      // D1: public /categories omits commission_rate_bps completely.
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          categories: [{ id: "cat-1", name: "Áo thun", slug: "ao-thun", parent_id: "", sort_order: 1 }],
        })
      );
      return;
    }

    if (parsed.pathname === "/api/v1/admin/categories") {
      if (req.headers.authorization !== "Bearer admin-jwt-d1") {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { code: "UNAUTHENTICATED" } }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          categories: [
            { id: "cat-1", name: "Áo thun", slug: "ao-thun", parent_id: "", commission_rate_bps: 500, sort_order: 1 },
            { id: "cat-2", name: "Áo polo", slug: "ao-polo", parent_id: "", commission_rate_bps: 550, sort_order: 2 },
          ],
        })
      );
      return;
    }

    res.writeHead(404);
    res.end();
  });

  await new Promise((resolvePromise, reject) => {
    server.on("error", reject);
    server.listen(0, "127.0.0.1", resolvePromise);
  });

  try {
    const { port } = server.address();
    process.env.SEED_GATEWAY_URL = `http://127.0.0.1:${port}`;
    const { listAllAdminCategories, buildCategoryUpdatePatch } = await import(`./seed.mjs?d1=${Date.now()}`);
    assert.equal(typeof listAllAdminCategories, "function");

    const cats = await listAllAdminCategories("admin-jwt-d1");
    assert.deepEqual(requestedPaths, ["/api/v1/admin/categories"]);
    assert.equal(cats.length, 2);
    assert.equal(cats[0].commission_rate_bps, 500);
    assert.equal(cats[1].commission_rate_bps, 550);

    // Matching commission_rate_bps must yield null patch -> zero spurious PUTs on re-seed!
    assert.equal(buildCategoryUpdatePatch(cats[0], { commission_rate_bps: 500 }), null);
    assert.equal(buildCategoryUpdatePatch(cats[1], { commission_rate_bps: 550 }), null);
  } finally {
    delete process.env.SEED_GATEWAY_URL;
    await new Promise((resolvePromise) => server.close(resolvePromise));
  }
});

test("W3A Round2 P1-1: buildCategorySeedPlanFromTree validates rates/slugs and seedCategories handles 409 conflict & zero-PUT rerun", async () => {
  const { buildCategorySeedPlanFromTree, seedCategories } = await import(
    `./seed.mjs?p11=${Date.now()}`
  );
  assert.equal(typeof seedCategories, "function");

  // Missing root commission_rate_bps or invalid non-integer/out-of-range values must throw.
  assert.throws(
    () => buildCategorySeedPlanFromTree({ roots: [{ slug: "no-rate", name: "No Rate" }] }),
    /no-rate/
  );
  for (const badVal of ["", false, -1, 10001, 5.5]) {
    assert.throws(
      () =>
        buildCategorySeedPlanFromTree({
          roots: [{ slug: "bad-rate", name: "Bad Rate", commission_rate_bps: badVal }],
        }),
      /bad-rate/
    );
  }
  assert.throws(
    () =>
      buildCategorySeedPlanFromTree({
        roots: [
          {
            slug: "dup-root",
            name: "Dup Root",
            commission_rate_bps: 500,
            children: [{ slug: "dup-root", name: "Dup Child" }],
          },
        ],
      }),
    /Duplicate category slug/
  );

  // Full 2-pass idempotency check against mock admin category API:
  const fixtureTree = {
    roots: [
      {
        slug: "thoi-trang",
        name: "Thời trang",
        commission_rate_bps: 550,
        children: [
          {
            slug: "ao-polo",
            name: "Áo polo",
            children: [{ slug: "polo-pique", name: "Polo Pique" }],
          },
        ],
      },
      {
        slug: "dien-tu-phu-kien",
        name: "Điện tử & Phụ kiện",
        commission_rate_bps: 300,
        children: [{ slug: "thiet-bi-am-thanh", name: "Thiết bị âm thanh" }],
      },
    ],
  };

  const stored = [];
  let putCalls = 0;
  let postCalls = 0;
  let getAdminCalls = 0;

  const mockApi = async (method, path, { token, body } = {}) => {
    assert.equal(token, "admin-jwt-p11");
    if (method === "GET" && path === "/api/v1/admin/categories") {
      getAdminCalls += 1;
      return { status: 200, ok: true, data: { categories: stored.map((c) => ({ ...c })) } };
    }
    if (method === "POST" && path === "/api/v1/admin/categories") {
      postCalls += 1;
      const created = {
        id: `cat-${stored.length + 1}`,
        name: body.name,
        slug: body.slug,
        parent_id: body.parent_id || "",
        commission_rate_bps: body.commission_rate_bps,
        sort_order: body.sort_order,
      };
      stored.push(created);
      return { status: 201, ok: true, data: { category: { ...created } } };
    }
    if (method === "PUT" && path.startsWith("/api/v1/admin/categories/")) {
      putCalls += 1;
      const id = path.split("/").pop();
      const target = stored.find((c) => c.id === id);
      assert.ok(target, `PUT target category ${id} not found`);
      Object.assign(target, body);
      return { status: 200, ok: true, data: { category: { ...target } } };
    }
    throw new Error(`unexpected API call: ${method} ${path}`);
  };

  const run1 = await seedCategories({
    adminToken: "admin-jwt-p11",
    categoryTree: fixtureTree,
    apiFn: mockApi,
  });
  assert.equal(run1.categories.created, 2);
  assert.equal(run1.childCategories.created, 3);
  assert.equal(putCalls, 0);
  assert.equal(postCalls, 5);

  const bySlug = new Map(stored.map((c) => [c.slug, c]));
  assert.equal(bySlug.get("polo-pique")?.commission_rate_bps, 550);
  assert.equal(bySlug.get("thiet-bi-am-thanh")?.commission_rate_bps, 300);
  assert.equal(bySlug.get("ao-polo")?.parent_id, bySlug.get("thoi-trang")?.id);
  assert.equal(bySlug.get("polo-pique")?.parent_id, bySlug.get("ao-polo")?.id);

  // Run 2 on already-seeded DB: ZERO POSTs, ZERO PUTs.
  postCalls = 0;
  putCalls = 0;
  const run2 = await seedCategories({
    adminToken: "admin-jwt-p11",
    categoryTree: fixtureTree,
    apiFn: mockApi,
  });
  assert.ok(getAdminCalls >= 2);
  assert.equal(run2.categories.created, 0);
  assert.equal(run2.categories.existing, 2);
  assert.equal(run2.categories.updated, 0);
  assert.equal(run2.childCategories.created, 0);
  assert.equal(run2.childCategories.existing, 3);
  assert.equal(run2.childCategories.updated, 0);
  assert.equal(postCalls, 0, "re-running seed on seeded DB must issue zero POSTs");
  assert.equal(putCalls, 0, "re-running seed on seeded DB must issue zero PUTs");

  // Round 4 [P3]: 409 conflict on POST /admin/categories must run buildCategoryUpdatePatch + PUT on refetched row.
  const raceStored = [
    { id: "cat-root-1", name: "Áo polo", slug: "ao-polo", parent_id: "", commission_rate_bps: 400, sort_order: 1 },
    { id: "cat-child-1", name: "Polo Pique", slug: "polo-pique", parent_id: "", commission_rate_bps: 400, sort_order: 101 },
  ];
  let getCount = 0;
  const racePuts = [];
  const raceApi = async (method, path, { body } = {}) => {
    if (method === "GET" && path === "/api/v1/admin/categories") {
      getCount += 1;
      return { status: 200, ok: true, data: { categories: getCount === 1 ? [] : raceStored.map((c) => ({ ...c })) } };
    }
    if (method === "POST" && path === "/api/v1/admin/categories") {
      return { status: 409, ok: false, data: { error: { code: "ALREADY_EXISTS" } } };
    }
    if (method === "PUT" && path.startsWith("/api/v1/admin/categories/")) {
      const id = path.split("/").pop();
      racePuts.push({ id, body });
      const target = raceStored.find((c) => c.id === id);
      Object.assign(target, body);
      return { status: 200, ok: true, data: { category: { ...target } } };
    }
    throw new Error(`unexpected race API call: ${method} ${path}`);
  };
  const raceRes = await seedCategories({
    adminToken: "admin-jwt-race",
    categoryTree: {
      roots: [
        {
          slug: "ao-polo",
          name: "Áo polo",
          commission_rate_bps: 550,
          children: [{ slug: "polo-pique", name: "Polo Pique" }],
        },
      ],
    },
    apiFn: raceApi,
  });
  assert.equal(raceRes.categories.updated, 1);
  assert.equal(raceRes.childCategories.updated, 1);
  assert.deepEqual(racePuts, [
    { id: "cat-root-1", body: { commission_rate_bps: 550 } },
    { id: "cat-child-1", body: { parent_id: "cat-root-1", commission_rate_bps: 550 } },
  ]);
});

test("W3B E19: ensureBuyerPhoneVerified verifies once in order, skips when verified, and unlocks COD orders", async () => {
  const { ensureBuyerPhoneVerified, seedDemoOrders } = await import(`./seed.mjs?e19=${Date.now()}`);
  const buyerEmail = "minhquan.nguyen@nexusmart.vn";
  const seenSnapshot = new Set(["msg-reg-1"]);
  const authCalls = [];
  const orders = new Map();
  const returns = new Map();
  let phoneVerified = false;
  let seq = 0;
  const ok = (data, status = 200) => ({ status, ok: true, data });

  const mockApi = async (method, path, { body } = {}) => {
    if (path.startsWith("/api/v1/users/me")) authCalls.push(`${method} ${path}`);
    if (method === "GET" && path === "/api/v1/users/me") return ok({ user: { email: buyerEmail, phone_verified: phoneVerified } });
    if (method === "POST" && path === "/api/v1/users/me/phone/otp") { assert.deepEqual(body, {}); return ok({ sent: true }); }
    if (method === "POST" && path === "/api/v1/users/me/phone/verify") {
      assert.equal(body.otp, "748291");
      phoneVerified = true;
      return ok({ verified: true, user: { phone_verified: true } });
    }
    if (method === "POST" && path === "/api/v1/checkout") {
      if (body.payment_method === "COD" && !phoneVerified) {
        return { status: 409, ok: false, data: { error: { code: "COD_PHONE_NOT_VERIFIED", message: "phone unverified" } } };
      }
      const id = `ord-${++seq}`;
      const ord = { id, checkout_group_id: `grp-${seq}`, payment_id: `pay-${seq}`, status: body.payment_method === "COD" ? "CONFIRMED" : "PENDING", total_payable_vnd: 200000, tracking_code: "", return_request_id: "" };
      orders.set(id, ord);
      return ok({ orders: [ord], idempotent_replay: false }, 201);
    }
    if (method === "GET" && path.startsWith("/api/v1/orders/")) return ok({ order: { ...orders.get(path.split("/").pop()) } });
    if (method === "POST" && path === "/webhooks/payment") {
      for (const o of orders.values()) if (o.checkout_group_id === body.order_group_id) o.status = "CONFIRMED";
      return ok({ ok: true });
    }
    if (method === "POST" && path === "/webhooks/shipping/ghn") {
      orders.get(body.order_id).status = body.raw_status === "delivering" ? "SHIPPING" : "DELIVERED";
      return ok({ ok: true });
    }
    if (method === "POST" && path.endsWith("/confirm")) { const o = orders.get(path.split("/")[5]); o.status = "PREPARING"; return ok({ order: { ...o } }); }
    if (method === "POST" && path.endsWith("/ship")) { const o = orders.get(path.split("/")[5]); o.tracking_code = `GHN-${o.id}`; return ok({ order: { ...o }, tracking_code: o.tracking_code }); }
    if (method === "POST" && path.endsWith("/confirm-received")) { const o = orders.get(path.split("/")[4]); o.status = "COMPLETED"; return ok({ order: { ...o } }); }
    if (method === "POST" && path.endsWith("/cancel")) { const o = orders.get(path.split("/")[4]); o.status = "CANCELLED"; return ok({ order: { ...o } }); }
    if (method === "POST" && path.endsWith("/return")) {
      const o = orders.get(path.split("/")[4]);
      o.status = "RETURN_REQUESTED";
      o.return_request_id = `ret-${o.id}`;
      returns.set(o.return_request_id, o.id);
      return ok({ order: { ...o }, return_request_id: o.return_request_id });
    }
    if (method === "POST" && path.endsWith("/respond")) { orders.get(returns.get(path.split("/")[5])).status = "RETURNED"; return ok({ ok: true }); }
    throw new Error(`unexpected call: ${method} ${path}`);
  };

  const sellerByStaticShopId = new Map(["shop-bach-dang", "shop-sai-gon", "shop-da-nang", "shop-ha-noi"].map((id) => [id, { token: `t-${id}`, backendShop: { id: `b-${id}` } }]));
  const productByStaticId = new Map(["prod-at-xamda", "prod-tat-cothap", "prod-short-run", "prod-aokhoac-gio", "prod-dolot-brief", "prod-jogger-tech"].map((id) => [id, { skus: [{ id: `sku-${id}`, stock: 20, available_stock: 20, is_active: true }] }]));
  const runOrders = () => seedDemoOrders({ buyerToken: "buyer-tok", buyerAddress: { id: "addr-1" }, sellerByStaticShopId, productByStaticId, paymentWebhookSecret: "s1", shippingWebhookSecret: "s2", apiFn: mockApi, pollIntervalMs: 1 });

  // (c) COD is blocked before verification, then all 6 demo orders succeed after verify.
  await assert.rejects(() => runOrders(), /COD_PHONE_NOT_VERIFIED/);
  orders.clear();

  // (a) Unverified buyer -> GET me -> POST otp -> POST verify (once each, passing seenIds).
  let receivedSeen = null;
  const first = await ensureBuyerPhoneVerified({
    buyerToken: "buyer-tok",
    buyerEmail,
    apiFn: mockApi,
    listSeenFn: async () => seenSnapshot,
    waitForOtpFn: async (email, _since, _timeout, seen) => {
      assert.equal(email, buyerEmail);
      receivedSeen = seen;
      return "748291";
    },
  });
  assert.equal(first, "created");
  assert.equal(receivedSeen, seenSnapshot);
  assert.deepEqual(authCalls, ["GET /api/v1/users/me", "POST /api/v1/users/me/phone/otp", "POST /api/v1/users/me/phone/verify"]);
  assert.equal((await runOrders()).created, 6);

  // (b) Already verified -> only GET me, zero otp/verify/Mailpit calls.
  authCalls.length = 0;
  const second = await ensureBuyerPhoneVerified({
    buyerToken: "buyer-tok",
    buyerEmail,
    apiFn: mockApi,
    listSeenFn: async () => assert.fail("must not read Mailpit when already verified"),
    waitForOtpFn: async () => assert.fail("must not wait for OTP when already verified"),
  });
  assert.equal(second, "existing");
  assert.deepEqual(authCalls, ["GET /api/v1/users/me"]);
});

test("Merge: seedShowcaseSites and seedChatSampleData publish idempotently and skip cleanly when unavailable", async () => {
  const { seedShowcaseSites, seedChatSampleData } = await import(`./seed.mjs?sites=${Date.now()}`);
  assert.equal(typeof seedShowcaseSites, "function");
  assert.equal(typeof seedChatSampleData, "function");

  const sellerByStaticShopId = new Map([
    ["shop-bach-dang", { token: "tok-bd", backendShop: { id: "s-bd" } }],
    ["shop-sai-gon", { token: "tok-sg", backendShop: { id: "s-sg" } }],
    ["shop-da-nang", { token: "tok-dn", backendShop: { id: "s-dn" } }],
    ["shop-ha-noi", { token: "tok-hn", backendShop: { id: "s-hn" } }],
  ]);
  const productByStaticId = new Map([
    ["prod-at-trang", { id: "p-at-trang", name: "Áo thun Trắng", min_price_vnd: 179000, images: ["/p.jpg"] }],
    ["prod-at-dryfit", { id: "p-at-dryfit", name: "Áo Dry-Fit", min_price_vnd: 159000, images: ["/d.jpg"] }],
  ]);

  const sitesByToken = new Map();
  const domainsByToken = new Map();
  let publishCount = 0;

  const siteApi = async (method, path, { token, body } = {}) => {
    if (method === "GET" && path === "/api/v1/site-templates") {
      return {
        status: 200,
        ok: true,
        data: {
          templates: [
            {
              id: "tpl-craft",
              slug: "craft-atelier",
              config: { schema_version: 2, layout: { archetype: "editorial" }, pages: { home: {} }, theme: { radius: "sm" } },
            },
          ],
        },
      };
    }
    if (method === "GET" && path === "/api/v1/seller/site") {
      const existing = sitesByToken.get(token);
      if (!existing) return { status: 404, ok: false, data: null };
      return { status: 200, ok: true, data: { site: existing } };
    }
    if (method === "GET" && path.startsWith("/api/v1/sites/by-host?host=")) {
      const host = decodeURIComponent(path.split("host=")[1]);
      for (const s of sitesByToken.values()) {
        if (s.status === "PUBLISHED" && (`${s.subdomain}.nexusmart.localhost` === host || s.primary_host === host)) {
          return { status: 200, ok: true, data: { site: s } };
        }
      }
      return { status: 404, ok: false, data: null };
    }
    if (method === "PUT" && path === "/api/v1/seller/site/draft") {
      const prev = sitesByToken.get(token) || {};
      sitesByToken.set(token, { ...prev, subdomain: body.subdomain, config: body.config, status: prev.status || "DRAFT" });
      return { status: 200, ok: true, data: { site: sitesByToken.get(token) } };
    }
    if (method === "POST" && path === "/api/v1/seller/site/publish") {
      publishCount += 1;
      const cur = sitesByToken.get(token);
      cur.status = "PUBLISHED";
      const activeCustom = (domainsByToken.get(token) || []).find((d) => d.status === "ACTIVE");
      cur.primary_host = activeCustom ? activeCustom.host : `${cur.subdomain}.nexusmart.localhost`;
      return { status: 200, ok: true, data: { site: cur } };
    }
    if (method === "GET" && path === "/api/v1/seller/site/domains") {
      return { status: 200, ok: true, data: { domains: domainsByToken.get(token) || [] } };
    }
    if (method === "POST" && path === "/api/v1/seller/site/domains") {
      const list = domainsByToken.get(token) || [];
      const dom = { id: `dom-${list.length + 1}`, host: body.hostname, kind: "CUSTOM", status: "PENDING" };
      list.push(dom);
      domainsByToken.set(token, list);
      return { status: 201, ok: true, data: { domain: dom } };
    }
    if (method === "POST" && path.endsWith("/check")) {
      const dom = (domainsByToken.get(token) || [])[0];
      dom.status = "ACTIVE";
      sitesByToken.get(token).primary_host = dom.host;
      return { status: 200, ok: true, data: { domain: dom } };
    }
    throw new Error(`unexpected siteApi call: ${method} ${path}`);
  };

  const s1 = await seedShowcaseSites({ sellerByStaticShopId, productByStaticId, apiFn: siteApi });
  assert.equal(s1.created, 4);
  assert.equal(s1.existing, 0);
  assert.equal(s1.templates.applied, 1);
  assert.equal(s1.sites["bachdang-cotton"].status, "PUBLISHED");
  assert.equal(s1.sites["saigon-basics"].status, "PUBLISHED");
  assert.equal(s1.sites["hanoi-knit"].custom_domain_status, "ACTIVE");
  assert.equal(s1.sites["danang-naturals"].custom_domain_status, "PENDING");
  assert.equal(publishCount, 4);

  // Second run reuses all 4 sites without republishing.
  const s2 = await seedShowcaseSites({ sellerByStaticShopId, productByStaticId, apiFn: siteApi });
  assert.equal(s2.created, 0);
  assert.equal(s2.existing, 4);
  assert.equal(publishCount, 4);

  // Subdomain migration: a PUBLISHED site with an old subdomain transitions to the new subdomain
  // in a single run (1 draft PUT + 1 publish POST), and a subsequent run does 0 publishes.
  const bdSite = sitesByToken.get("tok-bd");
  bdSite.subdomain = "bach-dang";
  bdSite.primary_host = "bach-dang.nexusmart.localhost";
  const hnSite = sitesByToken.get("tok-hn");
  hnSite.subdomain = "ha-noi";
  hnSite.primary_host = "hanoi-knit.verified.test";
  const pubBeforeMig = publishCount;
  const sMig = await seedShowcaseSites({ sellerByStaticShopId, productByStaticId, apiFn: siteApi });
  assert.equal(sMig.created, 2, "only the 2 sites whose subdomain changed should republish");
  assert.equal(sMig.existing, 2);
  assert.equal(publishCount, pubBeforeMig + 2);
  assert.equal(sitesByToken.get("tok-bd").subdomain, "bachdang-cotton");
  assert.equal(sitesByToken.get("tok-hn").subdomain, "hanoi-knit");
  const sMigRerun = await seedShowcaseSites({ sellerByStaticShopId, productByStaticId, apiFn: siteApi });
  assert.equal(sMigRerun.created, 0, "rerun after subdomain migration must not republish");
  assert.equal(sMigRerun.existing, 4);
  assert.equal(publishCount, pubBeforeMig + 2);

  // Chat skips gracefully when service returns 503.
  const chatSkipped = await seedChatSampleData({
    buyerToken: "buyer-tok",
    sellerByStaticShopId,
    productByStaticId,
    apiFn: async () => ({ status: 503, ok: false, data: null }),
  });
  assert.equal(chatSkipped.skipped, true);

  // Chat seeds auto-reply + 3 messages per shop and is idempotent on replay.
  const autoReplies = new Map();
  const messagesByConv = new Map();
  const chatApi = async (method, path, { token, body } = {}) => {
    if (method === "GET" && path.startsWith("/api/v1/chat/conversations?")) {
      return { status: 200, ok: true, data: { items: [] } };
    }
    if (method === "GET" && path === "/api/v1/seller/chat/auto-reply") {
      return { status: 200, ok: true, data: { config: { enabled: Boolean(autoReplies.get(token)) } } };
    }
    if (method === "PUT" && path === "/api/v1/seller/chat/auto-reply") {
      autoReplies.set(token, body);
      return { status: 200, ok: true, data: { config: body } };
    }
    if (method === "POST" && path === "/api/v1/chat/conversations") {
      return { status: 200, ok: true, data: { conversation: { id: `conv-${body.shop_id}` } } };
    }
    if (method === "GET" && path.includes("/messages?limit=")) {
      const convId = path.split("/")[5];
      return { status: 200, ok: true, data: { items: messagesByConv.get(convId) || [] } };
    }
    if (method === "POST" && path.endsWith("/messages")) {
      const convId = path.split("/")[5];
      const list = messagesByConv.get(convId) || [];
      list.push(body);
      messagesByConv.set(convId, list);
      return { status: 201, ok: true, data: { message: body } };
    }
    throw new Error(`unexpected chatApi call: ${method} ${path}`);
  };
  const c1 = await seedChatSampleData({ buyerToken: "buyer-tok", sellerByStaticShopId, productByStaticId, apiFn: chatApi });
  assert.equal(c1.skipped, false);
  assert.equal(c1.created, 2);
  assert.equal(c1.messagesSent, 6);
  const c2 = await seedChatSampleData({ buyerToken: "buyer-tok", sellerByStaticShopId, productByStaticId, apiFn: chatApi });
  assert.equal(c2.created, 0);
  assert.equal(c2.existing, 2);
  assert.equal(c2.messagesSent, 0);
});

test("F-01: seedShowcaseCollections creates 4 visible showcase collections idempotently with valid cover URLs and products", async () => {
  const { buildShowcaseCollectionSpecs, seedShowcaseCollections } = await import(
    `./seed.mjs?f01=${Date.now()}`
  );
  assert.equal(typeof buildShowcaseCollectionSpecs, "function");
  assert.equal(typeof seedShowcaseCollections, "function");

  const sellerByStaticShopId = new Map([
    ["shop-bach-dang", { token: "tok-bd", backendShop: { id: "s-bd" } }],
    ["shop-sai-gon", { token: "tok-sg", backendShop: { id: "s-sg" } }],
    ["shop-da-nang", { token: "tok-dn", backendShop: { id: "s-dn" } }],
    ["shop-ha-noi", { token: "tok-hn", backendShop: { id: "s-hn" } }],
  ]);

  const staticIds = [
    "prod-at-trang",
    "prod-at-xamda",
    "prod-at-xanhthan",
    "prod-short-run",
    "prod-short-daily",
    "prod-at-dryfit",
    "prod-aokhoac-gio",
    "prod-polo-kem",
    "prod-polo-xanhda",
    "prod-short-linen",
    "prod-tat-cotrung",
    "prod-tat-cothap",
  ];
  const productByStaticId = new Map(staticIds.map((id) => [id, { id: `uuid-${id}` }]));

  const specs = buildShowcaseCollectionSpecs(productByStaticId);
  assert.deepEqual(
    specs.map((s) => s.slug),
    [
      "cotton-220gsm-bach-dang",
      "chay-bo-sai-gon",
      "cong-so-soi-tu-nhien",
      "combo-tat-cotton-ha-noi",
    ]
  );
  for (const spec of specs) {
    assert.ok(spec.productIds.length >= 2, `collection ${spec.slug} must have products`);
    assert.match(
      spec.coverImageUrl,
      /^\/(banners|products|models)\/[^/]+$/,
      `collection ${spec.slug} cover_image_url must match backend static prefix allowlist`
    );
  }

  const byToken = new Map();
  let postCount = 0;
  let putMetaCount = 0;
  let putProductsCount = 0;

  const colApi = async (method, path, { token, body } = {}) => {
    const list = byToken.get(token) || [];
    if (method === "GET" && path.startsWith("/api/v1/seller/collections?")) {
      return { status: 200, ok: true, data: { items: list, page: 1, page_size: 100, total: list.length } };
    }
    if (method === "POST" && path === "/api/v1/seller/collections") {
      postCount += 1;
      const col = {
        id: `col-${postCount}`,
        title: body.title,
        slug: body.slug,
        description: body.description,
        cover_image_url: body.cover_image_url,
        type: body.type,
        sort_order: body.sort_order,
        is_visible: body.is_visible,
        position: body.position,
        product_count: (body.manual_product_ids || []).length,
        manual_product_ids: [...(body.manual_product_ids || [])],
      };
      list.push(col);
      byToken.set(token, list);
      return { status: 201, ok: true, data: { collection: col } };
    }
    if (method === "PUT" && path.startsWith("/api/v1/seller/collections/") && path.endsWith("/products")) {
      putProductsCount += 1;
      const id = path.split("/")[5];
      const col = list.find((c) => c.id === id);
      col.manual_product_ids = [...body.product_ids];
      col.product_count = body.product_ids.length;
      return { status: 200, ok: true, data: { collection: col } };
    }
    if (method === "PUT" && path.startsWith("/api/v1/seller/collections/")) {
      putMetaCount += 1;
      const id = path.split("/")[5];
      const col = list.find((c) => c.id === id);
      Object.assign(col, {
        title: body.title,
        slug: body.slug,
        description: body.description,
        cover_image_url: body.cover_image_url,
        is_visible: body.is_visible,
        position: body.position,
      });
      return { status: 200, ok: true, data: { collection: col } };
    }
    throw new Error(`unexpected colApi call: ${method} ${path}`);
  };

  // 1st run creates all 4 visible collections with products.
  const r1 = await seedShowcaseCollections({ sellerByStaticShopId, productByStaticId, apiFn: colApi });
  assert.equal(r1.created, 4);
  assert.equal(r1.existing, 0);
  assert.equal(r1.updated, 0);
  assert.equal(postCount, 4);
  assert.equal(r1.collections["cotton-220gsm-bach-dang"].is_visible, true);
  assert.equal(r1.collections["cotton-220gsm-bach-dang"].product_count, 3);
  assert.equal(r1.collections["chay-bo-sai-gon"].product_count, 4);
  assert.equal(r1.collections["cong-so-soi-tu-nhien"].product_count, 3);
  assert.equal(r1.collections["combo-tat-cotton-ha-noi"].product_count, 2);

  // 2nd run is fully idempotent: no duplicates, no writes.
  const r2 = await seedShowcaseCollections({ sellerByStaticShopId, productByStaticId, apiFn: colApi });
  assert.equal(r2.created, 0);
  assert.equal(r2.existing, 4);
  assert.equal(r2.updated, 0);
  assert.equal(postCount, 4);
  assert.equal(putMetaCount, 0);
  assert.equal(putProductsCount, 0);

  // If a collection was hidden and emptied, rerunning restores visibility and products without creating duplicates.
  const hnCol = byToken.get("tok-hn")[0];
  hnCol.is_visible = false;
  hnCol.product_count = 0;
  const r3 = await seedShowcaseCollections({ sellerByStaticShopId, productByStaticId, apiFn: colApi });
  assert.equal(r3.created, 0);
  assert.equal(r3.existing, 4);
  assert.equal(r3.updated, 1);
  assert.equal(postCount, 4);
  assert.equal(putMetaCount, 1);
  assert.equal(putProductsCount, 1);
  assert.equal(hnCol.is_visible, true);
  assert.equal(hnCol.product_count, 2);
});

test("parses SEED_LAYERS and rejects unknown", async () => {
  const { parseSeedLayers } = await import(`./seed.mjs?layers=${Date.now()}`);
  assert.equal(typeof parseSeedLayers, "function");

  assert.deepEqual([...parseSeedLayers(undefined)], ["nen", "trung-bay", "hoat-dong"]);
  assert.deepEqual([...parseSeedLayers("")], ["nen", "trung-bay", "hoat-dong"]);
  assert.deepEqual([...parseSeedLayers("nen, trung-bay ")], ["nen", "trung-bay"]);
  assert.deepEqual([...parseSeedLayers("NEN,TRUNG-BAY,nen")], ["nen", "trung-bay"]);

  assert.throws(
    () => parseSeedLayers("nen,unknown-layer"),
    (err) => err?.exitCode === 2 && /unknown-layer/i.test(err?.message || "")
  );
  assert.throws(
    () => parseSeedLayers(","),
    (err) => err?.exitCode === 2
  );
});

test("prod profile rejects activity layer", async () => {
  const { validateSeedConfig } = await import(`./seed.mjs?prodrej=${Date.now()}`);
  assert.equal(typeof validateSeedConfig, "function");

  assert.throws(
    () =>
      validateSeedConfig({
        rawLayers: "nen,trung-bay,hoat-dong",
        rawProfile: "prod",
        passwordsFile: "/tmp/some-passwords.json",
      }),
    (err) => err?.exitCode === 2 && /hoat-dong|prod/i.test(err?.message || "")
  );

  // Default SEED_LAYERS includes hoat-dong, so prod must reject default too.
  assert.throws(
    () =>
      validateSeedConfig({
        rawLayers: "",
        rawProfile: "prod",
        passwordsFile: "/tmp/some-passwords.json",
      }),
    (err) => err?.exitCode === 2
  );

  // Prod without SEED_PASSWORDS_FILE must also reject with exit code 2.
  assert.throws(
    () =>
      validateSeedConfig({
        rawLayers: "nen,trung-bay",
        rawProfile: "prod",
        passwordsFile: "",
      }),
    (err) => err?.exitCode === 2 && /SEED_PASSWORDS_FILE/i.test(err?.message || "")
  );

  // Valid prod config succeeds when real admin credentials come from env.
  const cfg = validateSeedConfig({
    rawLayers: "nen,trung-bay",
    rawProfile: "prod",
    passwordsFile: "/tmp/valid-prod-passwords.json",
    env: {
      ADMIN_BOOTSTRAP_EMAIL: "ops@nexusmartai.store",
      ADMIN_BOOTSTRAP_PASSWORD: "ProdStrong!987654321",
    },
  });
  assert.equal(cfg.profile, "prod");
  assert.deepEqual([...cfg.layers], ["nen", "trung-bay"]);
});

test("prod profile writes generated passwords with mode 0600 and never logs them", async () => {
  const { mkdtempSync, readFileSync, rmSync, statSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { createProdPasswordStore, resolveShowcaseSellerEmail } = await import(
    `./seed.mjs?prodpass=${Date.now()}`
  );
  assert.equal(typeof createProdPasswordStore, "function");
  assert.equal(typeof resolveShowcaseSellerEmail, "function");

  // 4 legacy shops in prod use <slug>@shop-mau.nexusmart.invalid; dev preserves @nexusmart.local.
  assert.equal(
    resolveShowcaseSellerEmail({ id: "shop-bach-dang", slug: "xuong-det-bach-dang" }, "prod"),
    "xuong-det-bach-dang@shop-mau.nexusmart.invalid"
  );
  assert.equal(
    resolveShowcaseSellerEmail({ id: "shop-bach-dang", slug: "xuong-det-bach-dang" }, "dev"),
    "seller@nexusmart.local"
  );

  const dir = mkdtempSync(join(tmpdir(), "nm-prod-pass-"));
  const filePath = join(dir, "passwords.json");
  const capturedLogs = [];
  const origLog = console.log;
  const origWarn = console.warn;
  const origErr = console.error;
  console.log = (...args) => capturedLogs.push(args.join(" "));
  console.warn = (...args) => capturedLogs.push(args.join(" "));
  console.error = (...args) => capturedLogs.push(args.join(" "));

  try {
    const store = createProdPasswordStore(filePath);
    const pw1 = store.getPassword("xuong-det-bach-dang@shop-mau.nexusmart.invalid");
    const pw2 = store.getPassword("gom-men-lam@shop-mau.nexusmart.invalid");

    assert.equal(typeof pw1, "string");
    assert.equal(pw1.length, 24, "generated password must be 24 characters");
    assert.equal(pw2.length, 24);
    assert.notEqual(pw1, pw2);

    // Re-reading returns the same password without regenerating.
    assert.equal(store.getPassword("xuong-det-bach-dang@shop-mau.nexusmart.invalid"), pw1);

    // File exists with exact mode 0600 on POSIX (Windows NTFS ignores POSIX mode bits).
    if (process.platform !== "win32") {
      const mode = statSync(filePath).mode & 0o777;
      assert.equal(mode, 0o600, `expected file mode 0600, got 0${mode.toString(8)}`);
    }

    const saved = JSON.parse(readFileSync(filePath, "utf8"));
    assert.equal(saved["xuong-det-bach-dang@shop-mau.nexusmart.invalid"], pw1);
    assert.equal(saved["gom-men-lam@shop-mau.nexusmart.invalid"], pw2);

    // Reloading from disk preserves passwords.
    const store2 = createProdPasswordStore(filePath);
    assert.equal(store2.getPassword("xuong-det-bach-dang@shop-mau.nexusmart.invalid"), pw1);

    // Unwritable / non-existent parent dir must fail immediately.
    assert.throws(() => createProdPasswordStore(join(dir, "missing-dir", "p.json")));

    // Passwords must never appear in any log output.
    const allLogs = capturedLogs.join("\n");
    assert.equal(allLogs.includes(pw1), false, "pw1 must never be logged");
    assert.equal(allLogs.includes(pw2), false, "pw2 must never be logged");
  } finally {
    console.log = origLog;
    console.warn = origWarn;
    console.error = origErr;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("retries 429 honoring Retry-After", async () => {
  const { apiRequest } = await import(`./seed.mjs?retry429=${Date.now()}`);

  // 1. Honors Retry-After header and succeeds after 2 rate limits.
  const waits1 = [];
  let calls1 = 0;
  const fakeFetch1 = async () => {
    calls1 += 1;
    if (calls1 === 1) {
      return new Response(JSON.stringify({ error: { code: "RATE_LIMITED" } }), {
        status: 429,
        headers: { "Retry-After": "5" },
      });
    }
    if (calls1 === 2) {
      return new Response(JSON.stringify({ error: { code: "RATE_LIMITED" } }), {
        status: 429,
        headers: { "Retry-After": "3" },
      });
    }
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  const res1 = await apiRequest("GET", "/api/v1/test", {
    fetchFn: fakeFetch1,
    sleepFn: async (ms) => {
      waits1.push(ms);
    },
  });
  assert.equal(res1.status, 200);
  assert.deepEqual(res1.data, { ok: true });
  assert.equal(calls1, 3);
  assert.deepEqual(waits1, [5000, 3000]);

  // 2. Without Retry-After: starts at 5s, doubles up to 60s, max 6 retries (7 total attempts), then throws.
  const waits2 = [];
  let calls2 = 0;
  const fakeFetch2 = async () => {
    calls2 += 1;
    return new Response(JSON.stringify({ error: { code: "RATE_LIMITED", message: "slow down" } }), {
      status: 429,
    });
  };

  await assert.rejects(
    () =>
      apiRequest("GET", "/api/v1/always-429", {
        fetchFn: fakeFetch2,
        sleepFn: async (ms) => {
          waits2.push(ms);
        },
      }),
    /429/
  );
  assert.equal(calls2, 7, "must try initial + 6 retries = 7 total attempts");
  assert.deepEqual(waits2, [5000, 10000, 20000, 40000, 60000, 60000]);
});

test("resolveLocation throws on unknown ward", async () => {
  const { ShippingDirectory } = await import(`./seed.mjs?loc=${Date.now()}`);
  assert.equal(typeof ShippingDirectory, "function");

  const mockApi = async (method, path) => {
    if (method === "GET" && path === "/api/v1/shipping/provinces") {
      return {
        status: 200,
        ok: true,
        data: {
          provinces: [
            { code: "01", name: "Thành phố Hà Nội" },
            { code: "79", name: "Thành phố Hồ Chí Minh" },
          ],
        },
      };
    }
    if (method === "GET" && path === "/api/v1/shipping/provinces/79/wards") {
      return {
        status: 200,
        ok: true,
        data: {
          wards: [
            { code: "25942", name: "Phường Thủ Dầu Một" },
            { code: "27094", name: "Phường An Khánh" },
            { code: "27139", name: "Phường Xuân Hòa" },
          ],
        },
      };
    }
    if (method === "GET" && path === "/api/v1/shipping/provinces/01/wards") {
      return {
        status: 200,
        ok: true,
        data: {
          wards: [
            { code: "00577", name: "Xã Bát Tràng" },
            { code: "00256", name: "Phường Hai Bà Trưng" },
          ],
        },
      };
    }
    throw new Error(`unexpected mock call: ${method} ${path}`);
  };

  const dir = new ShippingDirectory(mockApi);
  await dir.load();

  // Valid ward matches (full address string AND bare ward name without prefix).
  const okHcm = await dir.resolveLocation(
    "Thành phố Hồ Chí Minh",
    "Số 118 đường Nguyễn Văn Hưởng, Phường An Khánh, Thành phố Hồ Chí Minh"
  );
  assert.equal(okHcm.province.code, "79");
  assert.equal(okHcm.ward.code, "27094");

  const okHn = await dir.resolveLocation("Hà Nội", "Bát Tràng");
  assert.equal(okHn.province.code, "01");
  assert.equal(okHn.ward.code, "00577");

  // Unknown ward ("Phường Thảo Điền") MUST throw with province/ward hints, NEVER fall back to wards[0].
  await assert.rejects(
    () =>
      dir.resolveLocation(
        "Thành phố Hồ Chí Minh",
        "Số 118 đường Nguyễn Văn Hưởng, Phường Thảo Điền, Thành phố Hồ Chí Minh"
      ),
    (err) =>
      /Thảo Điền/i.test(err?.message || "") &&
      /Hồ Chí Minh/i.test(err?.message || "") &&
      /An Khánh|Thủ Dầu Một|Xuân Hòa/i.test(err?.message || "")
  );

  // Unknown province MUST also throw with suggestions.
  await assert.rejects(
    () => dir.resolveLocation("Tỉnh Không Tồn Tại", "Phường ABC"),
    (err) => /Không Tồn Tại/i.test(err?.message || "") && /Hà Nội|Hồ Chí Minh/i.test(err?.message || "")
  );

  // All 4 legacy showcase shops in web/src/data/shops.ts must resolve cleanly against official 2025 wards.
  const { readFileSync } = await import("node:fs");
  const { gunzipSync } = await import("node:zlib");
  const { resolve, dirname } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const { SHOPS } = await import("../../web/src/data/shops.ts");
  const admin2025Path = resolve(
    dirname(fileURLToPath(import.meta.url)),
    "../../services/shipping/internal/address/data/vn_admin_2025.json.gz"
  );
  const admin2025 = JSON.parse(gunzipSync(readFileSync(admin2025Path)));
  const realDir = new ShippingDirectory(async (method, path) => {
    if (method === "GET" && path === "/api/v1/shipping/provinces") {
      return { status: 200, ok: true, data: { provinces: admin2025.provinces } };
    }
    const m = path.match(/^\/api\/v1\/shipping\/provinces\/([^/]+)\/wards$/);
    if (method === "GET" && m) {
      const code = decodeURIComponent(m[1]);
      return {
        status: 200,
        ok: true,
        data: { wards: admin2025.wards.filter((w) => w.province_code === code) },
      };
    }
    throw new Error(`unexpected call: ${method} ${path}`);
  });
  await realDir.load();
  for (const shop of SHOPS) {
    assert.equal(
      shop.warehouseAddress.includes("Thảo Điền"),
      false,
      `shop ${shop.id} must not reference merged ward Thảo Điền`
    );
    const resolved = await realDir.resolveLocation(shop.city, shop.warehouseAddress);
    assert.ok(resolved.province.code && resolved.ward.code, `shop ${shop.id} must resolve province & ward`);
  }
});

test("converges on legacy category tree", async () => {
  const { seedCategories } = await import(`./seed.mjs?catconv=${Date.now()}`);

  // Simulate a legacy DB with flat apparel roots + ao-khoac-gio under tat-phu-kien + old rates.
  const stored = [
    { id: "leg-at", name: "Áo thun", slug: "ao-thun", parent_id: "", commission_rate_bps: 500, sort_order: 1 },
    { id: "leg-cc", name: "Cotton Compact 220gsm", slug: "cotton-compact", parent_id: "leg-at", commission_rate_bps: 500, sort_order: 101 },
    { id: "leg-tp", name: "Tất & phụ kiện", slug: "tat-phu-kien", parent_id: "", commission_rate_bps: 500, sort_order: 6 },
    { id: "leg-akg", name: "Áo khoác gió gấp gọn", slug: "ao-khoac-gio", parent_id: "leg-tp", commission_rate_bps: 500, sort_order: 603 },
    { id: "leg-nc", name: "Nhà cửa & Đời sống", slug: "nha-cua-doi-song", parent_id: "", commission_rate_bps: 500, sort_order: 7 },
    { id: "leg-gs", name: "Gốm sứ & Đồ bếp", slug: "gom-su-do-bep", parent_id: "leg-nc", commission_rate_bps: 500, sort_order: 701 },
  ];

  // Fixture tree matching categories.json contract (missing bps inherits nearest ancestor).
  const categoryTree = {
    roots: [
      {
        slug: "thoi-trang",
        name: "Thời trang",
        commission_rate_bps: 550,
        children: [
          {
            slug: "ao-thun",
            name: "Áo thun",
            children: [{ slug: "cotton-compact", name: "Cotton Compact 220gsm" }],
          },
          {
            slug: "ao-khoac",
            name: "Áo khoác",
            children: [{ slug: "ao-khoac-gio", name: "Áo khoác gió gấp gọn" }],
          },
          {
            slug: "tat-phu-kien",
            name: "Tất & phụ kiện",
            commission_rate_bps: 500,
          },
        ],
      },
      {
        slug: "nha-cua-doi-song",
        name: "Nhà cửa & Đời sống",
        commission_rate_bps: 450,
        children: [{ slug: "gom-su-do-bep", name: "Gốm sứ & Đồ bếp" }],
      },
    ],
  };

  const posts = [];
  const puts = [];
  const mockApi = async (method, path, { body } = {}) => {
    if (method === "GET" && path === "/api/v1/admin/categories") {
      return { status: 200, ok: true, data: { categories: stored.map((c) => ({ ...c })) } };
    }
    if (method === "POST" && path === "/api/v1/admin/categories") {
      posts.push(body.slug);
      assert.equal(
        stored.some((c) => c.slug === body.slug),
        false,
        `must not duplicate existing category ${body.slug}`
      );
      const created = {
        id: `new-${body.slug}`,
        name: body.name,
        slug: body.slug,
        parent_id: body.parent_id || "",
        commission_rate_bps: body.commission_rate_bps,
        sort_order: body.sort_order,
      };
      stored.push(created);
      return { status: 201, ok: true, data: { category: { ...created } } };
    }
    if (method === "PUT" && path.startsWith("/api/v1/admin/categories/")) {
      const id = path.split("/").pop();
      puts.push({ id, body });
      const target = stored.find((c) => c.id === id);
      assert.ok(target, `PUT target ${id} missing`);
      Object.assign(target, body);
      return { status: 200, ok: true, data: { category: { ...target } } };
    }
    throw new Error(`unexpected call: ${method} ${path}`);
  };

  // Run 1: creates ONLY thoi-trang and ao-khoac; reparents ao-thun, tat-phu-kien, ao-khoac-gio and updates bps.
  const run1 = await seedCategories({
    adminToken: "admin-tok",
    categoryTree,
    apiFn: mockApi,
  });

  assert.deepEqual(posts, ["thoi-trang", "ao-khoac"]);
  const bySlug = new Map(stored.map((c) => [c.slug, c]));
  assert.equal(bySlug.get("ao-thun").id, "leg-at", "legacy id preserved");
  assert.equal(bySlug.get("ao-thun").parent_id, "new-thoi-trang");
  assert.equal(bySlug.get("ao-thun").commission_rate_bps, 550);
  assert.equal(bySlug.get("cotton-compact").parent_id, "leg-at");
  assert.equal(bySlug.get("cotton-compact").commission_rate_bps, 550);
  assert.equal(bySlug.get("ao-khoac").parent_id, "new-thoi-trang");
  assert.equal(bySlug.get("ao-khoac-gio").id, "leg-akg", "legacy id preserved");
  assert.equal(bySlug.get("ao-khoac-gio").parent_id, "new-ao-khoac");
  assert.equal(bySlug.get("ao-khoac-gio").commission_rate_bps, 550);
  assert.equal(bySlug.get("tat-phu-kien").parent_id, "new-thoi-trang");
  assert.equal(bySlug.get("tat-phu-kien").commission_rate_bps, 500);
  assert.equal(bySlug.get("nha-cua-doi-song").commission_rate_bps, 450);
  assert.equal(bySlug.get("gom-su-do-bep").commission_rate_bps, 450);
  assert.equal(run1.categories.created, 1);
  assert.equal(run1.childCategories.created, 1);

  // Run 2: ZERO POSTs, ZERO PUTs.
  posts.length = 0;
  puts.length = 0;
  const run2 = await seedCategories({
    adminToken: "admin-tok",
    categoryTree,
    apiFn: mockApi,
  });
  assert.equal(posts.length, 0, "run 2 must issue 0 POSTs");
  assert.equal(puts.length, 0, "run 2 must issue 0 PUTs");
  assert.equal(run2.categories.created, 0);
  assert.equal(run2.categories.updated, 0);
  assert.equal(run2.childCategories.created, 0);
  assert.equal(run2.childCategories.updated, 0);
});

test("banned keyword preview guard", async () => {
  const { seedBannedKeywords } = await import(`./seed.mjs?bkw=${Date.now()}`);
  assert.equal(typeof seedBannedKeywords, "function");

  const showcaseShopIds = new Set(["shop-1", "shop-2"]);

  // Case 1: preview sample belongs to one of the 14 showcase shops -> abort, 0 POSTs.
  let postCount1 = 0;
  await assert.rejects(
    () =>
      seedBannedKeywords({
        adminToken: "admin-tok",
        keywords: [{ term: "chữa khỏi", category: "HEALTH_CLAIM", action: "BLOCK" }],
        showcaseShopIds,
        apiFn: async (method, path) => {
          if (method === "GET" && path.startsWith("/api/v1/admin/banned-keywords")) {
            return { status: 200, ok: true, data: { items: [], total: 0 } };
          }
          if (method === "POST" && path === "/api/v1/admin/banned-keywords/preview") {
            return {
              status: 200,
              ok: true,
              data: {
                affected_count: 1,
                samples: [
                  {
                    product_id: "p-bad",
                    shop_id: "shop-2",
                    name: "Trà thảo mộc chữa khỏi đau đầu",
                    slug: "tra-thao-moc",
                  },
                ],
              },
            };
          }
          if (method === "POST" && path === "/api/v1/admin/banned-keywords") {
            postCount1 += 1;
          }
          throw new Error(`unexpected call: ${method} ${path}`);
        },
      }),
    (err) => /chữa khỏi/i.test(err?.message || "") && /Trà thảo mộc|p-bad/i.test(err?.message || "")
  );
  assert.equal(postCount1, 0, "must not create banned keyword when preview hits showcase product");

  // Case 2: affected_count > samples.length (truncated by 20-item cap, showcase product could be masked by 20k catalog) -> abort, 0 POSTs.
  let postCount2 = 0;
  await assert.rejects(
    () =>
      seedBannedKeywords({
        adminToken: "admin-tok",
        keywords: [{ term: "hàng giả", category: "COUNTERFEIT", action: "BLOCK" }],
        showcaseShopIds,
        apiFn: async (method, path) => {
          if (method === "GET" && path.startsWith("/api/v1/admin/banned-keywords")) {
            return { status: 200, ok: true, data: { items: [], total: 0 } };
          }
          if (method === "POST" && path === "/api/v1/admin/banned-keywords/preview") {
            return {
              status: 200,
              ok: true,
              data: {
                affected_count: 25,
                samples: Array.from({ length: 20 }, (_, i) => ({
                  product_id: `cat-p-${i}`,
                  shop_id: "shop-catalog-20k",
                  name: `Catalog prod ${i}`,
                })),
              },
            };
          }
          if (method === "POST" && path === "/api/v1/admin/banned-keywords") {
            postCount2 += 1;
          }
          throw new Error(`unexpected call: ${method} ${path}`);
        },
      }),
    (err) => /hàng giả/i.test(err?.message || "") && /25/.test(err?.message || "")
  );
  assert.equal(postCount2, 0, "must not create banned keyword when preview is truncated");

  // Case 3: clean preview creates keyword, and re-run skips existing with 0 POSTs.
  const stored = [];
  let postCount3 = 0;
  const cleanApi = async (method, path, { body } = {}) => {
    if (method === "GET" && path.startsWith("/api/v1/admin/banned-keywords")) {
      return { status: 200, ok: true, data: { items: stored, total: stored.length } };
    }
    if (method === "POST" && path === "/api/v1/admin/banned-keywords/preview") {
      return { status: 200, ok: true, data: { affected_count: 0, samples: [] } };
    }
    if (method === "POST" && path === "/api/v1/admin/banned-keywords") {
      postCount3 += 1;
      const kw = { id: `kw-${postCount3}`, ...body, is_active: true };
      stored.push(kw);
      return { status: 201, ok: true, data: { keyword: kw } };
    }
    throw new Error(`unexpected call: ${method} ${path}`);
  };
  const kwList = [
    { term: "hàng nhái", category: "COUNTERFEIT", action: "BLOCK" },
    { term: "xách tay không hóa đơn", category: "POLICY", action: "REVIEW" },
  ];
  const r1 = await seedBannedKeywords({ adminToken: "admin-tok", keywords: kwList, showcaseShopIds, apiFn: cleanApi });
  assert.equal(r1.created, 2);
  assert.equal(r1.existing, 0);
  const r2 = await seedBannedKeywords({ adminToken: "admin-tok", keywords: kwList, showcaseShopIds, apiFn: cleanApi });
  assert.equal(r2.created, 0);
  assert.equal(r2.existing, 2);
  assert.equal(postCount3, 2);
});

test("label prefix is added once", async () => {
  const { SAMPLE_SHOP_LABEL, ensureSampleShopLabel, buildShowcaseSiteSpecs } = await import(
    `./seed.mjs?label=${Date.now()}`
  );
  assert.equal(SAMPLE_SHOP_LABEL, "Cửa hàng mẫu minh hoạ nền tảng NexusMart.");
  assert.equal(typeof ensureSampleShopLabel, "function");

  const base = "Chủ động khâu dệt kim tròn và xử lý chống co rút.";
  const once = ensureSampleShopLabel(base);
  assert.equal(once, `${SAMPLE_SHOP_LABEL} ${base}`);

  // Calling again MUST NOT duplicate the prefix.
  const twice = ensureSampleShopLabel(once);
  assert.equal(twice, once);
  assert.equal(twice.split(SAMPLE_SHOP_LABEL).length - 1, 1);

  // Already-prefixed text (including minor tone variant "họa") must not duplicate either.
  assert.equal(
    ensureSampleShopLabel("Cửa hàng mẫu minh hoạ nền tảng NexusMart. Gốm Bát Tràng.").split(
      "Cửa hàng mẫu"
    ).length - 1,
    1
  );

  // All 4 legacy showcase sites include the label on top hero/banner AND /about text section, without duplication.
  const specs = buildShowcaseSiteSpecs(new Map());
  assert.equal(specs.length, 4);
  for (const spec of specs) {
    const topSec = spec.config.sections.find((s) => s.type === "hero" || s.type === "banner");
    const aboutSec = spec.config.sections.find((s) => s.type === "text");
    assert.ok(topSec, `site ${spec.subdomain} missing hero/banner section`);
    assert.ok(aboutSec, `site ${spec.subdomain} missing about text section`);
    assert.ok(
      topSec.props.subtitle.startsWith(SAMPLE_SHOP_LABEL),
      `site ${spec.subdomain} hero/banner subtitle must start with sample shop label`
    );
    assert.equal(
      topSec.props.subtitle.split(SAMPLE_SHOP_LABEL).length - 1,
      1,
      `site ${spec.subdomain} hero/banner subtitle must not repeat label`
    );
    assert.ok(
      aboutSec.props.body.startsWith(SAMPLE_SHOP_LABEL),
      `site ${spec.subdomain} about text body must start with sample shop label`
    );
    assert.equal(
      aboutSec.props.body.split(SAMPLE_SHOP_LABEL).length - 1,
      1,
      `site ${spec.subdomain} about text body must not repeat label`
    );
  }
});

test("catalog image pool maps leaves to urls", async () => {
  const { buildCatalogImagePool, buildCatalogGenFlags } = await import(
    `./seed.mjs?imgpool=${Date.now()}`
  );
  assert.equal(typeof buildCatalogImagePool, "function");
  assert.equal(typeof buildCatalogGenFlags, "function");

  const dir = mkdtempSync(join(tmpdir(), "nm-imgpool-"));
  try {
    const imageDir = join(dir, "images");
    mkdirSync(join(imageDir, "gom-men-lam"), { recursive: true });
    writeFileSync(join(imageDir, "gom-men-lam", "binh-1.webp"), Buffer.from("webp-binh-1"));
    writeFileSync(join(imageDir, "gom-men-lam", "binh-2.webp"), Buffer.from("webp-binh-2"));
    const poolFilePath = join(dir, "cache", "catalog-image-pool.json");

    const legacyCategories = [
      { slug: "ao-thun", subCategories: [{ slug: "cotton-compact", name: "Cotton Compact" }] },
      { slug: "ao-khoac", subCategories: [{ slug: "ao-khoac-gio", name: "Áo khoác gió" }] },
    ];
    const legacyProducts = [
      {
        id: "prod-at-trang",
        categorySlug: "ao-thun",
        material: "cotton-compact",
        name: "Áo thun Cotton",
        image: "/products/at-trang.jpg",
        gallery: ["/products/at-trang.jpg", "/models/model-at-trang.jpg", "/banners/ignored-banner.jpg"],
        colors: [{ code: "WHT", image: "/products/at-trang-alt.jpg" }],
      },
      {
        id: "prod-aokhoac-gio",
        categorySlug: "ao-khoac",
        material: "nylon-ripstop",
        name: "Áo khoác gió",
        image: "/products/aokhoac-gio.jpg",
        gallery: ["/products/aokhoac-gio.jpg"],
        colors: [],
      },
    ];
    const verticalSpecs = [
      {
        slug: "gom-men-lam-bat-trang",
        products: [
          {
            key: "binh-1",
            category_slug: "gom-su-my-nghe",
            images: ["gom-men-lam/binh-1", "gom-men-lam/binh-2"],
            skus: [{ sku_code: "S1", image: "gom-men-lam/binh-1" }],
          },
          {
            key: "missing-leaf-prod",
            category_slug: "la-khong-co-anh",
            images: ["gom-men-lam/khong-ton-tai"],
            skus: [],
          },
        ],
      },
    ];

    let activeUploads = 0;
    let maxConcurrent = 0;
    const uploadedKeys = [];
    const mockUpload = async (_apiFn, token, key) => {
      assert.equal(token, "tok-catalog-seller");
      activeUploads += 1;
      maxConcurrent = Math.max(maxConcurrent, activeUploads);
      await new Promise((r) => setTimeout(r, 2));
      activeUploads -= 1;
      uploadedKeys.push(key);
      return `/media/shops/shop-catalog-5/${key.replace(/\//g, "_")}.webp`;
    };

    const res = await buildCatalogImagePool({
      legacyProducts,
      legacyCategories,
      verticalSpecs,
      imageDir,
      catalogSellerToken: "tok-catalog-seller",
      poolFilePath,
      uploadImageFn: mockUpload,
      apiFn: async () => assert.fail("apiFn should not be called directly when uploadImageFn mocked"),
    });

    assert.equal(maxConcurrent, 1, "catalog pool uploads must run sequentially");
    assert.deepEqual(uploadedKeys, ["gom-men-lam/binh-1", "gom-men-lam/binh-2"]);
    assert.deepEqual(res.pool["cotton-compact"], [
      "/products/at-trang.jpg",
      "/models/model-at-trang.jpg",
      "/products/at-trang-alt.jpg",
    ]);
    assert.deepEqual(res.pool["ao-khoac-gio"], ["/products/aokhoac-gio.jpg"]);
    assert.deepEqual(res.pool["gom-su-my-nghe"], [
      "/media/shops/shop-catalog-5/gom-men-lam_binh-1.webp",
      "/media/shops/shop-catalog-5/gom-men-lam_binh-2.webp",
    ]);
    assert.equal("la-khong-co-anh" in res.pool, false, "leaves with no images must be omitted from pool");

    // Written JSON file must match returned pool.
    const written = JSON.parse(readFileSync(poolFilePath, "utf8"));
    assert.deepEqual(written, res.pool);

    // Flags helper must pass --image-pool to catalog-gen.
    const flags = buildCatalogGenFlags({
      sellerEmail: "seller-catalog@nexusmart.local",
      sellerPassword: "SellerDemo123!",
      adminEmail: "admin@nexusmart.local",
      adminPassword: "AdminDevPassword123!",
      remaining: 100,
      catalogSeed: 20261121,
      imagePoolPath: "/src/tools/seed/.cache/catalog-image-pool.json",
    });
    assert.ok(
      flags.includes("--image-pool=/src/tools/seed/.cache/catalog-image-pool.json") ||
        (flags.includes("--image-pool") &&
          flags[flags.indexOf("--image-pool") + 1] === "/src/tools/seed/.cache/catalog-image-pool.json"),
      `catalog-gen flags must include --image-pool, got: ${flags.join(" ")}`
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("seedLargeCatalog counts APPROVED + OUT_OF_STOCK as reused and excludes PENDING/REJECTED/HIDDEN", async () => {
  const { countApprovedCatalogProducts, seedLargeCatalog } = await import(
    `./seed.mjs?cat-idem=${Date.now()}`
  );
  assert.equal(typeof countApprovedCatalogProducts, "function");
  assert.equal(typeof seedLargeCatalog, "function");

  const makeMockApi = (totalsByStatus, requestedPaths) => async (method, path, { token } = {}) => {
    assert.equal(method, "GET");
    assert.equal(token, "admin-tok");
    requestedPaths.push(path);
    const parsed = new URL(path, "http://127.0.0.1");
    assert.equal(parsed.pathname, "/api/v1/admin/products");
    const st = parsed.searchParams.get("status") || "";
    assert.ok(
      st === "APPROVED" || st === "OUT_OF_STOCK",
      `expected status=APPROVED or OUT_OF_STOCK, got "${st}" (${path})`
    );
    return { status: 200, ok: true, data: { items: [], total: totalsByStatus[st] ?? 0 } };
  };

  // Case 1: APPROVED (19029) + OUT_OF_STOCK (971) == 20000 target -> reused, 0 pool/catalog-gen calls.
  const paths1 = [];
  let spawnCalls1 = 0;
  let poolCalls1 = 0;
  const res1 = await seedLargeCatalog({
    adminToken: "admin-tok",
    catalogSeller: { email: "seller-catalog@nexusmart.local", password: "SellerDemo123!" },
    catalogSellerToken: "tok-cat",
    targetCount: 20000,
    apiFn: makeMockApi(
      { APPROVED: 19029, OUT_OF_STOCK: 971, PENDING: 2, REJECTED: 2, HIDDEN: 2 },
      paths1
    ),
    buildPoolFn: async () => {
      poolCalls1 += 1;
      throw new Error("must not build image pool when catalog already meets target");
    },
    spawnFn: () => {
      spawnCalls1 += 1;
      throw new Error("must not invoke catalog-gen when APPROVED + OUT_OF_STOCK >= target");
    },
  });
  assert.equal(res1.action, "reused");
  assert.equal(res1.existing, 20000);
  assert.equal(res1.total_after, 20000);
  assert.equal(poolCalls1, 0);
  assert.equal(spawnCalls1, 0);
  assert.equal(paths1.length, 2, `expected exactly 2 count calls, got: ${paths1.join(", ")}`);

  // Case 2: APPROVED (19000) + OUT_OF_STOCK (900) = 19900 < 20000 even with 1500 PENDING/REJECTED/HIDDEN.
  const counts2 = { APPROVED: 19000, OUT_OF_STOCK: 900, PENDING: 500, REJECTED: 500, HIDDEN: 500 };
  const paths2 = [];
  const api2 = makeMockApi(counts2, paths2);
  const counted = await countApprovedCatalogProducts("admin-tok", api2);
  assert.equal(counted, 19900, "must exclude PENDING/REJECTED/HIDDEN from catalog count");

  const spawnedArgs = [];
  const res2 = await seedLargeCatalog({
    adminToken: "admin-tok",
    catalogSeller: { email: "seller-catalog@nexusmart.local", password: "SellerDemo123!" },
    catalogSellerToken: "tok-cat",
    targetCount: 20000,
    apiFn: async (method, path, opts) => {
      const r = await api2(method, path, opts);
      return r;
    },
    buildPoolFn: async () => ({
      pool: {},
      poolFilePath: "/tmp/pool.json",
      leafCount: 1,
      urlCount: 1,
      uploadedCount: 0,
    }),
    hasDockerComposeFn: () => false,
    spawnFn: (_cmd, args) => {
      spawnedArgs.push(...args);
      counts2.APPROVED += 95;
      counts2.OUT_OF_STOCK += 5;
      return { status: 0, stdout: "" };
    },
  });
  assert.equal(res2.action, "generated");
  assert.equal(res2.existing, 19900);
  assert.equal(res2.requested, 100);
  assert.equal(res2.total_after, 20000);
  assert.ok(spawnedArgs.includes("--count=100"), `expected --count=100, got: ${spawnedArgs.join(" ")}`);
});

test("legacy shop seeding refuses to approve PENDING shop owned by another user", async () => {
  const { ensureOwnedShopAndApprove } = await import(`./seed.mjs?owner-guard=${Date.now()}`);
  assert.equal(typeof ensureOwnedShopAndApprove, "function");

  const strangerId = "prod-user-stranger-777";
  const strangerShop = {
    id: "shop-stranger-1",
    slug: "xuong-det-bach-dang",
    name: "Xưởng Dệt Bạch Đằng",
    owner_user_id: strangerId,
    status: "PENDING",
  };

  // Case A: colliding slug in existingShops owned by stranger -> throws before /review.
  const reviewCallsA = [];
  await assert.rejects(
    () =>
      ensureOwnedShopAndApprove({
        adminToken: "admin-tok",
        sellerToken: "tok-seed",
        expectedOwnerUserId: "u-seed-bach-dang",
        shopPayload: {
          name: "Xưởng Dệt Bạch Đằng",
          slug: "xuong-det-bach-dang",
          description: "Cửa hàng mẫu minh hoạ nền tảng NexusMart.",
          pickup_address_id: "addr-1",
          contact_phone: "0901234511",
          business_license_doc: "GPKD-SEED-SHOP-BACH-DANG",
        },
        existingShops: [strangerShop],
        approvalReason: "Seed demo shop approval",
        listAllAdminShopsFn: async () => [strangerShop],
        apiFn: async (method, path) => {
          if (path.includes("/review")) reviewCallsA.push(`${method} ${path}`);
          throw new Error(`unexpected call: ${method} ${path}`);
        },
      }),
    (err) => {
      const msg = err?.message || "";
      assert.ok(msg.includes("xuong-det-bach-dang"), `error must mention slug, got: ${msg}`);
      assert.ok(msg.includes("Xưởng Dệt Bạch Đằng"), `error must mention shop name, got: ${msg}`);
      assert.equal(msg.includes(strangerId), false, `error must NOT leak stranger user ID: ${msg}`);
      return true;
    }
  );
  assert.deepEqual(reviewCallsA, []);

  // Case B: 409 register conflict -> refetch finds stranger's PENDING shop -> throws before /review.
  const reviewCallsB = [];
  await assert.rejects(
    () =>
      ensureOwnedShopAndApprove({
        adminToken: "admin-tok",
        sellerToken: "tok-seed",
        expectedOwnerUserId: "u-seed-bach-dang",
        shopPayload: {
          name: "Xưởng Dệt Bạch Đằng",
          slug: "xuong-det-bach-dang",
          description: "Cửa hàng mẫu minh hoạ nền tảng NexusMart.",
          pickup_address_id: "addr-1",
          contact_phone: "0901234511",
          business_license_doc: "GPKD-SEED-SHOP-BACH-DANG",
        },
        existingShops: [],
        approvalReason: "Seed demo shop approval",
        listAllAdminShopsFn: async () => [strangerShop],
        apiFn: async (method, path) => {
          if (method === "POST" && path === "/api/v1/shops/register") {
            return { status: 409, ok: false, data: { error: { code: "ALREADY_EXISTS" } } };
          }
          if (path.includes("/review")) {
            reviewCallsB.push(`${method} ${path}`);
            return { status: 200, ok: true, data: { shop: { ...strangerShop, status: "ACTIVE" } } };
          }
          throw new Error(`unexpected call: ${method} ${path}`);
        },
      }),
    (err) => {
      const msg = err?.message || "";
      assert.ok(msg.includes("xuong-det-bach-dang"));
      assert.ok(msg.includes("Xưởng Dệt Bạch Đằng"));
      assert.equal(msg.includes(strangerId), false);
      return true;
    }
  );
  assert.deepEqual(reviewCallsB, []);

  // Case C: owner matches expectedOwnerUserId -> approves PENDING shop normally.
  let approvedId = "";
  const ownedShop = { ...strangerShop, id: "shop-owned-1", owner_user_id: "u-seed-bach-dang" };
  const okRes = await ensureOwnedShopAndApprove({
    adminToken: "admin-tok",
    sellerToken: "tok-seed",
    expectedOwnerUserId: "u-seed-bach-dang",
    shopPayload: {
      name: "Xưởng Dệt Bạch Đằng",
      slug: "xuong-det-bach-dang",
      description: "Cửa hàng mẫu minh hoạ nền tảng NexusMart.",
      pickup_address_id: "addr-1",
      contact_phone: "0901234511",
      business_license_doc: "GPKD-SEED-SHOP-BACH-DANG",
    },
    existingShops: [ownedShop],
    approvalReason: "Seed demo shop approval",
    listAllAdminShopsFn: async () => [ownedShop],
    apiFn: async (method, path) => {
      if (method === "POST" && path === "/api/v1/admin/shops/shop-owned-1/review") {
        approvedId = "shop-owned-1";
        return { status: 200, ok: true, data: { shop: { ...ownedShop, status: "ACTIVE" } } };
      }
      throw new Error(`unexpected call: ${method} ${path}`);
    },
  });
  assert.equal(approvedId, "shop-owned-1");
  assert.equal(okRes.shop.status, "ACTIVE");
  assert.equal(okRes.created, false);
});

test("prod password store persists atomically via .tmp mode 0600 + renameSync and leaves no .tmp files", async () => {
  const { createProdPasswordStore } = await import(`./seed.mjs?atomic-pw=${Date.now()}`);
  const dir = mkdtempSync(join(tmpdir(), "nm-prod-atomic-"));
  const filePath = join(dir, "passwords.json");

  const writeTargets = [];
  const renameOps = [];
  const fsOps = {
    existsSync,
    readFileSync,
    chmodSync,
    unlinkSync,
    writeFileSync: (target, data, opts) => {
      writeTargets.push({ target, mode: opts?.mode });
      return writeFileSync(target, data, opts);
    },
    renameSync: (src, dst) => {
      renameOps.push({ src, dst });
      return renameSync(src, dst);
    },
  };

  try {
    const store = createProdPasswordStore(filePath, fsOps);
    const pw1 = store.getPassword("shop-a@shop-mau.nexusmart.invalid");
    const pw2 = store.getPassword("shop-b@shop-mau.nexusmart.invalid");

    assert.ok(renameOps.length >= 2, `expected atomic renameSync calls on persist, got ${renameOps.length}`);
    for (const w of writeTargets) {
      assert.ok(w.target.endsWith(".tmp"), `must write to .tmp file instead of direct target, got ${w.target}`);
      assert.equal(w.mode, 0o600, `tmp file must be written with mode 0600, got ${w.mode}`);
    }
    for (const r of renameOps) {
      assert.ok(r.src.endsWith(".tmp"));
      assert.equal(r.dst, filePath);
    }

    if (process.platform !== "win32") {
      const mode = statSync(filePath).mode & 0o777;
      assert.equal(mode, 0o600, `expected final file mode 0600, got 0${mode.toString(8)}`);
    }

    const files = readdirSync(dir);
    assert.deepEqual(files, ["passwords.json"], `must leave no .tmp files behind, got: ${files.join(", ")}`);

    const parsed = JSON.parse(readFileSync(filePath, "utf8"));
    assert.equal(parsed["shop-a@shop-mau.nexusmart.invalid"], pw1);
    assert.equal(parsed["shop-b@shop-mau.nexusmart.invalid"], pw2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("seedDemoOrders warns and counts mismatched order instead of silently counting existing", async () => {
  const { seedDemoOrders } = await import(`./seed.mjs?mismatch=${Date.now()}`);

  const sellerByStaticShopId = new Map([
    ["shop-bach-dang", { token: "tok-bd", backendShop: { id: "s-bd" } }],
    ["shop-sai-gon", { token: "tok-sg", backendShop: { id: "s-sg" } }],
    ["shop-da-nang", { token: "tok-dn", backendShop: { id: "s-dn" } }],
    ["shop-ha-noi", { token: "tok-hn", backendShop: { id: "s-hn" } }],
  ]);
  const makeProd = (skuCode) => ({
    skus: [{ id: `sku-${skuCode}`, sku_code: skuCode, stock: 25, available_stock: 25, is_active: true }],
  });
  const productByStaticId = new Map([
    ["prod-at-xamda", makeProd("BD-AT02-XAMDA-L")],
    ["prod-tat-cothap", makeProd("HN-TT17-COMBO-5MAU-L")],
    ["prod-short-run", makeProd("SG-SR10-XAMDAM-L")],
    ["prod-aokhoac-gio", makeProd("SG-AK18-XAMTRO-L")],
    ["prod-dolot-brief", makeProd("DN-DL15-COMBO-3MAU-L")],
    ["prod-jogger-tech", makeProd("HN-JK13-DEN-L")],
  ]);

  const statusByIdem = new Map([
    ["seed:demo-order:preparing:v1", { id: "ord-prep", status: "CANCELLED" }],
    ["seed:demo-order:shipping:v1", { id: "ord-ship", status: "SHIPPING" }],
    ["seed:demo-order:completed:v1", { id: "ord-comp", status: "COMPLETED" }],
    ["seed:demo-order:cancelled:v1", { id: "ord-canc", status: "CANCELLED" }],
    ["seed:demo-order:return-requested:v1", { id: "ord-retreq", status: "RETURN_REQUESTED" }],
    ["seed:demo-order:returned:v1", { id: "ord-ret", status: "RETURNED" }],
  ]);
  const orderById = new Map([...statusByIdem.values()].map((o) => [o.id, o]));

  const warnings = [];
  const origWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(" "));
  try {
    const res = await seedDemoOrders({
      buyerToken: "buyer-tok",
      buyerAddress: { id: "addr-1" },
      sellerByStaticShopId,
      productByStaticId,
      paymentWebhookSecret: "s1",
      shippingWebhookSecret: "s2",
      pollIntervalMs: 1,
      apiFn: async (method, path, { headers } = {}) => {
        if (method === "POST" && path === "/api/v1/checkout") {
          const ord = statusByIdem.get(headers?.["Idempotency-Key"]);
          return { status: 200, ok: true, data: { idempotent_replay: true, orders: [{ ...ord }] } };
        }
        if (method === "GET" && path.startsWith("/api/v1/orders/")) {
          const id = path.split("/").pop();
          return { status: 200, ok: true, data: { order: { ...orderById.get(id) } } };
        }
        throw new Error(`unexpected call: ${method} ${path}`);
      },
    });

    assert.equal(res.mismatched, 1);
    assert.equal(res.existing, 5);
    assert.equal(res.created, 0);
    assert.ok(
      warnings.some((w) => w.includes("preparing") && w.includes("PREPARING") && w.includes("CANCELLED")),
      `expected mismatch warning for preparing order, got: ${warnings.join(" | ")}`
    );
    assert.ok(
      warnings.some((w) => w.includes("1") && /mismatch/i.test(w)),
      `expected total mismatched summary warning, got: ${warnings.join(" | ")}`
    );
  } finally {
    console.warn = origWarn;
  }
});

test("Makefile demo-reset target waits for healthy stack (--wait) before running seed", async () => {
  const { resolve, dirname } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const makefilePath = resolve(dirname(fileURLToPath(import.meta.url)), "../../Makefile");
  const content = readFileSync(makefilePath, "utf8").replaceAll("\r\n", "\n");
  const match = content.match(/^demo-reset:\n((?:\t.*\n?)+)/m);
  assert.ok(match, "Makefile must define demo-reset target");
  const recipe = match[1];
  assert.match(
    recipe,
    /^\tdocker compose up -d --build --wait$/m,
    `demo-reset must pass --wait to docker compose up, got:\n${recipe}`
  );
});

test("ensureUser snapshots Mailpit seenIds before register/resend-otp and rethrows 409 when user not found by email", async () => {
  const { ensureUser } = await import(`./seed.mjs?ensureuser=${Date.now()}`);
  assert.equal(typeof ensureUser, "function");

  // Case A: fresh register captures seenIds BEFORE POST /auth/register and passes seenIds to waitForOtp.
  const eventsA = [];
  const oldSetA = new Set(["mail-old-1"]);
  let passedSeenA = null;
  const resA = await ensureUser(
    "adm-tok",
    { fullName: "Buyer A", email: "a@nexusmart.local", phone: "0911000001", password: "BuyerDemo123!" },
    {
      listSeenFn: async (email) => {
        eventsA.push(`listSeen:${email}`);
        return oldSetA;
      },
      waitForOtpFn: async (_email, _sinceMs, _timeoutMs, seenIds) => {
        eventsA.push("waitForOtp");
        passedSeenA = seenIds;
        return "123456";
      },
      apiFn: async (method, path) => {
        eventsA.push(`${method} ${path}`);
        if (method === "GET" && path.startsWith("/api/v1/admin/users")) {
          return { status: 200, ok: true, data: { items: [] } };
        }
        if (method === "POST" && path === "/api/v1/auth/register") {
          return { status: 201, ok: true, data: { ok: true } };
        }
        if (method === "POST" && path === "/api/v1/auth/verify-otp") {
          return { status: 200, ok: true, data: { ok: true } };
        }
        if (method === "POST" && path === "/api/v1/auth/login") {
          return { status: 200, ok: true, data: { access_token: "tok-a", refresh_token: "rt-a", user: { id: "u-a" } } };
        }
        throw new Error(`unexpected call: ${method} ${path}`);
      },
    }
  );
  assert.equal(resA.created, true);
  assert.equal(passedSeenA, oldSetA);
  assert.ok(
    eventsA.indexOf("listSeen:a@nexusmart.local") < eventsA.indexOf("POST /api/v1/auth/register"),
    `listSeen must run before register: ${eventsA.join(" -> ")}`
  );

  // Case B: existing PENDING_VERIFICATION captures seenIds BEFORE POST /auth/resend-otp.
  const eventsB = [];
  const oldSetB = new Set(["mail-old-2"]);
  let passedSeenB = null;
  const resB = await ensureUser(
    "adm-tok",
    { fullName: "Buyer B", email: "b@nexusmart.local", phone: "0911000002", password: "BuyerDemo123!" },
    {
      listSeenFn: async (email) => {
        eventsB.push(`listSeen:${email}`);
        return oldSetB;
      },
      waitForOtpFn: async (_email, _sinceMs, _timeoutMs, seenIds) => {
        eventsB.push("waitForOtp");
        passedSeenB = seenIds;
        return "654321";
      },
      apiFn: async (method, path) => {
        eventsB.push(`${method} ${path}`);
        if (method === "GET" && path.startsWith("/api/v1/admin/users")) {
          return {
            status: 200,
            ok: true,
            data: { items: [{ id: "u-b", email: "b@nexusmart.local", status: "PENDING_VERIFICATION" }] },
          };
        }
        if (method === "POST" && path === "/api/v1/auth/resend-otp") {
          return { status: 200, ok: true, data: { ok: true } };
        }
        if (method === "POST" && path === "/api/v1/auth/verify-otp") {
          return { status: 200, ok: true, data: { ok: true } };
        }
        if (method === "POST" && path === "/api/v1/auth/login") {
          return { status: 200, ok: true, data: { access_token: "tok-b", refresh_token: "rt-b", user: { id: "u-b" } } };
        }
        throw new Error(`unexpected call: ${method} ${path}`);
      },
    }
  );
  assert.equal(resB.created, false);
  assert.equal(passedSeenB, oldSetB);
  assert.ok(
    eventsB.indexOf("listSeen:b@nexusmart.local") < eventsB.indexOf("POST /api/v1/auth/resend-otp"),
    `listSeen must run before resend-otp: ${eventsB.join(" -> ")}`
  );

  // Case C: register returns 409 (e.g. duplicate phone) while findUserByEmail stays null -> MUST rethrow 409, NOT call login!
  let loginCalledC = false;
  await assert.rejects(
    () =>
      ensureUser(
        "adm-tok",
        { fullName: "Buyer C", email: "c@nexusmart.local", phone: "0911000001", password: "BuyerDemo123!" },
        {
          listSeenFn: async () => new Set(),
          waitForOtpFn: async () => assert.fail("must not wait for OTP on 409"),
          apiFn: async (method, path) => {
            if (method === "GET" && path.startsWith("/api/v1/admin/users")) {
              return { status: 200, ok: true, data: { items: [] } };
            }
            if (method === "POST" && path === "/api/v1/auth/register") {
              return {
                status: 409,
                ok: false,
                data: { error: { code: "PHONE_ALREADY_EXISTS", message: "phone already registered" } },
              };
            }
            if (method === "POST" && path === "/api/v1/auth/login") {
              loginCalledC = true;
              throw new Error("POST /api/v1/auth/login failed (HTTP 401): UNAUTHENTICATED");
            }
            throw new Error(`unexpected call: ${method} ${path}`);
          },
        }
      ),
    (err) => {
      assert.match(err.message, /409/);
      assert.match(err.message, /PHONE_ALREADY_EXISTS/);
      return true;
    }
  );
  assert.equal(loginCalledC, false, "must not fall through to login() when register 409 leaves user missing");
});

test("buildCatalogImagePool warns on invalid/missing image keys and guardActivityAgainstFailedVerticalShops reports before activity", async () => {
  const { buildCatalogImagePool, guardActivityAgainstFailedVerticalShops } = await import(
    `./seed.mjs?imgwarn=${Date.now()}`
  );
  assert.equal(typeof guardActivityAgainstFailedVerticalShops, "function");

  const dir = mkdtempSync(join(tmpdir(), "nm-pool-warn-"));
  const warnings = [];
  const origWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(" "));
  try {
    await buildCatalogImagePool({
      legacyProducts: [],
      legacyCategories: [],
      verticalSpecs: [
        {
          slug: "test-shop",
          products: [
            {
              category_slug: "gom-su-my-nghe",
              images: ["../bad-traversal", "test-shop/missing-file"],
              skus: [],
            },
          ],
        },
      ],
      imageDir: dir,
      catalogSellerToken: "tok-cat",
      poolFilePath: join(dir, "pool.json"),
      uploadImageFn: async () => assert.fail("must not upload invalid/missing keys"),
    });
  } finally {
    console.warn = origWarn;
    rmSync(dir, { recursive: true, force: true });
  }

  assert.ok(
    warnings.some((w) => w.includes("../bad-traversal")),
    `expected warning for invalid image key, got: ${warnings.join(" | ")}`
  );
  assert.ok(
    warnings.some((w) => w.includes("test-shop/missing-file")),
    `expected warning for missing cached image, got: ${warnings.join(" | ")}`
  );

  const errLogs = [];
  const failedVertical = {
    failedShops: [{ slug: "gom-men-lam", missingKeys: ["gom-men-lam/hero", "gom-men-lam/p1"] }],
  };
  assert.doesNotThrow(() =>
    guardActivityAgainstFailedVerticalShops(failedVertical, new Set(["nen", "trung-bay"]), {
      logger: (line) => errLogs.push(line),
    })
  );
  assert.equal(errLogs.length, 0);

  assert.throws(
    () =>
      guardActivityAgainstFailedVerticalShops(
        failedVertical,
        new Set(["nen", "trung-bay", "hoat-dong"]),
        { logger: (line) => errLogs.push(line) }
      ),
    /gom-men-lam/
  );
  const joinedLogs = errLogs.join("\n");
  assert.match(joinedLogs, /Vertical shops skipped due to missing images/);
  assert.match(joinedLogs, /gom-men-lam/);
  assert.match(joinedLogs, /gom-men-lam\/hero/);
});

test("SEED_PROFILE=prod requires admin credentials from process.env and rejects default dev passwords", async () => {
  const { validateSeedConfig, createProdPasswordStore } = await import(
    `./seed.mjs?prodauth=${Date.now()}`
  );

  // Missing env admin credentials in prod MUST reject (never fall back to .env or dev defaults).
  assert.throws(
    () =>
      validateSeedConfig({
        rawLayers: "nen,trung-bay",
        rawProfile: "prod",
        passwordsFile: "/tmp/valid-prod-passwords.json",
        env: {},
      }),
    (err) => err?.exitCode === 2 && /ADMIN_BOOTSTRAP_EMAIL|ADMIN_EMAIL/i.test(err?.message || "")
  );

  assert.throws(
    () =>
      validateSeedConfig({
        rawLayers: "nen,trung-bay",
        rawProfile: "prod",
        passwordsFile: "/tmp/valid-prod-passwords.json",
        env: { ADMIN_BOOTSTRAP_EMAIL: "ops@nexusmartai.store" },
      }),
    (err) => err?.exitCode === 2 && /ADMIN_BOOTSTRAP_PASSWORD|ADMIN_PASSWORD/i.test(err?.message || "")
  );

  // Default dev passwords MUST be rejected in prod validateSeedConfig.
  for (const devPw of ["AdminDevPassword123!", "SellerDemo123!", "BuyerDemo123!"]) {
    assert.throws(
      () =>
        validateSeedConfig({
          rawLayers: "nen,trung-bay",
          rawProfile: "prod",
          passwordsFile: "/tmp/valid-prod-passwords.json",
          env: {
            ADMIN_BOOTSTRAP_EMAIL: "ops@nexusmartai.store",
            ADMIN_BOOTSTRAP_PASSWORD: devPw,
          },
        }),
      (err) =>
        err?.exitCode === 2 &&
        /dev/i.test(err?.message || "") &&
        !String(err?.message || "").includes(devPw)
    );
  }

  // Real prod credentials in env succeed.
  const okCfg = validateSeedConfig({
    rawLayers: "nen,trung-bay",
    rawProfile: "prod",
    passwordsFile: "/tmp/valid-prod-passwords.json",
    env: {
      ADMIN_BOOTSTRAP_EMAIL: "ops@nexusmartai.store",
      ADMIN_BOOTSTRAP_PASSWORD: "ProdStrong!987654321",
    },
  });
  assert.equal(okCfg.adminEmail, "ops@nexusmartai.store");
  assert.equal(okCfg.adminPassword, "ProdStrong!987654321");

  // createProdPasswordStore MUST reject a passwords file containing any default dev password.
  const dir = mkdtempSync(join(tmpdir(), "nm-prod-devpw-"));
  const pwFile = join(dir, "passwords.json");
  try {
    writeFileSync(
      pwFile,
      JSON.stringify({ "shop-a@shop-mau.nexusmart.invalid": "SellerDemo123!" }),
      { mode: 0o600 }
    );
    assert.throws(
      () => createProdPasswordStore(pwFile),
      (err) =>
        err?.exitCode === 2 &&
        /dev/i.test(err?.message || "") &&
        !String(err?.message || "").includes("SellerDemo123!")
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("apiRequest 401 token refresh: refreshes rotated token once, updates session & subsequent calls, never logs secrets", async () => {
  const { apiRequest, login } = await import(`./seed.mjs?refresh1=${Date.now()}`);
  assert.equal(typeof login, "function");

  const sessionStore = new Map();
  const capturedLogs = [];
  const origLog = console.log;
  const origWarn = console.warn;
  const origErr = console.error;
  console.log = (...args) => capturedLogs.push(args.join(" "));
  console.warn = (...args) => capturedLogs.push(args.join(" "));
  console.error = (...args) => capturedLogs.push(args.join(" "));

  let refreshCalls = 0;
  const orderAuthHeaders = [];
  const fakeFetch = async (url, init) => {
    const path = new URL(url).pathname;
    if (init.method === "POST" && path === "/api/v1/auth/login") {
      return new Response(
        JSON.stringify({
          access_token: "at-initial-secret",
          refresh_token: "rt-initial-secret",
          user: { id: "u-b1", email: "buyer@nexusmart.local", role: "buyer" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (init.method === "POST" && path === "/api/v1/auth/refresh") {
      refreshCalls += 1;
      const body = JSON.parse(init.body);
      assert.equal(body.refresh_token, "rt-initial-secret");
      return new Response(
        JSON.stringify({
          access_token: "at-rotated-secret",
          refresh_token: "rt-rotated-secret",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (init.method === "GET" && path === "/api/v1/orders/ord-1") {
      orderAuthHeaders.push(init.headers.Authorization);
      if (init.headers.Authorization === "Bearer at-initial-secret") {
        return new Response(
          JSON.stringify({
            error: { code: "UNAUTHENTICATED", message: "invalid or expired access token" },
          }),
          { status: 401, headers: { "Content-Type": "application/json" } }
        );
      }
      if (init.headers.Authorization === "Bearer at-rotated-secret") {
        return new Response(JSON.stringify({ order: { id: "ord-1", status: "CONFIRMED" } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
    }
    throw new Error(`unexpected fetch: ${init.method} ${path}`);
  };

  const boundApi = (method, path, opts = {}) =>
    apiRequest(method, path, {
      ...opts,
      baseUrl: "http://mock.local",
      fetchFn: fakeFetch,
      sleepFn: async () => {},
      sessionStore,
    });

  try {
    const session = await login("buyer@nexusmart.local", "BuyerSecret!999", boundApi, sessionStore);
    const copiedOldToken = session.token;
    assert.equal(copiedOldToken, "at-initial-secret");
    assert.equal(
      JSON.stringify(session).includes("BuyerSecret!999"),
      false,
      "session password must not be enumerable in JSON"
    );

    // First call passes copied string token (like buyerToken / adminToken / sellerEntry.token).
    const res1 = await boundApi("GET", "/api/v1/orders/ord-1", { token: copiedOldToken });
    assert.equal(res1.status, 200);
    assert.equal(res1.data.order.id, "ord-1");
    assert.equal(refreshCalls, 1);
    assert.equal(session.token, "at-rotated-secret");
    assert.equal(session.refreshToken, "rt-rotated-secret");

    // Subsequent call STILL holding copiedOldToken must immediately use the rotated token with 0 extra 401s.
    const res2 = await boundApi("GET", "/api/v1/orders/ord-1", { token: copiedOldToken });
    assert.equal(res2.status, 200);
    assert.equal(refreshCalls, 1);
    assert.deepEqual(orderAuthHeaders, [
      "Bearer at-initial-secret",
      "Bearer at-rotated-secret",
      "Bearer at-rotated-secret",
    ]);

    const allLogs = capturedLogs.join("\n");
    for (const secret of [
      "BuyerSecret!999",
      "at-initial-secret",
      "rt-initial-secret",
      "at-rotated-secret",
      "rt-rotated-secret",
    ]) {
      assert.equal(allLogs.includes(secret), false, `log must never expose secret ${secret}`);
    }
  } finally {
    console.log = origLog;
    console.warn = origWarn;
    console.error = origErr;
  }
});

test("apiRequest 401 token refresh: falls back to re-login with email/password when refresh fails", async () => {
  const { apiRequest } = await import(`./seed.mjs?refresh-fallback=${Date.now()}`);

  const session = {
    token: "at-expired",
    refreshToken: "rt-revoked",
    email: "seller@nexusmart.local",
    password: "SellerPassword!77",
  };
  let refreshCalls = 0;
  let loginCalls = 0;

  const fakeFetch = async (url, init) => {
    const path = new URL(url).pathname;
    if (init.method === "POST" && path === "/api/v1/auth/refresh") {
      refreshCalls += 1;
      return new Response(
        JSON.stringify({ error: { code: "UNAUTHENTICATED", message: "refresh token expired" } }),
        { status: 401, headers: { "Content-Type": "application/json" } }
      );
    }
    if (init.method === "POST" && path === "/api/v1/auth/login") {
      loginCalls += 1;
      const body = JSON.parse(init.body);
      assert.equal(body.email, "seller@nexusmart.local");
      assert.equal(body.password, "SellerPassword!77");
      return new Response(
        JSON.stringify({
          access_token: "at-relogin",
          refresh_token: "rt-relogin",
          user: { id: "u-s1", role: "seller" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (init.method === "GET" && path === "/api/v1/seller/products") {
      if (init.headers.Authorization === "Bearer at-expired") {
        return new Response(
          JSON.stringify({
            error: { code: "UNAUTHENTICATED", message: "invalid or expired access token" },
          }),
          { status: 401, headers: { "Content-Type": "application/json" } }
        );
      }
      if (init.headers.Authorization === "Bearer at-relogin") {
        return new Response(JSON.stringify({ items: [{ id: "p1" }], total: 1 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
    }
    throw new Error(`unexpected fetch: ${init.method} ${path}`);
  };

  const res = await apiRequest("GET", "/api/v1/seller/products", {
    session,
    baseUrl: "http://mock.local",
    fetchFn: fakeFetch,
    sleepFn: async () => {},
  });

  assert.equal(res.status, 200);
  assert.equal(res.data.total, 1);
  assert.equal(refreshCalls, 1);
  assert.equal(loginCalls, 1);
  assert.equal(session.token, "at-relogin");
  assert.equal(session.refreshToken, "rt-relogin");
});

test("apiRequest 401 token refresh: retries at most once (throws on second 401) and leaves non-session calls untouched", async () => {
  const { apiRequest } = await import(`./seed.mjs?refresh-once=${Date.now()}`);

  const session = {
    token: "at-1",
    refreshToken: "rt-1",
    email: "buyer@nexusmart.local",
    password: "BuyerPassword!88",
  };
  let orderCalls = 0;
  let refreshCalls = 0;
  let webhookCalls = 0;

  const fakeFetch = async (url, init) => {
    const path = new URL(url).pathname;
    if (init.method === "POST" && path === "/api/v1/auth/refresh") {
      refreshCalls += 1;
      return new Response(
        JSON.stringify({ access_token: "at-2", refresh_token: "rt-2" }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (init.method === "GET" && path === "/api/v1/orders/still-401") {
      orderCalls += 1;
      return new Response(
        JSON.stringify({
          error: { code: "UNAUTHENTICATED", message: "invalid or expired access token" },
        }),
        { status: 401, headers: { "Content-Type": "application/json" } }
      );
    }
    if (init.method === "POST" && path === "/webhooks/payment") {
      webhookCalls += 1;
      return new Response(
        JSON.stringify({ error: { code: "INVALID_SIGNATURE", message: "bad sig" } }),
        { status: 401, headers: { "Content-Type": "application/json" } }
      );
    }
    throw new Error(`unexpected fetch: ${init.method} ${path}`);
  };

  await assert.rejects(
    () =>
      apiRequest("GET", "/api/v1/orders/still-401", {
        session,
        baseUrl: "http://mock.local",
        fetchFn: fakeFetch,
        sleepFn: async () => {},
      }),
    /GET \/api\/v1\/orders\/still-401 failed \(HTTP 401\): UNAUTHENTICATED/
  );
  assert.equal(orderCalls, 2, "must try initial + exactly 1 retry after refresh");
  assert.equal(refreshCalls, 1, "must refresh only once");

  // Non-session call (webhook) must throw immediately without touching refresh.
  await assert.rejects(
    () =>
      apiRequest("POST", "/webhooks/payment", {
        body: { ok: true },
        baseUrl: "http://mock.local",
        fetchFn: fakeFetch,
        sleepFn: async () => {},
      }),
    /HTTP 401.*INVALID_SIGNATURE/
  );
  assert.equal(webhookCalls, 1);
  assert.equal(refreshCalls, 1);
});

test("apiRequest 401 token refresh: two concurrent 401 calls share a single in-flight refresh", async () => {
  const { apiRequest } = await import(`./seed.mjs?refresh-concurrent=${Date.now()}`);

  const session = {
    token: "at-stale",
    refreshToken: "rt-shared",
    email: "buyer@nexusmart.local",
    password: "BuyerPassword!55",
  };
  let refreshCalls = 0;
  let initialArrived = 0;
  let releaseInitial;
  const bothInitialArrived = new Promise((r) => {
    releaseInitial = r;
  });

  const fakeFetch = async (url, init) => {
    const path = new URL(url).pathname;
    if (init.method === "POST" && path === "/api/v1/auth/refresh") {
      refreshCalls += 1;
      await new Promise((r) => setTimeout(r, 20));
      return new Response(
        JSON.stringify({ access_token: "at-fresh-shared", refresh_token: "rt-fresh-shared" }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (init.method === "GET" && (path === "/api/v1/orders/o1" || path === "/api/v1/orders/o2")) {
      if (init.headers.Authorization === "Bearer at-stale") {
        initialArrived += 1;
        if (initialArrived === 2) releaseInitial();
        await bothInitialArrived;
        return new Response(
          JSON.stringify({
            error: { code: "UNAUTHENTICATED", message: "invalid or expired access token" },
          }),
          { status: 401, headers: { "Content-Type": "application/json" } }
        );
      }
      if (init.headers.Authorization === "Bearer at-fresh-shared") {
        return new Response(JSON.stringify({ order: { id: path.split("/").pop(), status: "CONFIRMED" } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
    }
    throw new Error(`unexpected fetch: ${init.method} ${path}`);
  };

  const [r1, r2] = await Promise.all([
    apiRequest("GET", "/api/v1/orders/o1", {
      session,
      baseUrl: "http://mock.local",
      fetchFn: fakeFetch,
      sleepFn: async () => {},
    }),
    apiRequest("GET", "/api/v1/orders/o2", {
      session,
      baseUrl: "http://mock.local",
      fetchFn: fakeFetch,
      sleepFn: async () => {},
    }),
  ]);

  assert.equal(r1.status, 200);
  assert.equal(r2.status, 200);
  assert.equal(r1.data.order.id, "o1");
  assert.equal(r2.data.order.id, "o2");
  assert.equal(refreshCalls, 1, "two concurrent 401s on shared session must trigger exactly ONE refresh");
  assert.equal(session.token, "at-fresh-shared");
  assert.equal(session.refreshToken, "rt-fresh-shared");
});

test("L-23: CATALOG_SHOP_SPEC description is normal store copy without test jargon and follows glossary", async () => {
  const mod = await import(`./seed.mjs?l23=${Date.now()}`);
  assert.ok(mod.CATALOG_SHOP_SPEC, "CATALOG_SHOP_SPEC must be exported");
  assert.equal(mod.CATALOG_SHOP_SPEC.name, "Kho Đại Lý NexusMart");
  assert.equal(mod.CATALOG_SHOP_SPEC.slug, "kho-dai-ly-nexusmart");
  const desc = String(mod.CATALOG_SHOP_SPEC.description || "");
  assert.ok(desc.length >= 30, `expected meaningful store description, got: ${desc}`);
  assert.doesNotMatch(
    desc,
    /kiểm thử|\btest\b|gian hàng|\bsàn\b|\bshop\b/i,
    `L-23: public shop description must not contain test jargon or non-glossary terms: ${desc}`
  );
  assert.match(desc, /cửa hàng/i, `L-23: description should use glossary term "cửa hàng": ${desc}`);
});

test("L-09: seedFlashSales creates relative-time live & upcoming demo windows, is idempotent on re-run, and refreshes expired windows", async () => {
  const mod = await import(`./seed.mjs?l09-flash=${Date.now()}`);
  assert.equal(typeof mod.seedFlashSales, "function", "seedFlashSales must be exported");
  assert.equal(
    typeof mod.formatFlashSaleWindowName,
    "function",
    "formatFlashSaleWindowName must be exported"
  );

  // Sample slots mirroring FLASH_SALE_SLOTS structure (1 ended + 1 live + 2 upcoming).
  const sampleSlots = [
    { id: "slot-ended", status: "ended", items: [{ id: "fe-1", productId: "prod-a", flashPrice: 120000, totalQuota: 20, limitPerBuyer: 2 }] },
    {
      id: "slot-live",
      status: "live",
      items: [
        { id: "fl-1", productId: "prod-a", flashPrice: 149000, totalQuota: 30, limitPerBuyer: 2 },
        { id: "fl-2", productId: "prod-b", flashPrice: 249000, totalQuota: 25, limitPerBuyer: 2 },
      ],
    },
    {
      id: "slot-up-1",
      status: "upcoming",
      items: [{ id: "fu-1", productId: "prod-c", flashPrice: 299000, totalQuota: 20, limitPerBuyer: 1 }],
    },
    {
      id: "slot-up-2",
      status: "upcoming",
      items: [{ id: "fu-2", productId: "prod-b", flashPrice: 239000, totalQuota: 20, limitPerBuyer: 2 }],
    },
  ];

  const productByStaticId = new Map([
    [
      "prod-a",
      {
        id: "bp-a",
        shop_id: "shop-1",
        skus: [{ id: "sku-a1", price_vnd: 200000, min_price_30d_vnd: 200000, available_stock: 50, is_active: true }],
      },
    ],
    [
      "prod-b",
      {
        id: "bp-b",
        shop_id: "shop-2",
        skus: [{ id: "sku-b1", price_vnd: 320000, min_price_30d_vnd: 320000, available_stock: 40, is_active: true }],
      },
    ],
    [
      "prod-c",
      {
        id: "bp-c",
        shop_id: "shop-1",
        skus: [{ id: "sku-c1", price_vnd: 390000, min_price_30d_vnd: 390000, available_stock: 35, is_active: true }],
      },
    ],
  ]);

  const sellerByBackendShopId = new Map([
    ["shop-1", { token: "tok-seller-1" }],
    ["shop-2", { token: "tok-seller-2" }],
  ]);

  // Simulate DB with an old expired 02/12 window + a restricted unrelated active window.
  const store = {
    nextFsId: 1,
    nextItemId: 1,
    flashSales: [
      {
        id: "fs-old-0212",
        name: "Flash Sale 09:00–21:00",
        starts_at: "2026-12-02T02:00:00.000Z",
        ends_at: "2026-12-02T14:00:00.000Z",
        status: "ENDED",
        min_discount_percent: 0,
        category_ids: [],
      },
      {
        id: "fs-restricted",
        name: "Flash Sale Điện tử 50%",
        starts_at: "2026-12-12T00:00:00.000Z",
        ends_at: "2026-12-20T00:00:00.000Z",
        status: "ACTIVE",
        min_discount_percent: 50,
        category_ids: ["cat-electronics"],
      },
    ],
    itemsByFlashSaleId: new Map(),
  };

  let currentNowMs = Date.parse("2026-12-12T04:30:00.000Z"); // 11:30 VN
  const fakeApi = async (method, path, opts = {}) => {
    if (method === "GET" && path === "/api/v1/flash-sales?include_upcoming=true") {
      // Mirrors promotion ListFlashSales: status <> 'ENDED' AND ends_at > now.
      const visible = store.flashSales.filter(
        (fs) => fs.status !== "ENDED" && Date.parse(fs.ends_at) > currentNowMs
      );
      return { status: 200, data: { flash_sales: visible } };
    }
    if (method === "POST" && path === "/api/v1/admin/flash-sales") {
      const id = `fs-new-${store.nextFsId++}`;
      const fs = {
        id,
        name: opts.body.name,
        starts_at: opts.body.starts_at,
        ends_at: opts.body.ends_at,
        status: Date.parse(opts.body.starts_at) <= currentNowMs ? "ACTIVE" : "UPCOMING",
        min_discount_percent: 0,
        category_ids: [],
      };
      store.flashSales.push(fs);
      store.itemsByFlashSaleId.set(id, []);
      return { status: 201, data: { flash_sale: fs } };
    }
    if (method === "GET" && path.startsWith("/api/v1/admin/flash-sale-items?")) {
      const parsed = new URL(path, "http://mock.local");
      const fsId = parsed.searchParams.get("flash_sale_id");
      return { status: 200, data: { items: store.itemsByFlashSaleId.get(fsId) || [] } };
    }
    const regMatch = path.match(/^\/api\/v1\/seller\/flash-sales\/([^/]+)\/items$/);
    if (method === "POST" && regMatch) {
      const fsId = decodeURIComponent(regMatch[1]);
      const item = {
        id: `fsi-${store.nextItemId++}`,
        flash_sale_id: fsId,
        sku_id: opts.body.sku_id,
        flash_price_vnd: opts.body.flash_price_vnd,
        total_slots: opts.body.total_slots,
        per_user_limit: opts.body.per_user_limit,
        status: "PENDING",
      };
      const list = store.itemsByFlashSaleId.get(fsId) || [];
      list.push(item);
      store.itemsByFlashSaleId.set(fsId, list);
      return { status: 201, data: { item } };
    }
    const approveMatch = path.match(/^\/api\/v1\/admin\/flash-sale-items\/([^/]+)\/approve$/);
    if (method === "POST" && approveMatch) {
      const itemId = decodeURIComponent(approveMatch[1]);
      for (const items of store.itemsByFlashSaleId.values()) {
        const found = items.find((it) => it.id === itemId);
        if (found) found.status = "APPROVED";
      }
      return { status: 200, data: { ok: true } };
    }
    throw new Error(`unexpected fakeApi call: ${method} ${path}`);
  };

  // Run 1: must create 1 live + 2 upcoming windows relative to currentNowMs (ignoring ended 02/12 & restricted).
  const run1 = await mod.seedFlashSales({
    adminToken: "admin-tok",
    flashSaleSlots: sampleSlots,
    productByStaticId,
    sellerByBackendShopId,
    nowMs: currentNowMs,
    apiFn: fakeApi,
  });

  assert.deepEqual(run1.flashSales, { created: 3, existing: 0 });
  assert.deepEqual(run1.flashSaleItems, { created: 4, existing: 0 });
  assert.deepEqual([...run1.liveFlashSkuIds].sort(), ["sku-a1", "sku-b1"]);

  const createdWindows = store.flashSales.filter((fs) => fs.id.startsWith("fs-new-"));
  assert.equal(createdWindows.length, 3);

  const [liveWin, upWin1, upWin2] = createdWindows;
  const liveStart = Date.parse(liveWin.starts_at);
  const liveEnd = Date.parse(liveWin.ends_at);
  const up1Start = Date.parse(upWin1.starts_at);
  const up1End = Date.parse(upWin1.ends_at);
  const up2Start = Date.parse(upWin2.starts_at);
  const up2End = Date.parse(upWin2.ends_at);

  // Live window must be active at seed time AND remain active for multi-day demos (>= 7 days, target 30 days).
  assert.ok(liveStart <= currentNowMs && currentNowMs < liveEnd, "live window must span nowMs");
  const liveHorizonHours = (liveEnd - currentNowMs) / (60 * 60 * 1000);
  assert.ok(
    liveHorizonHours >= 7 * 24,
    `L-09: live window must stay open for multi-day demos (>= 168h), got ${liveHorizonHours}h`
  );

  // Upcoming windows must start strictly in the future and never overlap each other or the live window.
  assert.ok(up1Start > currentNowMs && up1Start >= liveEnd && up1End > up1Start);
  assert.ok(up2Start > currentNowMs && up2Start >= up1End && up2End > up2Start);

  // Cross-day window name must include dates (never ambiguous "HH:mm–HH:mm").
  assert.match(liveWin.name, /^Flash Sale \d{2}:\d{2} \d{2}\/\d{2}–\d{2}:\d{2} \d{2}\/\d{2}$/);
  assert.equal(
    mod.formatFlashSaleWindowName(
      Date.parse("2026-12-12T02:00:00.000Z"),
      Date.parse("2026-12-12T14:00:00.000Z")
    ),
    "Flash Sale 09:00–21:00"
  );

  // Run 2 (10 days later — still within the 30-day live window): must be 100% idempotent, 0 new windows or items.
  currentNowMs += 10 * 24 * 60 * 60 * 1000;
  const run2 = await mod.seedFlashSales({
    adminToken: "admin-tok",
    flashSaleSlots: sampleSlots,
    productByStaticId,
    sellerByBackendShopId,
    nowMs: currentNowMs,
    apiFn: fakeApi,
  });
  assert.deepEqual(run2.flashSales, { created: 0, existing: 3 });
  assert.deepEqual(run2.flashSaleItems, { created: 0, existing: 4 });
  assert.equal(
    store.flashSales.filter((fs) => fs.id.startsWith("fs-new-")).length,
    3,
    "re-running seed must not create duplicate flash sale windows"
  );
  assert.deepEqual([...run2.liveFlashSkuIds].sort(), ["sku-a1", "sku-b1"]);
});

test("L-09: Flash Sales remain strictly in hoat-dong layer (dev only, forbidden in prod profile)", async () => {
  const { validateSeedConfig } = await import(`./seed.mjs?l09-layer=${Date.now()}`);

  // Per tools/seed/README.md: prod forbids hoat-dong (where Flash Sales live).
  assert.throws(
    () =>
      validateSeedConfig({
        rawProfile: "prod",
        rawLayers: "nen,trung-bay,hoat-dong",
        passwordsFile: "/tmp/demo-passwords.json",
        env: { ADMIN_BOOTSTRAP_EMAIL: "admin@prod.example", ADMIN_BOOTSTRAP_PASSWORD: "StrongProdPassword!2026" },
      }),
    /forbids layer "hoat-dong"/
  );

  // Valid prod config (nen,trung-bay) must succeed and exclude hoat-dong.
  const prodCfg = validateSeedConfig({
    rawProfile: "prod",
    rawLayers: "nen,trung-bay",
    passwordsFile: "/tmp/demo-passwords.json",
    env: { ADMIN_BOOTSTRAP_EMAIL: "admin@prod.example", ADMIN_BOOTSTRAP_PASSWORD: "StrongProdPassword!2026" },
  });
  assert.equal(prodCfg.profile, "prod");
  assert.equal(prodCfg.layers.has("hoat-dong"), false);

  // Verify seed.mjs only imports flash-sale.ts and invokes seedFlashSales inside the hoat-dong layer block.
  const src = readFileSync(new URL("./seed.mjs", import.meta.url), "utf8");
  const hoatDongIdx = src.indexOf('if (layers.has("hoat-dong")) {');
  assert.ok(hoatDongIdx > 0, 'seed.mjs must gate activity layer behind if (layers.has("hoat-dong"))');
  const beforeHoatDong = src.slice(0, hoatDongIdx);
  const afterHoatDong = src.slice(hoatDongIdx);

  assert.equal(
    beforeHoatDong.includes("data/flash-sale.ts"),
    false,
    "trung-bay / prod path must never import data/flash-sale.ts"
  );
  assert.ok(
    afterHoatDong.includes("data/flash-sale.ts") && afterHoatDong.includes("await seedFlashSales("),
    "hoat-dong layer must lazy-import data/flash-sale.ts and call seedFlashSales"
  );
});

test("L-09: seedFlashSales creates fresh live window without overlapping an existing upcoming window", async () => {
  const { seedFlashSales } = await import(`./seed.mjs?l09-overlap=${Date.now()}`);
  assert.equal(typeof seedFlashSales, "function", "seedFlashSales must be exported");

  const nowMs = Date.parse("2026-12-12T04:30:00.000Z"); // 11:30 VN
  const existingUpcomingStart = Date.parse("2026-12-15T04:00:00.000Z"); // +3 days
  const existingUpcomingEnd = Date.parse("2026-12-22T04:00:00.000Z");
  const created = [];

  const fakeApi = async (method, path, opts = {}) => {
    if (method === "GET" && path === "/api/v1/flash-sales?include_upcoming=true") {
      return {
        status: 200,
        data: {
          flash_sales: [
            {
              id: "fs-up-existing",
              name: "Flash Sale 11:00 15/12–11:00 22/12",
              starts_at: new Date(existingUpcomingStart).toISOString(),
              ends_at: new Date(existingUpcomingEnd).toISOString(),
              status: "UPCOMING",
              min_discount_percent: 0,
              category_ids: [],
            },
          ],
        },
      };
    }
    if (method === "POST" && path === "/api/v1/admin/flash-sales") {
      const fs = {
        id: `fs-created-${created.length + 1}`,
        ...opts.body,
        status: "ACTIVE",
        min_discount_percent: 0,
        category_ids: [],
      };
      created.push(fs);
      return { status: 201, data: { flash_sale: fs } };
    }
    if (method === "GET" && path.startsWith("/api/v1/admin/flash-sale-items?")) {
      return { status: 200, data: { items: [] } };
    }
    throw new Error(`unexpected call: ${method} ${path}`);
  };

  const res = await seedFlashSales({
    adminToken: "admin-tok",
    flashSaleSlots: [
      { id: "slot-live", status: "live", items: [] },
      { id: "slot-up-1", status: "upcoming", items: [] },
    ],
    productByStaticId: new Map(),
    sellerByBackendShopId: new Map(),
    nowMs,
    apiFn: fakeApi,
  });

  assert.deepEqual(res.flashSales, { created: 1, existing: 1 });
  assert.equal(created.length, 1);
  assert.ok(Date.parse(created[0].starts_at) <= nowMs && nowMs < Date.parse(created[0].ends_at));
  assert.equal(
    Date.parse(created[0].ends_at),
    existingUpcomingStart,
    "new live window must stop at existing upcoming window start to avoid SKU overlap"
  );
});

test("T33: reportFallbackImagesUsed logs one warning line with count and fetch-images.mjs only when fallbacks are used", async () => {
  const { reportFallbackImagesUsed } = await import(`./seed.mjs?t33-report=${Date.now()}`);
  assert.equal(typeof reportFallbackImagesUsed, "function");

  const emptyLogs = [];
  assert.equal(reportFallbackImagesUsed([], { logger: (line) => emptyLogs.push(line) }), false);
  assert.deepEqual(emptyLogs, []);

  const warnLogs = [];
  const emitted = reportFallbackImagesUsed(
    ["gom-men-lam/logo", "gom-men-lam/banner", "gom-men-lam/logo"],
    { logger: (line) => warnLogs.push(line) }
  );
  assert.equal(emitted, true);
  assert.equal(warnLogs.length, 1);
  assert.match(warnLogs[0], /\b2\b/);
  assert.match(warnLogs[0], /fetch-images\.mjs/);
});

test("T33: buildCatalogImagePool uses fallback PNGs in dev when cache is empty and skips in prod", async () => {
  const { buildCatalogImagePool } = await import(`./seed.mjs?t33-pool=${Date.now()}`);
  const emptyDir = mkdtempSync(join(tmpdir(), "nm-t33-pool-"));
  try {
    const manifest = {
      "gom-men-lam/binh-1": { source: "pixabay", id: 1 },
      "gom-men-lam/binh-2": { source: "pixabay", id: 2 },
    };
    const verticalSpecs = [
      {
        slug: "gom-men-lam-bat-trang",
        products: [
          {
            key: "binh-1",
            category_slug: "gom-su-my-nghe",
            images: ["gom-men-lam/binh-1", "gom-men-lam/binh-2"],
            skus: [{ image: "gom-men-lam/binh-1" }],
          },
        ],
      },
    ];

    // 1. Prod profile with empty imageDir -> skips missing cached images, 0 uploads, 0 fallbacks.
    const prodWarnings = [];
    const origWarn = console.warn;
    console.warn = (...args) => prodWarnings.push(args.join(" "));
    let prodRes;
    try {
      prodRes = await buildCatalogImagePool({
        verticalSpecs,
        imagesManifest: manifest,
        imageDir: emptyDir,
        profile: "prod",
        catalogSellerToken: "tok-cat",
        poolFilePath: join(emptyDir, "prod-pool.json"),
        apiFn: async () => assert.fail("prod must not upload fallback images"),
      });
    } finally {
      console.warn = origWarn;
    }
    assert.equal(prodRes.uploadedCount, 0);
    assert.equal(prodRes.fallbackImageCount, 0);
    assert.ok(prodWarnings.some((w) => w.includes("gom-men-lam/binh-1")));

    // 2. Dev profile with empty imageDir -> generates unique PNG fallbacks, populates leaf pool.
    const uploaded = [];
    const devRes = await buildCatalogImagePool({
      verticalSpecs,
      imagesManifest: manifest,
      imageDir: emptyDir,
      profile: "dev",
      catalogSellerToken: "tok-cat",
      poolFilePath: join(emptyDir, "dev-pool.json"),
      apiFn: async (method, path, opts = {}) => {
        assert.equal(method, "POST");
        assert.equal(path, "/api/v1/seller/media");
        assert.equal(opts.headers["Content-Type"], "image/png");
        const hash = crypto.createHash("sha256").update(opts.rawBody).digest("hex");
        const url = `/media/shops/shop-catalog-5/${hash}.png`;
        uploaded.push({ hash, url });
        return { status: 201, ok: true, data: { media: { url } } };
      },
    });
    assert.equal(devRes.uploadedCount, 2);
    assert.equal(devRes.fallbackImageCount, 2);
    assert.deepEqual(devRes.fallbackImages, ["gom-men-lam/binh-1", "gom-men-lam/binh-2"]);
    assert.equal(new Set(uploaded.map((u) => u.hash)).size, 2);
    assert.equal(devRes.pool["gom-su-my-nghe"].length, 2);
  } finally {
    rmSync(emptyDir, { recursive: true, force: true });
  }
});

test("T33: seed.mjs CLI exits 0 with fallback PNGs in dev (empty cache), exits 1 in prod (empty cache), and uses 0 fallbacks when real cache exists", async () => {
  const { resolve, dirname } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const seedScriptPath = resolve(dirname(fileURLToPath(import.meta.url)), "seed.mjs");
  const realCategories = JSON.parse(
    readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "data/categories.json"), "utf8")
  );
  const flatCats = [];
  let catSeq = 1;
  const flattenCat = (node, parentId, inheritedRate) => {
    const id = `cat-${catSeq++}`;
    const rate = node.commission_rate_bps ?? inheritedRate ?? 500;
    flatCats.push({ id, slug: node.slug, name: node.name, parent_id: parentId, commission_rate_bps: rate });
    for (const child of node.children || []) {
      flattenCat(child, id, rate);
    }
  };
  for (const root of realCategories.roots || []) {
    flattenCat(root, "", 500);
  }

  const workDir = mkdtempSync(join(tmpdir(), "nm-t33-cli-"));
  const dataDir = join(workDir, "data");
  const shopsDir = join(dataDir, "shops");
  const emptyImageDir = join(workDir, "empty-images");
  const cachedImageDir = join(workDir, "cached-images");
  const partialImageDir = join(workDir, "partial-images");
  mkdirSync(shopsDir, { recursive: true });
  mkdirSync(emptyImageDir, { recursive: true });
  mkdirSync(join(cachedImageDir, "gom-men-lam"), { recursive: true });
  mkdirSync(join(partialImageDir, "gom-men-lam"), { recursive: true });

  const { collectApparelProductImageKeys } = await import(`./seed.mjs?t33-keys=${Date.now()}`);
  const { PRODUCTS: REAL_PRODUCTS } = await import("../../web/src/data/products.ts");
  const apparelImgKeys = collectApparelProductImageKeys(REAL_PRODUCTS);
  const bachDangMissingKey = collectApparelProductImageKeys(
    REAL_PRODUCTS.filter((p) => p.shopId === "shop-bach-dang")
  )[0];
  assert.ok(bachDangMissingKey, "expected at least one img: key on shop-bach-dang in REAL_PRODUCTS");

  const fixtureKeys = [
    "gom-men-lam/logo",
    "gom-men-lam/banner",
    "gom-men-lam/binh-men-lam",
    ...apparelImgKeys,
  ];
  const uniqueFixtureKeys = [...new Set(fixtureKeys)];
  const manifest = {};
  for (let i = 0; i < uniqueFixtureKeys.length; i += 1) {
    const key = uniqueFixtureKeys[i];
    manifest[key] = { source: "pixabay", id: 900 + i };
    const payload = Buffer.from(`RIFF\x12\x00\x00\x00WEBPVP8-${i}`);
    const dest = join(cachedImageDir, `${key}.webp`);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, payload);
    if (key !== bachDangMissingKey) {
      const partialDest = join(partialImageDir, `${key}.webp`);
      mkdirSync(dirname(partialDest), { recursive: true });
      writeFileSync(partialDest, payload);
    }
  }
  const expectedUploadCount = uniqueFixtureKeys.length;
  const expectedFallbackUniqueCount = uniqueFixtureKeys.length;
  writeFileSync(join(dataDir, "images.json"), JSON.stringify(manifest, null, 2));
  writeFileSync(
    join(shopsDir, "01-gom-men-lam.json"),
    JSON.stringify({
      slug: "gom-men-lam-bat-trang",
      name: "Gốm Men Lam Bát Tràng",
      subdomain: "gom-men-lam",
      description: "Cửa hàng mẫu minh hoạ nền tảng NexusMart. Gốm thủ công.",
      tagline: "Gốm thủ công truyền thống",
      seller: { full_name: "Nguyễn Văn An", phone: "0912345601", email_local: "gom-men-lam" },
      pickup_address: {
        recipient_name: "Gốm Men Lam Bát Tràng",
        phone: "0912345601",
        province: "Thành phố Hà Nội",
        ward: "Xã Bát Tràng",
        street: "Số 15 thôn Giang Cao",
      },
      logo_image: "gom-men-lam/logo",
      banner_image: "gom-men-lam/banner",
      products: [
        {
          key: "binh-men-lam",
          name: "Bình hoa men lam",
          category_slug: "gom-su-my-nghe",
          description: "Bình hoa gốm men lam.",
          images: ["gom-men-lam/binh-men-lam"],
          skus: [
            {
              sku_code: "GML-T33-01",
              name: "Tiêu chuẩn",
              attributes: { "Kích thước": "L" },
              price_vnd: 350000,
              stock: 10,
              weight_grams: 800,
              image: "gom-men-lam/binh-men-lam",
            },
          ],
        },
      ],
      collections: [
        {
          slug: "gom-trang-tri",
          title: "Gốm trang trí",
          description: "Bộ sưu tập gốm.",
          cover_image: "gom-men-lam/binh-men-lam",
          product_keys: ["binh-men-lam"],
        },
      ],
      vouchers: [],
      site: {
        template_key: "craft-atelier",
        config: {
          theme: { logo_url: "img:gom-men-lam/logo", banner_url: "img:gom-men-lam/banner" },
          sections: [
            { id: "hero", type: "hero", visible: true, props: { title: "Gốm", image_url: "img:gom-men-lam/banner" } },
          ],
        },
      },
    })
  );

  const provinces = [
    { code: "HP", name: "Thành phố Hải Phòng" },
    { code: "SG", name: "Thành phố Hồ Chí Minh" },
    { code: "DN", name: "Thành phố Đà Nẵng" },
    { code: "HN", name: "Thành phố Hà Nội" },
  ];
  const wardsByProvince = {
    HP: [{ code: "HP-1", name: "Phường Ngô Quyền" }],
    SG: [{ code: "SG-1", name: "Phường An Khánh" }],
    DN: [{ code: "DN-1", name: "Phường Hải Châu" }],
    HN: [
      { code: "HN-1", name: "Phường Hai Bà Trưng" },
      { code: "HN-2", name: "Xã Bát Tràng" },
    ],
  };

  function startMockGateway(adminEmail) {
    const usersByEmail = new Map();
    const usersByToken = new Map();
    const shops = [];
    const addressesByUser = new Map();
    const productsByShop = new Map();
    const collectionsByShop = new Map();
    const vouchersByShop = new Map();
    const sitesByShop = new Map();
    const mediaUploads = [];
    let seq = 1;

    const ensureMockUser = (email, role = "buyer") => {
      const key = email.toLowerCase();
      if (!usersByEmail.has(key)) {
        const u = { id: `u-${seq++}`, email: key, full_name: key, role, shop_id: "" };
        usersByEmail.set(key, u);
        usersByToken.set(`tok-${u.id}`, u);
      }
      return usersByEmail.get(key);
    };
    ensureMockUser(adminEmail, "admin");

    const server = http.createServer((req, res) => {
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const rawBody = Buffer.concat(chunks);
        const parsed = new URL(req.url, "http://127.0.0.1");
        const path = parsed.pathname;
        const authHeader = String(req.headers.authorization || "");
        const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
        const caller = usersByToken.get(token) || null;
        const sendJson = (status, data) => {
          res.writeHead(status, { "Content-Type": "application/json" });
          res.end(JSON.stringify(data));
        };
        const jsonBody = () => (rawBody.length > 0 ? JSON.parse(rawBody.toString("utf8")) : {});

        if (req.method === "POST" && path === "/api/v1/auth/login") {
          const b = jsonBody();
          const u = ensureMockUser(b.email, b.email.toLowerCase() === adminEmail.toLowerCase() ? "admin" : "buyer");
          return sendJson(200, { access_token: `tok-${u.id}`, refresh_token: `rt-${u.id}`, user: u });
        }
        if (req.method === "GET" && path === "/api/v1/admin/users") {
          const q = (parsed.searchParams.get("query") || parsed.searchParams.get("search") || "").trim().toLowerCase();
          const u = ensureMockUser(q, q === adminEmail.toLowerCase() ? "admin" : "buyer");
          return sendJson(200, { items: [u], users: [u], total: 1 });
        }
        if (req.method === "GET" && path === "/api/v1/shipping/provinces") {
          return sendJson(200, { provinces });
        }
        if (req.method === "GET" && /^\/api\/v1\/shipping\/provinces\/[^/]+\/wards$/.test(path)) {
          const pc = decodeURIComponent(path.split("/")[5] || "");
          return sendJson(200, { wards: wardsByProvince[pc] || [] });
        }
        if (req.method === "GET" && path === "/api/v1/admin/categories") {
          return sendJson(200, { categories: flatCats, items: flatCats, total: flatCats.length });
        }
        if (req.method === "GET" && path === "/api/v1/admin/shops") {
          return sendJson(200, { items: shops, total: shops.length });
        }
        if (req.method === "GET" && path === "/api/v1/users/me/addresses") {
          return sendJson(200, { addresses: addressesByUser.get(caller?.id) || [] });
        }
        if (req.method === "POST" && path === "/api/v1/users/me/addresses") {
          const b = jsonBody();
          const addr = { id: `addr-${seq++}`, is_default: true, ...b };
          const list = addressesByUser.get(caller.id) || [];
          list.push(addr);
          addressesByUser.set(caller.id, list);
          return sendJson(201, { address: addr });
        }
        if (req.method === "POST" && path === "/api/v1/shops/register") {
          const b = jsonBody();
          const shop = { id: `shop-${seq++}`, owner_user_id: caller.id, status: "PENDING", ...b };
          shops.push(shop);
          return sendJson(201, { shop });
        }
        if (req.method === "POST" && /^\/api\/v1\/admin\/shops\/[^/]+\/review$/.test(path)) {
          const sid = path.split("/")[5];
          const shop = shops.find((s) => s.id === sid);
          shop.status = "ACTIVE";
          const owner = [...usersByEmail.values()].find((u) => u.id === shop.owner_user_id);
          if (owner) {
            owner.role = "seller";
            owner.shop_id = shop.id;
          }
          return sendJson(200, { shop });
        }
        if (req.method === "POST" && path === "/api/v1/seller/media") {
          const ct = String(req.headers["content-type"] || "");
          const ext = ct === "image/png" ? "png" : "webp";
          const hash = crypto.createHash("sha256").update(rawBody).digest("hex");
          const url = `/media/shops/${caller.shop_id}/${hash}.${ext}`;
          mediaUploads.push({ shopId: caller.shop_id, contentType: ct, bytes: rawBody, url });
          return sendJson(201, { media: { url } });
        }
        if (req.method === "GET" && path === "/api/v1/seller/products") {
          const list = productsByShop.get(caller.shop_id) || [];
          return sendJson(200, { items: list, total: list.length });
        }
        if (req.method === "POST" && path === "/api/v1/seller/products") {
          const b = jsonBody();
          const prod = { id: `prod-${seq++}`, shop_id: caller.shop_id, status: "PENDING", ...b };
          const list = productsByShop.get(caller.shop_id) || [];
          list.push(prod);
          productsByShop.set(caller.shop_id, list);
          return sendJson(201, { product: prod });
        }
        if (req.method === "POST" && /^\/api\/v1\/admin\/products\/[^/]+\/review$/.test(path)) {
          const pid = path.split("/")[5];
          for (const list of productsByShop.values()) {
            const p = list.find((x) => x.id === pid);
            if (p) {
              p.status = "APPROVED";
              return sendJson(200, { product: p });
            }
          }
        }
        if (req.method === "GET" && path === "/api/v1/seller/collections") {
          return sendJson(200, { items: collectionsByShop.get(caller.shop_id) || [] });
        }
        if (req.method === "POST" && path === "/api/v1/seller/collections") {
          const b = jsonBody();
          const col = { id: `col-${seq++}`, ...b, product_count: (b.manual_product_ids || []).length };
          const list = collectionsByShop.get(caller.shop_id) || [];
          list.push(col);
          collectionsByShop.set(caller.shop_id, list);
          return sendJson(201, { collection: col });
        }
        if (req.method === "GET" && path === "/api/v1/seller/vouchers") {
          return sendJson(200, { vouchers: vouchersByShop.get(caller.shop_id) || [] });
        }
        if (req.method === "POST" && path === "/api/v1/seller/vouchers") {
          const b = jsonBody();
          const v = { id: `v-${seq++}`, status: "ACTIVE", ...b };
          const list = vouchersByShop.get(caller.shop_id) || [];
          list.push(v);
          vouchersByShop.set(caller.shop_id, list);
          return sendJson(201, { voucher: v });
        }
        if (req.method === "GET" && path === "/api/v1/site-templates") {
          return sendJson(200, { templates: [] });
        }
        if (req.method === "GET" && path === "/api/v1/seller/site") {
          const s = sitesByShop.get(caller.shop_id);
          return s ? sendJson(200, { site: s }) : sendJson(404, { error: { code: "NOT_FOUND" } });
        }
        if (req.method === "GET" && path === "/api/v1/sites/by-host") {
          const host = (parsed.searchParams.get("host") || "").toLowerCase();
          const found = [...sitesByShop.values()].find(
            (s) => s.status === "PUBLISHED" && `${s.subdomain}.nexusmart.localhost` === host
          );
          return found ? sendJson(200, { site: found }) : sendJson(404, { error: { code: "NOT_FOUND" } });
        }
        if (req.method === "PUT" && path === "/api/v1/seller/site/draft") {
          const b = jsonBody();
          const prev = sitesByShop.get(caller.shop_id) || {};
          const next = { ...prev, subdomain: b.subdomain, config: b.config, status: prev.status || "DRAFT" };
          sitesByShop.set(caller.shop_id, next);
          return sendJson(200, { site: next });
        }
        if (req.method === "POST" && path === "/api/v1/seller/site/publish") {
          const cur = sitesByShop.get(caller.shop_id);
          cur.status = "PUBLISHED";
          cur.primary_host = `${cur.subdomain}.nexusmart.localhost`;
          return sendJson(200, { site: cur });
        }
        return sendJson(404, { error: { code: "UNHANDLED", message: `${req.method} ${path}` } });
      });
    });

    return {
      server,
      mediaUploads,
      shops,
      productsByShop,
      collectionsByShop,
      vouchersByShop,
      sitesByShop,
    };
  }

  const runSeedCli = (envOverrides) =>
    new Promise((resolvePromise, rejectPromise) => {
      const child = spawn(
        process.execPath,
        ["--no-warnings=MODULE_TYPELESS_PACKAGE_JSON", seedScriptPath],
        {
          env: {
            PATH: process.env.PATH,
            HOME: process.env.HOME,
            SEED_LAYERS: "trung-bay",
            SEED_DATA_DIR: dataDir,
            ...envOverrides,
          },
          stdio: ["ignore", "pipe", "pipe"],
        }
      );
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (d) => { stdout += d.toString("utf8"); });
      child.stderr.on("data", (d) => { stderr += d.toString("utf8"); });
      child.on("error", rejectPromise);
      child.on("close", (code) => resolvePromise({ code, stdout, stderr }));
    });

  try {
    // Case A: dev profile (SEED_PROFILE empty) + empty imageDir -> exit 0, warning printed, PNG fallbacks uploaded.
    const gwDev = startMockGateway("admin@nexusmart.local");
    await new Promise((r) => gwDev.server.listen(0, "127.0.0.1", r));
    try {
      const port = gwDev.server.address().port;
      const resDev = await runSeedCli({
        SEED_PROFILE: "",
        SEED_IMAGE_DIR: emptyImageDir,
        SEED_GATEWAY_URL: `http://127.0.0.1:${port}`,
        MAILPIT_URL: `http://127.0.0.1:${port}`,
        ADMIN_BOOTSTRAP_EMAIL: "admin@nexusmart.local",
        ADMIN_BOOTSTRAP_PASSWORD: "AdminDevPassword123!",
      });
      assert.equal(resDev.code, 0, `expected dev exit 0, got ${resDev.code}\nstderr:\n${resDev.stderr}`);
      assert.match(resDev.stderr, new RegExp(`${expectedFallbackUniqueCount} ảnh thay thế PNG`));
      assert.match(resDev.stderr, /fetch-images\.mjs/);
      assert.equal(resDev.stderr.includes("Apparel shops skipped"), false);
      assert.equal(resDev.stderr.includes("Vertical shops skipped"), false);
      assert.equal(gwDev.shops.length, 5);
      assert.ok(gwDev.mediaUploads.length >= expectedUploadCount);
      assert.ok(gwDev.mediaUploads.every((u) => u.contentType === "image/png"));
      assert.equal(new Set(gwDev.mediaUploads.map((u) => u.url)).size, gwDev.mediaUploads.length);
    } finally {
      gwDev.server.close();
    }

    // Case B: prod profile + empty imageDir -> skips all 4 apparel shops + dependent steps + vertical shop, exits 1 with combined summary and 0 uploads.
    const gwProd = startMockGateway("ops-admin@nexusmart.example");
    await new Promise((r) => gwProd.server.listen(0, "127.0.0.1", r));
    try {
      const port = gwProd.server.address().port;
      const resProd = await runSeedCli({
        SEED_PROFILE: "prod",
        SEED_PASSWORDS_FILE: join(workDir, "prod-passwords.json"),
        SEED_IMAGE_DIR: emptyImageDir,
        SEED_GATEWAY_URL: `http://127.0.0.1:${port}`,
        MAILPIT_URL: `http://127.0.0.1:${port}`,
        ADMIN_BOOTSTRAP_EMAIL: "ops-admin@nexusmart.example",
        ADMIN_BOOTSTRAP_PASSWORD: "RealProdPassword!98765",
      });
      assert.equal(resProd.code, 1, `expected prod exit 1, got ${resProd.code}\nstdout:\n${resProd.stdout}\nstderr:\n${resProd.stderr}`);
      assert.equal(
        resProd.stderr.includes("Seed failed:"),
        false,
        `prod run must not crash on dependent steps:\n${resProd.stderr}`
      );
      assert.match(resProd.stderr, /\[skip\] Skipping collection .* for aborted apparel shop "shop-bach-dang"/);
      assert.match(resProd.stderr, /\[skip\] Skipping legacy shop voucher BACHDANG20 for aborted apparel shop "shop-bach-dang"/);
      assert.match(resProd.stderr, /\[skip\] Skipping site "bachdang-cotton" for aborted apparel shop "shop-bach-dang"/);
      assert.match(resProd.stderr, /Apparel shops skipped due to missing images:/);
      for (const slug of [
        "xuong-det-bach-dang",
        "kho-basic-sai-gon",
        "soi-tu-nhien-da-nang",
        "det-kim-ha-noi",
      ]) {
        assert.match(resProd.stderr, new RegExp(`- ${slug}:`));
      }
      assert.match(resProd.stderr, /Vertical shops skipped due to missing images:/);
      assert.match(resProd.stderr, /- gom-men-lam-bat-trang:/);
      assert.match(resProd.stdout, /=== Seed Summary/);
      assert.equal(resProd.stderr.includes("ảnh thay thế"), false);
      assert.equal(gwProd.mediaUploads.length, 0);
      assert.equal(gwProd.shops.length, 0);
    } finally {
      gwProd.server.close();
    }

    // Case B2: prod profile + partial cache (only shop-bach-dang missing 1 image) -> skips only shop-bach-dang & its dependent steps, finishes all other 3 apparel + 1 vertical shops, exits 1 with apparel summary.
    const gwPartial = startMockGateway("ops-admin@nexusmart.example");
    await new Promise((r) => gwPartial.server.listen(0, "127.0.0.1", r));
    try {
      const port = gwPartial.server.address().port;
      const resPartial = await runSeedCli({
        SEED_PROFILE: "prod",
        SEED_PASSWORDS_FILE: join(workDir, "prod-passwords-partial.json"),
        SEED_IMAGE_DIR: partialImageDir,
        SEED_GATEWAY_URL: `http://127.0.0.1:${port}`,
        MAILPIT_URL: `http://127.0.0.1:${port}`,
        ADMIN_BOOTSTRAP_EMAIL: "ops-admin@nexusmart.example",
        ADMIN_BOOTSTRAP_PASSWORD: "RealProdPassword!98765",
      });
      assert.equal(
        resPartial.code,
        1,
        `expected partial prod exit 1, got ${resPartial.code}\nstdout:\n${resPartial.stdout}\nstderr:\n${resPartial.stderr}`
      );
      assert.equal(resPartial.stderr.includes("Seed failed:"), false);
      assert.match(resPartial.stderr, /\[abort\] Skipping apparel shop "xuong-det-bach-dang"/);
      assert.match(resPartial.stderr, /\[skip\] Skipping legacy shop voucher BACHDANG20 for aborted apparel shop "shop-bach-dang"/);
      assert.match(resPartial.stderr, /Apparel shops skipped due to missing images:/);
      assert.match(resPartial.stderr, new RegExp(`- xuong-det-bach-dang:.*${bachDangMissingKey}`));
      assert.equal(resPartial.stderr.includes("Vertical shops skipped due to missing images"), false);
      assert.deepEqual(
        gwPartial.shops.map((s) => s.slug).sort(),
        ["det-kim-ha-noi", "gom-men-lam-bat-trang", "kho-basic-sai-gon", "soi-tu-nhien-da-nang"]
      );
      assert.equal(gwPartial.sitesByShop.size, 4);
      assert.equal(gwPartial.collectionsByShop.size, 4);
      assert.equal(gwPartial.vouchersByShop.size, 3);
      assert.ok(gwPartial.mediaUploads.length > 0);
      assert.ok(gwPartial.mediaUploads.every((u) => u.contentType === "image/webp"));
    } finally {
      gwPartial.server.close();
    }

    // Case C: dev profile + real cache present -> exit 0, uses real WebP, NO fallback warning.
    const gwCached = startMockGateway("admin@nexusmart.local");
    await new Promise((r) => gwCached.server.listen(0, "127.0.0.1", r));
    try {
      const port = gwCached.server.address().port;
      const resCached = await runSeedCli({
        SEED_PROFILE: "",
        SEED_IMAGE_DIR: cachedImageDir,
        SEED_GATEWAY_URL: `http://127.0.0.1:${port}`,
        MAILPIT_URL: `http://127.0.0.1:${port}`,
        ADMIN_BOOTSTRAP_EMAIL: "admin@nexusmart.local",
        ADMIN_BOOTSTRAP_PASSWORD: "AdminDevPassword123!",
      });
      assert.equal(resCached.code, 0, `expected cached dev exit 0, got ${resCached.code}\nstderr:\n${resCached.stderr}`);
      assert.equal(resCached.stderr.includes("ảnh thay thế"), false);
      assert.equal(gwCached.shops.length, 5);
      assert.ok(gwCached.mediaUploads.length >= expectedUploadCount);
      assert.ok(gwCached.mediaUploads.every((u) => u.contentType === "image/webp"));
    } finally {
      gwCached.server.close();
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test("T33b: seedLargeCatalog ignores PRODUCT_GRPC_ADDR and only uses direct-go-run when SEED_CATALOG_HOST_GRPC_ADDR is set", async () => {
  const { seedLargeCatalog } = await import(`./seed.mjs?t33b=${Date.now()}`);
  const origProductGrpc = process.env.PRODUCT_GRPC_ADDR;
  const origSeedHostGrpc = process.env.SEED_CATALOG_HOST_GRPC_ADDR;

  const makeMockApi = () => {
    let calls = 0;
    return async (method, path) => {
      assert.equal(method, "GET");
      calls += 1;
      const st = new URL(path, "http://127.0.0.1").searchParams.get("status");
      if (st === "APPROVED") {
        return { status: 200, ok: true, data: { items: [], total: calls > 2 ? 100 : 10 } };
      }
      return { status: 200, ok: true, data: { items: [], total: 0 } };
    };
  };

  try {
    // Case 1: PRODUCT_GRPC_ADDR set (as loaded from .env.example) + Docker Compose available
    // -> must ignore PRODUCT_GRPC_ADDR and pick docker-compose-e2e.
    process.env.PRODUCT_GRPC_ADDR = "localhost:50052";
    delete process.env.SEED_CATALOG_HOST_GRPC_ADDR;

    const dockerCalls = [];
    const resCompose = await seedLargeCatalog({
      adminToken: "admin-tok",
      catalogSeller: { email: "seller-catalog@nexusmart.local", password: "SellerDemo123!" },
      catalogSellerToken: "tok-cat",
      targetCount: 100,
      apiFn: makeMockApi(),
      buildPoolFn: async () => ({
        pool: { "cotton-compact": ["/products/a.jpg"] },
        poolFilePath: join(process.cwd(), "tools/seed/.cache/catalog-image-pool.json"),
        leafCount: 1,
        urlCount: 1,
        uploadedCount: 0,
        fallbackImages: [],
      }),
      hasDockerComposeFn: () => true,
      spawnFn: (cmd, args) => {
        dockerCalls.push({ cmd, args });
        return { status: 0, stdout: "ok\n", stderr: "" };
      },
    });

    assert.equal(resCompose.runner, "docker-compose-e2e");
    assert.equal(dockerCalls.length, 1);
    assert.equal(dockerCalls[0].cmd, "docker");
    assert.ok(dockerCalls[0].args.includes("--product-grpc-addr=product:50052"));

    // Case 2: SEED_CATALOG_HOST_GRPC_ADDR explicitly set -> runs direct-go-run against that host addr.
    process.env.SEED_CATALOG_HOST_GRPC_ADDR = "127.0.0.1:50052";

    const hostCalls = [];
    const resDirect = await seedLargeCatalog({
      adminToken: "admin-tok",
      catalogSeller: { email: "seller-catalog@nexusmart.local", password: "SellerDemo123!" },
      catalogSellerToken: "tok-cat",
      targetCount: 100,
      apiFn: makeMockApi(),
      buildPoolFn: async () => ({
        pool: { "cotton-compact": ["/products/a.jpg"] },
        poolFilePath: "/tmp/pool.json",
        leafCount: 1,
        urlCount: 1,
        uploadedCount: 0,
        fallbackImages: [],
      }),
      hasDockerComposeFn: () => true,
      spawnFn: (cmd, args) => {
        hostCalls.push({ cmd, args });
        return { status: 0, stdout: "ok\n", stderr: "" };
      },
    });

    assert.equal(resDirect.runner, "direct-go-run");
    assert.equal(hostCalls.length, 1);
    assert.equal(hostCalls[0].cmd, "go");
    assert.ok(hostCalls[0].args.includes("--product-grpc-addr=127.0.0.1:50052"));
  } finally {
    if (origProductGrpc === undefined) delete process.env.PRODUCT_GRPC_ADDR;
    else process.env.PRODUCT_GRPC_ADDR = origProductGrpc;
    if (origSeedHostGrpc === undefined) delete process.env.SEED_CATALOG_HOST_GRPC_ADDR;
    else process.env.SEED_CATALOG_HOST_GRPC_ADDR = origSeedHostGrpc;
  }
});

test("apparel img: resolution uploads cached keys, falls back in dev, aborts missing keys in dev/prod, and preserves static paths", async () => {
  const { seedLegacyApparelProducts } = await import(`./seed.mjs?apparel-img=${Date.now()}`);
  const workDir = mkdtempSync(join(tmpdir(), "nm-apparel-img-"));
  const cachedDir = join(workDir, "cached");
  const emptyDir = join(workDir, "empty");
  mkdirSync(join(cachedDir, "apparel"), { recursive: true });
  mkdirSync(emptyDir, { recursive: true });

  const webp1 = Buffer.from("RIFF\x12\x00\x00\x00WEBPVP8-apparel-1");
  const webp2 = Buffer.from("RIFF\x12\x00\x00\x00WEBPVP8-apparel-2");
  writeFileSync(join(cachedDir, "apparel", "ao-moi-1.webp"), webp1);
  writeFileSync(join(cachedDir, "apparel", "ao-moi-2.webp"), webp2);

  const manifest = {
    "apparel/ao-moi-1": { source: "pixabay", id: 7001 },
    "apparel/ao-moi-2": { source: "pixabay", id: 7002 },
  };

  const categories = [
    {
      slug: "ao-thun",
      name: "Áo thun",
      subCategories: [{ slug: "cotton-compact", name: "Cotton Compact 220gsm" }],
    },
  ];
  const categoryBySlug = new Map([["cotton-compact", { id: "cat-cc", slug: "cotton-compact" }]]);

  const fixtureProducts = [
    {
      id: "prod-legacy-1",
      slug: "ao-thun-cu",
      name: "Áo thun cũ static",
      shopId: "shop-bach-dang",
      categorySlug: "ao-thun",
      material: "cotton-compact",
      description: "Áo thun dùng ảnh tĩnh cũ.",
      image: "/products/ao-thun-cotton-trang.png",
      gallery: ["/products/ao-thun-cotton-trang.png", "/models/model-ao-thun-trang.jpg"],
      colors: [{ code: "trang", name: "Trắng", hex: "#FFFFFF", image: "/products/ao-thun-cotton-trang.png" }],
      skus: [{ skuCode: "BD-OLD-1", colorCode: "trang", size: "M", stock: 10, price: 179000 }],
    },
    {
      id: "prod-new-img",
      slug: "ao-thun-moi-img",
      name: "Áo thun mới dùng img",
      shopId: "shop-bach-dang",
      categorySlug: "ao-thun",
      material: "cotton-compact",
      description: "Áo thun mới dùng ảnh img:apparel.",
      image: "img:apparel/ao-moi-1",
      gallery: ["img:apparel/ao-moi-1", "img:apparel/ao-moi-2"],
      colors: [{ code: "den", name: "Đen", hex: "#111111", image: "img:apparel/ao-moi-2" }],
      skus: [{ skuCode: "BD-NEW-1", colorCode: "den", size: "L", stock: 15, price: 199000 }],
    },
    {
      id: "prod-other-shop",
      slug: "ao-shop-khac",
      name: "Áo shop Sài Gòn",
      shopId: "shop-sai-gon",
      categorySlug: "ao-thun",
      material: "cotton-compact",
      description: "Sản phẩm shop khác dùng ảnh tĩnh.",
      image: "/products/ao-thun-cotton-xam-da.png",
      gallery: ["/products/ao-thun-cotton-xam-da.png"],
      colors: [{ code: "xam", name: "Xám", hex: "#888888", image: "/products/ao-thun-cotton-xam-da.png" }],
      skus: [{ skuCode: "SG-OLD-1", colorCode: "xam", size: "M", stock: 12, price: 189000 }],
    },
  ];

  const makeMock = () => {
    const uploads = [];
    const createdProducts = [];
    let seq = 1;
    const apiFn = async (method, path, { token, body, rawBody, headers } = {}) => {
      if (method === "POST" && path === "/api/v1/seller/media") {
        const ct = headers?.["Content-Type"];
        const ext = ct === "image/png" ? "png" : "webp";
        const hash = crypto.createHash("sha256").update(rawBody).digest("hex");
        const url = `/media/shops/${token}/${hash}.${ext}`;
        uploads.push({ token, contentType: ct, url });
        return { status: 201, ok: true, data: { media: { url } } };
      }
      if (method === "GET" && path.startsWith("/api/v1/seller/products")) {
        return { status: 200, ok: true, data: { items: [], total: 0 } };
      }
      if (method === "POST" && path === "/api/v1/seller/products") {
        const prod = { id: `p-${seq++}`, status: "PENDING", ...body };
        createdProducts.push({ token, prod });
        return { status: 201, ok: true, data: { product: prod } };
      }
      if (method === "POST" && path.endsWith("/review")) {
        const id = path.split("/")[5];
        const entry = createdProducts.find((c) => c.prod.id === id);
        entry.prod.status = "APPROVED";
        return { status: 200, ok: true, data: { product: entry.prod } };
      }
      throw new Error(`unexpected mock call: ${method} ${path}`);
    };
    const sellers = new Map([
      [
        "shop-bach-dang",
        {
          staticShop: { id: "shop-bach-dang", slug: "xuong-det-bach-dang" },
          backendShop: { id: "s-bd", slug: "xuong-det-bach-dang" },
          token: "tok-bd",
          skuByCode: new Map(),
        },
      ],
      [
        "shop-sai-gon",
        {
          staticShop: { id: "shop-sai-gon", slug: "kho-basic-sai-gon" },
          backendShop: { id: "s-sg", slug: "kho-basic-sai-gon" },
          token: "tok-sg",
          skuByCode: new Map(),
        },
      ],
    ]);
    return { uploads, createdProducts, apiFn, sellers };
  };

  try {
    // 1. Key exists in manifest + cache -> uploads real WebP with seller token, resolves img: URLs, keeps static paths.
    const mCached = makeMock();
    const rCached = await seedLegacyApparelProducts({
      products: fixtureProducts,
      categories,
      categoryBySlug,
      sellerByStaticShopId: mCached.sellers,
      adminToken: "admin-tok",
      imagesManifest: manifest,
      imageDir: cachedDir,
      profile: "prod",
      apiFn: mCached.apiFn,
    });
    assert.equal(rCached.failedShops.length, 0);
    assert.equal(rCached.fallbackImageCount, 0);
    assert.equal(rCached.products.created, 3);
    assert.equal(mCached.uploads.length, 2);
    assert.ok(mCached.uploads.every((u) => u.token === "tok-bd" && u.contentType === "image/webp"));
    const legacyCreated = mCached.createdProducts.find((c) => c.prod.slug === "ao-thun-cu").prod;
    assert.deepEqual(legacyCreated.images, [
      "/products/ao-thun-cotton-trang.png",
      "/models/model-ao-thun-trang.jpg",
    ]);
    const newCreated = mCached.createdProducts.find((c) => c.prod.slug === "ao-thun-moi-img").prod;
    assert.ok(newCreated.images.every((u) => u.startsWith("/media/shops/tok-bd/") && u.endsWith(".webp")));
    assert.equal(newCreated.skus[0].image_url, newCreated.images[1]);

    // 2. Missing cache file in dev (key in manifest) -> generates fallback PNGs in memory, succeeds.
    const mDevFb = makeMock();
    const rDevFb = await seedLegacyApparelProducts({
      products: fixtureProducts,
      categories,
      categoryBySlug,
      sellerByStaticShopId: mDevFb.sellers,
      adminToken: "admin-tok",
      imagesManifest: manifest,
      imageDir: emptyDir,
      profile: "dev",
      apiFn: mDevFb.apiFn,
    });
    assert.equal(rDevFb.failedShops.length, 0);
    assert.deepEqual(rDevFb.fallbackImages, ["apparel/ao-moi-1", "apparel/ao-moi-2"]);
    assert.equal(mDevFb.uploads.length, 2);
    assert.ok(mDevFb.uploads.every((u) => u.contentType === "image/png"));
    assert.equal(rDevFb.products.created, 3);

    // 3. Missing key in manifest (even in dev) -> aborts only the affected shop with 0 uploads/writes, continues other shop.
    const mDevMissingKey = makeMock();
    const rDevMissingKey = await seedLegacyApparelProducts({
      products: fixtureProducts,
      categories,
      categoryBySlug,
      sellerByStaticShopId: mDevMissingKey.sellers,
      adminToken: "admin-tok",
      imagesManifest: { "apparel/ao-moi-1": { source: "pixabay", id: 7001 } }, // missing ao-moi-2
      imageDir: cachedDir,
      profile: "dev",
      apiFn: mDevMissingKey.apiFn,
    });
    assert.equal(rDevMissingKey.failedShops.length, 1);
    assert.equal(rDevMissingKey.failedShops[0].slug, "xuong-det-bach-dang");
    assert.deepEqual(rDevMissingKey.failedShops[0].missingInManifest, ["apparel/ao-moi-2"]);
    assert.equal(mDevMissingKey.uploads.length, 0, "aborted shop must perform 0 uploads");
    assert.equal(mDevMissingKey.createdProducts.length, 1, "unaffected shop-sai-gon must still succeed");
    assert.equal(mDevMissingKey.createdProducts[0].prod.slug, "ao-shop-khac");

    // 4. Missing cache file in prod -> aborts affected shop with 0 uploads/writes, continues other shop.
    const mProdMissingFile = makeMock();
    const rProdMissingFile = await seedLegacyApparelProducts({
      products: fixtureProducts,
      categories,
      categoryBySlug,
      sellerByStaticShopId: mProdMissingFile.sellers,
      adminToken: "admin-tok",
      imagesManifest: manifest,
      imageDir: emptyDir,
      profile: "prod",
      apiFn: mProdMissingFile.apiFn,
    });
    assert.equal(rProdMissingFile.failedShops.length, 1);
    assert.equal(rProdMissingFile.failedShops[0].slug, "xuong-det-bach-dang");
    assert.deepEqual(rProdMissingFile.failedShops[0].missingFiles, [
      "apparel/ao-moi-1",
      "apparel/ao-moi-2",
    ]);
    assert.equal(mProdMissingFile.uploads.length, 0, "prod missing cache must perform 0 uploads");
    assert.equal(mProdMissingFile.createdProducts.length, 1);
    assert.equal(mProdMissingFile.createdProducts[0].prod.slug, "ao-shop-khac");
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test("buildCatalogImagePool resolves img: keys on legacy apparel products (cache in prod, fallback in dev)", async () => {
  const { buildCatalogImagePool } = await import(`./seed.mjs?pool-apparel-img=${Date.now()}`);
  const workDir = mkdtempSync(join(tmpdir(), "nm-pool-apparel-"));
  const cachedDir = join(workDir, "cached");
  const emptyDir = join(workDir, "empty");
  mkdirSync(join(cachedDir, "apparel"), { recursive: true });
  mkdirSync(emptyDir, { recursive: true });
  writeFileSync(join(cachedDir, "apparel", "polo-moi-1.webp"), Buffer.from("RIFF\x12\x00\x00\x00WEBPVP8-polo-1"));
  writeFileSync(join(cachedDir, "apparel", "polo-moi-2.webp"), Buffer.from("RIFF\x12\x00\x00\x00WEBPVP8-polo-2"));

  const manifest = {
    "apparel/polo-moi-1": { source: "pixabay", id: 8001 },
    "apparel/polo-moi-2": { source: "pixabay", id: 8002 },
  };
  const categories = [
    {
      slug: "ao-polo",
      name: "Áo polo",
      subCategories: [{ slug: "polo-pique", name: "Polo Pique" }],
    },
  ];
  const apparelProducts = [
    {
      id: "prod-polo-img",
      categorySlug: "ao-polo",
      material: "pique-cotton",
      image: "img:apparel/polo-moi-1",
      gallery: ["img:apparel/polo-moi-1", "/products/ao-polo-pique-kem.png"],
      colors: [{ code: "kem", name: "Kem", image: "img:apparel/polo-moi-2" }],
    },
  ];

  try {
    const uploadedKeys = [];
    const resCached = await buildCatalogImagePool({
      legacyProducts: apparelProducts,
      legacyCategories: categories,
      verticalSpecs: [],
      imagesManifest: manifest,
      imageDir: cachedDir,
      profile: "prod",
      catalogSellerToken: "tok-cat",
      poolFilePath: join(workDir, "pool-cached.json"),
      uploadImageFn: async (_api, _tok, key) => {
        uploadedKeys.push(key);
        return `/media/shops/catalog/${key.replace("/", "_")}.webp`;
      },
    });
    assert.deepEqual(uploadedKeys, ["apparel/polo-moi-1", "apparel/polo-moi-2"]);
    assert.deepEqual(resCached.pool["polo-pique"].sort(), [
      "/media/shops/catalog/apparel_polo-moi-1.webp",
      "/media/shops/catalog/apparel_polo-moi-2.webp",
      "/products/ao-polo-pique-kem.png",
    ]);
    assert.equal(resCached.fallbackImageCount, 0);

    const resDevFallback = await buildCatalogImagePool({
      legacyProducts: apparelProducts,
      legacyCategories: categories,
      verticalSpecs: [],
      imagesManifest: manifest,
      imageDir: emptyDir,
      profile: "dev",
      catalogSellerToken: "tok-cat",
      poolFilePath: join(workDir, "pool-dev.json"),
      uploadImageFn: async (_api, _tok, key, _dir, opts) => {
        opts?.onFallback?.(key);
        return `/media/shops/catalog/${key.replace("/", "_")}.png`;
      },
    });
    assert.deepEqual(resDevFallback.fallbackImages, ["apparel/polo-moi-1", "apparel/polo-moi-2"]);
    assert.equal(resDevFallback.pool["polo-pique"].length, 3);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test("resolveSeededApparelSeller skips aborted apparel shop steps with logs, preserves strict errors, and reportSkippedShowcaseShops prints apparel/vertical summaries", async () => {
  const {
    resolveSeededApparelSeller,
    seedLegacyShopVouchers,
    seedShowcaseCollections,
    seedShowcaseSites,
    seedShowcaseCustomDomains,
    seedShopDiscountPrograms,
    seedChatSampleData,
    reportSkippedShowcaseShops,
    guardActivityAgainstFailedVerticalShops,
  } = await import(`./seed.mjs?skip-guard=${Date.now()}`);

  const logs = [];
  const log = (msg) => logs.push(msg);
  const skippedShopIds = new Set(["shop-bach-dang", "shop-da-nang", "shop-ha-noi"]);
  const sellerByStaticShopId = new Map([
    [
      "shop-sai-gon",
      {
        token: "tok-sg",
        backendShop: { id: "be-sg", slug: "kho-basic-sai-gon" },
      },
    ],
  ]);

  // Shared helper returns seller when seeded, logs & returns null when skipped, throws when unexpectedly missing.
  assert.equal(
    resolveSeededApparelSeller(sellerByStaticShopId, "shop-sai-gon", {
      stepLabel: "voucher",
      skippedShopIds,
      missingErrorMessage: "boom",
      logger: log,
    })?.token,
    "tok-sg"
  );
  assert.equal(
    resolveSeededApparelSeller(sellerByStaticShopId, "shop-bach-dang", {
      stepLabel: "voucher BACHDANG20",
      skippedShopIds,
      missingErrorMessage: "boom",
      logger: log,
    }),
    null
  );
  assert.throws(
    () =>
      resolveSeededApparelSeller(sellerByStaticShopId, "shop-unknown", {
        stepLabel: "voucher X",
        skippedShopIds,
        missingErrorMessage: "unexpected missing shop",
        logger: log,
      }),
    /unexpected missing shop/
  );

  // Vouchers: skips shop-bach-dang with log, still creates shop-sai-gon voucher; without skippedShopIds throws.
  const vouchers = [
    {
      code: "BACHDANG20",
      title: "Giảm 20k",
      scope: "shop",
      shopId: "shop-bach-dang",
      discountType: "fixed",
      discountValue: 20000,
      minOrderValue: 200000,
      totalUses: 100,
      expiresAt: "2027-01-01T00:00:00Z",
    },
    {
      code: "SAIGON15",
      title: "Giảm 15k",
      scope: "shop",
      shopId: "shop-sai-gon",
      discountType: "fixed",
      discountValue: 15000,
      minOrderValue: 150000,
      totalUses: 100,
      expiresAt: "2027-01-01T00:00:00Z",
    },
  ];
  const createdVouchers = [];
  const vRes = await seedLegacyShopVouchers({
    vouchers,
    sellerByStaticShopId,
    skippedShopIds,
    logger: log,
    apiFn: async (method, path, opts) => {
      if (method === "GET" && path.startsWith("/api/v1/seller/vouchers")) {
        return { status: 200, ok: true, data: { vouchers: [] } };
      }
      if (method === "POST" && path === "/api/v1/seller/vouchers") {
        createdVouchers.push(opts.body.code);
        return { status: 201, ok: true, data: { voucher: { id: "v-sg", ...opts.body } } };
      }
      throw new Error(`unexpected ${method} ${path}`);
    },
  });
  assert.equal(vRes.created, 1);
  assert.deepEqual(createdVouchers, ["SAIGON15"]);
  await assert.rejects(
    () =>
      seedLegacyShopVouchers({
        vouchers,
        sellerByStaticShopId,
        apiFn: async () => ({ status: 200, ok: true, data: { vouchers: [] } }),
      }),
    /No seller found for legacy shop voucher BACHDANG20/
  );

  // Collections, sites, custom domains, discount programs, chat all skip aborted shops cleanly with logs.
  const allSkipped = new Set(["shop-bach-dang", "shop-sai-gon", "shop-da-nang", "shop-ha-noi"]);
  const emptySellers = new Map();
  let apiCalls = 0;
  const countingApi = async (method, path) => {
    apiCalls += 1;
    if (path.startsWith("/api/v1/chat/conversations")) {
      return { status: 200, ok: true, data: { items: [] } };
    }
    throw new Error(`unexpected API call when all apparel shops skipped: ${method} ${path}`);
  };
  const colRes = await seedShowcaseCollections({
    sellerByStaticShopId: emptySellers,
    productByStaticId: new Map(),
    skippedShopIds: allSkipped,
    logger: log,
    apiFn: countingApi,
  });
  assert.equal(colRes.created, 0);
  const siteRes = await seedShowcaseSites({
    sellerByStaticShopId: emptySellers,
    productByStaticId: new Map(),
    skippedShopIds: allSkipped,
    logger: log,
    apiFn: countingApi,
  });
  assert.equal(siteRes.created, 0);
  const domRes = await seedShowcaseCustomDomains({
    sellerByStaticShopId: emptySellers,
    skippedShopIds: allSkipped,
    logger: log,
    apiFn: countingApi,
  });
  assert.equal(domRes.created, 0);
  const discRes = await seedShopDiscountPrograms({
    sellerByStaticShopId: emptySellers,
    productByStaticId: new Map(),
    skippedShopIds: allSkipped,
    logger: log,
    apiFn: countingApi,
  });
  assert.equal(discRes.created, 0);
  assert.equal(apiCalls, 0, "collections/sites/domains/discounts must issue 0 API calls when all apparel shops skipped");

  const chatRes = await seedChatSampleData({
    buyerToken: "tok-b",
    sellerByStaticShopId: emptySellers,
    productByStaticId: new Map(),
    skippedShopIds: allSkipped,
    logger: log,
    apiFn: countingApi,
  });
  assert.equal(chatRes.created, 0);
  assert.ok(logs.some((l) => l.includes('Skipping collection "cotton-220gsm-bach-dang"')));
  assert.ok(logs.some((l) => l.includes('Skipping site "bachdang-cotton"')));
  assert.ok(logs.some((l) => l.includes('Skipping custom domain')));
  assert.ok(logs.some((l) => l.includes('Skipping chat thread "bachdang-cotton"')));

  // Unified summary reporting: apparel-only & combined.
  const summaryLogs = [];
  const hadSkipped = reportSkippedShowcaseShops(
    {
      failedApparelShops: [{ slug: "xuong-det-bach-dang", missingKeys: ["apparel/bd-1"] }],
      failedVerticalShops: [{ slug: "gom-men-lam-bat-trang", missingKeys: ["gom-men-lam/logo"] }],
    },
    { logger: (line) => summaryLogs.push(line) }
  );
  assert.equal(hadSkipped, true);
  assert.match(summaryLogs.join("\n"), /Apparel shops skipped due to missing images:/);
  assert.match(summaryLogs.join("\n"), /Vertical shops skipped due to missing images:/);

  const actLogs = [];
  assert.throws(
    () =>
      guardActivityAgainstFailedVerticalShops(
        {
          failedApparelShops: [{ slug: "xuong-det-bach-dang", missingKeys: ["apparel/bd-1"] }],
          failedShops: [],
        },
        new Set(["trung-bay", "hoat-dong"]),
        { logger: (line) => actLogs.push(line) }
      ),
    /1 apparel shop\(s\) were skipped due to missing images: xuong-det-bach-dang/
  );
  assert.match(actLogs.join("\n"), /Apparel shops skipped due to missing images:/);
});
