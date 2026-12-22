// Storefront content review: DTOs from the gateway and the Vietnamese wording shared by the seller
// and admin screens. Pure module, safe on both sides.

export type SiteReviewKind = "SITE" | "ROLLBACK" | "PAGE";
export type SiteReviewStatus = "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED";
export type SitePublishRuleKey = "KEYWORD" | "FIRST_PUBLISH" | "PAST_VIOLATION" | "ALL";

export interface SiteReviewReason {
  rule: SitePublishRuleKey;
  /** KEYWORD: JSON path of the field and the terms found in it. */
  field?: string;
  terms?: string[];
  /** KEYWORD: the keyword list could not be loaded, so nothing was scanned. */
  scan_unavailable?: boolean;
}

export interface SiteReview {
  id: string;
  site_id: string;
  shop_id: string;
  shop_name?: string;
  subdomain?: string;
  kind: SiteReviewKind;
  status: SiteReviewStatus;
  page_id?: string;
  page_title?: string;
  version_id?: string;
  note: string;
  reasons: SiteReviewReason[];
  required_approvals: number;
  approval_count: number;
  submitted_by: string;
  created_at?: string;
  closed_at?: string;
  closed_reason?: string;
}

export interface SitePublishRule {
  rule: SitePublishRuleKey;
  enabled: boolean;
  required_approvals: number;
  lookback_days?: number;
  updated_at?: string;
}

export const DEFAULT_LOOKBACK_DAYS = 90;
export const MAX_LOOKBACK_DAYS = 365;

/** Rules screen: what each rule does while it is on and off. */
export const SITE_PUBLISH_RULE_COPY: Record<
  SitePublishRuleKey,
  { title: string; on: string; off: string }
> = {
  KEYWORD: {
    title: "Có từ khóa cấm",
    on: "Từ khóa mức chặn thì không cho xuất bản. Từ khóa mức cần kiểm tra thì chờ duyệt.",
    off: "Không kiểm tra từ khóa khi xuất bản.",
  },
  FIRST_PUBLISH: {
    title: "Xuất bản lần đầu",
    on: "Website chưa từng xuất bản phải chờ duyệt.",
    off: "Lần xuất bản đầu tiên không cần duyệt vì lý do này.",
  },
  PAST_VIOLATION: {
    title: "Cửa hàng từng vi phạm",
    on: "Cửa hàng có vi phạm trong thời gian xét phải chờ duyệt.",
    off: "Không xét các vi phạm trước đây.",
  },
  ALL: {
    title: "Mọi lần xuất bản còn lại",
    on: "Mọi bản cập nhật đều phải chờ duyệt.",
    off: "Nội dung không khớp quy tắc nào ở trên được xuất bản ngay.",
  },
};

export interface SiteReviewDecision {
  decided_by: string;
  decision: "APPROVE" | "REJECT";
  reason: string;
  created_at?: string;
}

export type SitePublishOutcome = "PUBLISHED" | "PENDING_REVIEW";

/** Route messages for the review state errors of services/user. */
export const SITE_REVIEW_ERROR_MESSAGES: Record<string, string> = {
  SITE_REVIEW_CLOSED: "Yêu cầu này đã được xử lý hoặc người bán đã rút. Vui lòng tải lại trang.",
  SITE_REVIEW_SELF: "Bạn là người gửi nên không thể tự duyệt yêu cầu này.",
  SITE_REVIEW_ALREADY_DECIDED: "Bạn đã duyệt yêu cầu này. Cần thêm một người khác duyệt.",
  NOT_FOUND: "Không tìm thấy yêu cầu duyệt.",
};

const PAGE_LABELS: Record<string, string> = {
  catalog: "Trang danh sách sản phẩm",
  pdp: "Trang chi tiết sản phẩm",
  cart: "Trang giỏ hàng",
  info: "Trang giới thiệu",
};

const FIELD_LABELS: Record<string, string> = {
  "theme.brand_name": "Tên thương hiệu",
  "theme.tagline": "Câu giới thiệu",
  subdomain: "Tên miền phụ",
  slug: "Đường dẫn trang",
  title: "Tiêu đề trang",
};

/** Names the place in the editor that a JSON path from the backend points to. */
export function siteFieldLabel(path: string): string {
  const exact = FIELD_LABELS[path];
  if (exact) return exact;
  const section = /^(?:pages\.(\w+)\.)?sections\[(\d+)\]/.exec(path);
  if (section) {
    const page = section[1] ? (PAGE_LABELS[section[1]] ?? "Trang khác") : "Trang chủ";
    return `${page}, khối ${Number(section[2]) + 1}`;
  }
  const page = /^pages\.(\w+)\./.exec(path);
  if (page) return PAGE_LABELS[page[1]] ?? "Trang khác";
  const block = /^blocks\[(\d+)\]/.exec(path);
  if (block) return `Khối ${Number(block[1]) + 1}`;
  if (path.startsWith("navigation.header")) return "Menu đầu trang";
  if (path.startsWith("navigation.footer")) return "Menu chân trang";
  if (/^(?:seo\.|meta_)/.test(path)) return "Tối ưu tìm kiếm";
  return "Nội dung website";
}

export function siteReviewReasonText(reason: SiteReviewReason): string {
  switch (reason.rule) {
    case "KEYWORD":
      if (reason.scan_unavailable) return "Chưa kiểm tra được từ khóa cấm";
      return `${siteFieldLabel(reason.field ?? "")} có từ khóa cần kiểm tra: ${(reason.terms ?? []).join(", ")}`;
    case "FIRST_PUBLISH":
      return "Xuất bản lần đầu";
    case "PAST_VIOLATION":
      return "Cửa hàng từng vi phạm nội dung";
    default:
      return "Mọi bản cập nhật đều cần duyệt";
  }
}

const KIND_LABELS: Record<SiteReviewKind, string> = {
  SITE: "Giao diện website",
  ROLLBACK: "Khôi phục phiên bản cũ",
  PAGE: "Trang nội dung",
};

export function siteReviewSubject(review: Pick<SiteReview, "kind" | "page_title">): string {
  return review.kind === "PAGE" && review.page_title
    ? `Trang "${review.page_title}"`
    : KIND_LABELS[review.kind];
}

export function siteReviewStatusMeta(status: SiteReviewStatus): {
  label: string;
  tone: "attention" | "success" | "critical" | "neutral";
} {
  switch (status) {
    case "PENDING":
      return { label: "Chờ duyệt", tone: "attention" };
    case "APPROVED":
      return { label: "Đã duyệt", tone: "success" };
    case "REJECTED":
      return { label: "Đã từ chối", tone: "critical" };
    default:
      return { label: "Đã hủy", tone: "neutral" };
  }
}

/**
 * Seller message for a BANNED_CONTENT refusal. The backend lists `path: term, term; path: term`,
 * which must reach the seller as places in the editor.
 */
export function bannedSiteContentMessage(detail: string): string {
  const list = /banned keywords:\s*(.+)$/is.exec(detail)?.[1] ?? "";
  const places = list
    .split("; ")
    .map((entry) => /^([\w.[\]]+):\s*(.+)$/s.exec(entry.trim()))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => `${siteFieldLabel(m[1])} (${m[2].slice(0, 80)})`);
  if (places.length === 0) {
    return "Nội dung có từ khóa không được phép trên nền tảng. Vui lòng sửa rồi xuất bản lại.";
  }
  const shown = places.slice(0, 5).join("; ");
  const more = places.length > 5 ? ` và ${places.length - 5} chỗ khác` : "";
  return `Có từ khóa không được phép ở: ${shown}${more}. Vui lòng sửa rồi xuất bản lại.`;
}
