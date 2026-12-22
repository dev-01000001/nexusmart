// Pure helpers for the SEO tab and the AI suggestion panel (run directly by `node --test`).
import type { GatewaySitePage } from "../../../lib/gateway-types.ts";
import {
  SEO_DESCRIPTION_LENGTH,
  hasSubstantiveSiteContent,
  siteShareImage,
  type SeoSiteConfig,
} from "../../../lib/site/seo.ts";
import type { GwSellerProduct } from "../sellerApiTypes.ts";

export const MAX_SEO_KEYWORDS = 5;
export const MAX_SEO_KEYWORD_LENGTH = 60;
const MAX_SUMMARY_LENGTH = 2000;
const MAX_NAME_LENGTH = 200;
const MAX_PRODUCT_NAMES = 20;
const MAX_SEEN_TITLES = 12;

export interface SeoSuggestion {
  title: string;
  description: string;
}

/** Body of `POST /api/seller/assistant/suggest-seo`. An empty `page_title` means the home page. */
export interface SuggestSeoInput {
  shop_name: string;
  page_title: string;
  summary: string;
  product_names: string[];
  keywords: string[];
  seen_titles: string[];
}

function asText(value: unknown, maxLength: number): string {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

function asTexts(value: unknown, maxItems: number): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => asText(item, MAX_NAME_LENGTH))
    .filter(Boolean)
    .slice(0, maxItems);
}

export function readSuggestSeoInput(raw: unknown): SuggestSeoInput {
  const src = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    shop_name: asText(src.shop_name, MAX_NAME_LENGTH),
    page_title: asText(src.page_title, MAX_NAME_LENGTH),
    summary: asText(src.summary, MAX_SUMMARY_LENGTH),
    product_names: asTexts(src.product_names, MAX_PRODUCT_NAMES),
    keywords: asTexts(src.keywords, MAX_SEO_KEYWORDS + 1),
    seen_titles: asTexts(src.seen_titles, MAX_SEEN_TITLES),
  };
}

/** Why AI cannot write yet, or null when there is enough to go on. */
export function suggestSeoInputError(input: SuggestSeoInput): string | null {
  if (
    input.keywords.length > MAX_SEO_KEYWORDS ||
    input.keywords.some((keyword) => Array.from(keyword).length > MAX_SEO_KEYWORD_LENGTH)
  ) {
    return `Nhập tối đa ${MAX_SEO_KEYWORDS} từ khóa, mỗi từ khóa tối đa ${MAX_SEO_KEYWORD_LENGTH} ký tự.`;
  }
  if (!input.summary && input.product_names.length === 0 && input.keywords.length === 0) {
    return "Chưa đủ thông tin để viết. Thêm nội dung trang hoặc nhập từ khóa.";
  }
  return null;
}

export function normalizeSeoSuggestions(raw: unknown): SeoSuggestion[] {
  const list = (raw as { suggestions?: unknown } | null)?.suggestions;
  if (!Array.isArray(list)) return [];
  return list
    .map((item: Partial<SeoSuggestion> | null) => ({
      title: asText(item?.title, MAX_NAME_LENGTH),
      description: asText(item?.description, 2 * SEO_DESCRIPTION_LENGTH),
    }))
    .filter((item) => item.title && item.description);
}

export function parseSeoKeywords(raw: string): string[] {
  return raw
    .split(/[,;\n]/)
    .map((keyword) => keyword.trim())
    .filter(Boolean);
}

export interface SeoCheck {
  id: string;
  ok: boolean;
  label: string;
  /** What is wrong and what to do, shown while the check fails. */
  todo: string;
  /** Places to fix it, when they are on another screen. */
  links?: Array<{ label: string; href: string }>;
}

const MAX_LINKS = 3;

function lengthCheck(
  id: string,
  name: string,
  text: string,
  [min, max]: [number, number],
  whenEmpty: string
): SeoCheck {
  const length = Array.from(text.trim()).length;
  return {
    id,
    ok: length >= min && length <= max,
    label: `${name} dài ${min} đến ${max} ký tự`,
    todo: length === 0 ? whenEmpty : `Hiện có ${length} ký tự.`,
  };
}

export function buildSeoChecklist(input: {
  config: SeoSiteConfig;
  published: boolean;
  pages: ReadonlyArray<Pick<GatewaySitePage, "id" | "title" | "status" | "meta_description">>;
  products: ReadonlyArray<
    Pick<GwSellerProduct, "id" | "name" | "status" | "description" | "images">
  >;
}): SeoCheck[] {
  const { config } = input;
  const livePages = input.pages.filter((page) => page.status.toUpperCase() === "PUBLISHED");
  const pagesTodo = livePages.filter((page) => !page.meta_description.trim());
  const liveProducts = input.products.filter((p) => p.status.toUpperCase() === "APPROVED");
  const productsTodo = liveProducts.filter((p) => !p.description.trim() || p.images.length === 0);

  const checks: SeoCheck[] = [
    {
      id: "published",
      ok: input.published,
      label: "Website đã xuất bản",
      todo: "Google chỉ tìm thấy website sau khi xuất bản.",
    },
    {
      id: "content",
      ok: hasSubstantiveSiteContent(config),
      label: "Trang chủ có nội dung",
      todo: "Trang chủ chưa có khối nào hiển thị nên website bị ẩn khỏi Google.",
    },
    lengthCheck(
      "title",
      "Tiêu đề trang chủ",
      config.seo?.meta_title ?? "",
      [30, 60],
      "Chưa viết. Google đang hiện tên cửa hàng."
    ),
    lengthCheck(
      "description",
      "Mô tả trang chủ",
      config.seo?.meta_description ?? "",
      [70, SEO_DESCRIPTION_LENGTH],
      "Chưa viết. Google đang hiện khẩu hiệu của cửa hàng."
    ),
    {
      id: "image",
      ok: siteShareImage(config) !== "",
      label: "Có ảnh khi chia sẻ liên kết",
      todo: "Chọn ảnh chia sẻ để liên kết gửi qua Zalo, Facebook có hình.",
    },
  ];
  if (livePages.length > 0) {
    checks.push({
      id: "pages",
      ok: pagesTodo.length === 0,
      label: "Trang nội dung có mô tả tìm kiếm",
      todo: `Còn ${pagesTodo.length} trang chưa có mô tả.`,
      links: pagesTodo.slice(0, MAX_LINKS).map((page) => ({
        label: page.title,
        href: `/seller/site/pages/${page.id}`,
      })),
    });
  }
  if (liveProducts.length > 0) {
    checks.push({
      id: "products",
      ok: productsTodo.length === 0,
      label: "Sản phẩm có ảnh và mô tả",
      todo: `Còn ${productsTodo.length} sản phẩm thiếu ảnh hoặc mô tả.`,
      links: productsTodo.slice(0, MAX_LINKS).map((product) => ({
        label: product.name,
        href: `/seller/products/${product.id}`,
      })),
    });
  }
  return checks;
}
