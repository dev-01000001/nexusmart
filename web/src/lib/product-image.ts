import type { Product } from "../data/products";

export const DEFAULT_PRODUCT_FALLBACK_IMAGE = "/banners/fabric-closeup.jpg";

/**
 * Returns true when `raw` is a seed-only image token (`img:<pool>/<key>`).
 * Seed tokens are resolved and uploaded by `tools/seed` and must never reach
 * storefront view models or browser DOM.
 */
export function isSeedImageToken(raw: unknown): raw is string {
  return typeof raw === "string" && /^img:/i.test(raw.trim());
}

/**
 * Returns a trimmed, non-empty image URL, or `""` when empty or a seed `img:` token.
 */
export function usableProductImageUrl(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed || isSeedImageToken(trimmed)) return "";
  return trimmed;
}

/**
 * Single shared guard ensuring no seed-only `img:` token leaks out of any
 * `Product` view model (image, gallery, colors[].image, onModelImage,
 * videoPoster, videoUrl). Products without `img:` tokens are returned unchanged
 * by reference.
 */
export function stripSeedImageTokens(
  product: Product,
  fallbackImage = DEFAULT_PRODUCT_FALLBACK_IMAGE
): Product {
  const safeFallback = usableProductImageUrl(fallbackImage) || DEFAULT_PRODUCT_FALLBACK_IMAGE;
  const hasSeedImage = isSeedImageToken(product.image);
  const hasSeedGallery = (product.gallery ?? []).some(isSeedImageToken);
  const hasSeedColors = (product.colors ?? []).some((c) => isSeedImageToken(c.image));
  const hasSeedOnModel = isSeedImageToken(product.onModelImage);
  const hasSeedVideoPoster = isSeedImageToken(product.videoPoster);
  const hasSeedVideoUrl = isSeedImageToken(product.videoUrl);

  if (
    !hasSeedImage &&
    !hasSeedGallery &&
    !hasSeedColors &&
    !hasSeedOnModel &&
    !hasSeedVideoPoster &&
    !hasSeedVideoUrl
  ) {
    return product;
  }

  const cleanGallery = (product.gallery ?? []).map(usableProductImageUrl).filter(Boolean);
  const nextImage = hasSeedImage ? cleanGallery[0] || safeFallback : product.image;
  const nextGallery = hasSeedGallery
    ? cleanGallery.length > 0
      ? cleanGallery
      : [nextImage]
    : product.gallery;
  const nextColors = hasSeedColors
    ? product.colors.map((c) => (isSeedImageToken(c.image) ? { ...c, image: nextImage } : c))
    : product.colors;

  const next: Product = {
    ...product,
    image: nextImage,
    gallery: nextGallery,
    colors: nextColors,
  };
  if (hasSeedOnModel) delete next.onModelImage;
  if (hasSeedVideoPoster) delete next.videoPoster;
  if (hasSeedVideoUrl) delete next.videoUrl;
  return next;
}
