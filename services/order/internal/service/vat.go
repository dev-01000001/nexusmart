package service

import (
	"context"
	"strings"
	"unicode/utf8"

	"github.com/google/uuid"
	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/order/internal/db"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"
)

const (
	maxVATBPS       = 2000
	maxVATNoteRunes = 500
)

// VATIncluded returns the VAT already inside a VAT-inclusive total, rounded half up to a whole VND.
func VATIncluded(totalVND int64, bps int32) int64 {
	if totalVND <= 0 || bps <= 0 {
		return 0
	}
	base := 10000 + int64(bps)
	return (totalVND*int64(bps) + base/2) / base
}

// GetVatConfig returns the platform VAT rate in force. The rate is public; its history is for fee staff.
func (s *OrderService) GetVatConfig(ctx context.Context, req *orderv1.GetVatConfigRequest) (*orderv1.GetVatConfigResponse, error) {
	resp := &orderv1.GetVatConfigResponse{}
	if req.GetIncludeHistory() {
		caller, err := requireAuthenticatedCaller(ctx)
		if err != nil {
			return nil, err
		}
		if !caller.HasCapability(auth.CapFeesPaymentRead) {
			return nil, status.Error(codes.PermissionDenied, "fees.payment.read capability required to read the VAT history")
		}
		rates, err := s.store.ListVATRates(ctx)
		if err != nil {
			return nil, mapStoreError(err)
		}
		for _, r := range rates {
			resp.History = append(resp.History, vatRateToProto(r))
		}
	}
	bps, err := s.store.VATBPSAt(ctx, s.nowFn())
	if err != nil {
		return nil, mapStoreError(err)
	}
	resp.CurrentVatBps = bps
	return resp, nil
}

// SetVatRate appends a VAT rate to the schedule. Orders already placed keep the rate they were created with.
func (s *OrderService) SetVatRate(ctx context.Context, req *orderv1.SetVatRateRequest) (*orderv1.SetVatRateResponse, error) {
	caller, err := requireAuthenticatedCaller(ctx)
	if err != nil {
		return nil, err
	}
	if !caller.HasCapability(auth.CapFeesPaymentWrite) {
		return nil, status.Error(codes.PermissionDenied, "fees.payment.write capability required to change the VAT rate")
	}
	if req.GetVatBps() < 0 || req.GetVatBps() > maxVATBPS {
		return nil, status.Errorf(codes.InvalidArgument, "vat_bps must be between 0 and %d", maxVATBPS)
	}
	note := strings.TrimSpace(req.GetNote())
	if utf8.RuneCountInString(note) > maxVATNoteRunes {
		return nil, status.Errorf(codes.InvalidArgument, "note must be at most %d characters", maxVATNoteRunes)
	}
	effectiveFrom := s.nowFn()
	if req.GetEffectiveFrom() != nil {
		if err := req.GetEffectiveFrom().CheckValid(); err != nil {
			return nil, status.Error(codes.InvalidArgument, "invalid effective_from")
		}
		effectiveFrom = req.GetEffectiveFrom().AsTime()
	}
	rate, err := s.store.AddVATRate(ctx, db.InsertVATRateParams{
		ID: uuid.NewString(), VATBPS: req.GetVatBps(), EffectiveFrom: effectiveFrom, CreatedBy: caller.UserID, Note: note,
	})
	if err != nil {
		return nil, mapStoreError(err)
	}
	return &orderv1.SetVatRateResponse{Rate: vatRateToProto(rate)}, nil
}

func vatRateToProto(r db.VatRate) *orderv1.VatRateItem {
	return &orderv1.VatRateItem{
		Id: r.ID, VatBps: r.VATBPS, EffectiveFrom: timestamppb.New(r.EffectiveFrom),
		CreatedBy: r.CreatedBy, Note: r.Note, CreatedAt: timestamppb.New(r.CreatedAt),
	}
}
