// Pure on-page SEO score of one product, computed from what the product form already holds.
// Google shows "<name> · <shop> · NexusMart" and the first 160 characters of the description
// (`buildSiteProductMetadata`), so those are what the checks read.
import { SEO_DESCRIPTION_LENGTH } from "../../lib/site/seo.ts";
import { clipAtWord, slugifyVietnamese } from "../../lib/text.ts";

export interface ProductSeoInput {
  name: string;
  description: string;
  images: readonly string[];
  categoryName: string;
  slug: string;
}

export interface ProductSeoCheck {
  id: string;
  ok: boolean;
  points: number;
  label: string;
  todo: string;
}

export interface ProductSeoResult {
  score: number;
  tone: "success" | "attention" | "critical";
  toneLabel: string;
  checks: ProductSeoCheck[];
}

/** Attribute the form sends to the AI writer; the assistant prompt knows it by this exact name. */
export const SEO_KEYWORD_ATTRIBUTE = "Từ khóa khách hay tìm";

const NAME_MIN = 25;
const NAME_MAX = 70;
const DESCRIPTION_MIN = 300;
const IMAGES_MIN = 3;
const SLUG_MAX = 80;

const AD_PHRASES = ["sale", "giá rẻ", "giảm giá", "hot", "freeship"];
/** "hot" that is part of what the product is, not an ad: hot pants, hot dog, Hot Wheels. */
const HOT_IN_PRODUCT_TYPE = / hot (?=(?:pants?|dogs?|wheels) )/g;
/** ©, ® and ™ count as pictographs in Unicode but are normal in a brand name. */
const EMOJI = /(?![©®™])[\p{Extended_Pictographic}\p{Regional_Indicator}]/u;
const REPEATED_MARKS = /[!?]{2,}|([*~.,=_-])\1+/;

/** NFC first: a decomposed "ấ" is three code points and would inflate every length. */
function clean(text: string): string {
  return text.normalize("NFC").trim();
}

function charCount(text: string): number {
  return Array.from(text).length;
}

/** " áo thun nam ": padded with spaces, so `includes(" thun ")` matches whole words only. */
function wordsOf(text: string): string {
  const words = clean(text)
    .toLowerCase()
    .match(/[\p{L}\p{M}\p{N}]+/gu);
  return words ? ` ${words.join(" ")} ` : "";
}

function openingOf(description: string): string {
  return clipAtWord(clean(description), SEO_DESCRIPTION_LENGTH);
}

function nameLengthTodo(length: number): string {
  if (length === 0) return `Chưa có tên. Nhập tên dài ${NAME_MIN} đến ${NAME_MAX} ký tự.`;
  if (length < NAME_MIN) return `Tên có ${length} ký tự. Thêm chất liệu, màu hoặc công dụng.`;
  return `Tên có ${length} ký tự. Rút gọn còn tối đa ${NAME_MAX} ký tự.`;
}

/** What makes the name read like an advert; empty when nothing does. */
function nameStyleTodos(name: string): string[] {
  const todos: string[] = [];
  if (name === name.toUpperCase() && name !== name.toLowerCase()) {
    todos.push("Tên đang viết hoa toàn bộ. Chỉ viết hoa chữ đầu và tên riêng.");
  }
  if (EMOJI.test(name)) todos.push("Bỏ emoji khỏi tên.");
  const marks = REPEATED_MARKS.exec(name)?.[0];
  if (marks) todos.push(`Bỏ dấu lặp "${marks}".`);
  const words = wordsOf(name).replace(HOT_IN_PRODUCT_TYPE, " ");
  const ads = AD_PHRASES.filter((phrase) => words.includes(` ${phrase} `));
  if (ads.length > 0) todos.push(`Bỏ lời rao ${ads.map((ad) => `"${ad}"`).join(", ")}.`);
  return todos;
}

export function scoreProductSeo(input: ProductSeoInput): ProductSeoResult {
  const name = clean(input.name);
  const nameLength = charCount(name);
  const styleTodos = nameStyleTodos(name);
  const descriptionLength = charCount(clean(input.description));
  const leadWords = wordsOf(name).trim().split(" ").slice(0, 2).join(" ");
  const imageCount = input.images.filter((url) => url.trim()).length;
  const customSlug = input.slug.trim();
  const slugLength = charCount(customSlug || slugifyVietnamese(name));

  const checks: ProductSeoCheck[] = [
    {
      id: "name-length",
      ok: nameLength >= NAME_MIN && nameLength <= NAME_MAX,
      points: 20,
      label: `Tên dài ${NAME_MIN} đến ${NAME_MAX} ký tự`,
      todo: nameLengthTodo(nameLength),
    },
    {
      id: "name-style",
      ok: nameLength > 0 && styleTodos.length === 0,
      points: 10,
      label: "Tên viết tự nhiên, không lời rao",
      todo: nameLength > 0 ? styleTodos.join(" ") : "Chưa có tên. Nhập tên sản phẩm.",
    },
    {
      id: "description-length",
      ok: descriptionLength >= DESCRIPTION_MIN,
      points: 20,
      label: `Mô tả từ ${DESCRIPTION_MIN} ký tự`,
      todo:
        descriptionLength > 0
          ? `Mô tả có ${descriptionLength} ký tự. Viết thêm ít nhất ${DESCRIPTION_MIN - descriptionLength} ký tự về chất liệu, kích thước, cách dùng.`
          : `Chưa có mô tả. Viết ít nhất ${DESCRIPTION_MIN} ký tự.`,
    },
    {
      id: "description-opening",
      ok: leadWords !== "" && wordsOf(openingOf(input.description)).includes(` ${leadWords} `),
      points: 15,
      label: "Câu đầu mô tả nhắc tới sản phẩm",
      todo: leadWords
        ? `Nhắc "${leadWords}" trong ${SEO_DESCRIPTION_LENGTH} ký tự đầu của mô tả, phần Google hiển thị.`
        : "Nhập tên sản phẩm, rồi nhắc lại tên ở câu đầu của mô tả.",
    },
    {
      id: "image",
      ok: imageCount >= 1,
      points: 15,
      label: "Có ảnh sản phẩm",
      todo: "Chưa có ảnh. Thêm ít nhất 1 ảnh.",
    },
    {
      id: "image-count",
      ok: imageCount >= IMAGES_MIN,
      points: 10,
      label: `Có từ ${IMAGES_MIN} ảnh`,
      todo: `Đang có ${imageCount} ảnh. Thêm ${IMAGES_MIN - imageCount} ảnh chụp góc khác hoặc cận chất liệu.`,
    },
    {
      id: "category",
      ok: input.categoryName.trim() !== "",
      points: 5,
      label: "Đã chọn danh mục",
      todo: "Chưa có danh mục. Chọn danh mục đúng với sản phẩm.",
    },
    {
      id: "slug",
      ok: nameLength > 0 && slugLength > 0 && slugLength <= SLUG_MAX,
      points: 5,
      label: `Đường dẫn tối đa ${SLUG_MAX} ký tự`,
      todo:
        nameLength === 0
          ? "Chưa có tên. Nhập tên để tạo đường dẫn."
          : slugLength === 0
            ? "Chưa tạo được đường dẫn từ tên. Nhập đường dẫn bằng chữ không dấu."
            : customSlug
              ? `Đường dẫn có ${slugLength} ký tự. Rút gọn còn tối đa ${SLUG_MAX} ký tự.`
              : `Đường dẫn tạo từ tên có ${slugLength} ký tự. Rút gọn tên hoặc nhập đường dẫn ngắn hơn.`,
    },
  ];

  const score = checks.reduce((sum, check) => sum + (check.ok ? check.points : 0), 0);
  if (score >= 80) return { score, tone: "success", toneLabel: "Tốt", checks };
  if (score >= 50) return { score, tone: "attention", toneLabel: "Cần cải thiện", checks };
  return { score, tone: "critical", toneLabel: "Yếu", checks };
}

/** Whether the name and the opening use the keyword as whole words; null without a keyword. */
export function checkSeoKeyword(
  input: Pick<ProductSeoInput, "name" | "description">,
  keyword: string
): { inName: boolean; inOpening: boolean } | null {
  const phrase = wordsOf(keyword);
  if (!phrase) return null;
  return {
    inName: wordsOf(input.name).includes(phrase),
    inOpening: wordsOf(openingOf(input.description)).includes(phrase),
  };
}
