package store

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/nexusmart/core/services/promotion/internal/domain"
)

const giftProgramColumns = `id, shop_id, name, starts_at, ends_at, ended_at, buy_quantity, gift_quantity, gift_sku_id,
	min_order_vnd, max_gifts_per_order, per_user_limit, total_limit, gifted_count, rules_version,
	created_by, created_at, updated_at`

// maxActiveGiftPrograms bounds one lookup. A SKU is in at most one live program, and callers send at most 200 SKUs.
const maxActiveGiftPrograms = 200

func scanGiftProgram(row rowScanner) (*domain.GiftProgram, error) {
	var p domain.GiftProgram
	if err := row.Scan(
		&p.ID, &p.ShopID, &p.Name, &p.StartsAt, &p.EndsAt, &p.EndedAt, &p.BuyQuantity, &p.GiftQuantity, &p.GiftSKUID,
		&p.MinOrderVND, &p.MaxGiftsPerOrder, &p.PerUserLimit, &p.TotalLimit, &p.GiftedCount, &p.RulesVersion,
		&p.CreatedBy, &p.CreatedAt, &p.UpdatedAt,
	); err != nil {
		return nil, err
	}
	return &p, nil
}

func (s *PostgresStore) CreateGiftProgram(ctx context.Context, p domain.GiftProgram, now time.Time) (*domain.GiftProgram, error) {
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return nil, fmt.Errorf("begin create gift program tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	if err := checkGiftProgramOverlapInTx(ctx, tx, p, now); err != nil {
		return nil, err
	}
	out, err := scanGiftProgram(tx.QueryRow(ctx, `
		INSERT INTO shop_gift_programs (
			id, shop_id, name, starts_at, ends_at, buy_quantity, gift_quantity, gift_sku_id,
			min_order_vnd, max_gifts_per_order, per_user_limit, total_limit, created_by, created_at, updated_at
		) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $14)
		RETURNING `+giftProgramColumns,
		uuid.NewString(), p.ShopID, p.Name, p.StartsAt.UTC(), p.EndsAt.UTC(), p.BuyQuantity, p.GiftQuantity, p.GiftSKUID,
		p.MinOrderVND, p.MaxGiftsPerOrder, p.PerUserLimit, p.TotalLimit, p.CreatedBy, now.UTC(),
	))
	if err != nil {
		return nil, fmt.Errorf("insert gift program: %w", err)
	}
	if err := insertGiftProgramSKUsInTx(ctx, tx, out.ID, p.SKUs); err != nil {
		return nil, err
	}
	out.SKUs = p.SKUs
	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit create gift program: %w", err)
	}
	return out, nil
}

// UpdateGiftProgram applies mutate to the locked row. Setting EndedAt ends the program.
func (s *PostgresStore) UpdateGiftProgram(ctx context.Context, programID string, now time.Time, mutate func(cur *domain.GiftProgram) error) (*domain.GiftProgram, error) {
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return nil, fmt.Errorf("begin update gift program tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	cur, err := scanGiftProgram(tx.QueryRow(ctx, `SELECT `+giftProgramColumns+` FROM shop_gift_programs WHERE id = $1 FOR UPDATE`, programID))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("lock gift program: %w", err)
	}
	if err := loadGiftProgramSKUs(ctx, tx, []*domain.GiftProgram{cur}); err != nil {
		return nil, err
	}
	if err := mutate(cur); err != nil {
		return nil, err
	}
	if cur.EndedAt == nil {
		if err := checkGiftProgramOverlapInTx(ctx, tx, *cur, now); err != nil {
			return nil, err
		}
	}
	out, err := scanGiftProgram(tx.QueryRow(ctx, `
		UPDATE shop_gift_programs
		SET name = $2, starts_at = $3, ends_at = $4, ended_at = $5, buy_quantity = $6, gift_quantity = $7,
			gift_sku_id = $8, min_order_vnd = $9, max_gifts_per_order = $10, per_user_limit = $11, total_limit = $12,
			rules_version = rules_version + 1, updated_at = $13
		WHERE id = $1
		RETURNING `+giftProgramColumns,
		cur.ID, cur.Name, cur.StartsAt.UTC(), cur.EndsAt.UTC(), cur.EndedAt, cur.BuyQuantity, cur.GiftQuantity,
		cur.GiftSKUID, cur.MinOrderVND, cur.MaxGiftsPerOrder, cur.PerUserLimit, cur.TotalLimit, now.UTC(),
	))
	if err != nil {
		return nil, fmt.Errorf("update gift program: %w", err)
	}
	if _, err := tx.Exec(ctx, `DELETE FROM shop_gift_program_skus WHERE program_id = $1`, out.ID); err != nil {
		return nil, fmt.Errorf("clear gift program skus: %w", err)
	}
	if err := insertGiftProgramSKUsInTx(ctx, tx, out.ID, cur.SKUs); err != nil {
		return nil, err
	}
	out.SKUs = cur.SKUs
	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit update gift program: %w", err)
	}
	return out, nil
}

func (s *PostgresStore) ListGiftPrograms(ctx context.Context, shopID, statusFilter string, now time.Time, page, pageSize int32) ([]domain.GiftProgram, int64, error) {
	page, pageSize = normalizePage(page, pageSize)
	const where = `
		($1 = '' OR shop_id = $1)
		AND ($2 = '' OR $2 = CASE
			WHEN ended_at IS NOT NULL OR ends_at <= $3 THEN 'ENDED'
			WHEN starts_at > $3 THEN 'SCHEDULED'
			ELSE 'ACTIVE' END)`

	var total int64
	if err := s.pool.QueryRow(ctx, `SELECT COUNT(1) FROM shop_gift_programs WHERE `+where, shopID, statusFilter, now.UTC()).Scan(&total); err != nil {
		return nil, 0, fmt.Errorf("count gift programs: %w", err)
	}
	programs, err := s.queryGiftPrograms(ctx,
		`SELECT `+giftProgramColumns+` FROM shop_gift_programs WHERE `+where+`
			ORDER BY (ended_at IS NOT NULL OR ends_at <= $3), created_at DESC, id LIMIT $4 OFFSET $5`,
		shopID, statusFilter, now.UTC(), pageSize, (page-1)*pageSize)
	return programs, total, err
}

func (s *PostgresStore) ListActiveGiftPrograms(ctx context.Context, skuIDs []string, shopID string, now time.Time) ([]domain.GiftProgram, error) {
	if skuIDs == nil {
		skuIDs = []string{}
	}
	return s.queryGiftPrograms(ctx, `
		SELECT `+giftProgramColumns+`
		FROM shop_gift_programs p
		WHERE p.ended_at IS NULL AND p.starts_at <= $1 AND p.ends_at > $1
		  AND ($2 = '' OR p.shop_id = $2)
		  AND (cardinality($3::text[]) = 0 OR EXISTS (
		      SELECT 1 FROM shop_gift_program_skus ps WHERE ps.program_id = p.id AND ps.sku_id = ANY($3::text[])
		  ))
		  AND NOT EXISTS (SELECT 1 FROM shop_suspension_state sss WHERE sss.shop_id = p.shop_id AND sss.suspended)
		ORDER BY p.starts_at, p.id
		LIMIT $4`,
		now.UTC(), shopID, skuIDs, maxActiveGiftPrograms)
}

func (s *PostgresStore) queryGiftPrograms(ctx context.Context, q string, args ...any) ([]domain.GiftProgram, error) {
	rows, err := s.pool.Query(ctx, q, args...)
	if err != nil {
		return nil, fmt.Errorf("query gift programs: %w", err)
	}
	found, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (*domain.GiftProgram, error) { return scanGiftProgram(row) })
	if err != nil {
		return nil, fmt.Errorf("scan gift programs: %w", err)
	}
	if err := loadGiftProgramSKUs(ctx, s.pool, found); err != nil {
		return nil, err
	}
	out := make([]domain.GiftProgram, 0, len(found))
	for _, p := range found {
		out = append(out, *p)
	}
	return out, nil
}

func loadGiftProgramSKUs(ctx context.Context, q queryRower, programs []*domain.GiftProgram) error {
	if len(programs) == 0 {
		return nil
	}
	byID := make(map[string]*domain.GiftProgram, len(programs))
	ids := make([]string, 0, len(programs))
	for _, p := range programs {
		byID[p.ID] = p
		ids = append(ids, p.ID)
	}
	rows, err := q.Query(ctx, `
		SELECT program_id, sku_id, product_id FROM shop_gift_program_skus WHERE program_id = ANY($1) ORDER BY program_id, sku_id`, ids)
	if err != nil {
		return fmt.Errorf("query gift program skus: %w", err)
	}
	var programID string
	var sku domain.GiftProgramSKU
	if _, err := pgx.ForEachRow(rows, []any{&programID, &sku.SKUID, &sku.ProductID}, func() error {
		byID[programID].SKUs = append(byID[programID].SKUs, sku)
		return nil
	}); err != nil {
		return fmt.Errorf("scan gift program skus: %w", err)
	}
	return nil
}

func insertGiftProgramSKUsInTx(ctx context.Context, tx pgx.Tx, programID string, skus []domain.GiftProgramSKU) error {
	skuIDs := make([]string, 0, len(skus))
	productIDs := make([]string, 0, len(skus))
	for _, s := range skus {
		skuIDs = append(skuIDs, s.SKUID)
		productIDs = append(productIDs, s.ProductID)
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO shop_gift_program_skus (program_id, sku_id, product_id)
		SELECT $1, t.sku_id, t.product_id FROM unnest($2::text[], $3::text[]) AS t(sku_id, product_id)`,
		programID, skuIDs, productIDs); err != nil {
		return fmt.Errorf("insert gift program skus: %w", err)
	}
	return nil
}

// checkGiftProgramOverlapInTx keeps every SKU in at most one gift program at a time. Per-SKU advisory
// locks, taken in sorted order, stop two concurrent saves from both passing the check.
func checkGiftProgramOverlapInTx(ctx context.Context, tx pgx.Tx, p domain.GiftProgram, now time.Time) error {
	skuIDs := make([]string, 0, len(p.SKUs))
	for _, s := range p.SKUs {
		skuIDs = append(skuIDs, s.SKUID)
	}
	sort.Strings(skuIDs)
	for _, id := range skuIDs {
		if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, "gift_sku:"+id); err != nil {
			return fmt.Errorf("lock gift program sku: %w", err)
		}
	}
	var conflict string
	err := tx.QueryRow(ctx, `
		SELECT ps.sku_id
		FROM shop_gift_program_skus ps
		JOIN shop_gift_programs p ON p.id = ps.program_id
		WHERE ps.sku_id = ANY($1) AND p.id <> $2
		  AND p.ended_at IS NULL AND p.ends_at > $3
		  AND p.starts_at < $5 AND p.ends_at > $4
		ORDER BY ps.sku_id
		LIMIT 1`,
		skuIDs, p.ID, now.UTC(), p.StartsAt.UTC(), p.EndsAt.UTC()).Scan(&conflict)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("check overlapping gift program: %w", err)
	}
	return fmt.Errorf("%w: %s", ErrOverlappingGiftProgram, conflict)
}

// reserveGiftsInTx takes the gift quota. One statement checks the window, the quota and that the rules are
// still those the gifts were computed from.
func reserveGiftsInTx(ctx context.Context, tx pgx.Tx, gifts []domain.ReservedGift, now time.Time) ([]usageCheck, error) {
	checks := make([]usageCheck, 0, len(gifts))
	for _, g := range mergeGiftsByProgram(gifts) {
		var perUserLimit int32
		err := tx.QueryRow(ctx, `
			UPDATE shop_gift_programs
			SET gifted_count = gifted_count + $2
			WHERE id = $1 AND rules_version = $3
			  AND ended_at IS NULL AND starts_at <= $4 AND ends_at > $4
			  AND (total_limit = 0 OR gifted_count + $2 <= total_limit)
			RETURNING per_user_limit`,
			g.GiftProgramID, g.Quantity, g.RulesVersion, now).Scan(&perUserLimit)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, fmt.Errorf("%w: gift program %s", ErrGiftNotEligibleForCommit, g.GiftProgramID)
		}
		if err != nil {
			return nil, fmt.Errorf("reserve gift quota: %w", err)
		}
		checks = append(checks, usageCheck{kind: domain.UsageKindGift, targetID: g.GiftProgramID, qty: g.Quantity, limit: perUserLimit})
	}
	return checks, nil
}

// mergeGiftsByProgram sums units per program, ordered by ID to keep one lock order.
func mergeGiftsByProgram(gifts []domain.ReservedGift) []domain.ReservedGift {
	byID := make(map[string]domain.ReservedGift, len(gifts))
	for _, g := range gifts {
		if prev, ok := byID[g.GiftProgramID]; ok {
			g.Quantity += prev.Quantity
		}
		byID[g.GiftProgramID] = g
	}
	out := make([]domain.ReservedGift, 0, len(byID))
	for _, g := range byID {
		out = append(out, g)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].GiftProgramID < out[j].GiftProgramID })
	return out
}
