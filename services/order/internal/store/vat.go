package store

import (
	"context"
	"slices"
	"time"

	"github.com/nexusmart/core/services/order/internal/db"
)

// VATStore keeps the append-only platform VAT schedule.
type VATStore interface {
	AddVATRate(ctx context.Context, arg db.InsertVATRateParams) (db.VatRate, error)
	// ListVATRates returns up to 100 entries, newest effective_from first.
	ListVATRates(ctx context.Context) ([]db.VatRate, error)
	// VATBPSAt returns the rate in force at t, or 0 when none is.
	VATBPSAt(ctx context.Context, t time.Time) (int32, error)
}

func (s *PostgresStore) AddVATRate(ctx context.Context, arg db.InsertVATRateParams) (db.VatRate, error) {
	return s.queries.InsertVATRate(ctx, arg)
}

func (s *PostgresStore) ListVATRates(ctx context.Context) ([]db.VatRate, error) {
	return s.queries.ListVATRates(ctx)
}

func (s *PostgresStore) VATBPSAt(ctx context.Context, t time.Time) (int32, error) {
	return s.queries.GetVATBPSAt(ctx, t)
}

func (m *MemoryStore) AddVATRate(_ context.Context, arg db.InsertVATRateParams) (db.VatRate, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	rate := db.VatRate{
		ID: arg.ID, Seq: int64(len(m.vatRates) + 1), VATBPS: arg.VATBPS, EffectiveFrom: arg.EffectiveFrom,
		CreatedBy: arg.CreatedBy, Note: arg.Note, CreatedAt: time.Now().UTC(),
	}
	m.vatRates = append(m.vatRates, rate)
	return rate, nil
}

func (m *MemoryStore) ListVATRates(_ context.Context) ([]db.VatRate, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	rates := slices.Clone(m.vatRates)
	slices.SortFunc(rates, func(a, b db.VatRate) int {
		if c := b.EffectiveFrom.Compare(a.EffectiveFrom); c != 0 {
			return c
		}
		return int(b.Seq - a.Seq)
	})
	return rates[:min(len(rates), 100)], nil
}

func (m *MemoryStore) VATBPSAt(ctx context.Context, t time.Time) (int32, error) {
	rates, err := m.ListVATRates(ctx)
	if err != nil {
		return 0, err
	}
	for _, r := range rates {
		if !r.EffectiveFrom.After(t) {
			return r.VATBPS, nil
		}
	}
	return 0, nil
}
