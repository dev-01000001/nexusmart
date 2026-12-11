// Lightweight runtime URL/image safety validators (SSRF + SVG + protocol defense).
// Split from templateValidator.ts so client components rendering images do not pull
// the full 2,000-line JSON template validator into storefront First Load JS.

export const MAX_URL_LENGTH = 500;

const CONTROL_CHAR_NO_NL_RE = /[\u0000-\u001F\u007F]/;
const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const DECIMAL_OR_HEX_IP_RE = /^(?:0x[0-9a-f]+|0[0-7]+|\d+)$/i;

export function isPrivateOrInternalHost(rawHost: string): boolean {
  let host = rawHost.trim().toLowerCase();
  if (!host) return true;
  if (host.startsWith("[") && host.endsWith("]")) {
    host = host.slice(1, -1);
  }
  host = host.replace(/\.+$/, "");
  if (!host) return true;

  // Reject any IPv6 literal (including ::1, ::ffff:127.0.0.1, fe80::, fc00::/7)
  if (host.includes(":")) return true;

  // Reject localhost and internal/reserved suffixes
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".localdomain") ||
    host.endsWith(".home.arpa") ||
    host === "metadata.google.internal"
  ) {
    return true;
  }

  // Reject single-label hostnames or integer/hex/octal IP encodings (e.g. 2130706433, 0x7f000001)
  if (!host.includes(".") || DECIMAL_OR_HEX_IP_RE.test(host)) {
    return true;
  }

  // Reject any IPv4 literal (public or private) on image URLs to eliminate SSRF IP tricks
  const ipv4 = IPV4_RE.exec(host);
  if (ipv4) {
    return true;
  }

  // Reject numeric-only labels (e.g. 0177.0.0.1 or 127.1)
  const parts = host.split(".");
  if (parts.every((p) => DECIMAL_OR_HEX_IP_RE.test(p))) {
    return true;
  }

  return false;
}

function isSvgUrl(raw: string): boolean {
  const lower = raw.toLowerCase();
  if (lower.includes("image/svg") || lower.includes("svg+xml")) return true;

  let decoded = lower;
  try {
    decoded = decodeURIComponent(lower);
  } catch {
    // Keep raw lower if malformed percent-encoding
  }
  if (decoded.includes("image/svg") || decoded.includes("svg+xml")) return true;

  const withoutHash = decoded.split("#")[0] ?? decoded;
  const pathOnly = (withoutHash.split("?")[0] ?? withoutHash).trim();
  if (pathOnly.endsWith(".svg") || pathOnly.endsWith(".svgz")) return true;

  return false;
}

/** Validates CTA/navigation href (empty, single-slash relative `/...`, or `https://...`). */
export function validateSafeHrefStrict(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === "") return null;
  if (typeof raw !== "string") return "Đường dẫn phải là chuỗi ký tự.";
  if (raw.length > MAX_URL_LENGTH) return `Đường dẫn tối đa ${MAX_URL_LENGTH} ký tự.`;
  if (CONTROL_CHAR_NO_NL_RE.test(raw) || raw.includes("\\")) {
    return "Đường dẫn chứa ký tự điều khiển hoặc dấu \\ không được phép.";
  }
  const s = raw.trim();
  if (!s) return null;
  if (/\s/.test(s)) return "Đường dẫn không được chứa khoảng trắng.";

  const lower = s.toLowerCase();
  for (const bad of ["javascript:", "data:", "vbscript:", "http:", "file:", "blob:", "ftp:"]) {
    if (lower.startsWith(bad)) {
      return `Giao thức ${bad} bị chặn vì lý do bảo mật.`;
    }
  }
  if (s.startsWith("/")) {
    if (s.startsWith("//")) return "Không cho phép đường dẫn dạng //.";
    return null;
  }
  try {
    const parsed = new URL(s);
    if (parsed.protocol !== "https:" || !parsed.hostname || parsed.username || parsed.password) {
      return "Chỉ chấp nhận đường dẫn nội bộ (/) hoặc https:// hợp lệ.";
    }
    return null;
  } catch {
    return "Đường dẫn không hợp lệ.";
  }
}

/** Validates image URL with SVG blocking and SSRF defense. */
export function validateImageUrlStrict(raw: unknown, required = false): string | null {
  if (raw === undefined || raw === null || raw === "") {
    return required ? "Đường dẫn ảnh là bắt buộc." : null;
  }
  if (typeof raw !== "string") return "Đường dẫn ảnh phải là chuỗi ký tự.";
  const hrefErr = validateSafeHrefStrict(raw);
  if (hrefErr) return hrefErr;

  const s = raw.trim();
  if (!s) return required ? "Đường dẫn ảnh là bắt buộc." : null;

  if (isSvgUrl(s)) {
    return "Không cho phép ảnh định dạng SVG (.svg/.svgz) để chống XSS.";
  }

  if (!s.startsWith("/")) {
    try {
      const parsed = new URL(s);
      if (isPrivateOrInternalHost(parsed.hostname)) {
        return "URL ảnh trỏ tới địa chỉ nội bộ/IP không được phép (chống SSRF).";
      }
    } catch {
      return "Đường dẫn ảnh không hợp lệ.";
    }
  }
  return null;
}

/** Defensive runtime sanitizer for image URLs in React renderers. */
export function sanitizeSafeImageUrl(raw: string | undefined | null): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  return validateImageUrlStrict(trimmed, false) === null ? trimmed : "";
}
