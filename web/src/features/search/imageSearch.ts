/** Shared by the BFF route and the search UI. Pure: no React, no storage. */

export const IMAGE_SEARCH_MAX_BYTES = 1024 * 1024;
export const IMAGE_SEARCH_MAX_EDGE = 1024;

export type ImageSearchStatus = "ok" | "unclear" | "unsafe" | "no_match";

export interface ImageSearchResponse {
  status: ImageSearchStatus;
  q: string;
  category: string;
  alternatives: string[];
}

const MESSAGES: Record<ImageSearchStatus, string> = {
  ok: "",
  unclear: "Chưa nhận ra sản phẩm trong ảnh. Hãy thử ảnh rõ hơn, chỉ có một món hàng.",
  unsafe: "Không thể tìm bằng ảnh này. Vui lòng chọn ảnh khác.",
  no_match: "Cửa hàng chưa có sản phẩm giống trong ảnh. Bạn thử tìm bằng từ khóa nhé.",
};

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/** Unknown data becomes "unclear", so the UI never opens an empty search. */
export function normalizeImageSearchResponse(raw: unknown): ImageSearchResponse {
  const data = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const status = text(data.status);
  const q = text(data.q);
  const category = text(data.category);
  if (status === "ok" && (q || category)) {
    const alternatives = Array.isArray(data.alternatives)
      ? data.alternatives.map(text).filter((phrase) => phrase && phrase !== q)
      : [];
    return { status, q, category, alternatives: [...new Set(alternatives)].slice(0, 2) };
  }
  return {
    status: status === "unsafe" || status === "no_match" ? status : "unclear",
    q: "",
    category: "",
    alternatives: [],
  };
}

export function imageSearchHref(r: Pick<ImageSearchResponse, "q" | "category">): string {
  if (r.q) return `/search?${new URLSearchParams({ q: r.q })}`;
  if (r.category) return `/search?${new URLSearchParams({ category: r.category })}`;
  return "/search";
}

export function imageSearchMessage(status: ImageSearchStatus): string {
  return MESSAGES[status];
}

/** Size that fits in a maxEdge square with the same ratio. It never enlarges the picture. */
export function fitWithin(
  width: number,
  height: number,
  maxEdge: number
): { width: number; height: number } {
  const scale = Math.min(1, maxEdge / Math.max(width, height, 1));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** The last photo search. It lives in the memory of the tab only (blob URL). */
export interface LastImageSearch {
  previewUrl: string;
  q: string;
  category: string;
  alternatives: string[];
}

let last: LastImageSearch | null = null;

export function setLastImageSearch(v: LastImageSearch | null): void {
  if (last && last.previewUrl !== v?.previewUrl && last.previewUrl.startsWith("blob:")) {
    URL.revokeObjectURL(last.previewUrl);
  }
  last = v;
}

export function matchLastImageSearch(q: string, category: string): LastImageSearch | null {
  if (!last) return null;
  const phrase = q.trim();
  // With a phrase, the category is only a filter that the buyer added later.
  if (phrase) return phrase === last.q || last.alternatives.includes(phrase) ? last : null;
  return !last.q && category !== "" && category === last.category ? last : null;
}
