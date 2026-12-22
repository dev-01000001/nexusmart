// Unit tests for seller chat unread conversation label count & server count parsing (L8).
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/seller/sellerChatHelpers.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  countConversationsNotLoaded,
  countLoadedUnreadConversations,
  extractUnreadConversationsCount,
  parseUnreadConversationsCount,
  resolveSellerUnreadConversationLabelCount,
} from "./sellerChatHelpers.ts";
import {
  clearConversationUnreadInList,
  extractSellerChatUnreadSync,
  shouldPublishSellerUnreadSync,
} from "./sellerReturns.ts";

function makeLoadedConversations(totalLoaded, unreadCount) {
  return Array.from({ length: totalLoaded }, (_, idx) => ({
    unread_count: idx < unreadCount ? (idx % 3) + 1 : 0,
  }));
}

test("L8: shop Bach Dang — 76 total, 20 loaded (17 unread), server 70 -> 70", () => {
  const conversations = makeLoadedConversations(20, 17);
  assert.equal(countLoadedUnreadConversations(conversations), 17);
  assert.equal(
    resolveSellerUnreadConversationLabelCount({
      serverUnreadConversations: 70,
      baselineLoadedUnread: 17,
      conversations,
    }),
    70
  );
});

test("L8: reading 1 loaded unread conversation (17 -> 16) decrements label immediately to 69", () => {
  const afterReadOne = makeLoadedConversations(20, 16);
  assert.equal(
    resolveSellerUnreadConversationLabelCount({
      serverUnreadConversations: 70,
      baselineLoadedUnread: 17,
      conversations: afterReadOne,
    }),
    69
  );
});

test("L8: new unread message on previously read loaded conversation increments label immediately", () => {
  const afterNewMsg = makeLoadedConversations(20, 18);
  assert.equal(
    resolveSellerUnreadConversationLabelCount({
      serverUnreadConversations: 70,
      baselineLoadedUnread: 17,
      conversations: afterNewMsg,
    }),
    71
  );
});

test("L8: falls back to loaded unread count when server unread_conversations is missing or invalid", () => {
  const conversations = makeLoadedConversations(20, 17);
  for (const missingOrInvalid of [undefined, null, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(
      resolveSellerUnreadConversationLabelCount({
        serverUnreadConversations: missingOrInvalid,
        baselineLoadedUnread: 17,
        conversations,
      }),
      17
    );
  }
});

test("L8: server 0 and all conversations read stays 0 and never goes negative", () => {
  const allRead = makeLoadedConversations(20, 0);
  assert.equal(
    resolveSellerUnreadConversationLabelCount({
      serverUnreadConversations: 0,
      baselineLoadedUnread: 0,
      conversations: allRead,
    }),
    0
  );
  // Even if baseline was stale/higher than current loaded unread, result clamps at 0.
  assert.equal(
    resolveSellerUnreadConversationLabelCount({
      serverUnreadConversations: 0,
      baselineLoadedUnread: 2,
      conversations: allRead,
    }),
    0
  );
});

test("L8: parseUnreadConversationsCount and extractUnreadConversationsCount validate non-negative integers", () => {
  assert.equal(parseUnreadConversationsCount(0), 0);
  assert.equal(parseUnreadConversationsCount(70), 70);
  assert.equal(parseUnreadConversationsCount(-0), 0);

  for (const invalid of [undefined, null, -1, 1.25, "70", true, {}, [], Number.NaN, Infinity]) {
    assert.equal(parseUnreadConversationsCount(invalid), undefined);
  }

  assert.equal(extractUnreadConversationsCount({ unread_conversations: 70 }), 70);
  assert.equal(extractUnreadConversationsCount({ unread_conversations: 0 }), 0);
  assert.equal(extractUnreadConversationsCount({ total_unread: 70 }), undefined);
  assert.equal(extractUnreadConversationsCount({ unread_conversations: -5 }), undefined);
  assert.equal(extractUnreadConversationsCount({ unread_conversations: "70" }), undefined);
  assert.equal(extractUnreadConversationsCount(null), undefined);
});

test("seller chat unread sync follows resolveSellerUnreadConversationLabelCount down on read and up on buyer message", () => {
  const serverUnreadConversations = 2;
  const baselineLoadedUnread = 2;
  assert.equal(shouldPublishSellerUnreadSync(serverUnreadConversations), true);

  const initialConversations = [
    { id: "conv-1", unread_count: 2 },
    { id: "conv-2", unread_count: 1 },
    { id: "conv-3", unread_count: 0 },
  ];
  const initialTotal = resolveSellerUnreadConversationLabelCount({
    serverUnreadConversations,
    baselineLoadedUnread,
    conversations: initialConversations,
  });
  assert.equal(initialTotal, 2);
  assert.equal(extractSellerChatUnreadSync({ unreadConversations: initialTotal }), 2);

  // Mark the first conversation read -> label and synced badge both drop to 1.
  const afterReadFirst = clearConversationUnreadInList(initialConversations, "conv-1");
  const afterReadTotal = resolveSellerUnreadConversationLabelCount({
    serverUnreadConversations,
    baselineLoadedUnread,
    conversations: afterReadFirst,
  });
  assert.equal(afterReadTotal, 1);
  assert.equal(extractSellerChatUnreadSync({ unreadConversations: afterReadTotal }), 1);

  // A buyer message arrives on the previously read third conversation -> label and synced badge rise back to 2.
  const afterBuyerMsgThird = afterReadFirst.map((conv) =>
    conv.id === "conv-3" ? { ...conv, unread_count: conv.unread_count + 1 } : conv
  );
  const afterBuyerMsgTotal = resolveSellerUnreadConversationLabelCount({
    serverUnreadConversations,
    baselineLoadedUnread,
    conversations: afterBuyerMsgThird,
  });
  assert.equal(afterBuyerMsgTotal, 2);
  assert.equal(extractSellerChatUnreadSync({ unreadConversations: afterBuyerMsgTotal }), 2);
});

test("unanswered conversations beyond the loaded page stay in the tab's number", () => {
  const beyond = countConversationsNotLoaded(135, 100);
  assert.equal(100 + beyond, 135);
  // One answered and gone from the page: the number steps down at once.
  assert.equal(99 + beyond, 134);
});

test("unanswered number is the loaded page when the server total is missing, invalid or smaller", () => {
  for (const total of [undefined, null, "35", -1, 2.5, 7]) {
    assert.equal(countConversationsNotLoaded(total, 20), 0);
  }
});
