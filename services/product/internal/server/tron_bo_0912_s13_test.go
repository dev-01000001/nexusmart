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
	"github.com/nexusmart/core/services/product/internal/events"
	"github.com/nexusmart/core/services/product/internal/store"
	"github.com/nexusmart/core/services/product/migrations"
)

func drainImportJob(ctx context.Context, t *testing.T, srv *Server) {
	t.Helper()
	for i := 0; i < 10; i++ {
		worked, err := srv.ProcessNextImportJob(ctx)
		if err != nil {
			t.Fatalf("ProcessNextImportJob: %v", err)
		}
		if !worked {
			return
		}
	}
}

func drainOutboxEvents(ctx context.Context, t *testing.T, st store.Store) []store.OutboxEvent {
	t.Helper()
	var captured []store.OutboxEvent
	for {
		n, err := st.ProcessPendingOutbox(ctx, 100, func(_ context.Context, ev store.OutboxEvent) error {
			captured = append(captured, ev)
			return nil
		})
		if err != nil {
			t.Fatalf("ProcessPendingOutbox: %v", err)
		}
		if n == 0 {
			break
		}
	}
	return captured
}

func TestS13_ProductImportModeValidationAndCreateUnchanged(t *testing.T) {
	st := store.NewMemoryStore()
	srv := New(st, nil)
	ctx := context.Background()
	adminCtx := ctxWithRole("admin-s13", auth.RoleAdmin, "")
	sellerCtx := ctxWithRole("seller-s13", auth.RoleSeller, "shop-s13")

	catResp, err := srv.CreateCategory(adminCtx, &productv1.CreateCategoryRequest{
		Name: "Thời trang S13", Slug: "thoi-trang-s13", CommissionRateBps: 500,
	})
	if err != nil {
		t.Fatalf("CreateCategory: %v", err)
	}
	catID := catResp.GetCategory().GetId()

	// Seed existing SKU in shop-s13.
	if _, err := srv.CreateProduct(sellerCtx, &productv1.CreateProductRequest{
		CategoryId:  catID,
		Name:        "Áo sơ mi cũ",
		Description: "Mô tả cũ",
		Skus: []*productv1.SKUInput{
			{SkuCode: "SKU-EXIST-1", Name: "Trắng M", PriceVnd: 150000, Stock: 20, WeightGrams: 300},
		},
	}); err != nil {
		t.Fatalf("CreateProduct: %v", err)
	}

	// 1. Invalid mode enum rejected synchronously with INVALID_IMPORT_MODE.
	_, err = srv.CreateProductImportJob(sellerCtx, &productv1.CreateProductImportJobRequest{
		Filename:   "bad-mode.csv",
		CsvContent: []byte(fmt.Sprintf("product_name,sku_code,category_id,price_vnd,stock\nSP A,SKU-EXIST-1,%s,180000,15\n", catID)),
		Mode:       productv1.ProductImportMode(99),
	})
	if status.Code(err) != codes.InvalidArgument || !strings.Contains(err.Error(), "INVALID_IMPORT_MODE") {
		t.Fatalf("want InvalidArgument INVALID_IMPORT_MODE, got: %v", err)
	}

	// 2. Default/CREATE mode keeps existing behavior: existing sku_code rejected with DUPLICATE_SKU_IN_SHOP.
	jobResp, err := srv.CreateProductImportJob(sellerCtx, &productv1.CreateProductImportJobRequest{
		Filename:   "create.csv",
		CsvContent: []byte(fmt.Sprintf("product_name,sku_code,category_id,price_vnd,stock\nSP A,SKU-EXIST-1,%s,180000,15\n", catID)),
		Mode:       productv1.ProductImportMode_PRODUCT_IMPORT_MODE_UNSPECIFIED,
	})
	if err != nil {
		t.Fatalf("CreateProductImportJob CREATE: %v", err)
	}
	if jobResp.GetJob().GetMode() != productv1.ProductImportMode_PRODUCT_IMPORT_MODE_CREATE {
		t.Fatalf("default mode = %v, want CREATE", jobResp.GetJob().GetMode())
	}
	drainImportJob(ctx, t, srv)

	rowsResp, err := srv.ListProductImportRows(sellerCtx, &productv1.ListProductImportRowsRequest{
		JobId: jobResp.GetJob().GetId(),
	})
	if err != nil {
		t.Fatalf("ListProductImportRows: %v", err)
	}
	if len(rowsResp.GetRows()) != 1 || rowsResp.GetRows()[0].GetStatus() != productv1.ProductImportRowStatus_PRODUCT_IMPORT_ROW_STATUS_INVALID ||
		rowsResp.GetRows()[0].GetErrorCode() != "DUPLICATE_SKU_IN_SHOP" {
		t.Fatalf("CREATE mode must reject existing sku with DUPLICATE_SKU_IN_SHOP, got %+v", rowsResp.GetRows())
	}
}

func TestS13_ProductImportUpsert_UpdateCreateReservedStockHistoryOutboxAndIsolation(t *testing.T) {
	st := store.NewMemoryStore()
	srv := New(st, nil)
	ctx := context.Background()
	adminCtx := ctxWithRole("admin-s13-up", auth.RoleAdmin, "")
	seller1Ctx := ctxWithRole("seller-s13-1", auth.RoleSeller, "shop-s13-1")
	seller2Ctx := ctxWithRole("seller-s13-2", auth.RoleSeller, "shop-s13-2")
	buyerCtx := ctxWithRole("buyer-s13-1", auth.RoleBuyer, "")

	catResp, err := srv.CreateCategory(adminCtx, &productv1.CreateCategoryRequest{
		Name: "Đồ gia dụng S13", Slug: "do-gia-dung-s13", CommissionRateBps: 400,
	})
	if err != nil {
		t.Fatalf("CreateCategory: %v", err)
	}
	catID := catResp.GetCategory().GetId()

	if _, err := srv.CreateBannedKeyword(adminCtx, &productv1.CreateBannedKeywordRequest{
		Term: "hangcamblock", Category: "policy", Action: productv1.BannedKeywordAction_BANNED_KEYWORD_ACTION_BLOCK,
	}); err != nil {
		t.Fatalf("CreateBannedKeyword BLOCK: %v", err)
	}

	// Create and approve two products in shop-s13-1:
	// P1 (SKU-UP-1): multi-SKU product with 2 SKUs; SKU-UP-1 has stock=10, reserved=0.
	p1Resp, err := srv.CreateProduct(seller1Ctx, &productv1.CreateProductRequest{
		CategoryId:  catID,
		Name:        "Nồi cơm điện bản cũ",
		Description: "Mô tả nồi cơm cũ",
		Skus: []*productv1.SKUInput{
			{SkuCode: "SKU-UP-1", Name: "Bản 1.8L", Attributes: map[string]string{"color": "Trắng", "capacity": "1.8L"}, PriceVnd: 500000, Stock: 10, WeightGrams: 2200},
			{SkuCode: "SKU-UP-1B", Name: "Bản 2.2L", Attributes: map[string]string{"color": "Đen", "capacity": "2.2L"}, PriceVnd: 700000, Stock: 5, WeightGrams: 2600},
		},
	})
	if err != nil {
		t.Fatalf("CreateProduct P1: %v", err)
	}
	p1ID := p1Resp.GetProduct().GetId()
	if _, err := srv.AdminReviewProduct(adminCtx, &productv1.AdminReviewProductRequest{
		ProductId: p1ID, Decision: productv1.ProductReviewDecision_PRODUCT_REVIEW_DECISION_APPROVE,
	}); err != nil {
		t.Fatalf("Approve P1: %v", err)
	}

	// P2 (SKU-RES-1): stock=10, reserve 6 units so stock < 6 must fail with STOCK_BELOW_RESERVED.
	p2Resp, err := srv.CreateProduct(seller1Ctx, &productv1.CreateProductRequest{
		CategoryId: catID,
		Name:       "Ấm siêu tốc",
		Skus: []*productv1.SKUInput{
			{SkuCode: "SKU-RES-1", Name: "Mặc định", PriceVnd: 250000, Stock: 10, WeightGrams: 900},
		},
	})
	if err != nil {
		t.Fatalf("CreateProduct P2: %v", err)
	}
	p2SKU := p2Resp.GetProduct().GetSkus()[0]
	if _, err := srv.AdminReviewProduct(adminCtx, &productv1.AdminReviewProductRequest{
		ProductId: p2Resp.GetProduct().GetId(), Decision: productv1.ProductReviewDecision_PRODUCT_REVIEW_DECISION_APPROVE,
	}); err != nil {
		t.Fatalf("Approve P2: %v", err)
	}
	if _, err := srv.ReserveStock(buyerCtx, &productv1.ReserveStockRequest{
		OrderId: "ord-s13-res-1",
		Items:   []*productv1.StockReservationItem{{SkuId: p2SKU.GetId(), Quantity: 6}},
	}); err != nil {
		t.Fatalf("ReserveStock: %v", err)
	}

	// Drain earlier outbox events so we inspect ONLY events emitted by UPSERT confirm.
	_ = drainOutboxEvents(ctx, t, st)

	// Upload UPSERT CSV:
	// Row 1: existing SKU-UP-1 (updates price 500k->450k, stock 10->25, description, color; omits weight_grams/sku_name -> preserved).
	// Row 2: brand new SKU-NEW-1 (created).
	// Row 3: existing SKU-RES-1 with stock=4 < reserved 6 -> INVALID STOCK_BELOW_RESERVED.
	// Row 4: duplicate SKU-UP-1 in same file -> INVALID DUPLICATE_SKU_IN_FILE.
	// Row 5: banned BLOCK keyword -> INVALID BANNED_CONTENT.
	csvBody := strings.Join([]string{
		"product_name,sku_code,category_id,price_vnd,stock,description,color",
		fmt.Sprintf("Nồi cơm điện bản mới,SKU-UP-1,%s,450000,25,Mô tả mới nâng cấp,Bạc", catID),
		fmt.Sprintf("Máy xay sinh tố mới,SKU-NEW-1,%s,350000,15,Hàng mới về,Xanh", catID),
		fmt.Sprintf("Ấm siêu tốc hạ tồn,SKU-RES-1,%s,260000,4,Giảm tồn quá mức,", catID),
		fmt.Sprintf("Nồi cơm trùng dòng,SKU-UP-1,%s,460000,30,Trùng SKU trong file,", catID),
		fmt.Sprintf("Sản phẩm hangcamblock,SKU-BAN-1,%s,100000,5,Vi phạm,", catID),
	}, "\n") + "\n"

	createJobResp, err := srv.CreateProductImportJob(seller1Ctx, &productv1.CreateProductImportJobRequest{
		Filename:   "upsert-mixed.csv",
		CsvContent: []byte(csvBody),
		Mode:       productv1.ProductImportMode_PRODUCT_IMPORT_MODE_UPSERT,
	})
	if err != nil {
		t.Fatalf("CreateProductImportJob UPSERT: %v", err)
	}
	jobID := createJobResp.GetJob().GetId()
	if createJobResp.GetJob().GetMode() != productv1.ProductImportMode_PRODUCT_IMPORT_MODE_UPSERT {
		t.Fatalf("job mode = %v, want UPSERT", createJobResp.GetJob().GetMode())
	}

	// Step 1: validate.
	drainImportJob(ctx, t, srv)
	readyResp, err := srv.GetProductImportJob(seller1Ctx, &productv1.GetProductImportJobRequest{JobId: jobID})
	if err != nil {
		t.Fatalf("GetProductImportJob READY: %v", err)
	}
	if readyResp.GetJob().GetStatus() != productv1.ProductImportJobStatus_PRODUCT_IMPORT_JOB_STATUS_READY ||
		readyResp.GetJob().GetValidRows() != 2 || readyResp.GetJob().GetInvalidRows() != 3 {
		t.Fatalf("expected READY valid=2 invalid=3, got status=%v valid=%d invalid=%d",
			readyResp.GetJob().GetStatus(), readyResp.GetJob().GetValidRows(), readyResp.GetJob().GetInvalidRows())
	}

	errRowsResp, err := srv.ListProductImportRows(seller1Ctx, &productv1.ListProductImportRowsRequest{
		JobId: jobID, ErrorsOnly: true,
	})
	if err != nil {
		t.Fatalf("ListProductImportRows errors_only: %v", err)
	}
	if len(errRowsResp.GetRows()) != 3 {
		t.Fatalf("expected 3 error rows, got %d", len(errRowsResp.GetRows()))
	}
	if errRowsResp.GetRows()[0].GetErrorCode() != "STOCK_BELOW_RESERVED" {
		t.Fatalf("row 3 want STOCK_BELOW_RESERVED, got %s", errRowsResp.GetRows()[0].GetErrorCode())
	}
	if errRowsResp.GetRows()[1].GetErrorCode() != "DUPLICATE_SKU_IN_FILE" {
		t.Fatalf("row 4 want DUPLICATE_SKU_IN_FILE, got %s", errRowsResp.GetRows()[1].GetErrorCode())
	}
	if errRowsResp.GetRows()[2].GetErrorCode() != "BANNED_CONTENT" {
		t.Fatalf("row 5 want BANNED_CONTENT, got %s", errRowsResp.GetRows()[2].GetErrorCode())
	}

	// Step 2: confirm and process.
	if _, err := srv.ConfirmProductImportJob(seller1Ctx, &productv1.ConfirmProductImportJobRequest{JobId: jobID}); err != nil {
		t.Fatalf("ConfirmProductImportJob: %v", err)
	}
	drainImportJob(ctx, t, srv)

	doneResp, err := srv.GetProductImportJob(seller1Ctx, &productv1.GetProductImportJobRequest{JobId: jobID})
	if err != nil {
		t.Fatalf("GetProductImportJob COMPLETED: %v", err)
	}
	job := doneResp.GetJob()
	if job.GetStatus() != productv1.ProductImportJobStatus_PRODUCT_IMPORT_JOB_STATUS_COMPLETED ||
		job.GetCreatedRows() != 1 || job.GetUpdatedRows() != 1 || job.GetFailedRows() != 0 {
		t.Fatalf("want COMPLETED created=1 updated=1 failed=0, got status=%v created=%d updated=%d failed=%d",
			job.GetStatus(), job.GetCreatedRows(), job.GetUpdatedRows(), job.GetFailedRows())
	}

	// Filter rows by UPDATED status.
	updRows, err := srv.ListProductImportRows(seller1Ctx, &productv1.ListProductImportRowsRequest{
		JobId: jobID, Status: productv1.ProductImportRowStatus_PRODUCT_IMPORT_ROW_STATUS_UPDATED,
	})
	if err != nil {
		t.Fatalf("ListProductImportRows UPDATED: %v", err)
	}
	if len(updRows.GetRows()) != 1 || updRows.GetRows()[0].GetUpdatedProductId() != p1ID || updRows.GetRows()[0].GetCreatedProductId() != "" {
		t.Fatalf("expected 1 UPDATED row for %s, got %+v", p1ID, updRows.GetRows())
	}

	// Verify updated product & SKU fields + preserved omitted fields.
	gotP1, err := srv.GetProduct(seller1Ctx, &productv1.GetProductRequest{Id: p1ID})
	if err != nil {
		t.Fatalf("GetProduct P1: %v", err)
	}
	prod1 := gotP1.GetProduct()
	if prod1.GetName() != "Nồi cơm điện bản mới" || prod1.GetDescription() != "Mô tả mới nâng cấp" {
		t.Fatalf("product fields not updated: name=%q desc=%q", prod1.GetName(), prod1.GetDescription())
	}
	if prod1.GetStatus() != productv1.ProductStatus_PRODUCT_STATUS_APPROVED {
		t.Fatalf("approved product status should remain APPROVED after clean upsert, got %v", prod1.GetStatus())
	}
	if prod1.GetMinPriceVnd() != 450000 || prod1.GetMaxPriceVnd() != 700000 {
		t.Fatalf("multi-SKU min/max price want 450000/700000, got %d/%d", prod1.GetMinPriceVnd(), prod1.GetMaxPriceVnd())
	}
	var updatedSKU *productv1.SKU
	for _, sk := range prod1.GetSkus() {
		if sk.GetSkuCode() == "SKU-UP-1" {
			updatedSKU = sk
		}
	}
	if updatedSKU == nil {
		t.Fatalf("SKU-UP-1 missing after upsert")
	}
	if updatedSKU.GetPriceVnd() != 450000 || updatedSKU.GetStock() != 25 || updatedSKU.GetWeightGrams() != 2200 ||
		updatedSKU.GetName() != "Bản 1.8L" || updatedSKU.GetAttributes()["color"] != "Bạc" || updatedSKU.GetAttributes()["capacity"] != "1.8L" {
		t.Fatalf("SKU-UP-1 mismatch after upsert: %+v", updatedSKU)
	}

	// Verify stock_history recorded MANUAL_UPDATE with reason="csv import upsert".
	histResp, err := srv.ListStockHistory(seller1Ctx, &productv1.ListStockHistoryRequest{SkuId: updatedSKU.GetId()})
	if err != nil {
		t.Fatalf("ListStockHistory: %v", err)
	}
	if len(histResp.GetItems()) != 1 {
		t.Fatalf("expected 1 stock history entry for upsert stock change, got %d", len(histResp.GetItems()))
	}
	h := histResp.GetItems()[0]
	if h.GetChangeType() != "MANUAL_UPDATE" || h.GetStockBefore() != 10 || h.GetStockAfter() != 25 || h.GetDelta() != 15 || h.GetReason() != "csv import upsert" {
		t.Fatalf("unexpected stock history item: %+v", h)
	}

	// Verify outbox contains product.updated + product.upserted for P1 and product.created for new row.
	evs := drainOutboxEvents(ctx, t, st)
	var sawUpdatedP1, sawUpsertedP1, sawCreatedNew bool
	for _, ev := range evs {
		if ev.EventType == events.SubjectProductUpdated && ev.AggregateID == p1ID {
			sawUpdatedP1 = true
		}
		if ev.EventType == events.SubjectProductUpserted && ev.AggregateID == p1ID {
			sawUpsertedP1 = true
		}
		if ev.EventType == events.SubjectProductCreated && ev.AggregateID != p1ID {
			sawCreatedNew = true
		}
	}
	if !sawUpdatedP1 || !sawUpsertedP1 || !sawCreatedNew {
		t.Fatalf("missing expected outbox events: updatedP1=%v upsertedP1=%v createdNew=%v", sawUpdatedP1, sawUpsertedP1, sawCreatedNew)
	}

	// Cross-shop isolation: seller2 UPSERT using shop-s13-1's SKU-UP-1 must CREATE a new product in shop-s13-2.
	isoResp, err := srv.CreateProductImportJob(seller2Ctx, &productv1.CreateProductImportJobRequest{
		Filename:   "iso.csv",
		CsvContent: []byte(fmt.Sprintf("product_name,sku_code,category_id,price_vnd,stock\nSản phẩm Shop 2,SKU-UP-1,%s,999000,7\n", catID)),
		Mode:       productv1.ProductImportMode_PRODUCT_IMPORT_MODE_UPSERT,
	})
	if err != nil {
		t.Fatalf("CreateProductImportJob seller2: %v", err)
	}
	drainImportJob(ctx, t, srv)
	if _, err := srv.ConfirmProductImportJob(seller2Ctx, &productv1.ConfirmProductImportJobRequest{JobId: isoResp.GetJob().GetId()}); err != nil {
		t.Fatalf("ConfirmProductImportJob seller2: %v", err)
	}
	drainImportJob(ctx, t, srv)
	isoDone, err := srv.GetProductImportJob(seller2Ctx, &productv1.GetProductImportJobRequest{JobId: isoResp.GetJob().GetId()})
	if err != nil {
		t.Fatalf("GetProductImportJob seller2: %v", err)
	}
	if isoDone.GetJob().GetCreatedRows() != 1 || isoDone.GetJob().GetUpdatedRows() != 0 {
		t.Fatalf("cross-shop upsert must create in shop-2, not update shop-1: created=%d updated=%d",
			isoDone.GetJob().GetCreatedRows(), isoDone.GetJob().GetUpdatedRows())
	}
	// Shop 1's product must still have price 450000.
	gotP1Again, err := srv.GetProduct(seller1Ctx, &productv1.GetProductRequest{Id: p1ID})
	if err != nil {
		t.Fatalf("GetProduct P1 again: %v", err)
	}
	if gotP1Again.GetProduct().GetMinPriceVnd() != 450000 {
		t.Fatalf("shop-1 product was modified by shop-2 upsert! min_price=%d", gotP1Again.GetProduct().GetMinPriceVnd())
	}
}

func TestS13_ProductImportUpsert_ConfirmTOCTOUReservedAndModerationDemotion(t *testing.T) {
	st := store.NewMemoryStore()
	srv := New(st, nil)
	ctx := context.Background()
	adminCtx := ctxWithRole("admin-s13-mod", auth.RoleAdmin, "")
	sellerCtx := ctxWithRole("seller-s13-mod", auth.RoleSeller, "shop-s13-mod")
	buyerCtx := ctxWithRole("buyer-s13-mod", auth.RoleBuyer, "")

	catResp, err := srv.CreateCategory(adminCtx, &productv1.CreateCategoryRequest{
		Name: "Phụ kiện S13", Slug: "phu-kien-s13", CommissionRateBps: 500,
	})
	if err != nil {
		t.Fatalf("CreateCategory: %v", err)
	}
	catID := catResp.GetCategory().GetId()

	if _, err := srv.CreateBannedKeyword(adminCtx, &productv1.CreateBannedKeywordRequest{
		Term: "tucanreview", Category: "policy", Action: productv1.BannedKeywordAction_BANNED_KEYWORD_ACTION_REVIEW,
	}); err != nil {
		t.Fatalf("CreateBannedKeyword REVIEW: %v", err)
	}

	// Create two approved products.
	pRes, err := srv.CreateProduct(sellerCtx, &productv1.CreateProductRequest{
		CategoryId: catID,
		Name:       "Tai nghe bluetooth",
		Skus:       []*productv1.SKUInput{{SkuCode: "SKU-TOCTOU", Name: "Đen", PriceVnd: 200000, Stock: 10}},
	})
	if err != nil {
		t.Fatalf("CreateProduct pRes: %v", err)
	}
	pResSKU := pRes.GetProduct().GetSkus()[0]
	if _, err := srv.AdminReviewProduct(adminCtx, &productv1.AdminReviewProductRequest{
		ProductId: pRes.GetProduct().GetId(), Decision: productv1.ProductReviewDecision_PRODUCT_REVIEW_DECISION_APPROVE,
	}); err != nil {
		t.Fatalf("Approve pRes: %v", err)
	}

	pMod, err := srv.CreateProduct(sellerCtx, &productv1.CreateProductRequest{
		CategoryId: catID,
		Name:       "Ốp lưng trong suốt",
		Skus:       []*productv1.SKUInput{{SkuCode: "SKU-MOD-REV", Name: "Trong", PriceVnd: 80000, Stock: 20}},
	})
	if err != nil {
		t.Fatalf("CreateProduct pMod: %v", err)
	}
	pModID := pMod.GetProduct().GetId()
	if _, err := srv.AdminReviewProduct(adminCtx, &productv1.AdminReviewProductRequest{
		ProductId: pModID, Decision: productv1.ProductReviewDecision_PRODUCT_REVIEW_DECISION_APPROVE,
	}); err != nil {
		t.Fatalf("Approve pMod: %v", err)
	}

	// Upload UPSERT CSV while SKU-TOCTOU has reserved=0 -> BOTH rows validate as VALID.
	csvBody := strings.Join([]string{
		"product_name,sku_code,category_id,price_vnd,stock,description",
		fmt.Sprintf("Tai nghe giảm tồn,SKU-TOCTOU,%s,190000,5,Đổi tồn", catID),
		fmt.Sprintf("Ốp lưng có tucanreview,SKU-MOD-REV,%s,85000,18,Mô tả cập nhật", catID),
	}, "\n") + "\n"

	jobResp, err := srv.CreateProductImportJob(sellerCtx, &productv1.CreateProductImportJobRequest{
		Filename:   "toctou-mod.csv",
		CsvContent: []byte(csvBody),
		Mode:       productv1.ProductImportMode_PRODUCT_IMPORT_MODE_UPSERT,
	})
	if err != nil {
		t.Fatalf("CreateProductImportJob: %v", err)
	}
	jobID := jobResp.GetJob().GetId()
	drainImportJob(ctx, t, srv)

	// Between validation and confirm, a buyer reserves 7 units of SKU-TOCTOU (> CSV stock 5).
	if _, err := srv.ReserveStock(buyerCtx, &productv1.ReserveStockRequest{
		OrderId: "ord-s13-toctou",
		Items:   []*productv1.StockReservationItem{{SkuId: pResSKU.GetId(), Quantity: 7}},
	}); err != nil {
		t.Fatalf("ReserveStock TOCTOU: %v", err)
	}
	_ = drainOutboxEvents(ctx, t, st)

	if _, err := srv.ConfirmProductImportJob(sellerCtx, &productv1.ConfirmProductImportJobRequest{JobId: jobID}); err != nil {
		t.Fatalf("ConfirmProductImportJob: %v", err)
	}
	drainImportJob(ctx, t, srv)

	doneResp, err := srv.GetProductImportJob(sellerCtx, &productv1.GetProductImportJobRequest{JobId: jobID})
	if err != nil {
		t.Fatalf("GetProductImportJob: %v", err)
	}
	if doneResp.GetJob().GetUpdatedRows() != 1 || doneResp.GetJob().GetFailedRows() != 1 {
		t.Fatalf("want updated=1 failed=1, got updated=%d failed=%d",
			doneResp.GetJob().GetUpdatedRows(), doneResp.GetJob().GetFailedRows())
	}

	failRows, err := srv.ListProductImportRows(sellerCtx, &productv1.ListProductImportRowsRequest{
		JobId: jobID, Status: productv1.ProductImportRowStatus_PRODUCT_IMPORT_ROW_STATUS_FAILED,
	})
	if err != nil {
		t.Fatalf("ListProductImportRows FAILED: %v", err)
	}
	if len(failRows.GetRows()) != 1 || failRows.GetRows()[0].GetErrorCode() != "STOCK_BELOW_RESERVED" {
		t.Fatalf("expected TOCTOU row failure STOCK_BELOW_RESERVED, got %+v", failRows.GetRows())
	}

	// Verify pMod was demoted from APPROVED to PENDING with flagged_keywords and product.deleted outbox emitted.
	gotMod, err := srv.GetProduct(sellerCtx, &productv1.GetProductRequest{Id: pModID})
	if err != nil {
		t.Fatalf("GetProduct pMod: %v", err)
	}
	if gotMod.GetProduct().GetStatus() != productv1.ProductStatus_PRODUCT_STATUS_PENDING || len(gotMod.GetProduct().GetFlaggedKeywords()) == 0 {
		t.Fatalf("expected REVIEW keyword upsert to demote APPROVED->PENDING with flagged_keywords, got status=%v flags=%v",
			gotMod.GetProduct().GetStatus(), gotMod.GetProduct().GetFlaggedKeywords())
	}
	evs := drainOutboxEvents(ctx, t, st)
	var sawDeleted, sawUpdated bool
	for _, ev := range evs {
		if ev.AggregateID == pModID && ev.EventType == events.SubjectProductDeleted {
			sawDeleted = true
		}
		if ev.AggregateID == pModID && ev.EventType == events.SubjectProductUpdated {
			sawUpdated = true
		}
	}
	if !sawDeleted || !sawUpdated {
		t.Fatalf("expected product.deleted + product.updated outbox on demotion, got deleted=%v updated=%v", sawDeleted, sawUpdated)
	}
}

func TestPG_S13_ProductImportUpsert(t *testing.T) {
	dsn := strings.TrimSpace(os.Getenv("TEST_PRODUCT_DB_URL"))
	if dsn == "" {
		t.Skip("set TEST_PRODUCT_DB_URL to run real Postgres S13 test")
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
		t.Fatalf("migrations.Apply idempotent: %v", err)
	}

	pgStore := store.NewPgStore(pool)
	srv := New(pgStore, nil)
	suffix := strings.ReplaceAll(uuid.NewString(), "-", "")[:8]
	adminCtx := ctxWithRole("pg-admin-s13-"+suffix, auth.RoleAdmin, "")
	sellerCtx := ctxWithRole("pg-seller-s13-"+suffix, auth.RoleSeller, "pg-shop-s13-"+suffix)

	catResp, err := srv.CreateCategory(adminCtx, &productv1.CreateCategoryRequest{
		Name: "PG S13 Cat " + suffix, Slug: "pg-s13-cat-" + suffix, CommissionRateBps: 500,
	})
	if err != nil {
		t.Fatalf("CreateCategory: %v", err)
	}
	catID := catResp.GetCategory().GetId()

	skuCode := "PGS13-" + suffix
	pResp, err := srv.CreateProduct(sellerCtx, &productv1.CreateProductRequest{
		CategoryId: catID,
		Name:       "PG S13 Old " + suffix,
		Skus:       []*productv1.SKUInput{{SkuCode: skuCode, Name: "M", PriceVnd: 100000, Stock: 10}},
	})
	if err != nil {
		t.Fatalf("CreateProduct: %v", err)
	}
	prodID := pResp.GetProduct().GetId()

	csvBody := fmt.Sprintf("product_name,sku_code,category_id,price_vnd,stock,description\nPG S13 Updated %s,%s,%s,125000,18,Mô tả PG\n",
		suffix, skuCode, catID)
	jobResp, err := srv.CreateProductImportJob(sellerCtx, &productv1.CreateProductImportJobRequest{
		Filename:   "pg-upsert.csv",
		CsvContent: []byte(csvBody),
		Mode:       productv1.ProductImportMode_PRODUCT_IMPORT_MODE_UPSERT,
	})
	if err != nil {
		t.Fatalf("CreateProductImportJob: %v", err)
	}
	drainImportJob(ctx, t, srv)
	if _, err := srv.ConfirmProductImportJob(sellerCtx, &productv1.ConfirmProductImportJobRequest{JobId: jobResp.GetJob().GetId()}); err != nil {
		t.Fatalf("ConfirmProductImportJob: %v", err)
	}
	drainImportJob(ctx, t, srv)

	done, err := srv.GetProductImportJob(sellerCtx, &productv1.GetProductImportJobRequest{JobId: jobResp.GetJob().GetId()})
	if err != nil {
		t.Fatalf("GetProductImportJob: %v", err)
	}
	if done.GetJob().GetUpdatedRows() != 1 || done.GetJob().GetCreatedRows() != 0 {
		t.Fatalf("PG upsert want updated=1 created=0, got updated=%d created=%d", done.GetJob().GetUpdatedRows(), done.GetJob().GetCreatedRows())
	}
	got, err := srv.GetProduct(sellerCtx, &productv1.GetProductRequest{Id: prodID})
	if err != nil {
		t.Fatalf("GetProduct: %v", err)
	}
	if got.GetProduct().GetMinPriceVnd() != 125000 || got.GetProduct().GetSkus()[0].GetStock() != 18 {
		t.Fatalf("PG product not updated: price=%d stock=%d", got.GetProduct().GetMinPriceVnd(), got.GetProduct().GetSkus()[0].GetStock())
	}
}
