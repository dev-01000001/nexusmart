// Route tests for PATCH /api/auth/me avatar_url validation & forwarding (Item 33 / UC-B19).
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/auth/me/route.test.mjs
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
globalThis.__NM_AUTH_ME_ROUTE_TEST__ = mockState;

const VIRTUAL_MODULES = {
  "virtual:react": `
    export function cache(fn) { return fn; }
    export default { cache };
  `,
  "virtual:next-headers": `
    export async function headers() {
      return globalThis.__NM_AUTH_ME_ROUTE_TEST__.headers;
    }
    export async function cookies() {
      const jar = globalThis.__NM_AUTH_ME_ROUTE_TEST__.cookieJar;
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

const { PATCH } = await import(pathToFileURL(resolve(__dirname, "route.ts")).href);

const SITE_HOST = "gom-men-lam.nexusmart.localhost";

function makeFakeJwt() {
  const h = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const p = Buffer.from(
    JSON.stringify({ sub: "buyer-1", role: "buyer", exp: Math.floor(Date.now() / 1000) + 3600 })
  ).toString("base64url");
  return `${h}.${p}.sig`;
}

function makeReq(body) {
  mockState.cookieJar.clear();
  mockState.cookieJar.set("nm_at", makeFakeJwt());
  const reqHeaders = new Headers({
    host: SITE_HOST,
    origin: `http://${SITE_HOST}`,
    "content-type": "application/json",
  });
  mockState.headers = reqHeaders;
  return new Request(`http://${SITE_HOST}/api/auth/me`, {
    method: "PATCH",
    headers: reqHeaders,
    body: JSON.stringify(body),
  });
}

test("PATCH /api/auth/me validates optional https avatar_url and forwards clean payload to gateway", async () => {
  const origFetch = globalThis.fetch;
  const captured = [];
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.includes("/api/v1/users/me")) {
      const parsed = JSON.parse(String(init?.body ?? "{}"));
      captured.push(parsed);
      return new Response(
        JSON.stringify({
          user: {
            id: "buyer-1",
            full_name: parsed.full_name,
            email: "buyer@example.com",
            phone: parsed.phone,
            role: "buyer",
            avatar_url: parsed.avatar_url,
            phone_verified: true,
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    throw new Error(`Unexpected upstream URL: ${url}`);
  };

  try {
    const okRes = await PATCH(
      makeReq({
        fullName: "Nguyễn Minh Quân",
        phone: "0912345678",
        avatarUrl: "  https://cdn.example.com/avatars/quan.jpg  ",
      })
    );
    assert.equal(okRes.status, 200);
    const okData = await okRes.json();
    assert.equal(okData.user.avatarUrl, "https://cdn.example.com/avatars/quan.jpg");
    assert.deepEqual(captured[0], {
      full_name: "Nguyễn Minh Quân",
      phone: "0912345678",
      avatar_url: "https://cdn.example.com/avatars/quan.jpg",
    });

    // Omitted avatarUrl does not send empty avatar_url to gateway (Item 41)
    const omitRes = await PATCH(makeReq({ fullName: "Nguyễn Minh Quân", phone: "0912345678" }));
    assert.equal(omitRes.status, 200);
    assert.deepEqual(captured[1], {
      full_name: "Nguyễn Minh Quân",
      phone: "0912345678",
    });
    assert.equal("avatar_url" in captured[1], false);

    // Rejects http:// and javascript: avatar URLs with 400 Vietnamese message
    for (const badAvatar of ["http://evil.example/a.jpg", "javascript:alert(1)"]) {
      const badRes = await PATCH(
        makeReq({ fullName: "Nguyễn Minh Quân", phone: "0912345678", avatarUrl: badAvatar })
      );
      assert.equal(badRes.status, 400);
      const errBody = await badRes.json();
      assert.match(errBody.error.message, /https:\/\//i);
    }
    assert.equal(captured.length, 2);
  } finally {
    globalThis.fetch = origFetch;
  }
});
