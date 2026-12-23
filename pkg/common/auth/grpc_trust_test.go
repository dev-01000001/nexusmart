package auth

import (
	"context"
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"testing"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
)

const (
	internalServiceRPC = "/nexusmart.product.v1.ProductService/ReleaseStock"
	restockServiceRPC  = "/nexusmart.product.v1.ProductService/RestockOrderItems"
	internalUserRPC    = "/nexusmart.product.v1.ProductService/UpdateStock"
	publicRPC          = "/nexusmart.product.v1.ProductService/GetProduct"
)

type ed25519TestSuite struct {
	userSigner   *Manager
	userVerifier *Manager
	svcVerifier  *Manager
	svcSigners   map[string]*Manager
	svcJWKS      string
}

func newEd25519TestSuite(t *testing.T) *ed25519TestSuite {
	t.Helper()
	uKP := genTestKeypair(t, "user-test-1")
	userJWKS := buildTestJWKS(t, uKP)

	serviceNames := []string{
		"order-service",
		"product-service",
		"cart-service",
		"promotion-service",
		"shipping-service",
		"notification-service",
		"search-service",
		"payment-service",
		"user-service",
		"chat-service",
		"assistant-service",
	}
	svcPairs := make([]testKeypair, 0, len(serviceNames))
	for _, name := range serviceNames {
		svcPairs = append(svcPairs, genTestKeypair(t, name))
	}
	svcJWKS := buildTestJWKS(t, svcPairs...)

	userSigner, err := NewUserSigner(uKP.seedB64, uKP.kid, userJWKS, 15*time.Minute, false)
	if err != nil {
		t.Fatalf("NewUserSigner: %v", err)
	}
	userVerifier, err := NewUserVerifier(userJWKS, false)
	if err != nil {
		t.Fatalf("NewUserVerifier: %v", err)
	}
	svcVerifier, err := NewServiceVerifier(svcJWKS, false)
	if err != nil {
		t.Fatalf("NewServiceVerifier: %v", err)
	}

	svcSigners := make(map[string]*Manager, len(svcPairs))
	for _, kp := range svcPairs {
		m, err := NewServiceManager(kp.kid, kp.seedB64, svcJWKS, ServiceTokenTTL, false)
		if err != nil {
			t.Fatalf("NewServiceManager(%s): %v", kp.kid, err)
		}
		svcSigners[kp.kid] = m
	}

	return &ed25519TestSuite{
		userSigner:   userSigner,
		userVerifier: userVerifier,
		svcVerifier:  svcVerifier,
		svcSigners:   svcSigners,
		svcJWKS:      svcJWKS,
	}
}

func (s *ed25519TestSuite) signService(t *testing.T, name string) string {
	t.Helper()
	mgr, ok := s.svcSigners[name]
	if !ok {
		t.Fatalf("unknown test service %q", name)
	}
	tok, err := mgr.SignServiceToken(name)
	if err != nil {
		t.Fatalf("SignServiceToken(%s): %v", name, err)
	}
	return tok
}

// callInterceptor runs the interceptor with the given incoming metadata and returns the claims
// the handler observed (nil when anonymous) plus the interceptor error.
func callInterceptor(t *testing.T, users, svc *Manager, method string, kv ...string) (*Claims, error) {
	t.Helper()
	ctx := metadata.NewIncomingContext(context.Background(), metadata.Pairs(kv...))
	var seen *Claims
	_, err := GRPCUnaryServerInterceptor(users, svc)(ctx, nil, &grpc.UnaryServerInfo{FullMethod: method},
		func(ctx context.Context, _ any) (any, error) {
			seen, _ = ClaimsFromContext(ctx)
			return "ok", nil
		})
	return seen, err
}

func TestGRPCInterceptorIgnoresSpoofedIdentityMetadata(t *testing.T) {
	ts := newEd25519TestSuite(t)
	spoof := []string{"x-user-id", "attacker", "x-user-role", "admin", "x-shop-id", "shop-b"}

	// Public RPC: spoofed metadata must not produce any identity.
	claims, err := callInterceptor(t, ts.userVerifier, ts.svcVerifier, publicRPC, spoof...)
	if err != nil || claims != nil {
		t.Fatalf("spoofed metadata must stay anonymous, got claims=%+v err=%v", claims, err)
	}
	// Internal RPC: anonymous caller is rejected outright.
	for _, m := range []string{internalServiceRPC, restockServiceRPC} {
		if _, err := callInterceptor(t, ts.userVerifier, ts.svcVerifier, m, spoof...); status.Code(err) != codes.Unauthenticated {
			t.Fatalf("anonymous internal RPC %s: want Unauthenticated, got %v", m, err)
		}
	}

	// Valid shop-A JWT + x-shop-id of shop B: metadata ignored, identity is shop A.
	tokA, _, _, _ := ts.userSigner.SignAccessToken("seller-a", "seller", "shop-a")
	claims, err = callInterceptor(t, ts.userVerifier, ts.svcVerifier, publicRPC, append(spoof, MDAuthorization, "Bearer "+tokA)...)
	if err != nil || claims == nil || claims.ShopID != "shop-a" || claims.Subject != "seller-a" || claims.Role != "seller" {
		t.Fatalf("want shop-a seller identity from JWT, got claims=%+v err=%v", claims, err)
	}
}

func TestGRPCInterceptorServiceTokens(t *testing.T) {
	ts := newEd25519TestSuite(t)

	goodOrder := ts.signService(t, "order-service")
	for _, m := range []string{internalServiceRPC, restockServiceRPC} {
		claims, err := callInterceptor(t, ts.userVerifier, ts.svcVerifier, m, MDAuthorization, "Bearer "+goodOrder)
		if err != nil || claims == nil || claims.Service != "order-service" || claims.Role != ServiceRole {
			t.Fatalf("valid service token on allowed RPC %s: claims=%+v err=%v", m, claims, err)
		}
	}

	// Valid token from a service NOT in ReleaseStock's allowlist -> PermissionDenied.
	chatTok := ts.signService(t, "chat-service")
	if _, err := callInterceptor(t, ts.userVerifier, ts.svcVerifier, internalServiceRPC, MDAuthorization, "Bearer "+chatTok); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("chat-service on ReleaseStock: want PermissionDenied, got %v", err)
	}

	// Service identity is refused on RPCs not marked for it.
	for _, m := range []string{internalUserRPC, publicRPC} {
		if _, err := callInterceptor(t, ts.userVerifier, ts.svcVerifier, m, MDAuthorization, "Bearer "+goodOrder); status.Code(err) != codes.PermissionDenied {
			t.Fatalf("service token on %s: want PermissionDenied, got %v", m, err)
		}
	}

	// Wrong key, expired token, garbage, and forged dev token -> Unauthenticated.
	rogueOrderKP := genTestKeypair(t, "order-service")
	rogueMgr, err := NewServiceManager("order-service", rogueOrderKP.seedB64, buildTestJWKS(t, rogueOrderKP), ServiceTokenTTL, false)
	if err != nil {
		t.Fatalf("rogueMgr: %v", err)
	}
	forged, _ := rogueMgr.SignServiceToken("order-service")

	shortOrderKP := genTestKeypair(t, "order-service")
	shortJWKS := buildTestJWKS(t, shortOrderKP)
	shortSvcMgr, _ := NewServiceManager("order-service", shortOrderKP.seedB64, shortJWKS, time.Millisecond, false)
	shortVerifier, _ := NewServiceVerifier(shortJWKS, false)
	expired, _ := shortSvcMgr.SignServiceToken("order-service")
	time.Sleep(10 * time.Millisecond)

	for name, tok := range map[string]string{
		"wrong key":     forged,
		"garbage":       "a.b.c",
		"dev-forged":    sampleServiceTokenChatForgeOrder,
		"unknown-valid": sampleServiceTokenOrder, // signed with dev key, rejected by prod test JWKS
	} {
		if _, err := callInterceptor(t, ts.userVerifier, ts.svcVerifier, internalServiceRPC, MDAuthorization, "Bearer "+tok); status.Code(err) != codes.Unauthenticated {
			t.Fatalf("%s service token: want Unauthenticated, got %v", name, err)
		}
	}
	if _, err := callInterceptor(t, ts.userVerifier, shortVerifier, internalServiceRPC, MDAuthorization, "Bearer "+expired); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("expired service token: want Unauthenticated, got %v", err)
	}

	// Also verify dev-tokens.env sample tokens directly through interceptor configured with dev JWKS.
	devUserVer, err := NewUserVerifier(devUserJWKS, true)
	if err != nil {
		t.Fatalf("devUserVer: %v", err)
	}
	devSvcVer, err := NewServiceVerifier(devServiceJWKS, true)
	if err != nil {
		t.Fatalf("devSvcVer: %v", err)
	}
	if claims, err := callInterceptor(t, devUserVer, devSvcVer, internalServiceRPC, MDAuthorization, "Bearer "+sampleServiceTokenOrder); err != nil || claims == nil || claims.Service != "order-service" {
		t.Fatalf("dev SERVICE_TOKEN_ORDER on ReleaseStock: claims=%+v err=%v", claims, err)
	}
	if _, err := callInterceptor(t, devUserVer, devSvcVer, internalServiceRPC, MDAuthorization, "Bearer "+sampleServiceTokenChatForgeOrder); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("dev SERVICE_TOKEN_CHAT_FORGING_ORDER: want Unauthenticated, got %v", err)
	}
}

func TestGRPCInterceptorContractAllowlist(t *testing.T) {
	ts := newEd25519TestSuite(t)

	adminTok, _, _, _ := ts.userSigner.SignAccessToken("admin-1", "admin", "")
	buyerTok, _, _, _ := ts.userSigner.SignAccessToken("buyer-1", "buyer", "")
	sellerTok, _, _, _ := ts.userSigner.SignAccessToken("seller-1", "seller", "shop-1")
	spoof := []string{"x-user-id", "attacker", "x-user-role", "admin", "x-shop-id", "shop-b"}

	expectedServiceAllowlist := map[string][]string{
		"/nexusmart.user.v1.UserService/GetAddress":                  {"order-service", "shipping-service"},
		"/nexusmart.user.v1.UserService/GetProfile":                  {"notification-service"},
		"/nexusmart.user.v1.UserService/RecordCODRejection":          {"order-service"},
		"/nexusmart.user.v1.UserService/RecordShopViolation":         {"product-service", "order-service", "promotion-service"},
		"/nexusmart.user.v1.UserService/GetShopBankAccountForPayout": {"payment-service"},
		"/nexusmart.user.v1.UserService/GetShopInternal":             {"order-service", "shipping-service", "notification-service", "search-service"},
		"/nexusmart.user.v1.UserService/ListStaffByCapability":       {"notification-service"},
		"/nexusmart.product.v1.ProductService/ReserveStock":          {"order-service"},
		"/nexusmart.product.v1.ProductService/ReleaseStock":          {"order-service"},
		"/nexusmart.product.v1.ProductService/ConfirmStock":          {"order-service"},
		"/nexusmart.product.v1.ProductService/RestockOrderItems":     {"order-service"},
		"/nexusmart.product.v1.ProductService/GetCategoryDescendants": {
			"promotion-service",
		},
		"/nexusmart.product.v1.ProductService/ListProductsForIndex": {"search-service"},
		"/nexusmart.product.v1.ProductService/ListBannedKeywords":   {"chat-service", "assistant-service", "user-service"},
		"/nexusmart.promotion.v1.PromotionService/ReservePromotion": {"order-service"},
		"/nexusmart.promotion.v1.PromotionService/ReleasePromotion": {"order-service"},
		"/nexusmart.promotion.v1.PromotionService/ReleasePromotionShop": {
			"order-service",
		},
		"/nexusmart.promotion.v1.PromotionService/ConsumeFlashSaleAdmission": {"order-service"},
		"/nexusmart.promotion.v1.PromotionService/AdmitCheckout":             {"order-service"},
		"/nexusmart.promotion.v1.PromotionService/ResolveGifts":              {"order-service"},
		"/nexusmart.order.v1.OrderService/MarkPaymentResult":                 {"payment-service"},
		"/nexusmart.order.v1.OrderService/HasBuyerOrders":                    {"promotion-service"},
		"/nexusmart.shipping.v1.ShippingService/GetShipment":                 {"order-service"},
		"/nexusmart.shipping.v1.ShippingService/CancelShipment":              {"order-service"},
		"/nexusmart.shipping.v1.ShippingService/CreateReturnShipment":        {"order-service"},
		"/nexusmart.shipping.v1.ShippingService/GetShopShippingSettings":     {"order-service"},
		"/nexusmart.shipping.v1.ShippingService/CreateShipment":              {"order-service"},
		"/nexusmart.shipping.v1.ShippingService/UpdateShipment":              {"order-service"},
	}

	userOnlyInternalRPCs := []string{
		// UserService
		"/nexusmart.user.v1.UserService/WriteAuditLog",
		"/nexusmart.user.v1.UserService/Logout",
		"/nexusmart.user.v1.UserService/ChangePassword",
		"/nexusmart.user.v1.UserService/UpdateProfile",
		"/nexusmart.user.v1.UserService/ValidateUser",
		"/nexusmart.user.v1.UserService/AdminListUsers",
		"/nexusmart.user.v1.UserService/AdminUpdateUserStatus",
		"/nexusmart.user.v1.UserService/AdminUpdateUserRole",
		"/nexusmart.user.v1.UserService/RegisterShop",
		"/nexusmart.user.v1.UserService/UpdateShopPickupAddress",
		"/nexusmart.user.v1.UserService/AdminListShops",
		"/nexusmart.user.v1.UserService/AdminReviewShop",
		"/nexusmart.user.v1.UserService/CreateAddress",
		"/nexusmart.user.v1.UserService/ListAddresses",
		"/nexusmart.user.v1.UserService/UpdateAddress",
		"/nexusmart.user.v1.UserService/DeleteAddress",
		"/nexusmart.user.v1.UserService/ListAuditLogs",
		"/nexusmart.user.v1.UserService/AddShopBankAccount",
		"/nexusmart.user.v1.UserService/VerifyShopBankAccountOTP",
		"/nexusmart.user.v1.UserService/GetShopBankAccount",
		"/nexusmart.user.v1.UserService/AdminReviewShopBankAccount",
		"/nexusmart.user.v1.UserService/GetPlatformUserStats",
		"/nexusmart.user.v1.UserService/RequestPhoneOTP",
		"/nexusmart.user.v1.UserService/VerifyPhoneOTP",
		"/nexusmart.user.v1.UserService/AdminCreateStaffUser",
		"/nexusmart.user.v1.UserService/AdminListUserActivities",
		"/nexusmart.user.v1.UserService/AdminRequestShopSuspension",
		"/nexusmart.user.v1.UserService/AdminListShopApprovals",
		"/nexusmart.user.v1.UserService/AdminDecideShopSuspension",
		"/nexusmart.user.v1.UserService/AdminUnsuspendShop",
		"/nexusmart.user.v1.UserService/GetSiteDraft",
		"/nexusmart.user.v1.UserService/SaveSiteDraft",
		"/nexusmart.user.v1.UserService/PublishSite",
		"/nexusmart.user.v1.UserService/RollbackSite",
		"/nexusmart.user.v1.UserService/ListSiteVersions",
		"/nexusmart.user.v1.UserService/ListSites",
		"/nexusmart.user.v1.UserService/SuspendSite",
		"/nexusmart.user.v1.UserService/ApplySiteTemplate",
		"/nexusmart.user.v1.UserService/AddCustomDomain",
		"/nexusmart.user.v1.UserService/CheckCustomDomain",
		"/nexusmart.user.v1.UserService/RemoveCustomDomain",
		"/nexusmart.user.v1.UserService/ListSiteDomains",
		"/nexusmart.user.v1.UserService/ListSitePublishReviews",
		"/nexusmart.user.v1.UserService/GetSitePublishReview",
		"/nexusmart.user.v1.UserService/DecideSitePublishReview",
		"/nexusmart.user.v1.UserService/CancelSitePublishReview",
		"/nexusmart.user.v1.UserService/ListSitePublishRules",
		"/nexusmart.user.v1.UserService/UpdateSitePublishRules",
		"/nexusmart.user.v1.UserService/ListSitePages",
		"/nexusmart.user.v1.UserService/GetSitePage",
		"/nexusmart.user.v1.UserService/CreateSitePage",
		"/nexusmart.user.v1.UserService/UpdateSitePageDraft",
		"/nexusmart.user.v1.UserService/PublishSitePage",
		"/nexusmart.user.v1.UserService/UnpublishSitePage",
		"/nexusmart.user.v1.UserService/DeleteSitePage",
		"/nexusmart.user.v1.UserService/ListSessions",
		"/nexusmart.user.v1.UserService/RevokeSession",
		"/nexusmart.user.v1.UserService/RequestEmailOTP",
		"/nexusmart.user.v1.UserService/VerifyEmailOTP",
		"/nexusmart.user.v1.UserService/ListShopViolations",
		"/nexusmart.user.v1.UserService/FollowShop",
		"/nexusmart.user.v1.UserService/UnfollowShop",
		"/nexusmart.user.v1.UserService/UpdateShopVacation",
		"/nexusmart.user.v1.UserService/CreateLoginHandoff",
		// ProductService
		"/nexusmart.product.v1.ProductService/CreateCategory",
		"/nexusmart.product.v1.ProductService/UpdateCategory",
		"/nexusmart.product.v1.ProductService/DeleteCategory",
		"/nexusmart.product.v1.ProductService/SetCategoryFeeSchedule",
		"/nexusmart.product.v1.ProductService/ListCategoryFeeSchedules",
		"/nexusmart.product.v1.ProductService/CreateProduct",
		"/nexusmart.product.v1.ProductService/UpdateProduct",
		"/nexusmart.product.v1.ProductService/DeleteProduct",
		"/nexusmart.product.v1.ProductService/AdminReviewProduct",
		"/nexusmart.product.v1.ProductService/UpdateStock",
		"/nexusmart.product.v1.ProductService/CreateReview",
		"/nexusmart.product.v1.ProductService/ListOrderReviews",
		"/nexusmart.product.v1.ProductService/CreateBannedKeyword",
		"/nexusmart.product.v1.ProductService/UpdateBannedKeyword",
		"/nexusmart.product.v1.ProductService/DeleteBannedKeyword",
		"/nexusmart.product.v1.ProductService/PreviewBannedKeyword",
		"/nexusmart.product.v1.ProductService/RescanProductsForBannedContent",
		"/nexusmart.product.v1.ProductService/ListStockHistory",
		"/nexusmart.product.v1.ProductService/CreateProductImportJob",
		"/nexusmart.product.v1.ProductService/GetProductImportJob",
		"/nexusmart.product.v1.ProductService/ListProductImportRows",
		"/nexusmart.product.v1.ProductService/ConfirmProductImportJob",
		"/nexusmart.product.v1.ProductService/CreateCollection",
		"/nexusmart.product.v1.ProductService/UpdateCollection",
		"/nexusmart.product.v1.ProductService/DeleteCollection",
		"/nexusmart.product.v1.ProductService/SetCollectionProducts",
		"/nexusmart.product.v1.ProductService/GetPlatformProductStats",
		// CartService
		"/nexusmart.cart.v1.CartService/GetCart",
		"/nexusmart.cart.v1.CartService/AddItem",
		"/nexusmart.cart.v1.CartService/UpdateItemQty",
		"/nexusmart.cart.v1.CartService/RemoveItem",
		"/nexusmart.cart.v1.CartService/ClearItems",
		"/nexusmart.cart.v1.CartService/SetItemsSelected",
		// PromotionService
		"/nexusmart.promotion.v1.PromotionService/CreditCoins",
		"/nexusmart.promotion.v1.PromotionService/CreateVoucher",
		"/nexusmart.promotion.v1.PromotionService/UpdateVoucher",
		"/nexusmart.promotion.v1.PromotionService/SetVoucherStatus",
		"/nexusmart.promotion.v1.PromotionService/DeleteVoucher",
		"/nexusmart.promotion.v1.PromotionService/SaveVoucher",
		"/nexusmart.promotion.v1.PromotionService/CreateFlashSale",
		"/nexusmart.promotion.v1.PromotionService/RegisterFlashSaleItem",
		"/nexusmart.promotion.v1.PromotionService/ApproveFlashSaleItem",
		"/nexusmart.promotion.v1.PromotionService/EndFlashSaleWindow",
		"/nexusmart.promotion.v1.PromotionService/ListFlashSaleItems",
		"/nexusmart.promotion.v1.PromotionService/ListAllFlashSales",
		"/nexusmart.promotion.v1.PromotionService/CreateShopDiscountProgram",
		"/nexusmart.promotion.v1.PromotionService/UpdateShopDiscountProgram",
		"/nexusmart.promotion.v1.PromotionService/EndShopDiscountProgram",
		"/nexusmart.promotion.v1.PromotionService/ListShopDiscountPrograms",
		"/nexusmart.promotion.v1.PromotionService/CreateGiftProgram",
		"/nexusmart.promotion.v1.PromotionService/UpdateGiftProgram",
		"/nexusmart.promotion.v1.PromotionService/EndGiftProgram",
		"/nexusmart.promotion.v1.PromotionService/ListGiftPrograms",
		"/nexusmart.promotion.v1.PromotionService/GetCoinBalance",
		"/nexusmart.promotion.v1.PromotionService/PreviewDiscounts",
		"/nexusmart.promotion.v1.PromotionService/GetFlashSaleCampaignReport",
		"/nexusmart.promotion.v1.PromotionService/JoinFlashSaleQueue",
		"/nexusmart.promotion.v1.PromotionService/GetFlashSaleQueueStatus",
		"/nexusmart.promotion.v1.PromotionService/GetCheckoutQueueStatus",
		// OrderService
		"/nexusmart.order.v1.OrderService/CreateCheckout",
		"/nexusmart.order.v1.OrderService/GetOrder",
		"/nexusmart.order.v1.OrderService/GetOrderInvoices",
		"/nexusmart.order.v1.OrderService/ListOrders",
		"/nexusmart.order.v1.OrderService/CancelOrder",
		"/nexusmart.order.v1.OrderService/SellerConfirmOrder",
		"/nexusmart.order.v1.OrderService/SellerShipOrder",
		"/nexusmart.order.v1.OrderService/BuyerConfirmReceived",
		"/nexusmart.order.v1.OrderService/RequestReturn",
		"/nexusmart.order.v1.OrderService/GetOrderTimeline",
		"/nexusmart.order.v1.OrderService/RetryPayment",
		"/nexusmart.order.v1.OrderService/GetReturnRequest",
		"/nexusmart.order.v1.OrderService/ListReturnRequests",
		"/nexusmart.order.v1.OrderService/RespondReturn",
		"/nexusmart.order.v1.OrderService/EscalateReturn",
		"/nexusmart.order.v1.OrderService/AddReturnEvidence",
		"/nexusmart.order.v1.OrderService/ConfirmReturnReceived",
		"/nexusmart.order.v1.OrderService/DisputeReturnGoods",
		"/nexusmart.order.v1.OrderService/AdminResolveReturn",
		"/nexusmart.order.v1.OrderService/GetSellerReport",
		"/nexusmart.order.v1.OrderService/GetPlatformReport",
		"/nexusmart.order.v1.OrderService/ListOrdersNeedingReview",
		"/nexusmart.order.v1.OrderService/ResolveOrderReview",
		"/nexusmart.order.v1.OrderService/UpdateOrderAddress",
		"/nexusmart.order.v1.OrderService/BatchShipOrders",
		"/nexusmart.order.v1.OrderService/GetPickingList",
		"/nexusmart.order.v1.OrderService/ListShopCustomers",
		"/nexusmart.order.v1.OrderService/GetShopCustomer",
		"/nexusmart.order.v1.OrderService/UpdateShopCustomerCRM",
		"/nexusmart.order.v1.OrderService/GetFlashSaleOrderStats",
		"/nexusmart.order.v1.OrderService/SetVatRate",
		// ShippingService
		"/nexusmart.shipping.v1.ShippingService/RequestRedelivery",
		"/nexusmart.shipping.v1.ShippingService/UpdateShopShippingSettings",
		"/nexusmart.shipping.v1.ShippingService/AdminListCarriers",
		"/nexusmart.shipping.v1.ShippingService/AdminUpdateCarrier",
		"/nexusmart.shipping.v1.ShippingService/AdminTestCarrier",
		"/nexusmart.shipping.v1.ShippingService/GetShipmentOptions",
		"/nexusmart.shipping.v1.ShippingService/RequestShipmentReturn",
		"/nexusmart.shipping.v1.ShippingService/AdminGetCarrierSettlement",
		// NotificationService
		"/nexusmart.notification.v1.NotificationService/ListNotifications",
		"/nexusmart.notification.v1.NotificationService/MarkRead",
		"/nexusmart.notification.v1.NotificationService/GetPreferences",
		"/nexusmart.notification.v1.NotificationService/UpdatePreferences",
		"/nexusmart.notification.v1.NotificationService/GetPushConfig",
		"/nexusmart.notification.v1.NotificationService/RegisterPushSubscription",
		"/nexusmart.notification.v1.NotificationService/UnregisterPushSubscription",
		// SearchService
		"/nexusmart.search.v1.SearchService/HybridSearch",
		"/nexusmart.search.v1.SearchService/ReindexAll",
		"/nexusmart.search.v1.SearchService/GetReindexStatus",
		"/nexusmart.search.v1.SearchService/ListSearchHistory",
		"/nexusmart.search.v1.SearchService/DeleteSearchHistory",
		// ChatService
		"/nexusmart.chat.v1.ChatService/CreateOrGetConversation",
		"/nexusmart.chat.v1.ChatService/GetConversation",
		"/nexusmart.chat.v1.ChatService/ListConversations",
		"/nexusmart.chat.v1.ChatService/ListMessages",
		"/nexusmart.chat.v1.ChatService/SendMessage",
		"/nexusmart.chat.v1.ChatService/MarkRead",
		"/nexusmart.chat.v1.ChatService/CreateWSTicket",
		"/nexusmart.chat.v1.ChatService/GetAutoReplyConfig",
		"/nexusmart.chat.v1.ChatService/UpsertAutoReplyConfig",
		"/nexusmart.chat.v1.ChatService/BlockBuyer",
		"/nexusmart.chat.v1.ChatService/UnblockBuyer",
		"/nexusmart.chat.v1.ChatService/ListBlockedBuyers",
		"/nexusmart.chat.v1.ChatService/AdminListCaseMessages",
		"/nexusmart.chat.v1.ChatService/SupportListMessages",
		"/nexusmart.chat.v1.ChatService/SupportSendMessage",
		// AssistantService
		"/nexusmart.assistant.v1.AssistantService/Handoff",
		"/nexusmart.assistant.v1.AssistantService/SellerReport",
		"/nexusmart.assistant.v1.AssistantService/DescribeProduct",
		"/nexusmart.assistant.v1.AssistantService/SuggestSeo",
		"/nexusmart.assistant.v1.AssistantService/SuggestSiteTemplates",
		"/nexusmart.assistant.v1.AssistantService/SuggestReply",
		"/nexusmart.assistant.v1.AssistantService/RefreshReviewSummary",
		"/nexusmart.assistant.v1.AssistantService/SubmitFeedback",
		"/nexusmart.assistant.v1.AssistantService/ListHandoffTickets",
		"/nexusmart.assistant.v1.AssistantService/UpdateHandoffTicket",
		"/nexusmart.assistant.v1.AssistantService/GetShopSettings",
		"/nexusmart.assistant.v1.AssistantService/UpdateShopSettings",
		"/nexusmart.assistant.v1.AssistantService/RecordReplySuggestionFeedback",
		"/nexusmart.assistant.v1.AssistantService/GetReplySuggestionStats",
		"/nexusmart.assistant.v1.AssistantService/GetSupportTicket",
		"/nexusmart.assistant.v1.AssistantService/AdminListPolicyDocs",
		"/nexusmart.assistant.v1.AssistantService/AdminUpsertPolicyDoc",
		"/nexusmart.assistant.v1.AssistantService/AdminDeletePolicyDoc",
		"/nexusmart.assistant.v1.AssistantService/AdminGetQualityStats",
		"/nexusmart.assistant.v1.AssistantService/GetAssistantProfile",
		"/nexusmart.assistant.v1.AssistantService/UpdateAssistantProfile",
		"/nexusmart.assistant.v1.AssistantService/ListAssistantConversations",
		"/nexusmart.assistant.v1.AssistantService/GetAssistantConversation",
		"/nexusmart.assistant.v1.AssistantService/UpdateShopHandoffTicket",
		"/nexusmart.assistant.v1.AssistantService/AdminListShopAssistantUsage",
		"/nexusmart.assistant.v1.AssistantService/AdminUpdateShopAssistantControls",
	}
	expectedPublicRPCs := []string{
		"/nexusmart.user.v1.UserService/Register",
		"/nexusmart.user.v1.UserService/VerifyOTP",
		"/nexusmart.user.v1.UserService/ResendOTP",
		"/nexusmart.user.v1.UserService/ForgotPassword",
		"/nexusmart.user.v1.UserService/ResetPassword",
		"/nexusmart.user.v1.UserService/Login",
		"/nexusmart.user.v1.UserService/LoginWithGoogle",
		"/nexusmart.user.v1.UserService/LoginWithFacebook",
		"/nexusmart.user.v1.UserService/RedeemLoginHandoff",
		"/nexusmart.user.v1.UserService/RefreshToken",
		"/nexusmart.user.v1.UserService/GetShop",
		"/nexusmart.user.v1.UserService/GetShopFollowState",
		"/nexusmart.user.v1.UserService/ListPublicShops",
		"/nexusmart.user.v1.UserService/GetSiteByHost",
		"/nexusmart.user.v1.UserService/GetSiteByShop",
		"/nexusmart.user.v1.UserService/ListPublishedSites",
		"/nexusmart.user.v1.UserService/ListSiteTemplates",
		"/nexusmart.user.v1.UserService/GetSiteTemplate",
		"/nexusmart.user.v1.UserService/GetPublicSitePageByHost",
		"/nexusmart.user.v1.UserService/ListPublicSitePagesByHost",
		"/nexusmart.order.v1.OrderService/LookupOrder",
		"/nexusmart.order.v1.OrderService/GetVatConfig",
		"/nexusmart.shipping.v1.ShippingService/ListProvinces",
		"/nexusmart.shipping.v1.ShippingService/ListWards",
		"/nexusmart.shipping.v1.ShippingService/MapLegacyAddress",
		"/nexusmart.shipping.v1.ShippingService/CalculateFee",
		"/nexusmart.promotion.v1.PromotionService/ListAvailableVouchers",
		"/nexusmart.promotion.v1.PromotionService/ListActiveFlashSales",
		"/nexusmart.promotion.v1.PromotionService/ListActiveShopDiscounts",
		"/nexusmart.promotion.v1.PromotionService/ListActiveGiftPrograms",
		"/nexusmart.product.v1.ProductService/ListCategories",
		"/nexusmart.product.v1.ProductService/GetProduct",
		"/nexusmart.product.v1.ProductService/ListProducts",
		"/nexusmart.product.v1.ProductService/GetSKUsBatch",
		"/nexusmart.product.v1.ProductService/ListProductReviews",
		"/nexusmart.product.v1.ProductService/GetShopRatingSummary",
		"/nexusmart.product.v1.ProductService/GetCollection",
		"/nexusmart.product.v1.ProductService/ListCollections",
		"/nexusmart.search.v1.SearchService/SearchProducts",
		"/nexusmart.search.v1.SearchService/Suggest",
		"/nexusmart.search.v1.SearchService/SimilarProducts",
		"/nexusmart.chat.v1.ChatService/ExchangeWSTicket",
		"/nexusmart.chat.v1.ChatService/GetShopResponseStats",
		"/nexusmart.assistant.v1.AssistantService/GetReviewSummary",
		"/nexusmart.assistant.v1.AssistantService/GetPublicAssistantProfile",
		"/nexusmart.assistant.v1.AssistantService/DescribeSearchImage",
	}

	if got, want := len(expectedServiceAllowlist)+len(userOnlyInternalRPCs), len(internalRPCs); got != want {
		t.Fatalf("contract test internal RPC count=%d does not match internalRPCs map size=%d", got, want)
	}
	if got, want := len(expectedPublicRPCs), len(publicRPCs); got != want {
		t.Fatalf("contract test public RPC count=%d does not match publicRPCs map size=%d", got, want)
	}

	// Pre-sign one token per service identity.
	allServiceTokens := make(map[string]string, len(ts.svcSigners))
	for name := range ts.svcSigners {
		allServiceTokens[name] = ts.signService(t, name)
	}

	// Every service-allowlisted RPC: anonymous -> Unauthenticated; allowlisted services -> OK; all other services -> PermissionDenied.
	for method, wantAllowed := range expectedServiceAllowlist {
		if _, err := callInterceptor(t, ts.userVerifier, ts.svcVerifier, method); status.Code(err) != codes.Unauthenticated {
			t.Fatalf("anonymous %s: want Unauthenticated, got %v", method, err)
		}
		if _, err := callInterceptor(t, ts.userVerifier, ts.svcVerifier, method, spoof...); status.Code(err) != codes.Unauthenticated {
			t.Fatalf("spoofed anonymous %s: want Unauthenticated, got %v", method, err)
		}
		allowedSet := make(map[string]bool, len(wantAllowed))
		for _, s := range wantAllowed {
			allowedSet[s] = true
		}
		for svcName, tok := range allServiceTokens {
			claims, err := callInterceptor(t, ts.userVerifier, ts.svcVerifier, method, MDAuthorization, "Bearer "+tok)
			if allowedSet[svcName] {
				if err != nil || claims == nil || claims.Service != svcName || claims.Role != ServiceRole {
					t.Fatalf("allowed service %s on %s: claims=%+v err=%v", svcName, method, claims, err)
				}
			} else {
				if status.Code(err) != codes.PermissionDenied {
					t.Fatalf("disallowed service %s on %s: want PermissionDenied, got %v", svcName, method, err)
				}
			}
		}
	}

	// Every user-only internal RPC: anonymous -> Unauthenticated; ALL service tokens -> PermissionDenied.
	orderTok := allServiceTokens["order-service"]
	for _, m := range userOnlyInternalRPCs {
		if _, err := callInterceptor(t, ts.userVerifier, ts.svcVerifier, m); status.Code(err) != codes.Unauthenticated {
			t.Fatalf("anonymous %s: want Unauthenticated, got %v", m, err)
		}
		if _, err := callInterceptor(t, ts.userVerifier, ts.svcVerifier, m, spoof...); status.Code(err) != codes.Unauthenticated {
			t.Fatalf("spoofed anonymous %s: want Unauthenticated, got %v", m, err)
		}
		if _, err := callInterceptor(t, ts.userVerifier, ts.svcVerifier, m, MDAuthorization, "Bearer "+orderTok); status.Code(err) != codes.PermissionDenied {
			t.Fatalf("service token on user-only %s: want PermissionDenied, got %v", m, err)
		}
	}

	// Valid end-user JWTs pass through with verified claims (handlers enforce RBAC/ownership).
	for _, tc := range []struct {
		method string
		tok    string
		wantID string
	}{
		{"/nexusmart.order.v1.OrderService/GetOrder", buyerTok, "buyer-1"},
		{"/nexusmart.order.v1.OrderService/RetryPayment", buyerTok, "buyer-1"},
		{"/nexusmart.order.v1.OrderService/GetReturnRequest", buyerTok, "buyer-1"},
		{"/nexusmart.order.v1.OrderService/RespondReturn", sellerTok, "seller-1"},
		{"/nexusmart.order.v1.OrderService/AdminResolveReturn", adminTok, "admin-1"},
		{"/nexusmart.shipping.v1.ShippingService/GetShipment", buyerTok, "buyer-1"},
		{"/nexusmart.shipping.v1.ShippingService/CalculateFee", buyerTok, "buyer-1"},
		{"/nexusmart.shipping.v1.ShippingService/CreateShipment", sellerTok, "seller-1"},
		{"/nexusmart.shipping.v1.ShippingService/RequestRedelivery", buyerTok, "buyer-1"},
		{"/nexusmart.shipping.v1.ShippingService/UpdateShopShippingSettings", sellerTok, "seller-1"},
		{"/nexusmart.shipping.v1.ShippingService/AdminListCarriers", adminTok, "admin-1"},
		{"/nexusmart.shipping.v1.ShippingService/CancelShipment", sellerTok, "seller-1"},
		{"/nexusmart.notification.v1.NotificationService/ListNotifications", buyerTok, "buyer-1"},
		{"/nexusmart.promotion.v1.PromotionService/GetCoinBalance", buyerTok, "buyer-1"},
		{"/nexusmart.promotion.v1.PromotionService/CreditCoins", adminTok, "admin-1"},
		{"/nexusmart.product.v1.ProductService/CreateProduct", sellerTok, "seller-1"},
		{"/nexusmart.user.v1.UserService/Logout", buyerTok, "buyer-1"},
		{"/nexusmart.user.v1.UserService/ListSessions", buyerTok, "buyer-1"},
		{"/nexusmart.user.v1.UserService/RevokeSession", buyerTok, "buyer-1"},
		{"/nexusmart.user.v1.UserService/RequestEmailOTP", buyerTok, "buyer-1"},
		{"/nexusmart.user.v1.UserService/VerifyEmailOTP", buyerTok, "buyer-1"},
		{"/nexusmart.user.v1.UserService/ListAddresses", buyerTok, "buyer-1"},
		{"/nexusmart.user.v1.UserService/ValidateUser", buyerTok, "buyer-1"},
		{"/nexusmart.user.v1.UserService/WriteAuditLog", adminTok, "admin-1"},
		{"/nexusmart.user.v1.UserService/AddShopBankAccount", sellerTok, "seller-1"},
		{"/nexusmart.user.v1.UserService/GetPlatformUserStats", adminTok, "admin-1"},
		{"/nexusmart.search.v1.SearchService/HybridSearch", buyerTok, "buyer-1"},
		{"/nexusmart.search.v1.SearchService/ReindexAll", adminTok, "admin-1"},
		{"/nexusmart.search.v1.SearchService/GetReindexStatus", adminTok, "admin-1"},
		{"/nexusmart.cart.v1.CartService/GetCart", buyerTok, "buyer-1"},
		{"/nexusmart.chat.v1.ChatService/SendMessage", buyerTok, "buyer-1"},
		{"/nexusmart.assistant.v1.AssistantService/Handoff", buyerTok, "buyer-1"},
		{"/nexusmart.assistant.v1.AssistantService/ListHandoffTickets", adminTok, "admin-1"},
		{"/nexusmart.assistant.v1.AssistantService/UpdateHandoffTicket", adminTok, "admin-1"},
	} {
		claims, err := callInterceptor(t, ts.userVerifier, ts.svcVerifier, tc.method, MDAuthorization, "Bearer "+tc.tok)
		if err != nil || claims == nil || claims.UserID() != tc.wantID {
			t.Fatalf("user JWT on %s: want sub=%s, got claims=%+v err=%v", tc.method, tc.wantID, claims, err)
		}
	}

	// Explicitly public RPCs allow anonymous callers (ignoring spoofed headers) and reject service tokens.
	for _, m := range expectedPublicRPCs {
		if !publicRPCs[m] {
			t.Fatalf("expectedPublicRPCs entry %s missing from auth.publicRPCs", m)
		}
		claims, err := callInterceptor(t, ts.userVerifier, ts.svcVerifier, m, spoof...)
		if err != nil || claims != nil {
			t.Fatalf("public RPC %s with spoofed anonymous headers: want nil claims & nil err, got claims=%+v err=%v", m, claims, err)
		}
		if _, err := callInterceptor(t, ts.userVerifier, ts.svcVerifier, m, MDAuthorization, "Bearer "+orderTok); status.Code(err) != codes.PermissionDenied {
			t.Fatalf("service token on public RPC %s: want PermissionDenied, got %v", m, err)
		}
	}
}

// TestGRPCInterceptorServiceTokenPolicyD3 verifies D3: ReservePromotion accepts ONLY order-service
// tokens without forwarding a raw token downstream, rejects other services, and every user-only
// internalRPCs entry rejects service tokens with PermissionDenied without invoking the handler.
func TestGRPCInterceptorServiceTokenPolicyD3(t *testing.T) {
	ts := newEd25519TestSuite(t)
	orderTok := ts.signService(t, "order-service")
	paymentTok := ts.signService(t, "payment-service")

	const reserveMethod = "/nexusmart.promotion.v1.PromotionService/ReservePromotion"
	if !isServiceAllowed(internalRPCs[reserveMethod], "order-service") {
		t.Fatalf("expected order-service allowed on %q (D3)", reserveMethod)
	}
	if isServiceAllowed(internalRPCs[reserveMethod], "payment-service") {
		t.Fatalf("expected payment-service disallowed on %q (D3)", reserveMethod)
	}

	inCtx := metadata.NewIncomingContext(context.Background(), metadata.Pairs(MDAuthorization, "Bearer "+orderTok))
	var gotClaims *Claims
	var gotRaw string
	_, err := GRPCUnaryServerInterceptor(ts.userVerifier, ts.svcVerifier)(inCtx, nil, &grpc.UnaryServerInfo{FullMethod: reserveMethod},
		func(ctx context.Context, _ any) (any, error) {
			gotClaims, _ = ClaimsFromContext(ctx)
			gotRaw = RawTokenFromContext(ctx)
			return "ok", nil
		})
	if err != nil {
		t.Fatalf("ReservePromotion with order-service token: got err=%v, want nil", err)
	}
	if gotClaims == nil || gotClaims.Service != "order-service" || gotClaims.Role != ServiceRole {
		t.Fatalf("ReservePromotion claims: got %+v, want Service=order-service Role=%s", gotClaims, ServiceRole)
	}
	if gotRaw != "" {
		t.Fatalf("service token must never populate RawTokenFromContext, got non-empty token")
	}

	payCtx := metadata.NewIncomingContext(context.Background(), metadata.Pairs(MDAuthorization, "Bearer "+paymentTok))
	if _, err := GRPCUnaryServerInterceptor(ts.userVerifier, ts.svcVerifier)(payCtx, nil, &grpc.UnaryServerInfo{FullMethod: reserveMethod},
		func(context.Context, any) (any, error) {
			t.Fatal("handler must not be invoked for disallowed service caller")
			return "ok", nil
		}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("ReservePromotion with payment-service token: want PermissionDenied, got %v", err)
	}

	// Every internalRPCs entry with empty allowlist must reject service tokens with PermissionDenied
	// and never invoke the underlying handler.
	userOnlyCount := 0
	for method, allowed := range internalRPCs {
		if len(allowed) > 0 {
			continue
		}
		userOnlyCount++
		handlerCalled := false
		_, err := GRPCUnaryServerInterceptor(ts.userVerifier, ts.svcVerifier)(inCtx, nil, &grpc.UnaryServerInfo{FullMethod: method},
			func(_ context.Context, _ any) (any, error) {
				handlerCalled = true
				return "ok", nil
			})
		if status.Code(err) != codes.PermissionDenied {
			t.Fatalf("service token on user-only RPC %s: got %v, want PermissionDenied", method, err)
		}
		if handlerCalled {
			t.Fatalf("handler must not be invoked when service token is rejected on %s", method)
		}
	}
	if userOnlyCount == 0 {
		t.Fatalf("expected user-only entries in internalRPCs")
	}
}

// TestAllGoServiceRPCsAreClassified inspects every generated gRPC ServiceDesc under
// gen/go/nexusmart/ (excluding Rust-only PaymentService) and enforces that every Go RPC
// is explicitly classified in either internalRPCs or publicRPCs, with no overlap and no
// stale entries. Any newly added Go RPC forgotten from both fails this test.
func TestAllGoServiceRPCsAreClassified(t *testing.T) {
	_, thisFile, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatalf("runtime.Caller failed")
	}
	genNexusmartDir := filepath.Clean(filepath.Join(filepath.Dir(thisFile), "..", "..", "..", "gen", "go", "nexusmart"))

	// Rust services enforce service-token allowlists in their own codebase
	// (PaymentService -> services/payment/src/auth.rs SERVICE_METHODS).
	nonGoServices := map[string]bool{
		"nexusmart.payment.v1.PaymentService": true,
	}

	discoveredRPCs, discoveredServices := discoverGeneratedGoRPCs(t, genNexusmartDir, nonGoServices)
	if len(discoveredServices) < 7 {
		t.Fatalf("expected at least 7 Go gRPC services under %s, found %d (%v)", genNexusmartDir, len(discoveredServices), discoveredServices)
	}
	if len(discoveredRPCs) < 100 {
		t.Fatalf("expected >100 Go RPCs under %s, found %d", genNexusmartDir, len(discoveredRPCs))
	}

	// 1. Every generated Go RPC must be classified in exactly one of internalRPCs or publicRPCs.
	var unclassified, overlapped []string
	for method := range discoveredRPCs {
		_, inInternal := internalRPCs[method]
		inPublic := publicRPCs[method]
		switch {
		case !inInternal && !inPublic:
			unclassified = append(unclassified, method)
		case inInternal && inPublic:
			overlapped = append(overlapped, method)
		}
	}
	sort.Strings(unclassified)
	sort.Strings(overlapped)
	if len(unclassified) > 0 {
		t.Errorf("unclassified Go RPCs (add each to internalRPCs or publicRPCs in pkg/common/auth/auth.go and update docs/contracts.md §4.10): %v", unclassified)
	}
	if len(overlapped) > 0 {
		t.Errorf("RPCs classified as BOTH internal and public: %v", overlapped)
	}

	// 2. No stale/typo RPC names in internalRPCs or publicRPCs.
	var staleInternal, stalePublic []string
	for method := range internalRPCs {
		if !discoveredRPCs[method] {
			staleInternal = append(staleInternal, method)
		}
	}
	for method := range publicRPCs {
		if !discoveredRPCs[method] {
			stalePublic = append(stalePublic, method)
		}
	}
	sort.Strings(staleInternal)
	sort.Strings(stalePublic)
	if len(staleInternal) > 0 {
		t.Errorf("stale RPCs in internalRPCs not found in gen/go ServiceDesc: %v", staleInternal)
	}
	if len(stalePublic) > 0 {
		t.Errorf("stale RPCs in publicRPCs not found in gen/go ServiceDesc: %v", stalePublic)
	}
}

func discoverGeneratedGoRPCs(t *testing.T, rootDir string, skipServices map[string]bool) (map[string]bool, []string) {
	t.Helper()

	rpcs := make(map[string]bool)
	servicesSet := make(map[string]bool)
	fset := token.NewFileSet()

	err := filepath.WalkDir(rootDir, func(path string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if d.IsDir() || !strings.HasSuffix(d.Name(), "_grpc.pb.go") {
			return nil
		}
		file, parseErr := parser.ParseFile(fset, path, nil, 0)
		if parseErr != nil {
			return parseErr
		}
		for _, decl := range file.Decls {
			genDecl, ok := decl.(*ast.GenDecl)
			if !ok || genDecl.Tok != token.VAR {
				continue
			}
			for _, spec := range genDecl.Specs {
				vs, ok := spec.(*ast.ValueSpec)
				if !ok || len(vs.Names) != 1 || len(vs.Values) != 1 || !strings.HasSuffix(vs.Names[0].Name, "_ServiceDesc") {
					continue
				}
				comp, ok := vs.Values[0].(*ast.CompositeLit)
				if !ok {
					continue
				}
				svcName, methods := parseServiceDescLit(t, path, comp)
				if svcName == "" {
					t.Fatalf("%s: %s missing ServiceName", path, vs.Names[0].Name)
				}
				if skipServices[svcName] {
					continue
				}
				servicesSet[svcName] = true
				for _, m := range methods {
					rpcs["/"+svcName+"/"+m] = true
				}
			}
		}
		return nil
	})
	if err != nil {
		t.Fatalf("walk %s: %v", rootDir, err)
	}

	services := make([]string, 0, len(servicesSet))
	for s := range servicesSet {
		services = append(services, s)
	}
	sort.Strings(services)
	return rpcs, services
}

func parseServiceDescLit(t *testing.T, filePath string, comp *ast.CompositeLit) (string, []string) {
	t.Helper()

	var serviceName string
	var methods []string
	for _, elt := range comp.Elts {
		kv, ok := elt.(*ast.KeyValueExpr)
		if !ok {
			continue
		}
		key, ok := kv.Key.(*ast.Ident)
		if !ok {
			continue
		}
		switch key.Name {
		case "ServiceName":
			serviceName = unquoteASTString(t, filePath, kv.Value)
		case "Methods":
			methods = append(methods, parseDescSliceNames(t, filePath, kv.Value, "MethodName")...)
		case "Streams":
			methods = append(methods, parseDescSliceNames(t, filePath, kv.Value, "StreamName")...)
		}
	}
	return serviceName, methods
}

func parseDescSliceNames(t *testing.T, filePath string, expr ast.Expr, fieldName string) []string {
	t.Helper()

	sliceLit, ok := expr.(*ast.CompositeLit)
	if !ok {
		return nil
	}
	var names []string
	for _, item := range sliceLit.Elts {
		entryLit, ok := item.(*ast.CompositeLit)
		if !ok {
			continue
		}
		for _, field := range entryLit.Elts {
			kv, ok := field.(*ast.KeyValueExpr)
			if !ok {
				continue
			}
			k, ok := kv.Key.(*ast.Ident)
			if ok && k.Name == fieldName {
				names = append(names, unquoteASTString(t, filePath, kv.Value))
			}
		}
	}
	return names
}

func unquoteASTString(t *testing.T, filePath string, expr ast.Expr) string {
	t.Helper()

	bl, ok := expr.(*ast.BasicLit)
	if !ok || bl.Kind != token.STRING {
		t.Fatalf("%s: expected string literal, got %T", filePath, expr)
	}
	s, err := strconv.Unquote(bl.Value)
	if err != nil {
		t.Fatalf("%s: unquote %s: %v", filePath, bl.Value, err)
	}
	return s
}

func TestGRPCInterceptorInternalRPCMatrix(t *testing.T) {
	ts := newEd25519TestSuite(t)
	userTok, _, _, _ := ts.userSigner.SignAccessToken("buyer-1", "buyer", "")
	cartTok := ts.signService(t, "cart-service")

	// Every internal RPC must reject anonymous callers with Unauthenticated, accept valid end-user JWTs,
	// accept ONLY its allowlisted service callers, and reject non-allowlisted services (e.g. cart-service).
	for method, allowedServices := range internalRPCs {
		if _, err := callInterceptor(t, ts.userVerifier, ts.svcVerifier, method); status.Code(err) != codes.Unauthenticated {
			t.Errorf("anonymous %s: want Unauthenticated, got %v", method, err)
		}
		claims, err := callInterceptor(t, ts.userVerifier, ts.svcVerifier, method, MDAuthorization, "Bearer "+userTok)
		if err != nil || claims == nil || claims.UserID() != "buyer-1" {
			t.Errorf("user JWT %s: want buyer-1 claims, got claims=%+v err=%v", method, claims, err)
		}
		for _, svcName := range allowedServices {
			tok := ts.signService(t, svcName)
			svcClaims, svcErr := callInterceptor(t, ts.userVerifier, ts.svcVerifier, method, MDAuthorization, "Bearer "+tok)
			if svcErr != nil || svcClaims == nil || svcClaims.Service != svcName {
				t.Errorf("allowed service %s on %s: want claims, got claims=%+v err=%v", svcName, method, svcClaims, svcErr)
			}
		}
		// cart-service is not in any internalRPCs allowlist -> always PermissionDenied.
		if _, svcErr := callInterceptor(t, ts.userVerifier, ts.svcVerifier, method, MDAuthorization, "Bearer "+cartTok); status.Code(svcErr) != codes.PermissionDenied {
			t.Errorf("disallowed cart-service on %s: want PermissionDenied, got %v", method, svcErr)
		}
	}

	// Public site & collection lookup RPCs must stay anonymous-accessible (no JWT required).
	for _, pubMethod := range []string{
		"/nexusmart.user.v1.UserService/GetSiteByHost",
		"/nexusmart.user.v1.UserService/GetSiteByShop",
		"/nexusmart.user.v1.UserService/ListPublishedSites",
		"/nexusmart.user.v1.UserService/ListSiteTemplates",
		"/nexusmart.user.v1.UserService/GetSiteTemplate",
		"/nexusmart.user.v1.UserService/GetPublicSitePageByHost",
		"/nexusmart.user.v1.UserService/ListPublicSitePagesByHost",
		"/nexusmart.product.v1.ProductService/GetCollection",
		"/nexusmart.product.v1.ProductService/ListCollections",
	} {
		claims, err := callInterceptor(t, ts.userVerifier, ts.svcVerifier, pubMethod)
		if err != nil || claims != nil {
			t.Errorf("public site RPC %s: want anonymous nil claims, got claims=%+v err=%v", pubMethod, claims, err)
		}
	}
}

func TestAssistantR2RPCClassification(t *testing.T) {
	ts := newEd25519TestSuite(t)
	orderTok := ts.signService(t, "order-service")
	assistantTok := ts.signService(t, "assistant-service")

	userOnly := []string{
		"/nexusmart.assistant.v1.AssistantService/GetAssistantProfile",
		"/nexusmart.assistant.v1.AssistantService/UpdateAssistantProfile",
		"/nexusmart.assistant.v1.AssistantService/ListAssistantConversations",
		"/nexusmart.assistant.v1.AssistantService/GetAssistantConversation",
		"/nexusmart.assistant.v1.AssistantService/UpdateShopHandoffTicket",
		"/nexusmart.assistant.v1.AssistantService/AdminListShopAssistantUsage",
		"/nexusmart.assistant.v1.AssistantService/AdminUpdateShopAssistantControls",
	}
	for _, m := range userOnly {
		if _, err := callInterceptor(t, ts.userVerifier, ts.svcVerifier, m); status.Code(err) != codes.Unauthenticated {
			t.Fatalf("anonymous %s: want Unauthenticated, got %v", m, err)
		}
		for _, svcTok := range []string{orderTok, assistantTok} {
			if _, err := callInterceptor(t, ts.userVerifier, ts.svcVerifier, m, MDAuthorization, "Bearer "+svcTok); status.Code(err) != codes.PermissionDenied {
				t.Fatalf("service token on %s: want PermissionDenied, got %v", m, err)
			}
		}
	}

	const pubProfile = "/nexusmart.assistant.v1.AssistantService/GetPublicAssistantProfile"
	claims, err := callInterceptor(t, ts.userVerifier, ts.svcVerifier, pubProfile)
	if err != nil || claims != nil {
		t.Fatalf("anonymous %s: want nil claims and nil err, got claims=%+v err=%v", pubProfile, claims, err)
	}
	if _, err := callInterceptor(t, ts.userVerifier, ts.svcVerifier, pubProfile, MDAuthorization, "Bearer "+orderTok); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("service token on %s: want PermissionDenied, got %v", pubProfile, err)
	}
}
