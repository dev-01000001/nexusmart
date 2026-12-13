import assert from "node:assert/strict";
import crypto from "node:crypto";
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";

import {
  crc32,
  fallbackImageDimensions,
  findMissingImageKeys,
  generateFallbackPng,
  resolveImageFilePath,
  uploadImage,
} from "./media.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));

test("media: uploadImage sends raw bytes with image/webp Content-Type and returns /media/shops/ url", async () => {
  const dir = mkdtempSync(join(tmpdir(), "nm-media-test-"));
  try {
    mkdirSync(join(dir, "gom-men-lam"), { recursive: true });
    const fakeWebp = Buffer.from("RIFF\x12\x00\x00\x00WEBPVP8 ", "binary");
    writeFileSync(join(dir, "gom-men-lam", "binh-hoa-1.webp"), fakeWebp);

    const calls = [];
    const mockApi = async (method, path, opts) => {
      calls.push({ method, path, opts });
      return {
        status: 201,
        ok: true,
        data: {
          media: {
            url: "/media/shops/11111111-2222-3333-4444-555555555555/abcdef.webp",
            width: 800,
            height: 600,
            bytes: fakeWebp.length,
            content_type: "image/webp",
          },
        },
      };
    };

    const url = await uploadImage(mockApi, "seller-tok-1", "gom-men-lam/binh-hoa-1", dir);
    assert.equal(url, "/media/shops/11111111-2222-3333-4444-555555555555/abcdef.webp");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, "POST");
    assert.equal(calls[0].path, "/api/v1/seller/media");
    assert.equal(calls[0].opts.token, "seller-tok-1");
    assert.equal(calls[0].opts.headers["Content-Type"], "image/webp");
    assert.ok(Buffer.isBuffer(calls[0].opts.rawBody));
    assert.deepEqual(calls[0].opts.rawBody, fakeWebp);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("media: uploadImage rejects missing file and traversal keys", async () => {
  const dir = mkdtempSync(join(tmpdir(), "nm-media-err-"));
  try {
    const noopApi = async () => {
      throw new Error("should not call API");
    };
    await assert.rejects(
      () => uploadImage(noopApi, "tok", "../etc/passwd", dir),
      /invalid image key/i
    );
    await assert.rejects(
      () => uploadImage(noopApi, "tok", "gom-men-lam/missing", dir),
      /missing image file/i
    );
    assert.throws(() => resolveImageFilePath("/abs/path", dir), /invalid image key/i);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("media: findMissingImageKeys reports missing manifest entries and missing cache files", () => {
  const dir = mkdtempSync(join(tmpdir(), "nm-media-check-"));
  try {
    mkdirSync(join(dir, "shop-a"), { recursive: true });
    writeFileSync(join(dir, "shop-a", "ok.webp"), Buffer.from("webp"));
    writeFileSync(join(dir, "shop-a", "no-manifest.webp"), Buffer.from("webp"));

    const manifest = {
      "shop-a/ok": { source: "pixabay", id: 1 },
      "shop-a/no-file": { source: "pixabay", id: 2 },
    };

    const res = findMissingImageKeys(
      ["shop-a/ok", "shop-a/no-manifest", "shop-a/no-file", "shop-a/both-missing"],
      manifest,
      dir
    );
    assert.deepEqual(res.missingInManifest, ["shop-a/both-missing", "shop-a/no-manifest"]);
    assert.deepEqual(res.missingFiles, ["shop-a/both-missing", "shop-a/no-file"]);
    assert.deepEqual(res.missing, [
      "shop-a/both-missing",
      "shop-a/no-file",
      "shop-a/no-manifest",
    ]);
    assert.deepEqual(res.fallbackKeys, []);

    // With allowFallback: true (dev profile), keys present in manifest whose cache file is missing
    // move to fallbackKeys instead of missing, while keys absent from manifest still fail.
    const devRes = findMissingImageKeys(
      ["shop-a/ok", "shop-a/no-manifest", "shop-a/no-file", "shop-a/both-missing", "../escape"],
      { ...manifest, "../escape": { source: "pixabay", id: 3 } },
      dir,
      { allowFallback: true }
    );
    assert.deepEqual(devRes.missingInManifest, ["shop-a/both-missing", "shop-a/no-manifest"]);
    assert.deepEqual(devRes.fallbackKeys, ["shop-a/no-file"]);
    assert.deepEqual(devRes.missing, ["../escape", "shop-a/both-missing", "shop-a/no-manifest"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function parsePngChunks(buf) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.ok(buf.length >= 8 && buf.subarray(0, 8).equals(sig), "invalid PNG signature");
  const chunks = [];
  let offset = 8;
  while (offset < buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString("ascii");
    const data = buf.subarray(offset + 8, offset + 8 + length);
    const storedCrc = buf.readUInt32BE(offset + 8 + length);
    const computedCrc = crc32(buf.subarray(offset + 4, offset + 8 + length));
    assert.equal(storedCrc, computedCrc, `CRC32 mismatch on PNG chunk ${type}`);
    chunks.push({ type, data });
    offset += 12 + length;
  }
  assert.equal(offset, buf.length, "trailing bytes after IEND");
  return chunks;
}

test("media: hand-written crc32 matches IEEE 802.3 vectors and media.mjs does not use zlib.crc32", () => {
  assert.equal(crc32(Buffer.from("123456789", "ascii")), 0xcbf43926);
  assert.equal(crc32(Buffer.from("IEND", "ascii")), 0xae426082);
  const srcNoComments = readFileSync(resolve(__dirname, "./media.mjs"), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/[^\n]*/g, "");
  assert.equal(/\bzlib\.crc32\b|\bcrc32\s*\}\s*from\s*["']node:zlib["']/.test(srcNoComments), false);
});

test("media: generateFallbackPng creates valid deterministic PNGs unique across all 260 manifest keys", () => {
  assert.deepEqual(fallbackImageDimensions("gom-men-lam/banner"), { width: 1200, height: 600 });
  assert.deepEqual(fallbackImageDimensions("gom-men-lam/hero"), { width: 1200, height: 600 });
  assert.deepEqual(fallbackImageDimensions("gom-men-lam/logo"), { width: 800, height: 800 });
  assert.deepEqual(fallbackImageDimensions("gom-men-lam/binh-men-lam"), { width: 800, height: 800 });

  const bannerPng = generateFallbackPng("gom-men-lam/banner");
  const bannerPngAgain = generateFallbackPng("gom-men-lam/banner");
  assert.deepEqual(bannerPng, bannerPngAgain, "fallback PNG must be deterministic");

  const chunks = parsePngChunks(bannerPng);
  assert.deepEqual(
    chunks.map((c) => c.type),
    ["IHDR", "PLTE", "IDAT", "IEND"]
  );
  const ihdr = chunks[0].data;
  assert.equal(ihdr.readUInt32BE(0), 1200);
  assert.equal(ihdr.readUInt32BE(4), 600);
  assert.equal(ihdr[8], 1); // 1-bit depth
  assert.equal(ihdr[9], 3); // indexed-color
  assert.equal(chunks[1].data.length, 6); // 2 RGB palette entries
  const rawScanlines = inflateSync(chunks[2].data);
  assert.equal(rawScanlines.length, 600 * (1 + Math.ceil(1200 / 8)));

  // All 260 keys in tools/seed/data/images.json must yield 260 distinct raw PNG hashes
  // and 260 distinct decoded pixel matrices (palette + inflated scanlines).
  const manifest = JSON.parse(readFileSync(resolve(__dirname, "../data/images.json"), "utf8"));
  const keys = Object.keys(manifest);
  assert.ok(keys.length >= 260, `expected >= 260 manifest keys, got ${keys.length}`);

  const rawHashes = new Set();
  const pixelHashes = new Set();
  for (const key of keys) {
    const png = generateFallbackPng(key);
    const c = parsePngChunks(png);
    const w = c[0].data.readUInt32BE(0);
    const h = c[0].data.readUInt32BE(4);
    const expectedDims = fallbackImageDimensions(key);
    assert.equal(w, expectedDims.width);
    assert.equal(h, expectedDims.height);
    const inflated = inflateSync(c[2].data);
    assert.equal(inflated.length, h * (1 + Math.ceil(w / 8)));

    rawHashes.add(crypto.createHash("sha256").update(png).digest("hex"));
    pixelHashes.add(
      crypto
        .createHash("sha256")
        .update(c[0].data)
        .update(c[1].data)
        .update(inflated)
        .digest("hex")
    );
  }
  assert.equal(rawHashes.size, keys.length, "every manifest key must produce a unique PNG");
  assert.equal(
    pixelHashes.size,
    keys.length,
    "every manifest key must produce unique decoded pixels (surviving gateway re-encode)"
  );
});

test("media: uploadImage dev fallback uploads image/png in memory without polluting imageDir, and prefers real cache when present", async () => {
  const dir = mkdtempSync(join(tmpdir(), "nm-media-fallback-"));
  try {
    const manifest = {
      "gom-men-lam/banner": { source: "pixabay", id: 1 },
      "gom-men-lam/cached": { source: "pixabay", id: 2 },
    };
    mkdirSync(join(dir, "gom-men-lam"), { recursive: true });
    const realWebp = Buffer.from("RIFF\x12\x00\x00\x00WEBPVP8 ", "binary");
    writeFileSync(join(dir, "gom-men-lam", "cached.webp"), realWebp);

    const calls = [];
    const fallbackCalls = [];
    const mockApi = async (method, path, opts) => {
      calls.push({ method, path, opts });
      const ext = opts.headers["Content-Type"] === "image/png" ? "png" : "webp";
      const hash = crypto.createHash("sha256").update(opts.rawBody).digest("hex");
      return {
        status: 201,
        ok: true,
        data: { media: { url: `/media/shops/11111111-2222-3333-4444-555555555555/${hash}.${ext}` } },
      };
    };

    // 1. Missing file with allowFallback: true -> uploads generated PNG and does not write to disk.
    const fbUrl = await uploadImage(mockApi, "tok-1", "gom-men-lam/banner", dir, {
      allowFallback: true,
      manifest,
      onFallback: (k) => fallbackCalls.push(k),
    });
    assert.ok(fbUrl.endsWith(".png"));
    assert.equal(calls[0].opts.headers["Content-Type"], "image/png");
    parsePngChunks(calls[0].opts.rawBody);
    assert.deepEqual(fallbackCalls, ["gom-men-lam/banner"]);
    assert.deepEqual(readdirSync(join(dir, "gom-men-lam")), ["cached.webp"]);

    // 2. Real cached file with allowFallback: true -> uses real WebP, does not trigger fallback.
    const cachedUrl = await uploadImage(mockApi, "tok-1", "gom-men-lam/cached", dir, {
      allowFallback: true,
      manifest,
      onFallback: (k) => fallbackCalls.push(k),
    });
    assert.ok(cachedUrl.endsWith(".webp"));
    assert.equal(calls[1].opts.headers["Content-Type"], "image/webp");
    assert.deepEqual(calls[1].opts.rawBody, realWebp);
    assert.deepEqual(fallbackCalls, ["gom-men-lam/banner"]);

    // 3. Key absent from manifest -> still rejected even with allowFallback: true.
    await assert.rejects(
      () =>
        uploadImage(mockApi, "tok-1", "gom-men-lam/not-in-manifest", dir, {
          allowFallback: true,
          manifest,
        }),
      /missing image file/i
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
