package router

import (
	"net/http"
	"strings"
	"testing"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	"github.com/nexusmart/core/pkg/common/auth"
)

func TestVATRoutes(t *testing.T) {
	hw := newW3B2Harness(t, 0)
	admin := hw.token(auth.RoleAdmin)

	if rec := hw.do(http.MethodGet, "/api/v1/vat-rate", "", "", "", nil); rec.Code != http.StatusOK || strings.TrimSpace(rec.Body.String()) != `{"vat_bps":800}` {
		t.Errorf("public rate: %d %s", rec.Code, rec.Body.String())
	}
	if rec := hw.do(http.MethodGet, "/api/v1/admin/fees/vat", hw.token(auth.RoleOps), "", "", nil); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"current_vat_bps":800`) {
		t.Errorf("history as ops: %d %s", rec.Code, rec.Body.String())
	}
	for body, want := range map[string]int{
		`{"vat_bps":0}`:                          http.StatusCreated,
		`{"vat_bps":2000}`:                       http.StatusCreated,
		`{"note":"thiếu"}`:                       http.StatusBadRequest,
		`{"vat_bps":2001}`:                       http.StatusBadRequest,
		`{"vat_bps":-1}`:                         http.StatusBadRequest,
		`{"vat_bps":800,"effective_from":"mai"}`: http.StatusBadRequest,
	} {
		if rec := hw.do(http.MethodPost, "/api/v1/admin/fees/vat", admin, "", body, nil); rec.Code != want {
			t.Errorf("POST %s: %d, want %d (%s)", body, rec.Code, want, rec.Body.String())
		}
	}
}

// Platform fees are hidden from buyers; the VAT inside their own total is not.
func TestMapOrderViewShowsVATToBuyers(t *testing.T) {
	dto := mapOrderView(&orderv1.Order{TotalPayableVnd: 540_000, VatBps: 800, VatVnd: 40_000, PaymentFeeBps: 100}, false, false)
	if dto.VATBps != 800 || dto.VATVND != 40_000 || dto.PaymentFeeBps != 0 {
		t.Errorf("buyer view: vat %d bps, %d VND, payment fee %d bps", dto.VATBps, dto.VATVND, dto.PaymentFeeBps)
	}
}
