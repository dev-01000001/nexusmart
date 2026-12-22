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

	"github.com/nexusmart/core/services/shipping/internal/carrier/ghntest"
	"github.com/sony/gobreaker/v2"
)

func TestUCB26_GHNSandboxUpdateShipmentHTTP(t *testing.T) {
	var updateCalls atomic.Int32
	var feeCalls atomic.Int32
	var gotUpdateBody, gotCODBody map[string]any
	var gotToken, gotShopID string

	srv := httptest.NewServer(ghntest.WithUnits(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v2/shipping-order/update":
			updateCalls.Add(1)
			gotToken = r.Header.Get("Token")
			gotShopID = r.Header.Get("ShopId")
			if err := json.NewDecoder(r.Body).Decode(&gotUpdateBody); err != nil {
				t.Errorf("decode update body: %v", err)
			}
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"code":200,"message":"Success"}`))
		case "/v2/shipping-order/updateCOD":
			if err := json.NewDecoder(r.Body).Decode(&gotCODBody); err != nil {
				t.Errorf("decode updateCOD body: %v", err)
			}
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"code":200,"message":"Success"}`))
		case "/v2/shipping-order/fee":
			feeCalls.Add(1)
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"code":200,"message":"Success","data":{"total":41000}}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	ghn := NewGHNAdapter(GHNConfig{
		Mode:    ModeSandbox,
		BaseURL: srv.URL,
		Token:   "ghn-test-token",
		ShopID:  12345,
	})

	res, err := ghn.UpdateShipment(context.Background(), UpdateShipmentRequest{
		TrackingCode: "GHN-TRK-001",
		ServiceCode:  "STANDARD",
		WeightGrams:  1200,
		FromAddress: Address{
			ProvinceCode: "79",
			WardCode:     "26740",
		},
		ToAddress: Address{
			Name:          "Nguyen Van B",
			Phone:         "0909123456",
			StreetAddress: "99 Hai Ba Trung",
			ProvinceCode:  "01",
			WardCode:      "00004",
		},
		CODAmountVND:    250000,
		HasCODAmountVND: true,
	})
	if err != nil {
		t.Fatalf("GHN sandbox UpdateShipment failed: %v", err)
	}
	if updateCalls.Load() != 1 || feeCalls.Load() != 1 {
		t.Fatalf("expected 1 update call and 1 fee call, got update=%d fee=%d", updateCalls.Load(), feeCalls.Load())
	}
	if gotToken != "ghn-test-token" || gotShopID != "12345" {
		t.Fatalf("unexpected headers Token=%q ShopId=%q", gotToken, gotShopID)
	}
	if gotUpdateBody["order_code"] != "GHN-TRK-001" ||
		gotUpdateBody["to_name"] != "Nguyen Van B" ||
		gotUpdateBody["to_ward_name"] != "Phường Ba Đình" ||
		gotUpdateBody["to_province_name"] != "Hà Nội" ||
		gotUpdateBody["is_new_to_address"] != true {
		t.Fatalf("unexpected GHN update payload: %+v", gotUpdateBody)
	}
	// GHN asks for an OTP when /update carries a COD amount.
	if _, ok := gotUpdateBody["cod_amount"]; ok || gotCODBody["order_code"] != "GHN-TRK-001" || gotCODBody["cod_amount"] != float64(250000) {
		t.Fatalf("COD must go through updateCOD only: update=%+v updateCOD=%+v", gotUpdateBody, gotCODBody)
	}
	if res.FeeVND != 41000 {
		t.Fatalf("expected recalculated fee 41000, got %d", res.FeeVND)
	}
}

func TestUCB26_GHNSandboxUpdateShipmentMissingMappingAndRetry(t *testing.T) {
	var calls atomic.Int32
	srv := httptest.NewServer(ghntest.WithUnits(func(w http.ResponseWriter, r *http.Request) {
		n := calls.Add(1)
		if r.URL.Path == "/v2/shipping-order/update" {
			if n == 1 {
				w.WriteHeader(http.StatusServiceUnavailable)
				_, _ = w.Write([]byte(`{"code":503,"message":"temporary error"}`))
				return
			}
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"code":200,"message":"Success"}`))
			return
		}
		if r.URL.Path == "/v2/shipping-order/fee" {
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"code":200,"data":{"total":36000}}`))
			return
		}
		http.NotFound(w, r)
	}))
	defer srv.Close()

	ghn := NewGHNAdapter(GHNConfig{
		Mode:    ModeSandbox,
		BaseURL: srv.URL,
		Token:   "ghn-tok",
		ShopID:  77,
	})
	rc := NewResilientCarrier(ghn, ResilienceConfig{
		AttemptTimeout: time.Second,
		MaxAttempts:    3,
		BaseBackoff:    5 * time.Millisecond,
		MaxBackoff:     20 * time.Millisecond,
		CBMaxFailures:  3,
		CBOpenTimeout:  time.Second,
		Logger:         discardLogger(),
	})

	// Missing GHN mapping must send 0 order requests and fail with NonRetryable ErrMissingGHNMapping.
	_, err := rc.UpdateShipment(context.Background(), UpdateShipmentRequest{
		TrackingCode: "GHN-TRK-NO-MAP",
		ToAddress: Address{
			Name:          "Buyer",
			Phone:         "0901112222",
			StreetAddress: "123 Street",
			ProvinceCode:  "20",
			WardCode:      ghntest.UnknownWard,
		},
	})
	if !errors.Is(err, ErrMissingGHNMapping) || !IsNonRetryable(err) {
		t.Fatalf("expected non-retryable ErrMissingGHNMapping, got %v", err)
	}
	if calls.Load() != 0 {
		t.Fatalf("expected 0 HTTP calls on missing mapping, got %d", calls.Load())
	}

	// Transient 503 on first attempt should retry and succeed on second attempt.
	res, err := rc.UpdateShipment(context.Background(), UpdateShipmentRequest{
		TrackingCode: "GHN-TRK-RETRY",
		FromAddress: Address{
			ProvinceCode: "79",
			WardCode:     "26740",
		},
		ToAddress: Address{
			Name:          "Buyer",
			Phone:         "0901112222",
			StreetAddress: "123 Street",
			ProvinceCode:  "79",
			WardCode:      "26740",
		},
	})
	if err != nil {
		t.Fatalf("expected retry success, got %v", err)
	}
	if res.FeeVND != 36000 {
		t.Fatalf("expected fee 36000, got %d", res.FeeVND)
	}
	if calls.Load() != 3 { // 1 failed update + 1 succeeded update + 1 fee call
		t.Fatalf("expected 3 HTTP calls total, got %d", calls.Load())
	}
}

func TestUCB26_GHTKUpdateShipmentUnsupportedAndMockExpressSupported(t *testing.T) {
	var httpCalls atomic.Int32
	srv := httptest.NewServer(ghntest.WithUnits(func(w http.ResponseWriter, _ *http.Request) {
		httpCalls.Add(1)
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	ghtk := NewGHTKAdapter(GHTKConfig{
		Mode:    ModeSandbox,
		BaseURL: srv.URL,
		Token:   "real-ghtk-sandbox-token",
	})
	rc := NewResilientCarrier(ghtk, ResilienceConfig{
		AttemptTimeout: time.Second,
		MaxAttempts:    3,
		BaseBackoff:    5 * time.Millisecond,
		CBMaxFailures:  2,
		CBOpenTimeout:  time.Second,
		Logger:         discardLogger(),
	})

	for i := 0; i < 4; i++ {
		_, err := rc.UpdateShipment(context.Background(), UpdateShipmentRequest{
			TrackingCode: "S123456.BO.1",
			ToAddress:    Address{ProvinceCode: "01", WardCode: "00004"},
		})
		if !errors.Is(err, ErrUpdateUnsupported) || !IsNonRetryable(err) {
			t.Fatalf("call %d: expected non-retryable ErrUpdateUnsupported, got %v", i, err)
		}
	}
	if httpCalls.Load() != 0 {
		t.Fatalf("GHTK UpdateShipment must make 0 HTTP calls, got %d", httpCalls.Load())
	}
	if rc.State() != gobreaker.StateClosed {
		t.Fatalf("GHTK ErrUpdateUnsupported must not trip circuit breaker, state=%s", rc.State())
	}

	mockExp := NewMockExpressAdapter()
	sameProv, err := mockExp.UpdateShipment(context.Background(), UpdateShipmentRequest{
		TrackingCode: "MOCK-123",
		ServiceCode:  "STANDARD",
		WeightGrams:  1000,
		FromAddress:  Address{ProvinceCode: "79"},
		ToAddress:    Address{ProvinceCode: "79"},
	})
	if err != nil {
		t.Fatalf("MockExpress UpdateShipment same province failed: %v", err)
	}
	crossReg, err := mockExp.UpdateShipment(context.Background(), UpdateShipmentRequest{
		TrackingCode: "MOCK-123",
		ServiceCode:  "STANDARD",
		WeightGrams:  1000,
		FromAddress:  Address{ProvinceCode: "79"},
		ToAddress:    Address{ProvinceCode: "01"},
	})
	if err != nil {
		t.Fatalf("MockExpress UpdateShipment cross region failed: %v", err)
	}
	if crossReg.FeeVND <= sameProv.FeeVND {
		t.Fatalf("expected cross-region fee (%d) > same-province fee (%d)", crossReg.FeeVND, sameProv.FeeVND)
	}
}

func TestUCSHIP06_CarrierSupportsPickupCoverage(t *testing.T) {
	ghnMock := NewGHNAdapter(GHNConfig{Mode: ModeMock})
	srv := httptest.NewServer(ghntest.WithUnits(http.NotFound))
	defer srv.Close()
	ghnSandbox := NewGHNAdapter(GHNConfig{Mode: ModeSandbox, BaseURL: srv.URL, Token: "tok"})
	ghtk := NewGHTKAdapter(GHTKConfig{Mode: ModeMock})
	mockExp := NewMockExpressAdapter()
	ctx := context.Background()

	// 1. Mainland urban ward (HCMC) -> all supported.
	hcmc := Address{ProvinceCode: "79", WardCode: "26740"}
	for _, c := range []Carrier{ghnMock, ghnSandbox, ghtk, mockExp} {
		if ok, reason := c.SupportsPickup(ctx, hcmc); !ok {
			t.Fatalf("%s should support HCMC mainland pickup, got reason=%q", c.Code(), reason)
		}
	}

	// 2. Remote offshore island Con Dao (79/26732) -> GHN unsupported, GHTK & MockExpress supported.
	conDao := Address{ProvinceCode: "79", WardCode: "26732"}
	if ok, _ := ghnMock.SupportsPickup(ctx, conDao); ok {
		t.Fatalf("GHN should NOT support Con Dao pickup")
	}
	if ok, reason := ghtk.SupportsPickup(ctx, conDao); !ok {
		t.Fatalf("GHTK should support Con Dao pickup, got reason=%q", reason)
	}
	if ok, reason := mockExp.SupportsPickup(ctx, conDao); !ok {
		t.Fatalf("MockExpress should support Con Dao pickup, got reason=%q", reason)
	}

	// 3. Small offshore island Bach Long Vi (31/11948) -> GHN & GHTK unsupported, MockExpress supported.
	blv := Address{ProvinceCode: "31", WardCode: "11948"}
	if ok, _ := ghnMock.SupportsPickup(ctx, blv); ok {
		t.Fatalf("GHN should NOT support Bach Long Vi pickup")
	}
	if ok, _ := ghtk.SupportsPickup(ctx, blv); ok {
		t.Fatalf("GHTK should NOT support Bach Long Vi pickup")
	}
	if ok, reason := mockExp.SupportsPickup(ctx, blv); !ok {
		t.Fatalf("MockExpress should support Bach Long Vi pickup, got reason=%q", reason)
	}

	// 4. Extreme offshore Hoang Sa (48/20333) -> none supported.
	hoangSa := Address{ProvinceCode: "48", WardCode: "20333", CODUnsupported: true}
	for _, c := range []Carrier{ghnMock, ghnSandbox, ghtk, mockExp} {
		if ok, _ := c.SupportsPickup(ctx, hoangSa); ok {
			t.Fatalf("%s should NOT support Hoang Sa pickup", c.Code())
		}
	}

	// 5. Unknown province -> none supported.
	unknownProv := Address{ProvinceCode: "99", WardCode: "99999"}
	for _, c := range []Carrier{ghnMock, ghtk, mockExp} {
		if ok, _ := c.SupportsPickup(ctx, unknownProv); ok {
			t.Fatalf("%s should NOT support unknown province 99", c.Code())
		}
	}

	// 6. GHN sandbox requires GHN ward mapping even on mainland.
	mainlandNoGHNMap := Address{ProvinceCode: "20", WardCode: ghntest.UnknownWard}
	if ok, _ := ghnSandbox.SupportsPickup(ctx, mainlandNoGHNMap); ok {
		t.Fatalf("GHN sandbox should reject mainland ward without GHN mapping")
	}
}
