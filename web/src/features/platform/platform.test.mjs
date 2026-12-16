// Run: node --test web/src/features/platform/platform.test.mjs (Node 22 type stripping)
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import assert from "node:assert/strict";
import {
  buildPageList,
  filterHomeDirectorySites,
  findHomePinnedSite,
  findSiteBySubdomain,
  HOME_PINNED_SUBDOMAINS,
  normalizeDirectoryResponse,
  normalizeDirectorySite,
  parseDirectoryPage,
} from "./directoryModel.ts";
import { homeDirectoryPageHref, storesDirectoryPageHref } from "./directoryHref.ts";
import { resolvePostLoginPath } from "../account/authRedirect.ts";
import { sanitizeNextPath } from "../../lib/redirect.ts";
import { checkSubdomain, resolveAfterRegisterHref, suggestSubdomain } from "./subdomain.ts";
import { legacySiteTarget, shopMatchesLegacySlug } from "./legacyModel.ts";
import { legacyNotFound, legacyRedirect, safeDecode } from "./legacyResponse.ts";
import { PLATFORM_SUPPORT_EMAIL, PLATFORM_SUPPORT_MAILTO } from "./platformConfig.ts";
import {
  buildHomeStats,
  nextCycleId,
  resolveActiveSiteIndex,
  shouldAnimateMarquee,
  shouldShowStickyCta,
} from "./homeModel.ts";
import { PROVINCES } from "../../lib/provinces.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));

const HOME_SOURCE_FILES = [
  "PlatformHome.tsx",
  "HomeHero.tsx",
  "HomeHeroVideo.tsx",
  "HomeBrandMarquee.tsx",
  "HomeStats.tsx",
  "HomePinnedShop.tsx",
  "HomeFeatures.tsx",
  "HomeSellerBento.tsx",
  "HomeShopsSection.tsx",
  "HomeFaq.tsx",
  "HomeStickyCta.tsx",
];

function readHomeSources() {
  return HOME_SOURCE_FILES.map((file) => readFileSync(resolve(__dirname, file), "utf8")).join("\n");
}

const ctx = {
  rootDomain: "nexusmart.localhost",
  rawHost: "nexusmart.localhost:3401",
  proto: "http",
};

const row = (over = {}) => ({
  site_id: "site-1",
  shop_id: "shop-1",
  shop_name: "Xưởng Dệt Bạch Đằng",
  subdomain: "bach-dang",
  primary_host: "bach-dang.nexusmart.localhost",
  logo_url: "/banners/logo.jpg",
  cover_url: "https://cdn.example.vn/cover.jpg",
  tagline: "Áo thun Cotton Compact",
  ...over,
});

test("directory site keeps the request port and only safe image URLs", () => {
  const site = normalizeDirectorySite(row({ logo_url: "javascript:alert(1)" }), ctx);
  assert.equal(site.origin, "http://bach-dang.nexusmart.localhost:3401");
  assert.equal(site.host, "bach-dang.nexusmart.localhost");
  assert.equal(site.subdomain, "bach-dang");
  assert.equal(site.logoUrl, "");
  assert.equal(site.coverUrl, "https://cdn.example.vn/cover.jpg");

  const noSub = normalizeDirectorySite(
    row({ primary_host: "hanoi-knit.verified.test", subdomain: undefined }),
    ctx
  );
  assert.equal(noSub.subdomain, "");
});

test("directory site accepts custom primary_host, falls back to subdomain, and rejects bad/IP/localhost/forbidden hosts", () => {
  const custom = normalizeDirectorySite(row({ primary_host: "hanoi-knit.verified.test" }), ctx);
  assert.equal(custom.host, "hanoi-knit.verified.test");
  assert.equal(custom.origin, "http://hanoi-knit.verified.test:3401");

  const prodCustom = normalizeDirectorySite(row({ primary_host: "shop.brand.vn" }), {
    rootDomain: "nexusmart.vn",
    rawHost: "nexusmart.vn",
    proto: "https",
  });
  assert.equal(prodCustom.host, "shop.brand.vn");
  assert.equal(prodCustom.origin, "https://shop.brand.vn");

  assert.equal(
    normalizeDirectorySite(row({ primary_host: "" }), ctx).host,
    "bach-dang.nexusmart.localhost"
  );
  // Invalid primary_host falls back to valid subdomain.
  assert.equal(
    normalizeDirectorySite(row({ primary_host: "shop.local" }), ctx).host,
    "bach-dang.nexusmart.localhost"
  );

  // Root, localhost, IP, forbidden, reserved, and malformed hosts are rejected.
  for (const badHost of [
    "nexusmart.localhost",
    "localhost",
    "foo.localhost",
    "shop.local",
    "svc.internal",
    "127.0.0.1",
    "[::1]",
    "999.999.999.999",
    "*.brand.vn",
    "bad_host.com",
    "example.com..",
    "admin.nexusmart.localhost",
    "singlelabel",
  ]) {
    assert.equal(
      normalizeDirectorySite(row({ primary_host: badHost, subdomain: "" }), ctx),
      null,
      `expected directory site to reject primary_host=${badHost}`
    );
  }

  assert.equal(normalizeDirectorySite(row({ primary_host: "", subdomain: "admin" }), ctx), null);
  assert.equal(normalizeDirectorySite(row({ shop_name: "" }), ctx), null);
});

test("directory response dedupes rows, caps page size and derives page count", () => {
  const page = normalizeDirectoryResponse(
    {
      sites: [
        row(),
        row(),
        row({ site_id: "site-2", subdomain: "saigon-basics", primary_host: "" }),
        null,
      ],
      total: 50,
      page: 2,
      page_size: 500,
    },
    ctx,
    { page: 2, pageSize: 24 }
  );
  assert.equal(page.sites.length, 2);
  assert.equal(page.pageSize, 48);
  assert.equal(page.page, 2);
  assert.equal(page.totalPages, 2);

  const empty = normalizeDirectoryResponse(null, ctx, { page: 1, pageSize: 24 });
  assert.deepEqual(empty, { sites: [], total: 0, page: 1, pageSize: 24, totalPages: 1 });
});

test("home pinned shop lookup prefers saigon-basics, falls back to sai-gon, and excludes all 4 legacy/v2 subdomains", () => {
  const legacyHaNoi = normalizeDirectorySite(
    row({
      site_id: "s-hn-old",
      shop_id: "sh-hn-old",
      shop_name: "Dệt Kim Hà Nội",
      subdomain: "ha-noi",
      primary_host: "hanoi-knit.verified.test",
    }),
    ctx
  );
  const v2HaNoi = normalizeDirectorySite(
    row({
      site_id: "s-hn-v2",
      shop_id: "sh-hn-v2",
      shop_name: "Dệt Kim Hà Nội",
      subdomain: "hanoi-knit",
      primary_host: "hanoi-knit.verified.test",
    }),
    ctx
  );
  const legacySaiGon = normalizeDirectorySite(
    row({
      site_id: "s-sg-old",
      shop_id: "sh-sg-old",
      shop_name: "Kho Basic Sài Gòn",
      subdomain: "SAI-GON",
      primary_host: "saigon-legacy.verified.test",
    }),
    ctx
  );
  const v2SaiGon = normalizeDirectorySite(
    row({
      site_id: "s-sg-v2",
      shop_id: "sh-sg-v2",
      shop_name: "Kho Basic Sài Gòn",
      subdomain: "saigon-basics",
      primary_host: "saigon-basics.verified.test",
    }),
    ctx
  );
  const bachDang = normalizeDirectorySite(
    row({
      site_id: "s-bd",
      shop_id: "sh-bd",
      shop_name: "Xưởng Dệt Bạch Đằng",
      subdomain: "bachdang-cotton",
      primary_host: "bachdang-cotton.nexusmart.localhost",
    }),
    ctx
  );
  const daNang = normalizeDirectorySite(
    row({
      site_id: "s-dn",
      shop_id: "sh-dn",
      shop_name: "Sợi Tự Nhiên Đà Nẵng",
      subdomain: "danang-naturals",
      primary_host: "danang-naturals.nexusmart.localhost",
    }),
    ctx
  );

  assert.deepEqual(HOME_PINNED_SUBDOMAINS, ["saigon-basics", "sai-gon"]);

  // Legacy-only directory (prod before re-seed)
  const pinnedLegacy = findHomePinnedSite([legacyHaNoi, legacySaiGon, bachDang]);
  assert.equal(pinnedLegacy?.siteId, "s-sg-old");
  assert.equal(pinnedLegacy?.host, "saigon-legacy.verified.test");

  // Seed-v2-only directory
  const pinnedV2 = findHomePinnedSite([v2HaNoi, v2SaiGon, bachDang]);
  assert.equal(pinnedV2?.siteId, "s-sg-v2");
  assert.equal(pinnedV2?.host, "saigon-basics.verified.test");

  // Both present (legacy listed first): prefers saigon-basics
  const pinnedBoth = findHomePinnedSite([legacySaiGon, v2SaiGon, bachDang]);
  assert.equal(pinnedBoth?.siteId, "s-sg-v2");

  // Neither present
  assert.equal(findHomePinnedSite([bachDang, daNang]), null);
  assert.equal(findSiteBySubdomain([bachDang, daNang], "khong-ton-tai"), null);

  // Home directory filter excludes all 4 (legacy + v2) subdomains
  const allSites = [legacyHaNoi, v2HaNoi, legacySaiGon, v2SaiGon, bachDang, daNang];
  assert.deepEqual(
    filterHomeDirectorySites(allSites, 8).map((s) => s.subdomain),
    ["bachdang-cotton", "danang-naturals"]
  );
  assert.deepEqual(
    filterHomeDirectorySites(allSites, 1).map((s) => s.subdomain),
    ["bachdang-cotton"]
  );
});

test("page param parsing and compact pager", () => {
  assert.equal(parseDirectoryPage(undefined), 1);
  assert.equal(parseDirectoryPage("3"), 3);
  assert.equal(parseDirectoryPage(["4", "5"]), 4);
  assert.equal(parseDirectoryPage("-2"), 1);
  assert.equal(parseDirectoryPage("abc"), 1);
  assert.equal(parseDirectoryPage("0"), 1);
  assert.deepEqual(buildPageList(1, 1), [1]);
  assert.deepEqual(buildPageList(1, 3), [1, 2, 3]);
  assert.deepEqual(buildPageList(6, 12), [1, null, 5, 6, 7, null, 12]);
  assert.deepEqual(buildPageList(12, 12), [1, null, 11, 12]);
});

test("subdomain suggestion strips Vietnamese marks and checks reserved labels", () => {
  assert.equal(suggestSubdomain("Xưởng Dệt Bạch Đằng"), "xuong-det-bach-dang");
  assert.equal(suggestSubdomain("  Áo  thun -- Sài Gòn!! "), "ao-thun-sai-gon");
  assert.equal(suggestSubdomain("a".repeat(60)).length, 40);
  assert.equal(checkSubdomain(""), "empty");
  assert.equal(checkSubdomain("a"), "short");
  assert.equal(checkSubdomain("admin"), "reserved");
  assert.equal(checkSubdomain("bach-dang"), "ok");
});

test("legacy shop slug matches id, subdomain or the old profile name", () => {
  const site = normalizeDirectorySite(row(), ctx);
  assert.equal(shopMatchesLegacySlug(site, "shop-1", null), true);
  assert.equal(shopMatchesLegacySlug(site, "bach-dang", null), true);
  assert.equal(shopMatchesLegacySlug(site, "det-bach-dang", "xưởng dệt bạch đằng"), true);
  assert.equal(shopMatchesLegacySlug(site, "det-kim-ha-noi", "Dệt Kim Hà Nội"), false);
});

test("legacy redirect target stays on the site origin", () => {
  const origin = "http://bach-dang.nexusmart.localhost:3401";
  assert.equal(legacySiteTarget(origin), `${origin}/`);
  assert.equal(
    legacySiteTarget(origin, "ao-thun trắng"),
    `${origin}/products/ao-thun%20tr%E1%BA%AFng`
  );
});

test("legacy HTTP responses use 308/404 with no-store and safe decoding", () => {
  const redir = legacyRedirect("http://bach-dang.nexusmart.localhost:3401/");
  assert.equal(redir.status, 308);
  assert.equal(redir.headers.get("location"), "http://bach-dang.nexusmart.localhost:3401/");
  assert.equal(redir.headers.get("cache-control"), "no-store");

  const miss = legacyNotFound();
  assert.equal(miss.status, 404);
  assert.equal(miss.headers.get("cache-control"), "no-store");

  assert.equal(safeDecode("ao-thun%20trang"), "ao-thun trang");
  assert.equal(safeDecode("bad%ZZslug"), "bad%ZZslug");
});

test("platform seller registration routes /register?role=seller -> OTP -> /seller onboarding", () => {
  assert.equal(resolveAfterRegisterHref("seller"), "/seller");
  assert.equal(resolveAfterRegisterHref("seller", "   "), "/seller");
  assert.equal(
    resolveAfterRegisterHref("seller", "Cửa Hàng Gốm QA dff446"),
    "/seller?name=C%E1%BB%ADa%20H%C3%A0ng%20G%E1%BB%91m%20QA%20dff446"
  );
  assert.equal(resolveAfterRegisterHref("buyer"), undefined);
  assert.equal(resolveAfterRegisterHref("buyer", "Cửa Hàng Gốm QA"), undefined);

  const shellSrc = readFileSync(resolve(__dirname, "auth/PlatformAuthFrame.tsx"), "utf8");
  assert.ok(
    shellSrc.includes("resolveAfterRegisterHref(selectedRole, suggestedShopName)") &&
      shellSrc.includes("afterRegisterHref={afterRegisterHref}"),
    "PlatformRegisterFrame must pass suggestedShopName into resolveAfterRegisterHref for seller registration"
  );

  const regPageSrc = readFileSync(resolve(__dirname, "../../app/(shop)/register/page.tsx"), "utf8");
  assert.ok(
    regPageSrc.includes('roleParam !== "buyer"') &&
      regPageSrc.includes('initialRole={isSellerIntent ? "seller" : "buyer"}'),
    "/register?role=seller must pass initialRole='seller' to PlatformRegisterFrame"
  );
});

test("directory pagination hrefs keep /#shop-directory on home and /shops on directory page", () => {
  assert.equal(homeDirectoryPageHref(0), "/#shop-directory");
  assert.equal(homeDirectoryPageHref(1), "/#shop-directory");
  assert.equal(homeDirectoryPageHref(2), "/?page=2#shop-directory");
  assert.equal(homeDirectoryPageHref(5), "/?page=5#shop-directory");

  assert.equal(storesDirectoryPageHref(0), "/shops");
  assert.equal(storesDirectoryPageHref(1), "/shops");
  assert.equal(storesDirectoryPageHref(2), "/shops?page=2");
  assert.equal(storesDirectoryPageHref(5), "/shops?page=5");
});

test("directory response handles empty, out-of-range, and malformed gateway payloads safely", () => {
  const outOfRange = normalizeDirectoryResponse(
    { sites: [], total: 5, page: 2, page_size: 24 },
    ctx,
    { page: 2, pageSize: 24 }
  );
  assert.deepEqual(outOfRange, { sites: [], total: 5, page: 2, pageSize: 24, totalPages: 1 });

  const malformed = normalizeDirectoryResponse(undefined, ctx, { page: 3, pageSize: 24 });
  assert.deepEqual(malformed, { sites: [], total: 0, page: 3, pageSize: 24, totalPages: 1 });

  const invalidRowsOnly = normalizeDirectoryResponse(
    {
      sites: [row({ shop_name: "" }), row({ primary_host: "localhost", subdomain: "" })],
      total: 0,
    },
    ctx,
    { page: 1, pageSize: 24 }
  );
  assert.equal(invalidRowsOnly.sites.length, 0);
  assert.equal(invalidRowsOnly.totalPages, 1);
});

test("platform role redirects route buyers to '/' (or safe same-host next) and sellers/admins to their areas", () => {
  const destNoNext = resolvePostLoginPath("platform", "buyer", null, "/");
  const destWithSafeNext = resolvePostLoginPath("platform", "buyer", "/shops", "/");
  const destWithAdminNext = resolvePostLoginPath("platform", "buyer", "/admin/moderation", "/");
  const destOnboardingSeller = resolvePostLoginPath("platform", "buyer", null, "/", {
    hasShop: true,
  });
  assert.equal(destNoNext, "/");
  assert.equal(destWithSafeNext, "/shops");
  assert.equal(destWithAdminNext, "/");
  assert.equal(destOnboardingSeller, "/seller");
  assert.equal(sanitizeNextPath(destWithSafeNext, "/"), "/shops");
  assert.equal(sanitizeNextPath("/shops?page=2", "/"), "/shops?page=2");
});

test("platform navigation keeps /shops directory links while auth pages route buyers to '/'", () => {
  const headerSrc = readFileSync(resolve(__dirname, "PlatformHeader.tsx"), "utf8");
  assert.ok(
    headerSrc.includes('{ label: "Cửa hàng", href: "/shops", matchPath: "/shops" }') &&
      headerSrc.includes('<Link href="/shops">') &&
      !headerSrc.includes("/#shop-directory"),
    "PlatformHeader must point Cửa hàng and user menu directory link to /shops"
  );

  const footerSrc = readFileSync(resolve(__dirname, "PlatformFooter.tsx"), "utf8");
  assert.ok(
    footerSrc.includes('href="/shops"') && !footerSrc.includes("/#shop-directory"),
    "PlatformFooter must point Các cửa hàng to /shops"
  );

  const aboutSrc = readFileSync(
    resolve(__dirname, "../../app/(shop)/(public)/about/page.tsx"),
    "utf8"
  );
  assert.ok(
    aboutSrc.includes('redirect("/shops")') &&
      aboutSrc.includes('href="/shops"') &&
      !aboutSrc.includes("/#shop-directory"),
    "/about must redirect ?tab=stores and link Danh sách cửa hàng to /shops"
  );

  const authFrameSrc = readFileSync(resolve(__dirname, "auth/PlatformAuthFrame.tsx"), "utf8");
  assert.ok(
    authFrameSrc.includes('buyerHref="/"') &&
      authFrameSrc.includes('href="/shops"') &&
      !authFrameSrc.includes("/#shop-directory"),
    "PlatformAuthFrame must keep directory links to /shops and route buyers to '/'"
  );

  const loginPageSrc = readFileSync(resolve(__dirname, "../../app/(shop)/login/page.tsx"), "utf8");
  assert.ok(
    loginPageSrc.includes('buyerHref="/"') &&
      loginPageSrc.includes("resolvePostLoginPath") &&
      loginPageSrc.includes("redirect(") &&
      !loginPageSrc.includes('"/shops"'),
    "/login must redirect signed-in users by role and pass buyerHref='/' to LoginForm"
  );

  const homeHeroSrc = readFileSync(resolve(__dirname, "HomeHero.tsx"), "utf8");
  const homeShopsSrc = readFileSync(resolve(__dirname, "HomeShopsSection.tsx"), "utf8");
  assert.ok(
    homeHeroSrc.includes('href="#shop-directory"') && homeShopsSrc.includes('id="shop-directory"'),
    "PlatformHome hero CTA must keep in-page scroll to #shop-directory"
  );
});

test("platform support email uses shared constant pointing to nexusmartai.store", () => {
  assert.equal(PLATFORM_SUPPORT_EMAIL, "hotro@nexusmartai.store");
  assert.equal(PLATFORM_SUPPORT_MAILTO, "mailto:hotro@nexusmartai.store");

  const footerSrc = readFileSync(resolve(__dirname, "PlatformFooter.tsx"), "utf8");
  assert.ok(
    footerSrc.includes("PLATFORM_SUPPORT_EMAIL") &&
      footerSrc.includes("PLATFORM_SUPPORT_MAILTO") &&
      !footerSrc.includes("hotro@nexusmart.vn"),
    "PlatformFooter must render the shared support email constant"
  );

  const helpSrc = readFileSync(
    resolve(__dirname, "../../app/(shop)/(public)/help/page.tsx"),
    "utf8"
  );
  assert.ok(
    helpSrc.includes("PLATFORM_SUPPORT_EMAIL") &&
      helpSrc.includes("PLATFORM_SUPPORT_MAILTO") &&
      !helpSrc.includes("hotro@nexusmart.vn"),
    "/help must render the shared support email constant"
  );
});

test("platform copy follows glossary and voice guidelines (C5)", () => {
  const homeSrc = readHomeSources();
  for (const forbidden of [
    "Không cần tích hợp rời rạc",
    "Không cần lập trình",
    "trừ suất tức thời",
    "In nhãn",
    "P. Hoàn Kiếm",
    "P. Hải Châu",
    "P. Bến Nghé",
    "P. Ninh Kiều",
    "size L",
    "Size L",
    "Size 31",
    "cotton pique",
  ]) {
    assert.equal(
      homeSrc.includes(forbidden),
      false,
      `Platform home sources must not contain "${forbidden}"`
    );
  }
  for (const required of [
    "Phường Hoàn Kiếm",
    "Phường Hải Châu",
    "Phường Bến Nghé",
    "Phường Ninh Kiều",
    "In vận đơn",
    "cỡ L",
    "Cỡ L",
    "Cỡ 31",
    "vải cá sấu",
  ]) {
    assert.ok(homeSrc.includes(required), `Platform home sources must contain "${required}"`);
  }

  const showcaseSrc = readFileSync(resolve(__dirname, "showcaseTemplates.ts"), "utf8");
  assert.equal(showcaseSrc.includes('label: "Maison"'), false);
  assert.ok(showcaseSrc.includes('label: "Cao cấp"'));
  assert.equal(showcaseSrc.includes("Đổi size"), false);
  assert.ok(showcaseSrc.includes("Đổi kích cỡ 45 ngày"));
  assert.ok(showcaseSrc.includes("Áo Dry-Fit 145gsm"));

  const helpSrc = readFileSync(
    resolve(__dirname, "../../app/(shop)/(public)/help/page.tsx"),
    "utf8"
  );
  assert.equal(helpSrc.includes("trong Danh sách cửa hàng"), false);
  assert.ok(helpSrc.includes("trong danh sách cửa hàng"));
  assert.equal(helpSrc.includes("đơn vị VND"), false);
  assert.equal(helpSrc.includes("đơn vị đồng"), false);
  assert.ok(
    helpSrc.includes(
      "Mọi đơn hàng được ghi nhận tập trung trong Kênh Người Bán và đối soát trên sổ cái."
    )
  );

  const authFrameSrc = readFileSync(resolve(__dirname, "auth/PlatformAuthFrame.tsx"), "utf8");
  assert.equal(authFrameSrc.includes("Vai trò sử dụng"), false);
  assert.ok(authFrameSrc.includes("Bạn đăng nhập với vai trò"));
  assert.ok(authFrameSrc.includes("Bạn đăng ký với vai trò"));
  assert.equal(authFrameSrc.includes("tồn kho cập nhật theo thời gian thực"), false);
  assert.ok(authFrameSrc.includes('"Xác thực email"'));

  const regPageSrc = readFileSync(resolve(__dirname, "../../app/(shop)/register/page.tsx"), "utf8");
  assert.ok(regPageSrc.includes("initialStep={initialStep}"));
});

test("AuthForms follows voice, empty-password login validation, and resumed OTP copy", () => {
  const authSrc = readFileSync(resolve(__dirname, "../account/AuthForms.tsx"), "utf8");
  assert.equal(authSrc.includes("Mật khẩu cần tối thiểu 6 ký tự."), false);
  assert.equal(authSrc.includes("password.length < 6"), false);
  assert.ok(authSrc.includes("password.length === 0"));
  assert.ok(authSrc.includes('"Vui lòng nhập mật khẩu."'));

  assert.equal(authSrc.includes("≥ 8 ký tự"), false);
  assert.ok(authSrc.includes("Mật khẩu (ít nhất 8 ký tự)"));
  assert.ok(authSrc.includes("Mật khẩu mới (ít nhất 8 ký tự)"));

  assert.equal(authSrc.includes("chúng tôi"), false);
  assert.ok(authSrc.includes("hệ thống đã gửi liên kết đặt lại mật khẩu"));

  assert.ok(authSrc.includes('initialStep === "otp" && !password'));
  assert.ok(authSrc.includes("Xác thực email"));
  assert.equal(authSrc.includes("Nhập mã 6 chữ số đã gửi tới"), false);
  assert.ok(authSrc.includes("Mã đã được gửi tới"));
});

test("homeModel builds real metrics, hides active-shops on failure/zero, and handles marquee/cycle/sticky branches", () => {
  const fullStats = buildHomeStats({
    directoryOk: true,
    directoryTotal: 12,
    templateCount: 8,
    provinceCount: PROVINCES.length,
    wardCount: 3321,
  });
  assert.equal(fullStats.length, 4);
  assert.equal(fullStats[0].id, "active-shops");
  assert.equal(fullStats[0].value, 12);
  assert.equal(fullStats[1].value, 8);
  assert.equal(fullStats[2].value, 34);
  assert.equal(fullStats[3].value, 3321);

  const failedDirStats = buildHomeStats({
    directoryOk: false,
    directoryTotal: 12,
    templateCount: 8,
    provinceCount: 34,
    wardCount: 3321,
  });
  assert.deepEqual(
    failedDirStats.map((s) => s.id),
    ["templates", "provinces", "wards"]
  );

  const zeroDirStats = buildHomeStats({
    directoryOk: true,
    directoryTotal: 0,
    templateCount: 8,
    provinceCount: 34,
    wardCount: 3321,
  });
  assert.deepEqual(
    zeroDirStats.map((s) => s.id),
    ["templates", "provinces", "wards"]
  );

  assert.equal(shouldAnimateMarquee(0), false);
  assert.equal(shouldAnimateMarquee(3), false);
  assert.equal(shouldAnimateMarquee(4), true);
  assert.equal(shouldAnimateMarquee(8), true);

  assert.equal(nextCycleId(["a", "b", "c"], "a"), "b");
  assert.equal(nextCycleId(["a", "b", "c"], "c"), "a");
  assert.equal(nextCycleId(["a", "b", "c"], "missing"), "a");
  assert.equal(nextCycleId([], "a"), "");

  const sites = [{ siteId: "s1" }, { siteId: "s2" }, { siteId: "s3" }];
  assert.equal(resolveActiveSiteIndex(sites, "s2"), 1);
  assert.equal(resolveActiveSiteIndex(sites, "unknown"), 0);
  assert.equal(resolveActiveSiteIndex([], "s1"), -1);

  assert.equal(
    shouldShowStickyCta({ heroInView: true, finalCtaInView: false, footerInView: false }),
    false
  );
  assert.equal(
    shouldShowStickyCta({ heroInView: false, finalCtaInView: true, footerInView: false }),
    false
  );
  assert.equal(
    shouldShowStickyCta({ heroInView: false, finalCtaInView: false, footerInView: true }),
    false
  );
  assert.equal(
    shouldShowStickyCta({
      heroInView: false,
      finalCtaInView: false,
      footerInView: false,
      extraCtaInView: true,
    }),
    false
  );
  assert.equal(
    shouldShowStickyCta({
      heroInView: false,
      finalCtaInView: false,
      footerInView: false,
      extraCtaInView: false,
    }),
    true
  );
});

test("homepage keeps required anchors, unique static images, and shared marquee CSS hooks", () => {
  const homeSrc = readHomeSources();
  for (const anchor of [
    'id="tinh-nang"',
    'id="kenh-nguoi-ban"',
    'id="shop-directory"',
    'id="cau-hoi"',
  ]) {
    assert.ok(homeSrc.includes(anchor), `Homepage must expose anchor ${anchor}`);
  }

  // Static photo assets (excluding hero poster shared by <Image> and <video poster>) appear at most once.
  const photoRe = /\/(?:models|banners|atmosphere)\/[a-z0-9-]+\.(?:jpg|jpeg|png|webp)/gi;
  const counts = new Map();
  for (const file of HOME_SOURCE_FILES) {
    if (file === "HomeHeroVideo.tsx") continue;
    const src = readFileSync(resolve(__dirname, file), "utf8");
    for (const match of src.matchAll(photoRe)) {
      const asset = match[0];
      counts.set(asset, (counts.get(asset) ?? 0) + 1);
    }
  }
  const duplicates = [...counts.entries()].filter(([, n]) => n > 1);
  assert.deepEqual(
    duplicates,
    [],
    `Static homepage images must not repeat across sections: ${JSON.stringify(duplicates)}`
  );

  const uiCss = readFileSync(resolve(__dirname, "../../styles/ui.css"), "utf8");
  for (const cls of [
    ".nm-marquee-x",
    ".nm-marquee-y",
    ".nm-marquee-reverse",
    ".nm-marquee-pause",
  ]) {
    assert.ok(uiCss.includes(cls), `ui.css must define shared marquee class ${cls}`);
  }
});
