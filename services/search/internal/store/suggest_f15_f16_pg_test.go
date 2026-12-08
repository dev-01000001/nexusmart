package store

import (
	"context"
	"fmt"
	"os"
	"slices"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/nexusmart/core/pkg/common/textnorm"
	"github.com/nexusmart/core/services/search/internal/db"
)

// explainCaptureDBTX intercepts db.Queries SELECTs and runs EXPLAIN on the exact
// sqlc-generated SQL and arguments inside tx, capturing PostgreSQL's real plan text.
type explainCaptureDBTX struct {
	tx    pgx.Tx
	plans []string
}

func (e *explainCaptureDBTX) Exec(ctx context.Context, sql string, arguments ...interface{}) (pgconn.CommandTag, error) {
	return e.tx.Exec(ctx, sql, arguments...)
}

func (e *explainCaptureDBTX) QueryRow(ctx context.Context, sql string, arguments ...interface{}) pgx.Row {
	return e.tx.QueryRow(ctx, sql, arguments...)
}

func (e *explainCaptureDBTX) Query(ctx context.Context, sql string, arguments ...interface{}) (pgx.Rows, error) {
	rows, err := e.tx.Query(ctx, "EXPLAIN "+sql, arguments...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var lines []string
	for rows.Next() {
		var line string
		if scanErr := rows.Scan(&line); scanErr != nil {
			return nil, scanErr
		}
		lines = append(lines, line)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	e.plans = append(e.plans, strings.Join(lines, "\n"))
	return &emptyExplainRows{}, nil
}

type emptyExplainRows struct{}

func (r *emptyExplainRows) Close()                                       {}
func (r *emptyExplainRows) Err() error                                   { return nil }
func (r *emptyExplainRows) CommandTag() pgconn.CommandTag                { return pgconn.NewCommandTag("SELECT 0") }
func (r *emptyExplainRows) FieldDescriptions() []pgconn.FieldDescription { return nil }
func (r *emptyExplainRows) Next() bool                                   { return false }
func (r *emptyExplainRows) Scan(_ ...any) error                          { return pgx.ErrNoRows }
func (r *emptyExplainRows) Values() ([]any, error)                       { return nil, nil }
func (r *emptyExplainRows) RawValues() [][]byte                          { return nil }
func (r *emptyExplainRows) Conn() *pgx.Conn                              { return nil }

func TestPG_Suggest_F15_GINTrgmIndexPlanAndF16Params(t *testing.T) {
	dbURL := strings.TrimSpace(os.Getenv("TEST_SEARCH_DB_URL"))
	if dbURL == "" {
		t.Skip("TEST_SEARCH_DB_URL not set; run via TEST_WITH_SEARCH_DB=1 bash scripts/test-db.sh --run TestPG_Suggest_F15_GINTrgmIndexPlanAndF16Params")
	}

	ctx := context.Background()
	pool, err := OpenPool(ctx, dbURL)
	if err != nil {
		t.Fatalf("OpenPool: %v", err)
	}
	t.Cleanup(pool.Close)

	// 1. Verify all 4 GIN pg_trgm indexes (categories + active partial shops), suspended shop partial index,
	//    and word_similarity_threshold = 0.4 exist.
	for _, idxName := range []string{
		"idx_search_categories_name_folded_trgm",
		"idx_search_categories_slug_trgm",
		"idx_search_shops_active_name_folded_trgm",
		"idx_search_shops_active_slug_trgm",
		"idx_search_shops_suspended_shop_id",
	} {
		var hasIdx bool
		if err := pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = $1)`, idxName).Scan(&hasIdx); err != nil || !hasIdx {
			t.Fatalf("expected GIN trigram index %s to exist, hasIdx=%v err=%v", idxName, hasIdx, err)
		}
	}

	var wordSimThreshold float32
	if err := pool.QueryRow(ctx, `SELECT current_setting('pg_trgm.word_similarity_threshold')::real`).Scan(&wordSimThreshold); err != nil {
		t.Fatalf("read pg_trgm.word_similarity_threshold: %v", err)
	}
	if wordSimThreshold < 0.39 || wordSimThreshold > 0.41 {
		t.Fatalf("pg_trgm.word_similarity_threshold = %v, want 0.4", wordSimThreshold)
	}

	suffix := strings.ReplaceAll(uuid.NewString(), "-", "")[:8]
	catPrefix := "cat-f15-" + suffix + "-"
	shopPrefix := "shop-f15-" + suffix + "-"
	prodPrefix := "prod-f15-" + suffix + "-"

	catFashion := catPrefix + "fashion"
	catTShirt := catPrefix + "tshirt"
	catVitA := catPrefix + "vita"
	catModelAB := catPrefix + "modelab"
	catModelAUnder := catPrefix + "modelaunder"
	catSlugOnly := catPrefix + "slugonly"

	shopFashion := shopPrefix + "fashion"
	shopTShirt := shopPrefix + "tshirt"
	shopA := shopPrefix + "a"
	shopBig := shopPrefix + "big"
	shopSuspended := shopPrefix + "susp"

	t.Cleanup(func() {
		bg := context.Background()
		_, _ = pool.Exec(bg, `DELETE FROM product_embeddings WHERE product_id LIKE $1`, prodPrefix+"%")
		_, _ = pool.Exec(bg, `DELETE FROM search_categories WHERE category_id LIKE $1`, catPrefix+"%")
		_, _ = pool.Exec(bg, `DELETE FROM search_shops WHERE shop_id LIKE $1`, shopPrefix+"%")
	})

	// 2. Seed >= 5,000 rows in search_categories, search_shops, and product_embeddings for shopBig.
	if _, err := pool.Exec(ctx, `
		INSERT INTO search_categories (category_id, name, name_folded, slug, parent_id, sort_order)
		SELECT
			$1 || g::text,
			'Danh mục nội dung ' || g::text,
			'danh muc noi dung ' || g::text,
			'danh-muc-noi-dung-' || $2 || '-' || g::text,
			'',
			100 + g
		FROM generate_series(1, 5000) AS g
	`, catPrefix, suffix); err != nil {
		t.Fatalf("seed 5000 search_categories: %v", err)
	}

	if _, err := pool.Exec(ctx, `
		INSERT INTO search_categories (category_id, name, name_folded, slug, parent_id, sort_order) VALUES
			($1, 'Thời trang',    'thoi trang',    $7,  '', 1),
			($2, 'Áo thun',       'ao thun',       $8,  '', 2),
			($3, 'Vitamin A',     'vitamin a',     $9,  '', 3),
			($4, 'Model AB',      'model ab',      $10, '', 4),
			($5, 'Model A_1',     'model a_1',     $11, '', 5),
			($6, 'Nhóm đặc biệt', 'nhom dac biet', $12, '', 6)
	`,
		catFashion, catTShirt, catVitA, catModelAB, catModelAUnder, catSlugOnly,
		"thoi-trang-"+suffix, "ao-thun-"+suffix, "vitamin-a-"+suffix,
		"model-ab-"+suffix, "model-a-1-"+suffix, "bo-suu-tap-thoitrang-"+suffix,
	); err != nil {
		t.Fatalf("seed target search_categories: %v", err)
	}

	// Realistic production distribution: 95% ACTIVE (4,750) and 5% SUSPENDED (250).
	if _, err := pool.Exec(ctx, `
		INSERT INTO search_shops (shop_id, name, name_folded, slug, status, status_version)
		SELECT
			$1 || g::text,
			'Cửa hàng nội dung ' || g::text,
			'cua hang noi dung ' || g::text,
			'cua-hang-noi-dung-' || $2 || '-' || g::text,
			CASE WHEN g % 20 = 0 THEN 'SUSPENDED' ELSE 'ACTIVE' END,
			1
		FROM generate_series(1, 5000) AS g
	`, shopPrefix, suffix); err != nil {
		t.Fatalf("seed 5000 search_shops: %v", err)
	}

	if _, err := pool.Exec(ctx, `
		INSERT INTO search_shops (shop_id, name, name_folded, slug, status, status_version) VALUES
			($1, 'Thời trang Bát Tràng', 'thoi trang bat trang', $6,  'ACTIVE',    1),
			($2, 'Cửa hàng Áo thun',     'cua hang ao thun',     $7,  'ACTIVE',    1),
			($3, 'Shop A',               'shop a',               $8,  'ACTIVE',    1),
			($4, 'Cửa hàng Tổng hợp',    'cua hang tong hop',    $9,  'ACTIVE',    1),
			($5, 'Thời trang Tạm khóa',  'thoi trang tam khoa',  $10, 'SUSPENDED', 2)
	`,
		shopFashion, shopTShirt, shopA, shopBig, shopSuspended,
		"thoi-trang-bat-trang-"+suffix, "cua-hang-ao-thun-"+suffix, "shop-a-"+suffix,
		"cua-hang-tong-hop-"+suffix, "thoi-trang-tam-khoa-"+suffix,
	); err != nil {
		t.Fatalf("seed target search_shops: %v", err)
	}

	if _, err := pool.Exec(ctx, `
		INSERT INTO product_embeddings (product_id, shop_id, category_id, category_ancestor_ids, name, name_folded, slug, status, deleted)
		SELECT
			$1 || g::text,
			$2,
			$3 || g::text,
			ARRAY[]::text[],
			'Sản phẩm ' || g::text,
			'san pham ' || g::text,
			'san-pham-' || $4 || '-' || g::text,
			'APPROVED',
			FALSE
		FROM generate_series(1, 5000) AS g
	`, prodPrefix, shopBig, catPrefix, suffix); err != nil {
		t.Fatalf("seed 5000 product_embeddings: %v", err)
	}

	targetCats := []string{catFashion, catTShirt, catVitA, catModelAB, catModelAUnder, catSlugOnly}
	for i, catID := range targetCats {
		if _, err := pool.Exec(ctx, `
			INSERT INTO product_embeddings (product_id, shop_id, category_id, category_ancestor_ids, name, name_folded, slug, status, deleted)
			VALUES ($1, $2, $3, ARRAY[]::text[], $4, $4, $5, 'APPROVED', FALSE)
		`, fmt.Sprintf("%starget-%d", prodPrefix, i), shopBig, catID, "san pham target", fmt.Sprintf("san-pham-target-%s-%d", suffix, i)); err != nil {
			t.Fatalf("seed target product_embeddings %d: %v", i, err)
		}
	}

	if _, err := pool.Exec(ctx, `ANALYZE search_categories; ANALYZE search_shops; ANALYZE product_embeddings;`); err != nil {
		t.Fatalf("ANALYZE tables: %v", err)
	}

	// 3. F-15 EXPLAIN proof: with enable_seqscan = off, none of the 3 Suggest* queries require Seq Scan;
	//    global SuggestCategories and SuggestActiveShops use Bitmap Index Scan on GIN pg_trgm indexes
	//    (name_folded + slug), while shop-scoped SuggestCategoriesByShop filters via the shop_id index
	//    on product_embeddings without Seq Scan on either product_embeddings or search_categories.
	explainPlan := func(disableSeqScan bool, run func(q *db.Queries) error) string {
		t.Helper()
		tx, txErr := pool.BeginTx(ctx, pgx.TxOptions{AccessMode: pgx.ReadOnly})
		if txErr != nil {
			t.Fatalf("BeginTx: %v", txErr)
		}
		defer func() { _ = tx.Rollback(ctx) }()
		if disableSeqScan {
			if _, execErr := tx.Exec(ctx, `SET LOCAL enable_seqscan = off`); execErr != nil {
				t.Fatalf("SET LOCAL enable_seqscan = off: %v", execErr)
			}
		}
		capDB := &explainCaptureDBTX{tx: tx}
		if runErr := run(db.New(capDB)); runErr != nil {
			t.Fatalf("explain query: %v", runErr)
		}
		if len(capDB.plans) != 1 {
			t.Fatalf("expected 1 captured plan, got %d", len(capDB.plans))
		}
		return capDB.plans[0]
	}

	checkPlan := func(name string, disableSeqScan bool, plan string, mustIndexes []string, forbiddenScan string) {
		t.Helper()
		if strings.Contains(plan, forbiddenScan) {
			t.Fatalf("F-15: %s (enable_seqscan=%v) unexpectedly used %q:\n%s", name, !disableSeqScan, forbiddenScan, plan)
		}
		if !strings.Contains(plan, "Bitmap Index Scan") {
			t.Fatalf("F-15: %s (enable_seqscan=%v) did not use Bitmap Index Scan:\n%s", name, !disableSeqScan, plan)
		}
		for _, idx := range mustIndexes {
			if !strings.Contains(plan, idx) {
				t.Fatalf("F-15: %s (enable_seqscan=%v) missing GIN index %s in plan:\n%s", name, !disableSeqScan, idx, plan)
			}
		}
	}

	catIdx := []string{"idx_search_categories_name_folded_trgm", "idx_search_categories_slug_trgm"}
	shopIdx := []string{"idx_search_shops_active_name_folded_trgm", "idx_search_shops_active_slug_trgm"}

	pCat := explainPlan(true, func(q *db.Queries) error {
		_, err := q.SuggestCategories(ctx, db.SuggestCategoriesParams{
			QueryFolded: "thoitrang",
			QueryLike:   "thoitrang",
			Limit:       10,
		})
		return err
	})
	checkPlan("SuggestCategories", true, pCat, catIdx, "Seq Scan")

	pShop := explainPlan(true, func(q *db.Queries) error {
		_, err := q.SuggestActiveShops(ctx, db.SuggestActiveShopsParams{
			QueryFolded: "thoitrang",
			QueryLike:   "thoitrang",
			Limit:       10,
		})
		return err
	})
	checkPlan("SuggestActiveShops", true, pShop, shopIdx, "Seq Scan")

	pByShop := explainPlan(true, func(q *db.Queries) error {
		_, err := q.SuggestCategoriesByShop(ctx, db.SuggestCategoriesByShopParams{
			ShopID:      shopBig,
			QueryFolded: "thoitrang",
			QueryLike:   "thoitrang",
			Limit:       10,
		})
		return err
	})
	// SuggestCategoriesByShop is already narrowed to one shop's categories via idx_product_embeddings_shop_id,
	// so PostgreSQL may legitimately prefer PK index lookup over a 4-branch trigram BitmapOr.
	// Assert no Seq Scan on search_categories or product_embeddings and indexed shop_id filtering.
	if strings.Contains(pByShop, "Seq Scan") {
		t.Fatalf("F-15: SuggestCategoriesByShop (enable_seqscan=false) unexpectedly used Seq Scan:\n%s", pByShop)
	}
	if !strings.Contains(pByShop, "Index Cond:") || !strings.Contains(pByShop, "shop_id =") {
		t.Fatalf("F-15: SuggestCategoriesByShop (enable_seqscan=false) missing Index Cond on shop_id:\n%s", pByShop)
	}

	// 4. Functional parity + F-16 checks on real PostgreSQL 16.
	q := New(pool).Queries()

	// 4a. F-15 word_similarity in [0.4, 0.6): "bat trnag" vs "thoi trang bat trang" (word_sim ≈ 0.4286) MUST match,
	//     and SUSPENDED shop matching "thoitrang" MUST never be suggested while still returned by ListSuspendedShopIDs.
	shopTypoRows, err := q.SuggestActiveShops(ctx, db.SuggestActiveShopsParams{
		QueryFolded: "bat trnag",
		QueryLike:   "bat trnag",
		Limit:       50,
	})
	if err != nil {
		t.Fatalf("SuggestActiveShops(bat trnag): %v", err)
	}
	var matchedTypoShop bool
	for _, r := range shopTypoRows {
		if r.ShopID == shopFashion {
			matchedTypoShop = true
		}
		if r.ShopID == shopSuspended {
			t.Fatalf("F-15: SuggestActiveShops(bat trnag) leaked SUSPENDED shop %s", shopSuspended)
		}
	}
	if !matchedTypoShop {
		t.Fatalf("F-15: SuggestActiveShops(bat trnag) missed %s (word_similarity ~0.4286); got %+v", shopFashion, shopTypoRows)
	}
	shopFashionRows, err := q.SuggestActiveShops(ctx, db.SuggestActiveShopsParams{
		QueryFolded: "thoitrang",
		QueryLike:   "thoitrang",
		Limit:       50,
	})
	if err != nil {
		t.Fatalf("SuggestActiveShops(thoitrang): %v", err)
	}
	var matchedFashionShop bool
	for _, r := range shopFashionRows {
		if r.ShopID == shopFashion {
			matchedFashionShop = true
		}
		if r.ShopID == shopSuspended {
			t.Fatalf("F-15: SuggestActiveShops(thoitrang) leaked SUSPENDED shop %s", shopSuspended)
		}
	}
	if !matchedFashionShop {
		t.Fatalf("F-15: SuggestActiveShops(thoitrang) missed %s; got %+v", shopFashion, shopFashionRows)
	}
	suspIDs, err := q.ListSuspendedShopIDs(ctx)
	if err != nil {
		t.Fatalf("ListSuspendedShopIDs: %v", err)
	}
	if !slices.Contains(suspIDs, shopSuspended) {
		t.Fatalf("ListSuspendedShopIDs missing %s (partial index regression)", shopSuspended)
	}

	// 4b. F-15 slug match + fuzzy match both returned, slug LIKE ranked before fuzzy.
	catSlugRows, err := q.SuggestCategories(ctx, db.SuggestCategoriesParams{
		QueryFolded: "thoitrang",
		QueryLike:   "thoitrang",
		Limit:       50,
	})
	if err != nil {
		t.Fatalf("SuggestCategories(thoitrang): %v", err)
	}
	var gotCatSlug []string
	for _, r := range catSlugRows {
		if strings.HasPrefix(r.CategoryID, catPrefix) {
			gotCatSlug = append(gotCatSlug, r.CategoryID)
		}
	}
	if !slices.Equal(gotCatSlug, []string{catSlugOnly, catFashion}) {
		t.Fatalf("F-15: SuggestCategories(thoitrang) = %v, want [%s, %s]", gotCatSlug, catSlugOnly, catFashion)
	}

	// 4c. Empty query branch in UNION ALL still returns top categories and active shops.
	if emptyCats, err := q.SuggestCategories(ctx, db.SuggestCategoriesParams{Limit: 5}); err != nil || len(emptyCats) != 5 {
		t.Fatalf("SuggestCategories(empty) = (len=%d, err=%v), want 5 rows", len(emptyCats), err)
	}
	if emptyShops, err := q.SuggestActiveShops(ctx, db.SuggestActiveShopsParams{Limit: 5}); err != nil || len(emptyShops) != 5 {
		t.Fatalf("SuggestActiveShops(empty) = (len=%d, err=%v), want 5 rows", len(emptyShops), err)
	}

	// 4d. F-16: "a_" MUST NOT enter fuzzy branch (returns only literal "model a_1", never "vitamin a" or "model ab").
	aUnderLike := textnorm.EscapeLikePattern("a_")
	catAUnder, err := q.SuggestCategories(ctx, db.SuggestCategoriesParams{
		QueryFolded: "a_",
		QueryLike:   aUnderLike,
		Limit:       50,
	})
	if err != nil {
		t.Fatalf("SuggestCategories(a_): %v", err)
	}
	var gotAUnder []string
	for _, r := range catAUnder {
		if strings.HasPrefix(r.CategoryID, catPrefix) {
			gotAUnder = append(gotAUnder, r.CategoryID)
		}
	}
	if !slices.Equal(gotAUnder, []string{catModelAUnder}) {
		t.Fatalf("F-16: SuggestCategories(a_) = %v, want [%s] (must not fuzzy-match vitamin a or wildcard model ab)", gotAUnder, catModelAUnder)
	}

	shopAUnder, err := q.SuggestActiveShops(ctx, db.SuggestActiveShopsParams{
		QueryFolded: "a_",
		QueryLike:   aUnderLike,
		Limit:       50,
	})
	if err != nil {
		t.Fatalf("SuggestActiveShops(a_): %v", err)
	}
	for _, r := range shopAUnder {
		if r.ShopID == shopA {
			t.Fatalf("F-16: SuggestActiveShops(a_) falsely matched %s via fuzzy branch", shopA)
		}
	}

	// 4e. F-16: "ao_thun" still fuzzy-matches "ao thun" across all 3 Suggest* queries.
	aoUnderLike := textnorm.EscapeLikePattern("ao_thun")
	catAoUnder, err := q.SuggestCategories(ctx, db.SuggestCategoriesParams{
		QueryFolded: "ao_thun",
		QueryLike:   aoUnderLike,
		Limit:       50,
	})
	if err != nil {
		t.Fatalf("SuggestCategories(ao_thun): %v", err)
	}
	var gotAoCat []string
	for _, r := range catAoUnder {
		if strings.HasPrefix(r.CategoryID, catPrefix) {
			gotAoCat = append(gotAoCat, r.CategoryID)
		}
	}
	if !slices.Equal(gotAoCat, []string{catTShirt}) {
		t.Fatalf("F-16: SuggestCategories(ao_thun) = %v, want [%s]", gotAoCat, catTShirt)
	}

	shopCatAoUnder, err := q.SuggestCategoriesByShop(ctx, db.SuggestCategoriesByShopParams{
		ShopID:      shopBig,
		QueryFolded: "ao_thun",
		QueryLike:   aoUnderLike,
		Limit:       50,
	})
	if err != nil {
		t.Fatalf("SuggestCategoriesByShop(ao_thun): %v", err)
	}
	var gotShopAoCat []string
	for _, r := range shopCatAoUnder {
		if strings.HasPrefix(r.CategoryID, catPrefix) {
			gotShopAoCat = append(gotShopAoCat, r.CategoryID)
		}
	}
	if !slices.Equal(gotShopAoCat, []string{catTShirt}) {
		t.Fatalf("F-16: SuggestCategoriesByShop(ao_thun) = %v, want [%s]", gotShopAoCat, catTShirt)
	}

	shopAoUnder, err := q.SuggestActiveShops(ctx, db.SuggestActiveShopsParams{
		QueryFolded: "ao_thun",
		QueryLike:   aoUnderLike,
		Limit:       50,
	})
	if err != nil {
		t.Fatalf("SuggestActiveShops(ao_thun): %v", err)
	}
	var gotAoShop []string
	for _, r := range shopAoUnder {
		if strings.HasPrefix(r.ShopID, shopPrefix) {
			gotAoShop = append(gotAoShop, r.ShopID)
		}
	}
	if !slices.Equal(gotAoShop, []string{shopTShirt}) {
		t.Fatalf("F-16: SuggestActiveShops(ao_thun) = %v, want [%s]", gotAoShop, shopTShirt)
	}
}
