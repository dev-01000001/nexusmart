// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/seller/sellerShellData.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { SELLER_ORDERS_PAGE_SIZE, resolveSellerPendingOrdersCount } from "../../lib/a8-types.ts";
import { extractSellerUnreadChatCount } from "./sellerApiTypes.ts";
import { mapSellerShellResponse } from "./sellerShellData.ts";
import { summarizeSellerSite } from "./site/siteSummary.ts";

/**
 * Mirrors the exact legacy SellerLayout aggregation of 5 separate gateway responses:
 *   /api/v1/seller/shop
 *   /api/v1/seller/orders?page=1&page_size=20&include_status_counts=true
 *   /api/v1/seller/returns?status=PENDING&page=1&page_size=1
 *   /api/v1/seller/chat/conversations?page=1&page_size=1
 *   /api/v1/seller/site
 */
function computeLegacySellerShellProps(input, { rootDomain, requestHost, proto }) {
  const shop = input.shopRes?.shop ?? null;
  const pendingOrdersCount = resolveSellerPendingOrdersCount(input.ordersRes ?? null);
  const pendingReturnsCount = input.returnsRes
    ? Math.max(0, Math.trunc(input.returnsRes.total ?? input.returnsRes.items?.length ?? 0))
    : 0;
  const unreadChatCount = input.chatRes ? extractSellerUnreadChatCount(input.chatRes) : 0;

  let normalizedSite = null;
  const rawSite = input.siteRes?.site;
  if (rawSite && rawSite.id) {
    const subdomain = (rawSite.subdomain ?? "").trim().toLowerCase();
    const primaryHost = (
      rawSite.primary_host ||
      rawSite.host ||
      (subdomain ? `${subdomain}.${rootDomain}` : "")
    )
      .trim()
      .toLowerCase();
    normalizedSite = {
      status: rawSite.status || "DRAFT",
      primary_host: primaryHost,
      suspended_reason: rawSite.suspended_reason ?? "",
    };
  }
  const site = summarizeSellerSite(normalizedSite, requestHost, proto);

  return {
    shop,
    pendingOrdersCount,
    pendingReturnsCount,
    unreadChatCount,
    unreadNotificationsCount: 0,
    site,
  };
}

test("mapSellerShellResponse matches legacy 5-endpoint props on full healthy payload", () => {
  const sampleShop = {
    id: "shop-a",
    owner_user_id: "seller-a",
    name: "Xưởng Dệt Bạch Đằng",
    slug: "xuong-det-bach-dang",
    description: "Áo thun cotton",
    pickup_address_id: "addr-1",
    contact_phone: "0901234567",
    business_license_doc: "GPKD-010203",
    status: "ACTIVE",
    rejection_reason: "",
  };
  const statusCounts = [
    { status: "CONFIRMED", count: 15 },
    { status: "PREPARING", count: 12 },
    { status: "DELIVERED", count: 15 },
  ];
  const orderItems = [{ status: "CONFIRMED" }, { status: "DELIVERED" }];
  const rawSite = {
    id: "site-a",
    shop_id: "shop-a",
    subdomain: "bach-dang",
    primary_host: "bach-dang.nexusmart.localhost",
    status: "PUBLISHED",
    suspended_reason: "",
  };
  const opts = {
    rootDomain: "nexusmart.localhost",
    requestHost: "nexusmart.localhost:3300",
    proto: "http",
  };

  const legacy = computeLegacySellerShellProps(
    {
      shopRes: { shop: sampleShop },
      ordersRes: { items: orderItems, total: 42, status_counts: statusCounts },
      returnsRes: { items: [{ id: "ret-1" }], total: 3 },
      chatRes: { items: [{ id: "conv-1", unread_count: 2 }], total: 9, total_unread: 7 },
      siteRes: { site: rawSite },
    },
    opts
  );

  const mapped = mapSellerShellResponse(
    {
      shop: sampleShop,
      orders: { items: orderItems, total: 42, status_counts: statusCounts },
      pending_returns_count: 3,
      unread_chat_count: 7,
      site: rawSite,
    },
    opts
  );

  assert.deepEqual(mapped, legacy);
  assert.equal(mapped.pendingOrdersCount, 27);
  assert.equal(mapped.pendingReturnsCount, 3);
  assert.equal(mapped.unreadChatCount, 7);
  assert.deepEqual(mapped.site, {
    state: "published",
    host: "bach-dang.nexusmart.localhost",
    url: "http://bach-dang.nexusmart.localhost:3300",
    suspendedReason: "",
  });
});

test("mapSellerShellResponse preserves resolveSellerPendingOrdersCount 1-page fallback when status_counts is empty", () => {
  const pageItems = Array.from({ length: SELLER_ORDERS_PAGE_SIZE }, (_, idx) => ({
    status: idx < 8 ? "CONFIRMED" : idx < 13 ? "PREPARING" : "DELIVERED",
  }));
  const opts = {
    rootDomain: "nexusmart.localhost",
    requestHost: "nexusmart.localhost:3300",
    proto: "http",
  };

  const legacy = computeLegacySellerShellProps(
    {
      shopRes: { shop: null },
      ordersRes: { items: pageItems, total: 99, status_counts: [] },
      returnsRes: { items: [], total: 0 },
      chatRes: { items: [], total: 0, total_unread: 0 },
      siteRes: { site: null },
    },
    opts
  );

  const mapped = mapSellerShellResponse(
    {
      shop: null,
      orders: { items: pageItems, total: 99, status_counts: [] },
      pending_returns_count: 0,
      unread_chat_count: 0,
      site: null,
    },
    opts
  );

  assert.deepEqual(mapped, legacy);
  assert.equal(mapped.pendingOrdersCount, 13);
});

test("mapSellerShellResponse matches legacy site summary across all site states and subdomain fallback", () => {
  const opts = {
    rootDomain: "nexusmart.localhost",
    requestHost: "nexusmart.localhost:3404",
    proto: "https",
  };

  const siteCases = [
    null,
    { id: "", subdomain: "ignored", status: "PUBLISHED" },
    { id: "s-sub", shop_id: "shop-a", subdomain: "Shop-A", primary_host: "", status: "PUBLISHED" },
    {
      id: "s-custom",
      shop_id: "shop-a",
      subdomain: "shop-a",
      primary_host: "shop.example.vn",
      status: "PUBLISHED",
    },
    { id: "s-draft", shop_id: "shop-a", subdomain: "shop-a", status: "DRAFT" },
    { id: "s-empty-status", shop_id: "shop-a", subdomain: "shop-a", status: "" },
    {
      id: "s-susp",
      shop_id: "shop-a",
      primary_host: "shop-a.nexusmart.localhost",
      status: "SUSPENDED",
      suspended_reason: " Vi phạm chính sách ",
    },
    { id: "s-no-host", shop_id: "shop-a", subdomain: "", primary_host: "", status: "PUBLISHED" },
  ];

  for (const rawSite of siteCases) {
    const legacy = computeLegacySellerShellProps({ siteRes: { site: rawSite } }, opts);
    const mapped = mapSellerShellResponse({ site: rawSite }, opts);
    assert.deepEqual(mapped.site, legacy.site, `site mismatch for ${JSON.stringify(rawSite)}`);
  }
});

test("mapSellerShellResponse falls back to legacy defaults on partial or total failures", () => {
  const opts = {
    rootDomain: "nexusmart.localhost",
    requestHost: "nexusmart.localhost:3300",
    proto: "http",
  };

  // Partial failure: chat + orders degraded, shop/returns/site still intact
  const partialLegacy = computeLegacySellerShellProps(
    {
      shopRes: { shop: { id: "shop-a", name: "Shop A", status: "ACTIVE" } },
      ordersRes: null,
      returnsRes: { items: [], total: 4 },
      chatRes: null,
      siteRes: { site: { id: "site-a", subdomain: "shop-a", status: "DRAFT" } },
    },
    opts
  );
  const partialMapped = mapSellerShellResponse(
    {
      shop: {
        id: "shop-a",
        owner_user_id: "",
        name: "Shop A",
        description: "",
        pickup_address_id: "",
        contact_phone: "",
        business_license_doc: "",
        status: "ACTIVE",
        rejection_reason: "",
      },
      orders: null,
      pending_returns_count: 4,
      unread_chat_count: 0,
      site: { id: "site-a", subdomain: "shop-a", status: "DRAFT" },
      degraded: ["orders", "chat"],
    },
    opts
  );
  assert.equal(partialMapped.shop?.id, partialLegacy.shop?.id);
  assert.equal(partialMapped.pendingOrdersCount, 0);
  assert.equal(partialMapped.pendingReturnsCount, 4);
  assert.equal(partialMapped.unreadChatCount, 0);
  assert.deepEqual(partialMapped.site, partialLegacy.site);

  // Total failure (null payload) and negative/non-finite numeric edge cases
  const totalDefault = mapSellerShellResponse(null, opts);
  assert.deepEqual(totalDefault, {
    shop: null,
    pendingOrdersCount: 0,
    pendingReturnsCount: 0,
    unreadChatCount: 0,
    unreadNotificationsCount: 0,
    site: { state: "none", host: "", url: "", suspendedReason: "" },
  });

  const negativeEdge = mapSellerShellResponse(
    {
      pending_returns_count: -5,
      unread_chat_count: Number.NaN,
      unread_notifications_count: -2,
    },
    opts
  );
  assert.equal(negativeEdge.pendingReturnsCount, 0);
  assert.equal(negativeEdge.unreadChatCount, 0);
  assert.equal(negativeEdge.unreadNotificationsCount, 0);
});

test("L8: mapSellerShellResponse prefers unread_conversations_count when backend provides it and falls back to unread_chat_count", () => {
  const opts = {
    rootDomain: "nexusmart.localhost",
    requestHost: "nexusmart.localhost:3300",
    proto: "http",
  };

  const withConversationsCount = mapSellerShellResponse(
    {
      unread_conversations_count: 4,
      unread_chat_count: 19,
    },
    opts
  );
  assert.equal(withConversationsCount.unreadChatCount, 4);

  const zeroConversations = mapSellerShellResponse(
    {
      unread_conversations_count: 0,
      unread_chat_count: 12,
    },
    opts
  );
  assert.equal(zeroConversations.unreadChatCount, 0);

  const legacyOnly = mapSellerShellResponse(
    {
      unread_chat_count: 12,
    },
    opts
  );
  assert.equal(legacyOnly.unreadChatCount, 12);
});

test("mapSellerShellResponse maps unread_notifications_count to non-negative int with safe fallback", () => {
  const opts = {
    rootDomain: "nexusmart.localhost",
    requestHost: "nexusmart.localhost:3300",
    proto: "http",
  };

  assert.equal(
    mapSellerShellResponse({ unread_notifications_count: 5 }, opts).unreadNotificationsCount,
    5
  );
  assert.equal(
    mapSellerShellResponse({ unread_notifications_count: 120 }, opts).unreadNotificationsCount,
    120
  );
  assert.equal(
    mapSellerShellResponse({ unread_notifications_count: 0 }, opts).unreadNotificationsCount,
    0
  );
  assert.equal(mapSellerShellResponse({}, opts).unreadNotificationsCount, 0);
  assert.equal(
    mapSellerShellResponse({ unread_notifications_count: null }, opts).unreadNotificationsCount,
    0
  );
  assert.equal(
    mapSellerShellResponse({ unread_notifications_count: -4 }, opts).unreadNotificationsCount,
    0
  );
  assert.equal(
    mapSellerShellResponse({ unread_notifications_count: Number.NaN }, opts)
      .unreadNotificationsCount,
    0
  );
  assert.equal(
    mapSellerShellResponse({ unread_notifications_count: Number.POSITIVE_INFINITY }, opts)
      .unreadNotificationsCount,
    0
  );
  assert.equal(
    mapSellerShellResponse({ unread_notifications_count: "7" }, opts).unreadNotificationsCount,
    0
  );
  assert.equal(
    mapSellerShellResponse({ unread_notifications_count: 3.9 }, opts).unreadNotificationsCount,
    3
  );
});
