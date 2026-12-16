// Run: node --test web/src/features/platform/header.test.mjs (Node 22 type stripping)
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeDirectorySite, pickHeaderShops } from "./directoryModel.ts";
import { HEADER_FEATURE_GROUPS, HEADER_FEATURE_SPOTLIGHT } from "./headerNav.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));

const ctx = {
  rootDomain: "nexusmart.localhost",
  rawHost: "nexusmart.localhost:3401",
  proto: "http",
};

function makeSite(id, subdomain, name) {
  return normalizeDirectorySite(
    {
      site_id: id,
      shop_id: `shop-${id}`,
      shop_name: name,
      subdomain,
      primary_host: `${subdomain}.nexusmart.localhost`,
      logo_url: `/banners/${subdomain}-logo.jpg`,
      cover_url: `/banners/${subdomain}-cover.jpg`,
      tagline: `Giới thiệu ${name}`,
    },
    ctx
  );
}

test("pickHeaderShops returns empty array for empty input or non-positive limit", () => {
  const s1 = makeSite("s-1", "bach-dang", "Xưởng Dệt Bạch Đằng");
  assert.deepEqual(pickHeaderShops([], 4), []);
  assert.deepEqual(pickHeaderShops([s1], 0), []);
  assert.deepEqual(pickHeaderShops([s1], -3), []);
});

test("pickHeaderShops promotes pinned subdomains first, dedupes by siteId, and slices to n", () => {
  const s1 = makeSite("s-1", "bach-dang", "Xưởng Dệt Bạch Đằng");
  const s2 = makeSite("s-2", "da-nang", "Sợi Tự Nhiên Đà Nẵng");
  const s3 = makeSite("s-3", "can-tho", "Gốm Cần Thơ");
  const s4 = makeSite("s-4", "hue-silk", "Lụa Huế");
  const pinnedLegacy = makeSite("s-sg-old", "sai-gon", "Kho Basic Sài Gòn (cũ)");
  const pinnedV2 = makeSite("s-sg-v2", "saigon-basics", "Kho Basic Sài Gòn");

  // Pinned site at the end moves to the front while preserving newest-first order of others.
  const input = [s1, s2, s3, s4, pinnedV2];
  const snapshot = input.map((s) => s.siteId);
  assert.deepEqual(
    pickHeaderShops(input, 4).map((s) => s.siteId),
    ["s-sg-v2", "s-1", "s-2", "s-3"]
  );
  assert.deepEqual(
    input.map((s) => s.siteId),
    snapshot,
    "pickHeaderShops must not mutate input array"
  );

  // Legacy pinned subdomain works when v2 is absent.
  assert.deepEqual(
    pickHeaderShops([s1, s2, pinnedLegacy, s3], 3).map((s) => s.siteId),
    ["s-sg-old", "s-1", "s-2"]
  );

  // When both pinned subdomains exist, saigon-basics precedes sai-gon per HOME_PINNED_SUBDOMAINS.
  assert.deepEqual(
    pickHeaderShops([s1, pinnedLegacy, s2, pinnedV2], 3).map((s) => s.siteId),
    ["s-sg-v2", "s-sg-old", "s-1"]
  );

  // Duplicate siteIds (pinned or regular) are removed before slicing.
  assert.deepEqual(
    pickHeaderShops([s1, s1, pinnedV2, s2, pinnedV2, s2, s3], 4).map((s) => s.siteId),
    ["s-sg-v2", "s-1", "s-2", "s-3"]
  );

  // Default limit is 4.
  assert.equal(pickHeaderShops([s1, s2, s3, s4, pinnedV2]).length, 4);
});

test("PlatformHeader uses NavigationMenu, transparent scroll on /, /shops link, and no /#shop-directory", () => {
  const headerSrc = readFileSync(resolve(__dirname, "PlatformHeader.tsx"), "utf8");
  assert.ok(headerSrc.includes("NavigationMenu"), "PlatformHeader must use NavigationMenu");
  assert.ok(
    headerSrc.includes('{ label: "Cửa hàng", href: "/shops", matchPath: "/shops" }'),
    "PlatformHeader must keep the Cửa hàng NAV_ITEMS entry"
  );
  assert.ok(headerSrc.includes("/shops"), "PlatformHeader must link to /shops");
  assert.ok(headerSrc.includes('<Link href="/shops">'), "PlatformHeader must keep <Link href='/shops'>");
  assert.equal(
    headerSrc.includes("/#shop-directory"),
    false,
    "PlatformHeader must not link to /#shop-directory"
  );
  assert.ok(
    headerSrc.includes("{ passive: true }"),
    "PlatformHeader must listen to scroll with { passive: true }"
  );
  assert.ok(
    headerSrc.includes("bg-transparent") && headerSrc.includes("bg-foreground"),
    "PlatformHeader must transition between transparent and solid dark header on /"
  );
  assert.match(
    headerSrc,
    /<UiScope\b[^>]*className="[^"]*\bcontents\b[^"]*"/,
    "PlatformHeader must render UiScope with className containing 'contents' so sticky header stays pinned across full page scroll"
  );

  const mobileSrc = readFileSync(resolve(__dirname, "HeaderMobileDrawer.tsx"), "utf8");
  assert.ok(mobileSrc.includes("Accordion"), "Mobile drawer must use Accordion for menu groups");
  assert.ok(mobileSrc.includes('href="/shops"'), "Mobile drawer must link to /shops");
  assert.equal(mobileSrc.includes("/#shop-directory"), false);
});

test("NavigationMenu primitive exports all required components with reduced-motion guards", () => {
  const navPrimitiveSrc = readFileSync(
    resolve(__dirname, "../../components/ui/navigation-menu.tsx"),
    "utf8"
  );
  for (const name of [
    "NavigationMenu",
    "NavigationMenuList",
    "NavigationMenuItem",
    "NavigationMenuTrigger",
    "NavigationMenuContent",
    "NavigationMenuLink",
    "NavigationMenuViewport",
    "NavigationMenuIndicator",
  ]) {
    assert.ok(navPrimitiveSrc.includes(name), `navigation-menu.tsx must export ${name}`);
  }
  assert.ok(
    navPrimitiveSrc.includes("motion-reduce:animate-none"),
    "navigation-menu.tsx must guard animations with motion-reduce:animate-none"
  );
});

test("Header shops slot streams via Suspense without blocking layout and uses lazy images", () => {
  const layoutSrc = readFileSync(resolve(__dirname, "../../app/(shop)/layout.tsx"), "utf8");
  assert.ok(
    layoutSrc.includes("<Suspense") && layoutSrc.includes("HeaderShopsSlot"),
    "(shop)/layout.tsx must wrap HeaderShopsSlot in <Suspense>"
  );

  const slotSrc = readFileSync(resolve(__dirname, "HeaderShopsSlot.tsx"), "utf8");
  assert.ok(
    slotSrc.includes("loadSiteDirectory") && slotSrc.includes("directoryContext"),
    "HeaderShopsSlot must load shops via loadSiteDirectory and directoryContext"
  );
  assert.ok(slotSrc.includes("pickHeaderShops"), "HeaderShopsSlot must use pickHeaderShops");
  assert.ok(slotSrc.includes('loading="lazy"'), "HeaderShopsSlot images must use loading='lazy'");
});

test("Header features mega menu links only to valid home anchors or verified /help anchors", () => {
  const helpSrc = readFileSync(
    resolve(__dirname, "../../app/(shop)/(public)/help/page.tsx"),
    "utf8"
  );
  assert.equal(HEADER_FEATURE_GROUPS.length, 4);
  assert.equal(HEADER_FEATURE_SPOTLIGHT.imageSrc, "/banners/vietnam-workshop.jpg");
  assert.equal(HEADER_FEATURE_SPOTLIGHT.href, "/register?role=seller");

  for (const group of HEADER_FEATURE_GROUPS) {
    assert.ok(group.items.length > 0, `group ${group.id} must have items`);
    for (const item of group.items) {
      assert.ok(
        item.description.length <= 45,
        `Feature "${item.id}" description must stay <= 45 chars to avoid truncation, got ${item.description.length}`
      );
      assert.equal(item.href.includes("/#shop-directory"), false);
      if (item.href.startsWith("/help#")) {
        const anchor = item.href.slice("/help#".length);
        assert.ok(
          helpSrc.includes(`"${anchor}"`),
          `Help anchor #${anchor} referenced by ${item.id} must exist in help/page.tsx`
        );
      }
    }
  }
});
