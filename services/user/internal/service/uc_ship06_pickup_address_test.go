package service

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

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

func TestUCSHIP06_PickupAddressRequiresProvinceAndWard(t *testing.T) {
	srv, store, _, pub, _ := newTestHarness(t)
	ctx := context.Background()

	sellerID := registerActiveUser(t, srv, pub, "ship06-ward-seller@example.com", "0902223344")
	regBuyerID := registerActiveUser(t, srv, pub, "ship06-ward-buyer@example.com", "0903334455")
	adminID := registerActiveUser(t, srv, pub, "ship06-ward-admin@example.com", "0908889900")

	validAddrResp, err := srv.CreateAddress(ctxWithUser(sellerID, RoleBuyer, ""), &userv1.CreateAddressRequest{
		UserId:         sellerID,
		RecipientName:  "Kho Hop Le",
		RecipientPhone: "0902223344",
		ProvinceCode:   "79",
		ProvinceName:   "TP. Ho Chi Minh",
		WardCode:       "26734",
		WardName:       "Phuong Ben Nghe",
		StreetAddress:  "12 Le Loi",
	})
	if err != nil {
		t.Fatalf("CreateAddress valid: %v", err)
	}
	validAddrID := validAddrResp.GetAddress().GetId()

	regResp, err := srv.RegisterShop(ctxWithUser(sellerID, RoleBuyer, ""), &userv1.RegisterShopRequest{
		UserId:             sellerID,
		Name:               "Shop Ward Guard",
		Description:        "Test",
		PickupAddressId:    validAddrID,
		ContactPhone:       "0902223344",
		BusinessLicenseDoc: "https://cdn.example.com/gpkd-ward.pdf",
	})
	if err != nil {
		t.Fatalf("RegisterShop valid: %v", err)
	}
	shopID := regResp.GetShop().GetId()
	if _, err := srv.AdminReviewShop(ctxWithUser(adminID, RoleSuperAdmin, ""), &userv1.AdminReviewShopRequest{
		ShopId:   shopID,
		Decision: userv1.ReviewDecision_REVIEW_DECISION_APPROVE,
	}); err != nil {
		t.Fatalf("AdminReviewShop: %v", err)
	}

	// Seed legacy/incomplete addresses directly into store (bypassing CreateAddress).
	seedIncomplete := func(userID, prov, ward string) string {
		id := uuid.NewString()
		store.mu.Lock()
		store.addresses[id] = db.Address{
			ID:             id,
			UserID:         userID,
			RecipientName:  "Kho Thieu Ma",
			RecipientPhone: "0902223344",
			ProvinceCode:   prov,
			WardCode:       ward,
			StreetAddress:  "99 Legacy St",
		}
		store.mu.Unlock()
		return id
	}

	sellerNoWard := seedIncomplete(sellerID, "79", "")
	sellerNoProv := seedIncomplete(sellerID, "", "26734")
	sellerCtx := ctxWithUser(sellerID, RoleSeller, shopID)

	for _, tc := range []struct {
		name string
		id   string
	}{
		{"missing ward_code", sellerNoWard},
		{"missing province_code", sellerNoProv},
	} {
		t.Run("UpdateShopPickupAddress "+tc.name, func(t *testing.T) {
			_, err := srv.UpdateShopPickupAddress(sellerCtx, &userv1.UpdateShopPickupAddressRequest{AddressId: tc.id})
			if status.Code(err) != codes.InvalidArgument || !strings.Contains(err.Error(), "pickup address must have province and ward") {
				t.Fatalf("want InvalidArgument(pickup address must have province and ward), got %v", err)
			}
			got, gErr := srv.GetShopInternal(ctxWithService("shipping-service"), &userv1.GetShopInternalRequest{ShopId: shopID})
			if gErr != nil || got.GetShop().GetPickupAddressId() != validAddrID {
				t.Fatalf("pickup_address_id mutated on invalid address: got=%q err=%v", got.GetShop().GetPickupAddressId(), gErr)
			}
		})
	}

	buyerNoWard := seedIncomplete(regBuyerID, "79", "   ")
	buyerNoProv := seedIncomplete(regBuyerID, "   ", "26734")
	buyerCtx := ctxWithUser(regBuyerID, RoleBuyer, "")

	for _, tc := range []struct {
		name string
		id   string
	}{
		{"missing ward_code", buyerNoWard},
		{"missing province_code", buyerNoProv},
	} {
		t.Run("RegisterShop "+tc.name, func(t *testing.T) {
			_, err := srv.RegisterShop(buyerCtx, &userv1.RegisterShopRequest{
				UserId:             regBuyerID,
				Name:               "Shop Incomplete " + tc.name,
				Description:        "Test",
				PickupAddressId:    tc.id,
				ContactPhone:       "0903334455",
				BusinessLicenseDoc: "https://cdn.example.com/gpkd-inc.pdf",
			})
			if status.Code(err) != codes.InvalidArgument || !strings.Contains(err.Error(), "pickup address must have province and ward") {
				t.Fatalf("RegisterShop %s: want InvalidArgument(pickup address must have province and ward), got %v", tc.name, err)
			}
		})
	}
	_ = ctx
}

// TestUCSHIP06_PickupAddressDeleteRaceSerialization verifies review3 #3:
// UpdateShopPickupAddress / RegisterShop (GetAddressByIDForShare) and DeleteAddress
// (GetAddressByIDForUpdate before ExistsActiveShopByPickupAddressID) serialize on the
// address row so shops.pickup_address_id can never dangle to a deleted address and never deadlocks.
func TestUCSHIP06_PickupAddressDeleteRaceSerialization(t *testing.T) {
	t.Run("UpdateShopPickupAddress holds FOR SHARE so concurrent DeleteAddress cannot delete addrB", func(t *testing.T) {
		srv, store, _, pub, _ := newTestHarness(t)

		sellerID := registerActiveUser(t, srv, pub, "race-upd-seller@example.com", "0905112233")
		adminID := registerActiveUser(t, srv, pub, "race-upd-admin@example.com", "0905998877")

		createAddr := func(street string) string {
			t.Helper()
			r, err := srv.CreateAddress(ctxWithUser(sellerID, RoleBuyer, ""), &userv1.CreateAddressRequest{
				UserId:         sellerID,
				RecipientName:  "Kho " + street,
				RecipientPhone: "0905112233",
				ProvinceCode:   "79",
				ProvinceName:   "TP. Ho Chi Minh",
				WardCode:       "26734",
				WardName:       "Ben Nghe",
				StreetAddress:  street,
			})
			if err != nil {
				t.Fatalf("CreateAddress: %v", err)
			}
			return r.GetAddress().GetId()
		}
		addrA := createAddr("10 Le Loi")
		addrB := createAddr("20 Nguyen Hue")

		regResp, err := srv.RegisterShop(ctxWithUser(sellerID, RoleBuyer, ""), &userv1.RegisterShopRequest{
			UserId:             sellerID,
			Name:               "Shop Race Upd",
			Description:        "Race test",
			PickupAddressId:    addrA,
			ContactPhone:       "0905112233",
			BusinessLicenseDoc: "https://cdn.example.com/race-upd.pdf",
		})
		if err != nil {
			t.Fatalf("RegisterShop: %v", err)
		}
		shopID := regResp.GetShop().GetId()
		if _, err := srv.AdminReviewShop(ctxWithUser(adminID, RoleSuperAdmin, ""), &userv1.AdminReviewShopRequest{
			ShopId:   shopID,
			Decision: userv1.ReviewDecision_REVIEW_DECISION_APPROVE,
		}); err != nil {
			t.Fatalf("AdminReviewShop: %v", err)
		}

		sellerCtx := ctxWithUser(sellerID, RoleSeller, shopID)

		// Pause UpdateShopPickupAddress right after reading addrB inside WithTx, while a concurrent
		// DeleteAddress(addrB) races in. Without FOR SHARE/FOR UPDATE, DeleteAddress slips through
		// during the pause and deletes addrB, leaving shop.pickup_address_id dangling!
		var hooked atomic.Bool
		updateReadAddr := make(chan struct{})
		releaseUpdate := make(chan struct{})
		store.mu.Lock()
		store.onAfterGetAddress = func(id string) {
			if id == addrB && hooked.CompareAndSwap(false, true) {
				close(updateReadAddr)
				<-releaseUpdate
			}
		}
		store.mu.Unlock()

		updErrCh := make(chan error, 1)
		go func() {
			_, err := srv.UpdateShopPickupAddress(sellerCtx, &userv1.UpdateShopPickupAddressRequest{AddressId: addrB})
			updErrCh <- err
		}()

		<-updateReadAddr
		delErrCh := make(chan error, 1)
		go func() {
			_, err := srv.DeleteAddress(sellerCtx, &userv1.DeleteAddressRequest{AddressId: addrB})
			delErrCh <- err
		}()

		// Give DeleteAddress a short window to either erroneously slip through (bug) or block on FOR UPDATE (fix).
		time.Sleep(40 * time.Millisecond)
		close(releaseUpdate)

		updErr := <-updErrCh
		delErr := <-delErrCh

		if updErr == nil && delErr == nil {
			t.Fatalf("RACE BUG: both UpdateShopPickupAddress(addrB) and DeleteAddress(addrB) succeeded")
		}
		if updErr != nil {
			t.Fatalf("UpdateShopPickupAddress should win after acquiring FOR SHARE first, got %v", updErr)
		}
		if status.Code(delErr) != codes.FailedPrecondition {
			t.Fatalf("DeleteAddress must fail with FailedPrecondition after UpdateShopPickupAddress commits, got %v", delErr)
		}
		store.mu.Lock()
		gotShop := store.shops[shopID]
		_, addrExists := store.addresses[gotShop.PickupAddressID]
		store.mu.Unlock()
		if gotShop.PickupAddressID != addrB || !addrExists {
			t.Fatalf("dangling pickup_address_id: shop.pickup=%q exists=%v", gotShop.PickupAddressID, addrExists)
		}
	})

	t.Run("DeleteAddress holds FOR UPDATE so concurrent UpdateShopPickupAddress fails NotFound instead of dangling", func(t *testing.T) {
		srv, store, _, pub, _ := newTestHarness(t)

		sellerID := registerActiveUser(t, srv, pub, "race-del-seller@example.com", "0906112233")
		adminID := registerActiveUser(t, srv, pub, "race-del-admin@example.com", "0906998877")

		createAddr := func(street string) string {
			t.Helper()
			r, err := srv.CreateAddress(ctxWithUser(sellerID, RoleBuyer, ""), &userv1.CreateAddressRequest{
				UserId:         sellerID,
				RecipientName:  "Kho " + street,
				RecipientPhone: "0906112233",
				ProvinceCode:   "79",
				ProvinceName:   "TP. Ho Chi Minh",
				WardCode:       "26734",
				WardName:       "Ben Nghe",
				StreetAddress:  street,
			})
			if err != nil {
				t.Fatalf("CreateAddress: %v", err)
			}
			return r.GetAddress().GetId()
		}
		addrA := createAddr("10 Le Loi")
		addrB := createAddr("20 Nguyen Hue")

		regResp, err := srv.RegisterShop(ctxWithUser(sellerID, RoleBuyer, ""), &userv1.RegisterShopRequest{
			UserId:             sellerID,
			Name:               "Shop Race Del",
			Description:        "Race test",
			PickupAddressId:    addrA,
			ContactPhone:       "0906112233",
			BusinessLicenseDoc: "https://cdn.example.com/race-del.pdf",
		})
		if err != nil {
			t.Fatalf("RegisterShop: %v", err)
		}
		shopID := regResp.GetShop().GetId()
		if _, err := srv.AdminReviewShop(ctxWithUser(adminID, RoleSuperAdmin, ""), &userv1.AdminReviewShopRequest{
			ShopId:   shopID,
			Decision: userv1.ReviewDecision_REVIEW_DECISION_APPROVE,
		}); err != nil {
			t.Fatalf("AdminReviewShop: %v", err)
		}
		sellerCtx := ctxWithUser(sellerID, RoleSeller, shopID)

		// Pause DeleteAddress after ExistsActiveShopByPickupAddressID while UpdateShopPickupAddress(addrB) races in.
		var hooked atomic.Bool
		delChecked := make(chan struct{})
		releaseDel := make(chan struct{})
		store.mu.Lock()
		store.onAfterExistsShopPickup = func(id string) {
			if id == addrB && hooked.CompareAndSwap(false, true) {
				close(delChecked)
				<-releaseDel
			}
		}
		store.mu.Unlock()

		delErrCh := make(chan error, 1)
		go func() {
			_, err := srv.DeleteAddress(sellerCtx, &userv1.DeleteAddressRequest{AddressId: addrB})
			delErrCh <- err
		}()

		<-delChecked
		updErrCh := make(chan error, 1)
		go func() {
			_, err := srv.UpdateShopPickupAddress(sellerCtx, &userv1.UpdateShopPickupAddressRequest{AddressId: addrB})
			updErrCh <- err
		}()

		time.Sleep(40 * time.Millisecond)
		close(releaseDel)

		delErr := <-delErrCh
		updErr := <-updErrCh

		if delErr != nil {
			t.Fatalf("DeleteAddress should win when it locked FOR UPDATE first, got %v", delErr)
		}
		if status.Code(updErr) != codes.NotFound {
			t.Fatalf("UpdateShopPickupAddress must fail NotFound after DeleteAddress commits, got %v", updErr)
		}
		store.mu.Lock()
		gotShop := store.shops[shopID]
		_, addrExists := store.addresses[gotShop.PickupAddressID]
		store.mu.Unlock()
		if gotShop.PickupAddressID != addrA || !addrExists {
			t.Fatalf("shop pickup should remain valid addrA: pickup=%q exists=%v", gotShop.PickupAddressID, addrExists)
		}
	})

	t.Run("RegisterShop holds FOR SHARE so concurrent DeleteAddress cannot delete pickup address", func(t *testing.T) {
		srv, store, _, pub, _ := newTestHarness(t)
		buyerID := registerActiveUser(t, srv, pub, "race-reg-buyer@example.com", "0907112233")
		buyerCtx := ctxWithUser(buyerID, RoleBuyer, "")

		addrResp, err := srv.CreateAddress(buyerCtx, &userv1.CreateAddressRequest{
			UserId:         buyerID,
			RecipientName:  "Kho Dang Ky",
			RecipientPhone: "0907112233",
			ProvinceCode:   "79",
			ProvinceName:   "TP. Ho Chi Minh",
			WardCode:       "26734",
			WardName:       "Ben Nghe",
			StreetAddress:  "30 Dong Khoi",
		})
		if err != nil {
			t.Fatalf("CreateAddress: %v", err)
		}
		addrID := addrResp.GetAddress().GetId()

		var hooked atomic.Bool
		regReadAddr := make(chan struct{})
		releaseReg := make(chan struct{})
		store.mu.Lock()
		store.onAfterGetAddress = func(id string) {
			if id == addrID && hooked.CompareAndSwap(false, true) {
				close(regReadAddr)
				<-releaseReg
			}
		}
		store.mu.Unlock()

		var regShopID string
		regErrCh := make(chan error, 1)
		go func() {
			resp, err := srv.RegisterShop(buyerCtx, &userv1.RegisterShopRequest{
				UserId:             buyerID,
				Name:               "Shop Race Reg",
				Description:        "Race test",
				PickupAddressId:    addrID,
				ContactPhone:       "0907112233",
				BusinessLicenseDoc: "https://cdn.example.com/race-reg.pdf",
			})
			if resp != nil && resp.GetShop() != nil {
				regShopID = resp.GetShop().GetId()
			}
			regErrCh <- err
		}()

		<-regReadAddr
		delErrCh := make(chan error, 1)
		go func() {
			_, err := srv.DeleteAddress(buyerCtx, &userv1.DeleteAddressRequest{AddressId: addrID})
			delErrCh <- err
		}()

		time.Sleep(40 * time.Millisecond)
		close(releaseReg)

		regErr := <-regErrCh
		delErr := <-delErrCh
		if regErr == nil && delErr == nil {
			t.Fatalf("RACE BUG: both RegisterShop and DeleteAddress succeeded on %s", addrID)
		}
		if regErr != nil {
			t.Fatalf("RegisterShop should succeed after locking FOR SHARE first, got %v", regErr)
		}
		if status.Code(delErr) != codes.FailedPrecondition {
			t.Fatalf("DeleteAddress must fail FailedPrecondition after RegisterShop commits, got %v", delErr)
		}
		store.mu.Lock()
		gotShop := store.shops[regShopID]
		_, addrExists := store.addresses[gotShop.PickupAddressID]
		store.mu.Unlock()
		if gotShop.PickupAddressID != addrID || !addrExists {
			t.Fatalf("dangling pickup_address_id after RegisterShop: pickup=%q exists=%v", gotShop.PickupAddressID, addrExists)
		}
	})

	t.Run("parallel hammer UpdateShopPickupAddress and DeleteAddress never deadlocks or dangles", func(t *testing.T) {
		srv, store, _, pub, _ := newTestHarness(t)
		sellerID := registerActiveUser(t, srv, pub, "race-hammer-seller@example.com", "0908112233")
		adminID := registerActiveUser(t, srv, pub, "race-hammer-admin@example.com", "0908998877")

		createAddr := func(street string) string {
			t.Helper()
			r, err := srv.CreateAddress(ctxWithUser(sellerID, RoleBuyer, ""), &userv1.CreateAddressRequest{
				UserId:         sellerID,
				RecipientName:  "Kho " + street,
				RecipientPhone: "0908112233",
				ProvinceCode:   "79",
				ProvinceName:   "TP. Ho Chi Minh",
				WardCode:       "26734",
				WardName:       "Ben Nghe",
				StreetAddress:  street,
			})
			if err != nil {
				t.Fatalf("CreateAddress: %v", err)
			}
			return r.GetAddress().GetId()
		}
		addrBase := createAddr("Base")
		regResp, err := srv.RegisterShop(ctxWithUser(sellerID, RoleBuyer, ""), &userv1.RegisterShopRequest{
			UserId:             sellerID,
			Name:               "Shop Race Hammer",
			Description:        "Hammer",
			PickupAddressId:    addrBase,
			ContactPhone:       "0908112233",
			BusinessLicenseDoc: "https://cdn.example.com/hammer.pdf",
		})
		if err != nil {
			t.Fatalf("RegisterShop: %v", err)
		}
		shopID := regResp.GetShop().GetId()
		if _, err := srv.AdminReviewShop(ctxWithUser(adminID, RoleSuperAdmin, ""), &userv1.AdminReviewShopRequest{
			ShopId:   shopID,
			Decision: userv1.ReviewDecision_REVIEW_DECISION_APPROVE,
		}); err != nil {
			t.Fatalf("AdminReviewShop: %v", err)
		}
		sellerCtx := ctxWithUser(sellerID, RoleSeller, shopID)

		for i := 0; i < 20; i++ {
			cand := createAddr("Candidate")
			var wg sync.WaitGroup
			wg.Add(2)
			go func() {
				defer wg.Done()
				_, _ = srv.UpdateShopPickupAddress(sellerCtx, &userv1.UpdateShopPickupAddressRequest{AddressId: cand})
			}()
			go func() {
				defer wg.Done()
				_, _ = srv.DeleteAddress(sellerCtx, &userv1.DeleteAddressRequest{AddressId: cand})
			}()
			wg.Wait()

			store.mu.Lock()
			gotShop := store.shops[shopID]
			_, exists := store.addresses[gotShop.PickupAddressID]
			store.mu.Unlock()
			if !exists {
				t.Fatalf("iteration %d: dangling pickup_address_id=%q", i, gotShop.PickupAddressID)
			}
		}
	})
}
