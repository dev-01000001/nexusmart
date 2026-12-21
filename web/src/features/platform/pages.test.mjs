// Unit tests for Stream C public & auth platform pages (/about, /shops, /help, auth).
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/platform/pages.test.mjs
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const __dirname = dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = resolve(__dirname, "../../..");
const WEB_SRC = resolve(__dirname, "../..");
const PUBLIC_DIR = resolve(WEB_ROOT, "public");

const HELP_FILTER_URL = pathToFileURL(resolve(__dirname, "PublicHelpFilter.tsx")).href;

registerHooks({
  load(url, context, nextLoad) {
    if (url === HELP_FILTER_URL) {
      const source = readFileSync(fileURLToPath(url), "utf8");
      const out = ts.transpileModule(source, {
        fileName: fileURLToPath(url),
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.React,
        },
      });
      return { format: "module", source: out.outputText, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const { filterHelpFaqs, foldVietnamese } = await import(HELP_FILTER_URL);

const SAMPLE_FAQS = [
  {
    id: "seller-open",
    topic: "mo-gian-hang",
    question: "Làm thế nào để mở cửa hàng riêng trên NexusMart?",
    answer:
      "Đăng ký và xác thực email qua mã OTP 6 chữ số trên trang chủ nền tảng. Khi hồ sơ cửa hàng được duyệt, bạn vào Kênh Người Bán để chọn tên miền phụ.",
  },
  {
    id: "seller-settlement",
    anchor: "payment-reconciliation",
    topic: "thanh-toan",
    question: "Doanh thu COD và VietQR được đối soát như thế nào?",
    answer:
      "Mọi đơn hàng được ghi nhận tập trung trong Kênh Người Bán và đối soát trên sổ cái. Giao dịch VietQR tự động cập nhật trạng thái xác nhận.",
  },
  {
    id: "buyer-account",
    anchor: "security",
    topic: "bao-mat",
    question: "Vì sao cần đăng nhập riêng khi chuyển sang cửa hàng khác?",
    answer:
      "Phiên đăng nhập được gắn cô lập theo từng tên miền phụ để bảo vệ quyền riêng tư và chống lẫn phiên.",
  },
];

const STREAM_C_SOURCE_FILES = [
  "app/(shop)/(public)/about/page.tsx",
  "app/(shop)/(public)/shops/page.tsx",
  "app/(shop)/(public)/help/page.tsx",
  "app/(shop)/(public)/help/layout.tsx",
  "app/(shop)/(public)/privacy/page.tsx",
  "app/(shop)/login/page.tsx",
  "app/(shop)/register/page.tsx",
  "app/(shop)/forgot-password/page.tsx",
  "app/(shop)/reset-password/page.tsx",
  "features/platform/auth/PlatformAuthFrame.tsx",
  "features/platform/SiteDirectoryShared.tsx",
  "features/platform/PublicCtaBanner.tsx",
  "features/platform/PublicHelpFilter.tsx",
  "features/platform/PublicAuthCollage.tsx",
];

test("foldVietnamese strips diacritics, folds đ/Đ, lowercases, and collapses whitespace", () => {
  assert.equal(foldVietnamese("Tên Miền Phụ   Độc Lập"), "ten mien phu doc lap");
  assert.equal(foldVietnamese("ĐỐI SOÁT VietQR"), "doi soat vietqr");
  assert.equal(foldVietnamese("   "), "");
});

test("filterHelpFaqs returns all entries on empty or whitespace query", () => {
  assert.equal(filterHelpFaqs(SAMPLE_FAQS, "").length, SAMPLE_FAQS.length);
  assert.equal(filterHelpFaqs(SAMPLE_FAQS, "    ").length, SAMPLE_FAQS.length);
  assert.deepEqual(
    filterHelpFaqs(SAMPLE_FAQS, "", "thanh-toan").map((item) => item.id),
    ["seller-settlement"]
  );
});

test("filterHelpFaqs matches without Vietnamese diacritics and case-insensitively across question and answer", () => {
  assert.deepEqual(
    filterHelpFaqs(SAMPLE_FAQS, "doi soat").map((item) => item.id),
    ["seller-settlement"]
  );
  assert.deepEqual(
    filterHelpFaqs(SAMPLE_FAQS, "ĐỐI SOÁT").map((item) => item.id),
    ["seller-settlement"]
  );
  assert.deepEqual(
    filterHelpFaqs(SAMPLE_FAQS, "VIETQR cod").map((item) => item.id),
    ["seller-settlement"]
  );
  // Matches inside answer text as well as question text.
  assert.deepEqual(
    filterHelpFaqs(SAMPLE_FAQS, "so cai").map((item) => item.id),
    ["seller-settlement"]
  );
  assert.deepEqual(
    filterHelpFaqs(SAMPLE_FAQS, "OTP 6 chu so").map((item) => item.id),
    ["seller-open"]
  );
  assert.deepEqual(
    filterHelpFaqs(SAMPLE_FAQS, "dang nhap rieng").map((item) => item.id),
    ["buyer-account"]
  );
  // Combines topic filter + keyword query.
  assert.deepEqual(filterHelpFaqs(SAMPLE_FAQS, "ten mien phu", "thanh-toan"), []);
  assert.deepEqual(
    filterHelpFaqs(SAMPLE_FAQS, "ten mien phu", "bao-mat").map((item) => item.id),
    ["buyer-account"]
  );
  assert.deepEqual(filterHelpFaqs(SAMPLE_FAQS, "khong-ton-tai-xyz"), []);
});

test("light-canvas public and auth pages avoid homepage dark-band and display exceptions", () => {
  const forbiddenPatterns = [
    { name: "bg-foreground", re: /\bbg-foreground(?:\/\d+)?\b/ },
    { name: "text-6xl/7xl/8xl", re: /\b(?:[a-z]+:)*text-[678]xl\b/ },
    { name: "rounded-2xl", re: /\b(?:[a-z]+:)*rounded-2xl\b/ },
    {
      name: "forbidden arbitrary scale/radius",
      re: /\b(?:text|leading|tracking|font|rounded)-\[|\brounded-none\b/,
    },
    {
      name: "gradient",
      re: /\bbg-(?:gradient|linear|radial)-|linear-gradient\(|radial-gradient\(/,
    },
    { name: "raw hex in TSX", re: /#[0-9a-fA-F]{3,8}\b/ },
  ];

  for (const relPath of STREAM_C_SOURCE_FILES) {
    const src = readFileSync(resolve(WEB_SRC, relPath), "utf8");
    for (const { name, re } of forbiddenPatterns) {
      assert.equal(
        re.test(src),
        false,
        `${relPath} must not use ${name} (matched: ${src.match(re)?.[0]})`
      );
    }
  }
});

test("/help preserves topic IDs, anchors, result counter, and support email links", () => {
  const helpSrc = readFileSync(resolve(WEB_SRC, "app/(shop)/(public)/help/page.tsx"), "utf8");
  for (const topicId of ["all", "mo-gian-hang", "giao-dien", "thanh-toan", "mua-hang", "bao-mat"]) {
    assert.ok(helpSrc.includes(`"${topicId}"`), `/help must keep topic id "${topicId}"`);
  }
  for (const anchor of ["payment-reconciliation", "security"]) {
    assert.ok(helpSrc.includes(`"${anchor}"`), `/help must keep anchor "${anchor}"`);
  }
  assert.ok(helpSrc.includes("kết quả"), "/help must show live result count");
  assert.ok(helpSrc.includes("PLATFORM_SUPPORT_MAILTO"), "/help must include support mailto link");
  assert.ok(helpSrc.includes("PLATFORM_SUPPORT_EMAIL"), "/help must include support email");
  assert.ok(
    helpSrc.includes("flex-wrap") && helpSrc.includes("scrollIntoView"),
    "/help topic bar must wrap cleanly on mobile and scroll active keyboard target into view"
  );
});

test("auth collage uses shared marquee classes, accessibility guards, and existing public media", () => {
  const collageSrc = readFileSync(resolve(__dirname, "PublicAuthCollage.tsx"), "utf8");
  assert.equal(
    /bg-background\/(?:[2-9]\d|100)\b/.test(collageSrc),
    false,
    "PublicAuthCollage must not wash out photos with a heavy bg-background overlay"
  );
  for (const required of [
    "nm-marquee-y",
    "nm-marquee-reverse",
    "nm-marquee-pause",
    "-rotate-6",
    'aria-hidden="true"',
    "inert",
    "motion-reduce:hidden",
  ]) {
    assert.ok(collageSrc.includes(required), `PublicAuthCollage must include ${required}`);
  }

  const imagePaths = [
    ...collageSrc.matchAll(/src:\s*"(\/(?:models|banners|atmosphere)\/[^"]+)"/g),
  ].map((m) => m[1]);
  assert.ok(imagePaths.length >= 9, "Auth collage should include images across 3 columns");
  assert.ok(
    imagePaths.some((p) => p.startsWith("/models/")),
    "Auth collage should include /models/ photos"
  );
  assert.ok(
    imagePaths.some((p) => p.startsWith("/banners/")),
    "Auth collage should include /banners/ photos"
  );
  assert.ok(
    imagePaths.some((p) => p.startsWith("/atmosphere/")),
    "Auth collage should include /atmosphere/ photos"
  );
  for (const imgPath of imagePaths) {
    assert.equal(
      existsSync(resolve(PUBLIC_DIR, imgPath.replace(/^\//, ""))),
      true,
      `Auth collage asset missing in web/public: ${imgPath}`
    );
  }
});
