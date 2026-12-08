package server

import (
	"context"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	"github.com/nexusmart/core/services/product/internal/store"
	"github.com/nexusmart/core/services/product/migrations"
)

func TestUCB21_GetShopRatingSummary_WeightedAvgAndVisibility(t *testing.T) {
	mem := store.NewMemoryStore()
	srv := New(mem, nil)
	ctx := context.Background()

	// 1. Blank shop_id -> InvalidArgument.
	if _, err := srv.GetShopRatingSummary(ctx, &productv1.GetShopRatingSummaryRequest{ShopId: "   "}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("blank shop_id: want InvalidArgument, got %v", err)
	}

	// 2. Shop with zero reviews -> 0 / 0.
	shopEmpty := uuid.NewString()
	emptyResp, err := srv.GetShopRatingSummary(ctx, &productv1.GetShopRatingSummaryRequest{ShopId: shopEmpty})
	if err != nil {
		t.Fatalf("empty shop GetShopRatingSummary: %v", err)
	}
	if emptyResp.GetRatingAvgX100() != 0 || emptyResp.GetRatingCount() != 0 {
		t.Fatalf("empty shop = (%d, %d), want (0, 0)", emptyResp.GetRatingAvgX100(), emptyResp.GetRatingCount())
	}

	adminCtx := ctxWithRole("admin-ucb21", "admin", "")
	catResp, err := srv.CreateCategory(adminCtx, &productv1.CreateCategoryRequest{
		Name:              "UC-B21 Cat",
		Slug:              "ucb21-cat",
		CommissionRateBps: 500,
	})
	if err != nil {
		t.Fatalf("CreateCategory: %v", err)
	}
	catID := catResp.GetCategory().GetId()

	seedProduct := func(shopID, skuCode string) string {
		t.Helper()
		pResp, pErr := srv.CreateProduct(ctxWithRole("seller-"+shopID, "seller", shopID), &productv1.CreateProductRequest{
			CategoryId: catID,
			Name:       "Prod " + skuCode,
			Skus:       []*productv1.SKUInput{{SkuCode: skuCode, PriceVnd: 100000, Stock: 10}},
		})
		if pErr != nil {
			t.Fatalf("CreateProduct(%s): %v", skuCode, pErr)
		}
		return pResp.GetProduct().GetId()
	}

	seedReview := func(shopID, prodID string, rating int32, st string) {
		t.Helper()
		_, err := mem.CreateProductReview(ctx, store.ProductReview{
			ID:          uuid.NewString(),
			ProductID:   prodID,
			ShopID:      shopID,
			OrderID:     uuid.NewString(),
			OrderItemID: uuid.NewString(),
			BuyerID:     uuid.NewString(),
			BuyerName:   "Buyer",
			Rating:      rating,
			Comment:     "review",
			Status:      st,
			CreatedAt:   time.Now().UTC(),
		})
		if err != nil {
			t.Fatalf("CreateProductReview: %v", err)
		}
	}

	// 3. Weighted average across multiple products + HIDDEN & other-shop reviews excluded.
	//    Product A: 3 PUBLISHED reviews (5, 5, 5) + 2 HIDDEN reviews (1, 1)
	//    Product B: 1 PUBLISHED review (1)
	//    Simple product average would be (5.00 + 1.00)/2 = 300; weighted average = (15+1)/4 = 400.
	shopA := uuid.NewString()
	shopOther := uuid.NewString()
	prodA1 := seedProduct(shopA, "UCB21-A1")
	prodA2 := seedProduct(shopA, "UCB21-A2")
	prodOther := seedProduct(shopOther, "UCB21-OTH")

	seedReview(shopA, prodA1, 5, store.ReviewStatusPublished)
	seedReview(shopA, prodA1, 5, store.ReviewStatusPublished)
	seedReview(shopA, prodA1, 5, store.ReviewStatusPublished)
	seedReview(shopA, prodA1, 1, store.ReviewStatusHidden)
	seedReview(shopA, prodA1, 1, store.ReviewStatusHidden)
	seedReview(shopA, prodA2, 1, store.ReviewStatusPublished)
	seedReview(shopOther, prodOther, 1, store.ReviewStatusPublished)

	respA, err := srv.GetShopRatingSummary(ctx, &productv1.GetShopRatingSummaryRequest{ShopId: shopA})
	if err != nil {
		t.Fatalf("shopA GetShopRatingSummary: %v", err)
	}
	if respA.GetRatingAvgX100() != 400 || respA.GetRatingCount() != 4 {
		t.Fatalf("shopA weighted avg = (%d, %d), want (400, 4)", respA.GetRatingAvgX100(), respA.GetRatingCount())
	}

	// 4. Half-up rounding across products: 5 + 5 + 4 = 14 / 3 = 4.666... -> 467.
	shopRound := uuid.NewString()
	prodR1 := seedProduct(shopRound, "UCB21-R1")
	prodR2 := seedProduct(shopRound, "UCB21-R2")
	seedReview(shopRound, prodR1, 5, store.ReviewStatusPublished)
	seedReview(shopRound, prodR1, 5, store.ReviewStatusPublished)
	seedReview(shopRound, prodR2, 4, store.ReviewStatusPublished)
	seedReview(shopRound, prodR2, 1, store.ReviewStatusHidden)

	respRound, err := srv.GetShopRatingSummary(ctx, &productv1.GetShopRatingSummaryRequest{ShopId: shopRound})
	if err != nil {
		t.Fatalf("shopRound GetShopRatingSummary: %v", err)
	}
	if respRound.GetRatingAvgX100() != 467 || respRound.GetRatingCount() != 3 {
		t.Fatalf("shopRound = (%d, %d), want (467, 3)", respRound.GetRatingAvgX100(), respRound.GetRatingCount())
	}

	// 5. Shop with ONLY HIDDEN reviews -> 0 / 0.
	shopHiddenOnly := uuid.NewString()
	prodH := seedProduct(shopHiddenOnly, "UCB21-H1")
	seedReview(shopHiddenOnly, prodH, 5, store.ReviewStatusHidden)
	respHidden, err := srv.GetShopRatingSummary(ctx, &productv1.GetShopRatingSummaryRequest{ShopId: shopHiddenOnly})
	if err != nil {
		t.Fatalf("shopHiddenOnly GetShopRatingSummary: %v", err)
	}
	if respHidden.GetRatingAvgX100() != 0 || respHidden.GetRatingCount() != 0 {
		t.Fatalf("shopHiddenOnly = (%d, %d), want (0, 0)", respHidden.GetRatingAvgX100(), respHidden.GetRatingCount())
	}
}

func TestUCB21_GetShopRatingSummary_Postgres(t *testing.T) {
	dsn := strings.TrimSpace(os.Getenv("TEST_PRODUCT_DB_URL"))
	if dsn == "" {
		t.Skip("set TEST_PRODUCT_DB_URL to run real Postgres integration tests")
	}

	ctx := context.Background()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatalf("pgxpool.New: %v", err)
	}
	defer pool.Close()

	if err := migrations.Apply(ctx, pool); err != nil {
		t.Fatalf("migrations.Apply: %v", err)
	}
	if err := migrations.Apply(ctx, pool); err != nil {
		t.Fatalf("migrations.Apply idempotency: %v", err)
	}

	// Verify partial index from 000016_shop_rating_summary_index.sql exists.
	var idxExists bool
	if err := pool.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1 FROM pg_indexes
			WHERE indexname = 'idx_product_reviews_shop_published_rating'
		)
	`).Scan(&idxExists); err != nil || !idxExists {
		t.Fatalf("expected idx_product_reviews_shop_published_rating to exist: exists=%v err=%v", idxExists, err)
	}

	pgStore := store.NewPgStore(pool)
	srv := New(pgStore, nil)

	shopEmpty := "ucb21-empty-" + uuid.NewString()
	shopA := "ucb21-shop-a-" + uuid.NewString()
	shopB := "ucb21-shop-b-" + uuid.NewString()
	catID := "ucb21-cat-" + uuid.NewString()
	prodA1 := "ucb21-p-a1-" + uuid.NewString()
	prodA2 := "ucb21-p-a2-" + uuid.NewString()
	prodB1 := "ucb21-p-b1-" + uuid.NewString()

	t.Cleanup(func() {
		cleanCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		_, _ = pool.Exec(cleanCtx, `DELETE FROM products WHERE id = ANY($1)`, []string{prodA1, prodA2, prodB1})
		_, _ = pool.Exec(cleanCtx, `DELETE FROM categories WHERE id = $1`, catID)
	})

	if _, err := pool.Exec(ctx, `
		INSERT INTO categories (id, name, slug, commission_rate_bps)
		VALUES ($1, 'UC-B21 Cat', $2, 500)
	`, catID, "ucb21-cat-"+uuid.NewString()[:8]); err != nil {
		t.Fatalf("insert category: %v", err)
	}
	for _, p := range []struct {
		id, shopID, slug string
	}{
		{prodA1, shopA, "ucb21-a1-" + uuid.NewString()[:8]},
		{prodA2, shopA, "ucb21-a2-" + uuid.NewString()[:8]},
		{prodB1, shopB, "ucb21-b1-" + uuid.NewString()[:8]},
	} {
		if _, err := pool.Exec(ctx, `
			INSERT INTO products (id, shop_id, category_id, name, description, images, status, min_price_vnd, max_price_vnd, slug, search_text)
			VALUES ($1, $2, $3, 'UC-B21 Product', '', '[]'::jsonb, 'APPROVED', 100000, 100000, $4, 'ucb21 product')
		`, p.id, p.shopID, catID, p.slug); err != nil {
			t.Fatalf("insert product %s: %v", p.id, err)
		}
	}

	// 1. Shop with 0 reviews -> (0, 0).
	emptyResp, err := srv.GetShopRatingSummary(ctx, &productv1.GetShopRatingSummaryRequest{ShopId: shopEmpty})
	if err != nil {
		t.Fatalf("PG empty shop: %v", err)
	}
	if emptyResp.GetRatingAvgX100() != 0 || emptyResp.GetRatingCount() != 0 {
		t.Fatalf("PG empty shop = (%d, %d), want (0, 0)", emptyResp.GetRatingAvgX100(), emptyResp.GetRatingCount())
	}

	insertReview := func(prodID, shopID string, rating int, st string) {
		t.Helper()
		if _, err := pool.Exec(ctx, `
			INSERT INTO product_reviews (id, product_id, shop_id, order_id, order_item_id, buyer_id, buyer_name, rating, comment, status)
			VALUES ($1, $2, $3, $4, $5, $6, 'Buyer', $7, 'comment', $8)
		`, uuid.NewString(), prodID, shopID, uuid.NewString(), uuid.NewString(), uuid.NewString(), rating, st); err != nil {
			t.Fatalf("insert product_review: %v", err)
		}
	}

	// 2. Weighted average + rounding + HIDDEN exclusion + cross-shop isolation:
	//    prodA1: 5, 5, 5 (PUBLISHED) + 1, 1 (HIDDEN)
	//    prodA2: 4, 4, 2 (PUBLISHED)
	//    prodB1: 1, 1 (PUBLISHED, different shop)
	//    Shop A published: 6 reviews, sum = 15 + 10 = 25 -> 25/6 = 4.166... -> 417
	//    (unweighted average of prodA1=500 and prodA2=333 would be 416.5 -> wait: let's make weighted clearly differ!)
	//    Actually: prodA1: 5, 5, 5, 5 (4 reviews, sum=20, avg=500) + 1, 1 (HIDDEN)
	//              prodA2: 3 (1 review, sum=3, avg=300)
	//              Wait: add 1 more 5 on prodA1 (5 reviews, sum=25) + 4 on prodA2 (1 review, sum=4)? 29/6 = 483 (unweighted=450)
	insertReview(prodA1, shopA, 5, "PUBLISHED")
	insertReview(prodA1, shopA, 5, "PUBLISHED")
	insertReview(prodA1, shopA, 5, "PUBLISHED")
	insertReview(prodA1, shopA, 5, "PUBLISHED")
	insertReview(prodA1, shopA, 5, "PUBLISHED")
	insertReview(prodA1, shopA, 1, "HIDDEN")
	insertReview(prodA1, shopA, 1, "HIDDEN")
	insertReview(prodA2, shopA, 4, "PUBLISHED")
	insertReview(prodB1, shopB, 1, "PUBLISHED")
	insertReview(prodB1, shopB, 1, "PUBLISHED")

	// Shop A: 6 published reviews, sum=29 -> (29*100 + 3)/6 = 2903/6 = 483 (unweighted would be (500+400)/2 = 450).
	respA, err := srv.GetShopRatingSummary(ctx, &productv1.GetShopRatingSummaryRequest{ShopId: shopA})
	if err != nil {
		t.Fatalf("PG shopA: %v", err)
	}
	if respA.GetRatingAvgX100() != 483 || respA.GetRatingCount() != 6 {
		t.Fatalf("PG shopA = (%d, %d), want (483, 6)", respA.GetRatingAvgX100(), respA.GetRatingCount())
	}

	// Verify half-up rounding: add 1 published 4★ on prodA2 -> 7 reviews, sum=33 -> 33/7 = 4.714 -> 471;
	// add 1 published 3★ on prodA2 -> 8 reviews, sum=36 -> 36/8 = 450;
	// add 1 published 5★ on prodA2 -> 9 reviews, sum=41 -> 41/9 = 4.555... -> 456!
	insertReview(prodA2, shopA, 4, "PUBLISHED")
	insertReview(prodA2, shopA, 3, "PUBLISHED")
	insertReview(prodA2, shopA, 5, "PUBLISHED")
	respA2, err := srv.GetShopRatingSummary(ctx, &productv1.GetShopRatingSummaryRequest{ShopId: shopA})
	if err != nil {
		t.Fatalf("PG shopA after rounding inserts: %v", err)
	}
	if respA2.GetRatingAvgX100() != 456 || respA2.GetRatingCount() != 9 {
		t.Fatalf("PG shopA rounded = (%d, %d), want (456, 9)", respA2.GetRatingAvgX100(), respA2.GetRatingCount())
	}
}
