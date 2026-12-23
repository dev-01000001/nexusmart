// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/seller/ops/sellerSetup.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { deriveSellerSetupSteps } from "./sellerSetup.ts";

const derive = (patch) =>
  deriveSellerSetupSteps({
    productsCount: 1,
    productsError: null,
    bankAccount: null,
    bankAccountError: null,
    site: { state: "published", host: "a.nexusmart.vn", url: "https://a", suspendedReason: "" },
    domains: [],
    domainsError: null,
    seo: null,
    seoError: null,
    ...patch,
  });
const seoStep = (patch) => derive(patch).find((step) => step.id === "seo");

test("SEO is a required step between the website and the custom domain", () => {
  const steps = derive({});
  assert.deepEqual(
    steps.map((step) => step.id),
    ["product", "bank", "site", "seo", "domain"]
  );
  assert.ok(!steps[3].optional);
});

test("SEO step is done only when every item passes", () => {
  const step = seoStep({ seo: { passed: 7, total: 7, todo: [] } });
  assert.equal(step.status, "done");
  assert.match(step.description, /7\/7 mục/);
  assert.equal(step.badge, undefined);
});

test("SEO step shows the count and at most two things to do", () => {
  const step = seoStep({ seo: { passed: 4, total: 7, todo: ["Mục A", "Mục B", "Mục C"] } });
  assert.equal(step.status, "todo");
  assert.equal(step.badge.label, "Đạt 4/7 mục");
  assert.equal(step.description, "Đạt 4/7 mục. Cần làm: “Mục A”, “Mục B”.");
});

test("SEO step asks for a website first when there is none", () => {
  const step = seoStep({ seo: null });
  assert.equal(step.status, "todo");
  assert.equal(step.badge, undefined);
  assert.match(step.description, /Chọn mẫu và xuất bản website trước/);
});

test("SEO load failure is unknown and leaves the other steps alone", () => {
  const steps = derive({ seoError: "Hệ thống đang bận." });
  const step = steps.find((s) => s.id === "seo");
  assert.equal(step.status, "unknown");
  assert.equal(step.badge, undefined);
  assert.equal(steps.find((s) => s.id === "site").status, "done");
});
