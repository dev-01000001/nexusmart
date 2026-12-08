package router

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	shippingv1 "github.com/nexusmart/core/gen/go/nexusmart/shipping/v1"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/pkg/common/logger"
	"github.com/nexusmart/core/services/gateway/internal/clients"
	"google.golang.org/grpc"
)

type mapLegacyShippingClient struct {
	shippingv1.ShippingServiceClient
	lastReq *shippingv1.MapLegacyAddressRequest
	resp    *shippingv1.MapLegacyAddressResponse
	err     error
}

func (c *mapLegacyShippingClient) MapLegacyAddress(_ context.Context, in *shippingv1.MapLegacyAddressRequest, _ ...grpc.CallOption) (*shippingv1.MapLegacyAddressResponse, error) {
	c.lastReq = in
	if c.err != nil {
		return nil, c.err
	}
	return c.resp, nil
}

func TestUCSHIP01_GatewayMapLegacyAddress(t *testing.T) {
	authMgr, err := authtest.NewManager("ship01-gateway-secret", 15*time.Minute)
	if err != nil {
		t.Fatalf("auth.NewManager: %v", err)
	}
	shippingClient := &mapLegacyShippingClient{}
	h := New(Dependencies{
		ServiceName: "gateway-ship01-test",
		AuthManager: authMgr,
		Clients: &clients.Clients{
			Shipping: shippingClient,
			Timeout:  5 * time.Second,
		},
		Logger: logger.New("gateway-test", logger.WithWriter(io.Discard)),
	})

	doPost := func(body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/api/v1/shipping/addresses/map-legacy", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	type candidateJSON struct {
		ProvinceCode       string `json:"province_code"`
		ProvinceName       string `json:"province_name"`
		WardCode           string `json:"ward_code"`
		WardName           string `json:"ward_name"`
		LegacyProvince     string `json:"legacy_province"`
		LegacyDistrict     string `json:"legacy_district"`
		LegacyWard         string `json:"legacy_ward"`
		LegacyProvinceCode string `json:"legacy_province_code"`
		LegacyDistrictCode string `json:"legacy_district_code"`
		LegacyWardCode     string `json:"legacy_ward_code"`
		MergeScope         string `json:"merge_scope"`
		IsDefault          bool   `json:"is_default"`
	}
	type mapLegacyRespJSON struct {
		Found              bool            `json:"found"`
		ProvinceCode       string          `json:"province_code"`
		ProvinceName       string          `json:"province_name"`
		WardCode           string          `json:"ward_code"`
		WardName           string          `json:"ward_name"`
		LegacyProvinceCode string          `json:"legacy_province_code"`
		LegacyDistrictCode string          `json:"legacy_district_code"`
		LegacyWardCode     string          `json:"legacy_ward_code"`
		Ambiguous          bool            `json:"ambiguous"`
		MatchLevel         string          `json:"match_level"`
		Candidates         []candidateJSON `json:"candidates"`
	}

	t.Run("exact 1:1 ward match preserves 8 legacy fields and exposes match_level and candidate", func(t *testing.T) {
		shippingClient.resp = &shippingv1.MapLegacyAddressResponse{
			Found:              true,
			ProvinceCode:       "79",
			ProvinceName:       "Thành phố Hồ Chí Minh",
			WardCode:           "26800",
			WardName:           "Phường Linh Xuân",
			LegacyProvinceCode: "79",
			LegacyDistrictCode: "769",
			LegacyWardCode:     "26800",
			Ambiguous:          false,
			MatchLevel:         "ward",
			Candidates: []*shippingv1.LegacyCandidate{
				{
					ProvinceCode:       "79",
					ProvinceName:       "Thành phố Hồ Chí Minh",
					WardCode:           "26800",
					WardName:           "Phường Linh Xuân",
					LegacyProvince:     "Thành phố Hồ Chí Minh",
					LegacyDistrict:     "Thành phố Thủ Đức",
					LegacyWard:         "Phường Linh Trung",
					LegacyProvinceCode: "79",
					LegacyDistrictCode: "769",
					LegacyWardCode:     "26800",
					MergeScope:         "FULL",
					IsDefault:          true,
				},
			},
		}

		rec := doPost(`{"legacy_province":"Thành phố Hồ Chí Minh","legacy_district":"Thành phố Thủ Đức","legacy_ward":"Phường Linh Trung"}`)
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200 body=%s", rec.Code, rec.Body.String())
		}
		if shippingClient.lastReq.GetLegacyWard() != "Phường Linh Trung" {
			t.Fatalf("forwarded request = %+v", shippingClient.lastReq)
		}

		var got mapLegacyRespJSON
		if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
			t.Fatalf("decode json: %v", err)
		}
		if !got.Found || got.Ambiguous || got.MatchLevel != "ward" ||
			got.ProvinceCode != "79" || got.ProvinceName != "Thành phố Hồ Chí Minh" ||
			got.WardCode != "26800" || got.WardName != "Phường Linh Xuân" ||
			got.LegacyProvinceCode != "79" || got.LegacyDistrictCode != "769" || got.LegacyWardCode != "26800" {
			t.Fatalf("unexpected 1:1 response: %+v", got)
		}
		if len(got.Candidates) != 1 {
			t.Fatalf("candidates len = %d, want 1", len(got.Candidates))
		}
		c := got.Candidates[0]
		if c.ProvinceCode != "79" || c.ProvinceName != "Thành phố Hồ Chí Minh" ||
			c.WardCode != "26800" || c.WardName != "Phường Linh Xuân" ||
			c.LegacyProvince != "Thành phố Hồ Chí Minh" || c.LegacyDistrict != "Thành phố Thủ Đức" ||
			c.LegacyWard != "Phường Linh Trung" || c.LegacyProvinceCode != "79" ||
			c.LegacyDistrictCode != "769" || c.LegacyWardCode != "26800" ||
			c.MergeScope != "FULL" || !c.IsDefault {
			t.Fatalf("unexpected 1:1 candidate fields: %+v", c)
		}
	})

	t.Run("population split returns ambiguous true with multiple candidates", func(t *testing.T) {
		shippingClient.resp = &shippingv1.MapLegacyAddressResponse{
			Found:              false,
			ProvinceCode:       "01",
			ProvinceName:       "Thành phố Hà Nội",
			LegacyProvinceCode: "01",
			LegacyDistrictCode: "019",
			LegacyWardCode:     "00634",
			Ambiguous:          true,
			MatchLevel:         "ward",
			Candidates: []*shippingv1.LegacyCandidate{
				{
					ProvinceCode:       "01",
					ProvinceName:       "Thành phố Hà Nội",
					WardCode:           "00622",
					WardName:           "Phường Từ Liêm",
					LegacyProvince:     "Thành phố Hà Nội",
					LegacyDistrict:     "Quận Nam Từ Liêm",
					LegacyWard:         "Phường Đại Mỗ",
					LegacyProvinceCode: "01",
					LegacyDistrictCode: "019",
					LegacyWardCode:     "00634",
					MergeScope:         "PARTIAL",
					IsDefault:          false,
				},
				{
					ProvinceCode:       "01",
					ProvinceName:       "Thành phố Hà Nội",
					WardCode:           "00634",
					WardName:           "Phường Đại Mỗ",
					LegacyProvince:     "Thành phố Hà Nội",
					LegacyDistrict:     "Quận Nam Từ Liêm",
					LegacyWard:         "Phường Đại Mỗ",
					LegacyProvinceCode: "01",
					LegacyDistrictCode: "019",
					LegacyWardCode:     "00634",
					MergeScope:         "PARTIAL",
					IsDefault:          false,
				},
			},
		}

		rec := doPost(`{"legacy_province":"Thành phố Hà Nội","legacy_district":"Quận Nam Từ Liêm","legacy_ward":"Phường Đại Mỗ"}`)
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200 body=%s", rec.Code, rec.Body.String())
		}

		var got mapLegacyRespJSON
		if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
			t.Fatalf("decode json: %v", err)
		}
		if got.Found || !got.Ambiguous || got.MatchLevel != "ward" ||
			got.ProvinceCode != "01" || got.WardCode != "" || got.LegacyWardCode != "00634" {
			t.Fatalf("unexpected split response: %+v", got)
		}
		if len(got.Candidates) != 2 {
			t.Fatalf("candidates len = %d, want 2", len(got.Candidates))
		}
		if got.Candidates[0].WardCode != "00622" || got.Candidates[1].WardCode != "00634" ||
			got.Candidates[0].MergeScope != "PARTIAL" || got.Candidates[0].IsDefault ||
			got.Candidates[0].LegacyDistrict != "Quận Nam Từ Liêm" {
			t.Fatalf("unexpected split candidates: %+v", got.Candidates)
		}
	})

	t.Run("pre-2025 dissolved ward returns match_level province and non-null empty candidates array", func(t *testing.T) {
		shippingClient.resp = &shippingv1.MapLegacyAddressResponse{
			Found:              false,
			ProvinceCode:       "48",
			ProvinceName:       "Thành phố Đà Nẵng",
			LegacyProvinceCode: "48",
			Ambiguous:          false,
			MatchLevel:         "province",
			Candidates:         nil,
		}

		rec := doPost(`{"legacy_province":"Thành phố Đà Nẵng","legacy_district":"","legacy_ward":"Phường Hải Châu 1"}`)
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200 body=%s", rec.Code, rec.Body.String())
		}

		var raw map[string]json.RawMessage
		if err := json.Unmarshal(rec.Body.Bytes(), &raw); err != nil {
			t.Fatalf("decode raw json: %v", err)
		}
		if string(raw["candidates"]) != "[]" {
			t.Fatalf("expected JSON empty array [] for candidates, got %s", string(raw["candidates"]))
		}

		var got mapLegacyRespJSON
		if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
			t.Fatalf("decode json: %v", err)
		}
		if got.Found || got.Ambiguous || got.MatchLevel != "province" ||
			got.ProvinceCode != "48" || got.ProvinceName != "Thành phố Đà Nẵng" ||
			got.WardCode != "" || got.LegacyProvinceCode != "48" || len(got.Candidates) != 0 {
			t.Fatalf("unexpected dissolved response: %+v", got)
		}
	})
}
