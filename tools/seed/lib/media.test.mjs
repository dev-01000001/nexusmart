import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { findMissingImageKeys, resolveImageFilePath, uploadImage } from "./media.mjs";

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
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
