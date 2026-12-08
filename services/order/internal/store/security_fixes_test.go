package store

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	"github.com/nexusmart/core/services/order/internal/db"
)

func TestM14_CheckoutGroupLookupFromRow_PreservesSalesChannelAndStorefrontShopID(t *testing.T) {
	now := time.Now().UTC().Truncate(time.Second)
	row := db.GetCheckoutGroupForIdempotencyRow{
		ID:               "grp-1",
		BuyerID:          "buyer-1",
		IdempotencyKey:   "idem-1",
		Status:           "COMPLETED",
		PaymentMethod:    "VIETQR",
		PaymentID:        "pay-1",
		PaymentStatus:    "PENDING",
		TotalPayableVND:  150000,
		CreatedAt:        now,
		UpdatedAt:        now,
		SalesChannel:     "STOREFRONT",
		StorefrontShopID: "shop-storefront-42",
		RequestHash:      "hash-abc",
		HasOrders:        true,
	}

	got := checkoutGroupLookupFromRow(row)
	if got == nil {
		t.Fatalf("checkoutGroupLookupFromRow returned nil")
	}
	if got.Group.SalesChannel != "STOREFRONT" {
		t.Fatalf("M-14: SalesChannel = %q, want %q", got.Group.SalesChannel, "STOREFRONT")
	}
	if got.Group.StorefrontShopID != "shop-storefront-42" {
		t.Fatalf("M-14: StorefrontShopID = %q, want %q", got.Group.StorefrontShopID, "shop-storefront-42")
	}
	if !got.HasOrders || got.Group.ID != "grp-1" {
		t.Fatalf("unexpected lookup fields: %+v", got)
	}
}

func TestH13_Store_TransitionCancelBlockedByOpenAddressChange_AndPermanentFailOnCancelledSetsOrphanCancel(t *testing.T) {
	st := NewMemoryStore()
	ctx := context.Background()
	now := time.Date(2026, 12, 8, 5, 0, 0, 0, time.UTC)

	oldAddr, _ := json.Marshal(&orderv1.OrderAddressSnapshot{
		RecipientName: "Old", RecipientPhone: "0901234567", ProvinceCode: "79", WardCode: "26734", StreetAddress: "1 Old",
	})
	newAddr, _ := json.Marshal(&orderv1.OrderAddressSnapshot{
		RecipientName: "New", RecipientPhone: "0912345678", ProvinceCode: "79", WardCode: "26735", StreetAddress: "2 New",
	})

	groupID := "grp-h13-" + uuid.NewString()[:8]
	orderID := "ord-h13-" + uuid.NewString()[:8]
	if _, err := st.CreateCheckoutGroup(ctx, db.CreateCheckoutGroupParams{
		ID: groupID, BuyerID: "buyer-1", IdempotencyKey: "idem-" + groupID,
		Status: "IN_PROGRESS", PaymentMethod: "COD", TotalPayableVND: 130000,
	}); err != nil {
		t.Fatalf("CreateCheckoutGroup: %v", err)
	}
	if _, err := st.PersistCheckoutBatch(ctx, CheckoutBatch{
		CheckoutGroupID: groupID,
		Now:             now,
		Orders: []NewOrderRecord{
			{
				Order: db.InsertOrderParams{
					ID: orderID, OrderCode: "NM-H13", CheckoutGroupID: groupID,
					BuyerID: "buyer-1", ShopID: "shop-1", Status: "PREPARING",
					PaymentMethod: "COD", PaymentStatus: "PENDING",
					SubtotalVND: 100000, ShippingFeeVND: 30000, TotalPayableVND: 130000,
					CarrierCode: "ghn", ServiceCode: "standard", TrackingCode: "TRK-OLD-1",
					ShippingAddressJSON: oldAddr,
				},
			},
		},
	}); err != nil {
		t.Fatalf("CreateCheckoutOrders: %v", err)
	}

	opened, err := st.OpenOrderAddressChange(ctx, OpenAddressChangeParams{
		ID: uuid.NewString(), OrderID: orderID, BuyerID: "buyer-1", IdempotencyKey: "k-h13",
		RequestHash: "h1", NewAddressJSON: newAddr, CarrierCode: "ghn", ServiceCode: "standard",
		ExpectedOldShippingFeeVND: 30000, ExpectedOldTotalPayable: 130000,
		NewShippingFeeVND: 30000, AppliedShippingFeeVND: 30000, NewTotalPayableVND: 130000,
		ClaimToken: "tok-h13", LeaseDuration: 30 * time.Second, Now: now,
	})
	if err != nil {
		t.Fatalf("OpenOrderAddressChange: %v", err)
	}

	// 1. TransitionOrderStatus(CANCELLED) MUST reject with ErrAddressChangeInProgress while intent is open.
	if _, err := st.TransitionOrderStatus(ctx, SingleOrderTransitionParams{
		OrderID:      orderID,
		TargetStatus: orderv1.OrderStatus_ORDER_STATUS_CANCELLED,
		CancelReason: "buyer cancel",
		ActorID:      "buyer-1",
		ActorRole:    "buyer",
		Now:          now.Add(time.Second),
	}); !errors.Is(err, ErrAddressChangeInProgress) {
		t.Fatalf("H-13: TransitionOrderStatus(CANCELLED) during open intent = %v, want ErrAddressChangeInProgress", err)
	}

	// 2. Defense-in-depth: apply address change (stays APPLIED because HadShipment=true),
	// force order status to CANCELLED (simulating out-of-band/prior cancellation), then finalize
	// with PermanentFail=true (e.g. Step 5 timed out on attempt 1 and hit FailedPrecondition on attempt 2).
	if _, err := st.ApplyAddressChangeToOrder(ctx, ApplyAddressChangeParams{
		ChangeID: opened.Change.ID, OrderID: orderID, ClaimToken: "tok-h13",
		LeaseDuration: 30 * time.Second, Now: now.Add(2 * time.Second),
	}); err != nil {
		t.Fatalf("ApplyAddressChangeToOrder: %v", err)
	}

	st.mu.Lock()
	ord := st.orders[orderID]
	ord.Status = "CANCELLED"
	ord.PendingShipmentCancel = false
	st.orders[orderID] = ord
	st.mu.Unlock()

	finRes, err := st.FinalizeAddressChangeShipment(ctx, FinalizeAddressChangeShipmentParams{
		ChangeID:      opened.Change.ID,
		OrderID:       orderID,
		ClaimToken:    "tok-h13",
		PermanentFail: true,
		LastError:     "order cancelled before shipment recreation",
		Now:           now.Add(3 * time.Second),
	})
	if err != nil {
		t.Fatalf("FinalizeAddressChangeShipment: %v", err)
	}
	if !finRes.NeedsOrphanShipmentCancel {
		t.Fatalf("H-13: expected NeedsOrphanShipmentCancel=true on CANCELLED order with PermanentFail=true")
	}
	if !finRes.Order.Order.PendingShipmentCancel {
		t.Fatalf("H-13: expected pending_shipment_cancel=true on CANCELLED order with PermanentFail=true")
	}
}
