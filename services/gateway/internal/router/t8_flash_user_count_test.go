package router

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/metadata"
	"google.golang.org/protobuf/types/known/timestamppb"

	promotionv1 "github.com/nexusmart/core/gen/go/nexusmart/promotion/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/pkg/common/logger"
	"github.com/nexusmart/core/services/gateway/internal/clients"
)

type t8FlashPromotionStub struct {
	promotionv1.PromotionServiceClient
	authMgr *auth.Manager
	usage   map[string]map[string]int32 // userID -> itemID -> used count

	mu          sync.Mutex
	calls       int
	lastAuthMD  string
	lastUserSub string
}

func (p *t8FlashPromotionStub) ListActiveFlashSales(ctx context.Context, _ *promotionv1.ListActiveFlashSalesRequest, _ ...grpc.CallOption) (*promotionv1.ListActiveFlashSalesResponse, error) {
	var rawAuth, sub string
	if md, ok := metadata.FromOutgoingContext(ctx); ok {
		if vals := md.Get(auth.MDAuthorization); len(vals) > 0 {
			rawAuth = strings.TrimSpace(vals[0])
		}
	}
	if rawAuth != "" {
		claims, err := p.authMgr.VerifyAccessToken(rawAuth)
		if err != nil {
			return nil, err
		}
		sub = claims.UserID()
	}

	p.mu.Lock()
	p.calls++
	p.lastAuthMD = rawAuth
	p.lastUserSub = sub
	p.mu.Unlock()

	now := time.Date(2026, 12, 12, 14, 0, 0, 0, time.UTC)
	items := []*promotionv1.FlashSaleItem{
		{
			Id:               "fsi-limited",
			FlashSaleId:      "fs-1",
			ShopId:           "shop-1",
			SkuId:            "sku-1",
			OriginalPriceVnd: 200000,
			FlashPriceVnd:    100000,
			TotalSlots:       10,
			RemainingSlots:   8,
			PerUserLimit:     2,
			Status:           promotionv1.FlashSaleItemStatus_FLASH_SALE_ITEM_STATUS_APPROVED,
		},
		{
			Id:               "fsi-unlimited",
			FlashSaleId:      "fs-1",
			ShopId:           "shop-1",
			SkuId:            "sku-2",
			OriginalPriceVnd: 300000,
			FlashPriceVnd:    200000,
			TotalSlots:       10,
			RemainingSlots:   9,
			PerUserLimit:     0,
			Status:           promotionv1.FlashSaleItemStatus_FLASH_SALE_ITEM_STATUS_APPROVED,
		},
	}

	if sub != "" {
		for _, it := range items {
			used := p.usage[sub][it.GetId()]
			u := used
			it.UserUsedCount = &u
			if limit := it.GetPerUserLimit(); limit > 0 {
				rem := max(limit-used, 0)
				it.UserRemaining = &rem
			}
		}
	}

	return &promotionv1.ListActiveFlashSalesResponse{
		FlashSales: []*promotionv1.FlashSale{
			{
				Id:       "fs-1",
				Name:     "Flash T8",
				StartsAt: timestamppb.New(now.Add(-time.Hour)),
				EndsAt:   timestamppb.New(now.Add(time.Hour)),
				Status:   "ACTIVE",
				Items:    items,
			},
		},
	}, nil
}

func TestT8_GatewayListFlashSales_UserUsedCountAndRemaining(t *testing.T) {
	authMgr, err := authtest.NewManager("t8-gateway-flash-secret", 15*time.Minute)
	if err != nil {
		t.Fatalf("authtest.NewManager: %v", err)
	}
	stub := &t8FlashPromotionStub{
		authMgr: authMgr,
		usage: map[string]map[string]int32{
			"buyer-a": {
				"fsi-limited":   2,
				"fsi-unlimited": 1,
			},
			"buyer-b": {},
		},
	}
	h := New(Dependencies{
		Clients:     &clients.Clients{Promotion: stub, Timeout: 2 * time.Second},
		AuthManager: authMgr,
		Logger:      logger.New("gw-t8-test", logger.WithWriter(io.Discard)),
	})

	buyerATok, _, _, err := authMgr.SignAccessToken("buyer-a", auth.RoleBuyer, "")
	if err != nil {
		t.Fatalf("sign buyer-a: %v", err)
	}
	buyerBTok, _, _, err := authMgr.SignAccessToken("buyer-b", auth.RoleBuyer, "")
	if err != nil {
		t.Fatalf("sign buyer-b: %v", err)
	}

	decodeItems := func(t *testing.T, rec *httptest.ResponseRecorder) map[string]map[string]any {
		t.Helper()
		if rec.Code != http.StatusOK {
			t.Fatalf("want 200, got %d (%s)", rec.Code, rec.Body.String())
		}
		var payload struct {
			FlashSales []struct {
				ID    string           `json:"id"`
				Items []map[string]any `json:"items"`
			} `json:"flash_sales"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
			t.Fatalf("unmarshal response: %v (%s)", err, rec.Body.String())
		}
		if len(payload.FlashSales) != 1 {
			t.Fatalf("want 1 flash sale, got %d", len(payload.FlashSales))
		}
		byID := make(map[string]map[string]any, len(payload.FlashSales[0].Items))
		for _, item := range payload.FlashSales[0].Items {
			id, _ := item["id"].(string)
			byID[id] = item
		}
		return byID
	}

	doGet := func(path, token string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodGet, path, nil)
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	// 1. Buyer A (used 2/2): user_used_count=2, user_remaining=0 explicitly present in JSON;
	//    unlimited item: user_used_count=1, user_remaining omitted.
	itemsA := decodeItems(t, doGet("/api/v1/flash-sales", buyerATok))
	limA := itemsA["fsi-limited"]
	if v, ok := limA["user_used_count"]; !ok || v != float64(2) {
		t.Fatalf("buyer-a fsi-limited user_used_count: want 2 (present), got ok=%v val=%v", ok, v)
	}
	if v, ok := limA["user_remaining"]; !ok || v != float64(0) {
		t.Fatalf("buyer-a fsi-limited user_remaining: want 0 (present), got ok=%v val=%v", ok, v)
	}
	unlimA := itemsA["fsi-unlimited"]
	if v, ok := unlimA["user_used_count"]; !ok || v != float64(1) {
		t.Fatalf("buyer-a fsi-unlimited user_used_count: want 1 (present), got ok=%v val=%v", ok, v)
	}
	if _, ok := unlimA["user_remaining"]; ok {
		t.Fatalf("buyer-a fsi-unlimited user_remaining must be omitted when per_user_limit=0, got %v", unlimA["user_remaining"])
	}

	// 2. Buyer B (unused, even with spoofed ?user_id=buyer-a): user_used_count=0, user_remaining=2.
	itemsB := decodeItems(t, doGet("/api/v1/flash-sales?user_id=buyer-a", buyerBTok))
	if stub.lastUserSub != "buyer-b" {
		t.Fatalf("gateway must forward buyer-b JWT only, stub saw sub=%q", stub.lastUserSub)
	}
	limB := itemsB["fsi-limited"]
	if v, ok := limB["user_used_count"]; !ok || v != float64(0) {
		t.Fatalf("buyer-b fsi-limited user_used_count: want 0 (present), got ok=%v val=%v", ok, v)
	}
	if v, ok := limB["user_remaining"]; !ok || v != float64(2) {
		t.Fatalf("buyer-b fsi-limited user_remaining: want 2 (present), got ok=%v val=%v", ok, v)
	}
	unlimB := itemsB["fsi-unlimited"]
	if v, ok := unlimB["user_used_count"]; !ok || v != float64(0) {
		t.Fatalf("buyer-b fsi-unlimited user_used_count: want 0 (present), got ok=%v val=%v", ok, v)
	}
	if _, ok := unlimB["user_remaining"]; ok {
		t.Fatalf("buyer-b fsi-unlimited user_remaining must be omitted, got %v", unlimB["user_remaining"])
	}

	// 3. Guest (anonymous, even with spoofed ?user_id=buyer-a): neither field present in JSON.
	itemsGuest := decodeItems(t, doGet("/api/v1/flash-sales?user_id=buyer-a", ""))
	if stub.lastAuthMD != "" || stub.lastUserSub != "" {
		t.Fatalf("guest request must not forward authorization metadata, got auth=%q sub=%q", stub.lastAuthMD, stub.lastUserSub)
	}
	for id, item := range itemsGuest {
		if _, ok := item["user_used_count"]; ok {
			t.Fatalf("guest item %s must not contain user_used_count, got %v", id, item["user_used_count"])
		}
		if _, ok := item["user_remaining"]; ok {
			t.Fatalf("guest item %s must not contain user_remaining, got %v", id, item["user_remaining"])
		}
	}

	// 4. Invalid JWT must still be rejected with 401 before reaching promotion.
	beforeCalls := stub.calls
	recInvalid := doGet("/api/v1/flash-sales", "not-a-valid-jwt")
	if recInvalid.Code != http.StatusUnauthorized {
		t.Fatalf("invalid JWT: want 401, got %d (%s)", recInvalid.Code, recInvalid.Body.String())
	}
	if stub.calls != beforeCalls {
		t.Fatalf("invalid JWT must be rejected by middleware before calling Promotion")
	}
}
