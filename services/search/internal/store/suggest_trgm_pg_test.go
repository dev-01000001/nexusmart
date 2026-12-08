package store

import (
	"context"
	"os"
	"slices"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/nexusmart/core/services/search/internal/db"
)

func TestPG_SuggestCategoriesAndShops_PGTrgmTypoTolerance(t *testing.T) {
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

	if err := db.ApplyMigrations(ctx, pool); err != nil {
		t.Fatalf("ApplyMigrations: %v", err)
	}

	// Verify pg_trgm extension and GIN trigram indexes on name_folded columns exist.
	var hasTrgm bool
	if err := pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm')`).Scan(&hasTrgm); err != nil || !hasTrgm {
		t.Fatalf("expected pg_trgm extension installed, hasTrgm=%v err=%v", hasTrgm, err)
	}
	for _, idxName := range []string{
		"idx_search_categories_name_folded_trgm",
		"idx_search_shops_active_name_folded_trgm",
	} {
		var hasIdx bool
		if err := pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = $1)`, idxName).Scan(&hasIdx); err != nil || !hasIdx {
			t.Fatalf("expected GIN trigram index %s to exist, hasIdx=%v err=%v", idxName, hasIdx, err)
		}
	}

	st := New(pool)
	q := st.Queries()
	suffix := strings.ReplaceAll(uuid.NewString(), "-", "")[:8]

	catFashion := "cat-trgm-fashion-" + suffix
	catTShirt := "cat-trgm-tshirt-" + suffix
	catJacket := "cat-trgm-jacket-" + suffix
	catExactTypo := "cat-trgm-exact-" + suffix
	catOtherShop := "cat-trgm-other-" + suffix
	shopActive := "shop-trgm-active-" + suffix
	shopExactTypo := "shop-trgm-exact-" + suffix
	shopSuspended := "shop-trgm-susp-" + suffix
	shopOther := "shop-trgm-other-" + suffix
	prod1 := "prod-trgm-1-" + suffix
	prod2 := "prod-trgm-2-" + suffix

	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM product_embeddings WHERE product_id = ANY($1::text[])`, []string{prod1, prod2})
		_, _ = pool.Exec(context.Background(), `DELETE FROM search_categories WHERE category_id = ANY($1::text[])`,
			[]string{catFashion, catTShirt, catJacket, catExactTypo, catOtherShop})
		_, _ = pool.Exec(context.Background(), `DELETE FROM search_shops WHERE shop_id = ANY($1::text[])`,
			[]string{shopActive, shopExactTypo, shopSuspended, shopOther})
	})

	if _, err := pool.Exec(ctx, `
		INSERT INTO search_categories (category_id, name, name_folded, slug, parent_id, sort_order) VALUES
			($1, 'Thời trang',     'thoi trang',     $6,  '', 1),
			($2, 'Áo thun',        'ao thun',        $7,  '', 2),
			($3, 'Áo khoác',       'ao khoac',       $8,  '', 3),
			($4, 'Thời trnag',     'thoi trnag',     $9,  '', 50),
			($5, 'Phụ kiện khác',  'phu kien khac',  $10, '', 4)
	`,
		catFashion, catTShirt, catJacket, catExactTypo, catOtherShop,
		"thoi-trang-"+suffix, "ao-thun-"+suffix, "ao-khoac-"+suffix, "thoi-trnag-"+suffix, "phu-kien-"+suffix,
	); err != nil {
		t.Fatalf("seed search_categories: %v", err)
	}

	if _, err := pool.Exec(ctx, `
		INSERT INTO search_shops (shop_id, name, name_folded, slug, status, status_version) VALUES
			($1, 'Gốm Sứ Bát Tràng',   'gom su bat trang',   $5, 'ACTIVE',    1),
			($2, 'Cửa hàng Bát Trnag', 'cua hang bat trnag', $6, 'ACTIVE',    1),
			($3, 'Bát Tràng Tạm Khóa', 'bat trang tam khoa', $7, 'SUSPENDED', 2),
			($4, 'Shop Khác',          'shop khac',          $8, 'ACTIVE',    1)
	`,
		shopActive, shopExactTypo, shopSuspended, shopOther,
		"gom-su-bat-trang-"+suffix, "cua-hang-bat-trnag-"+suffix, "bat-trang-tam-khoa-"+suffix, "shop-khac-"+suffix,
	); err != nil {
		t.Fatalf("seed search_shops: %v", err)
	}

	if _, err := pool.Exec(ctx, `
		INSERT INTO product_embeddings (product_id, shop_id, category_id, category_ancestor_ids, name, name_folded, slug, status, deleted) VALUES
			($1, $3, $5, ARRAY[]::text[], 'Áo thun cổ tròn', 'ao thun co tron', $7, 'APPROVED', FALSE),
			($2, $4, $6, ARRAY[]::text[], 'Phụ kiện khác',   'phu kien khac',   $8, 'APPROVED', FALSE)
	`, prod1, prod2, shopActive, shopOther, catTShirt, catOtherShop, "ao-thun-"+suffix, "phu-kien-prod-"+suffix); err != nil {
		t.Fatalf("seed product_embeddings: %v", err)
	}

	// 1. SuggestCategories: typo "thoi trnag" matches BOTH exact LIKE ("thoi trnag") AND fuzzy pg_trgm ("thoi trang"),
	//    with exact LIKE match ranked strictly BEFORE fuzzy match despite higher sort_order!
	catRows, err := q.SuggestCategories(ctx, db.SuggestCategoriesParams{
		QueryFolded: "thoi trnag",
		QueryLike:   "thoi trnag",
		Limit:       10,
	})
	if err != nil {
		t.Fatalf("SuggestCategories(thoi trnag): %v", err)
	}
	var catIDs []string
	for _, r := range catRows {
		if strings.HasSuffix(r.CategoryID, suffix) {
			catIDs = append(catIDs, r.CategoryID)
		}
	}
	if !slices.Equal(catIDs, []string{catExactTypo, catFashion}) {
		t.Fatalf("SuggestCategories(thoi trnag) = %v, want [%s, %s] (exact LIKE before pg_trgm typo match)",
			catIDs, catExactTypo, catFashion)
	}

	// 2. SuggestCategories: typo "ao khoak" matches "ao khoac" without falsely matching "ao thun".
	jacketRows, err := q.SuggestCategories(ctx, db.SuggestCategoriesParams{
		QueryFolded: "ao khoak",
		QueryLike:   "ao khoak",
		Limit:       10,
	})
	if err != nil {
		t.Fatalf("SuggestCategories(ao khoak): %v", err)
	}
	var jacketIDs []string
	for _, r := range jacketRows {
		if strings.HasSuffix(r.CategoryID, suffix) {
			jacketIDs = append(jacketIDs, r.CategoryID)
		}
	}
	if !slices.Equal(jacketIDs, []string{catJacket}) {
		t.Fatalf("SuggestCategories(ao khoak) = %v, want [%s]", jacketIDs, catJacket)
	}

	// 3. SuggestCategoriesByShop: typo "ao thnu" matches shopActive's "ao thun", never leaks shopOther's category.
	shopCatRows, err := q.SuggestCategoriesByShop(ctx, db.SuggestCategoriesByShopParams{
		ShopID:      shopActive,
		QueryFolded: "ao thnu",
		QueryLike:   "ao thnu",
		Limit:       10,
	})
	if err != nil {
		t.Fatalf("SuggestCategoriesByShop(ao thnu): %v", err)
	}
	var shopCatIDs []string
	for _, r := range shopCatRows {
		shopCatIDs = append(shopCatIDs, r.CategoryID)
	}
	if !slices.Equal(shopCatIDs, []string{catTShirt}) {
		t.Fatalf("SuggestCategoriesByShop(ao thnu) = %v, want [%s]", shopCatIDs, catTShirt)
	}

	// 4. SuggestActiveShops: typo "bat trnag" returns exact LIKE match first, then fuzzy active shop,
	//    and NEVER returns SUSPENDED shop.
	shopRows, err := q.SuggestActiveShops(ctx, db.SuggestActiveShopsParams{
		QueryFolded: "bat trnag",
		QueryLike:   "bat trnag",
		Limit:       10,
	})
	if err != nil {
		t.Fatalf("SuggestActiveShops(bat trnag): %v", err)
	}
	var shopIDs []string
	for _, r := range shopRows {
		if strings.HasSuffix(r.ShopID, suffix) {
			shopIDs = append(shopIDs, r.ShopID)
		}
	}
	if !slices.Equal(shopIDs, []string{shopExactTypo, shopActive}) {
		t.Fatalf("SuggestActiveShops(bat trnag) = %v, want [%s, %s] (exact LIKE first, suspended excluded)",
			shopIDs, shopExactTypo, shopActive)
	}
}
