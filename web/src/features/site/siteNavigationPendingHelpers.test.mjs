// Unit tests for L12 (storefront top navigation pending bar).
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/site/siteNavigationPendingHelpers.test.mjs
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  NAVIGATION_PENDING_TIMEOUT_MS,
  shouldStartSiteNavigation,
} from "./siteNavigationPendingHelpers.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SITE_ROOT_DIR = resolve(__dirname, "../../app/(site)/s/[host]");
const SITE_TEMPLATE_PATH = resolve(SITE_ROOT_DIR, "template.tsx");
const COMPONENT_PATH = resolve(__dirname, "./SiteNavigationPending.tsx");

const BASE_HOME_URL = "http://bach-dang.nexusmart.localhost:3300/";
const BASE_PRODUCTS_URL = "http://bach-dang.nexusmart.localhost:3300/products?cat=ao-thun";

function findFilesByName(dir, targetName, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      findFilesByName(full, targetName, out);
    } else if (entry.name === targetName) {
      out.push(full);
    }
  }
  return out;
}

test("L12: shouldStartSiteNavigation returns true for valid same-site route and query changes", () => {
  const validCases = [
    { label: "home -> products", href: "/products", currentUrl: BASE_HOME_URL },
    {
      label: "products -> PDP",
      href: "/products/ao-thun-cotton-compact",
      currentUrl: BASE_PRODUCTS_URL,
    },
    {
      label: "home -> collection",
      href: "/collections/hang-moi",
      currentUrl: BASE_HOME_URL,
    },
    {
      label: "same route, page 2 query",
      href: "/products?cat=ao-thun&page=2",
      currentUrl: BASE_PRODUCTS_URL,
    },
    {
      label: "relative query change on same route",
      href: "?page=2",
      currentUrl: "http://bach-dang.nexusmart.localhost:3300/collections/hang-moi",
    },
    {
      label: "clear query string on same route",
      href: "/products",
      currentUrl: BASE_PRODUCTS_URL,
    },
    {
      label: "home -> orders",
      href: "/orders",
      currentUrl: BASE_HOME_URL,
    },
    {
      label: "orders -> order detail",
      href: "/orders/ord-123",
      currentUrl: "http://bach-dang.nexusmart.localhost:3300/orders",
    },
    {
      label: "same-origin absolute URL",
      href: "http://bach-dang.nexusmart.localhost:3300/about",
      currentUrl: BASE_HOME_URL,
    },
    {
      label: "explicit target _self (case-insensitive)",
      href: "/products",
      target: "_SELF",
      currentUrl: BASE_HOME_URL,
    },
    {
      label: "empty target defaults to _self",
      href: "/products",
      target: "   ",
      currentUrl: BASE_HOME_URL,
    },
    {
      label: "different path with hash anchor still navigates",
      href: "/#hero-section",
      currentUrl: BASE_PRODUCTS_URL,
    },
    {
      label: "custom verified domain navigation",
      href: "/products/ao-len",
      currentUrl: "https://hanoi-knit.verified.test/",
    },
  ];

  for (const tc of validCases) {
    assert.equal(
      shouldStartSiteNavigation({
        href: tc.href,
        target: tc.target,
        button: 0,
        currentUrl: tc.currentUrl,
      }),
      true,
      `Expected true for: ${tc.label}`
    );
  }
});

test("L12: shouldStartSiteNavigation ignores cross-origin and non-HTTP(S) links", () => {
  const crossOriginHrefs = [
    "https://example.com/products",
    "http://nexusmart.localhost:3300/",
    "http://sai-gon.nexusmart.localhost:3300/products",
    "http://bach-dang.nexusmart.localhost:4000/products",
    "https://bach-dang.nexusmart.localhost:3300/products",
    "//other.example/products",
    "mailto:hotro@bachdang.vn",
    "tel:0901234567",
    "javascript:void(0)",
  ];

  for (const href of crossOriginHrefs) {
    assert.equal(
      shouldStartSiteNavigation({ href, button: 0, currentUrl: BASE_HOME_URL }),
      false,
      `Expected false for cross-origin/non-http href: ${href}`
    );
  }
});

test("L12: shouldStartSiteNavigation ignores targets other than _self", () => {
  for (const target of ["_blank", "_BLANK", "_parent", "_top", "new-tab", "modal-frame"]) {
    assert.equal(
      shouldStartSiteNavigation({
        href: "/products",
        target,
        button: 0,
        currentUrl: BASE_HOME_URL,
      }),
      false,
      `Expected false for target=${JSON.stringify(target)}`
    );
  }
});

test("L12: shouldStartSiteNavigation ignores download links and aria-disabled links", () => {
  assert.equal(
    shouldStartSiteNavigation({
      href: "/products",
      hasDownload: true,
      button: 0,
      currentUrl: BASE_HOME_URL,
    }),
    false
  );
  assert.equal(
    shouldStartSiteNavigation({
      href: "/products?page=2",
      ariaDisabled: true,
      button: 0,
      currentUrl: BASE_PRODUCTS_URL,
    }),
    false
  );
});

test("L12: shouldStartSiteNavigation ignores modifier keys and non-left mouse buttons", () => {
  assert.equal(
    shouldStartSiteNavigation({
      href: "/products",
      button: 0,
      ctrlKey: true,
      currentUrl: BASE_HOME_URL,
    }),
    false
  );
  assert.equal(
    shouldStartSiteNavigation({
      href: "/products",
      button: 0,
      metaKey: true,
      currentUrl: BASE_HOME_URL,
    }),
    false
  );
  assert.equal(
    shouldStartSiteNavigation({
      href: "/products",
      button: 0,
      shiftKey: true,
      currentUrl: BASE_HOME_URL,
    }),
    false
  );
  assert.equal(
    shouldStartSiteNavigation({
      href: "/products",
      button: 0,
      altKey: true,
      currentUrl: BASE_HOME_URL,
    }),
    false
  );

  for (const button of [1, 2, 3, 4]) {
    assert.equal(
      shouldStartSiteNavigation({
        href: "/products",
        button,
        currentUrl: BASE_HOME_URL,
      }),
      false,
      `Expected false for mouse button=${button}`
    );
  }
});

test("L12: shouldStartSiteNavigation ignores hash-only changes", () => {
  const hashOnlyCases = [
    { href: "#reviews", currentUrl: BASE_PRODUCTS_URL },
    { href: "#", currentUrl: BASE_PRODUCTS_URL },
    { href: "/#section-hero", currentUrl: BASE_HOME_URL },
    { href: "/products?cat=ao-thun#specs", currentUrl: BASE_PRODUCTS_URL },
    {
      href: "/products?cat=ao-thun#new-hash",
      currentUrl: `${BASE_PRODUCTS_URL}#old-hash`,
    },
    {
      href: "/products?cat=ao-thun",
      currentUrl: `${BASE_PRODUCTS_URL}#old-hash`,
    },
  ];

  for (const tc of hashOnlyCases) {
    assert.equal(
      shouldStartSiteNavigation({ href: tc.href, button: 0, currentUrl: tc.currentUrl }),
      false,
      `Expected false for hash-only href=${tc.href} on ${tc.currentUrl}`
    );
  }
});

test("L12: shouldStartSiteNavigation ignores same pathname and same query or empty/invalid URLs", () => {
  const sameUrlCases = [
    { href: "/", currentUrl: BASE_HOME_URL },
    { href: BASE_HOME_URL, currentUrl: BASE_HOME_URL },
    { href: "/products?cat=ao-thun", currentUrl: BASE_PRODUCTS_URL },
    { href: "?cat=ao-thun", currentUrl: BASE_PRODUCTS_URL },
    { href: "/?", currentUrl: BASE_HOME_URL },
    { href: "", currentUrl: BASE_HOME_URL },
    { href: "   ", currentUrl: BASE_HOME_URL },
    { href: null, currentUrl: BASE_HOME_URL },
    { href: undefined, currentUrl: BASE_HOME_URL },
    { href: "/products", currentUrl: "not-a-valid-url" },
  ];

  for (const tc of sameUrlCases) {
    assert.equal(
      shouldStartSiteNavigation({ href: tc.href, button: 0, currentUrl: tc.currentUrl }),
      false,
      `Expected false for href=${JSON.stringify(tc.href)} on ${tc.currentUrl}`
    );
  }
});

test("L12: SiteTemplate mounts SiteNavigationPending without any loading.tsx under (site)/s/[host]", () => {
  const loadingFiles = findFilesByName(SITE_ROOT_DIR, "loading.tsx");
  assert.deepEqual(
    loadingFiles,
    [],
    `Must not add loading.tsx under (site)/s/[host] (breaks HTTP 404/redirect): ${loadingFiles.join(", ")}`
  );

  const templateSrc = readFileSync(SITE_TEMPLATE_PATH, "utf8");
  assert.match(
    templateSrc,
    /import\s+\{\s*SiteNavigationPending\s*\}\s+from\s+"@\/features\/site\/SiteNavigationPending"/
  );
  assert.match(templateSrc, /<SiteNavigationPending\s*\/>/);

  assert.equal(existsSync(COMPONENT_PATH), true, "SiteNavigationPending.tsx must exist");
  const componentSrc = readFileSync(COMPONENT_PATH, "utf8");
  assert.match(componentSrc, /document\.addEventListener\(\s*["']click["']/);
  assert.match(componentSrc, /usePathname\s*\(/);
  assert.match(componentSrc, /useSearchParams\s*\(/);
  assert.match(componentSrc, /<Suspense\s+fallback=\{null\}>/);
  assert.match(componentSrc, /role="status"/);
  assert.match(componentSrc, /Đang tải trang/);
  assert.match(componentSrc, /data-site-nav-pending="true"/);
  assert.match(componentSrc, /motion-safe:transition-transform/);
  assert.match(componentSrc, /motion-reduce:/);
  assert.match(componentSrc, /bg-primary/);
  assert.match(componentSrc, /NAVIGATION_PENDING_TIMEOUT_MS/);
  assert.equal(NAVIGATION_PENDING_TIMEOUT_MS, 10_000);
});
