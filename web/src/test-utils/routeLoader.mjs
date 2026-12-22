// Shared Node module-hook loader for testing Next.js App Router BFF route handlers directly.
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const WEB_SRC = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const STATE_KEY = Symbol.for("nexusmart.routeTestLoaderState");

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

const VIRTUAL_MODULES = {
  "virtual:react": `
    export function cache(fn) { return fn; }
    export default { cache };
  `,
  "virtual:next-headers": `
    const STATE_KEY = Symbol.for("nexusmart.routeTestLoaderState");
    export async function headers() {
      return globalThis[STATE_KEY].headers;
    }
    export async function cookies() {
      const state = globalThis[STATE_KEY];
      if (state.cookiesFactory) return state.cookiesFactory();
      const jar = state.cookieJar;
      return {
        get(name) {
          const val = jar.get(name);
          return val !== undefined ? { value: val } : undefined;
        },
        set(name, value, opts = {}) {
          if (state.readOnlyCookies) throw new Error("read-only cookies");
          if (opts?.maxAge === 0 || value === "") {
            jar.delete(name);
          } else {
            jar.set(name, String(value));
          }
        },
      };
    }
  `,
  "virtual:next-cache": `
    const STATE_KEY = Symbol.for("nexusmart.routeTestLoaderState");
    export function revalidateTag(tag) { globalThis[STATE_KEY].revalidatedTags.push(tag); }
    export function revalidatePath() {}
    export function unstable_cache(fn) { return fn; }
  `,
  "virtual:next-navigation": `
    export function notFound() { throw new Error("NEXT_NOT_FOUND"); }
    export function redirect(url) { throw new Error("NEXT_REDIRECT:" + url); }
  `,
};

let hooksRegistered = false;

/**
 * Registers Node module hooks for `@/*`, extensionless `.ts`/`.tsx` imports, `react`,
 * `next/headers`, and `next/navigation`, returning mutable `{ headers, cookieJar, webSrc }`.
 */
export function setupRouteTestLoader(opts = {}) {
  const state = {
    headers: new Headers(),
    cookieJar: new Map(),
    readOnlyCookies: Boolean(opts.readOnlyCookies),
    cookiesFactory: typeof opts.cookiesFactory === "function" ? opts.cookiesFactory : null,
    revalidatedTags: [],
    webSrc: WEB_SRC,
  };
  globalThis[STATE_KEY] = state;

  if (!hooksRegistered) {
    hooksRegistered = true;
    registerHooks({
      resolve(specifier, context, nextResolve) {
        if (specifier === "react") return { shortCircuit: true, url: "virtual:react" };
        if (specifier === "next/headers") {
          return { shortCircuit: true, url: "virtual:next-headers" };
        }
        if (specifier === "next/cache") {
          return { shortCircuit: true, url: "virtual:next-cache" };
        }
        if (specifier === "next/navigation") {
          return { shortCircuit: true, url: "virtual:next-navigation" };
        }
        if (specifier.startsWith("@/")) {
          const resolved = resolveTsFile(resolve(WEB_SRC, specifier.slice(2)));
          if (resolved) return { shortCircuit: true, url: resolved };
        }
        if (
          (specifier.startsWith("./") || specifier.startsWith("../")) &&
          context.parentURL?.startsWith("file:")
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
  }

  return state;
}
