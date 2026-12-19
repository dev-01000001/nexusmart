// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/admin/adminApprovalsRefund.ta1712.test.mjs
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const WEB_SRC = resolve(__dirname, "../..");

const capturedGwCalls = [];
globalThis.__NM_APPROVALS_REFUND_TEST__ = { capturedGwCalls };

const VIRTUAL_MODULES = {
  "virtual:session": `
    export async function assertCapability() {
      return { id: "admin-checker-1", role: "super_admin" };
    }
  `,
  "virtual:gateway": `
    export async function gw(path, opts = {}) {
      globalThis.__NM_APPROVALS_REFUND_TEST__.capturedGwCalls.push({ path, opts });
      return { refund: { refund_id: "rf-1", status: opts.body?.approve ? "PENDING" : "REJECTED" } };
    }
  `,
};

function resolveTsFile(basePath) {
  for (const candidate of [
    `${basePath}.ts`,
    `${basePath}.tsx`,
    resolve(basePath, "index.ts"),
    resolve(basePath, "index.tsx"),
  ]) {
    if (existsSync(candidate)) return pathToFileURL(candidate).href;
  }
  return null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@/lib/server/session") {
      return { shortCircuit: true, url: "virtual:session" };
    }
    if (specifier === "@/lib/server/gateway") {
      return { shortCircuit: true, url: "virtual:gateway" };
    }
    if (specifier.startsWith("@/")) {
      const resolved = resolveTsFile(resolve(WEB_SRC, specifier.slice(2)));
      if (resolved) return nextResolve(resolved, context);
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
      const parentDir = dirname(fileURLToPath(context.parentURL));
      const resolved = resolveTsFile(resolve(parentDir, specifier));
      if (resolved) return nextResolve(resolved, context);
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url in VIRTUAL_MODULES) {
      return { shortCircuit: true, format: "module", source: VIRTUAL_MODULES[url] };
    }
    return nextLoad(url, context);
  },
});

const { POST } = await import("../../app/api/admin/approvals/refund/[id]/decide/route.ts");

function makeDecideRequest(body) {
  return new Request("http://nexusmart.localhost/api/admin/approvals/refund/rf-1/decide", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "http://nexusmart.localhost",
      host: "nexusmart.localhost",
    },
    body: JSON.stringify(body),
  });
}

function makeCtx(id = "rf-1") {
  return { params: Promise.resolve({ id }) };
}

test("M6: POST /api/admin/approvals/refund/[id]/decide rejects 3-char reason", async () => {
  capturedGwCalls.length = 0;
  const res = await POST(makeDecideRequest({ approve: false, note: "abc" }), makeCtx());
  const data = await res.json();

  assert.equal(res.status, 400);
  assert.equal(capturedGwCalls.length, 0);
  assert.equal(data?.error?.code, "NOTE_REQUIRED");
  assert.equal(data?.error?.message, "Vui lòng nhập lý do từ chối phê duyệt (tối thiểu 4 ký tự).");
});

test("M6: POST /api/admin/approvals/refund/[id]/decide rejects 3-char reason after trim", async () => {
  capturedGwCalls.length = 0;
  const res = await POST(makeDecideRequest({ approve: false, note: "  abc  " }), makeCtx());
  const data = await res.json();

  assert.equal(res.status, 400);
  assert.equal(capturedGwCalls.length, 0);
  assert.equal(data?.error?.code, "NOTE_REQUIRED");
});

test("M6: POST /api/admin/approvals/refund/[id]/decide rejects 501-char reason without silent truncation", async () => {
  capturedGwCalls.length = 0;
  const res = await POST(makeDecideRequest({ approve: false, note: "a".repeat(501) }), makeCtx());
  const data = await res.json();

  assert.equal(res.status, 400);
  assert.equal(capturedGwCalls.length, 0);
  assert.equal(data?.error?.code, "NOTE_TOO_LONG");
  assert.equal(data?.error?.message, "Ghi chú phê duyệt không được vượt quá 500 ký tự.");
});

test("M6: POST /api/admin/approvals/refund/[id]/decide rejects 501-char note when approving", async () => {
  capturedGwCalls.length = 0;
  const res = await POST(makeDecideRequest({ approve: true, note: "b".repeat(501) }), makeCtx());
  const data = await res.json();

  assert.equal(res.status, 400);
  assert.equal(capturedGwCalls.length, 0);
  assert.equal(data?.error?.code, "NOTE_TOO_LONG");
  assert.equal(data?.error?.message, "Ghi chú phê duyệt không được vượt quá 500 ký tự.");
});

test("M6: POST /api/admin/approvals/refund/[id]/decide accepts 4-char reason and forwards trimmed payload", async () => {
  capturedGwCalls.length = 0;
  const res = await POST(makeDecideRequest({ approve: false, note: "  abcd  " }), makeCtx());

  assert.equal(res.status, 200);
  assert.equal(capturedGwCalls.length, 1);
  assert.equal(capturedGwCalls[0].path, "/api/v1/admin/approvals/refund/rf-1/decide");
  assert.deepEqual(capturedGwCalls[0].opts.body, { approve: false, note: "abcd" });
});

test("M6: POST /api/admin/approvals/refund/[id]/decide accepts 500-char reason intact", async () => {
  capturedGwCalls.length = 0;
  const note = "x".repeat(500);
  const res = await POST(makeDecideRequest({ approve: false, note }), makeCtx());

  assert.equal(res.status, 200);
  assert.equal(capturedGwCalls.length, 1);
  assert.deepEqual(capturedGwCalls[0].opts.body, { approve: false, note });
});

test("M6: AdminApprovalsPanel validates refund decisions with validateRefundApprovalDecisionInput", () => {
  const src = readFileSync(resolve(WEB_SRC, "features/admin/AdminApprovalsPanel.tsx"), "utf8");
  const start = src.indexOf("const handleDecideRefund =");
  assert.notEqual(start, -1, "handleDecideRefund must exist");
  const end = src.indexOf("const showShopSection =", start);
  assert.notEqual(end, -1, "expected end marker after handleDecideRefund");
  const body = src.slice(start, end);

  assert.match(body, /validateRefundApprovalDecisionInput\(/);
  assert.doesNotMatch(body, /note\.length\s*<\s*3/);
});
