// Route & form helper tests for POST /api/auth/password (Item 38 / UC-B19 B4).
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/auth/password/route.test.mjs
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const WEB_SRC = resolve(__dirname, "../../../..");

const cookieJar = new Map();
const mockState = {
  headers: new Headers(),
  cookieJar,
};
globalThis.__NM_AUTH_PASSWORD_ROUTE_TEST__ = mockState;

const VIRTUAL_MODULES = {
  "virtual:react": `
    export function cache(fn) { return fn; }
    export default { cache };
  `,
  "virtual:next-headers": `
    export async function headers() {
      return globalThis.__NM_AUTH_PASSWORD_ROUTE_TEST__.headers;
    }
    export async function cookies() {
      const jar = globalThis.__NM_AUTH_PASSWORD_ROUTE_TEST__.cookieJar;
      return {
        get(name) {
          const val = jar.get(name);
          return val !== undefined ? { value: val } : undefined;
        },
        set(name, value, opts = {}) {
          if (opts?.maxAge === 0 || value === "") {
            jar.delete(name);
          } else {
            jar.set(name, String(value));
          }
        },
      };
    }
  `,
  "virtual:next-navigation": `
    export function notFound() { throw new Error("NEXT_NOT_FOUND"); }
    export function redirect(url) { throw new Error("NEXT_REDIRECT:" + url); }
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
    if (specifier === "react") return { shortCircuit: true, url: "virtual:react" };
    if (specifier === "next/headers") return { shortCircuit: true, url: "virtual:next-headers" };
    if (specifier === "next/navigation")
      return { shortCircuit: true, url: "virtual:next-navigation" };
    if (specifier.startsWith("@/")) {
      const resolved = resolveTsFile(resolve(WEB_SRC, specifier.slice(2)));
      if (resolved) return { shortCircuit: true, url: resolved };
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      context.parentURL?.startsWith("file://")
    ) {
      const base = resolve(dirname(fileURLToPath(context.parentURL)), specifier);
      if (!existsSync(base)) {
        const resolved = resolveTsFile(base);
        if (resolved) return { shortCircuit: true, url: resolved };
      }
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

const ROUTE_PATH = resolve(__dirname, "route.ts");
const ACCOUNT_TYPES_MODULE = await import(
  pathToFileURL(resolve(WEB_SRC, "features/account/accountTypes.ts")).href
);

const SITE_HOST = "gom-men-lam.nexusmart.localhost";

function makeFakeJwt() {
  const h = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const p = Buffer.from(
    JSON.stringify({ sub: "buyer-1", role: "buyer", exp: Math.floor(Date.now() / 1000) + 3600 })
  ).toString("base64url");
  return `${h}.${p}.sig`;
}

function makeReq(body, { authed = true, host = SITE_HOST } = {}) {
  mockState.cookieJar.clear();
  if (authed) {
    mockState.cookieJar.set("nm_at", makeFakeJwt());
    mockState.cookieJar.set("nm_rt", "refresh-token-secret-1");
  }
  const reqHeaders = new Headers({
    host,
    origin: `http://${host}`,
    "content-type": "application/json",
  });
  mockState.headers = reqHeaders;
  return new Request(`http://${host}/api/auth/password`, {
    method: "POST",
    headers: reqHeaders,
    body: JSON.stringify(body),
  });
}

test("UC-B19 B4: validateChangePasswordForm & parseChangePasswordRequest enforce Register rules without trimming and strip user_id", () => {
  const { PASSWORD_MIN_LENGTH_MESSAGE, parseChangePasswordRequest, validateChangePasswordForm } =
    ACCOUNT_TYPES_MODULE;

  assert.equal(typeof validateChangePasswordForm, "function");
  assert.equal(typeof parseChangePasswordRequest, "function");
  assert.equal(PASSWORD_MIN_LENGTH_MESSAGE, "Mật khẩu cần tối thiểu 8 ký tự.");

  // Empty fields rejected
  const emptyRes = validateChangePasswordForm({
    currentPassword: "",
    newPassword: "",
    confirmPassword: "",
  });
  assert.equal(emptyRes.ok, false);
  assert.ok(emptyRes.errors.currentPassword);
  assert.ok(emptyRes.errors.newPassword);

  // Weak password (< 8 chars) uses exact Register form strength message
  const weakRes = validateChangePasswordForm({
    currentPassword: "OldPassword#1",
    newPassword: "short77",
    confirmPassword: "short77",
  });
  assert.equal(weakRes.ok, false);
  assert.equal(weakRes.errors.newPassword, "Mật khẩu cần tối thiểu 8 ký tự.");

  // Confirm mismatch rejected
  const mismatchRes = validateChangePasswordForm({
    currentPassword: "OldPassword#1",
    newPassword: "NewPassword#2",
    confirmPassword: "NewPassword#3",
  });
  assert.equal(mismatchRes.ok, false);
  assert.equal(mismatchRes.errors.confirmPassword, "Mật khẩu nhập lại chưa khớp.");

  // Leading/trailing spaces are NOT trimmed (8 chars with spaces is valid, mismatch with trimmed fails)
  const spacedOk = validateChangePasswordForm({
    currentPassword: " oldPass! ",
    newPassword: "  abc123",
    confirmPassword: "  abc123",
  });
  assert.equal(spacedOk.ok, true);
  const spacedMismatch = validateChangePasswordForm({
    currentPassword: " oldPass! ",
    newPassword: "  abc123",
    confirmPassword: "abc123",
  });
  assert.equal(spacedMismatch.ok, false);
  assert.equal(spacedMismatch.errors.confirmPassword, "Mật khẩu nhập lại chưa khớp.");

  // BFF request parser preserves spaces and never forwards user_id or extra fields
  const parsed = parseChangePasswordRequest({
    current_password: " OldSecret#1 ",
    new_password: " NewSecret#2 ",
    user_id: "attacker-override-id",
    role: "admin",
  });
  assert.deepEqual(parsed, {
    ok: true,
    payload: {
      current_password: " OldSecret#1 ",
      new_password: " NewSecret#2 ",
    },
  });
  assert.equal("user_id" in parsed.payload, false);

  // Missing or non-string fields rejected
  assert.equal(
    parseChangePasswordRequest({ current_password: "", new_password: "NewSecret#2" }).ok,
    false
  );
  assert.equal(
    parseChangePasswordRequest({ current_password: "OldSecret#1", new_password: "" }).ok,
    false
  );
  assert.equal(
    parseChangePasswordRequest({ current_password: 12345678, new_password: "NewSecret#2" }).ok,
    false
  );
});

test("UC-B19 B4: POST /api/auth/password forwards exact 2 fields, drops user_id, clears cookies on success, and never logs secrets", async () => {
  assert.equal(existsSync(ROUTE_PATH), true, "web/src/app/api/auth/password/route.ts must exist");
  const { POST } = await import(pathToFileURL(ROUTE_PATH).href);

  const origFetch = globalThis.fetch;
  const origLog = console.log;
  const origErr = console.error;
  const origWarn = console.warn;
  const logLines = [];
  const captured = [];

  console.log = (...args) => logLines.push(args.join(" "));
  console.error = (...args) => logLines.push(args.join(" "));
  console.warn = (...args) => logLines.push(args.join(" "));

  const currentPw = " OldSecret#2026! ";
  const newPw = " NewSecret#2026! ";

  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.includes("/api/v1/users/me/password")) {
      captured.push({
        method: init?.method,
        body: JSON.parse(String(init?.body ?? "{}")),
      });
      return new Response(JSON.stringify({ ok: true, reauth_required: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    throw new Error(`Unexpected upstream URL: ${url}`);
  };

  try {
    const res = await POST(
      makeReq({
        current_password: currentPw,
        new_password: newPw,
        user_id: "spoofed-user-id",
      })
    );
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    const data = await res.json();
    assert.deepEqual(data, { ok: true, reauth_required: true });

    // Forwarded verbatim without trimming and without user_id
    assert.equal(captured.length, 1);
    assert.equal(captured[0].method, "POST");
    assert.deepEqual(captured[0].body, {
      current_password: currentPw,
      new_password: newPw,
    });
    assert.equal("user_id" in captured[0].body, false);

    // Session cookies cleared on current host
    assert.equal(mockState.cookieJar.has("nm_at"), false);
    assert.equal(mockState.cookieJar.has("nm_rt"), false);

    // Zero password plaintext leaked into logs
    const allLogs = logLines.join("\n");
    assert.equal(allLogs.includes(currentPw.trim()), false);
    assert.equal(allLogs.includes(newPw.trim()), false);
  } finally {
    globalThis.fetch = origFetch;
    console.log = origLog;
    console.error = origErr;
    console.warn = origWarn;
  }
});

test("UC-B19 B4: POST /api/auth/password maps 400 INVALID_CURRENT_PASSWORD, 400 weak/missing, 401, 403 locked, and 429 cleanly without revoking cookies on errors", async () => {
  assert.equal(existsSync(ROUTE_PATH), true, "web/src/app/api/auth/password/route.ts must exist");
  const { POST } = await import(pathToFileURL(ROUTE_PATH).href);

  const origFetch = globalThis.fetch;
  try {
    // 1. Unauthenticated (no session cookies) -> 401 without calling gateway
    let upstreamCalls = 0;
    globalThis.fetch = async () => {
      upstreamCalls += 1;
      throw new Error("should not call gateway when unauthenticated");
    };
    const unauthRes = await POST(
      makeReq({ current_password: "OldSecret#1", new_password: "NewSecret#2" }, { authed: false })
    );
    assert.equal(unauthRes.status, 401);
    assert.equal(upstreamCalls, 0);

    // 2. Missing fields -> 400 INVALID_ARGUMENT without calling gateway; cookies remain intact
    const missingRes = await POST(makeReq({ current_password: "", new_password: "NewSecret#2" }));
    assert.equal(missingRes.status, 400);
    const missingData = await missingRes.json();
    assert.equal(missingData.error.code, "INVALID_ARGUMENT");
    assert.equal(mockState.cookieJar.has("nm_at"), true);
    assert.equal(mockState.cookieJar.has("nm_rt"), true);
    assert.equal(upstreamCalls, 0);

    // 3. 400 INVALID_CURRENT_PASSWORD -> exact Vietnamese copy, session cookies remain intact
    for (const gwErr of [
      { code: "INVALID_CURRENT_PASSWORD", message: "current password is incorrect" },
      {
        code: "INVALID_ARGUMENT",
        message: "INVALID_CURRENT_PASSWORD: current password is incorrect",
      },
    ]) {
      globalThis.fetch = async () =>
        new Response(JSON.stringify({ error: { ...gwErr, trace_id: "t-badpw" } }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      const badPwRes = await POST(
        makeReq({ current_password: "WrongPass#1", new_password: "NewSecret#2" })
      );
      assert.equal(badPwRes.status, 400);
      const badPwData = await badPwRes.json();
      assert.equal(badPwData.error.code, "INVALID_CURRENT_PASSWORD");
      assert.equal(badPwData.error.message, "Mật khẩu hiện tại không đúng.");
      assert.equal(mockState.cookieJar.has("nm_at"), true);
      assert.equal(mockState.cookieJar.has("nm_rt"), true);
    }

    // 4. 400 INVALID_ARGUMENT weak password -> Register strength message, cookies intact
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          error: {
            code: "INVALID_ARGUMENT",
            message: "password must be at least 8 characters",
            trace_id: "t-weak",
          },
        }),
        { status: 400, headers: { "Content-Type": "application/json" } }
      );
    const weakRes = await POST(makeReq({ current_password: "OldSecret#1", new_password: "weak1" }));
    assert.equal(weakRes.status, 400);
    const weakData = await weakRes.json();
    assert.equal(weakData.error.code, "INVALID_ARGUMENT");
    assert.equal(weakData.error.message, "Mật khẩu cần tối thiểu 8 ký tự.");
    assert.equal(mockState.cookieJar.has("nm_at"), true);

    // 5. 403 locked account -> Vietnamese locked message, cookies intact
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          error: {
            code: "PERMISSION_DENIED",
            message: "account is locked: vi phạm chính sách",
            trace_id: "t-lock",
          },
        }),
        { status: 403, headers: { "Content-Type": "application/json" } }
      );
    const lockedRes = await POST(
      makeReq({ current_password: "OldSecret#1", new_password: "NewSecret#2" })
    );
    assert.equal(lockedRes.status, 403);
    const lockedData = await lockedRes.json();
    assert.equal(lockedData.error.code, "PERMISSION_DENIED");
    assert.match(lockedData.error.message, /bị khóa/i);
    assert.equal(mockState.cookieJar.has("nm_at"), true);

    // 6. 429 rate-limited -> preserves 429 + Retry-After + Vietnamese message, cookies intact
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          error: {
            code: "RATE_LIMITED",
            message: "rate limit exceeded",
            trace_id: "t-rl",
          },
        }),
        {
          status: 429,
          headers: { "Content-Type": "application/json", "Retry-After": "45" },
        }
      );
    const rlRes = await POST(
      makeReq({ current_password: "OldSecret#1", new_password: "NewSecret#2" })
    );
    assert.equal(rlRes.status, 429);
    assert.equal(rlRes.headers.get("retry-after"), "45");
    const rlData = await rlRes.json();
    assert.match(rlData.error.message, /quá nhanh/i);
    assert.equal(mockState.cookieJar.has("nm_at"), true);
  } finally {
    globalThis.fetch = origFetch;
  }
});
