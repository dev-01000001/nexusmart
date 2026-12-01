package service

import (
	"context"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/services/user/internal/db"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestUCA01_AdminListShopsKeywordFilter(t *testing.T) {
	srv, store, _, _, _ := newTestHarness(t)
	adminCtx := ctxWithUser("admin-search-1", RoleAdmin, "")

	now := time.Now().UTC()
	seedShop := func(id, name, slug, st string, createdAt time.Time, bankPending bool) {
		store.mu.Lock()
		defer store.mu.Unlock()
		store.shops[id] = db.Shop{
			ID:          id,
			OwnerUserID: uuid.NewString(),
			Name:        name,
			Slug:        slug,
			Status:      st,
			CreatedAt:   createdAt,
			UpdatedAt:   createdAt,
		}
		if bankPending {
			baID := uuid.NewString()
			store.shopBankAccounts[baID] = db.ShopBankAccount{
				ID:        baID,
				ShopID:    id,
				Status:    BankAccountStatusPendingAdminReview,
				CreatedAt: createdAt,
				UpdatedAt: createdAt,
			}
		}
	}

	s1 := uuid.NewString()
	s2 := uuid.NewString()
	s3 := uuid.NewString()
	s4 := uuid.NewString()
	seedShop(s1, "Cửa Hàng Gốm Sứ Bát Tràng", "gom-su-bat-trang", ShopStatusPending, now.Add(-4*time.Minute), true)
	seedShop(s2, "Thời Trang Phương Nam", "thoi-trang-gom-nam", ShopStatusActive, now.Add(-3*time.Minute), false)
	seedShop(s3, "Giảm 50% Gốm_Sứ \\ Kho", "sale-50-percent", ShopStatusPending, now.Add(-2*time.Minute), false)
	seedShop(s4, "Cà Phê Tây Nguyên", "ca-phe-tay-nguyen", ShopStatusActive, now.Add(-1*time.Minute), true)

	// 1. Case-insensitive name match.
	resp, err := srv.AdminListShops(adminCtx, &userv1.AdminListShopsRequest{
		Keyword:  "bát tràng",
		Page:     1,
		PageSize: 15,
	})
	if err != nil {
		t.Fatalf("AdminListShops(name): %v", err)
	}
	if resp.GetTotal() != 1 || len(resp.GetShops()) != 1 || resp.GetShops()[0].GetId() != s1 {
		t.Fatalf("name match: want total=1 [%s], got total=%d shops=%+v", s1, resp.GetTotal(), resp.GetShops())
	}

	// 2. Case-insensitive slug match (matches s1 via name+slug AND s2 via slug only).
	resp, err = srv.AdminListShops(adminCtx, &userv1.AdminListShopsRequest{
		Keyword:  "  GOM-  ",
		Page:     1,
		PageSize: 1,
	})
	if err != nil {
		t.Fatalf("AdminListShops(slug): %v", err)
	}
	if resp.GetTotal() != 2 || len(resp.GetShops()) != 1 {
		t.Fatalf("slug match with pagination: want total=2 len=1, got total=%d len=%d", resp.GetTotal(), len(resp.GetShops()))
	}

	// 3. Literal '%' does not act as wildcard (matches only s3).
	resp, err = srv.AdminListShops(adminCtx, &userv1.AdminListShopsRequest{
		Keyword:  "%",
		Page:     1,
		PageSize: 15,
	})
	if err != nil {
		t.Fatalf("AdminListShops(percent): %v", err)
	}
	if resp.GetTotal() != 1 || len(resp.GetShops()) != 1 || resp.GetShops()[0].GetId() != s3 {
		t.Fatalf("literal %% match: want total=1 [%s], got total=%d shops=%+v", s3, resp.GetTotal(), resp.GetShops())
	}

	// 4. Literal '_' and '\' do not act as wildcard/escape.
	resp, err = srv.AdminListShops(adminCtx, &userv1.AdminListShopsRequest{
		Keyword:  "gốm_sứ",
		Page:     1,
		PageSize: 15,
	})
	if err != nil || resp.GetTotal() != 1 || len(resp.GetShops()) != 1 || resp.GetShops()[0].GetId() != s3 {
		t.Fatalf("literal _ match: want total=1 [%s], got total=%d err=%v", s3, resp.GetTotal(), err)
	}

	// 5. Combined filters: keyword + status + bank_review_pending_only.
	resp, err = srv.AdminListShops(adminCtx, &userv1.AdminListShopsRequest{
		Status:                userv1.ShopStatus_SHOP_STATUS_PENDING,
		BankReviewPendingOnly: true,
		Keyword:               "gom",
		Page:                  1,
		PageSize:              15,
	})
	if err != nil || resp.GetTotal() != 1 || len(resp.GetShops()) != 1 || resp.GetShops()[0].GetId() != s1 {
		t.Fatalf("combined filter: want total=1 [%s], got total=%d err=%v", s1, resp.GetTotal(), err)
	}

	// 6. Empty/whitespace keyword returns all 4 shops.
	resp, err = srv.AdminListShops(adminCtx, &userv1.AdminListShopsRequest{
		Keyword:  "   ",
		Page:     1,
		PageSize: 15,
	})
	if err != nil || resp.GetTotal() != 4 || len(resp.GetShops()) != 4 {
		t.Fatalf("empty keyword: want total=4 len=4, got total=%d len=%d err=%v", resp.GetTotal(), len(resp.GetShops()), err)
	}

	// 7. Keyword > 100 runes returns InvalidArgument.
	if _, err := srv.AdminListShops(adminCtx, &userv1.AdminListShopsRequest{
		Keyword: strings.Repeat("ế", 101),
	}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf(">100 runes: want InvalidArgument, got %v", err)
	}
}

func TestUCA01_AdminListShopsKeywordFilter_Postgres(t *testing.T) {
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
	adminID := insertPGUserWithRole(ctx, t, pool, "Admin PG Search", "pg-search-admin@example.com", RoleAdmin)
	adminCtx := ctxWithUser(adminID, RoleAdmin, "")

	seedPGShop := func(name, slug, st string, bankPending bool) string {
		t.Helper()
		uid := insertPGUserWithRole(ctx, t, pool, "Owner "+slug, "pg-"+slug+"@example.com", RoleBuyer)
		sid := uuid.NewString()
		if _, err := pool.Exec(ctx, `
			INSERT INTO shops (id, owner_user_id, name, slug, status)
			VALUES ($1, $2, $3, $4, $5)
		`, sid, uid, name, slug, st); err != nil {
			t.Fatalf("insert shop %s: %v", slug, err)
		}
		if bankPending {
			if _, err := pool.Exec(ctx, `
				INSERT INTO shop_bank_accounts (id, shop_id, bank_code, bank_name, account_number, account_number_masked, account_holder_name, status)
				VALUES ($1, $2, 'VCB', 'Vietcombank', 'enc', '****1234', 'OWNER', 'PENDING_ADMIN_REVIEW')
			`, uuid.NewString(), sid); err != nil {
				t.Fatalf("insert pending bank for %s: %v", slug, err)
			}
		}
		return sid
	}

	s1 := seedPGShop("Cửa Hàng Gốm Sứ Bát Tràng", "gom-su-bat-trang", ShopStatusPending, true)
	s2 := seedPGShop("Thời Trang Phương Nam", "thoi-trang-gom-nam", ShopStatusActive, false)
	s3 := seedPGShop(`Giảm 50% Gốm_Sứ \ Kho`, "sale-50-percent", ShopStatusPending, false)
	_ = seedPGShop("Cà Phê Tây Nguyên", "ca-phe-tay-nguyen", ShopStatusActive, true)

	// 1. Name match (case-insensitive).
	resp, err := srv.AdminListShops(adminCtx, &userv1.AdminListShopsRequest{
		Keyword:  "bát tràng",
		Page:     1,
		PageSize: 15,
	})
	if err != nil || resp.GetTotal() != 1 || len(resp.GetShops()) != 1 || resp.GetShops()[0].GetId() != s1 {
		t.Fatalf("PG name match: want total=1 [%s], got total=%d shops=%+v err=%v", s1, resp.GetTotal(), resp.GetShops(), err)
	}

	// 2. Slug match across multiple pages -> total reflects full filtered count.
	resp, err = srv.AdminListShops(adminCtx, &userv1.AdminListShopsRequest{
		Keyword:  "GOM-",
		Page:     1,
		PageSize: 1,
	})
	if err != nil || resp.GetTotal() != 2 || len(resp.GetShops()) != 1 {
		t.Fatalf("PG slug match: want total=2 len=1, got total=%d len=%d err=%v", resp.GetTotal(), len(resp.GetShops()), err)
	}

	// 3. Literal '%', '_', '\' do NOT act as SQL LIKE wildcards.
	for _, kw := range []string{"%", "50%", "gốm_sứ", `\`} {
		resp, err = srv.AdminListShops(adminCtx, &userv1.AdminListShopsRequest{
			Keyword:  kw,
			Page:     1,
			PageSize: 15,
		})
		if err != nil || resp.GetTotal() != 1 || len(resp.GetShops()) != 1 || resp.GetShops()[0].GetId() != s3 {
			t.Fatalf("PG escaped %q: want total=1 [%s], got total=%d shops=%+v err=%v", kw, s3, resp.GetTotal(), resp.GetShops(), err)
		}
	}

	// 4. Combined filter: status + bank_review_pending_only + keyword.
	resp, err = srv.AdminListShops(adminCtx, &userv1.AdminListShopsRequest{
		Status:                userv1.ShopStatus_SHOP_STATUS_PENDING,
		BankReviewPendingOnly: true,
		Keyword:               "gom",
		Page:                  1,
		PageSize:              15,
	})
	if err != nil || resp.GetTotal() != 1 || len(resp.GetShops()) != 1 || resp.GetShops()[0].GetId() != s1 {
		t.Fatalf("PG combined filter: want total=1 [%s], got total=%d err=%v", s1, resp.GetTotal(), err)
	}

	// 5. Status + keyword on active shop matched only by slug.
	resp, err = srv.AdminListShops(adminCtx, &userv1.AdminListShopsRequest{
		Status:   userv1.ShopStatus_SHOP_STATUS_ACTIVE,
		Keyword:  "thoi-trang-gom",
		Page:     1,
		PageSize: 15,
	})
	if err != nil || resp.GetTotal() != 1 || len(resp.GetShops()) != 1 || resp.GetShops()[0].GetId() != s2 {
		t.Fatalf("PG active slug filter: want total=1 [%s], got total=%d err=%v", s2, resp.GetTotal(), err)
	}
}
