// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/seller/media/upstreamError.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MEDIA_CONFLICT_MESSAGE,
  SHOP_SUSPENDED_MEDIA_MESSAGE,
  mapSellerMediaUpstreamError,
} from "./upstreamError.ts";

test("L15: preserves HTTP 409 and upstream SHOP_SUSPENDED code with specific Vietnamese message", () => {
  const res = mapSellerMediaUpstreamError(409, "SHOP_SUSPENDED");
  assert.equal(res.status, 409);
  assert.equal(res.code, "SHOP_SUSPENDED");
  assert.equal(res.message, SHOP_SUSPENDED_MEDIA_MESSAGE);
  assert.equal(res.message.includes("gián đoạn"), false);
  assert.equal(res.message.includes("khoá"), false);
  assert.equal(res.message.includes("bạn"), false);
});

test("L15: preserves HTTP 409 for other upstream conflict codes and falls back to CONFLICT when empty", () => {
  const custom = mapSellerMediaUpstreamError(409, "SHOP_PENDING_REVIEW");
  assert.equal(custom.status, 409);
  assert.equal(custom.code, "SHOP_PENDING_REVIEW");
  assert.equal(custom.message, MEDIA_CONFLICT_MESSAGE);

  const empty = mapSellerMediaUpstreamError(409, "");
  assert.equal(empty.status, 409);
  assert.equal(empty.code, "CONFLICT");
  assert.equal(empty.message, MEDIA_CONFLICT_MESSAGE);
});

test("preserves existing allowed error statuses and maps unexpected 5xx to 503 UNAVAILABLE", () => {
  assert.equal(mapSellerMediaUpstreamError(400, "INVALID_ARGUMENT").status, 400);
  assert.equal(mapSellerMediaUpstreamError(401, "UNAUTHENTICATED").status, 401);
  assert.equal(mapSellerMediaUpstreamError(403, "PERMISSION_DENIED").status, 403);
  assert.equal(mapSellerMediaUpstreamError(413, "").code, "PAYLOAD_TOO_LARGE");
  assert.equal(mapSellerMediaUpstreamError(415, "").code, "UNSUPPORTED_MEDIA_TYPE");
  assert.equal(mapSellerMediaUpstreamError(429, "").code, "RATE_LIMITED");

  const err500 = mapSellerMediaUpstreamError(500, "INTERNAL");
  assert.equal(err500.status, 503);
  assert.equal(err500.code, "UNAVAILABLE");
  assert.match(err500.message, /thử lại sau/);

  const nonStringCode = mapSellerMediaUpstreamError(409, Object);
  assert.equal(nonStringCode.status, 409);
  assert.equal(nonStringCode.code, "CONFLICT");
  assert.equal(nonStringCode.message, MEDIA_CONFLICT_MESSAGE);
});
