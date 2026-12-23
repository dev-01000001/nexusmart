import test from "node:test";
import assert from "node:assert/strict";
import { checkSeoKeyword, scoreProductSeo } from "./productSeo.ts";

const NAME = "Áo thun nam cotton cổ tròn màu trắng";
const good = {
  name: NAME,
  description: `Áo thun nam mặc hằng ngày, vải cotton mềm. ${"Vải dày vừa, không xù lông. ".repeat(12)}`,
  images: ["/1.jpg", "/2.jpg", "/3.jpg"],
  categoryName: "Áo thun",
  slug: "",
};
const score = (patch = {}) => scoreProductSeo({ ...good, ...patch });
const check = (id, patch) => score(patch).checks.find((c) => c.id === id);

test("the points add up to exactly 100, and a complete product gets all of them", () => {
  const empty = scoreProductSeo({
    name: "",
    description: "",
    images: [],
    categoryName: "",
    slug: "",
  });
  assert.equal(
    empty.checks.reduce((sum, c) => sum + c.points, 0),
    100
  );
  assert.equal(empty.score, 0);
  assert.equal(empty.toneLabel, "Yếu");
  assert.ok(empty.checks.every((c) => !c.ok && c.todo));
  assert.equal(new Set(empty.checks.map((c) => c.id)).size, empty.checks.length);

  assert.equal(score().score, 100);
  assert.equal(score().toneLabel, "Tốt");
});

test("tone changes at 80 and at 50", () => {
  // -20 (short description) = 80; -25 (images) = 75; both and the category = 50; and the slug = 45.
  const short = { description: "Áo thun nam cotton." };
  assert.deepEqual([score(short).score, score(short).tone], [80, "success"]);
  assert.deepEqual([score({ images: [] }).score, score({ images: [] }).tone], [75, "attention"]);
  const at50 = { ...short, images: [], categoryName: " " };
  assert.deepEqual([score(at50).score, score(at50).tone], [50, "attention"]);
  const at45 = { ...at50, slug: "a".repeat(81) };
  assert.deepEqual([score(at45).score, score(at45).tone], [45, "critical"]);
});

test("a decomposed (NFD) name scores the same as its composed form", () => {
  const nfd = NAME.normalize("NFD");
  assert.notEqual(nfd.length, NAME.length);
  assert.deepEqual(score({ name: nfd }), score());
  assert.deepEqual(score({ description: good.description.normalize("NFD") }), score());
  // 70 characters composed, well over 70 code points decomposed.
  assert.equal(check("name-length", { name: "ấ".repeat(70).normalize("NFD") }).ok, true);
});

test("an empty name fails both name checks and the slug, even with a custom slug", () => {
  for (const name of ["", "   "]) {
    for (const id of ["name-length", "name-style", "slug", "description-opening"]) {
      assert.equal(check(id, { name, slug: "ao-thun" }).ok, false, id);
    }
  }
});

test("name length is 25 to 70 characters and the to-do gives the current count", () => {
  const ok = (length) => check("name-length", { name: "a".repeat(length) }).ok;
  assert.deepEqual([24, 25, 70, 71].map(ok), [false, true, true, false]);
  assert.equal(
    check("name-length", { name: "Áo thun trắng " }).todo,
    "Tên có 13 ký tự. Thêm chất liệu, màu hoặc công dụng."
  );
});

test("an all-caps name, emoji, repeated marks and ad words fail the name style", () => {
  const todo = (name) => {
    const { ok, todo } = check("name-style", { name });
    return ok ? "" : todo;
  };
  assert.match(todo("ÁO THUN NAM COTTON 100%"), /viết hoa toàn bộ/);
  assert.match(todo("ÁO THUN NAM".normalize("NFD")), /viết hoa toàn bộ/);
  assert.match(todo("Áo thun nam 🔥"), /emoji/);
  assert.match(todo("Áo thun nam ❤"), /emoji/);
  assert.match(todo("Áo thun nam!!!"), /"!!!"/);
  assert.match(todo("Áo thun SALE, giá rẻ".normalize("NFD")), /"sale", "giá rẻ"/);
  assert.match(todo("Áo thun giảm giá freeship"), /"giảm giá", "freeship"/);
  assert.match(todo("Áo thun hot"), /"hot"/);
  assert.match(todo("Quần hot pants đang hot"), /"hot"/);
});

test("ad words match whole words only, and hot pants is a kind of product", () => {
  for (const name of [
    "Nồi lẩu hotpot mini",
    "Áo hot pants nữ",
    "Bộ xe Hot Wheels",
    "Giá wholesale",
    "Kệ giá rẻo gỗ",
    "Áo khoác Gore-Tex® chống nước",
    "Sách học C++ căn bản",
    "Áo LG nam!",
  ]) {
    assert.equal(check("name-style", { name }).ok, true, name);
  }
});

test("the opening must hold the first two words of the name, whole and within 160 characters", () => {
  const ok = (description, name = NAME) => check("description-opening", { description, name }).ok;
  assert.equal(ok("Mẫu ÁO THUN mặc mát."), true);
  assert.equal(ok("Mẫu áo thung mặc mát."), false);
  assert.equal(ok("Mẫu áo sơ mi mặc mát."), false);
  assert.equal(ok(`${"Vải mềm. ".repeat(20)}Áo thun`), false);
  assert.equal(ok("Balo đi học.", "Balo"), true);
});

test("an empty slug is measured from the name, as the form creates it", () => {
  assert.equal(check("slug", { slug: "a".repeat(80) }).ok, true);
  assert.equal(check("slug", { slug: "a".repeat(81) }).ok, false);
  assert.match(check("slug", { name: "áo ".repeat(40) }).todo, /tạo từ tên có 119 ký tự/);
});

test("the keyword is reported for the name and the opening, and never changes the score", () => {
  assert.equal(checkSeoKeyword(good, "  "), null);
  assert.equal(checkSeoKeyword(good, "!"), null);
  assert.deepEqual(checkSeoKeyword(good, "ÁO THUN nam".normalize("NFD")), {
    inName: true,
    inOpening: true,
  });
  assert.deepEqual(checkSeoKeyword(good, "cổ tròn"), { inName: true, inOpening: false });
  assert.deepEqual(checkSeoKeyword(good, "áo thu"), { inName: false, inOpening: false });
});
