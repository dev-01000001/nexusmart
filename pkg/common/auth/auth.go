package auth

import (
	"context"
	"crypto/ed25519"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
)

const (
	// DefaultAccessTTL is the required 15-minute access token lifetime.
	DefaultAccessTTL = 15 * time.Minute

	// ServiceTokenTTL is the lifetime of internal service tokens (minted per call).
	ServiceTokenTTL = time.Minute
	// ServiceRole is the role carried by service tokens. It is only honoured on internalRPCs
	// entries whose caller list includes the token's verified service identity.
	ServiceRole = "admin"

	MDAuthorization = "authorization"
	MDRequestID     = "x-request-id"
)

// internalRPCs maps every non-public Go gRPC FullMethod to the list of internal service
// identities allowed to invoke it with a service token (built strictly from real call sites):
//   - non-empty slice: accepts a forwarded end-user JWT OR a service token whose verified
//     claims.Service (bound to kid == service == sub) appears in the slice; any other service
//     identity is rejected with PermissionDenied (handlers may restrict further, e.g. service-only).
//   - nil / empty slice: requires a forwarded end-user JWT; all service tokens are rejected
//     with PermissionDenied.
//
// Every other RPC (publicRPCs or unlisted) rejects all service tokens with PermissionDenied.
var internalRPCs = map[string][]string{
	// UserService (public: Register, VerifyOTP, ResendOTP, ForgotPassword, ResetPassword, Login, LoginWithGoogle, LoginWithFacebook, RedeemLoginHandoff, RefreshToken, GetShop, GetShopFollowState, ListPublicShops, GetSiteByHost, GetSiteByShop, ListPublishedSites, ListSiteTemplates, GetSiteTemplate, GetPublicSitePageByHost, ListPublicSitePagesByHost)
	"/nexusmart.user.v1.UserService/GetAddress":                  {"order-service", "shipping-service"},
	"/nexusmart.user.v1.UserService/GetProfile":                  {"notification-service"},
	"/nexusmart.user.v1.UserService/RecordCODRejection":          {"order-service"},
	"/nexusmart.user.v1.UserService/RecordShopViolation":         {"product-service", "order-service", "promotion-service"},
	"/nexusmart.user.v1.UserService/GetShopBankAccountForPayout": {"payment-service"},
	"/nexusmart.user.v1.UserService/GetShopInternal":             {"order-service", "shipping-service", "notification-service", "search-service"},
	"/nexusmart.user.v1.UserService/ListStaffByCapability":       {"notification-service"},
	"/nexusmart.user.v1.UserService/WriteAuditLog":               nil,
	"/nexusmart.user.v1.UserService/Logout":                      nil,
	"/nexusmart.user.v1.UserService/ChangePassword":              nil,
	"/nexusmart.user.v1.UserService/UpdateProfile":               nil,
	"/nexusmart.user.v1.UserService/ValidateUser":                nil,
	"/nexusmart.user.v1.UserService/AdminListUsers":              nil,
	"/nexusmart.user.v1.UserService/AdminUpdateUserStatus":       nil,
	"/nexusmart.user.v1.UserService/AdminUpdateUserRole":         nil,
	"/nexusmart.user.v1.UserService/RegisterShop":                nil,
	"/nexusmart.user.v1.UserService/UpdateShopPickupAddress":     nil,
	"/nexusmart.user.v1.UserService/AdminListShops":              nil,
	"/nexusmart.user.v1.UserService/AdminReviewShop":             nil,
	"/nexusmart.user.v1.UserService/CreateAddress":               nil,
	"/nexusmart.user.v1.UserService/ListAddresses":               nil,
	"/nexusmart.user.v1.UserService/UpdateAddress":               nil,
	"/nexusmart.user.v1.UserService/DeleteAddress":               nil,
	"/nexusmart.user.v1.UserService/ListAuditLogs":               nil,
	"/nexusmart.user.v1.UserService/AddShopBankAccount":          nil,
	"/nexusmart.user.v1.UserService/VerifyShopBankAccountOTP":    nil,
	"/nexusmart.user.v1.UserService/GetShopBankAccount":          nil,
	"/nexusmart.user.v1.UserService/AdminReviewShopBankAccount":  nil,
	"/nexusmart.user.v1.UserService/GetPlatformUserStats":        nil,
	"/nexusmart.user.v1.UserService/RequestPhoneOTP":             nil,
	"/nexusmart.user.v1.UserService/VerifyPhoneOTP":              nil,
	"/nexusmart.user.v1.UserService/AdminCreateStaffUser":        nil,
	"/nexusmart.user.v1.UserService/AdminListUserActivities":     nil,
	"/nexusmart.user.v1.UserService/AdminRequestShopSuspension":  nil,
	"/nexusmart.user.v1.UserService/AdminListShopApprovals":      nil,
	"/nexusmart.user.v1.UserService/AdminDecideShopSuspension":   nil,
	"/nexusmart.user.v1.UserService/AdminUnsuspendShop":          nil,
	"/nexusmart.user.v1.UserService/GetSiteDraft":                nil,
	"/nexusmart.user.v1.UserService/SaveSiteDraft":               nil,
	"/nexusmart.user.v1.UserService/PublishSite":                 nil,
	"/nexusmart.user.v1.UserService/RollbackSite":                nil,
	"/nexusmart.user.v1.UserService/ListSiteVersions":            nil,
	"/nexusmart.user.v1.UserService/ListSites":                   nil,
	"/nexusmart.user.v1.UserService/SuspendSite":                 nil,
	"/nexusmart.user.v1.UserService/ApplySiteTemplate":           nil,
	"/nexusmart.user.v1.UserService/AddCustomDomain":             nil,
	"/nexusmart.user.v1.UserService/CheckCustomDomain":           nil,
	"/nexusmart.user.v1.UserService/RemoveCustomDomain":          nil,
	"/nexusmart.user.v1.UserService/ListSiteDomains":             nil,
	"/nexusmart.user.v1.UserService/ListSitePages":               nil,
	"/nexusmart.user.v1.UserService/ListSitePublishReviews":      nil,
	"/nexusmart.user.v1.UserService/GetSitePublishReview":        nil,
	"/nexusmart.user.v1.UserService/DecideSitePublishReview":     nil,
	"/nexusmart.user.v1.UserService/CancelSitePublishReview":     nil,
	"/nexusmart.user.v1.UserService/ListSitePublishRules":        nil,
	"/nexusmart.user.v1.UserService/UpdateSitePublishRules":      nil,
	"/nexusmart.user.v1.UserService/GetSitePage":                 nil,
	"/nexusmart.user.v1.UserService/CreateSitePage":              nil,
	"/nexusmart.user.v1.UserService/UpdateSitePageDraft":         nil,
	"/nexusmart.user.v1.UserService/PublishSitePage":             nil,
	"/nexusmart.user.v1.UserService/UnpublishSitePage":           nil,
	"/nexusmart.user.v1.UserService/DeleteSitePage":              nil,
	"/nexusmart.user.v1.UserService/ListSessions":                nil,
	"/nexusmart.user.v1.UserService/RevokeSession":               nil,
	"/nexusmart.user.v1.UserService/RequestEmailOTP":             nil,
	"/nexusmart.user.v1.UserService/VerifyEmailOTP":              nil,
	"/nexusmart.user.v1.UserService/ListShopViolations":          nil,
	"/nexusmart.user.v1.UserService/FollowShop":                  nil,
	"/nexusmart.user.v1.UserService/UnfollowShop":                nil,
	"/nexusmart.user.v1.UserService/UpdateShopVacation":          nil,
	"/nexusmart.user.v1.UserService/CreateLoginHandoff":          nil,
	// ProductService (public: ListCategories, GetProduct, ListProducts, GetSKUsBatch, ListProductReviews, GetShopRatingSummary, GetCollection, ListCollections)
	"/nexusmart.product.v1.ProductService/ReleaseStock":                   {"order-service"},
	"/nexusmart.product.v1.ProductService/ConfirmStock":                   {"order-service"},
	"/nexusmart.product.v1.ProductService/RestockOrderItems":              {"order-service"},
	"/nexusmart.product.v1.ProductService/GetCategoryDescendants":         {"promotion-service"},
	"/nexusmart.product.v1.ProductService/ListProductsForIndex":           {"search-service"},
	"/nexusmart.product.v1.ProductService/CreateCategory":                 nil,
	"/nexusmart.product.v1.ProductService/UpdateCategory":                 nil,
	"/nexusmart.product.v1.ProductService/DeleteCategory":                 nil,
	"/nexusmart.product.v1.ProductService/SetCategoryFeeSchedule":         nil,
	"/nexusmart.product.v1.ProductService/ListCategoryFeeSchedules":       nil,
	"/nexusmart.product.v1.ProductService/CreateProduct":                  nil,
	"/nexusmart.product.v1.ProductService/UpdateProduct":                  nil,
	"/nexusmart.product.v1.ProductService/DeleteProduct":                  nil,
	"/nexusmart.product.v1.ProductService/AdminReviewProduct":             nil,
	"/nexusmart.product.v1.ProductService/UpdateStock":                    nil,
	"/nexusmart.product.v1.ProductService/ReserveStock":                   {"order-service"},
	"/nexusmart.product.v1.ProductService/CreateReview":                   nil,
	"/nexusmart.product.v1.ProductService/ListOrderReviews":               nil,
	"/nexusmart.product.v1.ProductService/ListBannedKeywords":             {"chat-service", "assistant-service", "user-service"},
	"/nexusmart.product.v1.ProductService/CreateBannedKeyword":            nil,
	"/nexusmart.product.v1.ProductService/UpdateBannedKeyword":            nil,
	"/nexusmart.product.v1.ProductService/DeleteBannedKeyword":            nil,
	"/nexusmart.product.v1.ProductService/PreviewBannedKeyword":           nil,
	"/nexusmart.product.v1.ProductService/RescanProductsForBannedContent": nil,
	"/nexusmart.product.v1.ProductService/ListStockHistory":               nil,
	"/nexusmart.product.v1.ProductService/CreateProductImportJob":         nil,
	"/nexusmart.product.v1.ProductService/GetProductImportJob":            nil,
	"/nexusmart.product.v1.ProductService/ListProductImportRows":          nil,
	"/nexusmart.product.v1.ProductService/ConfirmProductImportJob":        nil,
	"/nexusmart.product.v1.ProductService/CreateCollection":               nil,
	"/nexusmart.product.v1.ProductService/UpdateCollection":               nil,
	"/nexusmart.product.v1.ProductService/DeleteCollection":               nil,
	"/nexusmart.product.v1.ProductService/SetCollectionProducts":          nil,
	"/nexusmart.product.v1.ProductService/GetPlatformProductStats":        nil,
	// CartService (all RPCs require forwarded end-user JWT)
	"/nexusmart.cart.v1.CartService/GetCart":          nil,
	"/nexusmart.cart.v1.CartService/AddItem":          nil,
	"/nexusmart.cart.v1.CartService/UpdateItemQty":    nil,
	"/nexusmart.cart.v1.CartService/RemoveItem":       nil,
	"/nexusmart.cart.v1.CartService/ClearItems":       nil,
	"/nexusmart.cart.v1.CartService/SetItemsSelected": nil,
	// PromotionService (public: ListAvailableVouchers, ListActiveFlashSales, ListActiveShopDiscounts, ListActiveGiftPrograms)
	"/nexusmart.promotion.v1.PromotionService/ReleasePromotion":           {"order-service"},
	"/nexusmart.promotion.v1.PromotionService/ReleasePromotionShop":       {"order-service"},
	"/nexusmart.promotion.v1.PromotionService/ReservePromotion":           {"order-service"},
	"/nexusmart.promotion.v1.PromotionService/ConsumeFlashSaleAdmission":  {"order-service"},
	"/nexusmart.promotion.v1.PromotionService/AdmitCheckout":              {"order-service"},
	"/nexusmart.promotion.v1.PromotionService/ResolveGifts":               {"order-service"},
	"/nexusmart.promotion.v1.PromotionService/CreditCoins":                nil,
	"/nexusmart.promotion.v1.PromotionService/CreateVoucher":              nil,
	"/nexusmart.promotion.v1.PromotionService/UpdateVoucher":              nil,
	"/nexusmart.promotion.v1.PromotionService/SetVoucherStatus":           nil,
	"/nexusmart.promotion.v1.PromotionService/DeleteVoucher":              nil,
	"/nexusmart.promotion.v1.PromotionService/SaveVoucher":                nil,
	"/nexusmart.promotion.v1.PromotionService/CreateFlashSale":            nil,
	"/nexusmart.promotion.v1.PromotionService/RegisterFlashSaleItem":      nil,
	"/nexusmart.promotion.v1.PromotionService/ApproveFlashSaleItem":       nil,
	"/nexusmart.promotion.v1.PromotionService/EndFlashSaleWindow":         nil,
	"/nexusmart.promotion.v1.PromotionService/ListFlashSaleItems":         nil,
	"/nexusmart.promotion.v1.PromotionService/ListAllFlashSales":          nil,
	"/nexusmart.promotion.v1.PromotionService/CreateShopDiscountProgram":  nil,
	"/nexusmart.promotion.v1.PromotionService/UpdateShopDiscountProgram":  nil,
	"/nexusmart.promotion.v1.PromotionService/EndShopDiscountProgram":     nil,
	"/nexusmart.promotion.v1.PromotionService/ListShopDiscountPrograms":   nil,
	"/nexusmart.promotion.v1.PromotionService/CreateGiftProgram":          nil,
	"/nexusmart.promotion.v1.PromotionService/UpdateGiftProgram":          nil,
	"/nexusmart.promotion.v1.PromotionService/EndGiftProgram":             nil,
	"/nexusmart.promotion.v1.PromotionService/ListGiftPrograms":           nil,
	"/nexusmart.promotion.v1.PromotionService/GetCoinBalance":             nil,
	"/nexusmart.promotion.v1.PromotionService/PreviewDiscounts":           nil,
	"/nexusmart.promotion.v1.PromotionService/GetFlashSaleCampaignReport": nil,
	"/nexusmart.promotion.v1.PromotionService/JoinFlashSaleQueue":         nil,
	"/nexusmart.promotion.v1.PromotionService/GetFlashSaleQueueStatus":    nil,
	"/nexusmart.promotion.v1.PromotionService/GetCheckoutQueueStatus":     nil,
	// OrderService (public: LookupOrder, GetVatConfig)
	"/nexusmart.order.v1.OrderService/MarkPaymentResult":       {"payment-service"},
	"/nexusmart.order.v1.OrderService/HasBuyerOrders":          {"promotion-service"},
	"/nexusmart.order.v1.OrderService/CreateCheckout":          nil,
	"/nexusmart.order.v1.OrderService/GetOrder":                nil,
	"/nexusmart.order.v1.OrderService/GetOrderInvoices":        nil,
	"/nexusmart.order.v1.OrderService/ListOrders":              nil,
	"/nexusmart.order.v1.OrderService/CancelOrder":             nil,
	"/nexusmart.order.v1.OrderService/SellerConfirmOrder":      nil,
	"/nexusmart.order.v1.OrderService/SellerShipOrder":         nil,
	"/nexusmart.order.v1.OrderService/BuyerConfirmReceived":    nil,
	"/nexusmart.order.v1.OrderService/RequestReturn":           nil,
	"/nexusmart.order.v1.OrderService/GetOrderTimeline":        nil,
	"/nexusmart.order.v1.OrderService/RetryPayment":            nil,
	"/nexusmart.order.v1.OrderService/GetReturnRequest":        nil,
	"/nexusmart.order.v1.OrderService/ListReturnRequests":      nil,
	"/nexusmart.order.v1.OrderService/RespondReturn":           nil,
	"/nexusmart.order.v1.OrderService/EscalateReturn":          nil,
	"/nexusmart.order.v1.OrderService/AddReturnEvidence":       nil,
	"/nexusmart.order.v1.OrderService/ConfirmReturnReceived":   nil,
	"/nexusmart.order.v1.OrderService/DisputeReturnGoods":      nil,
	"/nexusmart.order.v1.OrderService/AdminResolveReturn":      nil,
	"/nexusmart.order.v1.OrderService/GetSellerReport":         nil,
	"/nexusmart.order.v1.OrderService/GetPlatformReport":       nil,
	"/nexusmart.order.v1.OrderService/ListOrdersNeedingReview": nil,
	"/nexusmart.order.v1.OrderService/ResolveOrderReview":      nil,
	"/nexusmart.order.v1.OrderService/UpdateOrderAddress":      nil,
	"/nexusmart.order.v1.OrderService/BatchShipOrders":         nil,
	"/nexusmart.order.v1.OrderService/GetPickingList":          nil,
	"/nexusmart.order.v1.OrderService/ListShopCustomers":       nil,
	"/nexusmart.order.v1.OrderService/GetShopCustomer":         nil,
	"/nexusmart.order.v1.OrderService/UpdateShopCustomerCRM":   nil,
	"/nexusmart.order.v1.OrderService/GetFlashSaleOrderStats":  nil,
	"/nexusmart.order.v1.OrderService/SetVatRate":              nil,
	// ShippingService (public: ListProvinces, ListWards, MapLegacyAddress, CalculateFee)
	"/nexusmart.shipping.v1.ShippingService/GetShipment":                {"order-service"},
	"/nexusmart.shipping.v1.ShippingService/CancelShipment":             {"order-service"},
	"/nexusmart.shipping.v1.ShippingService/CreateReturnShipment":       {"order-service"},
	"/nexusmart.shipping.v1.ShippingService/GetShopShippingSettings":    {"order-service"},
	"/nexusmart.shipping.v1.ShippingService/CreateShipment":             {"order-service"},
	"/nexusmart.shipping.v1.ShippingService/UpdateShipment":             {"order-service"},
	"/nexusmart.shipping.v1.ShippingService/RequestRedelivery":          nil,
	"/nexusmart.shipping.v1.ShippingService/UpdateShopShippingSettings": nil,
	"/nexusmart.shipping.v1.ShippingService/AdminListCarriers":          nil,
	"/nexusmart.shipping.v1.ShippingService/AdminUpdateCarrier":         nil,
	"/nexusmart.shipping.v1.ShippingService/AdminTestCarrier":           nil,
	"/nexusmart.shipping.v1.ShippingService/GetShipmentOptions":         nil,
	"/nexusmart.shipping.v1.ShippingService/RequestShipmentReturn":      nil,
	"/nexusmart.shipping.v1.ShippingService/AdminGetCarrierSettlement":  nil,
	// NotificationService (all RPCs require authentication)
	"/nexusmart.notification.v1.NotificationService/ListNotifications":          nil,
	"/nexusmart.notification.v1.NotificationService/MarkRead":                   nil,
	"/nexusmart.notification.v1.NotificationService/GetPreferences":             nil,
	"/nexusmart.notification.v1.NotificationService/UpdatePreferences":          nil,
	"/nexusmart.notification.v1.NotificationService/GetPushConfig":              nil,
	"/nexusmart.notification.v1.NotificationService/RegisterPushSubscription":   nil,
	"/nexusmart.notification.v1.NotificationService/UnregisterPushSubscription": nil,
	// SearchService (public: SearchProducts, Suggest, SimilarProducts)
	"/nexusmart.search.v1.SearchService/HybridSearch":        nil,
	"/nexusmart.search.v1.SearchService/ReindexAll":          nil,
	"/nexusmart.search.v1.SearchService/GetReindexStatus":    nil,
	"/nexusmart.search.v1.SearchService/ListSearchHistory":   nil,
	"/nexusmart.search.v1.SearchService/DeleteSearchHistory": nil,
	// ChatService (public: ExchangeWSTicket, GetShopResponseStats)
	"/nexusmart.chat.v1.ChatService/CreateOrGetConversation": nil,
	"/nexusmart.chat.v1.ChatService/GetConversation":         nil,
	"/nexusmart.chat.v1.ChatService/ListConversations":       nil,
	"/nexusmart.chat.v1.ChatService/ListMessages":            nil,
	"/nexusmart.chat.v1.ChatService/SendMessage":             nil,
	"/nexusmart.chat.v1.ChatService/MarkRead":                nil,
	"/nexusmart.chat.v1.ChatService/CreateWSTicket":          nil,
	"/nexusmart.chat.v1.ChatService/GetAutoReplyConfig":      nil,
	"/nexusmart.chat.v1.ChatService/UpsertAutoReplyConfig":   nil,
	"/nexusmart.chat.v1.ChatService/BlockBuyer":              nil,
	"/nexusmart.chat.v1.ChatService/UnblockBuyer":            nil,
	"/nexusmart.chat.v1.ChatService/ListBlockedBuyers":       nil,
	"/nexusmart.chat.v1.ChatService/AdminListCaseMessages":   nil,
	"/nexusmart.chat.v1.ChatService/SupportListMessages":     nil,
	"/nexusmart.chat.v1.ChatService/SupportSendMessage":      nil,
	// AssistantService (public: GetReviewSummary, GetPublicAssistantProfile, DescribeSearchImage)
	"/nexusmart.assistant.v1.AssistantService/Handoff":                          nil,
	"/nexusmart.assistant.v1.AssistantService/SellerReport":                     nil,
	"/nexusmart.assistant.v1.AssistantService/DescribeProduct":                  nil,
	"/nexusmart.assistant.v1.AssistantService/SuggestSeo":                       nil,
	"/nexusmart.assistant.v1.AssistantService/SuggestSiteTemplates":             nil,
	"/nexusmart.assistant.v1.AssistantService/SuggestReply":                     nil,
	"/nexusmart.assistant.v1.AssistantService/RefreshReviewSummary":             nil,
	"/nexusmart.assistant.v1.AssistantService/SubmitFeedback":                   nil,
	"/nexusmart.assistant.v1.AssistantService/ListHandoffTickets":               nil,
	"/nexusmart.assistant.v1.AssistantService/UpdateHandoffTicket":              nil,
	"/nexusmart.assistant.v1.AssistantService/GetShopSettings":                  nil,
	"/nexusmart.assistant.v1.AssistantService/UpdateShopSettings":               nil,
	"/nexusmart.assistant.v1.AssistantService/RecordReplySuggestionFeedback":    nil,
	"/nexusmart.assistant.v1.AssistantService/GetReplySuggestionStats":          nil,
	"/nexusmart.assistant.v1.AssistantService/GetSupportTicket":                 nil,
	"/nexusmart.assistant.v1.AssistantService/AdminListPolicyDocs":              nil,
	"/nexusmart.assistant.v1.AssistantService/AdminUpsertPolicyDoc":             nil,
	"/nexusmart.assistant.v1.AssistantService/AdminDeletePolicyDoc":             nil,
	"/nexusmart.assistant.v1.AssistantService/AdminGetQualityStats":             nil,
	"/nexusmart.assistant.v1.AssistantService/GetAssistantProfile":              nil,
	"/nexusmart.assistant.v1.AssistantService/UpdateAssistantProfile":           nil,
	"/nexusmart.assistant.v1.AssistantService/ListAssistantConversations":       nil,
	"/nexusmart.assistant.v1.AssistantService/GetAssistantConversation":         nil,
	"/nexusmart.assistant.v1.AssistantService/UpdateShopHandoffTicket":          nil,
	"/nexusmart.assistant.v1.AssistantService/AdminListShopAssistantUsage":      nil,
	"/nexusmart.assistant.v1.AssistantService/AdminUpdateShopAssistantControls": nil,
}

// publicRPCs are Go service RPCs explicitly permitted for anonymous callers
// (matching docs/contracts.md §4.10). Service tokens are still rejected on these RPCs.
// Every Go RPC in gen/go/nexusmart/ must appear in exactly one of internalRPCs or publicRPCs
// (enforced by TestAllGoServiceRPCsAreClassified).
var publicRPCs = map[string]bool{
	"/nexusmart.user.v1.UserService/Register":                            true,
	"/nexusmart.user.v1.UserService/VerifyOTP":                           true,
	"/nexusmart.user.v1.UserService/ResendOTP":                           true,
	"/nexusmart.user.v1.UserService/ForgotPassword":                      true,
	"/nexusmart.user.v1.UserService/ResetPassword":                       true,
	"/nexusmart.user.v1.UserService/Login":                               true,
	"/nexusmart.user.v1.UserService/LoginWithGoogle":                     true,
	"/nexusmart.user.v1.UserService/LoginWithFacebook":                   true,
	"/nexusmart.user.v1.UserService/RedeemLoginHandoff":                  true,
	"/nexusmart.user.v1.UserService/RefreshToken":                        true,
	"/nexusmart.user.v1.UserService/GetShop":                             true,
	"/nexusmart.user.v1.UserService/GetShopFollowState":                  true,
	"/nexusmart.user.v1.UserService/ListPublicShops":                     true,
	"/nexusmart.user.v1.UserService/GetSiteByHost":                       true,
	"/nexusmart.user.v1.UserService/GetSiteByShop":                       true,
	"/nexusmart.user.v1.UserService/ListPublishedSites":                  true,
	"/nexusmart.user.v1.UserService/ListSiteTemplates":                   true,
	"/nexusmart.user.v1.UserService/GetSiteTemplate":                     true,
	"/nexusmart.user.v1.UserService/GetPublicSitePageByHost":             true,
	"/nexusmart.user.v1.UserService/ListPublicSitePagesByHost":           true,
	"/nexusmart.product.v1.ProductService/ListCategories":                true,
	"/nexusmart.product.v1.ProductService/GetProduct":                    true,
	"/nexusmart.product.v1.ProductService/ListProducts":                  true,
	"/nexusmart.product.v1.ProductService/GetSKUsBatch":                  true,
	"/nexusmart.product.v1.ProductService/ListProductReviews":            true,
	"/nexusmart.product.v1.ProductService/GetShopRatingSummary":          true,
	"/nexusmart.product.v1.ProductService/GetCollection":                 true,
	"/nexusmart.product.v1.ProductService/ListCollections":               true,
	"/nexusmart.promotion.v1.PromotionService/ListAvailableVouchers":     true,
	"/nexusmart.promotion.v1.PromotionService/ListActiveFlashSales":      true,
	"/nexusmart.promotion.v1.PromotionService/ListActiveShopDiscounts":   true,
	"/nexusmart.promotion.v1.PromotionService/ListActiveGiftPrograms":    true,
	"/nexusmart.order.v1.OrderService/LookupOrder":                       true,
	"/nexusmart.order.v1.OrderService/GetVatConfig":                      true,
	"/nexusmart.shipping.v1.ShippingService/ListProvinces":               true,
	"/nexusmart.shipping.v1.ShippingService/ListWards":                   true,
	"/nexusmart.shipping.v1.ShippingService/MapLegacyAddress":            true,
	"/nexusmart.shipping.v1.ShippingService/CalculateFee":                true,
	"/nexusmart.search.v1.SearchService/SearchProducts":                  true,
	"/nexusmart.search.v1.SearchService/Suggest":                         true,
	"/nexusmart.search.v1.SearchService/SimilarProducts":                 true,
	"/nexusmart.chat.v1.ChatService/ExchangeWSTicket":                    true,
	"/nexusmart.chat.v1.ChatService/GetShopResponseStats":                true,
	"/nexusmart.assistant.v1.AssistantService/GetReviewSummary":          true,
	"/nexusmart.assistant.v1.AssistantService/GetPublicAssistantProfile": true,
	"/nexusmart.assistant.v1.AssistantService/DescribeSearchImage":       true,
}

var (
	ErrEmptySecret   = errors.New("jwt key material must not be empty")
	ErrInvalidToken  = errors.New("invalid or expired access token")
	ErrMissingClaims = errors.New("missing authentication claims")
)

// Claims represents NexusMart EdDSA JWT claims. Service is set only on internal service tokens.
type Claims struct {
	Role    string `json:"role"`
	ShopID  string `json:"shop_id,omitempty"`
	Service string `json:"service,omitempty"`
	jwt.RegisteredClaims
}

// UserID returns the subject (sub) claim.
func (c *Claims) UserID() string {
	if c == nil {
		return ""
	}
	return c.Subject
}

// JTI returns the unique token ID (jti) claim.
func (c *Claims) JTI() string {
	if c == nil {
		return ""
	}
	return c.ID
}

type managerKind int

const (
	managerKindUser managerKind = iota + 1
	managerKindService
)

// Manager signs and/or verifies EdDSA (Ed25519) JWTs.
type Manager struct {
	kind        managerKind
	privKey     ed25519.PrivateKey
	kid         string
	serviceName string
	pubKeys     map[string]ed25519.PublicKey
	ttl         time.Duration
}

// NewUserVerifier builds a verify-only Manager for end-user JWTs from USER_JWT_PUBLIC_JWKS.
// Fails closed if JWKS is empty/invalid or contains dev keys when allowDevKeys is false.
func NewUserVerifier(publicJWKS string, allowDevKeys bool) (*Manager, error) {
	pubKeys, err := parseJWKS(publicJWKS, allowDevKeys)
	if err != nil {
		return nil, err
	}
	return &Manager{
		kind:    managerKindUser,
		pubKeys: pubKeys,
		ttl:     DefaultAccessTTL,
	}, nil
}

// NewUserSigner builds a Manager that signs and verifies end-user JWTs (only for services/user
// and test/dev token minting tools). kid must match an entry in publicJWKS whose public key
// corresponds to privateKeySeed.
func NewUserSigner(privateKeySeed, kid, publicJWKS string, ttl time.Duration, allowDevKeys bool) (*Manager, error) {
	if kid == "" || strings.TrimSpace(kid) != kid {
		return nil, fmt.Errorf("%w: USER_JWT_KID must be non-empty without surrounding whitespace", ErrInvalidPrivateKey)
	}
	priv, pub, err := parsePrivateKeySeed(privateKeySeed, allowDevKeys)
	if err != nil {
		return nil, err
	}
	pubKeys, err := parseJWKS(publicJWKS, allowDevKeys)
	if err != nil {
		return nil, err
	}
	expectedPub, ok := pubKeys[kid]
	if !ok {
		return nil, fmt.Errorf("%w: USER_JWT_KID %q not found in USER_JWT_PUBLIC_JWKS", ErrInvalidJWKS, kid)
	}
	if !publicKeyMatches(expectedPub, pub) {
		return nil, fmt.Errorf("%w: USER_JWT_PRIVATE_KEY does not match public key for kid %q", ErrInvalidPrivateKey, kid)
	}
	if ttl <= 0 {
		ttl = DefaultAccessTTL
	}
	return &Manager{
		kind:    managerKindUser,
		privKey: priv,
		kid:     kid,
		pubKeys: pubKeys,
		ttl:     ttl,
	}, nil
}

// NewServiceVerifier builds a verify-only Manager for internal service tokens from SERVICE_PUBLIC_JWKS.
// Fails closed if JWKS is empty/invalid or contains dev keys when allowDevKeys is false.
func NewServiceVerifier(publicJWKS string, allowDevKeys bool) (*Manager, error) {
	pubKeys, err := parseJWKS(publicJWKS, allowDevKeys)
	if err != nil {
		return nil, err
	}
	return &Manager{
		kind:    managerKindService,
		pubKeys: pubKeys,
		ttl:     ServiceTokenTTL,
	}, nil
}

// NewServiceManager builds a Manager bound to a fixed serviceName (e.g. "order-service") that
// signs tokens strictly for serviceName using privateKeySeed and verifies peer service tokens
// using publicJWKS (SERVICE_PUBLIC_JWKS).
func NewServiceManager(serviceName, privateKeySeed, publicJWKS string, ttl time.Duration, allowDevKeys bool) (*Manager, error) {
	if serviceName == "" || strings.TrimSpace(serviceName) != serviceName {
		return nil, fmt.Errorf("%w: service name must be non-empty without surrounding whitespace", ErrInvalidPrivateKey)
	}
	priv, pub, err := parsePrivateKeySeed(privateKeySeed, allowDevKeys)
	if err != nil {
		return nil, err
	}
	pubKeys, err := parseJWKS(publicJWKS, allowDevKeys)
	if err != nil {
		return nil, err
	}
	expectedPub, ok := pubKeys[serviceName]
	if !ok {
		return nil, fmt.Errorf("%w: service %q not found in SERVICE_PUBLIC_JWKS", ErrInvalidJWKS, serviceName)
	}
	if !publicKeyMatches(expectedPub, pub) {
		return nil, fmt.Errorf("%w: SERVICE_JWT_PRIVATE_KEY does not match public key for %q", ErrInvalidPrivateKey, serviceName)
	}
	if ttl <= 0 {
		ttl = ServiceTokenTTL
	}
	return &Manager{
		kind:        managerKindService,
		privKey:     priv,
		kid:         serviceName,
		serviceName: serviceName,
		pubKeys:     pubKeys,
		ttl:         ttl,
	}, nil
}

// SignAccessToken generates a signed EdDSA JWT containing sub, role, shop_id, and jti.
func (m *Manager) SignAccessToken(userID, role, shopID string) (string, string, time.Time, error) {
	if m == nil || m.kind != managerKindUser || len(m.privKey) == 0 || m.kid == "" {
		return "", "", time.Time{}, ErrSigningNotConfigured
	}

	now := time.Now().UTC()
	exp := now.Add(m.ttl)
	jti := uuid.NewString()

	claims := Claims{
		Role:   role,
		ShopID: shopID,
		RegisteredClaims: jwt.RegisteredClaims{
			Subject:   userID,
			ID:        jti,
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(exp),
			Issuer:    jwtIssuer,
		},
	}

	token := jwt.NewWithClaims(jwt.SigningMethodEdDSA, claims)
	token.Header["kid"] = m.kid
	signed, err := token.SignedString(m.privKey)
	if err != nil {
		return "", "", time.Time{}, fmt.Errorf("sign jwt: %w", err)
	}
	return signed, jti, exp, nil
}

// SignServiceToken mints a short-lived internal EdDSA token for a caller with no end user
// (saga compensation, jobs, consumers). Returns ErrServiceIdentityMismatch if service does
// not match the Manager's configured service identity.
func (m *Manager) SignServiceToken(service string) (string, error) {
	if m == nil || m.kind != managerKindService || len(m.privKey) == 0 || m.serviceName == "" {
		return "", ErrSigningNotConfigured
	}
	if service == "" || service != m.serviceName {
		return "", fmt.Errorf("%w: got %q, configured %q", ErrServiceIdentityMismatch, service, m.serviceName)
	}

	now := time.Now().UTC()
	claims := Claims{
		Role:    ServiceRole,
		Service: service,
		RegisteredClaims: jwt.RegisteredClaims{
			Subject:   service,
			ID:        uuid.NewString(),
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(now.Add(m.ttl)),
			Issuer:    jwtIssuer,
		},
	}
	token := jwt.NewWithClaims(jwt.SigningMethodEdDSA, claims)
	token.Header["kid"] = service
	signed, err := token.SignedString(m.privKey)
	if err != nil {
		return "", fmt.Errorf("sign service jwt: %w", err)
	}
	return signed, nil
}

// VerifyAccessToken validates an end-user EdDSA JWT against USER_JWT_PUBLIC_JWKS.
// Service tokens are rejected.
func (m *Manager) VerifyAccessToken(tokenStr string) (*Claims, error) {
	if m == nil || m.kind != managerKindUser {
		return nil, ErrInvalidToken
	}
	claims, _, err := m.verify(tokenStr)
	if err != nil || claims.Service != "" {
		return nil, ErrInvalidToken
	}
	return claims, nil
}

// VerifyServiceToken validates an internal service EdDSA JWT against SERVICE_PUBLIC_JWKS,
// requiring kid == service == sub and role == ServiceRole. End-user tokens are rejected.
func (m *Manager) VerifyServiceToken(tokenStr string) (*Claims, error) {
	if m == nil || m.kind != managerKindService {
		return nil, ErrInvalidToken
	}
	claims, kid, err := m.verify(tokenStr)
	if err != nil {
		return nil, ErrInvalidToken
	}
	if claims.Service == "" || kid == "" || kid != claims.Service || claims.Service != claims.Subject || claims.Role != ServiceRole {
		return nil, ErrInvalidToken
	}
	return claims, nil
}

func (m *Manager) verify(tokenStr string) (*Claims, string, error) {
	tokenStr = strings.TrimSpace(tokenStr)
	tokenStr = strings.TrimPrefix(tokenStr, "Bearer ")
	tokenStr = strings.TrimPrefix(tokenStr, "bearer ")
	tokenStr = strings.TrimSpace(tokenStr)
	if tokenStr == "" {
		return nil, "", ErrInvalidToken
	}

	var parsedKID string
	claims := &Claims{}
	parsed, err := jwt.ParseWithClaims(tokenStr, claims, func(token *jwt.Token) (any, error) {
		if token.Method != jwt.SigningMethodEdDSA {
			return nil, fmt.Errorf("unexpected signing method: %v", token.Header["alg"])
		}
		alg, ok := token.Header["alg"].(string)
		if !ok || alg != jwtAlg {
			return nil, fmt.Errorf("unexpected alg header: %v", token.Header["alg"])
		}
		kid, ok := token.Header["kid"].(string)
		if !ok || kid == "" {
			return nil, errors.New("missing kid header")
		}
		parsedKID = kid

		pub, exists := m.pubKeys[kid]
		if !exists {
			return nil, fmt.Errorf("unknown kid %q", kid)
		}
		return pub, nil
	},
		jwt.WithValidMethods([]string{jwt.SigningMethodEdDSA.Alg()}),
		jwt.WithExpirationRequired(),
		jwt.WithIssuer(jwtIssuer),
	)
	if err != nil || !parsed.Valid || claims.Subject == "" || claims.Issuer != jwtIssuer {
		return nil, "", ErrInvalidToken
	}
	return claims, parsedKID, nil
}

type claimsContextKey struct{}
type rawTokenContextKey struct{}

// WithClaims stores Claims in ctx.
func WithClaims(ctx context.Context, claims *Claims) context.Context {
	return context.WithValue(ctx, claimsContextKey{}, claims)
}

// ClaimsFromContext retrieves Claims from ctx.
func ClaimsFromContext(ctx context.Context) (*Claims, bool) {
	c, ok := ctx.Value(claimsContextKey{}).(*Claims)
	return c, ok && c != nil
}

// WithRawToken stores the raw Authorization Bearer token string in ctx for downstream forwarding.
func WithRawToken(ctx context.Context, rawToken string) context.Context {
	return context.WithValue(ctx, rawTokenContextKey{}, rawToken)
}

// RawTokenFromContext retrieves the raw Bearer token stored in ctx.
func RawTokenFromContext(ctx context.Context) string {
	v, _ := ctx.Value(rawTokenContextKey{}).(string)
	return v
}

// UserIDFromContext extracts the authenticated user ID (sub) from ctx.
func UserIDFromContext(ctx context.Context) string {
	if c, ok := ClaimsFromContext(ctx); ok {
		return c.Subject
	}
	return ""
}

// RoleFromContext extracts the authenticated user role from ctx.
func RoleFromContext(ctx context.Context) string {
	if c, ok := ClaimsFromContext(ctx); ok {
		return c.Role
	}
	return ""
}

// ShopIDFromContext extracts the authenticated seller shop ID from ctx.
func ShopIDFromContext(ctx context.Context) string {
	if c, ok := ClaimsFromContext(ctx); ok {
		return c.ShopID
	}
	return ""
}

// HasRole checks whether claims has one of the allowed roles.
func HasRole(claims *Claims, allowed ...string) bool {
	if claims == nil {
		return false
	}
	for _, r := range allowed {
		if strings.EqualFold(claims.Role, r) {
			return true
		}
	}
	return false
}

// InjectOutgoingGRPC forwards the Bearer token (end-user JWT or service token) in outgoing
// gRPC metadata. Identity travels only inside the signed token, never as plain metadata.
func InjectOutgoingGRPC(ctx context.Context, rawBearer string) context.Context {
	if rawBearer == "" {
		return ctx
	}
	if !strings.HasPrefix(strings.ToLower(rawBearer), "bearer ") {
		rawBearer = "Bearer " + rawBearer
	}
	md, ok := metadata.FromOutgoingContext(ctx)
	if ok {
		md = md.Copy()
	} else {
		md = metadata.New(nil)
	}
	md.Set(MDAuthorization, rawBearer)
	return metadata.NewOutgoingContext(ctx, md)
}

func isServiceAllowed(allowed []string, service string) bool {
	if service == "" {
		return false
	}
	for _, candidate := range allowed {
		if candidate == service {
			return true
		}
	}
	return false
}

// GRPCUnaryServerInterceptor authenticates gRPC callers from the Bearer token only:
//   - end-user JWT verified against USER_JWT_PUBLIC_JWKS (users) -> Claims + raw token for onward forwarding;
//   - service token verified against SERVICE_PUBLIC_JWKS (svc, kid == service == sub) -> Claims,
//     only when claims.Service is explicitly allowlisted for info.FullMethod in internalRPCs;
//   - no token -> anonymous (handlers enforce their own auth), except on internalRPCs.
//
// Metadata such as x-user-id / x-user-role / x-shop-id is ignored. Either manager may be nil
// (that token kind is then rejected). If users and svc share any kid, every call fails closed.
func GRPCUnaryServerInterceptor(users, svc *Manager) grpc.UnaryServerInterceptor {
	overlapErr := CheckDisjointKids(users, svc)
	return func(
		ctx context.Context,
		req any,
		info *grpc.UnaryServerInfo,
		handler grpc.UnaryHandler,
	) (any, error) {
		if overlapErr != nil {
			return nil, status.Error(codes.Internal, "auth misconfiguration: overlapping user and service key IDs")
		}
		allowedServices, internal := internalRPCs[info.FullMethod]
		var rawBearer string
		if md, ok := metadata.FromIncomingContext(ctx); ok {
			rawBearer = strings.TrimSpace(firstMD(md, MDAuthorization))
		}
		if rawBearer == "" {
			if internal {
				return nil, status.Error(codes.Unauthenticated, "authentication required")
			}
			return handler(ctx, req)
		}
		if users != nil {
			if claims, err := users.VerifyAccessToken(rawBearer); err == nil {
				return handler(WithRawToken(WithClaims(ctx, claims), rawBearer), req)
			}
		}
		if svc != nil {
			if claims, err := svc.VerifyServiceToken(rawBearer); err == nil {
				if !isServiceAllowed(allowedServices, claims.Service) {
					return nil, status.Error(codes.PermissionDenied, "service identity not allowed for this RPC")
				}
				// No raw token: a service token is never forwarded further downstream.
				return handler(WithClaims(ctx, claims), req)
			}
		}
		return nil, status.Error(codes.Unauthenticated, "invalid access token")
	}
}

// HTTPMiddleware validates Authorization Bearer tokens on HTTP requests when required=true,
// or attaches Claims when present if required=false.
func HTTPMiddleware(mgr *Manager, required bool) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			authHeader := strings.TrimSpace(r.Header.Get("Authorization"))
			if authHeader == "" {
				if required {
					http.Error(w, `{"error":"missing authorization header"}`, http.StatusUnauthorized)
					return
				}
				next.ServeHTTP(w, r)
				return
			}
			if mgr == nil {
				http.Error(w, `{"error":"authentication unavailable"}`, http.StatusServiceUnavailable)
				return
			}
			claims, err := mgr.VerifyAccessToken(authHeader)
			if err != nil {
				http.Error(w, `{"error":"invalid or expired token"}`, http.StatusUnauthorized)
				return
			}
			ctx := WithClaims(r.Context(), claims)
			ctx = WithRawToken(ctx, authHeader)
			next.ServeHTTP(w, r.WithContext(ctx))
		})
	}
}

// RequireRolesHTTP enforces RBAC on HTTP handlers after HTTPMiddleware has populated Claims.
func RequireRolesHTTP(allowed ...string) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			claims, ok := ClaimsFromContext(r.Context())
			if !ok {
				http.Error(w, `{"error":"unauthenticated"}`, http.StatusUnauthorized)
				return
			}
			if !HasRole(claims, allowed...) {
				http.Error(w, `{"error":"forbidden"}`, http.StatusForbidden)
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}

func firstMD(md metadata.MD, key string) string {
	vals := md.Get(key)
	if len(vals) == 0 {
		return ""
	}
	return vals[0]
}
