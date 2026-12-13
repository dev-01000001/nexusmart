package router

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"sync"
	"testing"
	"time"

	chatv1 "github.com/nexusmart/core/gen/go/nexusmart/chat/v1"
	notificationv1 "github.com/nexusmart/core/gen/go/nexusmart/notification/v1"
	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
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

type shellTestUserClient struct {
	userv1.UserServiceClient
	mu             sync.Mutex
	shop           *userv1.Shop
	shopErr        error
	site           *userv1.Site
	siteErr        error
	lastGetShopReq *userv1.GetShopRequest
	lastGetShopMD  metadata.MD
	lastGetSiteReq *userv1.GetSiteDraftRequest
	lastGetSiteMD  metadata.MD
}

func (f *shellTestUserClient) GetShop(ctx context.Context, in *userv1.GetShopRequest, _ ...grpc.CallOption) (*userv1.GetShopResponse, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.lastGetShopReq = in
	f.lastGetShopMD, _ = metadata.FromOutgoingContext(ctx)
	if f.shopErr != nil {
		return nil, f.shopErr
	}
	return &userv1.GetShopResponse{Shop: f.shop}, nil
}

func (f *shellTestUserClient) GetSiteDraft(ctx context.Context, in *userv1.GetSiteDraftRequest, _ ...grpc.CallOption) (*userv1.GetSiteDraftResponse, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.lastGetSiteReq = in
	f.lastGetSiteMD, _ = metadata.FromOutgoingContext(ctx)
	if f.siteErr != nil {
		return nil, f.siteErr
	}
	return &userv1.GetSiteDraftResponse{Site: f.site}, nil
}

type shellTestOrderClient struct {
	orderv1.OrderServiceClient
	mu                 sync.Mutex
	ordersResp         *orderv1.ListOrdersResponse
	ordersErr          error
	returnsResp        *orderv1.ListReturnRequestsResponse
	returnsErr         error
	lastListOrdersReq  *orderv1.ListOrdersRequest
	lastListOrdersMD   metadata.MD
	lastListReturnsReq *orderv1.ListReturnRequestsRequest
	lastListReturnsMD  metadata.MD
}

func (f *shellTestOrderClient) ListOrders(ctx context.Context, in *orderv1.ListOrdersRequest, _ ...grpc.CallOption) (*orderv1.ListOrdersResponse, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.lastListOrdersReq = in
	f.lastListOrdersMD, _ = metadata.FromOutgoingContext(ctx)
	if f.ordersErr != nil {
		return nil, f.ordersErr
	}
	return f.ordersResp, nil
}

func (f *shellTestOrderClient) ListReturnRequests(ctx context.Context, in *orderv1.ListReturnRequestsRequest, _ ...grpc.CallOption) (*orderv1.ListReturnRequestsResponse, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.lastListReturnsReq = in
	f.lastListReturnsMD, _ = metadata.FromOutgoingContext(ctx)
	if f.returnsErr != nil {
		return nil, f.returnsErr
	}
	return f.returnsResp, nil
}

type shellTestChatClient struct {
	chatv1.ChatServiceClient
	mu      sync.Mutex
	resp    *chatv1.ListConversationsResponse
	err     error
	lastReq *chatv1.ListConversationsRequest
	lastMD  metadata.MD
	callCnt int
}

func (f *shellTestChatClient) ListConversations(ctx context.Context, in *chatv1.ListConversationsRequest, _ ...grpc.CallOption) (*chatv1.ListConversationsResponse, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.callCnt++
	f.lastReq = in
	f.lastMD, _ = metadata.FromOutgoingContext(ctx)
	if f.err != nil {
		return nil, f.err
	}
	return f.resp, nil
}

type shellTestNotificationClient struct {
	notificationv1.NotificationServiceClient
	mu      sync.Mutex
	resp    *notificationv1.ListNotificationsResponse
	err     error
	lastReq *notificationv1.ListNotificationsRequest
	lastMD  metadata.MD
}

func (f *shellTestNotificationClient) ListNotifications(ctx context.Context, in *notificationv1.ListNotificationsRequest, _ ...grpc.CallOption) (*notificationv1.ListNotificationsResponse, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.lastReq = in
	f.lastMD, _ = metadata.FromOutgoingContext(ctx)
	if f.err != nil {
		return nil, f.err
	}
	return f.resp, nil
}

type shellTestRateLimiter struct {
	mu     sync.Mutex
	counts map[string]int
}

func newShellTestRateLimiter() *shellTestRateLimiter {
	return &shellTestRateLimiter{counts: make(map[string]int)}
}

func (l *shellTestRateLimiter) Allow(_ context.Context, key string, limit int, _ time.Duration) (middleware.RateLimitResult, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.counts[key]++
	cnt := l.counts[key]
	allowed := limit <= 0 || cnt <= limit
	remaining := limit - cnt
	if remaining < 0 {
		remaining = 0
	}
	var retryAfter time.Duration
	if !allowed {
		retryAfter = time.Minute
	}
	return middleware.RateLimitResult{
		Allowed:    allowed,
		Remaining:  remaining,
		RetryAfter: retryAfter,
	}, nil
}

func (l *shellTestRateLimiter) count(key string) int {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.counts[key]
}

type shellTestHarness struct {
	router  http.Handler
	authMgr *auth.Manager
	user    *shellTestUserClient
	order   *shellTestOrderClient
	chat    *shellTestChatClient
	notif   *shellTestNotificationClient
	clients *clients.Clients
	rl      *shellTestRateLimiter
}

func newShellTestHarness(t *testing.T, userLimit int) *shellTestHarness {
	t.Helper()
	authMgr, err := authtest.NewManager("seller-shell-test-secret", 15*time.Minute)
	if err != nil {
		t.Fatalf("auth.NewManager: %v", err)
	}

	now := time.Date(2026, 11, 25, 9, 30, 0, 0, time.UTC)
	userMock := &shellTestUserClient{
		shop: &userv1.Shop{
			Id:                 "shop-a",
			OwnerUserId:        "seller-a",
			Name:               "Xưởng Dệt Bạch Đằng",
			Slug:               "xuong-det-bach-dang",
			Description:        "Áo thun cotton",
			PickupAddressId:    "addr-1",
			ContactPhone:       "0901234567",
			BusinessLicenseDoc: "GPKD-010203",
			Status:             userv1.ShopStatus_SHOP_STATUS_ACTIVE,
			StatusVersion:      2,
			CreatedAt:          timestamppb.New(now),
			UpdatedAt:          timestamppb.New(now),
		},
		site: &userv1.Site{
			Id:          "site-a",
			ShopId:      "shop-a",
			ShopName:    "Xưởng Dệt Bạch Đằng",
			Subdomain:   "bach-dang",
			PrimaryHost: "bach-dang.nexusmart.localhost",
			Status:      userv1.SiteStatus_SITE_STATUS_PUBLISHED,
			ConfigJson:  `{"theme":{"primary":"#111111"}}`,
		},
	}
	orderMock := &shellTestOrderClient{
		ordersResp: &orderv1.ListOrdersResponse{
			Orders: []*orderv1.Order{
				{Id: "ord-1", ShopId: "shop-a", Status: orderv1.OrderStatus_ORDER_STATUS_CONFIRMED},
				{Id: "ord-2", ShopId: "shop-a", Status: orderv1.OrderStatus_ORDER_STATUS_PREPARING},
				{Id: "ord-3", ShopId: "shop-a", Status: orderv1.OrderStatus_ORDER_STATUS_DELIVERED},
			},
			Total: 42,
			StatusCounts: []*orderv1.OrderStatusCount{
				{Status: orderv1.OrderStatus_ORDER_STATUS_CONFIRMED, Count: 15},
				{Status: orderv1.OrderStatus_ORDER_STATUS_PREPARING, Count: 12},
				{Status: orderv1.OrderStatus_ORDER_STATUS_DELIVERED, Count: 15},
			},
		},
		returnsResp: &orderv1.ListReturnRequestsResponse{
			ReturnRequests: []*orderv1.ReturnRequest{
				{Id: "ret-1", ShopId: "shop-a", Status: orderv1.ReturnStatus_RETURN_STATUS_PENDING},
			},
			Total: 3,
		},
	}
	chatMock := &shellTestChatClient{
		resp: &chatv1.ListConversationsResponse{
			Conversations: []*chatv1.Conversation{
				{Id: "conv-1", ShopId: "shop-a", UnreadCount: 2},
			},
			Total:       9,
			TotalUnread: 7,
		},
	}
	notifMock := &shellTestNotificationClient{
		resp: &notificationv1.ListNotificationsResponse{
			UnreadCount: 5,
			Total:       5,
		},
	}

	restoreChat := setChatTestUpstream(chatMock, "")
	t.Cleanup(restoreChat)

	rl := newShellTestRateLimiter()
	cliSet := &clients.Clients{
		User:         userMock,
		Order:        orderMock,
		Notification: notifMock,
		Timeout:      5 * time.Second,
	}
	h := New(Dependencies{
		ServiceName:         "gateway-test",
		Clients:             cliSet,
		AuthManager:         authMgr,
		RateLimiter:         rl,
		RateLimitIPPerMin:   1000,
		RateLimitUserPerMin: userLimit,
		Logger:              logger.New("gateway-test", logger.WithWriter(io.Discard)),
	})

	return &shellTestHarness{
		router:  h,
		authMgr: authMgr,
		user:    userMock,
		order:   orderMock,
		chat:    chatMock,
		notif:   notifMock,
		clients: cliSet,
		rl:      rl,
	}
}

func (h *shellTestHarness) doGet(path, token string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodGet, path, nil)
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	rec := httptest.NewRecorder()
	h.router.ServeHTTP(rec, req)
	return rec
}

func TestSellerShellAuthAndRBAC(t *testing.T) {
	h := newShellTestHarness(t, 180)

	// 1. Missing token -> 401 UNAUTHENTICATED
	if rec := h.doGet("/api/v1/seller/shell", ""); rec.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated GET /seller/shell: want 401, got %d (%s)", rec.Code, rec.Body.String())
	}

	// 2. Non-seller roles -> 403 PERMISSION_DENIED
	for _, role := range []string{"buyer", "admin", "super_admin", "moderator", "cskh", "accountant", "ops"} {
		tok, _, _, err := h.authMgr.SignAccessToken("u-"+role, role, "shop-a")
		if err != nil {
			t.Fatalf("SignAccessToken(%s): %v", role, err)
		}
		if rec := h.doGet("/api/v1/seller/shell", tok); rec.Code != http.StatusForbidden {
			t.Fatalf("role %q GET /seller/shell: want 403, got %d (%s)", role, rec.Code, rec.Body.String())
		}
	}

	// 3. Seller without active shop_id -> 403 PERMISSION_DENIED
	noShopTok, _, _, err := h.authMgr.SignAccessToken("seller-noshop", "seller", "")
	if err != nil {
		t.Fatalf("SignAccessToken(seller no shop): %v", err)
	}
	if rec := h.doGet("/api/v1/seller/shell?shop_id=spoofed-shop", noShopTok); rec.Code != http.StatusForbidden {
		t.Fatalf("seller without shop_id: want 403, got %d (%s)", rec.Code, rec.Body.String())
	}
}

func TestSellerShellUsesClaimsShopIDForwardsUserJWTAndMatchesShopDTO(t *testing.T) {
	h := newShellTestHarness(t, 180)

	sellerTok, _, _, err := h.authMgr.SignAccessToken("seller-a", "seller", "shop-a")
	if err != nil {
		t.Fatalf("SignAccessToken: %v", err)
	}

	// Pass spoofed shop_id query parameter; gateway MUST strictly use JWT shop_id ("shop-a").
	rec := h.doGet("/api/v1/seller/shell?shop_id=victim-shop-b", sellerTok)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /seller/shell: want 200, got %d (%s)", rec.Code, rec.Body.String())
	}

	// Verify all 6 upstream RPC requests used JWT claims and forwarded the caller's Bearer token.
	wantAuth := "Bearer " + sellerTok
	checkAuthMD := func(name string, md metadata.MD) {
		t.Helper()
		if vals := md.Get(auth.MDAuthorization); len(vals) != 1 || vals[0] != wantAuth {
			t.Fatalf("%s did not forward caller Bearer JWT: got %v", name, vals)
		}
	}

	if h.user.lastGetShopReq == nil || h.user.lastGetShopReq.GetShopId() != "shop-a" {
		t.Fatalf("User.GetShop req mismatch: %+v", h.user.lastGetShopReq)
	}
	checkAuthMD("User.GetShop", h.user.lastGetShopMD)

	if h.user.lastGetSiteReq == nil || h.user.lastGetSiteReq.GetShopId() != "shop-a" {
		t.Fatalf("User.GetSiteDraft req mismatch: %+v", h.user.lastGetSiteReq)
	}
	checkAuthMD("User.GetSiteDraft", h.user.lastGetSiteMD)

	if h.order.lastListOrdersReq == nil ||
		h.order.lastListOrdersReq.GetShopId() != "shop-a" ||
		h.order.lastListOrdersReq.GetRoleScope() != "seller" ||
		!h.order.lastListOrdersReq.GetIncludeStatusCounts() ||
		h.order.lastListOrdersReq.GetPage() != 1 ||
		h.order.lastListOrdersReq.GetPageSize() != 20 {
		t.Fatalf("Order.ListOrders req mismatch: %+v", h.order.lastListOrdersReq)
	}
	checkAuthMD("Order.ListOrders", h.order.lastListOrdersMD)

	if h.order.lastListReturnsReq == nil ||
		h.order.lastListReturnsReq.GetRoleScope() != "seller" ||
		h.order.lastListReturnsReq.GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_PENDING ||
		h.order.lastListReturnsReq.GetPage() != 1 ||
		h.order.lastListReturnsReq.GetPageSize() != 1 {
		t.Fatalf("Order.ListReturnRequests req mismatch: %+v", h.order.lastListReturnsReq)
	}
	checkAuthMD("Order.ListReturnRequests", h.order.lastListReturnsMD)

	if h.chat.lastReq == nil ||
		h.chat.lastReq.GetScope() != "seller" ||
		h.chat.lastReq.GetShopId() != "shop-a" ||
		h.chat.lastReq.GetPage() != 1 ||
		h.chat.lastReq.GetPageSize() != 1 {
		t.Fatalf("Chat.ListConversations req mismatch: %+v", h.chat.lastReq)
	}
	checkAuthMD("Chat.ListConversations", h.chat.lastMD)

	if h.notif.lastReq == nil ||
		h.notif.lastReq.GetUserId() != "seller-a" ||
		!h.notif.lastReq.GetUnreadOnly() ||
		h.notif.lastReq.GetPage() != 1 ||
		h.notif.lastReq.GetPageSize() != 1 {
		t.Fatalf("Notification.ListNotifications req mismatch: %+v", h.notif.lastReq)
	}
	checkAuthMD("Notification.ListNotifications", h.notif.lastMD)

	// Verify response JSON payload and shop parity with GET /api/v1/seller/shop.
	var shellBody map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &shellBody); err != nil {
		t.Fatalf("decode /seller/shell: %v", err)
	}
	if _, hasDegraded := shellBody["degraded"]; hasDegraded {
		t.Fatalf("expected no degraded field on healthy response, got %v", shellBody["degraded"])
	}

	shopRec := h.doGet("/api/v1/seller/shop", sellerTok)
	if shopRec.Code != http.StatusOK {
		t.Fatalf("GET /seller/shop: want 200, got %d", shopRec.Code)
	}
	var shopEndpointBody map[string]any
	if err := json.Unmarshal(shopRec.Body.Bytes(), &shopEndpointBody); err != nil {
		t.Fatalf("decode /seller/shop: %v", err)
	}
	if !reflect.DeepEqual(shellBody["shop"], shopEndpointBody["shop"]) {
		t.Fatalf("shell shop DTO does not match /seller/shop:\n shell=%+v\n  shop=%+v", shellBody["shop"], shopEndpointBody["shop"])
	}

	var typed sellerShellResponseDTO
	if err := json.Unmarshal(rec.Body.Bytes(), &typed); err != nil {
		t.Fatalf("decode typed sellerShellResponseDTO: %v", err)
	}
	if typed.Orders == nil || typed.Orders.Total != 42 || len(typed.Orders.StatusCounts) != 3 || len(typed.Orders.Items) != 3 {
		t.Fatalf("unexpected orders payload: %+v", typed.Orders)
	}
	if typed.Orders.Items[0].Status != "CONFIRMED" || typed.Orders.Items[1].Status != "PREPARING" || typed.Orders.Items[2].Status != "DELIVERED" {
		t.Fatalf("unexpected orders item statuses: %+v", typed.Orders.Items)
	}
	if typed.PendingReturnsCount != 3 {
		t.Fatalf("want pending_returns_count=3, got %d", typed.PendingReturnsCount)
	}
	if typed.UnreadChatCount != 7 {
		t.Fatalf("want unread_chat_count=7, got %d", typed.UnreadChatCount)
	}
	if typed.UnreadNotificationsCount != 5 {
		t.Fatalf("want unread_notifications_count=5, got %d", typed.UnreadNotificationsCount)
	}
	if typed.Site == nil ||
		typed.Site.ID != "site-a" ||
		typed.Site.ShopID != "shop-a" ||
		typed.Site.Subdomain != "bach-dang" ||
		typed.Site.PrimaryHost != "bach-dang.nexusmart.localhost" ||
		typed.Site.Status != "PUBLISHED" {
		t.Fatalf("unexpected site payload: %+v", typed.Site)
	}
}

func TestSellerShellPartialFailureReturnsRemainingFields(t *testing.T) {
	cases := []struct {
		name         string
		mutate       func(*shellTestHarness)
		wantDegraded []string
		check        func(*testing.T, sellerShellResponseDTO)
	}{
		{
			name: "shop_unavailable",
			mutate: func(h *shellTestHarness) {
				h.user.shopErr = status.Error(codes.Unavailable, "user down")
			},
			wantDegraded: []string{"shop"},
			check: func(t *testing.T, got sellerShellResponseDTO) {
				if got.Shop != nil {
					t.Fatalf("expected nil shop on error, got %+v", got.Shop)
				}
				if got.Orders == nil || got.PendingReturnsCount != 3 || got.UnreadChatCount != 7 || got.UnreadNotificationsCount != 5 || got.Site == nil {
					t.Fatalf("expected remaining 5 sections populated, got %+v", got)
				}
			},
		},
		{
			name: "orders_unavailable",
			mutate: func(h *shellTestHarness) {
				h.order.ordersErr = status.Error(codes.DeadlineExceeded, "order timeout")
			},
			wantDegraded: []string{"orders"},
			check: func(t *testing.T, got sellerShellResponseDTO) {
				if got.Orders != nil {
					t.Fatalf("expected nil orders on error, got %+v", got.Orders)
				}
				if got.Shop == nil || got.PendingReturnsCount != 3 || got.UnreadChatCount != 7 || got.UnreadNotificationsCount != 5 || got.Site == nil {
					t.Fatalf("expected remaining 5 sections populated, got %+v", got)
				}
			},
		},
		{
			name: "returns_unavailable",
			mutate: func(h *shellTestHarness) {
				h.order.returnsErr = status.Error(codes.Internal, "returns error")
			},
			wantDegraded: []string{"returns"},
			check: func(t *testing.T, got sellerShellResponseDTO) {
				if got.PendingReturnsCount != 0 {
					t.Fatalf("expected pending_returns_count=0 on error, got %d", got.PendingReturnsCount)
				}
				if got.Shop == nil || got.Orders == nil || got.UnreadChatCount != 7 || got.UnreadNotificationsCount != 5 || got.Site == nil {
					t.Fatalf("expected remaining 5 sections populated, got %+v", got)
				}
			},
		},
		{
			name: "chat_unavailable",
			mutate: func(h *shellTestHarness) {
				h.chat.err = status.Error(codes.Unavailable, "chat down")
			},
			wantDegraded: []string{"chat"},
			check: func(t *testing.T, got sellerShellResponseDTO) {
				if got.UnreadChatCount != 0 {
					t.Fatalf("expected unread_chat_count=0 on error, got %d", got.UnreadChatCount)
				}
				if got.Shop == nil || got.Orders == nil || got.PendingReturnsCount != 3 || got.UnreadNotificationsCount != 5 || got.Site == nil {
					t.Fatalf("expected remaining 5 sections populated, got %+v", got)
				}
			},
		},
		{
			name: "site_unavailable",
			mutate: func(h *shellTestHarness) {
				h.user.siteErr = status.Error(codes.Unavailable, "site error")
			},
			wantDegraded: []string{"site"},
			check: func(t *testing.T, got sellerShellResponseDTO) {
				if got.Site != nil {
					t.Fatalf("expected nil site on error, got %+v", got.Site)
				}
				if got.Shop == nil || got.Orders == nil || got.PendingReturnsCount != 3 || got.UnreadChatCount != 7 || got.UnreadNotificationsCount != 5 {
					t.Fatalf("expected remaining 5 sections populated, got %+v", got)
				}
			},
		},
		{
			name: "site_not_found_is_normal_not_degraded",
			mutate: func(h *shellTestHarness) {
				h.user.siteErr = status.Error(codes.NotFound, "site not found")
			},
			wantDegraded: nil,
			check: func(t *testing.T, got sellerShellResponseDTO) {
				if got.Site != nil {
					t.Fatalf("expected nil site on NotFound, got %+v", got.Site)
				}
				if got.Shop == nil || got.Orders == nil || got.PendingReturnsCount != 3 || got.UnreadChatCount != 7 || got.UnreadNotificationsCount != 5 {
					t.Fatalf("expected remaining 5 sections populated, got %+v", got)
				}
			},
		},
		{
			name: "notifications_unavailable",
			mutate: func(h *shellTestHarness) {
				h.notif.err = status.Error(codes.Unavailable, "notification down")
			},
			wantDegraded: []string{"notifications"},
			check: func(t *testing.T, got sellerShellResponseDTO) {
				if got.UnreadNotificationsCount != 0 {
					t.Fatalf("expected unread_notifications_count=0 on error, got %d", got.UnreadNotificationsCount)
				}
				if got.Shop == nil || got.Orders == nil || got.PendingReturnsCount != 3 || got.UnreadChatCount != 7 || got.Site == nil {
					t.Fatalf("expected remaining 5 sections populated, got %+v", got)
				}
			},
		},
		{
			name: "notifications_nil_client",
			mutate: func(h *shellTestHarness) {
				h.clients.Notification = nil
			},
			wantDegraded: []string{"notifications"},
			check: func(t *testing.T, got sellerShellResponseDTO) {
				if got.UnreadNotificationsCount != 0 {
					t.Fatalf("expected unread_notifications_count=0 when client is nil, got %d", got.UnreadNotificationsCount)
				}
				if got.Shop == nil || got.Orders == nil || got.PendingReturnsCount != 3 || got.UnreadChatCount != 7 || got.Site == nil {
					t.Fatalf("expected remaining 5 sections populated, got %+v", got)
				}
			},
		},
		{
			name: "all_six_fail_gracefully",
			mutate: func(h *shellTestHarness) {
				h.user.shopErr = status.Error(codes.Unavailable, "down")
				h.order.ordersErr = status.Error(codes.Unavailable, "down")
				h.order.returnsErr = status.Error(codes.Unavailable, "down")
				h.chat.err = status.Error(codes.Unavailable, "down")
				h.user.siteErr = status.Error(codes.Unavailable, "down")
				h.notif.err = status.Error(codes.Unavailable, "down")
			},
			wantDegraded: []string{"shop", "orders", "returns", "chat", "site", "notifications"},
			check: func(t *testing.T, got sellerShellResponseDTO) {
				if got.Shop != nil || got.Orders != nil || got.PendingReturnsCount != 0 || got.UnreadChatCount != 0 || got.UnreadNotificationsCount != 0 || got.Site != nil {
					t.Fatalf("expected all default values when all upstreams fail, got %+v", got)
				}
			},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h := newShellTestHarness(t, 180)
			tc.mutate(h)

			tok, _, _, err := h.authMgr.SignAccessToken("seller-a", "seller", "shop-a")
			if err != nil {
				t.Fatalf("SignAccessToken: %v", err)
			}
			rec := h.doGet("/api/v1/seller/shell", tok)
			if rec.Code != http.StatusOK {
				t.Fatalf("want 200 on partial failure, got %d (%s)", rec.Code, rec.Body.String())
			}

			var got sellerShellResponseDTO
			if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
				t.Fatalf("decode response: %v", err)
			}
			if !reflect.DeepEqual(got.Degraded, tc.wantDegraded) {
				t.Fatalf("degraded mismatch: want %v, got %v", tc.wantDegraded, got.Degraded)
			}
			tc.check(t, got)
		})
	}
}

func TestSellerShellCountsAsSingleRateLimitRequest(t *testing.T) {
	h := newShellTestHarness(t, 2)

	tok, _, _, err := h.authMgr.SignAccessToken("seller-rl", "seller", "shop-a")
	if err != nil {
		t.Fatalf("SignAccessToken: %v", err)
	}

	if rec := h.doGet("/api/v1/seller/shell", tok); rec.Code != http.StatusOK {
		t.Fatalf("1st GET /seller/shell: want 200, got %d (%s)", rec.Code, rec.Body.String())
	}
	if rec := h.doGet("/api/v1/seller/shell", tok); rec.Code != http.StatusOK {
		t.Fatalf("2nd GET /seller/shell: want 200, got %d (%s)", rec.Code, rec.Body.String())
	}
	if rec := h.doGet("/api/v1/seller/shell", tok); rec.Code != http.StatusTooManyRequests {
		t.Fatalf("3rd GET /seller/shell with limit=2: want 429, got %d (%s)", rec.Code, rec.Body.String())
	}
	if got := h.rl.count("rl:user:seller-rl"); got != 3 {
		t.Fatalf("expected exactly 1 per-user rate limit hit per /seller/shell call (3 total), got %d", got)
	}
}

func TestSellerShellNotificationsUnreadCount(t *testing.T) {
	cases := []struct {
		name             string
		unreadCount      int64
		notifErr         error
		wantCount        int64
		wantDegraded     []string
		wantRequestCheck bool
	}{
		{
			name:             "positive_unread_count",
			unreadCount:      5,
			wantCount:        5,
			wantDegraded:     nil,
			wantRequestCheck: true,
		},
		{
			name:             "upstream_error_degrades_only_notifications",
			notifErr:         status.Error(codes.Unavailable, "notification down"),
			wantCount:        0,
			wantDegraded:     []string{"notifications"},
			wantRequestCheck: true,
		},
		{
			name:             "zero_unread_count",
			unreadCount:      0,
			wantCount:        0,
			wantDegraded:     nil,
			wantRequestCheck: true,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h := newShellTestHarness(t, 180)
			h.notif.resp = &notificationv1.ListNotificationsResponse{
				UnreadCount: tc.unreadCount,
				Total:       tc.unreadCount,
			}
			h.notif.err = tc.notifErr

			tok, _, _, err := h.authMgr.SignAccessToken("seller-a", "seller", "shop-a")
			if err != nil {
				t.Fatalf("SignAccessToken: %v", err)
			}

			rec := h.doGet("/api/v1/seller/shell", tok)
			if rec.Code != http.StatusOK {
				t.Fatalf("GET /seller/shell: want 200, got %d (%s)", rec.Code, rec.Body.String())
			}

			if tc.wantRequestCheck {
				if h.notif.lastReq == nil {
					t.Fatalf("expected Notification.ListNotifications to be called")
				}
				if h.notif.lastReq.GetUserId() != "seller-a" {
					t.Fatalf("want user_id=seller-a, got %q", h.notif.lastReq.GetUserId())
				}
				if !h.notif.lastReq.GetUnreadOnly() {
					t.Fatalf("want unread_only=true, got false")
				}
				if h.notif.lastReq.GetPage() != 1 || h.notif.lastReq.GetPageSize() != 1 {
					t.Fatalf("want page=1, page_size=1, got page=%d page_size=%d",
						h.notif.lastReq.GetPage(), h.notif.lastReq.GetPageSize())
				}
			}

			var raw map[string]any
			if err := json.Unmarshal(rec.Body.Bytes(), &raw); err != nil {
				t.Fatalf("decode raw json: %v", err)
			}
			if gotNum, ok := raw["unread_notifications_count"].(float64); !ok || int64(gotNum) != tc.wantCount {
				t.Fatalf("raw JSON unread_notifications_count: want %d, got %#v", tc.wantCount, raw["unread_notifications_count"])
			}

			var got sellerShellResponseDTO
			if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
				t.Fatalf("decode sellerShellResponseDTO: %v", err)
			}
			if got.UnreadNotificationsCount != tc.wantCount {
				t.Fatalf("UnreadNotificationsCount: want %d, got %d", tc.wantCount, got.UnreadNotificationsCount)
			}
			if !reflect.DeepEqual(got.Degraded, tc.wantDegraded) {
				t.Fatalf("Degraded: want %v, got %v", tc.wantDegraded, got.Degraded)
			}
			if got.Shop == nil || got.Orders == nil || got.PendingReturnsCount != 3 || got.UnreadChatCount != 7 || got.Site == nil {
				t.Fatalf("expected other sections to remain populated, got %+v", got)
			}
		})
	}
}
