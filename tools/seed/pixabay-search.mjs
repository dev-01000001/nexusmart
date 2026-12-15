#!/usr/bin/env node
// Pixabay photo search & inspection CLI for NexusMart seed data v2.
// - Calls https://pixabay.com/api/ (image_type=photo&safesearch=true)
// - Caches API responses for 24h in tools/seed/.cache/pixabay-search/<sha1>.json
// - Downloads ~640px preview images into tools/seed/.cache/pixabay-preview/<id>.jpg
// - Enforces cross-process rate pacing (>= 700ms via .lock), X-RateLimit-Remaining/Reset, and 429 backoff
// - Reads PIXABAY_API_KEY from env or repo .env; never prints or writes the key anywhere.

import crypto from "node:crypto";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { PermanentFetchError, fetchImageBytesWithRetry } from "./fetch-images.mjs";
import { sleep } from "./lib/common.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, "../..");

export const DEFAULT_SEARCH_CACHE_DIR = resolve(__dirname, ".cache/pixabay-search");
export const DEFAULT_PREVIEW_CACHE_DIR = resolve(__dirname, ".cache/pixabay-preview");
export const DEFAULT_LOCK_FILENAME = ".lock";
export const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_PACE_MS = 700;
export const MIN_RATELIMIT_REMAINING = 5;
export const MAX_RETRIES = 6;
export const BACKOFF_DELAYS_SEC = [5, 10, 20, 40, 60];

const USER_AGENT = "NexusMartSeedPixabaySearch/1.0 (+https://nexusmartai.store)";
const PIXABAY_API_BASE = "https://pixabay.com/api/";
const VALID_LANGS = new Set(["vi", "en"]);
const VALID_ORIENTATIONS = new Set(["all", "horizontal", "vertical"]);
const VALID_CATEGORIES = new Set([
  "backgrounds",
  "fashion",
  "nature",
  "science",
  "education",
  "feelings",
  "health",
  "people",
  "religion",
  "places",
  "animals",
  "industry",
  "computer",
  "food",
  "sports",
  "transportation",
  "travel",
  "buildings",
  "business",
  "music",
]);
const SENSITIVE_QUERY_PARAMS = new Set(["key", "api_key", "apikey"]);
const MIN_PREVIEW_BYTES = 512;

export class CliUsageError extends Error {
  constructor(message) {
    super(message);
    this.name = "CliUsageError";
    this.exitCode = 2;
  }
}

export function formatUsage() {
  return [
    "Cách dùng:",
    '  node tools/seed/pixabay-search.mjs search "<truy vấn>" [tùy chọn]',
    "  node tools/seed/pixabay-search.mjs show <id> [id...]",
    "  node tools/seed/pixabay-search.mjs --help",
    "",
    "Tùy chọn cho lệnh search:",
    "  --lang <vi|en>                    Ngôn ngữ tìm kiếm (mặc định: en)",
    "  --per-page <3..200>               Số ảnh mỗi trang (mặc định: 20)",
    "  --page <>=1>                      Số trang kết quả (mặc định: 1)",
    "  --orientation <horizontal|vertical|all>",
    "                                    Hướng ảnh (mặc định: all)",
    "  --category <tên danh mục Pixabay> Lọc theo danh mục Pixabay",
    "  --no-cache                        Bỏ qua cache tìm kiếm hiện có (vẫn ghi cache mới)",
    "",
    "Đầu ra:",
    "  Mỗi ảnh 1 dòng JSON gồm: id, tags, user, page_url, width, height, likes, preview.",
    "  Ảnh xem trước (~640px) lưu tại tools/seed/.cache/pixabay-preview/<id>.jpg.",
    "  Cache tìm kiếm (hết hạn 24h) lưu tại tools/seed/.cache/pixabay-search/<sha1>.json.",
    "",
    "Biến môi trường:",
    "  PIXABAY_API_KEY                   Đọc từ môi trường, thiếu thì đọc từ .env ở gốc repo.",
    "                                    Thiếu khóa thoát mã 2. Không bao giờ in hoặc ghi khóa.",
  ].join("\n");
}

export function parseDotEnv(content) {
  const vars = {};
  for (const line of String(content || "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const cleaned = trimmed.startsWith("export ") ? trimmed.slice(7).trim() : trimmed;
    const eq = cleaned.indexOf("=");
    if (eq <= 0) continue;
    const key = cleaned.slice(0, eq).trim();
    let val = cleaned.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
      (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
    ) {
      val = val.slice(1, -1);
    }
    vars[key] = val;
  }
  return vars;
}

export function resolvePixabayApiKey({
  env = process.env,
  envFilePath = resolve(REPO_ROOT, ".env"),
} = {}) {
  const fromEnv = String(env?.PIXABAY_API_KEY ?? "").trim();
  if (fromEnv) return fromEnv;
  if (envFilePath && existsSync(envFilePath)) {
    const parsed = parseDotEnv(readFileSync(envFilePath, "utf8"));
    const fromFile = String(parsed.PIXABAY_API_KEY ?? "").trim();
    if (fromFile) return fromFile;
  }
  return "";
}

export function redactApiKey(text, apiKey = "") {
  let out = String(text ?? "");
  out = out.replace(/([?&](?:key|api_key|apikey)=)[^&#\s"'`]+/gi, "$1[REDACTED]");
  if (apiKey) {
    const trimmed = String(apiKey).trim();
    if (trimmed) {
      out = out.split(trimmed).join("[REDACTED]");
      const encoded = encodeURIComponent(trimmed);
      if (encoded !== trimmed) {
        out = out.split(encoded).join("[REDACTED]");
      }
    }
  }
  return out;
}

export function sanitizeUrl(rawUrl, apiKey = "") {
  const trimmed = String(rawUrl ?? "").trim();
  if (!trimmed) return "";
  try {
    const u = new URL(trimmed);
    let mutated = false;
    for (const k of [...u.searchParams.keys()]) {
      if (SENSITIVE_QUERY_PARAMS.has(k.toLowerCase())) {
        u.searchParams.delete(k);
        mutated = true;
      }
    }
    const result = mutated ? u.toString() : trimmed;
    return redactApiKey(result, apiKey);
  } catch {
    return redactApiKey(trimmed, apiKey);
  }
}

export function normalizeSearchParams({
  q,
  lang = "en",
  perPage = 20,
  page = 1,
  orientation = "all",
  category = "",
} = {}) {
  const cleanQ = String(q ?? "")
    .trim()
    .replace(/\s+/g, " ");
  if (!cleanQ) {
    throw new CliUsageError('Thiếu truy vấn tìm kiếm. Ví dụ: search "ceramic tea cup"');
  }
  const cleanLang = String(lang || "en")
    .trim()
    .toLowerCase();
  if (!VALID_LANGS.has(cleanLang)) {
    throw new CliUsageError(
      `Giá trị --lang không hợp lệ: "${lang}". Chỉ hỗ trợ: ${[...VALID_LANGS].join(", ")}`
    );
  }
  const parsedPerPage = Number.parseInt(String(perPage), 10);
  if (!Number.isInteger(parsedPerPage) || parsedPerPage < 3 || parsedPerPage > 200) {
    throw new CliUsageError(`Giá trị --per-page phải là số nguyên 3..200 (nhận: "${perPage}")`);
  }
  const parsedPage = Number.parseInt(String(page), 10);
  if (!Number.isInteger(parsedPage) || parsedPage < 1) {
    throw new CliUsageError(`Giá trị --page phải là số nguyên >= 1 (nhận: "${page}")`);
  }
  const cleanOrientation = String(orientation || "all")
    .trim()
    .toLowerCase();
  if (!VALID_ORIENTATIONS.has(cleanOrientation)) {
    throw new CliUsageError(
      `Giá trị --orientation không hợp lệ: "${orientation}". Chỉ hỗ trợ: horizontal, vertical, all`
    );
  }
  const cleanCategory = String(category || "")
    .trim()
    .toLowerCase();
  if (cleanCategory && !VALID_CATEGORIES.has(cleanCategory)) {
    throw new CliUsageError(
      `Giá trị --category không hợp lệ: "${category}". Danh mục Pixabay hợp lệ: ${[...VALID_CATEGORIES].join(", ")}`
    );
  }
  return {
    cmd: "search",
    q: cleanQ,
    lang: cleanLang,
    perPage: parsedPerPage,
    page: parsedPage,
    orientation: cleanOrientation,
    category: cleanCategory,
  };
}

export function buildPixabayQueryEntries(spec) {
  const entries = [];
  if (spec.cmd === "show") {
    entries.push(["id", String(spec.id)]);
    return entries;
  }
  entries.push(["q", spec.q]);
  entries.push(["image_type", "photo"]);
  entries.push(["safesearch", "true"]);
  entries.push(["lang", spec.lang || "en"]);
  entries.push(["per_page", String(spec.perPage ?? 20)]);
  if ((spec.page ?? 1) > 1) {
    entries.push(["page", String(spec.page)]);
  }
  if (spec.orientation && spec.orientation !== "all") {
    entries.push(["orientation", spec.orientation]);
  }
  if (spec.category) {
    entries.push(["category", spec.category]);
  }
  return entries;
}

/**
 * Builds the actual request URL (with API key) and a safe log/display URL (without API key).
 * Always use `safeUrl` for logs, errors, and cache metadata; never print `requestUrl`.
 */
export function buildPixabayApiUrl(spec, apiKey) {
  const key = String(apiKey ?? "").trim();
  if (!key) {
    throw new Error("PIXABAY_API_KEY is required to build request URL");
  }
  const reqUrl = new URL(PIXABAY_API_BASE);
  reqUrl.searchParams.set("key", key);
  const safeUrl = new URL(PIXABAY_API_BASE);
  for (const [k, v] of buildPixabayQueryEntries(spec)) {
    reqUrl.searchParams.set(k, v);
    safeUrl.searchParams.set(k, v);
  }
  return {
    requestUrl: reqUrl.toString(),
    safeUrl: safeUrl.toString(),
  };
}

export function computeSearchCacheKey(spec) {
  let canonical;
  if (spec.cmd === "show") {
    canonical = {
      cmd: "show",
      id: String(spec.id).trim(),
    };
  } else {
    const norm = normalizeSearchParams(spec);
    canonical = {
      category: norm.category,
      cmd: "search",
      image_type: "photo",
      lang: norm.lang,
      orientation: norm.orientation,
      page: norm.page,
      per_page: norm.perPage,
      q: norm.q,
      safesearch: true,
    };
  }
  return crypto.createHash("sha1").update(JSON.stringify(canonical)).digest("hex");
}

function readHeader(headers, name) {
  if (!headers) return null;
  if (typeof headers.get === "function") {
    return headers.get(name);
  }
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) return v;
  }
  return null;
}

export function parseRetryAfterMs(headerValue, nowMs = Date.now()) {
  if (headerValue === null || headerValue === undefined) return 0;
  const trimmed = String(headerValue).trim();
  if (!trimmed) return 0;
  const secs = Number(trimmed);
  if (Number.isFinite(secs) && secs > 0) {
    return Math.ceil(secs * 1000);
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, Math.ceil(dateMs - nowMs));
  }
  return 0;
}

export function parseRateLimitResetMs(headerValue, nowMs = Date.now()) {
  if (headerValue === null || headerValue === undefined) return null;
  const trimmed = String(headerValue).trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0) return null;
  // Unix timestamp in seconds (> year 2001) vs relative seconds (Pixabay default: seconds until reset).
  if (num > 1_000_000_000) {
    return Math.max(0, Math.ceil(num * 1000 - nowMs));
  }
  return Math.ceil(num * 1000);
}

/**
 * Pure rate-limit header evaluator.
 * - On HTTP 429: honors Retry-After, then X-RateLimit-Reset, then exponential backoff 5s -> 60s.
 * - On non-429: if X-RateLimit-Remaining < minRemaining (default 5), waits until X-RateLimit-Reset.
 */
export function computeRateLimitWait(
  status,
  headers,
  { attempt = 0, nowMs = Date.now(), minRemaining = MIN_RATELIMIT_REMAINING } = {}
) {
  const rawRemaining = readHeader(headers, "x-ratelimit-remaining");
  const parsedRemaining =
    rawRemaining !== null && String(rawRemaining).trim() !== "" ? Number(rawRemaining) : null;
  const remaining = Number.isFinite(parsedRemaining) ? parsedRemaining : null;
  const resetMs = parseRateLimitResetMs(readHeader(headers, "x-ratelimit-reset"), nowMs);

  if (status === 429) {
    const retryAfterMs = parseRetryAfterMs(readHeader(headers, "retry-after"), nowMs);
    if (retryAfterMs > 0) {
      return { waitMs: retryAfterMs, reason: "http_429_retry_after", remaining, resetMs };
    }
    if (resetMs !== null && resetMs > 0) {
      return { waitMs: resetMs, reason: "http_429_reset", remaining, resetMs };
    }
    const idx = Math.max(0, Math.min(attempt, BACKOFF_DELAYS_SEC.length - 1));
    return {
      waitMs: BACKOFF_DELAYS_SEC[idx] * 1000,
      reason: "http_429_backoff",
      remaining,
      resetMs,
    };
  }

  if (remaining !== null && remaining < minRemaining) {
    const waitMs = resetMs !== null ? (resetMs > 0 ? resetMs : 1000) : 5000;
    return { waitMs, reason: "low_remaining", remaining, resetMs };
  }

  return { waitMs: 0, reason: "ok", remaining, resetMs };
}

function readLockState(statePath) {
  try {
    if (!existsSync(statePath)) return { lastRequestAt: 0, blockedUntil: 0 };
    const parsed = JSON.parse(readFileSync(statePath, "utf8"));
    return {
      lastRequestAt: Number(parsed?.lastRequestAt) || 0,
      blockedUntil: Number(parsed?.blockedUntil) || 0,
    };
  } catch {
    return { lastRequestAt: 0, blockedUntil: 0 };
  }
}

function writeAtomicJson(filePath, data) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  renameSync(tmpPath, filePath);
}

async function withFileLock(
  lockPath,
  fn,
  { staleMs = 15_000, timeoutMs = 120_000, sleepFn = sleep, nowFn = () => Date.now() } = {}
) {
  mkdirSync(dirname(lockPath), { recursive: true });
  const deadline = nowFn() + timeoutMs;

  while (true) {
    let fd = null;
    try {
      fd = openSync(lockPath, "wx");
      writeSync(fd, JSON.stringify({ pid: process.pid, ts: nowFn() }));
      closeSync(fd);
      fd = null;
      try {
        return await fn();
      } finally {
        try {
          unlinkSync(lockPath);
        } catch {
          // Ignore if already removed.
        }
      }
    } catch (err) {
      if (fd !== null) {
        try {
          closeSync(fd);
        } catch {
          // Ignore close error.
        }
      }
      if (err?.code !== "EEXIST") {
        throw err;
      }
      // Reclaim stale lock if holder crashed (mtimeMs is always OS wall clock).
      try {
        const st = statSync(lockPath);
        if (Date.now() - st.mtimeMs > staleMs) {
          try {
            unlinkSync(lockPath);
          } catch {
            // Another worker may have removed it first.
          }
          continue;
        }
      } catch {
        // Lock was released between openSync and statSync.
        continue;
      }
      if (nowFn() >= deadline) {
        throw new Error(`Hết thời gian chờ tệp khóa Pixabay: ${lockPath}`);
      }
      await sleepFn(25 + Math.floor(Math.random() * 35));
    }
  }
}

/**
 * Coordinates cross-process Pixabay API pacing (>= minIntervalMs between requests)
 * and shared rate-limit backoff windows via a lock file + state file.
 */
export async function waitForRateSlot(
  lockPath,
  { minIntervalMs = DEFAULT_PACE_MS, sleepFn = sleep, nowFn = () => Date.now() } = {}
) {
  const statePath = `${lockPath}.state`;
  while (true) {
    const decision = await withFileLock(
      lockPath,
      () => {
        const now = nowFn();
        const state = readLockState(statePath);
        const readyAt = Math.max(state.lastRequestAt + minIntervalMs, state.blockedUntil);
        if (now < readyAt) {
          return { acquired: false, waitMs: readyAt - now };
        }
        writeAtomicJson(statePath, {
          lastRequestAt: now,
          blockedUntil: state.blockedUntil,
        });
        return { acquired: true, waitMs: 0 };
      },
      { sleepFn, nowFn }
    );
    if (decision.acquired) {
      return;
    }
    const sleepMs = Math.min(Math.max(decision.waitMs, 10), 2000);
    await sleepFn(sleepMs);
  }
}

export async function recordRateBackoff(
  lockPath,
  waitMs,
  { sleepFn = sleep, nowFn = () => Date.now() } = {}
) {
  if (!Number.isFinite(waitMs) || waitMs <= 0) return;
  const statePath = `${lockPath}.state`;
  await withFileLock(
    lockPath,
    () => {
      const now = nowFn();
      const state = readLockState(statePath);
      const nextBlockedUntil = Math.max(state.blockedUntil, now + Math.ceil(waitMs));
      writeAtomicJson(statePath, {
        lastRequestAt: state.lastRequestAt,
        blockedUntil: nextBlockedUntil,
      });
    },
    { sleepFn, nowFn }
  );
}

export function sanitizeHitForCache(hit, apiKey = "") {
  return {
    id: Number(hit.id),
    tags: String(hit.tags ?? ""),
    user: String(hit.user ?? ""),
    pageURL: sanitizeUrl(hit.pageURL || hit.page_url || "", apiKey),
    webformatURL: sanitizeUrl(hit.webformatURL || "", apiKey),
    imageWidth: Number(hit.imageWidth ?? hit.width ?? hit.webformatWidth ?? 0),
    imageHeight: Number(hit.imageHeight ?? hit.height ?? hit.webformatHeight ?? 0),
    likes: Number(hit.likes ?? 0),
    type: String(hit.type ?? "photo"),
    isAiGenerated: Boolean(hit.isAiGenerated),
    isLowQuality: Boolean(hit.isLowQuality),
  };
}

export function formatHitOutput(hit, previewPath) {
  return {
    id: Number(hit.id),
    tags: String(hit.tags ?? ""),
    user: String(hit.user ?? ""),
    page_url: String(hit.pageURL || hit.page_url || ""),
    width: Number(hit.imageWidth ?? hit.width ?? 0),
    height: Number(hit.imageHeight ?? hit.height ?? 0),
    likes: Number(hit.likes ?? 0),
    preview: previewPath || null,
  };
}

export function readSearchCache(cacheFile, { nowMs = Date.now(), ttlMs = CACHE_TTL_MS } = {}) {
  if (!existsSync(cacheFile)) return null;
  try {
    const parsed = JSON.parse(readFileSync(cacheFile, "utf8"));
    const cachedAtMs = Date.parse(parsed?.cached_at || "");
    if (!Number.isFinite(cachedAtMs) || nowMs - cachedAtMs >= ttlMs) {
      return null;
    }
    if (!Array.isArray(parsed?.hits)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeSearchCache(cacheFile, spec, rawResponse, apiKey, { nowMs = Date.now() } = {}) {
  const hits = Array.isArray(rawResponse?.hits)
    ? rawResponse.hits.map((h) => sanitizeHitForCache(h, apiKey))
    : [];
  const payload = {
    cached_at: new Date(nowMs).toISOString(),
    expires_at: new Date(nowMs + CACHE_TTL_MS).toISOString(),
    params: spec,
    total: Number(rawResponse?.total ?? hits.length),
    totalHits: Number(rawResponse?.totalHits ?? hits.length),
    hits,
  };
  writeAtomicJson(cacheFile, payload);
  return payload;
}

export async function fetchPixabayApi(
  spec,
  apiKey,
  {
    fetchFn = fetch,
    sleepFn = sleep,
    nowFn = () => Date.now(),
    lockPath = join(DEFAULT_SEARCH_CACHE_DIR, DEFAULT_LOCK_FILENAME),
    paceMs = DEFAULT_PACE_MS,
    maxRetries = MAX_RETRIES,
    warnFn = (msg) => console.error(msg),
  } = {}
) {
  const { requestUrl, safeUrl } = buildPixabayApiUrl(spec, apiKey);
  const label = spec.cmd === "show" ? `pixabay show #${spec.id}` : `pixabay search "${spec.q}"`;
  let lastError = null;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    await waitForRateSlot(lockPath, { minIntervalMs: paceMs, sleepFn, nowFn });

    let res;
    let contentType = "";
    let text = "";
    try {
      res = await fetchFn(requestUrl, {
        headers: {
          Accept: "application/json",
          "User-Agent": USER_AGENT,
        },
        signal: AbortSignal.timeout(30_000),
      });
      contentType = String(res.headers?.get?.("content-type") || "").toLowerCase();
      text = await res.text();
    } catch (err) {
      const safeMsg = redactApiKey(err?.message || String(err), apiKey);
      lastError = new Error(`${label}: lỗi mạng (${safeMsg})`);
      if (attempt < maxRetries) {
        const waitMs =
          BACKOFF_DELAYS_SEC[Math.min(attempt, BACKOFF_DELAYS_SEC.length - 1)] * 1000;
        warnFn(
          `WARN  ${lastError.message}, chờ ${(waitMs / 1000).toFixed(0)}s rồi thử lại (${attempt + 1}/${maxRetries})...`
        );
        await sleepFn(waitMs);
        continue;
      }
      throw lastError;
    }

    const rateDecision = computeRateLimitWait(res.status, res.headers, {
      attempt,
      nowMs: nowFn(),
    });

    if (res.status === 429) {
      lastError = new Error(`${label}: HTTP 429 (vượt giới hạn tần suất Pixabay)`);
      await recordRateBackoff(lockPath, rateDecision.waitMs, { sleepFn, nowFn });
      if (attempt < maxRetries) {
        warnFn(
          `WARN  ${label}: nhận HTTP 429 (${rateDecision.reason}), chờ ${(rateDecision.waitMs / 1000).toFixed(1)}s rồi thử lại (${attempt + 1}/${maxRetries})...`
        );
        await sleepFn(rateDecision.waitMs);
        continue;
      }
      throw lastError;
    }

    if (res.status >= 400 && res.status < 500) {
      throw new PermanentFetchError(
        `${label}: HTTP ${res.status} (${safeUrl}) — ${redactApiKey(text.slice(0, 200), apiKey)}`
      );
    }

    const isHtml = contentType.includes("text/html") || /^\s*</.test(text);
    if (res.status >= 500 || isHtml || !contentType.includes("json")) {
      lastError = new Error(
        `${label}: HTTP ${res.status} (content-type: ${contentType || "unknown"})`
      );
      if (attempt < maxRetries) {
        const waitMs =
          BACKOFF_DELAYS_SEC[Math.min(attempt, BACKOFF_DELAYS_SEC.length - 1)] * 1000;
        warnFn(
          `WARN  ${lastError.message}, chờ ${(waitMs / 1000).toFixed(0)}s rồi thử lại (${attempt + 1}/${maxRetries})...`
        );
        await sleepFn(waitMs);
        continue;
      }
      throw lastError;
    }

    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (parseErr) {
      lastError = new Error(`${label}: phản hồi không phải JSON hợp lệ (${parseErr.message})`);
      if (attempt < maxRetries) {
        const waitMs =
          BACKOFF_DELAYS_SEC[Math.min(attempt, BACKOFF_DELAYS_SEC.length - 1)] * 1000;
        warnFn(
          `WARN  ${lastError.message}, chờ ${(waitMs / 1000).toFixed(0)}s rồi thử lại (${attempt + 1}/${maxRetries})...`
        );
        await sleepFn(waitMs);
        continue;
      }
      throw lastError;
    }

    // Proactively sleep when remaining quota drops below threshold (< 5), and inform sibling workers.
    if (rateDecision.reason === "low_remaining" && rateDecision.waitMs > 0) {
      await recordRateBackoff(lockPath, rateDecision.waitMs, { sleepFn, nowFn });
      warnFn(
        `WARN  ${label}: X-RateLimit-Remaining=${rateDecision.remaining} (< ${MIN_RATELIMIT_REMAINING}), ngủ ${(rateDecision.waitMs / 1000).toFixed(1)}s tới khi đặt lại...`
      );
      await sleepFn(rateDecision.waitMs);
    }

    return parsed;
  }

  throw lastError || new Error(`${label}: hết lượt thử lại`);
}

export async function ensurePreviewImage(
  hit,
  {
    previewDir = DEFAULT_PREVIEW_CACHE_DIR,
    fetchFn = fetch,
    sleepFn = sleep,
    apiKey = "",
    warnFn = (msg) => console.error(msg),
  } = {}
) {
  const id = Number(hit?.id);
  if (!Number.isInteger(id) || id <= 0) return null;
  const destPath = join(previewDir, `${id}.jpg`);

  if (existsSync(destPath)) {
    try {
      if (statSync(destPath).size >= MIN_PREVIEW_BYTES) {
        return destPath;
      }
    } catch {
      // Fall through to re-download.
    }
  }

  const previewUrl = String(hit?.webformatURL || "").trim();
  if (!previewUrl) return null;

  try {
    const bytes = await fetchImageBytesWithRetry(previewUrl, `preview #${id}`, {
      fetchFn,
      sleepFn,
    });
    mkdirSync(previewDir, { recursive: true });
    const tmpPath = `${destPath}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    writeFileSync(tmpPath, bytes);
    renameSync(tmpPath, destPath);
    return destPath;
  } catch (err) {
    warnFn(
      `WARN  Không tải được ảnh xem trước #${id}: ${redactApiKey(err?.message || String(err), apiKey)}`
    );
    return null;
  }
}

async function downloadPreviewsWithConcurrency(hits, opts, concurrency = 3) {
  const results = new Array(hits.length).fill(null);
  let cursor = 0;
  const workerCount = Math.max(1, Math.min(concurrency, hits.length));
  const workers = Array.from({ length: workerCount }, async () => {
    while (cursor < hits.length) {
      const idx = cursor;
      cursor += 1;
      results[idx] = await ensurePreviewImage(hits[idx], opts);
    }
  });
  await Promise.all(workers);
  return results;
}

export async function executeQuery(
  spec,
  apiKey,
  {
    searchCacheDir = DEFAULT_SEARCH_CACHE_DIR,
    previewCacheDir = DEFAULT_PREVIEW_CACHE_DIR,
    noCache = false,
    fetchFn = fetch,
    sleepFn = sleep,
    nowFn = () => Date.now(),
    paceMs = DEFAULT_PACE_MS,
    warnFn = (msg) => console.error(msg),
  } = {}
) {
  const cacheKey = computeSearchCacheKey(spec);
  const cacheFile = join(searchCacheDir, `${cacheKey}.json`);
  const lockPath = join(searchCacheDir, DEFAULT_LOCK_FILENAME);

  let data = null;
  if (!noCache) {
    data = readSearchCache(cacheFile, { nowMs: nowFn() });
  }
  if (!data) {
    const raw = await fetchPixabayApi(spec, apiKey, {
      fetchFn,
      sleepFn,
      nowFn,
      lockPath,
      paceMs,
      warnFn,
    });
    data = writeSearchCache(cacheFile, spec, raw, apiKey, { nowMs: nowFn() });
  }

  let hits = Array.isArray(data.hits) ? data.hits : [];
  if (spec.cmd === "search") {
    hits = hits.filter(
      (h) => !h.isAiGenerated && !h.isLowQuality && (!h.type || h.type === "photo")
    );
  } else {
    for (const h of hits) {
      if (h.isAiGenerated) {
        warnFn(`WARN  Ảnh #${h.id} bị đánh dấu isAiGenerated=true (fetch-images.mjs sẽ từ chối).`);
      }
      if (h.isLowQuality) {
        warnFn(`WARN  Ảnh #${h.id} bị đánh dấu isLowQuality=true (fetch-images.mjs sẽ từ chối).`);
      }
    }
  }

  const previewPaths = await downloadPreviewsWithConcurrency(hits, {
    previewDir: previewCacheDir,
    fetchFn,
    sleepFn,
    apiKey,
    warnFn,
  });

  return hits.map((hit, i) => formatHitOutput(hit, previewPaths[i]));
}

export function parseCliArgs(argv) {
  const args = Array.isArray(argv) ? [...argv] : [];
  if (args.length === 0 || args.includes("--help") || args.includes("-h") || args[0] === "help") {
    return { cmd: "help" };
  }

  const cmd = args[0];
  const rest = args.slice(1);

  if (cmd === "search") {
    const positional = [];
    const opts = {
      lang: "en",
      perPage: 20,
      page: 1,
      orientation: "all",
      category: "",
      noCache: false,
    };

    const nextValue = (idx, flagName) => {
      if (idx + 1 >= rest.length) {
        throw new CliUsageError(`Thiếu giá trị cho tùy chọn ${flagName}`);
      }
      return rest[idx + 1];
    };

    for (let i = 0; i < rest.length; i += 1) {
      const token = rest[i];
      if (token === "--no-cache") {
        opts.noCache = true;
      } else if (token === "--lang") {
        opts.lang = nextValue(i, "--lang");
        i += 1;
      } else if (token.startsWith("--lang=")) {
        opts.lang = token.slice("--lang=".length);
      } else if (token === "--per-page") {
        opts.perPage = nextValue(i, "--per-page");
        i += 1;
      } else if (token.startsWith("--per-page=")) {
        opts.perPage = token.slice("--per-page=".length);
      } else if (token === "--page") {
        opts.page = nextValue(i, "--page");
        i += 1;
      } else if (token.startsWith("--page=")) {
        opts.page = token.slice("--page=".length);
      } else if (token === "--orientation") {
        opts.orientation = nextValue(i, "--orientation");
        i += 1;
      } else if (token.startsWith("--orientation=")) {
        opts.orientation = token.slice("--orientation=".length);
      } else if (token === "--category") {
        opts.category = nextValue(i, "--category");
        i += 1;
      } else if (token.startsWith("--category=")) {
        opts.category = token.slice("--category=".length);
      } else if (token.startsWith("-")) {
        throw new CliUsageError(`Tùy chọn không hợp lệ: "${token}"`);
      } else {
        positional.push(token);
      }
    }

    const spec = normalizeSearchParams({
      q: positional.join(" "),
      lang: opts.lang,
      perPage: opts.perPage,
      page: opts.page,
      orientation: opts.orientation,
      category: opts.category,
    });
    return { cmd: "search", spec, noCache: opts.noCache };
  }

  if (cmd === "show") {
    let noCache = false;
    const ids = [];
    for (const token of rest) {
      if (token === "--no-cache") {
        noCache = true;
      } else if (token.startsWith("-")) {
        throw new CliUsageError(`Tùy chọn không hợp lệ cho lệnh show: "${token}"`);
      } else {
        for (const part of token.split(",")) {
          const clean = part.trim();
          if (!clean) continue;
          if (!/^\d+$/.test(clean) || Number(clean) <= 0) {
            throw new CliUsageError(`ID ảnh Pixabay không hợp lệ: "${clean}"`);
          }
          ids.push(Number(clean));
        }
      }
    }
    if (ids.length === 0) {
      throw new CliUsageError("Lệnh show cần ít nhất một ID ảnh Pixabay (ví dụ: show 123456)");
    }
    return { cmd: "show", ids, noCache };
  }

  throw new CliUsageError(`Lệnh không hợp lệ: "${cmd}". Dùng "search", "show" hoặc "--help".`);
}

async function main() {
  let parsed;
  try {
    parsed = parseCliArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`ERR  ${err.message}`);
    console.error("Dùng --help để xem hướng dẫn.");
    process.exit(err.exitCode || 2);
  }

  if (parsed.cmd === "help") {
    console.log(formatUsage());
    return;
  }

  const envFilePath =
    process.env.PIXABAY_ENV_FILE !== undefined
      ? process.env.PIXABAY_ENV_FILE
      : resolve(REPO_ROOT, ".env");
  const apiKey = resolvePixabayApiKey({ env: process.env, envFilePath });
  if (!apiKey) {
    console.error(
      "ERR  Thiếu PIXABAY_API_KEY trong biến môi trường hoặc tệp .env ở gốc repo. Vui lòng thiết lập PIXABAY_API_KEY rồi thử lại."
    );
    process.exit(2);
  }

  const searchCacheDir = process.env.PIXABAY_SEARCH_CACHE_DIR
    ? resolve(process.env.PIXABAY_SEARCH_CACHE_DIR)
    : DEFAULT_SEARCH_CACHE_DIR;
  const previewCacheDir = process.env.PIXABAY_PREVIEW_CACHE_DIR
    ? resolve(process.env.PIXABAY_PREVIEW_CACHE_DIR)
    : DEFAULT_PREVIEW_CACHE_DIR;

  try {
    if (parsed.cmd === "search") {
      const items = await executeQuery(parsed.spec, apiKey, {
        searchCacheDir,
        previewCacheDir,
        noCache: parsed.noCache,
      });
      for (const item of items) {
        console.log(JSON.stringify(item));
      }
      return;
    }

    if (parsed.cmd === "show") {
      for (const id of parsed.ids) {
        const items = await executeQuery({ cmd: "show", id }, apiKey, {
          searchCacheDir,
          previewCacheDir,
          noCache: parsed.noCache,
        });
        if (items.length === 0) {
          console.error(`WARN  Không tìm thấy ảnh Pixabay #${id}.`);
          continue;
        }
        for (const item of items) {
          console.log(JSON.stringify(item));
        }
      }
    }
  } catch (err) {
    console.error(`ERR  ${redactApiKey(err?.message || String(err), apiKey)}`);
    process.exit(1);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === __filename) {
  await main();
}
