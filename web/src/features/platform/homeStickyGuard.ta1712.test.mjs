// Regression test for U18: HomeStickyCta must hide via data-home-cta-guard while the pinned
// shop card ("Kho Basic Sài Gòn") or the FAQ section is visible so it never covers their copy.
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/platform/homeStickyGuard.ta1712.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

test("U18: HomePinnedShop card and HomeFaq section register data-home-cta-guard", () => {
  const pinnedSrc = readFileSync(resolve(__dirname, "HomePinnedShop.tsx"), "utf8");
  const faqSrc = readFileSync(resolve(__dirname, "HomeFaq.tsx"), "utf8");
  const stickySrc = readFileSync(resolve(__dirname, "HomeStickyCta.tsx"), "utf8");

  assert.ok(
    stickySrc.includes('"[data-home-cta-guard]"'),
    "HomeStickyCta must observe [data-home-cta-guard] elements"
  );
  assert.ok(
    pinnedSrc.includes("data-home-cta-guard="),
    "HomePinnedShop overlay card must carry data-home-cta-guard so sticky CTA hides over it"
  );
  assert.ok(
    faqSrc.includes("data-home-cta-guard="),
    "HomeFaq section must carry data-home-cta-guard so sticky CTA hides over FAQ questions"
  );
});
