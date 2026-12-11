package carrier

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"
)

// TestUCSHIP01_GHNMasterDataFallback_Match verifies that an unmapped ward outside the 20 hardcoded
// overrides (e.g. ward 25750 Phường Phú Lợi / legacy Bình Dương -> TP Thủ Dầu Một -> Phường Phú Hòa)
// resolves via GHN Master Data (/master-data/province, /master-data/district, /master-data/ward),
// caches the result across calls, and succeeds for CalculateFee, CreateShipment, UpdateShipment, and SupportsPickup.
func TestUCSHIP01_GHNMasterDataFallback_Match(t *testing.T) {
	var provCalls, distCalls, wardCalls, feeCalls, createCalls, updateCalls atomic.Int32
	var gotCreateBody map[string]any
	var gotFeeBody map[string]any

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Token") != "valid-ghn-token" {
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = w.Write([]byte(`{"code":401,"message":"Unauthorized"}`))
			return
		}
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/master-data/province":
			provCalls.Add(1)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"code": 200, "message": "Success",
				"data": []map[string]any{
					{"ProvinceID": 202, "ProvinceName": "Hồ Chí Minh", "NameExtension": []string{"TP.HCM", "Hồ Chí Minh"}},
					{"ProvinceID": 205, "ProvinceName": "Bình Dương", "NameExtension": []string{"Bình Dương", "Tỉnh Bình Dương"}},
				},
			})
		case "/master-data/district":
			distCalls.Add(1)
			if r.URL.Query().Get("province_id") != "205" {
				_ = json.NewEncoder(w).Encode(map[string]any{"code": 200, "message": "Success", "data": []any{}})
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"code": 200, "message": "Success",
				"data": []map[string]any{
					{"DistrictID": 1538, "ProvinceID": 205, "DistrictName": "Thành phố Thủ Dầu Một", "NameExtension": []string{"Thủ Dầu Một"}},
					{"DistrictID": 1539, "ProvinceID": 205, "DistrictName": "Thành phố Dĩ An", "NameExtension": []string{"Dĩ An"}},
				},
			})
		case "/master-data/ward":
			wardCalls.Add(1)
			if r.URL.Query().Get("district_id") != "1538" {
				_ = json.NewEncoder(w).Encode(map[string]any{"code": 200, "message": "Success", "data": []any{}})
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"code": 200, "message": "Success",
				"data": []map[string]any{
					{"WardCode": "440105", "DistrictID": 1538, "WardName": "Phường Phú Hòa", "NameExtension": []string{"Phú Hòa"}},
					{"WardCode": "440106", "DistrictID": 1538, "WardName": "Phường Phú Lợi", "NameExtension": []string{"Phú Lợi"}},
				},
			})
		case "/v2/shipping-order/fee":
			feeCalls.Add(1)
			_ = json.NewDecoder(r.Body).Decode(&gotFeeBody)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"code": 200, "message": "Success",
				"data": map[string]any{"total": 28500},
			})
		case "/v2/shipping-order/create":
			createCalls.Add(1)
			_ = json.NewDecoder(r.Body).Decode(&gotCreateBody)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"code": 200, "message": "Success",
				"data": map[string]any{"order_code": "GHN-MD-001", "total_fee": 28500},
			})
		case "/v2/shipping-order/update":
			updateCalls.Add(1)
			_ = json.NewEncoder(w).Encode(map[string]any{"code": 200, "message": "Success"})
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	ghn := NewGHNAdapter(GHNConfig{
		Mode:       ModeSandbox,
		BaseURL:    srv.URL,
		Token:      "valid-ghn-token",
		ShopID:     777,
		HTTPClient: srv.Client(),
	})

	ctx := context.Background()

	// 1. CalculateFee with unmapped destination ward 25750 (enriched legacy fields) resolves via Master Data.
	quotes, err := ghn.CalculateFee(ctx, FeeRequest{
		FromProvinceCode: "79",
		FromWardCode:     "26740",
		FromDistrictID:   1442,
		FromGHNWardCode:  "20101",
		ToProvinceCode:   "79",
		ToProvinceName:   "Thành phố Hồ Chí Minh",
		ToWardCode:       "25750",
		ToWardName:       "Phường Phú Lợi",
		ToLegacyProvince: "Tỉnh Bình Dương",
		ToLegacyDistrict: "Thành phố Thủ Dầu Một",
		WeightGrams:      800,
	})
	if err != nil {
		t.Fatalf("CalculateFee with Master Data lookup failed: %v", err)
	}
	if len(quotes) == 0 || quotes[0].FeeVND != 28500 {
		t.Fatalf("unexpected quotes: %+v", quotes)
	}
	if gotFeeBody["to_district_id"] != float64(1538) || gotFeeBody["to_ward_code"] != "440105" {
		t.Fatalf("expected resolved to_district_id=1538 to_ward_code=440105, got %+v", gotFeeBody)
	}

	// 2. CreateShipment reuses cached Master Data mapping without hitting /master-data/* again.
	unmappedAddr := Address{
		Name:           "Nguyễn Văn A",
		Phone:          "0909123456",
		StreetAddress:  "10 Đại lộ Bình Dương",
		ProvinceCode:   "79",
		ProvinceName:   "Thành phố Hồ Chí Minh",
		WardCode:       "25750",
		WardName:       "Phường Phú Lợi",
		LegacyProvince: "Tỉnh Bình Dương",
		LegacyDistrict: "Thành phố Thủ Dầu Một",
	}
	res, err := ghn.CreateShipment(ctx, ShipmentRequest{
		OrderID:         "ord-ship01-1",
		ClientOrderCode: "ord-ship01-1",
		WeightGrams:     800,
		FromAddress:     Address{ProvinceCode: "79", WardCode: "26740", GHNDistrictID: 1442, GHNWardCode: "20101"},
		ToAddress:       unmappedAddr,
	})
	if err != nil {
		t.Fatalf("CreateShipment with Master Data lookup failed: %v", err)
	}
	if res.TrackingCode != "GHN-MD-001" {
		t.Fatalf("unexpected tracking code: %+v", res)
	}
	if gotCreateBody["to_district_id"] != float64(1538) || gotCreateBody["to_ward_code"] != "440105" {
		t.Fatalf("expected resolved create payload codes, got %+v", gotCreateBody)
	}

	// 3. UpdateShipment & SupportsPickup also succeed using cached Master Data mapping.
	if _, err := ghn.UpdateShipment(ctx, UpdateShipmentRequest{
		TrackingCode: "GHN-MD-001",
		WeightGrams:  800,
		FromAddress:  Address{ProvinceCode: "79", WardCode: "26740", GHNDistrictID: 1442, GHNWardCode: "20101"},
		ToAddress:    unmappedAddr,
	}); err != nil {
		t.Fatalf("UpdateShipment with Master Data lookup failed: %v", err)
	}
	if ok, reason := ghn.SupportsPickup(ctx, unmappedAddr); !ok {
		t.Fatalf("SupportsPickup should succeed after Master Data lookup, got reason=%q", reason)
	}

	// Verify Master Data endpoints were cached (1 call each across all 4 operations).
	if provCalls.Load() != 1 || distCalls.Load() != 1 || wardCalls.Load() != 1 {
		t.Fatalf("expected 1 cached call each to province/district/ward, got prov=%d dist=%d ward=%d",
			provCalls.Load(), distCalls.Load(), wardCalls.Load())
	}
	if feeCalls.Load() < 1 || createCalls.Load() != 1 || updateCalls.Load() != 1 {
		t.Fatalf("unexpected GHN order calls: fee=%d create=%d update=%d", feeCalls.Load(), createCalls.Load(), updateCalls.Load())
	}
}

func TestUCSHIP01_GHNMasterDataFallback_NoMatchNoTokenMockAndErrors(t *testing.T) {
	ctx := context.Background()

	t.Run("master data returns no matching ward -> NonRetryable ErrMissingGHNMapping", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			switch r.URL.Path {
			case "/master-data/province":
				_ = json.NewEncoder(w).Encode(map[string]any{
					"code": 200, "message": "Success",
					"data": []map[string]any{
						{"ProvinceID": 205, "ProvinceName": "Bình Dương"},
					},
				})
			case "/master-data/district":
				_ = json.NewEncoder(w).Encode(map[string]any{
					"code": 200, "message": "Success",
					"data": []map[string]any{
						{"DistrictID": 1538, "ProvinceID": 205, "DistrictName": "Thành phố Thủ Dầu Một"},
					},
				})
			case "/master-data/ward":
				_ = json.NewEncoder(w).Encode(map[string]any{
					"code": 200, "message": "Success",
					"data": []map[string]any{
						{"WardCode": "440999", "DistrictID": 1538, "WardName": "Phường Không Khớp"},
					},
				})
			default:
				http.NotFound(w, r)
			}
		}))
		defer srv.Close()

		ghn := NewGHNAdapter(GHNConfig{
			Mode: ModeSandbox, BaseURL: srv.URL, Token: "valid-ghn-token", HTTPClient: srv.Client(),
		})
		_, err := ghn.CreateShipment(ctx, ShipmentRequest{
			OrderID: "ord-nomatch", WeightGrams: 500,
			ToAddress: Address{
				ProvinceCode: "79", WardCode: "25750", WardName: "Phường Phú Lợi",
				LegacyProvince: "Tỉnh Bình Dương", LegacyDistrict: "Thành phố Thủ Dầu Một",
			},
		})
		if !errors.Is(err, ErrMissingGHNMapping) || !IsNonRetryable(err) {
			t.Fatalf("expected non-retryable ErrMissingGHNMapping on no match, got %v", err)
		}
	})

	t.Run("no token in sandbox sends 0 HTTP calls and returns ErrMissingGHNMapping", func(t *testing.T) {
		var calls atomic.Int32
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			calls.Add(1)
			w.WriteHeader(http.StatusInternalServerError)
		}))
		defer srv.Close()

		ghn := NewGHNAdapter(GHNConfig{
			Mode: ModeSandbox, BaseURL: srv.URL, Token: "", HTTPClient: srv.Client(),
		})
		_, err := ghn.CreateShipment(ctx, ShipmentRequest{
			OrderID: "ord-notok", WeightGrams: 500,
			ToAddress: Address{
				ProvinceCode: "79", WardCode: "25750", WardName: "Phường Phú Lợi",
				LegacyProvince: "Tỉnh Bình Dương", LegacyDistrict: "Thành phố Thủ Dầu Một",
			},
		})
		if !errors.Is(err, ErrMissingGHNMapping) || !IsNonRetryable(err) {
			t.Fatalf("expected non-retryable ErrMissingGHNMapping without token, got %v", err)
		}
		if calls.Load() != 0 {
			t.Fatalf("expected 0 HTTP calls without token, got %d", calls.Load())
		}
	})

	t.Run("mock mode never calls Master Data", func(t *testing.T) {
		var calls atomic.Int32
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			calls.Add(1)
			w.WriteHeader(http.StatusInternalServerError)
		}))
		defer srv.Close()

		ghn := NewGHNAdapter(GHNConfig{
			Mode: ModeMock, BaseURL: srv.URL, Token: "tok", HTTPClient: srv.Client(),
		})
		res, err := ghn.CreateShipment(ctx, ShipmentRequest{
			OrderID: "ord-mock", WeightGrams: 500,
			ToAddress: Address{
				ProvinceCode: "79", WardCode: "25750",
				LegacyProvince: "Tỉnh Bình Dương", LegacyDistrict: "Thành phố Thủ Dầu Một",
			},
		})
		if err != nil || res == nil {
			t.Fatalf("mock CreateShipment failed: res=%+v err=%v", res, err)
		}
		if calls.Load() != 0 {
			t.Fatalf("mock mode must send 0 HTTP calls, got %d", calls.Load())
		}
	})

	t.Run("GHN master-data 5xx returns retryable error (not ErrMissingGHNMapping)", func(t *testing.T) {
		var calls atomic.Int32
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			calls.Add(1)
			w.WriteHeader(http.StatusServiceUnavailable)
			_, _ = w.Write([]byte(`{"code":503,"message":"master data unavailable"}`))
		}))
		defer srv.Close()

		ghn := NewGHNAdapter(GHNConfig{
			Mode: ModeSandbox, BaseURL: srv.URL, Token: "valid-ghn-token",
			HTTPClient: &http.Client{Timeout: time.Second},
		})
		_, err := ghn.CreateShipment(ctx, ShipmentRequest{
			OrderID: "ord-503", WeightGrams: 500,
			ToAddress: Address{
				ProvinceCode: "79", WardCode: "25750", WardName: "Phường Phú Lợi",
				LegacyProvince: "Tỉnh Bình Dương", LegacyDistrict: "Thành phố Thủ Dầu Một",
			},
		})
		if err == nil {
			t.Fatalf("expected error on GHN master-data 503")
		}
		if errors.Is(err, ErrMissingGHNMapping) {
			t.Fatalf("transient GHN 503 must NOT be misclassified as ErrMissingGHNMapping: %v", err)
		}
		if IsNonRetryable(err) {
			t.Fatalf("transient GHN 503 must be retryable, got %v", err)
		}
		if calls.Load() < 2 {
			t.Fatalf("expected retry on GHN master-data 503, got %d call(s)", calls.Load())
		}
	})

	t.Run("GHN master-data cache TTL expiry and circuit breaker", func(t *testing.T) {
		var provCalls atomic.Int32
		var failAll atomic.Bool
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if failAll.Load() {
				provCalls.Add(1)
				w.WriteHeader(http.StatusServiceUnavailable)
				_, _ = w.Write([]byte(`{"code":503,"message":"down"}`))
				return
			}
			w.Header().Set("Content-Type", "application/json")
			switch r.URL.Path {
			case "/master-data/province":
				provCalls.Add(1)
				_ = json.NewEncoder(w).Encode(map[string]any{
					"code": 200, "message": "Success",
					"data": []map[string]any{
						{"ProvinceID": 205, "ProvinceName": "Bình Dương"},
					},
				})
			case "/master-data/district":
				_ = json.NewEncoder(w).Encode(map[string]any{
					"code": 200, "message": "Success",
					"data": []map[string]any{
						{"DistrictID": 1538, "ProvinceID": 205, "DistrictName": "Thành phố Thủ Dầu Một"},
					},
				})
			case "/master-data/ward":
				_ = json.NewEncoder(w).Encode(map[string]any{
					"code": 200, "message": "Success",
					"data": []map[string]any{
						{"WardCode": "440105", "DistrictID": 1538, "WardName": "Phường Phú Hòa"},
					},
				})
			default:
				http.NotFound(w, r)
			}
		}))
		defer srv.Close()

		fastRes := ResilienceConfig{
			AttemptTimeout:  500 * time.Millisecond,
			MaxAttempts:     2,
			BaseBackoff:     5 * time.Millisecond,
			MaxBackoff:      10 * time.Millisecond,
			CBMaxFailures:   2,
			CBOpenTimeout:   time.Minute,
			CBHalfOpenLimit: 1,
			Logger:          discardLogger(),
		}
		ghn := NewGHNAdapter(GHNConfig{
			Mode:                 ModeSandbox,
			BaseURL:              srv.URL,
			Token:                "valid-ghn-token",
			HTTPClient:           srv.Client(),
			MasterDataCacheTTL:   40 * time.Millisecond,
			MasterDataResilience: &fastRes,
		})

		addr := Address{
			ProvinceCode: "79", WardCode: "25750", WardName: "Phường Phú Lợi",
			LegacyProvince: "Tỉnh Bình Dương", LegacyDistrict: "Thành phố Thủ Dầu Một",
		}
		d1, w1, err := ghn.ResolveGHNMapping(ctx, addr)
		if err != nil || d1 != 1538 || w1 != "440105" {
			t.Fatalf("first resolve: dist=%d ward=%q err=%v", d1, w1, err)
		}
		if provCalls.Load() != 1 {
			t.Fatalf("expected 1 province call, got %d", provCalls.Load())
		}

		// Within TTL -> cached (still 1 province call).
		if d2, w2, err := ghn.ResolveGHNMapping(ctx, addr); err != nil || d2 != 1538 || w2 != "440105" || provCalls.Load() != 1 {
			t.Fatalf("cached resolve: dist=%d ward=%q err=%v provCalls=%d", d2, w2, err, provCalls.Load())
		}

		// Wait past TTL -> triggers refresh, now simulate GHN 503 outage -> trips CB after 2 attempts.
		time.Sleep(55 * time.Millisecond)
		failAll.Store(true)
		if _, _, err := ghn.ResolveGHNMapping(ctx, addr); err == nil || IsNonRetryable(err) {
			t.Fatalf("expected retryable 503 after TTL expiry, got %v", err)
		}
		callsAfterTrip := provCalls.Load()
		if callsAfterTrip != 3 { // 1 initial + 2 failed attempts
			t.Fatalf("expected 3 total province calls (1 ok + 2 failed), got %d", callsAfterTrip)
		}

		// Subsequent call hits open circuit breaker with 0 extra HTTP requests.
		if _, _, err := ghn.ResolveGHNMapping(ctx, addr); err == nil || !IsCircuitBreakerOpen(err) {
			t.Fatalf("expected circuit breaker open error, got %v", err)
		}
		if provCalls.Load() != callsAfterTrip {
			t.Fatalf("open circuit breaker must send 0 extra HTTP calls: before=%d after=%d", callsAfterTrip, provCalls.Load())
		}
	})
}
