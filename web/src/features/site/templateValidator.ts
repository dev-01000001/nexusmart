// Zero-dependency strict validator, line/column JSON source mapper, XSS/SSRF/SVG defense,
// and lossless v1 -> v2 converter for Declarative Theme JSON v2 (ADR-0001).
// Pure TS (zero DOM/Node-only APIs) — safe for RSC, client components, and Node 22 unit tests.

import {
  ALLOWED_NAVIGATION_LINK_KINDS,
  ALLOWED_SITE_FONTS,
  DEFAULT_SITE_THEME,
  type SiteFontFamily,
  type SiteFooterColumn,
  type SiteNavigationConfig,
  type SiteNavigationLink,
  type SiteNavigationLinkKind,
  type SiteSeoConfig,
} from "../../lib/site/types.ts";
import { checkThemeContrast, isValidHexColor } from "../../lib/site/theme.ts";
import {
  ALLOWED_ARCHETYPES,
  ALLOWED_BLOCK_TYPES,
  ALLOWED_CARD_STYLES,
  ALLOWED_CART_LAYOUTS,
  ALLOWED_CATALOG_LAYOUTS,
  ALLOWED_CONTAINER_WIDTHS,
  ALLOWED_DENSITIES,
  ALLOWED_FOOTER_STYLES,
  ALLOWED_HEADER_STYLES,
  ALLOWED_INFO_LAYOUTS,
  ALLOWED_PDP_GALLERY_STYLES,
  ALLOWED_PDP_LAYOUTS,
  ALLOWED_RADII,
  ALLOWED_SECTION_PADDINGS,
  ALLOWED_SECTION_SURFACES,
  ALLOWED_V2_SECTION_TYPES,
  MAX_BLOCKS_PER_SECTION,
  MAX_CONFIG_BYTES,
  MAX_HOME_SECTIONS,
  MAX_JSON_DEPTH,
  MAX_PAGE_SECTIONS,
  MAX_TOTAL_SECTIONS,
  MIN_WCAG_CONTRAST,
  SECTION_VARIANTS_BY_TYPE,
  SITE_SCHEMA_VERSION_V2,
  type CartPageConfig,
  type CatalogPageConfig,
  type InfoPageConfig,
  type PdpPageConfig,
  type SectionSettings,
  type SiteBlockType,
  type SiteLayoutConfig,
  type SitePagesConfig,
  type SiteSectionBlock,
  type SiteSectionV2,
  type SiteSectionV2Type,
  type SiteTemplateConfig,
  type SiteThemeV2,
  type TemplateValidationIssue,
  type TemplateValidationResult,
} from "./templateTypes.ts";

import {
  isPrivateOrInternalHost,
  sanitizeSafeImageUrl,
  validateImageUrlStrict,
  validateSafeHrefStrict,
} from "./safeImageUrl.ts";

export {
  isPrivateOrInternalHost,
  sanitizeSafeImageUrl,
  validateImageUrlStrict,
  validateSafeHrefStrict,
} from "./safeImageUrl.ts";

const TEMPLATE_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const CONTROL_CHAR_NO_NL_RE = /[\u0000-\u001F\u007F]/;
const CONTROL_CHAR_ALLOW_NL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

export const ALLOWED_BUILTIN_NAV_TARGETS = [
  "/",
  "/products",
  "/flash-sale",
  "/vouchers",
  "/about",
  "/policies",
  "/track-order",
] as const;

export const MAX_NAV_HEADER_LINKS = 8;
export const MAX_NAV_FOOTER_COLUMNS = 3;
export const MAX_NAV_FOOTER_LINKS_PER_COLUMN = 8;
export const MAX_NAV_ID_RUNES = 64;
export const MAX_NAV_LABEL_RUNES = 40;
export const MAX_NAV_COLUMN_TITLE_RUNES = 40;
export const MAX_NAV_SLUG_LENGTH = 80;
export const MAX_SEO_META_TITLE_RUNES = 70;
export const MAX_SEO_META_DESC_RUNES = 160;

const NAV_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SHOP_MEDIA_FILE_RE = /^[0-9a-f]{64}\.(jpg|png|webp)$/;

// Explicit save-time XSS, style injection, and SVG payload patterns.
const UNSAFE_TEXT_PATTERNS: ReadonlyArray<{ re: RegExp; reason: string }> = [
  { re: /<\s*\/?\s*script\b/i, reason: "chứa đoạn lệnh không an toàn" },
  { re: /<\s*\/?\s*style\b/i, reason: "chứa mã định dạng không được phép" },
  { re: /<\s*\/?\s*svg\b/i, reason: "chứa mã đồ họa nhúng không được phép" },
  {
    re: /<\s*\/?\s*(iframe|object|embed|link|meta)\b/i,
    reason: "chứa mã nhúng không an toàn",
  },
  { re: /\bon[a-z]{2,20}\s*=/i, reason: "chứa mã xử lý sự kiện không an toàn" },
  {
    re: /\b(javascript|vbscript)\s*:/i,
    reason: "chứa liên kết thực thi mã không an toàn",
  },
  { re: /\bdata\s*:/i, reason: "chứa dữ liệu nhúng trực tiếp không được phép" },
  { re: /\bexpression\s*\(/i, reason: "chứa biểu thức định dạng không an toàn" },
  { re: /\burl\s*\(/i, reason: "chứa liên kết định dạng không được phép" },
  { re: /@import\b/i, reason: "chứa lệnh nhúng định dạng không được phép" },
  { re: /-moz-binding\b/i, reason: "chứa thuộc tính định dạng không an toàn" },
];

export interface SourceLoc {
  line: number;
  column: number;
}

interface ParsedJsonWithLocations {
  ok: boolean;
  value: unknown;
  locations: Map<string, SourceLoc>;
  issues: TemplateValidationIssue[];
}

function offsetToLoc(src: string, offset: number): SourceLoc {
  const clamped = Math.max(0, Math.min(offset, src.length));
  let line = 1;
  let col = 1;
  for (let i = 0; i < clamped; i++) {
    if (src.charCodeAt(i) === 10) {
      line++;
      col = 1;
    } else {
      col++;
    }
  }
  return { line, column: col };
}

/**
 * Recursive-descent JSON parser (RFC 8259) that simultaneously:
 * 1. Records exact (line, column) for every JSON path (e.g. `sections[0].props.title`).
 * 2. Enforces MAX_JSON_DEPTH (<= 8) pre-validation.
 * 3. Rejects duplicate object keys (preventing Go/JS parser smuggling).
 * 4. Reports exact (line, column) on syntax errors.
 */
export function parseJsonWithLocations(src: string): ParsedJsonWithLocations {
  const locations = new Map<string, SourceLoc>();
  const issues: TemplateValidationIssue[] = [];
  const len = src.length;
  let pos = 0;

  const byteLen = new TextEncoder().encode(src).length;
  if (byteLen > MAX_CONFIG_BYTES) {
    return {
      ok: false,
      value: null,
      locations,
      issues: [
        {
          path: "$",
          line: 1,
          column: 1,
          code: "CONFIG_TOO_LARGE",
          message: `Mã cấu hình vượt quá giới hạn tối đa ${Math.round(MAX_CONFIG_BYTES / 1024)} KB (hiện khoảng ${Math.ceil(byteLen / 1024)} KB). Vui lòng rút gọn bớt nội dung rồi lưu lại.`,
        },
      ],
    };
  }

  function skipWs(): void {
    while (pos < len) {
      const c = src.charCodeAt(pos);
      if (c === 32 || c === 9 || c === 10 || c === 13) pos++;
      else break;
    }
  }

  function fail(path: string, code: string, message: string, at = pos): never {
    const loc = offsetToLoc(src, at);
    issues.push({ path, line: loc.line, column: loc.column, code, message });
    throw new Error(code);
  }

  function parseString(path: string): string {
    const start = pos;
    if (src.charCodeAt(pos) !== 34) fail(path, "JSON_SYNTAX", "Thiếu dấu ngoặc kép mở chuỗi.");
    pos++;
    let out = "";
    while (pos < len) {
      const ch = src.charCodeAt(pos);
      if (ch === 34) {
        pos++;
        return out;
      }
      if (ch < 0x20) {
        fail(
          path,
          "JSON_SYNTAX",
          "Chuỗi văn bản trong mã cấu hình chứa ký tự điều khiển không hợp lệ. Vui lòng xóa ký tự xuống dòng hoặc ký tự đặc biệt thừa."
        );
      }
      if (ch === 92) {
        pos++;
        if (pos >= len) {
          fail(
            path,
            "JSON_SYNTAX",
            "Chuỗi văn bản trong mã cấu hình kết thúc đột ngột sau dấu \\. Vui lòng hoàn thiện ký tự sau dấu \\ và đóng dấu ngoặc kép."
          );
        }
        const esc = src[pos++];
        switch (esc) {
          case '"':
            out += '"';
            break;
          case "\\":
            out += "\\";
            break;
          case "/":
            out += "/";
            break;
          case "b":
            out += "\b";
            break;
          case "f":
            out += "\f";
            break;
          case "n":
            out += "\n";
            break;
          case "r":
            out += "\r";
            break;
          case "t":
            out += "\t";
            break;
          case "u": {
            const hex = src.slice(pos, pos + 4);
            if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
              fail(path, "JSON_SYNTAX", "Mã thoát \\uXXXX không hợp lệ.", pos - 2);
            }
            out += String.fromCharCode(Number.parseInt(hex, 16));
            pos += 4;
            break;
          }
          default:
            fail(path, "JSON_SYNTAX", `Ký tự thoát \\${esc} không hợp lệ.`, pos - 2);
        }
      } else {
        out += src[pos++];
      }
    }
    fail(
      path,
      "JSON_SYNTAX",
      'Chuỗi văn bản trong mã cấu hình chưa đóng dấu ngoặc kép. Vui lòng thêm dấu " ở cuối chuỗi.',
      start
    );
  }

  function parseNumber(path: string): number {
    const start = pos;
    if (src[pos] === "-") pos++;
    if (pos >= len) {
      fail(
        path,
        "JSON_SYNTAX",
        "Giá trị số trong mã cấu hình không hợp lệ. Vui lòng nhập một số đúng định dạng.",
        start
      );
    }
    if (src[pos] === "0") {
      pos++;
    } else if (src[pos] >= "1" && src[pos] <= "9") {
      while (pos < len && src[pos] >= "0" && src[pos] <= "9") pos++;
    } else {
      fail(
        path,
        "JSON_SYNTAX",
        "Giá trị số trong mã cấu hình không hợp lệ. Vui lòng nhập một số đúng định dạng.",
        start
      );
    }
    if (src[pos] === ".") {
      pos++;
      if (pos >= len || src[pos] < "0" || src[pos] > "9") {
        fail(
          path,
          "JSON_SYNTAX",
          "Phần thập phân của giá trị số trong mã cấu hình không hợp lệ. Vui lòng nhập chữ số sau dấu chấm.",
          start
        );
      }
      while (pos < len && src[pos] >= "0" && src[pos] <= "9") pos++;
    }
    if (src[pos] === "e" || src[pos] === "E") {
      pos++;
      if (src[pos] === "+" || src[pos] === "-") pos++;
      if (pos >= len || src[pos] < "0" || src[pos] > "9") {
        fail(
          path,
          "JSON_SYNTAX",
          "Giá trị số dạng lũy thừa trong mã cấu hình không hợp lệ. Vui lòng kiểm tra và nhập lại số hợp lệ.",
          start
        );
      }
      while (pos < len && src[pos] >= "0" && src[pos] <= "9") pos++;
    }
    const num = Number(src.slice(start, pos));
    if (!Number.isFinite(num)) fail(path, "JSON_SYNTAX", "Giá trị số không hữu hạn.", start);
    return num;
  }

  function parseValue(path: string, depth: number): unknown {
    skipWs();
    if (pos >= len) {
      fail(
        path,
        "JSON_SYNTAX",
        "Mã cấu hình bị thiếu nội dung ở cuối. Vui lòng kiểm tra và bổ sung phần còn thiếu."
      );
    }
    const start = pos;
    locations.set(path, offsetToLoc(src, start));
    const ch = src[pos];

    if (ch === "{") {
      const nextDepth = depth + 1;
      if (nextDepth > MAX_JSON_DEPTH) {
        fail(
          path,
          "MAX_DEPTH_EXCEEDED",
          `Mã cấu hình lồng quá nhiều cấp (tối đa ${MAX_JSON_DEPTH} cấp). Vui lòng rút gọn bớt các nhóm lồng nhau.`,
          start
        );
      }
      pos++;
      skipWs();
      const obj: Record<string, unknown> = {};
      if (src[pos] === "}") {
        pos++;
        return obj;
      }
      const seenKeys = new Set<string>();
      while (true) {
        skipWs();
        const keyStart = pos;
        if (src[pos] !== '"') {
          fail(
            path,
            "JSON_SYNTAX",
            'Tên mục trong mã cấu hình phải nằm trong dấu ngoặc kép. Vui lòng bọc tên mục bằng dấu "...".'
          );
        }
        const key = parseString(path);
        const childPath = path === "$" ? key : `${path}.${key}`;
        if (seenKeys.has(key)) {
          const loc = offsetToLoc(src, keyStart);
          issues.push({
            path: childPath,
            line: loc.line,
            column: loc.column,
            code: "DUPLICATE_KEY",
            message: `Mục "${key}" bị trùng lặp trong cùng một nhóm của mã cấu hình. Vui lòng xóa mục bị lặp.`,
          });
        }
        seenKeys.add(key);
        skipWs();
        if (src[pos] !== ":") fail(childPath, "JSON_SYNTAX", `Thiếu dấu ':' sau khóa "${key}".`);
        pos++;
        const val = parseValue(childPath, nextDepth);
        locations.set(childPath, offsetToLoc(src, keyStart));
        obj[key] = val;
        skipWs();
        if (src[pos] === ",") {
          pos++;
          continue;
        }
        if (src[pos] === "}") {
          pos++;
          return obj;
        }
        fail(
          path,
          "JSON_SYNTAX",
          "Thiếu dấu ',' hoặc '}' trong một nhóm của mã cấu hình. Vui lòng bổ sung dấu ngăn cách hoặc dấu đóng ngoặc."
        );
      }
    }

    if (ch === "[") {
      const nextDepth = depth + 1;
      if (nextDepth > MAX_JSON_DEPTH) {
        fail(
          path,
          "MAX_DEPTH_EXCEEDED",
          `Mã cấu hình lồng quá nhiều cấp (tối đa ${MAX_JSON_DEPTH} cấp). Vui lòng rút gọn bớt các nhóm lồng nhau.`,
          start
        );
      }
      pos++;
      skipWs();
      const arr: unknown[] = [];
      if (src[pos] === "]") {
        pos++;
        return arr;
      }
      let idx = 0;
      while (true) {
        const childPath = `${path}[${idx}]`;
        arr.push(parseValue(childPath, nextDepth));
        idx++;
        skipWs();
        if (src[pos] === ",") {
          pos++;
          continue;
        }
        if (src[pos] === "]") {
          pos++;
          return arr;
        }
        fail(
          path,
          "JSON_SYNTAX",
          "Thiếu dấu ',' hoặc ']' trong danh sách của mã cấu hình. Vui lòng bổ sung dấu ngăn cách hoặc dấu đóng ngoặc."
        );
      }
    }

    if (ch === '"') return parseString(path);
    if (ch === "-" || (ch >= "0" && ch <= "9")) return parseNumber(path);
    if (src.startsWith("true", pos)) {
      pos += 4;
      return true;
    }
    if (src.startsWith("false", pos)) {
      pos += 5;
      return false;
    }
    if (src.startsWith("null", pos)) {
      pos += 4;
      return null;
    }
    fail(
      path,
      "JSON_SYNTAX",
      `Ký tự "${ch}" không hợp lệ trong mã cấu hình. Vui lòng xóa hoặc sửa lại cú pháp tại vị trí này.`
    );
  }

  try {
    const value = parseValue("$", 0);
    skipWs();
    if (pos < len) {
      const loc = offsetToLoc(src, pos);
      issues.push({
        path: "$",
        line: loc.line,
        column: loc.column,
        code: "TRAILING_TOKEN",
        message: "Có nội dung thừa sau phần kết thúc của mã cấu hình. Vui lòng xóa phần dư ở cuối.",
      });
    }
    return { ok: issues.length === 0, value, locations, issues };
  } catch {
    return { ok: false, value: null, locations, issues };
  }
}

export function checkUnsafeText(raw: string): string | null {
  for (const { re, reason } of UNSAFE_TEXT_PATTERNS) {
    if (re.test(raw)) return reason;
  }
  return null;
}

/** Validates an external navigation URL (https:// only, no userinfo, no SSRF/private/IP host). */
export function validateExternalNavUrlStrict(raw: unknown): string | null {
  if (typeof raw !== "string") return "Đường dẫn ngoài phải là chuỗi ký tự.";
  const s = raw.trim();
  if (!s) return "Đường dẫn ngoài là bắt buộc.";
  const hrefErr = validateSafeHrefStrict(raw);
  if (hrefErr) return hrefErr;
  if (s.startsWith("/")) {
    return "Liên kết ngoài phải bắt đầu bằng https://.";
  }
  try {
    const parsed = new URL(s);
    if (parsed.protocol !== "https:" || !parsed.hostname || parsed.username || parsed.password) {
      return "Liên kết ngoài chỉ chấp nhận https:// hợp lệ và không chứa thông tin đăng nhập.";
    }
    if (isPrivateOrInternalHost(parsed.hostname)) {
      return "Liên kết ngoài không được trỏ tới địa chỉ mạng nội bộ. Vui lòng dùng đường dẫn công khai bắt đầu bằng https://.";
    }
    return null;
  } catch {
    return "Đường dẫn ngoài không hợp lệ.";
  }
}

/**
 * Enforces `/media/shops/<own_shop_id>/<64-hex>.(jpg|png|webp)` ownership whenever an image URL
 * points into `/media/shops/`, matching Go `ValidateShopMediaOwnership`.
 */
export function validateShopMediaOwnership(raw: string, shopId: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  let path = s;
  let hasQueryOrFragment = false;
  if (!s.startsWith("/")) {
    try {
      const parsed = new URL(s);
      path = parsed.pathname;
      hasQueryOrFragment = Boolean(parsed.search || parsed.hash);
    } catch {
      return "Đường dẫn ảnh không hợp lệ.";
    }
  }
  let decoded = path;
  for (let i = 0; i < 3; i++) {
    try {
      const next = decodeURIComponent(decoded);
      if (next === decoded) break;
      decoded = next;
    } catch {
      return "Đường dẫn ảnh chứa mã hóa không hợp lệ.";
    }
  }
  if (decoded.includes("..") || decoded.includes("//") || decoded.includes("\\")) {
    return 'Đường dẫn ảnh không được chứa "..", "//" hoặc "\\".';
  }
  if (!decoded.toLowerCase().startsWith("/media/shops/")) {
    return null;
  }
  const owner = shopId.trim().toLowerCase();
  if (!path.startsWith("/media/shops/") || !owner || hasQueryOrFragment || /[%?#;]/.test(path)) {
    return "Ảnh phải thuộc thư viện ảnh của cửa hàng. Vui lòng chọn ảnh trong thư viện hoặc tải ảnh lên.";
  }
  const rest = path.slice("/media/shops/".length);
  const slashIdx = rest.indexOf("/");
  if (slashIdx <= 0) {
    return "Ảnh phải thuộc thư viện ảnh của cửa hàng. Vui lòng chọn ảnh trong thư viện hoặc tải ảnh lên.";
  }
  const mediaShopId = rest.slice(0, slashIdx);
  const filename = rest.slice(slashIdx + 1);
  if (mediaShopId !== owner || !SHOP_MEDIA_FILE_RE.test(filename)) {
    return "Ảnh phải thuộc thư viện ảnh của cửa hàng. Vui lòng chọn ảnh trong thư viện hoặc tải ảnh lên.";
  }
  return null;
}

/**
 * Resolves a validated `SiteNavigationLink` into its public storefront `href` and external flag.
 * Returns `null` if the link fails defensive runtime checks.
 */
export function resolveNavigationLinkHref(
  link: Pick<SiteNavigationLink, "kind" | "target">
): { href: string; external: boolean } | null {
  const kind = typeof link.kind === "string" ? link.kind.trim() : "";
  const target = typeof link.target === "string" ? link.target.trim() : "";
  if (!target || CONTROL_CHAR_NO_NL_RE.test(target)) return null;

  switch (kind) {
    case "builtin":
      if ((ALLOWED_BUILTIN_NAV_TARGETS as readonly string[]).includes(target)) {
        return { href: target, external: false };
      }
      return null;
    case "page":
      if (target.length > MAX_NAV_SLUG_LENGTH || !NAV_SLUG_RE.test(target)) return null;
      if (target === "about") return { href: "/about", external: false };
      if (target === "policies") return { href: "/policies", external: false };
      return { href: `/pages/${encodeURIComponent(target)}`, external: false };
    case "collection":
      if (target.length > MAX_NAV_SLUG_LENGTH || !NAV_SLUG_RE.test(target)) return null;
      return { href: `/collections/${encodeURIComponent(target)}`, external: false };
    case "product":
      if (target.length > MAX_NAV_SLUG_LENGTH || !NAV_SLUG_RE.test(target)) return null;
      return { href: `/products/${encodeURIComponent(target)}`, external: false };
    case "external":
      if (validateExternalNavUrlStrict(target) !== null) return null;
      return { href: target, external: true };
    default:
      return null;
  }
}

/**
 * Resolves the CTA href for a storefront `collection` section:
 * links to `/collections/<slug>` only when the server confirmed the collection exists and is
 * publicly visible (present as an array in `collectionProductsBySlug`); otherwise falls back to
 * `category_slug` (`/products?cat=...`) or `/products`.
 */
export function resolveCollectionSectionHref(
  collectionSlug: string | undefined,
  categorySlug: string | undefined,
  collectionProductsBySlug?: Record<string, readonly unknown[]>
): string {
  const cleanCol = (collectionSlug ?? "").trim();
  if (cleanCol && collectionProductsBySlug) {
    const cleanColLower = cleanCol.toLowerCase();
    if (
      Object.prototype.hasOwnProperty.call(collectionProductsBySlug, cleanCol) &&
      Array.isArray(collectionProductsBySlug[cleanCol])
    ) {
      return `/collections/${encodeURIComponent(cleanCol)}`;
    }
    if (
      Object.prototype.hasOwnProperty.call(collectionProductsBySlug, cleanColLower) &&
      Array.isArray(collectionProductsBySlug[cleanColLower])
    ) {
      return `/collections/${encodeURIComponent(cleanColLower)}`;
    }
  }
  const cleanCat = (categorySlug ?? "").trim();
  if (cleanCat) {
    return `/products?cat=${encodeURIComponent(cleanCat)}`;
  }
  return "/products";
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function createDefaultLayoutConfig(): SiteLayoutConfig {
  return {
    archetype: "classic",
    header_style: "minimal-split",
    footer_style: "minimal-row",
    container_width: "standard",
    card_style: "minimal",
    show_announcement: false,
    announcement_text: "",
    slots: {
      search: true,
      chat: true,
      assistant: true,
    },
  };
}

export function createDefaultPagesConfig(): SitePagesConfig {
  return {
    catalog: {
      layout: "top-bar",
      columns: 4,
      show_filters: true,
      show_search: true,
      show_sku_matrix: false,
      intro_title: "",
      intro_subtitle: "",
      sections: [],
    },
    pdp: {
      layout: "classic-split",
      gallery_style: "thumbnails",
      show_vouchers: true,
      show_sku_table: false,
      show_story_band: true,
      show_related: true,
      sections: [],
    },
    cart: {
      layout: "split-summary",
      show_vouchers: true,
      show_addons: true,
      trust_note: "",
      sections: [],
    },
    info: {
      layout: "split-hero",
      show_factory_profile: true,
      show_toc: false,
      show_showcase: true,
      sections: [],
    },
  };
}

/**
 * Strict schema + security validator for Declarative Theme JSON v2 with exact line/column diagnostics.
 * Accepts either a raw JSON string (giving real line/column numbers) or a JS object.
 */
export function validateSiteTemplateJson(input: string | unknown): TemplateValidationResult {
  let rootVal: unknown;
  let locations = new Map<string, SourceLoc>();
  const issues: TemplateValidationIssue[] = [];

  if (typeof input === "string") {
    const parsed = parseJsonWithLocations(input);
    locations = parsed.locations;
    issues.push(...parsed.issues);
    if (!parsed.ok) {
      return { ok: false, config: null, issues };
    }
    rootVal = parsed.value;
  } else {
    const serialized = JSON.stringify(input, null, 2);
    if (!serialized) {
      return {
        ok: false,
        config: null,
        issues: [
          { path: "$", line: 1, column: 1, code: "INVALID_JSON", message: "Cấu hình rỗng." },
        ],
      };
    }
    return validateSiteTemplateJson(serialized);
  }

  function locOf(path: string): SourceLoc {
    return locations.get(path) ?? locations.get("$") ?? { line: 1, column: 1 };
  }

  function addIssue(path: string, code: string, message: string): void {
    const loc = locOf(path);
    issues.push({ path, line: loc.line, column: loc.column, code, message });
  }

  function checkAllowedKeys(
    obj: Record<string, unknown>,
    path: string,
    allowed: readonly string[]
  ): void {
    const set = new Set(allowed);
    for (const k of Object.keys(obj)) {
      if (!set.has(k)) {
        const childPath = path === "$" ? k : `${path}.${k}`;
        addIssue(
          childPath,
          "UNKNOWN_FIELD",
          `Mục "${k}" không được hỗ trợ trong mã cấu hình. Vui lòng xóa mục này.`
        );
      }
    }
  }

  function checkText(
    val: unknown,
    path: string,
    minLen: number,
    maxLen: number,
    allowNewlines: boolean
  ): string {
    if (val === undefined) {
      if (minLen > 0) addIssue(path, "REQUIRED", "Trường văn bản này là bắt buộc.");
      return "";
    }
    if (typeof val !== "string") {
      addIssue(path, "INVALID_TYPE", "Giá trị phải là chuỗi văn bản.");
      return "";
    }
    const ctrlRe = allowNewlines ? CONTROL_CHAR_ALLOW_NL_RE : CONTROL_CHAR_NO_NL_RE;
    if (ctrlRe.test(val)) {
      addIssue(path, "INVALID_CHARS", "Chuỗi chứa ký tự điều khiển không hợp lệ.");
      return "";
    }
    const unsafe = checkUnsafeText(val);
    if (unsafe) {
      addIssue(
        path,
        "XSS_REJECTED",
        `Nội dung bị từ chối vì ${unsafe}. Vui lòng xóa phần mã này và chỉ nhập văn bản thuần.`
      );
      return "";
    }
    const trimmed = val.trim();
    const chars = Array.from(trimmed).length;
    if (chars < minLen) {
      addIssue(path, "TOO_SHORT", `Cần tối thiểu ${minLen} ký tự.`);
    } else if (chars > maxLen) {
      addIssue(path, "TOO_LONG", `Vượt quá giới hạn tối đa ${maxLen} ký tự.`);
    }
    return trimmed;
  }

  function checkEnum<T extends string>(
    val: unknown,
    path: string,
    allowed: readonly T[],
    fallback: T,
    required = false
  ): T {
    if (val === undefined || val === "") {
      if (required && !allowed.includes("" as T)) {
        addIssue(
          path,
          "REQUIRED",
          `Cần chọn một trong các giá trị: ${allowed.filter(Boolean).join(", ")}.`
        );
      }
      return fallback;
    }
    if (typeof val !== "string" || !allowed.includes(val as T)) {
      addIssue(
        path,
        "INVALID_ENUM",
        `Giá trị "${String(val)}" không hợp lệ. Chỉ chấp nhận: ${allowed.filter(Boolean).join(", ")}.`
      );
      return fallback;
    }
    return val as T;
  }

  function checkBool(val: unknown, path: string, fallback: boolean): boolean {
    if (val === undefined) return fallback;
    if (typeof val !== "boolean") {
      addIssue(path, "INVALID_TYPE", "Giá trị phải là true hoặc false.");
      return fallback;
    }
    return val;
  }

  function checkInt(
    val: unknown,
    path: string,
    min: number,
    max: number,
    fallback: number
  ): number {
    if (val === undefined) return fallback;
    if (typeof val !== "number" || !Number.isInteger(val)) {
      addIssue(path, "INVALID_TYPE", "Giá trị phải là số nguyên.");
      return fallback;
    }
    if (val < min || val > max) {
      addIssue(path, "OUT_OF_RANGE", `Giá trị phải nằm trong khoảng từ ${min} đến ${max}.`);
      return fallback;
    }
    return val;
  }

  function validateBlock(raw: unknown, path: string): SiteSectionBlock | null {
    if (!isRecord(raw)) {
      addIssue(
        path,
        "INVALID_TYPE",
        "Mỗi thành phần phải là một nhóm cấu hình hợp lệ (bọc trong dấu {...}). Vui lòng kiểm tra lại định dạng."
      );
      return null;
    }
    checkAllowedKeys(raw, path, ["id", "type", "props"]);
    const id = checkText(raw.id, `${path}.id`, 1, 64, false);
    const type = checkEnum<SiteBlockType>(
      raw.type,
      `${path}.type`,
      ALLOWED_BLOCK_TYPES,
      "paragraph",
      true
    );
    if (!isRecord(raw.props)) {
      addIssue(
        `${path}.props`,
        "INVALID_TYPE",
        "Phần nội dung của thành phần phải là một nhóm cấu hình hợp lệ (bọc trong dấu {...}). Vui lòng kiểm tra lại."
      );
      return null;
    }
    const p = raw.props;
    const pp = `${path}.props`;

    switch (type) {
      case "heading": {
        checkAllowedKeys(p, pp, ["text", "level"]);
        const text = checkText(p.text, `${pp}.text`, 1, 120, false);
        const level = checkEnum(p.level, `${pp}.level`, ["", "h2", "h3"] as const, "h3");
        return { id, type, props: { text, level } };
      }
      case "paragraph": {
        checkAllowedKeys(p, pp, ["text"]);
        const text = checkText(p.text, `${pp}.text`, 1, 800, true);
        return { id, type, props: { text } };
      }
      case "badge": {
        checkAllowedKeys(p, pp, ["label", "tone"]);
        const label = checkText(p.label, `${pp}.label`, 1, 48, false);
        const tone = checkEnum(
          p.tone,
          `${pp}.tone`,
          ["", "neutral", "accent", "band"] as const,
          "neutral"
        );
        return { id, type, props: { label, tone } };
      }
      case "cta": {
        checkAllowedKeys(p, pp, ["label", "href", "style"]);
        const label = checkText(p.label, `${pp}.label`, 1, 48, false);
        const hrefErr = validateSafeHrefStrict(p.href);
        if (hrefErr) addIssue(`${pp}.href`, "UNSAFE_URL", hrefErr);
        const href = typeof p.href === "string" ? p.href.trim() : "";
        if (!href) {
          addIssue(
            `${pp}.href`,
            "REQUIRED",
            "Thiếu đường dẫn cho nút hành động. Vui lòng nhập đường dẫn nội bộ (/) hoặc liên kết https://."
          );
        }
        const style = checkEnum(
          p.style,
          `${pp}.style`,
          ["", "primary", "secondary", "link"] as const,
          "primary"
        );
        return { id, type, props: { label, href, style } };
      }
      case "image": {
        checkAllowedKeys(p, pp, ["image_url", "alt", "caption", "aspect"]);
        const imgErr = validateImageUrlStrict(p.image_url, true);
        if (imgErr) addIssue(`${pp}.image_url`, "UNSAFE_IMAGE_URL", imgErr);
        const image_url = typeof p.image_url === "string" ? p.image_url.trim() : "";
        const alt = checkText(p.alt, `${pp}.alt`, 0, 140, false);
        const caption = checkText(p.caption, `${pp}.caption`, 0, 200, false);
        const aspect = checkEnum(
          p.aspect,
          `${pp}.aspect`,
          ["", "16:9", "4:3", "3:4", "1:1"] as const,
          "4:3"
        );
        return { id, type, props: { image_url, alt, caption, aspect } };
      }
      case "stat": {
        checkAllowedKeys(p, pp, ["value", "label", "note"]);
        const value = checkText(p.value, `${pp}.value`, 1, 32, false);
        const label = checkText(p.label, `${pp}.label`, 1, 60, false);
        const note = checkText(p.note, `${pp}.note`, 0, 140, false);
        return { id, type, props: { value, label, note } };
      }
      case "policy": {
        checkAllowedKeys(p, pp, ["heading", "detail"]);
        const heading = checkText(p.heading, `${pp}.heading`, 1, 80, false);
        const detail = checkText(p.detail, `${pp}.detail`, 1, 400, true);
        return { id, type, props: { heading, detail } };
      }
      case "quote": {
        checkAllowedKeys(p, pp, ["body", "author", "role"]);
        const body = checkText(p.body, `${pp}.body`, 1, 400, true);
        const author = checkText(p.author, `${pp}.author`, 1, 80, false);
        const role = checkText(p.role, `${pp}.role`, 0, 80, false);
        return { id, type, props: { body, author, role } };
      }
      case "feature": {
        checkAllowedKeys(p, pp, ["title", "detail", "tag"]);
        const title = checkText(p.title, `${pp}.title`, 1, 80, false);
        const detail = checkText(p.detail, `${pp}.detail`, 1, 300, true);
        const tag = checkText(p.tag, `${pp}.tag`, 0, 40, false);
        return { id, type, props: { title, detail, tag } };
      }
    }
  }

  function validateSection(raw: unknown, path: string): SiteSectionV2 | null {
    if (!isRecord(raw)) {
      addIssue(
        path,
        "INVALID_TYPE",
        "Mỗi khối nội dung phải là một nhóm cấu hình hợp lệ (bọc trong dấu {...}). Vui lòng kiểm tra lại định dạng."
      );
      return null;
    }
    checkAllowedKeys(raw, path, [
      "id",
      "type",
      "visible",
      "variant",
      "settings",
      "props",
      "blocks",
    ]);
    const id = checkText(raw.id, `${path}.id`, 1, 64, false);
    const type = checkEnum<SiteSectionV2Type>(
      raw.type,
      `${path}.type`,
      ALLOWED_V2_SECTION_TYPES,
      "text",
      true
    );
    const visible = checkBool(raw.visible, `${path}.visible`, true);

    const allowedVariants = SECTION_VARIANTS_BY_TYPE[type] ?? [""];
    const variant =
      raw.variant !== undefined
        ? checkEnum(raw.variant, `${path}.variant`, allowedVariants, "")
        : undefined;

    let settings: SectionSettings | undefined;
    if (raw.settings !== undefined) {
      if (!isRecord(raw.settings)) {
        addIssue(
          `${path}.settings`,
          "INVALID_TYPE",
          "Phần tùy chỉnh hiển thị của khối phải là một nhóm cấu hình hợp lệ (bọc trong dấu {...}). Vui lòng kiểm tra lại."
        );
      } else {
        const sp = `${path}.settings`;
        checkAllowedKeys(raw.settings, sp, ["surface", "padding", "columns", "align", "max_items"]);
        settings = {
          surface: checkEnum(raw.settings.surface, `${sp}.surface`, ALLOWED_SECTION_SURFACES, ""),
          padding: checkEnum(raw.settings.padding, `${sp}.padding`, ALLOWED_SECTION_PADDINGS, ""),
          columns: checkInt(raw.settings.columns, `${sp}.columns`, 0, 5, 0),
          align: checkEnum(raw.settings.align, `${sp}.align`, ["", "left", "center"] as const, ""),
          max_items: checkInt(raw.settings.max_items, `${sp}.max_items`, 0, 24, 0),
        };
      }
    }

    let blocks: SiteSectionBlock[] | undefined;
    if (raw.blocks !== undefined) {
      if (!Array.isArray(raw.blocks)) {
        addIssue(
          `${path}.blocks`,
          "INVALID_TYPE",
          "Danh sách thành phần của khối phải được bọc trong dấu [...]. Vui lòng kiểm tra lại."
        );
      } else {
        if (raw.blocks.length > MAX_BLOCKS_PER_SECTION) {
          addIssue(
            `${path}.blocks`,
            "TOO_MANY_BLOCKS",
            `Mỗi khối tối đa ${MAX_BLOCKS_PER_SECTION} thành phần.`
          );
        }
        blocks = [];
        for (let bi = 0; bi < Math.min(raw.blocks.length, MAX_BLOCKS_PER_SECTION); bi++) {
          const blk = validateBlock(raw.blocks[bi], `${path}.blocks[${bi}]`);
          if (blk) blocks.push(blk);
        }
      }
    }

    if (!isRecord(raw.props)) {
      addIssue(
        `${path}.props`,
        "INVALID_TYPE",
        "Phần nội dung của khối phải là một nhóm cấu hình hợp lệ (bọc trong dấu {...}). Vui lòng kiểm tra lại."
      );
      return null;
    }
    const p = raw.props;
    const pp = `${path}.props`;
    const base = {
      id,
      visible,
      ...(variant !== undefined ? { variant } : {}),
      ...(settings !== undefined ? { settings } : {}),
      ...(blocks !== undefined ? { blocks } : {}),
    };

    switch (type) {
      case "hero": {
        checkAllowedKeys(p, pp, [
          "eyebrow",
          "title",
          "subtitle",
          "image_url",
          "cta_label",
          "cta_href",
        ]);
        const imgErr = validateImageUrlStrict(p.image_url, false);
        if (imgErr) addIssue(`${pp}.image_url`, "UNSAFE_IMAGE_URL", imgErr);
        const hrefErr = validateSafeHrefStrict(p.cta_href);
        if (hrefErr) addIssue(`${pp}.cta_href`, "UNSAFE_URL", hrefErr);
        return {
          ...base,
          type,
          props: {
            eyebrow: checkText(p.eyebrow, `${pp}.eyebrow`, 0, 60, false), // taste-skill-ignore: stored template schema field
            title: checkText(p.title, `${pp}.title`, 1, 120, false),
            subtitle: checkText(p.subtitle, `${pp}.subtitle`, 0, 400, true),
            image_url: typeof p.image_url === "string" ? p.image_url.trim() : "",
            cta_label: checkText(p.cta_label, `${pp}.cta_label`, 0, 40, false),
            cta_href: typeof p.cta_href === "string" ? p.cta_href.trim() : "",
          },
        };
      }
      case "featured_products": {
        checkAllowedKeys(p, pp, ["title", "subtitle", "product_ids", "limit"]);
        const product_ids: string[] = [];
        if (p.product_ids !== undefined) {
          if (!Array.isArray(p.product_ids)) {
            addIssue(
              `${pp}.product_ids`,
              "INVALID_TYPE",
              "Danh sách mã sản phẩm nổi bật phải được bọc trong dấu [...]. Vui lòng kiểm tra lại."
            );
          } else {
            if (p.product_ids.length > 12) {
              addIssue(`${pp}.product_ids`, "TOO_MANY_ITEMS", "Chọn tối đa 12 sản phẩm.");
            }
            for (let i = 0; i < Math.min(p.product_ids.length, 12); i++) {
              product_ids.push(
                checkText(p.product_ids[i], `${pp}.product_ids[${i}]`, 1, 64, false)
              );
            }
          }
        }
        return {
          ...base,
          type,
          props: {
            title: checkText(p.title, `${pp}.title`, 1, 120, false),
            subtitle: checkText(p.subtitle, `${pp}.subtitle`, 0, 300, true),
            product_ids,
            limit: checkInt(p.limit, `${pp}.limit`, 0, 12, 8),
          },
        };
      }
      case "collection": {
        checkAllowedKeys(p, pp, [
          "title",
          "subtitle",
          "collection_slug",
          "category_slug",
          "image_url",
          "limit",
        ]);
        const imgErr = validateImageUrlStrict(p.image_url, false);
        if (imgErr) addIssue(`${pp}.image_url`, "UNSAFE_IMAGE_URL", imgErr);
        return {
          ...base,
          type,
          props: {
            title: checkText(p.title, `${pp}.title`, 1, 120, false),
            subtitle: checkText(p.subtitle, `${pp}.subtitle`, 0, 300, true),
            collection_slug: checkText(p.collection_slug, `${pp}.collection_slug`, 0, 80, false),
            category_slug: checkText(p.category_slug, `${pp}.category_slug`, 0, 80, false),
            image_url: typeof p.image_url === "string" ? p.image_url.trim() : "",
            limit: checkInt(p.limit, `${pp}.limit`, 0, 12, 4),
          },
        };
      }
      case "text": {
        checkAllowedKeys(p, pp, ["title", "body", "align"]);
        return {
          ...base,
          type,
          props: {
            title: checkText(p.title, `${pp}.title`, 1, 120, false),
            body: checkText(p.body, `${pp}.body`, 1, 2000, true),
            align: checkEnum(p.align, `${pp}.align`, ["", "left", "center"] as const, ""),
          },
        };
      }
      case "banner": {
        checkAllowedKeys(p, pp, ["title", "subtitle", "image_url", "cta_label", "cta_href"]);
        const imgErr = validateImageUrlStrict(p.image_url, false);
        if (imgErr) addIssue(`${pp}.image_url`, "UNSAFE_IMAGE_URL", imgErr);
        const hrefErr = validateSafeHrefStrict(p.cta_href);
        if (hrefErr) addIssue(`${pp}.cta_href`, "UNSAFE_URL", hrefErr);
        return {
          ...base,
          type,
          props: {
            title: checkText(p.title, `${pp}.title`, 1, 120, false),
            subtitle: checkText(p.subtitle, `${pp}.subtitle`, 0, 300, true),
            image_url: typeof p.image_url === "string" ? p.image_url.trim() : "",
            cta_label: checkText(p.cta_label, `${pp}.cta_label`, 0, 40, false),
            cta_href: typeof p.cta_href === "string" ? p.cta_href.trim() : "",
          },
        };
      }
      case "voucher_strip": {
        checkAllowedKeys(p, pp, ["title", "subtitle", "limit"]);
        return {
          ...base,
          type,
          props: {
            title: checkText(p.title, `${pp}.title`, 1, 120, false),
            subtitle: checkText(p.subtitle, `${pp}.subtitle`, 0, 300, true),
            limit: checkInt(p.limit, `${pp}.limit`, 0, 6, 4),
          },
        };
      }
      case "policies": {
        checkAllowedKeys(p, pp, ["title", "items"]);
        const items: Array<{ heading: string; detail: string }> = [];
        if (!Array.isArray(p.items)) {
          addIssue(
            `${pp}.items`,
            "INVALID_TYPE",
            "Danh sách mục chính sách phải được bọc trong dấu [...]. Vui lòng kiểm tra lại."
          );
        } else {
          if (p.items.length < 1 || p.items.length > 8) {
            addIssue(`${pp}.items`, "INVALID_LENGTH", "Cần từ 1 đến 8 mục chính sách.");
          }
          for (let i = 0; i < Math.min(p.items.length, 8); i++) {
            const it = p.items[i];
            const ip = `${pp}.items[${i}]`;
            if (!isRecord(it)) {
              addIssue(
                ip,
                "INVALID_TYPE",
                "Mỗi mục chính sách phải là một nhóm cấu hình hợp lệ (bọc trong dấu {...}). Vui lòng kiểm tra lại."
              );
              continue;
            }
            checkAllowedKeys(it, ip, ["heading", "detail"]);
            items.push({
              heading: checkText(it.heading, `${ip}.heading`, 1, 80, false),
              detail: checkText(it.detail, `${ip}.detail`, 1, 400, true),
            });
          }
        }
        return {
          ...base,
          type,
          props: {
            title: checkText(p.title, `${pp}.title`, 1, 120, false),
            items,
          },
        };
      }
      case "lookbook": {
        checkAllowedKeys(p, pp, ["title", "subtitle", "cta_label", "cta_href"]);
        const hrefErr = validateSafeHrefStrict(p.cta_href);
        if (hrefErr) addIssue(`${pp}.cta_href`, "UNSAFE_URL", hrefErr);
        return {
          ...base,
          type,
          props: {
            title: checkText(p.title, `${pp}.title`, 1, 120, false),
            subtitle: checkText(p.subtitle, `${pp}.subtitle`, 0, 300, true),
            cta_label: checkText(p.cta_label, `${pp}.cta_label`, 0, 40, false),
            cta_href: typeof p.cta_href === "string" ? p.cta_href.trim() : "",
          },
        };
      }
      case "metrics_strip": {
        checkAllowedKeys(p, pp, ["title", "subtitle"]);
        return {
          ...base,
          type,
          props: {
            title: checkText(p.title, `${pp}.title`, 1, 120, false),
            subtitle: checkText(p.subtitle, `${pp}.subtitle`, 0, 300, true),
          },
        };
      }
      case "sku_matrix": {
        checkAllowedKeys(p, pp, [
          "title",
          "subtitle",
          "category_slug",
          "limit",
          "show_out_of_stock",
        ]);
        return {
          ...base,
          type,
          props: {
            title: checkText(p.title, `${pp}.title`, 1, 120, false),
            subtitle: checkText(p.subtitle, `${pp}.subtitle`, 0, 300, true),
            category_slug: checkText(p.category_slug, `${pp}.category_slug`, 0, 80, false),
            limit: checkInt(p.limit, `${pp}.limit`, 0, 24, 12),
            show_out_of_stock: checkBool(p.show_out_of_stock, `${pp}.show_out_of_stock`, true),
          },
        };
      }
      case "testimonials": {
        checkAllowedKeys(p, pp, ["title", "subtitle"]);
        return {
          ...base,
          type,
          props: {
            title: checkText(p.title, `${pp}.title`, 1, 120, false),
            subtitle: checkText(p.subtitle, `${pp}.subtitle`, 0, 300, true),
          },
        };
      }
    }
  }

  function validateSectionList(raw: unknown, path: string, maxLen: number): SiteSectionV2[] {
    if (raw === undefined) return [];
    if (!Array.isArray(raw)) {
      addIssue(
        path,
        "INVALID_TYPE",
        "Danh sách khối nội dung phải được bọc trong dấu [...]. Vui lòng kiểm tra lại."
      );
      return [];
    }
    if (raw.length > maxLen) {
      addIssue(path, "TOO_MANY_SECTIONS", `Tối đa ${maxLen} khối được phép tại đây.`);
    }
    const out: SiteSectionV2[] = [];
    for (let i = 0; i < Math.min(raw.length, maxLen); i++) {
      const sec = validateSection(raw[i], `${path}[${i}]`);
      if (sec) out.push(sec);
    }
    return out;
  }

  if (!isRecord(rootVal)) {
    addIssue(
      "$",
      "INVALID_TYPE",
      "Mã cấu hình giao diện phải là một nhóm cấu hình hợp lệ (bọc trong dấu {...}). Vui lòng kiểm tra lại."
    );
    return { ok: false, config: null, issues };
  }

  const sv = rootVal.schema_version;
  const isV1 = sv === undefined || sv === 1;
  if (!isV1 && sv !== SITE_SCHEMA_VERSION_V2) {
    addIssue(
      "schema_version",
      "UNSUPPORTED_VERSION",
      "Phiên bản mã cấu hình không được hỗ trợ. Vui lòng đặt giá trị là 2 hoặc bỏ trống."
    );
  }

  if (isV1) {
    checkAllowedKeys(rootVal, "$", ["schema_version", "theme", "sections"]);
  } else {
    checkAllowedKeys(rootVal, "$", [
      "schema_version",
      "template_id",
      "theme",
      "layout",
      "sections",
      "pages",
      "navigation",
      "seo",
    ]);
  }

  let templateId = "legacy-v1";
  if (!isV1) {
    const rawTid = checkText(rootVal.template_id, "template_id", 1, 64, false);
    if (rawTid && !TEMPLATE_ID_RE.test(rawTid)) {
      addIssue(
        "template_id",
        "INVALID_TEMPLATE_ID",
        "Mã mẫu giao diện chỉ gồm chữ thường không dấu, số và dấu gạch ngang (-). Vui lòng nhập lại."
      );
    }
    templateId = rawTid || "custom";
  }

  // Validate theme
  let theme: SiteThemeV2 = { ...DEFAULT_SITE_THEME };
  if (!isRecord(rootVal.theme)) {
    addIssue(
      "theme",
      "REQUIRED",
      "Thiếu phần cài đặt màu sắc và thương hiệu trong mã cấu hình. Vui lòng bổ sung hoặc chọn lại một mẫu giao diện."
    );
  } else {
    const rt = rootVal.theme;
    const allowedThemeKeys = isV1
      ? [
          "bg_color",
          "surface_color",
          "text_color",
          "accent_color",
          "accent_text_color",
          "font_family",
          "logo_url",
          "banner_url",
          "brand_name",
          "tagline",
        ]
      : [
          "bg_color",
          "surface_color",
          "text_color",
          "accent_color",
          "accent_text_color",
          "font_family",
          "logo_url",
          "banner_url",
          "brand_name",
          "tagline",
          "radius",
          "density",
        ];
    checkAllowedKeys(rt, "theme", allowedThemeKeys);

    const checkColor = (key: string): string => {
      const v = typeof rt[key] === "string" ? (rt[key] as string).trim() : "";
      if (!isValidHexColor(v)) {
        addIssue(
          `theme.${key}`,
          "INVALID_COLOR",
          "Mã màu không đúng định dạng 6 ký tự (ví dụ: #1F3038). Vui lòng nhập lại mã màu hợp lệ."
        );
        return "#000000";
      }
      return v.toUpperCase();
    };

    const bg_color = checkColor("bg_color");
    const surface_color = checkColor("surface_color");
    const text_color = checkColor("text_color");
    const accent_color = checkColor("accent_color");
    const accent_text_color = checkColor("accent_text_color");

    if (
      isValidHexColor(bg_color) &&
      isValidHexColor(surface_color) &&
      isValidHexColor(text_color) &&
      isValidHexColor(accent_color) &&
      isValidHexColor(accent_text_color)
    ) {
      const contrast = checkThemeContrast(
        { bg_color, surface_color, text_color, accent_color, accent_text_color },
        MIN_WCAG_CONTRAST
      );
      if (contrast.bgText < MIN_WCAG_CONTRAST) {
        addIssue(
          "theme.text_color",
          "LOW_CONTRAST",
          `Tương phản nền trang / chữ chính là ${contrast.bgText}:1, cần >= ${MIN_WCAG_CONTRAST}:1.`
        );
      }
      if (contrast.surfaceText < MIN_WCAG_CONTRAST) {
        addIssue(
          "theme.surface_color",
          "LOW_CONTRAST",
          `Tương phản bề mặt thẻ / chữ chính là ${contrast.surfaceText}:1, cần >= ${MIN_WCAG_CONTRAST}:1.`
        );
      }
      if (contrast.accentText < MIN_WCAG_CONTRAST) {
        addIssue(
          "theme.accent_color",
          "LOW_CONTRAST",
          `Tương phản màu nhấn / chữ nút là ${contrast.accentText}:1, cần >= ${MIN_WCAG_CONTRAST}:1.`
        );
      }
    }

    const font_family = checkEnum<SiteFontFamily>(
      rt.font_family,
      "theme.font_family",
      ALLOWED_SITE_FONTS,
      "work-sans",
      true
    );
    const logoErr = validateImageUrlStrict(rt.logo_url, false);
    if (logoErr) addIssue("theme.logo_url", "UNSAFE_IMAGE_URL", logoErr);
    const bannerErr = validateImageUrlStrict(rt.banner_url, false);
    if (bannerErr) addIssue("theme.banner_url", "UNSAFE_IMAGE_URL", bannerErr);

    theme = {
      bg_color,
      surface_color,
      text_color,
      accent_color,
      accent_text_color,
      font_family,
      logo_url: typeof rt.logo_url === "string" ? rt.logo_url.trim() : "",
      banner_url: typeof rt.banner_url === "string" ? rt.banner_url.trim() : "",
      brand_name: checkText(rt.brand_name, "theme.brand_name", 1, 80, false),
      tagline: checkText(rt.tagline, "theme.tagline", 0, 160, true),
      ...(isV1
        ? {}
        : {
            radius: checkEnum(rt.radius, "theme.radius", ALLOWED_RADII, ""),
            density: checkEnum(rt.density, "theme.density", ALLOWED_DENSITIES, ""),
          }),
    };
  }

  // Validate layout
  let layout: SiteLayoutConfig = createDefaultLayoutConfig();
  if (!isV1) {
    if (!isRecord(rootVal.layout)) {
      addIssue(
        "layout",
        "REQUIRED",
        "Thiếu phần bố cục giao diện trong mã cấu hình. Vui lòng bổ sung hoặc chọn lại một mẫu giao diện."
      );
    } else {
      const rl = rootVal.layout;
      checkAllowedKeys(rl, "layout", [
        "archetype",
        "header_style",
        "footer_style",
        "container_width",
        "card_style",
        "show_announcement",
        "announcement_text",
        "slots",
      ]);
      let slots = { search: true, chat: true, assistant: true };
      if (rl.slots !== undefined) {
        if (!isRecord(rl.slots)) {
          addIssue(
            "layout.slots",
            "INVALID_TYPE",
            "Phần bật/tắt tiện ích (tìm kiếm, tin nhắn, trợ lý AI) phải là một nhóm cấu hình hợp lệ (bọc trong dấu {...}). Vui lòng kiểm tra lại."
          );
        } else {
          checkAllowedKeys(rl.slots, "layout.slots", ["search", "chat", "assistant"]);
          slots = {
            search: checkBool(rl.slots.search, "layout.slots.search", true),
            chat: checkBool(rl.slots.chat, "layout.slots.chat", true),
            assistant: checkBool(rl.slots.assistant, "layout.slots.assistant", true),
          };
        }
      }
      layout = {
        archetype: checkEnum(rl.archetype, "layout.archetype", ALLOWED_ARCHETYPES, "classic", true),
        header_style: checkEnum(
          rl.header_style,
          "layout.header_style",
          ALLOWED_HEADER_STYLES,
          "minimal-split",
          true
        ),
        footer_style: checkEnum(
          rl.footer_style,
          "layout.footer_style",
          ALLOWED_FOOTER_STYLES,
          "minimal-row",
          true
        ),
        container_width: checkEnum(
          rl.container_width,
          "layout.container_width",
          ALLOWED_CONTAINER_WIDTHS,
          "standard",
          true
        ),
        card_style: checkEnum(
          rl.card_style,
          "layout.card_style",
          ALLOWED_CARD_STYLES,
          "minimal",
          true
        ),
        show_announcement: checkBool(rl.show_announcement, "layout.show_announcement", false),
        announcement_text: checkText(
          rl.announcement_text,
          "layout.announcement_text",
          0,
          140,
          false
        ),
        slots,
      };
    }
  }

  // Validate home sections
  const sections = validateSectionList(rootVal.sections, "sections", MAX_HOME_SECTIONS);

  // Validate pages
  let pages: SitePagesConfig = createDefaultPagesConfig();
  if (!isV1) {
    if (!isRecord(rootVal.pages)) {
      addIssue(
        "pages",
        "REQUIRED",
        "Thiếu cấu hình các trang (danh mục, trang sản phẩm, giỏ hàng, thông tin) trong mã cấu hình. Vui lòng bổ sung hoặc chọn lại một mẫu giao diện."
      );
    } else {
      const rp = rootVal.pages;
      checkAllowedKeys(rp, "pages", ["catalog", "pdp", "cart", "info"]);

      let catalog: CatalogPageConfig = pages.catalog;
      if (!isRecord(rp.catalog)) {
        addIssue(
          "pages.catalog",
          "REQUIRED",
          "Thiếu cấu hình trang danh mục trong mã cấu hình. Vui lòng bổ sung hoặc chọn lại một mẫu giao diện."
        );
      } else {
        const c = rp.catalog;
        checkAllowedKeys(c, "pages.catalog", [
          "layout",
          "columns",
          "show_filters",
          "show_search",
          "show_sku_matrix",
          "intro_title",
          "intro_subtitle",
          "sections",
        ]);
        catalog = {
          layout: checkEnum(
            c.layout,
            "pages.catalog.layout",
            ALLOWED_CATALOG_LAYOUTS,
            "top-bar",
            true
          ),
          columns: checkInt(c.columns, "pages.catalog.columns", 1, 5, 4),
          show_filters: checkBool(c.show_filters, "pages.catalog.show_filters", true),
          show_search: checkBool(c.show_search, "pages.catalog.show_search", true),
          show_sku_matrix: checkBool(c.show_sku_matrix, "pages.catalog.show_sku_matrix", false),
          intro_title: checkText(c.intro_title, "pages.catalog.intro_title", 0, 120, false),
          intro_subtitle: checkText(c.intro_subtitle, "pages.catalog.intro_subtitle", 0, 300, true),
          sections: validateSectionList(c.sections, "pages.catalog.sections", MAX_PAGE_SECTIONS),
        };
      }

      let pdp: PdpPageConfig = pages.pdp;
      if (!isRecord(rp.pdp)) {
        addIssue(
          "pages.pdp",
          "REQUIRED",
          "Thiếu cấu hình trang sản phẩm trong mã cấu hình. Vui lòng bổ sung hoặc chọn lại một mẫu giao diện."
        );
      } else {
        const d = rp.pdp;
        checkAllowedKeys(d, "pages.pdp", [
          "layout",
          "gallery_style",
          "show_vouchers",
          "show_sku_table",
          "show_story_band",
          "show_related",
          "sections",
        ]);
        pdp = {
          layout: checkEnum(
            d.layout,
            "pages.pdp.layout",
            ALLOWED_PDP_LAYOUTS,
            "classic-split",
            true
          ),
          gallery_style: checkEnum(
            d.gallery_style,
            "pages.pdp.gallery_style",
            ALLOWED_PDP_GALLERY_STYLES,
            "thumbnails",
            true
          ),
          show_vouchers: checkBool(d.show_vouchers, "pages.pdp.show_vouchers", true),
          show_sku_table: checkBool(d.show_sku_table, "pages.pdp.show_sku_table", false),
          show_story_band: checkBool(d.show_story_band, "pages.pdp.show_story_band", true),
          show_related: checkBool(d.show_related, "pages.pdp.show_related", true),
          sections: validateSectionList(d.sections, "pages.pdp.sections", MAX_PAGE_SECTIONS),
        };
      }

      let cart: CartPageConfig = pages.cart;
      if (!isRecord(rp.cart)) {
        addIssue(
          "pages.cart",
          "REQUIRED",
          "Thiếu cấu hình trang giỏ hàng trong mã cấu hình. Vui lòng bổ sung hoặc chọn lại một mẫu giao diện."
        );
      } else {
        const ct = rp.cart;
        checkAllowedKeys(ct, "pages.cart", [
          "layout",
          "show_vouchers",
          "show_addons",
          "trust_note",
          "sections",
        ]);
        cart = {
          layout: checkEnum(
            ct.layout,
            "pages.cart.layout",
            ALLOWED_CART_LAYOUTS,
            "split-summary",
            true
          ),
          show_vouchers: checkBool(ct.show_vouchers, "pages.cart.show_vouchers", true),
          show_addons: checkBool(ct.show_addons, "pages.cart.show_addons", true),
          trust_note: checkText(ct.trust_note, "pages.cart.trust_note", 0, 240, true),
          sections: validateSectionList(ct.sections, "pages.cart.sections", MAX_PAGE_SECTIONS),
        };
      }

      let info: InfoPageConfig = pages.info;
      if (!isRecord(rp.info)) {
        addIssue(
          "pages.info",
          "REQUIRED",
          "Thiếu cấu hình trang thông tin trong mã cấu hình. Vui lòng bổ sung hoặc chọn lại một mẫu giao diện."
        );
      } else {
        const inf = rp.info;
        checkAllowedKeys(inf, "pages.info", [
          "layout",
          "show_factory_profile",
          "show_toc",
          "show_showcase",
          "sections",
        ]);
        info = {
          layout: checkEnum(
            inf.layout,
            "pages.info.layout",
            ALLOWED_INFO_LAYOUTS,
            "split-hero",
            true
          ),
          show_factory_profile: checkBool(
            inf.show_factory_profile,
            "pages.info.show_factory_profile",
            true
          ),
          show_toc: checkBool(inf.show_toc, "pages.info.show_toc", false),
          show_showcase: checkBool(inf.show_showcase, "pages.info.show_showcase", true),
          sections: validateSectionList(inf.sections, "pages.info.sections", MAX_PAGE_SECTIONS),
        };
      }

      pages = { catalog, pdp, cart, info };
    }
  }

  function validateNavLink(
    raw: unknown,
    path: string,
    seenIds: Set<string>
  ): SiteNavigationLink | null {
    if (!isRecord(raw)) {
      addIssue(
        path,
        "INVALID_TYPE",
        "Mỗi mục điều hướng phải là một nhóm cấu hình hợp lệ (bọc trong dấu {...}). Vui lòng kiểm tra lại."
      );
      return null;
    }
    checkAllowedKeys(raw, path, ["id", "label", "kind", "target", "open_in_new_tab"]);
    const id = checkText(raw.id, `${path}.id`, 1, MAX_NAV_ID_RUNES, false);
    if (id) {
      if (seenIds.has(id)) {
        addIssue(`${path}.id`, "DUPLICATE_ID", `Mã mục điều hướng "${id}" bị trùng lặp.`);
      } else {
        seenIds.add(id);
      }
    }
    const label = checkText(raw.label, `${path}.label`, 1, MAX_NAV_LABEL_RUNES, false);
    const kind = checkEnum<SiteNavigationLinkKind>(
      raw.kind,
      `${path}.kind`,
      ALLOWED_NAVIGATION_LINK_KINDS,
      "builtin",
      true
    );

    let target = "";
    if (typeof raw.target !== "string") {
      addIssue(`${path}.target`, "INVALID_TYPE", "Đích liên kết phải là chuỗi ký tự.");
    } else if (CONTROL_CHAR_NO_NL_RE.test(raw.target)) {
      addIssue(
        `${path}.target`,
        "INVALID_CHARS",
        "Đích liên kết chứa ký tự điều khiển không hợp lệ."
      );
    } else {
      const trimmedTarget = raw.target.trim();
      switch (kind) {
        case "builtin":
          if (!(ALLOWED_BUILTIN_NAV_TARGETS as readonly string[]).includes(trimmedTarget)) {
            addIssue(
              `${path}.target`,
              "INVALID_TARGET",
              `Đường dẫn có sẵn "${trimmedTarget}" không được hỗ trợ.`
            );
          } else {
            target = trimmedTarget;
          }
          break;
        case "page":
        case "collection":
        case "product":
          if (
            trimmedTarget.length === 0 ||
            trimmedTarget.length > MAX_NAV_SLUG_LENGTH ||
            !NAV_SLUG_RE.test(trimmedTarget)
          ) {
            addIssue(
              `${path}.target`,
              "INVALID_TARGET",
              `Đường dẫn trang cần dài 1–${MAX_NAV_SLUG_LENGTH} ký tự, chỉ gồm chữ thường không dấu, số và dấu gạch ngang (-). Vui lòng nhập lại.`
            );
          } else {
            target = trimmedTarget;
          }
          break;
        case "external": {
          const extErr = validateExternalNavUrlStrict(raw.target);
          if (extErr) {
            addIssue(`${path}.target`, "UNSAFE_URL", extErr);
          } else {
            target = trimmedTarget;
          }
          break;
        }
      }
    }

    const open_in_new_tab = checkBool(raw.open_in_new_tab, `${path}.open_in_new_tab`, false);
    return {
      id,
      label,
      kind,
      target,
      ...(open_in_new_tab ? { open_in_new_tab: true } : {}),
    };
  }

  let navigation: SiteNavigationConfig | undefined;
  if (!isV1 && rootVal.navigation !== undefined && rootVal.navigation !== null) {
    if (!isRecord(rootVal.navigation)) {
      addIssue(
        "navigation",
        "INVALID_TYPE",
        "Phần cấu hình điều hướng phải là một nhóm cấu hình hợp lệ (bọc trong dấu {...}). Vui lòng kiểm tra lại."
      );
    } else {
      const rn = rootVal.navigation;
      checkAllowedKeys(rn, "navigation", ["header", "footer_columns"]);

      const header: SiteNavigationLink[] = [];
      if (rn.header !== undefined && rn.header !== null) {
        if (!Array.isArray(rn.header)) {
          addIssue(
            "navigation.header",
            "INVALID_TYPE",
            "Danh sách menu đầu trang phải được bọc trong dấu [...]. Vui lòng kiểm tra lại."
          );
        } else {
          if (rn.header.length > MAX_NAV_HEADER_LINKS) {
            addIssue(
              "navigation.header",
              "TOO_MANY_ITEMS",
              `Menu đầu trang hỗ trợ tối đa ${MAX_NAV_HEADER_LINKS} mục.`
            );
          }
          const seenHeaderIds = new Set<string>();
          for (let i = 0; i < Math.min(rn.header.length, MAX_NAV_HEADER_LINKS); i++) {
            const link = validateNavLink(rn.header[i], `navigation.header[${i}]`, seenHeaderIds);
            if (link) header.push(link);
          }
        }
      }

      const footer_columns: SiteFooterColumn[] = [];
      if (rn.footer_columns !== undefined && rn.footer_columns !== null) {
        if (!Array.isArray(rn.footer_columns)) {
          addIssue(
            "navigation.footer_columns",
            "INVALID_TYPE",
            "Danh sách cột chân trang phải được bọc trong dấu [...]. Vui lòng kiểm tra lại."
          );
        } else {
          if (rn.footer_columns.length > MAX_NAV_FOOTER_COLUMNS) {
            addIssue(
              "navigation.footer_columns",
              "TOO_MANY_ITEMS",
              `Chân trang hỗ trợ tối đa ${MAX_NAV_FOOTER_COLUMNS} cột liên kết.`
            );
          }
          const seenColIds = new Set<string>();
          for (let i = 0; i < Math.min(rn.footer_columns.length, MAX_NAV_FOOTER_COLUMNS); i++) {
            const rawCol = rn.footer_columns[i];
            const colPath = `navigation.footer_columns[${i}]`;
            if (!isRecord(rawCol)) {
              addIssue(
                colPath,
                "INVALID_TYPE",
                "Mỗi cột chân trang phải là một nhóm cấu hình hợp lệ (bọc trong dấu {...}). Vui lòng kiểm tra lại."
              );
              continue;
            }
            checkAllowedKeys(rawCol, colPath, ["id", "title", "links"]);
            if (rawCol.id !== undefined && rawCol.id !== "") {
              const colId = checkText(rawCol.id, `${colPath}.id`, 1, MAX_NAV_ID_RUNES, false);
              if (colId) {
                if (seenColIds.has(colId)) {
                  addIssue(
                    `${colPath}.id`,
                    "DUPLICATE_ID",
                    `Mã cột chân trang "${colId}" bị trùng lặp.`
                  );
                } else {
                  seenColIds.add(colId);
                }
              }
            }
            const title = checkText(
              rawCol.title,
              `${colPath}.title`,
              1,
              MAX_NAV_COLUMN_TITLE_RUNES,
              false
            );
            const links: SiteNavigationLink[] = [];
            if (!Array.isArray(rawCol.links)) {
              addIssue(
                `${colPath}.links`,
                "INVALID_TYPE",
                "Danh sách liên kết trong cột phải là một mảng."
              );
            } else {
              if (
                rawCol.links.length < 1 ||
                rawCol.links.length > MAX_NAV_FOOTER_LINKS_PER_COLUMN
              ) {
                addIssue(
                  `${colPath}.links`,
                  "INVALID_LENGTH",
                  `Mỗi cột chân trang cần từ 1 đến ${MAX_NAV_FOOTER_LINKS_PER_COLUMN} liên kết.`
                );
              }
              const seenLinkIds = new Set<string>();
              for (
                let j = 0;
                j < Math.min(rawCol.links.length, MAX_NAV_FOOTER_LINKS_PER_COLUMN);
                j++
              ) {
                const link = validateNavLink(
                  rawCol.links[j],
                  `${colPath}.links[${j}]`,
                  seenLinkIds
                );
                if (link) links.push(link);
              }
            }
            footer_columns.push({ title, links });
          }
        }
      }

      navigation = { header, footer_columns };
    }
  }

  let seo: SiteSeoConfig | undefined;
  if (!isV1 && rootVal.seo !== undefined && rootVal.seo !== null) {
    if (!isRecord(rootVal.seo)) {
      addIssue(
        "seo",
        "INVALID_TYPE",
        "Phần cài đặt tối ưu tìm kiếm phải là một nhóm cấu hình hợp lệ (bọc trong dấu {...}). Vui lòng kiểm tra lại."
      );
    } else {
      const rs = rootVal.seo;
      checkAllowedKeys(rs, "seo", ["meta_title", "meta_description", "og_image_url"]);
      const meta_title = checkText(
        rs.meta_title,
        "seo.meta_title",
        0,
        MAX_SEO_META_TITLE_RUNES,
        false
      );
      const meta_description = checkText(
        rs.meta_description,
        "seo.meta_description",
        0,
        MAX_SEO_META_DESC_RUNES,
        false
      );
      const ogErr = validateImageUrlStrict(rs.og_image_url, false);
      if (ogErr) addIssue("seo.og_image_url", "UNSAFE_IMAGE_URL", ogErr);
      const og_image_url = typeof rs.og_image_url === "string" ? rs.og_image_url.trim() : "";
      seo = {
        ...(meta_title ? { meta_title } : {}),
        ...(meta_description ? { meta_description } : {}),
        ...(og_image_url ? { og_image_url } : {}),
      };
    }
  }

  const totalSections =
    sections.length +
    (pages.catalog.sections?.length ?? 0) +
    (pages.pdp.sections?.length ?? 0) +
    (pages.cart.sections?.length ?? 0) +
    (pages.info.sections?.length ?? 0);
  if (totalSections > MAX_TOTAL_SECTIONS) {
    addIssue(
      "sections",
      "TOO_MANY_SECTIONS",
      `Tổng số khối trên toàn website (${totalSections}) vượt quá giới hạn tối đa ${MAX_TOTAL_SECTIONS}.`
    );
  }

  if (issues.length > 0) {
    return { ok: false, config: null, issues };
  }

  return {
    ok: true,
    config: {
      schema_version: SITE_SCHEMA_VERSION_V2,
      template_id: templateId,
      theme,
      layout,
      sections,
      pages,
      ...(navigation ? { navigation } : {}),
      ...(seo ? { seo } : {}),
    },
    issues: [],
  };
}

/**
 * Lossless parser/normalizer for rendering both v1 legacy configs (e.g. the 4 seeded sites)
 * and v2 template configs without ever throwing.
 */
export function normalizeSiteTemplateConfig(
  raw: unknown,
  fallbackBrandName = ""
): SiteTemplateConfig | null {
  let obj: unknown = raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      obj = JSON.parse(trimmed);
    } catch {
      return null;
    }
  }
  if (!isRecord(obj)) return null;

  // Try strict v2 / v1 validation first so canonical valid configs preserve everything cleanly.
  const strict = validateSiteTemplateJson(JSON.stringify(obj));
  if (strict.ok && strict.config) {
    if (!strict.config.theme.brand_name && fallbackBrandName) {
      strict.config.theme.brand_name = fallbackBrandName;
    }
    return strict.config;
  }

  // Graceful fallback normalization for older persisted drafts with minor defaults missing.
  const rawTheme = isRecord(obj.theme) ? obj.theme : {};
  const fontRaw =
    typeof rawTheme.font_family === "string" ? rawTheme.font_family.trim().toLowerCase() : "";
  const font_family: SiteFontFamily = (ALLOWED_SITE_FONTS as readonly string[]).includes(fontRaw)
    ? (fontRaw as SiteFontFamily)
    : "work-sans";

  const theme: SiteThemeV2 = {
    bg_color:
      typeof rawTheme.bg_color === "string" && isValidHexColor(rawTheme.bg_color)
        ? rawTheme.bg_color.toUpperCase()
        : DEFAULT_SITE_THEME.bg_color,
    surface_color:
      typeof rawTheme.surface_color === "string" && isValidHexColor(rawTheme.surface_color)
        ? rawTheme.surface_color.toUpperCase()
        : DEFAULT_SITE_THEME.surface_color,
    text_color:
      typeof rawTheme.text_color === "string" && isValidHexColor(rawTheme.text_color)
        ? rawTheme.text_color.toUpperCase()
        : DEFAULT_SITE_THEME.text_color,
    accent_color:
      typeof rawTheme.accent_color === "string" && isValidHexColor(rawTheme.accent_color)
        ? rawTheme.accent_color.toUpperCase()
        : DEFAULT_SITE_THEME.accent_color,
    accent_text_color:
      typeof rawTheme.accent_text_color === "string" && isValidHexColor(rawTheme.accent_text_color)
        ? rawTheme.accent_text_color.toUpperCase()
        : DEFAULT_SITE_THEME.accent_text_color,
    font_family,
    logo_url: sanitizeSafeImageUrl(typeof rawTheme.logo_url === "string" ? rawTheme.logo_url : ""),
    banner_url: sanitizeSafeImageUrl(
      typeof rawTheme.banner_url === "string" ? rawTheme.banner_url : ""
    ),
    brand_name:
      (typeof rawTheme.brand_name === "string" && rawTheme.brand_name.trim()) ||
      fallbackBrandName ||
      DEFAULT_SITE_THEME.brand_name,
    tagline: typeof rawTheme.tagline === "string" ? rawTheme.tagline.trim() : "",
    radius:
      typeof rawTheme.radius === "string" &&
      (ALLOWED_RADII as readonly string[]).includes(rawTheme.radius)
        ? (rawTheme.radius as SiteThemeV2["radius"])
        : "",
    density:
      typeof rawTheme.density === "string" &&
      (ALLOWED_DENSITIES as readonly string[]).includes(rawTheme.density)
        ? (rawTheme.density as SiteThemeV2["density"])
        : "",
  };

  const defaultLayout = createDefaultLayoutConfig();
  const rl = isRecord(obj.layout) ? obj.layout : {};
  const rSlots = isRecord(rl.slots) ? rl.slots : {};
  const layout: SiteLayoutConfig = {
    archetype:
      typeof rl.archetype === "string" &&
      (ALLOWED_ARCHETYPES as readonly string[]).includes(rl.archetype)
        ? (rl.archetype as SiteLayoutConfig["archetype"])
        : defaultLayout.archetype,
    header_style:
      typeof rl.header_style === "string" &&
      (ALLOWED_HEADER_STYLES as readonly string[]).includes(rl.header_style)
        ? (rl.header_style as SiteLayoutConfig["header_style"])
        : defaultLayout.header_style,
    footer_style:
      typeof rl.footer_style === "string" &&
      (ALLOWED_FOOTER_STYLES as readonly string[]).includes(rl.footer_style)
        ? (rl.footer_style as SiteLayoutConfig["footer_style"])
        : defaultLayout.footer_style,
    container_width:
      typeof rl.container_width === "string" &&
      (ALLOWED_CONTAINER_WIDTHS as readonly string[]).includes(rl.container_width)
        ? (rl.container_width as SiteLayoutConfig["container_width"])
        : defaultLayout.container_width,
    card_style:
      typeof rl.card_style === "string" &&
      (ALLOWED_CARD_STYLES as readonly string[]).includes(rl.card_style)
        ? (rl.card_style as SiteLayoutConfig["card_style"])
        : defaultLayout.card_style,
    show_announcement: typeof rl.show_announcement === "boolean" ? rl.show_announcement : false,
    announcement_text: typeof rl.announcement_text === "string" ? rl.announcement_text.trim() : "",
    slots: {
      search: typeof rSlots.search === "boolean" ? rSlots.search : true,
      chat: typeof rSlots.chat === "boolean" ? rSlots.chat : true,
      assistant: typeof rSlots.assistant === "boolean" ? rSlots.assistant : true,
    },
  };

  const sections: SiteSectionV2[] = Array.isArray(obj.sections)
    ? obj.sections
        .slice(0, MAX_HOME_SECTIONS)
        .filter(
          (s): s is SiteSectionV2 => isRecord(s) && typeof s.type === "string" && isRecord(s.props)
        )
    : [];

  let fallbackNavigation: SiteNavigationConfig | undefined;
  if (isRecord(obj.navigation)) {
    const parseLink = (raw: unknown): SiteNavigationLink | null => {
      if (!isRecord(raw)) return null;
      const id = typeof raw.id === "string" ? raw.id.trim() : "";
      const label = typeof raw.label === "string" ? raw.label.trim() : "";
      const kind =
        typeof raw.kind === "string"
          ? (raw.kind.trim() as SiteNavigationLinkKind)
          : ("" as SiteNavigationLinkKind);
      const target = typeof raw.target === "string" ? raw.target.trim() : "";
      if (!id || !label || !target) return null;
      if (!resolveNavigationLinkHref({ kind, target })) return null;
      return {
        id,
        label,
        kind,
        target,
        ...(raw.open_in_new_tab === true ? { open_in_new_tab: true } : {}),
      };
    };
    const header = Array.isArray(obj.navigation.header)
      ? obj.navigation.header
          .slice(0, MAX_NAV_HEADER_LINKS)
          .map(parseLink)
          .filter((item): item is SiteNavigationLink => item !== null)
      : [];
    const footer_columns = Array.isArray(obj.navigation.footer_columns)
      ? obj.navigation.footer_columns
          .slice(0, MAX_NAV_FOOTER_COLUMNS)
          .filter(isRecord)
          .map((col) => ({
            title: typeof col.title === "string" ? col.title.trim() : "",
            links: Array.isArray(col.links)
              ? col.links
                  .slice(0, MAX_NAV_FOOTER_LINKS_PER_COLUMN)
                  .map(parseLink)
                  .filter((item): item is SiteNavigationLink => item !== null)
              : [],
          }))
          .filter((col) => col.title.length > 0 && col.links.length > 0)
      : [];
    if (header.length > 0 || footer_columns.length > 0) {
      fallbackNavigation = { header, footer_columns };
    }
  }

  let fallbackSeo: SiteSeoConfig | undefined;
  if (isRecord(obj.seo)) {
    const meta_title = typeof obj.seo.meta_title === "string" ? obj.seo.meta_title.trim() : "";
    const meta_description =
      typeof obj.seo.meta_description === "string" ? obj.seo.meta_description.trim() : "";
    const og_image_url = sanitizeSafeImageUrl(
      typeof obj.seo.og_image_url === "string" ? obj.seo.og_image_url : ""
    );
    if (meta_title || meta_description || og_image_url) {
      fallbackSeo = {
        ...(meta_title ? { meta_title } : {}),
        ...(meta_description ? { meta_description } : {}),
        ...(og_image_url ? { og_image_url } : {}),
      };
    }
  }

  return {
    schema_version: SITE_SCHEMA_VERSION_V2,
    template_id:
      typeof obj.template_id === "string" && TEMPLATE_ID_RE.test(obj.template_id)
        ? obj.template_id
        : "legacy-v1",
    theme,
    layout,
    sections,
    pages: createDefaultPagesConfig(),
    ...(fallbackNavigation ? { navigation: fallbackNavigation } : {}),
    ...(fallbackSeo ? { seo: fallbackSeo } : {}),
  };
}

/** Deterministic lossless converter from v1 SiteConfig to canonical v2 SiteTemplateConfig. */
export function convertV1ToV2(raw: string | unknown): TemplateValidationResult {
  const res = validateSiteTemplateJson(raw);
  if (!res.ok || !res.config) return res;
  return {
    ok: true,
    config: {
      ...res.config,
      schema_version: SITE_SCHEMA_VERSION_V2,
    },
    issues: [],
  };
}
