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
)

func TestUCB21_PublicShopCreatedAt_GetSiteByHostAndByShop(t *testing.T) {
	srv, st, _, _, _ := newTestHarness(t)
	ctx := context.Background()

	shopCreated := time.Date(2025, 3, 15, 8, 30, 0, 0, time.UTC)
	siteCreated := time.Date(2026, 11, 1, 10, 0, 0, 0, time.UTC)
	shopID := uuid.NewString()
	siteID := uuid.NewString()
	verID := uuid.NewString()
	host := "trust-demo.nexusmart.localhost"

	st.mu.Lock()
	st.shops[shopID] = db.Shop{
		ID:          shopID,
		OwnerUserID: uuid.NewString(),
		Name:        "Trust Demo Shop",
		Slug:        "trust-demo",
		Description: "Shop with joined date",
		Status:      ShopStatusActive,
		CreatedAt:   shopCreated,
		UpdatedAt:   shopCreated,
	}
	st.siteVersions[verID] = db.SiteVersion{
		ID:            verID,
		SiteID:        siteID,
		VersionNumber: 1,
		Config:        []byte(`{"theme":"minimal"}`),
		CreatedAt:     siteCreated,
	}
	st.sites[siteID] = db.Site{
		ID:                 siteID,
		ShopID:             shopID,
		Subdomain:          "trust-demo",
		Status:             SiteStatusPublished,
		PublishedVersionID: &verID,
		PublishedAt:        &siteCreated,
		CreatedAt:          siteCreated,
		UpdatedAt:          siteCreated,
	}
	st.domains[uuid.NewString()] = db.Domain{
		ID:        uuid.NewString(),
		SiteID:    siteID,
		Host:      host,
		Kind:      DomainKindSubdomain,
		IsPrimary: true,
		Status:    DomainStatusActive,
		CreatedAt: siteCreated,
		UpdatedAt: siteCreated,
	}
	st.mu.Unlock()

	byHost, err := srv.GetSiteByHost(ctx, &userv1.GetSiteByHostRequest{Host: host})
	if err != nil {
		t.Fatalf("GetSiteByHost: %v", err)
	}
	if byHost.GetShop().GetCreatedAt() == nil || !byHost.GetShop().GetCreatedAt().AsTime().Equal(shopCreated) {
		t.Fatalf("GetSiteByHost shop.created_at = %v, want %v (site.created_at=%v)",
			byHost.GetShop().GetCreatedAt(), shopCreated, siteCreated)
	}

	byShop, err := srv.GetSiteByShop(ctx, &userv1.GetSiteByShopRequest{ShopId: shopID})
	if err != nil {
		t.Fatalf("GetSiteByShop: %v", err)
	}
	if byShop.GetShop().GetCreatedAt() == nil || !byShop.GetShop().GetCreatedAt().AsTime().Equal(shopCreated) {
		t.Fatalf("GetSiteByShop shop.created_at = %v, want %v (site.created_at=%v)",
			byShop.GetShop().GetCreatedAt(), shopCreated, siteCreated)
	}
}

func TestUCB21_PublicShopCreatedAt_Postgres(t *testing.T) {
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

	shopCreated := time.Date(2025, 4, 20, 7, 15, 0, 0, time.UTC)
	siteCreated := time.Date(2026, 12, 1, 9, 0, 0, 0, time.UTC)
	ownerID := insertPGUserWithRole(ctx, t, pool, "Trust PG Owner", "pg-trust-owner@example.com", RoleSeller)
	shopID := uuid.NewString()
	siteID := uuid.NewString()
	verID := uuid.NewString()
	sub := "pg-trust-shop"
	host := sub + ".nexusmart.localhost"

	if _, err := pool.Exec(ctx, `
		INSERT INTO shops (id, owner_user_id, name, slug, description, status, created_at, updated_at)
		VALUES ($1, $2, 'PG Trust Shop', $3, 'Desc', 'ACTIVE', $4, $4)
	`, shopID, ownerID, sub, shopCreated); err != nil {
		t.Fatalf("insert shop: %v", err)
	}
	if _, err := pool.Exec(ctx, `
		INSERT INTO sites (id, shop_id, subdomain, status, draft_config, created_at, updated_at)
		VALUES ($1, $2, $3, 'PUBLISHED', '{}'::jsonb, $4, $4)
	`, siteID, shopID, sub, siteCreated); err != nil {
		t.Fatalf("insert site: %v", err)
	}
	if _, err := pool.Exec(ctx, `
		INSERT INTO site_versions (id, site_id, version_number, config, published_by, note, created_at)
		VALUES ($1, $2, 1, '{}'::jsonb, $3, 'init', $4)
	`, verID, siteID, ownerID, siteCreated); err != nil {
		t.Fatalf("insert site_version: %v", err)
	}
	if _, err := pool.Exec(ctx, `
		UPDATE sites SET published_version_id = $2, published_at = $3 WHERE id = $1
	`, siteID, verID, siteCreated); err != nil {
		t.Fatalf("update published_version_id: %v", err)
	}
	if _, err := pool.Exec(ctx, `
		INSERT INTO domains (id, site_id, host, kind, is_primary, status, created_at, updated_at)
		VALUES ($1, $2, $3, 'SUBDOMAIN', TRUE, 'ACTIVE', $4, $4)
	`, uuid.NewString(), siteID, host, siteCreated); err != nil {
		t.Fatalf("insert domain: %v", err)
	}

	byHost, err := srv.GetSiteByHost(ctx, &userv1.GetSiteByHostRequest{Host: host})
	if err != nil {
		t.Fatalf("PG GetSiteByHost: %v", err)
	}
	if byHost.GetShop().GetCreatedAt() == nil || !byHost.GetShop().GetCreatedAt().AsTime().Equal(shopCreated) {
		t.Fatalf("PG GetSiteByHost shop.created_at = %v, want %v", byHost.GetShop().GetCreatedAt(), shopCreated)
	}

	byShop, err := srv.GetSiteByShop(ctx, &userv1.GetSiteByShopRequest{ShopId: shopID})
	if err != nil {
		t.Fatalf("PG GetSiteByShop: %v", err)
	}
	if byShop.GetShop().GetCreatedAt() == nil || !byShop.GetShop().GetCreatedAt().AsTime().Equal(shopCreated) {
		t.Fatalf("PG GetSiteByShop shop.created_at = %v, want %v", byShop.GetShop().GetCreatedAt(), shopCreated)
	}
}
