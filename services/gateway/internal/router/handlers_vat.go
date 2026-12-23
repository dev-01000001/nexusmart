package router

import (
	"context"
	"net/http"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	"github.com/nexusmart/core/services/gateway/internal/httpx"
)

const maxVATBps = 2000

type vatRateDTO struct {
	ID            string `json:"id"`
	VATBps        int32  `json:"vat_bps"`
	EffectiveFrom string `json:"effective_from,omitempty"`
	CreatedBy     string `json:"created_by"`
	Note          string `json:"note"`
	CreatedAt     string `json:"created_at,omitempty"`
}

func mapVATRate(r *orderv1.VatRateItem) *vatRateDTO {
	return &vatRateDTO{
		ID:            r.GetId(),
		VATBps:        r.GetVatBps(),
		EffectiveFrom: httpx.FormatTimestamp(r.GetEffectiveFrom()),
		CreatedBy:     r.GetCreatedBy(),
		Note:          r.GetNote(),
		CreatedAt:     httpx.FormatTimestamp(r.GetCreatedAt()),
	}
}

// handleGetPublicVATRate returns only the rate in force, so checkout can show the VAT inside the total.
func (h *handler) handleGetPublicVATRate(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := h.clients.PublicOutgoingContext(r.Context())
	defer cancel()
	resp, err := h.clients.Order.GetVatConfig(ctx, &orderv1.GetVatConfigRequest{})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"vat_bps": resp.GetCurrentVatBps()})
}

func (h *handler) handleAdminGetVATConfig(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := h.clients.OutgoingContext(r.Context())
	defer cancel()
	resp, err := h.clients.Order.GetVatConfig(ctx, &orderv1.GetVatConfigRequest{IncludeHistory: true})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}
	history := make([]*vatRateDTO, 0, len(resp.GetHistory()))
	for _, item := range resp.GetHistory() {
		history = append(history, mapVATRate(item))
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"current_vat_bps": resp.GetCurrentVatBps(),
		"history":         history,
	})
}

func (h *handler) handleAdminSetVATRate(w http.ResponseWriter, r *http.Request) {
	var body struct {
		VATBps        *int32 `json:"vat_bps"`
		EffectiveFrom string `json:"effective_from"`
		Note          string `json:"note"`
	}
	if err := httpx.DecodeJSON(r, &body); err != nil {
		httpx.WriteDecodeError(w, r, err)
		return
	}
	if body.VATBps == nil || *body.VATBps < 0 || *body.VATBps > maxVATBps {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "vat_bps is required and must be between 0 and 2000")
		return
	}
	effFrom, err := httpx.ParseTimestamp(body.EffectiveFrom)
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "invalid effective_from timestamp")
		return
	}

	ctx, cancel := h.clients.OutgoingContext(r.Context())
	defer cancel()

	h.captureAuditBefore(r, func(ctx context.Context) map[string]any {
		resp, err := h.clients.Order.GetVatConfig(ctx, &orderv1.GetVatConfigRequest{})
		if err != nil {
			return nil
		}
		return map[string]any{"vat_bps": resp.GetCurrentVatBps()}
	})

	resp, err := h.clients.Order.SetVatRate(ctx, &orderv1.SetVatRateRequest{
		VatBps:        *body.VATBps,
		EffectiveFrom: effFrom,
		Note:          body.Note,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusCreated, map[string]any{"rate": mapVATRate(resp.GetRate())})
}
