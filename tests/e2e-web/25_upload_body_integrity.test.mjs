import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { crc32, deflateSync } from "node:zlib";
import { ROOT_HOST } from "./lib/config.mjs";
import { Browser, expectStatus } from "./lib/http.mjs";
import { resetRateLimitKeys } from "./lib/redis.mjs";
import {
  assertNoInternalErrorLeak,
  assertNoTokenLeak,
  registerBuyer,
} from "./lib/fixtures.mjs";

const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);
const UPLOAD_TIMEOUT_MS = 30_000;
// Paced at 64 KiB every 15 ms (~54 slices ≈ 0.8 s) to simulate real network / Cloudflare
// upload latency. Over the Docker bridge network an unpaced 3.5 MB body arrives completely
// before Node middleware finishes its upstream checks, masking the Next 15.5 unawaited
// `requestData.body.finalize()` race that corrupts/drops leading chunks when bytes are still
// streaming in as the route handler begins reading `req.body`.
const UPLOAD_PACE_MS = 15;

function makePngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  const checksum = crc32(data, crc32(typeBuf)) >>> 0;
  crcBuf.writeUInt32BE(checksum, 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

/**
 * Generates a deterministic, valid 24-bit RGB PNG filled with fixed-seed pseudo-random noise
 * so DEFLATE cannot shrink it. At 1080x1080 this yields ~3.5 MB (well above a single TCP chunk
 * to catch middleware body-finalize races, and safely under the 5 MiB KYC limit even after
 * gateway PNG re-encoding).
 */
function buildLargeNoisePng({
  width = 1080,
  height = 1080,
  seed = 0x5eed1234,
} = {}) {
  let state = seed >>> 0;
  const stride = 1 + width * 3;
  const raw = Buffer.allocUnsafe(height * stride);

  for (let y = 0; y < height; y += 1) {
    const row = y * stride;
    raw[row] = 0; // PNG filter type 0 (None)
    for (let x = 1; x < stride; x += 1) {
      state ^= (state << 13) >>> 0;
      state ^= state >>> 17;
      state ^= (state << 5) >>> 0;
      raw[row + x] = state & 0xff;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type: Truecolor RGB
  ihdr[10] = 0; // compression method
  ihdr[11] = 0; // filter method
  ihdr[12] = 0; // interlace method

  const idat = deflateSync(raw, { level: 1 });
  return Buffer.concat([
    PNG_SIGNATURE,
    makePngChunk("IHDR", ihdr),
    makePngChunk("IDAT", idat),
    makePngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function assertValidKycPngUploadResponse(res, userId, label) {
  const data = expectStatus(res, 201, label);
  assertNoTokenLeak(res.text, label);
  assertNoInternalErrorLeak(res.text, label);

  const doc = data?.document;
  assert.ok(
    doc && typeof doc === "object",
    `${label}: missing document payload: ${res.text}`,
  );
  assert.equal(
    doc.content_type,
    "image/png",
    `${label}: expected content_type=image/png`,
  );
  assert.ok(
    typeof doc.bytes === "number" && doc.bytes > 0,
    `${label}: expected document.bytes > 0, got ${JSON.stringify(doc.bytes)}`,
  );
  const expectedPrefix = `kyc/${String(userId).toLowerCase()}/`;
  assert.ok(
    typeof doc.key === "string" &&
      doc.key.startsWith(expectedPrefix) &&
      doc.key.endsWith(".png"),
    `${label}: unexpected document.key=${JSON.stringify(doc.key)} (expected prefix ${expectedPrefix})`,
  );
  assert.ok(
    typeof doc.download_path === "string" &&
      doc.download_path.startsWith("/api/v1/shops/kyc-documents/"),
    `${label}: unexpected document.download_path=${JSON.stringify(doc.download_path)}`,
  );
}

describe("25. Large upload body integrity through Node middleware (Next 15.5 finalize() regression)", () => {
  const largePng = buildLargeNoisePng();

  before(async () => {
    assert.ok(
      largePng.subarray(0, 8).equals(PNG_SIGNATURE),
      "generated test PNG must start with PNG signature",
    );
    assert.ok(
      largePng.byteLength >= 3_000_000 && largePng.byteLength <= 4_500_000,
      `generated test PNG must be ~3.5 MB, got ${largePng.byteLength} bytes`,
    );
    await resetRateLimitKeys();
  });

  after(async () => {
    await resetRateLimitKeys();
  });

  it("uploads a ~3.5 MB PNG 5 consecutive times via BFF POST /api/seller/kyc-documents with Content-Length", async () => {
    const browser = new Browser("kyc-upload-cl");
    const root = browser.at(ROOT_HOST);
    try {
      const buyer = await registerBuyer(root, "kyc-cl");

      for (let attempt = 1; attempt <= 5; attempt += 1) {
        const res = await root.request("POST", "/api/seller/kyc-documents", {
          rawBody: largePng,
          contentType: "image/png",
          paceMs: UPLOAD_PACE_MS,
          timeoutMs: UPLOAD_TIMEOUT_MS,
        });
        assertValidKycPngUploadResponse(
          res,
          buyer.user.id,
          `POST ${ROOT_HOST}/api/seller/kyc-documents (Content-Length attempt ${attempt}/5)`,
        );
      }
    } finally {
      await root.post("/api/auth/logout", {}).catch(() => {});
    }
  });

  it("uploads a ~3.5 MB PNG via BFF POST /api/seller/kyc-documents using Transfer-Encoding: chunked", async () => {
    const browser = new Browser("kyc-upload-chunked");
    const root = browser.at(ROOT_HOST);
    try {
      const buyer = await registerBuyer(root, "kyc-chunk");

      const res = await root.request("POST", "/api/seller/kyc-documents", {
        rawBody: largePng,
        contentType: "image/png",
        chunked: true,
        paceMs: UPLOAD_PACE_MS,
        timeoutMs: UPLOAD_TIMEOUT_MS,
      });
      assertValidKycPngUploadResponse(
        res,
        buyer.user.id,
        `POST ${ROOT_HOST}/api/seller/kyc-documents (chunked)`,
      );
    } finally {
      await root.post("/api/auth/logout", {}).catch(() => {});
    }
  });
});
