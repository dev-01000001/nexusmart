package address

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"sort"
	"strings"
	"unicode"

	"golang.org/x/text/runes"
	"golang.org/x/text/transform"
	"golang.org/x/text/unicode/norm"
)

const (
	RegionNorth   = "north"
	RegionCentral = "central"
	RegionSouth   = "south"

	MergeScopeFull            = "FULL"
	MergeScopePartialAllPop   = "PARTIAL_ALL_POP"
	MergeScopePartialLandOnly = "PARTIAL_LAND_ONLY"
	MergeScopePartial         = "PARTIAL"
	MergeScopeProvinceDefault = "PROVINCE_DEFAULT"

	MatchLevelProvince = "province"
	MatchLevelDistrict = "district"
	MatchLevelWard     = "ward"
)

//go:embed data/vn_admin_2025.json.gz
var embeddedCatalogGZ []byte

//go:embed data/vn_legacy_mappings_2025.json.gz
var embeddedLegacyMappingsGZ []byte

// Province represents one of the 34 provincial-level administrative units of Vietnam.
type Province struct {
	Code          string
	Name          string
	Region        string
	GHNProvinceID int
}

// Ward represents a 2-level ward/commune/special zone belonging to a Province, along with carrier & COD metadata.
type Ward struct {
	Code          string
	ProvinceCode  string
	Name          string
	GHNDistrictID int
	GHNWardCode   string
	CODSupported  bool
	IsActive      bool
}

// LegacyMapping maps a legacy 3-level (63-province / district / ward) address to the new 2-level structure.
type LegacyMapping struct {
	LegacyProvince     string
	LegacyDistrict     string
	LegacyWard         string
	ProvinceCode       string
	WardCode           string
	LegacyProvinceCode string
	LegacyDistrictCode string
	LegacyWardCode     string
	MergeScope         string
	IsDefaultTarget    bool
}

// LegacyCandidate represents one candidate new 2-level administrative target for a legacy address lookup.
type LegacyCandidate struct {
	ProvinceCode       string
	ProvinceName       string
	WardCode           string
	WardName           string
	LegacyProvince     string
	LegacyDistrict     string
	LegacyWard         string
	LegacyProvinceCode string
	LegacyDistrictCode string
	LegacyWardCode     string
	MergeScope         string
	IsDefault          bool
}

// LegacyMatch is the resolved result for MapLegacyAddress.
type LegacyMatch struct {
	Found              bool
	ProvinceCode       string
	ProvinceName       string
	WardCode           string
	WardName           string
	LegacyProvinceCode string
	LegacyDistrictCode string
	LegacyWardCode     string
	Ambiguous          bool
	MatchLevel         string
	Candidates         []LegacyCandidate
}

type embeddedCatalogPayload struct {
	Provinces []struct {
		Code          string `json:"code"`
		Name          string `json:"name"`
		Region        string `json:"region"`
		GHNProvinceID int    `json:"ghn_province_id"`
	} `json:"provinces"`
	Wards []struct {
		Code          string `json:"code"`
		ProvinceCode  string `json:"province_code"`
		Name          string `json:"name"`
		GHNDistrictID int    `json:"ghn_district_id"`
		GHNWardCode   string `json:"ghn_ward_code"`
		CODSupported  bool   `json:"cod_supported"`
	} `json:"wards"`
}

type embeddedLegacyPayload struct {
	Mappings []struct {
		LegacyProvince     string `json:"legacy_province"`
		LegacyDistrict     string `json:"legacy_district"`
		LegacyWard         string `json:"legacy_ward"`
		ProvinceCode       string `json:"province_code"`
		WardCode           string `json:"ward_code"`
		LegacyProvinceCode string `json:"legacy_province_code"`
		LegacyDistrictCode string `json:"legacy_district_code"`
		LegacyWardCode     string `json:"legacy_ward_code"`
		MergeScope         string `json:"merge_scope"`
		IsDefaultTarget    bool   `json:"is_default_target"`
	} `json:"mappings"`
}

var (
	vietnamProvinces []Province
	vietnamWards     []Ward
	legacyMappings   []LegacyMapping
	provinceByCode   map[string]Province
	wardByCode       map[string]Ward
	provinceRegions  map[string]string
	provinceNames    map[string]string
	wardNames        map[string]string
	legacyByProvNorm map[string][]LegacyMapping
	legacyByWardCode map[string][]LegacyMapping
	catalogChecksum  string
)

func decompressEmbedded(name string, gz []byte) []byte {
	gzr, err := gzip.NewReader(bytes.NewReader(gz))
	if err != nil {
		panic(fmt.Sprintf("address: open embedded %s: %v", name, err))
	}
	raw, err := io.ReadAll(gzr)
	_ = gzr.Close()
	if err != nil {
		panic(fmt.Sprintf("address: decompress embedded %s: %v", name, err))
	}
	return raw
}

func init() {
	rawCatalogJSON := decompressEmbedded("vn_admin_2025.json.gz", embeddedCatalogGZ)
	var payload embeddedCatalogPayload
	if err := json.Unmarshal(rawCatalogJSON, &payload); err != nil {
		panic(fmt.Sprintf("address: unmarshal embedded vn_admin_2025.json.gz: %v", err))
	}

	vietnamProvinces = make([]Province, len(payload.Provinces))
	provinceByCode = make(map[string]Province, len(payload.Provinces))
	provinceRegions = make(map[string]string, len(payload.Provinces))
	provinceNames = make(map[string]string, len(payload.Provinces))
	for i, p := range payload.Provinces {
		prov := Province{
			Code:          p.Code,
			Name:          p.Name,
			Region:        p.Region,
			GHNProvinceID: p.GHNProvinceID,
		}
		vietnamProvinces[i] = prov
		provinceByCode[p.Code] = prov
		provinceRegions[p.Code] = p.Region
		provinceNames[p.Code] = p.Name
	}

	vietnamWards = make([]Ward, len(payload.Wards))
	wardByCode = make(map[string]Ward, len(payload.Wards))
	wardNames = make(map[string]string, len(payload.Wards))
	for i, w := range payload.Wards {
		ward := Ward{
			Code:          w.Code,
			ProvinceCode:  w.ProvinceCode,
			Name:          w.Name,
			GHNDistrictID: w.GHNDistrictID,
			GHNWardCode:   w.GHNWardCode,
			CODSupported:  w.CODSupported,
			IsActive:      true,
		}
		vietnamWards[i] = ward
		wardByCode[w.Code] = ward
		wardNames[w.Code] = w.Name
	}

	rawLegacyJSON := decompressEmbedded("vn_legacy_mappings_2025.json.gz", embeddedLegacyMappingsGZ)
	var legacyPayload embeddedLegacyPayload
	if err := json.Unmarshal(rawLegacyJSON, &legacyPayload); err != nil {
		panic(fmt.Sprintf("address: unmarshal embedded vn_legacy_mappings_2025.json.gz: %v", err))
	}

	legacyMappings = make([]LegacyMapping, len(legacyPayload.Mappings))
	legacyByProvNorm = make(map[string][]LegacyMapping, 63)
	legacyByWardCode = make(map[string][]LegacyMapping, len(payload.Wards))
	for i, m := range legacyPayload.Mappings {
		row := LegacyMapping{
			LegacyProvince:     m.LegacyProvince,
			LegacyDistrict:     m.LegacyDistrict,
			LegacyWard:         m.LegacyWard,
			ProvinceCode:       m.ProvinceCode,
			WardCode:           m.WardCode,
			LegacyProvinceCode: m.LegacyProvinceCode,
			LegacyDistrictCode: m.LegacyDistrictCode,
			LegacyWardCode:     m.LegacyWardCode,
			MergeScope:         m.MergeScope,
			IsDefaultTarget:    m.IsDefaultTarget,
		}
		legacyMappings[i] = row
		pNorm := NormalizeProvinceName(row.LegacyProvince)
		legacyByProvNorm[pNorm] = append(legacyByProvNorm[pNorm], row)
		legacyByWardCode[row.WardCode] = append(legacyByWardCode[row.WardCode], row)
	}

	// Deterministic SHA256 over embedded 2-level catalog + nationwide legacy mappings so any update
	// triggers PGStore re-seed, while unchanged restarts skip upsert entirely (E15, UC-SHIP01).
	h := sha256.New()
	_, _ = h.Write(rawCatalogJSON)
	_, _ = h.Write(rawLegacyJSON)
	catalogChecksum = hex.EncodeToString(h.Sum(nil))
}

// CatalogChecksum returns the deterministic SHA256 hex digest of the embedded address catalog and legacy mappings.
func CatalogChecksum() string {
	return catalogChecksum
}

// LegacyFallback holds reverse-mapped 3-level legacy province/district/ward metadata for a 2-level wardCode.
// External carriers such as GHTK and GHN that still require legacy district/ward fields can use this fallback (UC-SHIP01).
type LegacyFallback struct {
	Found              bool
	ProvinceCode       string
	ProvinceName       string
	WardCode           string
	WardName           string
	LegacyProvince     string
	LegacyDistrict     string
	LegacyWard         string
	LegacyProvinceCode string
	LegacyDistrictCode string
	LegacyWardCode     string
}

// Provinces returns all 34 Vietnam provinces and centrally-run municipalities.
func Provinces() []Province {
	out := make([]Province, len(vietnamProvinces))
	copy(out, vietnamProvinces)
	return out
}

// Wards returns all 3,321 official active wards/communes/special zones per Decision 19/2025/QD-TTg.
func Wards() []Ward {
	out := make([]Ward, len(vietnamWards))
	copy(out, vietnamWards)
	return out
}

// LegacyMappings returns all seeded legacy 63-province/district/ward mappings to the 34-province 2-level structure.
func LegacyMappings() []LegacyMapping {
	out := make([]LegacyMapping, len(legacyMappings))
	copy(out, legacyMappings)
	return out
}

// ProvinceByCode looks up a province by its 2-digit code.
func ProvinceByCode(provinceCode string) (Province, bool) {
	code := strings.TrimSpace(provinceCode)
	if code == "" {
		return Province{}, false
	}
	p, ok := provinceByCode[code]
	return p, ok
}

// ProvinceName returns the display name for a province code, or "" if unknown.
func ProvinceName(provinceCode string) string {
	return provinceNames[strings.TrimSpace(provinceCode)]
}

// WardByCode looks up a seeded ward by its code.
func WardByCode(wardCode string) (Ward, bool) {
	code := strings.TrimSpace(wardCode)
	if code == "" {
		return Ward{}, false
	}
	w, ok := wardByCode[code]
	return w, ok
}

// WardName returns the display name for a ward code, or "" if unknown.
func WardName(wardCode string) string {
	return wardNames[strings.TrimSpace(wardCode)]
}

func legacyFallbackRank(m LegacyMapping, wardCode string) int {
	if m.LegacyDistrict == "" {
		return 0
	}
	switch m.MergeScope {
	case MergeScopeFull:
		if m.LegacyWardCode == wardCode {
			return 6
		}
		if m.LegacyWard != "" {
			return 5
		}
		return 4 // island district (FULL, empty legacy_ward)
	case MergeScopePartialAllPop:
		return 3
	case MergeScopePartial:
		return 2
	case MergeScopePartialLandOnly:
		return 1
	default:
		if m.LegacyWard != "" {
			return 2
		}
		return 1
	}
}

// LookupLegacyFallback resolves the province/ward names and reverse legacy 3-level
// province/district/ward fallback for a 2-level wardCode, preferring FULL mappings
// (especially code-preserving legacy_ward_code == wardCode) over PARTIAL_ALL_POP and PARTIAL.
func LookupLegacyFallback(wardCode string) LegacyFallback {
	w, ok := WardByCode(wardCode)
	if !ok {
		return LegacyFallback{Found: false}
	}
	provName := ProvinceName(w.ProvinceCode)

	var (
		chosen      *LegacyMapping
		bestRank    = -1
		wardDefault *LegacyMapping
	)
	rows := legacyByWardCode[w.Code]
	for i := range rows {
		m := &rows[i]
		if m.LegacyDistrict == "" {
			if wardDefault == nil {
				wardDefault = m
			}
			continue
		}
		rank := legacyFallbackRank(*m, w.Code)
		if rank > bestRank {
			bestRank = rank
			chosen = m
		}
	}
	if chosen == nil {
		chosen = wardDefault
	}

	fb := LegacyFallback{
		Found:        true,
		ProvinceCode: w.ProvinceCode,
		ProvinceName: provName,
		WardCode:     w.Code,
		WardName:     w.Name,
	}
	if chosen != nil {
		fb.LegacyProvince = chosen.LegacyProvince
		fb.LegacyDistrict = chosen.LegacyDistrict
		fb.LegacyWard = chosen.LegacyWard
		fb.LegacyProvinceCode = chosen.LegacyProvinceCode
		fb.LegacyDistrictCode = chosen.LegacyDistrictCode
		fb.LegacyWardCode = chosen.LegacyWardCode
	}
	if fb.LegacyProvince == "" {
		fb.LegacyProvince = provName
	}
	if fb.LegacyDistrict == "" {
		fb.LegacyDistrict = w.Name
	}
	if fb.LegacyWard == "" {
		fb.LegacyWard = w.Name
	}
	return fb
}

// MapLegacyAddress maps a legacy 3-level (63-province / district / ward) address
// to the new 34-province 2-level administrative catalog using normalized matching
// and explicit disambiguation rules (UC-SHIP01).
func MapLegacyAddress(legacyProv, legacyDist, legacyWard string) LegacyMatch {
	pNorm := NormalizeProvinceName(legacyProv)
	if pNorm == "" {
		return LegacyMatch{Found: false}
	}
	return ResolveLegacyCandidates(legacyByProvNorm[pNorm], legacyProv, legacyDist, legacyWard)
}

// ResolveLegacyCandidates applies deterministic NSO legacy-to-new resolution rules over all
// candidate rows belonging to a matched legacy province. Shared between in-memory lookups and PGStore.
func ResolveLegacyCandidates(rows []LegacyMapping, legacyProv, legacyDist, legacyWard string) LegacyMatch {
	if len(rows) == 0 || NormalizeProvinceName(legacyProv) == "" {
		return LegacyMatch{Found: false}
	}

	var provDef *LegacyMapping
	for i := range rows {
		if rows[i].LegacyDistrict == "" && rows[i].LegacyWard == "" {
			provDef = &rows[i]
			break
		}
	}
	if provDef == nil {
		provDef = &rows[0]
	}

	dUnit, dNorm, dAcc := parseDistrict(legacyDist)
	dRaw := StripDiacritics(legacyDist)
	wUnit, wNorm, wAcc := parseWard(legacyWard)
	wRaw := StripDiacritics(legacyWard)

	// 1. Province-only lookup: return the province default mapping (backward-compatible).
	if dNorm == "" && wNorm == "" {
		return LegacyMatch{
			Found:              true,
			ProvinceCode:       provDef.ProvinceCode,
			ProvinceName:       ProvinceName(provDef.ProvinceCode),
			WardCode:           provDef.WardCode,
			WardName:           WardName(provDef.WardCode),
			LegacyProvinceCode: provDef.LegacyProvinceCode,
			MatchLevel:         MatchLevelProvince,
			Candidates:         []LegacyCandidate{toLegacyCandidate(*provDef, true)},
		}
	}

	// 2. Narrow to matched legacy district(s) when legacy_district was supplied.
	var distRows []LegacyMapping
	if dNorm != "" {
		distRows = filterDistrictRows(rows, legacyDist, dUnit, dNorm, dRaw, dAcc)
	}

	// 3. District-only lookup (legacy_ward empty).
	if wNorm == "" {
		if len(distRows) == 0 {
			return provinceOnlyFallback(*provDef, "", nil)
		}
		// Island district (1:1 FULL mapping with empty legacy_ward).
		if len(distRows) == 1 && distRows[0].LegacyWard == "" && distRows[0].MergeScope == MergeScopeFull {
			r := distRows[0]
			return LegacyMatch{
				Found:              true,
				ProvinceCode:       r.ProvinceCode,
				ProvinceName:       ProvinceName(r.ProvinceCode),
				WardCode:           r.WardCode,
				WardName:           WardName(r.WardCode),
				LegacyProvinceCode: r.LegacyProvinceCode,
				LegacyDistrictCode: r.LegacyDistrictCode,
				MatchLevel:         MatchLevelDistrict,
				Candidates:         []LegacyCandidate{toLegacyCandidate(r, true)},
			}
		}
		targets := distinctTargetCandidates(distRows)
		if len(targets) == 1 {
			c := targets[0]
			c.IsDefault = true
			return LegacyMatch{
				Found:              true,
				ProvinceCode:       c.ProvinceCode,
				ProvinceName:       c.ProvinceName,
				WardCode:           c.WardCode,
				WardName:           c.WardName,
				LegacyProvinceCode: c.LegacyProvinceCode,
				LegacyDistrictCode: uniformLegacyDistrictCode(distRows),
				MatchLevel:         MatchLevelDistrict,
				Candidates:         []LegacyCandidate{c},
			}
		}
		provCode := uniformTargetProvince(distRows, provDef.ProvinceCode)
		return LegacyMatch{
			Found:              false,
			ProvinceCode:       provCode,
			ProvinceName:       ProvinceName(provCode),
			LegacyProvinceCode: provDef.LegacyProvinceCode,
			LegacyDistrictCode: uniformLegacyDistrictCode(distRows),
			Ambiguous:          true,
			MatchLevel:         MatchLevelDistrict,
			Candidates:         targets,
		}
	}

	// 4. Ward-level lookup (with or without legacy_district).
	var pool []LegacyMapping
	if dNorm != "" {
		pool = distRows
	} else {
		pool = rows
	}

	wardRows := filterWardRows(pool, legacyWard, wUnit, wNorm, wRaw, wAcc)
	if len(wardRows) == 0 {
		// Pre-2025 dissolved ward or unmatched ward/district: return new province only
		// (found=false, match_level="province"), plus district-derived ward suggestions when district matched.
		var districtCandidates []LegacyCandidate
		var matchedDistCode string
		if len(distRows) > 0 {
			matchedDistCode = uniformLegacyDistrictCode(distRows)
			districtCandidates = distinctTargetCandidates(distRows)
		}
		return provinceOnlyFallback(*provDef, matchedDistCode, districtCandidates)
	}

	// Check how many distinct legacy_ward_codes matched.
	distinctLegacyWards := make(map[string]struct{}, len(wardRows))
	for _, r := range wardRows {
		distinctLegacyWards[r.LegacyWardCode] = struct{}{}
	}

	if len(distinctLegacyWards) == 1 {
		// 4a. Single legacy ward matched: FULL (1 target), PARTIAL_ALL_POP (default + land-only), or PARTIAL (2-5 split).
		if len(wardRows) == 1 {
			r := wardRows[0]
			return LegacyMatch{
				Found:              true,
				ProvinceCode:       r.ProvinceCode,
				ProvinceName:       ProvinceName(r.ProvinceCode),
				WardCode:           r.WardCode,
				WardName:           WardName(r.WardCode),
				LegacyProvinceCode: r.LegacyProvinceCode,
				LegacyDistrictCode: r.LegacyDistrictCode,
				LegacyWardCode:     r.LegacyWardCode,
				MatchLevel:         MatchLevelWard,
				Candidates:         []LegacyCandidate{toLegacyCandidate(r, true)},
			}
		}

		// Sort split targets deterministically: default target first (if any), then ward_code ASC.
		sorted := make([]LegacyMapping, len(wardRows))
		copy(sorted, wardRows)
		sort.Slice(sorted, func(i, j int) bool {
			if sorted[i].IsDefaultTarget != sorted[j].IsDefaultTarget {
				return sorted[i].IsDefaultTarget
			}
			return sorted[i].WardCode < sorted[j].WardCode
		})

		cands := make([]LegacyCandidate, len(sorted))
		for i, r := range sorted {
			cands[i] = toLegacyCandidate(r, r.IsDefaultTarget)
		}

		if sorted[0].IsDefaultTarget {
			// PARTIAL_ALL_POP: deterministic residential default + secondary land-only candidates.
			def := sorted[0]
			return LegacyMatch{
				Found:              true,
				ProvinceCode:       def.ProvinceCode,
				ProvinceName:       ProvinceName(def.ProvinceCode),
				WardCode:           def.WardCode,
				WardName:           WardName(def.WardCode),
				LegacyProvinceCode: def.LegacyProvinceCode,
				LegacyDistrictCode: def.LegacyDistrictCode,
				LegacyWardCode:     def.LegacyWardCode,
				Ambiguous:          false,
				MatchLevel:         MatchLevelWard,
				Candidates:         cands,
			}
		}

		// Population split (2-5 targets, no default): require explicit user choice.
		first := sorted[0]
		provCode := uniformTargetProvince(sorted, provDef.ProvinceCode)
		return LegacyMatch{
			Found:              false,
			ProvinceCode:       provCode,
			ProvinceName:       ProvinceName(provCode),
			LegacyProvinceCode: first.LegacyProvinceCode,
			LegacyDistrictCode: first.LegacyDistrictCode,
			LegacyWardCode:     first.LegacyWardCode,
			Ambiguous:          true,
			MatchLevel:         MatchLevelWard,
			Candidates:         cands,
		}
	}

	// 4b. Multiple distinct legacy wards matched (missing legacy_district or unaccented/typeless homonym).
	sorted := make([]LegacyMapping, len(wardRows))
	copy(sorted, wardRows)
	sort.Slice(sorted, func(i, j int) bool {
		if sorted[i].LegacyDistrictCode != sorted[j].LegacyDistrictCode {
			return sorted[i].LegacyDistrictCode < sorted[j].LegacyDistrictCode
		}
		if sorted[i].LegacyWardCode != sorted[j].LegacyWardCode {
			return sorted[i].LegacyWardCode < sorted[j].LegacyWardCode
		}
		return sorted[i].WardCode < sorted[j].WardCode
	})

	// If every matched homonym resolves to the exact same single target ward, it is unambiguous.
	firstTargetProv, firstTargetWard := sorted[0].ProvinceCode, sorted[0].WardCode
	singleTarget := true
	for _, r := range sorted[1:] {
		if r.ProvinceCode != firstTargetProv || r.WardCode != firstTargetWard {
			singleTarget = false
			break
		}
	}
	if singleTarget {
		rep := sorted[0]
		cands := make([]LegacyCandidate, len(sorted))
		for i, r := range sorted {
			cands[i] = toLegacyCandidate(r, i == 0)
		}
		return LegacyMatch{
			Found:              true,
			ProvinceCode:       rep.ProvinceCode,
			ProvinceName:       ProvinceName(rep.ProvinceCode),
			WardCode:           rep.WardCode,
			WardName:           WardName(rep.WardCode),
			LegacyProvinceCode: rep.LegacyProvinceCode,
			LegacyDistrictCode: uniformLegacyDistrictCode(sorted),
			MatchLevel:         MatchLevelWard,
			Candidates:         cands,
		}
	}

	cands := make([]LegacyCandidate, len(sorted))
	for i, r := range sorted {
		cands[i] = toLegacyCandidate(r, false)
	}
	provCode := uniformTargetProvince(sorted, provDef.ProvinceCode)
	return LegacyMatch{
		Found:              false,
		ProvinceCode:       provCode,
		ProvinceName:       ProvinceName(provCode),
		LegacyProvinceCode: provDef.LegacyProvinceCode,
		LegacyDistrictCode: uniformLegacyDistrictCode(sorted),
		Ambiguous:          true,
		MatchLevel:         MatchLevelWard,
		Candidates:         cands,
	}
}

func provinceOnlyFallback(provDef LegacyMapping, matchedDistCode string, districtCandidates []LegacyCandidate) LegacyMatch {
	return LegacyMatch{
		Found:              false,
		ProvinceCode:       provDef.ProvinceCode,
		ProvinceName:       ProvinceName(provDef.ProvinceCode),
		LegacyProvinceCode: provDef.LegacyProvinceCode,
		LegacyDistrictCode: matchedDistCode,
		Ambiguous:          false,
		MatchLevel:         MatchLevelProvince,
		Candidates:         districtCandidates,
	}
}

func toLegacyCandidate(m LegacyMapping, isDefault bool) LegacyCandidate {
	return LegacyCandidate{
		ProvinceCode:       m.ProvinceCode,
		ProvinceName:       ProvinceName(m.ProvinceCode),
		WardCode:           m.WardCode,
		WardName:           WardName(m.WardCode),
		LegacyProvince:     m.LegacyProvince,
		LegacyDistrict:     m.LegacyDistrict,
		LegacyWard:         m.LegacyWard,
		LegacyProvinceCode: m.LegacyProvinceCode,
		LegacyDistrictCode: m.LegacyDistrictCode,
		LegacyWardCode:     m.LegacyWardCode,
		MergeScope:         m.MergeScope,
		IsDefault:          isDefault,
	}
}

func filterDistrictRows(rows []LegacyMapping, rawInput, dUnit, dNorm, dRaw, dAcc string) []LegacyMapping {
	matchBy := func(want string) []LegacyMapping {
		var out []LegacyMapping
		for _, r := range rows {
			if r.LegacyDistrict == "" {
				continue
			}
			if NormalizeDistrictName(r.LegacyDistrict) == want {
				out = append(out, r)
			}
		}
		return out
	}

	matched := matchBy(dNorm)
	if len(matched) == 0 && dRaw != "" && dRaw != dNorm {
		matched = matchBy(dRaw)
	}
	if len(matched) <= 1 {
		return matched
	}

	// Disambiguate same-province district collisions (e.g. Huyện Kỳ Anh vs Thị xã Kỳ Anh).
	if countDistinctDistrictCodes(matched) > 1 && dUnit != "" {
		var narrowed []LegacyMapping
		for _, r := range matched {
			rUnit, _, _ := parseDistrict(r.LegacyDistrict)
			if rUnit == dUnit {
				narrowed = append(narrowed, r)
			}
		}
		if len(narrowed) > 0 {
			matched = narrowed
		}
	}
	if countDistinctDistrictCodes(matched) > 1 && hasVietnameseDiacritics(rawInput) {
		var narrowed []LegacyMapping
		for _, r := range matched {
			_, _, rAcc := parseDistrict(r.LegacyDistrict)
			if rAcc == dAcc {
				narrowed = append(narrowed, r)
			}
		}
		if len(narrowed) > 0 {
			matched = narrowed
		}
	}
	return matched
}

func filterWardRows(pool []LegacyMapping, rawInput, wUnit, wNorm, wRaw, wAcc string) []LegacyMapping {
	matchBy := func(want string) []LegacyMapping {
		var out []LegacyMapping
		for _, r := range pool {
			if r.LegacyWard == "" {
				continue
			}
			if NormalizeWardName(r.LegacyWard) == want {
				out = append(out, r)
			}
		}
		return out
	}

	matched := matchBy(wNorm)
	if len(matched) == 0 && wRaw != "" && wRaw != wNorm {
		matched = matchBy(wRaw)
	}
	if len(matched) <= 1 {
		return matched
	}

	// Prefer explicit unit type (e.g. Thị trấn Mường Tè vs Xã Mường Tè) before un-typed fallback.
	if countDistinctWardCodes(matched) > 1 && wUnit != "" {
		var narrowed []LegacyMapping
		for _, r := range matched {
			rUnit, _, _ := parseWard(r.LegacyWard)
			if rUnit == wUnit {
				narrowed = append(narrowed, r)
			}
		}
		if len(narrowed) > 0 {
			matched = narrowed
		}
	}

	// Prefer accented match when caller provided Vietnamese diacritics (e.g. Minh Quán vs Minh Quân).
	if countDistinctWardCodes(matched) > 1 && hasVietnameseDiacritics(rawInput) {
		var narrowed []LegacyMapping
		for _, r := range matched {
			_, _, rAcc := parseWard(r.LegacyWard)
			if rAcc == wAcc {
				narrowed = append(narrowed, r)
			}
		}
		if len(narrowed) > 0 {
			matched = narrowed
		}
	}
	return matched
}

func countDistinctDistrictCodes(rows []LegacyMapping) int {
	seen := make(map[string]struct{}, 2)
	for _, r := range rows {
		seen[r.LegacyDistrictCode] = struct{}{}
	}
	return len(seen)
}

func countDistinctWardCodes(rows []LegacyMapping) int {
	seen := make(map[string]struct{}, 4)
	for _, r := range rows {
		seen[r.LegacyWardCode] = struct{}{}
	}
	return len(seen)
}

func uniformLegacyDistrictCode(rows []LegacyMapping) string {
	if len(rows) == 0 {
		return ""
	}
	code := rows[0].LegacyDistrictCode
	for _, r := range rows[1:] {
		if r.LegacyDistrictCode != code {
			return ""
		}
	}
	return code
}

func uniformTargetProvince(rows []LegacyMapping, fallback string) string {
	if len(rows) == 0 {
		return fallback
	}
	code := rows[0].ProvinceCode
	for _, r := range rows[1:] {
		if r.ProvinceCode != code {
			return fallback
		}
	}
	return code
}

func distinctTargetCandidates(rows []LegacyMapping) []LegacyCandidate {
	byTarget := make(map[string]LegacyMapping, len(rows))
	for _, r := range rows {
		key := r.ProvinceCode + ":" + r.WardCode
		prev, ok := byTarget[key]
		if !ok || (r.IsDefaultTarget && !prev.IsDefaultTarget) {
			byTarget[key] = r
		}
	}
	out := make([]LegacyCandidate, 0, len(byTarget))
	for _, r := range byTarget {
		c := toLegacyCandidate(r, false)
		c.LegacyWard = ""
		c.LegacyWardCode = ""
		out = append(out, c)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].ProvinceCode != out[j].ProvinceCode {
			return out[i].ProvinceCode < out[j].ProvinceCode
		}
		return out[i].WardCode < out[j].WardCode
	})
	return out
}

// RegionOfProvince returns the macro-region (north, central, south) for a province code.
func RegionOfProvince(provinceCode string) string {
	if r, ok := provinceRegions[provinceCode]; ok {
		return r
	}
	return RegionCentral
}

// LookupProvinceName returns the official Vietnamese province name for code, or "" if unknown.
func LookupProvinceName(provinceCode string) string {
	return provinceNames[strings.TrimSpace(provinceCode)]
}

// LookupWardName returns the official Vietnamese ward name for code, or "" if unknown.
func LookupWardName(wardCode string) string {
	return wardNames[strings.TrimSpace(wardCode)]
}

var (
	punctReplacer = strings.NewReplacer(".", " ", "-", " ", ",", " ", "_", " ")

	// Normalize old-style and new-style Vietnamese tone placement to a single comparison form
	// (e.g. "hoà" <-> "hòa", "thuỷ" <-> "thủy").
	vietnameseToneReplacer = strings.NewReplacer(
		"oà", "òa", "oá", "óa", "oả", "ỏa", "oã", "õa", "oạ", "ọa",
		"oè", "òe", "oé", "óe", "oẻ", "ỏe", "oẽ", "õe", "oẹ", "ọe",
		"uỳ", "ùy", "uý", "úy", "uỷ", "ủy", "uỹ", "ũy", "uỵ", "ụy",
	)

	commonAliases = map[string]string{
		"hcm":      "ho chi minh",
		"tphcm":    "ho chi minh",
		"tp hcm":   "ho chi minh",
		"sai gon":  "ho chi minh",
		"saigon":   "ho chi minh",
		"hn":       "ha noi",
		"tp hn":    "ha noi",
		"dn":       "da nang",
		"tp dn":    "da nang",
		"hp":       "hai phong",
		"tp hp":    "hai phong",
		"ct":       "can tho",
		"tp ct":    "can tho",
		"brvt":     "ba ria vung tau",
		"br vt":    "ba ria vung tau",
		"tth":      "thua thien hue",
		"dac lac":  "dak lak",
		"dac nong": "dak nong",
	}

	provinceAliases = map[string]string{
		"hcm":            "ho chi minh",
		"tphcm":          "ho chi minh",
		"tp hcm":         "ho chi minh",
		"sai gon":        "ho chi minh",
		"saigon":         "ho chi minh",
		"hn":             "ha noi",
		"tp hn":          "ha noi",
		"dn":             "da nang",
		"tp dn":          "da nang",
		"hp":             "hai phong",
		"tp hp":          "hai phong",
		"ct":             "can tho",
		"tp ct":          "can tho",
		"brvt":           "ba ria vung tau",
		"br vt":          "ba ria vung tau",
		"tth":            "hue",
		"thua thien hue": "hue",
		"dac lac":        "dak lak",
		"dac nong":       "dak nong",
	}
)

type prefixSpec struct {
	prefix   string
	unitType string
}

var (
	provincePrefixes = []prefixSpec{
		{prefix: "thành phố ", unitType: "thanh_pho"},
		{prefix: "thanh pho ", unitType: "thanh_pho"},
		{prefix: "tp ", unitType: "thanh_pho"},
		{prefix: "tỉnh ", unitType: "tinh"},
		{prefix: "tinh ", unitType: "tinh"},
	}

	districtPrefixes = []prefixSpec{
		{prefix: "thành phố ", unitType: "thanh_pho"},
		{prefix: "thanh pho ", unitType: "thanh_pho"},
		{prefix: "tp ", unitType: "thanh_pho"},
		{prefix: "quận ", unitType: "quan"},
		{prefix: "quan ", unitType: "quan"},
		{prefix: "q ", unitType: "quan"},
		{prefix: "thị xã ", unitType: "thi_xa"},
		{prefix: "thi xa ", unitType: "thi_xa"},
		{prefix: "tx ", unitType: "thi_xa"},
		{prefix: "huyện ", unitType: "huyen"},
		{prefix: "huyen ", unitType: "huyen"},
		{prefix: "h ", unitType: "huyen"},
	}

	wardPrefixes = []prefixSpec{
		{prefix: "phường ", unitType: "phuong"},
		{prefix: "phuong ", unitType: "phuong"},
		{prefix: "p ", unitType: "phuong"},
		{prefix: "thị trấn ", unitType: "thi_tran"},
		{prefix: "thi tran ", unitType: "thi_tran"},
		{prefix: "tt ", unitType: "thi_tran"},
		{prefix: "xã ", unitType: "xa"},
		{prefix: "xa ", unitType: "xa"},
		{prefix: "đặc khu ", unitType: "dac_khu"},
		{prefix: "dac khu ", unitType: "dac_khu"},
	}

	allPrefixes = []prefixSpec{
		{prefix: "thành phố ", unitType: "thanh_pho"},
		{prefix: "thanh pho ", unitType: "thanh_pho"},
		{prefix: "tp ", unitType: "thanh_pho"},
		{prefix: "tỉnh ", unitType: "tinh"},
		{prefix: "tinh ", unitType: "tinh"},
		{prefix: "quận ", unitType: "quan"},
		{prefix: "quan ", unitType: "quan"},
		{prefix: "q ", unitType: "quan"},
		{prefix: "huyện ", unitType: "huyen"},
		{prefix: "huyen ", unitType: "huyen"},
		{prefix: "h ", unitType: "huyen"},
		{prefix: "thị xã ", unitType: "thi_xa"},
		{prefix: "thi xa ", unitType: "thi_xa"},
		{prefix: "tx ", unitType: "thi_xa"},
		{prefix: "phường ", unitType: "phuong"},
		{prefix: "phuong ", unitType: "phuong"},
		{prefix: "p ", unitType: "phuong"},
		{prefix: "xã ", unitType: "xa"},
		{prefix: "xa ", unitType: "xa"},
		{prefix: "thị trấn ", unitType: "thi_tran"},
		{prefix: "thi tran ", unitType: "thi_tran"},
		{prefix: "tt ", unitType: "thi_tran"},
		{prefix: "đặc khu ", unitType: "dac_khu"},
		{prefix: "dac khu ", unitType: "dac_khu"},
	}
)

func hasVietnameseDiacritics(input string) bool {
	for _, r := range input {
		if r > unicode.MaxASCII {
			return true
		}
	}
	return false
}

func normalizeAccentedText(input string) string {
	s := norm.NFC.String(strings.TrimSpace(strings.ToLower(input)))
	if s == "" {
		return ""
	}
	s = punctReplacer.Replace(s)
	s = strings.Join(strings.Fields(s), " ")
	return vietnameseToneReplacer.Replace(s)
}

func stripSinglePrefix(accented string, specs []prefixSpec) (unitType, core string) {
	for _, sp := range specs {
		if strings.HasPrefix(accented, sp.prefix) {
			trimmed := strings.TrimSpace(strings.TrimPrefix(accented, sp.prefix))
			if trimmed != "" {
				return sp.unitType, trimmed
			}
		}
	}
	return "", accented
}

func stripCompactNumericPrefix(s string, letter byte, unit string) (unitType, out string, matched bool) {
	if len(s) >= 2 && s[0] == letter && isAllASCIIDigits(s[1:]) {
		return unit, trimLeadingNumericZeros(s[1:]), true
	}
	return "", s, false
}

func isAllASCIIDigits(s string) bool {
	if s == "" {
		return false
	}
	for i := 0; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return true
}

func trimLeadingNumericZeros(s string) string {
	if !isAllASCIIDigits(s) {
		return s
	}
	trimmed := strings.TrimLeft(s, "0")
	if trimmed == "" {
		return "0"
	}
	return trimmed
}

// StripDiacritics lowercases input, removes Vietnamese diacritics/d-stroke, and collapses punctuation/whitespace.
// Suitable for accent-insensitive substring search (SHP-B8).
func StripDiacritics(input string) string {
	s := strings.TrimSpace(strings.ToLower(input))
	if s == "" {
		return ""
	}
	// Map Vietnamese d-stroke before NFD decomposition.
	s = strings.ReplaceAll(s, "đ", "d")
	s = strings.ReplaceAll(s, "Đ", "d")

	t := transform.Chain(norm.NFD, runes.Remove(runes.In(unicode.Mn)), norm.NFC)
	res, _, err := transform.String(t, s)
	if err == nil {
		s = res
	}

	s = punctReplacer.Replace(s)
	return strings.Join(strings.Fields(s), " ")
}

// NormalizeProvinceName normalizes a Vietnamese province/municipality name for legacy lookup,
// stripping at most one province-level prefix and resolving common aliases (including Thừa Thiên Huế -> hue).
func NormalizeProvinceName(input string) string {
	stripped := StripDiacritics(input)
	if stripped == "" {
		return ""
	}
	if mapped, ok := provinceAliases[stripped]; ok {
		return mapped
	}
	acc := normalizeAccentedText(input)
	_, coreAcc := stripSinglePrefix(acc, provincePrefixes)
	s := StripDiacritics(coreAcc)
	if mapped, ok := provinceAliases[s]; ok {
		return mapped
	}
	return s
}

func parseDistrict(input string) (unitType, nameNorm, accentedCore string) {
	acc := normalizeAccentedText(input)
	if acc == "" {
		return "", "", ""
	}
	unitType, accentedCore = stripSinglePrefix(acc, districtPrefixes)
	if unitType == "" {
		if u, digits, ok := stripCompactNumericPrefix(accentedCore, 'q', "quan"); ok {
			unitType = u
			accentedCore = digits
		}
	}
	accentedCore = trimLeadingNumericZeros(accentedCore)
	nameNorm = trimLeadingNumericZeros(StripDiacritics(accentedCore))
	return unitType, nameNorm, accentedCore
}

// NormalizeDistrictName normalizes a Vietnamese district-level name, stripping at most one district prefix.
func NormalizeDistrictName(input string) string {
	_, nameNorm, _ := parseDistrict(input)
	return nameNorm
}

func parseWard(input string) (unitType, nameNorm, accentedCore string) {
	acc := normalizeAccentedText(input)
	if acc == "" {
		return "", "", ""
	}
	unitType, accentedCore = stripSinglePrefix(acc, wardPrefixes)
	if unitType == "" {
		if u, digits, ok := stripCompactNumericPrefix(accentedCore, 'p', "phuong"); ok {
			unitType = u
			accentedCore = digits
		}
	}
	accentedCore = trimLeadingNumericZeros(accentedCore)
	nameNorm = trimLeadingNumericZeros(StripDiacritics(accentedCore))
	return unitType, nameNorm, accentedCore
}

// NormalizeWardName normalizes a Vietnamese ward/commune/township name, stripping at most one ward-level prefix.
func NormalizeWardName(input string) string {
	_, nameNorm, _ := parseWard(input)
	return nameNorm
}

// NormalizeName strips Vietnamese diacritics, lowercases, resolves common aliases, and strips at most one
// leading administrative prefix (never peeling nested prefixes such as "Thị trấn Phương Sơn" -> "son").
func NormalizeName(input string) string {
	stripped := StripDiacritics(input)
	if stripped == "" {
		return ""
	}
	if mapped, ok := commonAliases[stripped]; ok {
		return mapped
	}

	acc := normalizeAccentedText(input)
	unitType, coreAcc := stripSinglePrefix(acc, allPrefixes)
	if unitType == "" {
		if _, digits, ok := stripCompactNumericPrefix(coreAcc, 'q', "quan"); ok {
			coreAcc = digits
		} else if _, digits, ok := stripCompactNumericPrefix(coreAcc, 'p', "phuong"); ok {
			coreAcc = digits
		}
	}
	s := trimLeadingNumericZeros(StripDiacritics(coreAcc))
	if mapped, ok := commonAliases[s]; ok {
		return mapped
	}
	return s
}
