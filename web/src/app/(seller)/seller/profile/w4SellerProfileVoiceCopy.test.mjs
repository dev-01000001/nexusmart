// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test "src/app/(seller)/seller/profile/w4SellerProfileVoiceCopy.test.mjs"
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SECOND_PERSON_BAN_RE = /(^|[^\p{L}])bạn([^\p{L}]|$)/iu;

test("R6-ui-11: SellerProfileClient seller UI copy does not address seller as 'bạn'", () => {
  const src = readFileSync(resolve(__dirname, "SellerProfileClient.tsx"), "utf8");

  // Buyer-facing auto-reply message templates are allowed to address buyers as "bạn";
  // strip that constant block and verify the rest of the seller UI has no "bạn".
  const presetStart = src.indexOf("const AUTO_REPLY_PRESETS");
  const presetEnd = src.indexOf("];", presetStart);
  assert.ok(presetStart > 0 && presetEnd > presetStart, "locate AUTO_REPLY_PRESETS");
  const sellerUiOnly = src.slice(0, presetStart) + src.slice(presetEnd + 2);

  assert.equal(
    sellerUiOnly.includes("Để trống nếu bạn muốn tự tắt thủ công"),
    false,
    "vacation helper must not use 'bạn'"
  );
  assert.equal(
    sellerUiOnly.includes("Bạn vẫn có thể soạn sẵn lời chào"),
    false,
    "auto-reply unavailable alert must not use 'bạn'"
  );

  const offendingLines = sellerUiOnly
    .split("\n")
    .filter((line) => !line.trim().startsWith("//") && SECOND_PERSON_BAN_RE.test(line));
  assert.deepEqual(offendingLines, []);
});
