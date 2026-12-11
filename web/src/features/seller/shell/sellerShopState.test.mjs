// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/seller/shell/sellerShopState.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_SHOP_LOOKUP_ERROR,
  resolveSellerAccountDisplay,
  resolveSellerShopState,
} from "./sellerShopState.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));

test("resolveSellerShopState returns has_shop for active and suspended operational shops", () => {
  for (const status of ["ACTIVE", "SUSPENDED"]) {
    const decision = resolveSellerShopState({
      userRole: "seller",
      sessionShopId: "shop-bach-dang",
      shop: { status },
      loadError: null,
      degraded: [],
    });

    assert.deepEqual(decision, {
      state: "has_shop",
      hasOperationalNav: true,
      showOnboarding: false,
      errorMessage: null,
    });
  }

  // Non-shop degraded sections (orders/chat) do not demote a healthy shop
  const partialDegraded = resolveSellerShopState({
    userRole: "seller",
    sessionShopId: "shop-bach-dang",
    shop: { status: "ACTIVE" },
    loadError: null,
    degraded: ["orders", "chat"],
  });
  assert.equal(partialDegraded.state, "has_shop");
  assert.equal(partialDegraded.hasOperationalNav, true);
  assert.equal(partialDegraded.showOnboarding, false);
});

test("resolveSellerShopState returns no_shop only when backend confirms no operational shop", () => {
  // Buyer without shopId and 404 / null shop
  const buyerNoShop = resolveSellerShopState({
    userRole: "buyer",
    sessionShopId: "",
    shop: null,
    loadError: null,
  });
  assert.deepEqual(buyerNoShop, {
    state: "no_shop",
    hasOperationalNav: false,
    showOnboarding: true,
    errorMessage: null,
  });

  // Seller whose shop lookup returned confirmed 404 (no error, not degraded)
  const confirmed404 = resolveSellerShopState({
    userRole: "seller",
    sessionShopId: "shop-deleted",
    shop: null,
    loadError: null,
    degraded: [],
  });
  assert.deepEqual(confirmed404, {
    state: "no_shop",
    hasOperationalNav: false,
    showOnboarding: true,
    errorMessage: null,
  });

  // Pending or rejected shop still goes through onboarding status screen
  for (const status of ["PENDING", "REJECTED"]) {
    const pendingDecision = resolveSellerShopState({
      userRole: "buyer",
      sessionShopId: "",
      shop: { status },
      loadError: null,
    });
    assert.equal(pendingDecision.state, "no_shop");
    assert.equal(pendingDecision.hasOperationalNav, false);
    assert.equal(pendingDecision.showOnboarding, true);
  }
});

test("resolveSellerShopState keeps operational nav on transient errors (429/5xx/network/degraded shop)", () => {
  // 429 rate-limited on /api/v1/seller/shell for an existing seller
  const rateLimited = resolveSellerShopState({
    userRole: "seller",
    sessionShopId: "shop-bach-dang",
    shop: null,
    loadError: "Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút.",
  });
  assert.deepEqual(rateLimited, {
    state: "transient_error",
    hasOperationalNav: true,
    showOnboarding: false,
    errorMessage: "Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút.",
  });

  // 5xx / network timeout on /api/v1/seller/shell
  const unavailable = resolveSellerShopState({
    userRole: "seller",
    sessionShopId: "shop-bach-dang",
    shop: null,
    loadError: "Hệ thống đang bận. Vui lòng thử lại sau.",
  });
  assert.equal(unavailable.state, "transient_error");
  assert.equal(unavailable.hasOperationalNav, true);
  assert.equal(unavailable.showOnboarding, false);

  // Gateway returned HTTP 200 with degraded: ["shop"] and shop: null
  const degradedShop = resolveSellerShopState({
    userRole: "seller",
    sessionShopId: "shop-bach-dang",
    shop: null,
    loadError: null,
    degraded: ["shop", "orders"],
  });
  assert.deepEqual(degradedShop, {
    state: "transient_error",
    hasOperationalNav: true,
    showOnboarding: false,
    errorMessage: DEFAULT_SHOP_LOOKUP_ERROR,
  });

  // Buyer without shopId when /api/v1/shops/me fails transiently: never show onboarding blindly
  const buyerTransient = resolveSellerShopState({
    userRole: "buyer",
    sessionShopId: "",
    shop: null,
    loadError: "Hệ thống đang bận. Vui lòng thử lại sau.",
  });
  assert.deepEqual(buyerTransient, {
    state: "transient_error",
    hasOperationalNav: false,
    showOnboarding: false,
    errorMessage: "Hệ thống đang bận. Vui lòng thử lại sau.",
  });
});

test("resolveSellerAccountDisplay avoids falling back to user name on transient shop error", () => {
  const transientState = resolveSellerShopState({
    userRole: "seller",
    sessionShopId: "shop-bach-dang",
    shop: null,
    loadError: "Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút.",
  });

  const display = resolveSellerAccountDisplay({
    shopName: null,
    shopStatusLabel: null,
    siteHost: "",
    userName: "Nguyễn Văn A",
    userEmail: "seller@example.com",
    shopState: transientState,
  });
  assert.equal(display.name, "Cửa hàng của bạn");
  assert.notEqual(display.name, "Nguyễn Văn A");
  assert.ok(display.subtitle.includes("Tạm không tải được cửa hàng"));

  const healthyState = resolveSellerShopState({
    userRole: "seller",
    sessionShopId: "shop-bach-dang",
    shop: { status: "ACTIVE" },
  });
  const healthyDisplay = resolveSellerAccountDisplay({
    shopName: "Xưởng Dệt Bạch Đằng",
    shopStatusLabel: "Đang hoạt động",
    siteHost: "bach-dang.nexusmart.localhost",
    userName: "Nguyễn Văn A",
    userEmail: "seller@example.com",
    shopState: healthyState,
  });
  assert.equal(healthyDisplay.name, "Xưởng Dệt Bạch Đằng");
  assert.equal(healthyDisplay.subtitle, "Đang hoạt động · bach-dang.nexusmart.localhost");

  const noShopState = resolveSellerShopState({
    userRole: "buyer",
    sessionShopId: "",
    shop: null,
  });
  const buyerDisplay = resolveSellerAccountDisplay({
    shopName: null,
    shopStatusLabel: null,
    siteHost: "",
    userName: "Nguyễn Văn A",
    userEmail: "buyer@example.com",
    shopState: noShopState,
  });
  assert.equal(buyerDisplay.name, "Nguyễn Văn A");
});

test("SellerShell, SellerLayout, and SellerOverviewPage wire resolveSellerShopState for transient errors", () => {
  const shellSrc = readFileSync(resolve(__dirname, "../SellerShell.tsx"), "utf8");
  const layoutSrc = readFileSync(resolve(__dirname, "../../../app/(seller)/layout.tsx"), "utf8");
  const pageSrc = readFileSync(resolve(__dirname, "../../../app/(seller)/seller/page.tsx"), "utf8");

  assert.ok(shellSrc.includes("resolveSellerShopState"));
  assert.ok(shellSrc.includes("resolveSellerAccountDisplay"));
  assert.ok(shellSrc.includes("Thử lại"));
  assert.ok(layoutSrc.includes("shopLoadError"));
  assert.ok(layoutSrc.includes("shellDegraded"));
  assert.ok(pageSrc.includes("resolveSellerShopState"));
  assert.ok(pageSrc.includes("ErrorState"));
});
