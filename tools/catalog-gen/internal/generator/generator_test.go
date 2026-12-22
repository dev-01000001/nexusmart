package generator

import (
	"encoding/json"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"unicode"

	"github.com/nexusmart/core/pkg/common/textnorm"
)

type seedCategoryNode struct {
	Slug     string             `json:"slug"`
	Name     string             `json:"name"`
	Children []seedCategoryNode `json:"children"`
}

type seedCategoriesFile struct {
	Roots []seedCategoryNode `json:"roots"`
}

type seedLeafInfo struct {
	Target CategoryTarget
	// Path holds the ancestor slugs from the root down to the direct parent.
	Path []string
}

// Actual books are never generated (copyright); reading accessories in the same group are.
var bookLeafSlugs = map[string]bool{
	"sach-van-hoc":            true,
	"sach-thieu-nhi":          true,
	"sach-ky-nang-kinh-doanh": true,
	"sach-lich-su-van-hoa":    true,
	"sach-khoa-hoc-doi-song":  true,
}

// Groups under thoi-trang that sell shoes, bags and jewelry instead of garments.
var nonApparelFashionGroups = map[string]bool{
	"giay-dep":  true,
	"tui-vi-da": true,
	"trang-suc": true,
}

func (l seedLeafInfo) isApparel() bool {
	return l.Path[0] == "thoi-trang" && !nonApparelFashionGroups[l.Path[1]]
}

func loadSeedCategoryTree(t *testing.T) (all []CategoryTarget, leaves []seedLeafInfo, nonLeaves []CategoryTarget) {
	t.Helper()
	path := filepath.Join("..", "..", "..", "seed", "data", "categories.json")
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read %s: %v", path, err)
	}
	var doc seedCategoriesFile
	if err := json.Unmarshal(raw, &doc); err != nil {
		t.Fatalf("parse %s: %v", path, err)
	}

	var walk func(nodes []seedCategoryNode, parentID string, path []string)
	walk = func(nodes []seedCategoryNode, parentID string, path []string) {
		for _, n := range nodes {
			target := CategoryTarget{
				ID:       "cat-" + n.Slug,
				Slug:     n.Slug,
				Name:     n.Name,
				ParentID: parentID,
			}
			all = append(all, target)
			if len(n.Children) == 0 {
				leaves = append(leaves, seedLeafInfo{Target: target, Path: path})
			} else {
				nonLeaves = append(nonLeaves, target)
				walk(n.Children, target.ID, append(path[:len(path):len(path)], n.Slug))
			}
		}
	}
	walk(doc.Roots, "", nil)
	return all, leaves, nonLeaves
}

func loadBannedKeywords(t *testing.T) []string {
	t.Helper()
	path := filepath.Join("..", "..", "..", "seed", "data", "banned-keywords.json")
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read %s: %v", path, err)
	}
	var entries []struct {
		Term string `json:"term"`
	}
	if err := json.Unmarshal(raw, &entries); err != nil {
		t.Fatalf("parse %s: %v", path, err)
	}
	terms := make([]string, 0, len(entries))
	for _, e := range entries {
		if norm := textnorm.NormalizeSearchText(e.Term); norm != "" {
			terms = append(terms, norm)
		}
	}
	return terms
}

// Mirrors services/product/internal/server/server.go (truncateSlug + normalizeSlug + slugify).
const productMaxSlugRunes = 200

func serviceProductSlug(name string) string {
	var b strings.Builder
	prevDash := false
	for _, r := range strings.ToLower(strings.TrimSpace(name)) {
		r = textnorm.FoldVietnameseRune(r)
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
			prevDash = false
		} else if unicode.IsSpace(r) || r == '-' || r == '_' || r == '/' || r == '.' {
			if b.Len() > 0 && !prevDash {
				b.WriteByte('-')
				prevDash = true
			}
		}
	}
	s := strings.Trim(b.String(), "-")
	if len(s) <= productMaxSlugRunes {
		return s
	}
	if s[productMaxSlugRunes] == '-' {
		return strings.TrimRight(s[:productMaxSlugRunes], "-")
	}
	cut := s[:productMaxSlugRunes]
	if idx := strings.LastIndexByte(cut, '-'); idx > 0 {
		return strings.TrimRight(cut[:idx], "-")
	}
	return strings.TrimRight(cut, "-")
}

func TestEveryLeafHasArchetype(t *testing.T) {
	_, leaves, nonLeaves := loadSeedCategoryTree(t)
	if len(leaves) != 170 {
		t.Fatalf("expected 170 leaves in categories.json, got %d", len(leaves))
	}

	wantDefaults := make(map[string]string, len(leaves))
	booksSeen := 0
	for _, leaf := range leaves {
		slug := leaf.Target.Slug
		if bookLeafSlugs[slug] {
			booksSeen++
			if HasArchetype(slug) {
				t.Errorf("leaf %q must NOT have archetypes (copyright exclusion)", slug)
			}
			continue
		}
		wantDefaults[slug] = leaf.Target.Name
		if !HasArchetype(slug) {
			t.Errorf("leaf %q (%s) is missing itemArchetype definitions", slug, leaf.Target.Name)
		}
	}
	if booksSeen != len(bookLeafSlugs) {
		t.Errorf("expected all %d excluded book leaves in categories.json, found %d", len(bookLeafSlugs), booksSeen)
	}

	// Reverse direction: a renamed or removed category must not leave a stale archetype behind.
	for _, slug := range SupportedLeafSlugs() {
		if _, ok := wantDefaults[slug]; !ok {
			t.Errorf("archetype slug %q is not a supported leaf in categories.json", slug)
		}
	}
	defaults := DefaultCategories()
	if len(defaults) != len(wantDefaults) {
		t.Errorf("DefaultCategories has %d entries, want %d", len(defaults), len(wantDefaults))
	}
	for _, d := range defaults {
		if name, ok := wantDefaults[d.Slug]; !ok || name != d.Name {
			t.Errorf("DefaultCategories entry %q (%q) does not match categories.json (%q)", d.Slug, d.Name, name)
		}
	}

	for _, parent := range nonLeaves {
		if HasArchetype(parent.Slug) {
			t.Errorf("non-leaf category %q must NOT have archetypes", parent.Slug)
		}
	}
	if HasArchetype("danh-muc-khong-ton-tai") {
		t.Error("unknown category must NOT have archetypes")
	}
}

func TestNamesHaveNoCodeSuffix(t *testing.T) {
	allCats, _, _ := loadSeedCategoryTree(t)
	g := New(DefaultSeed, DefaultShops(), allCats, DefaultImagePool())
	products := g.Generate(DefaultCount)
	if len(products) != DefaultCount {
		t.Fatalf("expected %d products, got %d", DefaultCount, len(products))
	}

	codeSuffixRe := regexp.MustCompile(`\(NM\d+\)`)
	seenSKU := make(map[string]struct{}, DefaultCount*2)
	for i, p := range products {
		if codeSuffixRe.MatchString(p.Name) || strings.Contains(p.Name, "(NM") {
			t.Fatalf("product[%d] name contains forbidden code suffix: %q", i, p.Name)
		}
		for j, sk := range p.SKUs {
			if sk.SKUCode == "" {
				t.Fatalf("product[%d] sku[%d] has empty SKUCode", i, j)
			}
			if _, dup := seenSKU[sk.SKUCode]; dup {
				t.Fatalf("product[%d] sku[%d] duplicate SKUCode %q", i, j, sk.SKUCode)
			}
			seenSKU[sk.SKUCode] = struct{}{}
		}
	}
}

func TestNamesMatchCategory(t *testing.T) {
	allCats, leaves, _ := loadSeedCategoryTree(t)
	infoByLeaf := make(map[string]seedLeafInfo, len(leaves))
	for _, l := range leaves {
		infoByLeaf[l.Target.Slug] = l
	}
	bannedTerms := loadBannedKeywords(t)

	pool := DefaultImagePool()
	g := New(DefaultSeed, DefaultShops(), allCats, pool)
	products := g.Generate(DefaultCount)
	if len(products) != DefaultCount {
		t.Fatalf("expected %d products, got %d", DefaultCount, len(products))
	}

	// Whole-word match for Vietnamese/English apparel terms prohibited outside garment leaves.
	apparelWordRe := regexp.MustCompile(`(?i)(?:^|[^\p{L}])(áo|quần|tất|polo|jogger|boxer|brief)(?:$|[^\p{L}])`)

	poolSet := make(map[string]map[string]bool, len(pool))
	for slug, urls := range pool {
		m := make(map[string]bool, len(urls))
		for _, u := range urls {
			m[u] = true
		}
		poolSet[slug] = m
	}

	apparelCount := 0
	nonApparelCount := 0
	for i, p := range products {
		leaf, ok := infoByLeaf[p.CategoryKey]
		if !ok {
			t.Fatalf("product[%d] generated into non-leaf or unknown category %q", i, p.CategoryKey)
		}
		if bookLeafSlugs[p.CategoryKey] {
			t.Fatalf("product[%d] must not be generated into book leaf %q", i, p.CategoryKey)
		}
		if leaf.isApparel() {
			apparelCount++
		} else {
			nonApparelCount++
			if apparelWordRe.MatchString(p.Name) {
				t.Fatalf("product[%d] in non-apparel leaf %q (path %v) has apparel name: %q",
					i, p.CategoryKey, leaf.Path, p.Name)
			}
		}

		// Ensure all images come strictly from the leaf's image pool.
		allowedImgs := poolSet[p.CategoryKey]
		if len(p.Images) == 0 {
			t.Fatalf("product[%d] (%s) has no images", i, p.CategoryKey)
		}
		for _, img := range p.Images {
			if !allowedImgs[img] {
				t.Fatalf("product[%d] (%s) uses image %q outside leaf pool", i, p.CategoryKey, img)
			}
		}
		for j, sk := range p.SKUs {
			if !allowedImgs[sk.ImageURL] {
				t.Fatalf("product[%d] sku[%d] (%s) uses image %q outside leaf pool", i, j, p.CategoryKey, sk.ImageURL)
			}
		}

		// Ensure no generated name or description triggers banned keywords.
		normText := textnorm.BuildProductSearchText(p.Name, p.Description)
		for _, term := range bannedTerms {
			if strings.Contains(normText, term) {
				t.Fatalf("product[%d] (%s) matches banned keyword %q: name=%q", i, p.CategoryKey, term, p.Name)
			}
		}
	}

	if apparelCount == 0 || nonApparelCount == 0 {
		t.Fatalf("expected both apparel (%d) and non-apparel (%d) products", apparelCount, nonApparelCount)
	}
	if testing.Verbose() {
		shownLeaf := make(map[string]bool, len(leaves))
		maxLen := 0
		for _, p := range products {
			if len([]rune(p.Name)) > maxLen {
				maxLen = len([]rune(p.Name))
			}
			if !shownLeaf[p.CategoryKey] {
				shownLeaf[p.CategoryKey] = true
				t.Logf("[%s/%s] (%d chars) %s", strings.Join(infoByLeaf[p.CategoryKey].Path, "/"), p.CategoryKey, len([]rune(p.Name)), p.Name)
			}
		}
		t.Logf("max product name length: %d runes", maxLen)
	}
}

func TestUniqueSlugsAt20000(t *testing.T) {
	allCats, _, _ := loadSeedCategoryTree(t)
	g := New(DefaultSeed, DefaultShops(), allCats, DefaultImagePool())
	products := g.Generate(DefaultCount)
	if len(products) != DefaultCount {
		t.Fatalf("expected %d products, got %d", DefaultCount, len(products))
	}

	seen := make(map[string]string, DefaultCount)
	for i, p := range products {
		slug := serviceProductSlug(p.Name)
		if slug == "" {
			t.Fatalf("product[%d] produced empty slug for name %q", i, p.Name)
		}
		if len(slug) > productMaxSlugRunes {
			t.Fatalf("product[%d] slug length %d exceeds %d: %q", i, len(slug), productMaxSlugRunes, slug)
		}
		if prevName, dup := seen[slug]; dup {
			t.Fatalf("duplicate slug %q at product[%d]: %q vs %q", slug, i, prevName, p.Name)
		}
		seen[slug] = p.Name
	}

	// Also verify uniqueness when only a small subset of leaves (5) is available for 5,000 items.
	smallPool := ImagePool{
		"cotton-compact":    {"/products/ao-thun-cotton-trang.png"},
		"binh-hoa-lo-gom":   {"/products/dryrun-binh-hoa-lo-gom-1.webp"},
		"ca-phe-hat":        {"/products/dryrun-ca-phe-hat-1.webp"},
		"tai-nghe-chup-tai": {"/products/dryrun-tai-nghe-chup-tai-1.webp"},
		"cap-sac-cu-sac":    {"/products/dryrun-cap-sac-cu-sac-1.webp"},
	}
	gSmall := New(DefaultSeed, DefaultShops(), allCats, smallPool)
	smallProds := gSmall.Generate(5000)
	if len(smallProds) != 5000 {
		t.Fatalf("expected 5000 products for small pool, got %d", len(smallProds))
	}
	seenSmall := make(map[string]string, 5000)
	for i, p := range smallProds {
		slug := serviceProductSlug(p.Name)
		if prevName, dup := seenSmall[slug]; dup {
			t.Fatalf("small pool duplicate slug %q at product[%d]: %q vs %q", slug, i, prevName, p.Name)
		}
		seenSmall[slug] = p.Name
	}
}

func TestDeterministicSeed(t *testing.T) {
	allCats, _, _ := loadSeedCategoryTree(t)
	pool := DefaultImagePool()
	shops := DefaultShops()

	g1 := New(DefaultSeed, shops, allCats, pool)
	g2 := New(DefaultSeed, shops, allCats, pool)
	gDiff := New(DefaultSeed+42, shops, allCats, pool)

	p1 := g1.Generate(1000)
	p2 := g2.Generate(1000)
	pDiff := gDiff.Generate(50)

	if len(p1) != 1000 || len(p2) != 1000 {
		t.Fatalf("expected 1000 products, got %d and %d", len(p1), len(p2))
	}
	for i := range p1 {
		if p1[i].Name != p2[i].Name ||
			p1[i].Description != p2[i].Description ||
			p1[i].ShopID != p2[i].ShopID ||
			p1[i].CategoryID != p2[i].CategoryID ||
			p1[i].CategoryKey != p2[i].CategoryKey ||
			len(p1[i].Images) != len(p2[i].Images) ||
			len(p1[i].SKUs) != len(p2[i].SKUs) {
			t.Fatalf("non-deterministic product at index %d", i)
		}
		for j := range p1[i].Images {
			if p1[i].Images[j] != p2[i].Images[j] {
				t.Fatalf("non-deterministic image[%d] at product %d", j, i)
			}
		}
		for j := range p1[i].SKUs {
			s1, s2 := p1[i].SKUs[j], p2[i].SKUs[j]
			if s1.SKUCode != s2.SKUCode || s1.Name != s2.Name ||
				s1.PriceVND != s2.PriceVND || s1.Stock != s2.Stock ||
				s1.WeightGrams != s2.WeightGrams || s1.ImageURL != s2.ImageURL {
				t.Fatalf("non-deterministic SKU[%d] at product %d", j, i)
			}
		}
	}

	identical := 0
	for i := range pDiff {
		if pDiff[i].Name == p1[i].Name {
			identical++
		}
	}
	if identical == len(pDiff) {
		t.Fatal("different seed produced identical product names")
	}
}

func TestSkipsLeavesWithoutPool(t *testing.T) {
	allCats, _, _ := loadSeedCategoryTree(t)

	// Add an unknown leaf and a synthetic child under a known leaf (turning cotton-compact into a non-leaf).
	catsWithExtra := make([]CategoryTarget, len(allCats), len(allCats)+2)
	copy(catsWithExtra, allCats)
	catsWithExtra = append(catsWithExtra,
		CategoryTarget{ID: "cat-unknown-leaf", Slug: "unknown-leaf", Name: "Unknown Leaf"},
		CategoryTarget{ID: "cat-child-of-cotton", Slug: "cotton-sub", Name: "Cotton Sub", ParentID: "cat-cotton-compact"},
	)

	partialPool := ImagePool{
		"binh-hoa-lo-gom": {"/media/shops/shop-5/1111111111111111111111111111111111111111111111111111111111111111.webp"},
		"ca-phe-hat":      {"/media/shops/shop-5/2222222222222222222222222222222222222222222222222222222222222222.webp"},
		// Must be skipped: cotton-compact now has a child (not a leaf).
		"cotton-compact": {"/products/ao-thun-cotton-trang.png"},
		// Must be skipped: parent category (no archetype + has children).
		"ao-thun": {"/products/ao-thun-cotton-trang.png"},
		// Must be skipped: former leaf that became a parent in the three-level tree.
		"tra-ca-phe": {"/media/shops/shop-5/5555555555555555555555555555555555555555555555555555555555555555.webp"},
		// Must be skipped: books have no archetype.
		"sach-van-hoc": {"/media/shops/shop-5/3333333333333333333333333333333333333333333333333333333333333333.webp"},
		// Must be skipped: unknown slug has no archetype.
		"unknown-leaf": {"/media/shops/shop-5/4444444444444444444444444444444444444444444444444444444444444444.webp"},
		// Must be skipped: empty URL list.
		"gio-may-khay-may": {},
	}

	g := New(DefaultSeed, DefaultShops(), catsWithExtra, partialPool)
	eligible := g.EligibleCategories()
	if len(eligible) != 2 {
		t.Fatalf("expected exactly 2 eligible leaves (binh-hoa-lo-gom, ca-phe-hat), got %d: %+v", len(eligible), eligible)
	}

	products := g.Generate(200)
	if len(products) != 200 {
		t.Fatalf("expected 200 products, got %d", len(products))
	}

	counts := make(map[string]int)
	for i, p := range products {
		counts[p.CategoryKey]++
		wantURLs, ok := partialPool[p.CategoryKey]
		if !ok || (p.CategoryKey != "binh-hoa-lo-gom" && p.CategoryKey != "ca-phe-hat") {
			t.Fatalf("product[%d] generated into ineligible category %q", i, p.CategoryKey)
		}
		if len(p.Images) == 0 || p.Images[0] != wantURLs[0] {
			t.Fatalf("product[%d] (%s) images=%v, want %v", i, p.CategoryKey, p.Images, wantURLs)
		}
		for _, sk := range p.SKUs {
			if sk.ImageURL != wantURLs[0] {
				t.Fatalf("product[%d] (%s) sku image=%q, want %q", i, p.CategoryKey, sk.ImageURL, wantURLs[0])
			}
		}
	}
	if counts["binh-hoa-lo-gom"] != 100 || counts["ca-phe-hat"] != 100 {
		t.Fatalf("expected balanced 100/100 split, got %v", counts)
	}

	// Empty image pool must yield 0 products (no fallback to ao-thun or static apparel images).
	gEmpty := New(DefaultSeed, DefaultShops(), allCats, ImagePool{})
	if got := gEmpty.Generate(50); len(got) != 0 {
		t.Fatalf("expected 0 products for empty image pool, got %d", len(got))
	}
}

func TestLoadImagePool(t *testing.T) {
	dir := t.TempDir()
	validPath := filepath.Join(dir, "pool.json")
	content := `{
  "Gom-Su-My-Nghe": [" /media/shops/s1/a.webp ", "", "/media/shops/s1/a.webp", "/media/shops/s1/b.webp"],
  "empty-leaf": ["   "]
}`
	if err := os.WriteFile(validPath, []byte(content), 0o600); err != nil {
		t.Fatalf("write pool.json: %v", err)
	}

	pool, err := LoadImagePool(validPath)
	if err != nil {
		t.Fatalf("LoadImagePool: %v", err)
	}
	urls := pool["gom-su-my-nghe"]
	if len(urls) != 2 || urls[0] != "/media/shops/s1/a.webp" || urls[1] != "/media/shops/s1/b.webp" {
		t.Fatalf("unexpected cleaned URLs: %v", urls)
	}
	if _, exists := pool["empty-leaf"]; exists {
		t.Fatal("empty-leaf with only whitespace URLs should be dropped")
	}

	if _, err := LoadImagePool(filepath.Join(dir, "missing.json")); err == nil {
		t.Fatal("expected error for missing pool file")
	}
	badPath := filepath.Join(dir, "bad.json")
	if err := os.WriteFile(badPath, []byte("{bad"), 0o600); err != nil {
		t.Fatalf("write bad.json: %v", err)
	}
	if _, err := LoadImagePool(badPath); err == nil {
		t.Fatal("expected error for invalid JSON pool file")
	}
}

func TestGenerate20000ProductsDeterminismQualityAndDistribution(t *testing.T) {
	shops := DefaultShops()
	cats := DefaultCategories()
	pool := DefaultImagePool()

	g := New(DefaultSeed, shops, cats, pool)
	prods := g.Generate(DefaultCount)

	if len(prods) != DefaultCount {
		t.Fatalf("expected %d products, got %d", DefaultCount, len(prods))
	}

	globalSKUCodes := make(map[string]struct{}, DefaultCount*2)
	shopCounts := make(map[string]int, len(shops))
	catCounts := make(map[string]int, len(cats))
	shopCatCounts := make(map[string]int, len(shops)*len(cats))

	var (
		outOfStockProds int
		diacriticsCount int
		dStrokeCount    int
	)
	requiredPhrases := map[string]int{
		"Đồ lót":                  0,
		"Áo thun thể thao đẹp":    0,
		"Quần đùi chạy bộ":        0,
		"Đèn bàn học":             0,
		"Áo khoác gió chống nước": 0,
		"Tai nghe không dây":      0,
	}

	for i, p := range prods {
		if strings.TrimSpace(p.Name) == "" {
			t.Fatalf("product %d has empty name", i)
		}
		if strings.TrimSpace(p.Description) == "" {
			t.Fatalf("product %d has empty description", i)
		}
		if len(p.Images) == 0 {
			t.Fatalf("product %d has no images", i)
		}
		if len(p.SKUs) < 1 || len(p.SKUs) > 3 {
			t.Fatalf("product %d has %d SKUs, want 1..3", i, len(p.SKUs))
		}

		shopCounts[p.ShopID]++
		catCounts[p.CategoryID]++
		shopCatCounts[p.ShopID+"|"+p.CategoryID]++

		if hasVietnameseDiacritics(p.Name) {
			diacriticsCount++
		}
		if strings.ContainsAny(p.Name+" "+p.Description, "đĐ") {
			dStrokeCount++
		}
		for phrase := range requiredPhrases {
			if strings.Contains(p.Name, phrase) {
				requiredPhrases[phrase]++
			}
		}

		prodSKUs := make(map[string]struct{}, len(p.SKUs))
		allZero := true
		for j, sk := range p.SKUs {
			if sk.SKUCode == "" {
				t.Fatalf("product %d sku %d empty sku_code", i, j)
			}
			if _, dup := prodSKUs[sk.SKUCode]; dup {
				t.Fatalf("product %d duplicate sku_code %q within product", i, sk.SKUCode)
			}
			prodSKUs[sk.SKUCode] = struct{}{}
			if _, dup := globalSKUCodes[sk.SKUCode]; dup {
				t.Fatalf("product %d duplicate global sku_code %q", i, sk.SKUCode)
			}
			globalSKUCodes[sk.SKUCode] = struct{}{}

			if sk.PriceVND < MinPriceVND || sk.PriceVND > MaxPriceVND {
				t.Fatalf("product %d sku %d price %d out of range [%d,%d]", i, j, sk.PriceVND, MinPriceVND, MaxPriceVND)
			}
			if sk.PriceVND%PriceStep != 0 {
				t.Fatalf("product %d sku %d price %d not rounded to %d VND", i, j, sk.PriceVND, PriceStep)
			}
			if sk.Stock < 0 || sk.Stock > MaxStock {
				t.Fatalf("product %d sku %d stock %d out of range [0,%d]", i, j, sk.Stock, MaxStock)
			}
			if sk.Stock > 0 {
				allZero = false
			}
			if sk.WeightGrams <= 0 {
				t.Fatalf("product %d sku %d weight_grams=%d must be > 0", i, j, sk.WeightGrams)
			}
			if len(sk.Attributes) < 2 {
				t.Fatalf("product %d sku %d expected >= 2 attributes, got %+v", i, j, sk.Attributes)
			}
			for k, v := range sk.Attributes {
				if strings.TrimSpace(k) == "" || strings.TrimSpace(v) == "" {
					t.Fatalf("product %d sku %d blank attribute %q=%q", i, j, k, v)
				}
			}
			if sk.ImageURL == "" {
				t.Fatalf("product %d sku %d empty image_url", i, j)
			}
		}
		if allZero {
			outOfStockProds++
		}
	}

	if outOfStockProds < 600 || outOfStockProds > 1400 {
		t.Fatalf("expected ~5%% out-of-stock products (~1000), got %d", outOfStockProds)
	}
	if diacriticsCount != DefaultCount {
		t.Fatalf("expected all %d products to contain Vietnamese diacritics, got %d", DefaultCount, diacriticsCount)
	}
	if dStrokeCount < DefaultCount/2 {
		t.Fatalf("expected rich đ/Đ vocabulary (>50%% of products), got %d/%d", dStrokeCount, DefaultCount)
	}
	for phrase, cnt := range requiredPhrases {
		if cnt == 0 {
			t.Fatalf("expected Vietnamese search phrase %q to appear in generated catalog, got 0", phrase)
		}
	}

	expectedPerShop := DefaultCount / len(shops)
	for _, s := range shops {
		if shopCounts[s.ID] != expectedPerShop {
			t.Fatalf("shop %s got %d products, expected %d", s.ID, shopCounts[s.ID], expectedPerShop)
		}
	}
	minCat, maxCat := DefaultCount, 0
	for _, c := range cats {
		cnt := catCounts[c.ID]
		if cnt < minCat {
			minCat = cnt
		}
		if cnt > maxCat {
			maxCat = cnt
		}
	}
	if maxCat-minCat > 1 {
		t.Fatalf("imbalanced category spread: min=%d max=%d counts=%v", minCat, maxCat, catCounts)
	}
	for _, s := range shops {
		for _, c := range cats {
			if shopCatCounts[s.ID+"|"+c.ID] < DefaultCount/(len(shops)*len(cats))-1 {
				t.Fatalf("imbalanced shop-category pair (%s, %s): %d", s.ID, c.ID, shopCatCounts[s.ID+"|"+c.ID])
			}
		}
	}
}

func TestDifferentSeedsNoSKUCodeCollision(t *testing.T) {
	allCats, _, _ := loadSeedCategoryTree(t)
	pool := DefaultImagePool()
	shops := []ShopTarget{{ID: "shop-5", Slug: "kho-dai-ly-nexusmart", Name: "Kho Đại Lý NexusMart"}}

	seeds := []uint64{DefaultSeed, DefaultSeed + 5000, DefaultSeed + 65536, ^uint64(0)}
	seen := make(map[string]uint64)
	for _, seed := range seeds {
		prods := New(seed, shops, allCats, pool).Generate(200)
		if len(prods) != 200 {
			t.Fatalf("seed %d: expected 200 products, got %d", seed, len(prods))
		}
		for i, p := range prods {
			for j, sk := range p.SKUs {
				if len(sk.SKUCode) == 0 || len(sk.SKUCode) > 100 {
					t.Fatalf("seed %d product[%d] sku[%d] invalid sku_code length %d: %q", seed, i, j, len(sk.SKUCode), sk.SKUCode)
				}
				if prevSeed, dup := seen[sk.SKUCode]; dup {
					t.Fatalf("sku_code collision %q between seed %d and seed %d", sk.SKUCode, prevSeed, seed)
				}
				seen[sk.SKUCode] = seed
			}
		}
	}
}

func hasVietnameseDiacritics(s string) bool {
	for _, r := range s {
		if r > 127 {
			return true
		}
	}
	return false
}
