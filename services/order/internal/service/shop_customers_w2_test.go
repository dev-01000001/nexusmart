package service

import (
	"context"
	"io"
	"strings"
	"testing"
	"time"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	"github.com/nexusmart/core/pkg/common/logger"
	"github.com/nexusmart/core/services/order/internal/config"
	"github.com/nexusmart/core/services/order/internal/db"
	"github.com/nexusmart/core/services/order/internal/store"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

// fakeCustomerStore wraps MemoryStore with canned CRM customer rows keyed by shop_id|buyer_id.
type fakeCustomerStore struct {
	*store.MemoryStore
	rows        map[string]store.ShopCustomerRow
	lastList    db.ListShopCustomersParams
	lastOrders  db.ListShopCustomerOrdersParams
	lastUpsert  db.UpsertShopCustomerNotesParams
	upsertCalls int
}

func (f *fakeCustomerStore) ListShopCustomers(_ context.Context, arg db.ListShopCustomersParams) ([]store.ShopCustomerRow, int64, []string, error) {
	f.lastList = arg
	var out []store.ShopCustomerRow
	for k, r := range f.rows {
		if strings.HasPrefix(k, arg.ShopID+"|") {
			out = append(out, r)
		}
	}
	return out, int64(len(out)), []string{"vip"}, nil
}

func (f *fakeCustomerStore) GetShopCustomer(_ context.Context, shopID, buyerID string) (store.ShopCustomerRow, error) {
	r, ok := f.rows[shopID+"|"+buyerID]
	if !ok {
		return store.ShopCustomerRow{}, store.ErrNotFound
	}
	return r, nil
}

func (f *fakeCustomerStore) ListShopCustomerOrders(_ context.Context, arg db.ListShopCustomerOrdersParams) ([]db.ListShopCustomerOrdersRow, error) {
	f.lastOrders = arg
	return []db.ListShopCustomerOrdersRow{{ID: "o1", OrderCode: "NM-1", Status: "COMPLETED", TotalPayableVND: 1000, RefundedVND: 100, CreatedAt: time.Unix(1, 0)}}, nil
}

func (f *fakeCustomerStore) UpsertShopCustomerNotes(_ context.Context, arg db.UpsertShopCustomerNotesParams) error {
	f.upsertCalls++
	f.lastUpsert = arg
	k := arg.ShopID + "|" + arg.BuyerID
	r, ok := f.rows[k]
	if !ok {
		return store.ErrNotFound
	}
	if arg.SetNote {
		r.Note = arg.Note
	}
	if arg.SetTags {
		r.Tags = arg.Tags
	}
	f.rows[k] = r
	return nil
}

func newShopCustomerTestService(t *testing.T) (*OrderService, *fakeCustomerStore) {
	t.Helper()
	fake := &fakeCustomerStore{
		MemoryStore: store.NewMemoryStore(),
		rows: map[string]store.ShopCustomerRow{
			"shop-a|buyer-1": {
				BuyerID: "buyer-1", OrdersCount: 5, TotalSpentVnd: 580000, LastOrderID: "o5", LastOrderStatus: "DELIVERED",
				ShippingAddressJSON: []byte(`{"recipient_name":"Lê Thu Hà","recipient_phone":"0901234567","province_code":"01"}`),
			},
		},
	}
	svc := NewOrderService(config.Config{}, fake, nil, logger.New("order-w2-customers", logger.WithWriter(io.Discard)))
	return svc, fake
}

func requireCode(t *testing.T, err error, want codes.Code) {
	t.Helper()
	if got := status.Code(err); got != want {
		t.Fatalf("want %v, got %v (%v)", want, got, err)
	}
}

func TestW2Customers_ParseKeyword(t *testing.T) {
	cases := []struct {
		in, pattern, last4 string
		code               codes.Code
	}{
		{in: "", pattern: "", last4: ""},
		{in: "  Thu Hà ", pattern: "%Thu Hà%"},
		{in: "50%_off", pattern: `%50\%\_off%`},
		{in: "4567", pattern: "%4567%", last4: "4567"},
		{in: "456", pattern: "%456%"},
		{in: "0901234567", code: codes.InvalidArgument},
		{in: "+84 901 234 567", code: codes.InvalidArgument},
		{in: "090-12", code: codes.InvalidArgument},
		{in: "45 67", pattern: "%45 67%"}, // 4 digits with separator: name match only, not phone suffix
		{in: strings.Repeat("a", 101), code: codes.InvalidArgument},
		{in: strings.Repeat("ữ", 100), pattern: "%" + strings.Repeat("ữ", 100) + "%"},
		{in: "a\x00b", code: codes.InvalidArgument},
	}
	for _, tc := range cases {
		pattern, last4, err := parseShopCustomerKeyword(tc.in)
		if tc.code != codes.OK {
			requireCode(t, err, tc.code)
			continue
		}
		if err != nil || pattern != tc.pattern || last4 != tc.last4 {
			t.Fatalf("%q: got (%q,%q,%v), want (%q,%q)", tc.in, pattern, last4, err, tc.pattern, tc.last4)
		}
	}
}

func TestW2Customers_NormalizeTagsAndNote(t *testing.T) {
	tags, err := normalizeShopCustomerTags([]string{" VIP ", "vip", "Mua-Sỉ", "mua-sỉ"})
	if err != nil || strings.Join(tags, ",") != "vip,mua-sỉ" {
		t.Fatalf("dedup/lowercase: got %v %v", tags, err)
	}
	if tags, err := normalizeShopCustomerTags(nil); err != nil || tags == nil || len(tags) != 0 {
		t.Fatalf("empty tags must be non-nil empty slice, got %#v %v", tags, err)
	}
	_, err = normalizeShopCustomerTags([]string{"   "})
	requireCode(t, err, codes.InvalidArgument)
	_, err = normalizeShopCustomerTags([]string{strings.Repeat("ê", 33)})
	requireCode(t, err, codes.InvalidArgument)
	if _, err := normalizeShopCustomerTags([]string{strings.Repeat("ê", 32)}); err != nil {
		t.Fatalf("32-rune tag must pass: %v", err)
	}
	_, err = normalizeShopCustomerTags([]string{"a\x00"})
	requireCode(t, err, codes.InvalidArgument)
	many := make([]string, 0, 25)
	for i := 0; i < 21; i++ {
		many = append(many, "t"+string(rune('a'+i)))
	}
	_, err = normalizeShopCustomerTags(many)
	requireCode(t, err, codes.InvalidArgument)
	if _, err := normalizeShopCustomerTags(append(many[:20:20], "TA", "ta")); err != nil {
		t.Fatalf("20 distinct tags after dedup must pass: %v", err)
	}

	if _, err := validateShopCustomerNote(strings.Repeat("ồ", 2000)); err != nil {
		t.Fatalf("2000-rune note must pass: %v", err)
	}
	_, err = validateShopCustomerNote(strings.Repeat("ồ", 2001))
	requireCode(t, err, codes.InvalidArgument)
	_, err = validateShopCustomerNote("ghi\x00chú")
	requireCode(t, err, codes.InvalidArgument)
}

func TestW2Customers_ListParamsValidation(t *testing.T) {
	p, err := buildListShopCustomersParams("shop-a", &orderv1.ListShopCustomersRequest{Tag: " VIP ", Page: 3, PageSize: 500})
	if err != nil {
		t.Fatal(err)
	}
	if p.Tag != "vip" || p.SortBy != shopCustomerDefaultSort || p.PageLimit != 100 || p.PageOffset != 200 || p.ShopID != "shop-a" {
		t.Fatalf("unexpected params %+v", p)
	}
	p, _ = buildListShopCustomersParams("shop-a", &orderv1.ListShopCustomersRequest{})
	if p.PageLimit != 20 || p.PageOffset != 0 {
		t.Fatalf("default paging %+v", p)
	}
	for _, sortBy := range []string{"total_spent_desc", "orders_count_desc", "first_order_desc", "last_order_desc"} {
		if _, err := buildListShopCustomersParams("s", &orderv1.ListShopCustomersRequest{SortBy: sortBy}); err != nil {
			t.Fatalf("sort %s: %v", sortBy, err)
		}
	}
	for _, req := range []*orderv1.ListShopCustomersRequest{
		{SortBy: "name_asc"},
		{MinSpentVnd: -1},
		{MinOrders: -1},
		{Tag: strings.Repeat("x", 33)},
		{Keyword: "0901234567"},
	} {
		_, err := buildListShopCustomersParams("s", req)
		requireCode(t, err, codes.InvalidArgument)
	}
	_, size, off := shopCustomerPage(2, 999, shopCustomerOrdersDefaultPageSize, shopCustomerOrdersMaxPageSize)
	if size != 50 || off != 50 {
		t.Fatalf("orders page cap: size=%d off=%d", size, off)
	}
}

func TestW2Customers_MaskPhone(t *testing.T) {
	r := store.ShopCustomerRow{
		BuyerID: "b", ShippingAddressJSON: []byte(`{"recipient_name":"An","recipient_phone":"0901234567","street_address":"1 Lê Lợi"}`),
		Tags: []string{"vip"},
	}
	c := shopCustomerToProto("shop-a", r)
	if c.GetPhoneMasked() != "090****567" || c.GetLastShippingAddress().GetRecipientPhone() != "090****567" {
		t.Fatalf("phone not masked: %q / %q", c.GetPhoneMasked(), c.GetLastShippingAddress().GetRecipientPhone())
	}
	if c.GetDisplayName() != "An" || c.GetLastShippingAddress().GetStreetAddress() != "1 Lê Lợi" || c.GetNoteUpdatedAt() != nil {
		t.Fatalf("unexpected mapping %+v", c)
	}
	if got := shopCustomerToProto("s", store.ShopCustomerRow{}).GetPhoneMasked(); got != "" {
		t.Fatalf("empty phone must stay empty, got %q", got)
	}
}

func TestW2Customers_Permissions(t *testing.T) {
	svc, fake := newShopCustomerTestService(t)
	seller := ctxWithUser("seller-a", "seller", "shop-a")
	sellerB := ctxWithUser("seller-b", "seller", "shop-b")
	cskh := ctxWithUser("staff-1", "cskh", "")
	moderator := ctxWithUser("staff-2", "moderator", "") // no orders.read
	buyer := ctxWithUser("buyer-1", "buyer", "")
	admin := ctxWithUser("admin-1", "admin", "")

	_, err := svc.ListShopCustomers(context.Background(), &orderv1.ListShopCustomersRequest{})
	requireCode(t, err, codes.Unauthenticated)

	// Seller: client shop_id ignored, claims shop used.
	res, err := svc.ListShopCustomers(seller, &orderv1.ListShopCustomersRequest{ShopId: "shop-b"})
	if err != nil || fake.lastList.ShopID != "shop-a" || len(res.GetCustomers()) != 1 || res.GetAvailableTags()[0] != "vip" {
		t.Fatalf("seller scoping: res=%v err=%v shop=%q", res, err, fake.lastList.ShopID)
	}
	if res.GetCustomers()[0].GetPhoneMasked() != "090****567" || res.GetCustomers()[0].GetShopId() != "shop-a" {
		t.Fatalf("list must mask phone: %+v", res.GetCustomers()[0])
	}

	// Staff with orders.read must pass shop_id.
	_, err = svc.ListShopCustomers(cskh, &orderv1.ListShopCustomersRequest{})
	requireCode(t, err, codes.InvalidArgument)
	if _, err := svc.ListShopCustomers(cskh, &orderv1.ListShopCustomersRequest{ShopId: "shop-a"}); err != nil || fake.lastList.ShopID != "shop-a" {
		t.Fatalf("cskh list: %v", err)
	}
	if _, err := svc.GetShopCustomer(admin, &orderv1.GetShopCustomerRequest{ShopId: "shop-a", BuyerId: "buyer-1"}); err != nil {
		t.Fatalf("admin get: %v", err)
	}
	for _, ctx := range []context.Context{moderator, buyer, ctxWithService("payment")} {
		_, err = svc.ListShopCustomers(ctx, &orderv1.ListShopCustomersRequest{ShopId: "shop-a"})
		requireCode(t, err, codes.PermissionDenied)
	}

	// Get: other shop's buyer is NotFound (no cross-shop probing), even when seller B passes shop-a.
	_, err = svc.GetShopCustomer(sellerB, &orderv1.GetShopCustomerRequest{ShopId: "shop-a", BuyerId: "buyer-1"})
	requireCode(t, err, codes.NotFound)
	_, err = svc.GetShopCustomer(seller, &orderv1.GetShopCustomerRequest{})
	requireCode(t, err, codes.InvalidArgument)
	got, err := svc.GetShopCustomer(seller, &orderv1.GetShopCustomerRequest{BuyerId: "buyer-1", OrdersPage: 2, OrdersPageSize: 80})
	if err != nil {
		t.Fatal(err)
	}
	if fake.lastOrders.PageLimit != 50 || fake.lastOrders.PageOffset != 50 || got.GetOrdersTotal() != 5 ||
		got.GetRecentOrders()[0].GetRefundedVnd() != 100 || got.GetCustomer().GetLastShippingAddress().GetRecipientPhone() != "090****567" {
		t.Fatalf("get detail: %+v orders=%+v", got, fake.lastOrders)
	}

	// Update: only the owning seller.
	for _, ctx := range []context.Context{cskh, admin, buyer, ctxWithService("payment")} {
		_, err = svc.UpdateShopCustomerCRM(ctx, &orderv1.UpdateShopCustomerCRMRequest{ShopId: "shop-a", BuyerId: "buyer-1", HasNote: true})
		requireCode(t, err, codes.PermissionDenied)
	}
	_, err = svc.UpdateShopCustomerCRM(sellerB, &orderv1.UpdateShopCustomerCRMRequest{ShopId: "shop-a", BuyerId: "buyer-1", HasNote: true, Note: "x"})
	requireCode(t, err, codes.NotFound)
	_, err = svc.UpdateShopCustomerCRM(seller, &orderv1.UpdateShopCustomerCRMRequest{BuyerId: "buyer-1"})
	requireCode(t, err, codes.InvalidArgument)
	calls := fake.upsertCalls
	_, err = svc.UpdateShopCustomerCRM(seller, &orderv1.UpdateShopCustomerCRMRequest{BuyerId: "buyer-1", HasNote: true, Note: strings.Repeat("a", 2001)})
	requireCode(t, err, codes.InvalidArgument)
	if fake.upsertCalls != calls {
		t.Fatal("invalid note must not reach the store")
	}
	upd, err := svc.UpdateShopCustomerCRM(seller, &orderv1.UpdateShopCustomerCRMRequest{
		ShopId: "shop-b", BuyerId: "buyer-1", HasTags: true, Tags: []string{"VIP", " vip "},
	})
	if err != nil || fake.lastUpsert.ShopID != "shop-a" || fake.lastUpsert.SetNote || !fake.lastUpsert.SetTags ||
		strings.Join(upd.GetCustomer().GetTags(), ",") != "vip" {
		t.Fatalf("update tags: upd=%v err=%v params=%+v", upd, err, fake.lastUpsert)
	}
}

func TestW2Customers_MemoryStore(t *testing.T) {
	h := newTestHarness()
	seller := ctxWithUser("seller-a", "seller", "shop-a")
	res, err := h.svc.ListShopCustomers(seller, &orderv1.ListShopCustomersRequest{})
	if err != nil {
		t.Fatalf("ListShopCustomers on MemoryStore: unexpected %v", err)
	}
	if res.GetTotal() != 0 || len(res.GetCustomers()) != 0 || len(res.GetAvailableTags()) != 0 {
		t.Fatalf("ListShopCustomers on MemoryStore: want empty, got %+v", res)
	}
	_, err = h.svc.GetShopCustomer(seller, &orderv1.GetShopCustomerRequest{BuyerId: "b"})
	requireCode(t, err, codes.NotFound)
	_, err = h.svc.UpdateShopCustomerCRM(seller, &orderv1.UpdateShopCustomerCRMRequest{BuyerId: "b", HasNote: true})
	requireCode(t, err, codes.NotFound)
}
