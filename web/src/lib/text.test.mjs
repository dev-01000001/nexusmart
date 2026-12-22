import assert from "node:assert/strict";
import { test } from "node:test";
import { clipAtWord, foldVietnamese, slugifyVietnamese } from "./text.ts";

test("foldVietnamese drops accents, case and extra spaces", () => {
  assert.equal(foldVietnamese("  Áo Thun  ĐỎ đậm "), "ao thun do dam");
  assert.equal(foldVietnamese("ĐỐI SOÁT\tVietQR"), "doi soat vietqr");
  assert.equal(foldVietnamese("   "), "");
  assert.equal(foldVietnamese(null), "");
});

test("slugifyVietnamese never starts or ends with a dash", () => {
  assert.equal(slugifyVietnamese("Xưởng Dệt: Bạch Đằng!"), "xuong-det-bach-dang");
  assert.equal(slugifyVietnamese("Áo thun đỏ", 8), "ao-thun");
  assert.equal(slugifyVietnamese("!!!"), "");
});

test("clipAtWord ends on a whole word and never exceeds the limit", () => {
  assert.equal(clipAtWord("Áo thun\n may tại xưởng", 40), "Áo thun may tại xưởng");
  assert.equal(clipAtWord("Áo thun, may tại xưởng", 10), "Áo thun…");
  assert.equal(clipAtWord("Áothunmaytạixưởng", 6), "Áothu…");
});
