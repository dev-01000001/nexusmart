package service

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"github.com/nexusmart/core/services/shipping/internal/carrier"
)

// TestUCSHIP01_ServiceGHNMasterDataEndToEnd verifies that ShippingService enriches a 2-level
// ward outside the 20 hardcoded GHN overrides (31825 Phường Bạc Liêu -> legacy Tỉnh Bạc Liêu /
// Thành phố Bạc Liêu / Phường 1), resolves GHN codes via Master Data, and succeeds for
// CalculateFee, synchronous CreateShipmentWithQueue, and EnqueueOnly=true.
func TestUCSHIP01_ServiceGHNMasterDataEndToEnd(t *testing.T) {
	var provCalls, distCalls, wardCalls, feeCalls, createCalls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/master-data/province":
			provCalls.Add(1)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"code": 200, "message": "Success",
				"data": []map[string]any{
					{"ProvinceID": 253, "ProvinceName": "Bạc Liêu"},
				},
			})
		case "/master-data/district":
			distCalls.Add(1)
			if r.URL.Query().Get("province_id") != "253" {
				_ = json.NewEncoder(w).Encode(map[string]any{"code": 200, "message": "Success", "data": []any{}})
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"code": 200, "message": "Success",
				"data": []map[string]any{
					{"DistrictID": 1820, "ProvinceID": 253, "DistrictName": "Thành phố Bạc Liêu"},
				},
			})
		case "/master-data/ward":
			wardCalls.Add(1)
			if r.URL.Query().Get("district_id") != "1820" {
				_ = json.NewEncoder(w).Encode(map[string]any{"code": 200, "message": "Success", "data": []any{}})
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"code": 200, "message": "Success",
				"data": []map[string]any{
					{"WardCode": "620101", "DistrictID": 1820, "WardName": "Phường 1"},
				},
			})
		case "/v2/shipping-order/fee":
			feeCalls.Add(1)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"code": 200, "message": "Success",
				"data": map[string]any{"total": 34000},
			})
		case "/v2/shipping-order/create":
			createCalls.Add(1)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"code": 200, "message": "Success",
				"data": map[string]any{"order_code": "GHN-BL-001", "total_fee": 34000},
			})
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	discardLog := slog.New(slog.NewTextHandler(io.Discard, nil))
	resCfg := carrier.ResilienceConfig{
		AttemptTimeout:  time.Second,
		MaxAttempts:     2,
		BaseBackoff:     5 * time.Millisecond,
		MaxBackoff:      20 * time.Millisecond,
		CBMaxFailures:   3,
		CBOpenTimeout:   time.Second,
		CBHalfOpenLimit: 1,
		Logger:          discardLog,
	}
	ghn := carrier.NewGHNAdapter(carrier.GHNConfig{
		Mode:                 carrier.ModeSandbox,
		BaseURL:              srv.URL,
		Token:                "ghn-live-tok",
		ShopID:               123,
		HTTPClient:           srv.Client(),
		MasterDataResilience: &resCfg,
	})
	rc := carrier.NewResilientCarrier(ghn, resCfg)

	repo := newMemRepo()
	svc := NewShippingService(repo, carrier.NewAggregator(discardLog, rc), nil, &countingOutboxWake{}, discardLog)
	ctx := context.Background()

	// 1. CalculateFee to unmapped 2-level ward 31825 (Cà Mau / legacy Bạc Liêu) gets live GHN quote (not fallback).
	quotes, err := svc.CalculateFee(ctx, carrier.FeeRequest{
		FromProvinceCode: "79",
		FromWardCode:     "26740",
		ToProvinceCode:   "96",
		ToWardCode:       "31825",
		WeightGrams:      700,
	})
	if err != nil {
		t.Fatalf("CalculateFee: %v", err)
	}
	if len(quotes) == 0 || quotes[0].CarrierCode != carrier.CodeGHN || quotes[0].IsFallback || quotes[0].FeeVND != 34000 {
		t.Fatalf("expected live GHN quote 34000, got %+v", quotes)
	}

	// 2. Synchronous CreateShipmentWithQueue succeeds using cached Master Data mapping.
	out, err := svc.CreateShipmentWithQueue(ctx, CreateShipmentInput{
		OrderID:     "ord-bl-sync",
		ShopID:      "shop-1",
		BuyerID:     "buyer-1",
		CarrierCode: carrier.CodeGHN,
		WeightGrams: 700,
		FromAddress: carrier.Address{
			Name: "Shop", Phone: "0901111111", StreetAddress: "12 Le Loi",
			ProvinceCode: "79", WardCode: "26740",
		},
		ToAddress: carrier.Address{
			Name: "Buyer BL", Phone: "0902222222", StreetAddress: "5 Tran Phu",
			ProvinceCode: "96", WardCode: "31825",
		},
	})
	if err != nil || out.Shipment == nil || out.Shipment.TrackingCode != "GHN-BL-001" {
		t.Fatalf("sync CreateShipmentWithQueue: out=%+v err=%v", out, err)
	}

	// 3. EnqueueOnly=true also passes precondition validation with resolved GHN codes.
	enq, err := svc.CreateShipmentWithQueue(ctx, CreateShipmentInput{
		OrderID:     "ord-bl-enqueue",
		ShopID:      "shop-1",
		BuyerID:     "buyer-1",
		CarrierCode: carrier.CodeGHN,
		WeightGrams: 700,
		EnqueueOnly: true,
		FromAddress: carrier.Address{
			Name: "Shop", Phone: "0901111111", StreetAddress: "12 Le Loi",
			ProvinceCode: "79", WardCode: "26740",
		},
		ToAddress: carrier.Address{
			Name: "Buyer BL", Phone: "0902222222", StreetAddress: "5 Tran Phu",
			ProvinceCode: "96", WardCode: "31825",
		},
	})
	if err != nil || !enq.Queued {
		t.Fatalf("EnqueueOnly CreateShipmentWithQueue: out=%+v err=%v", enq, err)
	}

	if provCalls.Load() != 1 || distCalls.Load() != 1 || wardCalls.Load() != 1 {
		t.Fatalf("expected 1 cached master-data call each, got prov=%d dist=%d ward=%d",
			provCalls.Load(), distCalls.Load(), wardCalls.Load())
	}
	if feeCalls.Load() != 1 || createCalls.Load() != 1 {
		t.Fatalf("expected 1 fee call and 1 create call, got fee=%d create=%d", feeCalls.Load(), createCalls.Load())
	}
}
