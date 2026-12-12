package router

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	chatv1 "github.com/nexusmart/core/gen/go/nexusmart/chat/v1"
	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/pkg/common/logger"
	"github.com/nexusmart/core/pkg/common/metrics"
	"github.com/nexusmart/core/pkg/common/telemetry"
	"github.com/nexusmart/core/services/gateway/internal/clients"
	"github.com/prometheus/client_golang/prometheus"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"
)

type t16FakeOrderClient struct {
	orderv1.OrderServiceClient

	mu             sync.Mutex
	customers      map[string]*orderv1.ShopCustomer // keyed by shop_id|buyer_id
	listErr        error
	listCalls      int
	lastListReq    *orderv1.ListShopCustomersRequest
	lastOutgoingMD metadata.MD
}

func (f *t16FakeOrderClient) ListShopCustomers(ctx context.Context, in *orderv1.ListShopCustomersRequest, _ ...grpc.CallOption) (*orderv1.ListShopCustomersResponse, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.listCalls++
	f.lastListReq = in
	f.lastOutgoingMD, _ = metadata.FromOutgoingContext(ctx)
	if f.listErr != nil {
		return nil, f.listErr
	}
	wantIDs := make(map[string]struct{}, len(in.GetBuyerIds()))
	for _, id := range in.GetBuyerIds() {
		wantIDs[id] = struct{}{}
	}
	var out []*orderv1.ShopCustomer
	for k, c := range f.customers {
		if !strings.HasPrefix(k, in.GetShopId()+"|") {
			continue
		}
		if len(wantIDs) > 0 {
			if _, ok := wantIDs[c.GetBuyerId()]; !ok {
				continue
			}
		}
		out = append(out, c)
	}
	return &orderv1.ListShopCustomersResponse{
		Customers: out,
		Total:     int64(len(out)),
	}, nil
}

func TestT16_SellerChatConversations_EnrichesBuyerNameFromOrder(t *testing.T) {
	shutdown, err := telemetry.Init(context.Background(), telemetry.Config{ServiceName: "gateway-t16-chat-test"})
	if err != nil {
		t.Fatalf("telemetry.Init: %v", err)
	}
	defer func() { _ = shutdown(context.Background()) }()

	authMgr, err := authtest.NewManager("t16-chat-buyer-name-secret", 15*time.Minute)
	if err != nil {
		t.Fatalf("auth.NewManager: %v", err)
	}
	sellerTok, _, _, _ := authMgr.SignAccessToken("seller-1", "seller", "shop-42")
	buyerTok, _, _, _ := authMgr.SignAccessToken("buyer-with-order", "buyer", "")

	now := timestamppb.New(time.Date(2026, 12, 12, 10, 0, 0, 0, time.UTC))
	chatMock := &fakeChatClient{
		conversations: map[string]*chatv1.Conversation{
			"conv-ordered": {
				Id:        "conv-ordered",
				BuyerId:   "buyer-with-order",
				ShopId:    "shop-42",
				SiteHost:  "shop42.nexusmart.local",
				CreatedAt: now,
				UpdatedAt: now,
			},
			"conv-new-buyer": {
				Id:        "conv-new-buyer",
				BuyerId:   "buyer-no-order",
				ShopId:    "shop-42",
				SiteHost:  "shop42.nexusmart.local",
				CreatedAt: now,
				UpdatedAt: now,
			},
		},
	}
	restore := setChatTestUpstream(chatMock, "")
	t.Cleanup(restore)

	orderMock := &t16FakeOrderClient{
		customers: map[string]*orderv1.ShopCustomer{
			"shop-42|buyer-with-order": {
				ShopId:      "shop-42",
				BuyerId:     "buyer-with-order",
				DisplayName: "Lê Thu Hà",
			},
			"shop-99|buyer-no-order": {
				ShopId:      "shop-99",
				BuyerId:     "buyer-no-order",
				DisplayName: "Tên Ở Shop Khác",
			},
		},
	}

	var logBuf bytes.Buffer
	log := logger.New("gateway-t16-chat-test", logger.WithWriter(&logBuf))
	reg := prometheus.NewRegistry()
	red := metrics.NewRED("gateway-t16-chat-test", reg)
	ops := metrics.NewOpsHandler("gateway-t16-chat-test", nil, reg)

	h := New(Dependencies{
		ServiceName: "gateway-t16-chat-test",
		Clients: &clients.Clients{
			Order:   orderMock,
			Timeout: 5 * time.Second,
		},
		AuthManager: authMgr,
		RED:         red,
		OpsHandler:  ops,
		Logger:      log,
	})

	// 1. Seller conversation list: 2 conversations (1 buyer with orders, 1 without).
	// Must call ListShopCustomers ONCE with the page's buyer_ids and the seller's Bearer JWT,
	// filling buyer_name only for the buyer who has orders at this shop.
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/v1/seller/chat/conversations?page=1&page_size=20", nil)
	req.Header.Set("Authorization", "Bearer "+sellerTok)
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on seller chat conversations, got %d (%s)", rec.Code, rec.Body.String())
	}
	if orderMock.listCalls != 1 {
		t.Fatalf("expected exactly 1 ListShopCustomers call for the page, got %d", orderMock.listCalls)
	}
	if orderMock.lastListReq == nil {
		t.Fatal("expected ListShopCustomers request to be recorded")
	}
	gotBuyerIDs := append([]string(nil), orderMock.lastListReq.GetBuyerIds()...)
	sort.Strings(gotBuyerIDs)
	if strings.Join(gotBuyerIDs, ",") != "buyer-no-order,buyer-with-order" {
		t.Fatalf("unexpected buyer_ids sent to order: %v", gotBuyerIDs)
	}
	if orderMock.lastListReq.GetPage() != 1 || orderMock.lastListReq.GetPageSize() < 2 {
		t.Fatalf("expected page=1 and page_size>=2 for batch lookup, got page=%d page_size=%d",
			orderMock.lastListReq.GetPage(), orderMock.lastListReq.GetPageSize())
	}
	if authVals := orderMock.lastOutgoingMD.Get(auth.MDAuthorization); len(authVals) == 0 || authVals[0] != "Bearer "+sellerTok {
		t.Fatalf("expected seller Bearer JWT forwarded to order, got %+v", orderMock.lastOutgoingMD)
	}

	var rawResp struct {
		Items []map[string]any `json:"items"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &rawResp); err != nil {
		t.Fatalf("unmarshal response: %v", err)
	}
	if len(rawResp.Items) != 2 {
		t.Fatalf("expected 2 conversations, got %d", len(rawResp.Items))
	}
	byConvID := make(map[string]map[string]any, len(rawResp.Items))
	for _, it := range rawResp.Items {
		id, _ := it["id"].(string)
		byConvID[id] = it
	}
	if gotName, _ := byConvID["conv-ordered"]["buyer_name"].(string); gotName != "Lê Thu Hà" {
		t.Fatalf("conv-ordered: want buyer_name=%q, got %#v", "Lê Thu Hà", byConvID["conv-ordered"]["buyer_name"])
	}
	if rawName, exists := byConvID["conv-new-buyer"]["buyer_name"]; exists && rawName != "" {
		t.Fatalf("conv-new-buyer (never ordered at shop): must not have buyer_name, got %#v", rawName)
	}

	// 2. When order service errors, handler logs WARN and still returns 200 without buyer_name.
	logBuf.Reset()
	orderMock.listErr = status.Error(codes.Unavailable, "order service down")
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodGet, "/api/v1/seller/chat/conversations", nil)
	req.Header.Set("Authorization", "Bearer "+sellerTok)
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 when order service fails, got %d (%s)", rec.Code, rec.Body.String())
	}
	var degradedResp struct {
		Items []map[string]any `json:"items"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &degradedResp); err != nil {
		t.Fatalf("unmarshal degraded response: %v", err)
	}
	if len(degradedResp.Items) != 2 {
		t.Fatalf("expected 2 conversations on order error, got %d", len(degradedResp.Items))
	}
	for _, it := range degradedResp.Items {
		if rawName, exists := it["buyer_name"]; exists && rawName != "" {
			t.Fatalf("expected empty/omitted buyer_name when order fails, got %#v on %v", rawName, it["id"])
		}
	}
	if !strings.Contains(logBuf.String(), `"level":"WARN"`) {
		t.Fatalf("expected WARN log entry when order lookup fails, got log: %s", logBuf.String())
	}

	// 3. GET /api/v1/chat/conversations?scope=seller also enriches buyer_name for seller callers.
	orderMock.listErr = nil
	callsBefore := orderMock.listCalls
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodGet, "/api/v1/chat/conversations?scope=seller", nil)
	req.Header.Set("Authorization", "Bearer "+sellerTok)
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on scope=seller chat conversations, got %d (%s)", rec.Code, rec.Body.String())
	}
	if orderMock.listCalls != callsBefore+1 {
		t.Fatalf("expected 1 ListShopCustomers call for scope=seller, got delta=%d", orderMock.listCalls-callsBefore)
	}
	var scopeSellerResp struct {
		Items []map[string]any `json:"items"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &scopeSellerResp); err != nil {
		t.Fatalf("unmarshal scope=seller response: %v", err)
	}
	byConvID = make(map[string]map[string]any, len(scopeSellerResp.Items))
	for _, it := range scopeSellerResp.Items {
		id, _ := it["id"].(string)
		byConvID[id] = it
	}
	if gotName, _ := byConvID["conv-ordered"]["buyer_name"].(string); gotName != "Lê Thu Hà" {
		t.Fatalf("scope=seller conv-ordered: want buyer_name=%q, got %#v", "Lê Thu Hà", byConvID["conv-ordered"]["buyer_name"])
	}

	// 4. Buyer API (scope=buyer) must NOT call Order.ListShopCustomers and must NOT include buyer_name.
	callsBefore = orderMock.listCalls
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodGet, "/api/v1/chat/conversations?scope=buyer", nil)
	req.Header.Set("Authorization", "Bearer "+buyerTok)
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on buyer chat conversations, got %d (%s)", rec.Code, rec.Body.String())
	}
	if orderMock.listCalls != callsBefore {
		t.Fatalf("buyer API must not call Order.ListShopCustomers, got %d extra calls", orderMock.listCalls-callsBefore)
	}
	if strings.Contains(rec.Body.String(), `"buyer_name"`) {
		t.Fatalf("buyer API response must not include buyer_name field: %s", rec.Body.String())
	}

	// 5. Empty seller conversation list must NOT call Order.ListShopCustomers.
	chatMock.conversations = map[string]*chatv1.Conversation{}
	callsBefore = orderMock.listCalls
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodGet, "/api/v1/seller/chat/conversations", nil)
	req.Header.Set("Authorization", "Bearer "+sellerTok)
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on empty seller chat list, got %d (%s)", rec.Code, rec.Body.String())
	}
	if orderMock.listCalls != callsBefore {
		t.Fatalf("empty seller chat list must not call Order.ListShopCustomers, got %d extra calls", orderMock.listCalls-callsBefore)
	}
}
