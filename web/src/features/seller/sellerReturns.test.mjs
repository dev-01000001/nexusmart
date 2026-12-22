// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/seller/sellerReturns.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readBoundedBody } from "../../lib/server/proxy-security.ts";
import {
  NOTIFICATION_PAGE_SIZE,
  SELLER_CHAT_UNREAD_SYNC_EVENT,
  SELLER_NOTIFICATIONS_UNREAD_SYNC_EVENT,
  bellBadgeReserveClass,
  buildSellerOwnerContactPayload,
  classifySellerChatMessage,
  clearConversationUnreadInList,
  countPendingReturns,
  extractLatestProductContextFromMessages,
  extractSellerChatUnreadSync,
  extractSellerNotificationsUnreadSync,
  extractServerNotificationUnreadCount,
  formatBellAriaLabel,
  formatBellBadge,
  formatSellerAddressLine,
  formatSellerChatSourceLabel,
  getNotificationCategoryLabel,
  getReturnStatusMeta,
  getSellerChatInitials,
  loadNextNotifications,
  markSellerConversationRead,
  normalizeAutoReplyConfig,
  normalizeProductReviewSummary,
  normalizeSellerNotification,
  normalizeSellerNotifications,
  normalizeSellerReturn,
  normalizeSellerReturns,
  parseOptionalMarkReadBody,
  shouldClearUnreadAfterReadSync,
  shouldPublishSellerUnreadSync,
  validateMarkReadPayload,
  validateRejectReason,
} from "./sellerReturns.ts";
import { normalizeReviewSummary, normalizeSellerReport } from "../assistant/assistantTypes.ts";

const WEB_SRC = resolve(fileURLToPath(new URL("../..", import.meta.url)));

test("normalizeSellerReturn parses valid payload, enforces integer VND, and sanitizes photos", () => {
  const result = normalizeSellerReturn({
    id: "ret-101",
    order_id: "ord-55",
    order_code: "NM-20261121-0055",
    buyer_id: "usr-9",
    shop_id: "shop-1",
    status: "pending",
    reason: "Sản phẩm bị lỗi đường may ở cổ áo",
    refund_amount_vnd: 249000.9,
    items: [
      {
        order_item_id: "oi-1",
        sku_id: "sku-m-navy",
        product_name: "Áo Polo Cotton 220gsm",
        sku_name: "Xanh Navy / M",
        quantity: 2,
        refund_amount_vnd: 249000,
      },
    ],
    photos: [
      "/uploads/returns/photo-1.jpg",
      "https://cdn.nexusmart.vn/returns/photo-2.jpg",
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "http://insecure.example/x.png",
      "//evil.example/leak.png",
    ],
    created_at: "2026-11-21T08:15:00Z",
  });

  assert.ok(result);
  assert.equal(result.id, "ret-101");
  assert.equal(result.status, "PENDING");
  assert.equal(result.refund_amount_vnd, 249000);
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].quantity, 2);
  assert.deepEqual(result.photos, [
    "/uploads/returns/photo-1.jpg",
    "https://cdn.nexusmart.vn/returns/photo-2.jpg",
  ]);
});

test("normalizeSellerReturn returns null for missing id or non-object", () => {
  assert.equal(normalizeSellerReturn(null), null);
  assert.equal(normalizeSellerReturn("bad"), null);
  assert.equal(normalizeSellerReturn({ order_id: "ord-1" }), null);
});

test("normalizeSellerReturns supports array, wrapped lists, and single return_request object", () => {
  const fromWrapped = normalizeSellerReturns({
    returns: [
      { id: "ret-1", status: "REQUESTED", reason: "Giao sai màu" },
      { id: "", status: "PENDING" },
    ],
  });
  assert.equal(fromWrapped.length, 1);
  assert.equal(fromWrapped[0].id, "ret-1");

  const fromSingle = normalizeSellerReturns({
    return_request: { return_id: "ret-2", status: "APPROVED", reason: "Đổi size L" },
  });
  assert.equal(fromSingle.length, 1);
  assert.equal(fromSingle[0].id, "ret-2");
  assert.equal(fromSingle[0].status, "APPROVED");

  assert.deepEqual(normalizeSellerReturns(undefined), []);
});

test("getReturnStatusMeta maps every return lifecycle status accurately", () => {
  assert.deepEqual(getReturnStatusMeta("PENDING"), {
    label: "Chờ cửa hàng phản hồi",
    tone: "warn",
    canDecide: true,
  });
  assert.deepEqual(getReturnStatusMeta("requested"), {
    label: "Chờ cửa hàng phản hồi",
    tone: "warn",
    canDecide: true,
  });
  assert.deepEqual(getReturnStatusMeta("AWAITING_SHIPMENT"), {
    label: "Chờ gửi trả hàng",
    tone: "warn",
    canDecide: false,
  });
  assert.deepEqual(getReturnStatusMeta("APPROVED"), {
    label: "Đã duyệt",
    tone: "pos",
    canDecide: false,
  });
  assert.deepEqual(getReturnStatusMeta("REJECTED"), {
    label: "Cửa hàng từ chối",
    tone: "neg",
    canDecide: false,
  });
  assert.deepEqual(getReturnStatusMeta("RETURNING"), {
    label: "Đang vận chuyển hàng trả",
    tone: "neutral",
    canDecide: false,
  });
  assert.deepEqual(getReturnStatusMeta("RECEIVED"), {
    label: "Cửa hàng đã nhận",
    tone: "warn",
    canDecide: true,
  });
  assert.deepEqual(getReturnStatusMeta("REFUNDING"), {
    label: "Đang hoàn tiền",
    tone: "neutral",
    canDecide: false,
  });
  assert.deepEqual(getReturnStatusMeta("ESCALATED"), {
    label: "Đang khiếu nại",
    tone: "neg",
    canDecide: false,
  });
  assert.deepEqual(getReturnStatusMeta("REFUNDED"), {
    label: "Đã hoàn tiền",
    tone: "pos",
    canDecide: false,
  });
  assert.deepEqual(getReturnStatusMeta("CUSTOM_STATE"), {
    label: "Đang xử lý",
    tone: "neutral",
    canDecide: false,
  });
});

test("validateRejectReason enforces trimmed length between 5 and 500 chars", () => {
  const empty = validateRejectReason("   ");
  assert.equal(empty.ok, false);
  if (!empty.ok) assert.equal(empty.code, "INVALID_REASON");

  const tooShort = validateRejectReason("  1234 ");
  assert.equal(tooShort.ok, false);

  const nonString = validateRejectReason(123456);
  assert.equal(nonString.ok, false);

  const tooLong = validateRejectReason("a".repeat(501));
  assert.equal(tooLong.ok, false);

  const valid = validateRejectReason("  Sản phẩm đã qua sử dụng và mất tem mác.  ");
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.value, "Sản phẩm đã qua sử dụng và mất tem mác.");
  }
});

test("countPendingReturns counts pending orders and return requests only", () => {
  const count = countPendingReturns([
    { status: "CONFIRMED" },
    { status: "RETURN_REQUESTED" },
    { status: "return_requested" },
    { status: "PENDING" },
    { status: "REQUESTED" },
    { status: "RETURNED" },
    { status: "APPROVED" },
    { status: "REJECTED" },
    { status: null },
  ]);
  assert.equal(count, 4);
  assert.equal(countPendingReturns(null), 0);
});

test("normalizeSellerNotifications sanitizes links and keeps the server's counts", () => {
  const normalized = normalizeSellerNotifications({
    items: [
      {
        id: "n-1",
        category: "ORDER",
        title: "Đơn mới chờ xác nhận",
        body: "Đơn NM-001 vừa được thanh toán",
        link: "/seller/orders/ord-1",
        is_read: false,
        created_at: "2026-11-21T07:00:00Z",
      },
      {
        id: "n-2",
        category: "PROMOTION",
        title: "Flash sale sắp bắt đầu",
        body: "Khung giờ 12h sắp diễn ra",
        link: "javascript:alert(1)",
        is_read: true,
        created_at: "2026-11-21T06:00:00Z",
      },
      {
        id: "n-3",
        category: "SYSTEM",
        title: "Cập nhật lịch đối soát",
        body: "Đối soát tuần này hoàn tất",
        link: "https://nexusmart.vn/seller/finance",
        is_read: false,
        created_at: "2026-11-20T18:00:00Z",
      },
    ],
    unread_count: 12,
    total: 130,
  });

  assert.equal(normalized.items.length, 3);
  assert.equal(normalized.unreadCount, 12);
  assert.equal(normalized.total, 130);
  assert.equal(normalized.items[0].link, "/seller/orders/ord-1");
  assert.equal(normalized.items[1].link, "");
  assert.equal(normalized.items[2].link, "https://nexusmart.vn/seller/finance");
  assert.equal(normalizeSellerNotification({}), null);

  assert.equal(getNotificationCategoryLabel("ORDER"), "Đơn hàng");
  assert.equal(getNotificationCategoryLabel("PROMOTION"), "Khuyến mãi");
  assert.equal(getNotificationCategoryLabel("SYSTEM"), "Hệ thống");
});

/** Notifications as the server pages them: newest first, by position in the (unread) list. */
function notificationServer(count) {
  const at = (minutesAgo) => new Date(Date.UTC(2026, 11, 22) - minutesAgo * 60_000).toISOString();
  const rows = Array.from({ length: count }, (_, i) => ({
    id: `n-${i + 1}`,
    is_read: false,
    created_at: at(i),
  }));
  const pages = (unreadOnly) => async (page) => {
    const list = unreadOnly ? rows.filter((r) => !r.is_read) : rows;
    const from = (page - 1) * NOTIFICATION_PAGE_SIZE;
    return {
      items: list.slice(from, from + NOTIFICATION_PAGE_SIZE).map((r) => ({ ...r })),
      unread_count: rows.filter((r) => !r.is_read).length,
      total: list.length,
    };
  };
  return {
    rows,
    all: pages(false),
    unread: pages(true),
    receive: (id) => rows.unshift({ id, is_read: false, created_at: at(-1) }),
  };
}
const idsOf = (list) => list.map((n) => n.id);

test("loadNextNotifications reaches notifications older than the first page", async () => {
  const server = notificationServer(120);
  let list = await loadNextNotifications([], server.all);
  assert.equal(list.items.length, 50);
  assert.deepEqual([list.total, list.unreadCount, list.hasMore], [120, 120, true]);

  list = await loadNextNotifications(list.items, server.all);
  assert.equal(list.items.length, 100);
  list = await loadNextNotifications(list.items, server.all);
  assert.deepEqual(idsOf(list.items), idsOf(server.rows));
  assert.equal(list.hasMore, false);
});

test("loadNextNotifications skips nothing after rows were read or received meanwhile", async () => {
  // Reading rows of the unread list moves the later ones forward on the server.
  const read = notificationServer(200);
  let list = await loadNextNotifications([], read.unread);
  for (const row of read.rows.slice(0, 30)) row.is_read = true;
  list = await loadNextNotifications(list.items.slice(30), read.unread);
  assert.deepEqual(idsOf(list.items), idsOf(read.rows.slice(30, 130)));

  // New ones push every row back; they show up on top once a loaded page holds them.
  const received = notificationServer(120);
  list = await loadNextNotifications([], received.all);
  received.receive("new-1");
  while (list.hasMore) list = await loadNextNotifications(list.items, received.all);
  assert.deepEqual(idsOf(list.items), idsOf(received.rows.slice(1)));

  const both = notificationServer(60);
  list = await loadNextNotifications([], both.unread);
  both.rows[0].is_read = true;
  both.receive("new-1");
  list = await loadNextNotifications(list.items.slice(1), both.unread);
  assert.deepEqual(idsOf(list.items), ["new-1", ...idsOf(both.rows.slice(2))]);
  assert.equal(list.hasMore, false);
});

test("normalizeProductReviewSummary and normalizeAutoReplyConfig handle ready and insufficient payloads", () => {
  const ready = normalizeProductReviewSummary(
    {
      product_id: "prod-1",
      review_count: 24,
      average_rating: 4.8,
      summary: "Vải mát, giữ phom sau nhiều lần giặt.",
      pros: ["Vải cotton dày dặn", "Đường may gọn"],
      cons: ["Phom hơi ôm ở vai"],
    },
    "prod-fallback"
  );
  assert.equal(ready.ready, true);
  assert.equal(ready.review_count, 24);
  assert.equal(ready.pros.length, 2);
  assert.equal(ready.cons.length, 1);

  const insufficient = normalizeProductReviewSummary(
    {
      review_count: 4,
      summary: "",
      pros: [],
      cons: [],
    },
    "prod-2"
  );
  assert.equal(insufficient.ready, false);
  assert.equal(insufficient.product_id, "prod-2");

  const autoReply = normalizeAutoReplyConfig({
    auto_reply: {
      enabled: true,
      message: "Cảm ơn bạn đã nhắn tin, shop sẽ phản hồi trong ít phút.",
      updated_at: "2026-11-21T08:00:00Z",
    },
  });
  assert.equal(autoReply.enabled, true);
  assert.equal(autoReply.message, "Cảm ơn bạn đã nhắn tin, shop sẽ phản hồi trong ít phút.");
});

test("normalizeProductReviewSummary preserves camelCase BFF output from normalizeReviewSummary(gatewayJson)", () => {
  // Real gateway GET /api/v1/products/{id}/review-summary (handlers_assistant.go:631-645)
  const gatewayReady = {
    product_id: "11111111-1111-4111-8111-111111111111",
    available: true,
    review_count: 25,
    min_reviews_required: 10,
    average_rating: 4.7,
    summary: "Chất vải mềm thoáng, giữ phom tốt sau khi giặt.",
    pros: ["Vải mát", "Đường may chắc chắn"],
    cons: ["Nên tăng 1 size nếu thích mặc rộng"],
    ai_generated: true,
    updated_at: "2026-11-25T09:15:00Z",
  };
  const bffReady = normalizeReviewSummary(gatewayReady, gatewayReady.product_id);
  const clientReady = normalizeProductReviewSummary(bffReady, "fallback-id");
  assert.equal(clientReady.product_id, gatewayReady.product_id);
  assert.equal(clientReady.ready, true);
  assert.equal(clientReady.review_count, 25);
  assert.equal(clientReady.average_rating, 4.7);
  assert.equal(clientReady.updated_at, "2026-11-25T09:15:00Z");
  assert.equal(clientReady.summary, gatewayReady.summary);
  assert.deepEqual(clientReady.pros, gatewayReady.pros);
  assert.deepEqual(clientReady.cons, gatewayReady.cons);

  // Unavailable summary with fallback copy must stay ready=false and keep actual reviewCount
  const gatewayUnavailable = {
    product_id: "22222222-2222-4222-8222-222222222222",
    available: false,
    review_count: 4,
    min_reviews_required: 10,
    average_rating: 4.5,
    summary: "Chưa đủ đánh giá để tổng hợp tự động.",
    pros: [],
    cons: [],
    ai_generated: false,
    updated_at: "2026-11-25T09:20:00Z",
  };
  const bffUnavailable = normalizeReviewSummary(gatewayUnavailable, gatewayUnavailable.product_id);
  const clientUnavailable = normalizeProductReviewSummary(bffUnavailable, "fallback-2");
  assert.equal(clientUnavailable.ready, false);
  assert.equal(clientUnavailable.review_count, 4);
  assert.equal(clientUnavailable.product_id, gatewayUnavailable.product_id);
});

test("markSellerConversationRead falls back to REST POST when WebSocket is not open, and validateMarkReadPayload validates body", async () => {
  const restCalls = [];
  const wsFailed = await markSellerConversationRead({
    conversationId: "conv-1",
    lastReadSeq: 12,
    messageId: "msg-12",
    sendWsRead: () => false,
    postRestRead: async (convId, body) => {
      restCalls.push({ convId, body });
      return { conversation_id: convId, last_read_seq: 12, unread_count: 0 };
    },
  });
  assert.equal(wsFailed, "rest");
  assert.deepEqual(restCalls, [
    { convId: "conv-1", body: { last_read_seq: 12, message_id: "msg-12" } },
  ]);

  // When WS is open and sendRead returns true, do not send duplicate REST call
  const wsOk = await markSellerConversationRead({
    conversationId: "conv-1",
    lastReadSeq: 13,
    messageId: "msg-13",
    sendWsRead: () => true,
    postRestRead: async (convId, body) => {
      restCalls.push({ convId, body });
    },
  });
  assert.equal(wsOk, "ws");
  assert.equal(restCalls.length, 1);

  assert.deepEqual(validateMarkReadPayload({ last_read_seq: 8, message_id: "msg-8" }), {
    ok: true,
    value: { last_read_seq: 8, message_id: "msg-8" },
  });
  assert.deepEqual(validateMarkReadPayload({}), { ok: true, value: {} });
  assert.equal(validateMarkReadPayload({ last_read_seq: -1 }).ok, false);
  assert.equal(validateMarkReadPayload("invalid").ok, false);
});

test("parseOptionalMarkReadBody accepts empty HTTP/2 JSON requests without Content-Length and rejects malformed JSON", async () => {
  // Chunked/HTTP2 POST with Content-Type: application/json and empty body (content-length === null)
  const emptyJsonReq = new Request("http://localhost/api/seller/chat/conversations/conv-1/read", {
    method: "POST",
    headers: { "content-type": "application/json" },
  });
  assert.equal(emptyJsonReq.headers.get("content-length"), null);
  const emptyBounded = await readBoundedBody(emptyJsonReq);
  assert.equal(emptyBounded.ok, true);
  if (emptyBounded.ok) {
    assert.deepEqual(parseOptionalMarkReadBody(emptyBounded.body), { ok: true, value: {} });
  }

  // Whitespace-only body is also treated as empty optional body
  assert.deepEqual(parseOptionalMarkReadBody(new TextEncoder().encode("   \n\t ")), {
    ok: true,
    value: {},
  });

  // Real gateway payload shape from POST /api/v1/chat/conversations/{id}/read
  const realReq = new Request("http://localhost/api/seller/chat/conversations/conv-1/read", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ last_read_seq: 4, message_id: "msg-4" }),
  });
  const realBounded = await readBoundedBody(realReq);
  assert.equal(realBounded.ok, true);
  if (realBounded.ok) {
    assert.deepEqual(parseOptionalMarkReadBody(realBounded.body), {
      ok: true,
      value: { last_read_seq: 4, message_id: "msg-4" },
    });
  }

  // Malformed JSON still fails with INVALID_JSON; invalid schema fails with INVALID_READ_PAYLOAD
  assert.deepEqual(parseOptionalMarkReadBody(new TextEncoder().encode("{not-json")), {
    ok: false,
    code: "INVALID_JSON",
  });
  assert.deepEqual(parseOptionalMarkReadBody(new TextEncoder().encode('{"last_read_seq":-5}')), {
    ok: false,
    code: "INVALID_READ_PAYLOAD",
  });

  // Route handler must use readBoundedBody + parseOptionalMarkReadBody (not content-length header heuristic)
  const routeSrc = readFileSync(
    resolve(WEB_SRC, "app/api/seller/chat/conversations/[id]/read/route.ts"),
    "utf8"
  );
  assert.ok(routeSrc.includes("readBoundedBody"));
  assert.ok(routeSrc.includes("parseOptionalMarkReadBody"));
  assert.equal(routeSrc.includes('req.headers.get("content-length")'), false);
});

test("shouldClearUnreadAfterReadSync only clears unread_count when read sync succeeded or conversation is empty", async () => {
  // When WS is closed and REST fails, markSellerConversationRead returns "failed" -> must NOT clear unread_count
  const failedResult = await markSellerConversationRead({
    conversationId: "conv-1",
    lastReadSeq: 5,
    messageId: "msg-5",
    sendWsRead: () => false,
    postRestRead: async () => {
      throw new Error("503 Service Unavailable");
    },
  });
  assert.equal(failedResult, "failed");
  assert.equal(shouldClearUnreadAfterReadSync(failedResult, true), false);
  assert.equal(shouldClearUnreadAfterReadSync("ws", true), true);
  assert.equal(shouldClearUnreadAfterReadSync("rest", true), true);
  assert.equal(shouldClearUnreadAfterReadSync(null, false), true);

  // SellerChatClient must await syncConversationRead and gate unread_count: 0 via shouldClearUnreadAfterReadSync
  const clientSrc = readFileSync(
    resolve(WEB_SRC, "app/(seller)/seller/chat/SellerChatClient.tsx"),
    "utf8"
  );
  assert.ok(clientSrc.includes("shouldClearUnreadAfterReadSync"));
  assert.equal(clientSrc.includes("void syncConversationRead("), false);
});

test("SellerOrderDetailClient passes order.payment_method into getTimelineEventTitle", () => {
  const detailSrc = readFileSync(
    resolve(WEB_SRC, "features/seller/SellerOrderDetailClient.tsx"),
    "utf8"
  );
  assert.ok(detailSrc.includes("getTimelineEventTitle(ev, order.payment_method)"));
});

test("shouldPublishSellerUnreadSync and extractSellerChatUnreadSync validate absolute unread sync payloads", () => {
  assert.equal(SELLER_CHAT_UNREAD_SYNC_EVENT, "nm:seller-chat-unread-sync");

  assert.equal(shouldPublishSellerUnreadSync(null), false);
  assert.equal(shouldPublishSellerUnreadSync(undefined), false);
  assert.equal(shouldPublishSellerUnreadSync(0), true);
  assert.equal(shouldPublishSellerUnreadSync(74), true);
  assert.equal(shouldPublishSellerUnreadSync(-1), false);
  assert.equal(shouldPublishSellerUnreadSync(1.5), false);
  assert.equal(shouldPublishSellerUnreadSync(Number.NaN), false);
  assert.equal(shouldPublishSellerUnreadSync(Number.POSITIVE_INFINITY), false);

  assert.equal(extractSellerChatUnreadSync({ unreadConversations: 3 }), 3);
  assert.equal(extractSellerChatUnreadSync({ unreadConversations: 0 }), 0);
  assert.equal(Object.is(extractSellerChatUnreadSync({ unreadConversations: -0 }), 0), true);
  assert.equal(extractSellerChatUnreadSync({ unreadConversations: -1 }), null);
  assert.equal(extractSellerChatUnreadSync({ unreadConversations: 1.5 }), null);
  assert.equal(extractSellerChatUnreadSync({ unreadConversations: Number.NaN }), null);
  assert.equal(
    extractSellerChatUnreadSync({ unreadConversations: Number.POSITIVE_INFINITY }),
    null
  );
  assert.equal(extractSellerChatUnreadSync({ unreadConversations: "3" }), null);
  assert.equal(extractSellerChatUnreadSync(null), null);
  assert.equal(extractSellerChatUnreadSync(undefined), null);
  assert.equal(extractSellerChatUnreadSync({}), null);
});

test("SellerChatClient publishes absolute unreadTotal behind server-count guard and SellerShell syncs from SELLER_CHAT_UNREAD_SYNC_EVENT", () => {
  const chatSrc = readFileSync(
    resolve(WEB_SRC, "app/(seller)/seller/chat/SellerChatClient.tsx"),
    "utf8"
  );
  assert.equal(chatSrc.includes("SELLER_CHAT_READ_EVENT"), false);
  assert.equal(chatSrc.includes("sellerChatReadBadgeDelta"), false);
  assert.equal(chatSrc.includes("nm:seller-chat-read"), false);

  const unreadTotalIdx = chatSrc.indexOf("const unreadTotal = useMemo(");
  const filteredIdx = chatSrc.indexOf("const filteredConversations = useMemo(", unreadTotalIdx);
  assert.ok(unreadTotalIdx > 0 && filteredIdx > unreadTotalIdx, "locate unreadTotal sync effect");
  const syncBlock = chatSrc.slice(unreadTotalIdx, filteredIdx);
  const guardIdx = syncBlock.indexOf(
    "if (!shouldPublishSellerUnreadSync(unreadSnapshot.serverUnreadConversations)) return;"
  );
  const dispatchIdx = syncBlock.indexOf("window.dispatchEvent(");
  assert.ok(guardIdx > 0, "sync effect must guard on shouldPublishSellerUnreadSync");
  assert.ok(
    dispatchIdx > guardIdx,
    "SELLER_CHAT_UNREAD_SYNC_EVENT dispatch must run only after the server-count guard"
  );
  assert.match(syncBlock, /new CustomEvent(?:<[^>]+>)?\(SELLER_CHAT_UNREAD_SYNC_EVENT/);
  assert.ok(syncBlock.includes("detail: { unreadConversations: unreadTotal }"));
  assert.ok(syncBlock.includes("[unreadTotal, unreadSnapshot.serverUnreadConversations]"));
  assert.equal(
    chatSrc.match(/window\.dispatchEvent\(/g)?.length ?? 0,
    1,
    "SellerChatClient must only dispatch window events via the guarded unread sync effect"
  );

  const shellSrc = readFileSync(resolve(WEB_SRC, "features/seller/SellerShell.tsx"), "utf8");
  assert.ok(shellSrc.includes("SELLER_CHAT_UNREAD_SYNC_EVENT"));
  assert.ok(shellSrc.includes("extractSellerChatUnreadSync"));
  assert.match(shellSrc, /window\.addEventListener\(SELLER_CHAT_UNREAD_SYNC_EVENT,/);
  assert.match(shellSrc, /window\.removeEventListener\(SELLER_CHAT_UNREAD_SYNC_EVENT,/);
  assert.ok(shellSrc.includes("setLiveUnreadChatCount(Math.max(0, Math.trunc(unreadChatCount)))"));
  assert.equal(shellSrc.includes("applySellerChatReadDelta"), false);
  assert.equal(shellSrc.includes("extractSellerChatReadDelta"), false);
  assert.equal(shellSrc.includes("SELLER_CHAT_READ_EVENT"), false);
});

test("qa-ops-15: formatSellerAddressLine avoids duplicating ward/province when street already contains them", () => {
  // Exact QA repro: street_address already contains ward + province
  assert.equal(
    formatSellerAddressLine({
      street_address: "Số 42 đường Lạch Tray, Phường Ngô Quyền, Thành phố Hải Phòng",
      ward_name: "Phường Ngô Quyền",
      province_name: "Thành phố Hải Phòng",
    }),
    "Số 42 đường Lạch Tray, Phường Ngô Quyền, Thành phố Hải Phòng"
  );

  // Normal split fields join cleanly
  assert.equal(
    formatSellerAddressLine({
      street_address: "Số 42 đường Lạch Tray",
      ward_name: "Phường Ngô Quyền",
      province_name: "Thành phố Hải Phòng",
    }),
    "Số 42 đường Lạch Tray, Phường Ngô Quyền, Thành phố Hải Phòng"
  );

  // Partial overlap (case-insensitive ward already present, province missing)
  assert.equal(
    formatSellerAddressLine({
      street_address: "Số 42 đường Lạch Tray, phường ngô quyền",
      ward_name: "Phường Ngô Quyền",
      province_name: "Thành phố Hải Phòng",
    }),
    "Số 42 đường Lạch Tray, phường ngô quyền, Thành phố Hải Phòng"
  );

  // Boundary safety: "Phường 10" must NOT suppress "Phường 1"
  assert.equal(
    formatSellerAddressLine({
      street_address: "123 Đường 10, Khu 10",
      ward_name: "Phường 1",
      province_name: "Thành phố Hồ Chí Minh",
    }),
    "123 Đường 10, Khu 10, Phường 1, Thành phố Hồ Chí Minh"
  );
  assert.equal(
    formatSellerAddressLine({
      street_address: "123 Lê Lợi, Phường 10",
      ward_name: "Phường 1",
      province_name: "Thành phố Hồ Chí Minh",
    }),
    "123 Lê Lợi, Phường 10, Phường 1, Thành phố Hồ Chí Minh"
  );

  assert.equal(formatSellerAddressLine(null), "");

  const profileSrc = readFileSync(
    resolve(WEB_SRC, "app/(seller)/seller/profile/SellerProfileClient.tsx"),
    "utf8"
  );
  assert.ok(profileSrc.includes("formatSellerAddressLine(pickupAddress)"));
  assert.equal(
    profileSrc.includes(
      "`${pickupAddress.street_address}, ${pickupAddress.ward_name}, ${pickupAddress.province_name}`"
    ),
    false
  );
});

test("qa-ops-11: normalizeSellerReport never leaks product_id UUID in top_products subLabel and keeps sku_code", () => {
  const report = normalizeSellerReport({
    period: "30d",
    answer: "Báo cáo doanh thu 30 ngày.",
    metrics: {
      total_orders: 4,
      gross_revenue_vnd: 778640,
      top_products: [
        {
          product_id: "641e6ea6-25f9-4e3d-a445-589413332388",
          product_name: "Áo thun Cotton Compact 220gsm Trắng",
          units_sold: 2,
          revenue_vnd: 358000,
        },
        {
          product_id: "11111111-2222-4333-8444-555555555555",
          sku_code: "BD-TEE-220-WHT-L",
          product_name: "Áo thun Cotton Compact Trắng L",
          units_sold: 1,
          revenue_vnd: 179000,
        },
      ],
    },
  });

  assert.equal(report.rows.length, 2);
  assert.equal(report.rows[0].subLabel, undefined, "must not fall back to product_id UUID");
  assert.equal(report.rows[1].subLabel, "BD-TEE-220-WHT-L", "should keep human-readable sku_code");

  // Generic rows with a leaked UUID in sub_label must also strip it
  const genericWithUuid = normalizeSellerReport({
    period: "30d",
    narrative: "Chi tiết sản phẩm",
    rows: [
      {
        name: "Sản phẩm A",
        sub_label: "641e6ea6-25f9-4e3d-a445-589413332388",
        units_sold: 3,
        revenue_vnd: 500000,
      },
    ],
  });
  assert.equal(genericWithUuid.rows[0].subLabel, undefined);
});

test("UC-S09 & UC-AI10: latest product_id extraction and unreplied tab wiring in SellerChatClient", () => {
  // Extracts the MOST RECENT product card, ignoring orders/text/product cards without ref_id
  assert.deepEqual(
    extractLatestProductContextFromMessages([
      { kind: "product", ref_id: "prod-old", body: "Áo cũ", metadata: { name: "Áo thun cũ" } },
      { kind: "text", body: "Shop còn size L không?" },
      { kind: "product", ref_id: "   ", body: "Thiếu mã" },
      {
        kind: "product",
        ref_id: "prod-latest",
        body: "Áo mới",
        metadata: { name: "Áo Polo Linen" },
      },
      { kind: "order", ref_id: "ord-1", body: "NM-001" },
    ]),
    { productId: "prod-latest", productName: "Áo Polo Linen" }
  );

  // Supports JSON body fallback when metadata is absent
  assert.deepEqual(
    extractLatestProductContextFromMessages([
      { kind: "product", ref_id: "prod-json", body: JSON.stringify({ name: "Quần Short 5 inch" }) },
    ]),
    { productId: "prod-json", productName: "Quần Short 5 inch" }
  );

  // Returns null when thread has no product cards
  assert.equal(
    extractLatestProductContextFromMessages([
      { kind: "text", body: "Chào shop" },
      { kind: "order", ref_id: "ord-9", body: "NM-009" },
    ]),
    null
  );

  const chatSrc = readFileSync(
    resolve(WEB_SRC, "app/(seller)/seller/chat/SellerChatClient.tsx"),
    "utf8"
  );
  assert.ok(chatSrc.includes("/api/seller/chat/conversations?unreplied_only=true"));
  assert.ok(chatSrc.includes('"unreplied"'));
  assert.ok(chatSrc.includes("Chưa trả lời"));
  assert.ok(chatSrc.includes("extractLatestProductContextFromMessages(activeMessages)"));
  assert.ok(chatSrc.includes("product_id:"));
});

test("Review #8: seller chat clears unread_count in unrepliedConversations and keeps active thread read across WS refetch", () => {
  const unrepliedBefore = [
    { id: "conv-1", unread_count: 3, last_message_preview: "Còn hàng không shop?" },
    { id: "conv-2", unread_count: 2, last_message_preview: "Cho mình xem size L" },
  ];
  const cleared = clearConversationUnreadInList(unrepliedBefore, "conv-1");
  assert.deepEqual(cleared, [
    { id: "conv-1", unread_count: 0, last_message_preview: "Còn hàng không shop?" },
    { id: "conv-2", unread_count: 2, last_message_preview: "Cho mình xem size L" },
  ]);
  // Original array not mutated
  assert.equal(unrepliedBefore[0].unread_count, 3);

  // Parallel WS refetch returning unread_count > 0 for active selectedId keeps active thread at 0
  const refetchedFromApi = [
    { id: "conv-1", unread_count: 1, last_message_preview: "Mình vừa nhắn thêm" },
    { id: "conv-2", unread_count: 2, last_message_preview: "Cho mình xem size L" },
  ];
  const reconciled = clearConversationUnreadInList(refetchedFromApi, "conv-1");
  assert.equal(reconciled[0].unread_count, 0);
  assert.equal(reconciled[1].unread_count, 2);

  // When no thread is open, refetched unread counts remain untouched
  const noActive = clearConversationUnreadInList(refetchedFromApi, "");
  assert.equal(noActive[0].unread_count, 1);

  const chatSrc = readFileSync(
    resolve(WEB_SRC, "app/(seller)/seller/chat/SellerChatClient.tsx"),
    "utf8"
  );
  const clearStart = chatSrc.indexOf("const clearConversationUnread = useCallback(");
  const clearEnd = chatSrc.indexOf("const syncAndClearUnread = useCallback(", clearStart);
  assert.ok(clearStart > 0 && clearEnd > clearStart, "locate clearConversationUnread block");
  const clearBlock = chatSrc.slice(clearStart, clearEnd);
  assert.ok(
    clearBlock.includes("setUnrepliedConversations("),
    "clearConversationUnread must also clear unread_count on unrepliedConversations"
  );
  assert.ok(clearBlock.includes("clearConversationUnreadInList("));

  const wsRefetchStart = chatSrc.indexOf(
    "/api/seller/chat/conversations?unreplied_only=true",
    clearEnd
  );
  const wsRefetchEnd = chatSrc.indexOf(".catch(() => null);", wsRefetchStart);
  assert.ok(wsRefetchStart > 0 && wsRefetchEnd > wsRefetchStart, "locate WS unreplied refetch");
  const wsRefetchBlock = chatSrc.slice(wsRefetchStart, wsRefetchEnd);
  assert.ok(
    wsRefetchBlock.includes("selectedIdRef.current"),
    "WS unreplied_only refetch must preserve unread_count: 0 for selectedIdRef.current"
  );
  assert.ok(wsRefetchBlock.includes("clearConversationUnreadInList("));
});

test("Review5 #2: buildSellerOwnerContactPayload sends only full_name and phone without avatar_url", () => {
  const ok = buildSellerOwnerContactPayload({
    fullName: "  Nguyễn Văn Bán  ",
    phone: " 0901234567 ",
  });
  assert.deepEqual(ok, {
    ok: true,
    payload: {
      full_name: "Nguyễn Văn Bán",
      phone: "0901234567",
    },
  });
  assert.equal("avatar_url" in ok.payload, false);
  assert.equal("avatarUrl" in ok.payload, false);

  const tooShort = buildSellerOwnerContactPayload({ fullName: " A ", phone: "0901234567" });
  assert.equal(tooShort.ok, false);

  const profileSrc = readFileSync(
    resolve(WEB_SRC, "app/(seller)/seller/profile/SellerProfileClient.tsx"),
    "utf8"
  );
  const start = profileSrc.indexOf("const submitOwnerContact = async () =>");
  const end = profileSrc.indexOf("const handleSaveOwnerContact", start);
  assert.ok(start > 0 && end > start, "locate submitOwnerContact block");
  const block = profileSrc.slice(start, end);
  assert.equal(
    block.includes("avatar_url") || block.includes("avatarUrl"),
    false,
    "submitOwnerContact must not send avatar_url to PATCH /api/auth/me"
  );
  assert.ok(block.includes("buildSellerOwnerContactPayload("));
});

test("Review8 (High): classifySellerChatMessage separates buyer, auto_reply, and seller_human and wires handleWsEvent", () => {
  const sellerId = "seller-user-1";

  assert.equal(
    classifySellerChatMessage({ sender_role: "buyer", sender_id: "buyer-1" }, sellerId),
    "buyer"
  );
  assert.equal(
    classifySellerChatMessage(
      { sender_role: "seller", sender_id: sellerId, is_auto_reply: true },
      sellerId
    ),
    "auto_reply"
  );
  assert.equal(
    classifySellerChatMessage(
      { sender_role: "seller", sender_id: "system", is_auto_reply: true },
      sellerId
    ),
    "auto_reply"
  );
  assert.equal(
    classifySellerChatMessage(
      { sender_role: "seller", sender_id: sellerId, is_auto_reply: false },
      sellerId
    ),
    "seller_human"
  );
  assert.equal(
    classifySellerChatMessage({ sender_role: "", sender_id: sellerId }, sellerId),
    "seller_human"
  );
  assert.equal(
    classifySellerChatMessage({ sender_role: "", sender_id: "buyer-1" }, sellerId),
    "buyer"
  );

  const chatSrc = readFileSync(
    resolve(WEB_SRC, "app/(seller)/seller/chat/SellerChatClient.tsx"),
    "utf8"
  );
  const wsStart = chatSrc.indexOf("const handleWsEvent = (ev: WsIncomingEvent) =>");
  const wsEnd = chatSrc.indexOf("const manager = createChatSocketManager(", wsStart);
  assert.ok(wsStart > 0 && wsEnd > wsStart, "locate handleWsEvent block");
  const wsBlock = chatSrc.slice(wsStart, wsEnd);
  assert.equal(wsBlock.includes("isSellerMessage("), false);
  assert.ok(wsBlock.includes("classifySellerChatMessage("));
  assert.ok(wsBlock.includes('if (actor === "seller_human")'));
  assert.ok(wsBlock.includes('else if (actor === "buyer")'));
  assert.ok(chatSrc.includes("const sellerSent = isSellerMessage(msg);"));
});

test("manager-05 & manager-19: getSellerChatInitials strips punctuation and formatSellerChatSourceLabel unifies shop name", () => {
  assert.equal(getSellerChatInitials("Khách hàng #f970dc"), "K");
  assert.equal(getSellerChatInitials("Khách hàng #6a85f4"), "K");
  assert.equal(getSellerChatInitials("Nguyễn Minh Quân"), "NQ");
  assert.equal(getSellerChatInitials("Đặng Lan"), "ĐL");
  assert.equal(getSellerChatInitials("An"), "AN");
  assert.equal(getSellerChatInitials("###"), "K");
  assert.equal(getSellerChatInitials(""), "K");

  assert.deepEqual(
    formatSellerChatSourceLabel("Gốm Men Lam Bát Tràng", "gom-men-lam.nexusmart.localhost"),
    { label: "Gốm Men Lam Bát Tràng", hostHint: "gom-men-lam.nexusmart.localhost" }
  );
  assert.deepEqual(formatSellerChatSourceLabel("Gốm Men Lam Bát Tràng", ""), {
    label: "Gốm Men Lam Bát Tràng",
  });
  assert.deepEqual(formatSellerChatSourceLabel("", "gom-men-lam.nexusmart.localhost"), {
    label: "Cửa hàng",
    hostHint: "gom-men-lam.nexusmart.localhost",
  });
});

test("formatBellBadge, formatBellAriaLabel, and notification unread sync extractors validate counts", () => {
  assert.equal(SELLER_NOTIFICATIONS_UNREAD_SYNC_EVENT, "nm:seller-notifications-unread-sync");

  assert.equal(formatBellBadge(0), "");
  assert.equal(formatBellAriaLabel(0), "Thông báo");

  assert.equal(formatBellBadge(5), "5");
  assert.equal(formatBellAriaLabel(5), "Thông báo, 5 chưa đọc");

  assert.equal(formatBellBadge(99), "99");
  assert.equal(formatBellAriaLabel(99), "Thông báo, 99 chưa đọc");

  assert.equal(formatBellBadge(100), "99+");
  assert.equal(formatBellAriaLabel(100), "Thông báo, 100 chưa đọc");

  assert.equal(formatBellBadge(-1), "");
  assert.equal(formatBellAriaLabel(-1), "Thông báo");
  assert.equal(formatBellBadge(Number.NaN), "");
  assert.equal(formatBellAriaLabel(Number.NaN), "Thông báo");
  assert.equal(formatBellBadge(Number.POSITIVE_INFINITY), "");
  assert.equal(formatBellAriaLabel(Number.POSITIVE_INFINITY), "Thông báo");
  assert.equal(formatBellBadge(0.5), "");
  assert.equal(formatBellAriaLabel(0.5), "Thông báo");
  assert.equal(formatBellBadge(null), "");
  assert.equal(formatBellAriaLabel(null), "Thông báo");
  assert.equal(formatBellBadge(undefined), "");
  assert.equal(formatBellAriaLabel(undefined), "Thông báo");

  assert.equal(bellBadgeReserveClass(""), "");
  assert.equal(bellBadgeReserveClass("5"), "");
  assert.equal(bellBadgeReserveClass("91"), "mr-2");
  assert.equal(bellBadgeReserveClass("99+"), "mr-4");

  assert.equal(extractSellerNotificationsUnreadSync({ unreadNotifications: 3 }), 3);
  assert.equal(extractSellerNotificationsUnreadSync({ unreadNotifications: 0 }), 0);
  assert.equal(
    Object.is(extractSellerNotificationsUnreadSync({ unreadNotifications: -0 }), 0),
    true
  );
  assert.equal(extractSellerNotificationsUnreadSync({ unreadNotifications: -1 }), null);
  assert.equal(extractSellerNotificationsUnreadSync({ unreadNotifications: 1.5 }), null);
  assert.equal(extractSellerNotificationsUnreadSync({ unreadNotifications: Number.NaN }), null);
  assert.equal(extractSellerNotificationsUnreadSync({ unreadNotifications: "3" }), null);
  assert.equal(extractSellerNotificationsUnreadSync(null), null);
  assert.equal(extractSellerNotificationsUnreadSync(undefined), null);
  assert.equal(extractSellerNotificationsUnreadSync({}), null);

  assert.equal(extractServerNotificationUnreadCount({ unread_count: 5 }), 5);
  assert.equal(extractServerNotificationUnreadCount({ unread_count: 0 }), 0);
  assert.equal(extractServerNotificationUnreadCount({ unread_count: -1 }), null);
  assert.equal(extractServerNotificationUnreadCount({ unread_count: 1.5 }), null);
  assert.equal(extractServerNotificationUnreadCount({ unread_count: Number.NaN }), null);
  assert.equal(extractServerNotificationUnreadCount({ unread_count: "3" }), null);
  assert.equal(extractServerNotificationUnreadCount({ items: [] }), null);
  assert.equal(extractServerNotificationUnreadCount(null), null);
  assert.equal(extractServerNotificationUnreadCount([]), null);
});

test("SellerShell listens to SELLER_NOTIFICATIONS_UNREAD_SYNC_EVENT and SellerInteractionClient dispatches server unread_count", () => {
  const shellSrc = readFileSync(resolve(WEB_SRC, "features/seller/SellerShell.tsx"), "utf8");
  assert.ok(shellSrc.includes("SELLER_NOTIFICATIONS_UNREAD_SYNC_EVENT"));
  assert.ok(shellSrc.includes("extractSellerNotificationsUnreadSync"));
  assert.ok(shellSrc.includes("formatBellBadge"));
  assert.ok(shellSrc.includes("formatBellAriaLabel"));
  assert.ok(shellSrc.includes("bellBadgeReserveClass"));
  assert.match(shellSrc, /window\.addEventListener\(SELLER_NOTIFICATIONS_UNREAD_SYNC_EVENT,/);
  assert.match(shellSrc, /window\.removeEventListener\(\s*SELLER_NOTIFICATIONS_UNREAD_SYNC_EVENT,/);
  assert.ok(shellSrc.includes("unreadNotificationsCount"));

  const interactionSrc = readFileSync(
    resolve(WEB_SRC, "app/(seller)/seller/engagement/SellerInteractionClient.tsx"),
    "utf8"
  );
  assert.ok(interactionSrc.includes("SELLER_NOTIFICATIONS_UNREAD_SYNC_EVENT"));
  assert.ok(interactionSrc.includes("extractServerNotificationUnreadCount"));
  assert.match(
    interactionSrc,
    /new CustomEvent(?:<[^>]+>)?\(\s*SELLER_NOTIFICATIONS_UNREAD_SYNC_EVENT/
  );
  assert.ok(interactionSrc.includes("{ detail: { unreadNotifications } }"));

  const refreshStart = interactionSrc.indexOf("const handleRefreshNotifications = async (");
  const markStart = interactionSrc.indexOf("const handleMarkNotificationRead = async (");
  const markEnd = interactionSrc.indexOf("return (", markStart);
  assert.ok(refreshStart > 0 && markStart > refreshStart && markEnd > markStart);

  const refreshBlock = interactionSrc.slice(refreshStart, markStart);
  const refreshCatch = refreshBlock.indexOf("catch (err)");
  assert.ok(refreshBlock.slice(0, refreshCatch).includes("dispatchNotificationsUnreadSync("));
  assert.equal(
    refreshBlock.slice(refreshCatch).includes("dispatchNotificationsUnreadSync("),
    false
  );

  const markBlock = interactionSrc.slice(markStart, markEnd);
  const markCatch = markBlock.indexOf("catch (err)");
  assert.ok(markBlock.slice(0, markCatch).includes("dispatchNotificationsUnreadSync("));
  assert.equal(markBlock.slice(markCatch).includes("dispatchNotificationsUnreadSync("), false);

  // The list is only the loaded part, so its length must not stand in for the server's counts.
  assert.ok(interactionSrc.includes("loadNextNotifications("));
  assert.ok(
    interactionSrc.includes("unread_only=true"),
    "unread filter covers older notifications"
  );
  assert.ok(interactionSrc.includes("Xem thêm thông báo"));
  assert.equal(interactionSrc.includes("formatInt(filteredNotifications.length)"), false);
});
