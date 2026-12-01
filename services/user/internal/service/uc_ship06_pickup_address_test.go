package service

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"github.com/google/uuid"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/services/user/internal/db"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestUCSHIP06_UpdateShopPickupAddress(t *testing.T) {
	srv, store, _, pub, _ := newTestHarness(t)
	ctx := context.Background()

	sellerID := registerActiveUser(t, srv, pub, "ship06-seller@example.com", "0901112233")
	otherUserID := registerActiveUser(t, srv, pub, "ship06-other@example.com", "0904445566")
	pendingSellerID := registerActiveUser(t, srv, pub, "ship06-pending@example.com", "0907778899")
	adminID := registerActiveUser(t, srv, pub, "ship06-admin@example.com", "0909990000")
	adminCtx := ctxWithUser(adminID, RoleSuperAdmin, "")

	createAddr := func(userID, street, prov, ward string) string {
		t.Helper()
		resp, err := srv.CreateAddress(ctxWithUser(userID, RoleBuyer, ""), &userv1.CreateAddressRequest{
			UserId:         userID,
			RecipientName:  "Kho " + street,
			RecipientPhone: "0901234567",
			ProvinceCode:   prov,
			ProvinceName:   "Province " + prov,
			WardCode:       ward,
			WardName:       "Ward " + ward,
			StreetAddress:  street,
		})
		if err != nil {
			t.Fatalf("CreateAddress(%s): %v", street, err)
		}
		return resp.GetAddress().GetId()
	}

	addr1ID := createAddr(sellerID, "12 Le Loi", "79", "26734")
	addr2ID := createAddr(sellerID, "45 Tran Hung Dao", "01", "00070")
	otherAddrID := createAddr(otherUserID, "99 Bach Dang", "48", "20194")
	pendingAddr1ID := createAddr(pendingSellerID, "10 Nguyen Hue", "79", "26734")
	pendingAddr2ID := createAddr(pendingSellerID, "20 Hai Ba Trung", "79", "26734")

	regResp, err := srv.RegisterShop(ctxWithUser(sellerID, RoleBuyer, ""), &userv1.RegisterShopRequest{
		UserId:             sellerID,
		Name:               "Cua Hang SHIP06",
		Description:        "Shop test doi kho lay hang",
		PickupAddressId:    addr1ID,
		ContactPhone:       "0901112233",
		BusinessLicenseDoc: "https://cdn.example.com/license-ship06.pdf",
	})
	if err != nil {
		t.Fatalf("RegisterShop: %v", err)
	}
	shopID := regResp.GetShop().GetId()

	if _, err := srv.AdminReviewShop(adminCtx, &userv1.AdminReviewShopRequest{
		ShopId:   shopID,
		Decision: userv1.ReviewDecision_REVIEW_DECISION_APPROVE,
	}); err != nil {
		t.Fatalf("AdminReviewShop(APPROVE): %v", err)
	}

	pendingRegResp, err := srv.RegisterShop(ctxWithUser(pendingSellerID, RoleBuyer, ""), &userv1.RegisterShopRequest{
		UserId:             pendingSellerID,
		Name:               "Cua Hang SHIP06 Pending",
		Description:        "Shop pending",
		PickupAddressId:    pendingAddr1ID,
		ContactPhone:       "0907778899",
		BusinessLicenseDoc: "https://cdn.example.com/license-ship06-pending.pdf",
	})
	if err != nil {
		t.Fatalf("RegisterShop(pending): %v", err)
	}
	pendingShopID := pendingRegResp.GetShop().GetId()

	sellerCtx := ctxWithUser(sellerID, RoleSeller, shopID)

	t.Run("auth and role enforcement", func(t *testing.T) {
		if _, err := srv.UpdateShopPickupAddress(ctx, &userv1.UpdateShopPickupAddressRequest{AddressId: addr2ID}); status.Code(err) != codes.Unauthenticated {
			t.Fatalf("unauthenticated: want Unauthenticated, got %v", err)
		}
		if _, err := srv.UpdateShopPickupAddress(ctxWithService("order-service"), &userv1.UpdateShopPickupAddressRequest{AddressId: addr2ID}); status.Code(err) != codes.PermissionDenied {
			t.Fatalf("service token: want PermissionDenied, got %v", err)
		}
		if _, err := srv.UpdateShopPickupAddress(ctxWithUser(sellerID, RoleBuyer, ""), &userv1.UpdateShopPickupAddressRequest{AddressId: addr2ID}); status.Code(err) != codes.PermissionDenied {
			t.Fatalf("buyer role: want PermissionDenied, got %v", err)
		}
		if _, err := srv.UpdateShopPickupAddress(adminCtx, &userv1.UpdateShopPickupAddressRequest{AddressId: addr2ID}); status.Code(err) != codes.PermissionDenied {
			t.Fatalf("admin role: want PermissionDenied, got %v", err)
		}
		if _, err := srv.UpdateShopPickupAddress(ctxWithUser(sellerID, RoleSeller, ""), &userv1.UpdateShopPickupAddressRequest{AddressId: addr2ID}); status.Code(err) != codes.PermissionDenied {
			t.Fatalf("seller without shop_id claim: want PermissionDenied, got %v", err)
		}
		if _, err := srv.UpdateShopPickupAddress(ctxWithUser(otherUserID, RoleSeller, shopID), &userv1.UpdateShopPickupAddressRequest{AddressId: otherAddrID}); status.Code(err) != codes.PermissionDenied {
			t.Fatalf("mismatched owner user_id with forged shop_id claim: want PermissionDenied, got %v", err)
		}
	})

	t.Run("invalid or empty address_id returns InvalidArgument", func(t *testing.T) {
		for _, bad := range []string{"", "   ", "not-a-uuid"} {
			if _, err := srv.UpdateShopPickupAddress(sellerCtx, &userv1.UpdateShopPickupAddressRequest{AddressId: bad}); status.Code(err) != codes.InvalidArgument {
				t.Fatalf("address_id=%q: want InvalidArgument, got %v", bad, err)
			}
		}
	})

	t.Run("other user address returns PermissionDenied", func(t *testing.T) {
		if _, err := srv.UpdateShopPickupAddress(sellerCtx, &userv1.UpdateShopPickupAddressRequest{AddressId: otherAddrID}); status.Code(err) != codes.PermissionDenied {
			t.Fatalf("other user's address: want PermissionDenied, got %v", err)
		}
		got, err := srv.GetShopInternal(ctxWithService("shipping-service"), &userv1.GetShopInternalRequest{ShopId: shopID})
		if err != nil {
			t.Fatalf("GetShopInternal: %v", err)
		}
		if got.GetShop().GetPickupAddressId() != addr1ID {
			t.Fatalf("pickup_address_id mutated after denied update: got %q, want %q", got.GetShop().GetPickupAddressId(), addr1ID)
		}
	})

	t.Run("missing address returns NotFound", func(t *testing.T) {
		if _, err := srv.UpdateShopPickupAddress(sellerCtx, &userv1.UpdateShopPickupAddressRequest{AddressId: uuid.NewString()}); status.Code(err) != codes.NotFound {
			t.Fatalf("missing address: want NotFound, got %v", err)
		}
	})

	t.Run("non-ACTIVE shop returns FailedPrecondition", func(t *testing.T) {
		// PENDING shop
		if _, err := srv.UpdateShopPickupAddress(ctxWithUser(pendingSellerID, RoleSeller, pendingShopID), &userv1.UpdateShopPickupAddressRequest{AddressId: pendingAddr2ID}); status.Code(err) != codes.FailedPrecondition {
			t.Fatalf("PENDING shop: want FailedPrecondition, got %v", err)
		}

		// REJECTED shop
		if _, err := srv.AdminReviewShop(adminCtx, &userv1.AdminReviewShopRequest{
			ShopId:   pendingShopID,
			Decision: userv1.ReviewDecision_REVIEW_DECISION_REJECT,
			Reason:   "Ho so chua day du",
		}); err != nil {
			t.Fatalf("AdminReviewShop(REJECT): %v", err)
		}
		if _, err := srv.UpdateShopPickupAddress(ctxWithUser(pendingSellerID, RoleSeller, pendingShopID), &userv1.UpdateShopPickupAddressRequest{AddressId: pendingAddr2ID}); status.Code(err) != codes.FailedPrecondition {
			t.Fatalf("REJECTED shop: want FailedPrecondition, got %v", err)
		}
	})

	t.Run("rollback when audit insert fails preserves original pickup_address_id", func(t *testing.T) {
		origStore := srv.store
		srv.store = &failAuditStore{Store: origStore, err: errors.New("simulated audit failure")}
		_, err := srv.UpdateShopPickupAddress(sellerCtx, &userv1.UpdateShopPickupAddressRequest{AddressId: addr2ID})
		srv.store = origStore
		if status.Code(err) != codes.Internal {
			t.Fatalf("audit failure: want Internal, got %v", err)
		}
		got, err := srv.GetShopInternal(ctxWithService("shipping-service"), &userv1.GetShopInternalRequest{ShopId: shopID})
		if err != nil {
			t.Fatalf("GetShopInternal after rollback: %v", err)
		}
		if got.GetShop().GetPickupAddressId() != addr1ID {
			t.Fatalf("pickup_address_id after rollback = %q, want %q", got.GetShop().GetPickupAddressId(), addr1ID)
		}
	})

	t.Run("success updates pickup_address_id, writes audit log, and updates delete guard", func(t *testing.T) {
		store.mu.Lock()
		auditsBefore := len(store.auditLogs)
		store.mu.Unlock()

		resp, err := srv.UpdateShopPickupAddress(sellerCtx, &userv1.UpdateShopPickupAddressRequest{
			AddressId: "  " + addr2ID + "  ",
		})
		if err != nil {
			t.Fatalf("UpdateShopPickupAddress: %v", err)
		}
		if resp.GetShop().GetId() != shopID || resp.GetShop().GetPickupAddressId() != addr2ID {
			t.Fatalf("unexpected response shop: id=%q pickup_address_id=%q", resp.GetShop().GetId(), resp.GetShop().GetPickupAddressId())
		}

		// GetShopInternal (used by shipping/order live lookup) reflects new address immediately.
		got, err := srv.GetShopInternal(ctxWithService("shipping-service"), &userv1.GetShopInternalRequest{ShopId: shopID})
		if err != nil {
			t.Fatalf("GetShopInternal: %v", err)
		}
		if got.GetShop().GetPickupAddressId() != addr2ID {
			t.Fatalf("GetShopInternal pickup_address_id = %q, want %q", got.GetShop().GetPickupAddressId(), addr2ID)
		}

		// Audit log recorded with before/after pickup_address_id and no raw street address PII.
		store.mu.Lock()
		newAudits := append([]db.AuditLog(nil), store.auditLogs[auditsBefore:]...)
		store.mu.Unlock()
		if len(newAudits) != 1 {
			t.Fatalf("expected 1 audit log entry, got %d", len(newAudits))
		}
		al := newAudits[0]
		if al.Action != "seller.shop.pickup_address.update" || al.TargetType != "shop" || al.TargetID != shopID || al.ActorID != sellerID {
			t.Fatalf("unexpected audit log metadata: %+v", al)
		}
		var beforeMap, afterMap map[string]string
		if err := json.Unmarshal([]byte(al.BeforeJSON), &beforeMap); err != nil {
			t.Fatalf("unmarshal audit before_json: %v", err)
		}
		if err := json.Unmarshal([]byte(al.AfterJSON), &afterMap); err != nil {
			t.Fatalf("unmarshal audit after_json: %v", err)
		}
		if beforeMap["pickup_address_id"] != addr1ID || afterMap["pickup_address_id"] != addr2ID {
			t.Fatalf("audit before/after mismatch: before=%v after=%v", beforeMap, afterMap)
		}
		if strings.Contains(al.BeforeJSON+al.AfterJSON, "Tran Hung Dao") || strings.Contains(al.BeforeJSON+al.AfterJSON, "0901234567") {
			t.Fatalf("audit log must not contain raw street/phone PII: before=%s after=%s", al.BeforeJSON, al.AfterJSON)
		}

		// New pickup address is protected from DeleteAddress; old pickup address can now be deleted.
		if _, err := srv.DeleteAddress(sellerCtx, &userv1.DeleteAddressRequest{AddressId: addr2ID}); status.Code(err) != codes.FailedPrecondition {
			t.Fatalf("deleting active pickup_address_id: want FailedPrecondition, got %v", err)
		}
		if delResp, err := srv.DeleteAddress(sellerCtx, &userv1.DeleteAddressRequest{AddressId: addr1ID}); err != nil || !delResp.GetOk() {
			t.Fatalf("deleting old pickup_address_id after switch: err=%v resp=%+v", err, delResp)
		}

		// Idempotent repeat call with current pickup_address_id succeeds.
		if repeatResp, err := srv.UpdateShopPickupAddress(sellerCtx, &userv1.UpdateShopPickupAddressRequest{AddressId: addr2ID}); err != nil || repeatResp.GetShop().GetPickupAddressId() != addr2ID {
			t.Fatalf("idempotent update: err=%v resp=%+v", err, repeatResp)
		}
	})

	t.Run("SUSPENDED shop returns FailedPrecondition", func(t *testing.T) {
		now := srv.now()
		if _, err := store.SuspendShop(ctx, db.SuspendShopParams{
			ID:              shopID,
			SuspendedAt:     &now,
			SuspendedReason: "Vi pham chinh sach",
			UpdatedAt:       now,
		}); err != nil {
			t.Fatalf("SuspendShop: %v", err)
		}
		addr3ID := createAddr(sellerID, "77 Pasteur", "79", "26734")
		if _, err := srv.UpdateShopPickupAddress(sellerCtx, &userv1.UpdateShopPickupAddressRequest{AddressId: addr3ID}); status.Code(err) != codes.FailedPrecondition {
			t.Fatalf("SUSPENDED shop: want FailedPrecondition, got %v", err)
		}
	})
}
