// Pure security helpers for Account Email OTP & Active Sessions (UC-B19).
// Zero I/O, zero DOM — safe for BFF route handlers, client components, and Node tests.
import type { GatewayUserSession } from "../../lib/gateway-types.ts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export type DeviceKind = "desktop" | "mobile" | "tablet";

export interface ParsedUserAgent {
  deviceType: DeviceKind;
  browser: string;
  os: string;
  label: string;
}

export function parseSessionIdParam(raw: string | null | undefined): string | null {
  const clean = (raw ?? "").trim();
  return UUID_RE.test(clean) ? clean : null;
}

export function parseUserAgentSummary(rawUA: string | null | undefined): ParsedUserAgent {
  const ua = (rawUA ?? "").trim();
  if (!ua) {
    return {
      deviceType: "desktop",
      browser: "Trình duyệt chưa rõ",
      os: "Thiết bị chưa xác định",
      label: "Thiết bị chưa xác định",
    };
  }

  let deviceType: DeviceKind = "desktop";
  if (/iPad|Tablet|PlayBook|Silk/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) {
    deviceType = "tablet";
  } else if (/Mobile|iPhone|iPod|Android.*Mobile|Windows Phone/i.test(ua)) {
    deviceType = "mobile";
  }

  let browser = "Trình duyệt web";
  if (/Edg\//i.test(ua)) browser = "Microsoft Edge";
  else if (/OPR\/|Opera/i.test(ua)) browser = "Opera";
  else if (/Firefox\//i.test(ua) || /FxiOS\//i.test(ua)) browser = "Firefox";
  else if (/CriOS\/|Chrome\//i.test(ua)) browser = "Chrome";
  else if (/Safari\//i.test(ua)) browser = "Safari";

  let os = "Hệ điều hành khác";
  if (/iPhone|iPod/i.test(ua)) os = "iOS (iPhone)";
  else if (/iPad/i.test(ua)) os = "iPadOS";
  else if (/Android/i.test(ua)) os = "Android";
  else if (/Windows NT/i.test(ua)) os = "Windows";
  else if (/Mac OS X|Macintosh/i.test(ua)) os = "macOS";
  else if (/Linux/i.test(ua)) os = "Linux";

  return {
    deviceType,
    browser,
    os,
    label: `${browser} trên ${os}`,
  };
}

export function maskSessionIp(rawIp: string | null | undefined): string {
  const ip = (rawIp ?? "").trim();
  if (!ip) return "Không xác định";
  if (ip === "127.0.0.1" || ip === "::1") return ip;
  const ipv4Parts = ip.split(".");
  if (ipv4Parts.length === 4 && ipv4Parts.every((p) => /^\d{1,3}$/.test(p))) {
    return `${ipv4Parts[0]}.${ipv4Parts[1]}.${ipv4Parts[2]}.*`;
  }
  if (ip.includes(":")) {
    const groups = ip.split(":").filter(Boolean);
    if (groups.length >= 2) {
      return `${groups[0]}:${groups[1]}:****`;
    }
  }
  return ip;
}

export type EmailChangeValidationResult =
  { ok: true; email: string } | { ok: false; message: string };

export function validateNewEmailInput(
  rawNewEmail: string | null | undefined,
  rawCurrentEmail: string | null | undefined
): EmailChangeValidationResult {
  const next = (rawNewEmail ?? "").trim().toLowerCase();
  const current = (rawCurrentEmail ?? "").trim().toLowerCase();
  if (!next || next.length > 254 || !EMAIL_RE.test(next)) {
    return { ok: false, message: "Vui lòng nhập địa chỉ email mới hợp lệ." };
  }
  if (current && next === current) {
    return { ok: false, message: "Email mới phải khác với địa chỉ email hiện tại." };
  }
  return { ok: true, email: next };
}

export function sortUserSessions(sessions: readonly GatewayUserSession[]): GatewayUserSession[] {
  return [...sessions].sort((a, b) => {
    if (a.is_current !== b.is_current) {
      return a.is_current ? -1 : 1;
    }
    const ta = Date.parse(a.last_used_at || a.created_at || "") || 0;
    const tb = Date.parse(b.last_used_at || b.created_at || "") || 0;
    return tb - ta;
  });
}
