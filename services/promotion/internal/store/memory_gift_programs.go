package store

import (
	"context"
	"fmt"
	"sort"
	"time"

	"github.com/google/uuid"

	"github.com/nexusmart/core/services/promotion/internal/domain"
)

func (m *MemoryStore) CreateGiftProgram(_ context.Context, p domain.GiftProgram, now time.Time) (*domain.GiftProgram, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if err := m.checkGiftProgramOverlapLocked(p, now); err != nil {
		return nil, err
	}
	p.ID = uuid.NewString()
	p.RulesVersion = 1
	p.CreatedAt, p.UpdatedAt = now, now
	m.giftPrograms[p.ID] = cloneGiftProgram(p)
	return &p, nil
}

func (m *MemoryStore) UpdateGiftProgram(_ context.Context, programID string, now time.Time, mutate func(cur *domain.GiftProgram) error) (*domain.GiftProgram, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	stored, ok := m.giftPrograms[programID]
	if !ok {
		return nil, ErrNotFound
	}
	cur := cloneGiftProgram(stored)
	if err := mutate(&cur); err != nil {
		return nil, err
	}
	if cur.EndedAt == nil {
		if err := m.checkGiftProgramOverlapLocked(cur, now); err != nil {
			return nil, err
		}
	}
	cur.RulesVersion++
	cur.UpdatedAt = now
	m.giftPrograms[programID] = cloneGiftProgram(cur)
	return &cur, nil
}

func (m *MemoryStore) ListGiftPrograms(_ context.Context, shopID, statusFilter string, now time.Time, page, pageSize int32) ([]domain.GiftProgram, int64, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var all []domain.GiftProgram
	for _, p := range m.giftPrograms {
		if (shopID == "" || p.ShopID == shopID) && (statusFilter == "" || p.EffectiveStatus(now) == statusFilter) {
			all = append(all, cloneGiftProgram(p))
		}
	}
	ended := func(p domain.GiftProgram) bool { return p.EffectiveStatus(now) == domain.ShopProgramStatusEnded }
	sort.Slice(all, func(i, j int) bool {
		if ended(all[i]) != ended(all[j]) {
			return ended(all[j])
		}
		if !all[i].CreatedAt.Equal(all[j].CreatedAt) {
			return all[i].CreatedAt.After(all[j].CreatedAt)
		}
		return all[i].ID < all[j].ID
	})
	page, pageSize = normalizePage(page, pageSize)
	start := min(int((page-1)*pageSize), len(all))
	end := min(start+int(pageSize), len(all))
	return all[start:end], int64(len(all)), nil
}

func (m *MemoryStore) ListActiveGiftPrograms(_ context.Context, skuIDs []string, shopID string, now time.Time) ([]domain.GiftProgram, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	wanted := make(map[string]bool, len(skuIDs))
	for _, id := range skuIDs {
		wanted[id] = true
	}
	out := []domain.GiftProgram{}
	for _, p := range m.giftPrograms {
		if p.EffectiveStatus(now) != domain.ShopProgramStatusActive || (shopID != "" && p.ShopID != shopID) || m.isShopSuspendedLocked(p.ShopID) {
			continue
		}
		matches := len(wanted) == 0
		for _, s := range p.SKUs {
			matches = matches || wanted[s.SKUID]
		}
		if matches {
			out = append(out, cloneGiftProgram(p))
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if !out[i].StartsAt.Equal(out[j].StartsAt) {
			return out[i].StartsAt.Before(out[j].StartsAt)
		}
		return out[i].ID < out[j].ID
	})
	return out, nil
}

func (m *MemoryStore) checkGiftProgramOverlapLocked(p domain.GiftProgram, now time.Time) error {
	for _, other := range m.giftPrograms {
		if other.ID == p.ID || other.EffectiveStatus(now) == domain.ShopProgramStatusEnded ||
			!other.StartsAt.Before(p.EndsAt) || !other.EndsAt.After(p.StartsAt) {
			continue
		}
		for _, theirs := range other.SKUs {
			for _, ours := range p.SKUs {
				if theirs.SKUID == ours.SKUID {
					return fmt.Errorf("%w: %s", ErrOverlappingGiftProgram, ours.SKUID)
				}
			}
		}
	}
	return nil
}

// checkGiftsLocked mirrors reserveGiftsInTx without changing anything.
func (m *MemoryStore) checkGiftsLocked(gifts []domain.ReservedGift, now time.Time) ([]usageCheck, error) {
	var checks []usageCheck
	for _, g := range mergeGiftsByProgram(gifts) {
		p, ok := m.giftPrograms[g.GiftProgramID]
		if !ok || p.RulesVersion != g.RulesVersion || p.EffectiveStatus(now) != domain.ShopProgramStatusActive ||
			(p.TotalLimit > 0 && p.GiftedCount+g.Quantity > p.TotalLimit) {
			return nil, fmt.Errorf("%w: gift program %s", ErrGiftNotEligibleForCommit, g.GiftProgramID)
		}
		checks = append(checks, usageCheck{kind: domain.UsageKindGift, targetID: p.ID, qty: g.Quantity, limit: p.PerUserLimit})
	}
	return checks, nil
}

// addGiftedLocked changes gifted_count by sign times the reserved units, never below zero.
func (m *MemoryStore) addGiftedLocked(gifts []domain.ReservedGift, sign int32) {
	for _, g := range gifts {
		if p, ok := m.giftPrograms[g.GiftProgramID]; ok {
			p.GiftedCount = max(p.GiftedCount+sign*g.Quantity, 0)
			m.giftPrograms[g.GiftProgramID] = p
		}
	}
}

func cloneGiftProgram(p domain.GiftProgram) domain.GiftProgram {
	p.SKUs = append([]domain.GiftProgramSKU(nil), p.SKUs...)
	return p
}
