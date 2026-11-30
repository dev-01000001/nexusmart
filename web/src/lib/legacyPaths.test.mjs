// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/lib/legacyPaths.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ALLOWED_LOCAL_CHECKOUT_PREFIXES,
  ROOT_DYNAMIC_LEGACY_PREFIXES,
  ROOT_LEGACY_PATH_RULES,
  SITE_LEGACY_PATH_RULES,
  buildLegacyRedirectUrl,
  normalizeAccountTab,
  normalizeLegacyHash,
  normalizeLegacyRelativeUrl,
  resolveLegacyPathname,
} from "./legacyPaths.ts";
import { validateSafePayUrl } from "./payment-url.ts";
import { resolvePostLoginRedirect } from "./redirect.ts";
import { safeNextPath } from "../features/account/accountTypes.ts";
import { resolvePostLoginPath } from "../features/account/authRedirect.ts";
import { normalizeNotificationHref } from "../features/account/orderMeta.ts";

test("SITE_LEGACY_PATH_RULES maps every legacy storefront path cleanly without redirect loops", () => {
  const cases = [
    ["/san-pham", "/products"],
    ["/san-pham/", "/products"],
    ["/san-pham/ao-thun-cotton", "/products/ao-thun-cotton"],
    ["/tim-kiem", "/search"],
    ["/voucher", "/vouchers"],
    ["/gio-hang", "/cart"],
    ["/thanh-toan", "/checkout"],
    ["/thanh-toan/cho/pay-123", "/checkout/pending/pay-123"],
    ["/thanh-toan/cho/", "/checkout/pending"],
    ["/thanh-toan/mock-zalopay", "/checkout/mock-zalopay"],
    ["/don-hang", "/orders"],
    ["/don-hang/ord-123", "/orders/ord-123"],
    ["/tra-cuu-don-hang", "/track-order"],
    ["/tra-cuu-don", "/track-order"],
    ["/tai-khoan", "/account"],
    ["/gioi-thieu", "/about"],
    ["/chinh-sach", "/policies"],
    ["/dang-nhap", "/login"],
    ["/dang-ky", "/register"],
    ["/quen-mat-khau", "/forgot-password"],
    ["/dat-lai-mat-khau", "/reset-password"],
  ];

  for (const [legacy, expected] of cases) {
    assert.equal(resolveLegacyPathname(legacy, "site"), expected, `site: ${legacy}`);
    // Canonical target must NOT redirect again (no loops, including /vouchers vs /voucher)
    assert.equal(resolveLegacyPathname(expected, "site"), null, `site no-loop: ${expected}`);
  }

  // Unchanged / root-only routes on site return null
  for (const untouched of [
    "/",
    "/flash-sale",
    "/vouchers",
    "/ve-nexusmart",
    "/cua-hang",
    "/api/cart",
  ]) {
    assert.equal(resolveLegacyPathname(untouched, "site"), null, `site untouched: ${untouched}`);
  }
});

test("ROOT_LEGACY_PATH_RULES maps every legacy root, seller, and admin path without breaking /gian-hang or /san-pham", () => {
  const cases = [
    ["/ve-nexusmart", "/about"],
    ["/tro-giup", "/help"],
    ["/cua-hang", "/shops"],
    ["/dang-nhap", "/login"],
    ["/dang-ky", "/register"],
    ["/quen-mat-khau", "/forgot-password"],
    ["/dat-lai-mat-khau", "/reset-password"],
    ["/seller/san-pham", "/seller/products"],
    ["/seller/san-pham/moi", "/seller/products/new"],
    ["/seller/san-pham/moi/", "/seller/products/new"],
    ["/seller/san-pham/prod-123", "/seller/products/prod-123"],
    ["/seller/san-pham/moix", "/seller/products/moix"],
    ["/seller/don-hang", "/seller/orders"],
    ["/seller/don-hang/ord-123", "/seller/orders/ord-123"],
    ["/seller/tra-hang", "/seller/returns"],
    ["/seller/khuyen-mai", "/seller/promotions"],
    ["/seller/tai-chinh", "/seller/finance"],
    ["/seller/site/ten-mien", "/seller/site/domains"],
    ["/seller/site/xem-truoc", "/seller/site/preview"],
    ["/seller/bao-cao-ai", "/seller/ai-reports"],
    ["/seller/ho-so", "/seller/profile"],
    ["/seller/tuong-tac", "/seller/engagement"],
    ["/admin/gian-hang", "/admin/shops"],
    ["/admin/kiem-duyet", "/admin/moderation"],
    ["/admin/doi-soat", "/admin/reconciliation"],
    ["/admin/khieu-nai", "/admin/disputes"],
    ["/admin/cau-hinh", "/admin/settings"],
  ];

  for (const [legacy, expected] of cases) {
    assert.equal(resolveLegacyPathname(legacy, "root"), expected, `root: ${legacy}`);
    assert.equal(resolveLegacyPathname(expected, "root"), null, `root no-loop: ${expected}`);
  }

  // Existing root-host dynamic 308 handlers MUST NOT be intercepted by static legacy rules
  for (const dynamicLegacy of [
    "/gian-hang/bach-dang",
    "/san-pham/ao-thun-cotton",
    "/seller",
    "/seller/site",
    "/seller/chat",
    "/admin",
    "/admin/sites",
    "/admin/flash-sale",
    "/admin/audit-log",
    "/gio-hang",
  ]) {
    assert.equal(
      resolveLegacyPathname(dynamicLegacy, "root"),
      null,
      `root preserved: ${dynamicLegacy}`
    );
  }

  assert.deepEqual(ROOT_DYNAMIC_LEGACY_PREFIXES, ["/gian-hang", "/san-pham"]);
  assert.deepEqual(ALLOWED_LOCAL_CHECKOUT_PREFIXES, ["/checkout/", "/thanh-toan/"]);
  assert.ok(SITE_LEGACY_PATH_RULES.length >= 16);
  assert.ok(ROOT_LEGACY_PATH_RULES.length >= 23);
});

test("buildLegacyRedirectUrl preserves host, port, protocol, and query string without switching hosts", () => {
  assert.equal(
    buildLegacyRedirectUrl({
      pathname: "/san-pham/ao-x",
      search: "?y=1&color=trang",
      hostKind: "site",
      proto: "http",
      host: "bach-dang.nexusmart.localhost:3300",
    }),
    "http://bach-dang.nexusmart.localhost:3300/products/ao-x?y=1&color=trang"
  );

  assert.equal(
    buildLegacyRedirectUrl({
      pathname: "/thanh-toan/cho/pay-1",
      search: "?order=ord-1",
      hostKind: "site",
      proto: "https",
      host: "hanoi-knit.verified.test",
    }),
    "https://hanoi-knit.verified.test/checkout/pending/pay-1?order=ord-1"
  );

  assert.equal(
    buildLegacyRedirectUrl({
      pathname: "/dang-nhap",
      search: "?next=%2Fseller%2Fdon-hang",
      hostKind: "root",
      proto: "https",
      host: "nexusmart.vn",
    }),
    "https://nexusmart.vn/login?next=%2Fseller%2Fdon-hang"
  );

  assert.equal(
    buildLegacyRedirectUrl({
      pathname: "/products/ao-x",
      search: "",
      hostKind: "site",
      proto: "https",
      host: "bach-dang.nexusmart.vn",
    }),
    null
  );
});

test("normalizeAccountTab, normalizeLegacyHash, and normalizeLegacyRelativeUrl map legacy queries and anchors", () => {
  assert.equal(normalizeAccountTab("tong-quan"), "overview");
  assert.equal(normalizeAccountTab("dia-chi"), "addresses");
  assert.equal(normalizeAccountTab("voucher"), "vouchers");
  assert.equal(normalizeAccountTab("yeu-thich"), "wishlist");
  assert.equal(normalizeAccountTab("overview"), "overview");
  assert.equal(normalizeAccountTab("notifications"), "notifications");
  assert.equal(normalizeAccountTab("thong-bao"), "notifications");
  assert.equal(normalizeAccountTab("vouchers"), "vouchers");
  assert.equal(normalizeAccountTab("unknown"), null);

  assert.equal(normalizeLegacyHash("#danh-ba-gian-hang"), "#shop-directory");
  assert.equal(normalizeLegacyHash("#xac-minh-sdt"), "#verify-phone");
  assert.equal(normalizeLegacyHash("#doi-tra"), "#returns");
  assert.equal(normalizeLegacyHash("thanh-toan-doi-soat"), "payment-reconciliation");
  assert.equal(normalizeLegacyHash("bao-mat"), "security");
  assert.equal(normalizeLegacyHash("#seller-custom-heading"), "#seller-custom-heading");

  assert.equal(
    normalizeLegacyRelativeUrl("/tai-khoan?tab=dia-chi", "site"),
    "/account?tab=addresses"
  );
  assert.equal(
    normalizeLegacyRelativeUrl("/tai-khoan?tab=voucher", "site"),
    "/account?tab=vouchers"
  );
  assert.equal(
    normalizeLegacyRelativeUrl("/tai-khoan#xac-minh-sdt", "site"),
    "/account#verify-phone"
  );
  assert.equal(normalizeLegacyRelativeUrl("/chinh-sach#doi-tra", "site"), "/policies#returns");
  assert.equal(normalizeLegacyRelativeUrl("/cua-hang?trang=2", "root"), "/shops?page=2");
  assert.equal(
    normalizeLegacyRelativeUrl("/?trang=3#danh-ba-gian-hang", "root"),
    "/?page=3#shop-directory"
  );
  assert.equal(
    normalizeLegacyRelativeUrl("/dang-ky?role=seller&ten=X%C6%B0%E1%BB%9Fng", "root"),
    "/register?role=seller&name=X%C6%B0%E1%BB%9Fng"
  );
  assert.equal(normalizeLegacyRelativeUrl("/seller/san-pham/moi", "root"), "/seller/products/new");
  assert.equal(
    normalizeLegacyRelativeUrl("/admin/doi-soat?tab=refunds", "root"),
    "/admin/reconciliation?tab=refunds"
  );
  // Root vs site distinction for /san-pham/[slug]
  assert.equal(normalizeLegacyRelativeUrl("/san-pham/ao-x", "root"), "/san-pham/ao-x");
  assert.equal(normalizeLegacyRelativeUrl("/san-pham/ao-x", "site"), "/products/ao-x");
});

test("safeNextPath, post-login resolvers, notification hrefs, and validateSafePayUrl accept legacy + canonical paths", () => {
  // Post-login ?next= normalization (old links in emails still land on canonical English paths)
  assert.equal(safeNextPath("/tai-khoan?tab=dia-chi"), "/account?tab=addresses");
  assert.equal(safeNextPath("/don-hang/ord-1"), "/orders/ord-1");
  assert.equal(safeNextPath("/thanh-toan/cho/pay-1"), "/checkout/pending/pay-1");
  assert.equal(safeNextPath("/dang-nhap"), "/account");
  assert.equal(safeNextPath("/dang-ky?step=otp"), "/account");
  assert.equal(safeNextPath("/quen-mat-khau"), "/account");
  assert.equal(safeNextPath("/dat-lai-mat-khau?token=abc"), "/account");
  assert.equal(safeNextPath("/tai-khoan/../dang-nhap"), "/account");

  assert.equal(
    resolvePostLoginPath("site", "buyer", "/tai-khoan?tab=voucher"),
    "/account?tab=vouchers"
  );
  assert.equal(
    resolvePostLoginPath("site", "buyer", "/tai-khoan#xac-minh-sdt"),
    "/account#verify-phone"
  );
  assert.equal(resolvePostLoginPath("site", "buyer", "/san-pham/ao-thun"), "/products/ao-thun");
  assert.equal(
    resolvePostLoginPath("platform", "seller", "/seller/don-hang/ord-1"),
    "/seller/orders/ord-1"
  );
  assert.equal(
    resolvePostLoginPath("platform", "seller", "/seller/san-pham/moi"),
    "/seller/products/new"
  );
  assert.equal(
    resolvePostLoginPath("platform", "admin", "/admin/doi-soat?tab=refunds"),
    "/admin/reconciliation?tab=refunds"
  );
  assert.equal(resolvePostLoginPath("platform", "buyer", "/cua-hang?trang=2"), "/shops?page=2");
  assert.equal(resolvePostLoginPath("platform", "buyer", "/ve-nexusmart"), "/about");
  assert.equal(
    resolvePostLoginPath("platform", "buyer", "/gian-hang/bach-dang"),
    "/gian-hang/bach-dang"
  );
  assert.equal(resolvePostLoginPath("platform", "buyer", "/san-pham/ao-thun"), "/san-pham/ao-thun");

  assert.equal(resolvePostLoginRedirect("seller", "/seller/don-hang"), "/seller/orders");
  assert.equal(resolvePostLoginRedirect("admin", "/admin/doi-soat"), "/admin/reconciliation");
  assert.equal(resolvePostLoginRedirect("buyer", "/thanh-toan"), "/checkout");
  assert.equal(resolvePostLoginRedirect("seller", "/dang-nhap"), "/seller");

  // Notification links (both old DB rows and new backend links)
  assert.equal(normalizeNotificationHref("/tai-khoan?tab=voucher"), "/account?tab=vouchers");
  assert.equal(normalizeNotificationHref("/account?tab=vouchers"), "/account?tab=vouchers");
  assert.equal(normalizeNotificationHref("/don-hang/ord-1"), "/orders/ord-1");
  assert.equal(normalizeNotificationHref("/orders/ord-1"), "/orders/ord-1");
  assert.equal(normalizeNotificationHref("/seller/don-hang/ord-1"), "/seller/orders/ord-1");
  assert.equal(normalizeNotificationHref("/seller/tra-hang"), "/seller/returns");
  assert.equal(normalizeNotificationHref("/admin/khieu-nai"), "/admin/disputes");
  assert.equal(normalizeNotificationHref("/admin/returns"), "/admin/disputes");
  assert.equal(normalizeNotificationHref("/verify-otp"), "/register");

  // Payment URL allowlist accepts BOTH new /checkout/* and legacy /thanh-toan/* (normalized to /checkout/*)
  const newMock = validateSafePayUrl(
    "/checkout/mock-zalopay?app_trans_id=1",
    "http://localhost:3000"
  );
  assert.deepEqual(newMock, {
    safe: true,
    href: "/checkout/mock-zalopay?app_trans_id=1",
    isExternal: false,
  });

  const legacyMock = validateSafePayUrl(
    "/thanh-toan/mock-zalopay?app_trans_id=1",
    "http://localhost:3000"
  );
  assert.deepEqual(legacyMock, {
    safe: true,
    href: "/checkout/mock-zalopay?app_trans_id=1",
    isExternal: false,
  });

  const legacyAbsPending = validateSafePayUrl(
    "http://localhost:3000/thanh-toan/cho/pay-9?order=ord-9",
    "http://localhost:3000"
  );
  assert.deepEqual(legacyAbsPending, {
    safe: true,
    href: "/checkout/pending/pay-9?order=ord-9",
    isExternal: false,
  });

  // Path traversal under both prefixes stays rejected
  assert.equal(
    validateSafePayUrl("/thanh-toan/../../admin/settings", "http://localhost:3000").safe,
    false
  );
  assert.equal(
    validateSafePayUrl("/checkout/../../admin/settings", "http://localhost:3000").safe,
    false
  );
});
