// Pure client & server utilities for Seller Site Pages & 5-block ADR-0001 content editor.
// Mirrors services/user/internal/site/page_blocks.go strictly. Zero DOM/React deps for Node tests.
import type { GatewaySitePageBlock, GatewaySitePageStatus } from "../../../../lib/gateway-types.ts";
import {
  checkUnsafeText,
  validateImageUrlStrict,
  validateShopMediaOwnership,
} from "../../../site/templateValidator.ts";

export const MAX_SITE_PAGES = 30;
export const MAX_PAGE_BLOCKS = 40;
export const MAX_PAGE_BLOCKS_BYTES = 64 * 1024;
export const MAX_PAGE_SLUG_LENGTH = 80;
export const MAX_PAGE_TITLE_RUNES = 120;
export const MAX_PAGE_META_TITLE_RUNES = 70;
export const MAX_PAGE_META_DESC_RUNES = 160;

export const PAGE_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const PAGE_BLOCK_ID_RE = /^[a-z0-9-]{1,40}$/;

const CONTROL_CHAR_NO_NL_RE = /[\u0000-\u001F\u007F]/;
const CONTROL_CHAR_ALLOW_NL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

export const SYSTEM_PAGE_SLUGS = ["about", "policies"] as const;
export type SystemPageSlug = (typeof SYSTEM_PAGE_SLUGS)[number];

export const RESERVED_PAGE_SLUGS = new Set<string>([
  "products",
  "collections",
  "pages",
  "search",
  "flash-sale",
  "vouchers",
  "cart",
  "checkout",
  "orders",
  "track-order",
  "account",
  "login",
  "register",
  "forgot-password",
  "reset-password",
  "api",
  "s",
  "seller",
  "admin",
  "media",
  "robots",
  "sitemap",
  "new",
  "edit",
]);

export type SitePageBlockType = GatewaySitePageBlock["type"];
export type SitePageBlockWithId = GatewaySitePageBlock & { id: string };

export const SITE_PAGE_BLOCK_META: Record<
  SitePageBlockType,
  { label: string; description: string }
> = {
  heading: { label: "Tiêu đề", description: "Tiêu đề mục (H2 hoặc H3)" },
  paragraph: { label: "Đoạn văn", description: "Nội dung văn bản thuần nhiều đoạn" },
  list: { label: "Danh sách", description: "Danh sách gạch đầu dòng hoặc đánh số" },
  image: { label: "Hình ảnh", description: "Ảnh minh họa có mô tả và chú thích" },
  faq: { label: "Hỏi đáp (FAQ)", description: "Danh sách câu hỏi thường gặp đóng/mở" },
};

export const SITE_PAGE_BLOCK_ORDER: readonly SitePageBlockType[] = [
  "heading",
  "paragraph",
  "list",
  "image",
  "faq",
];

export const PAGE_IMAGE_ASPECT_OPTIONS: ReadonlyArray<{
  value: "" | "16:9" | "4:3" | "3:4" | "1:1";
  label: string;
}> = [
  { value: "", label: "Tự động theo ảnh" },
  { value: "16:9", label: "Ngang 16:9" },
  { value: "4:3", label: "Tiêu chuẩn 4:3" },
  { value: "3:4", label: "Dọc 3:4" },
  { value: "1:1", label: "Vuông 1:1" },
];

export const SYSTEM_PAGE_CARDS: ReadonlyArray<{
  slug: SystemPageSlug;
  defaultTitle: string;
  publicPath: string;
  description: string;
}> = [
  {
    slug: "about",
    defaultTitle: "Giới thiệu",
    publicPath: "/about",
    description: "Câu chuyện thương hiệu, nguồn gốc sản phẩm và quy trình làm hàng của cửa hàng.",
  },
  {
    slug: "policies",
    defaultTitle: "Chính sách bán hàng",
    publicPath: "/policies",
    description: "Quy định giao nhận, đổi trả, bảo hành và hỗ trợ khách hàng tại cửa hàng.",
  },
];

export function isSystemPageSlug(slug: string): slug is SystemPageSlug {
  const clean = slug.trim().toLowerCase();
  return clean === "about" || clean === "policies";
}

export function getPublicPathForPageSlug(slug: string): string {
  const clean = slug.trim().toLowerCase();
  if (clean === "about") return "/about";
  if (clean === "policies") return "/policies";
  return `/pages/${encodeURIComponent(clean)}`;
}

export function slugifyPageTitle(rawTitle: string): string {
  return rawTitle
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_PAGE_SLUG_LENGTH)
    .replace(/-+$/, "");
}

export function validatePageSlugClient(raw: string): string | null {
  const s = raw.trim().toLowerCase();
  if (!s) {
    return "Vui lòng nhập đường dẫn (slug) cho trang.";
  }
  if (s.length > MAX_PAGE_SLUG_LENGTH || !PAGE_SLUG_RE.test(s)) {
    return `Đường dẫn chỉ gồm chữ thường không dấu, số và dấu gạch ngang, tối đa ${MAX_PAGE_SLUG_LENGTH} ký tự.`;
  }
  if (RESERVED_PAGE_SLUGS.has(s)) {
    return "Đường dẫn này trùng với trang hệ thống. Vui lòng chọn đường dẫn khác.";
  }
  return null;
}

export function generatePageBlockId(
  type: SitePageBlockType,
  existingIds: ReadonlySet<string>
): string {
  let seq = existingIds.size + 1;
  let candidate = `blk-${type}-${seq}`;
  while (existingIds.has(candidate) || !PAGE_BLOCK_ID_RE.test(candidate)) {
    seq += 1;
    candidate = `blk-${type}-${seq}`;
  }
  return candidate;
}

export function ensurePageBlockIds(
  blocks: ReadonlyArray<GatewaySitePageBlock>
): SitePageBlockWithId[] {
  const seen = new Set<string>();
  return blocks.map((blk) => {
    const rawId = typeof blk.id === "string" ? blk.id.trim().toLowerCase() : "";
    const validId =
      rawId && PAGE_BLOCK_ID_RE.test(rawId) && !seen.has(rawId)
        ? rawId
        : generatePageBlockId(blk.type, seen);
    seen.add(validId);
    return { ...blk, id: validId } as SitePageBlockWithId;
  });
}

export function createDefaultPageBlock(
  type: SitePageBlockType,
  existingIds: ReadonlySet<string>
): SitePageBlockWithId {
  const id = generatePageBlockId(type, existingIds);
  switch (type) {
    case "heading":
      return { id, type: "heading", props: { text: "", level: "h2" } };
    case "paragraph":
      return { id, type: "paragraph", props: { text: "" } };
    case "list":
      return { id, type: "list", props: { style: "bullet", items: [""] } };
    case "image":
      return {
        id,
        type: "image",
        props: { image_url: "", alt: "", caption: "", aspect: "16:9" },
      };
    case "faq":
      return {
        id,
        type: "faq",
        props: {
          title: "Câu hỏi thường gặp",
          items: [{ question: "", answer: "" }],
        },
      };
  }
}

export function cleanPageBlocksPayload(
  blocks: ReadonlyArray<SitePageBlockWithId>
): SitePageBlockWithId[] {
  const normalized = ensurePageBlockIds(blocks);
  return normalized.map((blk): SitePageBlockWithId => {
    switch (blk.type) {
      case "heading":
        return {
          id: blk.id,
          type: "heading",
          props: {
            text: blk.props.text.trim(),
            level: blk.props.level === "h3" ? "h3" : "h2",
          },
        };
      case "paragraph":
        return {
          id: blk.id,
          type: "paragraph",
          props: { text: blk.props.text.trim() },
        };
      case "list":
        return {
          id: blk.id,
          type: "list",
          props: {
            style: blk.props.style === "ordered" ? "ordered" : "bullet",
            items: blk.props.items.map((it) => it.trim()),
          },
        };
      case "image":
        return {
          id: blk.id,
          type: "image",
          props: {
            image_url: blk.props.image_url.trim(),
            alt: blk.props.alt.trim(),
            caption: blk.props.caption.trim(),
            aspect:
              blk.props.aspect === "16:9" ||
              blk.props.aspect === "4:3" ||
              blk.props.aspect === "3:4" ||
              blk.props.aspect === "1:1"
                ? blk.props.aspect
                : "",
          },
        };
      case "faq":
        return {
          id: blk.id,
          type: "faq",
          props: {
            title: blk.props.title.trim(),
            items: blk.props.items.map((it) => ({
              question: it.question.trim(),
              answer: it.answer.trim(),
            })),
          },
        };
    }
  });
}

export function estimateBlocksByteLength(blocks: ReadonlyArray<GatewaySitePageBlock>): number {
  return new TextEncoder().encode(JSON.stringify(blocks)).length;
}

function validateTextField(
  raw: string,
  minRunes: number,
  maxRunes: number,
  allowNewlines: boolean,
  label: string
): string | null {
  const ctrlRe = allowNewlines ? CONTROL_CHAR_ALLOW_NL_RE : CONTROL_CHAR_NO_NL_RE;
  if (ctrlRe.test(raw)) {
    return `${label} chứa ký tự điều khiển không hợp lệ.`;
  }
  const unsafe = checkUnsafeText(raw);
  if (unsafe) {
    return `${label} bị từ chối vì ${unsafe}.`;
  }
  const len = Array.from(raw.trim()).length;
  if (len < minRunes) {
    return minRunes === 1
      ? `Vui lòng nhập ${label.toLowerCase()}.`
      : `${label} cần tối thiểu ${minRunes} ký tự.`;
  }
  if (len > maxRunes) {
    return `${label} tối đa ${maxRunes} ký tự.`;
  }
  return null;
}

export interface ValidateSitePageDraftInput {
  slug: string;
  title: string;
  meta_title: string;
  meta_description: string;
  og_image_url: string;
  blocks: ReadonlyArray<GatewaySitePageBlock>;
  isSystem?: boolean;
  shopId?: string;
}

export interface ValidateSitePageDraftResult {
  ok: boolean;
  errors: Record<string, string>;
  firstError: string | null;
}

export function validateSitePageDraftClient(
  input: ValidateSitePageDraftInput
): ValidateSitePageDraftResult {
  const errors: Record<string, string> = {};
  const addErr = (key: string, msg: string | null) => {
    if (msg && !errors[key]) errors[key] = msg;
  };

  addErr("title", validateTextField(input.title, 1, MAX_PAGE_TITLE_RUNES, false, "Tiêu đề trang"));
  if (!input.isSystem) {
    addErr("slug", validatePageSlugClient(input.slug));
  }
  addErr(
    "meta_title",
    validateTextField(input.meta_title, 0, MAX_PAGE_META_TITLE_RUNES, false, "Tiêu đề tìm kiếm")
  );
  addErr(
    "meta_description",
    validateTextField(input.meta_description, 0, MAX_PAGE_META_DESC_RUNES, false, "Mô tả tìm kiếm")
  );
  const ogErr = validateImageUrlStrict(input.og_image_url, false);
  if (ogErr) {
    addErr("og_image_url", ogErr);
  } else if (input.shopId && input.og_image_url.trim()) {
    addErr("og_image_url", validateShopMediaOwnership(input.og_image_url, input.shopId));
  }

  if (input.blocks.length > MAX_PAGE_BLOCKS) {
    addErr("blocks", `Mỗi trang hỗ trợ tối đa ${MAX_PAGE_BLOCKS} khối nội dung.`);
  }
  const byteLen = estimateBlocksByteLength(input.blocks);
  if (byteLen > MAX_PAGE_BLOCKS_BYTES) {
    addErr(
      "blocks",
      `Nội dung trang vượt quá giới hạn ${Math.round(MAX_PAGE_BLOCKS_BYTES / 1024)} KB.`
    );
  }

  const seenIds = new Set<string>();
  for (let i = 0; i < input.blocks.length; i++) {
    const blk = input.blocks[i];
    const prefix = `blocks.${i}`;
    const blkLabel = `Khối #${i + 1} (${SITE_PAGE_BLOCK_META[blk.type]?.label ?? blk.type})`;

    if (blk.id) {
      if (!PAGE_BLOCK_ID_RE.test(blk.id)) {
        addErr(prefix, `${blkLabel}: mã khối không hợp lệ.`);
      } else if (seenIds.has(blk.id)) {
        addErr(prefix, `${blkLabel}: mã khối bị trùng lặp.`);
      } else {
        seenIds.add(blk.id);
      }
    }

    switch (blk.type) {
      case "heading": {
        addErr(
          `${prefix}.text`,
          validateTextField(blk.props.text, 1, 160, false, `${blkLabel} — Tiêu đề`)
        );
        if (blk.props.level !== "h2" && blk.props.level !== "h3") {
          addErr(`${prefix}.level`, `${blkLabel}: cấp tiêu đề phải là H2 hoặc H3.`);
        }
        break;
      }
      case "paragraph": {
        addErr(
          `${prefix}.text`,
          validateTextField(blk.props.text, 1, 4000, true, `${blkLabel} — Đoạn văn`)
        );
        break;
      }
      case "list": {
        if (blk.props.style !== "bullet" && blk.props.style !== "ordered") {
          addErr(`${prefix}.style`, `${blkLabel}: kiểu danh sách không hợp lệ.`);
        }
        if (blk.props.items.length < 1 || blk.props.items.length > 30) {
          addErr(`${prefix}.items`, `${blkLabel}: cần từ 1 đến 30 mục danh sách.`);
        }
        blk.props.items.forEach((item, j) => {
          addErr(
            `${prefix}.items.${j}`,
            validateTextField(item, 1, 300, false, `${blkLabel} — Mục ${j + 1}`)
          );
        });
        break;
      }
      case "image": {
        const imgErr = validateImageUrlStrict(blk.props.image_url, true);
        if (imgErr) {
          addErr(`${prefix}.image_url`, `${blkLabel}: ${imgErr}`);
        } else if (input.shopId && blk.props.image_url.trim()) {
          const ownErr = validateShopMediaOwnership(blk.props.image_url, input.shopId);
          if (ownErr) addErr(`${prefix}.image_url`, `${blkLabel}: ${ownErr}`);
        }
        addErr(
          `${prefix}.alt`,
          validateTextField(blk.props.alt, 0, 160, false, `${blkLabel} — Mô tả ảnh`)
        );
        addErr(
          `${prefix}.caption`,
          validateTextField(blk.props.caption, 0, 240, false, `${blkLabel} — Chú thích ảnh`)
        );
        break;
      }
      case "faq": {
        addErr(
          `${prefix}.title`,
          validateTextField(blk.props.title, 0, 120, false, `${blkLabel} — Tiêu đề hỏi đáp`)
        );
        if (blk.props.items.length < 1 || blk.props.items.length > 20) {
          addErr(`${prefix}.items`, `${blkLabel}: cần từ 1 đến 20 câu hỏi.`);
        }
        blk.props.items.forEach((item, j) => {
          addErr(
            `${prefix}.items.${j}.question`,
            validateTextField(item.question, 1, 200, false, `${blkLabel} — Câu hỏi ${j + 1}`)
          );
          addErr(
            `${prefix}.items.${j}.answer`,
            validateTextField(item.answer, 1, 1500, true, `${blkLabel} — Câu trả lời ${j + 1}`)
          );
        });
        break;
      }
    }
  }

  const keys = Object.keys(errors);
  return {
    ok: keys.length === 0,
    errors,
    firstError: keys.length > 0 ? errors[keys[0]] : null,
  };
}

export function getSitePageStatusMeta(status: GatewaySitePageStatus | string | undefined): {
  label: string;
  tone: "success" | "info" | "neutral";
} {
  switch ((status ?? "").toUpperCase()) {
    case "PUBLISHED":
      return { label: "Đã xuất bản", tone: "success" };
    case "HIDDEN":
      return { label: "Đang ẩn", tone: "neutral" };
    case "DRAFT":
    default:
      return { label: "Bản nháp", tone: "info" };
  }
}
