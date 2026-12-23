package service

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
)

// Only the shop can see a transfer into its own account, so the shop is the one told to act.
func TestDirectShopPaymentNotifiesTheShop(t *testing.T) {
	for _, tc := range []struct {
		event   string
		payload map[string]any
		want    []string
	}{
		{"payment.direct_pending", map[string]any{
			"payment_id": "pay-1", "order_id": "ord-1", "order_code": "NM-20261202-EA6F8376", "shop_id": "shop-1",
			"amount_vnd": 489000, "transfer_code": "NMABC123", "expires_at": "2026-12-02T10:00:00Z",
		}, []string{"489.000", "NMABC123", "Đã nhận tiền"}},
		{"payment.refunded", map[string]any{
			"refund_id": "ref-1", "payment_id": "pay-1", "order_id": "ord-1", "user_id": "buyer-1",
			"amount_vnd": 489000, "status": "pending", "storefront_shop_id": "shop-1", "direct_to_shop": true,
		}, []string{"489.000", "hoàn"}},
	} {
		svc, repo, mail := newQAOrder4NotifTestEnv()
		raw, _ := json.Marshal(tc.payload)
		env := Envelope{EventID: "evt-" + tc.event, EventType: tc.event, Payload: raw}
		if _, err := svc.ProcessEvent(context.Background(), tc.event, env); err != nil {
			t.Fatalf("%s: %v", tc.event, err)
		}
		if len(repo.notifs) != 1 || len(mail.sent) != 1 {
			t.Fatalf("%s: want 1 in-app and 1 email, got %d and %d", tc.event, len(repo.notifs), len(mail.sent))
		}
		n := repo.notifs[0]
		if n.UserID == "buyer-1" || !strings.Contains(n.Link, "/seller/orders/ord-1") {
			t.Errorf("%s: must go to the shop owner with the order link, got user=%q link=%q", tc.event, n.UserID, n.Link)
		}
		for _, w := range tc.want {
			if !strings.Contains(n.Body, w) {
				t.Errorf("%s: body %q lacks %q", tc.event, n.Body, w)
			}
		}
	}
}
