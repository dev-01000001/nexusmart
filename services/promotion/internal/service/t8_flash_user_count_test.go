package service_test

import (
	"context"
	"io"
	"net"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/redis/go-redis/v9"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
	"google.golang.org/grpc/test/bufconn"
	"google.golang.org/protobuf/types/known/timestamppb"

	promotionv1 "github.com/nexusmart/core/gen/go/nexusmart/promotion/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/pkg/common/logger"
	"github.com/nexusmart/core/services/promotion/internal/domain"
	"github.com/nexusmart/core/services/promotion/internal/lua"
	"github.com/nexusmart/core/services/promotion/internal/service"
	"github.com/nexusmart/core/services/promotion/internal/store"
)

type t8CountingStore struct {
	store.Store
	usageBatchCalls atomic.Int64
	lastTargetCount atomic.Int64
}

func (s *t8CountingStore) GetUserUsageBatch(ctx context.Context, userID string, targets []store.UserUsageKey) (map[store.UserUsageKey]int32, error) {
	s.usageBatchCalls.Add(1)
	s.lastTargetCount.Store(int64(len(targets)))
	return s.Store.GetUserUsageBatch(ctx, userID, targets)
}

func indexFlashItems(sales []*promotionv1.FlashSale) map[string]*promotionv1.FlashSaleItem {
	out := make(map[string]*promotionv1.FlashSaleItem)
	for _, fs := range sales {
		for _, it := range fs.GetItems() {
			out[it.GetId()] = it
		}
	}
	return out
}

func TestT8_ListActiveFlashSales_UserUsedCountAndRemaining(t *testing.T) {
	mr := miniredis.RunT(t)
	rdb := redis.NewClient(&redis.Options{Addr: mr.Addr()})
	t.Cleanup(func() { _ = rdb.Close() })

	mem := store.NewMemoryStore()
	counting := &t8CountingStore{Store: mem}
	eng := lua.NewEngine(rdb)
	log := logger.New("promotion-t8-test", logger.WithWriter(io.Discard))
	svc := service.NewPromotionService(counting, eng, log)

	now := time.Date(2026, 12, 12, 14, 0, 0, 0, time.UTC)
	svc.SetClock(func() time.Time { return now })

	adminCtx := ctxWithRole("admin-t8", auth.RoleAdmin, "")
	sellerCtx := ctxWithRole("seller-t8", auth.RoleSeller, "shop-t8")
	buyerACtx := ctxWithRole("buyer-a", auth.RoleBuyer, "")
	buyerBCtx := ctxWithRole("buyer-b", auth.RoleBuyer, "")
	buyerOverCtx := ctxWithRole("buyer-over", auth.RoleBuyer, "")
	svcCtx := ctxWithService("order-service")

	// Create two active flash sale windows to verify batching across windows + items (no N+1).
	fs1, err := svc.CreateFlashSale(adminCtx, &promotionv1.CreateFlashSaleRequest{
		Name:     "Window 1",
		StartsAt: timestamppb.New(now.Add(-30 * time.Minute)),
		EndsAt:   timestamppb.New(now.Add(2 * time.Hour)),
	})
	if err != nil {
		t.Fatalf("create fs1: %v", err)
	}
	fs2, err := svc.CreateFlashSale(adminCtx, &promotionv1.CreateFlashSaleRequest{
		Name:     "Window 2",
		StartsAt: timestamppb.New(now.Add(-15 * time.Minute)),
		EndsAt:   timestamppb.New(now.Add(3 * time.Hour)),
	})
	if err != nil {
		t.Fatalf("create fs2: %v", err)
	}

	reg1, err := svc.RegisterFlashSaleItem(sellerCtx, &promotionv1.RegisterFlashSaleItemRequest{
		FlashSaleId:   fs1.GetFlashSale().GetId(),
		SkuId:         "sku-limit-2",
		FlashPriceVnd: 100000,
		TotalSlots:    10,
		PerUserLimit:  2,
	})
	if err != nil {
		t.Fatalf("register item1: %v", err)
	}
	if _, err := svc.ApproveFlashSaleItem(adminCtx, &promotionv1.ApproveFlashSaleItemRequest{
		ItemId: reg1.GetItem().GetId(), Approve: true,
	}); err != nil {
		t.Fatalf("approve item1: %v", err)
	}
	item1ID := reg1.GetItem().GetId()

	reg2, err := svc.RegisterFlashSaleItem(sellerCtx, &promotionv1.RegisterFlashSaleItemRequest{
		FlashSaleId:   fs2.GetFlashSale().GetId(),
		SkuId:         "sku-limit-3",
		FlashPriceVnd: 150000,
		TotalSlots:    10,
		PerUserLimit:  3,
	})
	if err != nil {
		t.Fatalf("register item2: %v", err)
	}
	if _, err := svc.ApproveFlashSaleItem(adminCtx, &promotionv1.ApproveFlashSaleItemRequest{
		ItemId: reg2.GetItem().GetId(), Approve: true,
	}); err != nil {
		t.Fatalf("approve item2: %v", err)
	}
	item2ID := reg2.GetItem().GetId()

	// Seed an unlimited item (per_user_limit == 0) directly in store and approve it.
	unlimItem, err := mem.RegisterFlashSaleItem(context.Background(), domain.FlashSaleItem{
		FlashSaleID:      fs2.GetFlashSale().GetId(),
		ShopID:           "shop-t8",
		SKUID:            "sku-unlimited",
		OriginalPriceVND: 300000,
		FlashPriceVND:    200000,
		TotalSlots:       10,
		PerUserLimit:     0,
	}, now)
	if err != nil {
		t.Fatalf("seed unlimited item: %v", err)
	}
	if _, err := svc.ApproveFlashSaleItem(adminCtx, &promotionv1.ApproveFlashSaleItemRequest{
		ItemId: unlimItem.ID, Approve: true,
	}); err != nil {
		t.Fatalf("approve unlimited item: %v", err)
	}
	itemUnlimID := unlimItem.ID

	// Buyer A reserves 2/2 of item1, 1/3 of item2, and 1 of itemUnlim.
	if _, err := svc.ReservePromotion(svcCtx, &promotionv1.ReservePromotionRequest{
		OrderId: "ord-t8-buyer-a",
		UserId:  "buyer-a",
		ShopItems: []*promotionv1.ShopDiscountInput{
			{
				ShopId: "shop-t8",
				Items: []*promotionv1.DiscountLineItem{
					{SkuId: "sku-limit-2", Quantity: 2, UnitPriceVnd: 200000, FlashSaleItemId: item1ID},
					{SkuId: "sku-limit-3", Quantity: 1, UnitPriceVnd: 250000, FlashSaleItemId: item2ID},
					{SkuId: "sku-unlimited", Quantity: 1, UnitPriceVnd: 300000, FlashSaleItemId: itemUnlimID},
				},
			},
		},
		FlashSaleItems: []*promotionv1.FlashSaleReservationItem{
			{FlashSaleItemId: item1ID, SkuId: "sku-limit-2", Quantity: 2, ShopId: "shop-t8"},
			{FlashSaleItemId: item2ID, SkuId: "sku-limit-3", Quantity: 1, ShopId: "shop-t8"},
			{FlashSaleItemId: itemUnlimID, SkuId: "sku-unlimited", Quantity: 1, ShopId: "shop-t8"},
		},
	}); err != nil {
		t.Fatalf("reserve buyer-a: %v", err)
	}

	// 1. Buyer A (used 2/2 on item1, 1/3 on item2, 1/unlimited on itemUnlim) — single batched query.
	counting.usageBatchCalls.Store(0)
	counting.lastTargetCount.Store(0)
	respA, err := svc.ListActiveFlashSales(buyerACtx, &promotionv1.ListActiveFlashSalesRequest{})
	if err != nil {
		t.Fatalf("ListActiveFlashSales(buyer-a): %v", err)
	}
	if calls := counting.usageBatchCalls.Load(); calls != 1 {
		t.Fatalf("buyer-a: expected exactly 1 batched GetUserUsageBatch call, got %d", calls)
	}
	if cnt := counting.lastTargetCount.Load(); cnt != 3 {
		t.Fatalf("buyer-a: expected 3 targets in single batch call, got %d", cnt)
	}
	itemsA := indexFlashItems(respA.GetFlashSales())
	if got := itemsA[item1ID]; got == nil || got.UserUsedCount == nil || *got.UserUsedCount != 2 || got.UserRemaining == nil || *got.UserRemaining != 0 {
		t.Fatalf("buyer-a item1 (2/2): want user_used_count=2 user_remaining=0, got used=%v rem=%v", got.UserUsedCount, got.UserRemaining)
	}
	if got := itemsA[item2ID]; got == nil || got.UserUsedCount == nil || *got.UserUsedCount != 1 || got.UserRemaining == nil || *got.UserRemaining != 2 {
		t.Fatalf("buyer-a item2 (1/3): want user_used_count=1 user_remaining=2, got used=%v rem=%v", got.UserUsedCount, got.UserRemaining)
	}
	if got := itemsA[itemUnlimID]; got == nil || got.UserUsedCount == nil || *got.UserUsedCount != 1 || got.UserRemaining != nil {
		t.Fatalf("buyer-a unlimited item: want user_used_count=1 user_remaining=nil, got used=%v rem=%v", got.UserUsedCount, got.UserRemaining)
	}

	// 2. Buyer A still sees authoritative usage from store after 120s Redis :user: TTL expires.
	mr.Del(lua.FlashUserKey(item1ID, "buyer-a"))
	mr.Del(lua.FlashUserKey(item2ID, "buyer-a"))
	mr.Del(lua.FlashUserKey(itemUnlimID, "buyer-a"))
	respAAfterTTL, err := svc.ListActiveFlashSales(buyerACtx, &promotionv1.ListActiveFlashSalesRequest{})
	if err != nil {
		t.Fatalf("ListActiveFlashSales(buyer-a after TTL): %v", err)
	}
	itemsAAfterTTL := indexFlashItems(respAAfterTTL.GetFlashSales())
	if got := itemsAAfterTTL[item1ID]; got == nil || got.UserUsedCount == nil || *got.UserUsedCount != 2 || got.UserRemaining == nil || *got.UserRemaining != 0 {
		t.Fatalf("buyer-a after Redis TTL expiry item1: want used=2 rem=0, got used=%v rem=%v", got.UserUsedCount, got.UserRemaining)
	}
	if got := itemsAAfterTTL[item2ID]; got == nil || got.UserUsedCount == nil || *got.UserUsedCount != 1 || got.UserRemaining == nil || *got.UserRemaining != 2 {
		t.Fatalf("buyer-a after Redis TTL expiry item2: want used=1 rem=2, got used=%v rem=%v", got.UserUsedCount, got.UserRemaining)
	}

	// 3. Buyer B (unused): item1 user_used_count=0, user_remaining=2; item2 user_remaining=3; unlimited nil.
	counting.usageBatchCalls.Store(0)
	respB, err := svc.ListActiveFlashSales(buyerBCtx, &promotionv1.ListActiveFlashSalesRequest{})
	if err != nil {
		t.Fatalf("ListActiveFlashSales(buyer-b): %v", err)
	}
	if calls := counting.usageBatchCalls.Load(); calls != 1 {
		t.Fatalf("buyer-b: expected 1 GetUserUsageBatch call, got %d", calls)
	}
	itemsB := indexFlashItems(respB.GetFlashSales())
	if got := itemsB[item1ID]; got == nil || got.UserUsedCount == nil || *got.UserUsedCount != 0 || got.UserRemaining == nil || *got.UserRemaining != 2 {
		t.Fatalf("buyer-b item1 (0/2): want used=0 rem=2, got used=%v rem=%v", got.UserUsedCount, got.UserRemaining)
	}
	if got := itemsB[item2ID]; got == nil || got.UserUsedCount == nil || *got.UserUsedCount != 0 || got.UserRemaining == nil || *got.UserRemaining != 3 {
		t.Fatalf("buyer-b item2 (0/3): want used=0 rem=3, got used=%v rem=%v", got.UserUsedCount, got.UserRemaining)
	}
	if got := itemsB[itemUnlimID]; got == nil || got.UserUsedCount == nil || *got.UserUsedCount != 0 || got.UserRemaining != nil {
		t.Fatalf("buyer-b unlimited item: want used=0 rem=nil, got used=%v rem=%v", got.UserUsedCount, got.UserRemaining)
	}

	// 4. Guest (unauthenticated): both fields nil and 0 GetUserUsageBatch calls.
	counting.usageBatchCalls.Store(0)
	respGuest, err := svc.ListActiveFlashSales(context.Background(), &promotionv1.ListActiveFlashSalesRequest{})
	if err != nil {
		t.Fatalf("ListActiveFlashSales(guest): %v", err)
	}
	if calls := counting.usageBatchCalls.Load(); calls != 0 {
		t.Fatalf("guest must not query GetUserUsageBatch, got %d calls", calls)
	}
	for id, it := range indexFlashItems(respGuest.GetFlashSales()) {
		if it.UserUsedCount != nil || it.UserRemaining != nil {
			t.Fatalf("guest item %s must omit user usage fields, got used=%v rem=%v", id, it.UserUsedCount, it.UserRemaining)
		}
	}

	// 5. Over-limit counter clamps user_remaining to 0 (never negative).
	if err := mr.Set(lua.FlashUserKey(item1ID, "buyer-over"), "5"); err != nil {
		t.Fatalf("set over-limit redis key: %v", err)
	}
	respOver, err := svc.ListActiveFlashSales(buyerOverCtx, &promotionv1.ListActiveFlashSalesRequest{})
	if err != nil {
		t.Fatalf("ListActiveFlashSales(buyer-over): %v", err)
	}
	if got := indexFlashItems(respOver.GetFlashSales())[item1ID]; got == nil || got.UserUsedCount == nil || *got.UserUsedCount != 5 || got.UserRemaining == nil || *got.UserRemaining != 0 {
		t.Fatalf("buyer-over item1 (5/2): want used=5 rem=0, got used=%v rem=%v", got.UserUsedCount, got.UserRemaining)
	}

	// 6. After order release, Buyer A's usage resets back to 0 and remaining back to per_user_limit.
	if _, err := svc.ReleasePromotion(svcCtx, &promotionv1.ReleasePromotionRequest{OrderId: "ord-t8-buyer-a"}); err != nil {
		t.Fatalf("release buyer-a order: %v", err)
	}
	respAAfterRel, err := svc.ListActiveFlashSales(buyerACtx, &promotionv1.ListActiveFlashSalesRequest{})
	if err != nil {
		t.Fatalf("ListActiveFlashSales(buyer-a after release): %v", err)
	}
	if got := indexFlashItems(respAAfterRel.GetFlashSales())[item1ID]; got == nil || got.UserUsedCount == nil || *got.UserUsedCount != 0 || got.UserRemaining == nil || *got.UserRemaining != 2 {
		t.Fatalf("buyer-a after release item1: want used=0 rem=2, got used=%v rem=%v", got.UserUsedCount, got.UserRemaining)
	}

	// 7. Seller/Admin listing RPCs (ListAllFlashSales) keep user usage fields nil.
	sellerAll, err := svc.ListAllFlashSales(sellerCtx, &promotionv1.ListAllFlashSalesRequest{})
	if err != nil {
		t.Fatalf("ListAllFlashSales(seller): %v", err)
	}
	for id, it := range indexFlashItems(sellerAll.GetFlashSales()) {
		if it.UserUsedCount != nil || it.UserRemaining != nil {
			t.Fatalf("ListAllFlashSales item %s must keep user usage nil, got used=%v rem=%v", id, it.UserUsedCount, it.UserRemaining)
		}
	}
}

func TestT8_ListActiveFlashSales_GRPCAuthClaimsOnly(t *testing.T) {
	users, err := authtest.NewManager("t8-flash-user-key", 15*time.Minute)
	if err != nil {
		t.Fatalf("new user manager: %v", err)
	}
	svcMgr, err := authtest.NewServiceManager("order-service", "t8-flash-svc-key", auth.ServiceTokenTTL)
	if err != nil {
		t.Fatalf("new service manager: %v", err)
	}

	mr := miniredis.RunT(t)
	rdb := redis.NewClient(&redis.Options{Addr: mr.Addr()})
	t.Cleanup(func() { _ = rdb.Close() })

	mem := store.NewMemoryStore()
	eng := lua.NewEngine(rdb)
	log := logger.New("promotion-t8-grpc-test", logger.WithWriter(io.Discard))
	promoSvc := service.NewPromotionService(mem, eng, log)

	now := time.Now().UTC()
	promoSvc.SetClock(func() time.Time { return now })

	lis := bufconn.Listen(1 << 20)
	gs := grpc.NewServer(grpc.ChainUnaryInterceptor(auth.GRPCUnaryServerInterceptor(users, svcMgr)))
	promotionv1.RegisterPromotionServiceServer(gs, promoSvc)
	go func() { _ = gs.Serve(lis) }()
	t.Cleanup(gs.Stop)

	conn, err := grpc.NewClient("passthrough:///bufnet",
		grpc.WithContextDialer(func(ctx context.Context, _ string) (net.Conn, error) { return lis.DialContext(ctx) }),
		grpc.WithTransportCredentials(insecure.NewCredentials()))
	if err != nil {
		t.Fatalf("dial bufconn: %v", err)
	}
	t.Cleanup(func() { _ = conn.Close() })
	client := promotionv1.NewPromotionServiceClient(conn)

	adminTok, _, _, _ := users.SignAccessToken("admin-1", auth.RoleAdmin, "")
	sellerTok, _, _, _ := users.SignAccessToken("seller-1", auth.RoleSeller, "shop-1")
	buyerATok, _, _, _ := users.SignAccessToken("buyer-a", auth.RoleBuyer, "")
	buyerBTok, _, _, _ := users.SignAccessToken("buyer-b", auth.RoleBuyer, "")
	svcTok, _ := svcMgr.SignServiceToken("order-service")

	md := func(kv ...string) context.Context {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		t.Cleanup(cancel)
		return metadata.NewOutgoingContext(ctx, metadata.Pairs(kv...))
	}
	bearer := func(tok string, kv ...string) context.Context {
		return md(append(kv, "authorization", "Bearer "+tok)...)
	}

	fsResp, err := client.CreateFlashSale(bearer(adminTok), &promotionv1.CreateFlashSaleRequest{
		Name:     "GRPC Flash",
		StartsAt: timestamppb.New(now.Add(-10 * time.Minute)),
		EndsAt:   timestamppb.New(now.Add(time.Hour)),
	})
	if err != nil {
		t.Fatalf("CreateFlashSale: %v", err)
	}
	regResp, err := client.RegisterFlashSaleItem(bearer(sellerTok), &promotionv1.RegisterFlashSaleItemRequest{
		FlashSaleId:   fsResp.GetFlashSale().GetId(),
		SkuId:         "sku-grpc-1",
		FlashPriceVnd: 100000,
		TotalSlots:    10,
		PerUserLimit:  2,
	})
	if err != nil {
		t.Fatalf("RegisterFlashSaleItem: %v", err)
	}
	itemID := regResp.GetItem().GetId()
	if _, err := client.ApproveFlashSaleItem(bearer(adminTok), &promotionv1.ApproveFlashSaleItemRequest{
		ItemId: itemID, Approve: true,
	}); err != nil {
		t.Fatalf("ApproveFlashSaleItem: %v", err)
	}

	// Buyer A uses 2/2.
	if _, err := client.ReservePromotion(bearer(svcTok), &promotionv1.ReservePromotionRequest{
		OrderId: "ord-grpc-a",
		UserId:  "buyer-a",
		ShopItems: []*promotionv1.ShopDiscountInput{
			{
				ShopId: "shop-1",
				Items: []*promotionv1.DiscountLineItem{
					{SkuId: "sku-grpc-1", Quantity: 2, UnitPriceVnd: 200000, FlashSaleItemId: itemID},
				},
			},
		},
		FlashSaleItems: []*promotionv1.FlashSaleReservationItem{
			{FlashSaleItemId: itemID, SkuId: "sku-grpc-1", Quantity: 2, ShopId: "shop-1"},
		},
	}); err != nil {
		t.Fatalf("ReservePromotion(buyer-a): %v", err)
	}

	// 1. Guest with forged x-user-id metadata must NOT receive user usage fields.
	guestResp, err := client.ListActiveFlashSales(md("x-user-id", "buyer-a"), &promotionv1.ListActiveFlashSalesRequest{})
	if err != nil {
		t.Fatalf("guest ListActiveFlashSales: %v", err)
	}
	if it := indexFlashItems(guestResp.GetFlashSales())[itemID]; it == nil || it.UserUsedCount != nil || it.UserRemaining != nil {
		t.Fatalf("guest with forged x-user-id must omit fields, got used=%v rem=%v", it.UserUsedCount, it.UserRemaining)
	}

	// 2. Buyer B with forged x-user-id=buyer-a must receive Buyer B's counts (0/2), not Buyer A's.
	bResp, err := client.ListActiveFlashSales(bearer(buyerBTok, "x-user-id", "buyer-a"), &promotionv1.ListActiveFlashSalesRequest{})
	if err != nil {
		t.Fatalf("buyer-b ListActiveFlashSales: %v", err)
	}
	if it := indexFlashItems(bResp.GetFlashSales())[itemID]; it == nil || it.UserUsedCount == nil || *it.UserUsedCount != 0 || it.UserRemaining == nil || *it.UserRemaining != 2 {
		t.Fatalf("buyer-b with forged x-user-id: want used=0 rem=2, got used=%v rem=%v", it.UserUsedCount, it.UserRemaining)
	}

	// 3. Buyer A with valid JWT receives Buyer A's counts (2/2 -> remaining=0).
	aResp, err := client.ListActiveFlashSales(bearer(buyerATok), &promotionv1.ListActiveFlashSalesRequest{})
	if err != nil {
		t.Fatalf("buyer-a ListActiveFlashSales: %v", err)
	}
	if it := indexFlashItems(aResp.GetFlashSales())[itemID]; it == nil || it.UserUsedCount == nil || *it.UserUsedCount != 2 || it.UserRemaining == nil || *it.UserRemaining != 0 {
		t.Fatalf("buyer-a: want used=2 rem=0, got used=%v rem=%v", it.UserUsedCount, it.UserRemaining)
	}

	// 4. Service token remains rejected by GRPCUnaryServerInterceptor.
	if _, err := client.ListActiveFlashSales(bearer(svcTok), &promotionv1.ListActiveFlashSalesRequest{}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("service token on ListActiveFlashSales: want PermissionDenied, got %v", err)
	}
}
