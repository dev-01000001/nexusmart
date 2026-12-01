package generator

import (
	"fmt"
	"math/rand/v2"
	"strings"
	"unicode"

	"github.com/nexusmart/core/pkg/common/textnorm"
)

const (
	DefaultSeed  uint64 = 20261121
	DefaultCount int    = 20000

	MinPriceVND int64 = 25000
	MaxPriceVND int64 = 3500000
	PriceStep   int64 = 1000
	MaxStock    int32 = 200

	maxProductSlugLen = 200
)

// ShopTarget represents a target shop that generated products are assigned to.
type ShopTarget struct {
	ID   string
	Slug string
	Name string
}

// CategoryTarget represents a target category discovered from Product API.
type CategoryTarget struct {
	ID       string
	Slug     string
	Name     string
	ParentID string
}

// SKUInput is a single generated SKU matching Product API's SKUInput schema.
type SKUInput struct {
	SKUCode     string            `json:"sku_code"`
	Name        string            `json:"name"`
	Attributes  map[string]string `json:"attributes"`
	PriceVND    int64             `json:"price_vnd"`
	Stock       int32             `json:"stock"`
	WeightGrams int32             `json:"weight_grams"`
	ImageURL    string            `json:"image_url"`
}

// ProductSpec is a single generated product ready to submit via REST or gRPC Product API.
type ProductSpec struct {
	Index       int        `json:"-"`
	ShopID      string     `json:"shop_id"`
	ShopSlug    string     `json:"-"`
	CategoryID  string     `json:"category_id"`
	CategoryKey string     `json:"-"`
	Name        string     `json:"name"`
	Description string     `json:"description"`
	Images      []string   `json:"images"`
	SKUs        []SKUInput `json:"skus"`
}

// DefaultShops returns the 4 seeded NexusMart shops (used in --dry-run mode).
func DefaultShops() []ShopTarget {
	return []ShopTarget{
		{ID: "shop-bach-dang", Slug: "shop-bach-dang", Name: "Xưởng Dệt Bạch Đằng"},
		{ID: "shop-sai-gon", Slug: "shop-sai-gon", Name: "Kho Basic Sài Gòn"},
		{ID: "shop-da-nang", Slug: "shop-da-nang", Name: "Sợi Tự Nhiên Đà Nẵng"},
		{ID: "shop-ha-noi", Slug: "shop-ha-noi", Name: "Xưởng May Hà Nội"},
	}
}

// Generator deterministically produces realistic Vietnamese NexusMart products.
type Generator struct {
	seed       uint64
	shops      []ShopTarget
	categories []CategoryTarget
	imagePool  ImagePool
}

// New creates a deterministic product generator for the given seed, shops, categories,
// and per-leaf image pool. Non-leaf categories, categories without registered archetypes,
// and categories absent from imagePool are excluded (never falling back to apparel).
func New(seed uint64, shops []ShopTarget, categories []CategoryTarget, imagePool ImagePool) *Generator {
	if seed == 0 {
		seed = DefaultSeed
	}
	if len(shops) == 0 {
		shops = DefaultShops()
	}
	shopsCopy := make([]ShopTarget, len(shops))
	copy(shopsCopy, shops)

	normPool := normalizeImagePool(imagePool)
	eligible := filterEligibleCategories(categories, normPool)

	return &Generator{
		seed:       seed,
		shops:      shopsCopy,
		categories: eligible,
		imagePool:  normPool,
	}
}

// EligibleCategories returns a copy of the leaf categories that have both archetypes
// and at least one image URL in the configured image pool.
func (g *Generator) EligibleCategories() []CategoryTarget {
	out := make([]CategoryTarget, len(g.categories))
	copy(out, g.categories)
	return out
}

func filterEligibleCategories(categories []CategoryTarget, pool ImagePool) []CategoryTarget {
	parentIDs := make(map[string]bool, len(categories))
	for _, c := range categories {
		if pid := strings.TrimSpace(c.ParentID); pid != "" {
			parentIDs[pid] = true
		}
	}

	eligible := make([]CategoryTarget, 0, len(categories))
	for _, c := range categories {
		if c.ID != "" && parentIDs[c.ID] {
			continue
		}
		slug := strings.ToLower(strings.TrimSpace(c.Slug))
		if slug == "" {
			continue
		}
		if len(categoryArchetypes[slug]) == 0 {
			continue
		}
		if len(pool[slug]) == 0 {
			continue
		}
		eligible = append(eligible, c)
	}
	return eligible
}

type leafPermState struct {
	totalCombos int
	start       int
	stride      int
	seq         int
}

var extraTierQualifiers = []string{
	"bộ tiêu chuẩn",
	"bộ gia đình",
	"bộ tinh gọn",
	"bộ chọn lọc",
	"mẫu mới nhất",
	"mẫu cải tiến",
	"mẫu cổ điển",
	"mẫu hiện đại",
	"bản đặc trưng",
	"bản hoàn thiện",
}

// Generate returns count deterministically generated Vietnamese products evenly distributed
// across all configured shops and eligible leaf categories.
func (g *Generator) Generate(count int) []ProductSpec {
	if count <= 0 || len(g.categories) == 0 || len(g.shops) == 0 {
		return []ProductSpec{}
	}
	rng := rand.New(rand.NewPCG(g.seed, g.seed^0x9e3779b97f4a7c15))

	permByLeaf := make(map[string]*leafPermState, len(g.categories))
	for _, cat := range g.categories {
		slug := strings.ToLower(strings.TrimSpace(cat.Slug))
		if _, ok := permByLeaf[slug]; ok {
			continue
		}
		total := countLeafCombinations(categoryArchetypes[slug])
		permByLeaf[slug] = &leafPermState{
			totalCombos: total,
			start:       rng.IntN(total),
			stride:      pickCoprimeStride(rng, total),
		}
	}

	seenSlugs := make(map[string]struct{}, count)
	out := make([]ProductSpec, count)
	for i := 0; i < count; i++ {
		out[i] = g.generateOne(rng, i, permByLeaf, seenSlugs)
	}
	return out
}

func (g *Generator) generateOne(
	rng *rand.Rand,
	idx int,
	permByLeaf map[string]*leafPermState,
	seenSlugs map[string]struct{},
) ProductSpec {
	shopCount := len(g.shops)
	catCount := len(g.categories)
	shop := g.shops[idx%shopCount]
	// Shifting category by 1 every lcm(shopCount, catCount) guarantees:
	// - every shop count differs by at most 1
	// - every category count differs by at most 1
	// - every (shop, category) pair appears once per shopCount*catCount items.
	block := idx / lcm(shopCount, catCount)
	cat := g.categories[(idx+block)%catCount]

	leafSlug := strings.ToLower(strings.TrimSpace(cat.Slug))
	pool := categoryArchetypes[leafSlug]
	state := permByLeaf[leafSlug]

	arch, material, spec, style, occasion, name := pickUniqueProductIdentity(pool, state, seenSlugs)

	description := fmt.Sprintf(
		"%s %s %s, %s %s. Thiết kế %s, phù hợp cho %s. %s",
		arch.BaseName, arch.DescLead, material, arch.DescSpecPrefix, spec, style, occasion, arch.CareGuide,
	)

	skuCount := 1 + rng.IntN(3)
	outOfStock := rng.IntN(100) < 5 // ~5% out-of-stock products

	basePrice := randomPriceVND(rng, arch.MinPriceVND, arch.MaxPriceVND)
	weight := arch.WeightMin
	if arch.WeightMax > arch.WeightMin {
		weight += int32(rng.IntN(int(arch.WeightMax-arch.WeightMin) + 1))
	}

	leafImgs := g.imagePool[leafSlug]
	primaryIdx := rng.IntN(len(leafImgs))
	primaryImg := leafImgs[primaryIdx]
	images := []string{primaryImg}
	if len(leafImgs) > 1 {
		secondIdx := (primaryIdx + 1 + rng.IntN(len(leafImgs)-1)) % len(leafImgs)
		images = append(images, leafImgs[secondIdx])
	}

	shopCode := shortShopCode(shop, idx%shopCount)
	skus := make([]SKUInput, 0, skuCount)
	usedVariants := make(map[string]bool, skuCount)

	for sIdx := 0; sIdx < skuCount; sIdx++ {
		v1 := arch.Attr1Values[rng.IntN(len(arch.Attr1Values))]
		v2 := arch.Attr2Values[rng.IntN(len(arch.Attr2Values))]
		varKey := v1 + "|" + v2
		for attempts := 0; usedVariants[varKey] && attempts < 12; attempts++ {
			v1 = arch.Attr1Values[(rng.IntN(len(arch.Attr1Values))+sIdx+attempts)%len(arch.Attr1Values)]
			v2 = arch.Attr2Values[(rng.IntN(len(arch.Attr2Values))+sIdx+attempts)%len(arch.Attr2Values)]
			varKey = v1 + "|" + v2
		}
		usedVariants[varKey] = true

		skuPrice := basePrice + int64(sIdx)*10000
		if skuPrice > MaxPriceVND {
			skuPrice = MaxPriceVND
		}
		if skuPrice < MinPriceVND {
			skuPrice = MinPriceVND
		}

		var stock int32
		if !outOfStock {
			stock = int32(1 + rng.IntN(int(MaxStock)))
		}

		skuImg := leafImgs[(primaryIdx+sIdx)%len(leafImgs)]

		skus = append(skus, SKUInput{
			SKUCode: fmt.Sprintf("CG-%s-%08X-%06d-%02d", shopCode, g.seed, idx+1, sIdx+1),
			Name:    fmt.Sprintf("%s / %s", v1, v2),
			Attributes: map[string]string{
				arch.Attr1Key: v1,
				arch.Attr2Key: v2,
			},
			PriceVND:    skuPrice,
			Stock:       stock,
			WeightGrams: weight,
			ImageURL:    skuImg,
		})
	}

	return ProductSpec{
		Index:       idx,
		ShopID:      shop.ID,
		ShopSlug:    shop.Slug,
		CategoryID:  cat.ID,
		CategoryKey: leafSlug,
		Name:        name,
		Description: description,
		Images:      images,
		SKUs:        skus,
	}
}

func countLeafCombinations(pool []itemArchetype) int {
	total := 0
	for _, a := range pool {
		total += len(a.Materials) * len(a.Specs) * len(a.Styles) * len(a.Qualifiers)
	}
	if total <= 0 {
		return 1
	}
	return total
}

func decodeLeafCombination(pool []itemArchetype, pos int) (itemArchetype, string, string, string, string) {
	rem := pos
	for _, a := range pool {
		nM, nS, nSt, nQ := len(a.Materials), len(a.Specs), len(a.Styles), len(a.Qualifiers)
		block := nM * nS * nSt * nQ
		if rem < block {
			qIdx := rem % nQ
			rem /= nQ
			stIdx := rem % nSt
			rem /= nSt
			sIdx := rem % nS
			mIdx := rem / nS
			return a, a.Materials[mIdx], a.Specs[sIdx], a.Styles[stIdx], a.Qualifiers[qIdx]
		}
		rem -= block
	}
	a := pool[0]
	return a, a.Materials[0], a.Specs[0], a.Styles[0], a.Qualifiers[0]
}

func pickUniqueProductIdentity(
	pool []itemArchetype,
	state *leafPermState,
	seenSlugs map[string]struct{},
) (arch itemArchetype, material, spec, style, occasion, name string) {
	for {
		seq := state.seq
		state.seq++

		tier := seq / state.totalCombos
		pos := (state.start + (seq%state.totalCombos)*state.stride + tier*7) % state.totalCombos
		a, mat, sp, st, qual := decodeLeafCombination(pool, pos)
		occ := a.Occasions[(seq+tier)%len(a.Occasions)]

		candidate := composeProductName(a.BaseName, st, mat, sp, qual, occ, tier, a.Occasions)
		slug := productSlug(candidate)
		if slug == "" {
			continue
		}
		if _, dup := seenSlugs[slug]; !dup {
			seenSlugs[slug] = struct{}{}
			return a, mat, sp, st, occ, candidate
		}
	}
}

func composeProductName(baseName, style, material, spec, qualifier, occasion string, tier int, occasions []string) string {
	base := fmt.Sprintf("%s — %s, %s, %s, %s", baseName, style, material, spec, qualifier)
	if tier == 0 {
		return base
	}
	occCount := len(occasions)
	if occCount > 0 && tier <= occCount {
		return fmt.Sprintf("%s cho %s", base, occasions[tier-1])
	}
	extraIdx := tier - occCount - 1
	tier1 := extraTierQualifiers[extraIdx%len(extraTierQualifiers)]
	subTier := extraIdx / len(extraTierQualifiers)
	if subTier == 0 {
		return fmt.Sprintf("%s, %s cho %s", base, tier1, occasion)
	}
	return fmt.Sprintf("%s, %s đợt %d", base, tier1, subTier+1)
}

// productSlug mirrors services/product/internal/server/server.go (truncateSlug + normalizeSlug).
func productSlug(name string) string {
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
	if len(s) <= maxProductSlugLen {
		return s
	}
	if s[maxProductSlugLen] == '-' {
		return strings.TrimRight(s[:maxProductSlugLen], "-")
	}
	cut := s[:maxProductSlugLen]
	if idx := strings.LastIndexByte(cut, '-'); idx > 0 {
		return strings.TrimRight(cut[:idx], "-")
	}
	return strings.TrimRight(cut, "-")
}

func pickCoprimeStride(rng *rand.Rand, n int) int {
	if n <= 2 {
		return 1
	}
	cand := 1 + rng.IntN(n-1)
	if cand%2 == 0 && n%2 == 0 {
		cand++
	}
	for step := 0; step < n; step++ {
		v := ((cand + step - 1) % (n - 1)) + 1
		if gcd(v, n) == 1 {
			return v
		}
	}
	return 1
}

func randomPriceVND(rng *rand.Rand, minVND, maxVND int64) int64 {
	if minVND < MinPriceVND {
		minVND = MinPriceVND
	}
	if maxVND > MaxPriceVND {
		maxVND = MaxPriceVND
	}
	if maxVND <= minVND {
		return (minVND / PriceStep) * PriceStep
	}
	minSteps := minVND / PriceStep
	maxSteps := maxVND / PriceStep
	steps := minSteps + rng.Int64N(maxSteps-minSteps+1)
	return steps * PriceStep
}

func gcd(a, b int) int {
	for b != 0 {
		a, b = b, a%b
	}
	if a <= 0 {
		return 1
	}
	return a
}

func lcm(a, b int) int {
	if a <= 0 || b <= 0 {
		return 1
	}
	return (a / gcd(a, b)) * b
}

func shortShopCode(shop ShopTarget, fallbackIdx int) string {
	src := strings.ToUpper(strings.TrimSpace(shop.Slug))
	if src == "" {
		src = strings.ToUpper(strings.TrimSpace(shop.ID))
	}
	src = strings.TrimPrefix(src, "SHOP-")
	var b strings.Builder
	for _, r := range src {
		if (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
			if b.Len() >= 4 {
				break
			}
		}
	}
	if b.Len() == 0 {
		return fmt.Sprintf("S%02d", fallbackIdx+1)
	}
	return b.String()
}
