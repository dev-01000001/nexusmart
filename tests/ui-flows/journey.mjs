// Full end-to-end NexusMart Shopify-model browser journey (22 steps: s01..s22).
// Covers: seller register + OTP -> shop onboarding -> admin approve -> F1 auto session sync +
// media upload + Shopify-style 2-variant product -> admin approve -> Site Studio + logo upload +
// publish -> buyer register + phone OTP + COD order -> seller confirm/ship -> HMAC shipping
// webhooks + confirm received + 5-star review -> VietQR order + HMAC payment webhook -> ship ->
// deliver -> 3-step return wizard (F6 check) -> seller immediate refund -> admin reconciliation ->
// seller bank account + OTP -> admin early escrow release -> seller withdraw -> admin payout approve ->
// Wave 2: seller customers CRM (s19) -> collections + Site Studio wiring (s20) ->
// site pages + navigation + SEO (s21) -> buyer storefront verification + sitemap (s22).
//
// Locator policy (lib.mjs): ONLY role + Vietnamese visible text (getByRole, getByLabel, getByText).
// Optional --video <dir> records per-step .webm + .srt subtitles compatible with render.sh.
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import {
  approveSiteReviewAsAdmin,
  assert,
  CREDS,
  gotoPage,
  MAILPIT_URL,
  reloadWithRateLimitRetry,
  rootOrigin,
  siteOrigin,
} from "./lib.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");

function loadRepoEnv() {
  const envPath = path.join(REPO_ROOT, ".env");
  if (!fs.existsSync(envPath)) return {};
  const out = {};
  for (const line of fs.readFileSync(envPath, "utf8").split("\n")) {
    if (!/^[A-Z0-9_]+=/.test(line)) continue;
    const eq = line.indexOf("=");
    out[line.slice(0, eq)] = line.slice(eq + 1).replace(/^"|"$/g, "");
  }
  return out;
}

const repoEnv = loadRepoEnv();
const GATEWAY_URL = (
  process.env.GATEWAY_URL || "http://127.0.0.1:48080"
).replace(/\/+$/, "");
const PAY_WEBHOOK_SECRET =
  process.env.PAYMENT_WEBHOOK_SECRET ||
  repoEnv.PAYMENT_WEBHOOK_SECRET ||
  "dev-only-payment-webhook-hmac-secret";
const SHIP_WEBHOOK_SECRET =
  process.env.SHIPPING_WEBHOOK_SECRET ||
  repoEnv.SHIPPING_WEBHOOK_SECRET ||
  "dev-only-shipping-webhook-hmac-secret";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function escapeRe(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function randomDigits(count) {
  const bytes = randomBytes(count);
  let out = "";
  for (let i = 0; i < count; i++) out += String(bytes[i] % 10);
  return out;
}

// ---------- Minimal valid PNG generator (>= 64x64, RGB 8-bit, zero external deps) ----------
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function makeSolidPng(width, height, rgb, accentRgb) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type: Truecolor RGB
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const rowStride = 1 + width * 3;
  const raw = Buffer.alloc(rowStride * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * rowStride;
    raw[rowStart] = 0; // filter type: None
    for (let x = 0; x < width; x++) {
      const px = rowStart + 1 + x * 3;
      const inAccent =
        x >= Math.floor(width / 4) &&
        x < Math.floor((3 * width) / 4) &&
        y >= Math.floor(height / 4) &&
        y < Math.floor((3 * height) / 4);
      const c = inAccent ? accentRgb : rgb;
      raw[px] = c[0];
      raw[px + 1] = c[1];
      raw[px + 2] = c[2];
    }
  }
  const idat = deflateSync(raw, { level: 6 });
  return Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------- Subtitle segment recorder (compatible with .runs/shopify-e2e/journey/render.sh) ----------
class Seg {
  constructor(stepId, stepTitle, enabled) {
    this.stepId = stepId;
    this.stepTitle = stepTitle;
    this.enabled = enabled;
    this.t0 = Date.now();
    this.caps = [];
  }

  cap(text) {
    if (!this.enabled) return;
    const t = (Date.now() - this.t0) / 1000;
    if (this.caps.length) this.caps.at(-1).end = t;
    this.caps.push({ start: t, end: null, text });
  }

  srt(total) {
    const fmt = (s) => {
      const ms = Math.max(0, Math.round(s * 1000));
      const h = String(Math.floor(ms / 3_600_000)).padStart(2, "0");
      const m = String(Math.floor((ms % 3_600_000) / 60_000)).padStart(2, "0");
      const sec = String(Math.floor((ms % 60_000) / 1_000)).padStart(2, "0");
      return `${h}:${m}:${sec},${String(ms % 1_000).padStart(3, "0")}`;
    };
    return this.caps
      .map(
        (c, i) =>
          `${i + 1}\n${fmt(c.start)} --> ${fmt(c.end ?? total)}\n${c.text}\n`,
      )
      .join("\n");
  }
}

// ---------- Gateway API, HMAC webhook & Mailpit helpers ----------
async function gwJson(method, apiPath, { token, body, retry429 = true } = {}) {
  const maxAttempts = retry429 ? 3 : 1;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const res = await fetch(`${GATEWAY_URL}${apiPath}`, {
      method,
      headers: {
        "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (retry429 && res.status === 429 && attempt < maxAttempts - 1) {
      await sleep(5_000 * (attempt + 1));
      continue;
    }
    const text = await res.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      // Non-JSON response
    }
    return {
      status: res.status,
      data,
      text: text.slice(0, 400),
      headers: Object.fromEntries(res.headers.entries()),
    };
  }
  throw new Error(`Gateway ${method} ${apiPath} bị 429 quá 3 lần`);
}

async function waitUserRateHeadroom(token, min = 80, seg = null) {
  const STEP_MS = 5_000;
  const MAX_WAIT_MS = 90_000;
  const startedAt = Date.now();
  const deadline = startedAt + MAX_WAIT_MS;
  let waited = false;

  while (true) {
    const res = await gwJson("GET", "/api/v1/seller/shop", {
      token,
      retry429: false,
    });
    const hdrs = res.headers || {};
    const limit = Number.parseInt(hdrs["x-ratelimit-limit"] ?? "", 10);
    const remaining = Number.parseInt(hdrs["x-ratelimit-remaining"] ?? "", 10);
    const retryAfter = Number.parseInt(hdrs["retry-after"] ?? "", 10);

    if (res.status >= 400 && res.status !== 429) {
      console.warn(
        `[journey][rate-headroom] Probe GET /api/v1/seller/shop trả HTTP ${res.status}, bỏ qua chờ hạn mức`,
      );
      return { status: res.status, limit, remaining };
    }

    const effectiveMin =
      Number.isFinite(limit) && limit > 0
        ? Math.min(min, Math.max(1, limit - 1))
        : min;

    if (
      res.status !== 429 &&
      (!Number.isFinite(remaining) || remaining >= effectiveMin)
    ) {
      if (waited) {
        const elapsedSec = Math.round((Date.now() - startedAt) / 1_000);
        console.log(
          `[journey][rate-headroom] Đủ hạn mức sau ${elapsedSec}s (HTTP ${res.status}, remaining=${Number.isFinite(remaining) ? remaining : "?"}/${Number.isFinite(limit) ? limit : "?"}, min=${effectiveMin})`,
        );
      }
      return { status: res.status, limit, remaining };
    }

    const leftMs = deadline - Date.now();
    if (leftMs <= 0) {
      console.warn(
        `[journey][rate-headroom] Hết thời gian chờ ${MAX_WAIT_MS / 1_000}s (HTTP ${res.status}, remaining=${Number.isFinite(remaining) ? remaining : "?"}/${Number.isFinite(limit) ? limit : "?"}, retry-after=${Number.isFinite(retryAfter) ? retryAfter : "?"}s)`,
      );
      return { status: res.status, limit, remaining };
    }

    if (!waited) {
      waited = true;
      if (seg && typeof seg.cap === "function") {
        seg.cap("[Hệ thống] Chờ hạn mức yêu cầu của người bán");
      }
    }

    const waitMs =
      res.status === 429 && Number.isFinite(retryAfter) && retryAfter > 0
        ? Math.min(Math.max(STEP_MS, retryAfter * 1_000), leftMs)
        : Math.min(STEP_MS, leftMs);

    console.log(
      `[journey][rate-headroom] HTTP ${res.status} remaining=${Number.isFinite(remaining) ? remaining : "?"}/${Number.isFinite(limit) ? limit : "?"} (< ${effectiveMin})${Number.isFinite(retryAfter) ? ` retry-after=${retryAfter}s` : ""} — chờ ${Math.ceil(waitMs / 1_000)}s`,
    );
    await sleep(waitMs);
  }
}

async function gwLogin(email, password) {
  const res = await gwJson("POST", "/api/v1/auth/login", {
    body: { email, password },
  });
  assert(
    res.status === 200 && res.data?.access_token,
    `Gateway login ${email} thất bại: HTTP ${res.status} ${res.text}`,
  );
  return res.data;
}

async function pollUntil(label, fn, timeoutMs = 25_000, intervalMs = 600) {
  const deadline = Date.now() + timeoutMs;
  let lastDetail = "";
  while (Date.now() < deadline) {
    const res = await fn();
    if (res?.ok) return res.value;
    lastDetail = res?.detail ?? "";
    await sleep(intervalMs);
  }
  throw new Error(
    `Quá thời gian chờ (${timeoutMs}ms): ${label}${lastDetail ? ` — ${lastDetail}` : ""}`,
  );
}

async function signedWebhook(url, secret, payload) {
  const body = JSON.stringify(payload);
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = createHmac("sha256", secret).update(`${ts}.${body}`, "utf8").digest("hex");
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-signature": sig,
      "x-timestamp": ts,
    },
    body,
  });
  return { status: res.status, text: (await res.text()).slice(0, 300) };
}

async function fetchMailpitOtp(
  email,
  { afterMs = 0, subjectPattern = null, timeoutMs = 30_000 } = {},
) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const searchRes = await fetch(
      `${MAILPIT_URL}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`,
    );
    if (searchRes.ok) {
      const data = await searchRes.json();
      for (const m of data.messages || []) {
        const createdMs = new Date(m.Created).getTime();
        if (Number.isFinite(createdMs) && createdMs < afterMs) continue;
        const msgRes = await fetch(
          `${MAILPIT_URL}/api/v1/message/${encodeURIComponent(m.ID)}`,
        );
        if (!msgRes.ok) continue;
        const full = await msgRes.json();
        const subject = String(full.Subject || "");
        if (subjectPattern && !subjectPattern.test(subject)) continue;
        const body = `${full.Text || ""} ${full.HTML || ""}`;
        const match = body.match(/\b(\d{6})\b/);
        if (match) return match[1];
      }
    }
    await sleep(700);
  }
  throw new Error(
    `Không thấy OTP trong Mailpit cho ${email}${subjectPattern ? ` (tiêu đề khớp ${subjectPattern})` : ""}`,
  );
}

// ---------- UI helpers (strictly role + Vietnamese text locators) ----------
async function radixSelect(page, trigger, optionName = null, idx = 0) {
  await trigger.waitFor({ state: "visible", timeout: 10_000 });
  await trigger.click();
  const options = page.getByRole("option");
  await options.first().waitFor({ state: "visible", timeout: 8_000 });
  if (optionName) {
    await page.getByRole("option", { name: optionName }).first().click();
  } else {
    await options.nth(idx).click();
  }
  await page.waitForTimeout(250);
}

async function assertMediaServed(page, url, label) {
  const res = await page.request.get(url);
  assert(
    res.status() === 200,
    `${label}: GET ${url} trả HTTP ${res.status()}, mong đợi 200`,
  );
  const ct = (res.headers()["content-type"] || "").toLowerCase();
  assert(
    ct.startsWith("image/"),
    `${label}: GET ${url} Content-Type="${ct}", mong đợi image/*`,
  );
}

// ---------- Journey builder ----------
export async function buildJourneyFlows({ browser, port, videoDir = "" }) {
  const origin = rootOrigin(port);
  const recordVideo = Boolean(videoDir);
  if (recordVideo) {
    fs.mkdirSync(path.join(videoDir, "raw"), { recursive: true });
  }

  // Fresh unique tag per run so consecutive executions never collide.
  const tag = `${Date.now().toString(36).slice(-4)}${randomBytes(2).toString("hex")}`;
  const st = {
    tag,
    seller: {
      name: "Trần Minh Khoa",
      bankHolder: "TRAN MINH KHOA",
      bankAccountNumber: `1903${randomDigits(10)}`,
      email: `khoa.${tag}@example.com`,
      phone: `09${randomDigits(8)}`,
      password: "KhoaShop2026!",
    },
    buyer: {
      name: "Lê Thu Hà",
      email: `ha.${tag}@example.com`,
      phone: `08${randomDigits(8)}`,
      password: "ThuHaMua2026!",
    },
    shopName: `Gốm Bát Tràng ${tag.toUpperCase()}`,
    sub: `gom-${tag}`,
    productName: `Bộ ấm chén men lam ${tag.toUpperCase()}`,
    shopId: "",
    productId: "",
    productImages: [],
    logoUrl: "",
    siteUrl: siteOrigin(`gom-${tag}`, port),
    codOrderId: "",
    codTrackingCode: "",
    codCarrierCode: "mock_express",
    qrOrderId: "",
    qrTrackingCode: "",
    qrCarrierCode: "mock_express",
    releasedAmountVnd: 0,
    withdrawAmountVnd: 0,
    payoutId: "",
    buyerId: "",
    collectionCoverUrl: "",
    aboutStoryText: `Xưởng gốm gia truyền ba đời tại Bát Tràng (${tag.toUpperCase()}), nung thủ công ở 1280 độ C.`,
    seoMetaTitle: `Gốm Bát Tràng ${tag.toUpperCase()} — Thủ Công Chính Hãng`,
    seoMetaDesc: `Bộ ấm chén và sản phẩm gốm thủ công Bát Tràng (${tag.toUpperCase()}), giao nhanh toàn quốc.`,
    seoOgImageUrl: "",
  };

  const tokens = {
    admin: "",
    seller: "",
    buyer: "",
  };

  // Generate 3 distinct 128x128 PNG fixtures (>= 64x64) in an isolated temp dir.
  const tmpMediaDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "nm-journey-media-"),
  );
  const prodImg1Path = path.join(tmpMediaDir, `men-lam-${tag}.png`);
  const prodImg2Path = path.join(tmpMediaDir, `men-ran-${tag}.png`);
  const logoImgPath = path.join(tmpMediaDir, `logo-${tag}.png`);
  fs.writeFileSync(
    prodImg1Path,
    makeSolidPng(128, 128, [30, 92, 69], [238, 244, 240]),
  );
  fs.writeFileSync(
    prodImg2Path,
    makeSolidPng(128, 128, [56, 86, 130], [244, 236, 224]),
  );
  fs.writeFileSync(
    logoImgPath,
    makeSolidPng(128, 128, [164, 74, 46], [250, 246, 238]),
  );

  // Independent browser contexts per actor so sessions stay realistic without cross-leaking.
  const ctxs = {};
  async function getActorContext(actor) {
    if (ctxs[actor]) return ctxs[actor];
    const opts = {
      viewport: recordVideo
        ? { width: 1280, height: 800 }
        : { width: 1440, height: 900 },
      locale: "vi-VN",
      reducedMotion: recordVideo ? "no-preference" : "reduce",
      ...(recordVideo
        ? {
            recordVideo: {
              dir: path.join(videoDir, "raw"),
              size: { width: 1280, height: 800 },
            },
          }
        : {}),
    };
    ctxs[actor] = await browser.newContext(opts);
    return ctxs[actor];
  }

  async function ensureAdminToken() {
    if (!tokens.admin) {
      const data = await gwLogin(CREDS.admin.email, CREDS.admin.password);
      tokens.admin = data.access_token;
    }
    return tokens.admin;
  }

  async function ensureSellerToken(forceRefresh = false) {
    if (!tokens.seller || forceRefresh) {
      const data = await gwLogin(st.seller.email, st.seller.password);
      tokens.seller = data.access_token;
    }
    return tokens.seller;
  }

  async function ensureBuyerToken() {
    if (!tokens.buyer) {
      const data = await gwLogin(st.buyer.email, st.buyer.password);
      tokens.buyer = data.access_token;
    }
    return tokens.buyer;
  }

  async function shipOrderViaUi(page, seg, orderId) {
    const sellerTok = await ensureSellerToken();
    await gotoPage(page, `${origin}/seller/orders/${orderId}`);

    const confirmBtn = page
      .getByRole("button", { name: /^Xác nhận đơn hàng$/i })
      .first();
    if (await confirmBtn.isVisible().catch(() => false)) {
      seg.cap("[Người bán] Xác nhận đơn hàng");
      await confirmBtn.click();
      await pollUntil(
        `Đơn ${orderId} chuyển sang CONFIRMED/PREPARING`,
        async () => {
          const r = await gwJson("GET", `/api/v1/seller/orders/${orderId}`, {
            token: sellerTok,
          });
          const status = (
            r.data?.order?.status ||
            r.data?.status ||
            ""
          ).toUpperCase();
          return {
            ok:
              status === "CONFIRMED" ||
              status === "PREPARING" ||
              status === "SHIPPING",
            value: r.data?.order ?? r.data,
            detail: `HTTP ${r.status} status=${status}`,
          };
        },
        20_000,
      );
      await reloadWithRateLimitRetry(page);
    }

    seg.cap("[Người bán] Tạo vận đơn bàn giao hãng vận chuyển");
    const shipBtn = page
      .getByRole("button", { name: /^(Tạo vận đơn|Thử tạo lại ngay)$/i })
      .first();
    await shipBtn.waitFor({ state: "visible", timeout: 12_000 });
    await shipBtn.click();

    const order = await pollUntil(
      `Đơn ${orderId} có tracking_code`,
      async () => {
        const r = await gwJson("GET", `/api/v1/seller/orders/${orderId}`, {
          token: sellerTok,
        });
        const o = r.data?.order ?? r.data;
        return {
          ok: Boolean(o?.tracking_code),
          value: o,
          detail: `HTTP ${r.status} status=${o?.status} tracking=${o?.tracking_code || ""}`,
        };
      },
      25_000,
      800,
    );

    await reloadWithRateLimitRetry(page);
    await page.getByText(order.tracking_code).first().waitFor({
      state: "visible",
      timeout: 12_000,
    });
    seg.cap(`[Người bán] Đã tạo vận đơn ${order.tracking_code}`);
    return {
      trackingCode: order.tracking_code,
      carrierCode: order.carrier_code || "mock_express",
    };
  }

  async function clickAndAwaitBff(page, button, urlPart, method = "POST") {
    for (let attempt = 0; attempt < 3; attempt++) {
      const [resp] = await Promise.all([
        page.waitForResponse(
          (r) => r.url().includes(urlPart) && r.request().method() === method,
          { timeout: 20_000 },
        ),
        button.click(),
      ]);
      if (resp.status() === 429 && attempt < 2) {
        const ra = Number(resp.headers()["retry-after"]);
        const waitMs =
          Number.isFinite(ra) && ra > 0
            ? Math.min(ra * 1_000 + 500, 25_000)
            : 8_000 * (attempt + 1);
        await sleep(waitMs);
        continue;
      }
      return resp;
    }
    throw new Error(`${method} ${urlPart} vẫn bị 429 sau 3 lần thử`);
  }

  async function saveAndPublishSiteStudio(page, noteText) {
    const draftBtn = page
      .getByRole("button", { name: /^Lưu nháp$/i })
      .first();
    if (
      (await draftBtn.isVisible().catch(() => false)) &&
      (await draftBtn.isEnabled().catch(() => false))
    ) {
      const draftResp = await clickAndAwaitBff(
        page,
        draftBtn,
        "/api/seller/site/draft",
        "PUT",
      );
      assert(
        draftResp.ok(),
        `PUT /api/seller/site/draft thất bại: HTTP ${draftResp.status()} ${(await draftResp.text().catch(() => "")).slice(0, 250)}`,
      );
    }

    await page.getByRole("button", { name: /^Xuất bản$/i }).first().click();
    const pubDlg = page.getByRole("dialog", { name: /Xuất bản/i });
    await pubDlg.waitFor({ state: "visible", timeout: 10_000 });
    const noteInput = pubDlg.getByRole("textbox", { name: /Ghi chú/i }).first();
    if (await noteInput.isVisible().catch(() => false)) {
      await noteInput.fill(noteText);
    }
    const confirmPubBtn = pubDlg.getByRole("button", {
      name: /^(Xuất bản|Lưu nháp & xuất bản)$/i,
    });
    const pubResp = await clickAndAwaitBff(
      page,
      confirmPubBtn,
      "/api/seller/site/publish",
      "POST",
    );
    assert(
      pubResp.ok(),
      `POST /api/seller/site/publish thất bại: HTTP ${pubResp.status()} ${(await pubResp.text().catch(() => "")).slice(0, 250)}`,
    );
    await pubDlg.waitFor({ state: "hidden", timeout: 25_000 });
  }

  async function deliverViaSignedWebhook(
    page,
    seg,
    orderId,
    trackingCode,
    carrierCode,
    noteSuffix,
  ) {
    const buyerTok = await ensureBuyerToken();
    if (recordVideo) {
      await gotoPage(page, `${st.siteUrl}/orders/${orderId}`);
    }

    for (const [rawStatus, desc, caption] of [
      [
        "delivering",
        "Đang giao kiện hàng",
        `[Hãng VC giả lập] Webhook “đang giao” (HMAC) — ${trackingCode}`,
      ],
      [
        "delivered",
        "Giao kiện hàng thành công",
        `[Hãng VC giả lập] Webhook “đã giao thành công”${noteSuffix ? `, ${noteSuffix}` : ""}`,
      ],
    ]) {
      seg.cap(caption);
      const res = await signedWebhook(
        `${GATEWAY_URL}/webhooks/shipping/${encodeURIComponent(carrierCode)}`,
        SHIP_WEBHOOK_SECRET,
        {
          event_id: `jr-${randomUUID()}`,
          tracking_code: trackingCode,
          order_id: orderId,
          raw_status: rawStatus,
          description: desc,
          occurred_at: new Date().toISOString(),
        },
      );
      assert(
        res.status >= 200 && res.status < 300,
        `Webhook shipping (${rawStatus}) trả HTTP ${res.status}: ${res.text}`,
      );
      await sleep(1_200);
    }

    await pollUntil(
      `Đơn ${orderId} chuyển DELIVERED qua API`,
      async () => {
        const r = await gwJson("GET", `/api/v1/orders/${orderId}`, {
          token: buyerTok,
        });
        const status = (r.data?.order?.status || "").toUpperCase();
        return {
          ok: status === "DELIVERED",
          value: r.data?.order,
          detail: `HTTP ${r.status} status=${status}`,
        };
      },
      25_000,
      1_000,
    );

    if (recordVideo) {
      await reloadWithRateLimitRetry(page);
    } else {
      await gotoPage(page, `${st.siteUrl}/orders/${orderId}`);
    }
    await page
      .getByText(/Đã giao/i)
      .first()
      .waitFor({ state: "visible", timeout: 12_000 });
    seg.cap("[Khách] Đơn hiển thị “Đã giao”");
  }

  async function selectCheckoutLocation(page) {
    const prov = page
      .getByRole("combobox", {
        name: /Chọn Tỉnh hoặc Thành phố|Tỉnh \/ Thành phố/i,
      })
      .first();
    await prov.waitFor({ state: "visible", timeout: 10_000 });
    const provTag = await prov.evaluate((e) => e.tagName);
    if (provTag === "SELECT") {
      await prov.selectOption({ index: 1 });
    } else {
      await prov.click();
      const searchInput = page.getByLabel(/Tìm tỉnh hoặc thành phố/i).first();
      if (await searchInput.isVisible({ timeout: 2_000 }).catch(() => false)) {
        await searchInput.fill("Hồ Chí Minh");
      } else {
        await page.keyboard.type("Hồ Chí Minh", { delay: 30 });
      }
      const hcm = page.getByRole("option", { name: /Hồ Chí Minh/i }).first();
      if (await hcm.isVisible({ timeout: 3_000 }).catch(() => false)) {
        await hcm.click();
      } else {
        await page.getByRole("option").first().click();
      }
    }
    await page.waitForTimeout(500);

    const ward = page
      .getByRole("combobox", { name: /Chọn Phường hoặc Xã|Phường \/ Xã/i })
      .first();
    await ward.waitFor({ state: "visible", timeout: 10_000 });
    const wardTag = await ward.evaluate((e) => e.tagName);
    if (wardTag === "SELECT") {
      await ward.selectOption({ index: 1 });
    } else {
      await ward.click();
      await page
        .getByRole("option")
        .first()
        .waitFor({ state: "visible", timeout: 8_000 });
      await page.getByRole("option").first().click();
    }
  }

  const STEP_DEFS = [
    {
      id: "s01",
      name: "journey:s01-seller-register-otp",
      actor: "seller",
      title: "Người bán đăng ký tài khoản + OTP email",
      async fn(page, seg) {
        seg.cap("[Người bán] Vào trang chủ nền tảng NexusMart");
        await gotoPage(page, `${origin}/`);
        seg.cap("[Người bán] Mở trang đăng ký tài khoản");
        await gotoPage(page, `${origin}/register`);

        const sellerRole = page
          .getByRole("radio", { name: /Người bán/i })
          .or(page.getByRole("button", { name: /^Người bán$/i }));
        if (
          await sellerRole
            .first()
            .isVisible()
            .catch(() => false)
        ) {
          await sellerRole.first().click();
        }

        seg.cap(`[Người bán] Điền họ tên, email ${st.seller.email}, mật khẩu`);
        await page.getByLabel(/Họ và tên/i).fill(st.seller.name);
        await page.getByLabel(/^Email$/i).fill(st.seller.email);
        const phoneField = page.getByLabel(/Số điện thoại/i);
        if (
          await phoneField
            .first()
            .isVisible()
            .catch(() => false)
        ) {
          await phoneField.first().fill(st.seller.phone);
        }
        await page
          .getByLabel(/Mật khẩu \(|^Mật khẩu$/i)
          .first()
          .fill(st.seller.password);
        await page.getByLabel(/Nhập lại mật khẩu/i).fill(st.seller.password);

        const t0 = Date.now() - 5_000;
        await page
          .getByRole("button", { name: /Mở cửa hàng|Tạo tài khoản|Đăng ký/i })
          .last()
          .click();

        const otpInput = page.getByLabel(/Mã xác thực 6 chữ số/i);
        await otpInput.waitFor({ state: "visible", timeout: 20_000 });

        seg.cap("[Hộp thư] Lấy mã OTP 6 chữ số từ Mailpit");
        const otp = await fetchMailpitOtp(st.seller.email, { afterMs: t0 });
        await otpInput.click();
        await page.keyboard.type(otp, { delay: 60 });
        seg.cap("[Người bán] Nhập OTP xác thực email");

        const verifyBtn = page
          .getByRole("button", { name: /Xác (thực|nhận)/i })
          .first();
        if (
          (await verifyBtn.isVisible().catch(() => false)) &&
          (await verifyBtn.isEnabled().catch(() => false))
        ) {
          await verifyBtn.click();
        }
        await page.waitForURL(/\/seller|\/login/, { timeout: 30_000 });
        if (/\/login/.test(page.url())) {
          seg.cap("[Người bán] Đăng nhập lần đầu");
          await page.getByLabel(/^Email$/i).fill(st.seller.email);
          await page
            .getByLabel(/Mật khẩu/i)
            .first()
            .fill(st.seller.password);
          await page
            .getByRole("button", { name: /Đăng nhập/i })
            .last()
            .click();
          await page.waitForURL(/\/seller/, { timeout: 30_000 });
        }

        const loginData = await gwLogin(st.seller.email, st.seller.password);
        tokens.seller = loginData.access_token;
        assert(
          loginData.user?.email?.toLowerCase() ===
            st.seller.email.toLowerCase(),
          `API auth/login trả email không khớp: ${loginData.user?.email}`,
        );
        seg.cap("[Người bán] Đã vào Kênh người bán");
        return `email=${st.seller.email}`;
      },
    },
    {
      id: "s02",
      name: "journey:s02-seller-shop-onboarding",
      actor: "seller",
      title: "Người bán khai hồ sơ mở gian hàng",
      async fn(page, seg) {
        await gotoPage(page, `${origin}/seller`);
        seg.cap("[Người bán] Khai hồ sơ gian hàng và kho lấy hàng");

        await page.getByLabel("Tên cửa hàng").fill(st.shopName);
        await page.getByLabel("Số điện thoại liên hệ").fill(st.seller.phone);
        const slugInput = page.getByLabel(/Đường dẫn cửa hàng/i);
        if (await slugInput.isVisible().catch(() => false)) {
          await slugInput.fill(st.sub);
        }
        await page
          .getByLabel("Giấy phép kinh doanh", { exact: true })
          .fill("0109876543 — Hộ kinh doanh gốm Bát Tràng");
        await page
          .getByLabel(/Mô tả cửa hàng/i)
          .fill(
            "Gốm sứ thủ công Bát Tràng: ấm chén, bình hoa, bát đĩa men lam.",
          );

        const whForm = page.getByRole("form", {
          name: "Thêm địa chỉ kho lấy hàng",
        });
        if (!(await whForm.isVisible().catch(() => false))) {
          const addWhBtn = page.getByRole("button", {
            name: /Thêm địa chỉ kho/i,
          });
          await addWhBtn.waitFor({ state: "visible", timeout: 10_000 });
          await addWhBtn.click();
          await whForm.waitFor({ state: "visible", timeout: 10_000 });
        }
        seg.cap("[Người bán] Thêm địa chỉ kho lấy hàng");
        await radixSelect(
          page,
          whForm.getByRole("combobox", { name: "Tỉnh/Thành phố" }),
          /Hà Nội/,
        );
        await radixSelect(
          page,
          whForm.getByRole("combobox", { name: "Phường/Xã" }),
          null,
          0,
        );
        await whForm
          .getByRole("textbox", { name: "Số nhà, tên đường" })
          .fill("Xóm 3, làng gốm Bát Tràng");
        await whForm.getByRole("button", { name: "Lưu địa chỉ kho" }).click();

        const submitBtn = page.getByRole("button", {
          name: "Gửi đăng ký mở cửa hàng",
        });
        await pollUntil(
          "Nút gửi hồ sơ gian hàng sẵn sàng sau khi lưu địa chỉ kho",
          async () => ({
            ok: await submitBtn.isEnabled().catch(() => false),
          }),
          15_000,
          400,
        );

        seg.cap("[Người bán] Nhờ AI gợi ý mẫu website");
        await page.getByRole("button", { name: "Gợi ý bằng AI" }).click();
        const suggestDlg = page.getByRole("dialog");
        await suggestDlg
          .getByRole("button", { name: /^Xem trước/ })
          .first()
          .click({ timeout: 60_000 });
        seg.cap("[Người bán] Xem trước trang chủ → Dùng mẫu này");
        await suggestDlg
          .getByRole("button", { name: "Dùng mẫu này", exact: true })
          .click();
        await suggestDlg.waitFor({ state: "hidden", timeout: 10_000 });

        seg.cap("[Người bán] Gửi hồ sơ gian hàng chờ duyệt");
        await submitBtn.click();
        const createdDlg = page.getByRole("dialog", { name: /website cho/ });
        await createdDlg
          .getByRole("button", { name: "Đóng" })
          .click({ timeout: 20_000 });
        await createdDlg.waitFor({ state: "hidden", timeout: 10_000 });
        await page
          .getByText(/Chờ duyệt|Đang chờ/i)
          .first()
          .waitFor({ state: "visible", timeout: 20_000 });

        const sellerTok = await ensureSellerToken();
        const me = await gwJson("GET", "/api/v1/shops/me", {
          token: sellerTok,
        });
        assert(
          me.status === 200 && me.data?.shop?.status === "PENDING",
          `GET /api/v1/shops/me kỳ vọng PENDING, nhận HTTP ${me.status} status=${me.data?.shop?.status}`,
        );
        st.shopId = me.data.shop.id;
        assert(Boolean(st.shopId), "shop.id rỗng sau khi đăng ký gian hàng");
        seg.cap("[Người bán] Hồ sơ đang chờ quản trị duyệt");
        return `shopId=${st.shopId} status=PENDING`;
      },
    },
    {
      id: "s03",
      name: "journey:s03-admin-approve-shop",
      actor: "admin",
      title: "Admin duyệt gian hàng",
      async fn(page, seg) {
        seg.cap("[Admin] Đăng nhập cổng quản trị");
        await gotoPage(page, `${origin}/login`);
        await page.getByLabel(/^Email$/i).fill(CREDS.admin.email);
        await page
          .getByLabel(/Mật khẩu/i)
          .first()
          .fill(CREDS.admin.password);
        await page
          .getByRole("button", { name: /Đăng nhập/i })
          .last()
          .click();
        await page.waitForURL(/\/admin/, { timeout: 30_000 });

        seg.cap("[Admin] Mở hàng đợi duyệt gian hàng");
        await gotoPage(page, `${origin}/admin/shops`);
        const searchBox = page.getByRole("searchbox").first();
        await searchBox.waitFor({ state: "visible", timeout: 10_000 });
        await searchBox.fill(st.shopName);
        await page.waitForTimeout(800);

        await page.getByText(st.shopName).first().click();
        seg.cap(`[Admin] Xem hồ sơ “${st.shopName}” → Phê duyệt`);
        const dlg = page.getByRole("dialog", {
          name: new RegExp(escapeRe(st.shopName)),
        });
        await dlg.waitFor({ state: "visible", timeout: 10_000 });
        await dlg
          .getByRole("textbox", { name: /Ghi chú thẩm định/i })
          .fill("Hồ sơ đầy đủ, đồng ý mở gian hàng.");
        await dlg.getByRole("button", { name: "Phê duyệt" }).click();

        const ad = page.getByRole("alertdialog");
        await ad.waitFor({ state: "visible", timeout: 10_000 });
        await ad.getByRole("button", { name: "Xác nhận phê duyệt" }).click();
        await ad.waitFor({ state: "hidden", timeout: 15_000 });

        // Refresh gateway API token for seller so claims reflect role=seller + shop_id.
        const sellerTok = await ensureSellerToken(true);
        await ensureAdminToken();
        const me = await pollUntil(
          "Gian hàng chuyển ACTIVE qua API",
          async () => {
            const r = await gwJson("GET", "/api/v1/shops/me", {
              token: sellerTok,
            });
            return {
              ok: r.status === 200 && r.data?.shop?.status === "ACTIVE",
              value: r.data?.shop,
              detail: `HTTP ${r.status} status=${r.data?.shop?.status}`,
            };
          },
          15_000,
        );
        assert(me.id === st.shopId, `shop.id lệch: ${me.id} !== ${st.shopId}`);
        const draft = await gwJson("GET", "/api/v1/seller/site", {
          token: sellerTok,
        });
        assert(
          draft.data?.site?.status === "DRAFT" &&
            draft.data.site.config?.theme?.brand_name === st.shopName,
          `Mẫu chọn lúc đăng ký phải có sẵn thành bản nháp website, nhận HTTP ${draft.status} status=${draft.data?.site?.status}`,
        );
        seg.cap("[Admin] Gian hàng đã ACTIVE");
        return `shop=${st.shopId} ACTIVE`;
      },
    },
    {
      id: "s04",
      name: "journey:s04-seller-sync-upload-create-product",
      actor: "seller",
      title:
        "Người bán tự đồng bộ phiên (F1), tải ảnh và đăng sản phẩm 2 biến thể",
      async fn(page, seg) {
        seg.cap(
          "[Người bán] Mở /seller — kiểm tra tự đồng bộ phiên (không đăng nhập lại)",
        );
        await page.goto(`${origin}/seller`, {
          waitUntil: "domcontentloaded",
          timeout: 30_000,
        });

        // Strict F1 gate: within <= 20s, SellerSessionSync must refresh session and render full seller nav.
        const mainNav = page.getByRole("navigation", {
          name: "Điều hướng chính",
        });
        const productsNavLink = mainNav.getByRole("link", {
          name: /^Sản phẩm$/i,
        });
        const syncErrBtn = page.getByRole("button", {
          name: /Đồng bộ lại phiên/i,
        });
        const syncDeadline = Date.now() + 20_000;
        let synced = false;
        while (Date.now() < syncDeadline) {
          if (await syncErrBtn.isVisible().catch(() => false)) {
            throw new Error(
              "F1: SellerSessionSync hiển thị lỗi thay vì tự đồng bộ phiên người bán",
            );
          }
          if (await productsNavLink.isVisible().catch(() => false)) {
            const stillOnboarding = await mainNav
              .getByText("Đăng ký cửa hàng")
              .first()
              .isVisible()
              .catch(() => false);
            if (!stillOnboarding) {
              synced = true;
              break;
            }
          }
          await sleep(300);
        }
        assert(
          synced,
          "F1: Sau khi admin duyệt, mở /seller không tự đồng bộ phiên và hiện menu người bán trong ≤ 20s",
        );

        seg.cap(
          "[Người bán] Mở form thêm sản phẩm mới (trống, không còn SKU áo mẫu)",
        );
        await gotoPage(page, `${origin}/seller/products/new`);
        await page
          .getByRole("heading", { level: 1, name: /Thêm sản phẩm mới/i })
          .waitFor({ state: "visible", timeout: 15_000 });

        const nameInput = page.getByRole("textbox", { name: "Tên sản phẩm" });
        const descInput = page.getByRole("textbox", { name: "Mô tả sản phẩm" });
        assert(
          (await nameInput.inputValue()) === "",
          "F2: Tên sản phẩm mới không bắt đầu trống",
        );
        const skuRowLocator = page
          .getByRole("row")
          .filter({ has: page.getByRole("textbox", { name: /^Mã SKU / }) });
        const initialRowCount = await skuRowLocator.count();
        assert(
          initialRowCount === 1,
          `F2: Form sản phẩm mới phải bắt đầu với 1 dòng biến thể mặc định, nhưng thấy ${initialRowCount} dòng`,
        );

        await nameInput.fill(st.productName);
        await descInput.fill(
          "Bộ ấm chén men lam vẽ tay, gồm 1 ấm 6 chén, nung 1.250°C tại Bát Tràng.",
        );

        seg.cap("[Người bán] Tải 2 ảnh sản phẩm lên bằng MediaUploader");
        const imgCard = page.locator('[aria-labelledby="prod-images-heading"]');
        await imgCard.scrollIntoViewIfNeeded();
        await imgCard
          .locator('input[type="file"]')
          .first()
          .setInputFiles([prodImg1Path, prodImg2Path]);
        await page
          .getByText(/Đã có 2\/9 ảnh/)
          .waitFor({ state: "visible", timeout: 25_000 });
        assert(
          !(await page
            .getByRole("button", { name: "Đóng thông báo lỗi tải ảnh" })
            .isVisible()
            .catch(() => false)),
          "MediaUploader báo lỗi khi tải 2 ảnh sản phẩm",
        );

        seg.cap(
          "[Người bán] Tạo tùy chọn “Màu men” với 2 giá trị: Men lam, Men rạn",
        );
        await page.getByRole("button", { name: "Thêm tùy chọn" }).click();
        await page.getByLabel("Tên tùy chọn 1").fill("Màu men");
        await page
          .getByRole("textbox", { name: "Giá trị cho tùy chọn Màu men" })
          .fill("Men lam, Men rạn");
        await page.getByRole("button", { name: "Thêm giá trị" }).click();

        await pollUntil(
          "Sinh đủ 2 dòng biến thể Men lam / Men rạn",
          async () => ({
            ok: (await skuRowLocator.count()) === 2,
            detail: `count=${await skuRowLocator.count()}`,
          }),
          10_000,
          250,
        );

        const rowLam = skuRowLocator.filter({ hasText: "Men lam" }).first();
        const rowRan = skuRowLocator.filter({ hasText: "Men rạn" }).first();
        await rowLam.waitFor({ state: "visible", timeout: 5_000 });
        await rowRan.waitFor({ state: "visible", timeout: 5_000 });

        await rowLam
          .getByRole("spinbutton", { name: /^Đơn giá / })
          .fill("450000");
        await rowLam.getByRole("spinbutton", { name: /^Tồn kho / }).fill("30");
        await rowLam
          .getByRole("spinbutton", { name: /^Khối lượng / })
          .fill("1200");

        await rowRan
          .getByRole("spinbutton", { name: /^Đơn giá / })
          .fill("490000");
        await rowRan.getByRole("spinbutton", { name: /^Tồn kho / }).fill("20");
        await rowRan
          .getByRole("spinbutton", { name: /^Khối lượng / })
          .fill("1250");

        const catCombo = page.getByRole("combobox", {
          name: "Danh mục",
          exact: true,
        });
        await catCombo.scrollIntoViewIfNeeded();
        await catCombo.click();
        const prefCat = page.getByRole("option", {
          name: /Gốm sứ & Đồ bếp|Gốm sứ|Nhà cửa|Gia dụng/i,
        });
        const realFallbackCat = page.getByRole("option", {
          name: /^Áo thun/i,
        });
        if (
          await prefCat
            .first()
            .isVisible({ timeout: 2_000 })
            .catch(() => false)
        ) {
          await prefCat.first().click();
        } else if (
          await realFallbackCat
            .first()
            .isVisible({ timeout: 2_000 })
            .catch(() => false)
        ) {
          await realFallbackCat.first().click();
        } else {
          throw new Error(
            "Không tìm thấy danh mục hợp lệ (Gốm sứ / Gia dụng / Áo thun) trong combobox Danh mục",
          );
        }

        seg.cap("[Người bán] Đăng bán sản phẩm (chờ duyệt)");
        await page
          .getByRole("button", { name: "Đăng bán sản phẩm" })
          .first()
          .click();
        await page.waitForURL(/\/seller\/products\/(?!new)[0-9a-f-]+/i, {
          timeout: 25_000,
        });

        const sellerTok = await ensureSellerToken();
        const created = await pollUntil(
          "Sản phẩm vừa tạo xuất hiện trên API seller/products",
          async () => {
            const r = await gwJson(
              "GET",
              "/api/v1/seller/products?page_size=20",
              {
                token: sellerTok,
              },
            );
            const pr = (r.data?.items || []).find(
              (x) => x.name === st.productName,
            );
            return {
              ok: Boolean(pr),
              value: pr,
              detail: `HTTP ${r.status} items=${(r.data?.items || []).length}`,
            };
          },
          15_000,
        );

        assert(
          created.status === "PENDING",
          `Sản phẩm mới phải PENDING, nhận ${created.status}`,
        );
        assert(
          Array.isArray(created.skus) && created.skus.length === 2,
          `Kỳ vọng 2 SKU, nhận ${created.skus?.length}`,
        );
        const skuPrices = created.skus
          .map((s) => s.price_vnd)
          .sort((a, b) => a - b);
        assert(
          skuPrices[0] === 450000 && skuPrices[1] === 490000,
          `Giá 2 SKU không khớp [450000, 490000]: ${JSON.stringify(skuPrices)}`,
        );
        const mediaRe = new RegExp(
          `^/media/shops/${escapeRe(st.shopId)}/[0-9a-f]{64}\\.(png|jpg|jpeg|webp)$`,
        );
        assert(
          Array.isArray(created.images) &&
            created.images.length >= 2 &&
            mediaRe.test(created.images[0]),
          `images[0] không đúng mẫu /media/shops/<shop_id>/<sha256>.(png|jpg): ${JSON.stringify(created.images)}`,
        );
        st.productId = created.id;
        st.productImages = created.images;

        await assertMediaServed(
          page,
          `${origin}${created.images[0]}`,
          "s04 product image (root)",
        );
        seg.cap("[Người bán] Đã tạo sản phẩm 2 biến thể + 2 ảnh media hợp lệ");
        return `productId=${st.productId} images=${created.images.length} skus=2`;
      },
    },
    {
      id: "s05",
      name: "journey:s05-admin-approve-product",
      actor: "admin",
      title: "Admin kiểm duyệt sản phẩm",
      async fn(page, seg) {
        seg.cap("[Admin] Mở hàng đợi kiểm duyệt sản phẩm");
        await gotoPage(page, `${origin}/admin/moderation`);
        const searchBox = page.getByRole("searchbox", {
          name: /Tìm kiếm trong hàng đợi/i,
        });
        await searchBox.waitFor({ state: "visible", timeout: 10_000 });
        await searchBox.fill(st.productName);
        await page.waitForTimeout(900);

        const row = page
          .getByRole("row", { name: new RegExp(escapeRe(st.productName)) })
          .first();
        await row.waitFor({ state: "visible", timeout: 12_000 });
        await row.getByRole("button", { name: "Kiểm duyệt" }).click();

        const dlg = page.getByRole("dialog", { name: st.productName });
        await dlg.waitFor({ state: "visible", timeout: 10_000 });
        seg.cap(`[Admin] Duyệt đăng bán “${st.productName}”`);
        await dlg
          .getByRole("textbox", { name: /Lý do kiểm duyệt/i })
          .fill("Đạt tiêu chuẩn đăng bán.");
        await dlg.getByRole("button", { name: "Duyệt đăng bán" }).click();

        const ad = page.getByRole("alertdialog");
        if (await ad.isVisible({ timeout: 2_500 }).catch(() => false)) {
          await ad
            .getByRole("button", { name: /Xác nhận|Duyệt/i })
            .last()
            .click();
        }

        const sellerTok = await ensureSellerToken();
        await pollUntil(
          "Sản phẩm chuyển APPROVED qua API",
          async () => {
            const r = await gwJson(
              "GET",
              "/api/v1/seller/products?page_size=20",
              {
                token: sellerTok,
              },
            );
            const pr = (r.data?.items || []).find((x) => x.id === st.productId);
            return {
              ok: pr?.status === "APPROVED",
              value: pr,
              detail: `HTTP ${r.status} status=${pr?.status}`,
            };
          },
          20_000,
        );
        seg.cap("[Admin] Sản phẩm đã APPROVED");
        return `product=${st.productId} APPROVED`;
      },
    },
    {
      id: "s06",
      name: "journey:s06-seller-site-logo-publish",
      actor: "seller",
      title: "Người bán dựng site, tải logo và xuất bản",
      async fn(page, seg) {
        seg.cap("[Người bán] Mở Site Studio");
        await gotoPage(page, `${origin}/seller/site`);
        await page
          .getByRole("heading", { level: 1, name: /Thiết kế website/i })
          .waitFor({ state: "visible", timeout: 15_000 });

        // Set subdomain in tab "Tên miền"
        await page
          .getByRole("tab", { name: /^Tên miền/i })
          .first()
          .click();
        const subInput = page.getByLabel("Tên miền phụ");
        await subInput.waitFor({ state: "visible", timeout: 10_000 });
        await subInput.fill(st.sub);

        // Apply template "Xưởng thủ công"
        seg.cap("[Người bán] Chọn mẫu “Xưởng thủ công”");
        await page.getByRole("tab", { name: /^Mẫu/i }).first().click();
        const tplPanel = page.getByRole("tabpanel").first();
        const card = tplPanel
          .locator("div")
          .filter({
            has: page.getByRole("heading", {
              level: 2,
              name: "Xưởng thủ công",
            }),
          })
          .filter({
            has: page.getByRole("button", {
              name: /Dùng mẫu này|Áp dụng lại mẫu gốc/,
            }),
          })
          .last();
        await card.scrollIntoViewIfNeeded();
        await card
          .getByRole("button", { name: /Dùng mẫu này|Áp dụng lại mẫu gốc/ })
          .first()
          .click();
        const confirmTpl = page
          .getByRole("alertdialog")
          .getByRole("button", { name: "Áp dụng mẫu này", exact: true });
        if (
          await confirmTpl
            .first()
            .isVisible({ timeout: 4_000 })
            .catch(() => false)
        ) {
          await confirmTpl.first().click();
        }
        await page
          .getByText("Mẫu: Xưởng thủ công")
          .first()
          .waitFor({ state: "visible", timeout: 15_000 });

        // Upload logo in tab "Tùy chỉnh" -> "Phông chữ, thương hiệu & ảnh" -> "Ảnh logo"
        seg.cap("[Người bán] Tải Ảnh logo lên bằng SingleMediaUploadButton");
        await page
          .getByRole("tab", { name: /^Tùy chỉnh/i })
          .first()
          .click();
        const logoUrlInput = page.getByLabel("Ảnh logo");
        if (
          !(await logoUrlInput.isVisible({ timeout: 3_000 }).catch(() => false))
        ) {
          await page
            .getByRole("button", { name: /Phông chữ, thương hiệu & ảnh/i })
            .first()
            .click();
          await logoUrlInput.waitFor({ state: "visible", timeout: 8_000 });
        }
        await logoUrlInput.scrollIntoViewIfNeeded();
        const logoField = logoUrlInput.locator(
          "xpath=ancestor::*[.//input[@type='file']][1]",
        );
        await logoField
          .locator('input[type="file"]')
          .first()
          .setInputFiles(logoImgPath);

        const mediaRe = new RegExp(
          `^/media/shops/${escapeRe(st.shopId)}/[0-9a-f]{64}\\.(png|jpg|jpeg|webp)$`,
        );
        st.logoUrl = await pollUntil(
          "Ảnh logo cập nhật sang /media/shops/<shop_id>/<sha256>",
          async () => {
            const val = (await logoUrlInput.inputValue()).trim();
            return {
              ok: mediaRe.test(val),
              value: val,
              detail: `logo_url="${val}"`,
            };
          },
          20_000,
          400,
        );

        const draftBtn = page
          .getByRole("button", { name: /^Lưu nháp$/i })
          .first();
        if (
          (await draftBtn.isVisible().catch(() => false)) &&
          (await draftBtn.isEnabled().catch(() => false))
        ) {
          await draftBtn.click();
          await page.waitForTimeout(800);
        }

        seg.cap("[Người bán] Xuất bản site gian hàng");
        await page
          .getByRole("button", { name: /^Xuất bản$/i })
          .first()
          .click();
        const pubDlg = page.getByRole("dialog", { name: /Xuất bản/i });
        await pubDlg.waitFor({ state: "visible", timeout: 10_000 });
        const noteInput = pubDlg.getByLabel(/Ghi chú/i);
        if (await noteInput.isVisible().catch(() => false)) {
          await noteInput.fill("Bản đầu tiên");
        }
        await pubDlg
          .getByRole("button", {
            name: /^(Xuất bản|Lưu nháp & xuất bản)$/i,
          })
          .click();
        await pubDlg.waitFor({ state: "hidden", timeout: 25_000 });

        const sellerTok = await ensureSellerToken();
        seg.cap("[Admin] Duyệt lần xuất bản đầu tiên");
        const pending = (
          await gwJson("GET", "/api/v1/seller/site", { token: sellerTok })
        ).data?.latest_review;
        assert(
          pending?.status === "PENDING",
          `Lần xuất bản đầu phải chờ duyệt, nhận ${pending?.status}`,
        );
        await approveSiteReviewAsAdmin(browser, origin, pending.id);
        const siteData = await pollUntil(
          "Site chuyển PUBLISHED với logo_url /media/shops/...",
          async () => {
            const r = await gwJson("GET", "/api/v1/seller/site", {
              token: sellerTok,
            });
            const site = r.data?.site;
            const pubLogo =
              site?.published_config?.theme?.logo_url ||
              site?.config?.theme?.logo_url ||
              "";
            return {
              ok:
                r.status === 200 &&
                (site?.status || "").toUpperCase() === "PUBLISHED" &&
                pubLogo === st.logoUrl,
              value: site,
              detail: `HTTP ${r.status} status=${site?.status} sub=${site?.subdomain} logo=${pubLogo}`,
            };
          },
          20_000,
        );
        if (siteData.subdomain) {
          st.sub = siteData.subdomain;
          st.siteUrl = siteOrigin(siteData.subdomain, port);
        }

        // Verify both product image and logo are served from <site host>/media/... as 200 image/*
        await assertMediaServed(
          page,
          `${st.siteUrl}${st.productImages[0]}`,
          "s04/s06 product image on site host",
        );
        await assertMediaServed(
          page,
          `${st.siteUrl}${st.logoUrl}`,
          "s06 site logo on site host",
        );

        // Open published storefront and verify <img src="/media/shops/..."> renders
        await gotoPage(page, `${st.siteUrl}/`);
        const logoImg = page.getByRole("img", { name: /^Logo /i }).first();
        await logoImg.waitFor({ state: "visible", timeout: 15_000 });
        const renderedSrc = await logoImg.getAttribute("src");
        assert(
          renderedSrc === st.logoUrl && renderedSrc.startsWith("/media/shops/"),
          `Trang site không hiển thị logo vừa tải: src="${renderedSrc}", kỳ vọng "${st.logoUrl}"`,
        );
        const natWidth = await logoImg.evaluate((el) => el.naturalWidth);
        assert(
          natWidth >= 64,
          `Ảnh logo trên site chưa tải xong (naturalWidth=${natWidth})`,
        );

        seg.cap(`[Người bán] Site đã xuất bản tại ${st.siteUrl}`);
        return `site=${st.siteUrl} logo=${st.logoUrl}`;
      },
    },
    {
      id: "s07",
      name: "journey:s07-buyer-register-cod-order",
      actor: "buyer",
      title: "Khách vào site, đăng ký, xác minh SĐT và mua COD",
      async fn(page, seg) {
        seg.cap(`[Khách] Vào site gian hàng ${st.siteUrl}`);
        await gotoPage(page, `${st.siteUrl}/`);

        seg.cap("[Khách] Đăng ký tài khoản trên site");
        await gotoPage(page, `${st.siteUrl}/register`);
        await page.getByLabel(/Họ và tên/i).fill(st.buyer.name);
        await page.getByLabel(/^Email$/i).fill(st.buyer.email);
        const phoneInput = page.getByLabel(/Số điện thoại/i);
        if (
          await phoneInput
            .first()
            .isVisible()
            .catch(() => false)
        ) {
          await phoneInput.first().fill(st.buyer.phone);
        }
        await page
          .getByLabel(/Mật khẩu \(|^Mật khẩu$/i)
          .first()
          .fill(st.buyer.password);
        await page.getByLabel(/Nhập lại mật khẩu/i).fill(st.buyer.password);

        const t0 = Date.now() - 5_000;
        await page
          .getByRole("button", { name: /Tạo tài khoản|Đăng ký/i })
          .last()
          .click();
        const otpInput = page.getByLabel(/Mã xác thực 6 chữ số/i);
        await otpInput.waitFor({ state: "visible", timeout: 20_000 });

        const otp = await fetchMailpitOtp(st.buyer.email, { afterMs: t0 });
        seg.cap("[Khách] Nhập OTP xác thực email");
        await otpInput.click();
        await page.keyboard.type(otp, { delay: 60 });
        const verifyBtn = page
          .getByRole("button", { name: /Xác (thực|nhận)/i })
          .first();
        if (
          (await verifyBtn.isVisible().catch(() => false)) &&
          (await verifyBtn.isEnabled().catch(() => false))
        ) {
          await verifyBtn.click();
        }
        await page.waitForURL((u) => !/\/register/.test(u.pathname), {
          timeout: 30_000,
        });
        if (/\/login/.test(page.url())) {
          await page.getByLabel(/^Email$/i).fill(st.buyer.email);
          await page
            .getByLabel(/Mật khẩu/i)
            .first()
            .fill(st.buyer.password);
          await page
            .getByRole("button", { name: /Đăng nhập/i })
            .last()
            .click();
          await page.waitForURL((u) => !/\/login/.test(u.pathname), {
            timeout: 30_000,
          });
        }
        await ensureBuyerToken();

        seg.cap(`[Khách] Chọn sản phẩm “${st.productName}” biến thể Men lam`);
        await gotoPage(page, `${st.siteUrl}/products`);
        await page.getByRole("main").getByText(st.productName).first().click();
        await page
          .getByRole("heading", { level: 1 })
          .first()
          .waitFor({ state: "visible" });
        await page
          .getByText(/Màu men:/i)
          .first()
          .waitFor({ state: "visible", timeout: 8_000 });
        const menLamBtn = page
          .getByRole("radio", { name: "Men lam" })
          .or(page.getByRole("button", { name: "Men lam" }));
        await menLamBtn.first().click();

        const [addCartRes] = await Promise.all([
          page.waitForResponse(
            (r) =>
              r.url().includes("/api/cart") && r.request().method() === "POST",
            { timeout: 15_000 },
          ),
          page
            .getByRole("button", { name: /^Thêm vào giỏ$/i })
            .first()
            .click(),
        ]);
        assert(
          addCartRes.ok(),
          `Thêm vào giỏ thất bại: HTTP ${addCartRes.status()}`,
        );

        await gotoPage(page, `${st.siteUrl}/cart`);
        await gotoPage(page, `${st.siteUrl}/checkout`);
        await page
          .getByRole("heading", { level: 1, name: /Thanh toán/i })
          .waitFor({ state: "visible", timeout: 15_000 });

        const addNewBtn = page.getByRole("button", {
          name: /Thêm địa chỉ mới/i,
        });
        const recipientInput = page.getByLabel(/Họ tên|Người nhận/i);
        if (
          (await addNewBtn.isVisible().catch(() => false)) ||
          (await recipientInput
            .first()
            .isVisible()
            .catch(() => false))
        ) {
          seg.cap("[Khách] Thêm địa chỉ giao hàng");
          if (await addNewBtn.isVisible().catch(() => false))
            await addNewBtn.click();
          await recipientInput.first().fill(st.buyer.name);
          await page
            .getByLabel(/Số điện thoại/i)
            .first()
            .fill(st.buyer.phone);
          await selectCheckoutLocation(page);
          await page
            .getByLabel(/Địa chỉ chi tiết|Số nhà|Đường/i)
            .first()
            .fill("25 Lê Lợi");
          await page
            .getByRole("button", {
              name: /Lưu và giao tới địa chỉ này|Lưu địa chỉ|Sử dụng địa chỉ/i,
            })
            .first()
            .click();
          await page.waitForTimeout(1_000);
        }

        const editPayBtn = page.getByRole("button", {
          name: /Sửa phương thức thanh toán/i,
        });
        if (await editPayBtn.isVisible().catch(() => false))
          await editPayBtn.click();
        seg.cap("[Khách] Chọn thanh toán khi nhận hàng (COD)");
        await page
          .getByRole("radio", { name: /Thanh toán khi nhận hàng|COD/i })
          .first()
          .check();
        await page.waitForTimeout(500);

        const verifyPhoneLink = page.getByRole("link", {
          name: /Xác minh số điện thoại/i,
        });
        if (await verifyPhoneLink.isVisible().catch(() => false)) {
          seg.cap("[Khách] Xác minh SĐT bằng OTP để bật COD");
          await verifyPhoneLink.click();
          await page
            .waitForLoadState("networkidle", { timeout: 10_000 })
            .catch(() => {});
          const reg = page.getByRole("region", {
            name: "Xác minh số điện thoại",
          });
          await reg.waitFor({ state: "visible", timeout: 10_000 });
          await reg
            .getByRole("textbox", { name: "Số điện thoại cần xác minh" })
            .fill(st.buyer.phone);
          const sendBtn = reg.getByRole("button", { name: /^Gửi/i });
          await pollUntil(
            "Nút gửi OTP SĐT sẵn sàng",
            async () => ({ ok: await sendBtn.isEnabled().catch(() => false) }),
            70_000,
            1_000,
          );
          const phoneOtpT0 = Date.now() - 5_000;
          await sendBtn.click();
          const phoneOtp = await fetchMailpitOtp(st.buyer.email, {
            afterMs: phoneOtpT0,
          });
          const phoneOtpInput = page.getByRole("textbox", {
            name: /^Mã OTP 6 chữ số/i,
          });
          await phoneOtpInput.waitFor({ state: "visible", timeout: 10_000 });
          await phoneOtpInput.fill(phoneOtp);
          await page.getByRole("button", { name: "Xác minh số điện thoại" }).click();
          await page
            .getByText(/Đã xác minh/i)
            .first()
            .waitFor({ state: "visible", timeout: 15_000 });

          await gotoPage(page, `${st.siteUrl}/checkout`);
          await page
            .getByRole("heading", { level: 1, name: /Thanh toán/i })
            .waitFor({ state: "visible", timeout: 15_000 });
          if (await editPayBtn.isVisible().catch(() => false))
            await editPayBtn.click();
          await page
            .getByRole("radio", { name: /Thanh toán khi nhận hàng|COD/i })
            .first()
            .check();
          await page.waitForTimeout(500);
        }

        seg.cap("[Khách] Đặt hàng COD");
        await page
          .getByRole("button", { name: /^Đặt hàng/i })
          .first()
          .click();
        await page.waitForURL(/\/orders\/([0-9a-f-]+)/i, { timeout: 30_000 });
        const m = page.url().match(/\/orders\/([^/?#]+)/);
        assert(
          Boolean(m?.[1]),
          `Không tách được mã đơn COD từ URL: ${page.url()}`,
        );
        st.codOrderId = m[1];

        const buyerTok = await ensureBuyerToken();
        const od = await gwJson("GET", `/api/v1/orders/${st.codOrderId}`, {
          token: buyerTok,
        });
        assert(
          od.status === 200 && od.data?.order?.id === st.codOrderId,
          `GET /api/v1/orders/${st.codOrderId} thất bại: HTTP ${od.status} ${od.text}`,
        );
        assert(
          (od.data.order.payment_method || "").toUpperCase() === "COD",
          `Đơn không phải COD: ${od.data.order.payment_method}`,
        );
        seg.cap(`[Khách] Đã đặt đơn COD ${st.codOrderId}`);
        return `codOrderId=${st.codOrderId} status=${od.data.order.status}`;
      },
    },
    {
      id: "s08",
      name: "journey:s08-seller-ship-cod",
      actor: "seller",
      title: "Người bán xác nhận và tạo vận đơn đơn COD",
      async fn(page, seg) {
        const res = await shipOrderViaUi(page, seg, st.codOrderId);
        st.codTrackingCode = res.trackingCode;
        st.codCarrierCode = res.carrierCode;
        return `tracking=${st.codTrackingCode}`;
      },
    },
    {
      id: "s09",
      name: "journey:s09-cod-deliver-complete-review",
      actor: "buyer",
      title: "Webhook vận chuyển giao COD, khách nhận hàng và đánh giá 5 sao",
      async fn(page, seg) {
        await deliverViaSignedWebhook(
          page,
          seg,
          st.codOrderId,
          st.codTrackingCode,
          st.codCarrierCode,
          "thu COD",
        );

        const buyerTok = await ensureBuyerToken();
        const recvBtn = page.getByRole("button", { name: "Đã nhận được hàng" });
        await recvBtn.waitFor({ state: "visible", timeout: 12_000 });
        seg.cap("[Khách] Xác nhận “Đã nhận được hàng” → COMPLETED");
        await recvBtn.click();
        const confirmAd = page
          .getByRole("alertdialog")
          .getByRole("button", { name: /Xác nhận|Đã nhận/i });
        if (
          await confirmAd
            .first()
            .isVisible({ timeout: 2_500 })
            .catch(() => false)
        ) {
          await confirmAd.last().click();
        }

        await pollUntil(
          `Đơn COD ${st.codOrderId} chuyển COMPLETED qua API`,
          async () => {
            const r = await gwJson("GET", `/api/v1/orders/${st.codOrderId}`, {
              token: buyerTok,
            });
            const status = (r.data?.order?.status || "").toUpperCase();
            return {
              ok: status === "COMPLETED",
              value: r.data?.order,
              detail: `HTTP ${r.status} status=${status}`,
            };
          },
          20_000,
        );

        await reloadWithRateLimitRetry(page);

        seg.cap("[Khách] Viết đánh giá 5 sao");
        const stars = page.getByRole("radiogroup", { name: "Chọn số sao" });
        await stars.waitFor({ state: "visible", timeout: 12_000 });
        await stars.scrollIntoViewIfNeeded();
        await stars.getByRole("radio", { name: "5★" }).check();
        await page
          .getByRole("textbox", { name: "Nhận xét của bạn" })
          .fill("Men lam rất đẹp, đóng gói cẩn thận, giao nhanh.");
        await page.getByRole("button", { name: "Gửi đánh giá" }).click();

        const reviews = await pollUntil(
          `Đánh giá 5 sao được ghi nhận qua GET /api/v1/orders/${st.codOrderId}/reviews`,
          async () => {
            const r = await gwJson(
              "GET",
              `/api/v1/orders/${st.codOrderId}/reviews`,
              {
                token: buyerTok,
              },
            );
            const list = r.data?.reviews || [];
            return {
              ok:
                r.status === 200 && list.some((rv) => Number(rv.rating) === 5),
              value: list,
              detail: `HTTP ${r.status} count=${list.length}`,
            };
          },
          15_000,
        );

        // Wait for payment service to credit seller pending balance after order.completed.
        const sellerTok = await ensureSellerToken();
        const bal = await pollUntil(
          "Số dư pending_vnd của người bán > 0 sau khi đơn COD COMPLETED",
          async () => {
            const r = await gwJson("GET", "/api/v1/seller/balance", {
              token: sellerTok,
            });
            return {
              ok: r.status === 200 && Number(r.data?.pending_vnd) > 0,
              value: r.data,
              detail: `HTTP ${r.status} pending=${r.data?.pending_vnd}`,
            };
          },
          25_000,
          700,
        );
        seg.cap("[Khách] Hoàn tất đơn COD và đánh giá 5 sao");
        return `reviews=${reviews.length} sellerPending=${bal.pending_vnd}`;
      },
    },
    {
      id: "s10",
      name: "journey:s10-buyer-vietqr-order-webhook",
      actor: "buyer",
      title: "Khách mua lần 2 bằng VietQR + webhook ngân hàng",
      async fn(page, seg) {
        seg.cap("[Khách] Mua biến thể Men rạn và thanh toán bằng VietQR");
        await gotoPage(page, `${st.siteUrl}/products`);
        await page.getByRole("main").getByText(st.productName).first().click();
        await page
          .getByRole("heading", { level: 1 })
          .first()
          .waitFor({ state: "visible" });
        const menRanBtn = page
          .getByRole("radio", { name: "Men rạn" })
          .or(page.getByRole("button", { name: "Men rạn" }));
        await menRanBtn.first().click();

        const [addCartRes] = await Promise.all([
          page.waitForResponse(
            (r) =>
              r.url().includes("/api/cart") && r.request().method() === "POST",
            { timeout: 15_000 },
          ),
          page
            .getByRole("button", { name: /^Thêm vào giỏ$/i })
            .first()
            .click(),
        ]);
        assert(
          addCartRes.ok(),
          `Thêm Men rạn vào giỏ thất bại: HTTP ${addCartRes.status()}`,
        );

        await gotoPage(page, `${st.siteUrl}/checkout`);
        await page
          .getByRole("heading", { level: 1, name: /Thanh toán/i })
          .waitFor({ state: "visible", timeout: 15_000 });
        const editPayBtn = page.getByRole("button", {
          name: /Sửa phương thức thanh toán/i,
        });
        if (await editPayBtn.isVisible().catch(() => false))
          await editPayBtn.click();
        await page
          .getByRole("radio", { name: /VietQR|Chuyển khoản/i })
          .first()
          .check();
        await page.waitForTimeout(400);

        seg.cap("[Khách] Đặt hàng VietQR → trang chờ mã QR");
        await page
          .getByRole("button", { name: /^Đặt hàng/i })
          .first()
          .click();
        await page.waitForURL(/\/checkout\/pending\/([^/?#]+)/, {
          timeout: 30_000,
        });
        const payIdMatch = page.url().match(/\/checkout\/pending\/([^/?#]+)/);
        const orderQuery = new URL(page.url()).searchParams.get("order");
        assert(
          Boolean(payIdMatch?.[1]),
          `Không lấy được payment ID từ URL ${page.url()}`,
        );
        const payId = payIdMatch[1];

        const payInfo = await page.evaluate(async (id) => {
          const r = await fetch(`/api/payments/${encodeURIComponent(id)}`);
          return { status: r.status, text: (await r.text()).slice(0, 2000) };
        }, payId);
        let pay = null;
        try {
          pay = JSON.parse(payInfo.text)?.payment;
        } catch {
          // handled below
        }
        if (pay && !pay.id) pay.id = pay.payment_id;
        assert(
          Boolean(pay?.id),
          `Không đọc được payment ${payId}: HTTP ${payInfo.status} ${payInfo.text.slice(0, 200)}`,
        );
        const groupId = pay.order_group_id ?? pay.orderGroupId;
        const amountVnd = Number(pay.amount_vnd ?? pay.amountVnd);
        assert(amountVnd > 0, `Số tiền payment không hợp lệ: ${amountVnd}`);

        seg.cap("[Ngân hàng giả lập] Gửi webhook VietQR SUCCEEDED (HMAC)");
        const wh = await signedWebhook(
          `${GATEWAY_URL}/webhooks/payment`,
          PAY_WEBHOOK_SECRET,
          {
            provider: "vietqr_mock",
            provider_tx_id: `TXN-JR-${randomUUID()}`,
            payment_id: pay.id,
            order_group_id: groupId,
            amount_vnd: amountVnd,
            status: "SUCCEEDED",
            reference: `NEXUSMART ${groupId}`,
            occurred_at: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
          },
        );
        assert(
          wh.status >= 200 && wh.status < 300,
          `Webhook payment VietQR trả HTTP ${wh.status}: ${wh.text}`,
        );

        await page.waitForURL(/\/orders\//, { timeout: 30_000 });
        const ordMatch = page.url().match(/\/orders\/([^/?#]+)/);
        st.qrOrderId = ordMatch?.[1] || orderQuery || "";
        assert(
          Boolean(st.qrOrderId),
          `Không lấy được qrOrderId từ URL ${page.url()}`,
        );

        const buyerTok = await ensureBuyerToken();
        await pollUntil(
          `Đơn VietQR ${st.qrOrderId} chuyển CONFIRMED qua API`,
          async () => {
            const r = await gwJson("GET", `/api/v1/orders/${st.qrOrderId}`, {
              token: buyerTok,
            });
            const status = (r.data?.order?.status || "").toUpperCase();
            return {
              ok: status === "CONFIRMED",
              value: r.data?.order,
              detail: `HTTP ${r.status} status=${status}`,
            };
          },
          20_000,
        );
        seg.cap("[Khách] Thanh toán VietQR xác nhận tự động, đơn CONFIRMED");
        return `qrOrderId=${st.qrOrderId} amount=${amountVnd}`;
      },
    },
    {
      id: "s11",
      name: "journey:s11-seller-ship-vietqr",
      actor: "seller",
      title: "Người bán tạo vận đơn đơn VietQR",
      async fn(page, seg) {
        const res = await shipOrderViaUi(page, seg, st.qrOrderId);
        st.qrTrackingCode = res.trackingCode;
        st.qrCarrierCode = res.carrierCode;
        return `tracking=${st.qrTrackingCode}`;
      },
    },
    {
      id: "s12",
      name: "journey:s12-buyer-return-wizard-3steps",
      actor: "buyer",
      title:
        "Webhook giao đơn VietQR và khách gửi yêu cầu đổi trả (3 bước — F6)",
      async fn(page, seg) {
        await deliverViaSignedWebhook(
          page,
          seg,
          st.qrOrderId,
          st.qrTrackingCode,
          st.qrCarrierCode,
          "",
        );

        seg.cap("[Khách] Mở wizard Yêu cầu trả hàng/hoàn tiền");
        await page
          .getByRole("button", { name: /Yêu cầu trả hàng\/hoàn tiền/i })
          .first()
          .click();
        const dlg = page.getByRole("dialog", { name: /Yêu cầu trả hàng\/hoàn tiền/i });
        await dlg.waitFor({ state: "visible", timeout: 10_000 });

        // Step 1: reason + detail
        await dlg
          .getByText(/Bước 1 \/ 3/)
          .waitFor({ state: "visible", timeout: 5_000 });
        await radixSelect(
          page,
          dlg.getByLabel("Lý do trả hàng/đổi hàng", { exact: true }),
          null,
          0,
        );
        await dlg
          .getByLabel(/Mô tả chi tiết tình trạng sản phẩm/i)
          .fill("Một chén bị mẻ miệng khi nhận hàng.");
        await dlg.getByRole("button", { name: "Tiếp theo" }).click();

        // Step 2: evidence URLs (optional) -> advance to step 3
        await dlg
          .getByText(/Bước 2 \/ 3/)
          .waitFor({ state: "visible", timeout: 5_000 });
        await dlg.getByRole("button", { name: "Tiếp theo" }).click();

        // Strict F6 gate: step 3 confirmation MUST stay open and NOT auto-submit on step 2 click!
        await page.waitForTimeout(400);
        assert(
          await dlg.isVisible().catch(() => false),
          "F6: Wizard đổi trả tự đóng và gửi luôn khi bấm Tiếp theo ở bước 2 (bỏ qua bước 3)",
        );
        await dlg
          .getByText(/Bước 3 \/ 3/)
          .waitFor({ state: "visible", timeout: 5_000 });
        const submitReturnBtn = dlg.getByRole("button", {
          name: "Gửi yêu cầu trả hàng/hoàn tiền",
        });
        await submitReturnBtn.waitFor({ state: "visible", timeout: 5_000 });

        seg.cap("[Khách] Xác nhận bước 3 → Gửi yêu cầu đổi trả");
        const returnResp = await clickAndAwaitBff(
          page,
          submitReturnBtn,
          `/api/orders/${st.qrOrderId}/return`,
          "POST",
        );
        assert(
          returnResp.ok(),
          `POST /api/orders/${st.qrOrderId}/return thất bại: HTTP ${returnResp.status()} ${(await returnResp.text().catch(() => "")).slice(0, 250)}`,
        );
        await dlg.waitFor({ state: "hidden", timeout: 20_000 });

        const buyerTok = await ensureBuyerToken();
        const ret = await pollUntil(
          `Yêu cầu trả hàng của đơn ${st.qrOrderId} ghi nhận qua API`,
          async () => {
            const r = await gwJson(
              "GET",
              `/api/v1/orders/${st.qrOrderId}/return`,
              {
                token: buyerTok,
              },
            );
            const reqObj = r.data?.return_request;
            return {
              ok: r.status === 200 && Boolean(reqObj?.id),
              value: reqObj,
              detail: `HTTP ${r.status} status=${reqObj?.status}`,
            };
          },
          15_000,
        );
        seg.cap(`[Khách] Yêu cầu trả hàng trạng thái ${ret.status}`);
        return `returnId=${ret.id} status=${ret.status}`;
      },
    },
    {
      id: "s13",
      name: "journey:s13-seller-instant-refund",
      actor: "seller",
      title: "Người bán hoàn tiền ngay cho yêu cầu trả hàng",
      async fn(page, seg) {
        seg.cap("[Người bán] Mở danh sách Trả hàng → xem chi tiết");
        await gotoPage(page, `${origin}/seller/returns`);
        const detailBtn = page
          .getByRole("button", { name: "Chi tiết" })
          .first();
        await detailBtn.waitFor({ state: "visible", timeout: 12_000 });
        await detailBtn.click();

        const dlg = page.getByRole("dialog", { name: /Yêu cầu trả hàng/i });
        await dlg.waitFor({ state: "visible", timeout: 10_000 });
        seg.cap("[Người bán] Phản hồi và bấm “Hoàn tiền ngay”");
        await dlg
          .getByRole("textbox", { name: /Ghi chú phản hồi/i })
          .fill("Xin lỗi chị, shop hoàn tiền ngay, không cần gửi lại hàng.");
        await dlg.getByRole("button", { name: "Hoàn tiền ngay" }).click();

        const confirmAd = page.getByRole("alertdialog");
        if (await confirmAd.isVisible({ timeout: 2_500 }).catch(() => false)) {
          await confirmAd
            .getByRole("button", { name: /Xác nhận|Hoàn tiền/i })
            .last()
            .click();
        }

        const buyerTok = await ensureBuyerToken();
        const adminTok = await ensureAdminToken();

        // Commit 5f8d24b1: VietQR bank refunds stay in return_status=REFUNDING + refund status=PENDING
        // until the transfer is settled (buyer bank account + admin SettleRefund -> payment.refund_settled).
        const returningOrder = await pollUntil(
          `Đơn VietQR ${st.qrOrderId} chuyển status=RETURNED và tạo lệnh hoàn tiền`,
          async () => {
            const r = await gwJson("GET", `/api/v1/orders/${st.qrOrderId}`, {
              token: buyerTok,
            });
            const o = r.data?.order ?? {};
            const stUpper = (o.status || "").toUpperCase();
            const retUpper = (o.return_status || "").toUpperCase();
            return {
              ok:
                stUpper === "RETURNED" &&
                (retUpper === "REFUNDING" || retUpper === "REFUNDED"),
              value: o,
              detail: `HTTP ${r.status} status=${o.status} return_status=${o.return_status} payment_status=${o.payment_status}`,
            };
          },
          25_000,
          700,
        );

        const expectedRefundVnd = Number(returningOrder.total_payable_vnd ?? 0);
        assert(
          expectedRefundVnd > 0,
          `Không xác định được total_payable_vnd đơn VietQR ${st.qrOrderId}`,
        );

        const refundRow = await pollUntil(
          `Lệnh hoàn tiền cho đơn ${st.qrOrderId} xuất hiện ở payment`,
          async () => {
            const r = await gwJson(
              "GET",
              `/api/v1/admin/refunds?order_id=${encodeURIComponent(st.qrOrderId)}&page=1&page_size=10`,
              { token: adminTok },
            );
            const item = (r.data?.items || []).find(
              (x) => x.order_id === st.qrOrderId,
            );
            return {
              ok: r.status === 200 && Boolean(item?.refund_id),
              value: item,
              detail: `HTTP ${r.status} total=${r.data?.total ?? 0}`,
            };
          },
          20_000,
          700,
        );
        assert(
          Number(refundRow.amount_vnd) === expectedRefundVnd,
          `Số tiền hoàn kỳ vọng ${expectedRefundVnd}₫, nhận ${refundRow.amount_vnd}₫`,
        );

        if ((refundRow.status || "").toUpperCase() === "PENDING") {
          const buyerCtx = await getActorContext("buyer");
          const buyerRefundPage = await buyerCtx.newPage();
          try {
            seg.cap("[Khách] Cung cấp tài khoản ngân hàng nhận hoàn tiền VietQR");
            await gotoPage(
              buyerRefundPage,
              `${st.siteUrl}/orders/${st.qrOrderId}`,
            );
            const acctInput = buyerRefundPage.getByRole("textbox", {
              name: "Số tài khoản (6–19 chữ số)",
              exact: true,
            });
            await acctInput.waitFor({ state: "visible", timeout: 15_000 });
            await acctInput.fill(`1903${randomDigits(10)}`);
            await buyerRefundPage
              .getByRole("textbox", { name: "Tên chủ tài khoản", exact: true })
              .fill("LE THU HA");
            const bankResp = await clickAndAwaitBff(
              buyerRefundPage,
              buyerRefundPage.getByRole("button", {
                name: "Lưu tài khoản nhận hoàn tiền",
                exact: true,
              }),
              "/bank-account",
              "POST",
            );
            assert(
              bankResp.ok(),
              `Lưu tài khoản nhận hoàn tiền thất bại: HTTP ${bankResp.status()} ${(await bankResp.text().catch(() => "")).slice(0, 250)}`,
            );
          } finally {
            await buyerRefundPage.close().catch(() => {});
          }

          const adminCtx = await getActorContext("admin");
          const adminRefundPage = await adminCtx.newPage();
          try {
            seg.cap("[Admin] Tất toán lệnh hoàn tiền VietQR trên Đối soát");
            await gotoPage(adminRefundPage, `${origin}/admin/reconciliation`);
            await adminRefundPage
              .getByRole("tab", { name: /^Hoàn tiền/i })
              .first()
              .click();
            const refundsPanel = adminRefundPage.getByRole("tabpanel").first();
            const orderFilterInput = refundsPanel
              .getByRole("searchbox", {
                name: "Lọc lệnh hoàn tiền theo mã đơn hàng",
                exact: true,
              })
              .or(
                refundsPanel.getByRole("textbox", {
                  name: "Lọc lệnh hoàn tiền theo mã đơn hàng",
                  exact: true,
                }),
              )
              .first();
            await orderFilterInput.waitFor({
              state: "visible",
              timeout: 12_000,
            });
            const lookupKey =
              returningOrder.order_code || refundRow.refund_id.slice(0, 12);
            await orderFilterInput.fill(lookupKey);
            await refundsPanel
              .getByRole("button", { name: "Lọc", exact: true })
              .click();

            const rfRow = refundsPanel
              .getByRole("row", { name: new RegExp(escapeRe(lookupKey)) })
              .first();
            await rfRow.waitFor({ state: "visible", timeout: 15_000 });
            await rfRow
              .getByRole("button", { name: "Tất toán", exact: true })
              .click();

            const rfDlg = adminRefundPage.getByRole("dialog").first();
            await rfDlg.waitFor({ state: "visible", timeout: 10_000 });
            await rfDlg
              .getByText("Tài khoản ngân hàng nhận hoàn tiền của khách hàng", {
                exact: true,
              })
              .waitFor({ state: "visible", timeout: 10_000 });
            await rfDlg
              .getByRole("textbox", {
                name: "Mã giao dịch chuyển khoản ngân hàng",
                exact: true,
              })
              .fill(`FTJR${st.tag.toUpperCase()}`);
            const settleResp = await clickAndAwaitBff(
              adminRefundPage,
              rfDlg.getByRole("button", {
                name: "Xác nhận đã chuyển khoản",
                exact: true,
              }),
              "/settle",
              "POST",
            );
            assert(
              settleResp.ok(),
              `POST /api/admin/refunds/${refundRow.refund_id}/settle thất bại: HTTP ${settleResp.status()} ${(await settleResp.text().catch(() => "")).slice(0, 250)}`,
            );
          } finally {
            await adminRefundPage.close().catch(() => {});
          }
        }

        const refundedOrder = await pollUntil(
          `Đơn VietQR ${st.qrOrderId} chuyển payment_status=REFUNDED và return_status=REFUNDED qua API`,
          async () => {
            const r = await gwJson("GET", `/api/v1/orders/${st.qrOrderId}`, {
              token: buyerTok,
            });
            const o = r.data?.order ?? {};
            return {
              ok:
                (o.payment_status || "").toUpperCase() === "REFUNDED" &&
                (o.return_status || "").toUpperCase() === "REFUNDED",
              value: o,
              detail: `HTTP ${r.status} status=${o.status} return_status=${o.return_status} payment_status=${o.payment_status}`,
            };
          },
          25_000,
          800,
        );
        seg.cap("[Người bán] Hoàn tiền thành công (payment_status=REFUNDED)");
        return `order=${st.qrOrderId} status=${refundedOrder.status} return=${refundedOrder.return_status} payment=${refundedOrder.payment_status} amount=${expectedRefundVnd}`;
      },
    },
    {
      id: "s14",
      name: "journey:s14-admin-reconciliation-check",
      actor: "admin",
      title: "Admin mở đối soát và kiểm tra số dư + sổ cái trước giải ngân",
      async fn(page, seg) {
        seg.cap("[Admin] Mở trang Đối soát tài chính");
        await gotoPage(page, `${origin}/admin/reconciliation`);
        await page
          .getByRole("heading", { level: 1, name: /Đối soát/i })
          .waitFor({ state: "visible", timeout: 15_000 });

        const sellerTok = await ensureSellerToken();
        const balRes = await gwJson("GET", "/api/v1/seller/balance", {
          token: sellerTok,
        });
        assert(
          balRes.status === 200 && Number(balRes.data?.pending_vnd) > 0,
          `Số dư pending_vnd trước giải ngân phải > 0: HTTP ${balRes.status} ${balRes.text}`,
        );
        assert(
          Number(balRes.data?.available_vnd) === 0 &&
            Number(balRes.data?.payout_pending_vnd) === 0,
          `Kỳ vọng available=0 & payout_pending=0 trước giải ngân: ${balRes.text}`,
        );

        const ledgerRes = await gwJson(
          "GET",
          "/api/v1/seller/ledger?page=1&page_size=20",
          {
            token: sellerTok,
          },
        );
        assert(
          ledgerRes.status === 200 &&
            Array.isArray(ledgerRes.data?.items) &&
            ledgerRes.data.items.length > 0,
          `Sổ cái người bán phải có bút toán: HTTP ${ledgerRes.status} ${ledgerRes.text}`,
        );
        return `pending=${balRes.data.pending_vnd} ledgerEntries=${ledgerRes.data.items.length}`;
      },
    },
    {
      id: "s15",
      name: "journey:s15-seller-bank-account-otp",
      actor: "seller",
      title: "Người bán khai tài khoản ngân hàng + xác thực OTP Mailpit",
      async fn(page, seg) {
        seg.cap("[Người bán] Mở Tài chính → tab Tài khoản ngân hàng");
        await gotoPage(page, `${origin}/seller/finance`);
        await page
          .getByRole("heading", { level: 1, name: /Tài chính/i })
          .waitFor({ state: "visible", timeout: 15_000 });

        await page
          .getByRole("tab", { name: /Tài khoản ngân hàng/i })
          .first()
          .click();
        await page.getByRole("button", { name: "Liên kết tài khoản ngân hàng" }).click();

        const bankForm = page.getByRole("form", {
          name: "Biểu mẫu liên kết tài khoản ngân hàng",
        });
        await bankForm.waitFor({ state: "visible", timeout: 10_000 });
        seg.cap("[Người bán] Điền số tài khoản và tên chủ TK khớp chủ shop");
        await bankForm
          .getByLabel(/Số tài khoản/i)
          .fill(st.seller.bankAccountNumber);
        await bankForm
          .getByLabel(/Tên chủ tài khoản/i)
          .fill(st.seller.bankHolder);

        const t0 = Date.now() - 5_000;
        await bankForm
          .getByRole("button", { name: "Lưu & gửi mã OTP" })
          .click();

        const otpForm = page.getByRole("form", {
          name: "Xác thực OTP tài khoản ngân hàng",
        });
        await otpForm.waitFor({ state: "visible", timeout: 20_000 });

        seg.cap(
          "[Hộp thư] Lấy OTP ngân hàng từ Mailpit (tiêu đề chứa “ngân hàng”)",
        );
        const otp = await fetchMailpitOtp(st.seller.email, {
          afterMs: t0,
          subjectPattern: /ngân hàng/i,
        });
        await otpForm.getByLabel(/Mã OTP 6 chữ số/i).fill(otp);
        await otpForm.getByRole("button", { name: "Xác thực OTP" }).click();
        await otpForm.waitFor({ state: "hidden", timeout: 20_000 });

        const sellerTok = await ensureSellerToken();
        const bankRes = await gwJson("GET", "/api/v1/seller/bank-account", {
          token: sellerTok,
        });
        const ba = bankRes.data?.bank_account;
        assert(
          bankRes.status === 200 && ba?.status === "VERIFIED",
          `GET /api/v1/seller/bank-account kỳ vọng VERIFIED, nhận HTTP ${bankRes.status} status=${ba?.status} body=${bankRes.text}`,
        );
        assert(
          ba.holder_name_matched === true,
          `Kỳ vọng holder_name_matched=true cho "${st.seller.bankHolder}", nhận ${ba.holder_name_matched}`,
        );
        assert(
          !ba.payout_locked_until,
          `Tài khoản ngân hàng đầu tiên không được bị khóa 24h: payout_locked_until=${ba.payout_locked_until}`,
        );
        seg.cap("[Người bán] Tài khoản ngân hàng đã VERIFIED");
        return `bank=${ba.bank_code} ${ba.account_number_masked} VERIFIED`;
      },
    },
    {
      id: "s16",
      name: "journey:s16-admin-early-escrow-release",
      actor: "admin",
      title: "Admin giải ngân sớm đơn COD đã COMPLETED",
      async fn(page, seg) {
        const sellerTok = await ensureSellerToken();
        const beforeRes = await gwJson("GET", "/api/v1/seller/balance", {
          token: sellerTok,
        });
        assert(
          beforeRes.status === 200 && Number(beforeRes.data?.pending_vnd) > 0,
          `Số dư pending trước giải ngân không hợp lệ: ${beforeRes.text}`,
        );
        const beforeAvail = Number(beforeRes.data.available_vnd);
        const beforePending = Number(beforeRes.data.pending_vnd);

        seg.cap("[Admin] Mở Đối soát → thẻ Giải ngân sớm");
        await gotoPage(page, `${origin}/admin/reconciliation`);
        await page
          .getByRole("heading", { level: 2, name: "Giải ngân sớm" })
          .waitFor({ state: "visible", timeout: 15_000 });

        await page
          .getByLabel("Mã đơn hàng", { exact: true })
          .fill(st.codOrderId);
        await page.getByRole("button", { name: /^Giải ngân$/ }).click();

        const ad = page.getByRole("alertdialog", {
          name: "Xác nhận giải ngân sớm",
        });
        await ad.waitFor({ state: "visible", timeout: 10_000 });
        seg.cap(`[Admin] Xác nhận giải ngân sớm đơn ${st.codOrderId}`);

        const [releaseResp] = await Promise.all([
          page.waitForResponse(
            (r) =>
              r
                .url()
                .includes(
                  `/api/admin/orders/${st.codOrderId}/escrow-release`,
                ) && r.request().method() === "POST",
            { timeout: 20_000 },
          ),
          ad.getByRole("button").filter({ hasNotText: /Hủy/ }).last().click(),
        ]);
        assert(
          releaseResp.status() === 200,
          `POST escrow-release trả HTTP ${releaseResp.status()}: ${await releaseResp.text().catch(() => "")}`,
        );
        const releaseJson = await releaseResp.json();
        await ad.waitFor({ state: "hidden", timeout: 15_000 });

        const releasedAmount = Number(releaseJson?.released_amount_vnd ?? 0);
        assert(
          releaseJson?.released === true && releasedAmount > 0,
          `Kết quả giải ngân sớm không hợp lệ: ${JSON.stringify(releaseJson)}`,
        );
        st.releasedAmountVnd = releasedAmount;

        const afterRes = await gwJson("GET", "/api/v1/seller/balance", {
          token: sellerTok,
        });
        assert(
          afterRes.status === 200,
          `GET seller/balance thất bại: ${afterRes.text}`,
        );
        const afterAvail = Number(afterRes.data.available_vnd);
        const afterPending = Number(afterRes.data.pending_vnd);
        assert(
          afterAvail === beforeAvail + releasedAmount,
          `available_vnd phải tăng đúng ${releasedAmount}: trước=${beforeAvail}, sau=${afterAvail}`,
        );
        assert(
          afterPending === beforePending - releasedAmount,
          `pending_vnd phải giảm đúng ${releasedAmount}: trước=${beforePending}, sau=${afterPending}`,
        );

        const availLedger = await gwJson(
          "GET",
          "/api/v1/seller/ledger?account_filter=available&page=1&page_size=20",
          { token: sellerTok },
        );
        assert(
          availLedger.status === 200 &&
            (availLedger.data?.items || []).some(
              (e) =>
                Number(e.credit_vnd) === releasedAmount ||
                Number(e.delta_vnd) === releasedAmount,
            ),
          `Sổ cái available không có bút toán giải ngân ${releasedAmount}: ${availLedger.text}`,
        );

        seg.cap(
          `[Admin] Đã giải ngân sớm ${releasedAmount}₫ vào số dư khả dụng`,
        );
        return `released=${releasedAmount} available=${afterAvail} pending=${afterPending}`;
      },
    },
    {
      id: "s17",
      name: "journey:s17-seller-withdraw-available",
      actor: "seller",
      title: "Người bán rút toàn bộ số dư khả dụng",
      async fn(page, seg) {
        const sellerTok = await ensureSellerToken();
        const balBefore = await gwJson("GET", "/api/v1/seller/balance", {
          token: sellerTok,
        });
        const avail = Number(balBefore.data?.available_vnd ?? 0);
        assert(avail > 0, `Không có số dư khả dụng để rút: ${balBefore.text}`);
        st.withdrawAmountVnd = avail;

        seg.cap(`[Người bán] Mở Tài chính → bấm Rút tiền (${avail}₫)`);
        await gotoPage(page, `${origin}/seller/finance`);
        await page
          .getByRole("button", { name: /^Rút tiền$/ })
          .first()
          .click();

        const dlg = page.getByRole("dialog", {
          name: "Rút tiền về tài khoản ngân hàng",
        });
        await dlg.waitFor({ state: "visible", timeout: 10_000 });
        await dlg.getByLabel(/Số tiền muốn rút/i).fill(String(avail));
        await dlg.getByRole("button", { name: "Gửi yêu cầu rút tiền" }).click();
        await dlg.waitFor({ state: "hidden", timeout: 20_000 });

        const payoutsRes = await gwJson(
          "GET",
          "/api/v1/seller/payouts?page=1&page_size=10",
          {
            token: sellerTok,
          },
        );
        assert(
          payoutsRes.status === 200,
          `GET seller/payouts thất bại: ${payoutsRes.text}`,
        );
        const pendingPayout = (payoutsRes.data?.items || []).find(
          (p) =>
            (p.status || "").toUpperCase() === "PENDING" &&
            Number(p.amount_vnd) === avail,
        );
        assert(
          Boolean(pendingPayout?.id),
          `Không thấy payout PENDING ${avail}₫ trong GET /api/v1/seller/payouts: ${payoutsRes.text}`,
        );
        st.payoutId = pendingPayout.id;

        const balAfter = await gwJson("GET", "/api/v1/seller/balance", {
          token: sellerTok,
        });
        assert(
          balAfter.status === 200 &&
            Number(balAfter.data?.available_vnd) === 0 &&
            Number(balAfter.data?.payout_pending_vnd) === avail,
          `Số dư sau rút sai (cần available=0, payout_pending=${avail}): ${balAfter.text}`,
        );
        seg.cap(`[Người bán] Đã tạo lệnh rút ${avail}₫ (PENDING)`);
        return `payoutId=${st.payoutId} amount=${avail} PENDING`;
      },
    },
    {
      id: "s18",
      name: "journey:s18-admin-approve-payout",
      actor: "admin",
      title: "Admin duyệt chi trả người bán và kiểm sổ dư cuối",
      async fn(page, seg) {
        seg.cap("[Admin] Mở Đối soát → tab Chi trả người bán");
        await gotoPage(page, `${origin}/admin/reconciliation`);
        await page
          .getByRole("tab", { name: /Chi trả người bán/i })
          .first()
          .click();

        const payoutsPanel = page.getByRole("tabpanel").first();
        const shopFilter = payoutsPanel
          .getByRole("searchbox", {
            name: /Lọc chi trả theo mã cửa hàng/i,
          })
          .or(
            payoutsPanel.getByRole("textbox", {
              name: /Lọc chi trả theo mã cửa hàng/i,
            }),
          )
          .first();
        await shopFilter.waitFor({ state: "visible", timeout: 10_000 });
        await shopFilter.fill(st.shopId);
        await payoutsPanel.getByRole("button", { name: /^Lọc$/ }).click();

        const row = payoutsPanel
          .getByRole("row", {
            name: new RegExp(
              `${escapeRe(st.shopName)}|#${escapeRe(st.shopId.slice(0, 8))}`,
            ),
          })
          .first();
        await row.waitFor({ state: "visible", timeout: 12_000 });
        seg.cap(`[Admin] Duyệt chi trả cho gian hàng ${st.shopId}`);
        await row.getByRole("button", { name: /^Duyệt$/ }).click();

        const ad = page.getByRole("alertdialog", {
          name: "Xác nhận duyệt chi trả người bán",
        });
        await ad.waitFor({ state: "visible", timeout: 10_000 });
        await ad.getByRole("button", { name: "Xác nhận duyệt" }).click();
        await ad.waitFor({ state: "hidden", timeout: 20_000 });

        const adminTok = await ensureAdminToken();
        const completed = await pollUntil(
          `Payout ${st.payoutId} chuyển COMPLETED với transfer_ref MOCKBANK-*`,
          async () => {
            const r = await gwJson(
              "GET",
              `/api/v1/admin/payouts?shop_id=${encodeURIComponent(st.shopId)}&page=1&page_size=10`,
              { token: adminTok },
            );
            const po = (r.data?.items || []).find((p) => p.id === st.payoutId);
            return {
              ok:
                r.status === 200 &&
                (po?.status || "").toUpperCase() === "COMPLETED" &&
                typeof po?.transfer_ref === "string" &&
                po.transfer_ref.startsWith("MOCKBANK-"),
              value: po,
              detail: `HTTP ${r.status} status=${po?.status} ref=${po?.transfer_ref}`,
            };
          },
          20_000,
        );

        const sellerTok = await ensureSellerToken();
        const finalBal = await gwJson("GET", "/api/v1/seller/balance", {
          token: sellerTok,
        });
        assert(
          finalBal.status === 200 &&
            Number(finalBal.data?.payout_pending_vnd) === 0 &&
            Number(finalBal.data?.available_vnd) === 0,
          `Số dư cuối kỳ vọng payout_pending=0, available=0: ${finalBal.text}`,
        );

        const finalLedger = await gwJson(
          "GET",
          "/api/v1/seller/ledger?page=1&page_size=30",
          {
            token: sellerTok,
          },
        );
        assert(
          finalLedger.status === 200 &&
            (finalLedger.data?.items || []).some(
              (e) =>
                e.reference_id === st.payoutId ||
                /payout/i.test(String(e.reference_type || "")),
            ),
          `Sổ cái người bán thiếu bút toán chi trả payout ${st.payoutId}: ${finalLedger.text}`,
        );

        seg.cap(`[Admin] Chi trả COMPLETED (${completed.transfer_ref})`);
        return `payout=${st.payoutId} ref=${completed.transfer_ref} payoutPending=0`;
      },
    },
    {
      id: "s19",
      name: "journey:s19-seller-customers-crm",
      actor: "seller",
      title: "Người bán quản lý khách hàng, ghi chú, gắn nhãn và lọc theo nhãn",
      async fn(page, seg) {
        const sellerTok = await ensureSellerToken();
        const codOrdRes = await gwJson(
          "GET",
          `/api/v1/seller/orders/${encodeURIComponent(st.codOrderId)}`,
          { token: sellerTok },
        );
        assert(
          codOrdRes.status === 200,
          `GET seller/orders/${st.codOrderId} thất bại: ${codOrdRes.text}`,
        );
        const codOrder = codOrdRes.data?.order ?? codOrdRes.data ?? {};
        const expectedSpentVnd = Number(codOrder.total_payable_vnd ?? 0);
        assert(
          expectedSpentVnd > 0,
          `Không xác định được total_payable_vnd đơn COD: ${codOrdRes.text}`,
        );

        const listApi = await gwJson("GET", "/api/v1/seller/customers", {
          token: sellerTok,
        });
        assert(
          listApi.status === 200,
          `GET /api/v1/seller/customers thất bại: ${listApi.text}`,
        );
        const cust = (listApi.data?.items || []).find(
          (c) => c.display_name === st.buyer.name,
        );
        assert(
          Boolean(cust?.buyer_id),
          `Không thấy khách hàng "${st.buyer.name}" trong GET /api/v1/seller/customers: ${listApi.text}`,
        );
        assert(
          Number(cust.orders_count) === 2,
          `Số đơn của ${st.buyer.name} kỳ vọng 2 (COD + VietQR), nhận ${cust.orders_count}`,
        );
        assert(
          Number(cust.total_spent_vnd) === expectedSpentVnd,
          `Tổng chi tiêu kỳ vọng chỉ tính đơn COD hoàn tất (${expectedSpentVnd}₫), nhận ${cust.total_spent_vnd}₫`,
        );
        assert(
          typeof cust.phone_masked === "string" &&
            cust.phone_masked.includes("*") &&
            !cust.phone_masked.includes(st.buyer.phone),
          `SĐT khách hàng chưa được che đúng: ${cust.phone_masked}`,
        );
        st.buyerId = cust.buyer_id;

        seg.cap("[Người bán] Mở Danh sách khách hàng");
        await gotoPage(page, `${origin}/seller/customers`);
        await page
          .getByRole("heading", {
            level: 1,
            name: "Danh sách khách hàng",
            exact: true,
          })
          .waitFor({ state: "visible", timeout: 15_000 });

        const custRow = page
          .getByRole("row", { name: new RegExp(escapeRe(st.buyer.name)) })
          .first();
        await custRow.waitFor({ state: "visible", timeout: 12_000 });
        const rowText = (await custRow.textContent()) || "";
        assert(
          rowText.includes(cust.phone_masked) &&
            !rowText.includes(st.buyer.phone),
          `Dòng khách hàng phải hiện SĐT đã che (${cust.phone_masked}), không lộ SĐT gốc`,
        );

        seg.cap(`[Người bán] Mở hồ sơ khách hàng ${st.buyer.name}`);
        await custRow
          .getByRole("link", { name: "Xem hồ sơ", exact: true })
          .click();
        await page.waitForURL(
          new RegExp(`/seller/customers/${escapeRe(st.buyerId)}`),
          { timeout: 15_000 },
        );
        await page
          .getByRole("heading", { level: 1, name: st.buyer.name, exact: true })
          .waitFor({ state: "visible", timeout: 15_000 });

        const noteText = "Khách thân thiết, ưu tiên đóng gói chống sốc";
        seg.cap("[Người bán] Nhập ghi chú chăm sóc và gắn nhãn vip");
        await page
          .getByRole("textbox", { name: "Ghi chú", exact: true })
          .fill(noteText);
        await page
          .getByRole("textbox", { name: "Nhãn", exact: true })
          .fill("vip");
        await page.getByRole("button", { name: "Thêm", exact: true }).click();
        await page
          .getByRole("button", { name: "Xóa nhãn vip", exact: true })
          .waitFor({ state: "visible", timeout: 8_000 });

        const saveBar = page.getByRole("region", {
          name: "Thanh lưu thay đổi",
          exact: true,
        });
        await saveBar.waitFor({ state: "visible", timeout: 8_000 });
        const patchResp = await clickAndAwaitBff(
          page,
          saveBar.getByRole("button", { name: /^Lưu$/ }),
          `/api/seller/customers/${st.buyerId}`,
          "PATCH",
        );
        assert(
          patchResp.ok(),
          `PATCH /api/seller/customers/${st.buyerId} trả HTTP ${patchResp.status()}`,
        );
        await saveBar.waitFor({ state: "hidden", timeout: 15_000 });

        // Reload and verify note + tag persisted.
        await reloadWithRateLimitRetry(page);
        const reloadedNote = await page
          .getByRole("textbox", { name: "Ghi chú", exact: true })
          .inputValue();
        assert(
          reloadedNote === noteText,
          `Ghi chú sau khi tải lại không khớp: "${reloadedNote}"`,
        );
        await page
          .getByRole("button", { name: "Xóa nhãn vip", exact: true })
          .waitFor({ state: "visible", timeout: 10_000 });

        // Back to customer list -> filter by tag "vip" -> exactly 1 customer row.
        seg.cap("[Người bán] Quay lại danh sách khách hàng và lọc theo nhãn vip");
        await gotoPage(page, `${origin}/seller/customers`);
        const tagFilterTrigger = page.getByRole("combobox", {
          name: "Lọc theo nhãn",
          exact: true,
        });
        await radixSelect(page, tagFilterTrigger, /^vip$/i);
        await pollUntil(
          'Bộ lọc nhãn "vip" hiển thị đúng 1 dòng khách hàng',
          async () => {
            const rows = page.getByRole("row");
            const count = await rows.count();
            const hasBuyer = await page
              .getByRole("row", { name: new RegExp(escapeRe(st.buyer.name)) })
              .first()
              .isVisible()
              .catch(() => false);
            return {
              ok: count === 2 && hasBuyer,
              value: count,
              detail: `rows=${count} hasBuyer=${hasBuyer}`,
            };
          },
          12_000,
          400,
        );

        // Verify order detail customer link navigates directly to /seller/customers/[buyerId].
        seg.cap("[Người bán] Kiểm tra liên kết hồ sơ khách hàng từ chi tiết đơn COD");
        await gotoPage(page, `${origin}/seller/orders/${st.codOrderId}`);
        const profileLink = page
          .getByRole("link", { name: "Xem hồ sơ khách hàng", exact: true })
          .first();
        await profileLink.waitFor({ state: "visible", timeout: 12_000 });
        await profileLink.click();
        await page.waitForURL(
          new RegExp(`/seller/customers/${escapeRe(st.buyerId)}`),
          { timeout: 15_000 },
        );
        await page
          .getByRole("heading", { level: 1, name: st.buyer.name, exact: true })
          .waitFor({ state: "visible", timeout: 12_000 });

        seg.cap("[Người bán] Hoàn tất CRM khách hàng (nhãn vip + liên kết từ đơn)");
        return `buyerId=${st.buyerId} orders=2 spent=${expectedSpentVnd} tag=vip`;
      },
    },
    {
      id: "s20",
      name: "journey:s20-seller-collections-studio",
      actor: "seller",
      title: "Người bán tạo bộ sưu tập thủ công/tự động và gắn lên trang chủ website",
      async fn(page, seg) {
        const mediaRe = new RegExp(
          `^/media/shops/${escapeRe(st.shopId)}/[0-9a-f]{64}\\.(png|jpg|jpeg|webp)$`,
        );

        // 1. Create MANUAL collection "Gốm tuyển chọn" (slug: gom-tuyen-chon) with uploaded cover + st.productName.
        seg.cap("[Người bán] Tạo bộ sưu tập Thủ công “Gốm tuyển chọn”");
        await gotoPage(page, `${origin}/seller/products/collections/new`);
        await page
          .getByRole("heading", {
            level: 1,
            name: "Tạo bộ sưu tập",
            exact: true,
          })
          .waitFor({ state: "visible", timeout: 15_000 });

        await page
          .getByRole("textbox", { name: "Tên bộ sưu tập", exact: true })
          .fill("Gốm tuyển chọn");
        await page
          .getByRole("textbox", { name: "Đường dẫn", exact: true })
          .fill("gom-tuyen-chon");
        await page
          .getByRole("textbox", { name: "Mô tả", exact: true })
          .fill("Tuyển chọn những sản phẩm gốm thủ công nổi bật nhất của xưởng.");

        const coverUrlInput = page.getByRole("textbox", {
          name: "Đường dẫn ảnh bìa (tùy chọn)",
          exact: true,
        });
        await coverUrlInput.scrollIntoViewIfNeeded();
        const coverField = coverUrlInput.locator(
          "xpath=ancestor::*[.//input[@type='file']][1]",
        );
        await coverField
          .locator('input[type="file"]')
          .first()
          .setInputFiles(prodImg2Path);
        st.collectionCoverUrl = await pollUntil(
          "Ảnh bìa bộ sưu tập cập nhật sang /media/shops/<shop_id>/<sha256>",
          async () => {
            const val = (await coverUrlInput.inputValue()).trim();
            return {
              ok: mediaRe.test(val),
              value: val,
              detail: `cover_image_url="${val}"`,
            };
          },
          20_000,
          400,
        );

        const addProdBtn = page
          .getByRole("button", { name: `Thêm ${st.productName}`, exact: true })
          .first();
        await addProdBtn.scrollIntoViewIfNeeded();
        await addProdBtn.waitFor({ state: "visible", timeout: 12_000 });
        await addProdBtn.click();
        await page
          .getByText("Đã chọn", { exact: true })
          .first()
          .waitFor({ state: "visible", timeout: 8_000 });

        const createManualBtn = page
          .getByRole("button", { name: "Tạo bộ sưu tập", exact: true })
          .first();
        const manualResp = await clickAndAwaitBff(
          page,
          createManualBtn,
          "/api/seller/collections",
          "POST",
        );
        assert(
          manualResp.status() === 201 || manualResp.ok(),
          `POST /api/seller/collections (MANUAL) trả HTTP ${manualResp.status()}`,
        );
        await page.waitForURL(/\/seller\/products\/collections\/[^/]+$/, {
          timeout: 15_000,
        });

        // 2. Create SMART collection "Sản phẩm sẵn hàng" (slug: san-pham-san-hang, in_stock_only=true).
        seg.cap("[Người bán] Tạo bộ sưu tập Tự động “Sản phẩm sẵn hàng”");
        await gotoPage(page, `${origin}/seller/products/collections/new`);
        await page
          .getByRole("textbox", { name: "Tên bộ sưu tập", exact: true })
          .fill("Sản phẩm sẵn hàng");
        await page
          .getByRole("textbox", { name: "Đường dẫn", exact: true })
          .fill("san-pham-san-hang");
        await page.getByRole("radio", { name: /Tự động/i }).click();

        const inStockSwitch = page.getByRole("switch", {
          name: "Còn hàng",
          exact: true,
        });
        await inStockSwitch.waitFor({ state: "visible", timeout: 10_000 });
        await inStockSwitch.click();
        assert(
          (await inStockSwitch.getAttribute("aria-checked")) === "true",
          "Công tắc Còn hàng phải ở trạng thái bật",
        );

        const smartResp = await clickAndAwaitBff(
          page,
          page
            .getByRole("button", { name: "Tạo bộ sưu tập", exact: true })
            .first(),
          "/api/seller/collections",
          "POST",
        );
        assert(
          smartResp.status() === 201 || smartResp.ok(),
          `POST /api/seller/collections (SMART) trả HTTP ${smartResp.status()}`,
        );
        await page.waitForURL(/\/seller\/products\/collections\/[^/]+$/, {
          timeout: 15_000,
        });

        // 3. Open Site Studio -> tab Tùy chỉnh -> select/add Bộ sưu tập section -> pick "Gốm tuyển chọn" -> save & publish.
        const sellerTok = await ensureSellerToken();
        await waitUserRateHeadroom(sellerTok, 80, seg);
        seg.cap("[Người bán] Gắn bộ sưu tập “Gốm tuyển chọn” vào trình chỉnh sửa giao diện");
        await gotoPage(page, `${origin}/seller/site`);
        await page
          .getByRole("tab", { name: /^Tùy chỉnh/i })
          .first()
          .click();

        const sectionsTrigger = page
          .getByRole("button", { name: /Khối & thành phần/i })
          .first();
        await sectionsTrigger.scrollIntoViewIfNeeded();
        if (
          (await sectionsTrigger.getAttribute("aria-expanded")) !== "true"
        ) {
          await sectionsTrigger.click();
        }

        const existingColSec = page
          .getByRole("button", { name: /Bộ sưu tập \/ danh mục/i })
          .first();
        if (
          await existingColSec.isVisible({ timeout: 2_000 }).catch(() => false)
        ) {
          await existingColSec.click();
        } else {
          await page
            .getByRole("button", { name: "Thêm khối", exact: true })
            .first()
            .click();
          const pickerDialog = page
            .getByRole("dialog", { name: "Chọn khối muốn thêm" })
            .first();
          await pickerDialog.waitFor({ state: "visible", timeout: 10_000 });
          await pickerDialog
            .getByRole("button", { name: /Bộ sưu tập \/ danh mục/i })
            .first()
            .click();
        }

        const colTitleInput = page.getByRole("textbox", {
          name: "Tiêu đề bộ sưu tập",
          exact: true,
        });
        await colTitleInput.waitFor({ state: "visible", timeout: 10_000 });
        await colTitleInput.fill("Gốm tuyển chọn");

        // Ensure legacy garment suggestion chips are completely gone.
        assert(
          (await page.getByText(/co-ban-hang-ngay|Cơ bản hằng ngày/i).count()) ===
            0,
          "SectionEditorPanel vẫn còn gợi ý bộ sưu tập mẫu cũ",
        );

        const colSelect = page.getByRole("combobox", {
          name: "Bộ sưu tập",
          exact: true,
        });
        await radixSelect(page, colSelect, /Gốm tuyển chọn/i);

        await saveAndPublishSiteStudio(page, "Gắn bộ sưu tập Gốm tuyển chọn");

        // 4. Verify public collection APIs & cover media serving.
        for (const slug of ["gom-tuyen-chon", "san-pham-san-hang"]) {
          const res = await gwJson(
            "GET",
            `/api/v1/collections/slug/${encodeURIComponent(slug)}?shop_id=${encodeURIComponent(st.shopId)}`,
          );
          assert(
            res.status === 200 &&
              (res.data?.products || []).some(
                (p) => p.name === st.productName,
              ),
            `GET /api/v1/collections/slug/${slug} kỳ vọng 200 kèm "${st.productName}": HTTP ${res.status} ${res.text}`,
          );
        }
        await assertMediaServed(
          page,
          `${st.siteUrl}${st.collectionCoverUrl}`,
          "s20 collection cover image on site host",
        );

        seg.cap("[Người bán] Đã tạo 2 bộ sưu tập và xuất bản lên website");
        return `collections=gom-tuyen-chon,san-pham-san-hang cover=${st.collectionCoverUrl}`;
      },
    },
    {
      id: "s21",
      name: "journey:s21-seller-pages-nav-seo",
      actor: "seller",
      title: "Người bán tạo trang nội dung, tùy chỉnh Giới thiệu, menu điều hướng và SEO",
      async fn(page, seg) {
        const mediaRe = new RegExp(
          `^/media/shops/${escapeRe(st.shopId)}/[0-9a-f]{64}\\.(png|jpg|jpeg|webp)$`,
        );
        const sellerTok = await ensureSellerToken();

        // 1. Create custom page "Hướng dẫn bảo quản" (slug: huong-dan-bao-quan) with 4 blocks -> Save draft -> Publish.
        await waitUserRateHeadroom(sellerTok, 80, seg);
        seg.cap("[Người bán] Tạo trang nội dung “Hướng dẫn bảo quản”");
        await gotoPage(page, `${origin}/seller/site/pages/new`);
        await page
          .getByRole("heading", {
            level: 1,
            name: "Tạo trang nội dung mới",
            exact: true,
          })
          .waitFor({ state: "visible", timeout: 15_000 });

        await page
          .getByRole("textbox", { name: "Tiêu đề trang", exact: true })
          .fill("Hướng dẫn bảo quản");
        await page
          .getByRole("textbox", { name: /^Đường dẫn(?:\s*\([^)]+\))?$/ })
          .fill("huong-dan-bao-quan");

        const toolbar = page.getByRole("toolbar", {
          name: "Thêm khối nội dung",
          exact: true,
        });
        await toolbar
          .getByRole("button", { name: "Tiêu đề", exact: true })
          .click();
        await page
          .getByRole("textbox", { name: "Nội dung tiêu đề", exact: true })
          .last()
          .fill("Quy trình vệ sinh gốm men lam");

        await toolbar
          .getByRole("button", { name: "Đoạn văn", exact: true })
          .click();
        await page
          .getByRole("textbox", { name: "Nội dung đoạn văn", exact: true })
          .last()
          .fill(
            "Rửa nhẹ sản phẩm bằng nước ấm và khăn mềm để giữ lớp men bền màu theo thời gian.",
          );

        await toolbar
          .getByRole("button", { name: "Danh sách", exact: true })
          .click();
        await page
          .getByRole("textbox", { name: "Mục danh sách 1", exact: true })
          .last()
          .fill("Tránh thay đổi nhiệt độ đột ngột");
        await page
          .getByRole("button", { name: "Thêm mục danh sách", exact: true })
          .last()
          .click();
        await page
          .getByRole("textbox", { name: "Mục danh sách 2", exact: true })
          .last()
          .fill("Để ráo tự nhiên nơi thoáng mát");

        await toolbar
          .getByRole("button", { name: "Hỏi đáp (FAQ)", exact: true })
          .click();
        await page
          .getByRole("textbox", {
            name: "Tiêu đề mục hỏi đáp (tùy chọn)",
            exact: true,
          })
          .last()
          .fill("Câu hỏi thường gặp");
        await page
          .getByRole("textbox", { name: "Câu hỏi", exact: true })
          .last()
          .fill("Sản phẩm có dùng được với máy rửa bát không?");
        await page
          .getByRole("textbox", { name: "Câu trả lời", exact: true })
          .last()
          .fill("Khuyến nghị rửa tay bằng nước ấm để giữ lớp men sáng bóng.");

        const draftPageResp = await clickAndAwaitBff(
          page,
          page.getByRole("button", { name: /^Lưu nháp$/ }).first(),
          "/api/seller/site/pages",
          "POST",
        );
        assert(
          draftPageResp.status() === 201 || draftPageResp.ok(),
          `POST /api/seller/site/pages thất bại: HTTP ${draftPageResp.status()}`,
        );
        await page.waitForURL(/\/seller\/site\/pages\/(?!new)[^/?]+/, {
          timeout: 15_000,
        });
        await page
          .getByRole("button", { name: /^Lưu nháp$/ })
          .first()
          .waitFor({ state: "visible", timeout: 10_000 });

        const pubPageResp = await clickAndAwaitBff(
          page,
          page.getByRole("button", { name: /^Xuất bản$/ }).first(),
          "/publish",
          "POST",
        );
        assert(
          pubPageResp.ok(),
          `POST publish trang huong-dan-bao-quan thất bại: HTTP ${pubPageResp.status()}`,
        );

        // 2. Customize system page "Giới thiệu" (about) -> Publish.
        await waitUserRateHeadroom(sellerTok, 80, seg);
        seg.cap("[Người bán] Tùy chỉnh trang hệ thống Giới thiệu (/about)");
        await gotoPage(page, `${origin}/seller/site/pages`);
        const sysRegion = page.getByRole("region", {
          name: "Trang hệ thống cố định",
          exact: true,
        });
        await sysRegion.waitFor({ state: "visible", timeout: 12_000 });
        await sysRegion
          .getByRole("link", { name: /^(Tùy chỉnh|Chỉnh sửa)$/i })
          .first()
          .click();
        await page.waitForURL(/\/seller\/site\/pages\//, { timeout: 15_000 });

        await page
          .getByRole("textbox", { name: "Tiêu đề trang", exact: true })
          .fill("Về xưởng gốm Bát Tràng");
        const aboutPara = page
          .getByRole("textbox", { name: "Nội dung đoạn văn", exact: true })
          .first();
        if (!(await aboutPara.isVisible({ timeout: 2_000 }).catch(() => false))) {
          await page
            .getByRole("toolbar", { name: "Thêm khối nội dung", exact: true })
            .getByRole("button", { name: "Đoạn văn", exact: true })
            .click();
        }
        await page
          .getByRole("textbox", { name: "Nội dung đoạn văn", exact: true })
          .first()
          .fill(st.aboutStoryText);

        const pubAboutResp = await clickAndAwaitBff(
          page,
          page.getByRole("button", { name: /^Xuất bản$/ }).first(),
          "/publish",
          "POST",
        );
        assert(
          pubAboutResp.ok(),
          `POST publish trang about thất bại: HTTP ${pubAboutResp.status()}`,
        );

        // 3. Open /seller/site?tab=navigation -> add "Bộ sưu tập" & "Bảo quản" header items + 1 footer column.
        await waitUserRateHeadroom(sellerTok, 80, seg);
        seg.cap("[Người bán] Cấu hình Menu điều hướng đầu trang và chân trang");
        await gotoPage(page, `${origin}/seller/site?tab=navigation`);
        await page
          .getByText("Menu đầu trang", { exact: true })
          .waitFor({ state: "visible", timeout: 15_000 });

        const initDefaultNavBtn = page.getByRole("button", {
          name: "Khởi tạo từ mặc định",
          exact: true,
        });
        if (
          await initDefaultNavBtn
            .isVisible({ timeout: 3_000 })
            .catch(() => false)
        ) {
          await initDefaultNavBtn.click();
        }

        // Add header link -> Collection "gom-tuyen-chon" labeled "Bộ sưu tập"
        await page
          .getByRole("button", { name: "Thêm mục menu", exact: true })
          .first()
          .click();
        await radixSelect(
          page,
          page
            .getByRole("combobox", { name: "Loại liên kết", exact: true })
            .last(),
          /^Bộ sưu tập$/,
        );
        await radixSelect(
          page,
          page
            .getByRole("combobox", { name: "Bộ sưu tập đích", exact: true })
            .last(),
          /gom-tuyen-chon/i,
        );
        await page
          .getByRole("textbox", { name: "Tên hiển thị", exact: true })
          .last()
          .fill("Bộ sưu tập");

        // Add header link -> Page "huong-dan-bao-quan" labeled "Bảo quản"
        await page
          .getByRole("button", { name: "Thêm mục menu", exact: true })
          .first()
          .click();
        await radixSelect(
          page,
          page
            .getByRole("combobox", { name: "Loại liên kết", exact: true })
            .last(),
          /^Trang nội dung$/,
        );
        await radixSelect(
          page,
          page
            .getByRole("combobox", { name: "Trang nội dung đích", exact: true })
            .last(),
          /huong-dan-bao-quan/i,
        );
        await page
          .getByRole("textbox", { name: "Tên hiển thị", exact: true })
          .last()
          .fill("Bảo quản");

        // Add 1 footer column
        const addFooterColBtn = page
          .getByRole("button", { name: "Thêm cột chân trang", exact: true })
          .first();
        await addFooterColBtn.scrollIntoViewIfNeeded();
        await addFooterColBtn.click();
        await page
          .getByRole("textbox", { name: "Tiêu đề cột", exact: true })
          .first()
          .fill("Thông tin xưởng");

        // 4. Switch to SEO tab -> fill meta_title, meta_description, upload og_image_url -> Save draft & Publish.
        seg.cap("[Người bán] Thiết lập SEO trang chủ và xuất bản website");
        await page.getByRole("tab", { name: /^Tối ưu tìm kiếm$/i }).first().click();
        const seoTitleInput = page.getByRole("textbox", {
          name: "Tiêu đề tìm kiếm",
          exact: true,
        });
        await seoTitleInput.waitFor({ state: "visible", timeout: 10_000 });
        await seoTitleInput.fill(st.seoMetaTitle);
        await page
          .getByRole("textbox", {
            name: "Mô tả tìm kiếm",
            exact: true,
          })
          .fill(st.seoMetaDesc);

        const ogInput = page.getByRole("textbox", {
          name: "Ảnh chia sẻ (OG Image)",
          exact: true,
        });
        const ogField = ogInput.locator(
          "xpath=ancestor::*[.//input[@type='file']][1]",
        );
        await ogField
          .locator('input[type="file"]')
          .first()
          .setInputFiles(logoImgPath);
        st.seoOgImageUrl = await pollUntil(
          "Ảnh chia sẻ OG Image cập nhật sang /media/shops/<shop_id>/<sha256>",
          async () => {
            const val = (await ogInput.inputValue()).trim();
            return {
              ok: mediaRe.test(val),
              value: val,
              detail: `og_image_url="${val}"`,
            };
          },
          20_000,
          400,
        );

        await saveAndPublishSiteStudio(page, "Xuất bản menu điều hướng và SEO");

        // 5. Verify public /sites/by-host/pages lists both about and huong-dan-bao-quan.
        const siteHostName = new URL(st.siteUrl).hostname;
        const pubPagesRes = await gwJson(
          "GET",
          `/api/v1/sites/by-host/pages?host=${encodeURIComponent(siteHostName)}`,
        );
        const slugs = (pubPagesRes.data?.pages || []).map((p) => p.slug);
        assert(
          pubPagesRes.status === 200 &&
            slugs.includes("about") &&
            slugs.includes("huong-dan-bao-quan"),
          `GET /api/v1/sites/by-host/pages thiếu trang đã xuất bản: HTTP ${pubPagesRes.status} slugs=${JSON.stringify(slugs)}`,
        );

        seg.cap("[Người bán] Đã xuất bản trang nội dung, menu và SEO");
        return `pages=${slugs.join(",")} og=${st.seoOgImageUrl}`;
      },
    },
    {
      id: "s22",
      name: "journey:s22-buyer-verify-wave2-site",
      actor: "buyer",
      title: "Khách kiểm tra SEO, menu mới, bộ sưu tập, trang nội dung và sitemap.xml",
      async fn(page, seg) {
        // 1. Homepage: check SEO meta tags + custom header nav + collection section link.
        seg.cap("[Khách] Mở trang chủ website cửa hàng kiểm tra SEO và menu mới");
        await gotoPage(page, `${st.siteUrl}/`);

        const pageTitle = await page.title();
        assert(
          pageTitle.includes(st.seoMetaTitle),
          `<title> kỳ vọng chứa "${st.seoMetaTitle}", nhận "${pageTitle}"`,
        );
        const metaDesc = await page
          .locator('meta[name="description"]')
          .first()
          .getAttribute("content");
        assert(
          metaDesc === st.seoMetaDesc,
          `<meta name="description"> kỳ vọng "${st.seoMetaDesc}", nhận "${metaDesc}"`,
        );
        const ogImage = await page
          .locator('meta[property="og:image"]')
          .first()
          .getAttribute("content");
        assert(
          Boolean(ogImage && ogImage.endsWith(st.seoOgImageUrl)),
          `meta[property="og:image"] kỳ vọng kết thúc bằng "${st.seoOgImageUrl}", nhận "${ogImage}"`,
        );

        const nav = page
          .getByRole("navigation", { name: "Điều hướng cửa hàng", exact: true })
          .first();
        await nav.waitFor({ state: "visible", timeout: 12_000 });
        await nav
          .getByRole("link", { name: "Bộ sưu tập", exact: true })
          .first()
          .waitFor({ state: "visible", timeout: 10_000 });
        await nav
          .getByRole("link", { name: "Bảo quản", exact: true })
          .first()
          .waitFor({ state: "visible", timeout: 10_000 });

        // Click into "Gốm tuyển chọn" collection from homepage collection section -> /collections/gom-tuyen-chon.
        seg.cap("[Khách] Chọn khối bộ sưu tập “Gốm tuyển chọn” trên trang chủ");
        const colHeading = page
          .getByRole("heading", { name: "Gốm tuyển chọn", exact: true })
          .first();
        await colHeading.scrollIntoViewIfNeeded();
        await colHeading.waitFor({ state: "visible", timeout: 10_000 });
        const colSection = colHeading.locator("xpath=ancestor::section[1]");
        await colSection
          .getByRole("link", { name: /^(Khám phá|Xem tất cả)$/i })
          .first()
          .click();
        await page.waitForURL(/\/collections\/gom-tuyen-chon/, {
          timeout: 15_000,
        });
        await page
          .getByRole("heading", {
            level: 1,
            name: "Gốm tuyển chọn",
            exact: true,
          })
          .waitFor({ state: "visible", timeout: 12_000 });
        await page
          .getByText(st.productName)
          .first()
          .waitFor({ state: "visible", timeout: 12_000 });

        // 2. Smart collection /collections/san-pham-san-hang shows st.productName.
        seg.cap("[Khách] Xem bộ sưu tập tự động “Sản phẩm sẵn hàng”");
        await gotoPage(page, `${st.siteUrl}/collections/san-pham-san-hang`);
        await page
          .getByRole("heading", {
            level: 1,
            name: "Sản phẩm sẵn hàng",
            exact: true,
          })
          .waitFor({ state: "visible", timeout: 12_000 });
        await page
          .getByText(st.productName)
          .first()
          .waitFor({ state: "visible", timeout: 12_000 });

        // 3. Custom content page /pages/huong-dan-bao-quan: check blocks, expand FAQ, 0 <script> inside article.
        seg.cap("[Khách] Mở trang “Hướng dẫn bảo quản” và mở câu hỏi FAQ");
        await gotoPage(page, `${st.siteUrl}/pages/huong-dan-bao-quan`);
        await page
          .getByRole("heading", {
            level: 1,
            name: "Hướng dẫn bảo quản",
            exact: true,
          })
          .waitFor({ state: "visible", timeout: 12_000 });
        await page
          .getByRole("heading", {
            level: 2,
            name: "Quy trình vệ sinh gốm men lam",
            exact: true,
          })
          .waitFor({ state: "visible", timeout: 10_000 });
        await page
          .getByText("Tránh thay đổi nhiệt độ đột ngột")
          .waitFor({ state: "visible", timeout: 10_000 });

        const faqBtn = page
          .getByRole("button", {
            name: "Sản phẩm có dùng được với máy rửa bát không?",
            exact: true,
          })
          .first();
        await faqBtn.scrollIntoViewIfNeeded();
        await faqBtn.click();
        await page
          .getByText(
            "Khuyến nghị rửa tay bằng nước ấm để giữ lớp men sáng bóng.",
          )
          .waitFor({ state: "visible", timeout: 10_000 });

        const customScripts = await page.locator("article script").count();
        assert(
          customScripts === 0,
          `Trang nội dung không được phép chứa thẻ <script> trong <article> (thấy ${customScripts})`,
        );

        // 4. System page /about renders customized story instead of default SiteInfoView.
        seg.cap("[Khách] Kiểm tra trang Giới thiệu (/about) đã thay bằng nội dung tùy chỉnh");
        await gotoPage(page, `${st.siteUrl}/about`);
        await page
          .getByRole("heading", {
            level: 1,
            name: "Về xưởng gốm Bát Tràng",
            exact: true,
          })
          .waitFor({ state: "visible", timeout: 12_000 });
        await page
          .getByText(st.aboutStoryText)
          .waitFor({ state: "visible", timeout: 10_000 });
        const aboutScripts = await page.locator("article script").count();
        assert(
          aboutScripts === 0,
          `Trang /about không được phép chứa thẻ <script> trong <article> (thấy ${aboutScripts})`,
        );

        // 5. Verify /sitemap.xml includes both collections and custom page.
        seg.cap("[Khách] Kiểm tra sitemap.xml chứa bộ sưu tập và trang nội dung mới");
        const smRes = await page.request.get(`${st.siteUrl}/sitemap.xml`);
        assert(
          smRes.status() === 200,
          `GET ${st.siteUrl}/sitemap.xml trả HTTP ${smRes.status()}, mong đợi 200`,
        );
        const smXml = await smRes.text();
        for (const expectedPath of [
          "/collections/gom-tuyen-chon",
          "/collections/san-pham-san-hang",
          "/pages/huong-dan-bao-quan",
        ]) {
          assert(
            smXml.includes(expectedPath),
            `sitemap.xml thiếu đường dẫn ${expectedPath}`,
          );
        }

        seg.cap("[Khách] Xác minh trọn vẹn tính năng Đợt 2 trên website cửa hàng");
        return "seo=ok nav=ok collections=2 pages=about,huong-dan-bao-quan sitemap=ok";
      },
    },
  ];

  // If an earlier journey step fails, fail fast on dependent steps instead of cascading timeouts.
  let failedStepId = null;

  const flows = STEP_DEFS.map((step) => ({
    name: step.name,
    fn: async () => {
      if (failedStepId) {
        throw new Error(
          `Dừng chuỗi vì bước trước (${failedStepId}) đã thất bại`,
        );
      }
      const ctx = await getActorContext(step.actor);
      const page = await ctx.newPage();
      const seg = new Seg(step.id, step.title, recordVideo);
      let note = "";
      try {
        note = await step.fn(page, seg);
      } catch (err) {
        failedStepId = step.id;
        seg.cap(
          `[LỖI] ${step.title}: ${String(err?.message || err).slice(0, 90)}`,
        );
        if (recordVideo) {
          await page
            .screenshot({
              path: path.join(videoDir, `fail-${step.id}.png`),
              fullPage: false,
            })
            .catch(() => {});
        }
        throw err;
      } finally {
        const totalSec = (Date.now() - seg.t0) / 1000;
        const vidObj = recordVideo ? page.video() : null;
        await page.close().catch(() => {});
        if (vidObj) {
          const vidPath = await vidObj.path().catch(() => null);
          if (vidPath && fs.existsSync(vidPath)) {
            const base = path.join(videoDir, step.id);
            fs.renameSync(vidPath, `${base}.webm`);
            fs.writeFileSync(`${base}.srt`, seg.srt(totalSec));
          }
        }
      }
      return note;
    },
  }));

  const cleanup = async () => {
    for (const c of Object.values(ctxs)) {
      await c.close().catch(() => {});
    }
    fs.rmSync(tmpMediaDir, { recursive: true, force: true });
  };

  return { flows, cleanup };
}
