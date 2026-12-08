package service

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"sync"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	searchv1 "github.com/nexusmart/core/gen/go/nexusmart/search/v1"
	"github.com/nexusmart/core/services/search/internal/db"
	"github.com/nexusmart/core/services/search/internal/store"
)

type capturedSuggestCall struct {
	queryName string
	qFolded   string
	qLike     string
}

// f16EvalDBTX executes Suggest* queries using PostgreSQL's LIKE ... ESCAPE '\' semantics
// for the LIKE parameter and char_length + pg_trgm semantics for the trigram parameter,
// mirroring the exact arguments passed by sqlc-generated db.Queries.
type f16EvalDBTX struct {
	mu         sync.Mutex
	categories []db.SearchCategory
	shopCats   map[string][]db.SearchCategory
	shops      []db.SearchShop
	calls      []capturedSuggestCall
}

func (d *f16EvalDBTX) Exec(_ context.Context, _ string, _ ...interface{}) (pgconn.CommandTag, error) {
	return pgconn.NewCommandTag("OK"), nil
}

func (d *f16EvalDBTX) QueryRow(_ context.Context, _ string, _ ...interface{}) pgx.Row {
	return &emptyTestRow{}
}

func (d *f16EvalDBTX) Query(_ context.Context, sql string, args ...interface{}) (pgx.Rows, error) {
	switch {
	case strings.Contains(sql, "ListSuspendedShopIDs"):
		var ids []string
		for _, sh := range d.shops {
			if sh.Status == "SUSPENDED" {
				ids = append(ids, sh.ShopID)
			}
		}
		sort.Strings(ids)
		return &stringSliceRows{items: ids}, nil

	case strings.Contains(sql, "SuggestCategoriesByShop"):
		var shopID, qFolded, qLike string
		var limit int32
		if strings.Contains(sql, "pe.shop_id = $4") {
			qFolded, _ = args[0].(string)
			qLike, _ = args[1].(string)
			limit, _ = args[2].(int32)
			shopID, _ = args[3].(string)
		} else {
			shopID, _ = args[0].(string)
			qFolded, qLike, limit = unpackSuggestArgs(args[1:])
		}
		d.recordCall("SuggestCategoriesByShop", qFolded, qLike)
		rows := evalCategorySuggestF16(d.shopCats[shopID], qFolded, qLike, int(limit))
		return &entityRows{items: rows}, nil

	case strings.Contains(sql, "SuggestCategories"):
		qFolded, qLike, limit := unpackSuggestArgs(args)
		d.recordCall("SuggestCategories", qFolded, qLike)
		rows := evalCategorySuggestF16(d.categories, qFolded, qLike, int(limit))
		return &entityRows{items: rows}, nil

	case strings.Contains(sql, "SuggestActiveShops"):
		qFolded, qLike, limit := unpackSuggestArgs(args)
		d.recordCall("SuggestActiveShops", qFolded, qLike)
		rows := evalShopSuggestF16(d.shops, qFolded, qLike, int(limit))
		return &entityRows{items: rows}, nil

	default:
		return nil, fmt.Errorf("unexpected query in f16EvalDBTX: %s", sql)
	}
}

func (d *f16EvalDBTX) recordCall(name, qFolded, qLike string) {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.calls = append(d.calls, capturedSuggestCall{
		queryName: name,
		qFolded:   qFolded,
		qLike:     qLike,
	})
}

func (d *f16EvalDBTX) takeCalls() []capturedSuggestCall {
	d.mu.Lock()
	defer d.mu.Unlock()
	out := append([]capturedSuggestCall(nil), d.calls...)
	d.calls = nil
	return out
}

// unpackSuggestArgs handles both the legacy 2-arg shape (single shared qLike, limit)
// and the F-16 fixed 3-arg shape (qFolded, qLike, limit).
func unpackSuggestArgs(args []interface{}) (qFolded, qLike string, limit int32) {
	if len(args) == 2 {
		q, _ := args[0].(string)
		lim, _ := args[1].(int32)
		return q, q, lim
	}
	qf, _ := args[0].(string)
	ql, _ := args[1].(string)
	lim, _ := args[2].(int32)
	return qf, ql, lim
}

func evalCategorySuggestF16(cats []db.SearchCategory, qFolded, qLike string, limit int) []entityTuple {
	var matched []scoredEntity
	for _, c := range cats {
		ok, bucket, sim := matchSuggestCandidateF16(c.NameFolded, c.Slug, qFolded, qLike)
		if !ok {
			continue
		}
		matched = append(matched, scoredEntity{
			entity:    entityTuple{id: c.CategoryID, name: c.Name, slug: c.Slug},
			bucket:    bucket,
			sim:       sim,
			sortOrder: c.SortOrder,
		})
	}
	sort.Slice(matched, func(i, j int) bool {
		if matched[i].bucket != matched[j].bucket {
			return matched[i].bucket < matched[j].bucket
		}
		if matched[i].bucket == 2 && matched[i].sim != matched[j].sim {
			return matched[i].sim > matched[j].sim
		}
		if matched[i].sortOrder != matched[j].sortOrder {
			return matched[i].sortOrder < matched[j].sortOrder
		}
		return matched[i].entity.name < matched[j].entity.name
	})
	if limit > 0 && len(matched) > limit {
		matched = matched[:limit]
	}
	out := make([]entityTuple, len(matched))
	for i, m := range matched {
		out[i] = m.entity
	}
	return out
}

func evalShopSuggestF16(shops []db.SearchShop, qFolded, qLike string, limit int) []entityTuple {
	var matched []scoredEntity
	for _, sh := range shops {
		if sh.Status != "ACTIVE" || sh.Name == "" {
			continue
		}
		ok, bucket, sim := matchSuggestCandidateF16(sh.NameFolded, sh.Slug, qFolded, qLike)
		if !ok {
			continue
		}
		matched = append(matched, scoredEntity{
			entity: entityTuple{id: sh.ShopID, name: sh.Name, slug: sh.Slug},
			bucket: bucket,
			sim:    sim,
		})
	}
	sort.Slice(matched, func(i, j int) bool {
		if matched[i].bucket != matched[j].bucket {
			return matched[i].bucket < matched[j].bucket
		}
		if matched[i].bucket == 2 && matched[i].sim != matched[j].sim {
			return matched[i].sim > matched[j].sim
		}
		return matched[i].entity.name < matched[j].entity.name
	})
	if limit > 0 && len(matched) > limit {
		matched = matched[:limit]
	}
	out := make([]entityTuple, len(matched))
	for i, m := range matched {
		out[i] = m.entity
	}
	return out
}

func matchSuggestCandidateF16(nameFolded, slug, qFolded, qLike string) (bool, int, float64) {
	if qFolded == "" {
		return true, 0, 0
	}
	if pgLikeMatch(nameFolded, qLike+"%") {
		return true, 0, 0
	}
	if pgLikeMatch(nameFolded, "%"+qLike+"%") || pgLikeMatch(slug, "%"+qLike+"%") {
		return true, 1, 0
	}
	if len([]rune(qFolded)) < 3 {
		return false, 0, 0
	}
	sim := pgTrgmSimilarity(nameFolded, qFolded)
	wsim := pgTrgmWordSimilarity(qFolded, nameFolded)
	if sim >= 0.3 || wsim >= 0.4 {
		best := sim
		if wsim > best {
			best = wsim
		}
		return true, 2, best
	}
	return false, 0, 0
}

// pgLikeMatch evaluates PostgreSQL LIKE pattern with ESCAPE '\'.
func pgLikeMatch(s, pattern string) bool {
	type patToken struct {
		wildcard byte // 0=literal, '%', '_'
		ch       rune
	}
	var toks []patToken
	pr := []rune(pattern)
	for i := 0; i < len(pr); i++ {
		if pr[i] == '\\' && i+1 < len(pr) {
			i++
			toks = append(toks, patToken{ch: pr[i]})
			continue
		}
		switch pr[i] {
		case '%':
			toks = append(toks, patToken{wildcard: '%'})
		case '_':
			toks = append(toks, patToken{wildcard: '_'})
		default:
			toks = append(toks, patToken{ch: pr[i]})
		}
	}
	dp := make([]bool, len(toks)+1)
	dp[0] = true
	for j := 1; j <= len(toks); j++ {
		if toks[j-1].wildcard == '%' {
			dp[j] = dp[j-1]
		}
	}
	for _, r := range s {
		next := make([]bool, len(toks)+1)
		for j := 1; j <= len(toks); j++ {
			switch toks[j-1].wildcard {
			case '%':
				next[j] = next[j-1] || dp[j]
			case '_':
				next[j] = dp[j-1]
			default:
				next[j] = dp[j-1] && toks[j-1].ch == r
			}
		}
		dp = next
	}
	return dp[len(toks)]
}

func TestUnit_Suggest_F16_SeparateFoldedAndLikeParams(t *testing.T) {
	ctx := context.Background()
	fakeDB := &f16EvalDBTX{
		categories: []db.SearchCategory{
			{CategoryID: "cat-vit-a", Name: "Vitamin A", NameFolded: "vitamin a", Slug: "vitamin-a", SortOrder: 1},
			{CategoryID: "cat-ab", Name: "Model AB", NameFolded: "model ab", Slug: "model-ab", SortOrder: 2},
			{CategoryID: "cat-a-under", Name: "Model A_1", NameFolded: "model a_1", Slug: "model-a-1", SortOrder: 3},
			{CategoryID: "cat-tshirt", Name: "Áo thun", NameFolded: "ao thun", Slug: "ao-thun", SortOrder: 4},
		},
		shopCats: map[string][]db.SearchCategory{
			"shop-1": {
				{CategoryID: "cat-vit-a", Name: "Vitamin A", NameFolded: "vitamin a", Slug: "vitamin-a", SortOrder: 1},
				{CategoryID: "cat-ab", Name: "Model AB", NameFolded: "model ab", Slug: "model-ab", SortOrder: 2},
				{CategoryID: "cat-tshirt", Name: "Áo thun", NameFolded: "ao thun", Slug: "ao-thun", SortOrder: 4},
			},
		},
		shops: []db.SearchShop{
			{ShopID: "shop-a", Name: "Shop A", NameFolded: "shop a", Slug: "shop-a", Status: "ACTIVE"},
			{ShopID: "shop-ab", Name: "Shop AB", NameFolded: "shop ab", Slug: "shop-ab", Status: "ACTIVE"},
			{ShopID: "shop-tshirt", Name: "Cửa hàng Áo thun", NameFolded: "cua hang ao thun", Slug: "cua-hang-ao-thun", Status: "ACTIVE"},
		},
	}

	svc := New(store.NewWithDBTX(fakeDB), nil, &unitMeiliEngine{}, nil, nil, Options{})

	// 1. Query "a_" (2 chars) MUST NOT enter the pg_trgm fuzzy branch (char_length('a_') = 2 < 3),
	//    while still escaping '_' for LIKE so "model a_1" matches literally and "model ab" / "vitamin a" do not.
	respGlobalShort, err := svc.Suggest(ctx, &searchv1.SuggestRequest{Query: "a_", Limit: 5})
	if err != nil {
		t.Fatalf("Suggest(a_): %v", err)
	}
	if len(respGlobalShort.Categories) != 1 || respGlobalShort.Categories[0].Id != "cat-a-under" {
		t.Fatalf("F-16: Suggest(a_) categories = %+v, want only literal LIKE match [cat-a-under] (must not fuzzy-match cat-vit-a)", respGlobalShort.Categories)
	}
	if len(respGlobalShort.Shops) != 0 {
		t.Fatalf("F-16: Suggest(a_) shops = %+v, want empty (must not enter fuzzy branch for 2-char query)", respGlobalShort.Shops)
	}
	for _, c := range fakeDB.takeCalls() {
		if c.qFolded != "a_" || c.qLike != `a\_` {
			t.Fatalf("F-16: %s got (qFolded=%q, qLike=%q), want (%q, %q)", c.queryName, c.qFolded, c.qLike, "a_", `a\_`)
		}
	}

	// Scoped shop suggest with "a_" must also skip fuzzy branch.
	respShopShort, err := svc.Suggest(ctx, &searchv1.SuggestRequest{Query: "a_", ShopId: "shop-1", Limit: 5})
	if err != nil {
		t.Fatalf("Suggest(shop-1, a_): %v", err)
	}
	if len(respShopShort.Categories) != 0 {
		t.Fatalf("F-16: Suggest(shop-1, a_) categories = %+v, want empty (must not fuzzy-match cat-vit-a)", respShopShort.Categories)
	}
	for _, c := range fakeDB.takeCalls() {
		if c.qFolded != "a_" || c.qLike != `a\_` {
			t.Fatalf("F-16: %s got (qFolded=%q, qLike=%q), want (%q, %q)", c.queryName, c.qFolded, c.qLike, "a_", `a\_`)
		}
	}

	// 2. Query "ao_thun" MUST pass unescaped "ao_thun" to trigram/char_length and escaped "ao\_thun" only to LIKE,
	//    still fuzzy-suggesting "Áo thun" and "Cửa hàng Áo thun" just like "ao thun".
	respUnder, err := svc.Suggest(ctx, &searchv1.SuggestRequest{Query: "ao_thun", Limit: 5})
	if err != nil {
		t.Fatalf("Suggest(ao_thun): %v", err)
	}
	if len(respUnder.Categories) != 1 || respUnder.Categories[0].Id != "cat-tshirt" {
		t.Fatalf("F-16: Suggest(ao_thun) categories = %+v, want [cat-tshirt]", respUnder.Categories)
	}
	if len(respUnder.Shops) != 1 || respUnder.Shops[0].Id != "shop-tshirt" {
		t.Fatalf("F-16: Suggest(ao_thun) shops = %+v, want [shop-tshirt]", respUnder.Shops)
	}
	for _, c := range fakeDB.takeCalls() {
		if c.qFolded != "ao_thun" || c.qLike != `ao\_thun` {
			t.Fatalf("F-16: %s got (qFolded=%q, qLike=%q), want (%q, %q)", c.queryName, c.qFolded, c.qLike, "ao_thun", `ao\_thun`)
		}
	}

	// Compare with "ao thun": both must suggest the exact same category & shop.
	respSpace, err := svc.Suggest(ctx, &searchv1.SuggestRequest{Query: "ao thun", Limit: 5})
	if err != nil {
		t.Fatalf("Suggest(ao thun): %v", err)
	}
	if len(respSpace.Categories) != 1 || respSpace.Categories[0].Id != respUnder.Categories[0].Id {
		t.Fatalf("F-16: Suggest(ao_thun) categories = %+v vs Suggest(ao thun) = %+v", respUnder.Categories, respSpace.Categories)
	}
	if len(respSpace.Shops) != 1 || respSpace.Shops[0].Id != respUnder.Shops[0].Id {
		t.Fatalf("F-16: Suggest(ao_thun) shops = %+v vs Suggest(ao thun) = %+v", respUnder.Shops, respSpace.Shops)
	}

	// Scoped shop suggest with "ao_thun" must also match "Áo thun" with separated params.
	fakeDB.takeCalls()
	respShopUnder, err := svc.Suggest(ctx, &searchv1.SuggestRequest{Query: "ao_thun", ShopId: "shop-1", Limit: 5})
	if err != nil {
		t.Fatalf("Suggest(shop-1, ao_thun): %v", err)
	}
	if len(respShopUnder.Categories) != 1 || respShopUnder.Categories[0].Id != "cat-tshirt" {
		t.Fatalf("F-16: Suggest(shop-1, ao_thun) categories = %+v, want [cat-tshirt]", respShopUnder.Categories)
	}
	for _, c := range fakeDB.takeCalls() {
		if c.qFolded != "ao_thun" || c.qLike != `ao\_thun` {
			t.Fatalf("F-16: %s got (qFolded=%q, qLike=%q), want (%q, %q)", c.queryName, c.qFolded, c.qLike, "ao_thun", `ao\_thun`)
		}
	}
}
