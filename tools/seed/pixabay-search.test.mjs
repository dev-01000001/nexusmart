import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  CACHE_TTL_MS,
  CliUsageError,
  buildPixabayApiUrl,
  computeRateLimitWait,
  computeSearchCacheKey,
  executeQuery,
  fetchPixabayApi,
  normalizeSearchParams,
  parseCliArgs,
  parseDotEnv,
  parseRateLimitResetMs,
  parseRetryAfterMs,
  redactApiKey,
  resolvePixabayApiKey,
  sanitizeHitForCache,
  sanitizeUrl,
  waitForRateSlot,
  writeSearchCache,
} from "./pixabay-search.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CLI_PATH = resolve(__dirname, "pixabay-search.mjs");
const FAKE_JPEG_BYTES = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
  Buffer.alloc(1024, 0x42),
  Buffer.from([0xff, 0xd9]),
]);

test("URL builder & sanitizers never expose API key in safeUrl, redacted errors, or cached entries", () => {
  const secretKey = "SUPER-SECRET-PIXABAY-KEY-987654321";
  const spec = normalizeSearchParams({
    q: "ceramic tea cup",
    lang: "en",
    perPage: 5,
    orientation: "horizontal",
    category: "food",
  });

  const { requestUrl, safeUrl } = buildPixabayApiUrl(spec, secretKey);
  const parsedReq = new URL(requestUrl);
  assert.equal(parsedReq.origin + parsedReq.pathname, "https://pixabay.com/api/");
  assert.equal(parsedReq.searchParams.get("key"), secretKey);
  assert.equal(parsedReq.searchParams.get("q"), "ceramic tea cup");
  assert.equal(parsedReq.searchParams.get("image_type"), "photo");
  assert.equal(parsedReq.searchParams.get("safesearch"), "true");
  assert.equal(parsedReq.searchParams.get("lang"), "en");
  assert.equal(parsedReq.searchParams.get("per_page"), "5");
  assert.equal(parsedReq.searchParams.get("orientation"), "horizontal");
  assert.equal(parsedReq.searchParams.get("category"), "food");

  // safeUrl must carry query parameters but NEVER contain the API key.
  assert.equal(safeUrl.includes(secretKey), false, "safeUrl must not contain apiKey");
  assert.equal(new URL(safeUrl).searchParams.has("key"), false, "safeUrl must omit key param");
  assert.equal(new URL(safeUrl).searchParams.get("image_type"), "photo");
  assert.equal(new URL(safeUrl).searchParams.get("safesearch"), "true");

  // sanitizeUrl strips key query params and redacts literal key occurrences.
  assert.equal(
    sanitizeUrl(`https://pixabay.com/get/abc_640.jpg?key=${secretKey}&foo=1`, secretKey),
    "https://pixabay.com/get/abc_640.jpg?foo=1"
  );
  assert.equal(
    sanitizeUrl(`https://pixabay.com/photos/cup-123/?api_key=${secretKey}`, secretKey),
    "https://pixabay.com/photos/cup-123/"
  );
  assert.equal(
    redactApiKey(`Request failed for https://pixabay.com/api/?key=${secretKey}&q=tea`, secretKey).includes(
      secretKey
    ),
    false
  );

  // sanitizeHitForCache strips key from pageURL and webformatURL.
  const sanitized = sanitizeHitForCache(
    {
      id: 42,
      tags: "tea, cup",
      user: "potter",
      pageURL: `https://pixabay.com/photos/tea-42/?key=${secretKey}`,
      webformatURL: `https://pixabay.com/get/g123_640.jpg?apikey=${secretKey}&token=keepme`,
      imageWidth: 1920,
      imageHeight: 1280,
      likes: 15,
      type: "photo",
    },
    secretKey
  );
  const serialized = JSON.stringify(sanitized);
  assert.equal(serialized.includes(secretKey), false, "cached hit must not contain apiKey");
  assert.equal(sanitized.pageURL, "https://pixabay.com/photos/tea-42/");
  assert.equal(sanitized.webformatURL, "https://pixabay.com/get/g123_640.jpg?token=keepme");
});

test("computeSearchCacheKey is deterministic across whitespace, option order, and independent of API key", () => {
  const k1 = computeSearchCacheKey({
    q: "ceramic   tea  cup",
    lang: "en",
    perPage: 20,
    orientation: "all",
    category: "",
  });
  const k2 = computeSearchCacheKey({
    category: "",
    orientation: "all",
    perPage: 20,
    lang: "en",
    q: " ceramic tea cup ",
  });
  const k3 = computeSearchCacheKey({ q: "ceramic tea cup" });
  assert.equal(k1, k2);
  assert.equal(k1, k3);
  assert.match(k1, /^[a-f0-9]{40}$/);

  // Changing any search parameter produces a distinct cache key.
  const kLang = computeSearchCacheKey({ q: "ceramic tea cup", lang: "vi" });
  const kPerPage = computeSearchCacheKey({ q: "ceramic tea cup", perPage: 50 });
  const kOrient = computeSearchCacheKey({ q: "ceramic tea cup", orientation: "horizontal" });
  const kCat = computeSearchCacheKey({ q: "ceramic tea cup", category: "food" });
  const kPage = computeSearchCacheKey({ q: "ceramic tea cup", page: 2 });
  const kShow = computeSearchCacheKey({ cmd: "show", id: 12345 });
  const kShowStr = computeSearchCacheKey({ cmd: "show", id: "12345" });

  assert.equal(kShow, kShowStr);
  assert.equal(new Set([k1, kLang, kPerPage, kOrient, kCat, kPage, kShow]).size, 7);
});

test("computeRateLimitWait handles X-RateLimit-Remaining/Reset and HTTP 429 Retry-After / backoff cleanly", () => {
  const nowMs = Date.parse("2026-12-16T00:00:00.000Z");

  // Remaining >= 5 -> no wait.
  assert.deepEqual(
    computeRateLimitWait(
      200,
      new Headers({ "X-RateLimit-Remaining": "5", "X-RateLimit-Reset": "42" }),
      { nowMs }
    ),
    { waitMs: 0, reason: "ok", remaining: 5, resetMs: 42_000 }
  );

  // Remaining < 5 with relative seconds X-RateLimit-Reset -> wait until reset.
  assert.deepEqual(
    computeRateLimitWait(
      200,
      new Headers({ "X-RateLimit-Remaining": "4", "X-RateLimit-Reset": "23" }),
      { nowMs }
    ),
    { waitMs: 23_000, reason: "low_remaining", remaining: 4, resetMs: 23_000 }
  );

  // Remaining = 0 with Unix epoch timestamp X-RateLimit-Reset -> wait delta seconds.
  const futureEpochSec = Math.floor(nowMs / 1000) + 17;
  assert.deepEqual(
    computeRateLimitWait(
      200,
      new Headers({ "X-RateLimit-Remaining": "0", "X-RateLimit-Reset": String(futureEpochSec) }),
      { nowMs }
    ),
    { waitMs: 17_000, reason: "low_remaining", remaining: 0, resetMs: 17_000 }
  );

  // HTTP 429 with numeric Retry-After.
  assert.deepEqual(
    computeRateLimitWait(429, new Headers({ "Retry-After": "12" }), { attempt: 0, nowMs }),
    { waitMs: 12_000, reason: "http_429_retry_after", remaining: null, resetMs: null }
  );

  // HTTP 429 with HTTP-date Retry-After.
  const httpDate = new Date(nowMs + 19_000).toUTCString();
  assert.equal(parseRetryAfterMs(httpDate, nowMs), 19_000);
  assert.deepEqual(
    computeRateLimitWait(429, new Headers({ "Retry-After": httpDate }), { attempt: 0, nowMs }),
    { waitMs: 19_000, reason: "http_429_retry_after", remaining: null, resetMs: null }
  );

  // HTTP 429 with X-RateLimit-Reset when Retry-After is absent.
  assert.deepEqual(
    computeRateLimitWait(429, new Headers({ "X-RateLimit-Reset": "31" }), { attempt: 0, nowMs }),
    { waitMs: 31_000, reason: "http_429_reset", remaining: null, resetMs: 31_000 }
  );

  // HTTP 429 without headers -> exponential backoff 5s -> 10s -> 20s -> 40s -> 60s -> 60s.
  const expectedBackoffs = [5_000, 10_000, 20_000, 40_000, 60_000, 60_000];
  for (let attempt = 0; attempt < expectedBackoffs.length; attempt += 1) {
    const res = computeRateLimitWait(429, new Headers(), { attempt, nowMs });
    assert.equal(res.reason, "http_429_backoff");
    assert.equal(res.waitMs, expectedBackoffs[attempt]);
  }

  assert.equal(parseRateLimitResetMs("invalid", nowMs), null);
  assert.equal(parseRetryAfterMs("", nowMs), 0);
});

test("parseCliArgs validates search, show, and --help options", () => {
  assert.deepEqual(parseCliArgs(["--help"]), { cmd: "help" });
  assert.deepEqual(parseCliArgs([]), { cmd: "help" });

  const search = parseCliArgs([
    "search",
    "ceramic tea cup",
    "--lang",
    "vi",
    "--per-page=50",
    "--orientation",
    "horizontal",
    "--category",
    "food",
  ]);
  assert.equal(search.cmd, "search");
  assert.equal(search.spec.q, "ceramic tea cup");
  assert.equal(search.spec.lang, "vi");
  assert.equal(search.spec.perPage, 50);
  assert.equal(search.spec.orientation, "horizontal");
  assert.equal(search.spec.category, "food");

  const show = parseCliArgs(["show", "101", "202,303"]);
  assert.equal(show.cmd, "show");
  assert.deepEqual(show.ids, [101, 202, 303]);

  assert.throws(() => parseCliArgs(["search", ""]), CliUsageError);
  assert.throws(() => parseCliArgs(["search", "tea", "--lang", "fr"]), CliUsageError);
  assert.throws(() => parseCliArgs(["search", "tea", "--per-page", "2"]), CliUsageError);
  assert.throws(() => parseCliArgs(["show", "abc"]), CliUsageError);
  assert.throws(() => parseCliArgs(["unknown"]), CliUsageError);
});

test("resolvePixabayApiKey reads env first, falls back to .env, and parses quotes/export", () => {
  const dir = mkdtempSync(join(tmpdir(), "nm-pixabay-env-"));
  try {
    const envFile = join(dir, ".env");
    writeFileSync(envFile, '# comment\nexport PIXABAY_API_KEY="file-key-123"\n', "utf8");
    assert.equal(parseDotEnv('PIXABAY_API_KEY=\'single-val\'').PIXABAY_API_KEY, "single-val");
    assert.equal(resolvePixabayApiKey({ env: {}, envFilePath: envFile }), "file-key-123");
    assert.equal(
      resolvePixabayApiKey({ env: { PIXABAY_API_KEY: "env-key-999" }, envFilePath: envFile }),
      "env-key-999"
    );
    assert.equal(resolvePixabayApiKey({ env: {}, envFilePath: join(dir, "missing.env") }), "");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("executeQuery caches 24h without API key, filters AI/low-quality hits, downloads previews once, and handles show", async () => {
  const dir = mkdtempSync(join(tmpdir(), "nm-pixabay-query-"));
  const searchCacheDir = join(dir, "search");
  const previewCacheDir = join(dir, "preview");
  const secretKey = "MOCK-SECRET-KEY-XYZ";

  try {
    let apiCalls = 0;
    let previewCalls = 0;
    let fakeNow = Date.parse("2026-12-16T01:00:00.000Z");

    const mockFetch = async (url) => {
      if (url.startsWith("https://pixabay.com/api/")) {
        apiCalls += 1;
        const parsed = new URL(url);
        if (parsed.searchParams.get("id") === "777") {
          return {
            status: 200,
            ok: true,
            headers: new Headers({
              "content-type": "application/json",
              "X-RateLimit-Remaining": "90",
              "X-RateLimit-Reset": "50",
            }),
            text: async () =>
              JSON.stringify({
                total: 1,
                totalHits: 1,
                hits: [
                  {
                    id: 777,
                    tags: "ceramic, mug",
                    user: "artisan",
                    pageURL: `https://pixabay.com/photos/mug-777/?key=${secretKey}`,
                    webformatURL: "https://cdn.pixabay.test/777_640.jpg",
                    imageWidth: 2400,
                    imageHeight: 1600,
                    likes: 88,
                    type: "photo",
                  },
                ],
              }),
          };
        }
        return {
          status: 200,
          ok: true,
          headers: new Headers({
            "content-type": "application/json",
            "X-RateLimit-Remaining": "95",
            "X-RateLimit-Reset": "55",
          }),
          text: async () =>
            JSON.stringify({
              total: 3,
              totalHits: 3,
              hits: [
                {
                  id: 101,
                  tags: "ceramic, tea cup, pottery",
                  user: "alice",
                  pageURL: `https://pixabay.com/photos/cup-101/?key=${secretKey}`,
                  webformatURL: `https://cdn.pixabay.test/101_640.jpg?key=${secretKey}`,
                  imageWidth: 1920,
                  imageHeight: 1280,
                  likes: 42,
                  type: "photo",
                  isAiGenerated: false,
                  isLowQuality: false,
                },
                {
                  id: 102,
                  tags: "ai cup",
                  user: "bot",
                  pageURL: "https://pixabay.com/photos/ai-102/",
                  webformatURL: "https://cdn.pixabay.test/102_640.jpg",
                  imageWidth: 1024,
                  imageHeight: 1024,
                  likes: 5,
                  type: "photo",
                  isAiGenerated: true,
                },
                {
                  id: 103,
                  tags: "blurry cup",
                  user: "bob",
                  pageURL: "https://pixabay.com/photos/low-103/",
                  webformatURL: "https://cdn.pixabay.test/103_640.jpg",
                  imageWidth: 800,
                  imageHeight: 600,
                  likes: 1,
                  type: "photo",
                  isLowQuality: true,
                },
              ],
            }),
        };
      }

      if (url.startsWith("https://cdn.pixabay.test/")) {
        previewCalls += 1;
        return {
          status: 200,
          ok: true,
          headers: new Headers({ "content-type": "image/jpeg" }),
          arrayBuffer: async () => FAKE_JPEG_BYTES.buffer.slice(
            FAKE_JPEG_BYTES.byteOffset,
            FAKE_JPEG_BYTES.byteOffset + FAKE_JPEG_BYTES.byteLength
          ),
        };
      }

      throw new Error(`unexpected URL: ${url}`);
    };

    const spec = normalizeSearchParams({ q: "ceramic tea cup", perPage: 5 });
    const first = await executeQuery(spec, secretKey, {
      searchCacheDir,
      previewCacheDir,
      fetchFn: mockFetch,
      sleepFn: async () => {},
      nowFn: () => fakeNow,
      paceMs: 0,
      warnFn: () => {},
    });

    assert.equal(apiCalls, 1);
    assert.equal(previewCalls, 1);
    assert.equal(first.length, 1, "AI and low-quality hits must be filtered from search");
    assert.deepEqual(first[0], {
      id: 101,
      tags: "ceramic, tea cup, pottery",
      user: "alice",
      page_url: "https://pixabay.com/photos/cup-101/",
      width: 1920,
      height: 1280,
      likes: 42,
      preview: join(previewCacheDir, "101.jpg"),
    });
    assert.ok(existsSync(join(previewCacheDir, "101.jpg")));
    assert.equal(statSync(join(previewCacheDir, "101.jpg")).size, FAKE_JPEG_BYTES.length);

    // Inspect search cache file: must exist and must NEVER contain the API key.
    const cacheFile = join(searchCacheDir, `${computeSearchCacheKey(spec)}.json`);
    const rawCache = readFileSync(cacheFile, "utf8");
    assert.equal(rawCache.includes(secretKey), false, "cache file must never contain API key");

    // Second run within 24h must hit cache (0 API calls, 0 preview re-downloads).
    fakeNow += 60 * 60 * 1000;
    const second = await executeQuery(spec, secretKey, {
      searchCacheDir,
      previewCacheDir,
      fetchFn: mockFetch,
      sleepFn: async () => {},
      nowFn: () => fakeNow,
      paceMs: 0,
      warnFn: () => {},
    });
    assert.equal(apiCalls, 1);
    assert.equal(previewCalls, 1);
    assert.deepEqual(second, first);

    // After 24h TTL expires, API is queried again, but existing preview is still reused.
    fakeNow += CACHE_TTL_MS;
    await executeQuery(spec, secretKey, {
      searchCacheDir,
      previewCacheDir,
      fetchFn: mockFetch,
      sleepFn: async () => {},
      nowFn: () => fakeNow,
      paceMs: 0,
      warnFn: () => {},
    });
    assert.equal(apiCalls, 2);
    assert.equal(previewCalls, 1);

    // show <id> fetches by id and downloads preview.
    const shown = await executeQuery({ cmd: "show", id: 777 }, secretKey, {
      searchCacheDir,
      previewCacheDir,
      fetchFn: mockFetch,
      sleepFn: async () => {},
      nowFn: () => fakeNow,
      paceMs: 0,
      warnFn: () => {},
    });
    assert.equal(apiCalls, 3);
    assert.equal(previewCalls, 2);
    assert.equal(shown.length, 1);
    assert.equal(shown[0].id, 777);
    assert.equal(shown[0].page_url, "https://pixabay.com/photos/mug-777/");
    assert.equal(shown[0].preview, join(previewCacheDir, "777.jpg"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("fetchPixabayApi retries 429 honoring Retry-After, sleeps on low X-RateLimit-Remaining, and never leaks key in errors", async () => {
  const dir = mkdtempSync(join(tmpdir(), "nm-pixabay-rl-"));
  const lockPath = join(dir, ".lock");
  const secretKey = "DO-NOT-LEAK-KEY-000";

  try {
    const sleeps = [];
    const warnings = [];
    let calls = 0;
    let fakeNow = Date.parse("2026-12-16T02:00:00.000Z");

    const data = await fetchPixabayApi(
      normalizeSearchParams({ q: "rattan basket", perPage: 5 }),
      secretKey,
      {
        lockPath,
        paceMs: 0,
        nowFn: () => fakeNow,
        sleepFn: async (ms) => {
          sleeps.push(ms);
          fakeNow += ms;
        },
        warnFn: (msg) => warnings.push(msg),
        fetchFn: async () => {
          calls += 1;
          if (calls === 1) {
            return {
              status: 429,
              ok: false,
              headers: new Headers({ "Retry-After": "9" }),
              text: async () => "Too Many Requests",
            };
          }
          return {
            status: 200,
            ok: true,
            headers: new Headers({
              "content-type": "application/json",
              "X-RateLimit-Remaining": "3",
              "X-RateLimit-Reset": "14",
            }),
            text: async () => JSON.stringify({ total: 0, totalHits: 0, hits: [] }),
          };
        },
      }
    );

    assert.equal(calls, 2);
    assert.deepEqual(data.hits, []);
    assert.ok(sleeps.includes(9_000), `expected 9000ms sleep for Retry-After, got ${sleeps}`);
    assert.ok(sleeps.includes(14_000), `expected 14000ms sleep for low remaining, got ${sleeps}`);
    assert.equal(warnings.join("\n").includes(secretKey), false);

    // Network/4xx errors must never leak API key.
    await assert.rejects(
      () =>
        fetchPixabayApi(normalizeSearchParams({ q: "wood table" }), secretKey, {
          lockPath,
          paceMs: 0,
          maxRetries: 0,
          nowFn: () => fakeNow,
          sleepFn: async (ms) => {
            fakeNow += ms;
          },
          warnFn: () => {},
          fetchFn: async () => ({
            status: 400,
            ok: false,
            headers: new Headers({ "content-type": "text/plain" }),
            text: async () => `[ERROR 400] Invalid API key ${secretKey}`,
          }),
        }),
      (err) => {
        assert.equal(err.message.includes(secretKey), false, "error must redact API key");
        assert.match(err.message, /HTTP 400/);
        return true;
      }
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("waitForRateSlot enforces minimum spacing across concurrent callers and leaves no lock file", async () => {
  const dir = mkdtempSync(join(tmpdir(), "nm-pixabay-lock-"));
  const lockPath = join(dir, ".lock");
  try {
    const timestamps = [];
    await Promise.all([
      (async () => {
        await waitForRateSlot(lockPath, { minIntervalMs: 60 });
        timestamps.push(Date.now());
      })(),
      (async () => {
        await waitForRateSlot(lockPath, { minIntervalMs: 60 });
        timestamps.push(Date.now());
      })(),
    ]);
    timestamps.sort((a, b) => a - b);
    assert.ok(
      timestamps[1] - timestamps[0] >= 50,
      `expected >=50ms spacing between slots, got ${timestamps[1] - timestamps[0]}ms`
    );
    assert.equal(existsSync(lockPath), false, "lock file must be cleaned up");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI exits 0 on --help and exits 2 when PIXABAY_API_KEY is missing", () => {
  const helpProc = spawnSync(process.execPath, [CLI_PATH, "--help"], {
    encoding: "utf8",
  });
  assert.equal(helpProc.status, 0);
  assert.match(helpProc.stdout, /pixabay-search\.mjs search/);
  assert.match(helpProc.stdout, /pixabay-search\.mjs show/);

  const missingKeyEnv = { ...process.env };
  delete missingKeyEnv.PIXABAY_API_KEY;
  missingKeyEnv.PIXABAY_ENV_FILE = "/nonexistent/.env-for-test";
  const noKeyProc = spawnSync(process.execPath, [CLI_PATH, "search", "ceramic tea cup"], {
    encoding: "utf8",
    env: missingKeyEnv,
  });
  assert.equal(noKeyProc.status, 2);
  assert.match(noKeyProc.stderr, /PIXABAY_API_KEY/);

  // writeSearchCache also strips key even if passed directly.
  const dir = mkdtempSync(join(tmpdir(), "nm-pixabay-cache-"));
  try {
    const f = join(dir, "out.json");
    writeSearchCache(
      f,
      { cmd: "show", id: 1 },
      { hits: [{ id: 1, pageURL: "https://pixabay.com/?key=TOPSECRET", webformatURL: "https://pixabay.com/x.jpg?key=TOPSECRET" }] },
      "TOPSECRET"
    );
    assert.equal(readFileSync(f, "utf8").includes("TOPSECRET"), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
