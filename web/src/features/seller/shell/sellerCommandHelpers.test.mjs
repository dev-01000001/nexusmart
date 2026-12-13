// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/seller/shell/sellerCommandHelpers.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  SELLER_DATA_SEARCH_GROUP,
  buildSellerCommandItems,
  buildSellerSearchCommandItems,
} from "./sellerCommandHelpers.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));

test("C6: buildSellerSearchCommandItems requires >= 2 non-whitespace chars and builds order/product links", () => {
  assert.deepEqual(buildSellerSearchCommandItems(""), []);
  assert.deepEqual(buildSellerSearchCommandItems(" "), []);
  assert.deepEqual(buildSellerSearchCommandItems("a"), []);
  assert.deepEqual(buildSellerSearchCommandItems("  a  "), []);

  const orderCodeItems = buildSellerSearchCommandItems("NM-20261212-ECD4FF3D");
  assert.equal(orderCodeItems.length, 2);
  assert.equal(orderCodeItems[0].group, SELLER_DATA_SEARCH_GROUP);
  assert.equal(orderCodeItems[0].label, "Tìm đơn hàng “NM-20261212-ECD4FF3D”");
  assert.equal(orderCodeItems[0].href, "/seller/orders?q=NM-20261212-ECD4FF3D");
  assert.equal(orderCodeItems[1].group, SELLER_DATA_SEARCH_GROUP);
  assert.equal(orderCodeItems[1].label, "Tìm sản phẩm “NM-20261212-ECD4FF3D”");
  assert.equal(orderCodeItems[1].href, "/seller/products?q=NM-20261212-ECD4FF3D");
});

test("C6: buildSellerSearchCommandItems encodes special characters, spaces, and Vietnamese text safely", () => {
  const raw = "  Áo thun (S/M) & 50%? #1+2=3  ";
  const expectedTrimmed = "Áo thun (S/M) & 50%? #1+2=3";
  const expectedEncoded = encodeURIComponent(expectedTrimmed);

  const items = buildSellerSearchCommandItems(raw);
  assert.equal(items.length, 2);
  assert.equal(items[0].label, `Tìm đơn hàng “${expectedTrimmed}”`);
  assert.equal(items[0].href, `/seller/orders?q=${expectedEncoded}`);
  assert.equal(items[1].label, `Tìm sản phẩm “${expectedTrimmed}”`);
  assert.equal(items[1].href, `/seller/products?q=${expectedEncoded}`);
  assert.equal(
    new URL(`https://example.local${items[0].href}`).searchParams.get("q"),
    expectedTrimmed
  );
  assert.equal(
    new URL(`https://example.local${items[1].href}`).searchParams.get("q"),
    expectedTrimmed
  );
});

test("Q1 menu & command items: labels updated, old keywords preserved, and Trợ lý AI uses /seller/assistant", () => {
  const items = buildSellerCommandItems({ hasOperationalShop: true });
  const byHref = new Map(items.map((it) => [it.href, it]));

  // Tài chính moved to Vận hành
  assert.equal(byHref.get("/seller/finance")?.group, "Vận hành");

  // Renamed items keep old keywords so users searching legacy names still find them
  const customers = byHref.get("/seller/customers");
  assert.equal(customers?.label, "Khách hàng");
  assert.ok(customers?.keywords?.includes("danh sach khach hang"));

  const reviews = byHref.get("/seller/engagement?tab=reviews");
  assert.equal(reviews?.label, "Đánh giá");
  assert.ok(reviews?.keywords?.includes("thong bao & danh gia"));

  const notifications = byHref.get("/seller/engagement?tab=notifications");
  assert.equal(notifications?.label, "Thông báo");

  const settings = byHref.get("/seller/profile");
  assert.equal(settings?.label, "Cài đặt");
  assert.ok(settings?.keywords?.includes("ho so cua hang"));

  const seo = byHref.get("/seller/site?tab=seo");
  assert.equal(seo?.label, "Tối ưu tìm kiếm trang chủ");
  assert.ok(seo?.keywords?.includes("seo trang chu"));

  // Trợ lý AI replaces /seller/ai-reports in command palette while keeping legacy keywords
  assert.equal(byHref.has("/seller/ai-reports"), false);
  const assistant = byHref.get("/seller/assistant");
  assert.deepEqual(assistant, {
    label: "Trợ lý AI",
    group: "Cửa hàng",
    href: "/seller/assistant",
    keywords: [
      "tro ly ai",
      "cau hoi thuong gap",
      "chatbot",
      "bao cao ai",
      "phan tich",
      "doanh thu",
      "tro ly",
    ],
  });
});

test("sellerNav & AppShell wiring: Q1 sidebar structure, L5 mobile badge, C6 & C10 optional props", () => {
  const navSrc = readFileSync(resolve(__dirname, "sellerNav.ts"), "utf8");
  const appShellSrc = readFileSync(
    resolve(__dirname, "../../../components/app/AppShell.tsx"),
    "utf8"
  );
  const sellerShellSrc = readFileSync(resolve(__dirname, "../SellerShell.tsx"), "utf8");

  // Trợ lý AI uses /seller/assistant in sellerNav.ts (no /seller/ai-reports)
  assert.equal(navSrc.includes("/seller/ai-reports"), false);
  assert.ok(navSrc.includes('href: "/seller/assistant"'));
  assert.ok(navSrc.includes('label: "Trợ lý AI"'));

  // SEO trang chủ replaced in menu
  assert.equal(navSrc.includes("SEO trang chủ"), false);
  assert.ok(navSrc.includes('label: "Tối ưu tìm kiếm trang chủ"'));

  // Đánh giá has matchHref for all ?tab variants
  assert.ok(navSrc.includes('href: "/seller/engagement?tab=reviews"'));
  assert.ok(navSrc.includes('matchHref: "/seller/engagement"'));

  // Trả hàng/Hoàn tiền nested under Đơn hàng
  assert.ok(navSrc.includes('href: "/seller/returns"'));
  assert.ok(navSrc.includes('label: "Trả hàng/Hoàn tiền"'));

  // L5: areaLabel badge hidden below sm to prevent overlap with search icon on 390px
  assert.ok(appShellSrc.includes("hidden border-0 bg-topbar-input"));
  assert.ok(appShellSrc.includes("sm:inline-flex"));

  // C6 & C10: optional props on AppShell wired in SellerShell
  assert.ok(appShellSrc.includes("headerActions?: React.ReactNode"));
  assert.ok(appShellSrc.includes("searchActions?: (query: string) => AppCommandItem[]"));
  assert.ok(sellerShellSrc.includes('href="/seller/engagement?tab=notifications"'));
  assert.ok(sellerShellSrc.includes("aria-label={bellAriaLabel}"));
  assert.ok(sellerShellSrc.includes("formatBellAriaLabel"));
  assert.ok(sellerShellSrc.includes("buildSellerSearchCommandItems"));
});
