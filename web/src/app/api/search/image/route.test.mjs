// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/search/image/route.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader();
const { POST } = await import("./route.ts");
const { hasRelevantHit, pickImageSearch, sniffImageType } = await import("./pickQuery.ts");

const HOST = "bachdang-cotton.nexusmart.localhost";
const SHOP = "shop-bach-dang";
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const TEE = { name: "Áo thun cổ tròn", categoryName: "Áo thun" };
const FACETS = [
  { slug: "ao-thun", name: "Áo thun", count: 19 },
  { slug: "tu-lanh", name: "Tủ lạnh", count: 0 },
];
const ok = (queries, category_slug = "") => ({ status: "ok", queries, category_slug });

/** Every phrase finds the T-shirts of the shop, as the vector search on production does. */
async function call(answer, opts = {}) {
  const { body = JPEG, type = "image/jpeg", host = HOST, session = "", search } = opts;
  mockState.cookieJar.clear();
  if (session) mockState.cookieJar.set("nm_at", session);
  const reqHeaders = { host, origin: opts.origin ?? `http://${host}`, "content-type": type };
  mockState.headers = new Headers(reqHeaders);
  const realFetch = globalThis.fetch;
  const asked = [];
  const searches = [];
  globalThis.fetch = async (url, init) => {
    const { pathname, searchParams } = new URL(String(url));
    const token = new Headers(init?.headers).get("authorization");
    if (pathname === "/api/v1/sites/by-host") {
      return Response.json({
        site: { id: "site-1", shop_id: SHOP, status: "PUBLISHED" },
        shop: { status: "ACTIVE" },
      });
    }
    if (pathname === "/api/v1/assistant/search-image") {
      asked.push({ token, body: JSON.parse(init.body) });
      if (token && opts.sessionExpired) return Response.json({}, { status: 401 });
      return Response.json(answer, { status: opts.status ?? 200 });
    }
    if (pathname === "/api/v1/search") {
      const q = searchParams.get("q") ?? "";
      searches.push({
        q,
        token,
        shop: searchParams.get("shop_id"),
        size: searchParams.get("page_size"),
      });
      if (q && search === "down") return Response.json({}, { status: 400 });
      return Response.json({
        items: [{ id: "p1", shop_id: SHOP, name: TEE.name, category_name: TEE.categoryName }],
        total: 19,
        category_facets: FACETS,
      });
    }
    throw new Error(`Unexpected upstream URL: ${url}`);
  };
  try {
    const res = await POST(
      new Request(`http://${host}/api/search/image`, { method: "POST", headers: reqHeaders, body })
    );
    return { status: res.status, headers: res.headers, body: await res.json(), asked, searches };
  } finally {
    globalThis.fetch = realFetch;
  }
}

test("hasRelevantHit compares the first word as a whole word, with accents", () => {
  assert.equal(hasRelevantHit({ phrase: "tủ lạnh hai cánh", items: [TEE] }), false);
  assert.equal(hasRelevantHit({ phrase: "áo sơ mi", items: [TEE] }), true);
  assert.equal(hasRelevantHit({ phrase: "ÁO sơ mi".normalize("NFD"), items: [TEE] }), true);
  assert.equal(hasRelevantHit({ phrase: "ao cá", items: [TEE] }), false);
  assert.equal(
    hasRelevantHit({ phrase: "cổ", items: [{ name: "Cổng sắt", categoryName: "" }] }),
    false
  );
  assert.equal(
    hasRelevantHit({ phrase: "ấm trà", items: [{ name: "Bộ men lam", categoryName: "Ấm chén" }] }),
    true
  );
  assert.equal(hasRelevantHit({ phrase: "áo", items: [] }), false);
  assert.equal(hasRelevantHit({ phrase: " - ", items: [TEE] }), false);
});

test("pickImageSearch keeps the order of the phrases, then uses the category, then no_match", () => {
  const trial = (phrase, items = [TEE]) => ({ phrase, items });
  assert.deepEqual(
    pickImageSearch([trial("áo lụa", []), trial("áo sơ mi"), trial("tủ lạnh"), trial("áo")], "ao"),
    { status: "ok", q: "áo sơ mi", category: "", alternatives: ["áo"] }
  );
  const fridge = [trial("tủ lạnh hai cánh"), trial("tủ lạnh")];
  const none = { q: "", alternatives: [] };
  assert.deepEqual(pickImageSearch(fridge, "ao"), { status: "ok", category: "ao", ...none });
  assert.deepEqual(pickImageSearch(fridge, ""), { status: "no_match", category: "", ...none });
});

test("pickImageSearch prefers a phrase whose top result is relevant", () => {
  const kibble = { name: "Hạt khô cho chó con", categoryName: "Thức ăn" };
  const bone = { name: "Xương gặm", categoryName: "Phụ kiện" };
  const vague = { phrase: "hạt khô cho chó nhiều màu", items: [bone, bone, bone, kibble] };
  const exact = { phrase: "hạt khô cho chó", items: [kibble, bone] };
  const general = { phrase: "thức ăn hạt", items: [kibble] };
  assert.deepEqual(pickImageSearch([vague, exact, general], ""), {
    status: "ok",
    q: exact.phrase,
    category: "",
    alternatives: [vague.phrase, general.phrase],
  });
  // No phrase has a relevant top result: the first relevant phrase stays.
  assert.equal(pickImageSearch([vague, { ...exact, items: [bone, kibble] }], "").q, vague.phrase);
});

test("sniffImageType reads the first bytes", () => {
  const bytes = (text) => Uint8Array.from(Buffer.from(text, "latin1"));
  assert.equal(sniffImageType(JPEG), "image/jpeg");
  assert.equal(sniffImageType(bytes("\x89PNG\r\n\x1a\nrest")), "image/png");
  assert.equal(sniffImageType(bytes("RIFF\x01\n\x03\x04WEBPVP8 ")), "image/webp");
  for (const text of ["", "GIF89a", "<svg>", "RIFF1234WAVEfmt "]) {
    assert.equal(sniffImageType(bytes(text)), "", text);
  }
});

test("a photo of a shirt gives a phrase, and no lookup uses the session of the buyer", async () => {
  const res = await call(ok(["áo sơ mi trắng", "áo sơ mi", "áo"]), { session: "buyer-jwt" });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.deepEqual(res.body, {
    status: "ok",
    q: "áo sơ mi trắng",
    category: "",
    alternatives: ["áo sơ mi", "áo"],
  });
  assert.deepEqual(res.asked, [
    {
      token: "Bearer buyer-jwt",
      body: {
        shop_id: SHOP,
        image_base64: Buffer.from(JPEG).toString("base64"),
        // A category without products is not offered to the model.
        categories: [{ slug: "ao-thun", name: "Áo thun" }],
      },
    },
  ]);
  assert.equal(res.searches.length, 4);
  for (const s of res.searches) {
    assert.equal(s.token, null);
    assert.equal(s.shop, SHOP);
    assert.equal(s.size, s.q ? "5" : "1");
  }
});

test("a fridge in a T-shirt shop is no_match, or a category that has products", async () => {
  const fridge = ["tủ lạnh hai cánh", "tủ lạnh"];
  assert.equal((await call(ok(fridge))).body.status, "no_match");
  // Neither an empty category nor one that the shop does not have is used.
  assert.equal((await call(ok(fridge, "tu-lanh"))).body.status, "no_match");
  assert.equal((await call(ok(fridge, "xe-may"))).body.status, "no_match");
  assert.deepEqual((await call(ok(fridge, "ao-thun"))).body, {
    status: "ok",
    q: "",
    category: "ao-thun",
    alternatives: [],
  });
});

test("unclear, unsafe and unknown answers start no lookup", async () => {
  for (const [status, expected] of [
    ["unclear", "unclear"],
    ["unsafe", "unsafe"],
    ["other", "unclear"],
  ]) {
    const res = await call({ status, queries: ["áo"], category_slug: "ao-thun" });
    assert.deepEqual(res.body, { status: expected, q: "", category: "", alternatives: [] });
    assert.equal(res.searches.length, 1);
  }
});

test("an expired session falls back to a visitor", async () => {
  const res = await call(ok(["áo thun"]), { session: "stale", sessionExpired: true });
  assert.equal(res.body.q, "áo thun");
  assert.deepEqual(
    res.asked.map((a) => a.token),
    ["Bearer stale", null]
  );
});

test("a bad file, another origin and the root host are refused before the AI is asked", async () => {
  for (const [opts, status] of [
    [{ type: "image/gif" }, 415],
    [{ body: "<svg></svg>" }, 415],
    [{ body: new Uint8Array(0) }, 400],
    [{ body: new Uint8Array(1024 * 1024 + 1).fill(0xff) }, 413],
    [{ origin: "http://evil.example" }, 403],
    [{ host: "nexusmart.localhost" }, 404],
  ]) {
    const res = await call(ok(["áo"]), opts);
    assert.equal(res.status, status, JSON.stringify(opts).slice(0, 80));
    assert.equal(res.asked.length, 0);
  }
});

test("a rate limit, an AI failure and a search failure are errors, not no_match", async () => {
  const limited = await call({ error: { code: "RATE_LIMITED", message: "x" } }, { status: 429 });
  assert.equal(limited.status, 429);
  assert.match(limited.body.error.message, /tìm bằng ảnh quá nhanh/);
  const budget = await call(
    { error: { code: "SHOP_BUDGET_EXCEEDED", message: "x" } },
    { status: 429 }
  );
  assert.equal(budget.body.error.code, "SHOP_BUDGET_EXCEEDED");

  const down = await call({ error: { code: "UNAVAILABLE", message: "x" } }, { status: 503 });
  assert.equal(down.status, 503);
  assert.match(down.body.error.message, /Chưa tìm được bằng ảnh lúc này/);

  assert.equal((await call(ok(["áo thun"]), { search: "down" })).status, 400);
});
