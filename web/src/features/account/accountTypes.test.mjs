// Chạy: node --test web/src/features/account/ (Node 22, type stripping).
import { test } from "node:test";
import assert from "node:assert/strict";
import * as accountTypes from "./accountTypes.ts";
import {
  applyMarkReadLocally,
  mapGatewayAddress,
  mergeUpdatedAccountProfile,
  normalizeBuyerNotificationsResponse,
  parseOptionalHttpsAvatarUrl,
  partitionAccountVouchers,
  safeInternalPath,
  safeNextPath,
  sanitizeNotificationSiteLink,
  shouldAutoOpenNewAddressForm,
  toOrderAddressBookItem,
  toStorefrontProvinceCode,
  upsertOrderAddressOption,
} from "./accountTypes.ts";
import { canBuyerUpdateOrderAddress } from "../../lib/a8-types.ts";

test("safeNextPath allows safe relative paths and rejects open redirects or auth loops", () => {
  assert.equal(safeNextPath("/orders"), "/orders");
  assert.equal(safeNextPath("/orders/abc?tab=1"), "/orders/abc?tab=1");
  assert.equal(safeNextPath("/checkout"), "/checkout");
  assert.equal(safeNextPath(" /products?sort=price_asc "), "/products?sort=price_asc");
  assert.equal(safeNextPath(null), "/account");
  assert.equal(safeNextPath(""), "/account");
  assert.equal(safeNextPath("https://evil.example/steal"), "/account");
  assert.equal(safeNextPath("//evil.com"), "/account");
  assert.equal(safeNextPath("//evil.example/steal"), "/account");
  assert.equal(safeNextPath("/\\evil.com"), "/account");
  assert.equal(safeNextPath("/\\evil.example"), "/account");
  assert.equal(safeNextPath("/foo\\bar"), "/account");
  assert.equal(safeNextPath("/\t/evil.com"), "/account");
  assert.equal(safeNextPath(" /\t/evil"), "/account");
  assert.equal(safeNextPath("/\n/evil"), "/account");
  assert.equal(safeNextPath("/\x00/evil"), "/account");
  assert.equal(safeNextPath("/\x1f/evil"), "/account");
  assert.equal(safeNextPath("/\x7f/evil"), "/account");
  assert.equal(safeNextPath("javascript:alert(1)"), "/account");
  assert.equal(safeNextPath("/login"), "/account");
  assert.equal(safeNextPath("/login?next=/account"), "/account");
  assert.equal(safeNextPath("/register"), "/account");
  assert.equal(safeNextPath("/forgot-password"), "/account");
  assert.equal(safeNextPath("/reset-password?token=abc"), "/account");
  assert.equal(safeNextPath("/account\r\nSet-Cookie: x=1"), "/account");
  assert.equal(safeNextPath("/%2f/evil.com"), "/account");
  assert.equal(safeNextPath("/account/../login"), "/account");
});

test("safeInternalPath allows auth paths for logout while blocking open redirects", () => {
  assert.equal(safeInternalPath("/login", "/"), "/login");
  assert.equal(safeInternalPath("/account?tab=addresses", "/"), "/account?tab=addresses");
  assert.equal(safeInternalPath("/\t/evil.com", "/"), "/");
  assert.equal(safeInternalPath(" /\t/evil", "/"), "/");
  assert.equal(safeInternalPath("/\\evil.com", "/"), "/");
  assert.equal(safeInternalPath("//evil.com", "/"), "/");
  assert.equal(safeInternalPath("/\n/evil", "/"), "/");
  assert.equal(safeInternalPath("javascript:alert(1)", "/"), "/");
});

test("mapGatewayAddress converts gateway DTO to AddressView", () => {
  const addr = mapGatewayAddress({
    id: "addr-1",
    recipient_name: "Nguyễn Minh Quân",
    recipient_phone: "0912486305",
    province_code: "79",
    province_name: "Thành phố Hồ Chí Minh",
    ward_code: "79001",
    ward_name: "Phường Bến Nghé",
    street_address: "Số 248 Võ Văn Tần",
    is_default: true,
  });
  assert.deepEqual(addr, {
    id: "addr-1",
    recipientName: "Nguyễn Minh Quân",
    phone: "0912486305",
    provinceCode: "79",
    provinceName: "Thành phố Hồ Chí Minh",
    wardCode: "79001",
    wardName: "Phường Bến Nghé",
    streetDetail: "Số 248 Võ Văn Tần",
    isDefault: true,
  });
});

test("toStorefrontProvinceCode maps numeric backend province codes", () => {
  assert.equal(toStorefrontProvinceCode("79"), "HCM");
  assert.equal(toStorefrontProvinceCode("01"), "HN");
  assert.equal(toStorefrontProvinceCode("48"), "DN");
  assert.equal(toStorefrontProvinceCode("HCM"), "HCM");
});

test("F-07: sanitizeNotificationSiteLink allows only real relative site routes and blocks seller/admin/external links", () => {
  assert.equal(sanitizeNotificationSiteLink("/orders/ord-123"), "/orders/ord-123");
  assert.equal(sanitizeNotificationSiteLink("/don-hang/ord-123"), "/orders/ord-123");
  assert.equal(sanitizeNotificationSiteLink("/account?tab=vouchers"), "/account?tab=vouchers");
  assert.equal(sanitizeNotificationSiteLink("/products/ao-thun"), "/products/ao-thun");
  assert.equal(sanitizeNotificationSiteLink("/collections/bst-he"), "/collections/bst-he");
  assert.equal(sanitizeNotificationSiteLink("/policies"), "/policies");

  assert.equal(sanitizeNotificationSiteLink("/policies/doi-tra"), null);
  assert.equal(sanitizeNotificationSiteLink("/seller/orders/ord-123"), null);
  assert.equal(sanitizeNotificationSiteLink("/admin/disputes"), null);
  assert.equal(sanitizeNotificationSiteLink("/s/bach-dang/orders"), null);
  assert.equal(sanitizeNotificationSiteLink("/api/orders"), null);
  assert.equal(sanitizeNotificationSiteLink("https://evil.example/orders"), null);
  assert.equal(sanitizeNotificationSiteLink("//evil.example/orders"), null);
  assert.equal(sanitizeNotificationSiteLink("javascript:alert(1)"), null);
  assert.equal(sanitizeNotificationSiteLink(""), null);

  // UC-B23 / Item 34: absolute URLs trust ONLY configured `rootHost` (from server SITE_ROOT_DOMAIN)
  // and `currentHost`; no hardcoded non-project domains (e.g. nexusmart.vn) and no suffix guessing.
  assert.equal(
    sanitizeNotificationSiteLink("https://nexusmartai.store/orders/ord-789", {
      currentHost: "gom.nexusmartai.store",
      rootHost: "nexusmartai.store",
    }),
    "/orders/ord-789"
  );
  assert.equal(
    sanitizeNotificationSiteLink("https://nexusmartai.store/account?tab=vouchers", {
      currentHost: "gom.nexusmartai.store",
      rootHost: "https://nexusmartai.store",
    }),
    "/account?tab=vouchers"
  );
  assert.equal(
    sanitizeNotificationSiteLink("http://localhost:3000/account?tab=vouchers", {
      currentHost: "gom.nexusmart.localhost:3000",
      rootHost: "localhost:3000",
    }),
    "/account?tab=vouchers"
  );
  assert.equal(
    sanitizeNotificationSiteLink("https://gom.nexusmartai.store/don-hang/ord-999", {
      currentHost: "gom.nexusmartai.store",
      rootHost: "nexusmartai.store",
    }),
    "/orders/ord-999"
  );
  assert.equal(
    sanitizeNotificationSiteLink("https://nexusmartai.store/shops", {
      currentHost: "gom.nexusmartai.store",
      rootHost: "nexusmartai.store",
    }),
    "https://nexusmartai.store/shops"
  );
  assert.equal(
    sanitizeNotificationSiteLink("https://nexusmartai.store/seller/orders", {
      currentHost: "gom.nexusmartai.store",
      rootHost: "nexusmartai.store",
    }),
    "https://nexusmartai.store/seller/orders"
  );
  assert.equal(
    sanitizeNotificationSiteLink("https://nexusmartai.store/admin/disputes", {
      currentHost: "gom.nexusmartai.store",
      rootHost: "nexusmartai.store",
    }),
    null
  );
  // qa-buyer3-02: cross-shop platform subdomain links are preserved as absolute URLs (same protocol & port)
  assert.equal(
    sanitizeNotificationSiteLink("https://other-shop.nexusmartai.store/orders/ord-1", {
      currentHost: "gom.nexusmartai.store",
      rootHost: "nexusmartai.store",
    }),
    "https://other-shop.nexusmartai.store/orders/ord-1"
  );
  // Non-project hardcoded domains MUST be rejected
  assert.equal(
    sanitizeNotificationSiteLink("https://nexusmart.vn/orders/ord-1", {
      currentHost: "gom.nexusmartai.store",
      rootHost: "nexusmartai.store",
    }),
    null
  );
  assert.equal(
    sanitizeNotificationSiteLink("https://www.nexusmart.vn/shops", {
      currentHost: "gom.nexusmartai.store",
      rootHost: "nexusmartai.store",
    }),
    null
  );
  // Custom shop domains (e.g. www.cuahang.com.vn) MUST NOT infer com.vn or cuahang.com.vn as root
  assert.equal(
    sanitizeNotificationSiteLink("https://www.cuahang.com.vn/orders/ord-1", {
      currentHost: "www.cuahang.com.vn",
      rootHost: "nexusmartai.store",
    }),
    "/orders/ord-1"
  );
  assert.equal(
    sanitizeNotificationSiteLink("https://com.vn/orders/ord-1", {
      currentHost: "www.cuahang.com.vn",
    }),
    null
  );
  assert.equal(
    sanitizeNotificationSiteLink("https://com.vn/shops", {
      currentHost: "www.cuahang.com.vn",
    }),
    null
  );
  assert.equal(
    sanitizeNotificationSiteLink("https://cuahang.com.vn/orders/ord-1", {
      currentHost: "www.cuahang.com.vn",
      rootHost: "nexusmartai.store",
    }),
    null
  );
  assert.equal(
    sanitizeNotificationSiteLink("https://cuahang.com.vn/orders/ord-1", {
      currentHost: "www.cuahang.com.vn",
    }),
    null
  );
  // Without rootHost configured, unconfigured localhost/nexusmart.local must NOT be implicitly trusted
  assert.equal(
    sanitizeNotificationSiteLink("https://nexusmart.local/orders/ord-1", {
      currentHost: "www.cuahang.com.vn",
    }),
    null
  );
});

test("F-07: normalizeBuyerNotificationsResponse sorts newest-first, computes unread count, and applyMarkReadLocally updates state", () => {
  const state = normalizeBuyerNotificationsResponse({
    items: [
      {
        id: "n-old",
        user_id: "u-1",
        category: "SYSTEM",
        title: "Cập nhật hệ thống",
        body: "Tài khoản đã được kích hoạt.",
        link: "/seller/orders/1",
        is_read: true,
        created_at: "2026-11-28T08:00:00Z",
      },
      {
        id: "n-new",
        user_id: "u-1",
        category: "ORDER",
        title: "Đơn hàng đã xác nhận",
        body: "Cửa hàng đang chuẩn bị đơn hàng của bạn.",
        link: "/orders/ord-99",
        is_read: false,
        created_at: "2026-11-30T10:00:00Z",
      },
      {
        id: "n-mid",
        user_id: "u-1",
        category: "PROMOTION",
        title: "Mã giảm giá mới",
        body: "Giảm 20.000₫ cho đơn từ 200.000₫.",
        link: "/account?tab=vouchers",
        is_read: false,
        created_at: "2026-11-29T12:00:00Z",
      },
    ],
    unread_count: 2,
    total: 3,
    page: 1,
    page_size: 20,
  });

  assert.equal(state.unreadCount, 2);
  assert.equal(state.total, 3);
  assert.deepEqual(
    state.items.map((i) => i.id),
    ["n-new", "n-mid", "n-old"]
  );
  assert.equal(state.items[0].link, "/orders/ord-99");
  assert.equal(state.items[1].link, "/account?tab=vouchers");
  assert.equal(state.items[2].link, null);

  const afterSingle = applyMarkReadLocally(state, {
    notificationIds: ["n-new"],
    serverUnreadCount: 1,
  });
  assert.equal(afterSingle.unreadCount, 1);
  assert.equal(afterSingle.items[0].isRead, true);
  assert.equal(afterSingle.items[1].isRead, false);

  const afterAll = applyMarkReadLocally(afterSingle, { markAll: true });
  assert.equal(afterAll.unreadCount, 0);
  assert.equal(
    afterAll.items.every((i) => i.isRead),
    true
  );

  // Fallback unread count when gateway omits unread_count
  const inferred = normalizeBuyerNotificationsResponse({
    items: [
      { id: "a", category: "ORDER", title: "A", body: "B", is_read: false },
      { id: "b", category: "ORDER", title: "C", body: "D", is_read: true },
    ],
  });
  assert.equal(inferred.unreadCount, 1);
  assert.equal(inferred.total, 2);
});

test("F-06: mergeUpdatedAccountProfile immediately clears phoneVerified when phone changes and preserves it when unchanged", () => {
  const verifiedProfile = {
    id: "u-1",
    fullName: "Nguyễn Minh Quân",
    email: "quan@example.com",
    phone: "0912345678",
    role: "buyer",
    shopId: "",
    avatarUrl: "",
    phoneVerified: true,
    memberSince: "2026-10-01T00:00:00Z",
    coins: 0,
  };

  // Changing phone -> backend returns phoneVerified: false -> state immediately reflects unverified
  const afterPhoneChange = mergeUpdatedAccountProfile(
    verifiedProfile,
    { fullName: "Nguyễn Minh Quân", phone: "0987654321", phoneVerified: false },
    { fullName: "Nguyễn Minh Quân", phone: "0987654321" }
  );
  assert.equal(afterPhoneChange.phoneChanged, true);
  assert.equal(afterPhoneChange.profile.phone, "0987654321");
  assert.equal(afterPhoneChange.profile.phoneVerified, false);

  // Even if API omitted phoneVerified, changing phone defensively clears verification
  const afterPhoneChangeNoFlag = mergeUpdatedAccountProfile(
    verifiedProfile,
    { fullName: "Nguyễn Minh Quân", phone: "0987654321" },
    { fullName: "Nguyễn Minh Quân", phone: "0987654321" }
  );
  assert.equal(afterPhoneChangeNoFlag.phoneChanged, true);
  assert.equal(afterPhoneChangeNoFlag.profile.phoneVerified, false);

  // Changing only fullName with same phone -> stays verified
  const afterNameOnly = mergeUpdatedAccountProfile(
    verifiedProfile,
    { fullName: "Nguyễn Minh Quân Mới", phone: "0912345678", phoneVerified: true },
    { fullName: "Nguyễn Minh Quân Mới", phone: "0912345678" }
  );
  assert.equal(afterNameOnly.phoneChanged, false);
  assert.equal(afterNameOnly.profile.fullName, "Nguyễn Minh Quân Mới");
  assert.equal(afterNameOnly.profile.phoneVerified, true);

  // Clearing phone to empty string -> unverified
  const afterClearPhone = mergeUpdatedAccountProfile(
    verifiedProfile,
    { fullName: "Nguyễn Minh Quân", phone: "", phoneVerified: false },
    { fullName: "Nguyễn Minh Quân", phone: "" }
  );
  assert.equal(afterClearPhone.phoneChanged, true);
  assert.equal(afterClearPhone.profile.phone, "");
  assert.equal(afterClearPhone.profile.phoneVerified, false);
});

test("UC-B26: order address update allows adding a new address when address book is empty and enforces backend status gate", () => {
  // Backend allows CONFIRMED/PREPARING (not PENDING, not SHIPPING, not QUEUED shipment job)
  assert.equal(canBuyerUpdateOrderAddress({ status: "CONFIRMED" }), true);
  assert.equal(canBuyerUpdateOrderAddress({ status: "PREPARING" }), true);
  assert.equal(canBuyerUpdateOrderAddress({ status: "PENDING" }), false);
  assert.equal(canBuyerUpdateOrderAddress({ status: "SHIPPING" }), false);
  assert.equal(
    canBuyerUpdateOrderAddress({ status: "CONFIRMED", shipment_job_status: "QUEUED" }),
    false
  );

  // Empty address book auto-opens the inline new-address form
  assert.equal(shouldAutoOpenNewAddressForm([]), true);
  assert.equal(shouldAutoOpenNewAddressForm([{ id: "addr-1" }]), false);

  // Adding first address into empty address book populates & selects it immediately
  const savedFirst = {
    id: "addr-new-1",
    recipientName: "Nguyễn Minh Quân",
    phone: "0912345678",
    provinceCode: "79",
    provinceName: "TP. Hồ Chí Minh",
    wardCode: "26734",
    wardName: "Phường Bến Nghé",
    streetDetail: "120 Lê Lợi",
    isDefault: true,
  };
  const converted = toOrderAddressBookItem(savedFirst);
  assert.equal(converted.recipient_name, "Nguyễn Minh Quân");
  assert.equal(converted.street_address, "120 Lê Lợi");

  const firstResult = upsertOrderAddressOption([], savedFirst);
  assert.equal(firstResult.selectedAddressId, "addr-new-1");
  assert.equal(firstResult.addresses.length, 1);
  assert.equal(firstResult.addresses[0]?.id, "addr-new-1");
  assert.equal(firstResult.addresses[0]?.is_default, true);

  // Adding second default address prepends, selects it, and unsets old default
  const secondResult = upsertOrderAddressOption(firstResult.addresses, {
    ...savedFirst,
    id: "addr-new-2",
    streetDetail: "45 Nguyễn Huệ",
    isDefault: true,
  });
  assert.equal(secondResult.selectedAddressId, "addr-new-2");
  assert.deepEqual(
    secondResult.addresses.map((a) => ({ id: a.id, isDefault: a.is_default })),
    [
      { id: "addr-new-2", isDefault: true },
      { id: "addr-new-1", isDefault: false },
    ]
  );

  // Upserting existing id replaces in place without duplicating
  const updatedSame = upsertOrderAddressOption(secondResult.addresses, {
    ...savedFirst,
    id: "addr-new-1",
    streetDetail: "120 Lê Lợi (tầng 2)",
    isDefault: false,
  });
  assert.equal(updatedSame.addresses.length, 2);
  assert.equal(updatedSame.selectedAddressId, "addr-new-1");
  assert.equal(
    updatedSame.addresses.find((a) => a.id === "addr-new-1")?.street_address,
    "120 Lê Lợi (tầng 2)"
  );
});

test("UC-B22: partitionAccountVouchers cleanly separates saved wallet from unsaved shop vouchers", () => {
  const { saved, discoverable } = partitionAccountVouchers([
    { code: "SAVED10", saved: true },
    { code: "NEW20", saved: false },
    { code: "SAVED50", saved: true },
    { code: "LEGACY" },
  ]);
  assert.deepEqual(
    saved.map((v) => v.code),
    ["SAVED10", "SAVED50"]
  );
  assert.deepEqual(
    discoverable.map((v) => v.code),
    ["NEW20", "LEGACY"]
  );
});

test("UC-B19: parseOptionalHttpsAvatarUrl accepts empty, https, and /media/* while rejecting unsafe schemes", () => {
  assert.deepEqual(parseOptionalHttpsAvatarUrl(""), { ok: true, url: "" });
  assert.deepEqual(parseOptionalHttpsAvatarUrl("   "), { ok: true, url: "" });
  assert.deepEqual(parseOptionalHttpsAvatarUrl("  https://cdn.example.com/u/1.jpg  "), {
    ok: true,
    url: "https://cdn.example.com/u/1.jpg",
  });
  assert.deepEqual(parseOptionalHttpsAvatarUrl("/media/avatars/u-1.webp"), {
    ok: true,
    url: "/media/avatars/u-1.webp",
  });

  for (const bad of [
    "http://insecure.example.com/a.jpg",
    "javascript:alert(1)",
    "data:image/png;base64,abc",
    "https://user:pass@cdn.example.com/a.jpg",
    "https://@cdn.example.com/a.jpg",
    "https://:@cdn.example.com/a.jpg",
    "https://cdn.example.com/my avatar.jpg",
    "https://cdn.example.com/a.jpg?x=1 2",
    "https:cdn.example.com/a.jpg",
    "/media/../secret.png",
    "/media/my file.png",
    "not-a-url",
    `https://cdn.example.com/${"a".repeat(500)}.jpg`,
  ]) {
    const res = parseOptionalHttpsAvatarUrl(bad);
    assert.equal(res.ok, false, `expected invalid avatar URL rejected: ${bad}`);
  }
  assert.deepEqual(parseOptionalHttpsAvatarUrl("https://cdn.example.com/@alice/avatar.jpg"), {
    ok: true,
    url: "https://cdn.example.com/@alice/avatar.jpg",
  });

  // mergeUpdatedAccountProfile preserves / updates avatarUrl cleanly
  const baseProfile = {
    id: "u-1",
    fullName: "Minh Quân",
    email: "q@example.com",
    phone: "0912345678",
    role: "buyer",
    shopId: "",
    avatarUrl: "https://cdn.example.com/old.jpg",
    phoneVerified: true,
    memberSince: "",
    coins: 0,
  };
  const updated = mergeUpdatedAccountProfile(
    baseProfile,
    { fullName: "Minh Quân", phone: "0912345678", avatarUrl: "https://cdn.example.com/new.jpg" },
    { fullName: "Minh Quân", phone: "0912345678", avatarUrl: "https://cdn.example.com/new.jpg" }
  );
  assert.equal(updated.profile.avatarUrl, "https://cdn.example.com/new.jpg");
});

test("Item 39 (Review3 #6): reconcileNotificationMarkRead & revertMarkReadLocally prevent stale tab overwrites and isolate per-item rollbacks", () => {
  const { reconcileNotificationMarkRead, revertMarkReadLocally } = accountTypes;
  assert.equal(typeof reconcileNotificationMarkRead, "function");
  assert.equal(typeof revertMarkReadLocally, "function");

  const initial = {
    items: [
      {
        id: "n1",
        category: "ORDER",
        title: "Đơn 1",
        body: "",
        link: null,
        isRead: false,
        createdAt: "",
      },
      {
        id: "n2",
        category: "ORDER",
        title: "Đơn 2",
        body: "",
        link: null,
        isRead: false,
        createdAt: "",
      },
      {
        id: "n3",
        category: "SYSTEM",
        title: "Hệ thống",
        body: "",
        link: null,
        isRead: true,
        createdAt: "",
      },
    ],
    unreadCount: 2,
    total: 3,
    page: 1,
    pageSize: 20,
  };

  // Concurrent optimistic mark-read of n1 then n2: if n1 fails, ONLY n1 reverts while n2 stays read
  const afterOpt1 = applyMarkReadLocally(initial, { notificationIds: ["n1"] });
  const afterOpt2 = applyMarkReadLocally(afterOpt1, { notificationIds: ["n2"] });
  assert.equal(afterOpt2.unreadCount, 0);

  const afterN1Fail = reconcileNotificationMarkRead(afterOpt2, {
    startedSeq: 1,
    currentSeq: 1,
    notificationIds: ["n1"],
    phase: "revert",
  });
  assert.equal(afterN1Fail.items.find((i) => i.id === "n1")?.isRead, false);
  assert.equal(afterN1Fail.items.find((i) => i.id === "n2")?.isRead, true);
  assert.equal(afterN1Fail.items.find((i) => i.id === "n3")?.isRead, true);
  assert.equal(afterN1Fail.unreadCount, 1);

  // Confirming n2 merges cleanly on top of latest state without re-marking failed n1
  const afterN2Ok = reconcileNotificationMarkRead(afterN1Fail, {
    startedSeq: 1,
    currentSeq: 1,
    notificationIds: ["n2"],
    phase: "confirm",
    serverUnreadCount: 1,
  });
  assert.equal(afterN2Ok.items.find((i) => i.id === "n1")?.isRead, false);
  assert.equal(afterN2Ok.items.find((i) => i.id === "n2")?.isRead, true);
  assert.equal(afterN2Ok.unreadCount, 1);

  // Switching filter tab increments generation counter: stale response MUST NOT overwrite new tab's items
  const orderTabState = {
    items: [
      {
        id: "ord-only",
        category: "ORDER",
        title: "Đơn mới",
        body: "",
        link: null,
        isRead: false,
        createdAt: "",
      },
    ],
    unreadCount: 3,
    total: 1,
    page: 1,
    pageSize: 20,
  };
  const afterStaleConfirm = reconcileNotificationMarkRead(orderTabState, {
    startedSeq: 1,
    currentSeq: 2,
    notificationIds: ["n1"],
    phase: "confirm",
    serverUnreadCount: 2,
  });
  assert.deepEqual(afterStaleConfirm, orderTabState);

  const afterStaleRevert = reconcileNotificationMarkRead(orderTabState, {
    startedSeq: 1,
    currentSeq: 2,
    notificationIds: ["ord-only"],
    phase: "revert",
  });
  assert.deepEqual(afterStaleRevert, orderTabState);

  // Mark-all rollback restores only previously unread items + minimum unreadCount
  const allRead = applyMarkReadLocally(
    { ...initial, unreadCount: 25 },
    { markAll: true, serverUnreadCount: 0 }
  );
  const afterMarkAllFail = reconcileNotificationMarkRead(allRead, {
    startedSeq: 3,
    currentSeq: 3,
    notificationIds: ["n1", "n2"],
    phase: "revert",
    minimumUnreadCount: 25,
  });
  assert.equal(afterMarkAllFail.items.find((i) => i.id === "n1")?.isRead, false);
  assert.equal(afterMarkAllFail.items.find((i) => i.id === "n2")?.isRead, false);
  assert.equal(afterMarkAllFail.items.find((i) => i.id === "n3")?.isRead, true);
  assert.equal(afterMarkAllFail.unreadCount, 25);

  // Off-SPA navigation keepalive request init
  const keepaliveInit = accountTypes.buildMarkNotificationReadKeepaliveInit("n1");
  assert.equal(keepaliveInit.method, "POST");
  assert.equal(keepaliveInit.keepalive, true);
  assert.equal(keepaliveInit.credentials, "same-origin");
  assert.deepEqual(JSON.parse(String(keepaliveInit.body)), {
    notification_ids: ["n1"],
    mark_all: false,
  });
});

test("Item 40 (Review3 #7): sanitizeNotificationSiteLink enforces full origin when rootHost has scheme and prioritizes root-platform routes over site routes", () => {
  // 1. Origin-form rootHost enforces exact scheme + host + port
  assert.equal(
    sanitizeNotificationSiteLink("https://nexusmartai.store/seller", {
      currentHost: "gom.nexusmartai.store",
      rootHost: "https://nexusmartai.store",
    }),
    "https://nexusmartai.store/seller"
  );
  // Downgrade https -> http rejected
  assert.equal(
    sanitizeNotificationSiteLink("http://nexusmartai.store/seller", {
      currentHost: "gom.nexusmartai.store",
      rootHost: "https://nexusmartai.store",
    }),
    null
  );
  // Wrong port rejected (both prod https and dev http:43000)
  assert.equal(
    sanitizeNotificationSiteLink("https://nexusmartai.store:8443/seller", {
      currentHost: "gom.nexusmartai.store",
      rootHost: "https://nexusmartai.store",
    }),
    null
  );
  assert.equal(
    sanitizeNotificationSiteLink("http://nexusmart.localhost:9999/seller", {
      currentHost: "gom.nexusmart.localhost:43000",
      rootHost: "http://nexusmart.localhost:43000",
    }),
    null
  );
  assert.equal(
    sanitizeNotificationSiteLink("http://nexusmart.localhost:43000/seller", {
      currentHost: "gom.nexusmart.localhost:43000",
      rootHost: "http://nexusmart.localhost:43000",
    }),
    "http://nexusmart.localhost:43000/seller"
  );

  // 2. Root-platform routes (`/`, `/about`, `/shops`, `/help`, `/seller`) on trusted root host
  // stay absolute root URLs instead of being rewritten into the shop's own `/` or `/about`
  assert.equal(
    sanitizeNotificationSiteLink("https://nexusmartai.store/", {
      currentHost: "gom.nexusmartai.store",
      rootHost: "https://nexusmartai.store",
    }),
    "https://nexusmartai.store/"
  );
  assert.equal(
    sanitizeNotificationSiteLink("https://nexusmartai.store/about", {
      currentHost: "gom.nexusmartai.store",
      rootHost: "https://nexusmartai.store",
    }),
    "https://nexusmartai.store/about"
  );
  // Storefront-only routes on trusted root origin still convert to site-relative paths
  assert.equal(
    sanitizeNotificationSiteLink("https://nexusmartai.store/orders/ord-123", {
      currentHost: "gom.nexusmartai.store",
      rootHost: "https://nexusmartai.store",
    }),
    "/orders/ord-123"
  );
  // Same-site `/` and `/about` still resolve to site-relative paths
  assert.equal(
    sanitizeNotificationSiteLink("https://gom.nexusmartai.store/", {
      currentHost: "gom.nexusmartai.store",
      rootHost: "https://nexusmartai.store",
    }),
    "/"
  );
  assert.equal(
    sanitizeNotificationSiteLink("https://gom.nexusmartai.store/about", {
      currentHost: "gom.nexusmartai.store",
      rootHost: "https://nexusmartai.store",
    }),
    "/about"
  );
});

test("Item 42: resolveProfileAvatarSubmission sends empty string to clear existing avatar, omits key when unchanged, and mergeUpdatedAccountProfile clears state from response", () => {
  const { resolveProfileAvatarSubmission } = accountTypes;
  assert.equal("AVATAR_CLEAR_UNSUPPORTED_NOTICE" in accountTypes, false);

  // Clearing while an existing avatar is set -> sends explicit avatarUrl: ""
  assert.deepEqual(resolveProfileAvatarSubmission("", "https://cdn.example.com/old.jpg"), {
    ok: true,
    avatarUrl: "",
  });
  assert.deepEqual(resolveProfileAvatarSubmission("   ", "https://cdn.example.com/old.jpg"), {
    ok: true,
    avatarUrl: "",
  });

  // Unchanged avatar (either still empty or still the same URL) -> omits avatarUrl key
  const unchangedExisting = resolveProfileAvatarSubmission(
    "  https://cdn.example.com/old.jpg  ",
    "https://cdn.example.com/old.jpg"
  );
  assert.deepEqual(unchangedExisting, { ok: true });
  assert.equal("avatarUrl" in unchangedExisting, false);

  const unchangedEmpty = resolveProfileAvatarSubmission("", "");
  assert.deepEqual(unchangedEmpty, { ok: true });
  assert.equal("avatarUrl" in unchangedEmpty, false);

  // Run7 #4: unchanged legacy http:// avatar MUST NOT block saving other profile fields
  const unchangedLegacyHttp = resolveProfileAvatarSubmission(
    "http://legacy.example.com/old.jpg",
    "http://legacy.example.com/old.jpg"
  );
  assert.deepEqual(unchangedLegacyHttp, { ok: true });
  assert.equal("avatarUrl" in unchangedLegacyHttp, false);

  const unchangedLegacyTrimmed = resolveProfileAvatarSubmission(
    "  http://legacy.example.com/old.jpg  ",
    "http://legacy.example.com/old.jpg"
  );
  assert.deepEqual(unchangedLegacyTrimmed, { ok: true });
  assert.equal("avatarUrl" in unchangedLegacyTrimmed, false);

  // Clearing legacy http:// avatar still works, while changing to another http:// still fails
  assert.deepEqual(resolveProfileAvatarSubmission("", "http://legacy.example.com/old.jpg"), {
    ok: true,
    avatarUrl: "",
  });
  assert.equal(
    resolveProfileAvatarSubmission(
      "http://other-insecure.example.com/new.jpg",
      "http://legacy.example.com/old.jpg"
    ).ok,
    false
  );

  // Replacing with a new valid https URL -> sends trimmed avatarUrl
  assert.deepEqual(
    resolveProfileAvatarSubmission(
      "  https://cdn.example.com/new.jpg  ",
      "https://cdn.example.com/old.jpg"
    ),
    {
      ok: true,
      avatarUrl: "https://cdn.example.com/new.jpg",
    }
  );

  // Invalid URL still fails validation
  const invalid = resolveProfileAvatarSubmission(
    "http://insecure.example.com/a.jpg",
    "https://cdn.example.com/old.jpg"
  );
  assert.equal(invalid.ok, false);

  // mergeUpdatedAccountProfile immediately clears avatarUrl to "" from backend response
  const clearedProfile = mergeUpdatedAccountProfile(
    {
      id: "u-1",
      fullName: "Minh Quân",
      email: "q@example.com",
      phone: "0912345678",
      role: "buyer",
      shopId: "",
      avatarUrl: "https://cdn.example.com/old.jpg",
      phoneVerified: true,
      memberSince: "",
      coins: 0,
    },
    { fullName: "Minh Quân", phone: "0912345678", avatarUrl: "" },
    { fullName: "Minh Quân", phone: "0912345678", avatarUrl: "" }
  );
  assert.equal(clearedProfile.profile.avatarUrl, "");
});

test("Item 43 (Review5 #1): reconcileNotificationMarkRead prevents stale unreadCount overwrites and mark-all rollback races", () => {
  const { reconcileNotificationMarkRead } = accountTypes;

  const baseState = {
    items: [
      {
        id: "nA",
        category: "ORDER",
        title: "Đơn A",
        body: "",
        link: null,
        isRead: false,
        createdAt: "",
      },
      {
        id: "nB",
        category: "ORDER",
        title: "Đơn B",
        body: "",
        link: null,
        isRead: false,
        createdAt: "",
      },
      {
        id: "nC",
        category: "PROMOTION",
        title: "Ưu đãi C",
        body: "",
        link: null,
        isRead: false,
        createdAt: "",
      },
    ],
    unreadCount: 3,
    total: 3,
    page: 1,
    pageSize: 20,
  };

  // (a) Concurrent mark A (mut=2) then B (mut=3) in same tab (seq=1):
  // B returns first (unread=1), then older response A returns second (unread=2).
  // Badge MUST stay 1 and not jump back up to 2.
  const optA = applyMarkReadLocally(baseState, { notificationIds: ["nA"] });
  const optAB = applyMarkReadLocally(optA, { notificationIds: ["nB"] });
  assert.equal(optAB.unreadCount, 1);

  const afterBFirst = reconcileNotificationMarkRead(optAB, {
    startedSeq: 1,
    currentSeq: 1,
    mutationSeq: 3,
    latestMutationSeq: 3,
    notificationIds: ["nB"],
    phase: "confirm",
    serverUnreadCount: 1,
  });
  assert.equal(afterBFirst.unreadCount, 1);

  const afterAStale = reconcileNotificationMarkRead(afterBFirst, {
    startedSeq: 1,
    currentSeq: 1,
    mutationSeq: 2,
    latestMutationSeq: 3,
    notificationIds: ["nA"],
    phase: "confirm",
    serverUnreadCount: 2,
  });
  assert.equal(afterAStale.unreadCount, 1);
  assert.equal(afterAStale.items.find((i) => i.id === "nA")?.isRead, true);
  assert.equal(afterAStale.items.find((i) => i.id === "nB")?.isRead, true);
  assert.equal(afterAStale.items.find((i) => i.id === "nC")?.isRead, false);

  // (a.2) If A finishes first (unread=2) while B (mut=3) is newer, keep optimistic unread=1 (no flicker),
  // then B confirms as latest mutation with authoritative serverUnreadCount=1.
  const afterAFirst = reconcileNotificationMarkRead(optAB, {
    startedSeq: 1,
    currentSeq: 1,
    mutationSeq: 2,
    latestMutationSeq: 3,
    hasOtherInFlight: true,
    notificationIds: ["nA"],
    phase: "confirm",
    serverUnreadCount: 2,
  });
  assert.equal(afterAFirst.unreadCount, 1);

  const afterBSecond = reconcileNotificationMarkRead(afterAFirst, {
    startedSeq: 1,
    currentSeq: 1,
    mutationSeq: 3,
    latestMutationSeq: 3,
    hasOtherInFlight: false,
    notificationIds: ["nB"],
    phase: "confirm",
    serverUnreadCount: 1,
  });
  assert.equal(afterBSecond.unreadCount, 1);

  // (a.3) B confirms first while A is still in-flight (server only saw B -> unread=2), then A fails.
  // B must defer serverUnreadCount while A is in-flight so A's revert lands cleanly at unread=2 (not 3).
  const afterBWhileAInFlight = reconcileNotificationMarkRead(optAB, {
    startedSeq: 1,
    currentSeq: 1,
    mutationSeq: 3,
    latestMutationSeq: 3,
    hasOtherInFlight: true,
    notificationIds: ["nB"],
    phase: "confirm",
    serverUnreadCount: 2,
  });
  assert.equal(afterBWhileAInFlight.unreadCount, 1);

  const afterAFails = reconcileNotificationMarkRead(afterBWhileAInFlight, {
    startedSeq: 1,
    currentSeq: 1,
    mutationSeq: 2,
    latestMutationSeq: 3,
    hasOtherInFlight: false,
    notificationIds: ["nA"],
    phase: "revert",
  });
  assert.equal(afterAFails.unreadCount, 2);
  assert.equal(afterAFails.items.find((i) => i.id === "nA")?.isRead, false);
  assert.equal(afterAFails.items.find((i) => i.id === "nB")?.isRead, true);

  // (a.4) Stale same-generation confirm still applies its own item's read flag and computes
  // unreadCount locally without blindly overwriting with stale serverUnreadCount.
  const onlyBReadLocally = applyMarkReadLocally(baseState, { notificationIds: ["nB"] });
  const afterStaleConfirmAppliesOwnItem = reconcileNotificationMarkRead(onlyBReadLocally, {
    startedSeq: 1,
    currentSeq: 1,
    mutationSeq: 2,
    latestMutationSeq: 3,
    notificationIds: ["nA"],
    phase: "confirm",
    serverUnreadCount: 2,
  });
  assert.equal(afterStaleConfirmAppliesOwnItem.items.find((i) => i.id === "nA")?.isRead, true);
  assert.equal(afterStaleConfirmAppliesOwnItem.items.find((i) => i.id === "nB")?.isRead, true);
  assert.equal(afterStaleConfirmAppliesOwnItem.unreadCount, 1);

  // (b) Slow mark A (seq=1, mut=2) raced against fast "Đọc tất cả" (seq=2, mut=3 -> unread=0):
  // Both late confirm (stale unread=2) AND late failure revert of A MUST be ignored completely.
  const optMarkAll = applyMarkReadLocally(optA, { markAll: true, serverUnreadCount: 0 });
  const afterMarkAllOk = reconcileNotificationMarkRead(optMarkAll, {
    startedSeq: 2,
    currentSeq: 2,
    mutationSeq: 3,
    latestMutationSeq: 3,
    markAll: true,
    phase: "confirm",
    serverUnreadCount: 0,
  });
  assert.equal(afterMarkAllOk.unreadCount, 0);
  assert.equal(
    afterMarkAllOk.items.every((i) => i.isRead),
    true
  );

  const afterLateAConfirm = reconcileNotificationMarkRead(afterMarkAllOk, {
    startedSeq: 1,
    currentSeq: 2,
    mutationSeq: 2,
    latestMutationSeq: 3,
    notificationIds: ["nA"],
    phase: "confirm",
    serverUnreadCount: 2,
  });
  assert.deepEqual(afterLateAConfirm, afterMarkAllOk);
  assert.equal(afterLateAConfirm.unreadCount, 0);

  const afterLateARevert = reconcileNotificationMarkRead(afterMarkAllOk, {
    startedSeq: 1,
    currentSeq: 2,
    mutationSeq: 2,
    latestMutationSeq: 3,
    notificationIds: ["nA"],
    phase: "revert",
  });
  assert.deepEqual(afterLateARevert, afterMarkAllOk);
  assert.equal(afterLateARevert.items.find((i) => i.id === "nA")?.isRead, true);
  assert.equal(afterLateARevert.unreadCount, 0);

  // (c) Cross-generation confirm (user switched tab + reloaded / marked all) MUST NOT apply stale serverUnreadCount.
  const newTabAllRead = {
    items: [
      {
        id: "nOther",
        category: "SYSTEM",
        title: "Hệ thống",
        body: "",
        link: null,
        isRead: true,
        createdAt: "",
      },
    ],
    unreadCount: 0,
    total: 1,
    page: 1,
    pageSize: 20,
  };
  const afterCrossGenStale = reconcileNotificationMarkRead(newTabAllRead, {
    startedSeq: 1,
    currentSeq: 4,
    mutationSeq: 2,
    latestMutationSeq: 5,
    notificationIds: ["nA"],
    phase: "confirm",
    serverUnreadCount: 2,
  });
  assert.deepEqual(afterCrossGenStale, newTabAllRead);
  assert.equal(afterCrossGenStale.unreadCount, 0);
});

test("qa-buyer3-02: cross-shop platform subdomain notification links stay absolute with siteLabel while rejecting foreign/reserved/admin/protocol-mismatch hosts", () => {
  // Valid cross-shop subdomain on configured rootHost (prod https and dev http:43000)
  assert.equal(
    sanitizeNotificationSiteLink("http://gom-men-lam.nexusmart.localhost:43000/orders/ord-123", {
      currentHost: "tra-ca-phe-cao-nguyen.nexusmart.localhost:43000",
      rootHost: "http://nexusmart.localhost:43000",
    }),
    "http://gom-men-lam.nexusmart.localhost:43000/orders/ord-123"
  );
  // Legacy VI path on cross-shop subdomain normalizes cleanly
  assert.equal(
    sanitizeNotificationSiteLink("https://bach-dang.nexusmartai.store/don-hang/ord-55", {
      currentHost: "gom.nexusmartai.store",
      rootHost: "https://nexusmartai.store",
    }),
    "https://bach-dang.nexusmartai.store/orders/ord-55"
  );
  // Same-site absolute URL still collapses to relative SPA path
  assert.equal(
    sanitizeNotificationSiteLink("http://gom-men-lam.nexusmart.localhost:43000/orders/ord-123", {
      currentHost: "gom-men-lam.nexusmart.localhost:43000",
      rootHost: "http://nexusmart.localhost:43000",
    }),
    "/orders/ord-123"
  );

  // Security rejections: protocol downgrade, wrong port, multi-level subdomain, reserved subdomain,
  // blocked paths (/admin, /api, /s, /seller), foreign domain, and missing rootHost
  for (const [badLink, opts] of [
    [
      "http://other-shop.nexusmartai.store/orders/ord-1",
      { currentHost: "gom.nexusmartai.store", rootHost: "https://nexusmartai.store" },
    ],
    [
      "http://other-shop.nexusmartai.store/orders/ord-1",
      { currentHost: "gom.nexusmartai.store", rootHost: "nexusmartai.store" },
    ],
    [
      "http://gom-men-lam.nexusmart.localhost:9999/orders/ord-1",
      {
        currentHost: "nha-co-be.nexusmart.localhost:43000",
        rootHost: "http://nexusmart.localhost:43000",
      },
    ],
    [
      "https://a.b.nexusmartai.store/orders/ord-1",
      { currentHost: "gom.nexusmartai.store", rootHost: "https://nexusmartai.store" },
    ],
    [
      "https://admin.nexusmartai.store/orders/ord-1",
      { currentHost: "gom.nexusmartai.store", rootHost: "https://nexusmartai.store" },
    ],
    [
      "https://www.nexusmartai.store/orders/ord-1",
      { currentHost: "gom.nexusmartai.store", rootHost: "https://nexusmartai.store" },
    ],
    [
      "https://other-shop.nexusmartai.store/admin/disputes",
      { currentHost: "gom.nexusmartai.store", rootHost: "https://nexusmartai.store" },
    ],
    [
      "https://other-shop.nexusmartai.store/api/orders",
      { currentHost: "gom.nexusmartai.store", rootHost: "https://nexusmartai.store" },
    ],
    [
      "https://other-shop.nexusmartai.store/s/other-shop/orders/ord-1",
      { currentHost: "gom.nexusmartai.store", rootHost: "https://nexusmartai.store" },
    ],
    [
      "https://other-shop.nexusmartai.store/seller/orders",
      { currentHost: "gom.nexusmartai.store", rootHost: "https://nexusmartai.store" },
    ],
    [
      "https://evil-nexusmartai.store/orders/ord-1",
      { currentHost: "gom.nexusmartai.store", rootHost: "https://nexusmartai.store" },
    ],
    ["https://other-shop.nexusmartai.store/orders/ord-1", { currentHost: "gom.nexusmartai.store" }],
    [
      "javascript:alert(1)",
      { currentHost: "gom.nexusmartai.store", rootHost: "https://nexusmartai.store" },
    ],
    [
      "data:text/html,<h1>x</h1>",
      { currentHost: "gom.nexusmartai.store", rootHost: "https://nexusmartai.store" },
    ],
  ]) {
    assert.equal(
      sanitizeNotificationSiteLink(badLink, opts),
      null,
      `expected blocked link: ${badLink}`
    );
  }

  // normalizeBuyerNotificationsResponse attaches siteLabel for cross-shop notifications
  // (preferring explicit shop_name when provided, else subdomain slug) and omits for same-site.
  const normalized = normalizeBuyerNotificationsResponse(
    {
      items: [
        {
          id: "n-cross-sub",
          category: "ORDER",
          title: "Đơn ở shop khác",
          body: "Đang giao",
          link: "http://gom-men-lam.nexusmart.localhost:43000/orders/ord-1",
          is_read: false,
          created_at: "2026-12-02T08:05:00Z",
        },
        {
          id: "n-cross-named",
          category: "ORDER",
          title: "Đơn có tên shop",
          body: "Đã xác nhận",
          shop_name: "Gốm Men Lam Bát Tràng",
          link: "http://gom-men-lam.nexusmart.localhost:43000/orders/ord-2",
          is_read: false,
          created_at: "2026-12-02T08:04:00Z",
        },
        {
          id: "n-same-shop",
          category: "ORDER",
          title: "Đơn cùng shop",
          body: "Đã giao",
          link: "http://nha-co-be.nexusmart.localhost:43000/orders/ord-3",
          is_read: false,
          created_at: "2026-12-02T08:03:00Z",
        },
      ],
      unread_count: 3,
      total: 3,
    },
    {
      currentHost: "nha-co-be.nexusmart.localhost:43000",
      rootHost: "http://nexusmart.localhost:43000",
    }
  );
  const byId = new Map(normalized.items.map((it) => [it.id, it]));
  assert.equal(
    byId.get("n-cross-sub")?.link,
    "http://gom-men-lam.nexusmart.localhost:43000/orders/ord-1"
  );
  assert.equal(byId.get("n-cross-sub")?.siteLabel, "gom-men-lam");
  assert.equal(byId.get("n-cross-named")?.siteLabel, "Gốm Men Lam Bát Tràng");
  assert.equal(byId.get("n-same-shop")?.link, "/orders/ord-3");
  assert.equal(byId.get("n-same-shop")?.siteLabel, undefined);
});

test("run8 #1: sanitizeNotificationSiteLink enforces port and https-only rules for bare rootHost on both root and shop subdomains", () => {
  // Exact run8 rejected URLs with bare domain rootHost (no scheme/port):
  assert.equal(
    sanitizeNotificationSiteLink("https://other-shop.nexusmartai.store:8443/orders/ord-1", {
      currentHost: "gom.nexusmartai.store",
      rootHost: "nexusmartai.store",
    }),
    null
  );
  assert.equal(
    sanitizeNotificationSiteLink("http://gom-men-lam.nexusmart.localhost:9999/orders/ord-1", {
      currentHost: "nha-co-be.nexusmart.localhost:43000",
      rootHost: "nexusmart.localhost",
    }),
    null
  );
  assert.equal(
    sanitizeNotificationSiteLink("http://nexusmartai.store/seller", {
      currentHost: "gom.nexusmartai.store",
      rootHost: "nexusmartai.store",
    }),
    null
  );

  // Additional port & http downgrade checks for root, subdomain, and same-site:
  for (const [badLink, opts] of [
    // Non-standard port on bare root domain
    [
      "https://nexusmartai.store:8443/seller",
      { currentHost: "gom.nexusmartai.store", rootHost: "nexusmartai.store" },
    ],
    // Explicit :80 on https is NOT standard https port
    [
      "https://other-shop.nexusmartai.store:80/orders/ord-1",
      { currentHost: "gom.nexusmartai.store", rootHost: "nexusmartai.store" },
    ],
    // Wrong port on localhost root when rootHost is bare "nexusmart.localhost"
    [
      "http://nexusmart.localhost:9999/seller",
      { currentHost: "nha-co-be.nexusmart.localhost:43000", rootHost: "nexusmart.localhost" },
    ],
    // Missing port on localhost link when currentHost runs on :43000
    [
      "http://gom-men-lam.nexusmart.localhost/orders/ord-1",
      { currentHost: "nha-co-be.nexusmart.localhost:43000", rootHost: "nexusmart.localhost" },
    ],
    // HTTP downgrade on real domain even if rootHost or currentProtocol erroneously mentions http
    [
      "http://nexusmartai.store/orders/ord-1",
      {
        currentHost: "gom.nexusmartai.store",
        currentProtocol: "http:",
        rootHost: "nexusmartai.store",
      },
    ],
    [
      "http://other-shop.nexusmartai.store/orders/ord-1",
      {
        currentHost: "gom.nexusmartai.store",
        currentProtocol: "http:",
        rootHost: "http://nexusmartai.store",
      },
    ],
    // Same-site HTTP downgrade or wrong port rejected
    [
      "http://gom.nexusmartai.store/orders/ord-1",
      { currentHost: "gom.nexusmartai.store", rootHost: "nexusmartai.store" },
    ],
    [
      "https://gom.nexusmartai.store:8443/orders/ord-1",
      { currentHost: "gom.nexusmartai.store", rootHost: "nexusmartai.store" },
    ],
    [
      "http://nha-co-be.nexusmart.localhost:9999/orders/ord-1",
      { currentHost: "nha-co-be.nexusmart.localhost:43000", rootHost: "nexusmart.localhost" },
    ],
  ]) {
    assert.equal(
      sanitizeNotificationSiteLink(badLink, opts),
      null,
      `expected blocked link: ${badLink}`
    );
  }

  // Valid counterparts still pass:
  assert.equal(
    sanitizeNotificationSiteLink("https://other-shop.nexusmartai.store:443/orders/ord-1", {
      currentHost: "gom.nexusmartai.store",
      rootHost: "nexusmartai.store",
    }),
    "https://other-shop.nexusmartai.store/orders/ord-1"
  );
  assert.equal(
    sanitizeNotificationSiteLink("https://other-shop.nexusmartai.store/orders/ord-1", {
      currentHost: "gom.nexusmartai.store:443",
      currentProtocol: "https:",
      rootHost: "nexusmartai.store",
    }),
    "https://other-shop.nexusmartai.store/orders/ord-1"
  );
  assert.equal(
    sanitizeNotificationSiteLink("http://gom-men-lam.nexusmart.localhost:43000/orders/ord-1", {
      currentHost: "nha-co-be.nexusmart.localhost:43000",
      currentProtocol: "http:",
      rootHost: "nexusmart.localhost",
    }),
    "http://gom-men-lam.nexusmart.localhost:43000/orders/ord-1"
  );
  assert.equal(
    sanitizeNotificationSiteLink("http://nexusmart.localhost:43000/seller", {
      currentHost: "nha-co-be.nexusmart.localhost:43000",
      currentProtocol: "http:",
      rootHost: "nexusmart.localhost",
    }),
    "http://nexusmart.localhost:43000/seller"
  );
  assert.equal(
    sanitizeNotificationSiteLink("https://nexusmartai.store/seller", {
      currentHost: "gom.nexusmartai.store",
      rootHost: "nexusmartai.store",
    }),
    "https://nexusmartai.store/seller"
  );
});

test("run8 #2: sanitizeNotificationSiteLink reuses host.ts subdomain syntax & reserved brand/punycode checks", () => {
  const opts = {
    currentHost: "gom.nexusmartai.store",
    rootHost: "nexusmartai.store",
  };
  for (const badLink of [
    "https://vietcombank-uudai.nexusmartai.store/orders/1",
    "https://nexusmart-support.nexusmartai.store/orders/1",
    "https://xn--pypal-4ve.nexusmartai.store/orders/1",
    "https://a.nexusmartai.store/orders/1",
    "https://ab.nexusmartai.store/orders/1",
    `https://${"a".repeat(41)}.nexusmartai.store/orders/1`,
  ]) {
    assert.equal(
      sanitizeNotificationSiteLink(badLink, opts),
      null,
      `expected rejected subdomain link: ${badLink}`
    );
  }

  // Valid 3+ char non-reserved storefront subdomains still pass
  assert.equal(
    sanitizeNotificationSiteLink("https://gom-men-lam.nexusmartai.store/orders/1", opts),
    "https://gom-men-lam.nexusmartai.store/orders/1"
  );
});

test("run8 review #1: server-side bare currentHost inherits configured rootHost port for same-site links while preserving client host:port checks", () => {
  // Server account page passes siteHost = decodedHost without port from /s/[host],
  // while rootHost = platformOrigin with explicit port (e.g. http://nexusmart.localhost:43000).
  const serverOpts = {
    currentHost: "gom-men-lam.nexusmart.localhost",
    rootHost: "http://nexusmart.localhost:43000",
  };
  assert.equal(
    sanitizeNotificationSiteLink(
      "http://gom-men-lam.nexusmart.localhost:43000/orders/1",
      serverOpts
    ),
    "/orders/1"
  );
  // Wrong port on same shop is still rejected even when currentHost omits port.
  assert.equal(
    sanitizeNotificationSiteLink(
      "http://gom-men-lam.nexusmart.localhost:9999/orders/1",
      serverOpts
    ),
    null
  );

  const serverNormalized = normalizeBuyerNotificationsResponse(
    {
      items: [
        {
          id: "n-same-server",
          category: "ORDER",
          title: "Đơn cùng cửa hàng (SSR)",
          body: "Đang xử lý",
          link: "http://gom-men-lam.nexusmart.localhost:43000/orders/1",
          is_read: false,
          created_at: "2026-12-02T09:00:00Z",
        },
        {
          id: "n-other-server",
          category: "ORDER",
          title: "Đơn cửa hàng khác (SSR)",
          body: "Đang giao",
          link: "http://nha-co-be.nexusmart.localhost:43000/orders/2",
          is_read: false,
          created_at: "2026-12-02T08:55:00Z",
        },
      ],
      unread_count: 2,
      total: 2,
    },
    serverOpts
  );
  const serverById = new Map(serverNormalized.items.map((it) => [it.id, it]));
  assert.equal(serverById.get("n-same-server")?.link, "/orders/1");
  assert.equal(serverById.get("n-same-server")?.siteLabel, undefined);
  assert.equal(
    serverById.get("n-other-server")?.link,
    "http://nha-co-be.nexusmart.localhost:43000/orders/2"
  );
  assert.equal(serverById.get("n-other-server")?.siteLabel, "nha-co-be");

  // Client scenario (window.location.host includes explicit port) continues to work identically
  const clientOpts = {
    currentHost: "gom-men-lam.nexusmart.localhost:43000",
    currentProtocol: "http:",
    rootHost: "http://nexusmart.localhost:43000",
  };
  const clientNormalized = normalizeBuyerNotificationsResponse(
    {
      items: [
        {
          id: "n-same-client",
          category: "ORDER",
          title: "Đơn cùng cửa hàng (client)",
          body: "Đang xử lý",
          link: "http://gom-men-lam.nexusmart.localhost:43000/orders/1",
          is_read: false,
          created_at: "2026-12-02T09:00:00Z",
        },
        {
          id: "n-bad-port-client",
          category: "ORDER",
          title: "Link sai cổng",
          body: "Không hợp lệ",
          link: "http://gom-men-lam.nexusmart.localhost:9999/orders/1",
          is_read: false,
          created_at: "2026-12-02T08:50:00Z",
        },
      ],
      unread_count: 2,
      total: 2,
    },
    clientOpts
  );
  const clientById = new Map(clientNormalized.items.map((it) => [it.id, it]));
  assert.equal(clientById.get("n-same-client")?.link, "/orders/1");
  assert.equal(clientById.get("n-same-client")?.siteLabel, undefined);
  assert.equal(clientById.get("n-bad-port-client")?.link, null);
  assert.equal(clientById.get("n-bad-port-client")?.siteLabel, undefined);
});
