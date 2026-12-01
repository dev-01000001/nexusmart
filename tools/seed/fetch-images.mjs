#!/usr/bin/env node
// Downloads seed images listed in tools/seed/data/images.json into a local cache
// (${SEED_IMAGE_DIR:-tools/seed/.cache/images}/<image-key>.webp), converting to
// WebP with long edge <= 1200px and file size <= 200 KB via ffmpeg.
// Reads PIXABAY_API_KEY from the environment; never logs or stores the key.

import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const DEFAULT_MANIFEST = resolve(__dirname, "data/images.json");
const DEFAULT_IMAGE_DIR = resolve(__dirname, ".cache/images");

const MAX_RETRIES = 6;
const RETRY_DELAYS_SEC = [5, 6, 8, 10, 14, 20];
const MAX_IMAGE_BYTES = 200_000; // <= 200 KB (strictly under both 200 KB and 200 KiB)
const MAX_TOTAL_BYTES = 80 * 1024 * 1024; // <= 80 MB
const PIXABAY_PACE_MS = 1000;
const IMAGE_KEY_RE = /^[a-z0-9-]+(?:\/[a-z0-9-]+)+$/;
const USER_AGENT = "NexusMartSeedImageFetcher/1.0 (+https://nexusmartai.store)";

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function parseRetryAfterSec(headerValue) {
  if (!headerValue) return 0;
  const trimmed = String(headerValue).trim();
  const secs = Number(trimmed);
  if (Number.isFinite(secs) && secs > 0) {
    return Math.ceil(secs);
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, Math.ceil((dateMs - Date.now()) / 1000));
  }
  return 0;
}

function retryDelayMs(attempt, retryAfterHeader) {
  const baseSec = RETRY_DELAYS_SEC[Math.min(attempt, RETRY_DELAYS_SEC.length - 1)];
  const headerSec = parseRetryAfterSec(retryAfterHeader);
  return Math.max(5, baseSec, headerSec) * 1000;
}

async function fetchJsonWithRetry(url, label) {
  let lastError = null;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    try {
      const res = await fetch(url, {
        headers: {
          Accept: "application/json",
          "User-Agent": USER_AGENT,
        },
        signal: AbortSignal.timeout(30_000),
      });
      const contentType = String(res.headers.get("content-type") || "").toLowerCase();
      const text = await res.text();
      const isHtml = contentType.includes("text/html") || /^\s*</.test(text);

      if (res.status === 429 || res.status >= 500 || isHtml || !contentType.includes("json")) {
        lastError = new Error(
          `${label}: HTTP ${res.status} (content-type: ${contentType || "unknown"})`
        );
        if (attempt < MAX_RETRIES) {
          const waitMs = retryDelayMs(attempt, res.headers.get("retry-after"));
          console.warn(
            `WARN  ${label}: tạm bị chặn/lỗi tạm (HTTP ${res.status}), chờ ${(waitMs / 1000).toFixed(0)}s rồi thử lại (${attempt + 1}/${MAX_RETRIES})...`
          );
          await sleep(waitMs);
          continue;
        }
        throw lastError;
      }

      if (!res.ok) {
        throw new Error(`${label}: HTTP ${res.status}`);
      }

      try {
        return JSON.parse(text);
      } catch (parseErr) {
        lastError = new Error(`${label}: phản hồi không phải JSON hợp lệ (${parseErr.message})`);
        if (attempt < MAX_RETRIES) {
          const waitMs = retryDelayMs(attempt, res.headers.get("retry-after"));
          console.warn(
            `WARN  ${label}: phản hồi không phải JSON, chờ ${(waitMs / 1000).toFixed(0)}s rồi thử lại (${attempt + 1}/${MAX_RETRIES})...`
          );
          await sleep(waitMs);
          continue;
        }
        throw lastError;
      }
    } catch (err) {
      // Never leak full URL (which may include query key) in error output.
      const msg = err?.message?.includes("pixabay.com/api")
        ? `${label}: lỗi kết nối API Pixabay`
        : err?.message || String(err);
      lastError = new Error(msg);
      if (attempt < MAX_RETRIES && !/HTTP 40[0134]/.test(msg)) {
        const waitMs = retryDelayMs(attempt, null);
        console.warn(
          `WARN  ${label}: ${msg}, chờ ${(waitMs / 1000).toFixed(0)}s rồi thử lại (${attempt + 1}/${MAX_RETRIES})...`
        );
        await sleep(waitMs);
        continue;
      }
      throw lastError;
    }
  }
  throw lastError || new Error(`${label}: hết lượt thử lại`);
}

async function fetchImageBytesWithRetry(url, label) {
  let lastError = null;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    try {
      const res = await fetch(url, {
        headers: {
          Accept: "image/*,*/*;q=0.8",
          "User-Agent": USER_AGENT,
        },
        signal: AbortSignal.timeout(45_000),
      });
      const contentType = String(res.headers.get("content-type") || "").toLowerCase();
      if (res.status === 429 || res.status >= 500 || contentType.includes("text/html")) {
        lastError = new Error(
          `${label}: tải ảnh nhận HTTP ${res.status} (${contentType || "unknown"})`
        );
        if (attempt < MAX_RETRIES) {
          const waitMs = retryDelayMs(attempt, res.headers.get("retry-after"));
          console.warn(
            `WARN  ${label}: tải ảnh tạm lỗi (HTTP ${res.status}), chờ ${(waitMs / 1000).toFixed(0)}s rồi thử lại (${attempt + 1}/${MAX_RETRIES})...`
          );
          await sleep(waitMs);
          continue;
        }
        throw lastError;
      }
      if (!res.ok) {
        throw new Error(`${label}: tải ảnh nhận HTTP ${res.status}`);
      }
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 512) {
        throw new Error(`${label}: dữ liệu ảnh quá nhỏ (${buf.length} byte)`);
      }
      return buf;
    } catch (err) {
      lastError = err;
      if (attempt < MAX_RETRIES && !/HTTP 40[0134]/.test(String(err?.message || ""))) {
        const waitMs = retryDelayMs(attempt, null);
        console.warn(
          `WARN  ${label}: lỗi mạng khi tải ảnh, chờ ${(waitMs / 1000).toFixed(0)}s rồi thử lại (${attempt + 1}/${MAX_RETRIES})...`
        );
        await sleep(waitMs);
        continue;
      }
      throw lastError;
    }
  }
  throw lastError || new Error(`${label}: không tải được ảnh`);
}

function convertToWebp(inputBuf, destPath, label) {
  const workDir = mkdtempSync(join(tmpdir(), "nm-webp-"));
  const inFile = join(workDir, "input.img");
  const outFile = join(workDir, "output.webp");
  try {
    writeFileSync(inFile, inputBuf);
    const profiles = [
      { maxDim: 1200, qualities: [82, 74, 65, 55, 45, 35] },
      { maxDim: 960, qualities: [65, 52, 40] },
      { maxDim: 800, qualities: [55, 42, 32] },
    ];

    let lastSize = 0;
    for (const profile of profiles) {
      for (const quality of profile.qualities) {
        const vf = `scale='min(${profile.maxDim},iw)':'min(${profile.maxDim},ih)':force_original_aspect_ratio=decrease`;
        const proc = spawnSync(
          "ffmpeg",
          [
            "-hide_banner",
            "-loglevel",
            "error",
            "-y",
            "-i",
            inFile,
            "-vf",
            vf,
            "-map_metadata",
            "-1",
            "-frames:v",
            "1",
            "-c:v",
            "libwebp",
            "-quality",
            String(quality),
            outFile,
          ],
          { encoding: "utf8" }
        );
        if (proc.status !== 0) {
          throw new Error(`${label}: ffmpeg thất bại: ${(proc.stderr || "").trim()}`);
        }
        const size = statSync(outFile).size;
        lastSize = size;
        if (size > 0 && size <= MAX_IMAGE_BYTES) {
          mkdirSync(dirname(destPath), { recursive: true });
          const staged = `${destPath}.tmp-${process.pid}`;
          writeFileSync(staged, readFileSync(outFile));
          renameSync(staged, destPath);
          return { size, maxDim: profile.maxDim, quality };
        }
      }
    }
    throw new Error(
      `${label}: không thể nén ảnh xuống <= ${MAX_IMAGE_BYTES} byte (nhỏ nhất: ${lastSize} byte)`
    );
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

async function resolveDownloadUrl(key, entry, pixabayKey) {
  if (entry.source === "pixabay") {
    const label = `${key} (pixabay #${entry.id})`;
    const apiUrl = `https://pixabay.com/api/?key=${encodeURIComponent(pixabayKey)}&id=${encodeURIComponent(String(entry.id))}`;
    const data = await fetchJsonWithRetry(apiUrl, label);
    const hit = Array.isArray(data?.hits) ? data.hits[0] : null;
    if (!hit) {
      throw new Error(`${label}: không tìm thấy ảnh trên Pixabay`);
    }
    if (hit.isAiGenerated === true) {
      throw new Error(`${label}: ảnh bị đánh dấu isAiGenerated=true, từ chối`);
    }
    if (hit.isLowQuality === true) {
      throw new Error(`${label}: ảnh bị đánh dấu isLowQuality=true, từ chối`);
    }
    if (hit.type && hit.type !== "photo") {
      throw new Error(`${label}: type="${hit.type}" không phải photo`);
    }
    const imageUrl = hit.largeImageURL || hit.webformatURL;
    if (!imageUrl) {
      throw new Error(`${label}: không có largeImageURL`);
    }
    return { imageUrl, label };
  }

  if (entry.source === "openverse") {
    const label = `${key} (openverse ${entry.id})`;
    if (!entry.download_url) {
      throw new Error(`${label}: thiếu download_url`);
    }
    return { imageUrl: entry.download_url, label };
  }

  throw new Error(`${key}: nguồn ảnh không được hỗ trợ (${entry.source})`);
}

async function main() {
  const manifestPath = resolve(process.env.SEED_IMAGE_MANIFEST || DEFAULT_MANIFEST);
  const imageDir = resolve(process.env.SEED_IMAGE_DIR || DEFAULT_IMAGE_DIR);
  const pixabayKey = (process.env.PIXABAY_API_KEY || "").trim();

  if (!existsSync(manifestPath)) {
    console.error(`ERR  Không tìm thấy manifest: ${manifestPath}`);
    process.exit(1);
  }

  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const entries = Object.entries(manifest);
  if (entries.length === 0) {
    console.log("INFO Manifest ảnh rỗng (0 khoá).");
    return;
  }

  const ffmpegCheck = spawnSync("ffmpeg", ["-version"], { encoding: "utf8" });
  if (ffmpegCheck.status !== 0) {
    console.error("ERR  Không tìm thấy ffmpeg trong PATH.");
    process.exit(1);
  }

  const pending = [];
  let cachedCount = 0;
  for (const [key, entry] of entries) {
    if (!IMAGE_KEY_RE.test(key)) {
      console.error(`ERR  Khóa ảnh không hợp lệ: ${key}`);
      process.exit(1);
    }
    const destPath = join(imageDir, `${key}.webp`);
    if (existsSync(destPath)) {
      const sz = statSync(destPath).size;
      if (sz > 0 && sz <= MAX_IMAGE_BYTES) {
        cachedCount += 1;
        continue;
      }
    }
    pending.push([key, entry, destPath]);
  }

  const needsPixabay = pending.some(([, entry]) => entry.source === "pixabay");
  if (needsPixabay && !pixabayKey) {
    console.error(
      "ERR  Thiếu biến môi trường PIXABAY_API_KEY để tải ảnh Pixabay chưa có trong cache."
    );
    process.exit(2);
  }

  let fetchedCount = 0;
  let lastPixabayAt = 0;

  async function processQueue(items) {
    const failed = [];
    for (const [key, entry, destPath] of items) {
      if (entry.source === "pixabay" && lastPixabayAt > 0) {
        const elapsed = Date.now() - lastPixabayAt;
        if (elapsed < PIXABAY_PACE_MS) {
          await sleep(PIXABAY_PACE_MS - elapsed);
        }
      }
      if (entry.source === "pixabay") {
        lastPixabayAt = Date.now();
      }

      try {
        const { imageUrl, label } = await resolveDownloadUrl(key, entry, pixabayKey);
        const bytes = await fetchImageBytesWithRetry(imageUrl, label);
        const out = convertToWebp(bytes, destPath, label);
        fetchedCount += 1;
        console.log(
          `OK   ${key}.webp (${(out.size / 1024).toFixed(1)} KB, <=${out.maxDim}px, q=${out.quality})`
        );
      } catch (err) {
        console.error(`ERR  ${key}: ${err?.message || err}`);
        failed.push([key, entry, destPath]);
      }
    }
    return failed;
  }

  let remaining = await processQueue(pending);
  if (remaining.length > 0) {
    console.warn(`WARN  Thử lại ${remaining.length} ảnh gặp lỗi tạm sau 10s...`);
    await sleep(10_000);
    remaining = await processQueue(remaining);
  }
  if (remaining.length > 0) {
    console.error(
      `ERR  Không tải được ${remaining.length} ảnh: ${remaining.map(([k]) => k).join(", ")}`
    );
    process.exit(1);
  }

  let totalBytes = 0;
  for (const [key] of entries) {
    const destPath = join(imageDir, `${key}.webp`);
    if (!existsSync(destPath)) {
      console.error(`ERR  Thiếu tệp cache sau khi tải: ${destPath}`);
      process.exit(1);
    }
    totalBytes += statSync(destPath).size;
  }

  const totalKB = (totalBytes / 1024).toFixed(1);
  const totalMB = (totalBytes / (1024 * 1024)).toFixed(2);
  console.log(
    `\nDONE ${entries.length} ảnh (tải mới: ${fetchedCount}, dùng cache: ${cachedCount}), tổng ${totalKB} KB (${totalMB} MB) tại ${imageDir}`
  );

  if (totalBytes > MAX_TOTAL_BYTES) {
    console.error(`ERR  Tổng dung lượng ${totalMB} MB vượt giới hạn 80 MB.`);
    process.exit(1);
  }
}

await main();
