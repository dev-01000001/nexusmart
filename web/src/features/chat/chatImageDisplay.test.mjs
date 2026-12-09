// Unit tests for UC-B14 chat image display URL resolution (shared by buyer & seller chat).
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/chat/chatImageDisplay.test.mjs
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveChatImageDisplaySrc } from "./chatTypes.ts";
import { sanitizeSafeUrl } from "../../lib/site/theme.ts";

const USER_UUID = "22222222-3333-4444-8555-666666666666";
const HASH = "a".repeat(64);
const USER_MEDIA_PATH = `/media/users/${USER_UUID}/${HASH}.webp`;
const SHOP_MEDIA_PATH = `/media/shops/${USER_UUID}/${HASH}.jpg`;

describe("UC-B14: resolveChatImageDisplaySrc", () => {
  it("keeps valid https URLs and safe relative paths", () => {
    const prodUrl = `https://nexusmart.vn${USER_MEDIA_PATH}`;
    assert.equal(resolveChatImageDisplaySrc(prodUrl), prodUrl);
    assert.equal(
      resolveChatImageDisplaySrc("https://cdn.example.com/chat/photo.png"),
      "https://cdn.example.com/chat/photo.png"
    );
    assert.equal(resolveChatImageDisplaySrc(USER_MEDIA_PATH), USER_MEDIA_PATH);
  });

  it("normalizes local dev http /media/users/... URLs to same-origin paths (unlike sanitizeSafeUrl)", () => {
    const devUrls = [
      `http://nexusmart.localhost:3300${USER_MEDIA_PATH}`,
      `http://localhost:3300${USER_MEDIA_PATH}`,
      `http://gom-su.nexusmart.localhost:3300${USER_MEDIA_PATH}`,
      `http://nexusmart.localhost${SHOP_MEDIA_PATH}`,
    ];
    for (const url of devUrls) {
      // Old seller chat code called sanitizeSafeUrl(msg.body), which rejected every dev http URL.
      assert.equal(sanitizeSafeUrl(url), "");
      const expectedPath = new URL(url).pathname;
      assert.equal(resolveChatImageDisplaySrc(url), expectedPath);
    }
  });

  it("blocks foreign http hosts and non-media / malformed dev http URLs", () => {
    const rejected = [
      `http://evil.example.com${USER_MEDIA_PATH}`,
      "http://evil.example.com/photo.jpg",
      `http://nexusmart.localhost.evil.com${USER_MEDIA_PATH}`,
      "http://nexusmart.localhost:3300/other/image.png",
      `http://nexusmart.localhost:3300/media/users/${USER_UUID}/${HASH}.svg`,
      `http://nexusmart.localhost:3300${USER_MEDIA_PATH}?token=1`,
      `http://nexusmart.localhost:3300${USER_MEDIA_PATH}#frag`,
      `http://user:pass@nexusmart.localhost:3300${USER_MEDIA_PATH}`,
      `http://nexusmart.localhost:3300/media/users/not-a-uuid/${HASH}.webp`,
    ];
    for (const url of rejected) {
      assert.equal(resolveChatImageDisplaySrc(url), "", `expected rejected URL: ${url}`);
    }
  });

  it("blocks javascript:, data:, vbscript:, protocol-relative, and empty inputs", () => {
    const dangerous = [
      "javascript:alert(1)",
      "JAVASCRIPT:alert(document.cookie)",
      "  javascript:void(0)  ",
      "data:image/svg+xml,<svg onload=alert(1)>",
      "vbscript:msgbox(1)",
      "//evil.example.com/a.png",
      "https://evil.example.com/a.png\\..\\b.png",
      "",
      "   ",
      null,
      undefined,
    ];
    for (const input of dangerous) {
      assert.equal(
        resolveChatImageDisplaySrc(input),
        "",
        `expected blocked input: ${String(input)}`
      );
    }
  });
});
