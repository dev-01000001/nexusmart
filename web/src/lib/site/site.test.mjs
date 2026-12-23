// Run: node --test web/src/lib/site/site.test.mjs (Node 22 type stripping)
import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyHost,
  deriveMarketplaceOrigin,
  deriveSiteOrigin,
  isBlockedSitePath,
  isBuyerApiPath,
  isDirectInternalSitePath,
  isProtectedPagePath,
  isReservedSubdomain,
  isSiteApiPath,
  isTenantSiteHost,
  normalizeHostHeader,
  resolveCanonicalHostRedirect,
} from "./host.ts";
import { validateCustomHostname } from "./domains.ts";
import { createSiteHostCache } from "./cache.ts";
import {
  SITE_UI_FONT_STACKS,
  buildSiteThemeVars,
  checkThemeContrast,
  contrastRatio,
  resolveSiteFontStack,
  sanitizeSafeHref,
  sanitizeSafeUrl,
} from "./theme.ts";
import {
  ALLOWED_SITE_FONTS,
  DEFAULT_SITE_THEME,
  MAX_SITE_SECTIONS,
  SITE_FONT_LABELS,
  SITE_THEME_PRESETS,
  createDefaultSiteConfig,
  parseSiteConfig,
} from "./types.ts";
import {
  buildSiteMetadata,
  buildSiteNotFoundMetadata,
  buildSitePageMetadata,
  buildSiteProductMetadata,
  buildSiteRobotsMeta,
  collectText,
  hasSubstantiveSiteContent,
} from "./seo.ts";

test("normalizeHostHeader lowercases, validates ports (1-65535), strips at most one trailing dot, handles IPv6, rejects malformed", () => {
  assert.deepEqual(normalizeHostHeader("Bach-Dang.NexusMart.Localhost.:3300"), {
    hostname: "bach-dang.nexusmart.localhost",
    port: "3300",
  });
  assert.deepEqual(normalizeHostHeader("Shop.Brand.VN."), {
    hostname: "shop.brand.vn",
    port: "",
  });
  assert.deepEqual(normalizeHostHeader("shop.brand.vn.:1"), {
    hostname: "shop.brand.vn",
    port: "1",
  });
  assert.deepEqual(normalizeHostHeader("shop.brand.vn:65535"), {
    hostname: "shop.brand.vn",
    port: "65535",
  });
  assert.deepEqual(normalizeHostHeader("[::1]:3300"), { hostname: "::1", port: "3300" });
  assert.deepEqual(normalizeHostHeader("[::1]:65535"), { hostname: "::1", port: "65535" });
  assert.deepEqual(normalizeHostHeader("::1"), { hostname: "::1", port: "" });
  assert.deepEqual(normalizeHostHeader("127.0.0.1:3300"), { hostname: "127.0.0.1", port: "3300" });

  // Invalid ports, repeated trailing dots, and malformed host strings are rejected.
  for (const malformed of [
    "evil.com/path",
    "host:notaport",
    "shop.brand.vn:0",
    "shop.brand.vn:65536",
    "shop.brand.vn:70000",
    "shop.brand.vn:abc",
    "shop.brand.vn:",
    "[::1]:0",
    "[::1]:70000",
    "[::1]:abc",
    "example.com..",
    "example.com..:3300",
    ".",
    "..",
    "",
  ]) {
    assert.deepEqual(
      normalizeHostHeader(malformed),
      { hostname: "", port: "" },
      `expected malformed host rejected: ${malformed}`
    );
  }
});

test("classifyHost identifies root, subdomain site, valid custom domains, and rejects reserved/forbidden/malformed hosts", () => {
  const root = "nexusmart.localhost";

  // Root platform hosts (never classify as custom, never call /sites/by-host)
  for (const h of [
    "nexusmart.localhost",
    "NEXUSMART.LOCALHOST:3300",
    "nexusmart.localhost.",
    "localhost",
    "localhost:3300",
    "web:3000",
    "127.0.0.1:3300",
    "100.93.43.5:3111",
    "[::1]:3300",
    "::1",
  ]) {
    const cls = classifyHost(h, root);
    assert.equal(cls.kind, "root", `expected root for ${h}, got ${cls.kind}`);
    assert.equal(isTenantSiteHost(cls), false);
  }

  // Valid single-label subdomain sites
  const bd = classifyHost("Bach-Dang.NexusMart.Localhost:3300", root);
  assert.equal(bd.kind, "site");
  assert.equal(isTenantSiteHost(bd), true);
  if (bd.kind === "site") {
    assert.equal(bd.subdomain, "bach-dang");
    assert.equal(bd.hostname, "bach-dang.nexusmart.localhost");
    assert.equal(bd.port, "3300");
  }

  const sg = classifyHost("sai-gon.nexusmart.localhost", root);
  assert.equal(sg.kind, "site");
  assert.equal(isTenantSiteHost(sg), true);

  // Valid custom domains (with and without dev ports / trailing dot)
  const customCases = [
    { raw: "hanoi-knit.verified.test", hostname: "hanoi-knit.verified.test", port: "" },
    { raw: "hanoi-knit.verified.test:3300", hostname: "hanoi-knit.verified.test", port: "3300" },
    { raw: "shop.brand.vn", hostname: "shop.brand.vn", port: "" },
    { raw: "www.brand-vn.com", hostname: "www.brand-vn.com", port: "" },
    { raw: "SHOP.BRAND.VN.:3300", hostname: "shop.brand.vn", port: "3300" },
  ];
  for (const c of customCases) {
    const cls = classifyHost(c.raw, root);
    assert.equal(cls.kind, "custom", `expected custom for ${c.raw}, got ${cls.kind}`);
    assert.equal(isTenantSiteHost(cls), true);
    assert.equal(cls.hostname, c.hostname);
    assert.equal(cls.port, c.port);
  }

  const longLabel = `${"a".repeat(64)}.com`;
  const longHost = `${"a".repeat(60)}.${"b".repeat(60)}.${"c".repeat(60)}.${"d".repeat(60)}.${"e".repeat(20)}.com`;

  // Reserved, brand-impersonation, multi-level, local/internal, bad ports, weird chars,
  // numeric TLDs, and malformed hosts -> unknown (404 without calling backend)
  for (const bad of [
    "a.b.nexusmart.localhost",
    "www.nexusmart.localhost",
    "api.nexusmart.localhost",
    "admin.nexusmart.localhost",
    "seller.nexusmart.localhost",
    "s.nexusmart.localhost",
    "vietcombank-uudai.nexusmart.localhost",
    "nexusmart-sale.nexusmart.localhost",
    "xn--phish.nexusmart.localhost",
    "momo.nexusmart.localhost",
    "ab.nexusmart.localhost",
    "-lead.nexusmart.localhost",
    "trail-.nexusmart.localhost",
    "bad_underscore.nexusmart.localhost",
    "foo.localhost",
    "a.b.localhost",
    "shop.local",
    "svc.internal",
    "shop.brand.vn:0",
    "shop.brand.vn:70000",
    "shop.brand.vn:abc",
    "*.brand.vn",
    "bad_host.com",
    "tênmiền.vn",
    "shop.brand.vn/path",
    "shop.brand.vn..",
    "a..b.com",
    ".brand.vn",
    "-lead.com",
    "trail-.com",
    "singlelabel",
    "shop.a",
    longLabel,
    longHost,
    "999.999.999.999",
    "127.1",
    "",
  ]) {
    const cls = classifyHost(bad, root);
    assert.equal(cls.kind, "unknown", `expected unknown for ${bad}, got ${cls.kind}`);
    assert.equal(isTenantSiteHost(cls), false);
  }

  // `nexusmart.localhost` is rejected when rootDomain is a production domain.
  assert.equal(classifyHost("nexusmart.localhost", "nexusmart.vn").kind, "unknown");

  assert.equal(isReservedSubdomain("vietcombank-uudai"), true);
  assert.equal(isReservedSubdomain("bach-dang"), false);
});

test("validateCustomHostname accepts valid external domains and rejects IP, localhost, ports, platform domains, and wildcards", () => {
  for (const [input, expected] of [
    ["hanoi-knit.verified.test", "hanoi-knit.verified.test"],
    ["shop.brand.vn", "shop.brand.vn"],
    ["www.brand-vn.com", "www.brand-vn.com"],
    ["  SHOP.BRAND.VN. ", "shop.brand.vn"],
  ]) {
    const res = validateCustomHostname(input, "nexusmart.localhost");
    assert.equal(res.ok, true, `expected valid custom hostname for ${input}`);
    if (res.ok) assert.equal(res.hostname, expected);
  }

  const rejected = [
    ["", "empty"],
    ["127.0.0.1", "ip_literal"],
    ["100.93.43.5", "ip_literal"],
    ["999.999.999.999", "ip_literal"],
    ["127.1", "ip_literal"],
    ["[::1]", "port_or_ipv6"],
    ["::1", "port_or_ipv6"],
    ["shop.brand.vn:3300", "port_or_ipv6"],
    ["localhost", "forbidden_host"],
    ["foo.localhost", "forbidden_host"],
    ["shop.local", "forbidden_host"],
    ["svc.internal", "forbidden_host"],
    ["nexusmart.localhost", "forbidden_host"],
    ["bach-dang.nexusmart.localhost", "forbidden_host"],
    ["*.brand.vn", "wildcard"],
    ["https://shop.brand.vn", "invalid_chars"],
    ["tênmiền.vn", "non_ascii"],
    ["singlelabel", "no_dot"],
    ["-lead.com", "invalid_label"],
    ["trail-.com", "invalid_label"],
    ["bad_host.com", "invalid_label"],
    ["example.com..", "invalid_label"],
  ];
  for (const [input, reason] of rejected) {
    const res = validateCustomHostname(input, "nexusmart.localhost");
    assert.equal(res.ok, false, `expected invalid custom hostname for ${input}`);
    if (!res.ok) assert.equal(res.reason, reason, `unexpected reason for ${input}`);
  }

  // Production root domain and any subdomain under it are rejected as platform_domain.
  for (const plat of ["nexusmart.vn", "bach-dang.nexusmart.vn", "a.b.nexusmart.vn"]) {
    const res = validateCustomHostname(plat, "nexusmart.vn");
    assert.equal(res.ok, false, `expected platform_domain rejected for ${plat}`);
    if (!res.ok) assert.equal(res.reason, "platform_domain");
  }
});

test("resolveCanonicalHostRedirect enforces 308 GET-only subdomain->custom rules in dev and prod", () => {
  const devSubClass = classifyHost("hanoi-knit.nexusmart.localhost:3300", "nexusmart.localhost");
  const devNoPortSubClass = classifyHost("hanoi-knit.nexusmart.localhost", "nexusmart.localhost");
  const prodSubClass = classifyHost("hanoi-knit.nexusmart.vn", "nexusmart.vn");
  const customClass = classifyHost("hanoi-knit.verified.test:3300", "nexusmart.localhost");
  const rootClass = classifyHost("nexusmart.localhost:3300", "nexusmart.localhost");
  const unknownClass = classifyHost("bad_host.com", "nexusmart.localhost");

  // Dev with port: keeps incoming scheme + port + pathname + query string.
  assert.equal(
    resolveCanonicalHostRedirect({
      hostClass: devSubClass,
      primaryHost: "hanoi-knit.verified.test",
      rootDomain: "nexusmart.localhost",
      method: "GET",
      pathname: "/products/ao-len-merino",
      search: "?color=den&size=m",
      proto: "http",
    }),
    "http://hanoi-knit.verified.test:3300/products/ao-len-merino?color=den&size=m"
  );

  // Dev with https + port: keeps https + port.
  assert.equal(
    resolveCanonicalHostRedirect({
      hostClass: devSubClass,
      primaryHost: "hanoi-knit.verified.test",
      rootDomain: "nexusmart.localhost",
      method: "get",
      pathname: "/",
      proto: "https",
    }),
    "https://hanoi-knit.verified.test:3300/"
  );

  // Dev `.localhost` without port: keeps http without port.
  assert.equal(
    resolveCanonicalHostRedirect({
      hostClass: devNoPortSubClass,
      primaryHost: "hanoi-knit.verified.test",
      rootDomain: "nexusmart.localhost",
      method: "GET",
      pathname: "/about",
      proto: "http",
    }),
    "http://hanoi-knit.verified.test/about"
  );

  // Production domain without dev port: always forces https:// even if incoming proto is http.
  assert.equal(
    resolveCanonicalHostRedirect({
      hostClass: prodSubClass,
      primaryHost: "shop.brand.vn",
      rootDomain: "nexusmart.vn",
      method: "GET",
      pathname: "/products",
      search: "?page=2&sort=newest",
      proto: "http",
    }),
    "https://shop.brand.vn/products?page=2&sort=newest"
  );

  // Non-GET methods NEVER redirect.
  for (const method of ["POST", "PUT", "DELETE", "PATCH", "HEAD", "OPTIONS"]) {
    assert.equal(
      resolveCanonicalHostRedirect({
        hostClass: devSubClass,
        primaryHost: "hanoi-knit.verified.test",
        rootDomain: "nexusmart.localhost",
        method,
        pathname: "/products",
        proto: "http",
      }),
      null,
      `expected no 308 for method=${method}`
    );
  }

  // API paths, metadata paths, and blocked paths NEVER redirect.
  for (const pathname of [
    "/api/cart",
    "/api/cart/items",
    "/api/auth/me",
    "/api/checkout",
    "/api/seller/site",
    "/robots.txt",
    "/sitemap.xml",
    "/seller",
    "/admin",
    "/s/hanoi-knit.nexusmart.localhost",
  ]) {
    assert.equal(
      resolveCanonicalHostRedirect({
        hostClass: devSubClass,
        primaryHost: "hanoi-knit.verified.test",
        rootDomain: "nexusmart.localhost",
        method: "GET",
        pathname,
        proto: "http",
      }),
      null,
      `expected no 308 for pathname=${pathname}`
    );
  }

  // Already on custom host, root host, or unknown host -> NEVER redirect.
  for (const hostClass of [customClass, rootClass, unknownClass]) {
    assert.equal(
      resolveCanonicalHostRedirect({
        hostClass,
        primaryHost: "hanoi-knit.verified.test",
        rootDomain: "nexusmart.localhost",
        method: "GET",
        pathname: "/",
        proto: "http",
      }),
      null,
      `expected no 308 for hostClass.kind=${hostClass.kind}`
    );
  }

  // Subdomain primaryHost or invalid/localhost/IP primaryHost -> NEVER redirect.
  for (const badPrimary of [
    null,
    undefined,
    "",
    "hanoi-knit.nexusmart.localhost",
    "other-shop.nexusmart.localhost",
    "nexusmart.localhost",
    "localhost",
    "127.0.0.1",
    "foo.local",
    "*.brand.vn",
    "bad_host.com",
  ]) {
    assert.equal(
      resolveCanonicalHostRedirect({
        hostClass: devSubClass,
        primaryHost: badPrimary,
        rootDomain: "nexusmart.localhost",
        method: "GET",
        pathname: "/",
        proto: "http",
      }),
      null,
      `expected no 308 for primaryHost=${String(badPrimary)}`
    );
  }
});

test("site vs root API routing, blocked paths, protected pages, and direct /s internal paths are strictly enforced", () => {
  // Direct /s/... is ALWAYS blocked on every host.
  for (const p of ["/s", "/s/", "/s/bach-dang.nexusmart.localhost", "/s/foo/products"]) {
    assert.equal(isDirectInternalSitePath(p), true, `expected direct /s blocked: ${p}`);
    assert.equal(isBlockedSitePath(p), true, `expected site blocked: ${p}`);
  }
  assert.equal(isDirectInternalSitePath("/products"), false);

  // Blocked on site hosts: seller/admin pages & APIs, internal /s, site-templates, batch labels,
  // and broad user/notification endpoints that are not explicitly allowlisted.
  for (const blocked of [
    "/api",
    "/api/seller",
    "/api/seller/site",
    "/api/seller/site/pages",
    "/api/seller/customers",
    "/api/seller/collections",
    "/api/seller/orders",
    "/api/seller/orders/ord-1/returns",
    "/api/seller/returns/ret-1/approve",
    "/api/seller/notifications",
    "/api/seller/shop",
    "/api/admin",
    "/api/admin/sites",
    "/api/admin/users",
    "/api/admin/users/u-1/role",
    "/api/admin/orders",
    "/api/admin/complaints",
    "/api/admin/audit-logs",
    "/api/site-templates",
    "/api/site-templates/tpl-1",
    "/api/shipping/labels/batch",
    "/api/shipping/labels/ghn",
    "/api/webhooks/shipping/ghn",
    "/api/webhooks/vietqr",
    "/api/users",
    "/api/users/u-1",
    "/api/users/me",
    "/api/v1/sites",
    "/seller",
    "/seller/site",
    "/admin",
    "/admin/sites",
  ]) {
    assert.equal(isBlockedSitePath(blocked), true, `expected blocked on site host: ${blocked}`);
    assert.equal(isSiteApiPath(blocked), false, `expected not a site API: ${blocked}`);
  }

  // Allowed buyer + auth BFF APIs on PUBLISHED site hosts.
  for (const apiPath of [
    "/api/auth/login",
    "/api/auth/register",
    "/api/auth/me",
    "/api/auth/refresh",
    "/api/auth/logout",
    "/api/auth/addresses",
    "/api/auth/forgot-password",
    "/api/auth/reset-password",
    "/api/assistant/chat",
    "/api/assistant/feedback",
    "/api/assistant/handoff",
    "/api/cart",
    "/api/cart/items",
    "/api/cart/items/sku-1",
    "/api/chat/conversations",
    "/api/chat/conversations/c-1/messages",
    "/api/chat/ws-ticket",
    "/api/checkout",
    "/api/checkout/shipping-quote",
    "/api/checkout/locations",
    "/api/collections",
    "/api/collections/gom-tuyen-chon",
    "/api/notifications",
    "/api/notifications/read",
    "/api/notifications/preferences",
    "/api/orders",
    "/api/orders/lookup",
    "/api/orders/ord-1",
    "/api/orders/ord-1/address",
    "/api/orders/ord-1/cancel",
    "/api/orders/ord-1/redelivery",
    "/api/orders/ord-1/refunds",
    "/api/orders/ord-1/return",
    "/api/orders/ord-1/reviews",
    "/api/payment-methods",
    "/api/payments/pay-1",
    "/api/payments/pay-1/events",
    "/api/payments/pay-1/retry",
    "/api/products/prod-1/review-summary",
    "/api/products/prod-1/reviews",
    "/api/refunds/rf-1/bank-account",
    "/api/returns/ret-1/escalate",
    "/api/returns/ret-1/evidence",
    "/api/search",
    "/api/search/suggest",
    "/api/shipping/addresses/map-legacy",
    "/api/shipping/labels/TRK123",
    "/api/shipping/shipments/ord-1",
    "/api/shop-discounts/active",
    "/api/site-pages",
    "/api/site-pages/huong-dan-bao-quan",
    "/api/users/me/email/otp",
    "/api/users/me/email/verify",
    "/api/users/me/phone/otp",
    "/api/users/me/phone/verify",
    "/api/users/me/sessions",
    "/api/users/me/sessions/revoke-others",
    "/api/users/me/sessions/sess-1",
    "/api/vouchers",
    "/api/vouchers/preview",
    "/api/vouchers/validate",
    "/api/vouchers/v-1/save",
  ]) {
    assert.equal(isBlockedSitePath(apiPath), false, `expected allowed on site host: ${apiPath}`);
    assert.equal(isSiteApiPath(apiPath), true, `expected site API path: ${apiPath}`);
  }

  // Buyer commerce APIs are 404 on the root host, while auth/seller/admin remain available there.
  for (const buyerApi of [
    "/api/assistant/chat",
    "/api/assistant/feedback",
    "/api/assistant/handoff",
    "/api/cart",
    "/api/cart/items",
    "/api/chat/conversations",
    "/api/chat/ws-ticket",
    "/api/checkout",
    "/api/checkout/addresses",
    "/api/collections",
    "/api/collections/gom-tuyen-chon",
    "/api/notifications",
    "/api/notifications/read",
    "/api/orders",
    "/api/orders/lookup",
    "/api/orders/ord-1",
    "/api/orders/ord-1/return",
    "/api/payments/pay-1",
    "/api/payments/pay-1/events",
    "/api/products/prod-1/review-summary",
    "/api/products/prod-1/reviews",
    "/api/refunds/rf-1/bank-account",
    "/api/returns/ret-1/escalate",
    "/api/search",
    "/api/search/suggest",
    "/api/shop-discounts/active",
    "/api/site-pages",
    "/api/site-pages/huong-dan-bao-quan",
    "/api/vouchers",
    "/api/vouchers/validate",
  ]) {
    assert.equal(isBuyerApiPath(buyerApi), true, `expected buyer API blocked on root: ${buyerApi}`);
  }
  for (const rootApi of [
    "/api/auth/login",
    "/api/auth/me",
    "/api/auth/forgot-password",
    "/api/auth/reset-password",
    "/api/notifications/preferences",
    "/api/shipping/labels/TRK123",
    "/api/users/me/phone/otp",
    "/api/seller/site",
    "/api/seller/site/pages",
    "/api/seller/customers",
    "/api/seller/collections",
    "/api/seller/chat/conversations",
    "/api/seller/assistant/report",
    "/api/seller/returns/ret-1/approve",
    "/api/admin/sites",
    "/api/admin/complaints",
    "/api/admin/categories",
  ]) {
    assert.equal(isBuyerApiPath(rootApi), false, `expected root API allowed: ${rootApi}`);
  }

  // Site pages allowed (rewritten to /s/[host]/...)
  for (const allowed of [
    "/",
    "/products",
    "/products/ao-thun-cotton-compact-trang",
    "/collections/gom-tuyen-chon",
    "/pages/huong-dan-bao-quan",
    "/cart",
    "/checkout",
    "/checkout/pending/pay-1",
    "/orders",
    "/account",
    "/policies",
    "/about",
    "/robots.txt",
    "/sitemap.xml",
  ]) {
    assert.equal(isBlockedSitePath(allowed), false, `expected allowed on site host: ${allowed}`);
  }

  // Protected pages differ by host kind.
  for (const p of [
    "/account",
    "/account/dia-chi",
    "/orders",
    "/orders/o1",
    "/checkout/pending/p1",
  ]) {
    assert.equal(isProtectedPagePath(p, "site"), true, `expected protected on site: ${p}`);
    assert.equal(
      isProtectedPagePath(p, "root"),
      false,
      `expected NOT protected-redirected on root: ${p}`
    );
  }
  assert.equal(isProtectedPagePath("/checkout", "site"), false);
  for (const p of ["/seller", "/seller/site", "/admin", "/admin/sites"]) {
    assert.equal(isProtectedPagePath(p, "root"), true, `expected protected on root: ${p}`);
    assert.equal(isProtectedPagePath(p, "site"), false);
  }
});

test("deriveMarketplaceOrigin and deriveSiteOrigin preserve proto/port cleanly for subdomain and custom hosts", () => {
  assert.equal(
    deriveMarketplaceOrigin({
      rawHost: "bach-dang.nexusmart.localhost:3300",
      proto: "http",
      rootDomain: "nexusmart.localhost",
    }),
    "http://nexusmart.localhost:3300"
  );
  assert.equal(
    deriveMarketplaceOrigin({
      rawHost: "hanoi-knit.verified.test:3300",
      proto: "http",
      rootDomain: "nexusmart.localhost",
    }),
    "http://nexusmart.localhost:3300"
  );
  assert.equal(
    deriveMarketplaceOrigin({
      rawHost: "shop.brand.vn",
      proto: "https",
      rootDomain: "nexusmart.vn",
    }),
    "https://nexusmart.vn"
  );
  assert.equal(
    deriveMarketplaceOrigin({
      rawHost: "bach-dang.nexusmart.vn",
      proto: "https",
      rootDomain: "nexusmart.vn",
      appOrigin: "https://nexusmart.vn/",
    }),
    "https://nexusmart.vn"
  );
  assert.equal(
    deriveSiteOrigin({
      siteHost: "bach-dang.nexusmart.localhost",
      rawHost: "nexusmart.localhost:3300",
      proto: "http",
    }),
    "http://bach-dang.nexusmart.localhost:3300"
  );
  assert.equal(
    deriveSiteOrigin({
      siteHost: "hanoi-knit.verified.test",
      rawHost: "nexusmart.localhost:3300",
      proto: "http",
    }),
    "http://hanoi-knit.verified.test:3300"
  );
});

test("createSiteHostCache handles positive TTL, negative TTL, error non-caching, inflight dedupe, and eviction", async () => {
  let clock = 1000;
  const cache = createSiteHostCache({
    positiveTtlMs: 3000,
    negativeTtlMs: 1500,
    maxEntries: 2,
    now: () => clock,
  });

  let calls = 0;
  const hitRes = await cache.resolve("bach-dang.nexusmart.localhost", async () => {
    calls++;
    return {
      status: "found",
      siteId: "site-1",
      shopId: "shop-1",
      primaryHost: "bach-dang.nexusmart.localhost",
    };
  });
  assert.equal(hitRes.status, "found");
  assert.equal(calls, 1);

  // Within positive TTL -> served from cache
  clock += 2000;
  const cachedHit = await cache.resolve("bach-dang.nexusmart.localhost", async () => {
    calls++;
    return { status: "not_found" };
  });
  assert.equal(cachedHit.status, "found");
  assert.equal(calls, 1);

  // Past positive TTL -> re-fetched
  clock += 1500;
  const missRes = await cache.resolve("bach-dang.nexusmart.localhost", async () => {
    calls++;
    return { status: "not_found" };
  });
  assert.equal(missRes.status, "not_found");
  assert.equal(calls, 2);

  // Within negative TTL -> negative-cached without hitting backend
  clock += 1000;
  const cachedMiss = await cache.resolve("bach-dang.nexusmart.localhost", async () => {
    calls++;
    return {
      status: "found",
      siteId: "site-1",
      shopId: "shop-1",
      primaryHost: "bach-dang.nexusmart.localhost",
    };
  });
  assert.equal(cachedMiss.status, "not_found");
  assert.equal(calls, 2);

  // Past negative TTL -> re-fetched
  clock += 600;
  const recovered = await cache.resolve("bach-dang.nexusmart.localhost", async () => {
    calls++;
    return {
      status: "found",
      siteId: "site-1",
      shopId: "shop-1",
      primaryHost: "bach-dang.nexusmart.localhost",
    };
  });
  assert.equal(recovered.status, "found");
  assert.equal(calls, 3);

  // Transient error is NOT cached
  let errCalls = 0;
  const errRes = await cache.resolve("flaky.nexusmart.localhost", async () => {
    errCalls++;
    return { status: "error" };
  });
  assert.equal(errRes.status, "error");
  assert.equal(cache.get("flaky.nexusmart.localhost"), null);
  assert.equal(errCalls, 1);

  // Bounded maxEntries=2 evicts oldest negative entry first, preserving the live positive entry
  cache.setNotFound("host-a.nexusmart.localhost");
  cache.setNotFound("host-b.nexusmart.localhost");
  assert.equal(cache.size(), 2);
  cache.setNotFound("host-c.nexusmart.localhost");
  assert.equal(cache.size(), 2);
  assert.equal(cache.get("host-a.nexusmart.localhost"), null);
  assert.notEqual(cache.get("host-c.nexusmart.localhost"), null);
  assert.equal(cache.get("bach-dang.nexusmart.localhost")?.status, "found");
});

test("createSiteHostCache bounds negative entries at maxNegativeEntries and protects positive hits from unknown custom-host floods", async () => {
  let clock = 10_000;
  const cache = createSiteHostCache({
    positiveTtlMs: 30_000,
    negativeTtlMs: 10_000,
    maxEntries: 6,
    maxNegativeEntries: 3,
    now: () => clock,
  });

  // Seed 3 live sites (subdomain + custom domains)
  const liveHosts = ["bach-dang.nexusmart.localhost", "hanoi-knit.verified.test", "shop.brand.vn"];
  for (let i = 0; i < liveHosts.length; i++) {
    cache.setFound(liveHosts[i], {
      siteId: `site-${i + 1}`,
      shopId: `shop-${i + 1}`,
      primaryHost: liveHosts[i],
    });
  }
  assert.equal(cache.size(), 3);

  // Flood 30 random unknown custom domains
  for (let i = 0; i < 30; i++) {
    const res = await cache.resolve(`unknown-${i}.example.com`, async () => ({
      status: "not_found",
    }));
    assert.equal(res.status, "not_found");
  }

  // Total size is capped at 3 positive + 3 negative = 6; live positive sites are NEVER evicted.
  assert.equal(cache.size(), 6);
  for (const h of liveHosts) {
    assert.equal(cache.get(h)?.status, "found", `expected live positive hit preserved for ${h}`);
  }
  assert.equal(cache.get("unknown-0.example.com"), null);
  assert.equal(cache.get("unknown-26.example.com"), null);
  assert.equal(cache.get("unknown-27.example.com")?.status, "not_found");
  assert.equal(cache.get("unknown-28.example.com")?.status, "not_found");
  assert.equal(cache.get("unknown-29.example.com")?.status, "not_found");

  // Even when live positive count + maxNegativeEntries > maxEntries, negative floods still evict
  // oldest negative entries first instead of touching live positive entries.
  const tightCache = createSiteHostCache({
    positiveTtlMs: 30_000,
    negativeTtlMs: 10_000,
    maxEntries: 5,
    maxNegativeEntries: 4,
    now: () => clock,
  });
  for (let i = 0; i < 4; i++) {
    tightCache.setFound(`live-${i}.verified.test`, {
      siteId: `s-${i}`,
      shopId: `sh-${i}`,
      primaryHost: `live-${i}.verified.test`,
    });
  }
  for (let i = 0; i < 20; i++) {
    tightCache.setNotFound(`flood-${i}.example.com`);
  }
  assert.equal(tightCache.size(), 5);
  for (let i = 0; i < 4; i++) {
    assert.equal(tightCache.get(`live-${i}.verified.test`)?.status, "found");
  }
  assert.equal(tightCache.get("flood-19.example.com")?.status, "not_found");
  assert.equal(tightCache.get("flood-18.example.com"), null);
});

test("createSiteHostCache stale-if-error serves recent found within 60s without extending positive TTL, clears stale on not_found, and returns error after 60s", async () => {
  let clock = 10_000;
  const cache = createSiteHostCache({
    positiveTtlMs: 3000,
    negativeTtlMs: 1500,
    now: () => clock,
  });

  const host = "bach-dang.nexusmart.localhost";
  let calls = 0;

  // 1. Seed found entry at t = 10_000 (positive TTL until 13_000, stale window until 70_000)
  const first = await cache.resolve(host, async () => {
    calls++;
    return {
      status: "found",
      siteId: "site-bd",
      shopId: "shop-bd",
      primaryHost: host,
    };
  });
  assert.equal(first.status, "found");
  assert.equal(calls, 1);

  // 2. Past positive TTL (t = 13_500), fetcher returns error -> serves stale found,
  //    does NOT extend positive TTL (cache.get remains null so next resolve re-fetches).
  clock = 13_500;
  const staleRes = await cache.resolve(host, async () => {
    calls++;
    return { status: "error" };
  });
  assert.deepEqual(staleRes, {
    status: "found",
    siteId: "site-bd",
    shopId: "shop-bd",
    primaryHost: host,
  });
  assert.equal(calls, 2);
  assert.equal(cache.get(host), null, "stale-if-error must not extend positive TTL");

  // 3. Subsequent call still hits fetcher (no extended positive TTL); thrown error also uses stale.
  clock = 13_600;
  const staleAfterThrow = await cache.resolve(host, async () => {
    calls++;
    throw new Error("gateway timeout");
  });
  assert.equal(staleAfterThrow.status, "found");
  assert.equal(calls, 3);
  assert.equal(cache.get(host), null);

  // 4. Past 60s stale window (t = 70_000) -> error is returned directly.
  clock = 70_000;
  const expiredErr = await cache.resolve(host, async () => {
    calls++;
    return { status: "error" };
  });
  assert.deepEqual(expiredErr, { status: "error" });
  assert.equal(calls, 4);

  // 5. not_found MUST delete stale immediately so a suspended site never resurrects on subsequent error.
  const suspendedHost = "suspended.nexusmart.localhost";
  clock = 100_000;
  const liveAgain = await cache.resolve(suspendedHost, async () => ({
    status: "found",
    siteId: "site-sus",
    shopId: "shop-sus",
    primaryHost: suspendedHost,
  }));
  assert.equal(liveAgain.status, "found");

  // Past positive TTL -> backend confirms not_found (site suspended).
  clock = 104_000;
  const miss = await cache.resolve(suspendedHost, async () => ({ status: "not_found" }));
  assert.deepEqual(miss, { status: "not_found" });

  // Past negative TTL (106_000, still well within 60s of t=100_000) -> backend errors -> MUST return error, NOT stale found!
  clock = 106_000;
  const afterSuspendErr = await cache.resolve(suspendedHost, async () => ({ status: "error" }));
  assert.deepEqual(afterSuspendErr, { status: "error" });

  // 6. Explicit cache.delete(host) also clears stale.
  const deletedHost = "deleted.nexusmart.localhost";
  clock = 200_000;
  cache.setFound(deletedHost, {
    siteId: "site-del",
    shopId: "shop-del",
    primaryHost: deletedHost,
  });
  cache.delete(deletedHost);
  clock = 204_000;
  const afterDeleteErr = await cache.resolve(deletedHost, async () => ({ status: "error" }));
  assert.deepEqual(afterDeleteErr, { status: "error" });
});

test("WCAG contrast, safe URL sanitization, and CSS theme vars enforce security and readability", () => {
  assert.equal(contrastRatio("#FFFFFF", "#000000"), 21);

  // All curated presets pass WCAG >= 4.5
  for (const preset of SITE_THEME_PRESETS) {
    const check = checkThemeContrast(preset.colors, 4.5);
    assert.equal(check.ok, true, `preset ${preset.id} must pass WCAG >= 4.5`);
  }

  // Low contrast palette rejected
  const badContrast = checkThemeContrast(
    {
      bg_color: "#FFFFFF",
      surface_color: "#FAFAFA",
      text_color: "#CCCCCC",
      accent_color: "#DDDDDD",
      accent_text_color: "#FFFFFF",
    },
    4.5
  );
  assert.equal(badContrast.ok, false);

  // Safe URLs accepted
  assert.equal(sanitizeSafeUrl("/banners/vietnam-workshop.jpg"), "/banners/vietnam-workshop.jpg");
  assert.equal(sanitizeSafeUrl("/p/ok?a=1#b"), "/p/ok?a=1#b");
  assert.equal(sanitizeSafeHref("/products?cat=ao-thun"), "/products?cat=ao-thun");
  assert.equal(
    sanitizeSafeUrl("https://cdn.nexusmart.vn/shops/logo.png"),
    "https://cdn.nexusmart.vn/shops/logo.png"
  );

  // Dangerous URLs rejected
  for (const evil of [
    "javascript:alert(1)",
    "JavaScript:alert(document.cookie)",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox(1)",
    "http://insecure.example.com/img.jpg",
    "//evil.example.com/steal.js",
    "//evil.com",
    "/.//evil.com",
    "/a/..//evil.com",
    "/%2e//evil.com",
    "/a/.",
    "/a/..",
    "/\\evil.com",
    "/\t/evil.com",
    "/bad\\path",
    "/bad\npath",
    `https://example.com/${"a".repeat(500)}`,
  ]) {
    assert.equal(sanitizeSafeUrl(evil), "", `expected dangerous URL rejected: ${evil}`);
  }

  // Theme vars apply safely and keep accessible muted contrast on both light and dark palettes
  const darkVars = buildSiteThemeVars({
    bg_color: "#14181C",
    surface_color: "#1E242B",
    text_color: "#F4F6F8",
    accent_color: "#D97706",
    accent_text_color: "#111418",
    font_family: "be-vietnam-pro",
    brand_name: "Kho Basic Sài Gòn",
  });
  assert.equal(darkVars["--site-bg"], "#14181C");
  assert.equal(darkVars["--site-font"], SITE_UI_FONT_STACKS["be-vietnam-pro"]);
  assert.ok(contrastRatio(darkVars["--site-muted"], darkVars["--site-bg"]) >= 4.5);
  assert.ok(contrastRatio(darkVars["--site-muted"], darkVars["--site-surface"]) >= 4.5);

  // resolveSiteFontStack maps each allowed font to its real next/font variable stack,
  // and falls back safely to the default site font for invalid or unknown inputs.
  const defaultStack = SITE_UI_FONT_STACKS[DEFAULT_SITE_THEME.font_family];
  assert.equal(defaultStack.includes("--font-archivo"), false);
  for (const fontEnum of ALLOWED_SITE_FONTS) {
    assert.equal(
      resolveSiteFontStack(fontEnum),
      SITE_UI_FONT_STACKS[fontEnum],
      `expected real font stack for enum ${fontEnum}`
    );
    assert.equal(
      SITE_UI_FONT_STACKS[fontEnum].includes("--font-archivo"),
      false,
      `site font stack ${fontEnum} must not reference removed --font-archivo`
    );
    assert.ok(
      typeof SITE_FONT_LABELS[fontEnum] === "string" && SITE_FONT_LABELS[fontEnum].length > 0,
      `expected non-empty label for enum ${fontEnum}`
    );
  }
  for (const weird of [undefined, "", "Comic Sans MS", "Times New Roman", "work_sans", "12345"]) {
    assert.equal(
      resolveSiteFontStack(weird),
      defaultStack,
      `expected default font stack fallback for input ${String(weird)}`
    );
  }

  // Malformed hex falls back safely
  const fallbackVars = buildSiteThemeVars({
    bg_color: "red; background: url(javascript:alert(1))",
    surface_color: "#FFFFFF",
    text_color: "#1F3038",
    accent_color: "#0D7480",
    accent_text_color: "#FFFFFF",
    font_family: "work-sans",
    brand_name: "Shop",
  });
  assert.equal(fallbackVars["--site-bg"], "#F7F9FA");

  // parseSiteConfig caps sections and keeps text literal
  const manySections = Array.from({ length: 25 }, (_, i) => ({
    id: `t-${i}`,
    type: "text",
    visible: true,
    props: { title: `Tiêu đề ${i}`, body: "<script>alert(1)</script>" },
  }));
  const parsed = parseSiteConfig(
    JSON.stringify({
      theme: createDefaultSiteConfig("Shop A").theme,
      sections: manySections,
    })
  );
  assert.ok(parsed);
  assert.equal(parsed.sections.length, MAX_SITE_SECTIONS);
  assert.equal(parsed.sections[0].type, "text");
  if (parsed.sections[0].type === "text") {
    assert.equal(parsed.sections[0].props.body, "<script>alert(1)</script>");
  }

  // parseSiteConfig preserves optional Wave 2 navigation & seo fields when present
  const parsedWithNavSeo = parseSiteConfig({
    theme: createDefaultSiteConfig("Shop B").theme,
    sections: [],
    navigation: {
      header: [{ id: "nav-1", label: "Bộ sưu tập", kind: "collection", target: "gom-tuyen-chon" }],
      footer_columns: [
        {
          title: "Hỗ trợ",
          links: [{ id: "ft-1", label: "Bảo quản", kind: "page", target: "huong-dan-bao-quan" }],
        },
      ],
    },
    seo: {
      meta_title: "Gốm Bát Tràng",
      meta_description: "Sản phẩm thủ công chính hãng",
      og_image_url: "/banners/vietnam-workshop.jpg",
    },
  });
  assert.ok(parsedWithNavSeo);
  assert.equal(parsedWithNavSeo.navigation?.header.length, 1);
  assert.equal(parsedWithNavSeo.navigation?.footer_columns.length, 1);
  assert.equal(parsedWithNavSeo.seo?.meta_title, "Gốm Bát Tràng");
  assert.equal(parsedWithNavSeo.seo?.og_image_url, "/banners/vietnam-workshop.jpg");
});

test("SEO helpers enforce noindex for empty/hidden sites and site-own canonical on site PDP", () => {
  const richConfig = createDefaultSiteConfig("Xưởng Dệt Bạch Đằng");
  assert.equal(hasSubstantiveSiteContent(richConfig), true);
  assert.deepEqual(buildSiteRobotsMeta(richConfig), { index: true, follow: true });

  const emptyConfig = { ...richConfig, sections: [] };
  assert.equal(hasSubstantiveSiteContent(emptyConfig), false);
  assert.deepEqual(buildSiteRobotsMeta(emptyConfig), { index: false, follow: true });

  const hiddenConfig = {
    ...richConfig,
    sections: richConfig.sections.map((s) => ({ ...s, visible: false })),
  };
  assert.equal(hasSubstantiveSiteContent(hiddenConfig), false);
  assert.deepEqual(buildSiteRobotsMeta(hiddenConfig), { index: false, follow: true });

  const homeMeta = buildSiteMetadata({
    config: richConfig,
    siteOrigin: "http://bach-dang.nexusmart.localhost:3300",
    pathname: "/",
  });
  assert.equal(homeMeta.title, "Xưởng Dệt Bạch Đằng");
  assert.deepEqual(homeMeta.robots, { index: true, follow: true });
  assert.equal(homeMeta.openGraph?.siteName, "Xưởng Dệt Bạch Đằng");
  assert.equal(homeMeta.alternates?.canonical, "http://bach-dang.nexusmart.localhost:3300/");

  // Custom primary_host emits `<link rel="canonical">` automatically on every public site page.
  const customHomeMeta = buildSiteMetadata({
    config: richConfig,
    siteOrigin: "https://hanoi-knit.verified.test/",
    pathname: "/",
  });
  assert.equal(customHomeMeta.alternates?.canonical, "https://hanoi-knit.verified.test/");
  assert.equal(customHomeMeta.openGraph?.url, "https://hanoi-knit.verified.test/");

  const customCatalogMeta = buildSiteMetadata({
    config: richConfig,
    pageTitle: "Sản phẩm",
    siteOrigin: "https://hanoi-knit.verified.test",
    pathname: "/products",
  });
  assert.equal(
    customCatalogMeta.alternates?.canonical,
    "https://hanoi-knit.verified.test/products"
  );

  // Explicit canonicalUrl overrides the default derived from siteOrigin + pathname.
  const overrideMeta = buildSiteMetadata({
    config: richConfig,
    siteOrigin: "https://hanoi-knit.verified.test",
    pathname: "/products",
    canonicalUrl: "https://hanoi-knit.verified.test/products?cat=ao-len",
  });
  assert.equal(
    overrideMeta.alternates?.canonical,
    "https://hanoi-knit.verified.test/products?cat=ao-len"
  );

  // Site PDP canonical MUST point to the site's OWN URL (custom primary_host when active), never root.
  const pdpMeta = buildSiteProductMetadata({
    config: richConfig,
    productName: "Áo thun Cotton Compact",
    productSlug: "ao-thun-cotton-compact-trang",
    siteOrigin: "https://hanoi-knit.verified.test/",
  });
  assert.equal(
    pdpMeta.alternates?.canonical,
    "https://hanoi-knit.verified.test/products/ao-thun-cotton-compact-trang"
  );
  assert.equal(pdpMeta.title, "Áo thun Cotton Compact · Xưởng Dệt Bạch Đằng");
  assert.deepEqual(pdpMeta.robots, { index: true, follow: true });

  // Empty-section site PDP still emits noindex while keeping site-own canonical.
  const emptyPdpMeta = buildSiteProductMetadata({
    config: emptyConfig,
    productName: "Áo thun Cotton Compact",
    productSlug: "ao-thun-cotton-compact-trang",
    siteOrigin: "http://bach-dang.nexusmart.localhost:3300",
  });
  assert.deepEqual(emptyPdpMeta.robots, { index: false, follow: true });
  assert.equal(
    emptyPdpMeta.alternates?.canonical,
    "http://bach-dang.nexusmart.localhost:3300/products/ao-thun-cotton-compact-trang"
  );

  // Pages for visitors only stay out of search results, their sub-pages included.
  const robotsOf = (pathname) =>
    buildSiteMetadata({ config: richConfig, pageTitle: "Trang", pathname }).robots.index;
  for (const pathname of ["/search", "/login", "/cart", "/orders/abc", "/checkout/pending/abc"]) {
    assert.equal(robotsOf(pathname), false, pathname);
  }
  for (const pathname of ["/", "/products", "/products/search", "/pages/orders", "/vouchers"]) {
    assert.equal(robotsOf(pathname), true, pathname);
  }

  // A title the seller wrote is shown exactly as in the editor preview.
  const seoConfig = { ...richConfig, seo: { meta_title: "Áo thun may tại xưởng Hải Phòng" } };
  assert.deepEqual(buildSiteMetadata({ config: seoConfig, pathname: "/" }).title, {
    absolute: "Áo thun may tại xưởng Hải Phòng",
  });
  assert.equal(
    buildSiteMetadata({ config: seoConfig, pageTitle: "Sản phẩm", pathname: "/products" }).title,
    "Sản phẩm · Xưởng Dệt Bạch Đằng"
  );

  // Long product text is cut for search results; the share image is the product's own, then the
  // site's share image, then the first picture on the home page.
  const siteOrigin = "https://hanoi-knit.verified.test";
  const longPdp = buildSiteProductMetadata({
    config: richConfig,
    productName: "Áo thun",
    productSlug: "ao-thun",
    productDescription: "Vải cotton chải kỹ, mặc mát. ".repeat(20),
    productImage: "/media/ao-thun.webp",
    siteOrigin,
  });
  assert.ok(longPdp.description.length <= 160 && longPdp.description.endsWith("…"));
  assert.deepEqual(longPdp.twitter.images, [`${siteOrigin}/media/ao-thun.webp`]);
  const heroImage = richConfig.sections.find((sec) => sec.type === "hero").props.image_url;
  assert.deepEqual(buildSiteMetadata({ config: richConfig, siteOrigin }).twitter.images, [
    `${siteOrigin}${heroImage}`,
  ]);

  // A content page without its own description uses its own words, not the home page's.
  assert.equal(
    collectText([
      { type: "heading", props: { level: "h2", text: "Bảng size" } },
      { type: "list", props: { items: ["S: 50kg", "M: 60kg"] } },
      { type: "faq", props: { items: [{ question: "Đổi size?", answer: "Trong 7 ngày." }] } },
      { type: "image", props: { image_url: "/a.webp", alt: "Ảnh" } },
    ]),
    "Bảng size\nS: 50kg\nM: 60kg\nĐổi size?\nTrong 7 ngày."
  );
  assert.equal(
    buildSitePageMetadata({
      config: seoConfig,
      page: {
        title: "Bảng size",
        blocks: [{ type: "paragraph", props: { text: "S dưới 50kg." } }],
      },
      pathname: "/pages/bang-size",
    }).description,
    "S dưới 50kg."
  );

  // A home page made only of newer section types is real content.
  const lookbook = { id: "l1", type: "lookbook", visible: true, props: { title: "Bộ ảnh" } };
  assert.equal(hasSubstantiveSiteContent({ ...richConfig, sections: [lookbook] }), true);

  // Storefront 404 metadata always emits an absolute `<Trang> · <Tên cửa hàng> · NexusMart` title
  // with noindex/nofollow, and falls back to `<Trang> · NexusMart` when brandName is absent.
  assert.deepEqual(
    buildSiteNotFoundMetadata({
      heading: "Không tìm thấy sản phẩm",
      brandName: "Xưởng Dệt Bạch Đằng",
    }),
    {
      title: { absolute: "Không tìm thấy sản phẩm · Xưởng Dệt Bạch Đằng · NexusMart" },
      robots: { index: false, follow: false },
    }
  );
  assert.deepEqual(
    buildSiteNotFoundMetadata({
      heading: "Không tìm thấy bộ sưu tập",
      brandName: "Xưởng Dệt Bạch Đằng",
    }),
    {
      title: { absolute: "Không tìm thấy bộ sưu tập · Xưởng Dệt Bạch Đằng · NexusMart" },
      robots: { index: false, follow: false },
    }
  );
  assert.deepEqual(
    buildSiteNotFoundMetadata({
      heading: "Không tìm thấy trang",
      brandName: "Xưởng Dệt Bạch Đằng",
    }),
    {
      title: { absolute: "Không tìm thấy trang · Xưởng Dệt Bạch Đằng · NexusMart" },
      robots: { index: false, follow: false },
    }
  );
  assert.deepEqual(buildSiteNotFoundMetadata({ heading: "Không tìm thấy trang" }), {
    title: { absolute: "Không tìm thấy trang · NexusMart" },
    robots: { index: false, follow: false },
  });
  assert.deepEqual(buildSiteNotFoundMetadata({ heading: "   ", brandName: "  " }), {
    title: { absolute: "Không tìm thấy trang · NexusMart" },
    robots: { index: false, follow: false },
  });
});
