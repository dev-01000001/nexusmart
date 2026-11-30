// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/product/reviewHelpers.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  MAX_REVIEW_COMMENT_LEN,
  createEmptyReviewDraft,
  isReviewRatingSelected,
  validateReviewDraft,
} from "./reviewHelpers.ts";

test("F-05: createEmptyReviewDraft starts with no star selected and validateReviewDraft rejects unselected rating", () => {
  const empty = createEmptyReviewDraft();
  assert.equal(empty.rating, null);
  assert.equal(isReviewRatingSelected(empty.rating), false);
  assert.equal(isReviewRatingSelected(0), false);
  assert.equal(isReviewRatingSelected(6), false);
  assert.equal(isReviewRatingSelected(3.5), false);
  assert.equal(isReviewRatingSelected(1), true);
  assert.equal(isReviewRatingSelected(5), true);

  const missingRating = validateReviewDraft(empty);
  assert.equal(missingRating.ok, false);
  if (!missingRating.ok) {
    assert.match(missingRating.error, /chọn số sao/i);
  }

  const outOfRange = validateReviewDraft({ ...empty, rating: 0 });
  assert.equal(outOfRange.ok, false);

  const valid = validateReviewDraft({
    rating: 4,
    comment: "  Vải đẹp, giao nhanh.  ",
    imageUrls: ["https://cdn.example.com/a.jpg"],
  });
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.rating, 4);
    assert.equal(valid.comment, "Vải đẹp, giao nhanh.");
    assert.deepEqual(valid.imageUrls, ["https://cdn.example.com/a.jpg"]);
  }

  const tooLong = validateReviewDraft({
    rating: 5,
    comment: "a".repeat(MAX_REVIEW_COMMENT_LEN + 1),
    imageUrls: [],
  });
  assert.equal(tooLong.ok, false);

  const badImg = validateReviewDraft({
    rating: 5,
    comment: "Tốt",
    imageUrls: ["http://insecure.example.com/x.jpg"],
  });
  assert.equal(badImg.ok, false);

  // Verify OrderDetailClientView no longer pre-fills rating: 5
  const dir = fileURLToPath(new URL(".", import.meta.url));
  const src = readFileSync(resolve(dir, "../account/OrderDetailClientView.tsx"), "utf8");
  assert.equal(
    /rating:\s*5\b/.test(src),
    false,
    "OrderDetailClientView must not default rating to 5"
  );
  assert.ok(src.includes("createEmptyReviewDraft"));
  assert.ok(src.includes("validateReviewDraft"));
});
