// Shared helpers for NexusMart functional UI flow checks (works on both old 43101 & new 43110).
// Locator policy (s9-qa.md §3): ONLY role + Vietnamese visible text (getByRole, getByLabel, getByText).
import { createRequire } from "node:module";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

export const DEFAULT_PW_MODULE = process.env.PLAYWRIGHT_MODULE?.trim() || "";

export const MAILPIT_URL = (
  process.env.MAILPIT_URL || "http://127.0.0.1:48025"
).replace(/\/+$/, "");

export const CREDS = {
  admin: {
    email: process.env.ADMIN_EMAIL || "admin@nexusmart.local",
    password: process.env.ADMIN_PASSWORD || "AdminDevPassword123!",
  },
  seller: {
    email: process.env.SELLER_EMAIL || "seller@nexusmart.local",
    password: process.env.SELLER_PASSWORD || "SellerDemo123!",
  },
  buyer: {
    email: process.env.BUYER_EMAIL || "buyer@nexusmart.local",
    password: process.env.BUYER_PASSWORD || "BuyerDemo123!",
    phone: process.env.BUYER_PHONE || "0912486305",
  },
};

export const SEED_SITES = [
  "bachdang-cotton",
  "saigon-basics",
  "danang-naturals",
  "hanoi-knit",
];

export function rootOrigin(port) {
  return `http://nexusmart.localhost:${port}`;
}

export function siteOrigin(site, port) {
  return `http://${site}.nexusmart.localhost:${port}`;
}

export async function loadPlaywright() {
  const explicit = process.env.PLAYWRIGHT_MODULE?.trim();
  let spec;
  if (explicit) {
    spec =
      explicit.startsWith("/") ||
      explicit.startsWith("./") ||
      explicit.startsWith("../")
        ? pathToFileURL(path.resolve(explicit)).href
        : explicit;
  } else {
    try {
      const req = createRequire(
        new URL("../playwright/package.json", import.meta.url),
      );
      spec = pathToFileURL(req.resolve("playwright")).href;
    } catch {
      throw new Error(
        "Không tìm thấy module playwright; hãy cài trong tests/playwright (npm --prefix tests/playwright ci) hoặc đặt PLAYWRIGHT_MODULE=/duong/dan/toi/playwright/index.mjs.",
      );
    }
  }
  const mod = await import(spec);
  return mod.chromium ? mod : mod.default;
}

export async function launchBrowser() {
  const { chromium } = await loadPlaywright();
  return chromium.launch({
    channel: "chrome",
    // hanoi-knit redirects 308 to its verified custom primary_host (hanoi-knit.verified.test).
    args: ["--host-resolver-rules=MAP hanoi-knit.verified.test [::1]"],
  });
}

export async function createContext(browser) {
  return browser.newContext({
    viewport: { width: 1440, height: 900 },
    reducedMotion: "reduce",
  });
}

/**
 * Login through the browser page's own fetch() so Chromium's host-resolver-rules apply
 * (needed for custom domains such as hanoi-knit.verified.test) and cookies land on the
 * final canonical origin.
 */
export async function loginViaBrowser(page, entryUrl, { email, password }) {
  await gotoPage(page, entryUrl);
  let lastResult = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await page.evaluate(
      async ({ email: e, password: p }) => {
        const res = await fetch("/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: e, password: p }),
        });
        return {
          ok: res.ok,
          status: res.status,
          text: (await res.text()).slice(0, 200),
        };
      },
      { email, password },
    );
    lastResult = result;
    if (result.ok) return;
    if (result.status === 429 && attempt === 0) {
      await page.waitForTimeout(13_000);
      continue;
    }
    break;
  }
  throw new Error(
    `Login ${email} @ ${page.url()} -> HTTP ${lastResult?.status}: ${lastResult?.text}`,
  );
}

/** Approves one storefront review on the admin screen, in a browser session of its own. */
export async function approveSiteReviewAsAdmin(browser, rootUrl, reviewId) {
  const ctx = await createContext(browser);
  try {
    const page = await ctx.newPage();
    await loginViaBrowser(page, `${rootUrl}/login`, CREDS.admin);
    await gotoPage(page, `${rootUrl}/admin/sites/reviews/${reviewId}`);
    await page.getByRole("button", { name: "Duyệt", exact: true }).click();
    const [resp] = await Promise.all([
      page.waitForResponse(
        (r) =>
          r.url().includes(`/site-publish-reviews/${reviewId}/decide`) &&
          r.request().method() === "POST",
        { timeout: 20_000 },
      ),
      page
        .getByRole("alertdialog")
        .getByRole("button", { name: "Duyệt", exact: true })
        .click(),
    ]);
    const data = await resp.json().catch(() => null);
    assert(
      data?.review?.status === "APPROVED",
      `Admin duyệt website thất bại: HTTP ${resp.status()}`,
    );
  } finally {
    await ctx.close();
  }
}

const RATE_LIMIT_TEXT_RE = /Bạn thao tác quá nhanh/i;
const RATE_LIMIT_MAX_RETRIES = 6;
const RATE_LIMIT_MIN_WAIT_MS = 2_000;

function parseRetryAfterMs(res) {
  const raw = res?.headers?.()?.["retry-after"]?.trim();
  if (!raw) return 0;
  const secs = Number(raw);
  return Number.isFinite(secs) && secs > 0
    ? Math.min(Math.ceil(secs * 1_000), 65_000)
    : 0;
}

async function detectRateLimitedPage(page, res) {
  const status = res?.status() ?? 0;
  if (status === 429) {
    return {
      limited: true,
      signal: "HTTP 429",
      retryAfterMs: parseRetryAfterMs(res),
    };
  }
  // Next.js SSR layouts/pages catch GatewayError(429) and render HTTP 200 with SAFE_MESSAGES.rate_limited.
  if (status < 200 || status >= 400) {
    return { limited: false, signal: "", retryAfterMs: 0 };
  }
  const bodyText = await page
    .locator("body")
    .innerText({ timeout: 3_000 })
    .catch(() => "");
  if (RATE_LIMIT_TEXT_RE.test(bodyText)) {
    return {
      limited: true,
      signal: `HTTP ${status} ("Bạn thao tác quá nhanh")`,
      retryAfterMs: parseRetryAfterMs(res),
    };
  }
  return { limited: false, signal: "", retryAfterMs: 0 };
}

async function runWithRateLimitRetry(
  page,
  label,
  navFn,
  {
    maxRetries = RATE_LIMIT_MAX_RETRIES,
    networkIdleTimeout = 10_000,
    settleMs = 0,
  } = {},
) {
  let res;
  for (let retry = 0; retry <= maxRetries; retry++) {
    res = await navFn();
    const status = res?.status() ?? 0;
    if (status >= 200 && status < 400) {
      await page
        .waitForLoadState("networkidle", { timeout: networkIdleTimeout })
        .catch(() => {});
    }
    const rl = await detectRateLimitedPage(page, res);
    if (!rl.limited) {
      if (settleMs > 0 && status >= 200 && status < 400) {
        await page.waitForTimeout(settleMs);
      }
      return res;
    }
    if (retry === maxRetries) {
      return res;
    }
    const waitMs = Math.max(
      rl.retryAfterMs,
      RATE_LIMIT_MIN_WAIT_MS * (retry + 1),
    );
    console.log(
      `[ui-flows][rate-limit] ${label} gặp ${rl.signal} — chờ ${(waitMs / 1_000).toFixed(1)}s rồi thử lại (${retry + 1}/${maxRetries})`,
    );
    await page.waitForTimeout(waitMs);
  }
  return res;
}

export async function reloadWithRateLimitRetry(page) {
  return runWithRateLimitRetry(
    page,
    `RELOAD ${page.url()}`,
    () => page.reload({ waitUntil: "domcontentloaded", timeout: 60_000 }),
    { networkIdleTimeout: 10_000 },
  );
}

export async function gotoPage(page, url) {
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await runWithRateLimitRetry(
        page,
        `GET ${url}`,
        () =>
          page.goto(url, {
            waitUntil: "domcontentloaded",
            timeout: 60_000,
          }),
        { networkIdleTimeout: 15_000, settleMs: 250 },
      );
      const status = res?.status() ?? 0;
      if (
        (status === 503 || status === 502 || status === 500) &&
        attempt < 2
      ) {
        await page.waitForTimeout(attempt === 0 ? 5_000 : 12_000);
        continue;
      }
      if (status >= 400 || status === 0) {
        throw new Error(`GET ${url} -> HTTP ${status}`);
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (attempt < 2 && /Timeout/i.test(err?.message || "")) {
        await page.waitForTimeout(3_000);
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

/**
 * Special error class to mark a flow as KNOWN (unpassable on old baseline due to missing data / pre-existing issue).
 */
export class KnownIssueError extends Error {
  constructor(message) {
    super(message);
    this.name = "KnownIssueError";
  }
}

export async function runFlowList(flows, { only } = {}) {
  const results = [];
  for (const flow of flows) {
    if (only && !flow.name.includes(only)) continue;
    const t0 = Date.now();
    try {
      const note = await flow.fn();
      const ms = Date.now() - t0;
      results.push({ name: flow.name, status: "PASS", note: note || "", ms });
      console.log(
        `PASS ${flow.name}${note ? ` (${note})` : ""} [${(ms / 1000).toFixed(1)}s]`,
      );
    } catch (err) {
      const ms = Date.now() - t0;
      if (err instanceof KnownIssueError) {
        results.push({
          name: flow.name,
          status: "KNOWN",
          reason: err.message,
          ms,
        });
        console.log(
          `KNOWN ${flow.name} — ${err.message} [${(ms / 1000).toFixed(1)}s]`,
        );
      } else {
        const reason = (err?.message || String(err))
          .replace(/\s+/g, " ")
          .slice(0, 260);
        results.push({ name: flow.name, status: "FAIL", reason, ms });
        console.log(
          `FAIL ${flow.name} — ${reason} [${(ms / 1000).toFixed(1)}s]`,
        );
      }
    }
    // Gentle pacing between flows avoids tripping the shared gateway rate limiter.
    await new Promise((r) => setTimeout(r, 800));
  }
  return results;
}

export function assert(cond, message) {
  if (!cond) throw new Error(message);
}

/**
 * Wait for first visible locator among candidates (handles minor label variations between old & new UI).
 */
export async function waitAnyVisible(locators, timeout = 10_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    for (const loc of locators) {
      try {
        if (await loc.first().isVisible()) return loc.first();
      } catch {
        // ignore transient detachment
      }
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("Không thấy phần tử mong đợi hiển thị đúng hạn.");
}

/**
 * Replace `{placeholder}` tokens in a route string from `ids` (object or Map).
 * Returns null if any placeholder is missing or empty.
 */
export function substituteRoutePlaceholders(route, ids = {}) {
  let missing = false;
  const out = String(route).replace(/\{(\w+)\}/g, (_, key) => {
    const raw =
      ids instanceof Map
        ? ids.get(key)
        : ids && Object.prototype.hasOwnProperty.call(ids, key)
          ? ids[key]
          : undefined;
    const val = typeof raw === "string" ? raw.trim() : "";
    if (!val) {
      missing = true;
      return "";
    }
    return encodeURIComponent(val);
  });
  return missing ? null : out;
}
