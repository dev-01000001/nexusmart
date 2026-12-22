// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/platform/legacyRoutes.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../test-utils/routeLoader.mjs";

setupRouteTestLoader();

const product = await import("../../app/(shop)/(public)/san-pham/[slug]/route.ts");
const shop = await import("../../app/(shop)/(public)/gian-hang/[slug]/route.ts");

const open = (route, slug) =>
  route.GET(new Request(`http://nexusmart.localhost/old/${slug}`), {
    params: Promise.resolve({ slug }),
  });

test("old product and shop links answer 404 only for a real miss, 503 while the gateway is busy", async () => {
  const origFetch = globalThis.fetch;
  const gatewayAnswers = (status, body) => {
    globalThis.fetch = async () => Response.json(body, { status });
  };
  const openBoth = async () => [
    await open(product, "ao-thun-cotton-compact-trang"),
    await open(shop, "bach-dang"),
  ];

  try {
    gatewayAnswers(200, { sites: [], total: 0 });
    for (const res of await openBoth()) assert.equal(res.status, 404);

    gatewayAnswers(429, { error: { code: "RATE_LIMITED", message: "" } });
    for (const res of await openBoth()) {
      assert.equal(res.status, 503);
      assert.equal(res.headers.get("cache-control"), "no-store");
    }
  } finally {
    globalThis.fetch = origFetch;
  }
});
