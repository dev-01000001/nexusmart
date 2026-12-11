import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const WEB_SRC = resolve(__dirname, "../..");

const VIRTUAL_MODULES = {
  "virtual:next-navigation": `
    export function useRouter() { return { push() {} }; }
    export function usePathname() { return "/"; }
  `,
  "virtual:session-provider": `
    export function useSession() { return { isAuthenticated: false }; }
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
    if (specifier === "next/navigation") {
      return { shortCircuit: true, url: "virtual:next-navigation" };
    }
    if (specifier === "@/components/SessionProvider") {
      return { shortCircuit: true, url: "virtual:session-provider" };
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

const { ShopFollowButton } = await import("./ShopFollowButton.tsx");
const { ShopTrustSignalsStrip } = await import("./ShopTrustSignalsStrip.tsx");

test("B21 ShopFollowButton enforces >= 40px mobile touch target (min-h-10) while keeping compact desktop height (sm:min-h-8)", () => {
  const html = renderToStaticMarkup(
    React.createElement(ShopTrustSignalsStrip, {
      shopCreatedAt: "2025-04-10T08:30:00Z",
      ratingSummary: { rating_avg_x100: 480, rating_count: 12 },
      responseStats: {
        response_rate_pct: 100,
        avg_first_response_seconds: 120,
        window_days: 30,
        conversations_considered: 5,
      },
      followerCount: 15,
      showFollowAction: true,
    })
  );

  // Extract every interactive <button ...> in the trust strip
  const buttons = [...html.matchAll(/<button\b[^>]*class="([^"]*)"[^>]*>/g)];
  assert.equal(
    buttons.length,
    1,
    "Trust strip should render exactly one interactive follow button"
  );
  const btnClasses = buttons[0][1].split(/\s+/);

  assert.ok(
    btnClasses.includes("min-h-10"),
    `Follow button must include min-h-10 (>= 40px mobile touch target), got: ${buttons[0][1]}`
  );
  assert.ok(
    !btnClasses.includes("min-h-8"),
    `Follow button must not use unprefixed min-h-8 (32px) on mobile, got: ${buttons[0][1]}`
  );
  assert.ok(
    btnClasses.includes("sm:min-h-8"),
    `Follow button should preserve compact sm:min-h-8 on desktop, got: ${buttons[0][1]}`
  );

  // Direct render check on ShopFollowButton itself
  const directHtml = renderToStaticMarkup(
    React.createElement(ShopFollowButton, { initialFollowerCount: 3 })
  );
  const directMatch = directHtml.match(/<button\b[^>]*class="([^"]*)"[^>]*>/);
  assert.ok(directMatch);
  assert.ok(directMatch[1].split(/\s+/).includes("min-h-10"));
});

test("ui-unify: ShopTrustSignalsStrip hides zero-data rating, response, and follower pills while keeping joined date and follow button", () => {
  const html = renderToStaticMarkup(
    React.createElement(ShopTrustSignalsStrip, {
      shopCreatedAt: "2025-04-10T08:30:00Z",
      ratingSummary: { rating_avg_x100: 0, rating_count: 0 },
      responseStats: {
        response_rate_pct: 0,
        avg_first_response_seconds: 0,
        window_days: 30,
        conversations_considered: 0,
      },
      followerCount: 0,
      showFollowAction: true,
    })
  );

  assert.equal(html.includes("Chưa có đánh giá"), false);
  assert.equal(html.includes("Chưa có dữ liệu phản hồi"), false);
  assert.equal(html.includes("người theo dõi"), false);
  assert.equal(html.includes("Tham gia từ tháng 04/2025"), true);
  assert.equal(html.includes("Theo dõi"), true);
});
