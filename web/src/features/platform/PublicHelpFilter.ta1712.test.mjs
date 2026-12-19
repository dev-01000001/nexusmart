// Regression tests for M2: /help hash routing must prefer topic tab IDs over legacy FAQ anchors
// and select the matched FAQ's own topic tab instead of forcing "all".
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/platform/PublicHelpFilter.ta1712.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const __dirname = dirname(fileURLToPath(import.meta.url));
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

const { resolveHelpHashTarget } = await import(HELP_FILTER_URL);

const TABS = [
  { id: "all" },
  { id: "mo-gian-hang" },
  { id: "giao-dien" },
  { id: "thanh-toan" },
  { id: "mua-hang" },
  { id: "bao-mat" },
];

const HELP_FAQS = [
  {
    id: "seller-open",
    topic: "mo-gian-hang",
    question: "Làm thế nào để mở cửa hàng riêng trên NexusMart?",
    answer: "Đăng ký và xác thực email qua mã OTP 6 chữ số.",
  },
  {
    id: "seller-settlement",
    anchor: "payment-reconciliation",
    topic: "thanh-toan",
    question: "Doanh thu COD và VietQR được đối soát như thế nào?",
    answer: "Mọi đơn hàng được ghi nhận tập trung trong Kênh Người Bán.",
  },
  {
    id: "buyer-account",
    anchor: "security",
    topic: "bao-mat",
    question: "Vì sao cần đăng nhập riêng khi chuyển sang cửa hàng khác?",
    answer: "Phiên đăng nhập được gắn cô lập theo từng tên miền phụ.",
  },
];

test("M2: #bao-mat selects the bao-mat topic tab instead of redirecting to a single FAQ", () => {
  assert.deepEqual(resolveHelpHashTarget("#bao-mat", HELP_FAQS, TABS), {
    tab: "bao-mat",
    faqId: null,
    elementId: "help-faq-panel",
  });
});

test("M2: #thanh-toan-doi-soat opens that FAQ and selects its own topic tab", () => {
  assert.deepEqual(resolveHelpHashTarget("#thanh-toan-doi-soat", HELP_FAQS, TABS), {
    tab: "thanh-toan",
    faqId: "seller-settlement",
    elementId: "payment-reconciliation",
  });
});

test("M2: #mua-hang and other topic hashes select their topic tab", () => {
  for (const topic of ["mo-gian-hang", "giao-dien", "thanh-toan", "mua-hang"]) {
    assert.deepEqual(resolveHelpHashTarget(`#${topic}`, HELP_FAQS, TABS), {
      tab: topic,
      faqId: null,
      elementId: "help-faq-panel",
    });
  }
});

test("M2: canonical FAQ anchor #security opens buyer-account on bao-mat tab", () => {
  assert.deepEqual(resolveHelpHashTarget("#security", HELP_FAQS, TABS), {
    tab: "bao-mat",
    faqId: "buyer-account",
    elementId: "security",
  });
});

test("M2: empty, #all, and unknown hashes return null", () => {
  assert.equal(resolveHelpHashTarget("", HELP_FAQS, TABS), null);
  assert.equal(resolveHelpHashTarget("#", HELP_FAQS, TABS), null);
  assert.equal(resolveHelpHashTarget("#all", HELP_FAQS, TABS), null);
  assert.equal(resolveHelpHashTarget("#khong-ton-tai", HELP_FAQS, TABS), null);
});
