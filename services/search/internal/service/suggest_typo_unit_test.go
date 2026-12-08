package service

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"testing"
	"unicode"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	searchv1 "github.com/nexusmart/core/gen/go/nexusmart/search/v1"
	"github.com/nexusmart/core/services/search/internal/db"
	"github.com/nexusmart/core/services/search/internal/store"
)

// trgmEvalDBTX implements db.DBTX to execute Suggest* queries produced by sqlc db.Queries
// faithfully according to whether the SQL uses LIKE-only or LIKE + pg_trgm similarity.
type trgmEvalDBTX struct {
	categories []db.SearchCategory
	shopCats   map[string][]db.SearchCategory
	shops      []db.SearchShop
}

func (d *trgmEvalDBTX) Exec(_ context.Context, _ string, _ ...interface{}) (pgconn.CommandTag, error) {
	return pgconn.NewCommandTag("OK"), nil
}

func (d *trgmEvalDBTX) QueryRow(_ context.Context, _ string, _ ...interface{}) pgx.Row {
	return &emptyTestRow{}
}

func (d *trgmEvalDBTX) Query(_ context.Context, sql string, args ...interface{}) (pgx.Rows, error) {
	hasTrgm := strings.Contains(sql, "similarity(")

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
		shopID, _ := args[0].(string)
		q, _ := args[1].(string)
		limit, _ := args[2].(int32)
		rows := evalCategorySuggest(d.shopCats[shopID], q, int(limit), hasTrgm)
		return &entityRows{items: rows}, nil

	case strings.Contains(sql, "SuggestCategories"):
		q, _ := args[0].(string)
		limit, _ := args[1].(int32)
		rows := evalCategorySuggest(d.categories, q, int(limit), hasTrgm)
		return &entityRows{items: rows}, nil

	case strings.Contains(sql, "SuggestActiveShops"):
		q, _ := args[0].(string)
		limit, _ := args[1].(int32)
		rows := evalShopSuggest(d.shops, q, int(limit), hasTrgm)
		return &entityRows{items: rows}, nil

	default:
		return nil, fmt.Errorf("unexpected query in trgmEvalDBTX: %s", sql)
	}
}

type entityTuple struct {
	id, name, slug string
}

type scoredEntity struct {
	entity    entityTuple
	bucket    int
	sim       float64
	sortOrder int32
}

func evalCategorySuggest(cats []db.SearchCategory, q string, limit int, useTrgm bool) []entityTuple {
	var matched []scoredEntity
	for _, c := range cats {
		ok, bucket, sim := matchSuggestCandidate(c.NameFolded, c.Slug, q, useTrgm)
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

func evalShopSuggest(shops []db.SearchShop, q string, limit int, useTrgm bool) []entityTuple {
	var matched []scoredEntity
	for _, sh := range shops {
		if sh.Status != "ACTIVE" || sh.Name == "" {
			continue
		}
		ok, bucket, sim := matchSuggestCandidate(sh.NameFolded, sh.Slug, q, useTrgm)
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

func matchSuggestCandidate(nameFolded, slug, q string, useTrgm bool) (bool, int, float64) {
	if q == "" {
		return true, 0, 0
	}
	if strings.HasPrefix(nameFolded, q) {
		return true, 0, 0
	}
	if strings.Contains(nameFolded, q) || strings.Contains(slug, q) {
		return true, 1, 0
	}
	if !useTrgm || len([]rune(q)) < 3 {
		return false, 0, 0
	}
	sim := pgTrgmSimilarity(nameFolded, q)
	wsim := pgTrgmWordSimilarity(q, nameFolded)
	if sim >= 0.3 || wsim >= 0.4 {
		best := sim
		if wsim > best {
			best = wsim
		}
		return true, 2, best
	}
	return false, 0, 0
}

func pgTrgmWords(s string) []string {
	return strings.FieldsFunc(strings.ToLower(s), func(r rune) bool {
		return !unicode.IsLetter(r) && !unicode.IsDigit(r)
	})
}

func pgTrgmWordSet(w string) map[string]struct{} {
	padded := "  " + w + " "
	set := make(map[string]struct{}, len(padded))
	for i := 0; i+3 <= len(padded); i++ {
		set[padded[i:i+3]] = struct{}{}
	}
	return set
}

func pgTrgmSet(s string) map[string]struct{} {
	out := make(map[string]struct{})
	for _, w := range pgTrgmWords(s) {
		for g := range pgTrgmWordSet(w) {
			out[g] = struct{}{}
		}
	}
	return out
}

func pgTrgmJaccard(a, b map[string]struct{}) float64 {
	if len(a) == 0 || len(b) == 0 {
		return 0
	}
	inter := 0
	for g := range a {
		if _, ok := b[g]; ok {
			inter++
		}
	}
	union := len(a) + len(b) - inter
	if union == 0 {
		return 0
	}
	return float64(inter) / float64(union)
}

func pgTrgmSimilarity(a, b string) float64 {
	return pgTrgmJaccard(pgTrgmSet(a), pgTrgmSet(b))
}

func pgTrgmWordSimilarity(q, target string) float64 {
	tq := pgTrgmSet(q)
	if len(tq) == 0 {
		return 0
	}
	words := pgTrgmWords(target)
	best := 0.0
	for i := range words {
		cur := make(map[string]struct{})
		for j := i; j < len(words); j++ {
			for g := range pgTrgmWordSet(words[j]) {
				cur[g] = struct{}{}
			}
			if s := pgTrgmJaccard(tq, cur); s > best {
				best = s
			}
		}
	}
	return best
}

type emptyTestRow struct{}

func (r *emptyTestRow) Scan(_ ...any) error { return pgx.ErrNoRows }

type stringSliceRows struct {
	items []string
	idx   int
}

func (r *stringSliceRows) Close()                                       {}
func (r *stringSliceRows) Err() error                                   { return nil }
func (r *stringSliceRows) CommandTag() pgconn.CommandTag                { return pgconn.NewCommandTag("SELECT") }
func (r *stringSliceRows) FieldDescriptions() []pgconn.FieldDescription { return nil }
func (r *stringSliceRows) RawValues() [][]byte                          { return nil }
func (r *stringSliceRows) Conn() *pgx.Conn                              { return nil }
func (r *stringSliceRows) Values() ([]any, error)                       { return nil, nil }
func (r *stringSliceRows) Next() bool {
	if r.idx >= len(r.items) {
		return false
	}
	r.idx++
	return true
}
func (r *stringSliceRows) Scan(dest ...any) error {
	*(dest[0].(*string)) = r.items[r.idx-1]
	return nil
}

type entityRows struct {
	items []entityTuple
	idx   int
}

func (r *entityRows) Close()                                       {}
func (r *entityRows) Err() error                                   { return nil }
func (r *entityRows) CommandTag() pgconn.CommandTag                { return pgconn.NewCommandTag("SELECT") }
func (r *entityRows) FieldDescriptions() []pgconn.FieldDescription { return nil }
func (r *entityRows) RawValues() [][]byte                          { return nil }
func (r *entityRows) Conn() *pgx.Conn                              { return nil }
func (r *entityRows) Values() ([]any, error)                       { return nil, nil }
func (r *entityRows) Next() bool {
	if r.idx >= len(r.items) {
		return false
	}
	r.idx++
	return true
}
func (r *entityRows) Scan(dest ...any) error {
	item := r.items[r.idx-1]
	*(dest[0].(*string)) = item.id
	*(dest[1].(*string)) = item.name
	*(dest[2].(*string)) = item.slug
	return nil
}

func TestUnit_Suggest_TypoTolerantCategoriesAndShopsRanking(t *testing.T) {
	ctx := context.Background()
	fakeDB := &trgmEvalDBTX{
		categories: []db.SearchCategory{
			{CategoryID: "cat-fashion", Name: "Thời trang", NameFolded: "thoi trang", Slug: "thoi-trang", SortOrder: 1},
			{CategoryID: "cat-tshirt", Name: "Áo thun", NameFolded: "ao thun", Slug: "ao-thun", SortOrder: 2},
			{CategoryID: "cat-exact-typo", Name: "Thời trnag", NameFolded: "thoi trnag", Slug: "thoi-trnag", SortOrder: 99},
		},
		shopCats: map[string][]db.SearchCategory{
			"shop-1": {
				{CategoryID: "cat-tshirt", Name: "Áo thun", NameFolded: "ao thun", Slug: "ao-thun", SortOrder: 2},
				{CategoryID: "cat-jacket", Name: "Áo khoác", NameFolded: "ao khoac", Slug: "ao-khoac", SortOrder: 3},
			},
		},
		shops: []db.SearchShop{
			{ShopID: "shop-1", Name: "Gốm Sứ Bát Tràng", NameFolded: "gom su bat trang", Slug: "gom-su-bat-trang", Status: "ACTIVE"},
			{ShopID: "shop-exact-typo", Name: "Cửa hàng Bát Trnag", NameFolded: "cua hang bat trnag", Slug: "cua-hang-bat-trnag", Status: "ACTIVE"},
			{ShopID: "shop-susp", Name: "Bát Tràng Tạm Khóa", NameFolded: "bat trang tam khoa", Slug: "bat-trang-tam-khoa", Status: "SUSPENDED"},
		},
	}

	svc := New(store.NewWithDBTX(fakeDB), nil, &unitMeiliEngine{}, nil, nil, Options{})

	// 1. Accented typo on global category suggest: exact LIKE ranked before pg_trgm typo match.
	catResp, err := svc.Suggest(ctx, &searchv1.SuggestRequest{Query: "Thời Trnag", Limit: 5})
	if err != nil {
		t.Fatalf("Suggest(Thời Trnag): %v", err)
	}
	if len(catResp.Categories) != 2 || catResp.Categories[0].Id != "cat-exact-typo" || catResp.Categories[1].Id != "cat-fashion" {
		t.Fatalf("global category typo suggest = %+v, want [cat-exact-typo, cat-fashion]", catResp.Categories)
	}

	// 2. Scoped shop category suggest with typo "Áo Thnu" -> matches "Áo thun" and omits shops[].
	shopCatResp, err := svc.Suggest(ctx, &searchv1.SuggestRequest{Query: "Áo Thnu", ShopId: "shop-1", Limit: 5})
	if err != nil {
		t.Fatalf("Suggest(shop-1, Áo Thnu): %v", err)
	}
	if len(shopCatResp.Shops) != 0 {
		t.Fatalf("scoped Suggest must omit shops[], got %+v", shopCatResp.Shops)
	}
	if len(shopCatResp.Categories) != 1 || shopCatResp.Categories[0].Id != "cat-tshirt" {
		t.Fatalf("shop category typo suggest = %+v, want [cat-tshirt]", shopCatResp.Categories)
	}

	// 3. Global shop suggest with typo "Bát Trnag" -> exact LIKE before fuzzy active shop, suspended excluded.
	shopResp, err := svc.Suggest(ctx, &searchv1.SuggestRequest{Query: "Bát Trnag", Limit: 5})
	if err != nil {
		t.Fatalf("Suggest(Bát Trnag): %v", err)
	}
	if len(shopResp.Shops) != 2 || shopResp.Shops[0].Id != "shop-exact-typo" || shopResp.Shops[1].Id != "shop-1" {
		t.Fatalf("shop typo suggest = %+v, want [shop-exact-typo, shop-1]", shopResp.Shops)
	}
}
