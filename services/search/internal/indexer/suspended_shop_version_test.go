package indexer

import (
	"context"
	"io"
	"log/slog"
	"testing"
	"time"

	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/services/search/internal/db"
	"github.com/nexusmart/core/services/search/internal/store"
)

func TestSuspendedShopFallback_DoesNotClobberVersionedActiveShop(t *testing.T) {
	ctx := context.Background()
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))

	t.Run("reconcileAbsentActiveShops transient GetShopInternal failure does not pin versioned shop to SUSPENDED", func(t *testing.T) {
		rec := newRecordingShopDBTX()
		rec.records["shop-reopened"] = db.SearchShop{
			ShopID:        "shop-reopened",
			Name:          "Reopened Shop",
			Slug:          "reopened-shop",
			Status:        "ACTIVE",
			StatusVersion: 2,
		}

		svcMgr, err := authtest.NewServiceManager("search-service", "test-secret", auth.ServiceTokenTTL)
		if err != nil {
			t.Fatalf("NewServiceManager: %v", err)
		}
		// Page omits shop-reopened temporarily and GetShopInternal has no record (returns NotFound).
		client := &pagedUserClient{
			shops: []*userv1.Shop{
				{Id: "shop-other", Name: "Other", Slug: "other", Status: userv1.ShopStatus_SHOP_STATUS_ACTIVE, StatusVersion: 1},
			},
			internalByID: map[string]*userv1.Shop{},
		}
		idx := New(ctx, store.NewWithDBTX(rec), nil, nil, nil, client, svcMgr, logger)
		defer idx.Stop()

		if err := idx.syncShops(ctx); err != nil {
			t.Fatalf("syncShops (transient failure) failed: %v", err)
		}

		// Subsequent syncShops returns the authoritative ACTIVE v2 shop.
		client.shops = append(client.shops, &userv1.Shop{
			Id:            "shop-reopened",
			Name:          "Reopened Shop",
			Slug:          "reopened-shop",
			Status:        userv1.ShopStatus_SHOP_STATUS_ACTIVE,
			StatusVersion: 2,
		})
		if err := idx.syncShops(ctx); err != nil {
			t.Fatalf("syncShops (recovery) failed: %v", err)
		}

		got := rec.records["shop-reopened"]
		if got.Status != "ACTIVE" || got.StatusVersion != 2 {
			t.Fatalf("versioned shop got stuck after transient GetShopInternal error: got %+v, want ACTIVE v2", got)
		}
	})

	t.Run("late product event with shop_suspended=true does not pin reopened versioned shop to SUSPENDED", func(t *testing.T) {
		repo := newMemProductBatchRepo()
		repo.state.shops["shop-reopened"] = db.SearchShop{
			ShopID:        "shop-reopened",
			Name:          "Reopened Shop",
			Slug:          "reopened-shop",
			Status:        "ACTIVE",
			StatusVersion: 2,
		}
		meiliStub := newStubBatchMeili()
		// svcAuth is nil -> GetShopInternal unavailable, falls back to UpsertSuspendedShop.
		idx := newTestBatchIndexer(repo, meiliStub, &stubBatchEmbedder{})
		defer idx.Stop()

		err := idx.HandleProductBatch(ctx, []ProductBatchEvent{
			{
				EventID: "ev-late-susp-1",
				Subject: "product.upserted",
				Kind:    ProductBatchUpsert,
				Upsert: ProductUpsertInput{
					ProductID:     "p-late-1",
					ShopID:        "shop-reopened",
					Name:          "Item",
					Slug:          "item",
					MinPriceVND:   100000,
					MaxPriceVND:   100000,
					Status:        "APPROVED",
					TotalStock:    2,
					ShopSuspended: true,
					UpdatedAt:     time.Now().UTC(),
				},
			},
		})
		if err != nil {
			t.Fatalf("HandleProductBatch failed: %v", err)
		}

		// Next syncShops sends ACTIVE v2; shop MUST NOT be stuck in SUSPENDED v2.
		if err := repo.WithTx(ctx, func(tx productBatchTx) error {
			return tx.UpsertShopMetadata(ctx, db.UpsertShopMetadataParams{
				ShopID:        "shop-reopened",
				Name:          "Reopened Shop",
				NameFolded:    "reopened shop",
				Slug:          "reopened-shop",
				Status:        "ACTIVE",
				StatusVersion: 2,
			})
		}); err != nil {
			t.Fatalf("UpsertShopMetadata failed: %v", err)
		}

		got := repo.state.shops["shop-reopened"]
		if got.Status != "ACTIVE" || got.StatusVersion != 2 {
			t.Fatalf("late product event pinned reopened shop to SUSPENDED: got %+v, want ACTIVE v2", got)
		}
	})
}
