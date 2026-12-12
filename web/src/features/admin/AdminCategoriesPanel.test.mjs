// Unit tests for AdminCategoriesPanel commission input capability gating (v-01).
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/admin/AdminCategoriesPanel.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { roleHasCapability } from "../../lib/admin-rbac.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const panelSrc = readFileSync(resolve(__dirname, "AdminCategoriesPanel.tsx"), "utf8");

test("v-01 capability matrix separates categories.write from fees.category.write", () => {
  assert.equal(roleHasCapability("moderator", "categories.write"), true);
  assert.equal(roleHasCapability("moderator", "fees.category.write"), false);
  assert.equal(roleHasCapability("ops", "categories.write"), true);
  assert.equal(roleHasCapability("ops", "fees.category.write"), false);
  assert.equal(roleHasCapability("admin", "categories.write"), true);
  assert.equal(roleHasCapability("admin", "fees.category.write"), true);
  assert.equal(roleHasCapability("super_admin", "categories.write"), true);
  assert.equal(roleHasCapability("super_admin", "fees.category.write"), true);
  assert.equal(roleHasCapability("accountant", "categories.write"), false);
  assert.equal(roleHasCapability("accountant", "fees.category.write"), true);
});

test("v-01 AdminCategoriesPanel gates commission rate inputs and mutations on fees.category.write", () => {
  assert.match(
    panelSrc,
    /useAdminCapability\(\s*"fees\.category\.write"\s*\)/,
    "AdminCategoriesPanel must read fees.category.write capability"
  );

  // Commission input in create form must be conditionally rendered on fees.category.write.
  assert.match(
    panelSrc,
    /canWriteCategoryFees\s*\?[\s\S]*?id="cat-new-bps"/,
    "Create-category commission input (#cat-new-bps) must only render when user has fees.category.write"
  );

  // Commission input in desktop inline edit must require both isEditing and canWriteCategoryFees.
  assert.match(
    panelSrc,
    /isEditing\s*&&\s*canWriteCategoryFees\s*\?[\s\S]*?aria-label="Hoa hồng bps"/,
    "Desktop inline edit commission input must require fees.category.write"
  );

  // Commission input in mobile inline edit must be gated on canWriteCategoryFees.
  assert.match(
    panelSrc,
    /canWriteCategoryFees\s*\?[\s\S]*?m-cat-bps-/,
    "Mobile inline edit commission input must require fees.category.write"
  );

  // Create and update handlers must only include commission_rate_bps when user has fees.category.write.
  const conditionalBpsMatches = panelSrc.match(/if\s*\(\s*canWriteCategoryFees\s*\)\s*\{[\s\S]*?commission_rate_bps/g);
  assert.equal(
    conditionalBpsMatches?.length ?? 0,
    2,
    "Both handleCreate and handleSaveEdit must only send commission_rate_bps when canWriteCategoryFees is true"
  );
});
