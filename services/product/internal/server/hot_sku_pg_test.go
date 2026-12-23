package server

import (
	"context"
	"fmt"
	"os"
	"strings"
	"sync"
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

// TestPGStore_HotSKU: 200 orders for one SKU at the same time. Every order that finds stock must get it, the
// others must hear "out of stock", and nobody may hear about a version conflict.
func TestPGStore_HotSKU(t *testing.T) {
	dsn := strings.TrimSpace(os.Getenv("TEST_PRODUCT_DB_URL"))
	if dsn == "" {
		t.Skip("set TEST_PRODUCT_DB_URL to run real Postgres integration tests")
	}
	ctx := context.Background()
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		t.Fatal(err)
	}
	cfg.MaxConns = 25 // as in cmd/product
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	if err := migrations.Apply(ctx, pool); err != nil {
		t.Fatal(err)
	}
	srv := New(store.NewPgStore(pool), nil)
	adminCtx := ctxWithRole("hot-admin", "admin", "")
	sellerCtx := ctxWithRole("hot-seller", "seller", "hot-shop")
	orderCtx := ctxWithService("order-service")

	const orders = 200
	for _, stock := range []int32{200, 100} {
		t.Run(fmt.Sprintf("stock_%d", stock), func(t *testing.T) {
			run := "hot-" + uuid.NewString()[:8]
			cat, err := srv.CreateCategory(adminCtx, &productv1.CreateCategoryRequest{Name: run, Slug: run, CommissionRateBps: 500})
			if err != nil {
				t.Fatal(err)
			}
			prod, err := srv.CreateProduct(sellerCtx, &productv1.CreateProductRequest{
				CategoryId: cat.GetCategory().GetId(), Name: "Hot product " + run,
				Skus: []*productv1.SKUInput{{SkuCode: run, Name: "M", PriceVnd: 100000, Stock: stock}},
			})
			if err != nil {
				t.Fatal(err)
			}
			if _, err := srv.AdminReviewProduct(adminCtx, &productv1.AdminReviewProductRequest{
				ProductId: prod.GetProduct().GetId(), Decision: productv1.ProductReviewDecision_PRODUCT_REVIEW_DECISION_APPROVE,
			}); err != nil {
				t.Fatal(err)
			}
			skuID := prod.GetProduct().GetSkus()[0].GetId()

			// all runs fn for every order at once and counts the answers.
			all := func(fn func(orderID string) error) map[codes.Code]int32 {
				var mu sync.Mutex
				var wg sync.WaitGroup
				got := map[codes.Code]int32{}
				start := make(chan struct{})
				for i := 0; i < orders; i++ {
					wg.Add(1)
					go func() {
						defer wg.Done()
						<-start
						err := fn(fmt.Sprintf("%s-%d", run, i))
						mu.Lock()
						got[status.Code(err)]++
						mu.Unlock()
					}()
				}
				t0 := time.Now()
				close(start)
				wg.Wait()
				t.Logf("%d calls in %s: %v", orders, time.Since(t0).Round(time.Millisecond), got)
				return got
			}

			got := all(func(id string) error {
				_, err := srv.ReserveStock(orderCtx, &productv1.ReserveStockRequest{
					OrderId: id, Items: []*productv1.StockReservationItem{{SkuId: skuID, Quantity: 1}},
				})
				return err
			})
			if got[codes.OK] != stock || got[codes.FailedPrecondition] != orders-stock {
				t.Errorf("reserve: want %d OK and %d out of stock, got %v", stock, orders-stock, got)
			}
			// Payment results arrive in a burst too.
			got = all(func(id string) error {
				_, err := srv.ConfirmStock(orderCtx, &productv1.ConfirmStockRequest{OrderId: id})
				return err
			})
			if got[codes.OK] != stock || got[codes.NotFound] != orders-stock {
				t.Errorf("confirm: want %d OK and %d not found, got %v", stock, orders-stock, got)
			}
			sku, err := store.NewPgStore(pool).GetSKUWithContext(store.WithAsOf(ctx, time.Now()), skuID)
			if err != nil {
				t.Fatal(err)
			}
			if sku.Stock != 0 || sku.ReservedStock != 0 {
				t.Errorf("want stock 0 and reserved 0, got %d and %d", sku.Stock, sku.ReservedStock)
			}
		})
	}
}
