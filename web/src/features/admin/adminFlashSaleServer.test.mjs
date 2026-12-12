// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/admin/adminFlashSaleServer.test.mjs
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const WEB_SRC = resolve(__dirname, "../..");

const capturedGwCalls = [];
globalThis.__NM_FLASH_SERVER_TEST__ = { capturedGwCalls };

const VIRTUAL_MODULES = {
  "virtual:gateway": `
    export async function gw(path, opts = {}) {
      globalThis.__NM_FLASH_SERVER_TEST__.capturedGwCalls.push({ path, opts });
      return {
        items: [
          {
            id: "prod-bd-1",
            name: "Áo Thun Cotton Compact 220gsm",
            images: ["/media/bd.webp"],
            skus: [{ id: "sku-bd-1", name: "Xám Đá / L", sku_code: "BD-TEE-L" }],
          },
        ],
        page: 1,
        page_size: 100,
        total: 1,
      };
    }
  `,
};

function resolveTsFile(basePath) {
  for (const candidate of [
    `${basePath}.ts`,
    `${basePath}.tsx`,
    resolve(basePath, "index.ts"),
    resolve(basePath, "index.tsx"),
  ]) {
    if (existsSync(candidate)) return pathToFileURL(candidate).href;
  }
  return null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@/lib/server/gateway") {
      return { shortCircuit: true, url: "virtual:gateway" };
    }
    if (specifier.startsWith("@/")) {
      const resolved = resolveTsFile(resolve(WEB_SRC, specifier.slice(2)));
      if (resolved) return nextResolve(resolved, context);
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
      const parentDir = dirname(fileURLToPath(context.parentURL));
      const resolved = resolveTsFile(resolve(parentDir, specifier));
      if (resolved) return nextResolve(resolved, context);
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url in VIRTUAL_MODULES) {
      return { shortCircuit: true, format: "module", source: VIRTUAL_MODULES[url] };
    }
    return nextLoad(url, context);
  },
});

const { enrichAdminFlashSaleItemsServer } = await import("./adminFlashSaleServer.ts");

test("L-07: enrichAdminFlashSaleItemsServer queries /api/v1/admin/products with admin session (no auth: none)", async () => {
  capturedGwCalls.length = 0;
  const enriched = await enrichAdminFlashSaleItemsServer([
    {
      id: "fsi-1",
      flash_sale_id: "fs-1",
      shop_id: "shop-bd",
      sku_id: "sku-bd-1",
      flash_price_vnd: 99000,
      original_price_vnd: 150000,
      total_slots: 10,
      remaining_slots: 10,
      per_user_limit: 1,
      status: "PENDING",
      rejection_reason: "",
      created_at: "2026-12-02T01:00:00Z",
    },
  ]);

  assert.equal(capturedGwCalls.length, 1);
  assert.equal(capturedGwCalls[0].path, "/api/v1/admin/products");
  assert.notEqual(
    capturedGwCalls[0].opts.auth,
    "none",
    "must use admin session auth instead of public auth: none"
  );
  assert.equal(capturedGwCalls[0].opts.query?.sku_ids, "sku-bd-1");
  assert.equal(enriched[0].product_name, "Áo Thun Cotton Compact 220gsm");
  assert.equal(enriched[0].sku_name, "Xám Đá / L");
  assert.equal(enriched[0].sku_code, "BD-TEE-L");
});

test("L-07: flash-sale/page.tsx enriches merged items including slots embedded in flashSalesRes", () => {
  const pageSrc = readFileSync(resolve(WEB_SRC, "app/(admin)/admin/flash-sale/page.tsx"), "utf8");
  // Must merge flashSalesRes.items with flashItemsRes.items BEFORE enriching so embedded items are enriched too.
  const firstMergeIdx = pageSrc.indexOf("mergeFlashSaleItems(flashSalesRes.items");
  const enrichIdx = pageSrc.indexOf("enrichAdminFlashSaleItemsServer(");
  assert.ok(
    firstMergeIdx !== -1,
    "page.tsx must merge flashSalesRes.items with flashItemsRes.items"
  );
  assert.ok(enrichIdx !== -1, "page.tsx must call enrichAdminFlashSaleItemsServer");
  assert.ok(
    firstMergeIdx < enrichIdx,
    "page.tsx must merge flashSalesRes.items before enriching so embedded items are also enriched"
  );
});
