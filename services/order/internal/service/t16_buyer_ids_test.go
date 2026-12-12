package service

import (
	"context"
	"fmt"
	"io"
	"sort"
	"strings"
	"testing"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	"github.com/nexusmart/core/pkg/common/logger"
	"github.com/nexusmart/core/services/order/internal/config"
	"github.com/nexusmart/core/services/order/internal/db"
	"github.com/nexusmart/core/services/order/internal/store"
	"google.golang.org/grpc/codes"
)

type t16FakeCustomerStore struct {
	*store.MemoryStore
	rows      map[string]store.ShopCustomerRow
	lastList  db.ListShopCustomersParams
	listCalls int
}

func (f *t16FakeCustomerStore) ListShopCustomers(_ context.Context, arg db.ListShopCustomersParams) ([]store.ShopCustomerRow, int64, []string, error) {
	f.listCalls++
	f.lastList = arg
	allowed := make(map[string]struct{}, len(arg.BuyerIds))
	for _, id := range arg.BuyerIds {
		allowed[id] = struct{}{}
	}
	var out []store.ShopCustomerRow
	for k, r := range f.rows {
		if !strings.HasPrefix(k, arg.ShopID+"|") {
			continue
		}
		if len(allowed) > 0 {
			if _, ok := allowed[r.BuyerID]; !ok {
				continue
			}
		}
		out = append(out, r)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].BuyerID < out[j].BuyerID })
	return out, int64(len(out)), []string{}, nil
}

func newT16CustomerTestService(t *testing.T) (*OrderService, *t16FakeCustomerStore) {
	t.Helper()
	fake := &t16FakeCustomerStore{
		MemoryStore: store.NewMemoryStore(),
		rows: map[string]store.ShopCustomerRow{
			"shop-a|buyer-1": {
				BuyerID:             "buyer-1",
				OrdersCount:         2,
				TotalSpentVnd:       300000,
				LastOrderID:         "o1",
				LastOrderStatus:     "COMPLETED",
				ShippingAddressJSON: []byte(`{"recipient_name":"Lê Thu Hà","recipient_phone":"0901234567"}`),
			},
			"shop-a|buyer-2": {
				BuyerID:             "buyer-2",
				OrdersCount:         1,
				TotalSpentVnd:       150000,
				LastOrderID:         "o2",
				LastOrderStatus:     "COMPLETED",
				ShippingAddressJSON: []byte(`{"recipient_name":"Trần Minh","recipient_phone":"0912345678"}`),
			},
			"shop-b|buyer-1": {
				BuyerID:             "buyer-1",
				OrdersCount:         1,
				TotalSpentVnd:       70000,
				LastOrderID:         "x1",
				LastOrderStatus:     "COMPLETED",
				ShippingAddressJSON: []byte(`{"recipient_name":"Hà Shop B","recipient_phone":"0988777666"}`),
			},
			"shop-b|buyer-9": {
				BuyerID:             "buyer-9",
				OrdersCount:         1,
				TotalSpentVnd:       90000,
				LastOrderID:         "x2",
				LastOrderStatus:     "COMPLETED",
				ShippingAddressJSON: []byte(`{"recipient_name":"Khách Shop B","recipient_phone":"0911222333"}`),
			},
		},
	}
	svc := NewOrderService(config.Config{}, fake, nil, logger.New("order-t16-customers", logger.WithWriter(io.Discard)))
	return svc, fake
}

func TestT16_ListShopCustomers_BuyerIDsFilterAndScope(t *testing.T) {
	svc, fake := newT16CustomerTestService(t)
	sellerA := ctxWithUser("seller-a", "seller", "shop-a")

	// Filter to buyer-1 + buyer-9 (other shop's buyer) while attempting to spoof shop_id=shop-b.
	// Must scope strictly to claims shop-a, pass deduplicated buyer_ids, and return only buyer-1 from shop-a.
	res, err := svc.ListShopCustomers(sellerA, &orderv1.ListShopCustomersRequest{
		ShopId:   "shop-b",
		BuyerIds: []string{" buyer-1 ", "buyer-9", "buyer-1"},
	})
	if err != nil {
		t.Fatalf("ListShopCustomers with buyer_ids: unexpected err %v", err)
	}
	if fake.lastList.ShopID != "shop-a" {
		t.Fatalf("want shop_id=shop-a from claims, got %q", fake.lastList.ShopID)
	}
	if strings.Join(fake.lastList.BuyerIds, ",") != "buyer-1,buyer-9" {
		t.Fatalf("want normalized buyer_ids=[buyer-1 buyer-9], got %v", fake.lastList.BuyerIds)
	}
	if len(res.GetCustomers()) != 1 || res.GetTotal() != 1 {
		t.Fatalf("want exactly 1 matching customer in shop-a, got len=%d total=%d (%+v)", len(res.GetCustomers()), res.GetTotal(), res.GetCustomers())
	}
	got := res.GetCustomers()[0]
	if got.GetBuyerId() != "buyer-1" || got.GetShopId() != "shop-a" || got.GetDisplayName() != "Lê Thu Hà" {
		t.Fatalf("unexpected customer returned: %+v", got)
	}

	// Empty buyer_ids must pass non-nil empty slice and return all shop-a customers.
	resAll, err := svc.ListShopCustomers(sellerA, &orderv1.ListShopCustomersRequest{})
	if err != nil {
		t.Fatalf("ListShopCustomers without buyer_ids: unexpected err %v", err)
	}
	if fake.lastList.BuyerIds == nil || len(fake.lastList.BuyerIds) != 0 {
		t.Fatalf("empty buyer_ids must pass non-nil empty slice, got %#v", fake.lastList.BuyerIds)
	}
	if len(resAll.GetCustomers()) != 2 {
		t.Fatalf("want 2 customers for shop-a when buyer_ids omitted, got %d", len(resAll.GetCustomers()))
	}

	// Exactly 100 buyer_ids is accepted.
	ids100 := make([]string, 100)
	for i := range ids100 {
		ids100[i] = fmt.Sprintf("buyer-%03d", i)
	}
	if _, err := svc.ListShopCustomers(sellerA, &orderv1.ListShopCustomersRequest{BuyerIds: ids100}); err != nil {
		t.Fatalf("100 buyer_ids must be accepted, got %v", err)
	}

	// More than 100 buyer_ids (even with duplicates) returns InvalidArgument without calling the store.
	callsBefore := fake.listCalls
	ids101 := append(append([]string{}, ids100...), "buyer-100")
	_, err = svc.ListShopCustomers(sellerA, &orderv1.ListShopCustomersRequest{BuyerIds: ids101})
	requireCode(t, err, codes.InvalidArgument)
	if fake.listCalls != callsBefore {
		t.Fatalf("over-limit buyer_ids must not reach store (calls before=%d after=%d)", callsBefore, fake.listCalls)
	}

	// Empty/blank or NUL-byte buyer_ids entries return InvalidArgument without calling the store.
	for _, bad := range [][]string{
		{""},
		{"   "},
		{"buyer-1", ""},
		{"buyer\x001"},
	} {
		callsBefore = fake.listCalls
		_, err = svc.ListShopCustomers(sellerA, &orderv1.ListShopCustomersRequest{BuyerIds: bad})
		requireCode(t, err, codes.InvalidArgument)
		if fake.listCalls != callsBefore {
			t.Fatalf("invalid buyer_ids %q must not reach store", bad)
		}
	}
}
