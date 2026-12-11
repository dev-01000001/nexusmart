// Unit test for UC-A06 admin overview series subtitle cap (1.825 ngày).
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/admin/AdminOverviewA06RangeLabel.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MAX_ADMIN_REPORT_RANGE_DAYS,
  formatAdminReportSeriesSubtitle,
} from "./AdminOverviewHelpers.ts";

test("UC-A06: formatAdminReportSeriesSubtitle reports the 1.825-day cap instead of 366 days", () => {
  assert.equal(MAX_ADMIN_REPORT_RANGE_DAYS, 1825);
  const subtitle = formatAdminReportSeriesSubtitle(1095);
  assert.equal(subtitle, "Hiển thị đủ chuỗi 1.095 ngày theo kỳ đã chọn (tối đa 1.825 ngày).");
  assert.equal(subtitle.includes("366"), false);
});
