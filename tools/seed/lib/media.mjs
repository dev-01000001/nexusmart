import { existsSync, readFileSync } from "node:fs";
import { extname, resolve, sep } from "node:path";

export const ALLOWED_IMAGE_CONTENT_TYPES = {
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
};

/**
 * Resolve an image key ("<shop-slug>/<name>") to its cache file path and MIME type.
 * Rejects path traversal, absolute paths, and control characters.
 */
export function resolveImageFilePath(imageKey, imageDir) {
  if (typeof imageKey !== "string" || imageKey.trim() === "") {
    throw new Error(`Invalid image key: ${JSON.stringify(imageKey)}`);
  }
  const key = imageKey.trim();
  if (
    key.startsWith("/") ||
    key.endsWith("/") ||
    key.includes("\\") ||
    /[\x00-\x1f]/.test(key)
  ) {
    throw new Error(`Invalid image key "${imageKey}"`);
  }
  const segments = key.split("/");
  if (segments.some((seg) => !seg || seg === "." || seg === "..")) {
    throw new Error(`Invalid image key "${imageKey}"`);
  }

  const ext = extname(key).toLowerCase();
  const relPath = ext in ALLOWED_IMAGE_CONTENT_TYPES ? key : `${key}.webp`;
  const finalExt = extname(relPath).toLowerCase();
  const contentType = ALLOWED_IMAGE_CONTENT_TYPES[finalExt];
  if (!contentType) {
    throw new Error(`Unsupported image extension for key "${imageKey}"`);
  }

  const rootDir = resolve(imageDir);
  const filePath = resolve(rootDir, relPath);
  if (filePath !== rootDir && !filePath.startsWith(rootDir + sep)) {
    throw new Error(`Invalid image key "${imageKey}": escapes image directory`);
  }

  return { filePath, contentType };
}

/**
 * Check a collection of image keys against both the manifest (images.json) and the local image cache.
 */
export function findMissingImageKeys(imageKeys, manifest, imageDir) {
  const uniqueKeys = [...new Set(imageKeys)].sort();
  const missingInManifest = [];
  const missingFiles = [];
  const missingSet = new Set();

  for (const key of uniqueKeys) {
    const inManifest =
      manifest != null &&
      typeof manifest === "object" &&
      Object.prototype.hasOwnProperty.call(manifest, key);
    if (!inManifest) {
      missingInManifest.push(key);
      missingSet.add(key);
    }

    let fileExists = false;
    try {
      const { filePath } = resolveImageFilePath(key, imageDir);
      fileExists = existsSync(filePath);
    } catch {
      fileExists = false;
    }
    if (!fileExists) {
      missingFiles.push(key);
      missingSet.add(key);
    }
  }

  return {
    missingInManifest,
    missingFiles,
    missing: [...missingSet].sort(),
  };
}

/**
 * Upload a cached image to SeaweedFS via POST /api/v1/seller/media as the owning seller.
 * Interface consumed by verticals.mjs and Task 4 (catalog-gen pool).
 *
 * @returns {Promise<string>} Relative media URL ("/media/shops/<shop_id>/<sha256>.<ext>")
 */
export async function uploadImage(apiFn, sellerToken, imageKey, imageDir) {
  const { filePath, contentType } = resolveImageFilePath(imageKey, imageDir);
  if (!existsSync(filePath)) {
    throw new Error(`Missing image file for key "${imageKey}": ${filePath}`);
  }
  const bytes = readFileSync(filePath);
  if (bytes.length === 0) {
    throw new Error(`Empty image file for key "${imageKey}": ${filePath}`);
  }

  const res = await apiFn("POST", "/api/v1/seller/media", {
    token: sellerToken,
    rawBody: bytes,
    headers: { "Content-Type": contentType },
  });
  const url = res?.data?.media?.url;
  if (typeof url !== "string" || !url.startsWith("/media/shops/")) {
    throw new Error(
      `POST /api/v1/seller/media for "${imageKey}" returned unexpected url: ${JSON.stringify(url)}`
    );
  }
  return url;
}
