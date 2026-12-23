package router

import (
	"bytes"
	"context"
	"errors"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	assistantv1 "github.com/nexusmart/core/gen/go/nexusmart/assistant/v1"
	chatv1 "github.com/nexusmart/core/gen/go/nexusmart/chat/v1"
	notificationv1 "github.com/nexusmart/core/gen/go/nexusmart/notification/v1"
	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	paymentv1 "github.com/nexusmart/core/gen/go/nexusmart/payment/v1"
	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	promotionv1 "github.com/nexusmart/core/gen/go/nexusmart/promotion/v1"
	searchv1 "github.com/nexusmart/core/gen/go/nexusmart/search/v1"
	shippingv1 "github.com/nexusmart/core/gen/go/nexusmart/shipping/v1"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/pkg/common/logger"
	"github.com/nexusmart/core/services/gateway/internal/clients"
	"github.com/nexusmart/core/services/gateway/internal/middleware"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"
)

// --- Mock gRPC clients for trọn bộ 09/12 gateway tests ---

type tbUserClient struct {
	userv1.UserServiceClient
	mu                 sync.Mutex
	auditReqs          []*userv1.WriteAuditLogRequest
	auditErr           error
	lastUpdateProfile  *userv1.UpdateProfileRequest
	lastChangePassword *userv1.ChangePasswordRequest
	lastGoogleLogin    *userv1.LoginWithGoogleRequest
	lastFacebookLogin  *userv1.LoginWithFacebookRequest
	lastCreateHandoff  *userv1.CreateLoginHandoffRequest
	lastRedeemHandoff  *userv1.RedeemLoginHandoffRequest
	lastUpdateAddress  *userv1.UpdateAddressRequest
	lastUpdateVacation *userv1.UpdateShopVacationRequest
	lastFollowMD       metadata.MD
	lastUserStatsReq   *userv1.GetPlatformUserStatsRequest
}

func (u *tbUserClient) WriteAuditLog(_ context.Context, in *userv1.WriteAuditLogRequest, _ ...grpc.CallOption) (*userv1.WriteAuditLogResponse, error) {
	u.mu.Lock()
	defer u.mu.Unlock()
	if u.auditErr != nil {
		return nil, u.auditErr
	}
	u.auditReqs = append(u.auditReqs, in)
	return &userv1.WriteAuditLogResponse{AuditLog: &userv1.AuditLog{Id: "audit-1"}}, nil
}

func (u *tbUserClient) GetProfile(_ context.Context, in *userv1.GetProfileRequest, _ ...grpc.CallOption) (*userv1.GetProfileResponse, error) {
	return &userv1.GetProfileResponse{User: &userv1.User{Id: in.GetUserId(), FullName: "Nguyen A", DateOfBirth: "1998-05-20"}}, nil
}

func (u *tbUserClient) UpdateProfile(_ context.Context, in *userv1.UpdateProfileRequest, _ ...grpc.CallOption) (*userv1.UpdateProfileResponse, error) {
	u.mu.Lock()
	u.lastUpdateProfile = in
	u.mu.Unlock()
	dob := in.GetDateOfBirth()
	if in.GetClearDateOfBirth() {
		dob = ""
	}
	return &userv1.UpdateProfileResponse{User: &userv1.User{Id: in.GetUserId(), FullName: in.GetFullName(), DateOfBirth: dob}}, nil
}

func (u *tbUserClient) ChangePassword(_ context.Context, in *userv1.ChangePasswordRequest, _ ...grpc.CallOption) (*userv1.ChangePasswordResponse, error) {
	u.mu.Lock()
	u.lastChangePassword = in
	u.mu.Unlock()
	if in.GetCurrentRefreshToken() != "" {
		return &userv1.ChangePasswordResponse{
			Ok:               true,
			ReauthRequired:   false,
			AccessToken:      "new-at",
			RefreshToken:     "new-rt",
			ExpiresInSeconds: 900,
		}, nil
	}
	return &userv1.ChangePasswordResponse{Ok: true, ReauthRequired: true}, nil
}

func (u *tbUserClient) LoginWithGoogle(_ context.Context, in *userv1.LoginWithGoogleRequest, _ ...grpc.CallOption) (*userv1.LoginWithGoogleResponse, error) {
	u.mu.Lock()
	u.lastGoogleLogin = in
	u.mu.Unlock()
	return &userv1.LoginWithGoogleResponse{
		AccessToken:      "google-at",
		RefreshToken:     "google-rt",
		ExpiresInSeconds: 900,
		User:             &userv1.User{Id: "u-google", Email: "g@example.com"},
		IsNewUser:        true,
	}, nil
}

func (u *tbUserClient) LoginWithFacebook(_ context.Context, in *userv1.LoginWithFacebookRequest, _ ...grpc.CallOption) (*userv1.LoginWithFacebookResponse, error) {
	u.mu.Lock()
	u.lastFacebookLogin = in
	u.mu.Unlock()
	return &userv1.LoginWithFacebookResponse{
		AccessToken:      "fb-at",
		RefreshToken:     "fb-rt",
		ExpiresInSeconds: 900,
		User:             &userv1.User{Id: "u-fb", Email: "f@example.com"},
		IsNewUser:        true,
	}, nil
}

func (u *tbUserClient) CreateLoginHandoff(_ context.Context, in *userv1.CreateLoginHandoffRequest, _ ...grpc.CallOption) (*userv1.CreateLoginHandoffResponse, error) {
	u.mu.Lock()
	u.lastCreateHandoff = in
	u.mu.Unlock()
	return &userv1.CreateLoginHandoffResponse{
		Code:             "handoff-xyz",
		ExpiresInSeconds: 60,
		TargetHost:       in.GetTargetHost(),
	}, nil
}

func (u *tbUserClient) RedeemLoginHandoff(_ context.Context, in *userv1.RedeemLoginHandoffRequest, _ ...grpc.CallOption) (*userv1.RedeemLoginHandoffResponse, error) {
	u.mu.Lock()
	u.lastRedeemHandoff = in
	u.mu.Unlock()
	return &userv1.RedeemLoginHandoffResponse{
		AccessToken:      "handoff-at",
		RefreshToken:     "handoff-rt",
		ExpiresInSeconds: 900,
		User:             &userv1.User{Id: "u-handoff"},
	}, nil
}

func (u *tbUserClient) UpdateAddress(_ context.Context, in *userv1.UpdateAddressRequest, _ ...grpc.CallOption) (*userv1.UpdateAddressResponse, error) {
	u.mu.Lock()
	u.lastUpdateAddress = in
	u.mu.Unlock()
	return &userv1.UpdateAddressResponse{
		Address: &userv1.Address{
			Id:                 in.GetAddressId(),
			LegacyProvinceCode: in.GetLegacyProvinceCode(),
			LegacyDistrictCode: in.GetLegacyDistrictCode(),
			LegacyWardCode:     in.GetLegacyWardCode(),
		},
	}, nil
}

func (u *tbUserClient) GetShopFollowState(ctx context.Context, _ *userv1.GetShopFollowStateRequest, _ ...grpc.CallOption) (*userv1.GetShopFollowStateResponse, error) {
	md, _ := metadata.FromOutgoingContext(ctx)
	u.mu.Lock()
	u.lastFollowMD = md.Copy()
	u.mu.Unlock()
	following := len(md.Get("authorization")) > 0
	return &userv1.GetShopFollowStateResponse{Following: following, FollowerCount: 42}, nil
}

func (u *tbUserClient) FollowShop(_ context.Context, _ *userv1.FollowShopRequest, _ ...grpc.CallOption) (*userv1.FollowShopResponse, error) {
	return &userv1.FollowShopResponse{Following: true, FollowerCount: 43}, nil
}

func (u *tbUserClient) UnfollowShop(_ context.Context, _ *userv1.UnfollowShopRequest, _ ...grpc.CallOption) (*userv1.UnfollowShopResponse, error) {
	return &userv1.UnfollowShopResponse{Following: false, FollowerCount: 42}, nil
}

func (u *tbUserClient) UpdateShopVacation(_ context.Context, in *userv1.UpdateShopVacationRequest, _ ...grpc.CallOption) (*userv1.UpdateShopVacationResponse, error) {
	u.mu.Lock()
	u.lastUpdateVacation = in
	u.mu.Unlock()
	return &userv1.UpdateShopVacationResponse{
		Shop: &userv1.Shop{
			Id:              "shop-1",
			Name:            "Shop Mot",
			Status:          userv1.ShopStatus_SHOP_STATUS_ACTIVE,
			FollowerCount:   42,
			VacationMode:    in.GetVacationMode(),
			VacationMessage: in.GetVacationMessage(),
			VacationUntil:   in.GetVacationUntil(),
		},
	}, nil
}

func (u *tbUserClient) GetShop(_ context.Context, in *userv1.GetShopRequest, _ ...grpc.CallOption) (*userv1.GetShopResponse, error) {
	return &userv1.GetShopResponse{
		Shop: &userv1.Shop{
			Id:              in.GetShopId(),
			Name:            "Shop Mot",
			Status:          userv1.ShopStatus_SHOP_STATUS_ACTIVE,
			FollowerCount:   77,
			VacationMode:    true,
			VacationMessage: "Tam nghi Tet",
			VacationUntil:   timestamppb.New(time.Date(2027, 2, 1, 0, 0, 0, 0, time.UTC)),
		},
	}, nil
}

func (u *tbUserClient) GetSiteByHost(_ context.Context, in *userv1.GetSiteByHostRequest, _ ...grpc.CallOption) (*userv1.GetSiteByHostResponse, error) {
	return &userv1.GetSiteByHostResponse{
		Site: &userv1.Site{Id: "site-1", ShopId: "shop-1", PrimaryHost: in.GetHost(), Status: userv1.SiteStatus_SITE_STATUS_PUBLISHED},
		Shop: &userv1.PublicShop{
			Id:              "shop-1",
			Name:            "Shop Mot",
			Status:          userv1.ShopStatus_SHOP_STATUS_ACTIVE,
			FollowerCount:   88,
			VacationMode:    true,
			VacationMessage: "Nghi le",
			VacationUntil:   timestamppb.New(time.Date(2027, 3, 1, 0, 0, 0, 0, time.UTC)),
		},
	}, nil
}

func (u *tbUserClient) GetPlatformUserStats(_ context.Context, in *userv1.GetPlatformUserStatsRequest, _ ...grpc.CallOption) (*userv1.GetPlatformUserStatsResponse, error) {
	u.mu.Lock()
	u.lastUserStatsReq = in
	u.mu.Unlock()
	return &userv1.GetPlatformUserStatsResponse{TotalUsers: 100, ActiveShops: 12}, nil
}

type tbChatClient struct {
	chatv1.ChatServiceClient
	mu                 sync.Mutex
	lastSendReq        *chatv1.SendMessageRequest
	lastUpsertAutoReq  *chatv1.UpsertAutoReplyConfigRequest
	lastBlockReq       *chatv1.BlockBuyerRequest
	lastUnblockReq     *chatv1.UnblockBuyerRequest
	lastSupportSendReq *chatv1.SupportSendMessageRequest
	buyerID            string
	shopID             string
}

func (c *tbChatClient) GetConversation(_ context.Context, in *chatv1.GetConversationRequest, _ ...grpc.CallOption) (*chatv1.GetConversationResponse, error) {
	return &chatv1.GetConversationResponse{
		Conversation: &chatv1.Conversation{Id: in.GetConversationId(), BuyerId: c.buyerID, ShopId: c.shopID},
	}, nil
}

func (c *tbChatClient) SendMessage(_ context.Context, in *chatv1.SendMessageRequest, _ ...grpc.CallOption) (*chatv1.SendMessageResponse, error) {
	c.mu.Lock()
	c.lastSendReq = in
	c.mu.Unlock()
	return &chatv1.SendMessageResponse{
		Message: &chatv1.ChatMessage{
			Id:             "msg-v1",
			ConversationId: in.GetConversationId(),
			Kind:           in.GetKind(),
			Body:           in.GetBody(),
			RefId:          in.GetRefId(),
			MetadataJson:   in.GetMetadataJson(),
		},
	}, nil
}

func (c *tbChatClient) GetAutoReplyConfig(_ context.Context, in *chatv1.GetAutoReplyConfigRequest, _ ...grpc.CallOption) (*chatv1.GetAutoReplyConfigResponse, error) {
	return &chatv1.GetAutoReplyConfigResponse{
		Config: &chatv1.AutoReplyConfig{
			ShopId: in.GetShopId(),
			QuickReplies: []*chatv1.QuickReply{
				{Id: "qr-1", Title: "Chao hoi", Text: "Shop cam on ban da nhan tin!"},
			},
		},
	}, nil
}

func (c *tbChatClient) UpsertAutoReplyConfig(_ context.Context, in *chatv1.UpsertAutoReplyConfigRequest, _ ...grpc.CallOption) (*chatv1.UpsertAutoReplyConfigResponse, error) {
	c.mu.Lock()
	c.lastUpsertAutoReq = in
	c.mu.Unlock()
	return &chatv1.UpsertAutoReplyConfigResponse{Config: in.GetConfig()}, nil
}

func (c *tbChatClient) ListBlockedBuyers(_ context.Context, _ *chatv1.ListBlockedBuyersRequest, _ ...grpc.CallOption) (*chatv1.ListBlockedBuyersResponse, error) {
	return &chatv1.ListBlockedBuyersResponse{
		Items: []*chatv1.BlockedBuyer{{ShopId: c.shopID, BuyerId: c.buyerID, Reason: "spam", BlockedBy: "seller-1"}},
		Total: 1,
	}, nil
}

func (c *tbChatClient) BlockBuyer(_ context.Context, in *chatv1.BlockBuyerRequest, _ ...grpc.CallOption) (*chatv1.BlockBuyerResponse, error) {
	c.mu.Lock()
	c.lastBlockReq = in
	c.mu.Unlock()
	return &chatv1.BlockBuyerResponse{
		Blocked:        &chatv1.BlockedBuyer{ShopId: c.shopID, BuyerId: in.GetBuyerId(), Reason: in.GetReason(), BlockedBy: "seller-1"},
		AlreadyBlocked: false,
	}, nil
}

func (c *tbChatClient) UnblockBuyer(_ context.Context, in *chatv1.UnblockBuyerRequest, _ ...grpc.CallOption) (*chatv1.UnblockBuyerResponse, error) {
	c.mu.Lock()
	c.lastUnblockReq = in
	c.mu.Unlock()
	return &chatv1.UnblockBuyerResponse{Ok: true, WasBlocked: true}, nil
}

func (c *tbChatClient) GetShopResponseStats(_ context.Context, in *chatv1.GetShopResponseStatsRequest, _ ...grpc.CallOption) (*chatv1.GetShopResponseStatsResponse, error) {
	return &chatv1.GetShopResponseStatsResponse{
		ShopId:                  in.GetShopId(),
		ResponseRatePct:         95,
		AvgFirstResponseSeconds: 180,
		WindowDays:              30,
		ConversationsConsidered: 24,
	}, nil
}

func (c *tbChatClient) AdminListCaseMessages(_ context.Context, _ *chatv1.AdminListCaseMessagesRequest, _ ...grpc.CallOption) (*chatv1.AdminListCaseMessagesResponse, error) {
	return &chatv1.AdminListCaseMessagesResponse{
		Conversation:  &chatv1.Conversation{Id: "conv-case-1", BuyerId: c.buyerID, ShopId: c.shopID},
		Messages:      []*chatv1.ChatMessage{{Id: "m-1", Kind: chatv1.MessageKind_MESSAGE_KIND_TEXT, Body: "Hang bi vo"}},
		NextPageToken: "",
		HasMore:       false,
	}, nil
}

func (c *tbChatClient) SupportListMessages(_ context.Context, _ *chatv1.SupportListMessagesRequest, _ ...grpc.CallOption) (*chatv1.SupportListMessagesResponse, error) {
	return &chatv1.SupportListMessagesResponse{
		Conversation: &chatv1.Conversation{Id: "conv-sup-1", BuyerId: c.buyerID, ShopId: c.shopID},
		Messages:     []*chatv1.ChatMessage{{Id: "sm-1", SenderRole: "support", Kind: chatv1.MessageKind_MESSAGE_KIND_TEXT, Body: "Chao ban"}},
		LatestCursor: "1",
		HasMore:      false,
	}, nil
}

func (c *tbChatClient) SupportSendMessage(_ context.Context, in *chatv1.SupportSendMessageRequest, _ ...grpc.CallOption) (*chatv1.SupportSendMessageResponse, error) {
	c.mu.Lock()
	c.lastSupportSendReq = in
	c.mu.Unlock()
	return &chatv1.SupportSendMessageResponse{
		Message: &chatv1.ChatMessage{
			Id:             "sm-2",
			ConversationId: "conv-sup-1",
			SenderRole:     "support",
			Kind:           in.GetKind(),
			Body:           in.GetBody(),
		},
	}, nil
}

type tbOrderClient struct {
	orderv1.OrderServiceClient
	mu                    sync.Mutex
	checkoutErr           error
	lastCheckoutReq       *orderv1.CreateCheckoutRequest
	lastListOrdersReq     *orderv1.ListOrdersRequest
	lastRequestReturnReq  *orderv1.RequestReturnRequest
	lastRespondReturnReq  *orderv1.RespondReturnRequest
	lastAdminResolveReq   *orderv1.AdminResolveReturnRequest
	lastFlashStatsReq     *orderv1.GetFlashSaleOrderStatsRequest
	lastPlatformReportReq *orderv1.GetPlatformReportRequest
}

func (o *tbOrderClient) CreateCheckout(_ context.Context, in *orderv1.CreateCheckoutRequest, _ ...grpc.CallOption) (*orderv1.CreateCheckoutResponse, error) {
	o.mu.Lock()
	o.lastCheckoutReq = in
	err := o.checkoutErr
	o.mu.Unlock()
	if err != nil {
		return nil, err
	}
	return &orderv1.CreateCheckoutResponse{
		CheckoutGroupId:  "grp-1",
		PaymentId:        "pay-1",
		PaymentMethod:    orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_COD,
		SalesChannel:     in.GetSalesChannel(),
		StorefrontShopId: in.GetStorefrontShopId(),
	}, nil
}

func (o *tbOrderClient) ListOrders(_ context.Context, in *orderv1.ListOrdersRequest, _ ...grpc.CallOption) (*orderv1.ListOrdersResponse, error) {
	o.mu.Lock()
	o.lastListOrdersReq = in
	o.mu.Unlock()
	return &orderv1.ListOrdersResponse{
		Orders: []*orderv1.Order{{
			Id:                            "ord-1",
			OrderCode:                     "NM-20261209-AAA",
			PaymentId:                     "pay-ord-1",
			TotalPayableVnd:               250000,
			ReplacementForOrderId:         "ord-orig-1",
			PendingAddressChangePaymentId: "pay-surcharge-1",
		}},
		Total: 1,
	}, nil
}

func (o *tbOrderClient) UpdateOrderAddress(_ context.Context, in *orderv1.UpdateOrderAddressRequest, _ ...grpc.CallOption) (*orderv1.UpdateOrderAddressResponse, error) {
	return &orderv1.UpdateOrderAddressResponse{
		Order:                  &orderv1.Order{Id: in.GetOrderId(), PendingAddressChangePaymentId: "pay-sur-1"},
		AddressChangePaymentId: "pay-sur-1",
		SurchargeAmountVnd:     15000,
		SurchargeQrUrl:         "https://qr.example/sur",
		SurchargeQrCode:        "QR123",
		SurchargePayUrl:        "https://pay.example/sur",
		SurchargeExpiresAt:     timestamppb.New(time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC)),
	}, nil
}

func (o *tbOrderClient) RequestReturn(_ context.Context, in *orderv1.RequestReturnRequest, _ ...grpc.CallOption) (*orderv1.RequestReturnResponse, error) {
	o.mu.Lock()
	o.lastRequestReturnReq = in
	o.mu.Unlock()
	return &orderv1.RequestReturnResponse{
		Order:           &orderv1.Order{Id: in.GetOrderId()},
		ReturnRequestId: "ret-ex-1",
	}, nil
}

func (o *tbOrderClient) RespondReturn(_ context.Context, in *orderv1.RespondReturnRequest, _ ...grpc.CallOption) (*orderv1.RespondReturnResponse, error) {
	o.mu.Lock()
	o.lastRespondReturnReq = in
	o.mu.Unlock()
	return &orderv1.RespondReturnResponse{
		ReturnRequest: &orderv1.ReturnRequest{
			Id:                 in.GetReturnRequestId(),
			Status:             orderv1.ReturnStatus_RETURN_STATUS_EXCHANGED,
			ReturnType:         orderv1.ReturnType_RETURN_TYPE_EXCHANGE,
			ExchangeSkuId:      in.GetExchangeSkuId(),
			ReplacementOrderId: "ord-repl-1",
		},
	}, nil
}

func (o *tbOrderClient) AdminResolveReturn(_ context.Context, in *orderv1.AdminResolveReturnRequest, _ ...grpc.CallOption) (*orderv1.AdminResolveReturnResponse, error) {
	o.mu.Lock()
	o.lastAdminResolveReq = in
	o.mu.Unlock()
	return &orderv1.AdminResolveReturnResponse{
		ReturnRequest: &orderv1.ReturnRequest{
			Id:                 in.GetReturnRequestId(),
			Status:             orderv1.ReturnStatus_RETURN_STATUS_EXCHANGED,
			ReturnType:         orderv1.ReturnType_RETURN_TYPE_EXCHANGE,
			ExchangeSkuId:      in.GetExchangeSkuId(),
			ReplacementOrderId: "ord-repl-2",
		},
	}, nil
}

func (o *tbOrderClient) GetReturnRequest(_ context.Context, in *orderv1.GetReturnRequestRequest, _ ...grpc.CallOption) (*orderv1.GetReturnRequestResponse, error) {
	return &orderv1.GetReturnRequestResponse{
		ReturnRequest: &orderv1.ReturnRequest{Id: in.GetReturnRequestId(), OrderId: uuid.NewString()},
	}, nil
}

func (o *tbOrderClient) GetPlatformReport(_ context.Context, in *orderv1.GetPlatformReportRequest, _ ...grpc.CallOption) (*orderv1.GetPlatformReportResponse, error) {
	o.mu.Lock()
	o.lastPlatformReportReq = in
	o.mu.Unlock()
	return &orderv1.GetPlatformReportResponse{
		FromDate:    in.GetFromDate(),
		ToDate:      in.GetToDate(),
		GmvVnd:      5000000,
		TotalOrders: 10,
	}, nil
}

func (o *tbOrderClient) GetFlashSaleOrderStats(_ context.Context, in *orderv1.GetFlashSaleOrderStatsRequest, _ ...grpc.CallOption) (*orderv1.GetFlashSaleOrderStatsResponse, error) {
	o.mu.Lock()
	o.lastFlashStatsReq = in
	o.mu.Unlock()
	return &orderv1.GetFlashSaleOrderStatsResponse{
		FlashSaleId:  in.GetFlashSaleId(),
		OrdersCount:  15,
		UnitsSold:    20,
		GrossVnd:     3000000,
		NetVnd:       2400000,
		UniqueBuyers: 12,
		SubsidyVnd:   600000,
		Items: []*orderv1.FlashSaleItemOrderStat{
			{FlashSaleItemId: "fsi-1", SkuId: "sku-1", OrdersCount: 15, UnitsSold: 20, GrossVnd: 3000000, NetVnd: 2400000, SubsidyVnd: 600000},
		},
	}, nil
}

type tbPromotionClient struct {
	promotionv1.PromotionServiceClient
	mu                    sync.Mutex
	lastCreateVoucher     *promotionv1.CreateVoucherRequest
	lastUpdateVoucher     *promotionv1.UpdateVoucherRequest
	lastCreateFlashSale   *promotionv1.CreateFlashSaleRequest
	lastJoinQueue         *promotionv1.JoinFlashSaleQueueRequest
	lastQueueStatus       *promotionv1.GetFlashSaleQueueStatusRequest
	lastCampaignReportReq *promotionv1.GetFlashSaleCampaignReportRequest
}

func (p *tbPromotionClient) CreateVoucher(_ context.Context, in *promotionv1.CreateVoucherRequest, _ ...grpc.CallOption) (*promotionv1.CreateVoucherResponse, error) {
	p.mu.Lock()
	p.lastCreateVoucher = in
	p.mu.Unlock()
	return &promotionv1.CreateVoucherResponse{
		Voucher: &promotionv1.Voucher{Id: "v-1", Code: in.GetCode(), NewUserOnly: in.GetNewUserOnly()},
	}, nil
}

func (p *tbPromotionClient) UpdateVoucher(_ context.Context, in *promotionv1.UpdateVoucherRequest, _ ...grpc.CallOption) (*promotionv1.UpdateVoucherResponse, error) {
	p.mu.Lock()
	p.lastUpdateVoucher = in
	p.mu.Unlock()
	return &promotionv1.UpdateVoucherResponse{
		Voucher: &promotionv1.Voucher{Id: in.GetVoucherId(), NewUserOnly: in.GetNewUserOnly()},
	}, nil
}

func (p *tbPromotionClient) ListAvailableVouchers(_ context.Context, _ *promotionv1.ListAvailableVouchersRequest, _ ...grpc.CallOption) (*promotionv1.ListAvailableVouchersResponse, error) {
	return &promotionv1.ListAvailableVouchersResponse{Vouchers: []*promotionv1.Voucher{}}, nil
}

func (p *tbPromotionClient) CreateFlashSale(_ context.Context, in *promotionv1.CreateFlashSaleRequest, _ ...grpc.CallOption) (*promotionv1.CreateFlashSaleResponse, error) {
	p.mu.Lock()
	p.lastCreateFlashSale = in
	p.mu.Unlock()
	return &promotionv1.CreateFlashSaleResponse{
		FlashSale: &promotionv1.FlashSale{Id: "fs-1", Name: in.GetName(), QueueEnabled: in.GetQueueEnabled()},
	}, nil
}

func (p *tbPromotionClient) JoinFlashSaleQueue(_ context.Context, in *promotionv1.JoinFlashSaleQueueRequest, _ ...grpc.CallOption) (*promotionv1.JoinFlashSaleQueueResponse, error) {
	p.mu.Lock()
	p.lastJoinQueue = in
	p.mu.Unlock()
	return &promotionv1.JoinFlashSaleQueueResponse{
		FlashSaleId:        in.GetFlashSaleId(),
		Status:             promotionv1.FlashSaleQueueStatus_FLASH_SALE_QUEUE_STATUS_ADMITTED,
		Position:           0,
		TotalWaiting:       5,
		AdmissionToken:     "adm-tok-1",
		AdmissionExpiresAt: timestamppb.New(time.Date(2026, 12, 9, 12, 2, 0, 0, time.UTC)),
		RetryAfterMs:       2000,
	}, nil
}

func (p *tbPromotionClient) GetCheckoutQueueStatus(context.Context, *promotionv1.GetCheckoutQueueStatusRequest, ...grpc.CallOption) (*promotionv1.GetCheckoutQueueStatusResponse, error) {
	return &promotionv1.GetCheckoutQueueStatusResponse{
		Status:       promotionv1.FlashSaleQueueStatus_FLASH_SALE_QUEUE_STATUS_WAITING,
		Position:     4,
		TotalWaiting: 9,
		RetryAfterMs: 1500,
	}, nil
}

func (p *tbPromotionClient) GetFlashSaleQueueStatus(_ context.Context, in *promotionv1.GetFlashSaleQueueStatusRequest, _ ...grpc.CallOption) (*promotionv1.GetFlashSaleQueueStatusResponse, error) {
	p.mu.Lock()
	p.lastQueueStatus = in
	p.mu.Unlock()
	return &promotionv1.GetFlashSaleQueueStatusResponse{
		FlashSaleId:  in.GetFlashSaleId(),
		Status:       promotionv1.FlashSaleQueueStatus_FLASH_SALE_QUEUE_STATUS_WAITING,
		Position:     3,
		TotalWaiting: 10,
		RetryAfterMs: 2000,
	}, nil
}

func (p *tbPromotionClient) GetFlashSaleCampaignReport(_ context.Context, in *promotionv1.GetFlashSaleCampaignReportRequest, _ ...grpc.CallOption) (*promotionv1.GetFlashSaleCampaignReportResponse, error) {
	p.mu.Lock()
	p.lastCampaignReportReq = in
	p.mu.Unlock()
	return &promotionv1.GetFlashSaleCampaignReportResponse{
		FlashSale:      &promotionv1.FlashSale{Id: in.GetFlashSaleId(), Name: "Sale 12.12", QueueEnabled: true},
		TotalItems:     2,
		ApprovedItems:  2,
		TotalSlots:     100,
		SoldSlots:      20,
		RemainingSlots: 80,
		Items: []*promotionv1.FlashSaleCampaignItemReport{
			{ItemId: "fsi-1", ShopId: "shop-1", SkuId: "sku-1", OriginalPriceVnd: 200000, FlashPriceVnd: 120000, TotalSlots: 50, RemainingSlots: 30, SoldSlots: 20, PerUserLimit: 2, Status: promotionv1.FlashSaleItemStatus_FLASH_SALE_ITEM_STATUS_APPROVED},
			{ItemId: "fsi-2", ShopId: "shop-2", SkuId: "sku-2", OriginalPriceVnd: 300000, FlashPriceVnd: 200000, TotalSlots: 50, RemainingSlots: 50, SoldSlots: 0, PerUserLimit: 1, Status: promotionv1.FlashSaleItemStatus_FLASH_SALE_ITEM_STATUS_APPROVED},
		},
	}, nil
}

type tbProductClient struct {
	productv1.ProductServiceClient
	mu                 sync.Mutex
	lastCreateImport   *productv1.CreateProductImportJobRequest
	lastListImportRows *productv1.ListProductImportRowsRequest
	lastStatsReq       *productv1.GetPlatformProductStatsRequest
}

func (p *tbProductClient) CreateProductImportJob(_ context.Context, in *productv1.CreateProductImportJobRequest, _ ...grpc.CallOption) (*productv1.CreateProductImportJobResponse, error) {
	p.mu.Lock()
	p.lastCreateImport = in
	p.mu.Unlock()
	return &productv1.CreateProductImportJobResponse{
		Job: &productv1.ProductImportJob{
			Id:          "job-1",
			ShopId:      "shop-1",
			Mode:        in.GetMode(),
			Status:      productv1.ProductImportJobStatus_PRODUCT_IMPORT_JOB_STATUS_QUEUED,
			UpdatedRows: 3,
		},
	}, nil
}

func (p *tbProductClient) ListProductImportRows(_ context.Context, in *productv1.ListProductImportRowsRequest, _ ...grpc.CallOption) (*productv1.ListProductImportRowsResponse, error) {
	p.mu.Lock()
	p.lastListImportRows = in
	p.mu.Unlock()
	return &productv1.ListProductImportRowsResponse{
		Rows: []*productv1.ProductImportRow{
			{Id: "row-1", RowNumber: 2, Status: productv1.ProductImportRowStatus_PRODUCT_IMPORT_ROW_STATUS_UPDATED, UpdatedProductId: "prod-9"},
		},
		Total: 1,
	}, nil
}

func (p *tbProductClient) GetPlatformProductStats(_ context.Context, in *productv1.GetPlatformProductStatsRequest, _ ...grpc.CallOption) (*productv1.GetPlatformProductStatsResponse, error) {
	p.mu.Lock()
	p.lastStatsReq = in
	p.mu.Unlock()
	return &productv1.GetPlatformProductStatsResponse{
		ActiveProducts:     320,
		NewProductsInRange: 45,
		PendingModeration:  7,
		TotalProducts:      400,
	}, nil
}

type tbSearchClient struct {
	searchv1.SearchServiceClient
}

func (s *tbSearchClient) SearchProducts(_ context.Context, _ *searchv1.SearchProductsRequest, _ ...grpc.CallOption) (*searchv1.SearchProductsResponse, error) {
	return &searchv1.SearchProductsResponse{
		Items: []*searchv1.SearchProductHit{
			{Id: "p-1", Name: "Ao thun", MinPriceVnd: 150000, MaxPriceVnd: 200000, EffectivePriceVnd: 120000, OriginalPriceVnd: 150000},
		},
		Total: 1,
	}, nil
}

type tbPaymentClient struct {
	paymentv1.PaymentServiceClient
	mu                 sync.Mutex
	lastUpdatePMReq    *paymentv1.UpdatePaymentMethodConfigRequest
	lastListRunsReq    *paymentv1.ListReconciliationRunsRequest
	lastGetRunItemsReq *paymentv1.GetReconciliationRunItemsRequest
}

func (p *tbPaymentClient) GetPaymentMethodConfigs(_ context.Context, _ *paymentv1.GetPaymentMethodConfigsRequest, _ ...grpc.CallOption) (*paymentv1.GetPaymentMethodConfigsResponse, error) {
	return &paymentv1.GetPaymentMethodConfigsResponse{
		Configs: []*paymentv1.PaymentMethodConfig{
			{
				Method:                paymentv1.PaymentMethod_PAYMENT_METHOD_ZALOPAY,
				Enabled:               true,
				MinOrderVnd:           10000,
				MaxOrderVnd:           50000000,
				ExpiryMinutes:         15,
				CredentialsConfigured: true,
				CredentialPreview:     "••••old1",
				CredentialPreviews:    map[string]string{"key1": "••••old1"},
				CredentialsUpdatedAt:  timestamppb.New(time.Date(2026, 12, 8, 0, 0, 0, 0, time.UTC)),
				Version:               2,
			},
		},
	}, nil
}

func (p *tbPaymentClient) UpdatePaymentMethodConfig(_ context.Context, in *paymentv1.UpdatePaymentMethodConfigRequest, _ ...grpc.CallOption) (*paymentv1.UpdatePaymentMethodConfigResponse, error) {
	p.mu.Lock()
	p.lastUpdatePMReq = in
	p.mu.Unlock()
	return &paymentv1.UpdatePaymentMethodConfigResponse{
		Config: &paymentv1.PaymentMethodConfig{
			Method:                in.GetMethod(),
			Enabled:               in.GetEnabled(),
			MinOrderVnd:           in.GetMinOrderVnd(),
			MaxOrderVnd:           in.GetMaxOrderVnd(),
			ExpiryMinutes:         in.GetExpiryMinutes(),
			CredentialsConfigured: true,
			CredentialPreview:     "••••9999",
			CredentialPreviews:    map[string]string{"api_key": "••••9999", "client_secret": "••••abcd"},
			CredentialsUpdatedAt:  timestamppb.New(time.Date(2026, 12, 9, 4, 0, 0, 0, time.UTC)),
			Version:               in.GetExpectedVersion() + 1,
		},
	}, nil
}

func (p *tbPaymentClient) ListReconciliationRuns(_ context.Context, in *paymentv1.ListReconciliationRunsRequest, _ ...grpc.CallOption) (*paymentv1.ListReconciliationRunsResponse, error) {
	p.mu.Lock()
	p.lastListRunsReq = in
	p.mu.Unlock()
	return &paymentv1.ListReconciliationRunsResponse{
		Runs:  []*paymentv1.ReconciliationRunSummary{{RunId: uuid.NewString(), RunType: in.GetRunType()}},
		Total: 1,
	}, nil
}

func (p *tbPaymentClient) GetReconciliationRunItems(_ context.Context, in *paymentv1.GetReconciliationRunItemsRequest, _ ...grpc.CallOption) (*paymentv1.GetReconciliationRunItemsResponse, error) {
	p.mu.Lock()
	p.lastGetRunItemsReq = in
	p.mu.Unlock()
	return &paymentv1.GetReconciliationRunItemsResponse{
		Run:      &paymentv1.ReconciliationRunSummary{RunId: in.GetRunId(), RunType: "payos", Provider: "payos"},
		Items:    []*paymentv1.ReconciliationItem{{PaymentId: "pay-1", ProviderTxId: "tx-1", LocalAmountVnd: 100000, ProviderAmountVnd: 100000, Status: paymentv1.ReconciliationStatus_RECONCILIATION_STATUS_MATCHED}},
		Total:    1,
		Page:     in.GetPage(),
		PageSize: in.GetPageSize(),
	}, nil
}

type tbShippingClient struct {
	shippingv1.ShippingServiceClient
}

func (s *tbShippingClient) UpdateShopShippingSettings(_ context.Context, in *shippingv1.UpdateShopShippingSettingsRequest, _ ...grpc.CallOption) (*shippingv1.UpdateShopShippingSettingsResponse, error) {
	return &shippingv1.UpdateShopShippingSettingsResponse{
		Settings:             &shippingv1.ShopShippingSettings{ShopId: in.GetShopId(), EnabledCarrierCodes: []string{"ghn"}},
		Warnings:             []string{"Đơn vị vận chuyển ghtk không hỗ trợ lấy hàng tại địa chỉ kho của cửa hàng và đã được tự động tắt."},
		DisabledCarrierCodes: []string{"ghtk"},
	}, nil
}

type tbNotificationClient struct {
	notificationv1.NotificationServiceClient
	mu                 sync.Mutex
	lastRegisterPush   *notificationv1.RegisterPushSubscriptionRequest
	lastUnregisterPush *notificationv1.UnregisterPushSubscriptionRequest
}

func (n *tbNotificationClient) GetPushConfig(_ context.Context, _ *notificationv1.GetPushConfigRequest, _ ...grpc.CallOption) (*notificationv1.GetPushConfigResponse, error) {
	return &notificationv1.GetPushConfigResponse{VapidPublicKey: "BPubKey123", Enabled: true}, nil
}

func (n *tbNotificationClient) RegisterPushSubscription(_ context.Context, in *notificationv1.RegisterPushSubscriptionRequest, _ ...grpc.CallOption) (*notificationv1.RegisterPushSubscriptionResponse, error) {
	n.mu.Lock()
	n.lastRegisterPush = in
	n.mu.Unlock()
	return &notificationv1.RegisterPushSubscriptionResponse{
		Subscription: &notificationv1.PushSubscription{
			Id:        "sub-1",
			UserId:    "buyer-1",
			Endpoint:  in.GetEndpoint(),
			UserAgent: in.GetUserAgent(),
		},
	}, nil
}

func (n *tbNotificationClient) UnregisterPushSubscription(_ context.Context, in *notificationv1.UnregisterPushSubscriptionRequest, _ ...grpc.CallOption) (*notificationv1.UnregisterPushSubscriptionResponse, error) {
	n.mu.Lock()
	n.lastUnregisterPush = in
	n.mu.Unlock()
	return &notificationv1.UnregisterPushSubscriptionResponse{Ok: true, Removed: true}, nil
}

type tbAssistantClient struct {
	assistantv1.AssistantServiceClient
	mu               sync.Mutex
	lastUpsertPolicy *assistantv1.AdminUpsertPolicyDocRequest
	lastDeletePolicy *assistantv1.AdminDeletePolicyDocRequest
	lastQualityReq   *assistantv1.AdminGetQualityStatsRequest
}

func (a *tbAssistantClient) GetSupportTicket(_ context.Context, in *assistantv1.GetSupportTicketRequest, _ ...grpc.CallOption) (*assistantv1.GetSupportTicketResponse, error) {
	return &assistantv1.GetSupportTicketResponse{
		Ticket: &assistantv1.HandoffTicketItem{Id: in.GetTicketId(), TicketCode: "#HT-12345678", Status: "in_progress"},
	}, nil
}

func (a *tbAssistantClient) AdminListPolicyDocs(_ context.Context, _ *assistantv1.AdminListPolicyDocsRequest, _ ...grpc.CallOption) (*assistantv1.AdminListPolicyDocsResponse, error) {
	return &assistantv1.AdminListPolicyDocsResponse{
		Docs:          []*assistantv1.PolicyDoc{{Slug: "doi-tra", Title: "Chinh sach doi tra", BodyMarkdown: "# Doi tra"}},
		RagReloadedAt: timestamppb.New(time.Date(2026, 12, 9, 3, 0, 0, 0, time.UTC)),
	}, nil
}

func (a *tbAssistantClient) AdminUpsertPolicyDoc(_ context.Context, in *assistantv1.AdminUpsertPolicyDocRequest, _ ...grpc.CallOption) (*assistantv1.AdminUpsertPolicyDocResponse, error) {
	a.mu.Lock()
	a.lastUpsertPolicy = in
	a.mu.Unlock()
	return &assistantv1.AdminUpsertPolicyDocResponse{
		Doc:         &assistantv1.PolicyDoc{Slug: in.GetSlug(), Title: in.GetTitle(), BodyMarkdown: in.GetBodyMarkdown(), UpdatedBy: "admin-1"},
		Created:     true,
		RagReloaded: true,
	}, nil
}

func (a *tbAssistantClient) AdminDeletePolicyDoc(_ context.Context, in *assistantv1.AdminDeletePolicyDocRequest, _ ...grpc.CallOption) (*assistantv1.AdminDeletePolicyDocResponse, error) {
	a.mu.Lock()
	a.lastDeletePolicy = in
	a.mu.Unlock()
	return &assistantv1.AdminDeletePolicyDocResponse{Ok: true, RagReloaded: true}, nil
}

func (a *tbAssistantClient) AdminGetQualityStats(_ context.Context, in *assistantv1.AdminGetQualityStatsRequest, _ ...grpc.CallOption) (*assistantv1.AdminGetQualityStatsResponse, error) {
	a.mu.Lock()
	a.lastQualityReq = in
	a.mu.Unlock()
	return &assistantv1.AdminGetQualityStatsResponse{
		FromTime:              timestamppb.New(time.Date(2026, 11, 1, 0, 0, 0, 0, time.UTC)),
		ToTime:                timestamppb.New(time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)),
		TotalFeedback:         100,
		HelpfulCount:          85,
		OverallHelpfulRatePct: 85.0,
		Buckets: []*assistantv1.QualityStatsBucket{
			{PromptVersion: "v2", Model: "mock", TotalFeedback: 100, HelpfulCount: 85, UnhelpfulCount: 15, HelpfulRatePct: 85.0, HasEval: true, LatestEvalPassRate: 0.94},
		},
	}, nil
}

type tbRateLimiter struct {
	mu     sync.Mutex
	counts map[string]int
	keys   []string
}

func (l *tbRateLimiter) Allow(_ context.Context, key string, limit int, _ time.Duration) (middleware.RateLimitResult, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.counts == nil {
		l.counts = make(map[string]int)
	}
	l.keys = append(l.keys, key)
	l.counts[key]++
	if l.counts[key] > limit {
		return middleware.RateLimitResult{Allowed: false, Remaining: 0, RetryAfter: 12 * time.Second}, nil
	}
	return middleware.RateLimitResult{Allowed: true, Remaining: limit - l.counts[key]}, nil
}

func TestTronBo0912_AllDomainRoutesAndContracts(t *testing.T) {
	authMgr, err := authtest.NewManager("tron-bo-0912-secret", 15*time.Minute)
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}

	buyerID := uuid.NewString()
	shopID := uuid.NewString()
	buyerTok, _, _, _ := authMgr.SignAccessToken(buyerID, auth.RoleBuyer, "")
	sellerTok, _, _, _ := authMgr.SignAccessToken(uuid.NewString(), auth.RoleSeller, shopID)
	adminTok, _, _, _ := authMgr.SignAccessToken(uuid.NewString(), auth.RoleAdmin, "")
	cskhTok, _, _, _ := authMgr.SignAccessToken(uuid.NewString(), auth.RoleCSKH, "")

	uc := &tbUserClient{}
	chc := &tbChatClient{buyerID: buyerID, shopID: shopID}
	oc := &tbOrderClient{}
	pmc := &tbPromotionClient{}
	pc := &tbProductClient{}
	sc := &tbSearchClient{}
	payc := &tbPaymentClient{}
	shc := &tbShippingClient{}
	nc := &tbNotificationClient{}
	ac := &tbAssistantClient{}
	rl := &tbRateLimiter{}

	restoreChat := setChatTestUpstream(chc, "")
	defer restoreChat()
	restoreAssistant := setAssistantTestUpstream(ac, "")
	defer restoreAssistant()

	h := New(Dependencies{
		ServiceName:          "gateway-tb-test",
		AuthManager:          authMgr,
		RateLimiter:          rl,
		RateLimitIPPerMin:    1000,
		RateLimitUserPerMin:  1000,
		RateLimitFlashPerMin: 2, // tight limit to exercise B16 flash checkout & queue limits
		RateLimitLoginPerMin: 30,
		Clients: &clients.Clients{
			User:         uc,
			Order:        oc,
			Promotion:    pmc,
			Product:      pc,
			Search:       sc,
			Payment:      payc,
			Shipping:     shc,
			Notification: nc,
			Timeout:      5 * time.Second,
		},
		Logger: logger.New("gateway-tb-test", logger.WithWriter(io.Discard)),
	})

	do := func(method, target, tok, body string, hdrs ...string) *httptest.ResponseRecorder {
		var rdr io.Reader
		if body != "" {
			rdr = strings.NewReader(body)
		}
		req := httptest.NewRequest(method, target, rdr)
		if tok != "" {
			req.Header.Set("Authorization", "Bearer "+tok)
		}
		if body != "" {
			req.Header.Set("Content-Type", "application/json")
		}
		for i := 0; i+1 < len(hdrs); i += 2 {
			req.Header.Set(hdrs[i], hdrs[i+1])
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	t.Run("Chat_VoucherQuickRepliesBlockStatsA05AuditAndAI12", func(t *testing.T) {
		// 1. Send voucher message kind
		recV := do(http.MethodPost, "/api/v1/chat/conversations/conv-1/messages", sellerTok,
			`{"kind":"voucher","body":"SAVE20","ref_id":"v-1","metadata":{"voucher_id":"v-1","code":"SAVE20"}}`)
		if recV.Code != http.StatusCreated || chc.lastSendReq.GetKind() != chatv1.MessageKind_MESSAGE_KIND_VOUCHER {
			t.Fatalf("voucher msg: code=%d kind=%v body=%s", recV.Code, chc.lastSendReq.GetKind(), recV.Body.String())
		}

		// 2. Quick replies GET & PUT
		recGetQR := do(http.MethodGet, "/api/v1/seller/chat/auto-reply", sellerTok, "")
		if recGetQR.Code != http.StatusOK || !strings.Contains(recGetQR.Body.String(), `"quick_replies"`) {
			t.Fatalf("GET auto-reply quick_replies: code=%d body=%s", recGetQR.Code, recGetQR.Body.String())
		}
		recPutQR := do(http.MethodPut, "/api/v1/seller/chat/auto-reply", sellerTok,
			`{"enabled":true,"quick_replies":[{"id":"q1","title":"Xin chao","text":"Cam on ban!"}]}`)
		if recPutQR.Code != http.StatusOK || len(chc.lastUpsertAutoReq.GetConfig().GetQuickReplies()) != 1 {
			t.Fatalf("PUT auto-reply quick_replies: code=%d body=%s", recPutQR.Code, recPutQR.Body.String())
		}

		// 3. Block / List / Unblock buyer
		recBlock := do(http.MethodPost, "/api/v1/seller/chat/blocked-buyers", sellerTok,
			`{"buyer_id":"`+buyerID+`","reason":"spam tin nhan"}`)
		if recBlock.Code != http.StatusOK || chc.lastBlockReq.GetBuyerId() != buyerID {
			t.Fatalf("POST blocked-buyers: code=%d body=%s", recBlock.Code, recBlock.Body.String())
		}
		recListBlocked := do(http.MethodGet, "/api/v1/seller/chat/blocked-buyers", sellerTok, "")
		if recListBlocked.Code != http.StatusOK || !strings.Contains(recListBlocked.Body.String(), buyerID) {
			t.Fatalf("GET blocked-buyers: code=%d body=%s", recListBlocked.Code, recListBlocked.Body.String())
		}
		recUnblock := do(http.MethodDelete, "/api/v1/seller/chat/blocked-buyers/"+buyerID, sellerTok, "")
		if recUnblock.Code != http.StatusOK || !strings.Contains(recUnblock.Body.String(), `"was_blocked":true`) {
			t.Fatalf("DELETE blocked-buyers: code=%d body=%s", recUnblock.Code, recUnblock.Body.String())
		}

		// 4. Public response-stats (UUID validated + IP rate-limited)
		recStatsBad := do(http.MethodGet, "/api/v1/shops/not-a-uuid/response-stats", "", "")
		if recStatsBad.Code != http.StatusBadRequest {
			t.Fatalf("response-stats bad UUID: want 400, got %d", recStatsBad.Code)
		}
		recStats := do(http.MethodGet, "/api/v1/shops/"+shopID+"/response-stats", "", "")
		if recStats.Code != http.StatusOK || !strings.Contains(recStats.Body.String(), `"response_rate_pct":95`) {
			t.Fatalf("response-stats: code=%d body=%s", recStats.Code, recStats.Body.String())
		}

		// 5. A05 GET /admin/returns/{id}/conversation -> writes explicit audit log; fails closed 503 if audit fails!
		uc.mu.Lock()
		uc.auditReqs = nil
		uc.mu.Unlock()
		recConv := do(http.MethodGet, "/api/v1/admin/returns/ret-1/conversation", cskhTok, "")
		if recConv.Code != http.StatusOK || !strings.Contains(recConv.Body.String(), "Hang bi vo") {
			t.Fatalf("A05 conversation read: code=%d body=%s", recConv.Code, recConv.Body.String())
		}
		uc.mu.Lock()
		if len(uc.auditReqs) != 1 || uc.auditReqs[0].GetAction() != "admin.returns.conversation.read" || uc.auditReqs[0].GetTargetId() != "ret-1" {
			t.Fatalf("A05 audit log mismatch: %+v", uc.auditReqs)
		}
		if strings.Contains(uc.auditReqs[0].GetAfterJson(), "Hang bi vo") {
			t.Fatalf("A05 audit log must not capture message bodies: %s", uc.auditReqs[0].GetAfterJson())
		}
		uc.auditErr = errors.New("audit db unavailable")
		uc.mu.Unlock()

		recConvFail := do(http.MethodGet, "/api/v1/admin/returns/ret-1/conversation", cskhTok, "")
		uc.mu.Lock()
		uc.auditErr = nil
		uc.mu.Unlock()
		if recConvFail.Code != http.StatusServiceUnavailable {
			t.Fatalf("A05 audit write failure MUST fail closed 503, got %d (%s)", recConvFail.Code, recConvFail.Body.String())
		}
		if strings.Contains(recConvFail.Body.String(), "Hang bi vo") {
			t.Fatalf("A05 fail-closed 503 leaked conversation messages")
		}

		// 6. AI12 Support ticket messages GET & POST (with PII-free audit summary)
		recSupGet := do(http.MethodGet, "/api/v1/admin/support/tickets/tkt-1/messages", cskhTok, "")
		if recSupGet.Code != http.StatusOK || !strings.Contains(recSupGet.Body.String(), `"sender_role":"support"`) {
			t.Fatalf("GET support messages: code=%d body=%s", recSupGet.Code, recSupGet.Body.String())
		}
		recSupBadKind := do(http.MethodPost, "/api/v1/admin/support/tickets/tkt-1/messages", cskhTok, `{"kind":"voucher","body":"NO"}`)
		if recSupBadKind.Code != http.StatusBadRequest {
			t.Fatalf("POST support message with voucher kind: want 400, got %d", recSupBadKind.Code)
		}
		uc.mu.Lock()
		uc.auditReqs = nil
		uc.mu.Unlock()
		recSupSend := do(http.MethodPost, "/api/v1/admin/support/tickets/tkt-1/messages", cskhTok, `{"kind":"text","body":"PII 0901234567"}`)
		if recSupSend.Code != http.StatusCreated || chc.lastSupportSendReq.GetBody() != "PII 0901234567" {
			t.Fatalf("POST support message: code=%d body=%s", recSupSend.Code, recSupSend.Body.String())
		}
		uc.mu.Lock()
		if len(uc.auditReqs) != 1 || strings.Contains(uc.auditReqs[0].GetAfterJson(), "0901234567") {
			t.Fatalf("AI12 audit should be PII-free summary, got %+v", uc.auditReqs)
		}
		uc.mu.Unlock()
	})

	t.Run("UserAndSite_FollowVacationDOBPwChangeGoogleHandoffAddress", func(t *testing.T) {
		// Follow GET (anonymous & authed), POST, DELETE
		recFollowAnon := do(http.MethodGet, "/api/v1/shops/"+shopID+"/follow", "", "")
		if recFollowAnon.Code != http.StatusOK || !strings.Contains(recFollowAnon.Body.String(), `"following":false`) {
			t.Fatalf("anon GET follow: code=%d body=%s", recFollowAnon.Code, recFollowAnon.Body.String())
		}
		recFollowAuthed := do(http.MethodGet, "/api/v1/shops/"+shopID+"/follow", buyerTok, "")
		if recFollowAuthed.Code != http.StatusOK || !strings.Contains(recFollowAuthed.Body.String(), `"following":true`) {
			t.Fatalf("authed GET follow: code=%d body=%s", recFollowAuthed.Code, recFollowAuthed.Body.String())
		}
		if recUnauthPost := do(http.MethodPost, "/api/v1/shops/"+shopID+"/follow", "", ""); recUnauthPost.Code != http.StatusUnauthorized {
			t.Fatalf("anon POST follow: want 401, got %d", recUnauthPost.Code)
		}
		recFollowPost := do(http.MethodPost, "/api/v1/shops/"+shopID+"/follow", buyerTok, "")
		if recFollowPost.Code != http.StatusOK || !strings.Contains(recFollowPost.Body.String(), `"follower_count":43`) {
			t.Fatalf("POST follow: code=%d body=%s", recFollowPost.Code, recFollowPost.Body.String())
		}
		recFollowDel := do(http.MethodDelete, "/api/v1/shops/"+shopID+"/follow", buyerTok, "")
		if recFollowDel.Code != http.StatusOK || !strings.Contains(recFollowDel.Body.String(), `"following":false`) {
			t.Fatalf("DELETE follow: code=%d body=%s", recFollowDel.Code, recFollowDel.Body.String())
		}

		// Vacation mode PUT + invalid timestamp 400 + public shop / site DTO fields
		recVacBad := do(http.MethodPut, "/api/v1/seller/shop/vacation", sellerTok, `{"vacation_mode":true,"vacation_until":"not-a-date"}`)
		if recVacBad.Code != http.StatusBadRequest || !strings.Contains(recVacBad.Body.String(), `"INVALID_VACATION_UNTIL"`) {
			t.Fatalf("PUT vacation bad ts: code=%d body=%s", recVacBad.Code, recVacBad.Body.String())
		}
		recVacOK := do(http.MethodPut, "/api/v1/seller/shop/vacation", sellerTok,
			`{"vacation_mode":true,"vacation_message":"Tam nghi","vacation_until":"2027-01-01T00:00:00Z"}`)
		if recVacOK.Code != http.StatusOK || !strings.Contains(recVacOK.Body.String(), `"vacation_mode":true`) || uc.lastUpdateVacation.GetVacationUntil() == nil {
			t.Fatalf("PUT vacation ok: code=%d body=%s", recVacOK.Code, recVacOK.Body.String())
		}
		recPubShop := do(http.MethodGet, "/api/v1/shops/"+shopID, "", "")
		if recPubShop.Code != http.StatusOK || !strings.Contains(recPubShop.Body.String(), `"follower_count":77`) || !strings.Contains(recPubShop.Body.String(), `"vacation_mode":true`) {
			t.Fatalf("GET public shop missing follow/vacation: code=%d body=%s", recPubShop.Code, recPubShop.Body.String())
		}
		recSiteHost := do(http.MethodGet, "/api/v1/sites/by-host?host=shop1.nexusmart.localhost", "", "")
		if recSiteHost.Code != http.StatusOK || !strings.Contains(recSiteHost.Body.String(), `"follower_count":88`) || !strings.Contains(recSiteHost.Body.String(), `"vacation_message":"Nghi le"`) {
			t.Fatalf("GET site by host missing follow/vacation: code=%d body=%s", recSiteHost.Code, recSiteHost.Body.String())
		}

		// Date of birth set / omit / clear
		recDOBSet := do(http.MethodPatch, "/api/v1/users/me", buyerTok, `{"full_name":"A","date_of_birth":"1999-01-15"}`)
		if recDOBSet.Code != http.StatusOK || uc.lastUpdateProfile.GetDateOfBirth() != "1999-01-15" || uc.lastUpdateProfile.GetClearDateOfBirth() {
			t.Fatalf("PATCH dob set: code=%d req=%+v", recDOBSet.Code, uc.lastUpdateProfile)
		}
		recDOBClear := do(http.MethodPatch, "/api/v1/users/me", buyerTok, `{"full_name":"A","date_of_birth":null}`)
		if recDOBClear.Code != http.StatusOK || !uc.lastUpdateProfile.GetClearDateOfBirth() {
			t.Fatalf("PATCH dob clear: code=%d req=%+v", recDOBClear.Code, uc.lastUpdateProfile)
		}
		recDOBOmit := do(http.MethodPatch, "/api/v1/users/me", buyerTok, `{"full_name":"A"}`)
		if recDOBOmit.Code != http.StatusOK || uc.lastUpdateProfile.GetClearDateOfBirth() || uc.lastUpdateProfile.GetDateOfBirth() != "" {
			t.Fatalf("PATCH dob omit: code=%d req=%+v", recDOBOmit.Code, uc.lastUpdateProfile)
		}

		// ChangePassword forwarding X-Refresh-Token and cookie fallback, returning rotated tokens
		recPW := do(http.MethodPost, "/api/v1/users/me/password", buyerTok,
			`{"current_password":"OldPassword1!","new_password":"NewPassword1!"}`,
			"X-Refresh-Token", "rt-current-123")
		if recPW.Code != http.StatusOK || uc.lastChangePassword.GetCurrentRefreshToken() != "rt-current-123" ||
			!strings.Contains(recPW.Body.String(), `"reauth_required":false`) || !strings.Contains(recPW.Body.String(), `"access_token":"new-at"`) {
			t.Fatalf("POST change password with session token: code=%d body=%s", recPW.Code, recPW.Body.String())
		}
		reqPWCookie := httptest.NewRequest(http.MethodPost, "/api/v1/users/me/password",
			strings.NewReader(`{"current_password":"OldPassword1!","new_password":"NewPassword1!"}`))
		reqPWCookie.Header.Set("Authorization", "Bearer "+buyerTok)
		reqPWCookie.Header.Set("Content-Type", "application/json")
		reqPWCookie.AddCookie(&http.Cookie{Name: "__Host-nm_rt", Value: "rt-cookie-456"})
		recPWCookie := httptest.NewRecorder()
		h.ServeHTTP(recPWCookie, reqPWCookie)
		if recPWCookie.Code != http.StatusOK || uc.lastChangePassword.GetCurrentRefreshToken() != "rt-cookie-456" {
			t.Fatalf("POST change password cookie fallback: code=%d req=%+v", recPWCookie.Code, uc.lastChangePassword)
		}

		// Google OAuth + Handoff create/redeem
		recG := do(http.MethodPost, "/api/v1/auth/google", "",
			`{"code":"g-code","code_verifier":"g-ver","redirect_uri":"https://app.test/cb","nonce":"n1"}`)
		if recG.Code != http.StatusOK || uc.lastGoogleLogin.GetNonce() != "n1" || !strings.Contains(recG.Body.String(), `"is_new_user":true`) {
			t.Fatalf("POST /auth/google: code=%d body=%s", recG.Code, recG.Body.String())
		}
		recF := do(http.MethodPost, "/api/v1/auth/facebook", "",
			`{"code":"f-code","redirect_uri":"https://app.test/fb"}`)
		if recF.Code != http.StatusOK || uc.lastFacebookLogin.GetCode() != "f-code" || !strings.Contains(recF.Body.String(), `"access_token":"fb-at"`) {
			t.Fatalf("POST /auth/facebook: code=%d body=%s", recF.Code, recF.Body.String())
		}
		recHCreate := do(http.MethodPost, "/api/v1/auth/handoff", buyerTok, `{"target_host":"shop1.nexusmart.localhost"}`)
		if recHCreate.Code != http.StatusCreated || !strings.Contains(recHCreate.Body.String(), `"code":"handoff-xyz"`) {
			t.Fatalf("POST /auth/handoff: code=%d body=%s", recHCreate.Code, recHCreate.Body.String())
		}
		recHRedeem := do(http.MethodPost, "/api/v1/auth/handoff/redeem", "", `{"code":"handoff-xyz","host":"shop1.nexusmart.localhost"}`)
		if recHRedeem.Code != http.StatusOK || uc.lastRedeemHandoff.GetHost() != "shop1.nexusmart.localhost" {
			t.Fatalf("POST /auth/handoff/redeem: code=%d body=%s", recHRedeem.Code, recHRedeem.Body.String())
		}

		// Update address legacy codes
		recAddr := do(http.MethodPut, "/api/v1/users/me/addresses/addr-1", buyerTok,
			`{"recipient_name":"A","province_code":"79","ward_code":"26734","street_address":"123 Le Loi","legacy_province_code":"79","legacy_district_code":"760","legacy_ward_code":"26734"}`)
		if recAddr.Code != http.StatusOK || uc.lastUpdateAddress.GetLegacyDistrictCode() != "760" {
			t.Fatalf("PUT address legacy codes: code=%d req=%+v", recAddr.Code, uc.lastUpdateAddress)
		}
	})

	t.Run("Order_B16FlashCheckout_Exchange_A14Filters_A06Reports", func(t *testing.T) {
		// B16: Flash sale checkout forwards admission_token & hits dedicated rl:flash_checkout:user:<uid> (limit=2) -> 3rd returns 429 + Retry-After!
		flashBody := `{"address_id":"a1","items":[{"sku_id":"sku-1","quantity":1,"flash_sale_item_id":"fsi-1"}],"payment_method":"COD","sales_channel":"STOREFRONT","storefront_shop_id":"` + shopID + `","admission_token":"adm-tok-1"}`
		for i := 1; i <= 2; i++ {
			rec := do(http.MethodPost, "/api/v1/checkout", buyerTok, flashBody, "Idempotency-Key", "idem-fs-"+string(rune('0'+i)))
			if rec.Code != http.StatusCreated {
				t.Fatalf("flash checkout %d: want 201, got %d (%s)", i, rec.Code, rec.Body.String())
			}
		}
		if oc.lastCheckoutReq.GetAdmissionToken() != "adm-tok-1" {
			t.Fatalf("expected admission_token forwarded, got %q", oc.lastCheckoutReq.GetAdmissionToken())
		}
		recFlash429 := do(http.MethodPost, "/api/v1/checkout", buyerTok, flashBody, "Idempotency-Key", "idem-fs-3")
		if recFlash429.Code != http.StatusTooManyRequests || recFlash429.Header().Get("Retry-After") == "" {
			t.Fatalf("3rd flash checkout: want 429 + Retry-After, got %d (Retry-After=%q)", recFlash429.Code, recFlash429.Header().Get("Retry-After"))
		}
		// Normal (non-flash) checkout MUST still succeed even after flash checkout bucket is exhausted.
		normalBody := `{"address_id":"a1","items":[{"sku_id":"sku-1","quantity":1}],"payment_method":"COD","sales_channel":"STOREFRONT","storefront_shop_id":"` + shopID + `"}`
		recNormal := do(http.MethodPost, "/api/v1/checkout", buyerTok, normalBody, "Idempotency-Key", "idem-normal-1")
		if recNormal.Code != http.StatusCreated {
			t.Fatalf("non-flash checkout should not be blocked by flash limiter, got %d (%s)", recNormal.Code, recNormal.Body.String())
		}

		// Exchange return flow (buyer request + seller EXCHANGE + admin EXCHANGE)
		orderID := uuid.NewString()
		recReqEx := do(http.MethodPost, "/api/v1/orders/"+orderID+"/return", buyerTok,
			`{"reason":"sai size","return_type":"EXCHANGE","exchange_sku_id":"sku-L"}`)
		if recReqEx.Code != http.StatusOK || oc.lastRequestReturnReq.GetReturnType() != orderv1.ReturnType_RETURN_TYPE_EXCHANGE || oc.lastRequestReturnReq.GetExchangeSkuId() != "sku-L" {
			t.Fatalf("request exchange return: code=%d req=%+v", recReqEx.Code, oc.lastRequestReturnReq)
		}
		recSellEx := do(http.MethodPost, "/api/v1/seller/returns/ret-ex-1/respond", sellerTok,
			`{"decision":"EXCHANGE","exchange_sku_id":"sku-L"}`)
		if recSellEx.Code != http.StatusOK || oc.lastRespondReturnReq.GetDecision() != orderv1.ReturnSellerDecision_RETURN_SELLER_DECISION_EXCHANGE ||
			!strings.Contains(recSellEx.Body.String(), `"status":"EXCHANGED"`) || !strings.Contains(recSellEx.Body.String(), `"replacement_order_id":"ord-repl-1"`) {
			t.Fatalf("seller respond EXCHANGE: code=%d body=%s", recSellEx.Code, recSellEx.Body.String())
		}
		recAdmEx := do(http.MethodPost, "/api/v1/admin/returns/ret-ex-1/resolve", adminTok,
			`{"decision":"EXCHANGE","exchange_sku_id":"sku-L"}`)
		if recAdmEx.Code != http.StatusOK || oc.lastAdminResolveReq.GetDecision() != orderv1.ReturnAdminDecision_RETURN_ADMIN_DECISION_EXCHANGE || oc.lastAdminResolveReq.GetExchangeSkuId() != "sku-L" {
			t.Fatalf("admin resolve EXCHANGE: code=%d body=%s", recAdmEx.Code, recAdmEx.Body.String())
		}

		// UpdateOrderAddress surcharge fields
		recAddrUp := do(http.MethodPatch, "/api/v1/orders/"+orderID+"/address", buyerTok, `{"address_id":"addr-2","accept_fee_increase":true,"expected_new_shipping_fee_vnd":35000}`)
		if recAddrUp.Code != http.StatusOK || !strings.Contains(recAddrUp.Body.String(), `"address_change_payment_id":"pay-sur-1"`) || !strings.Contains(recAddrUp.Body.String(), `"surcharge_amount_vnd":15000`) {
			t.Fatalf("PATCH order address surcharge: code=%d body=%s", recAddrUp.Code, recAddrUp.Body.String())
		}

		// A14 Admin orders filters + validation
		if recBadPhone := do(http.MethodGet, "/api/v1/admin/orders?buyer_phone_suffix=12", adminTok, ""); recBadPhone.Code != http.StatusBadRequest {
			t.Fatalf("short phone suffix: want 400, got %d", recBadPhone.Code)
		}
		if recBadAmt := do(http.MethodGet, "/api/v1/admin/orders?amount_vnd=-10", adminTok, ""); recBadAmt.Code != http.StatusBadRequest {
			t.Fatalf("negative amount_vnd: want 400, got %d", recBadAmt.Code)
		}
		recAdmOrd := do(http.MethodGet, "/api/v1/admin/orders?amount_vnd=250000&buyer_phone_suffix=4567&order_code_prefix=NM-202612", adminTok, "")
		if recAdmOrd.Code != http.StatusOK || oc.lastListOrdersReq.GetAmountVnd() != 250000 || oc.lastListOrdersReq.GetBuyerPhoneSuffix() != "4567" || oc.lastListOrdersReq.GetOrderCodePrefix() != "NM-202612" {
			t.Fatalf("admin orders filters: code=%d req=%+v", recAdmOrd.Code, oc.lastListOrdersReq)
		}
		if !strings.Contains(recAdmOrd.Body.String(), `"payment_id":"pay-ord-1"`) || !strings.Contains(recAdmOrd.Body.String(), `"replacement_for_order_id":"ord-orig-1"`) || !strings.Contains(recAdmOrd.Body.String(), `"pending_address_change_payment_id":"pay-surcharge-1"`) {
			t.Fatalf("order DTO missing new fields: %s", recAdmOrd.Body.String())
		}

		// A06 Admin reports: multi-year span allowed (no 366d block in gateway) + merges product_stats
		recRep := do(http.MethodGet, "/api/v1/admin/reports?from_date=2022-01-01&to_date=2026-12-09", adminTok, "")
		if recRep.Code != http.StatusOK {
			t.Fatalf("GET /admin/reports 5y span: want 200, got %d (%s)", recRep.Code, recRep.Body.String())
		}
		if pc.lastStatsReq.GetFromDate() != "2022-01-01" || pc.lastStatsReq.GetToDate() != "2026-12-09" {
			t.Fatalf("product stats date range mismatch: %+v", pc.lastStatsReq)
		}
		for _, want := range []string{`"product_stats"`, `"active_products":320`, `"new_products_in_range":45`, `"pending_moderation":7`, `"total_products":400`} {
			if !strings.Contains(recRep.Body.String(), want) {
				t.Fatalf("admin reports missing %s: %s", want, recRep.Body.String())
			}
		}
	})

	t.Run("Promotion_NewUserOnly_Queue_A07FlashReport", func(t *testing.T) {
		recCV := do(http.MethodPost, "/api/v1/seller/vouchers", sellerTok,
			`{"code":"NEWBIE","name":"Khach moi","discount_type":"FIXED","value_vnd":20000,"quota":50,"new_user_only":true}`)
		if recCV.Code != http.StatusCreated || !pmc.lastCreateVoucher.GetNewUserOnly() || !strings.Contains(recCV.Body.String(), `"new_user_only":true`) {
			t.Fatalf("create voucher new_user_only: code=%d body=%s", recCV.Code, recCV.Body.String())
		}
		recUV := do(http.MethodPut, "/api/v1/seller/vouchers/v-1", sellerTok, `{"new_user_only":false}`)
		if recUV.Code != http.StatusOK || pmc.lastUpdateVoucher.NewUserOnly == nil || *pmc.lastUpdateVoucher.NewUserOnly != false {
			t.Fatalf("update voucher new_user_only: code=%d req=%+v", recUV.Code, pmc.lastUpdateVoucher)
		}

		recCFS := do(http.MethodPost, "/api/v1/admin/flash-sales", adminTok,
			`{"name":"Flash 12.12","starts_at":"2026-12-12T00:00:00Z","ends_at":"2026-12-12T02:00:00Z","queue_enabled":true}`)
		if recCFS.Code != http.StatusCreated || !pmc.lastCreateFlashSale.GetQueueEnabled() || !strings.Contains(recCFS.Body.String(), `"queue_enabled":true`) {
			t.Fatalf("create flash sale queue_enabled: code=%d body=%s", recCFS.Code, recCFS.Body.String())
		}

		// Queue POST & GET + RateLimitFlashSale enforcement (limit=2 -> 3rd returns 429 + Retry-After)
		recJoin := do(http.MethodPost, "/api/v1/flash-sales/fs-1/queue", buyerTok, "")
		if recJoin.Code != http.StatusOK || !strings.Contains(recJoin.Body.String(), `"admission_token":"adm-tok-1"`) {
			t.Fatalf("POST flash queue: code=%d body=%s", recJoin.Code, recJoin.Body.String())
		}
		recQStatus := do(http.MethodGet, "/api/v1/flash-sales/fs-1/queue", buyerTok, "")
		if recQStatus.Code != http.StatusOK || !strings.Contains(recQStatus.Body.String(), `"admission_expires_at":null`) {
			t.Fatalf("GET flash queue: code=%d body=%s", recQStatus.Code, recQStatus.Body.String())
		}
		recQ429 := do(http.MethodGet, "/api/v1/flash-sales/fs-1/queue", buyerTok, "")
		if recQ429.Code != http.StatusTooManyRequests || recQ429.Header().Get("Retry-After") == "" {
			t.Fatalf("3rd flash queue call: want 429 + Retry-After, got %d (Retry-After=%q)", recQ429.Code, recQ429.Header().Get("Retry-After"))
		}

		recCQ := do(http.MethodGet, "/api/v1/checkout/queue", buyerTok, "")
		for _, want := range []string{`"status":"WAITING"`, `"position":4`, `"total_waiting":9`, `"retry_after_ms":1500`} {
			if recCQ.Code != http.StatusOK || !strings.Contains(recCQ.Body.String(), want) {
				t.Fatalf("GET checkout queue: want %s, got code=%d body=%s", want, recCQ.Code, recCQ.Body.String())
			}
		}
		if rec := do(http.MethodGet, "/api/v1/checkout/queue", "", ""); rec.Code != http.StatusUnauthorized {
			t.Fatalf("GET checkout queue without login: want 401, got %d", rec.Code)
		}

		// A07 Admin flash sale report merges Promotion + Order with collected item_ids
		recFSRep := do(http.MethodGet, "/api/v1/admin/flash-sales/fs-1/report", adminTok, "")
		if recFSRep.Code != http.StatusOK {
			t.Fatalf("GET /admin/flash-sales/fs-1/report: want 200, got %d (%s)", recFSRep.Code, recFSRep.Body.String())
		}
		if len(oc.lastFlashStatsReq.GetFlashSaleItemIds()) != 2 || oc.lastFlashStatsReq.GetFlashSaleItemIds()[0] != "fsi-1" || oc.lastFlashStatsReq.GetFlashSaleItemIds()[1] != "fsi-2" {
			t.Fatalf("A07 must pass flash_sale_item_ids from promotion to order, got %v", oc.lastFlashStatsReq.GetFlashSaleItemIds())
		}
		for _, want := range []string{`"flash_sale"`, `"campaign"`, `"sold_slots":20`, `"orders"`, `"unique_buyers":12`, `"subsidy_vnd":600000`} {
			if !strings.Contains(recFSRep.Body.String(), want) {
				t.Fatalf("A07 response missing %s: %s", want, recFSRep.Body.String())
			}
		}
	})

	t.Run("ProductImportMode_SearchEffectivePrice", func(t *testing.T) {
		// Invalid import mode -> 400 INVALID_IMPORT_MODE
		reqBadMode := httptest.NewRequest(http.MethodPost, "/api/v1/seller/products/import?mode=DELETE_ALL", strings.NewReader("product_name,sku_code\nAo,SKU1\n"))
		reqBadMode.Header.Set("Authorization", "Bearer "+sellerTok)
		reqBadMode.Header.Set("Content-Type", "text/csv")
		recBadMode := httptest.NewRecorder()
		h.ServeHTTP(recBadMode, reqBadMode)
		if recBadMode.Code != http.StatusBadRequest || !strings.Contains(recBadMode.Body.String(), `"INVALID_IMPORT_MODE"`) {
			t.Fatalf("invalid import mode: code=%d body=%s", recBadMode.Code, recBadMode.Body.String())
		}

		// Multipart UPSERT mode
		var buf bytes.Buffer
		mw := multipart.NewWriter(&buf)
		_ = mw.WriteField("mode", "UPSERT")
		fw, _ := mw.CreateFormFile("file", "items.csv")
		_, _ = fw.Write([]byte("product_name,sku_code\nAo,SKU1\n"))
		_ = mw.Close()
		reqUpsert := httptest.NewRequest(http.MethodPost, "/api/v1/seller/products/import", &buf)
		reqUpsert.Header.Set("Authorization", "Bearer "+sellerTok)
		reqUpsert.Header.Set("Content-Type", mw.FormDataContentType())
		recUpsert := httptest.NewRecorder()
		h.ServeHTTP(recUpsert, reqUpsert)
		if recUpsert.Code != http.StatusAccepted || pc.lastCreateImport.GetMode() != productv1.ProductImportMode_PRODUCT_IMPORT_MODE_UPSERT ||
			!strings.Contains(recUpsert.Body.String(), `"mode":"UPSERT"`) || !strings.Contains(recUpsert.Body.String(), `"updated_rows":3`) {
			t.Fatalf("import UPSERT: code=%d body=%s", recUpsert.Code, recUpsert.Body.String())
		}

		// UPDATED row status filter & updated_product_id DTO field
		recRows := do(http.MethodGet, "/api/v1/seller/products/import/job-1/rows?status=UPDATED", sellerTok, "")
		if recRows.Code != http.StatusOK || pc.lastListImportRows.GetStatus() != productv1.ProductImportRowStatus_PRODUCT_IMPORT_ROW_STATUS_UPDATED ||
			!strings.Contains(recRows.Body.String(), `"updated_product_id":"prod-9"`) {
			t.Fatalf("import UPDATED rows: code=%d body=%s", recRows.Code, recRows.Body.String())
		}

		// STOCK_BELOW_RESERVED CSV message label
		if msg := productImportRowErrorCSVMessage("STOCK_BELOW_RESERVED", ""); !strings.Contains(msg, "Tồn kho mới thấp hơn") {
			t.Fatalf("unexpected STOCK_BELOW_RESERVED CSV label: %q", msg)
		}

		// Search effective_price_vnd / original_price_vnd
		recSearch := do(http.MethodGet, "/api/v1/search?q=ao", "", "")
		if recSearch.Code != http.StatusOK || !strings.Contains(recSearch.Body.String(), `"effective_price_vnd":120000`) || !strings.Contains(recSearch.Body.String(), `"original_price_vnd":150000`) {
			t.Fatalf("search effective/original price: code=%d body=%s", recSearch.Code, recSearch.Body.String())
		}
	})

	t.Run("Payment_A13CredentialsAndReconciliationRunItems", func(t *testing.T) {
		uc.mu.Lock()
		uc.auditReqs = nil
		uc.mu.Unlock()

		// PUT payment method with real credentials -> forwarded, masked previews returned, raw secret NOT in audit log
		recPM := do(http.MethodPut, "/api/v1/admin/payment-methods/ZALOPAY", adminTok,
			`{"enabled":true,"min_order_vnd":10000,"max_order_vnd":50000000,"expiry_minutes":15,"expected_version":2,"credentials":{"api_key":"secret-live-9999","client_secret":"secret-cli-abcd"}}`)
		if recPM.Code != http.StatusOK {
			t.Fatalf("PUT payment-methods: code=%d body=%s", recPM.Code, recPM.Body.String())
		}
		if payc.lastUpdatePMReq.GetCredentials()["api_key"] != "secret-live-9999" {
			t.Fatalf("credentials not forwarded to payment gRPC")
		}
		if strings.Contains(recPM.Body.String(), "secret-live-9999") || !strings.Contains(recPM.Body.String(), `"api_key":"••••9999"`) || !strings.Contains(recPM.Body.String(), `"credentials_updated_at":"2026-12-09T04:00:00Z"`) {
			t.Fatalf("unexpected PUT payment-methods response: %s", recPM.Body.String())
		}
		uc.mu.Lock()
		if len(uc.auditReqs) != 1 {
			t.Fatalf("expected 1 payment method audit log, got %d", len(uc.auditReqs))
		}
		after := uc.auditReqs[0].GetAfterJson()
		uc.mu.Unlock()
		if strings.Contains(after, "secret-live-9999") || strings.Contains(after, "secret-cli-abcd") {
			t.Fatalf("payment credentials leaked into audit log: %s", after)
		}
		if !strings.Contains(after, `"credentials":"[REDACTED]"`) || !strings.Contains(after, `"api_key":"••••9999"`) || !strings.Contains(after, `"credentials_updated_at":"2026-12-09T04:00:00Z"`) {
			t.Fatalf("audit log did not preserve previews or redact credentials: %s", after)
		}

		// Public GET /payment-methods must NOT expose credential_previews or credentials_updated_at
		recPubPM := do(http.MethodGet, "/api/v1/payment-methods", "", "")
		if recPubPM.Code != http.StatusOK || strings.Contains(recPubPM.Body.String(), "credential_previews") || strings.Contains(recPubPM.Body.String(), "credentials_updated_at") {
			t.Fatalf("public payment-methods leaked credential metadata: %s", recPubPM.Body.String())
		}

		// Reconciliation runs allow zalopay and payos
		for _, rt := range []string{"zalopay", "payos"} {
			recRuns := do(http.MethodGet, "/api/v1/admin/reconciliation/runs?run_type="+rt, adminTok, "")
			if recRuns.Code != http.StatusOK || payc.lastListRunsReq.GetRunType() != rt {
				t.Fatalf("GET reconciliation runs run_type=%s: code=%d body=%s", rt, recRuns.Code, recRuns.Body.String())
			}
		}

		// Reconciliation run items: UUID check + items response
		if recBadRun := do(http.MethodGet, "/api/v1/admin/reconciliation/runs/not-uuid/items", adminTok, ""); recBadRun.Code != http.StatusBadRequest {
			t.Fatalf("run items invalid UUID: want 400, got %d", recBadRun.Code)
		}
		runID := uuid.NewString()
		recRunItems := do(http.MethodGet, "/api/v1/admin/reconciliation/runs/"+runID+"/items?page=1&page_size=25", adminTok, "")
		if recRunItems.Code != http.StatusOK || payc.lastGetRunItemsReq.GetRunId() != runID || !strings.Contains(recRunItems.Body.String(), `"provider_tx_id":"tx-1"`) {
			t.Fatalf("GET run items: code=%d body=%s", recRunItems.Code, recRunItems.Body.String())
		}
	})

	t.Run("ShippingWarnings_NotificationPush_AssistantPoliciesAndQuality", func(t *testing.T) {
		// Shipping settings warnings + disabled_carrier_codes
		recShip := do(http.MethodPut, "/api/v1/seller/shipping-settings", sellerTok,
			`{"enabled_carrier_codes":["ghn","ghtk"],"default_weight_grams":500}`)
		if recShip.Code != http.StatusOK || !strings.Contains(recShip.Body.String(), `"disabled_carrier_codes":["ghtk"]`) || !strings.Contains(recShip.Body.String(), `"warnings":[`) {
			t.Fatalf("PUT shipping-settings warnings: code=%d body=%s", recShip.Code, recShip.Body.String())
		}

		// Notification Push config & subscriptions
		recPushCfg := do(http.MethodGet, "/api/v1/notifications/push/config", buyerTok, "")
		if recPushCfg.Code != http.StatusOK || !strings.Contains(recPushCfg.Body.String(), `"vapid_public_key":"BPubKey123"`) {
			t.Fatalf("GET push config: code=%d body=%s", recPushCfg.Code, recPushCfg.Body.String())
		}
		recPushReg := do(http.MethodPost, "/api/v1/notifications/push/subscriptions", buyerTok,
			`{"endpoint":"https://push.example/sub/1","p256dh":"secret-p256dh","auth":"secret-auth"}`)
		if recPushReg.Code != http.StatusCreated || nc.lastRegisterPush.GetP256Dh() != "secret-p256dh" ||
			strings.Contains(recPushReg.Body.String(), "secret-p256dh") || strings.Contains(recPushReg.Body.String(), "secret-auth") {
			t.Fatalf("POST push subscription: code=%d body=%s", recPushReg.Code, recPushReg.Body.String())
		}
		recPushDel := do(http.MethodDelete, "/api/v1/notifications/push/subscriptions", buyerTok,
			`{"endpoint":"https://push.example/sub/1"}`)
		if recPushDel.Code != http.StatusOK || nc.lastUnregisterPush.GetEndpoint() != "https://push.example/sub/1" || !strings.Contains(recPushDel.Body.String(), `"removed":true`) {
			t.Fatalf("DELETE push subscription: code=%d body=%s", recPushDel.Code, recPushDel.Body.String())
		}

		// Assistant: GET single support ticket, policies list/upsert/delete, quality-stats
		ticketID := uuid.NewString()
		recTkt := do(http.MethodGet, "/api/v1/admin/support-tickets/"+ticketID, cskhTok, "")
		if recTkt.Code != http.StatusOK || !strings.Contains(recTkt.Body.String(), `"ticket_code":"#HT-12345678"`) {
			t.Fatalf("GET support-ticket: code=%d body=%s", recTkt.Code, recTkt.Body.String())
		}
		recListPol := do(http.MethodGet, "/api/v1/admin/assistant/policies", adminTok, "")
		if recListPol.Code != http.StatusOK || !strings.Contains(recListPol.Body.String(), `"slug":"doi-tra"`) {
			t.Fatalf("GET policies: code=%d body=%s", recListPol.Code, recListPol.Body.String())
		}
		recBadSlug := do(http.MethodPut, "/api/v1/admin/assistant/policies/BAD_SLUG!", adminTok, `{"title":"x","body_markdown":"y"}`)
		if recBadSlug.Code != http.StatusBadRequest || !strings.Contains(recBadSlug.Body.String(), `"INVALID_POLICY_SLUG"`) {
			t.Fatalf("PUT policy invalid slug: code=%d body=%s", recBadSlug.Code, recBadSlug.Body.String())
		}
		uc.mu.Lock()
		uc.auditReqs = nil
		uc.mu.Unlock()
		recPutPol := do(http.MethodPut, "/api/v1/admin/assistant/policies/chinh-sach-bao-hanh", adminTok,
			`{"title":"Chinh sach bao hanh","body_markdown":"# Bao hanh 12 thang"}`)
		if recPutPol.Code != http.StatusCreated || !strings.Contains(recPutPol.Body.String(), `"rag_reloaded":true`) {
			t.Fatalf("PUT policy upsert: code=%d body=%s", recPutPol.Code, recPutPol.Body.String())
		}
		recDelPol := do(http.MethodDelete, "/api/v1/admin/assistant/policies/chinh-sach-bao-hanh", adminTok, "")
		if recDelPol.Code != http.StatusOK || ac.lastDeletePolicy.GetSlug() != "chinh-sach-bao-hanh" {
			t.Fatalf("DELETE policy: code=%d body=%s", recDelPol.Code, recDelPol.Body.String())
		}
		uc.mu.Lock()
		if len(uc.auditReqs) != 2 || uc.auditReqs[0].GetTargetType() != "assistant_policy_doc" || uc.auditReqs[0].GetTargetId() != "chinh-sach-bao-hanh" ||
			uc.auditReqs[1].GetTargetType() != "assistant_policy_doc" || uc.auditReqs[1].GetTargetId() != "chinh-sach-bao-hanh" {
			t.Fatalf("expected 2 policy audit logs with target_type=assistant_policy_doc, got %+v", uc.auditReqs)
		}
		uc.mu.Unlock()

		// Quality stats: valid date range & invalid range (from > to) -> 400 INVALID_DATE_RANGE
		recQualBad := do(http.MethodGet, "/api/v1/admin/assistant/quality-stats?from=2026-12-10&to=2026-12-01", cskhTok, "")
		if recQualBad.Code != http.StatusBadRequest || !strings.Contains(recQualBad.Body.String(), `"INVALID_DATE_RANGE"`) {
			t.Fatalf("GET quality-stats from>to: code=%d body=%s", recQualBad.Code, recQualBad.Body.String())
		}
		recQual := do(http.MethodGet, "/api/v1/admin/assistant/quality-stats?from=2026-11-01&to=2026-12-01", cskhTok, "")
		if recQual.Code != http.StatusOK || !strings.Contains(recQual.Body.String(), `"overall_helpful_rate_pct":85`) || !strings.Contains(recQual.Body.String(), `"latest_eval_pass_rate":0.94`) {
			t.Fatalf("GET quality-stats: code=%d body=%s", recQual.Code, recQual.Body.String())
		}

		// Verify domain error code propagation end-to-end from gRPC (SHOP_ON_VACATION -> 409)
		oc.mu.Lock()
		oc.checkoutErr = status.Error(codes.FailedPrecondition, "SHOP_ON_VACATION: Cửa hàng đang tạm nghỉ.")
		oc.mu.Unlock()
		recVacErr := do(http.MethodPost, "/api/v1/checkout", buyerTok,
			`{"address_id":"a1","items":[{"sku_id":"sku-1","quantity":1}],"payment_method":"COD","sales_channel":"STOREFRONT","storefront_shop_id":"`+shopID+`"}`,
			"Idempotency-Key", "idem-vac-err")
		oc.mu.Lock()
		oc.checkoutErr = nil
		oc.mu.Unlock()
		if recVacErr.Code != http.StatusConflict || !strings.Contains(recVacErr.Body.String(), `"SHOP_ON_VACATION"`) {
			t.Fatalf("SHOP_ON_VACATION checkout: want 409 SHOP_ON_VACATION, got %d (%s)", recVacErr.Code, recVacErr.Body.String())
		}
	})

	t.Run("PublicReadRoutes_EnforceIPRateLimit", func(t *testing.T) {
		tightRL := &tbRateLimiter{}
		hTight := New(Dependencies{
			ServiceName:       "gateway-tb-public-rl",
			AuthManager:       authMgr,
			RateLimiter:       tightRL,
			RateLimitIPPerMin: 2,
			Clients: &clients.Clients{
				User:    uc,
				Timeout: 5 * time.Second,
			},
			Logger: logger.New("gateway-tb-public-rl", logger.WithWriter(io.Discard)),
		})
		for _, target := range []struct {
			ip   string
			path string
		}{
			{"198.51.100.10:1234", "/api/v1/shops/" + shopID + "/response-stats"},
			{"198.51.100.11:1234", "/api/v1/shops/" + shopID + "/follow"},
		} {
			for i := 1; i <= 2; i++ {
				req := httptest.NewRequest(http.MethodGet, target.path, nil)
				req.RemoteAddr = target.ip
				rec := httptest.NewRecorder()
				hTight.ServeHTTP(rec, req)
				if rec.Code != http.StatusOK {
					t.Fatalf("GET %s attempt %d: want 200, got %d (%s)", target.path, i, rec.Code, rec.Body.String())
				}
			}
			req3 := httptest.NewRequest(http.MethodGet, target.path, nil)
			req3.RemoteAddr = target.ip
			rec3 := httptest.NewRecorder()
			hTight.ServeHTTP(rec3, req3)
			if rec3.Code != http.StatusTooManyRequests || rec3.Header().Get("Retry-After") == "" {
				t.Fatalf("GET %s 3rd attempt: want 429 + Retry-After, got %d (Retry-After=%q)", target.path, rec3.Code, rec3.Header().Get("Retry-After"))
			}
		}
	})
}
