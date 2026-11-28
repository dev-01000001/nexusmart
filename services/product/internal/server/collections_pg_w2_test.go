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

type w2PGEnv struct {
	pool    *pgxpool.Pool
	st      *store.PgStore
	srv     *Server
	prefix  string
	admin   context.Context
	cats    [3]string // Cha → Con → Cháu
	otherID string
}

func newW2CollectionsPG(t *testing.T) *w2PGEnv {
	t.Helper()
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
	if err := migrations.Apply(ctx, pool); err != nil {
		t.Fatalf("migrations.Apply idempotent: %v", err)
	}
	st := store.NewPgStore(pool)
	env := &w2PGEnv{
		pool:   pool,
		st:     st,
		srv:    New(st, nil),
		prefix: "w2col-" + strings.ReplaceAll(uuid.NewString(), "-", "")[:8],
		admin:  ctxWithRole("w2-admin", auth.RoleAdmin, ""),
	}
	parent := ""
	for i, name := range []string{"cha", "con", "chau"} {
		resp, err := env.srv.CreateCategory(env.admin, &productv1.CreateCategoryRequest{
			Name: fmt.Sprintf("W2 %s %s", name, env.prefix), Slug: env.prefix + "-" + name, ParentId: parent, CommissionRateBps: 500,
		})
		if err != nil {
			t.Fatalf("CreateCategory %s: %v", name, err)
		}
		env.cats[i] = resp.GetCategory().GetId()
		parent = env.cats[i]
	}
	other, err := env.srv.CreateCategory(env.admin, &productv1.CreateCategoryRequest{
		Name: "W2 other " + env.prefix, Slug: env.prefix + "-other", CommissionRateBps: 700,
	})
	if err != nil {
		t.Fatalf("CreateCategory other: %v", err)
	}
	env.otherID = other.GetCategory().GetId()
	return env
}

func (e *w2PGEnv) shop(name string) (string, context.Context) {
	id := e.prefix + "-" + name
	return id, ctxWithRole("seller-"+id, auth.RoleSeller, id)
}

// product creates (and optionally approves) a single-SKU product.
func (e *w2PGEnv) product(seller context.Context, t *testing.T, catID, name string, price int64, stock int32, approve bool) *productv1.Product {
	t.Helper()
	resp, err := e.srv.CreateProduct(seller, &productv1.CreateProductRequest{
		CategoryId: catID, Name: name + " " + e.prefix,
		Skus: []*productv1.SKUInput{{SkuCode: e.prefix + "-" + strings.ReplaceAll(name, " ", "-"), Name: "M", PriceVnd: price, Stock: stock}},
	})
	if err != nil {
		t.Fatalf("CreateProduct %s: %v", name, err)
	}
	if approve {
		if _, err := e.srv.AdminReviewProduct(e.admin, &productv1.AdminReviewProductRequest{
			ProductId: resp.GetProduct().GetId(), Decision: productv1.ProductReviewDecision_PRODUCT_REVIEW_DECISION_APPROVE,
		}); err != nil {
			t.Fatalf("approve %s: %v", name, err)
		}
	}
	return resp.GetProduct()
}

func (e *w2PGEnv) publicProductIDs(t *testing.T, shopID, slug, sortBy string) ([]string, int64) {
	t.Helper()
	resp, err := e.srv.GetCollection(context.Background(), &productv1.GetCollectionRequest{
		ShopId: shopID, Slug: slug, IncludeProducts: true, SortBy: sortBy, PageSize: 100,
	})
	if err != nil {
		t.Fatalf("public GetCollection %s: %v", slug, err)
	}
	ids := make([]string, 0, len(resp.GetProducts()))
	for _, p := range resp.GetProducts() {
		ids = append(ids, p.GetId())
	}
	if int64(resp.GetCollection().GetProductCount()) != resp.GetProductsTotal() {
		t.Fatalf("%s: product_count=%d != products_total=%d", slug, resp.GetCollection().GetProductCount(), resp.GetProductsTotal())
	}
	return ids, resp.GetProductsTotal()
}

func w2Equal(a []string, b ...string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func TestPG_W2CollectionsManualOrderVisibilityAndIDOR(t *testing.T) {
	e := newW2CollectionsPG(t)
	shopA, sellerA := e.shop("a")
	shopB, sellerB := e.shop("b")
	anon := context.Background()

	p1 := e.product(sellerA, t, e.cats[2], "P1", 100000, 5, true)
	p2 := e.product(sellerA, t, e.cats[2], "P2", 200000, 5, true)
	pPending := e.product(sellerA, t, e.cats[2], "P pending", 300000, 5, false)
	pB := e.product(sellerB, t, e.cats[2], "PB", 100000, 5, true)

	slug := e.prefix + "-manual"
	created, err := e.srv.CreateCollection(sellerA, &productv1.CreateCollectionRequest{
		Title: "Tuyển chọn", Slug: slug, Type: productv1.CollectionType_COLLECTION_TYPE_MANUAL, IsVisible: true,
		ManualProductIds: []string{p2.GetId(), p1.GetId(), pPending.GetId()},
	})
	if err != nil {
		t.Fatalf("CreateCollection MANUAL: %v", err)
	}
	col := created.GetCollection()
	if !w2Equal(col.GetManualProductIds(), p2.GetId(), p1.GetId(), pPending.GetId()) || col.GetProductCount() != 2 {
		t.Fatalf("created manual: ids=%v count=%d", col.GetManualProductIds(), col.GetProductCount())
	}
	if col.GetSortOrder() != productv1.CollectionSortOrder_COLLECTION_SORT_ORDER_MANUAL || col.GetShopId() != shopA {
		t.Fatalf("created manual: sort=%v shop=%s", col.GetSortOrder(), col.GetShopId())
	}

	// Public: order [P2, P1], pending excluded, no manual ids, internal fields stripped.
	pub, err := e.srv.GetCollection(anon, &productv1.GetCollectionRequest{ShopId: shopA, Slug: slug, IncludeProducts: true})
	if err != nil {
		t.Fatalf("public GetCollection: %v", err)
	}
	if len(pub.GetCollection().GetManualProductIds()) != 0 {
		t.Fatalf("public GetCollection leaks manual_product_ids")
	}
	got := []string{}
	for _, p := range pub.GetProducts() {
		got = append(got, p.GetId())
		for _, sk := range p.GetSkus() {
			if sk.GetCommissionRateBps() != 0 {
				t.Fatalf("public product %s leaks commission_rate_bps", p.GetId())
			}
		}
	}
	if !w2Equal(got, p2.GetId(), p1.GetId()) || pub.GetProductsTotal() != 2 {
		t.Fatalf("public manual order: got %v total=%d, want [P2 P1]", got, pub.GetProductsTotal())
	}
	if ids, _ := e.publicProductIDs(t, shopA, slug, "price_desc"); !w2Equal(ids, p2.GetId(), p1.GetId()) {
		t.Fatalf("sort_by price_desc: %v", ids)
	}
	if ids, _ := e.publicProductIDs(t, shopA, slug, "price_asc"); !w2Equal(ids, p1.GetId(), p2.GetId()) {
		t.Fatalf("sort_by price_asc: %v", ids)
	}

	// Reorder via SetCollectionProducts.
	set, err := e.srv.SetCollectionProducts(sellerA, &productv1.SetCollectionProductsRequest{
		CollectionId: col.GetId(), ProductIds: []string{p1.GetId(), p2.GetId()},
	})
	if err != nil || !w2Equal(set.GetCollection().GetManualProductIds(), p1.GetId(), p2.GetId()) {
		t.Fatalf("SetCollectionProducts: %+v err=%v", set.GetCollection(), err)
	}
	if ids, _ := e.publicProductIDs(t, shopA, slug, ""); !w2Equal(ids, p1.GetId(), p2.GetId()) {
		t.Fatalf("after reorder: %v, want [P1 P2]", ids)
	}

	// IDOR: foreign product, foreign seller.
	_, err = e.srv.SetCollectionProducts(sellerA, &productv1.SetCollectionProductsRequest{CollectionId: col.GetId(), ProductIds: []string{p1.GetId(), pB.GetId()}})
	w2Code(t, err, codes.InvalidArgument, "")
	_, err = e.srv.CreateCollection(sellerA, &productv1.CreateCollectionRequest{
		Title: "Lạ", Type: productv1.CollectionType_COLLECTION_TYPE_MANUAL, ManualProductIds: []string{pB.GetId()},
	})
	w2Code(t, err, codes.InvalidArgument, "")
	_, err = e.srv.UpdateCollection(sellerB, &productv1.UpdateCollectionRequest{Id: col.GetId(), Title: "Hack"})
	w2Code(t, err, codes.NotFound, "")
	_, err = e.srv.SetCollectionProducts(sellerB, &productv1.SetCollectionProductsRequest{CollectionId: col.GetId(), ProductIds: []string{pB.GetId()}})
	w2Code(t, err, codes.NotFound, "")
	_, err = e.srv.DeleteCollection(sellerB, &productv1.DeleteCollectionRequest{Id: col.GetId()})
	w2Code(t, err, codes.NotFound, "")
	_, err = e.srv.SetCollectionProducts(sellerA, &productv1.SetCollectionProductsRequest{CollectionId: col.GetId(), ProductIds: []string{uuid.NewString()}})
	w2Code(t, err, codes.InvalidArgument, "")

	// Slug: explicit duplicate → COLLECTION_SLUG_TAKEN; auto slug collision gets a suffix; other shop may reuse slug.
	_, err = e.srv.CreateCollection(sellerA, &productv1.CreateCollectionRequest{Title: "Trùng", Slug: slug, Type: productv1.CollectionType_COLLECTION_TYPE_MANUAL})
	w2Code(t, err, codes.AlreadyExists, "COLLECTION_SLUG_TAKEN")
	a1, err := e.srv.CreateCollection(sellerA, &productv1.CreateCollectionRequest{Title: "Hàng Mới Về", Type: productv1.CollectionType_COLLECTION_TYPE_MANUAL, IsVisible: true})
	if err != nil || a1.GetCollection().GetSlug() != "hang-moi-ve" {
		t.Fatalf("auto slug: %+v err=%v", a1.GetCollection(), err)
	}
	a2, err := e.srv.CreateCollection(sellerA, &productv1.CreateCollectionRequest{Title: "Hàng mới về", Type: productv1.CollectionType_COLLECTION_TYPE_MANUAL, IsVisible: true})
	if err != nil || !strings.HasPrefix(a2.GetCollection().GetSlug(), "hang-moi-ve-") {
		t.Fatalf("auto slug collision: %+v err=%v", a2.GetCollection(), err)
	}
	_, err = e.srv.UpdateCollection(sellerA, &productv1.UpdateCollectionRequest{Id: a2.GetCollection().GetId(), Slug: "hang-moi-ve"})
	w2Code(t, err, codes.AlreadyExists, "COLLECTION_SLUG_TAKEN")
	if _, err := e.srv.CreateCollection(sellerB, &productv1.CreateCollectionRequest{Title: "B", Slug: slug, Type: productv1.CollectionType_COLLECTION_TYPE_MANUAL}); err != nil {
		t.Fatalf("shop B reuse slug: %v", err)
	}

	// type is immutable / smart rules rejected on MANUAL.
	_, err = e.srv.UpdateCollection(sellerA, &productv1.UpdateCollectionRequest{
		Id: col.GetId(), HasSmartRules: true, SmartRules: &productv1.CollectionSmartRules{InStockOnly: true},
	})
	w2Code(t, err, codes.InvalidArgument, "")

	// Hide: public 404 + excluded from list, owner still sees it; include_hidden ignored for anonymous / other seller.
	upd, err := e.srv.UpdateCollection(sellerA, &productv1.UpdateCollectionRequest{
		Id: col.GetId(), HasIsVisible: true, IsVisible: false, Description: "Mô tả mới", HasPosition: true, Position: 3,
	})
	if err != nil || upd.GetCollection().GetIsVisible() || upd.GetCollection().GetTitle() != "Tuyển chọn" ||
		upd.GetCollection().GetDescription() != "Mô tả mới" || upd.GetCollection().GetPosition() != 3 || upd.GetCollection().GetSlug() != slug {
		t.Fatalf("UpdateCollection hide: %+v err=%v", upd.GetCollection(), err)
	}
	_, err = e.srv.GetCollection(anon, &productv1.GetCollectionRequest{ShopId: shopA, Slug: slug})
	w2Code(t, err, codes.NotFound, "")
	_, err = e.srv.GetCollection(sellerB, &productv1.GetCollectionRequest{Id: col.GetId()})
	w2Code(t, err, codes.NotFound, "")
	own, err := e.srv.GetCollection(sellerA, &productv1.GetCollectionRequest{Id: col.GetId(), IncludeProducts: true})
	if err != nil || len(own.GetCollection().GetManualProductIds()) != 2 || own.GetProductsTotal() != 2 {
		t.Fatalf("owner GetCollection hidden: %+v err=%v", own, err)
	}
	for label, ctx := range map[string]context.Context{"anonymous": anon, "seller B": sellerB} {
		list, err := e.srv.ListCollections(ctx, &productv1.ListCollectionsRequest{ShopId: shopA, IncludeHidden: true})
		if err != nil {
			t.Fatalf("%s ListCollections: %v", label, err)
		}
		for _, c := range list.GetCollections() {
			if c.GetId() == col.GetId() || len(c.GetManualProductIds()) != 0 {
				t.Fatalf("%s ListCollections leaks hidden collection or manual ids", label)
			}
		}
		if list.GetTotal() != 2 {
			t.Fatalf("%s ListCollections total=%d, want 2 visible", label, list.GetTotal())
		}
	}
	ownList, err := e.srv.ListCollections(sellerA, &productv1.ListCollectionsRequest{IncludeHidden: true})
	if err != nil || ownList.GetTotal() != 3 {
		t.Fatalf("owner ListCollections include_hidden: total=%d err=%v", ownList.GetTotal(), err)
	}
	kw, err := e.srv.ListCollections(sellerA, &productv1.ListCollectionsRequest{IncludeHidden: true, Keyword: "tuyển"})
	if err != nil || kw.GetTotal() != 1 || kw.GetCollections()[0].GetProductCount() != 2 {
		t.Fatalf("owner ListCollections keyword: %+v err=%v", kw, err)
	}

	// Delete.
	if _, err := e.srv.DeleteCollection(sellerA, &productv1.DeleteCollectionRequest{Id: col.GetId()}); err != nil {
		t.Fatalf("DeleteCollection: %v", err)
	}
	_, err = e.srv.GetCollection(sellerA, &productv1.GetCollectionRequest{Id: col.GetId()})
	w2Code(t, err, codes.NotFound, "")
	var left int
	if err := e.pool.QueryRow(context.Background(), `SELECT COUNT(*) FROM shop_collection_products WHERE collection_id = $1`, col.GetId()).Scan(&left); err != nil || left != 0 {
		t.Fatalf("cascade delete: left=%d err=%v", left, err)
	}
	_ = shopB
}

func TestPG_W2CollectionsSmartRulesLive(t *testing.T) {
	e := newW2CollectionsPG(t)
	shopA, sellerA := e.shop("smart")
	_, sellerB := e.shop("smart-b")

	pGrand := e.product(sellerA, t, e.cats[2], "Grand", 150000, 5, true) // Cháu
	pChild := e.product(sellerA, t, e.cats[1], "Child", 500000, 3, true) // Con
	pOther := e.product(sellerA, t, e.otherID, "Other", 120000, 2, true)
	e.product(sellerA, t, e.cats[2], "Pending", 150000, 5, false)
	e.product(sellerB, t, e.cats[2], "Foreign", 150000, 5, true)

	create := func(slug string, rules *productv1.CollectionSmartRules, sort productv1.CollectionSortOrder) *productv1.Collection {
		t.Helper()
		resp, err := e.srv.CreateCollection(sellerA, &productv1.CreateCollectionRequest{
			Title: "Smart " + slug, Slug: e.prefix + "-" + slug, Type: productv1.CollectionType_COLLECTION_TYPE_SMART,
			SmartRules: rules, SortOrder: sort, IsVisible: true,
		})
		if err != nil {
			t.Fatalf("CreateCollection SMART %s: %v", slug, err)
		}
		return resp.GetCollection()
	}

	// Cha → Con → Cháu expansion.
	tree := create("tree", &productv1.CollectionSmartRules{CategoryIds: []string{e.cats[0]}}, productv1.CollectionSortOrder_COLLECTION_SORT_ORDER_PRICE_ASC)
	if tree.GetSmartRules().GetMatch() != productv1.CollectionRuleMatch_COLLECTION_RULE_MATCH_ALL || tree.GetProductCount() != 2 {
		t.Fatalf("tree collection: %+v", tree)
	}
	if ids, _ := e.publicProductIDs(t, shopA, tree.GetSlug(), ""); !w2Equal(ids, pGrand.GetId(), pChild.GetId()) {
		t.Fatalf("tree PRICE_ASC: %v", ids)
	}
	if ids, _ := e.publicProductIDs(t, shopA, tree.GetSlug(), "price_desc"); !w2Equal(ids, pChild.GetId(), pGrand.GetId()) {
		t.Fatalf("tree sort_by price_desc: %v", ids)
	}
	if _, err := e.srv.SetCollectionProducts(sellerA, &productv1.SetCollectionProductsRequest{CollectionId: tree.GetId(), ProductIds: []string{pGrand.GetId()}}); status.Code(err) != codes.FailedPrecondition {
		t.Fatalf("SetCollectionProducts on SMART: want FailedPrecondition, got %v", err)
	}

	// ALL: category (Cha) + price 100k..200k → Grand only; price change updates live.
	allRule := create("all", &productv1.CollectionSmartRules{CategoryIds: []string{e.cats[0]}, MinPriceVnd: 100000, MaxPriceVnd: 200000}, 0)
	if allRule.GetSortOrder() != productv1.CollectionSortOrder_COLLECTION_SORT_ORDER_NEWEST {
		t.Fatalf("SMART default sort: %v", allRule.GetSortOrder())
	}
	if ids, _ := e.publicProductIDs(t, shopA, allRule.GetSlug(), ""); !w2Equal(ids, pGrand.GetId()) {
		t.Fatalf("ALL cat+price: %v", ids)
	}
	if _, err := e.pool.Exec(context.Background(), `UPDATE skus SET price_vnd = 250000 WHERE product_id = $1`, pGrand.GetId()); err != nil {
		t.Fatalf("raise price: %v", err)
	}
	if ids, total := e.publicProductIDs(t, shopA, allRule.GetSlug(), ""); len(ids) != 0 || total != 0 {
		t.Fatalf("ALL after price raise: %v total=%d", ids, total)
	}
	if _, err := e.pool.Exec(context.Background(), `UPDATE skus SET price_vnd = 150000 WHERE product_id = $1`, pGrand.GetId()); err != nil {
		t.Fatalf("restore price: %v", err)
	}

	// ANY: Cháu OR price <= 130k → Grand + Other.
	anyRule := create("any", &productv1.CollectionSmartRules{
		Match: productv1.CollectionRuleMatch_COLLECTION_RULE_MATCH_ANY, CategoryIds: []string{e.cats[2]}, MaxPriceVnd: 130000,
	}, productv1.CollectionSortOrder_COLLECTION_SORT_ORDER_PRICE_ASC)
	if ids, _ := e.publicProductIDs(t, shopA, anyRule.GetSlug(), ""); !w2Equal(ids, pOther.GetId(), pGrand.GetId()) {
		t.Fatalf("ANY cat|price: %v", ids)
	}

	// in_stock_only + Cha: Grand + Child; Child sold out → drops out automatically.
	stock := create("stock", &productv1.CollectionSmartRules{CategoryIds: []string{e.cats[0]}, InStockOnly: true}, productv1.CollectionSortOrder_COLLECTION_SORT_ORDER_PRICE_ASC)
	if ids, _ := e.publicProductIDs(t, shopA, stock.GetSlug(), ""); !w2Equal(ids, pGrand.GetId(), pChild.GetId()) {
		t.Fatalf("in stock before: %v", ids)
	}
	sku := pChild.GetSkus()[0]
	var skuVersion int64
	if err := e.pool.QueryRow(context.Background(), `SELECT version FROM skus WHERE id = $1`, sku.GetId()).Scan(&skuVersion); err != nil {
		t.Fatalf("read sku version: %v", err)
	}
	if _, err := e.srv.UpdateStock(sellerA, &productv1.UpdateStockRequest{SkuId: sku.GetId(), NewStock: 0, ExpectedVersion: skuVersion}); err != nil {
		t.Fatalf("UpdateStock to 0: %v", err)
	}
	if ids, _ := e.publicProductIDs(t, shopA, stock.GetSlug(), ""); !w2Equal(ids, pGrand.GetId()) {
		t.Fatalf("in stock after sell-out: %v", ids)
	}
	// Sold-out product is still public (OUT_OF_STOCK) for the category-only rule.
	if ids, _ := e.publicProductIDs(t, shopA, tree.GetSlug(), ""); !w2Equal(ids, pGrand.GetId(), pChild.GetId()) {
		t.Fatalf("tree after sell-out: %v", ids)
	}

	// Update rules: tighten to Cháu only.
	upd, err := e.srv.UpdateCollection(sellerA, &productv1.UpdateCollectionRequest{
		Id: tree.GetId(), HasSmartRules: true, SmartRules: &productv1.CollectionSmartRules{CategoryIds: []string{e.cats[2]}},
	})
	if err != nil || upd.GetCollection().GetProductCount() != 1 || upd.GetCollection().GetType() != productv1.CollectionType_COLLECTION_TYPE_SMART {
		t.Fatalf("UpdateCollection rules: %+v err=%v", upd.GetCollection(), err)
	}
	_, err = e.srv.UpdateCollection(sellerA, &productv1.UpdateCollectionRequest{
		Id: tree.GetId(), HasSmartRules: true, SmartRules: &productv1.CollectionSmartRules{},
	})
	w2Code(t, err, codes.InvalidArgument, "")

	list, err := e.srv.ListCollections(context.Background(), &productv1.ListCollectionsRequest{ShopId: shopA})
	if err != nil || list.GetTotal() != 4 {
		t.Fatalf("public ListCollections: total=%d err=%v", list.GetTotal(), err)
	}
	counts := map[string]int32{}
	for _, c := range list.GetCollections() {
		counts[c.GetId()] = c.GetProductCount()
	}
	if counts[tree.GetId()] != 1 || counts[allRule.GetId()] != 1 || counts[anyRule.GetId()] != 2 || counts[stock.GetId()] != 1 {
		t.Fatalf("ListCollections product_count: %v", counts)
	}
}

func TestPG_W2CollectionsSuspendedShopAndCaps(t *testing.T) {
	e := newW2CollectionsPG(t)
	shopS, sellerS := e.shop("susp")
	anon := context.Background()

	p := e.product(sellerS, t, e.cats[2], "Susp", 100000, 5, true)
	col, err := e.srv.CreateCollection(sellerS, &productv1.CreateCollectionRequest{
		Title: "Sắp khóa", Slug: e.prefix + "-susp", Type: productv1.CollectionType_COLLECTION_TYPE_MANUAL, IsVisible: true,
		ManualProductIds: []string{p.GetId()},
	})
	if err != nil {
		t.Fatalf("CreateCollection: %v", err)
	}
	if ids, _ := e.publicProductIDs(t, shopS, e.prefix+"-susp", ""); !w2Equal(ids, p.GetId()) {
		t.Fatalf("before suspension: %v", ids)
	}

	if err := events.NewShopStatusHandler(e.st, nil).HandleShopStatusChanged(context.Background(), "evt-"+e.prefix+"-susp", events.ShopStatusChangedPayload{
		ShopID: shopS, FromStatus: "ACTIVE", ToStatus: "SUSPENDED", Version: 1,
	}); err != nil {
		t.Fatalf("suspend shop: %v", err)
	}
	// Public: products of a suspended shop are hidden (products.shop_suspended); metadata stays readable.
	if ids, total := e.publicProductIDs(t, shopS, e.prefix+"-susp", ""); len(ids) != 0 || total != 0 {
		t.Fatalf("suspended shop public products: %v total=%d", ids, total)
	}
	list, err := e.srv.ListCollections(anon, &productv1.ListCollectionsRequest{ShopId: shopS})
	if err != nil || list.GetTotal() != 1 || list.GetCollections()[0].GetProductCount() != 0 {
		t.Fatalf("suspended shop public ListCollections: %+v err=%v", list, err)
	}
	_, err = e.srv.CreateCollection(sellerS, &productv1.CreateCollectionRequest{Title: "Mới", Type: productv1.CollectionType_COLLECTION_TYPE_MANUAL})
	w2Code(t, err, codes.FailedPrecondition, "SHOP_SUSPENDED")
	_, err = e.srv.UpdateCollection(sellerS, &productv1.UpdateCollectionRequest{Id: col.GetCollection().GetId(), Title: "Đổi"})
	w2Code(t, err, codes.FailedPrecondition, "SHOP_SUSPENDED")
	_, err = e.srv.SetCollectionProducts(sellerS, &productv1.SetCollectionProductsRequest{CollectionId: col.GetCollection().GetId()})
	w2Code(t, err, codes.FailedPrecondition, "SHOP_SUSPENDED")
	_, err = e.srv.DeleteCollection(sellerS, &productv1.DeleteCollectionRequest{Id: col.GetCollection().GetId()})
	w2Code(t, err, codes.FailedPrecondition, "SHOP_SUSPENDED")

	// Caps: 201 products → InvalidArgument; 100 collections/shop → COLLECTION_LIMIT_EXCEEDED.
	_, sellerC := e.shop("cap")
	tooMany := make([]string, maxCollectionManualProducts+1)
	for i := range tooMany {
		tooMany[i] = uuid.NewString()
	}
	_, err = e.srv.CreateCollection(sellerC, &productv1.CreateCollectionRequest{Title: "Quá nhiều", Type: productv1.CollectionType_COLLECTION_TYPE_MANUAL, ManualProductIds: tooMany})
	w2Code(t, err, codes.InvalidArgument, "")
	for i := 0; i < maxCollectionsPerShop; i++ {
		if _, err := e.srv.CreateCollection(sellerC, &productv1.CreateCollectionRequest{
			Title: fmt.Sprintf("Bộ %d", i), Type: productv1.CollectionType_COLLECTION_TYPE_MANUAL,
		}); err != nil {
			t.Fatalf("CreateCollection #%d: %v", i, err)
		}
	}
	_, err = e.srv.CreateCollection(sellerC, &productv1.CreateCollectionRequest{Title: "Bộ 101", Type: productv1.CollectionType_COLLECTION_TYPE_MANUAL})
	w2Code(t, err, codes.FailedPrecondition, "COLLECTION_LIMIT_EXCEEDED")
}
