// Run: node --test src/app/api/auth/reset-password/route.test.mjs
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const WEB_SRC = resolve(__dirname, "../../../..");

const mockState = {
  cookies: new Map(),
  setCalls: [],
  headers: new Headers(),
};
globalThis.__NM_RESET_PW_TEST__ = mockState;

const VIRTUAL_MODULES = {
  "virtual:next-headers": `
    export async function headers() {
      return globalThis.__NM_RESET_PW_TEST__.headers;
    }
    export async function cookies() {
      return {
        get(name) {
          const value = globalThis.__NM_RESET_PW_TEST__.cookies.get(name);
          return value === undefined ? undefined : { name, value };
        },
        set(name, value, options) {
          globalThis.__NM_RESET_PW_TEST__.setCalls.push({ name, value, options });
          if (options?.maxAge === 0) {
            globalThis.__NM_RESET_PW_TEST__.cookies.delete(name);
          } else {
            globalThis.__NM_RESET_PW_TEST__.cookies.set(name, value);
          }
        },
      };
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
    if (specifier === "next/headers") return { shortCircuit: true, url: "virtual:next-headers" };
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

const { POST } = await import("./route.ts");
const { ACCESS_COOKIE, REFRESH_COOKIE } = await import("../../../../lib/server/config.ts");

function makeReq(body) {
  return new Request("http://nexusmart.localhost:3300/api/auth/reset-password", {
    method: "POST",
    headers: {
      host: "nexusmart.localhost:3300",
      origin: "http://nexusmart.localhost:3300",
      "sec-fetch-site": "same-origin",
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

test("POST /api/auth/reset-password reads gateway { ok } field and clears auth cookies", async () => {
  const prevFetch = globalThis.fetch;
  mockState.cookies.set(ACCESS_COOKIE, "acc");
  mockState.cookies.set(REFRESH_COOKIE, "ref");
  mockState.setCalls.length = 0;

  globalThis.fetch = async () =>
    new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });

  try {
    const res = await POST(
      makeReq({ token: "reset-tok-1", new_password: "NewStrongPassword123!" })
    );
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.deepEqual(data, { ok: true, reset: true });
    assert.equal(mockState.cookies.has(ACCESS_COOKIE), false);
    assert.equal(mockState.cookies.has(REFRESH_COOKIE), false);
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test("POST /api/auth/reset-password fails closed with 409 when gateway returns { ok: false } and keeps cookies intact", async () => {
  const prevFetch = globalThis.fetch;
  mockState.cookies.set(ACCESS_COOKIE, "acc");
  mockState.cookies.set(REFRESH_COOKIE, "ref");
  mockState.setCalls.length = 0;

  globalThis.fetch = async () =>
    new Response(JSON.stringify({ ok: false }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });

  try {
    const res = await POST(makeReq({ token: "reset-tok-2", newPassword: "NewStrongPassword123!" }));
    assert.equal(res.status, 409);
    const data = await res.json();
    assert.equal(data.error?.code, "FAILED_PRECONDITION");
    assert.match(data.error?.message ?? "", /Liên kết đặt lại mật khẩu không hợp lệ/);
    assert.equal(mockState.cookies.has(ACCESS_COOKIE), true);
    assert.equal(mockState.cookies.has(REFRESH_COOKIE), true);
  } finally {
    globalThis.fetch = prevFetch;
  }
});
