package e2e

import (
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"

	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

// TestE2E_L17_StaffNotifiedOnEscalatedReturn verifies L-17 end-to-end:
//  1. Escalating a rejected return request notifies active staff holding returns.resolve
//     with a SYSTEM in-app notification pointing to /admin/disputes?selected=<id>, does not
//     leak /admin/disputes links to the buyer, and keeps exactly one notification per link.
//  2. UserService.ListStaffByCapability rejects non-allowlisted services and end-user JWTs
//     with PermissionDenied, rejects missing tokens with Unauthenticated, and returns active
//     staff user IDs (including the admin fixture) only for notification-service.
func TestE2E_L17_StaffNotifiedOnEscalatedReturn(t *testing.T) {
	env := getEnv()
	registerRateLimitResetCleanup(t, env)

	t.Run("EscalatedReturnNotifiesAdmin", func(t *testing.T) {
		cat := env.ensureCategory(t)
		adminTok := env.adminLogin(t)

		seller := env.createApprovedSeller(t, "l17-s-esc")
		buyer := env.registerVerifyAndLogin(t, "l17-b-esc")
		addr := env.addAddress(t, buyer)
		_, sku := env.createApprovedProduct(t, seller, cat.ID, "L17 Escalated Return Product", 250000, 10, 500)

		_, delivered, _ := ordW2CheckoutAndDeliver(t, env, seller, buyer, addr, sku, 1, "VIETQR")
		if delivered.OrderCode == "" {
			t.Fatalf("expected non-empty order_code for delivered order %s", delivered.ID)
		}

		// Buyer requests return.
		retPath := fmt.Sprintf("/api/v1/orders/%s/return", url.PathEscape(delivered.ID))
		retResp := env.mustDoJSON(t, http.MethodPost, retPath, buyer.AccessToken, nil, map[string]any{
			"reason": "Sản phẩm không đúng mô tả",
		}, http.StatusOK)
		var retOut ordW2RequestReturnResponse
		if err := DecodeJSON(retResp, &retOut); err != nil {
			t.Fatalf("decode request return: %v", err)
		}
		retID := retOut.ReturnRequestID
		if retID == "" {
			t.Fatalf("expected non-empty return_request_id, body=%s", string(retResp.Body))
		}

		// Seller rejects.
		respondPath := fmt.Sprintf("/api/v1/seller/returns/%s/respond", url.PathEscape(retID))
		env.mustDoJSON(t, http.MethodPost, respondPath, seller.AccessToken, nil, map[string]any{
			"decision": "REJECT",
			"note":     "Hàng đúng mô tả",
		}, http.StatusOK)

		// Buyer escalates.
		escalatePath := fmt.Sprintf("/api/v1/returns/%s/escalate", url.PathEscape(retID))
		env.mustDoJSON(t, http.MethodPost, escalatePath, buyer.AccessToken, nil, map[string]any{
			"reason": "Đề nghị sàn xem xét lại",
		}, http.StatusOK)

		wantLink := "/admin/disputes?selected=" + url.QueryEscape(retID)
		const wantTitleSubstr = "Khiếu nại trả hàng cần xử lý"
		const adminNotifQuery = "category=SYSTEM&page=1&page_size=50"

		var matched NotificationDTO
		env.pollUntil(t, env.cfg.PollTimeout, 300*time.Millisecond, "admin SYSTEM notification for escalated return "+retID, func() (bool, string) {
			list := notifW2BListNotifications(t, env, adminTok, adminNotifQuery)
			for _, n := range list.Items {
				if n.Link == wantLink &&
					strings.Contains(n.Title, wantTitleSubstr) &&
					strings.Contains(n.Body, delivered.OrderCode) {
					matched = n
					return true, ""
				}
			}
			return false, fmt.Sprintf("checked %d SYSTEM notifications for link=%q order_code=%q", len(list.Items), wantLink, delivered.OrderCode)
		})
		if !strings.EqualFold(matched.Category, "SYSTEM") {
			t.Fatalf("expected SYSTEM notification category, got %q", matched.Category)
		}

		// Buyer must never receive a notification pointing to /admin/disputes.
		buyerNotifs := notifW2BListNotifications(t, env, buyer.AccessToken, "page=1&page_size=50")
		for _, n := range buyerNotifs.Items {
			if strings.Contains(n.Link, "/admin/disputes") {
				t.Fatalf("buyer received /admin/disputes notification: id=%s category=%s title=%q link=%q",
					n.ID, n.Category, n.Title, n.Link)
			}
		}

		// Second escalate must be rejected (409 Conflict) and admin must keep exactly one notification for wantLink (dedup).
		env.mustDoJSON(t, http.MethodPost, escalatePath, buyer.AccessToken, nil, map[string]any{
			"reason": "Gửi khiếu nại trùng lặp",
		}, http.StatusConflict)

		time.Sleep(500 * time.Millisecond)

		afterList := notifW2BListNotifications(t, env, adminTok, adminNotifQuery)
		matchCount := 0
		for _, n := range afterList.Items {
			if n.Link == wantLink {
				matchCount++
			}
		}
		if matchCount != 1 {
			t.Fatalf("expected exactly 1 admin SYSTEM notification with link=%q (dedup), got %d", wantLink, matchCount)
		}
	})

	t.Run("ListStaffByCapabilityRejectsOtherServices", func(t *testing.T) {
		adminTok := env.adminLogin(t)

		meResp := env.mustDoJSON(t, http.MethodGet, "/api/v1/users/me", adminTok, nil, nil, http.StatusOK)
		var adminMe usrW2UserEnvelope
		if err := DecodeJSON(meResp, &adminMe); err != nil || adminMe.User.ID == "" {
			t.Fatalf("decode admin /api/v1/users/me: err=%v body=%s", err, string(meResp.Body))
		}
		adminUserID := adminMe.User.ID

		userClient := usrW2BDialUserGRPC(t)
		req := &userv1.ListStaffByCapabilityRequest{Capability: "returns.resolve"}

		// 1. Disallowed service token (order-service) -> PermissionDenied.
		orderSvcCtx := usrW2BWithBearer(env.ctx(t), MintServiceToken("order-service"))
		if _, err := userClient.ListStaffByCapability(orderSvcCtx, req); status.Code(err) != codes.PermissionDenied {
			t.Fatalf("ListStaffByCapability(order-service): want PermissionDenied, got code=%s err=%v", status.Code(err), err)
		}

		// 2. End-user admin JWT -> PermissionDenied.
		adminJWTCtx := usrW2BWithBearer(env.ctx(t), adminTok)
		if _, err := userClient.ListStaffByCapability(adminJWTCtx, req); status.Code(err) != codes.PermissionDenied {
			t.Fatalf("ListStaffByCapability(admin JWT): want PermissionDenied, got code=%s err=%v", status.Code(err), err)
		}

		// 3. No token (anonymous) -> Unauthenticated.
		if _, err := userClient.ListStaffByCapability(env.ctx(t), req); status.Code(err) != codes.Unauthenticated {
			t.Fatalf("ListStaffByCapability(anonymous): want Unauthenticated, got code=%s err=%v", status.Code(err), err)
		}

		// 4. Allowed notification-service token -> non-empty user_ids containing admin fixture user_id.
		notifSvcCtx := usrW2BWithBearer(env.ctx(t), MintServiceToken("notification-service"))
		resp, err := userClient.ListStaffByCapability(notifSvcCtx, req)
		if err != nil {
			t.Fatalf("ListStaffByCapability(notification-service): unexpected err=%v", err)
		}
		ids := resp.GetUserIds()
		if len(ids) == 0 {
			t.Fatalf("ListStaffByCapability(notification-service): expected non-empty user_ids")
		}
		foundAdmin := false
		for _, id := range ids {
			if id == adminUserID {
				foundAdmin = true
				break
			}
		}
		if !foundAdmin {
			t.Fatalf("ListStaffByCapability(notification-service): admin user_id %q not found in %v", adminUserID, ids)
		}
	})
}
