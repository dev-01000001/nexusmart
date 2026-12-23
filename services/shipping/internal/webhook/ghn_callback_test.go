package webhook

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/shipping/internal/carrier"
	"github.com/nexusmart/core/services/shipping/internal/service"
	"github.com/nexusmart/core/services/shipping/internal/store"
)

// newGHNService returns a service whose GHN answers each path with a fixed body.
func newGHNService(t *testing.T, repo *stubRepo, answers map[string]string) *service.ShippingService {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		answer, ok := answers[r.URL.Path]
		if !ok {
			w.WriteHeader(http.StatusBadGateway)
			return
		}
		_, _ = w.Write([]byte(answer))
	}))
	t.Cleanup(srv.Close)
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	ghn := carrier.NewGHNAdapter(carrier.GHNConfig{Mode: "sandbox", BaseURL: srv.URL, Token: "valid-ghn-token", ShopID: 1})
	res := carrier.NewResilientCarrier(ghn, carrier.ResilienceConfig{MaxAttempts: 1, Logger: log})
	return service.NewShippingService(repo, carrier.NewAggregator(log, res), nil, nil, log)
}

func TestGHNCallbackAuthenticationAndAnswers(t *testing.T) {
	const token = "0123456789abcdef0123456789abcdef"
	answers := map[string]string{"/v2/shipping-order/detail": `{"code":200,"data":{"status":"picking","updated_date":"2026-12-23T02:00:00Z"}}`}
	for name, tc := range map[string]struct {
		configured, sent, body string
		ghnDown                bool
		wantCode               int
		wantStatus             string
	}{
		"no token configured":        {"", token, `{"OrderCode":"LY1","Type":"switch_status","Status":"picking"}`, false, 401, carrier.StatusCreated},
		"wrong token":                {token, token + "0", `{"OrderCode":"LY1","Type":"switch_status","Status":"picking"}`, false, 401, carrier.StatusCreated},
		"no token and no signature":  {token, "", `{"OrderCode":"LY1","Type":"switch_status","Status":"picking"}`, false, 401, carrier.StatusCreated},
		"status is read from GHN":    {token, token, `{"OrderCode":"LY1","Type":"switch_status","Status":"delivered"}`, false, 200, carrier.StatusPicking},
		"an order we do not know":    {token, token, `{"OrderCode":"LY-OTHER","Type":"switch_status","Status":"delivered"}`, false, 200, carrier.StatusCreated},
		"no order code":              {token, token, `{"Type":"switch_status"}`, false, 400, carrier.StatusCreated},
		"GHN retries what we missed": {token, token, `{"OrderCode":"LY1","Type":"switch_status","Status":"picking"}`, true, 503, carrier.StatusCreated},
	} {
		t.Run(name, func(t *testing.T) {
			repo := newStubRepo()
			_, _, _ = repo.CreateShipment(context.Background(), &store.Shipment{ID: "sh-1", OrderID: "ord-1", CarrierCode: "ghn", TrackingCode: "LY1", Status: carrier.StatusCreated}, nil)
			ghn := answers
			if tc.ghnDown {
				ghn = nil
			}
			h := NewHandler("test-shipping-webhook-secret", newGHNService(t, repo, ghn), slog.New(slog.NewTextHandler(io.Discard, nil)))
			h.SetGHNToken(tc.configured)
			r := chi.NewRouter()
			r.Post("/webhooks/shipping/{carrier}", h.ServeHTTP)
			req := httptest.NewRequest(http.MethodPost, "/webhooks/shipping/ghn", strings.NewReader(tc.body))
			if tc.sent != "" {
				req.Header.Set(GHNTokenHeader, tc.sent)
			}
			w := httptest.NewRecorder()
			r.ServeHTTP(w, req)
			if got := repo.byTracking["LY1"].Status; w.Code != tc.wantCode || got != tc.wantStatus {
				t.Fatalf("code = %d, status = %q, want %d and %q (%s)", w.Code, got, tc.wantCode, tc.wantStatus, w.Body)
			}
		})
	}
}

func TestCarrierLabelLinkIsForTheShopsOwnGHNParcels(t *testing.T) {
	repo := newStubRepo()
	for code, sh := range map[string]store.Shipment{
		"LY1":  {ShopID: "shop-1", CarrierCode: "ghn"},
		"LY2":  {ShopID: "shop-2", CarrierCode: "ghn"},
		"GHTK": {ShopID: "shop-1", CarrierCode: "ghtk"},
	} {
		sh.ID, sh.OrderID, sh.TrackingCode = code, code, code
		_, _, _ = repo.CreateShipment(context.Background(), &sh, nil)
	}
	h := NewBatchLabelHandler(newGHNService(t, repo, map[string]string{"/v2/a5/gen-token": `{"code":200,"data":{"token":"tok"}}`}))
	claims := &auth.Claims{Role: auth.RoleSeller, ShopID: "shop-1"}
	for name, tc := range map[string]struct {
		body string
		want int
	}{
		"own parcel":      {`{"tracking_codes":["LY1"],"size":"A5"}`, 200},
		"another shop":    {`{"tracking_codes":["LY1","LY2"],"size":"A5"}`, 403},
		"another carrier": {`{"tracking_codes":["GHTK"],"size":"A5"}`, 409},
		"unknown size":    {`{"tracking_codes":["LY1"],"size":"A4"}`, 409},
		"unknown parcel":  {`{"tracking_codes":["LY9"],"size":"A5"}`, 404},
	} {
		req := httptest.NewRequest(http.MethodPost, "/api/v1/shipping/labels/carrier", strings.NewReader(tc.body))
		w := httptest.NewRecorder()
		h.ServeCarrierLabels(w, req.WithContext(auth.WithClaims(req.Context(), claims)))
		var out struct{ URL string }
		_ = json.Unmarshal(w.Body.Bytes(), &out)
		if w.Code != tc.want || (tc.want == 200) != strings.HasSuffix(out.URL, "/a5/public-api/printA5?token=tok") {
			t.Errorf("%s: %d %s, want %d", name, w.Code, w.Body, tc.want)
		}
	}
}
