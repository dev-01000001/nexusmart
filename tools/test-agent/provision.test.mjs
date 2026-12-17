import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_STOCK,
  DEFAULT_SUBDOMAIN,
  SHOP_NAME,
  TEST_AGENT_EMAIL_DOMAIN,
  buildAccountSpecs,
  discoverSeedImages,
  extractResetToken,
  generateStrongPassword,
  loadOrCreateAccountsFile,
  pickImageKey,
  provisionTestAgent,
} from "./provision.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PROVISION_SCRIPT = resolve(__dirname, "provision.mjs");

const CREATABLE_STAFF_ROLES = new Set(["admin", "moderator", "cskh", "accountant", "ops"]);

function createTinyWebp(label) {
  // Valid minimal RIFF/WEBP payload unique per label for deterministic SHA-256 media URLs.
  return Buffer.concat([Buffer.from("RIFF\x1a\x00\x00\x00WEBPVP8 "), Buffer.from(label, "utf8")]);
}

function createTempImageCache() {
  const dir = mkdtempSync(join(tmpdir(), "nm-test-agent-img-"));
  for (const sub of ["apparel", "bep-nho", "do-da", "giay-do"]) {
    mkdirSync(join(dir, sub), { recursive: true });
  }
  writeFileSync(join(dir, "apparel/logo.webp"), createTinyWebp("apparel-logo"));
  writeFileSync(join(dir, "apparel/banner.webp"), createTinyWebp("apparel-banner"));
  writeFileSync(join(dir, "apparel/ao-thun-1.webp"), createTinyWebp("ao-thun-1"));
  writeFileSync(join(dir, "apparel/ao-polo-1.webp"), createTinyWebp("ao-polo-1"));
  writeFileSync(join(dir, "bep-nho/binh-giu-nhiet.webp"), createTinyWebp("binh-giu-nhiet"));
  writeFileSync(join(dir, "bep-nho/am-sieu-toc.webp"), createTinyWebp("am-sieu-toc"));
  writeFileSync(join(dir, "do-da/tui-vai.webp"), createTinyWebp("tui-vai"));
  writeFileSync(join(dir, "giay-do/so-tay.webp"), createTinyWebp("so-tay"));
  return dir;
}

function readRequestBody(req) {
  return new Promise((resolveBody, rejectBody) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolveBody(Buffer.concat(chunks)));
    req.on("error", rejectBody);
  });
}

function sendJson(res, status, payload) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(payload));
}

/**
 * Starts paired mock HTTP servers simulating Gateway REST API + Mailpit API.
 */
async function startMockPlatform({
  adminEmail = "bootstrap-admin@nexusmart.local",
  adminPassword = "BootstrapSuperSecret#2026!",
  siteRootDomain = "nexusmartai.store",
  codEnabled = true,
  initialShopCarriers = ["ghn", "ghtk"],
} = {}) {
  let seq = 1;
  const nextId = (prefix) => `${prefix}-${String(seq++).padStart(4, "0")}`;

  const state = {
    users: new Map(), // id -> user record (includes _password)
    usersByEmail: new Map(), // email -> user record
    tokens: new Map(), // accessToken -> userId
    addressesByUser: new Map(), // userId -> address[]
    shops: new Map(), // shopId -> shop
    shippingSettingsByShop: new Map(), // shopId -> settings
    products: new Map(), // prodId -> product
    sitesByShop: new Map(), // shopId -> { site, publishedConfig }
    otpsByEmail: new Map(), // email -> otp
    phoneOtpsByUser: new Map(), // userId -> otp
    resetTokens: new Map(), // token -> { userId, used }
    mailMessages: [], // Mailpit messages
    issuedSecrets: {
      passwords: new Set([adminPassword]),
      otps: new Set(),
      resetTokens: new Set(),
      accessTokens: new Set(),
    },
    counts: {
      register: 0,
      verifyOtp: 0,
      resendOtp: 0,
      phoneOtp: 0,
      phoneVerify: 0,
      createAddress: 0,
      registerShop: 0,
      reviewShop: 0,
      updatePickupAddress: 0,
      updateShippingSettings: 0,
      uploadMedia: 0,
      createProduct: 0,
      reviewProduct: 0,
      saveSiteDraft: 0,
      publishSite: 0,
      createStaff: 0,
      forgotPassword: 0,
      resetPassword: 0,
      login: 0,
    },
  };

  const bootstrapUser = {
    id: "user-bootstrap-0001",
    full_name: "Siêu quản trị Bootstrap",
    email: adminEmail.toLowerCase(),
    phone: "0900000001",
    role: "super_admin",
    status: "ACTIVE",
    shop_id: "",
    phone_verified: true,
    _password: adminPassword,
  };
  state.users.set(bootstrapUser.id, bootstrapUser);
  state.usersByEmail.set(bootstrapUser.email, bootstrapUser);

  const categories = [
    { id: "cat-root-1", slug: "thoi-trang", name: "Thời trang", parent_id: "" },
    { id: "cat-leaf-1", slug: "cotton-compact", name: "Cotton Compact 220gsm", parent_id: "cat-root-1" },
    { id: "cat-leaf-2", slug: "polo-pique", name: "Polo Pique", parent_id: "cat-root-1" },
    { id: "cat-leaf-3", slug: "coc-ly-binh-nuoc-gom-su", name: "Cốc, ly & Bình nước", parent_id: "cat-root-1" },
    { id: "cat-leaf-4", slug: "am-sieu-toc-binh-thuy-dien", name: "Ấm siêu tốc", parent_id: "cat-root-1" },
    { id: "cat-leaf-5", slug: "tui-xach-tui-tote-da", name: "Túi xách & Túi tote", parent_id: "cat-root-1" },
    { id: "cat-leaf-6", slug: "so-ke-hoach-so-ghi-chep", name: "Sổ ghi chép", parent_id: "cat-root-1" },
  ];

  const siteTemplates = [
    {
      id: "tpl-minimal-fashion",
      slug: "minimal-fashion",
      config: {
        schema_version: 2,
        template_id: "minimal-fashion",
        theme: { radius: "md", density: "balanced" },
        layout: {
          archetype: "minimal-fashion",
          header_style: "minimal-split",
          footer_style: "minimal-row",
          container_width: "standard",
          card_style: "minimal",
          slots: { search: true, chat: true, assistant: true },
        },
        pages: {
          catalog: { layout: "minimal-gallery", columns: 4, show_filters: true, show_search: true },
          pdp: { layout: "classic-split", gallery_style: "thumbnails", show_vouchers: true },
          cart: { layout: "split-summary", show_vouchers: true },
          info: { layout: "split-hero" },
        },
      },
    },
  ];

  const pushMail = ({ to, subject, text }) => {
    const id = nextId("mail");
    state.mailMessages.unshift({
      ID: id,
      To: [{ Address: to }],
      Subject: subject,
      Snippet: text.slice(0, 120),
      Text: text,
      HTML: `<p>${text.replace(/&/g, "&amp;")}</p>`,
      Created: new Date().toISOString(),
    });
  };

  const publicUser = (u) => ({
    id: u.id,
    full_name: u.full_name,
    email: u.email,
    phone: u.phone,
    role: u.role,
    status: u.status,
    shop_id: u.shop_id || "",
    phone_verified: Boolean(u.phone_verified),
  });

  const authUser = (req) => {
    const hdr = String(req.headers.authorization || "");
    if (!hdr.startsWith("Bearer ")) return null;
    const tok = hdr.slice(7).trim();
    const uid = state.tokens.get(tok);
    return uid ? state.users.get(uid) || null : null;
  };

  const issueToken = (u) => {
    const tok = `jwt-${u.id}-${crypto.randomBytes(12).toString("hex")}`;
    state.tokens.set(tok, u.id);
    state.issuedSecrets.accessTokens.add(tok);
    return tok;
  };

  const gatewayServer = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const method = req.method;
    const path = url.pathname;
    const rawBuf = await readRequestBody(req);
    const parseJson = () => (rawBuf.length > 0 ? JSON.parse(rawBuf.toString("utf8")) : {});

    // --- Auth ---
    if (method === "POST" && path === "/api/v1/auth/login") {
      state.counts.login += 1;
      const body = parseJson();
      const email = String(body.email || "").trim().toLowerCase();
      const u = state.usersByEmail.get(email);
      if (!u || u._password !== body.password || u.status !== "ACTIVE") {
        return sendJson(res, 401, { error: { code: "UNAUTHENTICATED", message: "invalid credentials" } });
      }
      const accessToken = issueToken(u);
      return sendJson(res, 200, {
        access_token: accessToken,
        refresh_token: `ref-${crypto.randomBytes(8).toString("hex")}`,
        user: publicUser(u),
      });
    }

    if (method === "POST" && path === "/api/v1/auth/register") {
      state.counts.register += 1;
      const body = parseJson();
      const email = String(body.email || "").trim().toLowerCase();
      if (!body.password || body.password.length < 8) {
        return sendJson(res, 400, { error: { code: "INVALID_ARGUMENT", message: "password too short" } });
      }
      if (state.usersByEmail.has(email)) {
        return sendJson(res, 409, { error: { code: "ALREADY_EXISTS", message: "email already registered" } });
      }
      const user = {
        id: nextId("usr"),
        full_name: body.full_name,
        email,
        phone: body.phone || "",
        role: "buyer",
        status: "PENDING_VERIFICATION",
        shop_id: "",
        phone_verified: false,
        _password: body.password,
      };
      state.users.set(user.id, user);
      state.usersByEmail.set(email, user);
      state.issuedSecrets.passwords.add(body.password);
      const otp = String(crypto.randomInt(100000, 999999));
      state.otpsByEmail.set(email, otp);
      state.issuedSecrets.otps.add(otp);
      pushMail({
        to: email,
        subject: "NexusMart - Mã xác thực tài khoản",
        text: `Mã xác thực của bạn là: ${otp}`,
      });
      return sendJson(res, 201, { user: publicUser(user) });
    }

    if (method === "POST" && path === "/api/v1/auth/verify-otp") {
      state.counts.verifyOtp += 1;
      const body = parseJson();
      const email = String(body.email || "").trim().toLowerCase();
      const u = state.usersByEmail.get(email);
      if (!u || state.otpsByEmail.get(email) !== body.otp) {
        return sendJson(res, 400, { error: { code: "INVALID_ARGUMENT", message: "invalid otp" } });
      }
      u.status = "ACTIVE";
      state.otpsByEmail.delete(email);
      return sendJson(res, 200, { verified: true });
    }

    if (method === "POST" && path === "/api/v1/auth/forgot-password") {
      state.counts.forgotPassword += 1;
      const body = parseJson();
      const email = String(body.email || "").trim().toLowerCase();
      const u = state.usersByEmail.get(email);
      if (u && u.status === "ACTIVE") {
        const tok = crypto.randomBytes(24).toString("base64url");
        state.resetTokens.set(tok, { userId: u.id, used: false });
        state.issuedSecrets.resetTokens.add(tok);
        pushMail({
          to: email,
          subject: "NexusMart - Đặt lại mật khẩu tài khoản",
          text: `Truy cập liên kết: https://${siteRootDomain}/reset-password?token=${encodeURIComponent(tok)}`,
        });
      }
      return sendJson(res, 200, { sent: true });
    }

    if (method === "POST" && path === "/api/v1/auth/reset-password") {
      state.counts.resetPassword += 1;
      const body = parseJson();
      const rec = state.resetTokens.get(body.token);
      if (!rec || rec.used) {
        return sendJson(res, 400, { error: { code: "INVALID_ARGUMENT", message: "invalid reset token" } });
      }
      if (!body.new_password || body.new_password.length < 8) {
        return sendJson(res, 400, { error: { code: "INVALID_ARGUMENT", message: "weak password" } });
      }
      const u = state.users.get(rec.userId);
      u._password = body.new_password;
      rec.used = true;
      state.issuedSecrets.passwords.add(body.new_password);
      return sendJson(res, 200, { ok: true });
    }

    // --- Public shipping / payment / site / templates ---
    if (method === "GET" && path === "/api/v1/shipping/provinces") {
      return sendJson(res, 200, {
        provinces: [
          { code: "01", name: "Thành phố Hà Nội" },
          { code: "79", name: "Thành phố Hồ Chí Minh" },
        ],
      });
    }
    if (method === "GET" && path === "/api/v1/shipping/provinces/01/wards") {
      return sendJson(res, 200, {
        wards: [
          { code: "00001", name: "Phường Hoàn Kiếm" },
          { code: "00002", name: "Phường Cầu Giấy" },
        ],
      });
    }
    if (method === "GET" && path === "/api/v1/payment-methods") {
      return sendJson(res, 200, {
        methods: [
          { method: "COD", enabled: codEnabled, min_order_vnd: 10000, max_order_vnd: 5000000 },
        ],
      });
    }
    if (method === "GET" && path === "/api/v1/site-templates") {
      return sendJson(res, 200, { templates: siteTemplates });
    }
    if (method === "GET" && path === "/api/v1/sites/by-host") {
      const host = String(url.searchParams.get("host") || "").trim().toLowerCase();
      for (const entry of state.sitesByShop.values()) {
        if (entry.site.status === "PUBLISHED" && entry.site.primary_host === host) {
          return sendJson(res, 200, {
            site: { ...entry.site, config: entry.publishedConfig },
          });
        }
      }
      return sendJson(res, 404, { error: { code: "NOT_FOUND" } });
    }

    // --- Authenticated routes ---
    const caller = authUser(req);
    if (!caller) {
      return sendJson(res, 401, { error: { code: "UNAUTHENTICATED" } });
    }

    if (method === "GET" && path === "/api/v1/users/me") {
      return sendJson(res, 200, { user: publicUser(caller) });
    }
    if (method === "POST" && path === "/api/v1/users/me/phone/otp") {
      state.counts.phoneOtp += 1;
      const otp = String(crypto.randomInt(100000, 999999));
      state.phoneOtpsByUser.set(caller.id, otp);
      state.issuedSecrets.otps.add(otp);
      pushMail({
        to: caller.email,
        subject: "NexusMart - Mã xác thực số điện thoại",
        text: `Mã OTP xác thực số điện thoại: ${otp}`,
      });
      return sendJson(res, 200, { sent: true });
    }
    if (method === "POST" && path === "/api/v1/users/me/phone/verify") {
      state.counts.phoneVerify += 1;
      const body = parseJson();
      if (state.phoneOtpsByUser.get(caller.id) !== body.otp) {
        return sendJson(res, 400, { error: { code: "INVALID_ARGUMENT", message: "invalid phone otp" } });
      }
      caller.phone_verified = true;
      state.phoneOtpsByUser.delete(caller.id);
      return sendJson(res, 200, { verified: true });
    }

    if (method === "GET" && path === "/api/v1/users/me/addresses") {
      return sendJson(res, 200, { addresses: state.addressesByUser.get(caller.id) || [] });
    }
    if (method === "POST" && path === "/api/v1/users/me/addresses") {
      state.counts.createAddress += 1;
      const body = parseJson();
      const addr = { id: nextId("addr"), ...body };
      const list = state.addressesByUser.get(caller.id) || [];
      list.push(addr);
      state.addressesByUser.set(caller.id, list);
      return sendJson(res, 201, { address: addr });
    }

    if (method === "POST" && path === "/api/v1/shops/register") {
      state.counts.registerShop += 1;
      const body = parseJson();
      const dup = [...state.shops.values()].find(
        (s) => s.owner_user_id === caller.id || s.slug === body.slug
      );
      if (dup) {
        return sendJson(res, 409, { error: { code: "ALREADY_EXISTS" } });
      }
      const shop = {
        id: nextId("shop"),
        owner_user_id: caller.id,
        name: body.name,
        slug: body.slug,
        description: body.description,
        pickup_address_id: body.pickup_address_id,
        contact_phone: body.contact_phone,
        business_license_doc: body.business_license_doc,
        status: "PENDING",
        vacation_mode: false,
      };
      state.shops.set(shop.id, shop);
      state.shippingSettingsByShop.set(shop.id, {
        shop_id: shop.id,
        enabled_carrier_codes: [...initialShopCarriers],
        default_weight_grams: 500,
        default_length_cm: 25,
        default_width_cm: 20,
        default_height_cm: 10,
        free_ship_enabled: false,
      });
      return sendJson(res, 201, { shop });
    }

    // --- Seller routes ---
    if (path.startsWith("/api/v1/seller/")) {
      if (caller.role !== "seller" || !caller.shop_id) {
        return sendJson(res, 403, { error: { code: "PERMISSION_DENIED" } });
      }
      const shop = state.shops.get(caller.shop_id);

      if (method === "PATCH" && path === "/api/v1/seller/shop/pickup-address") {
        state.counts.updatePickupAddress += 1;
        const body = parseJson();
        shop.pickup_address_id = body.address_id;
        return sendJson(res, 200, { shop });
      }
      if (method === "GET" && path === "/api/v1/seller/shipping-settings") {
        return sendJson(res, 200, { settings: state.shippingSettingsByShop.get(shop.id) });
      }
      if (method === "PUT" && path === "/api/v1/seller/shipping-settings") {
        state.counts.updateShippingSettings += 1;
        const body = parseJson();
        const next = { shop_id: shop.id, ...body };
        state.shippingSettingsByShop.set(shop.id, next);
        return sendJson(res, 200, { settings: next, warnings: [], disabled_carrier_codes: [] });
      }
      if (method === "POST" && path === "/api/v1/seller/media") {
        state.counts.uploadMedia += 1;
        const digest = crypto.createHash("sha256").update(rawBuf).digest("hex").slice(0, 16);
        const ct = String(req.headers["content-type"] || "image/webp");
        const ext = ct.includes("png") ? "png" : ct.includes("jpeg") ? "jpg" : "webp";
        return sendJson(res, 201, {
          media: { url: `/media/shops/${shop.id}/${digest}.${ext}` },
        });
      }
      if (method === "GET" && path === "/api/v1/seller/products") {
        const items = [...state.products.values()].filter((p) => p.shop_id === shop.id);
        return sendJson(res, 200, { items, total: items.length, page: 1, page_size: 100 });
      }
      if (method === "POST" && path === "/api/v1/seller/products") {
        state.counts.createProduct += 1;
        const body = parseJson();
        const prod = {
          id: nextId("prod"),
          shop_id: shop.id,
          category_id: body.category_id,
          name: body.name,
          slug: body.slug,
          description: body.description,
          images: body.images || [],
          status: "PENDING",
          skus: (body.skus || []).map((s) => ({ id: nextId("sku"), is_active: true, ...s })),
        };
        state.products.set(prod.id, prod);
        return sendJson(res, 201, { product: prod });
      }
      if (method === "GET" && path === "/api/v1/seller/site") {
        const entry = state.sitesByShop.get(shop.id);
        if (!entry) return sendJson(res, 404, { error: { code: "NOT_FOUND" } });
        return sendJson(res, 200, { site: entry.site });
      }
      if (method === "PUT" && path === "/api/v1/seller/site/draft") {
        state.counts.saveSiteDraft += 1;
        const body = parseJson();
        const prev = state.sitesByShop.get(shop.id);
        const sub = String(body.subdomain || "").trim().toLowerCase();
        const site = {
          id: prev?.site?.id || nextId("site"),
          shop_id: shop.id,
          subdomain: sub,
          primary_host: `${sub}.${siteRootDomain}`,
          status: prev?.site?.status || "DRAFT",
          config: body.config,
        };
        state.sitesByShop.set(shop.id, { site, publishedConfig: prev?.publishedConfig || null });
        return sendJson(res, 200, { site });
      }
      if (method === "POST" && path === "/api/v1/seller/site/publish") {
        state.counts.publishSite += 1;
        const entry = state.sitesByShop.get(shop.id);
        entry.site.status = "PUBLISHED";
        entry.publishedConfig = structuredClone(entry.site.config);
        return sendJson(res, 200, { site: entry.site });
      }
    }

    // --- Admin routes ---
    if (path.startsWith("/api/v1/admin/")) {
      if (caller.role !== "super_admin") {
        return sendJson(res, 403, { error: { code: "PERMISSION_DENIED" } });
      }
      if (method === "GET" && path === "/api/v1/admin/users") {
        const q = String(url.searchParams.get("query") || "").trim().toLowerCase();
        const items = [...state.users.values()]
          .filter((u) => !q || u.email.includes(q) || u.full_name.toLowerCase().includes(q))
          .map(publicUser);
        return sendJson(res, 200, { items, total: items.length });
      }
      if (method === "POST" && path === "/api/v1/admin/staff") {
        state.counts.createStaff += 1;
        const body = parseJson();
        if (body.password !== undefined || body.temporary_password !== undefined) {
          return sendJson(res, 400, {
            error: { code: "INVALID_ARGUMENT", message: "password field is not accepted" },
          });
        }
        if (!CREATABLE_STAFF_ROLES.has(String(body.role || "").toLowerCase())) {
          return sendJson(res, 400, {
            error: { code: "INVALID_ARGUMENT", message: "role must be admin, moderator, cskh, accountant, or ops" },
          });
        }
        const email = String(body.email || "").trim().toLowerCase();
        if (state.usersByEmail.has(email)) {
          return sendJson(res, 409, { error: { code: "ALREADY_EXISTS" } });
        }
        const staff = {
          id: nextId("staff"),
          full_name: body.full_name,
          email,
          phone: body.phone || "",
          role: body.role.toLowerCase(),
          status: "ACTIVE",
          shop_id: "",
          phone_verified: false,
          _password: crypto.randomBytes(24).toString("hex"),
        };
        state.users.set(staff.id, staff);
        state.usersByEmail.set(email, staff);
        const tok = crypto.randomBytes(24).toString("base64url");
        state.resetTokens.set(tok, { userId: staff.id, used: false });
        state.issuedSecrets.resetTokens.add(tok);
        pushMail({
          to: email,
          subject: "NexusMart - Đặt lại mật khẩu tài khoản",
          text: `Xin chào ${staff.full_name},\nVui lòng đặt mật khẩu tại:\nhttps://${siteRootDomain}/reset-password?token=${encodeURIComponent(tok)}`,
        });
        return sendJson(res, 201, { user: publicUser(staff), password_reset_sent: true });
      }
      if (method === "GET" && path === "/api/v1/admin/categories") {
        return sendJson(res, 200, { categories });
      }
      if (method === "GET" && path === "/api/v1/admin/shops") {
        const items = [...state.shops.values()];
        return sendJson(res, 200, { items, total: items.length, page: 1, page_size: 100 });
      }
      if (method === "GET" && path === "/api/v1/admin/carriers") {
        return sendJson(res, 200, {
          carriers: [
            { carrier_code: "ghn", name: "GHN", enabled: true },
            { carrier_code: "ghtk", name: "GHTK", enabled: true },
            { carrier_code: "disabled_carrier", name: "Disabled", enabled: false },
          ],
        });
      }
      const shopReviewMatch = path.match(/^\/api\/v1\/admin\/shops\/([^/]+)\/review$/);
      if (method === "POST" && shopReviewMatch) {
        state.counts.reviewShop += 1;
        const shop = state.shops.get(shopReviewMatch[1]);
        if (!shop) return sendJson(res, 404, { error: { code: "NOT_FOUND" } });
        shop.status = "ACTIVE";
        const owner = state.users.get(shop.owner_user_id);
        owner.role = "seller";
        owner.shop_id = shop.id;
        return sendJson(res, 200, { shop });
      }
      const prodReviewMatch = path.match(/^\/api\/v1\/admin\/products\/([^/]+)\/review$/);
      if (method === "POST" && prodReviewMatch) {
        state.counts.reviewProduct += 1;
        const prod = state.products.get(prodReviewMatch[1]);
        if (!prod) return sendJson(res, 404, { error: { code: "NOT_FOUND" } });
        prod.status = "APPROVED";
        return sendJson(res, 200, { product: prod });
      }
    }

    return sendJson(res, 404, { error: { code: "NOT_FOUND", message: `${method} ${path}` } });
  });

  const mailpitServer = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (req.method === "GET" && url.pathname === "/api/v1/messages") {
      return sendJson(res, 200, {
        messages: state.mailMessages.map(({ ID, To, Subject, Snippet, Created }) => ({
          ID,
          To,
          Subject,
          Snippet,
          Created,
        })),
      });
    }
    const msgMatch = url.pathname.match(/^\/api\/v1\/message\/([^/]+)$/);
    if (req.method === "GET" && msgMatch) {
      const msg = state.mailMessages.find((m) => m.ID === msgMatch[1]);
      if (!msg) return sendJson(res, 404, { error: "not found" });
      return sendJson(res, 200, msg);
    }
    return sendJson(res, 404, { error: "not found" });
  });

  await new Promise((resolveListen, rejectListen) => {
    gatewayServer.on("error", rejectListen);
    gatewayServer.listen(0, "127.0.0.1", resolveListen);
  });
  await new Promise((resolveListen, rejectListen) => {
    mailpitServer.on("error", rejectListen);
    mailpitServer.listen(0, "127.0.0.1", resolveListen);
  });

  return {
    gatewayUrl: `http://127.0.0.1:${gatewayServer.address().port}`,
    mailpitUrl: `http://127.0.0.1:${mailpitServer.address().port}`,
    state,
    adminEmail,
    adminPassword,
    async close() {
      await Promise.all([
        new Promise((r) => gatewayServer.close(r)),
        new Promise((r) => mailpitServer.close(r)),
      ]);
    },
  };
}

function runProvisionCli(env) {
  return new Promise((resolveProc, rejectProc) => {
    const child = spawn(
      process.execPath,
      ["--no-warnings=MODULE_TYPELESS_PACKAGE_JSON", PROVISION_SCRIPT],
      { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] }
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => {
      stdout += d.toString("utf8");
    });
    child.stderr.on("data", (d) => {
      stderr += d.toString("utf8");
    });
    child.on("error", rejectProc);
    child.on("close", (code) => resolveProc({ code, stdout, stderr }));
  });
}

test("provision CLI: creates all accounts/shop/6 products/site, is idempotent on rerun, writes 0600 file, and never leaks secrets", async () => {
  const imageDir = createTempImageCache();
  const outDir = mkdtempSync(join(tmpdir(), "nm-test-agent-out-"));
  const accountsFile = join(outDir, "accounts.json");
  const mock = await startMockPlatform();

  try {
    const env = {
      GATEWAY_URL: mock.gatewayUrl,
      MAILPIT_URL: mock.mailpitUrl,
      SITE_ROOT_DOMAIN: "nexusmartai.store",
      ADMIN_BOOTSTRAP_EMAIL: mock.adminEmail,
      ADMIN_BOOTSTRAP_PASSWORD: mock.adminPassword,
      SEED_IMAGE_DIR: imageDir,
      TEST_AGENT_ACCOUNTS_FILE: accountsFile,
      TEST_AGENT_SUBDOMAIN: DEFAULT_SUBDOMAIN,
    };

    // --- Run 1 ---
    const run1 = await runProvisionCli(env);
    assert.equal(run1.code, 0, `run 1 failed (stderr=${run1.stderr}, stdout=${run1.stdout})`);

    // File permissions 0600 + no lingering .tmp files.
    const stat1 = statSync(accountsFile);
    assert.equal(stat1.mode & 0o777, 0o600, "accounts file must have mode 0600");
    assert.deepEqual(
      readdirSync(outDir).filter((f) => f.endsWith(".tmp")),
      [],
      "atomic write must not leave .tmp files"
    );

    const accounts1 = JSON.parse(readFileSync(accountsFile, "utf8"));
    assert.equal(accounts1.length, 8);
    assert.deepEqual(
      accounts1.map((a) => a.email),
      [
        `seller@${TEST_AGENT_EMAIL_DOMAIN}`,
        `buyer1@${TEST_AGENT_EMAIL_DOMAIN}`,
        `buyer2@${TEST_AGENT_EMAIL_DOMAIN}`,
        `admin@${TEST_AGENT_EMAIL_DOMAIN}`,
        `moderator@${TEST_AGENT_EMAIL_DOMAIN}`,
        `cskh@${TEST_AGENT_EMAIL_DOMAIN}`,
        `accountant@${TEST_AGENT_EMAIL_DOMAIN}`,
        `ops@${TEST_AGENT_EMAIL_DOMAIN}`,
      ]
    );
    assert.ok(!accounts1.some((a) => a.role === "super_admin"), "super_admin must not be created");

    const byEmail1 = new Map(accounts1.map((a) => [a.email, a]));
    assert.equal(byEmail1.get(`seller@${TEST_AGENT_EMAIL_DOMAIN}`).vai, "Người bán");
    assert.equal(byEmail1.get(`seller@${TEST_AGENT_EMAIL_DOMAIN}`).login, "https://nexusmartai.store/login");
    assert.equal(
      byEmail1.get(`buyer1@${TEST_AGENT_EMAIL_DOMAIN}`).login,
      "https://thu-nghiem.nexusmartai.store/login"
    );
    assert.equal(
      byEmail1.get(`buyer2@${TEST_AGENT_EMAIL_DOMAIN}`).login,
      "https://thu-nghiem.nexusmartai.store/login"
    );
    assert.equal(byEmail1.get(`admin@${TEST_AGENT_EMAIL_DOMAIN}`).login, "https://nexusmartai.store/login");

    const seenPw = new Set();
    for (const acct of accounts1) {
      assert.equal(typeof acct.password, "string");
      assert.ok(acct.password.length >= 20, `password for ${acct.email} must be >= 20 chars`);
      assert.ok(!seenPw.has(acct.password), "passwords must be unique per account");
      seenPw.add(acct.password);
    }

    // Verify backend state after run 1.
    assert.equal(mock.state.users.size, 9); // bootstrap + 8 created
    assert.equal(mock.state.shops.size, 1);
    const [shop] = mock.state.shops.values();
    assert.equal(shop.name, SHOP_NAME);
    assert.equal(shop.slug, DEFAULT_SUBDOMAIN);
    assert.equal(shop.status, "ACTIVE");
    assert.ok(shop.pickup_address_id, "shop must have pickup_address_id");

    const siteEntry = mock.state.sitesByShop.get(shop.id);
    assert.equal(siteEntry?.site?.status, "PUBLISHED");
    assert.equal(siteEntry?.site?.subdomain, DEFAULT_SUBDOMAIN);

    const prods = [...mock.state.products.values()];
    assert.equal(prods.length, 6);
    assert.ok(prods.every((p) => p.status === "APPROVED"), "all 6 products must be APPROVED");
    assert.ok(prods.every((p) => p.name.toLowerCase().includes("thử nghiệm")));
    assert.ok(
      prods.every(
        (p) =>
          p.images.length > 0 &&
          p.images.every((img) => img.startsWith(`/media/shops/${shop.id}/`))
      )
    );
    for (const p of prods) {
      for (const sku of p.skus) {
        assert.equal(sku.stock, DEFAULT_STOCK);
        assert.ok(Number.isInteger(sku.price_vnd) && sku.price_vnd > 0);
      }
    }
    const variantProducts = prods.filter(
      (p) => p.skus.length >= 4 && p.skus.every((s) => s.attributes?.color && s.attributes?.size)
    );
    assert.equal(variantProducts.length, 2, "must have 2 products with color + size variants");

    for (const email of [`buyer1@${TEST_AGENT_EMAIL_DOMAIN}`, `buyer2@${TEST_AGENT_EMAIL_DOMAIN}`]) {
      const buyer = mock.state.usersByEmail.get(email);
      assert.equal(buyer.phone_verified, true, `${email} must have verified phone`);
      const addrs = mock.state.addressesByUser.get(buyer.id) || [];
      assert.equal(addrs.length, 1);
      assert.equal(addrs[0].province_name, "Thành phố Hà Nội");
      assert.equal(addrs[0].is_default, true);
    }

    assert.equal(mock.state.counts.createStaff, 5);
    assert.equal(mock.state.counts.resetPassword, 5);

    // Zero secret leakage in stdout/stderr (passwords, OTPs, reset tokens, reset links, JWTs).
    const combined1 = `${run1.stdout}\n${run1.stderr}`;
    for (const pw of mock.state.issuedSecrets.passwords) {
      assert.ok(!combined1.includes(pw), "stdout/stderr must never contain any password");
    }
    for (const otp of mock.state.issuedSecrets.otps) {
      assert.ok(!combined1.includes(otp), "stdout/stderr must never contain any OTP");
    }
    for (const tok of mock.state.issuedSecrets.resetTokens) {
      assert.ok(!combined1.includes(tok), "stdout/stderr must never contain any reset token");
    }
    for (const jwt of mock.state.issuedSecrets.accessTokens) {
      assert.ok(!combined1.includes(jwt), "stdout/stderr must never contain any access token");
    }
    assert.ok(!combined1.includes("/reset-password?token="), "stdout/stderr must never log reset links");
    assert.ok(combined1.includes(`seller@${TEST_AGENT_EMAIL_DOMAIN}`));
    assert.ok(combined1.includes("created"));
    assert.ok(combined1.includes(shop.id));
    assert.ok(combined1.includes("approved=6"));

    // --- Run 2 (idempotency check) ---
    const countsBeforeRun2 = { ...mock.state.counts };
    const run2 = await runProvisionCli(env);
    assert.equal(run2.code, 0, `run 2 failed (stderr=${run2.stderr}, stdout=${run2.stdout})`);

    // Accounts file unchanged (same passwords, still 0600).
    assert.equal(statSync(accountsFile).mode & 0o777, 0o600);
    const accounts2 = JSON.parse(readFileSync(accountsFile, "utf8"));
    assert.deepEqual(accounts2, accounts1, "rerun must reuse existing passwords without changing them");

    // Zero duplicate creations or redundant mutations.
    assert.equal(mock.state.users.size, 9);
    assert.equal(mock.state.shops.size, 1);
    assert.equal(mock.state.products.size, 6);
    for (const key of [
      "register",
      "verifyOtp",
      "phoneOtp",
      "phoneVerify",
      "createAddress",
      "registerShop",
      "reviewShop",
      "createProduct",
      "reviewProduct",
      "saveSiteDraft",
      "publishSite",
      "createStaff",
      "forgotPassword",
      "resetPassword",
    ]) {
      assert.equal(
        mock.state.counts[key],
        countsBeforeRun2[key],
        `rerun must not invoke ${key} again`
      );
    }

    const combined2 = `${run2.stdout}\n${run2.stderr}`;
    for (const pw of mock.state.issuedSecrets.passwords) {
      assert.ok(!combined2.includes(pw), "run 2 stdout/stderr must never contain any password");
    }
    assert.ok(combined2.includes("existing"));
    assert.ok(combined2.includes("created=0, existing=6"));
  } finally {
    await mock.close();
    rmSync(imageDir, { recursive: true, force: true });
    rmSync(outDir, { recursive: true, force: true });
  }
});

test("provisionTestAgent: enables shop shipping when empty and recovers incomplete staff onboarding via forgot-password", async () => {
  const imageDir = createTempImageCache();
  const outDir = mkdtempSync(join(tmpdir(), "nm-test-agent-rec-"));
  const accountsFile = join(outDir, "accounts.json");
  const mock = await startMockPlatform({ initialShopCarriers: [] });

  try {
    // Simulate a previous interrupted run where ops@ exists in DB with unknown password.
    const opsEmail = `ops@${TEST_AGENT_EMAIL_DOMAIN}`;
    const existingOps = {
      id: "staff-pre-ops",
      full_name: "Vận hành Thử nghiệm",
      email: opsEmail,
      phone: "0399000305",
      role: "ops",
      status: "ACTIVE",
      shop_id: "",
      phone_verified: false,
      _password: "unknown-initial-argon2-password",
    };
    mock.state.users.set(existingOps.id, existingOps);
    mock.state.usersByEmail.set(opsEmail, existingOps);

    const logs = [];
    const res = await provisionTestAgent(
      {
        gatewayUrl: mock.gatewayUrl,
        mailpitUrl: mock.mailpitUrl,
        siteRootDomain: "nexusmartai.store",
        adminEmail: mock.adminEmail,
        adminPassword: mock.adminPassword,
        seedImageDir: imageDir,
        accountsFile,
        subdomain: DEFAULT_SUBDOMAIN,
      },
      { logFn: (line) => logs.push(String(line)), sleepFn: async () => {} }
    );

    // Shop shipping was explicitly enabled via PUT /api/v1/seller/shipping-settings.
    assert.equal(mock.state.counts.updateShippingSettings, 1);
    assert.deepEqual(res.shop.enabledCarrierCodes, ["ghn", "ghtk"]);

    // ops@ was recovered without creating a duplicate staff account.
    assert.equal(mock.state.counts.createStaff, 4);
    assert.equal(mock.state.counts.forgotPassword, 1);
    assert.equal(mock.state.counts.resetPassword, 5);
    const opsResult = res.accounts.find((a) => a.email === opsEmail);
    assert.equal(opsResult.status, "existing");

    const saved = JSON.parse(readFileSync(accountsFile, "utf8"));
    const savedOps = saved.find((a) => a.email === opsEmail);
    assert.equal(existingOps._password, savedOps.password);

    const allLogs = logs.join("\n");
    for (const pw of mock.state.issuedSecrets.passwords) {
      assert.ok(!allLogs.includes(pw));
    }
    for (const tok of mock.state.issuedSecrets.resetTokens) {
      assert.ok(!allLogs.includes(tok));
    }
  } finally {
    await mock.close();
    rmSync(imageDir, { recursive: true, force: true });
    rmSync(outDir, { recursive: true, force: true });
  }
});

test("provisionTestAgent: fails clearly when COD is disabled on platform", async () => {
  const imageDir = createTempImageCache();
  const outDir = mkdtempSync(join(tmpdir(), "nm-test-agent-cod-"));
  const accountsFile = join(outDir, "accounts.json");
  const mock = await startMockPlatform({ codEnabled: false });

  try {
    await assert.rejects(
      () =>
        provisionTestAgent(
          {
            gatewayUrl: mock.gatewayUrl,
            mailpitUrl: mock.mailpitUrl,
            siteRootDomain: "nexusmartai.store",
            adminEmail: mock.adminEmail,
            adminPassword: mock.adminPassword,
            seedImageDir: imageDir,
            accountsFile,
            subdomain: DEFAULT_SUBDOMAIN,
          },
          { logFn: () => {}, sleepFn: async () => {} }
        ),
      /COD payment method is not enabled/
    );
  } finally {
    await mock.close();
    rmSync(imageDir, { recursive: true, force: true });
    rmSync(outDir, { recursive: true, force: true });
  }
});

test("pure helpers: password strength, 0600 account store, image discovery, and reset token extraction", () => {
  const pw = generateStrongPassword(24);
  assert.equal(pw.length, 24);
  assert.match(pw, /[A-Z]/);
  assert.match(pw, /[a-z]/);
  assert.match(pw, /[0-9]/);
  assert.match(pw, /[!@#$%^&*\-_]/);
  assert.throws(() => generateStrongPassword(12), />= 20/);

  const dir = mkdtempSync(join(tmpdir(), "nm-test-agent-pure-"));
  try {
    const filePath = join(dir, "nested", "accounts.json");
    const specs = buildAccountSpecs({ siteRootDomain: "nexusmartai.store", subdomain: "thu-nghiem" });
    const first = loadOrCreateAccountsFile(filePath, specs);
    assert.equal(statSync(filePath).mode & 0o777, 0o600);
    const second = loadOrCreateAccountsFile(filePath, specs);
    assert.deepEqual(second.records, first.records);

    // Rejects forbidden dev passwords in existing accounts file.
    const badPath = join(dir, "bad-accounts.json");
    writeFileSync(
      badPath,
      JSON.stringify([{ email: specs[0].email, password: "AdminDevPassword123!" }])
    );
    assert.throws(() => loadOrCreateAccountsFile(badPath, specs), /forbidden dev default password/);

    // Empty image dir throws.
    const emptyImg = join(dir, "empty-img");
    mkdirSync(emptyImg);
    assert.throws(() => discoverSeedImages(emptyImg), /no supported image files/);

    // Image discovery & industry preference.
    const imgCache = createTempImageCache();
    try {
      const discovered = discoverSeedImages(imgCache);
      const used = new Set();
      const logo = pickImageKey(discovered, ["apparel"], used, { preferName: "logo" });
      assert.equal(logo, "apparel/logo.webp");
      const kit = pickImageKey(discovered, ["bep-nho"], used);
      assert.ok(kit.startsWith("bep-nho/"));
    } finally {
      rmSync(imgCache, { recursive: true, force: true });
    }

    // Reset token extraction (plain + HTML escaped + URL encoded).
    assert.equal(
      extractResetToken("Link: https://nexusmartai.store/reset-password?token=abc_123-XYZ%3D%3D\n"),
      "abc_123-XYZ=="
    );
    assert.equal(
      extractResetToken('<a href="https://nexusmartai.store/reset-password?a=1&amp;token=tok_456">ok</a>'),
      "tok_456"
    );
    assert.equal(extractResetToken("No link here"), "");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
