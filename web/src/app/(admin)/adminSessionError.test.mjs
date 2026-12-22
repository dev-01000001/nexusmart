// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test "src/app/(admin)/adminSessionError.test.mjs"
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const WEB_SRC = resolve(__dirname, "../..");

const requestCacheStore = new AsyncLocalStorage();

function runInRequestScope(fn) {
  return requestCacheStore.run(new Map(), fn);
}

function reactCachePolyfill(fn) {
  return (...args) => {
    const scope = requestCacheStore.getStore();
    if (!scope) return fn(...args);
    let root = scope.get(fn);
    if (!root) {
      root = { children: new Map(), hasValue: false, value: undefined };
      scope.set(fn, root);
    }
    let node = root;
    for (const arg of args) {
      let next = node.children.get(arg);
      if (!next) {
        next = { children: new Map(), hasValue: false, value: undefined };
        node.children.set(arg, next);
      }
      node = next;
    }
    if (!node.hasValue) {
      node.hasValue = true;
      node.value = fn(...args);
    }
    return node.value;
  };
}

const mockState = {
  accessToken: "admin-token",
  refreshToken: "",
  headers: new Headers({ host: "nexusmart.localhost:3300" }),
  sessionThrowOverride: null,
};

globalThis.__NM_ADMIN_SESSION_ERROR_TEST__ = {
  state: mockState,
  cache: reactCachePolyfill,
};

const REAL_SESSION_URL = pathToFileURL(resolve(WEB_SRC, "lib/server/session.ts")).href;

const VIRTUAL_MODULES = {
  "virtual:react": `
    export const cache = globalThis.__NM_ADMIN_SESSION_ERROR_TEST__.cache;
    export function createElement(type, props, ...children) {
      return { type, props: { ...(props ?? {}), ...(children.length ? { children } : {}) } };
    }
    export default { cache, createElement };
  `,
  "virtual:next-headers": `
    export async function headers() {
      return globalThis.__NM_ADMIN_SESSION_ERROR_TEST__.state.headers;
    }
    export async function cookies() {
      return {
        get(name) {
          if (name === "nm_at" || name === "__Host-nm_at") {
            const tok = globalThis.__NM_ADMIN_SESSION_ERROR_TEST__.state.accessToken;
            return tok ? { value: tok } : undefined;
          }
          if (name === "nm_rt" || name === "__Host-nm_rt") {
            const rt = globalThis.__NM_ADMIN_SESSION_ERROR_TEST__.state.refreshToken;
            return rt ? { value: rt } : undefined;
          }
          return undefined;
        },
        set() {
          throw new Error("read-only cookies in test");
        },
      };
    }
  `,
  "virtual:next-navigation": `
    export function notFound() { throw new Error("NEXT_NOT_FOUND"); }
    export function redirect(url) { throw new Error("NEXT_REDIRECT:" + url); }
  `,
  "virtual:session-wrapper": `
    import * as real from ${JSON.stringify(REAL_SESSION_URL)};
    export * from ${JSON.stringify(REAL_SESSION_URL)};
    export async function requireRole(...roles) {
      const err = globalThis.__NM_ADMIN_SESSION_ERROR_TEST__.state.sessionThrowOverride;
      if (err) throw err;
      return real.requireRole(...roles);
    }
    export async function requireCapability(cap) {
      const err = globalThis.__NM_ADMIN_SESSION_ERROR_TEST__.state.sessionThrowOverride;
      if (err) throw err;
      return real.requireCapability(cap);
    }
  `,
  "virtual:components-app": `
    export function ErrorState(props) { return { component: "ErrorState", props }; }
    export function PageHeader(props) { return { component: "PageHeader", props }; }
  `,
  "virtual:sonner": `
    export function Toaster(props) { return { component: "Toaster", props }; }
  `,
  "virtual:ui-scope": `
    export function UiScope(props) { return { component: "UiScope", props }; }
  `,
  "virtual:admin-shell": `
    export function AdminShell(props) { return { component: "AdminShell", props }; }
  `,
  "virtual:admin-overview-client": `
    export function AdminOverviewClient(props) { return { component: "AdminOverviewClient", props }; }
  `,
  "virtual:admin-config-client": `
    export function AdminConfigClient(props) { return { component: "AdminConfigClient", props }; }
  `,
  "virtual:admin-shops-client": `
    export function AdminShopsClient(props) { return { component: "AdminShopsClient", props }; }
  `,
  "virtual:admin-sites-client": `
    export function AdminSitesClient(props) { return { component: "AdminSitesClient", props }; }
  `,
  "virtual:admin-sites-server": `
    export async function loadAdminSitesServer() {
      return { items: [], rootDomain: "nexusmart.localhost", shopNameById: {}, error: null };
    }
  `,
  "virtual:admin-site-reviews-server": `
    export async function loadPendingSiteReviewCount() { return 0; }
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
    if (specifier === "next/navigation") {
      return { shortCircuit: true, url: "virtual:next-navigation" };
    }
    if (specifier === "@/lib/server/session" && context.parentURL !== "virtual:session-wrapper") {
      return { shortCircuit: true, url: "virtual:session-wrapper" };
    }
    if (specifier === "@/components/app") {
      return { shortCircuit: true, url: "virtual:components-app" };
    }
    if (specifier === "@/components/ui/sonner") {
      return { shortCircuit: true, url: "virtual:sonner" };
    }
    if (specifier === "@/components/ui/ui-scope") {
      return { shortCircuit: true, url: "virtual:ui-scope" };
    }
    if (specifier === "@/features/admin/AdminShell") {
      return { shortCircuit: true, url: "virtual:admin-shell" };
    }
    if (specifier === "@/features/admin/AdminOverviewClient") {
      return { shortCircuit: true, url: "virtual:admin-overview-client" };
    }
    if (specifier === "@/features/admin/AdminConfigClient") {
      return { shortCircuit: true, url: "virtual:admin-config-client" };
    }
    if (specifier === "@/features/admin/AdminShopsClient") {
      return { shortCircuit: true, url: "virtual:admin-shops-client" };
    }
    if (specifier === "@/features/admin/sites/AdminSitesClient") {
      return { shortCircuit: true, url: "virtual:admin-sites-client" };
    }
    if (specifier === "@/features/admin/sites/adminSitesServer") {
      return { shortCircuit: true, url: "virtual:admin-sites-server" };
    }
    if (specifier === "@/features/admin/sites/adminSiteReviewsServer") {
      return { shortCircuit: true, url: "virtual:admin-site-reviews-server" };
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
    if (url.startsWith("file:") && url.endsWith(".tsx")) {
      const src = readFileSync(fileURLToPath(url), "utf8");
      const out = ts.transpileModule(src, {
        compilerOptions: {
          jsx: ts.JsxEmit.React,
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ESNext,
        },
        fileName: fileURLToPath(url),
      });
      return { shortCircuit: true, format: "module", source: out.outputText };
    }
    return nextLoad(url, context);
  },
});

const { GatewayError, SAFE_MESSAGES } = await import("../../lib/server/errors.ts");
const { default: AdminLayout } = await import("./layout.tsx");
const { default: AdminOverviewPage } = await import("./admin/page.tsx");
const { default: AdminConfigPage } = await import("./admin/settings/page.tsx");
const { default: AdminShopApprovalsPage } = await import("./admin/shops/page.tsx");
const { default: AdminSitesPage } = await import("./admin/sites/page.tsx");

const ADMIN_BOUNDARIES = [
  { name: "layout", render: () => AdminLayout({ children: null }), expectedRetryHref: "/admin" },
  { name: "/admin", render: () => AdminOverviewPage(), expectedRetryHref: "/admin" },
  {
    name: "/admin/settings",
    render: () => AdminConfigPage(),
    expectedRetryHref: "/admin/settings",
  },
  {
    name: "/admin/shops",
    render: () => AdminShopApprovalsPage(),
    expectedRetryHref: "/admin/shops",
  },
  { name: "/admin/sites", render: () => AdminSitesPage(), expectedRetryHref: "/admin/sites" },
];

function findErrorStateNode(node) {
  if (!node || typeof node !== "object") return null;
  if (node.type?.name === "ErrorState") return node;
  const children = node.props?.children;
  if (Array.isArray(children)) {
    for (const child of children) {
      const hit = findErrorStateNode(child);
      if (hit) return hit;
    }
  } else if (children && typeof children === "object") {
    return findErrorStateNode(children);
  }
  return null;
}

function installStatusFetchMock(status, code, message) {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ error: { code, message } }), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  return () => {
    globalThis.fetch = origFetch;
  };
}

test("L-22: 429 rate_limited on session check renders busy state with retry button, not session verification error", async () => {
  const restore = installStatusFetchMock(429, "RATE_LIMITED", "too many requests");
  mockState.sessionThrowOverride = null;
  try {
    for (const boundary of ADMIN_BOUNDARIES) {
      const tree = await runInRequestScope(() => boundary.render());
      const errNode = findErrorStateNode(tree);
      assert.ok(errNode, `${boundary.name} must render ErrorState on 429`);
      assert.notEqual(
        errNode.props.title,
        "Không thể xác minh phiên quản trị",
        `${boundary.name} must not show session-verification title on 429`
      );
      assert.match(
        errNode.props.title,
        /Hệ thống đang bận/i,
        `${boundary.name} must show busy title on 429, got: ${errNode.props.title}`
      );
      assert.match(
        errNode.props.description,
        /thử lại/i,
        `${boundary.name} description must instruct retry on 429`
      );
      assert.equal(
        errNode.props.retryHref,
        boundary.expectedRetryHref,
        `${boundary.name} must preserve retry button href on 429`
      );
    }
  } finally {
    restore();
  }
});

test("L-22: 503 unavailable on session check renders busy state with retry button, not session verification error", async () => {
  const restore = installStatusFetchMock(503, "UNAVAILABLE", "service unavailable");
  mockState.sessionThrowOverride = null;
  try {
    for (const boundary of ADMIN_BOUNDARIES) {
      const tree = await runInRequestScope(() => boundary.render());
      const errNode = findErrorStateNode(tree);
      assert.ok(errNode, `${boundary.name} must render ErrorState on 503`);
      assert.notEqual(
        errNode.props.title,
        "Không thể xác minh phiên quản trị",
        `${boundary.name} must not show session-verification title on 503`
      );
      assert.match(
        errNode.props.title,
        /Hệ thống đang bận/i,
        `${boundary.name} must show busy title on 503, got: ${errNode.props.title}`
      );
      assert.match(
        errNode.props.description,
        /thử lại/i,
        `${boundary.name} description must instruct retry on 503`
      );
      assert.equal(
        errNode.props.retryHref,
        boundary.expectedRetryHref,
        `${boundary.name} must preserve retry button href on 503`
      );
    }
  } finally {
    restore();
  }
});

test("L-22: 401/403 session errors still render session verification title with safe Vietnamese copy", async () => {
  try {
    for (const kind of ["unauthenticated", "forbidden"]) {
      mockState.sessionThrowOverride = new GatewayError(kind);
      for (const boundary of ADMIN_BOUNDARIES) {
        const tree = await runInRequestScope(() => boundary.render());
        const errNode = findErrorStateNode(tree);
        assert.ok(errNode, `${boundary.name} must render ErrorState on ${kind}`);
        assert.equal(
          errNode.props.title,
          "Không thể xác minh phiên quản trị",
          `${boundary.name} must keep session-verification title on ${kind}`
        );
        assert.equal(
          errNode.props.description,
          SAFE_MESSAGES[kind],
          `${boundary.name} must show safe message on ${kind}`
        );
        assert.equal(errNode.props.retryHref, boundary.expectedRetryHref);
      }
    }
  } finally {
    mockState.sessionThrowOverride = null;
  }
});
