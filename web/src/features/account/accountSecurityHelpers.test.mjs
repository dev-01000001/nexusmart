// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/account/accountSecurityHelpers.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  maskSessionIp,
  parseSessionIdParam,
  parseUserAgentSummary,
  sortUserSessions,
  validateNewEmailInput,
} from "./accountSecurityHelpers.ts";

test("parseUserAgentSummary identifies desktop, mobile, tablet browsers and OSes", () => {
  const winChrome = parseUserAgentSummary(
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36"
  );
  assert.equal(winChrome.deviceType, "desktop");
  assert.equal(winChrome.browser, "Chrome");
  assert.equal(winChrome.os, "Windows");
  assert.equal(winChrome.label, "Chrome trên Windows");

  const iphoneSafari = parseUserAgentSummary(
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1"
  );
  assert.equal(iphoneSafari.deviceType, "mobile");
  assert.equal(iphoneSafari.browser, "Safari");
  assert.equal(iphoneSafari.os, "iOS (iPhone)");

  const ipad = parseUserAgentSummary(
    "Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1"
  );
  assert.equal(ipad.deviceType, "tablet");
  assert.equal(ipad.os, "iPadOS");

  const edgeMac = parseUserAgentSummary(
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0"
  );
  assert.equal(edgeMac.browser, "Microsoft Edge");
  assert.equal(edgeMac.os, "macOS");

  const empty = parseUserAgentSummary("");
  assert.equal(empty.label, "Thiết bị chưa xác định");
});

test("maskSessionIp masks IPv4 last octet and IPv6 suffix while keeping loopback", () => {
  assert.equal(maskSessionIp("203.0.113.42"), "203.0.113.*");
  assert.equal(maskSessionIp("2001:db8:85a3::8a2e:370:7334"), "2001:db8:****");
  assert.equal(maskSessionIp("127.0.0.1"), "127.0.0.1");
  assert.equal(maskSessionIp(""), "Không xác định");
});

test("validateNewEmailInput rejects invalid and unchanged email, normalizes valid email", () => {
  assert.equal(validateNewEmailInput("bad-email", "a@b.vn").ok, false);
  assert.equal(validateNewEmailInput("USER@nexusmart.vn", "user@nexusmart.vn").ok, false);
  const ok = validateNewEmailInput("  New.User@NexusMart.VN ", "old@nexusmart.vn");
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.email, "new.user@nexusmart.vn");
  }
});

test("parseSessionIdParam accepts UUID and rejects traversal", () => {
  assert.equal(
    parseSessionIdParam("11111111-1111-4111-8111-111111111111"),
    "11111111-1111-4111-8111-111111111111"
  );
  assert.equal(parseSessionIdParam("../other"), null);
  assert.equal(parseSessionIdParam(""), null);
});

test("sortUserSessions places current session first then newest last_used_at", () => {
  const sorted = sortUserSessions([
    {
      session_id: "s-old",
      user_agent: "Chrome",
      ip_address: "1.2.3.4",
      last_used_at: "2026-12-07T08:00:00Z",
      is_current: false,
    },
    {
      session_id: "s-new",
      user_agent: "Safari",
      ip_address: "1.2.3.5",
      last_used_at: "2026-12-07T10:00:00Z",
      is_current: false,
    },
    {
      session_id: "s-cur",
      user_agent: "Edge",
      ip_address: "1.2.3.6",
      last_used_at: "2026-12-07T09:00:00Z",
      is_current: true,
    },
  ]);
  assert.deepEqual(
    sorted.map((s) => s.session_id),
    ["s-cur", "s-new", "s-old"]
  );
});
