package service

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/nexusmart/core/services/shipping/internal/carrier"
	"github.com/nexusmart/core/services/shipping/internal/carrier/ghntest"
	"github.com/nexusmart/core/services/shipping/internal/store"
)

type staticPickupResolver struct {
	prov string
	ward string
	err  error
}

func (r staticPickupResolver) GetShopPickupCodes(_ context.Context, _ string) (string, string, error) {
	return r.prov, r.ward, r.err
}

func TestUCB26_UpdateShipment_GHNHTTP_Idempotent_GHTKUnsupported_PickedUp(t *testing.T) {
	ctx := context.Background()
	var ghnUpdateCalls atomic.Int32
	var ghnFeeCalls atomic.Int32

	ghnSrv := httptest.NewServer(ghntest.WithUnits(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/v2/shipping-order/create":
			_, _ = w.Write([]byte(`{"code":200,"message":"OK","data":{"order_code":"GHN-LIVE-01","total_fee":22000}}`))
		case "/v2/shipping-order/update":
			ghnUpdateCalls.Add(1)
			var body map[string]any
			if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
				t.Errorf("decode ghn update body: %v", err)
			}
			if body["order_code"] != "GHN-LIVE-01" {
				t.Errorf("unexpected order_code: %v", body["order_code"])
			}
			_, _ = w.Write([]byte(`{"code":200,"message":"OK"}`))
		case "/v2/shipping-order/updateCOD":
			_, _ = w.Write([]byte(`{"code":200,"message":"OK"}`))
		case "/v2/shipping-order/fee":
			ghnFeeCalls.Add(1)
			_, _ = w.Write([]byte(`{"code":200,"message":"OK","data":{"total":39000}}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer ghnSrv.Close()

	repo := newMemRepo()
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	ghn := carrier.NewGHNAdapter(carrier.GHNConfig{
		Mode:    carrier.ModeSandbox,
		BaseURL: ghnSrv.URL,
		Token:   "ghn-tok-123456",
		ShopID:  100,
	})
	ghtk := carrier.NewGHTKAdapter(carrier.GHTKConfig{Mode: carrier.ModeMock})
	mockExp := carrier.NewMockExpressAdapter()
	agg := carrier.NewAggregator(logger, ghn, ghtk, mockExp)
	svc := NewShippingService(repo, agg, nil, nil, logger)

	// 1. Create GHN forward shipment in HCMC -> HCMC.
	created, _, err := svc.CreateShipment(ctx, CreateShipmentInput{
		OrderID:      "ord-b26-ghn",
		ShopID:       "shop-1",
		BuyerID:      "buyer-1",
		CarrierCode:  carrier.CodeGHN,
		ServiceCode:  "STANDARD",
		CODAmountVND: 200000,
		WeightGrams:  1000,
		FromAddress: carrier.Address{
			Name:          "Shop A",
			Phone:         "0901000001",
			ProvinceCode:  "79",
			WardCode:      "26740",
			StreetAddress: "10 Le Loi",
		},
		ToAddress: carrier.Address{
			Name:          "Buyer Old",
			Phone:         "0902000001",
			ProvinceCode:  "79",
			WardCode:      "26740",
			StreetAddress: "20 Nguyen Hue",
		},
	})
	if err != nil {
		t.Fatalf("CreateShipment(ghn): %v", err)
	}

	// 2. UpdateShipment to Hanoi with new COD amount -> calls GHN HTTP update + fee recalc.
	updIn := UpdateShipmentInput{
		OrderID: "ord-b26-ghn",
		NewAddress: carrier.Address{
			Name:          "Buyer New",
			Phone:         "0902999888",
			ProvinceCode:  "01",
			WardCode:      "00004",
			StreetAddress: "55 Trang Tien",
		},
		CODAmountVND:    217000,
		HasCODAmountVND: true,
	}
	updated, ok, err := svc.UpdateShipment(ctx, updIn)
	if err != nil {
		t.Fatalf("UpdateShipment(ghn): %v", err)
	}
	if !ok {
		t.Fatalf("expected updated=true")
	}
	if updated.FeeVND != 39000 || updated.CODAmountVND != 217000 || updated.ToProvinceCode != "01" || updated.ToName != "Buyer New" {
		t.Fatalf("unexpected updated shipment: %+v", updated)
	}
	if ghnUpdateCalls.Load() != 1 || ghnFeeCalls.Load() != 1 {
		t.Fatalf("expected 1 ghn update call & 1 fee call, got %d / %d", ghnUpdateCalls.Load(), ghnFeeCalls.Load())
	}

	// 3. Idempotent replay with identical address + COD must NOT call GHN again or append duplicate event.
	eventsBefore, _ := repo.ListShipmentEvents(ctx, created.ID)
	replayed, ok, err := svc.UpdateShipment(ctx, updIn)
	if err != nil || !ok {
		t.Fatalf("idempotent replay failed: ok=%v err=%v", ok, err)
	}
	if replayed.FeeVND != 39000 || replayed.CODAmountVND != 217000 {
		t.Fatalf("unexpected replayed shipment: %+v", replayed)
	}
	if ghnUpdateCalls.Load() != 1 {
		t.Fatalf("idempotent replay must not invoke carrier again, got %d calls", ghnUpdateCalls.Load())
	}
	eventsAfter, _ := repo.ListShipmentEvents(ctx, created.ID)
	if len(eventsAfter) != len(eventsBefore) {
		t.Fatalf("idempotent replay must not append duplicate shipment event: before=%d after=%d", len(eventsBefore), len(eventsAfter))
	}

	// 4. Updating COD shipment to non-COD area (Hoang Sa 48/20333) is rejected before carrier call.
	_, _, err = svc.UpdateShipment(ctx, UpdateShipmentInput{
		OrderID: "ord-b26-ghn",
		NewAddress: carrier.Address{
			Name:          "Buyer Island",
			Phone:         "0902999888",
			ProvinceCode:  "48",
			WardCode:      "20333",
			StreetAddress: "Dao Hoang Sa",
		},
	})
	if !errors.Is(err, ErrCODAreaNotSupported) {
		t.Fatalf("expected ErrCODAreaNotSupported for COD update to Hoang Sa, got %v", err)
	}

	// 5. After pickup (status=delivering), UpdateShipment rejects with ErrShipmentPickedUp.
	if _, _, err := svc.HandleWebhook(ctx, WebhookInput{
		EventID:      "ev-picked-b26",
		CarrierCode:  carrier.CodeGHN,
		TrackingCode: created.TrackingCode,
		OrderID:      created.OrderID,
		RawStatus:    "picked",
		OccurredAt:   time.Now().UTC(),
	}); err != nil {
		t.Fatalf("HandleWebhook(picked): %v", err)
	}
	_, _, err = svc.UpdateShipment(ctx, UpdateShipmentInput{
		ShipmentID: created.ID,
		NewAddress: carrier.Address{
			Name:          "Buyer Late",
			Phone:         "0902999888",
			ProvinceCode:  "79",
			WardCode:      "26740",
			StreetAddress: "99 Late St",
		},
	})
	if !errors.Is(err, ErrShipmentPickedUp) {
		t.Fatalf("expected ErrShipmentPickedUp after pickup, got %v", err)
	}
	if ghnUpdateCalls.Load() != 1 {
		t.Fatalf("picked-up rejection must not call carrier, got %d calls", ghnUpdateCalls.Load())
	}

	// 6. GHTK shipment returns ErrUpdateUnsupported so order-service falls back to cancel+recreate.
	ghtkSh, _, err := svc.CreateShipment(ctx, CreateShipmentInput{
		OrderID:     "ord-b26-ghtk",
		ShopID:      "shop-1",
		BuyerID:     "buyer-1",
		CarrierCode: carrier.CodeGHTK,
		ServiceCode: "ROAD",
		WeightGrams: 800,
		FromAddress: carrier.Address{Name: "Shop A", Phone: "0901000001", ProvinceCode: "79", WardCode: "26740", StreetAddress: "10 Le Loi"},
		ToAddress:   carrier.Address{Name: "Buyer GHTK", Phone: "0902000002", ProvinceCode: "79", WardCode: "26740", StreetAddress: "20 Nguyen Hue"},
	})
	if err != nil {
		t.Fatalf("CreateShipment(ghtk): %v", err)
	}
	_, _, err = svc.UpdateShipment(ctx, UpdateShipmentInput{
		ShipmentID: ghtkSh.ID,
		NewAddress: carrier.Address{
			Name:          "Buyer GHTK New",
			Phone:         "0902000002",
			ProvinceCode:  "01",
			WardCode:      "00004",
			StreetAddress: "100 Pho Hue",
		},
	})
	if !errors.Is(err, ErrUpdateUnsupported) {
		t.Fatalf("expected ErrUpdateUnsupported for GHTK, got %v", err)
	}
}

func TestUCSHIP06_UpdateShopShippingSettings_PickupCoverageAutoDisableAndReject(t *testing.T) {
	ctx := context.Background()
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))

	newSvc := func(prov, ward string) (*ShippingService, *memRepo) {
		repo := newMemRepo()
		agg := carrier.NewAggregator(
			logger,
			carrier.NewGHNAdapter(carrier.GHNConfig{Mode: carrier.ModeMock}),
			carrier.NewGHTKAdapter(carrier.GHTKConfig{Mode: carrier.ModeMock}),
			carrier.NewMockExpressAdapter(),
		)
		svc := NewShippingService(repo, agg, nil, nil, logger)
		svc.SetShopPickupResolver(staticPickupResolver{prov: prov, ward: ward})
		return svc, repo
	}

	t.Run("mainland warehouse keeps all carriers without warnings", func(t *testing.T) {
		svc, _ := newSvc("79", "26740")
		res, err := svc.UpdateShopShippingSettingsWithResult(ctx, &store.ShopShippingSettings{
			ShopID:              "shop-mainland",
			EnabledCarrierCodes: []string{"ghn", "ghtk", "mock_express"},
			DefaultWeightGrams:  500,
		})
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if len(res.DisabledCarrierCodes) != 0 || len(res.Warnings) != 0 {
			t.Fatalf("expected no disabled carriers/warnings, got disabled=%v warnings=%v", res.DisabledCarrierCodes, res.Warnings)
		}
		if len(res.Settings.EnabledCarrierCodes) != 3 {
			t.Fatalf("expected 3 enabled carriers, got %v", res.Settings.EnabledCarrierCodes)
		}
	})

	t.Run("remote island Con Dao auto-disables GHN and emits warning", func(t *testing.T) {
		svc, _ := newSvc("79", "26732")
		res, err := svc.UpdateShopShippingSettingsWithResult(ctx, &store.ShopShippingSettings{
			ShopID:              "shop-condao",
			EnabledCarrierCodes: []string{"ghn", "ghtk", "mock_express"},
			DefaultWeightGrams:  500,
		})
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if len(res.DisabledCarrierCodes) != 1 || res.DisabledCarrierCodes[0] != "ghn" {
			t.Fatalf("expected disabled=[ghn], got %v", res.DisabledCarrierCodes)
		}
		if len(res.Warnings) != 1 || !strings.Contains(res.Warnings[0], "GHN") {
			t.Fatalf("expected Vietnamese warning mentioning GHN, got %v", res.Warnings)
		}
		if len(res.Settings.EnabledCarrierCodes) != 2 || res.Settings.EnabledCarrierCodes[0] != "ghtk" || res.Settings.EnabledCarrierCodes[1] != "mock_express" {
			t.Fatalf("expected saved enabled=[ghtk, mock_express], got %v", res.Settings.EnabledCarrierCodes)
		}
	})

	t.Run("small offshore island Bach Long Vi with only GHN+GHTK fails with ErrNoSupportedCarrierForPickup", func(t *testing.T) {
		svc, repo := newSvc("31", "11948")
		_, err := svc.UpdateShopShippingSettingsWithResult(ctx, &store.ShopShippingSettings{
			ShopID:              "shop-blv",
			EnabledCarrierCodes: []string{"ghn", "ghtk"},
			DefaultWeightGrams:  500,
		})
		if !errors.Is(err, ErrNoSupportedCarrierForPickup) {
			t.Fatalf("expected ErrNoSupportedCarrierForPickup, got %v", err)
		}
		if _, getErr := repo.GetShopShippingSettings(ctx, "shop-blv"); !errors.Is(getErr, store.ErrNotFound) {
			t.Fatalf("failed settings update must not persist, got err=%v", getErr)
		}
	})

	t.Run("extreme offshore Hoang Sa rejects all carriers with ErrNoSupportedCarrierForPickup", func(t *testing.T) {
		svc, _ := newSvc("48", "20333")
		_, err := svc.UpdateShopShippingSettingsWithResult(ctx, &store.ShopShippingSettings{
			ShopID:              "shop-hoangsa",
			EnabledCarrierCodes: []string{"ghn", "ghtk", "mock_express"},
			DefaultWeightGrams:  500,
		})
		if !errors.Is(err, ErrNoSupportedCarrierForPickup) {
			t.Fatalf("expected ErrNoSupportedCarrierForPickup, got %v", err)
		}
	})
}
