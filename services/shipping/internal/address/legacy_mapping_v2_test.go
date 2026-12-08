package address

import (
	"testing"
)

func TestLegacyMappingsV2_DatasetInvariants(t *testing.T) {
	rows := LegacyMappings()
	if len(rows) != 10633 {
		t.Fatalf("expected 10633 legacy mapping rows (10565 ward + 5 island + 63 province defaults), got %d", len(rows))
	}

	legacyProvs := make(map[string]bool)
	legacyDists := make(map[string]bool)
	legacyWards := make(map[string]bool)
	newProvs := make(map[string]bool)
	newWards := make(map[string]bool)
	islandCount := 0
	provDefaultCount := 0
	partialAllPopCount := 0

	for _, r := range rows {
		if r.LegacyProvinceCode != "" {
			legacyProvs[r.LegacyProvinceCode] = true
		}
		if r.LegacyDistrictCode != "" {
			legacyDists[r.LegacyDistrictCode] = true
		}
		if r.LegacyWardCode != "" {
			legacyWards[r.LegacyWardCode] = true
		}
		newProvs[r.ProvinceCode] = true
		newWards[r.WardCode] = true

		switch r.MergeScope {
		case MergeScopeProvinceDefault:
			provDefaultCount++
		case MergeScopePartialAllPop:
			partialAllPopCount++
			if !r.IsDefaultTarget {
				t.Fatalf("PARTIAL_ALL_POP row %+v must have IsDefaultTarget=true", r)
			}
		case MergeScopeFull:
			if r.LegacyDistrictCode != "" && r.LegacyWardCode == "" {
				islandCount++
			}
		}
	}

	if len(legacyProvs) != 63 {
		t.Fatalf("expected 63 legacy provinces, got %d", len(legacyProvs))
	}
	if len(legacyDists) != 696 {
		t.Fatalf("expected 696 legacy districts, got %d", len(legacyDists))
	}
	if len(legacyWards) != 10035 {
		t.Fatalf("expected 10035 legacy wards, got %d", len(legacyWards))
	}
	if islandCount != 5 {
		t.Fatalf("expected 5 island district mappings, got %d", islandCount)
	}
	if provDefaultCount != 63 {
		t.Fatalf("expected 63 province default rows, got %d", provDefaultCount)
	}
	if partialAllPopCount != 58 {
		t.Fatalf("expected 58 PARTIAL_ALL_POP rows, got %d", partialAllPopCount)
	}
	if len(newProvs) != 34 {
		t.Fatalf("expected 34 new provinces, got %d", len(newProvs))
	}
	if len(newWards) != 3321 {
		t.Fatalf("expected 3321 new wards covered, got %d", len(newWards))
	}
}

func TestLegacyMappingsV2_FixedPreviouslyWrongExamples(t *testing.T) {
	// These 3 examples were wrong in the old hardcoded 19-row stub in data.go:486,487,494.
	cases := []struct {
		name     string
		prov     string
		dist     string
		ward     string
		wantProv string
		wantWard string
		wantName string
	}{
		{
			name:     "Linh Trung -> Phuong Linh Xuan (26800, was 26824)",
			prov:     "Thành phố Hồ Chí Minh",
			dist:     "Thành phố Thủ Đức",
			ward:     "Phường Linh Trung",
			wantProv: "79",
			wantWard: "26800",
			wantName: "Phường Linh Xuân",
		},
		{
			name:     "Phuong 1 Binh Thanh -> Phuong Gia Dinh (26944, was 26929)",
			prov:     "TP.HCM",
			dist:     "Quận Bình Thạnh",
			ward:     "Phường 1",
			wantProv: "79",
			wantWard: "26944",
			wantName: "Phường Gia Định",
		},
		{
			name:     "Lang Thuong -> Phuong Lang (00199, was 00235)",
			prov:     "Thành phố Hà Nội",
			dist:     "Quận Đống Đa",
			ward:     "Phường Láng Thượng",
			wantProv: "01",
			wantWard: "00199",
			wantName: "Phường Láng",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			res := MapLegacyAddress(tc.prov, tc.dist, tc.ward)
			if !res.Found || res.Ambiguous || res.MatchLevel != MatchLevelWard {
				t.Fatalf("unexpected match flags: %+v", res)
			}
			if res.ProvinceCode != tc.wantProv || res.WardCode != tc.wantWard || res.WardName != tc.wantName {
				t.Fatalf("got (%s, %s, %q), want (%s, %s, %q)", res.ProvinceCode, res.WardCode, res.WardName, tc.wantProv, tc.wantWard, tc.wantName)
			}
			if len(res.Candidates) != 1 || !res.Candidates[0].IsDefault || res.Candidates[0].MergeScope != MergeScopeFull {
				t.Fatalf("unexpected candidates: %+v", res.Candidates)
			}
		})
	}
}

func TestLegacyMappingsV2_PopulationSplitAmbiguous(t *testing.T) {
	// 5-way split: Phường Đại Mỗ (00634), Quận Nam Từ Liêm, Hà Nội
	daiMo := MapLegacyAddress("Thành phố Hà Nội", "Quận Nam Từ Liêm", "Phường Đại Mỗ")
	if daiMo.Found || !daiMo.Ambiguous || daiMo.MatchLevel != MatchLevelWard {
		t.Fatalf("Dai Mo must be ambiguous ward split: %+v", daiMo)
	}
	if daiMo.ProvinceCode != "01" || daiMo.WardCode != "" || daiMo.LegacyWardCode != "00634" {
		t.Fatalf("unexpected Dai Mo top-level codes: %+v", daiMo)
	}
	wantDaiMoWards := []string{"00622", "00634", "00637", "09556", "09886"}
	if len(daiMo.Candidates) != len(wantDaiMoWards) {
		t.Fatalf("Dai Mo candidates len=%d, want %d: %+v", len(daiMo.Candidates), len(wantDaiMoWards), daiMo.Candidates)
	}
	for i, wantCode := range wantDaiMoWards {
		c := daiMo.Candidates[i]
		if c.WardCode != wantCode || c.IsDefault || c.MergeScope != MergeScopePartial || c.LegacyDistrict != "Quận Nam Từ Liêm" {
			t.Fatalf("Dai Mo candidate[%d] = %+v, want ward=%s partial non-default", i, c, wantCode)
		}
	}

	// 4-way split: Phường Điện Biên (00019), Quận Ba Đình, Hà Nội
	dienBien := MapLegacyAddress("HN", "Ba Dinh", "Dien Bien")
	if dienBien.Found || !dienBien.Ambiguous || dienBien.MatchLevel != MatchLevelWard || len(dienBien.Candidates) != 4 {
		t.Fatalf("Dien Bien must be 4-way ambiguous split: %+v", dienBien)
	}
}

func TestLegacyMappingsV2_PartialAllPopDefaultWithSecondaryCandidate(t *testing.T) {
	// Xã Thống Nhất (11008), Huyện Gia Lộc, Tỉnh Hải Dương -> default 11020 Xã Yết Kiêu (PARTIAL_ALL_POP) + 11002 Phường Thạch Khôi (PARTIAL_LAND_ONLY)
	res := MapLegacyAddress("Tỉnh Hải Dương", "Huyện Gia Lộc", "Xã Thống Nhất")
	if !res.Found || res.Ambiguous || res.MatchLevel != MatchLevelWard {
		t.Fatalf("PARTIAL_ALL_POP must return Found=true, Ambiguous=false: %+v", res)
	}
	if res.ProvinceCode != "31" || res.WardCode != "11020" || res.LegacyWardCode != "11008" {
		t.Fatalf("unexpected PARTIAL_ALL_POP default target: %+v", res)
	}
	if len(res.Candidates) != 2 {
		t.Fatalf("expected 2 candidates (default + land-only), got %d: %+v", len(res.Candidates), res.Candidates)
	}
	if res.Candidates[0].WardCode != "11020" || !res.Candidates[0].IsDefault || res.Candidates[0].MergeScope != MergeScopePartialAllPop {
		t.Fatalf("candidate[0] must be PARTIAL_ALL_POP default 11020, got %+v", res.Candidates[0])
	}
	if res.Candidates[1].WardCode != "11002" || res.Candidates[1].IsDefault || res.Candidates[1].MergeScope != MergeScopePartialLandOnly {
		t.Fatalf("candidate[1] must be PARTIAL_LAND_ONLY 11002, got %+v", res.Candidates[1])
	}
}

func TestLegacyMappingsV2_MissingDistrictAndHomonyms(t *testing.T) {
	// Missing district: "Phường 1" exists in many HCMC districts -> ambiguous with old district names.
	p1 := MapLegacyAddress("TP.HCM", "", "Phường 1")
	if p1.Found || !p1.Ambiguous || p1.MatchLevel != MatchLevelWard || p1.ProvinceCode != "79" || p1.WardCode != "" {
		t.Fatalf("TP.HCM missing-district Phuong 1 must be ambiguous: %+v", p1)
	}
	if len(p1.Candidates) < 5 {
		t.Fatalf("expected multiple district candidates for TP.HCM Phuong 1, got %d", len(p1.Candidates))
	}
	districts := make(map[string]bool)
	for _, c := range p1.Candidates {
		if c.LegacyDistrict == "" || c.LegacyDistrictCode == "" || c.IsDefault {
			t.Fatalf("candidate must include non-empty LegacyDistrict and IsDefault=false: %+v", c)
		}
		districts[c.LegacyDistrict] = true
	}
	if !districts["Quận Bình Thạnh"] {
		t.Fatalf("expected Quận Bình Thạnh among TP.HCM Phường 1 candidates, got %v", districts)
	}

	// Single-prefix stripping fix: Thị trấn Phương Sơn vs Xã Huyền Sơn (no longer collapsed to "son").
	if got := NormalizeName("Thị trấn Phương Sơn"); got != "phuong son" {
		t.Fatalf("NormalizeName(Thị trấn Phương Sơn) = %q, want phuong son", got)
	}
	if got := NormalizeName("Xã Huyền Sơn"); got != "huyen son" {
		t.Fatalf("NormalizeName(Xã Huyền Sơn) = %q, want huyen son", got)
	}
	pSon := MapLegacyAddress("Tỉnh Bắc Giang", "Huyện Lục Nam", "Thị trấn Phương Sơn")
	hSon := MapLegacyAddress("Tỉnh Bắc Giang", "Huyện Lục Nam", "Xã Huyền Sơn")
	if !pSon.Found || pSon.WardCode != "07444" {
		t.Fatalf("Thị trấn Phương Sơn = %+v, want 07444", pSon)
	}
	if !hSon.Found || hSon.WardCode != "07486" {
		t.Fatalf("Xã Huyền Sơn = %+v, want 07486", hSon)
	}

	// Same-district diacritic homonym: Xã Minh Quán vs Xã Minh Quân (Trấn Yên, Yên Bái).
	minhQuanSac := MapLegacyAddress("Tỉnh Yên Bái", "Huyện Trấn Yên", "Xã Minh Quán")
	minhQuanMu := MapLegacyAddress("Tỉnh Yên Bái", "Huyện Trấn Yên", "Xã Minh Quân")
	minhQuanASCII := MapLegacyAddress("Yen Bai", "Tran Yen", "Minh Quan")
	if !minhQuanSac.Found || minhQuanSac.WardCode != "04498" {
		t.Fatalf("Minh Quán = %+v, want 04498", minhQuanSac)
	}
	if !minhQuanMu.Found || minhQuanMu.WardCode != "04543" {
		t.Fatalf("Minh Quân = %+v, want 04543", minhQuanMu)
	}
	if minhQuanASCII.Found || !minhQuanASCII.Ambiguous || len(minhQuanASCII.Candidates) != 2 {
		t.Fatalf("unaccented Minh Quan must be ambiguous with 2 candidates: %+v", minhQuanASCII)
	}

	// Same-district unit-type homonym: Thị trấn Mường Tè vs Xã Mường Tè (Lai Châu).
	ttMT := MapLegacyAddress("Tỉnh Lai Châu", "Huyện Mường Tè", "Thị trấn Mường Tè")
	xaMT := MapLegacyAddress("Tỉnh Lai Châu", "Huyện Mường Tè", "Xã Mường Tè")
	bareMT := MapLegacyAddress("Tỉnh Lai Châu", "Huyện Mường Tè", "Mường Tè")
	if !ttMT.Found || ttMT.WardCode != "03433" {
		t.Fatalf("Thị trấn Mường Tè = %+v, want 03433", ttMT)
	}
	if !xaMT.Found || xaMT.WardCode != "03445" {
		t.Fatalf("Xã Mường Tè = %+v, want 03445", xaMT)
	}
	if bareMT.Found || !bareMT.Ambiguous || len(bareMT.Candidates) != 2 {
		t.Fatalf("typeless Mường Tè must be ambiguous with 2 candidates: %+v", bareMT)
	}

	// False-prefix core name when user omits prefix (accented and unaccented): Phương Mai / Xà Bang.
	pMaiAcc := MapLegacyAddress("Thành phố Hà Nội", "Quận Đống Đa", "Phương Mai")
	pMaiASCII := MapLegacyAddress("Ha Noi", "Dong Da", "Phuong Mai")
	if pMaiAcc.LegacyWardCode != "00232" || pMaiASCII.LegacyWardCode != "00232" {
		t.Fatalf("Phương Mai should match legacy ward 00232 both accented and unaccented: acc=%+v ascii=%+v", pMaiAcc, pMaiASCII)
	}
	xaBang := MapLegacyAddress("Bà Rịa - Vũng Tàu", "Huyện Châu Đức", "Xà Bang")
	if !xaBang.Found || xaBang.ProvinceCode != "79" {
		t.Fatalf("Xà Bang should resolve without stripping 'Xà ': %+v", xaBang)
	}
}

func TestLegacyMappingsV2_IslandDistrictsAndDissolvedPre2025Ward(t *testing.T) {
	// All 5 island districts resolve deterministically at district level (including erratum #4: Cồn Cỏ -> Quảng Trị).
	islands := []struct {
		prov, dist, wantProv, wantWard string
	}{
		{"Thành phố Hải Phòng", "Huyện Bạch Long Vĩ", "31", "11948"},
		{"Tỉnh Quảng Trị", "Huyện Cồn Cỏ", "44", "19742"},
		{"Thành phố Đà Nẵng", "Huyện Hoàng Sa", "48", "20333"},
		{"Tỉnh Quảng Ngãi", "Huyện Lý Sơn", "51", "21548"},
		{"Tỉnh Bà Rịa - Vũng Tàu", "Huyện Côn Đảo", "79", "26732"},
	}
	for _, tc := range islands {
		res := MapLegacyAddress(tc.prov, tc.dist, "")
		if !res.Found || res.Ambiguous || res.MatchLevel != MatchLevelDistrict || res.ProvinceCode != tc.wantProv || res.WardCode != tc.wantWard {
			t.Fatalf("island (%q, %q) = %+v, want prov=%s ward=%s district", tc.prov, tc.dist, res, tc.wantProv, tc.wantWard)
		}
	}

	// Pre-2025 dissolved ward: Phường Hải Châu 1 (dissolved 01/01/2025) in Quận Hải Châu, Đà Nẵng.
	hc1 := MapLegacyAddress("Thành phố Đà Nẵng", "Quận Hải Châu", "Phường Hải Châu 1")
	if hc1.Found || hc1.Ambiguous || hc1.MatchLevel != MatchLevelProvince || hc1.ProvinceCode != "48" || hc1.WardCode != "" {
		t.Fatalf("dissolved ward with valid district must return Found=false, MatchLevel=province, prov=48: %+v", hc1)
	}
	if hc1.LegacyDistrictCode != "492" || len(hc1.Candidates) == 0 {
		t.Fatalf("expected matched legacy_district_code=492 and district-derived ward suggestions for Hải Châu, got %+v", hc1)
	}

	// Dissolved ward without district -> province only, no candidates.
	hc1NoDist := MapLegacyAddress("Thành phố Đà Nẵng", "", "Phường Hải Châu 1")
	if hc1NoDist.Found || hc1NoDist.Ambiguous || hc1NoDist.MatchLevel != MatchLevelProvince ||
		hc1NoDist.ProvinceCode != "48" || hc1NoDist.WardCode != "" || len(hc1NoDist.Candidates) != 0 {
		t.Fatalf("dissolved ward without district must return province-only fallback: %+v", hc1NoDist)
	}
}

func TestLegacyMappingsV2_ReverseFallbackCoverage(t *testing.T) {
	// Every one of the 3,321 official wards must resolve a real reverse legacy district from NSO data.
	for _, w := range Wards() {
		fb := LookupLegacyFallback(w.Code)
		if !fb.Found || fb.ProvinceCode != w.ProvinceCode || fb.LegacyProvince == "" || fb.LegacyDistrict == "" {
			t.Fatalf("LookupLegacyFallback(%s %s) incomplete: %+v", w.Code, w.Name, fb)
		}
	}
}
