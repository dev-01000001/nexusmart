package events

import (
	"encoding/json"
	"testing"
)

func TestT13_OrderCreatedPayload_JSONPaymentExpiresAt(t *testing.T) {
	t.Run("IncludesPaymentExpiresAtWhenSet", func(t *testing.T) {
		rawBytes, err := json.Marshal(OrderCreatedPayload{
			CheckoutGroupID:  "grp-1",
			OrderID:          "ord-1",
			OrderCode:        "NM-20261212-00000001",
			BuyerID:          "buyer-1",
			ShopID:           "shop-1",
			PaymentMethod:    "VIETQR",
			TotalPayableVND:  150000,
			PaymentExpiresAt: "2026-12-12T10:15:00Z",
		})
		if err != nil {
			t.Fatalf("json.Marshal: %v", err)
		}
		var m map[string]any
		if err := json.Unmarshal(rawBytes, &m); err != nil {
			t.Fatalf("json.Unmarshal: %v", err)
		}
		if got, ok := m["payment_expires_at"]; !ok || got != "2026-12-12T10:15:00Z" {
			t.Fatalf("payment_expires_at = %v (present=%v), want 2026-12-12T10:15:00Z", got, ok)
		}
	})

	t.Run("OmitsPaymentExpiresAtWhenEmpty", func(t *testing.T) {
		rawBytes, err := json.Marshal(OrderCreatedPayload{
			CheckoutGroupID: "grp-2",
			OrderID:         "ord-2",
			OrderCode:       "NM-20261212-00000002",
			BuyerID:         "buyer-1",
			ShopID:          "shop-1",
			PaymentMethod:   "COD",
			TotalPayableVND: 150000,
		})
		if err != nil {
			t.Fatalf("json.Marshal: %v", err)
		}
		var m map[string]any
		if err := json.Unmarshal(rawBytes, &m); err != nil {
			t.Fatalf("json.Unmarshal: %v", err)
		}
		if val, exists := m["payment_expires_at"]; exists {
			t.Fatalf("expected payment_expires_at to be omitted when empty, got %v", val)
		}
	})
}
