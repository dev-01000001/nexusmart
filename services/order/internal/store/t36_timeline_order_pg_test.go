package store

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	"github.com/nexusmart/core/services/order/internal/db"
)

// TestPostgres_T36_TimelineOrderBridgeSameTx verifies that when ApplyShipmentUpdate
// bridges PREPARING -> SHIPPING -> DELIVERED (or RETURNED) inside a single transaction,
// InsertTimelineEvent records strictly increasing timestamps (via clock_timestamp()) so
// ListOrderTimelineByOrderID always returns SHIPPING before DELIVERED/RETURNED.
func TestPostgres_T36_TimelineOrderBridgeSameTx(t *testing.T) {
	st, pool := openTempPostgresStore(t)
	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Second)

	cases := []struct {
		name            string
		shipmentStatus  string
		paymentMethod   string
		paymentStatus   string
		description     string
		wantOrderStatus orderv1.OrderStatus
		wantFinalStatus string
	}{
		{
			name:            "PreparingToDelivered",
			shipmentStatus:  "delivered",
			paymentMethod:   "VIETQR",
			paymentStatus:   "SUCCEEDED",
			description:     "Giao hàng thành công",
			wantOrderStatus: orderv1.OrderStatus_ORDER_STATUS_DELIVERED,
			wantFinalStatus: "DELIVERED",
		},
		{
			name:            "PreparingToReturned",
			shipmentStatus:  "returned",
			paymentMethod:   "COD",
			paymentStatus:   "PENDING",
			description:     "Hoàn hàng về người gửi",
			wantOrderStatus: orderv1.OrderStatus_ORDER_STATUS_RETURNED,
			wantFinalStatus: "RETURNED",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			groupID := uuid.NewString()
			ordID := uuid.NewString()
			tracking := "TRK-T36-" + ordID[:8]

			seedPGCheckoutGroupWithOrder(t, st, groupID, "buyer-t36", "shop-t36", "idem-t36-"+ordID, db.InsertOrderParams{
				ID:              ordID,
				OrderCode:       "NM-T36-" + ordID[:8],
				Status:          "PREPARING",
				PaymentMethod:   tc.paymentMethod,
				PaymentStatus:   tc.paymentStatus,
				SubtotalVND:     200000,
				ShippingFeeVND:  30000,
				TotalPayableVND: 230000,
				CarrierCode:     "ghn",
				ServiceCode:     "standard",
				TrackingCode:    tracking,
			}, now)

			outcome, err := st.ApplyShipmentUpdate(ctx, ShipmentUpdateParams{
				EventID:        "ev-t36-" + uuid.NewString(),
				EventType:      "shipment.updated",
				OrderID:        ordID,
				ShipmentStatus: tc.shipmentStatus,
				CarrierCode:    "ghn",
				ServiceCode:    "standard",
				TrackingCode:   tracking,
				Description:    tc.description,
				Now:            now,
			})
			if err != nil {
				t.Fatalf("ApplyShipmentUpdate(%s): %v", tc.shipmentStatus, err)
			}
			if outcome.TransitionedTo != tc.wantOrderStatus {
				t.Fatalf("TransitionedTo = %v, want %v", outcome.TransitionedTo, tc.wantOrderStatus)
			}

			q := db.New(pool)
			tls, err := q.ListOrderTimelineByOrderID(ctx, ordID)
			if err != nil {
				t.Fatalf("ListOrderTimelineByOrderID: %v", err)
			}
			assertBridgedTimelineOrder(t, "ListOrderTimelineByOrderID", tls, tc.wantFinalStatus)

			storeTimeline, err := st.GetOrderTimeline(ctx, ordID)
			if err != nil {
				t.Fatalf("GetOrderTimeline: %v", err)
			}
			assertBridgedTimelineOrder(t, "GetOrderTimeline", storeTimeline, tc.wantFinalStatus)

			if outcome.Order == nil {
				t.Fatalf("outcome.Order is nil")
			}
			assertBridgedTimelineOrder(t, "outcome.Order.Timeline", outcome.Order.Timeline, tc.wantFinalStatus)
		})
	}
}

func assertBridgedTimelineOrder(t *testing.T, source string, tls []db.OrderTimelineEvent, wantFinalStatus string) {
	t.Helper()
	if len(tls) != 2 {
		t.Fatalf("%s: len(timeline) = %d, want 2: %+v", source, len(tls), tls)
	}
	first, second := tls[0], tls[1]
	if first.FromStatus != "PREPARING" || first.ToStatus != "SHIPPING" ||
		second.FromStatus != "SHIPPING" || second.ToStatus != wantFinalStatus {
		t.Errorf("%s: wrong timeline order: [0]=(%s->%s id=%s at=%s), [1]=(%s->%s id=%s at=%s); want PREPARING->SHIPPING then SHIPPING->%s",
			source,
			first.FromStatus, first.ToStatus, first.ID, first.CreatedAt.Format(time.RFC3339Nano),
			second.FromStatus, second.ToStatus, second.ID, second.CreatedAt.Format(time.RFC3339Nano),
			wantFinalStatus,
		)
	}
	if !first.CreatedAt.Before(second.CreatedAt) {
		t.Errorf("%s: expected first.CreatedAt < second.CreatedAt, got [0]=(%s->%s at=%s) and [1]=(%s->%s at=%s)",
			source,
			first.FromStatus, first.ToStatus, first.CreatedAt.Format(time.RFC3339Nano),
			second.FromStatus, second.ToStatus, second.CreatedAt.Format(time.RFC3339Nano),
		)
	}
}

// TestMemoryStore_T36_TimelineOrderBridgeSameTx verifies MemoryStore already preserves
// insertion order for PREPARING -> SHIPPING -> DELIVERED / RETURNED bridges.
func TestMemoryStore_T36_TimelineOrderBridgeSameTx(t *testing.T) {
	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Second)

	cases := []struct {
		name            string
		shipmentStatus  string
		paymentMethod   string
		paymentStatus   string
		wantFinalStatus string
	}{
		{
			name:            "PreparingToDelivered",
			shipmentStatus:  "delivered",
			paymentMethod:   "VIETQR",
			paymentStatus:   "SUCCEEDED",
			wantFinalStatus: "DELIVERED",
		},
		{
			name:            "PreparingToReturned",
			shipmentStatus:  "returned",
			paymentMethod:   "COD",
			paymentStatus:   "PENDING",
			wantFinalStatus: "RETURNED",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			st := NewMemoryStore()
			groupID := uuid.NewString()
			ordID := uuid.NewString()
			tracking := "TRK-MEM-T36-" + ordID[:8]

			if _, err := st.CreateCheckoutGroup(ctx, db.CreateCheckoutGroupParams{
				ID:              groupID,
				BuyerID:         "buyer-t36",
				IdempotencyKey:  "idem-mem-" + ordID,
				RequestHash:     "hash-mem-" + ordID,
				Status:          "IN_PROGRESS",
				PaymentMethod:   tc.paymentMethod,
				TotalPayableVND: 230000,
			}); err != nil {
				t.Fatalf("CreateCheckoutGroup: %v", err)
			}
			if _, err := st.PersistCheckoutBatch(ctx, CheckoutBatch{
				CheckoutGroupID: groupID,
				Now:             now,
				Orders: []NewOrderRecord{{
					Order: db.InsertOrderParams{
						ID:                  ordID,
						OrderCode:           "NM-MEM-T36-" + ordID[:8],
						CheckoutGroupID:     groupID,
						BuyerID:             "buyer-t36",
						ShopID:              "shop-t36",
						Status:              "PREPARING",
						PaymentMethod:       tc.paymentMethod,
						PaymentStatus:       tc.paymentStatus,
						SubtotalVND:         200000,
						ShippingFeeVND:      30000,
						TotalPayableVND:     230000,
						CarrierCode:         "ghn",
						ServiceCode:         "standard",
						TrackingCode:        tracking,
						ShippingAddressJSON: []byte(`{"recipient_name":"Test"}`),
					},
				}},
			}); err != nil {
				t.Fatalf("PersistCheckoutBatch: %v", err)
			}

			outcome, err := st.ApplyShipmentUpdate(ctx, ShipmentUpdateParams{
				EventID:        "ev-mem-t36-" + uuid.NewString(),
				EventType:      "shipment.updated",
				OrderID:        ordID,
				ShipmentStatus: tc.shipmentStatus,
				CarrierCode:    "ghn",
				ServiceCode:    "standard",
				TrackingCode:   tracking,
				Description:    "Bridge update",
				Now:            now,
			})
			if err != nil {
				t.Fatalf("ApplyShipmentUpdate(%s): %v", tc.shipmentStatus, err)
			}
			tls, err := st.GetOrderTimeline(ctx, ordID)
			if err != nil {
				t.Fatalf("GetOrderTimeline: %v", err)
			}
			if len(tls) != 2 || tls[0].ToStatus != "SHIPPING" || tls[1].ToStatus != tc.wantFinalStatus {
				t.Fatalf("MemoryStore GetOrderTimeline = %+v, want [SHIPPING, %s]", tls, tc.wantFinalStatus)
			}
			if outcome.Order == nil || len(outcome.Order.Timeline) != 2 ||
				outcome.Order.Timeline[0].ToStatus != "SHIPPING" || outcome.Order.Timeline[1].ToStatus != tc.wantFinalStatus {
				t.Fatalf("MemoryStore outcome.Order.Timeline = %+v, want [SHIPPING, %s]", outcome.Order, tc.wantFinalStatus)
			}
		})
	}
}
