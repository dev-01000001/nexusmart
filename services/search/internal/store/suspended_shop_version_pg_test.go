package store

import (
	"context"
	"os"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/nexusmart/core/services/search/internal/db"
)

func TestPG_UpsertSuspendedShop_PreservesVersionedActiveShop(t *testing.T) {
	dbURL := strings.TrimSpace(os.Getenv("TEST_SEARCH_DB_URL"))
	if dbURL == "" {
		t.Skip("TEST_SEARCH_DB_URL not set; run via TEST_WITH_SEARCH_DB=1 bash scripts/test-db.sh --run ...")
	}

	ctx := context.Background()
	pool, err := OpenPool(ctx, dbURL)
	if err != nil {
		t.Fatalf("OpenPool: %v", err)
	}
	t.Cleanup(pool.Close)

	st := New(pool)
	q := st.Queries()

	suffix := strings.ReplaceAll(uuid.NewString(), "-", "")[:12]
	versionedID := "shop-ver-" + suffix
	unversionedID := "shop-unver-" + suffix
	missingID := "shop-missing-" + suffix
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM search_shops WHERE shop_id = ANY($1::text[])`,
			[]string{versionedID, unversionedID, missingID})
	})

	// 1. Seed a versioned ACTIVE shop (v2, reopened after a v1 suspension).
	if err := q.UpsertShopMetadata(ctx, db.UpsertShopMetadataParams{
		ShopID:        versionedID,
		Name:          "Versioned Shop",
		NameFolded:    "versioned shop",
		Slug:          versionedID,
		Status:        "ACTIVE",
		StatusVersion: 2,
	}); err != nil {
		t.Fatalf("UpsertShopMetadata versioned ACTIVE v2: %v", err)
	}

	// Late unversioned UpsertSuspendedShop MUST NOT clobber versioned ACTIVE v2.
	if err := q.UpsertSuspendedShop(ctx, versionedID); err != nil {
		t.Fatalf("UpsertSuspendedShop versioned: %v", err)
	}
	gotVer, err := q.GetShopByID(ctx, versionedID)
	if err != nil {
		t.Fatalf("GetShopByID versioned: %v", err)
	}
	if gotVer.Status != "ACTIVE" || gotVer.StatusVersion != 2 {
		t.Fatalf("UpsertSuspendedShop clobbered versioned shop: got status=%q version=%d, want ACTIVE v2",
			gotVer.Status, gotVer.StatusVersion)
	}

	// 2. Unversioned ACTIVE shop (v0) CAN be marked SUSPENDED (v0) and still recover on ACTIVE v2.
	if err := q.UpsertShopMetadata(ctx, db.UpsertShopMetadataParams{
		ShopID:        unversionedID,
		Name:          "Unversioned Shop",
		NameFolded:    "unversioned shop",
		Slug:          unversionedID,
		Status:        "ACTIVE",
		StatusVersion: 0,
	}); err != nil {
		t.Fatalf("UpsertShopMetadata unversioned ACTIVE v0: %v", err)
	}
	if err := q.UpsertSuspendedShop(ctx, unversionedID); err != nil {
		t.Fatalf("UpsertSuspendedShop unversioned: %v", err)
	}
	gotUnver, err := q.GetShopByID(ctx, unversionedID)
	if err != nil {
		t.Fatalf("GetShopByID unversioned: %v", err)
	}
	if gotUnver.Status != "SUSPENDED" || gotUnver.StatusVersion != 0 {
		t.Fatalf("unversioned shop expected SUSPENDED v0, got status=%q version=%d",
			gotUnver.Status, gotUnver.StatusVersion)
	}
	if err := q.UpsertShopMetadata(ctx, db.UpsertShopMetadataParams{
		ShopID:        unversionedID,
		Name:          "Unversioned Shop",
		NameFolded:    "unversioned shop",
		Slug:          unversionedID,
		Status:        "ACTIVE",
		StatusVersion: 2,
	}); err != nil {
		t.Fatalf("UpsertShopMetadata recover unversioned to ACTIVE v2: %v", err)
	}
	gotRecovered, err := q.GetShopByID(ctx, unversionedID)
	if err != nil {
		t.Fatalf("GetShopByID recovered: %v", err)
	}
	if gotRecovered.Status != "ACTIVE" || gotRecovered.StatusVersion != 2 {
		t.Fatalf("unversioned shop failed to recover to ACTIVE v2: got status=%q version=%d",
			gotRecovered.Status, gotRecovered.StatusVersion)
	}

	// 3. Missing shop is inserted as SUSPENDED v0.
	if err := q.UpsertSuspendedShop(ctx, missingID); err != nil {
		t.Fatalf("UpsertSuspendedShop missing: %v", err)
	}
	gotMissing, err := q.GetShopByID(ctx, missingID)
	if err != nil {
		t.Fatalf("GetShopByID missing: %v", err)
	}
	if gotMissing.Status != "SUSPENDED" || gotMissing.StatusVersion != 0 {
		t.Fatalf("missing shop expected SUSPENDED v0, got status=%q version=%d",
			gotMissing.Status, gotMissing.StatusVersion)
	}
}
