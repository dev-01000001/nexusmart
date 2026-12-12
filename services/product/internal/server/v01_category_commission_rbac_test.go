package server

import (
	"testing"
	"time"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/product/internal/store"
)

func TestV01_CreateCategoryCommissionRateRequiresFeesCategoryWrite(t *testing.T) {
	srv := New(store.NewMemoryStore(), nil)
	now := time.Date(2026, 12, 12, 10, 0, 0, 0, time.UTC)
	srv.SetClock(func() time.Time { return now })

	modCtx := ctxWithRole("staff-mod", auth.RoleModerator, "")
	opsCtx := ctxWithRole("staff-ops", auth.RoleOps, "")
	adminCtx := ctxWithRole("staff-admin", auth.RoleAdmin, "")
	superCtx := ctxWithRole("staff-super", auth.RoleSuperAdmin, "")
	accCtx := ctxWithRole("staff-acc", auth.RoleAccountant, "")

	// Moderator and ops cannot set non-default commission_rate_bps (including 0% or custom rates).
	for _, tc := range []struct {
		name string
		ctx  func() *productv1.CreateCategoryRequest
	}{
		{"moderator_zero_bps", func() *productv1.CreateCategoryRequest {
			return &productv1.CreateCategoryRequest{Name: "Zero Mod", Slug: "zero-mod", CommissionRateBps: 0}
		}},
		{"moderator_custom_bps", func() *productv1.CreateCategoryRequest {
			return &productv1.CreateCategoryRequest{Name: "Custom Mod", Slug: "custom-mod", CommissionRateBps: 850}
		}},
	} {
		if _, err := srv.CreateCategory(modCtx, tc.ctx()); status.Code(err) != codes.PermissionDenied {
			t.Fatalf("%s: want PermissionDenied, got %v", tc.name, err)
		}
	}
	for _, tc := range []struct {
		name string
		bps  int32
		slug string
	}{
		{"ops_zero_bps", 0, "zero-ops"},
		{"ops_custom_bps", 10000, "max-ops"},
	} {
		if _, err := srv.CreateCategory(opsCtx, &productv1.CreateCategoryRequest{
			Name: "Ops Cat", Slug: tc.slug, CommissionRateBps: tc.bps,
		}); status.Code(err) != codes.PermissionDenied {
			t.Fatalf("%s: want PermissionDenied, got %v", tc.name, err)
		}
	}

	// Moderator and ops can still create categories with the default commission rate (500 bps).
	modCat, err := srv.CreateCategory(modCtx, &productv1.CreateCategoryRequest{
		Name: "Mod Default", Slug: "mod-default", CommissionRateBps: 500,
	})
	if err != nil {
		t.Fatalf("moderator CreateCategory with default 500 bps: unexpected err %v", err)
	}
	if modCat.GetCategory().GetCommissionRateBps() != 500 {
		t.Fatalf("moderator default category bps: want 500, got %d", modCat.GetCategory().GetCommissionRateBps())
	}
	opsCat, err := srv.CreateCategory(opsCtx, &productv1.CreateCategoryRequest{
		Name: "Ops Default", Slug: "ops-default", CommissionRateBps: 500,
	})
	if err != nil {
		t.Fatalf("ops CreateCategory with default 500 bps: unexpected err %v", err)
	}
	if opsCat.GetCategory().GetCommissionRateBps() != 500 {
		t.Fatalf("ops default category bps: want 500, got %d", opsCat.GetCategory().GetCommissionRateBps())
	}

	// Admin and super_admin can create categories with any valid commission_rate_bps (including 0 and custom).
	adminCat, err := srv.CreateCategory(adminCtx, &productv1.CreateCategoryRequest{
		Name: "Admin Custom", Slug: "admin-custom", CommissionRateBps: 0,
	})
	if err != nil || adminCat.GetCategory().GetCommissionRateBps() != 0 {
		t.Fatalf("admin CreateCategory(0 bps): resp=%+v err=%v", adminCat, err)
	}
	superCat, err := srv.CreateCategory(superCtx, &productv1.CreateCategoryRequest{
		Name: "Super Custom", Slug: "super-custom", CommissionRateBps: 1200,
	})
	if err != nil || superCat.GetCategory().GetCommissionRateBps() != 1200 {
		t.Fatalf("super_admin CreateCategory(1200 bps): resp=%+v err=%v", superCat, err)
	}

	// Accountant lacks categories.write, so CreateCategory is denied; dedicated fee route still works.
	if _, err := srv.CreateCategory(accCtx, &productv1.CreateCategoryRequest{
		Name: "Accountant Cat", Slug: "acc-cat", CommissionRateBps: 500,
	}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("accountant CreateCategory: want PermissionDenied, got %v", err)
	}
}

func TestV01_UpdateCategoryCommissionRateRequiresFeesCategoryWrite(t *testing.T) {
	srv := New(store.NewMemoryStore(), nil)
	now := time.Date(2026, 12, 12, 10, 0, 0, 0, time.UTC)
	srv.SetClock(func() time.Time { return now })

	adminCtx := ctxWithRole("staff-admin", auth.RoleAdmin, "")
	superCtx := ctxWithRole("staff-super", auth.RoleSuperAdmin, "")
	modCtx := ctxWithRole("staff-mod", auth.RoleModerator, "")
	opsCtx := ctxWithRole("staff-ops", auth.RoleOps, "")
	accCtx := ctxWithRole("staff-acc", auth.RoleAccountant, "")

	catResp, err := srv.CreateCategory(adminCtx, &productv1.CreateCategoryRequest{
		Name: "Thời trang", Slug: "thoi-trang", CommissionRateBps: 500,
	})
	if err != nil {
		t.Fatalf("seed category: %v", err)
	}
	catID := catResp.GetCategory().GetId()

	// Moderator and ops trying to change commission_rate_bps must get PermissionDenied.
	for _, tc := range []struct {
		name string
		ctx  func() error
	}{
		{"moderator_to_0", func() error {
			_, e := srv.UpdateCategory(modCtx, &productv1.UpdateCategoryRequest{
				Id:                   catID,
				CommissionRateBps:    0,
				HasCommissionRateBps: true,
			})
			return e
		}},
		{"moderator_to_900", func() error {
			_, e := srv.UpdateCategory(modCtx, &productv1.UpdateCategoryRequest{
				Id:                   catID,
				Name:                 "Thời trang mới",
				CommissionRateBps:    900,
				HasCommissionRateBps: true,
			})
			return e
		}},
		{"ops_to_10000", func() error {
			_, e := srv.UpdateCategory(opsCtx, &productv1.UpdateCategoryRequest{
				Id:                   catID,
				CommissionRateBps:    10000,
				HasCommissionRateBps: true,
			})
			return e
		}},
		{"ops_implicit_nonzero", func() error {
			_, e := srv.UpdateCategory(opsCtx, &productv1.UpdateCategoryRequest{
				Id:                catID,
				CommissionRateBps: 250,
			})
			return e
		}},
	} {
		if err := tc.ctx(); status.Code(err) != codes.PermissionDenied {
			t.Fatalf("%s: want PermissionDenied, got %v", tc.name, err)
		}
	}

	// Verify fee schedule history still has only the 1 initial admin row at 500 bps.
	scheds, err := srv.ListCategoryFeeSchedules(adminCtx, &productv1.ListCategoryFeeSchedulesRequest{CategoryId: catID})
	if err != nil {
		t.Fatalf("ListCategoryFeeSchedules: %v", err)
	}
	if len(scheds.GetSchedules()) != 1 || scheds.GetSchedules()[0].GetCommissionRateBps() != 500 {
		t.Fatalf("expected unchanged fee schedule [500], got %+v", scheds.GetSchedules())
	}

	// Moderator and ops can still rename / toggle prohibited when commission_rate_bps is omitted or unchanged.
	modUpd, err := srv.UpdateCategory(modCtx, &productv1.UpdateCategoryRequest{
		Id:              catID,
		Name:            "Thời trang Nam",
		IsProhibited:    true,
		HasIsProhibited: true,
	})
	if err != nil {
		t.Fatalf("moderator rename without commission_rate_bps: unexpected err %v", err)
	}
	if modUpd.GetCategory().GetName() != "Thời trang Nam" || modUpd.GetCategory().GetCommissionRateBps() != 500 {
		t.Fatalf("moderator rename result unexpected: %+v", modUpd.GetCategory())
	}

	opsUpd, err := srv.UpdateCategory(opsCtx, &productv1.UpdateCategoryRequest{
		Id:                   catID,
		Name:                 "Thời trang Nam Nữ",
		CommissionRateBps:    500,
		HasCommissionRateBps: true,
	})
	if err != nil {
		t.Fatalf("ops rename with unchanged 500 bps: unexpected err %v", err)
	}
	if opsUpd.GetCategory().GetName() != "Thời trang Nam Nữ" || opsUpd.GetCategory().GetCommissionRateBps() != 500 {
		t.Fatalf("ops unchanged-bps update unexpected: %+v", opsUpd.GetCategory())
	}

	// Admin and super_admin can change commission_rate_bps via UpdateCategory.
	adminUpd, err := srv.UpdateCategory(adminCtx, &productv1.UpdateCategoryRequest{
		Id:                   catID,
		Name:                 "Thời trang Cao cấp",
		CommissionRateBps:    750,
		HasCommissionRateBps: true,
	})
	if err != nil || adminUpd.GetCategory().GetCommissionRateBps() != 750 {
		t.Fatalf("admin UpdateCategory(750 bps): resp=%+v err=%v", adminUpd, err)
	}
	superUpd, err := srv.UpdateCategory(superCtx, &productv1.UpdateCategoryRequest{
		Id:                   catID,
		CommissionRateBps:    600,
		HasCommissionRateBps: true,
	})
	if err != nil || superUpd.GetCategory().GetCommissionRateBps() != 600 {
		t.Fatalf("super_admin UpdateCategory(600 bps): resp=%+v err=%v", superUpd, err)
	}

	// Accountant lacks categories.write -> UpdateCategory denied, but SetCategoryFeeSchedule succeeds.
	if _, err := srv.UpdateCategory(accCtx, &productv1.UpdateCategoryRequest{
		Id:                   catID,
		CommissionRateBps:    650,
		HasCommissionRateBps: true,
	}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("accountant UpdateCategory: want PermissionDenied, got %v", err)
	}
	accSched, err := srv.SetCategoryFeeSchedule(accCtx, &productv1.SetCategoryFeeScheduleRequest{
		CategoryId:        catID,
		CommissionRateBps: 650,
		Note:              "Accountant adjustment",
	})
	if err != nil || accSched.GetSchedule().GetCommissionRateBps() != 650 {
		t.Fatalf("accountant SetCategoryFeeSchedule(650 bps): resp=%+v err=%v", accSched, err)
	}
}
