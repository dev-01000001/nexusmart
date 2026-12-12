package store

import (
	"context"
	"errors"
	"strconv"
	"testing"
	"time"
)

func TestMemStoreConversationMessagesAndCursors(t *testing.T) {
	ctx := context.Background()
	st := NewMemStore()

	// Idempotent CreateOrGetConversation.
	c1, created, err := st.CreateOrGetConversation(ctx, "buyer-1", "shop-1", "shop1.nexusmart.localhost")
	if err != nil || !created {
		t.Fatalf("expected created conversation, got created=%v err=%v", created, err)
	}
	c2, created2, err := st.CreateOrGetConversation(ctx, "buyer-1", "shop-1", "shop1.nexusmart.localhost")
	if err != nil || created2 || c2.ID != c1.ID {
		t.Fatalf("expected idempotent conversation %s, got id=%s created=%v err=%v", c1.ID, c2.ID, created2, err)
	}

	// Send 5 messages + duplicate client_msg_id retry.
	var msgs []Message
	for i := 1; i <= 5; i++ {
		role := RoleBuyer
		sender := "buyer-1"
		if i%2 == 0 {
			role = RoleSeller
			sender = "seller-1"
		}
		m, wasCreated, err := st.CreateMessage(ctx, CreateMessageInput{
			ConversationID: c1.ID,
			SenderID:       sender,
			SenderRole:     role,
			Kind:           KindText,
			Body:           "msg-" + strconv.Itoa(i),
			ClientMsgID:    "cid-" + strconv.Itoa(i),
		})
		if err != nil || !wasCreated {
			t.Fatalf("create message %d failed: created=%v err=%v", i, wasCreated, err)
		}
		msgs = append(msgs, m)
	}

	dup, wasCreated, err := st.CreateMessage(ctx, CreateMessageInput{
		ConversationID: c1.ID,
		SenderID:       "buyer-1",
		SenderRole:     RoleBuyer,
		Kind:           KindText,
		Body:           "msg-1",
		ClientMsgID:    "cid-1",
	})
	if err != nil || wasCreated || dup.ID != msgs[0].ID {
		t.Fatalf("expected idempotent retry returning %s, got id=%s created=%v err=%v", msgs[0].ID, dup.ID, wasCreated, err)
	}

	// Paginate backwards using numeric seq and UUID cursors.
	page1, err := st.ListMessages(ctx, ListMessagesInput{ConversationID: c1.ID, Limit: 2})
	if err != nil {
		t.Fatalf("list page1: %v", err)
	}
	if len(page1.Messages) != 2 || page1.Messages[0].Seq != msgs[3].Seq || page1.Messages[1].Seq != msgs[4].Seq || !page1.HasMore {
		t.Fatalf("unexpected page1: %+v", page1)
	}

	page2, err := st.ListMessages(ctx, ListMessagesInput{ConversationID: c1.ID, Before: page1.NextBefore, Limit: 2})
	if err != nil {
		t.Fatalf("list page2: %v", err)
	}
	if len(page2.Messages) != 2 || page2.Messages[0].Seq != msgs[1].Seq || page2.Messages[1].Seq != msgs[2].Seq || !page2.HasMore {
		t.Fatalf("unexpected page2: %+v", page2)
	}

	// Use UUID cursor for page3.
	page3, err := st.ListMessages(ctx, ListMessagesInput{ConversationID: c1.ID, Before: page2.Messages[0].ID, Limit: 2})
	if err != nil {
		t.Fatalf("list page3: %v", err)
	}
	if len(page3.Messages) != 1 || page3.Messages[0].Seq != msgs[0].Seq || page3.HasMore {
		t.Fatalf("unexpected page3: %+v", page3)
	}

	// Sync newer messages using after cursor (both numeric seq and UUID).
	syncRes, err := st.ListMessages(ctx, ListMessagesInput{ConversationID: c1.ID, After: msgs[1].ID, Limit: 10})
	if err != nil {
		t.Fatalf("sync after uuid: %v", err)
	}
	if len(syncRes.Messages) != 3 || syncRes.Messages[0].Seq != msgs[2].Seq || syncRes.Messages[2].Seq != msgs[4].Seq {
		t.Fatalf("unexpected sync result: %+v", syncRes)
	}

	// Unread counts & monotonic MarkRead.
	// Buyer has 2 seller msgs (seq 2, 4); Seller has 3 buyer msgs (seq 1, 3, 5).
	buyerConvs, err := st.ListConversations(ctx, ListConversationsFilter{UserID: "buyer-1", Scope: ScopeBuyer})
	if err != nil || buyerConvs.Total != 1 || buyerConvs.TotalUnread != 2 {
		t.Fatalf("unexpected buyer list: %+v err=%v", buyerConvs, err)
	}
	sellerConvs, err := st.ListConversations(ctx, ListConversationsFilter{UserID: "seller-1", CallerShopID: "shop-1", Scope: ScopeSeller, UnrepliedOnly: true})
	if err != nil || sellerConvs.Total != 1 || sellerConvs.TotalUnread != 3 {
		t.Fatalf("unexpected seller unreplied list: %+v err=%v", sellerConvs, err)
	}

	// Mark read up to msg[1] (seq 2) for buyer -> 1 remaining unread (seq 4).
	mr1, err := st.MarkRead(ctx, c1.ID, RoleBuyer, 0, msgs[1].ID)
	if err != nil || mr1.LastReadSeq != msgs[1].Seq || mr1.UnreadCount != 1 {
		t.Fatalf("unexpected mr1: %+v err=%v", mr1, err)
	}
	// Mark read to default latest -> 0 remaining unread.
	mr2, err := st.MarkRead(ctx, c1.ID, RoleBuyer, 0, "")
	if err != nil || mr2.LastReadSeq != msgs[4].Seq || mr2.UnreadCount != 0 {
		t.Fatalf("unexpected mr2: %+v err=%v", mr2, err)
	}
	// Out-of-order smaller seq must NOT move cursor backward.
	mr3, err := st.MarkRead(ctx, c1.ID, RoleBuyer, msgs[0].Seq, "")
	if err != nil || mr3.LastReadSeq != msgs[4].Seq || mr3.UnreadCount != 0 {
		t.Fatalf("expected monotonic cursor %d, got %+v err=%v", msgs[4].Seq, mr3, err)
	}

	// Atomic cooldown claim.
	t0 := time.Date(2026, 11, 21, 10, 0, 0, 0, time.UTC)
	ok, err := st.ClaimAutoReplySlot(ctx, c1.ID, t0, 30*time.Minute)
	if err != nil || !ok {
		t.Fatalf("first claim should succeed: ok=%v err=%v", ok, err)
	}
	ok2, err := st.ClaimAutoReplySlot(ctx, c1.ID, t0.Add(10*time.Minute), 30*time.Minute)
	if err != nil || ok2 {
		t.Fatalf("second claim within cooldown should fail: ok=%v err=%v", ok2, err)
	}
	ok3, err := st.ClaimAutoReplySlot(ctx, c1.ID, t0.Add(30*time.Minute), 30*time.Minute)
	if err != nil || !ok3 {
		t.Fatalf("claim after cooldown should succeed: ok=%v err=%v", ok3, err)
	}

	// Atomic greeting claim: blocked within 24h of prior auto-reply (last_auto_reply_at = t0+30m),
	// allowed once >24h has elapsed since both last_greeting_at and last_auto_reply_at.
	tAuto := t0.Add(30 * time.Minute)
	if gBlocked, err := st.ClaimGreetingSlot(ctx, c1.ID, tAuto.Add(time.Second), 24*time.Hour); err != nil || gBlocked {
		t.Fatalf("greeting claim 1s after auto-reply should fail: ok=%v err=%v", gBlocked, err)
	}
	if gBefore24h, err := st.ClaimGreetingSlot(ctx, c1.ID, tAuto.Add(24*time.Hour-time.Second), 24*time.Hour); err != nil || gBefore24h {
		t.Fatalf("greeting claim 23h59m59s after auto-reply should fail: ok=%v err=%v", gBefore24h, err)
	}
	if gAfter24h, err := st.ClaimGreetingSlot(ctx, c1.ID, tAuto.Add(24*time.Hour+time.Minute), 24*time.Hour); err != nil || !gAfter24h {
		t.Fatalf("greeting claim >24h after auto-reply should succeed: ok=%v err=%v", gAfter24h, err)
	}

	// Fresh conversation: greeting first -> keyword/auto-reply immediately after still succeeds (last_auto_reply_at untouched).
	cGreet, _, _ := st.CreateOrGetConversation(ctx, "buyer-greet-only", "shop-1", "")
	if g1, err := st.ClaimGreetingSlot(ctx, cGreet.ID, t0, 24*time.Hour); err != nil || !g1 {
		t.Fatalf("first greeting claim should succeed: ok=%v err=%v", g1, err)
	}
	if g2, err := st.ClaimGreetingSlot(ctx, cGreet.ID, t0.Add(7*time.Second), 24*time.Hour); err != nil || g2 {
		t.Fatalf("second greeting claim within 24h should fail: ok=%v err=%v", g2, err)
	}
	if a1, err := st.ClaimAutoReplySlot(ctx, cGreet.ID, t0.Add(time.Second), 30*time.Minute); err != nil || !a1 {
		t.Fatalf("auto-reply immediately after greeting should succeed: ok=%v err=%v", a1, err)
	}
	if g3, err := st.ClaimGreetingSlot(ctx, cGreet.ID, t0.Add(24*time.Hour), 24*time.Hour); err != nil || g3 {
		t.Fatalf("greeting claim 23h59m59s after follow-up auto-reply should fail: ok=%v err=%v", g3, err)
	}
	if g4, err := st.ClaimGreetingSlot(ctx, cGreet.ID, t0.Add(24*time.Hour+time.Second), 24*time.Hour); err != nil || !g4 {
		t.Fatalf("greeting claim at +24h after both greeting and auto-reply should succeed: ok=%v err=%v", g4, err)
	}
	if _, err := st.ClaimGreetingSlot(ctx, "missing-conv", t0, 24*time.Hour); !errors.Is(err, ErrNotFound) {
		t.Fatalf("greeting claim on missing conversation: want ErrNotFound, got %v", err)
	}

	// Multi-conversation missed messages only returns conversations accessible to caller.
	cOther, _, _ := st.CreateOrGetConversation(ctx, "buyer-other", "shop-other", "")
	_, _, _ = st.CreateMessage(ctx, CreateMessageInput{
		ConversationID: cOther.ID,
		SenderID:       "buyer-other",
		SenderRole:     RoleBuyer,
		Kind:           KindText,
		Body:           "secret other convo",
	})
	missed, err := st.ListMissedMessages(ctx, "buyer-1", "", strconv.FormatInt(msgs[2].Seq, 10), 20)
	if err != nil {
		t.Fatalf("list missed: %v", err)
	}
	if len(missed.Messages) != 2 || missed.Messages[0].Seq != msgs[3].Seq || missed.Messages[1].Seq != msgs[4].Seq {
		t.Fatalf("unexpected missed messages (must not leak other conv): %+v", missed)
	}

	// Mutually exclusive cursors rejected.
	if _, err := st.ListMessages(ctx, ListMessagesInput{ConversationID: c1.ID, Before: "5", After: "1"}); !errors.Is(err, ErrInvalidArgument) {
		t.Fatalf("expected ErrInvalidArgument for before+after, got %v", err)
	}
}

func TestMemStoreUnrepliedIgnoresAutoReply(t *testing.T) {
	ctx := context.Background()
	st := NewMemStore()

	conv, _, err := st.CreateOrGetConversation(ctx, "buyer-auto", "shop-auto", "shop-auto.nexusmart.localhost")
	if err != nil {
		t.Fatalf("CreateOrGetConversation: %v", err)
	}

	// Empty conversation has no human sender yet -> not in UnrepliedOnly.
	emptyRes, err := st.ListConversations(ctx, ListConversationsFilter{
		UserID: "seller-auto", CallerShopID: "shop-auto", Scope: ScopeSeller, UnrepliedOnly: true,
	})
	if err != nil || emptyRes.Total != 0 {
		t.Fatalf("empty conv must not appear in UnrepliedOnly: res=%+v err=%v", emptyRes, err)
	}

	// 1. Buyer sends message -> enters UnrepliedOnly (unread=1 for seller).
	if _, _, err := st.CreateMessage(ctx, CreateMessageInput{
		ConversationID: conv.ID,
		SenderID:       "buyer-auto",
		SenderRole:     RoleBuyer,
		Kind:           KindText,
		Body:           "Shop còn size M không?",
	}); err != nil {
		t.Fatalf("buyer message 1: %v", err)
	}

	// 2. Shop auto-reply fires (is_auto_reply=true, sender_role=seller) -> MUST STAY in UnrepliedOnly,
	//    while preview reflects the auto-reply and seller unread count stays 1 (buyer unread=1).
	const autoBody = "Cảm ơn bạn đã nhắn tin, shop sẽ phản hồi sớm!"
	if _, _, err := st.CreateMessage(ctx, CreateMessageInput{
		ConversationID: conv.ID,
		SenderID:       "shop:shop-auto",
		SenderRole:     RoleSeller,
		Kind:           KindText,
		Body:           autoBody,
		IsAutoReply:    true,
	}); err != nil {
		t.Fatalf("auto-reply message: %v", err)
	}

	unrepliedAfterAuto, err := st.ListConversations(ctx, ListConversationsFilter{
		UserID: "seller-auto", CallerShopID: "shop-auto", Scope: ScopeSeller, UnrepliedOnly: true,
	})
	if err != nil || unrepliedAfterAuto.Total != 1 || len(unrepliedAfterAuto.Conversations) != 1 {
		t.Fatalf("after auto-reply: want 1 unreplied conversation, got res=%+v err=%v", unrepliedAfterAuto, err)
	}
	gotConv := unrepliedAfterAuto.Conversations[0]
	if gotConv.LastMessagePreview != autoBody || gotConv.LastMessageSenderRole != RoleSeller || gotConv.LastHumanSenderRole != RoleBuyer {
		t.Fatalf("unexpected conversation fields after auto-reply: %+v", gotConv)
	}
	if gotConv.UnreadCount != 1 || unrepliedAfterAuto.TotalUnread != 1 {
		t.Fatalf("seller unread count after buyer+auto-reply: want 1, got conv=%d total=%d", gotConv.UnreadCount, unrepliedAfterAuto.TotalUnread)
	}
	buyerList, err := st.ListConversations(ctx, ListConversationsFilter{UserID: "buyer-auto", Scope: ScopeBuyer})
	if err != nil || buyerList.TotalUnread != 1 {
		t.Fatalf("buyer unread count after auto-reply: want 1, got res=%+v err=%v", buyerList, err)
	}

	// 3. Human seller sends real reply (is_auto_reply=false) -> leaves UnrepliedOnly.
	if _, _, err := st.CreateMessage(ctx, CreateMessageInput{
		ConversationID: conv.ID,
		SenderID:       "seller-auto",
		SenderRole:     RoleSeller,
		Kind:           KindText,
		Body:           "Dạ còn size M ạ",
		IsAutoReply:    false,
	}); err != nil {
		t.Fatalf("seller human reply: %v", err)
	}
	unrepliedAfterSeller, err := st.ListConversations(ctx, ListConversationsFilter{
		UserID: "seller-auto", CallerShopID: "shop-auto", Scope: ScopeSeller, UnrepliedOnly: true,
	})
	if err != nil || unrepliedAfterSeller.Total != 0 || len(unrepliedAfterSeller.Conversations) != 0 {
		t.Fatalf("after human seller reply: want 0 unreplied, got res=%+v err=%v", unrepliedAfterSeller, err)
	}

	// 4. Buyer messages again -> re-enters UnrepliedOnly (and stays after another auto-reply).
	if _, _, err := st.CreateMessage(ctx, CreateMessageInput{
		ConversationID: conv.ID,
		SenderID:       "buyer-auto",
		SenderRole:     RoleBuyer,
		Kind:           KindText,
		Body:           "Cho mình xem màu đen nhé",
	}); err != nil {
		t.Fatalf("buyer message 2: %v", err)
	}
	if _, _, err := st.CreateMessage(ctx, CreateMessageInput{
		ConversationID: conv.ID,
		SenderID:       "shop:shop-auto",
		SenderRole:     RoleSeller,
		Kind:           KindText,
		Body:           "Shop đã nhận được tin nhắn của bạn.",
		IsAutoReply:    true,
	}); err != nil {
		t.Fatalf("second auto-reply: %v", err)
	}
	unrepliedAgain, err := st.ListConversations(ctx, ListConversationsFilter{
		UserID: "seller-auto", CallerShopID: "shop-auto", Scope: ScopeSeller, UnrepliedOnly: true,
	})
	if err != nil || unrepliedAgain.Total != 1 || len(unrepliedAgain.Conversations) != 1 {
		t.Fatalf("after buyer follow-up + auto-reply: want 1 unreplied, got res=%+v err=%v", unrepliedAgain, err)
	}
	if unrepliedAgain.Conversations[0].UnreadCount != 2 {
		t.Fatalf("seller unread count after 2 buyer messages: want 2, got %d", unrepliedAgain.Conversations[0].UnreadCount)
	}
}

func TestMarkReadClampsSeqOnEmptyConversation(t *testing.T) {
	ctx := context.Background()
	st := NewMemStore()

	conv, _, err := st.CreateOrGetConversation(ctx, "buyer-empty", "shop-empty", "")
	if err != nil {
		t.Fatalf("CreateOrGetConversation: %v", err)
	}

	// Passing a future lastReadSeq on an empty conversation (LastMessageSeq == 0) must clamp to 0.
	res, err := st.MarkRead(ctx, conv.ID, RoleBuyer, 999999, "")
	if err != nil {
		t.Fatalf("MarkRead on empty conv: %v", err)
	}
	if res.LastReadSeq != 0 {
		t.Fatalf("L23: expected LastReadSeq clamped to 0 on empty conversation, got %d", res.LastReadSeq)
	}

	// Subsequent seller message must be counted as unread (not hidden by a huge cursor).
	if _, _, err := st.CreateMessage(ctx, CreateMessageInput{
		ConversationID: conv.ID,
		SenderID:       "seller-empty",
		SenderRole:     RoleSeller,
		Kind:           KindText,
		Body:           "Hello!",
	}); err != nil {
		t.Fatalf("CreateMessage: %v", err)
	}
	unread, err := st.CountUnread(ctx, conv.ID, RoleBuyer)
	if err != nil || unread != 1 {
		t.Fatalf("L23: expected 1 unread after clamped MarkRead, got unread=%d err=%v", unread, err)
	}
}
