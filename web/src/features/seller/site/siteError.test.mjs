// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/seller/site/siteError.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { GatewayError } from "../../../lib/server/errors.ts";
import { resolveSiteErrorMessage } from "./siteError.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const WEB_SRC = resolve(__dirname, "../../..");

const TECHNICAL_JARGON_RE = /\b(JSON|SVG|IP|HTML|CSS)\b/i;

test("B5: not_found with resource='page' returns content-page specific message", () => {
  const err = new GatewayError("not_found", "NOT_FOUND", "site page not found");
  const mapped = resolveSiteErrorMessage(err, { resource: "page" });
  assert.equal(mapped.status, 404);
  assert.equal(mapped.code, "NOT_FOUND");
  assert.equal(
    mapped.message,
    "Không tìm thấy trang nội dung này. Có thể trang đã bị xóa; tải lại danh sách trang để xem bản mới nhất."
  );
});

test("B5: not_found without resource option (or resource='site') preserves legacy site message", () => {
  const err = new GatewayError("not_found", "NOT_FOUND", "site not found");
  const mappedDefault = resolveSiteErrorMessage(err);
  assert.equal(mappedDefault.status, 404);
  assert.equal(mappedDefault.code, "NOT_FOUND");
  assert.equal(mappedDefault.message, "Không tìm thấy cấu hình website hoặc phiên bản yêu cầu.");

  const mappedSite = resolveSiteErrorMessage(err, { resource: "site" });
  assert.equal(mappedSite.message, "Không tìm thấy cấu hình website hoặc phiên bản yêu cầu.");
});

test("B5: 5 rewritten messages avoid technical jargon (JSON/SVG/IP/HTML/CSS) and preserve status + code", () => {
  // Note: DUPLICATE_KEY and MAX_DEPTH_EXCEEDED surface in the advanced code editor ("mã cấu hình"),
  // yet still avoid raw technical acronyms (JSON) and state both the problem and how to fix it.
  const cases = [
    {
      label: "DUPLICATE_KEY (advanced code editor)",
      err: new GatewayError("invalid", "DUPLICATE_KEY", "duplicate key in config"),
      expectedCode: "DUPLICATE_KEY",
    },
    {
      label: "MAX_DEPTH_EXCEEDED (advanced code editor)",
      err: new GatewayError("invalid", "MAX_DEPTH_EXCEEDED", "max nesting depth exceeded"),
      expectedCode: "MAX_DEPTH_EXCEEDED",
    },
    {
      label: "SVG_REJECTED",
      err: new GatewayError("invalid", "SVG_REJECTED", "image/svg+xml is rejected"),
      expectedCode: "SVG_REJECTED",
    },
    {
      label: "SSRF_REJECTED",
      err: new GatewayError("invalid", "SSRF_REJECTED", "private ip literal rejected"),
      expectedCode: "SSRF_REJECTED",
    },
    {
      label: "XSS_REJECTED",
      err: new GatewayError("invalid", "XSS_REJECTED", "<script> xss payload rejected"),
      expectedCode: "XSS_REJECTED",
    },
  ];

  for (const tc of cases) {
    const mapped = resolveSiteErrorMessage(tc.err);
    assert.equal(mapped.status, 400, `${tc.label}: status must stay 400`);
    assert.equal(mapped.code, tc.expectedCode, `${tc.label}: code must stay ${tc.expectedCode}`);
    assert.equal(
      TECHNICAL_JARGON_RE.test(mapped.message),
      false,
      `${tc.label}: message must not contain JSON/SVG/IP/HTML/CSS, got: ${mapped.message}`
    );
    assert.ok(
      mapped.message.includes("Vui lòng"),
      `${tc.label}: message should include actionable fix guidance`
    );
  }

  const ssrf = resolveSiteErrorMessage(
    new GatewayError("invalid", "SSRF_REJECTED", "private ip literal rejected")
  );
  assert.equal(
    ssrf.message,
    "Đường dẫn ảnh trỏ tới địa chỉ mạng nội bộ nên không dùng được. Vui lòng chọn Tải ảnh lên để tải ảnh từ máy, hoặc dùng liên kết ảnh công khai bắt đầu bằng https://."
  );
});

test("B5: all seller site pages BFF routes pass { resource: 'page' } to resolveSiteErrorMessage", () => {
  const routeFiles = [
    "app/api/seller/site/pages/route.ts",
    "app/api/seller/site/pages/[id]/route.ts",
    "app/api/seller/site/pages/[id]/publish/route.ts",
    "app/api/seller/site/pages/[id]/unpublish/route.ts",
  ];

  for (const relPath of routeFiles) {
    const src = readFileSync(resolve(WEB_SRC, relPath), "utf8");
    const calls = src.match(/resolveSiteErrorMessage\([^)]*\)/g) ?? [];
    assert.ok(calls.length > 0, `${relPath} must call resolveSiteErrorMessage`);
    for (const call of calls) {
      assert.ok(
        call.includes('resource: "page"'),
        `${relPath} call must pass { resource: "page" }, found: ${call}`
      );
    }
  }
});
