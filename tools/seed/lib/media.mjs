import crypto from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { extname, resolve, sep } from "node:path";
import { deflateSync } from "node:zlib";

export const ALLOWED_IMAGE_CONTENT_TYPES = {
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
};

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// Standard IEEE 802.3 CRC-32 lookup table (avoids zlib.crc32 for broader Node compatibility).
const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i += 1) {
  let c = i;
  for (let k = 0; k < 8; k += 1) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[i] = c >>> 0;
}

/**
 * Compute unsigned IEEE 802.3 CRC-32 for a Buffer/Uint8Array.
 */
export function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([lenBuf, body, crcBuf]);
}

function hslToRgb(hDeg, s, l) {
  const h = (((hDeg % 360) + 360) % 360) / 360;
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue2rgb = (tRaw) => {
    let t = tRaw;
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [
    Math.round(hue2rgb(h + 1 / 3) * 255),
    Math.round(hue2rgb(h) * 255),
    Math.round(hue2rgb(h - 1 / 3) * 255),
  ];
}

/**
 * Determine fallback PNG dimensions matching storefront aspect ratios:
 * - banner / hero keys -> 1200x600 (2:1 landscape)
 * - logos / products / collections / lookbook -> 800x800 (1:1 square)
 */
export function fallbackImageDimensions(imageKey) {
  const normalized = String(imageKey || "")
    .trim()
    .toLowerCase()
    .replace(/\.[a-z0-9]+$/, "");
  const lastSegment = normalized.split("/").pop() || "";
  if (
    lastSegment === "banner" ||
    lastSegment === "hero" ||
    lastSegment.endsWith("-banner") ||
    lastSegment.endsWith("-hero") ||
    lastSegment.startsWith("banner-") ||
    lastSegment.startsWith("hero-")
  ) {
    return { width: 1200, height: 600 };
  }
  return { width: 800, height: 800 };
}

/**
 * Derive a deterministic pleasant RGB color from the shop prefix and full image key.
 * Each shop gets a cohesive hue family while every key receives a distinct shade.
 */
export function fallbackImageColor(imageKey, keyDigest = null) {
  const key = String(imageKey || "").trim();
  const shopSlug = key.split("/")[0] || key;
  const shopDigest = crypto.createHash("sha256").update(shopSlug).digest();
  const digest = keyDigest || crypto.createHash("sha256").update(key).digest();

  const shopBaseHue = (shopDigest.readUInt16BE(0) / 65535) * 360;
  const hueOffset = (digest[0] / 255) * 50 - 25;
  const saturation = 0.3 + (digest[1] / 255) * 0.32;
  const lightness = 0.38 + (digest[2] / 255) * 0.36;
  return hslToRgb(shopBaseHue + hueOffset, saturation, lightness);
}

/**
 * Generate a deterministic solid-color PNG (color type 3 indexed, 1-bit depth) for dev fallback.
 * Uses a 2-entry palette ([r, g, b] and imperceptible ±1 LSB [r^1, g^1, b^1]) and embeds 64 bits
 * of SHA-256(imageKey) in the bottom-right pixels of the last scanline so every key produces a
 * unique pixel matrix that survives gateway png.Decode + png.Encode sanitization without hash
 * collisions.
 */
export function generateFallbackPng(imageKey, { width, height } = {}) {
  if (typeof imageKey !== "string" || imageKey.trim() === "") {
    throw new Error(`Invalid image key for fallback PNG: ${JSON.stringify(imageKey)}`);
  }
  const key = imageKey.trim();
  const dims = fallbackImageDimensions(key);
  const w = width ?? dims.width;
  const h = height ?? dims.height;
  if (!Number.isInteger(w) || w <= 0 || !Number.isInteger(h) || h <= 0) {
    throw new Error(`Invalid fallback PNG dimensions ${w}x${h} for key "${key}"`);
  }

  const digest = crypto.createHash("sha256").update(key).digest();
  const [r, g, b] = fallbackImageColor(key, digest);
  const plte = Buffer.from([r, g, b, r ^ 1, g ^ 1, b ^ 1]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 1; // bit depth: 1
  ihdr[9] = 3; // color type: 3 (indexed-color)
  ihdr[10] = 0; // compression method: deflate
  ihdr[11] = 0; // filter method: adaptive
  ihdr[12] = 0; // interlace method: none

  const rowBytes = Math.ceil(w / 8);
  const stride = 1 + rowBytes;
  const raw = Buffer.alloc(h * stride); // filter byte 0 + all pixels index 0

  // Encode 64 bits of SHA-256(key) in the trailing pixels of the last row using palette index 0/1.
  const lastRowPixelsOffset = (h - 1) * stride + 1;
  const sigLen = Math.min(8, rowBytes);
  const sigStart = lastRowPixelsOffset + rowBytes - sigLen;
  digest.copy(raw, sigStart, 0, sigLen);
  if (w % 8 !== 0) {
    const mask = (0xff << (8 - (w % 8))) & 0xff;
    raw[lastRowPixelsOffset + rowBytes - 1] &= mask;
  }

  const idat = deflateSync(raw);

  return Buffer.concat([
    PNG_SIGNATURE,
    makePngChunk("IHDR", ihdr),
    makePngChunk("PLTE", plte),
    makePngChunk("IDAT", idat),
    makePngChunk("IEND", Buffer.alloc(0)),
  ]);
}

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
 * When allowFallback is true (dev profile only), valid keys present in manifest whose cache file is
 * absent are recorded in fallbackKeys instead of aborting in missing.
 */
export function findMissingImageKeys(
  imageKeys,
  manifest,
  imageDir,
  { allowFallback = false } = {}
) {
  const uniqueKeys = [...new Set(imageKeys)].sort();
  const missingInManifest = [];
  const missingFiles = [];
  const fallbackKeys = [];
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

    let keyValid = false;
    let fileExists = false;
    try {
      const { filePath } = resolveImageFilePath(key, imageDir);
      keyValid = true;
      fileExists = existsSync(filePath);
    } catch {
      keyValid = false;
      fileExists = false;
    }
    if (!fileExists) {
      missingFiles.push(key);
      if (allowFallback && inManifest && keyValid) {
        fallbackKeys.push(key);
      } else {
        missingSet.add(key);
      }
    }
  }

  return {
    missingInManifest,
    missingFiles,
    fallbackKeys,
    missing: [...missingSet].sort(),
  };
}

/**
 * Upload a cached image to SeaweedFS via POST /api/v1/seller/media as the owning seller.
 * Interface consumed by verticals.mjs, activity.mjs, and catalog-gen pool.
 * When allowFallback is true (dev profile only) and the cache file is absent, generates a
 * deterministic solid-color PNG in memory without writing files into imageDir.
 *
 * @returns {Promise<string>} Relative media URL ("/media/shops/<shop_id>/<sha256>.<ext>")
 */
export async function uploadImage(
  apiFn,
  sellerToken,
  imageKey,
  imageDir,
  { allowFallback = false, manifest = null, onFallback = null } = {}
) {
  const { filePath, contentType: resolvedContentType } = resolveImageFilePath(imageKey, imageDir);
  const trimmedKey = imageKey.trim();
  let bytes;
  let contentType = resolvedContentType;

  if (existsSync(filePath)) {
    bytes = readFileSync(filePath);
    if (bytes.length === 0) {
      throw new Error(`Empty image file for key "${imageKey}": ${filePath}`);
    }
  } else {
    const inManifest =
      manifest == null ||
      (typeof manifest === "object" && Object.prototype.hasOwnProperty.call(manifest, trimmedKey));
    if (!allowFallback || !inManifest) {
      throw new Error(`Missing image file for key "${imageKey}": ${filePath}`);
    }
    bytes = generateFallbackPng(trimmedKey);
    contentType = "image/png";
    if (typeof onFallback === "function") {
      onFallback(trimmedKey);
    }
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
