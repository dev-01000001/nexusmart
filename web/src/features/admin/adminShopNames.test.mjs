import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ADMIN_SHOP_NAMES_MAX_IDS,
  applyAdminShopNameLookupResult,
  chunkAdminShopNameIds,
  extractAuditLogTargetName,
  formatAdminShopLabel,
  parseAdminShopNameIds,
} from "./adminShopNames.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));

test("manager-14: parseAdminShopNameIds dedupes, skips invalid IDs, and caps batch size", () => {
  assert.deepEqual(parseAdminShopNameIds(["shop-1, shop-2, shop-1", "../evil", "", "shop-3"]), [
    "shop-1",
    "shop-2",
    "shop-3",
  ]);
  const many = Array.from({ length: ADMIN_SHOP_NAMES_MAX_IDS + 10 }, (_, i) => `shop-${i}`);
  assert.equal(parseAdminShopNameIds([many.join(",")]).length, ADMIN_SHOP_NAMES_MAX_IDS);
});

test("manager-14: formatAdminShopLabel resolves known name and falls back cleanly", () => {
  const names = { "54384208-1111-4000-8000-000000000001": "Gốm Men Lam Bát Tràng" };
  assert.equal(
    formatAdminShopLabel("54384208-1111-4000-8000-000000000001", names),
    "Gốm Men Lam Bát Tràng"
  );
  assert.equal(
    formatAdminShopLabel("ae7eecec-2222-4000-8000-000000000002", names),
    "Cửa hàng ae7eecec"
  );
  assert.equal(
    formatAdminShopLabel("ae7eecec-2222-4000-8000-000000000002", names, { prefix: false }),
    "ae7eecec"
  );
  assert.equal(formatAdminShopLabel("", names), "");
});

test("manager-14: extractAuditLogTargetName uses resolved shop name or audit JSON title/name without extra API calls", () => {
  assert.equal(
    extractAuditLogTargetName(
      { target_type: "shop", target_id: "shop-1", after_json: "{}", before_json: "{}" },
      { "shop-1": "Gốm Men Lam Bát Tràng" }
    ),
    "Gốm Men Lam Bát Tràng"
  );
  assert.equal(
    extractAuditLogTargetName(
      {
        target_type: "site_page",
        target_id: "950b06ca-3",
        after_json: JSON.stringify({ title: "Về chúng tôi", slug: "ve-chung-toi" }),
        before_json: "{}",
      },
      {}
    ),
    "Về chúng tôi"
  );
  assert.equal(
    extractAuditLogTargetName(
      { target_type: "user", target_id: "e736472d-e", after_json: "{}", before_json: "{}" },
      {}
    ),
    ""
  );
});

test("run10 #3: chunkAdminShopNameIds batches >50 IDs and applyAdminShopNameLookupResult caches null only for 404 missing without overwriting resolved names", () => {
  const ids65 = Array.from({ length: 65 }, (_, i) => `shop-${i}`);
  const batches = chunkAdminShopNameIds(ids65);
  assert.deepEqual(
    batches.map((b) => b.length),
    [ADMIN_SHOP_NAMES_MAX_IDS, 15]
  );
  assert.equal(batches[0][0], "shop-0");
  assert.equal(batches[1][14], "shop-64");

  const cache = new Map([["shop-known", "Gốm Men Lam"]]);
  const added = applyAdminShopNameLookupResult(cache, {
    names: { "shop-ok": "Xưởng Dệt Bạch Đằng" },
    missing: ["shop-404", "shop-known"],
  });

  assert.deepEqual(added, { "shop-ok": "Xưởng Dệt Bạch Đằng" });
  assert.equal(cache.get("shop-ok"), "Xưởng Dệt Bạch Đằng");
  assert.equal(cache.get("shop-404"), null);
  assert.equal(cache.has("shop-404"), true);
  // Existing resolved name must never be overwritten by missing
  assert.equal(cache.get("shop-known"), "Gốm Men Lam");
  // Transient 503/429 ID (absent from both names and missing) must NOT be poisoned into cache
  assert.equal(cache.has("shop-503"), false);
});

test("L-22: AdminOverviewClient only collects shop_ids from displayed ledger accounts (slice(0, 6))", () => {
  const overviewSrc = readFileSync(resolve(__dirname, "AdminOverviewClient.tsx"), "utf8");
  assert.match(
    overviewSrc,
    /for\s*\(\s*const\s+acc\s+of\s*\(ledger\?\.accounts\s*\?\?\s*\[\]\)\.slice\(0,\s*6\)\s*\)/,
    "AdminOverviewClient visibleShopIds must slice ledger.accounts to the 6 displayed rows"
  );
  assert.equal(
    overviewSrc.includes("for (const acc of ledger?.accounts ?? [])"),
    false,
    "AdminOverviewClient must not collect shop_ids from all ~700 unrendered ledger accounts"
  );
});

test("L-22: useAdminShopNames stabilizes initialNames by content and stops batch loop on error", () => {
  const hookSrc = readFileSync(resolve(__dirname, "useAdminShopNames.ts"), "utf8");
  assert.equal(
    hookSrc.includes("[enabled, idKey, opts?.initialNames]"),
    false,
    "useAdminShopNames must not retrigger fetch effect on unstable opts?.initialNames object references"
  );
  assert.match(
    hookSrc,
    /catch\s*\{[\s\S]*?\bbreak;/,
    "useAdminShopNames must break out of the batch loop when a batch throws"
  );
});
