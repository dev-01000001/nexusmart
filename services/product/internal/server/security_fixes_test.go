package server

import (
	"context"
	"math"
	"testing"
	"time"

	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	"github.com/nexusmart/core/services/product/internal/store"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestSafePaginationOffsetGuardsInt32Overflow(t *testing.T) {
	off, err := safePaginationOffset(1, 20)
	if err != nil || off != 0 {
		t.Fatalf("expected offset 0, got off=%d err=%v", off, err)
	}
	off, err = safePaginationOffset(3, 50)
	if err != nil || off != 100 {
		t.Fatalf("expected offset 100, got off=%d err=%v", off, err)
	}
	if _, err := safePaginationOffset(math.MaxInt32, 100); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("expected InvalidArgument on int32 offset overflow, got %v", err)
	}
}

func TestNormalizeAndSortReservationItemsGuardsInt32Overflow(t *testing.T) {
	_, err := normalizeAndSortReservationItems([]*productv1.StockReservationItem{
		{SkuId: "sku-1", Quantity: math.MaxInt32 - 5},
		{SkuId: "sku-1", Quantity: 10},
	})
	if status.Code(err) != codes.InvalidArgument {
		t.Fatalf("expected InvalidArgument when merged reservation qty overflows int32, got %v", err)
	}
}

func TestGetSKUsBatchRejectsOversizedRequest(t *testing.T) {
	srv := New(store.NewMemoryStore(), nil)
	ids := make([]string, maxGetSKUsBatchIDs+1)
	for i := range ids {
		ids[i] = "sku-id"
	}
	_, err := srv.GetSKUsBatch(context.Background(), &productv1.GetSKUsBatchRequest{SkuIds: ids})
	if status.Code(err) != codes.InvalidArgument {
		t.Fatalf("expected InvalidArgument when sku_ids exceeds max batch size, got %v", err)
	}
}

func TestProcessClaimedImportJobFailsAfterMaxAttempts(t *testing.T) {
	ms := store.NewMemoryStore()
	srv := New(ms, nil)
	ctx := context.Background()

	job, err := ms.CreateProductImportJob(ctx, store.ProductImportJob{
		ShopID:   "shop-1",
		Status:   store.ImportJobStatusQueued,
		Filename: "test.csv",
		RawCSV:   []byte("name\n"),
	})
	if err != nil {
		t.Fatalf("CreateProductImportJob: %v", err)
	}
	claimToken := "worker-claim-1"
	claimed, ok, err := ms.ClaimNextProductImportJob(ctx, claimToken, time.Minute)
	if err != nil || !ok {
		t.Fatalf("ClaimNextProductImportJob: ok=%v err=%v", ok, err)
	}
	claimed.Attempts = maxImportJobAttempts + 1
	if err := srv.processClaimedImportJob(ctx, claimed, claimToken); err != nil {
		t.Fatalf("processClaimedImportJob: %v", err)
	}
	updated, err := ms.GetProductImportJobByID(ctx, job.ID)
	if err != nil {
		t.Fatalf("GetProductImportJobByID: %v", err)
	}
	if updated.Status != store.ImportJobStatusFailed {
		t.Fatalf("expected FAILED after exceeding maxImportJobAttempts, got %s", updated.Status)
	}
}
