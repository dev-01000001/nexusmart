import assert from "node:assert/strict";
import test from "node:test";

import {
  MAX_TOTAL_BYTES,
  PermanentFetchError,
  convertToWebp,
  fetchImageBytesWithRetry,
  fetchJsonWithRetry,
  formatTotalSizeLimitError,
  resolveDownloadUrl,
  runFetchQueue,
} from "./fetch-images.mjs";

test("fetchJsonWithRetry fails fast on 4xx != 429 even when content-type is text/plain or text/html", async () => {
  let calls = 0;
  let sleeps = 0;
  await assert.rejects(
    () =>
      fetchJsonWithRetry("https://pixabay.com/api/?key=secret&id=123", "test-key (pixabay #123)", {
        fetchFn: async () => {
          calls += 1;
          return {
            status: 400,
            ok: false,
            headers: new Headers({ "content-type": "text/plain" }),
            text: async () => "[ERROR 400] Invalid API key",
          };
        },
        sleepFn: async () => {
          sleeps += 1;
        },
      }),
    (err) => {
      assert.ok(err instanceof PermanentFetchError, `expected PermanentFetchError, got ${err}`);
      assert.match(err.message, /HTTP 400/);
      return true;
    }
  );
  assert.equal(calls, 1, "400 text/plain must not be retried");
  assert.equal(sleeps, 0, "400 text/plain must not sleep");
});

test("fetchImageBytesWithRetry fails fast on 4xx HTML and undersized image without false network-error log", async () => {
  const warnings = [];
  const origWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(" "));
  try {
    let calls404 = 0;
    await assert.rejects(
      () =>
        fetchImageBytesWithRetry("https://cdn.example/missing.jpg", "img-404", {
          fetchFn: async () => {
            calls404 += 1;
            return {
              status: 404,
              ok: false,
              headers: new Headers({ "content-type": "text/html" }),
            };
          },
          sleepFn: async () => {
            assert.fail("404 must not sleep");
          },
        }),
      (err) => err instanceof PermanentFetchError && /HTTP 404/.test(err.message)
    );
    assert.equal(calls404, 1);

    let callsSmall = 0;
    await assert.rejects(
      () =>
        fetchImageBytesWithRetry("https://cdn.example/tiny.jpg", "img-tiny", {
          fetchFn: async () => {
            callsSmall += 1;
            return {
              status: 200,
              ok: true,
              headers: new Headers({ "content-type": "image/jpeg" }),
              arrayBuffer: async () => new Uint8Array(100).buffer,
            };
          },
          sleepFn: async () => {
            assert.fail("undersized image must not sleep");
          },
        }),
      (err) => err instanceof PermanentFetchError && /quá nhỏ/.test(err.message)
    );
    assert.equal(callsSmall, 1);
    assert.equal(
      warnings.some((w) => w.includes("lỗi mạng")),
      false,
      `undersized image must not log false network error, got: ${warnings.join(" | ")}`
    );
  } finally {
    console.warn = origWarn;
  }
});

test("resolveDownloadUrl and convertToWebp throw PermanentFetchError on AI image and ffmpeg failure", async () => {
  await assert.rejects(
    () =>
      resolveDownloadUrl("shop/ai-img", { source: "pixabay", id: 99 }, "k", {
        fetchFn: async () => ({
          status: 200,
          ok: true,
          headers: new Headers({ "content-type": "application/json" }),
          text: async () => JSON.stringify({ hits: [{ id: 99, isAiGenerated: true, type: "photo", largeImageURL: "https://x/y.jpg" }] }),
        }),
        sleepFn: async () => {},
      }),
    (err) => err instanceof PermanentFetchError && /isAiGenerated/.test(err.message)
  );

  assert.throws(
    () =>
      convertToWebp(Buffer.alloc(1024), "/tmp/unused.webp", "bad-img", {
        spawnSyncFn: () => ({ status: 1, stderr: "Invalid data found when processing input" }),
      }),
    (err) => err instanceof PermanentFetchError && /ffmpeg/.test(err.message)
  );
});

test("runFetchQueue never retries permanent errors in outer pass but retries transient errors", async () => {
  const attempts = new Map();
  let outerSleeps = 0;
  const errors = [];
  const origError = console.error;
  console.error = (...args) => errors.push(args.join(" "));
  try {
    const items = [
      ["shop/ai", { source: "openverse", id: "1", download_url: "https://ex/ai.jpg" }, "/tmp/ai.webp"],
      ["shop/bad400", { source: "openverse", id: "2", download_url: "https://ex/400.jpg" }, "/tmp/400.webp"],
      ["shop/ffmpeg", { source: "openverse", id: "3", download_url: "https://ex/ff.jpg" }, "/tmp/ff.webp"],
      ["shop/tiny", { source: "openverse", id: "4", download_url: "https://ex/tiny.jpg" }, "/tmp/tiny.webp"],
      ["shop/flaky", { source: "openverse", id: "5", download_url: "https://ex/flaky.jpg" }, "/tmp/flaky.webp"],
    ];

    const res = await runFetchQueue(items, {
      sleepFn: async () => {
        outerSleeps += 1;
      },
      processItemFn: async (key) => {
        const n = (attempts.get(key) || 0) + 1;
        attempts.set(key, n);
        if (key === "shop/ai") throw new PermanentFetchError("ảnh isAiGenerated=true");
        if (key === "shop/bad400") throw new PermanentFetchError("HTTP 400");
        if (key === "shop/ffmpeg") throw new PermanentFetchError("ffmpeg thất bại");
        if (key === "shop/tiny") throw new PermanentFetchError("dữ liệu ảnh quá nhỏ");
        if (key === "shop/flaky" && n === 1) throw new Error("HTTP 503 tạm thời");
        return { size: 1024, maxDim: 1200, quality: 82 };
      },
    });

    assert.equal(attempts.get("shop/ai"), 1, "AI permanent error must not be retried");
    assert.equal(attempts.get("shop/bad400"), 1, "400 permanent error must not be retried");
    assert.equal(attempts.get("shop/ffmpeg"), 1, "ffmpeg permanent error must not be retried");
    assert.equal(attempts.get("shop/tiny"), 1, "undersized permanent error must not be retried");
    assert.equal(attempts.get("shop/flaky"), 2, "transient error must be retried in outer pass");
    assert.equal(outerSleeps, 1);
    assert.equal(res.fetchedCount, 1);
    assert.equal(res.failed.length, 4);
    assert.ok(
      errors.some((e) => e.includes("shop/ai") && /vĩnh viễn/i.test(e)),
      `expected permanent error log label, got: ${errors.join(" | ")}`
    );
    assert.ok(
      errors.some((e) => e.includes("shop/flaky") && /tạm thời/i.test(e)),
      `expected transient error log label, got: ${errors.join(" | ")}`
    );
  } finally {
    console.error = origError;
  }
});

test("MAX_TOTAL_BYTES cap is 400 MB and formatTotalSizeLimitError reports 400 MB when exceeded", () => {
  assert.equal(MAX_TOTAL_BYTES, 400 * 1024 * 1024);
  assert.equal(formatTotalSizeLimitError(80 * 1024 * 1024), null);
  assert.equal(formatTotalSizeLimitError(400 * 1024 * 1024), null);
  const errMsg = formatTotalSizeLimitError(400 * 1024 * 1024 + 1024 * 1024);
  assert.ok(errMsg, "exceeding 400 MB must return an error message");
  assert.match(errMsg, /401\.00 MB/);
  assert.match(errMsg, /400 MB/);
});
