// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/seller/site/siteEditorUtils.ta1712.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import {
  createDefaultTemplateConfig,
  createSectionV2Template,
  validateTemplateDraftClient,
} from "./siteEditorUtils.ts";

function messageFor(change) {
  const draft = createDefaultTemplateConfig("Xưởng Dệt Bạch Đằng");
  change(draft);
  const message = validateTemplateDraftClient("bach-dang", draft);
  assert.equal(typeof message, "string", "the draft should be refused");
  assert.doesNotMatch(message, /\[|theme\.|pages\.|sections|navigation/, "no config path");
  return message;
}

test("a refused draft names the field the way the visual editor labels it", () => {
  assert.match(
    messageFor((d) => (d.theme.accent_color = "#12")),
    /^Màu nhấn: Mã màu không đúng định dạng/
  );
  assert.match(
    messageFor((d) => (d.theme.brand_name = "")),
    /^Tên thương hiệu: /
  );
  assert.match(
    messageFor((d) => (d.pages.cart.trust_note = "<script>")),
    /^Cam kết dưới nút thanh toán: /
  );
});

test("a refused section is located by page, position and section name", () => {
  const untitled = () => {
    const section = createSectionV2Template("featured_products", 0);
    section.props.title = "";
    return section;
  };
  assert.match(
    messageFor((d) => (d.sections[1] = untitled())),
    /^Trang chủ, khối #2 \(Sản phẩm nổi bật\): /
  );
  assert.match(
    messageFor((d) => (d.pages.cart.sections = [untitled()])),
    /^Giỏ hàng, khối #1 \(Sản phẩm nổi bật\): /
  );
});

test("a path without a visible field shows the message alone", () => {
  assert.match(
    messageFor((d) => (d.theme.radius = "huge")),
    /^\p{Lu}/u
  );
});
