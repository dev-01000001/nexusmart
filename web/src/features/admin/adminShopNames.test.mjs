import test from "node:test";
import assert from "node:assert/strict";
import {
  ADMIN_SHOP_NAMES_MAX_IDS,
  extractAuditLogTargetName,
  formatAdminShopLabel,
  parseAdminShopNameIds,
} from "./adminShopNames.ts";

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
