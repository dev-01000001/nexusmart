package carrier

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/nexusmart/core/services/shipping/internal/address"
	"github.com/nexusmart/core/services/shipping/internal/carrier/ghntest"
)

func TestUCSHIP01_MatchGHNUnit(t *testing.T) {
	items := []ghnUnit{{1, "Xã Thuận Hòa"}, {2, "Xã Bố Hạ"}, {3, "Xã Ea H'leo"}, {4, "Phường Tân An"}, {5, "Xã Tân An"}, {6, "Xã Hòa"}, {7, "Xã Hoa"}}
	for name, want := range map[string]int{
		"Xã Thuận Hoà":   1, // tone mark on the other vowel
		"Phường Bố Hạ":   2, // unit type differs
		"Xã Ea H’Leo":    3, // typographic apostrophe
		"Phường Tân An":  4,
		"Xã Tân An":      5,
		"Xã Hoa":         7,
		"Đặc khu Tân An": 0, // ambiguous without the unit type
		"Xã Kỳ Lừa":      0,
		"":               0,
	} {
		got, ok := matchGHNUnit(items, name, address.StripDiacritics, address.NormalizeWardName)
		if ok != (want != 0) || (ok && got.ID != want) {
			t.Errorf("matchGHNUnit(%q) = %+v, %v, want id %d", name, got, ok, want)
		}
	}
}

func TestUCSHIP01_GHNCancelRefusedAfterPickup(t *testing.T) {
	message := "Không được phép cập nhật picked => cancel"
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"code":200,"message":"Success","data":[{"order_code":"LY1","result":false,"message":"` + message + `"}]}`))
	}))
	defer srv.Close()
	ghn := NewGHNAdapter(GHNConfig{Mode: ModeSandbox, BaseURL: srv.URL, Token: "valid-ghn-token"})
	if err := ghn.CancelShipment(context.Background(), "LY1", ""); err == nil || !IsNonRetryable(err) || !strings.Contains(err.Error(), message) {
		t.Fatalf("a refused cancel must be a non-retryable error, got %v", err)
	}
}

func TestUCSHIP01_GHNCreateDropsRejectedStreet(t *testing.T) {
	const street = "50 Trần Hưng Đạo"
	var tries []ghnCreatePayload
	srv := httptest.NewServer(ghntest.WithUnits(func(w http.ResponseWriter, r *http.Request) {
		var p ghnCreatePayload
		_ = json.NewDecoder(r.Body).Decode(&p)
		tries = append(tries, p)
		reject := ""
		switch {
		case strings.Contains(p.ToAddress, street):
			reject = "TO_ADDRESS_CONFLICT"
		case strings.Contains(p.FromAddress, street):
			reject = "SEND_WARD_IS_INVALID"
		case p.CODAmount == 1:
			reject = "TO_ADDRESS_CONFLICT" // still refused without the street: must not loop
		}
		if reject != "" {
			w.WriteHeader(http.StatusBadRequest)
			_, _ = w.Write([]byte(`{"code":400,"message":"rejected","code_message":"` + reject + `"}`))
			return
		}
		_, _ = w.Write([]byte(`{"code":200,"data":{"order_code":"LY1","total_fee":1000}}`))
	}))
	defer srv.Close()
	ghn := NewGHNAdapter(GHNConfig{Mode: ModeSandbox, BaseURL: srv.URL, Token: "valid-ghn-token"})
	req := ShipmentRequest{
		OrderID: "o1", WeightGrams: 500,
		FromAddress: Address{ProvinceCode: "79", WardCode: "26740", StreetAddress: street},
		ToAddress:   Address{ProvinceCode: "79", WardCode: "25750", StreetAddress: street},
	}
	res, err := ghn.CreateShipment(context.Background(), req)
	if err != nil || res.TrackingCode != "LY1" || len(tries) != 3 {
		t.Fatalf("want an order after dropping both streets, got %+v err=%v tries=%d", res, err, len(tries))
	}
	last := tries[2]
	if strings.Contains(last.ToAddress+last.FromAddress+last.ReturnAddress, street) || strings.Count(last.Note, street) != 2 {
		t.Fatalf("streets must move to the shipper note, got %+v", last)
	}

	tries, req.CODAmountVND = nil, 1
	if _, err := ghn.CreateShipment(context.Background(), req); !IsNonRetryable(err) || len(tries) != 3 {
		t.Fatalf("want the rejection after 3 tries, got err=%v tries=%d", err, len(tries))
	}
}

func TestUCSHIP01_GHNWardLookup(t *testing.T) {
	ctx := context.Background()
	const ward = "25750"

	t.Run("no token or mock mode sends no request", func(t *testing.T) {
		var calls atomic.Int32
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			calls.Add(1)
			w.WriteHeader(http.StatusInternalServerError)
		}))
		defer srv.Close()

		req := ShipmentRequest{OrderID: "ord", WeightGrams: 500, FromAddress: Address{WardCode: "26740"}, ToAddress: Address{WardCode: ward}}
		_, err := NewGHNAdapter(GHNConfig{Mode: ModeSandbox, BaseURL: srv.URL}).CreateShipment(ctx, req)
		if !errors.Is(err, ErrMissingGHNMapping) || !IsNonRetryable(err) {
			t.Fatalf("expected non-retryable ErrMissingGHNMapping without token, got %v", err)
		}
		if _, err := NewGHNAdapter(GHNConfig{Mode: ModeMock, BaseURL: srv.URL, Token: "tok"}).CreateShipment(ctx, req); err != nil {
			t.Fatalf("mock CreateShipment: %v", err)
		}
		if calls.Load() != 0 {
			t.Fatalf("expected 0 HTTP calls, got %d", calls.Load())
		}
	})

	t.Run("GHN answers 200 with null data", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			_, _ = w.Write([]byte(`{"code":200,"message":"Success","data":null}`))
		}))
		defer srv.Close()
		err := NewGHNAdapter(GHNConfig{Mode: ModeSandbox, BaseURL: srv.URL, Token: "valid-ghn-token"}).CheckGHNWard(ctx, ward)
		if err == nil || IsNonRetryable(err) {
			t.Fatalf("an empty catalogue is GHN's fault and must be retryable, got %v", err)
		}
	})

	t.Run("cache, expiry, outage and circuit breaker", func(t *testing.T) {
		var calls atomic.Int32
		var down atomic.Bool
		units := ghntest.WithUnits(http.NotFound)
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			calls.Add(1)
			if down.Load() {
				w.WriteHeader(http.StatusServiceUnavailable)
				return
			}
			units.ServeHTTP(w, r)
		}))
		defer srv.Close()

		ghn := NewGHNAdapter(GHNConfig{
			Mode: ModeSandbox, BaseURL: srv.URL, Token: "valid-ghn-token",
			MasterDataResilience: &ResilienceConfig{
				AttemptTimeout: 5 * time.Second, MaxAttempts: 2, BaseBackoff: time.Millisecond, MaxBackoff: 2 * time.Millisecond,
				CBMaxFailures: 2, CBOpenTimeout: time.Minute, CBHalfOpenLimit: 1, Logger: discardLogger(),
			},
		})
		now := time.Now()
		ghn.mdCache.nowFn = func() time.Time { return now }

		for range 2 {
			if err := ghn.CheckGHNWard(ctx, ward); err != nil {
				t.Fatalf("CheckGHNWard: %v", err)
			}
		}
		if ok, reason := ghn.SupportsPickup(ctx, Address{ProvinceCode: "79", WardCode: ward}); !ok {
			t.Fatalf("SupportsPickup: %s", reason)
		}
		if calls.Load() != 2 { // provinces + wards of one province
			t.Fatalf("expected 2 catalogue calls, got %d", calls.Load())
		}

		down.Store(true)
		now = now.Add(defaultGHNMasterDataTTL)
		if err := ghn.CheckGHNWard(ctx, ward); err == nil || IsNonRetryable(err) || errors.Is(err, ErrMissingGHNMapping) {
			t.Fatalf("expected a retryable error while GHN is down, got %v", err)
		}
		if calls.Load() != 4 {
			t.Fatalf("expected 2 failed attempts, got %d calls in total", calls.Load())
		}
		if err := ghn.CheckGHNWard(ctx, ward); !IsCircuitBreakerOpen(err) || calls.Load() != 4 {
			t.Fatalf("expected an open circuit breaker without a request, got %v after %d calls", err, calls.Load())
		}
		if ok, reason := ghn.SupportsPickup(ctx, Address{ProvinceCode: "79", WardCode: ward}); !ok {
			t.Fatalf("GHN being down turned pickup off: %s", reason)
		}
	})
}
