package grpcserver

import (
	"context"
	"io"
	"log/slog"
	"testing"

	shippingv1 "github.com/nexusmart/core/gen/go/nexusmart/shipping/v1"
	"github.com/nexusmart/core/services/shipping/internal/address"
	"github.com/nexusmart/core/services/shipping/internal/carrier"
	"github.com/nexusmart/core/services/shipping/internal/service"
)

func TestMapLegacyAddress_V2ProtoContract(t *testing.T) {
	repo := newStubRepo()
	agg := carrier.NewAggregator(slog.New(slog.NewTextHandler(io.Discard, nil)))
	svc := service.NewShippingService(repo, agg, nil, nil, slog.New(slog.NewTextHandler(io.Discard, nil)))
	srv := New(svc)
	ctx := context.Background()

	// 1. Exact 1:1 fixed NSO ward: Linh Trung -> 26800 (Phường Linh Xuân)
	exact, err := srv.MapLegacyAddress(ctx, &shippingv1.MapLegacyAddressRequest{
		LegacyProvince: "Thành phố Hồ Chí Minh",
		LegacyDistrict: "Thành phố Thủ Đức",
		LegacyWard:     "Phường Linh Trung",
	})
	if err != nil {
		t.Fatalf("MapLegacyAddress(Linh Trung) error: %v", err)
	}
	if !exact.GetFound() || exact.GetAmbiguous() || exact.GetMatchLevel() != address.MatchLevelWard ||
		exact.GetProvinceCode() != "79" || exact.GetWardCode() != "26800" || len(exact.GetCandidates()) != 1 {
		t.Fatalf("unexpected exact response: %+v", exact)
	}

	// 2. 5-way population split: Phường Đại Mỗ -> found=false, ambiguous=true, 5 candidates
	split, err := srv.MapLegacyAddress(ctx, &shippingv1.MapLegacyAddressRequest{
		LegacyProvince: "Thành phố Hà Nội",
		LegacyDistrict: "Quận Nam Từ Liêm",
		LegacyWard:     "Phường Đại Mỗ",
	})
	if err != nil {
		t.Fatalf("MapLegacyAddress(Dai Mo) error: %v", err)
	}
	if split.GetFound() || !split.GetAmbiguous() || split.GetMatchLevel() != address.MatchLevelWard ||
		split.GetProvinceCode() != "01" || split.GetWardCode() != "" || len(split.GetCandidates()) != 5 {
		t.Fatalf("unexpected split response: %+v", split)
	}
	for _, c := range split.GetCandidates() {
		if c.GetIsDefault() || c.GetMergeScope() != address.MergeScopePartial || c.GetLegacyDistrict() != "Quận Nam Từ Liêm" {
			t.Fatalf("unexpected split candidate: %+v", c)
		}
	}

	// 3. PARTIAL_ALL_POP: Xã Thống Nhất (Gia Lộc, Hải Dương) -> found=true default 11020 + secondary 11002
	allPop, err := srv.MapLegacyAddress(ctx, &shippingv1.MapLegacyAddressRequest{
		LegacyProvince: "Tỉnh Hải Dương",
		LegacyDistrict: "Huyện Gia Lộc",
		LegacyWard:     "Xã Thống Nhất",
	})
	if err != nil {
		t.Fatalf("MapLegacyAddress(Thong Nhat) error: %v", err)
	}
	if !allPop.GetFound() || allPop.GetAmbiguous() || allPop.GetWardCode() != "11020" || len(allPop.GetCandidates()) != 2 {
		t.Fatalf("unexpected PARTIAL_ALL_POP response: %+v", allPop)
	}
	if !allPop.GetCandidates()[0].GetIsDefault() || allPop.GetCandidates()[1].GetIsDefault() ||
		allPop.GetCandidates()[1].GetWardCode() != "11002" {
		t.Fatalf("unexpected PARTIAL_ALL_POP candidates: %+v", allPop.GetCandidates())
	}

	// 4. Missing legacy_district homonym: TP.HCM / "" / Phường 1 -> ambiguous with legacy_district populated
	homonym, err := srv.MapLegacyAddress(ctx, &shippingv1.MapLegacyAddressRequest{
		LegacyProvince: "TP.HCM",
		LegacyWard:     "Phường 1",
	})
	if err != nil {
		t.Fatalf("MapLegacyAddress(TP.HCM Phuong 1) error: %v", err)
	}
	if homonym.GetFound() || !homonym.GetAmbiguous() || homonym.GetMatchLevel() != address.MatchLevelWard || len(homonym.GetCandidates()) < 5 {
		t.Fatalf("unexpected homonym response: %+v", homonym)
	}
	for _, c := range homonym.GetCandidates() {
		if c.GetLegacyDistrict() == "" {
			t.Fatalf("homonym candidate missing legacy_district: %+v", c)
		}
	}

	// 5. Pre-2025 dissolved ward: Phường Hải Châu 1 -> found=false, ambiguous=false, match_level=province
	dissolved, err := srv.MapLegacyAddress(ctx, &shippingv1.MapLegacyAddressRequest{
		LegacyProvince: "Thành phố Đà Nẵng",
		LegacyDistrict: "Quận Hải Châu",
		LegacyWard:     "Phường Hải Châu 1",
	})
	if err != nil {
		t.Fatalf("MapLegacyAddress(Hai Chau 1) error: %v", err)
	}
	if dissolved.GetFound() || dissolved.GetAmbiguous() || dissolved.GetMatchLevel() != address.MatchLevelProvince ||
		dissolved.GetProvinceCode() != "48" || dissolved.GetWardCode() != "" {
		t.Fatalf("unexpected dissolved ward response: %+v", dissolved)
	}
}
