package server

import (
	"context"
	"fmt"
	"os"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/product/internal/store"
	"github.com/nexusmart/core/services/product/migrations"
)

func seedProductWithRating(
	t *testing.T,
	st store.Store,
	srv *Server,
	shopID, catID, name, skuCode string,
	priceVND int64,
	ratings []int64,
) *productv1.Product {
	t.Helper()
	adminCtx := ctxWithRole("admin-rating", auth.RoleAdmin, "")
	sellerCtx := ctxWithRole("seller-rating", auth.RoleSeller, shopID)
	created, err := srv.CreateProduct(sellerCtx, &productv1.CreateProductRequest{
		CategoryId: catID,
		Name:       name,
		Skus: []*productv1.SKUInput{
			{SkuCode: skuCode, Name: "Default", PriceVnd: priceVND, Stock: 10},
		},
	})
	if err != nil {
		t.Fatalf("CreateProduct(%s): %v", name, err)
	}
	if _, err := srv.AdminReviewProduct(adminCtx, &productv1.AdminReviewProductRequest{
		ProductId: created.GetProduct().GetId(),
		Decision:  productv1.ProductReviewDecision_PRODUCT_REVIEW_DECISION_APPROVE,
	}); err != nil {
		t.Fatalf("AdminReviewProduct(%s): %v", name, err)
	}
	if len(ratings) > 0 {
		if err := st.WithTx(context.Background(), func(q store.Queries) error {
			for _, r := range ratings {
				if _, _, rErr := q.IncrementProductRating(context.Background(), created.GetProduct().GetId(), r); rErr != nil {
					return rErr
				}
			}
			return nil
		}); err != nil {
			t.Fatalf("IncrementProductRating(%s): %v", name, err)
		}
	}
	return created.GetProduct()
}

func assertProductRatingListing(t *testing.T, st store.Store, srv *Server, shopID, catID, prefix string) {
	t.Helper()
	pubCtx := context.Background()

	// Seed 5 public products with distinct rating_avg_x100 & review_count:
	//   pHigh:       500 (5/1)
	//   pTieMany:    450 (18/4)
	//   pTieFew:     450 (9/2)
	//   pLow:        367 (11/3)
	//   pUnreviewed: 0   (0/0)
	// Seed in scrambled order (highest rating created FIRST, unreviewed & low created LATER)
	// so default created_at DESC ordering differs from sort_by=rating_desc.
	pHigh := seedProductWithRating(t, st, srv, shopID, catID, prefix+" High", prefix+"-HI", 150000, []int64{5})
	pTieMany := seedProductWithRating(t, st, srv, shopID, catID, prefix+" TieMany", prefix+"-TM", 140000, []int64{5, 5, 4, 4})
	pLow := seedProductWithRating(t, st, srv, shopID, catID, prefix+" Low", prefix+"-LOW", 120000, []int64{4, 4, 3})
	pUnreviewed := seedProductWithRating(t, st, srv, shopID, catID, prefix+" Unreviewed", prefix+"-UNR", 100000, nil)
	pTieFew := seedProductWithRating(t, st, srv, shopID, catID, prefix+" TieFew", prefix+"-TF", 130000, []int64{5, 4})

	// 1. sort_by=rating_desc ranks by rating_avg_x100 DESC, review_count DESC.
	sortedResp, err := srv.ListProducts(pubCtx, &productv1.ListProductsRequest{
		ShopId: shopID,
		SortBy: "rating_desc",
	})
	if err != nil {
		t.Fatalf("ListProducts(rating_desc): %v", err)
	}
	wantAll := []string{pHigh.GetId(), pTieMany.GetId(), pTieFew.GetId(), pLow.GetId(), pUnreviewed.GetId()}
	if sortedResp.GetTotal() != int64(len(wantAll)) || len(sortedResp.GetProducts()) != len(wantAll) {
		t.Fatalf("rating_desc total=%d len=%d, want %d", sortedResp.GetTotal(), len(sortedResp.GetProducts()), len(wantAll))
	}
	for i, wantID := range wantAll {
		if gotID := sortedResp.GetProducts()[i].GetId(); gotID != wantID {
			t.Fatalf("rating_desc[%d] = %s, want %s", i, gotID, wantID)
		}
	}

	// 2. min_rating_x100=450 + sort_by=rating_desc filters out pLow (367) and pUnreviewed (0).
	filteredResp, err := srv.ListProducts(pubCtx, &productv1.ListProductsRequest{
		ShopId:        shopID,
		MinRatingX100: 450,
		SortBy:        "rating_desc",
	})
	if err != nil {
		t.Fatalf("ListProducts(min_rating_x100=450): %v", err)
	}
	want450 := []string{pHigh.GetId(), pTieMany.GetId(), pTieFew.GetId()}
	if filteredResp.GetTotal() != 3 || len(filteredResp.GetProducts()) != 3 {
		t.Fatalf("min_rating_x100=450 total=%d len=%d, want 3", filteredResp.GetTotal(), len(filteredResp.GetProducts()))
	}
	for i, wantID := range want450 {
		if gotID := filteredResp.GetProducts()[i].GetId(); gotID != wantID {
			t.Fatalf("min_rating_x100=450[%d] = %s, want %s", i, gotID, wantID)
		}
	}

	// 3. min_rating_x100=451 excludes 450 products and returns only pHigh (500).
	strictResp, err := srv.ListProducts(pubCtx, &productv1.ListProductsRequest{
		ShopId:        shopID,
		MinRatingX100: 451,
	})
	if err != nil {
		t.Fatalf("ListProducts(min_rating_x100=451): %v", err)
	}
	if strictResp.GetTotal() != 1 || len(strictResp.GetProducts()) != 1 || strictResp.GetProducts()[0].GetId() != pHigh.GetId() {
		t.Fatalf("min_rating_x100=451 got total=%d products=%v, want [%s]", strictResp.GetTotal(), strictResp.GetProducts(), pHigh.GetId())
	}

	// 4. sku_ids path also honors min_rating_x100 and sort_by=rating_desc.
	skuResp, err := srv.ListProducts(pubCtx, &productv1.ListProductsRequest{
		ShopId: shopID,
		SkuIds: []string{
			pUnreviewed.GetSkus()[0].GetId(),
			pLow.GetSkus()[0].GetId(),
			pTieFew.GetSkus()[0].GetId(),
			pTieMany.GetSkus()[0].GetId(),
			pHigh.GetSkus()[0].GetId(),
		},
		MinRatingX100: 450,
		SortBy:        "rating_desc",
	})
	if err != nil {
		t.Fatalf("ListProducts(sku_ids + min_rating_x100=450): %v", err)
	}
	if skuResp.GetTotal() != 3 || len(skuResp.GetProducts()) != 3 {
		t.Fatalf("sku_ids min_rating_x100=450 total=%d len=%d, want 3", skuResp.GetTotal(), len(skuResp.GetProducts()))
	}
	for i, wantID := range want450 {
		if gotID := skuResp.GetProducts()[i].GetId(); gotID != wantID {
			t.Fatalf("sku_ids rating_desc[%d] = %s, want %s", i, gotID, wantID)
		}
	}

	// 5. Validation rejects out-of-range min_rating_x100.
	for _, bad := range []int32{-1, -100, 501, 999} {
		if _, err := srv.ListProducts(pubCtx, &productv1.ListProductsRequest{
			ShopId:        shopID,
			MinRatingX100: bad,
		}); status.Code(err) != codes.InvalidArgument {
			t.Fatalf("ListProducts(min_rating_x100=%d) = %v, want InvalidArgument", bad, err)
		}
	}
}

func TestUCB03B20_ListProducts_MinRatingAndSortRatingDesc(t *testing.T) {
	st := store.NewMemoryStore()
	srv := New(st, nil)
	adminCtx := ctxWithRole("admin-rating", auth.RoleAdmin, "")
	catResp, err := srv.CreateCategory(adminCtx, &productv1.CreateCategoryRequest{
		Name: "Rating Test Cat", Slug: "rating-test-cat", CommissionRateBps: 500,
	})
	if err != nil {
		t.Fatalf("CreateCategory: %v", err)
	}
	assertProductRatingListing(t, st, srv, "shop-rating-mem", catResp.GetCategory().GetId(), "RT")
}

func TestUCB03B20_ListProducts_MinRatingAndSortRatingDesc_PG(t *testing.T) {
	dsn := strings.TrimSpace(os.Getenv("TEST_PRODUCT_DB_URL"))
	if dsn == "" {
		t.Skip("set TEST_PRODUCT_DB_URL to run real Postgres integration tests")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatalf("pgxpool.New: %v", err)
	}
	t.Cleanup(pool.Close)
	if err := migrations.Apply(ctx, pool); err != nil {
		t.Fatalf("migrations.Apply: %v", err)
	}

	st := store.NewPgStore(pool)
	srv := New(st, nil)
	prefix := "rtpg-" + strings.ReplaceAll(uuid.NewString(), "-", "")[:8]
	shopID := "shop-" + prefix
	adminCtx := ctxWithRole("admin-rating", auth.RoleAdmin, "")
	catResp, err := srv.CreateCategory(adminCtx, &productv1.CreateCategoryRequest{
		Name: fmt.Sprintf("Rating PG %s", prefix), Slug: prefix + "-cat", CommissionRateBps: 500,
	})
	if err != nil {
		t.Fatalf("CreateCategory: %v", err)
	}
	assertProductRatingListing(t, st, srv, shopID, catResp.GetCategory().GetId(), prefix)
}
