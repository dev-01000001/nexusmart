import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  cleanPhone,
  listAllAdminShops,
  listAllSellerProducts,
  normalizeText,
  pollOrderStatus,
  sleep,
  stripImgPrefix,
} from "./common.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));

test("common: normalizeText, cleanPhone, stripImgPrefix, sleep", async () => {
  assert.equal(normalizeText("  Gốm   Men Lam Đẹp  "), "gom men lam dep");
  assert.equal(normalizeText(null), "");
  assert.equal(cleanPhone("+84 (091) 234-5678"), "+840912345678");
  assert.equal(cleanPhone(undefined), "");
  assert.equal(stripImgPrefix("  img: shop/logo  "), "shop/logo");
  assert.equal(stripImgPrefix("shop/banner"), "shop/banner");
  assert.equal(stripImgPrefix(null), "");
  const t0 = Date.now();
  await sleep(1);
  assert.ok(Date.now() >= t0);
});

test("common: listAllAdminShops paginates across pages", async () => {
  const pages = [];
  const shops = await listAllAdminShops("adm-tok", async (method, path, { token }) => {
    assert.equal(method, "GET");
    assert.equal(token, "adm-tok");
    pages.push(path);
    if (path.includes("page=1")) {
      return { status: 200, ok: true, data: { items: [{ id: "s1" }, { id: "s2" }], total: 3 } };
    }
    return { status: 200, ok: true, data: { items: [{ id: "s3" }], total: 3 } };
  });
  assert.deepEqual(pages, [
    "/api/v1/admin/shops?page=1&page_size=100",
    "/api/v1/admin/shops?page=2&page_size=100",
  ]);
  assert.deepEqual(
    shops.map((s) => s.id),
    ["s1", "s2", "s3"]
  );
});

test("common: listAllSellerProducts handles both items and products shapes across pages", async () => {
  const prods = await listAllSellerProducts("sel-tok", async (_method, path, { token }) => {
    assert.equal(token, "sel-tok");
    if (path.includes("page=1")) {
      return { status: 200, ok: true, data: { items: [{ id: "p1" }], total: 2 } };
    }
    return { status: 200, ok: true, data: { products: [{ id: "p2" }], total: 2 } };
  });
  assert.deepEqual(
    prods.map((p) => p.id),
    ["p1", "p2"]
  );
});

test("common: pollOrderStatus polls until allowed status and throws on timeout", async () => {
  let calls = 0;
  const ord = await pollOrderStatus(
    async (_m, path) => {
      assert.equal(path, "/api/v1/orders/ord-1");
      calls += 1;
      return { status: 200, ok: true, data: { order: { id: "ord-1", status: calls < 2 ? "PENDING" : "CONFIRMED" } } };
    },
    "buyer-tok",
    "ord-1",
    ["CONFIRMED"],
    { intervalMs: 1, timeoutMs: 500 }
  );
  assert.equal(calls, 2);
  assert.equal(ord.status, "CONFIRMED");

  await assert.rejects(
    () =>
      pollOrderStatus(
        async () => ({ status: 200, ok: true, data: { order: { id: "ord-2", status: "PENDING" } } }),
        "buyer-tok",
        "ord-2",
        ["CONFIRMED"],
        { intervalMs: 1, timeoutMs: 15 }
      ),
    /Timed out waiting for order ord-2/
  );
});

test("common: seed modules reuse lib/common.mjs without redefining duplicate helpers", () => {
  const files = [
    resolve(__dirname, "../seed.mjs"),
    resolve(__dirname, "./verticals.mjs"),
    resolve(__dirname, "./activity.mjs"),
    resolve(__dirname, "../fetch-images.mjs"),
  ];
  const dupRe =
    /^(?:async\s+)?function\s+(?:normalizeText|cleanPhone|stripImgPrefix|stripImgTokenPrefix|sleep|defaultListAllAdminShops|defaultListAllSellerProducts|pollOrderStatus)\b/m;
  for (const f of files) {
    const src = readFileSync(f, "utf8");
    assert.equal(dupRe.test(src), false, `duplicate helper definition remains in ${f}`);
  }
});
