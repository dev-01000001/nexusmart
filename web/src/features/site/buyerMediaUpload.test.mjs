// Unit tests for Vòng 5 buyer media uploads:
// - /media/users/<uuid>/<64hex>.(jpg|png|webp) key validation + /api/me/media host routing
// - UC-B10 review image URLs accepting /media/users/... while preserving /products/... and https://...
// - UC-B19 avatar URLs accepting /media/users/... and clearing to ""
// - UC-B14 chat image upload payload (root platformOrigin + metadata) and dev/prod display src
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_MEDIA_UPLOAD_ENDPOINT,
  USER_MEDIA_UPLOAD_ENDPOINT,
  buildGatewayMediaPath,
  buildMediaPublicUrl,
  isValidMediaKey,
  mapMediaUploadError,
} from "../../components/app/mediaUploadUtils.ts";
import { isBlockedSitePath, isBuyerApiPath, isSiteApiPath } from "../../lib/site/host.ts";
import {
  parseSafeReviewImageUrl,
  validateReviewDraft,
  validateReviewImageUrls,
} from "../product/reviewHelpers.ts";
import {
  parseOptionalHttpsAvatarUrl,
  resolveProfileAvatarSubmission,
} from "../account/accountTypes.ts";
import {
  buildChatUploadedImagePayload,
  resolveChatImageDisplaySrc,
  validateOutgoingMessage,
} from "../chat/chatTypes.ts";

const USER_UUID = "11111111-2222-4333-8444-555555555555";
const HASH = "c".repeat(64);
const USER_MEDIA_KEY = `users/${USER_UUID}/${HASH}.webp`;
const USER_MEDIA_URL = `/media/${USER_MEDIA_KEY}`;
const SHOP_MEDIA_URL = `/media/shops/${USER_UUID}/${HASH}.jpg`;

test("Vòng 5: mediaUploadUtils preserves /api/seller/media default, adds /api/me/media, and validates /media/users/* keys", () => {
  assert.equal(DEFAULT_MEDIA_UPLOAD_ENDPOINT, "/api/seller/media");
  assert.equal(USER_MEDIA_UPLOAD_ENDPOINT, "/api/me/media");

  assert.equal(isValidMediaKey(USER_MEDIA_KEY), true);
  assert.equal(buildMediaPublicUrl(USER_MEDIA_KEY), USER_MEDIA_URL);
  assert.equal(buildGatewayMediaPath(["users", USER_UUID, `${HASH}.webp`]), USER_MEDIA_URL);
  assert.equal(buildGatewayMediaPath(["users", USER_UUID, `${HASH}.svg`]), null);
  assert.equal(buildGatewayMediaPath(["users", "not-a-uuid", `${HASH}.png`]), null);

  // /api/me/media is allowed on both tenant site hosts and the platform root host
  assert.equal(isSiteApiPath("/api/me/media"), true);
  assert.equal(isBlockedSitePath("/api/me/media"), false);
  assert.equal(isBuyerApiPath("/api/me/media"), false);

  // Vietnamese error copy for 429/503/413/415
  assert.match(mapMediaUploadError(413), /5 MB/);
  assert.match(mapMediaUploadError(415), /JPEG, PNG hoặc WebP/);
  assert.match(mapMediaUploadError(429, "RATE_LIMITED"), /quá nhanh/);
  assert.match(mapMediaUploadError(503, "UNAVAILABLE"), /thử lại sau/);
});

test("UC-B10: review image helpers accept /media/users/<uuid>/<64hex>.(jpg|png|webp) and reject unsafe paths", () => {
  assert.equal(parseSafeReviewImageUrl(USER_MEDIA_URL), USER_MEDIA_URL);
  assert.equal(
    parseSafeReviewImageUrl(`/media/users/${USER_UUID}/${HASH}.jpg`),
    `/media/users/${USER_UUID}/${HASH}.jpg`
  );
  assert.equal(
    parseSafeReviewImageUrl(`/media/users/${USER_UUID}/${HASH}.png`),
    `/media/users/${USER_UUID}/${HASH}.png`
  );
  // Existing allowed forms remain supported
  assert.equal(parseSafeReviewImageUrl("/products/ao-thun.png"), "/products/ao-thun.png");
  assert.equal(
    parseSafeReviewImageUrl("https://cdn.example.com/review.jpg"),
    "https://cdn.example.com/review.jpg"
  );

  // Rejects shop media, SVG/GIF, uppercase/short hashes, traversal, non-UUID
  for (const bad of [
    SHOP_MEDIA_URL,
    `/media/users/${USER_UUID}/${HASH}.svg`,
    `/media/users/${USER_UUID}/${HASH}.gif`,
    `/media/users/${USER_UUID}/short.jpg`,
    `/media/users/bad-uuid/${HASH}.jpg`,
    `/media/users/${USER_UUID}/../${HASH}.jpg`,
    `/media/users/${USER_UUID}/${HASH}.jpg?x=1`,
  ]) {
    assert.equal(parseSafeReviewImageUrl(bad), null, `expected rejected review image: ${bad}`);
  }

  const draft = validateReviewDraft({
    rating: 5,
    comment: "Hàng đẹp đúng mô tả",
    imageUrls: [USER_MEDIA_URL],
  });
  assert.deepEqual(draft, {
    ok: true,
    rating: 5,
    comment: "Hàng đẹp đúng mô tả",
    imageUrls: [USER_MEDIA_URL],
  });

  const tooMany = validateReviewImageUrls(Array.from({ length: 6 }, () => USER_MEDIA_URL));
  assert.ok(tooMany.error);
});

test("UC-B19: avatar helpers accept uploaded /media/users/* URL and support clearing to empty", () => {
  assert.deepEqual(parseOptionalHttpsAvatarUrl(USER_MEDIA_URL), {
    ok: true,
    url: USER_MEDIA_URL,
  });
  assert.deepEqual(resolveProfileAvatarSubmission(USER_MEDIA_URL, ""), {
    ok: true,
    avatarUrl: USER_MEDIA_URL,
  });
  assert.deepEqual(resolveProfileAvatarSubmission("", USER_MEDIA_URL), {
    ok: true,
    avatarUrl: "",
  });
});

test("UC-B14: chat uploaded image builds absolute root-host URL + metadata and stays valid across prod HTTPS and dev HTTP", () => {
  // Production HTTPS platform origin (root host, NOT shop subdomain)
  const prodBuilt = buildChatUploadedImagePayload(
    { url: USER_MEDIA_URL, content_type: "image/webp", bytes: 42_100 },
    "https://nexusmart.vn"
  );
  assert.equal(prodBuilt.ok, true);
  if (!prodBuilt.ok) return;
  assert.deepEqual(prodBuilt.value, {
    kind: "image",
    body: `https://nexusmart.vn${USER_MEDIA_URL}`,
    metadata: { content_type: "image/webp", size_bytes: 42_100 },
  });
  assert.equal(validateOutgoingMessage(prodBuilt.value).ok, true);
  assert.equal(
    resolveChatImageDisplaySrc(prodBuilt.value.body),
    `https://nexusmart.vn${USER_MEDIA_URL}`
  );

  // Dev HTTP root origin (`nexusmart.localhost:3300`): absolute URL for chat backend allowlist,
  // same-origin `/media/...` path for browser `<img src>` CSP compliance
  const devBuilt = buildChatUploadedImagePayload(
    { url: USER_MEDIA_URL, content_type: "image/png", bytes: 10_240 },
    "http://nexusmart.localhost:3300/"
  );
  assert.equal(devBuilt.ok, true);
  if (!devBuilt.ok) return;
  assert.deepEqual(devBuilt.value, {
    kind: "image",
    body: `http://nexusmart.localhost:3300${USER_MEDIA_URL}`,
    metadata: { content_type: "image/png", size_bytes: 10_240 },
  });
  assert.equal(validateOutgoingMessage(devBuilt.value).ok, true);
  assert.equal(resolveChatImageDisplaySrc(devBuilt.value.body), USER_MEDIA_URL);

  // Rejects missing/untrusted/non-root-http origins or invalid media URLs
  assert.equal(
    buildChatUploadedImagePayload(
      { url: USER_MEDIA_URL, content_type: "image/png", bytes: 1024 },
      ""
    ).ok,
    false
  );
  assert.equal(
    buildChatUploadedImagePayload(
      { url: USER_MEDIA_URL, content_type: "image/png", bytes: 1024 },
      "http://evil.example.com"
    ).ok,
    false
  );
  assert.equal(
    buildChatUploadedImagePayload(
      { url: "/media/users/bad/file.svg", content_type: "image/svg+xml", bytes: 512 },
      "https://nexusmart.vn"
    ).ok,
    false
  );

  // External HTTP non-localhost URLs remain strictly rejected by validateOutgoingMessage
  assert.equal(
    validateOutgoingMessage({ kind: "image", body: "http://evil.example/a.png" }).ok,
    false
  );
});
