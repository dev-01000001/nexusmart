package service

import (
	"context"
	"io"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	"github.com/nexusmart/core/pkg/common/logger"
	"github.com/nexusmart/core/services/order/internal/config"
	"github.com/nexusmart/core/services/order/migrations"
	"google.golang.org/grpc/codes"
)

// w2SeedOrder inserts one order (with its own checkout_group) at a fixed created_at.
func w2SeedOrder(t *testing.T, pool *pgxpool.Pool, id, buyerID, shopID, st string, total, refunded int64, createdAt time.Time, name, phone string) {
	t.Helper()
	ctx := context.Background()
	if _, err := pool.Exec(ctx, `
		INSERT INTO checkout_groups (id, buyer_id, idempotency_key, request_hash, status, payment_method, total_payable_vnd)
		VALUES ($1, $2, $3, 'h', 'COMPLETED', 'COD', $4)`, "grp-"+id, buyerID, "idem-"+id, total); err != nil {
		t.Fatalf("seed checkout_group %s: %v", id, err)
	}
	if _, err := pool.Exec(ctx, `
		INSERT INTO orders (id, order_code, checkout_group_id, buyer_id, shop_id, status, payment_method, subtotal_vnd,
		                    total_payable_vnd, refunded_vnd, shipping_address_json, created_at, updated_at)
		VALUES ($1, $2, $3, $4, $5, $6, 'COD', $7, $7, $8,
		        jsonb_build_object('recipient_name', $9::text, 'recipient_phone', $10::text, 'street_address', '12 Hàng Bạc'),
		        $11, $11)`,
		id, "NM-"+strings.ToUpper(id), "grp-"+id, buyerID, shopID, st, total, refunded, name, phone, createdAt); err != nil {
		t.Fatalf("seed order %s: %v", id, err)
	}
}

// w2SeedCustomers: shop-a has 3 customers, shop-b has buyer-1 (other name) and buyer-9.
//
//	buyer-1 "Lê Thu Hà" 0901234567: COMPLETED 200k, PENDING 100k, CANCELLED 150k, RETURNED 300k (refunded 300k),
//	        DELIVERED 500k partially refunded 120k → total_spent 200k + 380k = 580k, 5 orders, first t0, last t0+4h.
//	buyer-2 "Trần Minh" +84 912 888 999: COMPLETED 1.000k at t0+30m.
//	buyer-3 "Phạm An" 0377000111: COMPLETED 50k at t0-24h and t0+5h → 100k, 2 orders.
func w2SeedCustomers(t *testing.T, pool *pgxpool.Pool) time.Time {
	t.Helper()
	t0 := time.Date(2026, 11, 1, 3, 0, 0, 0, time.UTC)
	const hn, hp = "Lê Thu Hà", "0901234567"
	w2SeedOrder(t, pool, "a1", "buyer-1", "shop-a", "COMPLETED", 200000, 0, t0, hn, hp)
	w2SeedOrder(t, pool, "a2", "buyer-1", "shop-a", "PENDING", 100000, 0, t0.Add(time.Hour), hn, hp)
	w2SeedOrder(t, pool, "a3", "buyer-1", "shop-a", "CANCELLED", 150000, 0, t0.Add(2*time.Hour), hn, hp)
	w2SeedOrder(t, pool, "a4", "buyer-1", "shop-a", "RETURNED", 300000, 300000, t0.Add(3*time.Hour), hn, hp)
	w2SeedOrder(t, pool, "a5", "buyer-1", "shop-a", "DELIVERED", 500000, 120000, t0.Add(4*time.Hour), hn, hp)
	w2SeedOrder(t, pool, "b1", "buyer-2", "shop-a", "COMPLETED", 1000000, 0, t0.Add(30*time.Minute), "Trần Minh", "+84 912 888 999")
	w2SeedOrder(t, pool, "c1", "buyer-3", "shop-a", "COMPLETED", 50000, 0, t0.Add(-24*time.Hour), "Phạm An", "0377000111")
	w2SeedOrder(t, pool, "c2", "buyer-3", "shop-a", "COMPLETED", 50000, 0, t0.Add(5*time.Hour), "Phạm An", "0377000111")
	w2SeedOrder(t, pool, "x1", "buyer-1", "shop-b", "COMPLETED", 70000, 0, t0, "Hà Shop B", "0988777666")
	w2SeedOrder(t, pool, "x2", "buyer-9", "shop-b", "COMPLETED", 90000, 0, t0, "Khách B", "0911222333")
	return t0
}

func newW2CustomersPGService(t *testing.T) (*OrderService, *pgxpool.Pool) {
	t.Helper()
	pgStore, pool := openTempPostgresStoreForService(t)
	svc := NewOrderService(config.Config{}, pgStore, nil, logger.New("order-pg-w2-customers", logger.WithWriter(io.Discard)))
	return svc, pool
}

func w2BuyerIDs(cs []*orderv1.ShopCustomer) string {
	ids := make([]string, 0, len(cs))
	for _, c := range cs {
		ids = append(ids, c.GetBuyerId())
	}
	return strings.Join(ids, ",")
}

func TestPG_W2Customers_MigrationIdempotent(t *testing.T) {
	_, pool := newW2CustomersPGService(t)
	ctx := context.Background()
	sqlBytes, err := migrations.Files.ReadFile("0022_shop_customer_notes.sql")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, string(sqlBytes)); err != nil {
		t.Fatalf("re-running 0022 must be a no-op: %v", err)
	}
	for _, idx := range []string{"idx_orders_shop_buyer_created", "idx_shop_customer_notes_tags"} {
		var ok bool
		if err := pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = $1)`, idx).Scan(&ok); err != nil || !ok {
			t.Fatalf("index %s missing: %v %v", idx, ok, err)
		}
	}
	if _, err := pool.Exec(ctx, `INSERT INTO shop_customer_notes (shop_id, buyer_id, note) VALUES ('s', 'b', $1)`, strings.Repeat("ồ", 2001)); err == nil {
		t.Fatal("note > 2000 chars must violate CHECK")
	}
	tags := make([]string, 21)
	for i := range tags {
		tags[i] = string(rune('a' + i))
	}
	if _, err := pool.Exec(ctx, `INSERT INTO shop_customer_notes (shop_id, buyer_id, tags) VALUES ('s', 'b', $1)`, tags); err == nil {
		t.Fatal("> 20 tags must violate CHECK")
	}
}

func TestPG_W2Customers_ComputeOnReadAndDetail(t *testing.T) {
	svc, pool := newW2CustomersPGService(t)
	t0 := w2SeedCustomers(t, pool)
	seller := ctxWithUser("seller-a", "seller", "shop-a")

	res, err := svc.ListShopCustomers(seller, &orderv1.ListShopCustomersRequest{ShopId: "shop-b"}) // client shop ignored
	if err != nil {
		t.Fatal(err)
	}
	if res.GetTotal() != 3 || w2BuyerIDs(res.GetCustomers()) != "buyer-3,buyer-1,buyer-2" {
		t.Fatalf("default list: total=%d order=%s", res.GetTotal(), w2BuyerIDs(res.GetCustomers()))
	}
	c := res.GetCustomers()[1]
	if c.GetShopId() != "shop-a" || c.GetOrdersCount() != 5 || c.GetCompletedOrdersCount() != 1 || c.GetCancelledOrdersCount() != 1 ||
		c.GetReturnedOrdersCount() != 1 || c.GetTotalSpentVnd() != 580000 {
		t.Fatalf("buyer-1 aggregates: %+v", c)
	}
	if c.GetDisplayName() != "Lê Thu Hà" || c.GetPhoneMasked() != "090****567" || c.GetLastShippingAddress().GetRecipientPhone() != "090****567" ||
		c.GetLastOrderId() != "a5" || c.GetLastOrderCode() != "NM-A5" || c.GetLastOrderStatus() != orderv1.OrderStatus_ORDER_STATUS_DELIVERED {
		t.Fatalf("buyer-1 latest/PII: %+v", c)
	}
	if !c.GetFirstOrderAt().AsTime().Equal(t0) || !c.GetLastOrderAt().AsTime().Equal(t0.Add(4*time.Hour)) || c.GetNoteUpdatedAt() != nil || len(c.GetTags()) != 0 {
		t.Fatalf("buyer-1 timestamps/notes: %+v", c)
	}

	det, err := svc.GetShopCustomer(seller, &orderv1.GetShopCustomerRequest{BuyerId: "buyer-1", OrdersPageSize: 2})
	if err != nil {
		t.Fatal(err)
	}
	if det.GetOrdersTotal() != 5 || len(det.GetRecentOrders()) != 2 || det.GetRecentOrders()[0].GetOrderId() != "a5" ||
		det.GetRecentOrders()[0].GetRefundedVnd() != 120000 || det.GetRecentOrders()[1].GetOrderId() != "a4" ||
		det.GetCustomer().GetTotalSpentVnd() != 580000 {
		t.Fatalf("detail page 1: %+v", det)
	}
	det, err = svc.GetShopCustomer(seller, &orderv1.GetShopCustomerRequest{BuyerId: "buyer-1", OrdersPage: 3, OrdersPageSize: 2})
	if err != nil || len(det.GetRecentOrders()) != 1 || det.GetRecentOrders()[0].GetOrderId() != "a1" {
		t.Fatalf("detail page 3: %+v %v", det, err)
	}

	page2, err := svc.ListShopCustomers(seller, &orderv1.ListShopCustomersRequest{Page: 2, PageSize: 2})
	if err != nil || page2.GetTotal() != 3 || w2BuyerIDs(page2.GetCustomers()) != "buyer-2" {
		t.Fatalf("pagination: %v %v", page2, err)
	}
	empty, err := svc.ListShopCustomers(seller, &orderv1.ListShopCustomersRequest{Page: 9, PageSize: 2})
	if err != nil || empty.GetTotal() != 3 || len(empty.GetCustomers()) != 0 {
		t.Fatalf("page past end must keep total: %v %v", empty, err)
	}
	minSpent, _ := svc.ListShopCustomers(seller, &orderv1.ListShopCustomersRequest{MinSpentVnd: 500000})
	minOrders, _ := svc.ListShopCustomers(seller, &orderv1.ListShopCustomersRequest{MinOrders: 2})
	if w2BuyerIDs(minSpent.GetCustomers()) != "buyer-1,buyer-2" || w2BuyerIDs(minOrders.GetCustomers()) != "buyer-3,buyer-1" {
		t.Fatalf("min filters: spent=%s orders=%s", w2BuyerIDs(minSpent.GetCustomers()), w2BuyerIDs(minOrders.GetCustomers()))
	}
}

func TestPG_W2Customers_Sorts(t *testing.T) {
	svc, pool := newW2CustomersPGService(t)
	w2SeedCustomers(t, pool)
	seller := ctxWithUser("seller-a", "seller", "shop-a")
	for sortBy, want := range map[string]string{
		"":                  "buyer-3,buyer-1,buyer-2",
		"last_order_desc":   "buyer-3,buyer-1,buyer-2",
		"total_spent_desc":  "buyer-2,buyer-1,buyer-3",
		"orders_count_desc": "buyer-1,buyer-3,buyer-2",
		"first_order_desc":  "buyer-2,buyer-1,buyer-3",
	} {
		res, err := svc.ListShopCustomers(seller, &orderv1.ListShopCustomersRequest{SortBy: sortBy})
		if err != nil || w2BuyerIDs(res.GetCustomers()) != want {
			t.Fatalf("sort %q: got %s want %s (%v)", sortBy, w2BuyerIDs(res.GetCustomers()), want, err)
		}
	}
}

func TestPG_W2Customers_NotesTagsAndKeyword(t *testing.T) {
	svc, pool := newW2CustomersPGService(t)
	w2SeedCustomers(t, pool)
	seller := ctxWithUser("seller-a", "seller", "shop-a")

	upd, err := svc.UpdateShopCustomerCRM(seller, &orderv1.UpdateShopCustomerCRMRequest{
		BuyerId: "buyer-1", HasNote: true, Note: "Khách thân thiết", HasTags: true, Tags: []string{"VIP", " vip ", "Mua-Si"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if upd.GetCustomer().GetNote() != "Khách thân thiết" || strings.Join(upd.GetCustomer().GetTags(), ",") != "vip,mua-si" ||
		upd.GetCustomer().GetNoteUpdatedAt() == nil || upd.GetCustomer().GetPhoneMasked() != "090****567" {
		t.Fatalf("first upsert: %+v", upd.GetCustomer())
	}
	// Tags-only update keeps the note; note-only update keeps the tags.
	if _, err := svc.UpdateShopCustomerCRM(seller, &orderv1.UpdateShopCustomerCRMRequest{BuyerId: "buyer-1", HasTags: true, Tags: []string{"vip"}}); err != nil {
		t.Fatal(err)
	}
	upd, err = svc.UpdateShopCustomerCRM(seller, &orderv1.UpdateShopCustomerCRMRequest{BuyerId: "buyer-3", HasNote: true, Note: "Hay đổi địa chỉ"})
	if err != nil || len(upd.GetCustomer().GetTags()) != 0 {
		t.Fatalf("note-only upsert on new row: %+v %v", upd, err)
	}
	if _, err := svc.UpdateShopCustomerCRM(seller, &orderv1.UpdateShopCustomerCRMRequest{BuyerId: "buyer-3", HasTags: true, Tags: []string{"si"}}); err != nil {
		t.Fatal(err)
	}
	det, _ := svc.GetShopCustomer(seller, &orderv1.GetShopCustomerRequest{BuyerId: "buyer-1"})
	if det.GetCustomer().GetNote() != "Khách thân thiết" || strings.Join(det.GetCustomer().GetTags(), ",") != "vip" {
		t.Fatalf("partial update lost data: %+v", det.GetCustomer())
	}
	det3, _ := svc.GetShopCustomer(seller, &orderv1.GetShopCustomerRequest{BuyerId: "buyer-3"})
	if det3.GetCustomer().GetNote() != "Hay đổi địa chỉ" || strings.Join(det3.GetCustomer().GetTags(), ",") != "si" {
		t.Fatalf("buyer-3 note/tags: %+v", det3.GetCustomer())
	}

	vip, err := svc.ListShopCustomers(seller, &orderv1.ListShopCustomersRequest{Tag: "VIP"})
	if err != nil || vip.GetTotal() != 1 || w2BuyerIDs(vip.GetCustomers()) != "buyer-1" || strings.Join(vip.GetAvailableTags(), ",") != "si,vip" {
		t.Fatalf("tag filter: %v %v", vip, err)
	}

	for kw, want := range map[string]string{
		"thu hà": "buyer-1",
		"4567":   "buyer-1",
		"8999":   "buyer-2", // phone with +84 and spaces: digits only, last 4
		"phạm":   "buyer-3",
		"%":      "", // escaped wildcard matches nothing
		"_":      "",
		"9999":   "",
	} {
		res, err := svc.ListShopCustomers(seller, &orderv1.ListShopCustomersRequest{Keyword: kw})
		if err != nil || w2BuyerIDs(res.GetCustomers()) != want || res.GetTotal() != int64(len(res.GetCustomers())) {
			t.Fatalf("keyword %q: got %s want %s (%v)", kw, w2BuyerIDs(res.GetCustomers()), want, err)
		}
	}
	_, err = svc.ListShopCustomers(seller, &orderv1.ListShopCustomersRequest{Keyword: "0901234567"})
	requireCode(t, err, codes.InvalidArgument)
}

func TestPG_W2Customers_CrossShopIDOR(t *testing.T) {
	svc, pool := newW2CustomersPGService(t)
	w2SeedCustomers(t, pool)
	sellerB := ctxWithUser("seller-b", "seller", "shop-b")

	_, err := svc.GetShopCustomer(sellerB, &orderv1.GetShopCustomerRequest{ShopId: "shop-a", BuyerId: "buyer-2"})
	requireCode(t, err, codes.NotFound)
	_, err = svc.UpdateShopCustomerCRM(sellerB, &orderv1.UpdateShopCustomerCRMRequest{ShopId: "shop-a", BuyerId: "buyer-2", HasNote: true, Note: "x"})
	requireCode(t, err, codes.NotFound)
	_, err = svc.GetShopCustomer(sellerB, &orderv1.GetShopCustomerRequest{BuyerId: "never-bought"})
	requireCode(t, err, codes.NotFound)
	var n int
	if err := pool.QueryRow(context.Background(), `SELECT COUNT(*) FROM shop_customer_notes`).Scan(&n); err != nil || n != 0 {
		t.Fatalf("NotFound update must not write notes: n=%d err=%v", n, err)
	}

	// Seller B asking for shop-a still sees only its own view of buyer-1.
	det, err := svc.GetShopCustomer(sellerB, &orderv1.GetShopCustomerRequest{ShopId: "shop-a", BuyerId: "buyer-1"})
	if err != nil || det.GetCustomer().GetShopId() != "shop-b" || det.GetCustomer().GetOrdersCount() != 1 ||
		det.GetCustomer().GetDisplayName() != "Hà Shop B" || det.GetRecentOrders()[0].GetOrderId() != "x1" {
		t.Fatalf("shop-b view of buyer-1: %+v %v", det, err)
	}
	list, err := svc.ListShopCustomers(sellerB, &orderv1.ListShopCustomersRequest{ShopId: "shop-a"})
	if err != nil || list.GetTotal() != 2 || w2BuyerIDs(list.GetCustomers()) != "buyer-1,buyer-9" { // same last_order_at → buyer_id ASC
		t.Fatalf("shop-b list: %v %v", list, err)
	}

	// Staff orders.read reads any shop explicitly; cannot write.
	cskh := ctxWithUser("staff-1", "cskh", "")
	if res, err := svc.ListShopCustomers(cskh, &orderv1.ListShopCustomersRequest{ShopId: "shop-a"}); err != nil || res.GetTotal() != 3 {
		t.Fatalf("cskh list shop-a: %v %v", res, err)
	}
	_, err = svc.UpdateShopCustomerCRM(cskh, &orderv1.UpdateShopCustomerCRMRequest{ShopId: "shop-a", BuyerId: "buyer-1", HasNote: true})
	requireCode(t, err, codes.PermissionDenied)
}
