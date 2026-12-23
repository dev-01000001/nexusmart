import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { ROOT_HOST, siteHost } from "./lib/config.mjs";
import { Browser, expectStatus, getBffError } from "./lib/http.mjs";
import { resetRateLimitKeys } from "./lib/redis.mjs";
import { SEEDED, assertNoInternalErrorLeak, assertNoTokenLeak } from "./lib/fixtures.mjs";

const IMAGE_PATH = "/api/search/image";

// A valid 16x16 grey JPEG. The mock LLM does not look at the picture: it answers with the
// first category of the shop.
const JPEG = Buffer.from(
  "/9j/2wCEABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2MBERISGBUYLxoaL2NCOEJjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY//AAAsIABAAEAEBEQD/xADSAAABBQEBAQEBAQAAAAAAAAAAAQIDBAUGBwgJCgsQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/aAAgBAQAAPwDm9E/hr0DRP4a8/wBE/hr0DRP4a//Z",
  "base64"
);
const GIF = Buffer.concat([Buffer.from("GIF89a", "ascii"), Buffer.alloc(32)]);

describe("27. Search by photo on a storefront", () => {
  const site = new Browser("image-search-site").at(siteHost(SEEDED.bachDang.sub));
  const send = (rawBody, contentType = "image/jpeg", opts = {}) =>
    site.request("POST", IMAGE_PATH, { rawBody, contentType, ...opts });

  before(() => resetRateLimitKeys());
  after(() => resetRateLimitKeys());

  it("gives a visitor who is not signed in a search that has products", async () => {
    const res = await send(JPEG, "image/jpeg", { timeoutMs: 60_000 });
    const found = expectStatus(res, 200, `POST ${IMAGE_PATH}`);
    assertNoTokenLeak(res.text, IMAGE_PATH);
    assertNoInternalErrorLeak(res.text, IMAGE_PATH);
    assert.match(String(res.headers["cache-control"]), /no-store/);

    assert.equal(found.status, "ok", res.text);
    assert.ok(found.q || found.category, `a phrase or a category is needed: ${res.text}`);
    assert.ok(Array.isArray(found.alternatives) && found.alternatives.length <= 2, res.text);

    const query = new URLSearchParams(found.q ? { q: found.q } : { category: found.category });
    const { items } = expectStatus(await site.get(`/api/search?${query}`), 200, `GET /api/search?${query}`);
    assert.ok(items.length > 0, `the search from the photo has no products: ${query}`);
  });

  it("refuses a file that is not JPEG, PNG or WebP, also when the header says JPEG", async () => {
    for (const type of ["image/gif", "image/jpeg"]) {
      const res = await send(GIF, type);
      expectStatus(res, 415, `GIF bytes sent as ${type}`);
      assert.equal(getBffError(res).code, "UNSUPPORTED_MEDIA_TYPE");
    }
  });

  it("refuses a photo of more than 1 MiB, with and without Content-Length", async () => {
    const tooBig = Buffer.concat([JPEG, Buffer.alloc(1024 * 1024)]);
    for (const chunked of [false, true]) {
      expectStatus(await send(tooBig, "image/jpeg", { chunked }), 413, `oversized photo, chunked=${chunked}`);
    }
  });

  it("is 404 on the root host and 403 for another origin", async () => {
    const root = new Browser("image-search-root").at(ROOT_HOST);
    expectStatus(
      await root.request("POST", IMAGE_PATH, { rawBody: JPEG, contentType: "image/jpeg" }),
      404,
      `root POST ${IMAGE_PATH}`
    );
    const foreign = await send(JPEG, "image/jpeg", { origin: "https://evil.example" });
    expectStatus(foreign, 403, `cross-origin POST ${IMAGE_PATH}`);
    assert.equal(getBffError(foreign).code, "BAD_ORIGIN");
  });
});
