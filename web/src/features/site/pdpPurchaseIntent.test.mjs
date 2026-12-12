// Unit tests for L4 (PDP purchase intent persistence across login & registration + OTP).
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/site/pdpPurchaseIntent.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { sanitizeNextPath } from "../../lib/redirect.ts";
import { resolvePostLoginPath, resolvePostVerifyLoginHref } from "../account/authRedirect.ts";
import {
  MAX_PDP_PURCHASE_INTENT_QTY,
  buildPdpPurchaseIntentLoginHref,
  buildPdpPurchaseIntentPath,
  hasPdpPurchaseIntentParam,
  parsePdpPurchaseIntent,
  resolveIntentFlashSaleItemId,
  stripPdpPurchaseIntentFromUrl,
} from "./pdpPurchaseIntent.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SITE_PDP_VIEW_PATH = resolve(__dirname, "./SitePdpView.tsx");

const SAMPLE_SKUS = [
  { skuId: "sku-den-m", stock: 5 },
  { skuId: "sku-trang-l", stock: 1200 },
  { skuId: "sku-het-hang", stock: 0 },
];

test("L4: buildPdpPurchaseIntentPath & buildPdpPurchaseIntentLoginHref encode intent, sku, qty, and optional fsi safely", () => {
  const pathNoFsi = buildPdpPurchaseIntentPath({
    pathname: "/products/ao-thun-cotton",
    intent: "buy",
    skuId: "sku-den-m",
    qty: 2,
  });
  assert.equal(pathNoFsi, "/products/ao-thun-cotton?intent=buy&sku=sku-den-m&qty=2");

  const pathWithFsi = buildPdpPurchaseIntentPath({
    pathname: "/products/ao-thun-cotton",
    intent: "add",
    skuId: "sku-den-m",
    qty: 1,
    flashSaleItemId: "fsi-123",
  });
  assert.equal(pathWithFsi, "/products/ao-thun-cotton?intent=add&sku=sku-den-m&qty=1&fsi=fsi-123");

  // Login href carries encoded path and survives sanitizeNextPath + auth redirect helpers intact
  const loginHref = buildPdpPurchaseIntentLoginHref({
    pathname: "/products/ao-thun-cotton",
    intent: "buy",
    skuId: "sku-den-m",
    qty: 2,
    flashSaleItemId: "fsi-123",
  });
  assert.equal(
    loginHref,
    `/login?next=${encodeURIComponent("/products/ao-thun-cotton?intent=buy&sku=sku-den-m&qty=2&fsi=fsi-123")}`
  );

  const decodedNext = new URL(loginHref, "http://bach-dang.nexusmart.localhost").searchParams.get(
    "next"
  );
  assert.equal(
    sanitizeNextPath(decodedNext, "/"),
    pathWithFsi.replace("intent=add&sku=sku-den-m&qty=1", "intent=buy&sku=sku-den-m&qty=2")
  );
  assert.equal(
    resolvePostLoginPath("site", "buyer", decodedNext),
    "/products/ao-thun-cotton?intent=buy&sku=sku-den-m&qty=2&fsi=fsi-123"
  );
  const postVerifyHref = resolvePostVerifyLoginHref({
    loginHref: "/login",
    email: "buyer@example.com",
    nextParam: decodedNext,
  });
  assert.equal(
    new URL(postVerifyHref, "http://bach-dang.nexusmart.localhost").searchParams.get("next"),
    "/products/ao-thun-cotton?intent=buy&sku=sku-den-m&qty=2&fsi=fsi-123"
  );

  // Open-redirect / malformed pathname falls back safely to /products
  assert.equal(
    buildPdpPurchaseIntentPath({
      pathname: "https://evil.example/products/x",
      intent: "add",
      skuId: "sku-den-m",
      qty: 1,
    }),
    "/products?intent=add&sku=sku-den-m&qty=1"
  );
  assert.equal(
    buildPdpPurchaseIntentPath({
      pathname: "//evil.example/x",
      intent: "buy",
      skuId: "sku-den-m",
      qty: 2,
    }),
    "/products?intent=buy&sku=sku-den-m&qty=2"
  );
});

test("L4: parsePdpPurchaseIntent accepts valid add/buy intents with or without fsi and clamps qty above limit", () => {
  assert.deepEqual(
    parsePdpPurchaseIntent({
      searchParams: "?intent=buy&sku=sku-den-m&qty=2",
      skus: SAMPLE_SKUS,
    }),
    { intent: "buy", skuId: "sku-den-m", qty: 2 }
  );

  assert.deepEqual(
    parsePdpPurchaseIntent({
      searchParams: new URLSearchParams("intent=add&sku=sku-den-m&qty=1&fsi=fsi-99"),
      skus: SAMPLE_SKUS,
    }),
    { intent: "add", skuId: "sku-den-m", qty: 1, flashSaleItemId: "fsi-99" }
  );

  // Qty exceeding SKU stock (5) is clamped to stock (5), matching SitePdpView clampedQty behavior
  assert.deepEqual(
    parsePdpPurchaseIntent({
      searchParams: "?intent=buy&sku=sku-den-m&qty=9",
      skus: SAMPLE_SKUS,
    }),
    { intent: "buy", skuId: "sku-den-m", qty: 5 }
  );

  // Qty exceeding per-add cap (999) when stock is higher (1200) is clamped to MAX_PDP_PURCHASE_INTENT_QTY (999)
  assert.deepEqual(
    parsePdpPurchaseIntent({
      searchParams: "?intent=add&sku=sku-trang-l&qty=1500",
      skus: SAMPLE_SKUS,
    }),
    { intent: "add", skuId: "sku-trang-l", qty: MAX_PDP_PURCHASE_INTENT_QTY }
  );

  // Blank fsi is omitted
  assert.deepEqual(
    parsePdpPurchaseIntent({
      searchParams: "?intent=add&sku=sku-den-m&qty=2&fsi=%20%20",
      skus: SAMPLE_SKUS,
    }),
    { intent: "add", skuId: "sku-den-m", qty: 2 }
  );
});

test("L4: parsePdpPurchaseIntent rejects invalid intent, unknown/out-of-stock SKU, and invalid qty", () => {
  // Unknown intent
  assert.equal(
    parsePdpPurchaseIntent({
      searchParams: "?intent=checkout&sku=sku-den-m&qty=1",
      skus: SAMPLE_SKUS,
    }),
    null
  );
  assert.equal(
    parsePdpPurchaseIntent({
      searchParams: "?intent=BUY&sku=sku-den-m&qty=1",
      skus: SAMPLE_SKUS,
    }),
    null
  );

  // SKU not belonging to this product
  assert.equal(
    parsePdpPurchaseIntent({
      searchParams: "?intent=buy&sku=sku-other-product&qty=1",
      skus: SAMPLE_SKUS,
    }),
    null
  );

  // Out-of-stock SKU
  assert.equal(
    parsePdpPurchaseIntent({
      searchParams: "?intent=add&sku=sku-het-hang&qty=1",
      skus: SAMPLE_SKUS,
    }),
    null
  );

  // Negative, zero, fractional, non-numeric, leading-zero, or missing qty
  for (const badQty of [
    "-2",
    "-1",
    "0",
    "00",
    "1.5",
    "abc",
    "2abc",
    "",
    "1e2",
    "99999999999999999999",
  ]) {
    assert.equal(
      parsePdpPurchaseIntent({
        searchParams: `?intent=add&sku=sku-den-m&qty=${encodeURIComponent(badQty)}`,
        skus: SAMPLE_SKUS,
      }),
      null,
      `Expected qty=${JSON.stringify(badQty)} to be rejected`
    );
  }

  // Missing intent param altogether
  assert.equal(
    parsePdpPurchaseIntent({
      searchParams: "?sku=sku-den-m&qty=2",
      skus: SAMPLE_SKUS,
    }),
    null
  );
});

test("L4: hasPdpPurchaseIntentParam and stripPdpPurchaseIntentFromUrl leave normal variant links intact and scrub intent params cleanly", () => {
  assert.equal(hasPdpPurchaseIntentParam("?sku=sku-den-m"), false);
  assert.equal(hasPdpPurchaseIntentParam("?color=den&size=M"), false);
  assert.equal(hasPdpPurchaseIntentParam("?intent=buy&sku=sku-den-m&qty=2"), true);
  assert.equal(hasPdpPurchaseIntentParam("?intent=invalid"), true);

  assert.equal(
    stripPdpPurchaseIntentFromUrl(
      "/products/ao-thun-cotton",
      "?intent=buy&sku=sku-den-m&qty=2&fsi=fsi-9"
    ),
    "/products/ao-thun-cotton"
  );
  assert.equal(
    stripPdpPurchaseIntentFromUrl(
      "/products/ao-thun-cotton",
      "?utm_source=fb&intent=add&sku=sku-den-m&qty=1"
    ),
    "/products/ao-thun-cotton?utm_source=fb"
  );
});

test("L4: resolveIntentFlashSaleItemId trusts only live PDP Flash Sale and ignores stale/expired URL fsi", () => {
  // Flash Sale ended while guest was signing up + OTP -> must return undefined (regular price)
  assert.equal(resolveIntentFlashSaleItemId(undefined, "fsi-expired"), undefined);
  assert.equal(resolveIntentFlashSaleItemId(null, "fsi-expired"), undefined);
  assert.equal(resolveIntentFlashSaleItemId("   ", "fsi-expired"), undefined);

  // Active Flash Sale on PDP -> returns live ID, never stale/forged URL fsi
  assert.equal(resolveIntentFlashSaleItemId("fsi-live", "fsi-stale"), "fsi-live");
  assert.equal(resolveIntentFlashSaleItemId("fsi-live", "fsi-live"), "fsi-live");
  assert.equal(resolveIntentFlashSaleItemId("fsi-live", undefined), "fsi-live");
  assert.equal(resolveIntentFlashSaleItemId(" fsi-live ", "fsi-stale"), "fsi-live");
});

test("L4: SitePdpView wires purchase-intent redirect and post-login resume with router.replace", () => {
  const src = readFileSync(SITE_PDP_VIEW_PATH, "utf8");
  assert.match(src, /buildPdpPurchaseIntentLoginHref\s*\(/);
  assert.match(src, /parsePdpPurchaseIntent\s*\(/);
  assert.match(src, /resolveIntentFlashSaleItemId\s*\(/);
  assert.match(src, /stripPdpPurchaseIntentFromUrl\s*\(/);
  assert.match(src, /router\.replace\s*\(/);
  assert.doesNotMatch(
    src,
    /liveTargetFlashId\s*\?\?\s*parsed\.flashSaleItemId/,
    "SitePdpView must not fall back to stale URL fsi when live Flash Sale is gone"
  );
});
