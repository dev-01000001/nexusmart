package server

import (
	"context"
	"strings"
	"testing"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/product/internal/events"
	"github.com/nexusmart/core/services/product/internal/store"
)

const w2OwnMedia = "/media/shops/shop-w2/" + "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef.jpg"

func w2Code(t *testing.T, err error, want codes.Code, prefix string) {
	t.Helper()
	if status.Code(err) != want {
		t.Fatalf("want %v, got %v", want, err)
	}
	if prefix != "" && !strings.HasPrefix(status.Convert(err).Message(), prefix) {
		t.Fatalf("want message prefix %q, got %q", prefix, status.Convert(err).Message())
	}
}

func TestW2Collections_ValidateRules(t *testing.T) {
	bad := map[string]*productv1.CollectionSmartRules{
		"nil":       nil,
		"empty":     {},
		"min>max":   {MinPriceVnd: 300, MaxPriceVnd: 200},
		"negative":  {MinPriceVnd: -1},
		"blank cat": {CategoryIds: []string{" "}},
		"21 cats":   {CategoryIds: make([]string, 21)},
	}
	for name, r := range bad {
		if _, err := validateCollectionRules(r); status.Code(err) != codes.InvalidArgument {
			t.Fatalf("%s: want InvalidArgument, got %v", name, err)
		}
	}

	got, err := validateCollectionRules(&productv1.CollectionSmartRules{
		Match:       productv1.CollectionRuleMatch_COLLECTION_RULE_MATCH_ANY,
		CategoryIds: []string{"c1", " c1 ", "c2"},
		MinPriceVnd: 100,
		MaxPriceVnd: 100,
	})
	if err != nil || got.Match != store.CollectionRuleMatchAny || len(got.CategoryIDs) != 2 || got.MinPriceVND != 100 {
		t.Fatalf("valid rules: got %+v err=%v", got, err)
	}
	for name, r := range map[string]*productv1.CollectionSmartRules{
		"in stock only": {InStockOnly: true},
		"min only":      {MinPriceVnd: 1},
		"max only":      {MaxPriceVnd: 1},
	} {
		got, err := validateCollectionRules(r)
		if err != nil || got.Match != store.CollectionRuleMatchAll || got.CategoryIDs == nil {
			t.Fatalf("%s: got %+v err=%v", name, got, err)
		}
	}
}

func TestW2Collections_Slug(t *testing.T) {
	got, err := normalizeCollectionSlug("  Bộ Sưu Tập Hè 2026 ")
	if err != nil || got != "bo-suu-tap-he-2026" {
		t.Fatalf("normalize: got %q err=%v", got, err)
	}
	if got, err := normalizeCollectionSlug(""); got != "" || err != nil {
		t.Fatalf("empty slug: got %q err=%v", got, err)
	}
	for _, raw := range []string{"!!!", strings.Repeat("a", 81), "a\x00b"} {
		if _, err := normalizeCollectionSlug(raw); status.Code(err) != codes.InvalidArgument {
			t.Fatalf("slug %q: want InvalidArgument, got %v", raw, err)
		}
	}

	if got := autoCollectionSlug("Đồ gốm  tuyển chọn", "abcdef12-0000"); got != "do-gom-tuyen-chon" {
		t.Fatalf("auto slug: got %q", got)
	}
	if got := autoCollectionSlug("★★★", "ABCDEF12-0000"); got != "collection-abcdef12" {
		t.Fatalf("auto slug fallback: got %q", got)
	}
	long := autoCollectionSlug(strings.Repeat("gốm sứ ", 40), "abcdef12")
	if len(long) > maxCollectionSlugLen || !collectionSlugPatternOK(long) {
		t.Fatalf("auto slug too long/invalid: %q (%d)", long, len(long))
	}
	suffixed := collectionSlugWithSuffix(long, "abcdef12")
	if len(suffixed) > maxCollectionSlugLen || !strings.HasSuffix(suffixed, "-abcdef12") || !collectionSlugPatternOK(suffixed) {
		t.Fatalf("suffixed slug: %q (%d)", suffixed, len(suffixed))
	}
}

func collectionSlugPatternOK(s string) bool {
	if s == "" || strings.HasPrefix(s, "-") || strings.HasSuffix(s, "-") || strings.Contains(s, "--") {
		return false
	}
	for _, r := range s {
		if (r < 'a' || r > 'z') && (r < '0' || r > '9') && r != '-' {
			return false
		}
	}
	return true
}

func TestW2Collections_CoverURL(t *testing.T) {
	ok := []string{"", w2OwnMedia, "/banners/he-2026.webp", "/products/a.png", "/models/m1.jpeg"}
	for _, u := range ok {
		if _, err := validateCollectionCoverURL("shop-w2", u); err != nil {
			t.Fatalf("cover %q: unexpected %v", u, err)
		}
	}
	bad := []string{
		strings.Replace(w2OwnMedia, "shop-w2", "shop-other", 1),
		"https://evil.example/x.jpg",
		"/banners/a/b.jpg",
		"/banners/../x.jpg",
		"/banners/x.svg",
		"/banners/",
		"/banners/%2e%2e%2fmedia.jpg",
		"/banners/a%2fb.jpg",
		"/banners/a%5cb.jpg",
		"/banners/he 2026.webp",
		"/banners/he@2026.webp",
		"/banners/-bad.jpg",
		"/banners/a..b.jpg",
		"/products/%2e%2e%2fx.jpg",
		"/models/x%5cy.png",
		"/media/shops/shop-w2/not-a-hash.jpg",
		"/banners/" + strings.Repeat("a", 500) + ".jpg",
	}
	for _, u := range bad {
		if _, err := validateCollectionCoverURL("shop-w2", u); status.Code(err) != codes.InvalidArgument {
			t.Fatalf("cover %q: want InvalidArgument, got %v", u, err)
		}
	}
}

func TestW2Collections_ProductIDs(t *testing.T) {
	got, err := normalizeCollectionProductIDs([]string{" p2 ", "p1"})
	if err != nil || len(got) != 2 || got[0] != "p2" || got[1] != "p1" {
		t.Fatalf("order: got %v err=%v", got, err)
	}
	tooMany := make([]string, maxCollectionManualProducts+1)
	for i := range tooMany {
		tooMany[i] = "p" + string(rune('a'+i%26)) + strings.Repeat("x", i/26)
	}
	for name, ids := range map[string][]string{
		"201":   tooMany,
		"dup":   {"p1", "p1"},
		"empty": {"p1", " "},
	} {
		if _, err := normalizeCollectionProductIDs(ids); status.Code(err) != codes.InvalidArgument {
			t.Fatalf("%s: want InvalidArgument, got %v", name, err)
		}
	}
	if got, err := normalizeCollectionProductIDs(tooMany[:maxCollectionManualProducts]); err != nil || len(got) != maxCollectionManualProducts {
		t.Fatalf("200 ids: len=%d err=%v", len(got), err)
	}
}

func TestW2Collections_SortBy(t *testing.T) {
	manual := store.Collection{Kind: store.CollectionKindManual, SortOrder: store.CollectionSortManual}
	smart := store.Collection{Kind: store.CollectionKindSmart, SortOrder: store.CollectionSortManual}
	cases := []struct {
		c        store.Collection
		override string
		want     string
	}{
		{manual, "", "manual"},
		{manual, "PRICE_DESC", "price_desc"},
		{manual, "bogus", "manual"},
		{smart, "", "newest"},
		{smart, "manual", "newest"},
		{store.Collection{Kind: store.CollectionKindSmart, SortOrder: store.CollectionSortRatingDesc}, "", "rating_desc"},
	}
	for _, tc := range cases {
		if got := collectionSortBy(tc.c, tc.override); got != tc.want {
			t.Fatalf("collectionSortBy(%s/%s, %q) = %q, want %q", tc.c.Kind, tc.c.SortOrder, tc.override, got, tc.want)
		}
	}
}

func TestW2Collections_WritePermissions(t *testing.T) {
	srv := New(store.NewMemoryStore(), nil)
	callers := map[string]struct {
		ctx  context.Context
		want codes.Code
	}{
		"anonymous":       {context.Background(), codes.Unauthenticated},
		"buyer":           {ctxWithRole("b1", auth.RoleBuyer, ""), codes.PermissionDenied},
		"admin":           {ctxWithRole("a1", auth.RoleAdmin, ""), codes.PermissionDenied},
		"seller no shop":  {ctxWithRole("s0", auth.RoleSeller, ""), codes.PermissionDenied},
		"service account": {auth.WithClaims(context.Background(), &auth.Claims{Role: auth.ServiceRole, Service: "search-service"}), codes.PermissionDenied},
	}
	for name, c := range callers {
		_, err := srv.CreateCollection(c.ctx, &productv1.CreateCollectionRequest{Title: "X", Type: productv1.CollectionType_COLLECTION_TYPE_MANUAL})
		w2Code(t, err, c.want, "")
		_, err = srv.UpdateCollection(c.ctx, &productv1.UpdateCollectionRequest{Id: "c1"})
		w2Code(t, err, c.want, "")
		_, err = srv.DeleteCollection(c.ctx, &productv1.DeleteCollectionRequest{Id: "c1"})
		w2Code(t, err, c.want, "")
		_, err = srv.SetCollectionProducts(c.ctx, &productv1.SetCollectionProductsRequest{CollectionId: "c1"})
		w2Code(t, err, c.want, "")
		_ = name
	}
}

func TestW2Collections_CreateValidation(t *testing.T) {
	srv := New(store.NewMemoryStore(), nil)
	seller := ctxWithRole("s-w2", auth.RoleSeller, "shop-w2")
	manual := productv1.CollectionType_COLLECTION_TYPE_MANUAL
	smart := productv1.CollectionType_COLLECTION_TYPE_SMART
	tooMany := make([]string, maxCollectionManualProducts+1)
	for i := range tooMany {
		tooMany[i] = strings.Repeat("p", 1+i%40) + string(rune('a'+i/40))
	}
	bad := map[string]*productv1.CreateCollectionRequest{
		"no title":         {Type: manual},
		"title 121":        {Title: strings.Repeat("á", 121), Type: manual},
		"no type":          {Title: "X"},
		"smart no rules":   {Title: "X", Type: smart},
		"smart empty":      {Title: "X", Type: smart, SmartRules: &productv1.CollectionSmartRules{}},
		"smart min>max":    {Title: "X", Type: smart, SmartRules: &productv1.CollectionSmartRules{MinPriceVnd: 5, MaxPriceVnd: 4}},
		"smart manual ids": {Title: "X", Type: smart, SmartRules: &productv1.CollectionSmartRules{InStockOnly: true}, ManualProductIds: []string{"p1"}},
		"manual 201":       {Title: "X", Type: manual, ManualProductIds: tooMany},
		"other shop image": {Title: "X", Type: manual, CoverImageUrl: strings.Replace(w2OwnMedia, "shop-w2", "shop-x", 1)},
		"external image":   {Title: "X", Type: manual, CoverImageUrl: "https://cdn.example/a.jpg"},
		"desc 1001":        {Title: "X", Type: manual, Description: strings.Repeat("d", 1001)},
		"negative pos":     {Title: "X", Type: manual, Position: -1},
		"bad slug":         {Title: "X", Type: manual, Slug: "%%%"},
	}
	for name, req := range bad {
		if _, err := srv.CreateCollection(seller, req); status.Code(err) != codes.InvalidArgument {
			t.Fatalf("%s: want InvalidArgument, got %v", name, err)
		}
	}

	// Valid input succeeds directly against MemoryStore (CollectionQueries merged into store.Queries).
	created, err := srv.CreateCollection(seller, &productv1.CreateCollectionRequest{Title: "Hàng mới", Type: manual, CoverImageUrl: w2OwnMedia, IsVisible: true})
	if err != nil || created.GetCollection().GetSlug() != "hang-moi" || created.GetCollection().GetCoverImageUrl() != w2OwnMedia {
		t.Fatalf("CreateCollection on memory store: got %+v err=%v", created.GetCollection(), err)
	}
	if _, err := srv.GetCollection(context.Background(), &productv1.GetCollectionRequest{Id: "c1"}); status.Code(err) != codes.NotFound {
		t.Fatalf("GetCollection missing id on memory store: want NotFound, got %v", err)
	}
	got, err := srv.GetCollection(context.Background(), &productv1.GetCollectionRequest{ShopId: "shop-w2", Slug: "hang-moi"})
	if err != nil || got.GetCollection().GetId() != created.GetCollection().GetId() {
		t.Fatalf("GetCollection by slug on memory store: got %+v err=%v", got.GetCollection(), err)
	}
	list, err := srv.ListCollections(context.Background(), &productv1.ListCollectionsRequest{ShopId: "shop-w2"})
	if err != nil || list.GetTotal() != 1 || len(list.GetCollections()) != 1 {
		t.Fatalf("ListCollections on memory store: got %+v err=%v", list, err)
	}
}

func TestW2Collections_PublicReadValidation(t *testing.T) {
	srv := New(store.NewMemoryStore(), nil)
	anon := context.Background()
	if _, err := srv.ListCollections(anon, &productv1.ListCollectionsRequest{}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("ListCollections without shop_id: want InvalidArgument, got %v", err)
	}
	for name, req := range map[string]*productv1.GetCollectionRequest{
		"empty":     {},
		"slug only": {Slug: "abc"},
		"shop only": {ShopId: "shop-w2"},
	} {
		if _, err := srv.GetCollection(anon, req); status.Code(err) != codes.InvalidArgument {
			t.Fatalf("GetCollection %s: want InvalidArgument, got %v", name, err)
		}
	}
	if _, err := srv.GetCollection(anon, &productv1.GetCollectionRequest{Id: "c1", Page: 1 << 30, PageSize: 100}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("GetCollection page overflow: want InvalidArgument, got %v", err)
	}
}

func TestW2Collections_SuspendedShopAndBannedContent(t *testing.T) {
	st := store.NewMemoryStore()
	srv := New(st, nil)
	admin := ctxWithRole("a-w2", auth.RoleAdmin, "")
	if _, err := srv.CreateBannedKeyword(admin, &productv1.CreateBannedKeywordRequest{
		Term:   "hàng cấm w2",
		Action: productv1.BannedKeywordAction_BANNED_KEYWORD_ACTION_BLOCK,
	}); err != nil {
		t.Fatalf("CreateBannedKeyword: %v", err)
	}
	if _, err := srv.CreateBannedKeyword(admin, &productv1.CreateBannedKeywordRequest{
		Term:   "xyzcam",
		Action: productv1.BannedKeywordAction_BANNED_KEYWORD_ACTION_BLOCK,
	}); err != nil {
		t.Fatalf("CreateBannedKeyword ascii: %v", err)
	}
	seller := ctxWithRole("s-w2", auth.RoleSeller, "shop-w2")
	manual := productv1.CollectionType_COLLECTION_TYPE_MANUAL
	for name, req := range map[string]*productv1.CreateCollectionRequest{
		"title": {Title: "Bộ hàng cấm w2", Type: manual},
		"desc":  {Title: "Ổn", Description: "có hàng cấm w2 ở đây", Type: manual},
		"slug":  {Title: "Ổn", Slug: "bo-xyzcam-moi", Type: manual},
	} {
		_, err := srv.CreateCollection(seller, req)
		w2Code(t, err, codes.InvalidArgument, "BANNED_CONTENT")
		_ = name
	}
	_, err := srv.UpdateCollection(seller, &productv1.UpdateCollectionRequest{Id: "c1", Title: "hàng cấm w2"})
	w2Code(t, err, codes.InvalidArgument, "BANNED_CONTENT")

	if err := events.NewShopStatusHandler(st, nil).HandleShopStatusChanged(context.Background(), "evt-w2-susp", events.ShopStatusChangedPayload{
		ShopID: "shop-w2", FromStatus: "ACTIVE", ToStatus: "SUSPENDED", Version: 1,
	}); err != nil {
		t.Fatalf("suspend shop: %v", err)
	}
	_, err = srv.CreateCollection(seller, &productv1.CreateCollectionRequest{Title: "Hàng mới", Type: manual})
	w2Code(t, err, codes.FailedPrecondition, "SHOP_SUSPENDED")
	_, err = srv.UpdateCollection(seller, &productv1.UpdateCollectionRequest{Id: "c1"})
	w2Code(t, err, codes.FailedPrecondition, "SHOP_SUSPENDED")
	_, err = srv.DeleteCollection(seller, &productv1.DeleteCollectionRequest{Id: "c1"})
	w2Code(t, err, codes.FailedPrecondition, "SHOP_SUSPENDED")
	_, err = srv.SetCollectionProducts(seller, &productv1.SetCollectionProductsRequest{CollectionId: "c1"})
	w2Code(t, err, codes.FailedPrecondition, "SHOP_SUSPENDED")
}

func TestW2Collections_PublicProductStripsInternalFields(t *testing.T) {
	p := store.Product{ID: "p1", ShopID: "shop-w2", Status: store.ProductStatusApproved, FlaggedKeywords: []string{"x"}}
	skus := []store.SKU{{ID: "s1", ProductID: "p1", ShopID: "shop-w2", PriceVND: 1000, CommissionRateBps: 500}}

	anon := toCollectionProductProto(context.Background(), p, skus)
	if len(anon.GetFlaggedKeywords()) != 0 || anon.GetSkus()[0].GetCommissionRateBps() != 0 {
		t.Fatalf("anonymous product leaks internal fields: %+v", anon)
	}
	other := toCollectionProductProto(ctxWithRole("s2", auth.RoleSeller, "shop-other"), p, skus)
	if len(other.GetFlaggedKeywords()) != 0 || other.GetSkus()[0].GetCommissionRateBps() != 0 {
		t.Fatalf("other seller sees internal fields: %+v", other)
	}
	owner := toCollectionProductProto(ctxWithRole("s1", auth.RoleSeller, "shop-w2"), p, skus)
	if len(owner.GetFlaggedKeywords()) != 1 || owner.GetSkus()[0].GetCommissionRateBps() != 500 {
		t.Fatalf("owner should see internal fields: %+v", owner)
	}
}
