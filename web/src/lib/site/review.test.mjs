// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/lib/site/review.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { GatewayError } from "../server/errors.ts";
import { resolveSiteErrorMessage } from "../../features/seller/site/siteError.ts";
import { siteFieldLabel, siteReviewReasonText } from "./review.ts";

test("field paths become places the seller can find", () => {
  const cases = {
    "theme.brand_name": "Tên thương hiệu",
    "sections[2].props.title": "Trang chủ, khối 3",
    "sections[0].blocks[4].props.text": "Trang chủ, khối 1",
    "pages.pdp.sections[1].props.body": "Trang chi tiết sản phẩm, khối 2",
    "pages.cart.trust_note": "Trang giỏ hàng",
    "navigation.header[0].label": "Menu đầu trang",
    "navigation.footer_columns[1].title": "Menu chân trang",
    "seo.meta_title": "Tối ưu tìm kiếm",
    meta_description: "Tối ưu tìm kiếm",
    "blocks[3].props.items[0].answer": "Khối 4",
    subdomain: "Tên miền phụ",
    slug: "Đường dẫn trang",
    "something.new": "Nội dung website",
  };
  for (const [path, label] of Object.entries(cases)) assert.equal(siteFieldLabel(path), label);
});

test("every reason reads as a sentence, and a failed scan is not reported as a match", () => {
  assert.equal(
    siteReviewReasonText({ rule: "KEYWORD", field: "sections[0].props.title", terms: ["a", "b"] }),
    "Trang chủ, khối 1 có từ khóa cần kiểm tra: a, b"
  );
  assert.equal(
    siteReviewReasonText({ rule: "KEYWORD", scan_unavailable: true }),
    "Chưa kiểm tra được từ khóa cấm"
  );
  assert.equal(siteReviewReasonText({ rule: "FIRST_PUBLISH" }), "Xuất bản lần đầu");
});

test("a blocked publish names the fields and terms, never the raw path", () => {
  const refuse = (detail) =>
    resolveSiteErrorMessage(
      new GatewayError("invalid", "BANNED_CONTENT", detail, "", {
        safeMessage: "chung chung",
        safeMessageSpecific: true,
      })
    );
  const out = refuse(
    "BANNED_CONTENT: site contains banned keywords: theme.brand_name: hàng giả, hàng nhái; sections[1].props.body: thuốc lá"
  );
  assert.equal(out.code, "BANNED_CONTENT");
  assert.equal(out.status, 400);
  assert.equal(
    out.message,
    "Có từ khóa không được phép ở: Tên thương hiệu (hàng giả, hàng nhái); Trang chủ, khối 2 (thuốc lá). Vui lòng sửa rồi xuất bản lại."
  );
  assert.match(refuse("BANNED_CONTENT").message, /^Nội dung có từ khóa không được phép/);
});
