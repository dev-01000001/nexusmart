package grpcserver

import (
	"context"
	"strings"
	"testing"

	"github.com/google/uuid"
	chatv1 "github.com/nexusmart/core/gen/go/nexusmart/chat/v1"
	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/chat/internal/assistantclient"
	"github.com/nexusmart/core/services/chat/internal/hub"
	"github.com/nexusmart/core/services/chat/internal/orderclient"
	"github.com/nexusmart/core/services/chat/internal/promotionclient"
	"github.com/nexusmart/core/services/chat/internal/service"
	"github.com/nexusmart/core/services/chat/internal/store"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

type stubVoucherVerifier struct{}

func (stubVoucherVerifier) VerifyShopVoucher(_ context.Context, shopID, voucherID, _ string) (promotionclient.VerifiedVoucher, error) {
	return promotionclient.VerifiedVoucher{
		ID:            voucherID,
		Code:          "SHOP10",
		Title:         "Giảm 10% đơn từ 100.000₫",
		DiscountLabel: "Giảm 10%",
		MinOrderVND:   100000,
		EndsAt:        "2026-12-31T00:00:00Z",
	}, nil
}

type stubReturnReader struct {
	cases map[string]orderclient.ReturnCase
}

func (s stubReturnReader) GetReturnRequest(_ context.Context, returnID string) (orderclient.ReturnCase, error) {
	rc, ok := s.cases[returnID]
	if !ok {
		return orderclient.ReturnCase{}, orderclient.ErrReturnNotFound
	}
	return rc, nil
}

type stubTicketReader struct {
	tickets map[string]assistantclient.SupportTicket
}

func (s stubTicketReader) GetSupportTicket(_ context.Context, ticketID string) (assistantclient.SupportTicket, error) {
	tk, ok := s.tickets[ticketID]
	if !ok {
		return assistantclient.SupportTicket{}, assistantclient.ErrTicketNotFound
	}
	return tk, nil
}

func claimsCtx(userID, role, shopID string) context.Context {
	c := &auth.Claims{Role: role, ShopID: shopID}
	c.Subject = userID
	return auth.WithClaims(context.Background(), c)
}

func TestGRPCServer_TronBo0912_AllNewRPCsAndErrorPrefixes(t *testing.T) {
	st := store.NewMemStore()
	h := hub.New(nil, "inst-grpc-0912", nil, nil)

	buyerID := uuid.NewString()
	shopID := uuid.NewString()
	sellerID := uuid.NewString()
	cskhID := uuid.NewString()

	buyerCtx := claimsCtx(buyerID, auth.RoleBuyer, "")
	sellerCtx := claimsCtx(sellerID, auth.RoleSeller, shopID)
	cskhCtx := claimsCtx(cskhID, auth.RoleCSKH, "")

	returnCases := map[string]orderclient.ReturnCase{
		"ret-open":   {ReturnID: "ret-open", BuyerID: buyerID, ShopID: shopID, Status: orderv1.ReturnStatus_RETURN_STATUS_ESCALATED},
		"ret-closed": {ReturnID: "ret-closed", BuyerID: buyerID, ShopID: shopID, Status: orderv1.ReturnStatus_RETURN_STATUS_CLOSED},
	}
	tickets := map[string]assistantclient.SupportTicket{}

	svc := service.NewChatService(st, h, nil, nil, nil,
		service.WithVoucherVerifier(stubVoucherVerifier{}),
		service.WithReturnCaseReader(stubReturnReader{cases: returnCases}),
		service.WithSupportTicketReader(stubTicketReader{tickets: tickets}),
		service.WithOutboxEnabled(false),
	)
	srv := New(svc)

	// 1. Create conversation + voucher card seller-only error & happy path.
	convResp, err := srv.CreateOrGetConversation(buyerCtx, &chatv1.CreateOrGetConversationRequest{ShopId: shopID})
	if err != nil {
		t.Fatalf("CreateOrGetConversation: %v", err)
	}
	convID := convResp.GetConversation().GetId()

	if _, err := srv.SendMessage(buyerCtx, &chatv1.SendMessageRequest{
		ConversationId: convID,
		Kind:           chatv1.MessageKind_MESSAGE_KIND_VOUCHER,
		RefId:          "v-1",
	}); status.Code(err) != codes.PermissionDenied || !strings.HasPrefix(status.Convert(err).Message(), "VOUCHER_MESSAGE_SELLER_ONLY:") {
		t.Fatalf("buyer voucher send err = %v, want PermissionDenied VOUCHER_MESSAGE_SELLER_ONLY:", err)
	}

	vResp, err := srv.SendMessage(sellerCtx, &chatv1.SendMessageRequest{
		ConversationId: convID,
		Kind:           chatv1.MessageKind_MESSAGE_KIND_VOUCHER,
		RefId:          "v-1",
	})
	if err != nil || vResp.GetMessage().GetKind() != chatv1.MessageKind_MESSAGE_KIND_VOUCHER || vResp.GetMessage().GetBody() != "SHOP10" {
		t.Fatalf("seller voucher send = %+v err=%v", vResp, err)
	}

	// 2. Quick replies round-trip via UpsertAutoReplyConfig / GetAutoReplyConfig.
	upResp, err := srv.UpsertAutoReplyConfig(sellerCtx, &chatv1.UpsertAutoReplyConfigRequest{
		Config: &chatv1.AutoReplyConfig{
			ShopId: shopID,
			QuickReplies: []*chatv1.QuickReply{
				{Id: "qr-1", Title: "Cảm ơn", Text: "Cảm ơn bạn đã mua sắm tại cửa hàng."},
			},
		},
	})
	if err != nil || len(upResp.GetConfig().GetQuickReplies()) != 1 {
		t.Fatalf("UpsertAutoReplyConfig quick_replies = %+v err=%v", upResp, err)
	}
	getResp, err := srv.GetAutoReplyConfig(sellerCtx, &chatv1.GetAutoReplyConfigRequest{ShopId: shopID})
	if err != nil || len(getResp.GetConfig().GetQuickReplies()) != 1 || getResp.GetConfig().GetQuickReplies()[0].GetTitle() != "Cảm ơn" {
		t.Fatalf("GetAutoReplyConfig quick_replies = %+v err=%v", getResp, err)
	}

	// 3. BlockBuyer / ListBlockedBuyers / BUYER_BLOCKED_BY_SHOP / UnblockBuyer.
	blkResp, err := srv.BlockBuyer(sellerCtx, &chatv1.BlockBuyerRequest{BuyerId: buyerID, Reason: "Spam"})
	if err != nil || blkResp.GetAlreadyBlocked() || blkResp.GetBlocked().GetBuyerId() != buyerID {
		t.Fatalf("BlockBuyer = %+v err=%v", blkResp, err)
	}
	listBlk, err := srv.ListBlockedBuyers(sellerCtx, &chatv1.ListBlockedBuyersRequest{Page: 1, PageSize: 10})
	if err != nil || listBlk.GetTotal() != 1 {
		t.Fatalf("ListBlockedBuyers = %+v err=%v", listBlk, err)
	}
	if _, err := srv.SendMessage(buyerCtx, &chatv1.SendMessageRequest{
		ConversationId: convID,
		Kind:           chatv1.MessageKind_MESSAGE_KIND_TEXT,
		Body:           "Blocked msg",
	}); status.Code(err) != codes.PermissionDenied || !strings.HasPrefix(status.Convert(err).Message(), "BUYER_BLOCKED_BY_SHOP:") {
		t.Fatalf("blocked buyer send err = %v, want PermissionDenied BUYER_BLOCKED_BY_SHOP:", err)
	}
	unblkResp, err := srv.UnblockBuyer(sellerCtx, &chatv1.UnblockBuyerRequest{BuyerId: buyerID})
	if err != nil || !unblkResp.GetOk() || !unblkResp.GetWasBlocked() {
		t.Fatalf("UnblockBuyer = %+v err=%v", unblkResp, err)
	}

	// 4. GetShopResponseStats public (anonymous context allowed, non-UUID rejected).
	if _, err := srv.GetShopResponseStats(context.Background(), &chatv1.GetShopResponseStatsRequest{ShopId: "bad"}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("invalid shop_id stats err = %v, want InvalidArgument", err)
	}
	statsResp, err := srv.GetShopResponseStats(context.Background(), &chatv1.GetShopResponseStatsRequest{ShopId: shopID})
	if err != nil || statsResp.GetWindowDays() != 30 {
		t.Fatalf("public GetShopResponseStats = %+v err=%v", statsResp, err)
	}

	// 5. AdminListCaseMessages (open OK, closed -> FailedPrecondition CASE_NOT_OPEN).
	caseResp, err := srv.AdminListCaseMessages(cskhCtx, &chatv1.AdminListCaseMessagesRequest{ReturnId: "ret-open", PageSize: 10})
	if err != nil || caseResp.GetConversation().GetId() != convID || len(caseResp.GetMessages()) != 1 {
		t.Fatalf("AdminListCaseMessages(open) = %+v err=%v", caseResp, err)
	}
	if _, err := srv.AdminListCaseMessages(cskhCtx, &chatv1.AdminListCaseMessagesRequest{ReturnId: "ret-closed"}); status.Code(err) != codes.FailedPrecondition || !strings.HasPrefix(status.Convert(err).Message(), "CASE_NOT_OPEN:") {
		t.Fatalf("AdminListCaseMessages(closed) err = %v, want FailedPrecondition CASE_NOT_OPEN:", err)
	}

	// 6. SupportListMessages / SupportSendMessage & canonical domain error codes.
	tickets["tk-open"] = assistantclient.SupportTicket{ID: "tk-open", UserID: buyerID, ShopID: shopID, ChatConversationID: convID, Status: "in_progress", AssignedTo: cskhID}
	tickets["tk-closed"] = assistantclient.SupportTicket{ID: "tk-closed", UserID: buyerID, ShopID: shopID, ChatConversationID: convID, Status: "closed", AssignedTo: cskhID}
	tickets["tk-other"] = assistantclient.SupportTicket{ID: "tk-other", UserID: buyerID, ShopID: shopID, ChatConversationID: convID, Status: "in_progress", AssignedTo: "other-cskh"}
	tickets["tk-noconv"] = assistantclient.SupportTicket{ID: "tk-noconv", UserID: buyerID, ShopID: shopID, ChatConversationID: "", Status: "in_progress", AssignedTo: cskhID}

	if _, err := srv.SupportListMessages(cskhCtx, &chatv1.SupportListMessagesRequest{TicketId: "tk-closed"}); status.Code(err) != codes.FailedPrecondition || !strings.HasPrefix(status.Convert(err).Message(), "SUPPORT_TICKET_CLOSED:") {
		t.Fatalf("closed ticket err = %v, want FailedPrecondition SUPPORT_TICKET_CLOSED:", err)
	}
	if _, err := srv.SupportListMessages(cskhCtx, &chatv1.SupportListMessagesRequest{TicketId: "tk-other"}); status.Code(err) != codes.PermissionDenied || !strings.HasPrefix(status.Convert(err).Message(), "SUPPORT_TICKET_NOT_ASSIGNED:") {
		t.Fatalf("not assigned err = %v, want PermissionDenied SUPPORT_TICKET_NOT_ASSIGNED:", err)
	}
	if _, err := srv.SupportListMessages(cskhCtx, &chatv1.SupportListMessagesRequest{TicketId: "tk-noconv"}); status.Code(err) != codes.FailedPrecondition || !strings.HasPrefix(status.Convert(err).Message(), "SUPPORT_TICKET_NO_CONVERSATION:") {
		t.Fatalf("no conv err = %v, want FailedPrecondition SUPPORT_TICKET_NO_CONVERSATION:", err)
	}

	supSend, err := srv.SupportSendMessage(cskhCtx, &chatv1.SupportSendMessageRequest{
		TicketId: "tk-open",
		Kind:     chatv1.MessageKind_MESSAGE_KIND_TEXT,
		Body:     "Nhân viên CSKH hỗ trợ ngay.",
	})
	if err != nil || supSend.GetMessage().GetSenderRole() != store.RoleSupport {
		t.Fatalf("SupportSendMessage = %+v err=%v", supSend, err)
	}
	supList, err := srv.SupportListMessages(cskhCtx, &chatv1.SupportListMessagesRequest{TicketId: "tk-open", Limit: 20})
	if err != nil || len(supList.GetMessages()) != 2 {
		t.Fatalf("SupportListMessages = %+v err=%v", supList, err)
	}
}
