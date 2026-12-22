package service

import (
	"strings"
	"testing"

	"github.com/nexusmart/core/services/notification/internal/store"
)

// An address surcharge is paid under its own reference ("address-surcharge:<id>"), which is not an
// order page: its refund notices must open the buyer's orders instead of a 404.
func TestAddressSurchargeRefundNeverLinksToItsReference(t *testing.T) {
	const surchargeRef = "address-surcharge:97e5ef7b-0f75-4da8-babf-624723ca3676"
	const groupID = "33333333-3333-3333-3333-333333333333"
	const ordersURL = "https://bach-dang.nexusmart.vn/orders"

	for _, tc := range []struct {
		name, eventType, groupID, want string
	}{
		{"refund settled", "payment.refund_settled", "", ordersURL},
		{"refund done", "payment.refunded", "", ordersURL},
		{"refund of a known single order", "payment.refund_settled", groupID, ordersURL + "/" + siteOrder},
	} {
		t.Run(tc.name, func(t *testing.T) {
			resolver := &stubSiteResolver{subdomains: map[string]string{siteShopID: "bach-dang"}}
			svc, repo, mail := newSiteLinkService(t, resolver, SiteLinkConfig{RootDomain: "nexusmart.vn"})
			repo.participants[siteOrder] = store.OrderParticipant{
				OrderID: siteOrder, CheckoutGroupID: groupID, BuyerID: "buyer-site",
				ShopID: siteShopID, StorefrontShopID: siteShopID,
			}

			payload := map[string]any{
				"refund_id": "ref-1", "payment_id": "pay-1", "order_id": surchargeRef,
				"user_id": "buyer-site", "amount_vnd": 8000, "method": "BANK_TRANSFER",
				"idempotency_key": "order-cancel-refund:1", "storefront_shop_id": siteShopID,
			}
			if tc.groupID != "" {
				payload["order_group_id"] = tc.groupID
			}
			processOrderEvent(t, svc, "evt-"+tc.name, tc.eventType, payload)

			if got := lastNotification(t, repo).Link; got != tc.want {
				t.Fatalf("in-app link = %q, want %q", got, tc.want)
			}
			if len(mail.sent) != 1 || !strings.Contains(mail.sent[0].Body, tc.want+"\n") {
				t.Fatalf("email must link to %q, got %+v", tc.want, mail.sent)
			}
		})
	}
}
