package store

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"github.com/nexusmart/core/services/order/internal/db"
)

// ShopCustomerRow is one compute-on-read customer of a shop (orders grouped by buyer_id + notes/tags).
type ShopCustomerRow = db.ListShopCustomersRow

// CustomerStore reads shop customers computed from orders and writes seller CRM notes/tags (W2-A).
type CustomerStore interface {
	// ListShopCustomers returns one page of customers, the filtered total and up to 50 distinct tags of the shop.
	ListShopCustomers(ctx context.Context, arg db.ListShopCustomersParams) ([]ShopCustomerRow, int64, []string, error)
	// GetShopCustomer returns ErrNotFound when the buyer never ordered at the shop.
	GetShopCustomer(ctx context.Context, shopID, buyerID string) (ShopCustomerRow, error)
	ListShopCustomerOrders(ctx context.Context, arg db.ListShopCustomerOrdersParams) ([]db.ListShopCustomerOrdersRow, error)
	// UpsertShopCustomerNotes returns ErrNotFound when the buyer never ordered at the shop.
	UpsertShopCustomerNotes(ctx context.Context, arg db.UpsertShopCustomerNotesParams) error
}

var (
	_ CustomerStore = (*PostgresStore)(nil)
	_ CustomerStore = (*MemoryStore)(nil)
)

func (s *PostgresStore) ListShopCustomers(ctx context.Context, arg db.ListShopCustomersParams) ([]ShopCustomerRow, int64, []string, error) {
	if arg.BuyerIds == nil {
		arg.BuyerIds = []string{}
	}
	rows, err := s.queries.ListShopCustomers(ctx, arg)
	if err != nil {
		return nil, 0, nil, err
	}
	total, err := s.queries.CountShopCustomers(ctx, db.CountShopCustomersParams{
		ShopID:         arg.ShopID,
		KeywordPattern: arg.KeywordPattern,
		PhoneLast4:     arg.PhoneLast4,
		Tag:            arg.Tag,
		MinSpentVnd:    arg.MinSpentVnd,
		MinOrders:      arg.MinOrders,
		BuyerIds:       arg.BuyerIds,
	})
	if err != nil {
		return nil, 0, nil, err
	}
	tags, err := s.queries.ListShopCustomerAvailableTags(ctx, arg.ShopID)
	if err != nil {
		return nil, 0, nil, err
	}
	return rows, total, tags, nil
}

func (s *PostgresStore) GetShopCustomer(ctx context.Context, shopID, buyerID string) (ShopCustomerRow, error) {
	row, err := s.queries.GetShopCustomer(ctx, db.GetShopCustomerParams{ShopID: shopID, BuyerID: buyerID})
	if errors.Is(err, pgx.ErrNoRows) {
		return ShopCustomerRow{}, ErrNotFound
	}
	if err != nil {
		return ShopCustomerRow{}, err
	}
	return ShopCustomerRow(row), nil
}

func (s *PostgresStore) ListShopCustomerOrders(ctx context.Context, arg db.ListShopCustomerOrdersParams) ([]db.ListShopCustomerOrdersRow, error) {
	return s.queries.ListShopCustomerOrders(ctx, arg)
}

func (s *PostgresStore) UpsertShopCustomerNotes(ctx context.Context, arg db.UpsertShopCustomerNotesParams) error {
	// Orders are never deleted, so a check-then-upsert has no TOCTOU window that matters.
	ok, err := s.queries.ShopCustomerHasOrders(ctx, db.ShopCustomerHasOrdersParams{ShopID: arg.ShopID, BuyerID: arg.BuyerID})
	if err != nil {
		return err
	}
	if !ok {
		return ErrNotFound
	}
	return s.queries.UpsertShopCustomerNotes(ctx, arg)
}

// MemoryStore CRM stubs: compute-on-read customer aggregation runs in PostgresStore (tested in
// shop_customers_pg_w2_test.go); MemoryStore returns empty lists / ErrNotFound for unit tests.
func (m *MemoryStore) ListShopCustomers(_ context.Context, _ db.ListShopCustomersParams) ([]ShopCustomerRow, int64, []string, error) {
	return []ShopCustomerRow{}, 0, []string{}, nil
}

func (m *MemoryStore) GetShopCustomer(_ context.Context, _, _ string) (ShopCustomerRow, error) {
	return ShopCustomerRow{}, ErrNotFound
}

func (m *MemoryStore) ListShopCustomerOrders(_ context.Context, _ db.ListShopCustomerOrdersParams) ([]db.ListShopCustomerOrdersRow, error) {
	return []db.ListShopCustomerOrdersRow{}, nil
}

func (m *MemoryStore) UpsertShopCustomerNotes(_ context.Context, _ db.UpsertShopCustomerNotesParams) error {
	return ErrNotFound
}
