// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/seller/site/navEditorUtils.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  ANCHOR_MINIMAL_HEADER_NAV_NOTE,
  DEFAULT_HEADER_NAV_NOTE,
  navAddHeaderLink,
  navAvailablePagesForHeader,
  navCreatePageHeaderLink,
  navDefaultHeaderNote,
  navDeleteHeaderLink,
  navEditableHeader,
  navHasHeaderPageTarget,
  navIsUsingDefaultHeader,
  navMoveHeaderLink,
  navPlanAddPageToHeader,
  navUpdateHeaderLink,
  navVisibleLabelError,
  navVisibleTargetError,
} from "./navEditorUtils.ts";
import {
  MAX_NAV_HEADER_LINKS,
  MAX_NAV_LABEL_RUNES,
  createDefaultHeaderNavigation,
} from "./siteEditorUtils.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));

test("B6: empty header shows the 4 default items as editable without mutating input", () => {
  const empty = [];
  assert.equal(navIsUsingDefaultHeader(empty), true);
  assert.equal(navIsUsingDefaultHeader(undefined), true);

  const editable = navEditableHeader(empty);
  assert.deepEqual(editable, createDefaultHeaderNavigation());
  assert.equal(editable.length, 4);
  assert.equal(empty.length, 0);
});

test("B6: adding a link when header is empty keeps the 4 defaults and appends the new item (5 total)", () => {
  const added = navAddHeaderLink([], {
    id: "nav-guide",
    label: "Hướng dẫn",
    kind: "page",
    target: "huong-dan-bao-quan",
  });
  assert.equal(added.length, 5);
  assert.deepEqual(
    added.slice(0, 4).map((x) => x.label),
    ["Sản phẩm", "Flash Sale", "Mã giảm giá", "Giới thiệu"]
  );
  assert.equal(added[4].id, "nav-guide");
  assert.equal(added[4].label, "Hướng dẫn");

  const addedDefaultLink = navAddHeaderLink(undefined);
  assert.equal(addedDefaultLink.length, 5);
  assert.equal(new Set(addedDefaultLink.map((x) => x.id)).size, 5);
});

test("B6: adding a link when header is already customized appends at the end", () => {
  const custom = [
    { id: "c1", label: "Trang chủ", kind: "builtin", target: "/" },
    { id: "c2", label: "Sản phẩm", kind: "builtin", target: "/products" },
  ];
  assert.equal(navIsUsingDefaultHeader(custom), false);

  const next = navAddHeaderLink(custom, {
    id: "c3",
    label: "Chính sách",
    kind: "builtin",
    target: "/policies",
  });
  assert.equal(next.length, 3);
  assert.deepEqual(
    next.map((x) => x.id),
    ["c1", "c2", "c3"]
  );
});

test("B6: does not add beyond MAX_NAV_HEADER_LINKS", () => {
  const full = Array.from({ length: MAX_NAV_HEADER_LINKS }, (_, idx) => ({
    id: `nav-${idx + 1}`,
    label: `Mục ${idx + 1}`,
    kind: "builtin",
    target: "/products",
  }));
  const next = navAddHeaderLink(full, {
    id: "nav-overflow",
    label: "Quá giới hạn",
    kind: "builtin",
    target: "/about",
  });
  assert.equal(next.length, MAX_NAV_HEADER_LINKS);
  assert.equal(
    next.some((x) => x.id === "nav-overflow"),
    false
  );
});

test("B6: first edit, move, or delete on empty header starts from the 4 default items", () => {
  const edited = navUpdateHeaderLink([], 0, {
    id: "nav-products",
    label: "Tất cả sản phẩm",
    kind: "builtin",
    target: "/products",
  });
  assert.equal(edited.length, 4);
  assert.equal(edited[0].label, "Tất cả sản phẩm");
  assert.equal(edited[3].label, "Giới thiệu");

  const moved = navMoveHeaderLink([], 0, 1);
  assert.ok(moved);
  assert.deepEqual(
    moved.map((x) => x.label),
    ["Flash Sale", "Sản phẩm", "Mã giảm giá", "Giới thiệu"]
  );
  assert.equal(navMoveHeaderLink([], 0, -1), null);

  const deleted = navDeleteHeaderLink([], 1);
  assert.deepEqual(
    deleted.map((x) => x.label),
    ["Sản phẩm", "Mã giảm giá", "Giới thiệu"]
  );
});

test("B6: empty-target error is hidden until blurred/touched, while format errors still display", () => {
  const emptyErr = "Vui lòng chọn hoặc nhập đích đến cho liên kết.";
  assert.equal(navVisibleTargetError(emptyErr, "", false), null);
  assert.equal(navVisibleTargetError(emptyErr, "   ", false), null);
  assert.equal(navVisibleTargetError(emptyErr, "", true), emptyErr);

  const formatErr = "Chỉ chấp nhận đường dẫn https:// hợp lệ.";
  assert.equal(navVisibleTargetError(formatErr, "http://example.com", false), formatErr);
  assert.equal(navVisibleTargetError(null, "/products", true), null);
});

test("B6: navDefaultHeaderNote returns standard notice by default and anchor-specific notice for anchor-minimal", () => {
  assert.equal(navDefaultHeaderNote(), DEFAULT_HEADER_NAV_NOTE);
  assert.equal(navDefaultHeaderNote(undefined), DEFAULT_HEADER_NAV_NOTE);
  assert.equal(navDefaultHeaderNote("minimal-split"), DEFAULT_HEADER_NAV_NOTE);
  assert.equal(navDefaultHeaderNote("centered-masthead"), DEFAULT_HEADER_NAV_NOTE);

  const anchorNote = navDefaultHeaderNote("anchor-minimal");
  assert.equal(anchorNote, ANCHOR_MINIMAL_HEADER_NAV_NOTE);
  assert.ok(anchorNote.includes("Điều hướng neo một trang"));
  assert.ok(anchorNote.includes("từ 2 khối"));
  assert.ok(anchorNote.includes("điện thoại"));
  assert.notEqual(anchorNote, DEFAULT_HEADER_NAV_NOTE);
});

test("B6: SiteNavigationEditor wires default-preserving helpers, headerStyle prop, removes legacy init button, and guards reset with AlertDialog", () => {
  const src = readFileSync(resolve(__dirname, "SiteNavigationEditor.tsx"), "utf8");
  assert.ok(
    src.includes("headerStyle?: SiteHeaderStyle;"),
    "must accept optional headerStyle prop"
  );
  assert.ok(
    src.includes("navEditableHeader("),
    "must derive editable header via navEditableHeader"
  );
  assert.ok(src.includes("navAddHeaderLink("), "must append via navAddHeaderLink");
  assert.ok(
    src.includes("navDefaultHeaderNote(headerStyle)"),
    "must render empty-header notice via navDefaultHeaderNote(headerStyle)"
  );
  assert.ok(
    src.includes("navVisibleTargetError("),
    "must gate empty target error via navVisibleTargetError"
  );
  assert.equal(
    src.includes("Khởi tạo từ mặc định"),
    false,
    "must remove 'Khởi tạo từ mặc định' button"
  );
  assert.ok(src.includes("<AlertDialog"), "must confirm reset to default menu with AlertDialog");
});

test("G3a: navCreatePageHeaderLink & navPlanAddPageToHeader keep default menu when empty, avoid duplicates, and truncate long labels", () => {
  const longTitle =
    "Hướng dẫn bảo quản sản phẩm thủ công mỹ nghệ cao cấp trong điều kiện thời tiết ẩm";
  assert.ok(Array.from(longTitle).length > MAX_NAV_LABEL_RUNES);

  const pages = [
    { id: "p1", slug: "huong-dan-bao-quan", title: longTitle },
    { id: "p2", slug: "chinh-sach-doi-tra", title: "Chính sách đổi trả" },
    { id: "p3", slug: "   ", title: "Trang không có slug" },
  ];

  // Empty header -> keeps 4 default items and appends the new page link (5 total)
  const plan = navPlanAddPageToHeader([], pages, "huong-dan-bao-quan");
  assert.equal(plan.status, "added");
  assert.equal(plan.nextHeader.length, 5);
  assert.deepEqual(
    plan.nextHeader.slice(0, 4).map((x) => x.label),
    ["Sản phẩm", "Flash Sale", "Mã giảm giá", "Giới thiệu"]
  );
  assert.equal(plan.link.kind, "page");
  assert.equal(plan.link.target, "huong-dan-bao-quan");
  assert.equal(plan.link.id, "nav-5");
  assert.ok(Array.from(plan.link.label).length <= MAX_NAV_LABEL_RUNES);
  assert.equal(
    plan.link.label,
    Array.from(longTitle).slice(0, MAX_NAV_LABEL_RUNES).join("").trim()
  );

  // Duplicate page is blocked and excluded from available pages
  assert.equal(navHasHeaderPageTarget(plan.nextHeader, "huong-dan-bao-quan"), true);
  assert.deepEqual(
    navAvailablePagesForHeader(pages, plan.nextHeader).map((p) => p.slug),
    ["chinh-sach-doi-tra"]
  );
  const dup = navPlanAddPageToHeader(plan.nextHeader, pages, "huong-dan-bao-quan");
  assert.equal(dup.status, "duplicate");

  // Missing page returns not_found
  assert.equal(navPlanAddPageToHeader(plan.nextHeader, pages, "khong-ton-tai").status, "not_found");

  // Full menu returns full
  const fullHeader = Array.from({ length: MAX_NAV_HEADER_LINKS }, (_, idx) => ({
    id: `nav-${idx + 1}`,
    label: `Mục ${idx + 1}`,
    kind: "builtin",
    target: "/products",
  }));
  const fullPlan = navPlanAddPageToHeader(fullHeader, pages, "chinh-sach-doi-tra");
  assert.equal(fullPlan.status, "full");
  if (fullPlan.status === "full") {
    assert.equal(fullPlan.maxLinks, MAX_NAV_HEADER_LINKS);
  }

  // navCreatePageHeaderLink avoids existing ID collisions
  const linkWithCollision = navCreatePageHeaderLink(
    [
      { id: "nav-1", label: "A", kind: "builtin", target: "/products" },
      { id: "nav-3", label: "B", kind: "builtin", target: "/about" },
    ],
    { slug: "chinh-sach-doi-tra", title: "Chính sách đổi trả" }
  );
  assert.equal(linkWithCollision.id, "nav-4");
});

test("G3b: navVisibleLabelError hides empty-label error until blurred, shows over-length immediately", () => {
  const emptyErr = "Vui lòng nhập tên hiển thị.";
  assert.equal(navVisibleLabelError(emptyErr, "", false), null);
  assert.equal(navVisibleLabelError(emptyErr, "   ", false), null);
  assert.equal(navVisibleLabelError(emptyErr, "", true), emptyErr);

  const tooLongErr = `Tên hiển thị tối đa ${MAX_NAV_LABEL_RUNES} ký tự.`;
  assert.equal(
    navVisibleLabelError(tooLongErr, "a".repeat(MAX_NAV_LABEL_RUNES + 1), false),
    tooLongErr
  );
  assert.equal(navVisibleLabelError(null, "Trang chủ", true), null);
});
