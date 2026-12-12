// Pure filter and count helpers for the Seller Engagement "Đánh giá" tab (L4).
// Uses `review_count` from `/api/seller/products`; never relies on `rating_count`.
// Safe for client components and `node --test` (type stripping).

export type SellerInteractionTab = "reviews" | "notifications";

export interface ReviewableSellerProduct {
  name: string;
  review_count?: number;
}

export function resolveInteractionTabParam(raw: string | null | undefined): SellerInteractionTab {
  const key = (raw ?? "").trim().toLowerCase();
  if (key === "notifications" || key === "thong-bao") {
    return "notifications";
  }
  return "reviews";
}

export function getInteractionPageTitle(tab: SellerInteractionTab): string {
  return tab === "notifications" ? "Thông báo" : "Đánh giá";
}

export function getProductReviewCount(
  product: { review_count?: number } | null | undefined
): number {
  const raw = product?.review_count;
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) {
    return 0;
  }
  return Math.trunc(raw);
}

export function canShowAiReviewSummaryButton(
  product: { review_count?: number } | null | undefined
): boolean {
  return getProductReviewCount(product) >= 1;
}

export function filterReviewedProducts<T extends ReviewableSellerProduct>(
  products: ReadonlyArray<T>,
  query = ""
): T[] {
  const reviewed = products.filter((p) => getProductReviewCount(p) > 0);
  const q = query.trim().toLowerCase();
  if (!q) return reviewed;
  return reviewed.filter((p) => p.name.toLowerCase().includes(q));
}

export function countReviewedProducts(products: ReadonlyArray<{ review_count?: number }>): number {
  let count = 0;
  for (const product of products) {
    if (getProductReviewCount(product) > 0) {
      count += 1;
    }
  }
  return count;
}
