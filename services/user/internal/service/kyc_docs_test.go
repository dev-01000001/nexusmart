package service

import (
	"context"
	"fmt"
	"os"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/services/user/internal/db"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

// Implement UpdateShopKYCDocKeys on *memStore without modifying server_test.go.
func (m *memStore) UpdateShopKYCDocKeys(_ context.Context, arg db.UpdateShopKYCDocKeysParams) (db.Shop, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	sh, ok := m.shops[arg.ID]
	if !ok {
		return db.Shop{}, pgx.ErrNoRows
	}
	sh.KycDocKeys = append([]string{}, arg.KycDocKeys...)
	m.shops[arg.ID] = sh
	return sh, nil
}

func TestB3_RegisterShopKYCDocKeys_ValidationPrivacyAndResubmit(t *testing.T) {
	srv, store, _, _, _ := newTestHarness(t)
	ctx := context.Background()

	ownerID := uuid.NewString()
	otherUserID := uuid.NewString()
	addrID := uuid.NewString()
	store.mu.Lock()
	store.users[ownerID] = db.User{ID: ownerID, FullName: "Chu Cua Hang", Email: "kyc-owner@example.com", Role: RoleBuyer, Status: StatusActive}
	store.addresses[addrID] = db.Address{ID: addrID, UserID: ownerID, ProvinceCode: "79", WardCode: "26734", StreetAddress: "123 Le Loi"}
	store.mu.Unlock()

	ownerCtx := ctxWithUser(ownerID, RoleBuyer, "")
	adminCtx := ctxWithUser(uuid.NewString(), RoleAdmin, "")

	doc1 := fmt.Sprintf("kyc/%s/%s.pdf", ownerID, uuid.NewString())
	doc2 := fmt.Sprintf("kyc/%s/%s.jpg", ownerID, uuid.NewString())
	otherUserDoc := fmt.Sprintf("kyc/%s/%s.pdf", otherUserID, uuid.NewString())

	// 1. Neither business_license_doc nor kyc_doc_keys -> InvalidArgument.
	if _, err := srv.RegisterShop(ownerCtx, &userv1.RegisterShopRequest{
		Name:            "Cua Hang KYC",
		PickupAddressId: addrID,
		ContactPhone:    "0901234567",
	}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("empty docs: want InvalidArgument, got %v", err)
	}

	// 2. Cross-owner KYC key -> InvalidArgument (blocks attaching another user's private document).
	if _, err := srv.RegisterShop(ownerCtx, &userv1.RegisterShopRequest{
		Name:            "Cua Hang KYC",
		PickupAddressId: addrID,
		ContactPhone:    "0901234567",
		KycDocKeys:      []string{otherUserDoc},
	}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("cross-owner key: want InvalidArgument, got %v", err)
	}

	// 3. Public media URL / wrong extension / traversal -> InvalidArgument.
	for _, bad := range []string{
		"/media/shops/" + ownerID + "/abc.jpg",
		fmt.Sprintf("kyc/%s/../%s.pdf", ownerID, uuid.NewString()),
		fmt.Sprintf("kyc/%s/%s.svg", ownerID, uuid.NewString()),
		fmt.Sprintf("kyc/%s/not-a-uuid.pdf", ownerID),
	} {
		if _, err := srv.RegisterShop(ownerCtx, &userv1.RegisterShopRequest{
			Name:            "Cua Hang KYC",
			PickupAddressId: addrID,
			ContactPhone:    "0901234567",
			KycDocKeys:      []string{bad},
		}); status.Code(err) != codes.InvalidArgument {
			t.Fatalf("bad key %q: want InvalidArgument, got %v", bad, err)
		}
	}

	// 4. More than 5 unique keys -> InvalidArgument.
	tooMany := make([]string, 6)
	for i := range tooMany {
		tooMany[i] = fmt.Sprintf("kyc/%s/%s.png", ownerID, uuid.NewString())
	}
	if _, err := srv.RegisterShop(ownerCtx, &userv1.RegisterShopRequest{
		Name:            "Cua Hang KYC",
		PickupAddressId: addrID,
		ContactPhone:    "0901234567",
		KycDocKeys:      tooMany,
	}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf(">5 KYC keys: want InvalidArgument, got %v", err)
	}

	// 5. Valid KYC keys only (deduplicated, no free-text business_license_doc required) succeeds.
	regResp, err := srv.RegisterShop(ownerCtx, &userv1.RegisterShopRequest{
		Name:            "Cua Hang KYC",
		PickupAddressId: addrID,
		ContactPhone:    "0901234567",
		KycDocKeys:      []string{doc1, doc2, doc1},
	})
	if err != nil {
		t.Fatalf("RegisterShop with kyc_doc_keys: %v", err)
	}
	wantKeys := []string{doc1, doc2}
	if !reflect.DeepEqual(regResp.GetShop().GetKycDocKeys(), wantKeys) {
		t.Fatalf("kyc_doc_keys = %v, want %v", regResp.GetShop().GetKycDocKeys(), wantKeys)
	}
	shopID := regResp.GetShop().GetId()

	// 6. Owner and admin see kyc_doc_keys; public anonymous caller on active shop NEVER sees kyc_doc_keys.
	adminGot, err := srv.GetShop(adminCtx, &userv1.GetShopRequest{ShopId: shopID})
	if err != nil || !reflect.DeepEqual(adminGot.GetShop().GetKycDocKeys(), wantKeys) {
		t.Fatalf("admin GetShop kyc_doc_keys = %v err=%v, want %v", adminGot.GetShop().GetKycDocKeys(), err, wantKeys)
	}

	// Reject -> resubmit replaces kyc_doc_keys.
	if _, err := srv.AdminReviewShop(adminCtx, &userv1.AdminReviewShopRequest{
		ShopId:   shopID,
		Decision: userv1.ReviewDecision_REVIEW_DECISION_REJECT,
		Reason:   "Bo sung anh ro net",
	}); err != nil {
		t.Fatalf("AdminReviewShop(REJECT): %v", err)
	}
	doc3 := fmt.Sprintf("kyc/%s/%s.png", ownerID, uuid.NewString())
	resubResp, err := srv.RegisterShop(ownerCtx, &userv1.RegisterShopRequest{
		Name:            "Cua Hang KYC",
		PickupAddressId: addrID,
		ContactPhone:    "0901234567",
		KycDocKeys:      []string{doc3},
	})
	if err != nil || !reflect.DeepEqual(resubResp.GetShop().GetKycDocKeys(), []string{doc3}) {
		t.Fatalf("resubmit kyc_doc_keys = %v err=%v, want [%s]", resubResp.GetShop().GetKycDocKeys(), err, doc3)
	}

	// Approve shop -> anonymous public GetShop must strip kyc_doc_keys and business_license_doc.
	if _, err := srv.AdminReviewShop(adminCtx, &userv1.AdminReviewShopRequest{
		ShopId:   shopID,
		Decision: userv1.ReviewDecision_REVIEW_DECISION_APPROVE,
	}); err != nil {
		t.Fatalf("AdminReviewShop(APPROVE): %v", err)
	}
	pubGot, err := srv.GetShop(ctx, &userv1.GetShopRequest{ShopId: shopID})
	if err != nil {
		t.Fatalf("public GetShop: %v", err)
	}
	if len(pubGot.GetShop().GetKycDocKeys()) != 0 {
		t.Fatalf("public GetShop leaked kyc_doc_keys: %v", pubGot.GetShop().GetKycDocKeys())
	}
}

func TestB3_ShopKYCDocKeys_Postgres(t *testing.T) {
	if strings.TrimSpace(os.Getenv("TEST_USER_DB_URL")) == "" {
		t.Skip("set TEST_USER_DB_URL to run real Postgres integration tests")
	}

	ctx := context.Background()
	pool, _ := openTempUserPGPool(t)
	if err := db.RunMigrations(ctx, pool); err != nil {
		t.Fatalf("RunMigrations: %v", err)
	}
	box := newTestBankAccountBox(t)
	srv, _, _ := newPGServerWithLog(t, pool, box, nil)

	ownerID := insertPGUserWithRole(ctx, t, pool, "PG KYC Owner", "pg-kyc-owner@example.com", RoleBuyer)
	addrID := uuid.NewString()
	if _, err := pool.Exec(ctx, `
		INSERT INTO addresses (id, user_id, recipient_name, recipient_phone, province_code, ward_code, street_address)
		VALUES ($1, $2, 'Owner', '0901234567', '79', '26734', '123 Le Loi')
	`, addrID, ownerID); err != nil {
		t.Fatalf("insert address: %v", err)
	}

	docKey := fmt.Sprintf("kyc/%s/%s.pdf", ownerID, uuid.NewString())
	ownerCtx := ctxWithUser(ownerID, RoleBuyer, "")
	resp, err := srv.RegisterShop(ownerCtx, &userv1.RegisterShopRequest{
		Name:            "PG KYC Shop",
		PickupAddressId: addrID,
		ContactPhone:    "0901234567",
		KycDocKeys:      []string{docKey},
	})
	if err != nil {
		t.Fatalf("PG RegisterShop: %v", err)
	}
	if !reflect.DeepEqual(resp.GetShop().GetKycDocKeys(), []string{docKey}) {
		t.Fatalf("PG RegisterShop kyc_doc_keys = %v, want [%s]", resp.GetShop().GetKycDocKeys(), docKey)
	}

	got, err := srv.GetShop(ownerCtx, &userv1.GetShopRequest{ShopId: resp.GetShop().GetId()})
	if err != nil || !reflect.DeepEqual(got.GetShop().GetKycDocKeys(), []string{docKey}) {
		t.Fatalf("PG GetShop kyc_doc_keys = %v err=%v", got.GetShop().GetKycDocKeys(), err)
	}
}

func TestUCA01_ShopFromAdminListRow_PreservesKYCDocKeys(t *testing.T) {
	now := time.Date(2026, 12, 9, 2, 0, 0, 0, time.UTC)
	ownerID := uuid.NewString()
	wantKeys := []string{
		fmt.Sprintf("kyc/%s/%s.png", ownerID, uuid.NewString()),
		fmt.Sprintf("kyc/%s/%s.pdf", ownerID, uuid.NewString()),
	}
	row := db.AdminListShopsRow{
		ID:                 uuid.NewString(),
		OwnerUserID:        ownerID,
		Name:               "KYCShop Admin List",
		Slug:               "kycshop-admin-list",
		Description:        "Pending KYC verification",
		PickupAddressID:    uuid.NewString(),
		ContactPhone:       "0901234567",
		BusinessLicenseDoc: "GPKD-001",
		Status:             ShopStatusPending,
		CreatedAt:          now,
		UpdatedAt:          now,
		StatusVersion:      1,
		KycDocKeys:         append([]string(nil), wantKeys...),
		BankReviewPending:  true,
	}

	shop := shopFromAdminListRow(row)
	if !reflect.DeepEqual(shop.KycDocKeys, wantKeys) {
		t.Fatalf("shopFromAdminListRow KycDocKeys = %v, want %v", shop.KycDocKeys, wantKeys)
	}
	// Mutating the mapped slice must not alias/mutate the source row slice.
	shop.KycDocKeys[0] = "mutated"
	if row.KycDocKeys[0] != wantKeys[0] {
		t.Fatalf("shopFromAdminListRow aliased KycDocKeys slice")
	}

	protoShop := toAdminProtoShop(shopFromAdminListRow(row), row.BankReviewPending)
	if !reflect.DeepEqual(protoShop.GetKycDocKeys(), wantKeys) {
		t.Fatalf("toAdminProtoShop KycDocKeys = %v, want %v", protoShop.GetKycDocKeys(), wantKeys)
	}
	if !protoShop.GetBankReviewPending() {
		t.Fatalf("toAdminProtoShop BankReviewPending = false, want true")
	}
}

func TestUCA01_AdminListShops_ReturnsKYCDocKeys_Postgres(t *testing.T) {
	if strings.TrimSpace(os.Getenv("TEST_USER_DB_URL")) == "" {
		t.Skip("set TEST_USER_DB_URL to run real Postgres integration tests")
	}

	ctx := context.Background()
	pool, _ := openTempUserPGPool(t)
	if err := db.RunMigrations(ctx, pool); err != nil {
		t.Fatalf("RunMigrations: %v", err)
	}
	box := newTestBankAccountBox(t)
	srv, _, _ := newPGServerWithLog(t, pool, box, nil)

	adminID := insertPGUserWithRole(ctx, t, pool, "PG KYC Admin", "pg-kyc-admin@example.com", RoleAdmin)
	ownerID := insertPGUserWithRole(ctx, t, pool, "PG KYC Seller", "pg-kyc-seller@example.com", RoleBuyer)
	addrID := uuid.NewString()
	if _, err := pool.Exec(ctx, `
		INSERT INTO addresses (id, user_id, recipient_name, recipient_phone, province_code, ward_code, street_address)
		VALUES ($1, $2, 'Seller', '0901234567', '79', '26734', '123 Le Loi')
	`, addrID, ownerID); err != nil {
		t.Fatalf("insert address: %v", err)
	}

	wantKeys := []string{
		fmt.Sprintf("kyc/%s/%s.png", ownerID, uuid.NewString()),
		fmt.Sprintf("kyc/%s/%s.pdf", ownerID, uuid.NewString()),
	}
	ownerCtx := ctxWithUser(ownerID, RoleBuyer, "")
	regResp, err := srv.RegisterShop(ownerCtx, &userv1.RegisterShopRequest{
		Name:            "PG AdminList KYC Shop",
		PickupAddressId: addrID,
		ContactPhone:    "0901234567",
		KycDocKeys:      wantKeys,
	})
	if err != nil {
		t.Fatalf("PG RegisterShop: %v", err)
	}
	shopID := regResp.GetShop().GetId()

	adminCtx := ctxWithUser(adminID, RoleAdmin, "")
	for _, tc := range []struct {
		name    string
		keyword string
	}{
		{name: "status_pending_all", keyword: ""},
		{name: "status_pending_by_shop_id", keyword: shopID},
	} {
		t.Run(tc.name, func(t *testing.T) {
			listResp, listErr := srv.AdminListShops(adminCtx, &userv1.AdminListShopsRequest{
				Status:   userv1.ShopStatus_SHOP_STATUS_PENDING,
				Keyword:  tc.keyword,
				Page:     1,
				PageSize: 20,
			})
			if listErr != nil {
				t.Fatalf("PG AdminListShops(%s): %v", tc.name, listErr)
			}
			var found *userv1.Shop
			for _, sh := range listResp.GetShops() {
				if sh.GetId() == shopID {
					found = sh
					break
				}
			}
			if found == nil {
				t.Fatalf("PG AdminListShops(%s): shop %s not found in %d items", tc.name, shopID, len(listResp.GetShops()))
			}
			if !reflect.DeepEqual(found.GetKycDocKeys(), wantKeys) {
				t.Fatalf("PG AdminListShops(%s) kyc_doc_keys = %v, want %v", tc.name, found.GetKycDocKeys(), wantKeys)
			}
		})
	}
}
