package service

import (
	"fmt"
	"testing"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	"google.golang.org/grpc/codes"
)

func TestPG_T16_ListShopCustomers_BuyerIDsFilterAndScope(t *testing.T) {
	svc, pool := newW2CustomersPGService(t)
	w2SeedCustomers(t, pool)
	sellerA := ctxWithUser("seller-a", "seller", "shop-a")

	// Request buyer-1, buyer-3 (both in shop-a), buyer-9 (only in shop-b), and buyer-unknown (never ordered),
	// while spoofing shop_id=shop-b. Must return only buyer-3 and buyer-1 from shop-a with shop-a's display names.
	res, err := svc.ListShopCustomers(sellerA, &orderv1.ListShopCustomersRequest{
		ShopId:   "shop-b",
		BuyerIds: []string{"buyer-1", "buyer-3", "buyer-9", "buyer-unknown", "buyer-1"},
		Page:     1,
		PageSize: 10,
	})
	if err != nil {
		t.Fatalf("ListShopCustomers with buyer_ids: %v", err)
	}
	if res.GetTotal() != 2 || w2BuyerIDs(res.GetCustomers()) != "buyer-3,buyer-1" {
		t.Fatalf("want total=2 buyers=buyer-3,buyer-1, got total=%d buyers=%s", res.GetTotal(), w2BuyerIDs(res.GetCustomers()))
	}
	byID := make(map[string]*orderv1.ShopCustomer, len(res.GetCustomers()))
	for _, c := range res.GetCustomers() {
		byID[c.GetBuyerId()] = c
	}
	if byID["buyer-1"].GetDisplayName() != "Lê Thu Hà" || byID["buyer-1"].GetShopId() != "shop-a" {
		t.Fatalf("buyer-1 must use shop-a profile (not shop-b): %+v", byID["buyer-1"])
	}
	if byID["buyer-3"].GetDisplayName() != "Phạm An" || byID["buyer-3"].GetShopId() != "shop-a" {
		t.Fatalf("buyer-3 unexpected profile: %+v", byID["buyer-3"])
	}

	// Filtering strictly to another shop's buyer must return 0 rows and total=0.
	otherOnly, err := svc.ListShopCustomers(sellerA, &orderv1.ListShopCustomersRequest{
		BuyerIds: []string{"buyer-9"},
	})
	if err != nil {
		t.Fatalf("ListShopCustomers for other shop buyer: %v", err)
	}
	if otherOnly.GetTotal() != 0 || len(otherOnly.GetCustomers()) != 0 {
		t.Fatalf("other shop buyer must not leak: total=%d customers=%+v", otherOnly.GetTotal(), otherOnly.GetCustomers())
	}

	// Omitting buyer_ids preserves existing full shop list behavior.
	allRes, err := svc.ListShopCustomers(sellerA, &orderv1.ListShopCustomersRequest{})
	if err != nil {
		t.Fatalf("ListShopCustomers without buyer_ids: %v", err)
	}
	if allRes.GetTotal() != 3 || w2BuyerIDs(allRes.GetCustomers()) != "buyer-3,buyer-1,buyer-2" {
		t.Fatalf("omitting buyer_ids changed behavior: total=%d buyers=%s", allRes.GetTotal(), w2BuyerIDs(allRes.GetCustomers()))
	}

	// More than 100 buyer_ids returns InvalidArgument.
	tooMany := make([]string, 101)
	for i := range tooMany {
		tooMany[i] = fmt.Sprintf("b-%d", i)
	}
	_, err = svc.ListShopCustomers(sellerA, &orderv1.ListShopCustomersRequest{BuyerIds: tooMany})
	requireCode(t, err, codes.InvalidArgument)
}
