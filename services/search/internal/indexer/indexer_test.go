package indexer

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/services/search/internal/db"
	"github.com/nexusmart/core/services/search/internal/store"
	"google.golang.org/grpc"
)

type recordingShopDBTX struct {
	mu      sync.Mutex
	shops   map[string]string
	records map[string]db.SearchShop
}

func newRecordingShopDBTX() *recordingShopDBTX {
	return &recordingShopDBTX{
		shops:   make(map[string]string),
		records: make(map[string]db.SearchShop),
	}
}

func (r *recordingShopDBTX) Exec(_ context.Context, sql string, args ...interface{}) (pgconn.CommandTag, error) {
	r.mu.Lock()
	defer r.mu.Unlock()

	switch {
	case strings.Contains(sql, "UpsertShopMetadata") && len(args) >= 6:
		sid, _ := args[0].(string)
		name, _ := args[1].(string)
		nameFolded, _ := args[2].(string)
		slug, _ := args[3].(string)
		status, _ := args[4].(string)
		ver, _ := args[5].(int64)
		r.shops[sid] = name
		existing, ok := r.records[sid]
		if !ok {
			r.records[sid] = db.SearchShop{
				ShopID:        sid,
				Name:          name,
				NameFolded:    nameFolded,
				Slug:          slug,
				Status:        status,
				StatusVersion: ver,
			}
		} else {
			if name != "" {
				existing.Name = name
			}
			if nameFolded != "" {
				existing.NameFolded = nameFolded
			}
			if slug != "" {
				existing.Slug = slug
			}
			if ver > existing.StatusVersion ||
				(ver == existing.StatusVersion && status == "SUSPENDED") ||
				(existing.StatusVersion == 0 && ver == 0) {
				existing.Status = status
			}
			if ver > existing.StatusVersion {
				existing.StatusVersion = ver
			}
			r.records[sid] = existing
		}
	case strings.Contains(sql, "UpsertSuspendedShop") && len(args) >= 1:
		sid, _ := args[0].(string)
		existing, ok := r.records[sid]
		if !ok {
			r.records[sid] = db.SearchShop{ShopID: sid, Status: "SUSPENDED"}
		} else if existing.StatusVersion == 0 {
			existing.Status = "SUSPENDED"
			r.records[sid] = existing
		}
	default:
		if len(args) >= 2 {
			if sid, ok := args[0].(string); ok {
				name, _ := args[1].(string)
				r.shops[sid] = name
			}
		}
	}
	return pgconn.NewCommandTag("INSERT 0 1"), nil
}

type sliceShopRows struct {
	items []db.SearchShop
	idx   int
}

func (s *sliceShopRows) Close()                                       {}
func (s *sliceShopRows) Err() error                                   { return nil }
func (s *sliceShopRows) CommandTag() pgconn.CommandTag                { return pgconn.NewCommandTag("SELECT") }
func (s *sliceShopRows) FieldDescriptions() []pgconn.FieldDescription { return nil }
func (s *sliceShopRows) RawValues() [][]byte                          { return nil }
func (s *sliceShopRows) Conn() *pgx.Conn                              { return nil }
func (s *sliceShopRows) Values() ([]any, error)                       { return nil, nil }
func (s *sliceShopRows) Next() bool {
	if s.idx >= len(s.items) {
		return false
	}
	s.idx++
	return true
}
func (s *sliceShopRows) Scan(dest ...any) error {
	item := s.items[s.idx-1]
	if len(dest) != 7 {
		return fmt.Errorf("unexpected scan dest len %d", len(dest))
	}
	*dest[0].(*string) = item.ShopID
	*dest[1].(*string) = item.Name
	*dest[2].(*string) = item.NameFolded
	*dest[3].(*string) = item.Slug
	*dest[4].(*string) = item.Status
	*dest[5].(*int64) = item.StatusVersion
	*dest[6].(*time.Time) = item.UpdatedAt
	return nil
}

func (r *recordingShopDBTX) Query(_ context.Context, sql string, _ ...interface{}) (pgx.Rows, error) {
	if strings.Contains(sql, "ListAllShops") {
		r.mu.Lock()
		items := make([]db.SearchShop, 0, len(r.records))
		for _, sh := range r.records {
			items = append(items, sh)
		}
		r.mu.Unlock()
		return &sliceShopRows{items: items}, nil
	}
	return nil, fmt.Errorf("unexpected Query call: %s", sql)
}

func (r *recordingShopDBTX) QueryRow(_ context.Context, _ string, _ ...interface{}) pgx.Row {
	return nil
}

type pagedUserClient struct {
	mu                   sync.Mutex
	shops                []*userv1.Shop
	internalByID         map[string]*userv1.Shop
	internalErr          error
	scriptedPages        [][]*userv1.Shop
	scriptedTotal        int64
	peerCap              int32
	omitTotal            bool
	repeatPage1          bool
	infiniteMode         bool
	calls                int32
	maxCalls             int32
	getShopInternalCalls int32
}

func (c *pagedUserClient) GetShopInternal(_ context.Context, req *userv1.GetShopInternalRequest, _ ...grpc.CallOption) (*userv1.GetShopInternalResponse, error) {
	c.mu.Lock()
	c.getShopInternalCalls++
	err := c.internalErr
	var sh *userv1.Shop
	if c.internalByID != nil && req != nil {
		sh = c.internalByID[req.GetShopId()]
	}
	c.mu.Unlock()
	if err != nil {
		return nil, err
	}
	return &userv1.GetShopInternalResponse{Shop: sh}, nil
}

func (c *pagedUserClient) ListPublicShops(_ context.Context, in *userv1.ListPublicShopsRequest, _ ...grpc.CallOption) (*userv1.ListPublicShopsResponse, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.calls++
	if c.maxCalls > 0 && c.calls > c.maxCalls {
		return nil, fmt.Errorf("safety abort: exceeded %d calls", c.maxCalls)
	}
	if c.infiniteMode {
		return &userv1.ListPublicShopsResponse{
			Shops: []*userv1.Shop{{
				Id:     fmt.Sprintf("shop-inf-%d", c.calls),
				Name:   fmt.Sprintf("Inf Shop %d", c.calls),
				Slug:   fmt.Sprintf("inf-%d", c.calls),
				Status: userv1.ShopStatus_SHOP_STATUS_ACTIVE,
			}},
			Total: 0,
		}, nil
	}

	if len(c.scriptedPages) > 0 {
		idx := int(in.GetPage() - 1)
		if idx < 0 || idx >= len(c.scriptedPages) {
			return &userv1.ListPublicShopsResponse{Total: c.scriptedTotal}, nil
		}
		return &userv1.ListPublicShopsResponse{
			Shops: c.scriptedPages[idx],
			Total: c.scriptedTotal,
		}, nil
	}

	page := in.GetPage()
	if page <= 0 {
		page = 1
	}
	if c.repeatPage1 {
		page = 1
	}
	ps := in.GetPageSize()
	if ps <= 0 {
		ps = 20
	}
	if c.peerCap > 0 && ps > c.peerCap {
		ps = c.peerCap
	}

	start := int((page - 1) * ps)
	if start > len(c.shops) {
		start = len(c.shops)
	}
	end := start + int(ps)
	if end > len(c.shops) {
		end = len(c.shops)
	}
	total := int64(len(c.shops))
	if c.omitTotal {
		total = 0
	}
	return &userv1.ListPublicShopsResponse{
		Shops: c.shops[start:end],
		Total: total,
	}, nil
}

func makeTestShops(n int) []*userv1.Shop {
	out := make([]*userv1.Shop, 0, n)
	for i := 1; i <= n; i++ {
		out = append(out, &userv1.Shop{
			Id:     fmt.Sprintf("shop-%04d", i),
			Name:   fmt.Sprintf("Shop %04d", i),
			Slug:   fmt.Sprintf("shop-%04d", i),
			Status: userv1.ShopStatus_SHOP_STATUS_ACTIVE,
		})
	}
	return out
}

func TestSyncShops_IndependentOfPeerPageSizeCeiling(t *testing.T) {
	t.Run("user service ceiling 100 with 250 shops syncs all 250", func(t *testing.T) {
		rec := newRecordingShopDBTX()
		client := &pagedUserClient{
			shops:   makeTestShops(250),
			peerCap: 100,
		}
		idx := New(context.Background(), store.NewWithDBTX(rec), nil, nil, nil, client, nil, slog.New(slog.NewTextHandler(io.Discard, nil)))
		defer idx.Stop()

		if err := idx.syncShops(context.Background()); err != nil {
			t.Fatalf("syncShops failed: %v", err)
		}
		if len(rec.shops) != 250 {
			t.Fatalf("synced %d shops, want 250 (truncated by peer ceiling 100)", len(rec.shops))
		}
		if client.calls != 3 {
			t.Fatalf("ListPublicShops calls = %d, want 3", client.calls)
		}
	})

	t.Run("smaller peer ceiling 30 with 135 shops syncs all 135", func(t *testing.T) {
		rec := newRecordingShopDBTX()
		client := &pagedUserClient{
			shops:   makeTestShops(135),
			peerCap: 30,
		}
		idx := New(context.Background(), store.NewWithDBTX(rec), nil, nil, nil, client, nil, slog.New(slog.NewTextHandler(io.Discard, nil)))
		defer idx.Stop()

		if err := idx.syncShops(context.Background()); err != nil {
			t.Fatalf("syncShops failed: %v", err)
		}
		if len(rec.shops) != 135 {
			t.Fatalf("synced %d shops, want 135 (truncated by peer ceiling 30)", len(rec.shops))
		}
		if client.calls != 5 {
			t.Fatalf("ListPublicShops calls = %d, want 5", client.calls)
		}
	})

	t.Run("stops on empty page when peer omits total", func(t *testing.T) {
		rec := newRecordingShopDBTX()
		client := &pagedUserClient{
			shops:     makeTestShops(65),
			peerCap:   30,
			omitTotal: true,
		}
		idx := New(context.Background(), store.NewWithDBTX(rec), nil, nil, nil, client, nil, slog.New(slog.NewTextHandler(io.Discard, nil)))
		defer idx.Stop()

		if err := idx.syncShops(context.Background()); err != nil {
			t.Fatalf("syncShops failed: %v", err)
		}
		if len(rec.shops) != 65 {
			t.Fatalf("synced %d shops, want 65 when total is omitted", len(rec.shops))
		}
		if client.calls != 4 {
			t.Fatalf("ListPublicShops calls = %d, want 4 (3 non-empty + 1 empty terminator)", client.calls)
		}
	})

	t.Run("guards against infinite loop when peer repeats same page", func(t *testing.T) {
		rec := newRecordingShopDBTX()
		client := &pagedUserClient{
			shops:       makeTestShops(200),
			peerCap:     100,
			repeatPage1: true,
			maxCalls:    10,
		}
		idx := New(context.Background(), store.NewWithDBTX(rec), nil, nil, nil, client, nil, slog.New(slog.NewTextHandler(io.Discard, nil)))
		defer idx.Stop()

		if err := idx.syncShops(context.Background()); err == nil {
			t.Fatalf("expected error when peer repeats identical page without forward progress")
		}
		if client.calls != 2 {
			t.Fatalf("expected syncShops to stop on page 2 after detecting zero progress, got %d calls", client.calls)
		}
	})

	t.Run("guards against infinite loop when peer keeps yielding new shops beyond maxShopSyncPages", func(t *testing.T) {
		origMax := maxShopSyncPages
		maxShopSyncPages = 5
		t.Cleanup(func() { maxShopSyncPages = origMax })

		rec := newRecordingShopDBTX()
		client := &pagedUserClient{
			infiniteMode: true,
			maxCalls:     20,
		}
		idx := New(context.Background(), store.NewWithDBTX(rec), nil, nil, nil, client, nil, slog.New(slog.NewTextHandler(io.Discard, nil)))
		defer idx.Stop()

		if err := idx.syncShops(context.Background()); err == nil {
			t.Fatalf("expected error when peer exceeds maxShopSyncPages")
		}
		if client.calls != 5 {
			t.Fatalf("expected syncShops to stop at maxShopSyncPages=5, got %d calls", client.calls)
		}
	})

	t.Run("empty shop catalog with total=0 completes cleanly", func(t *testing.T) {
		rec := newRecordingShopDBTX()
		client := &pagedUserClient{
			shops:    nil,
			peerCap:  100,
			maxCalls: 5,
		}
		idx := New(context.Background(), store.NewWithDBTX(rec), nil, nil, nil, client, nil, slog.New(slog.NewTextHandler(io.Discard, nil)))
		defer idx.Stop()

		if err := idx.syncShops(context.Background()); err != nil {
			t.Fatalf("syncShops on empty catalog failed: %v", err)
		}
		if len(rec.shops) != 0 {
			t.Fatalf("expected 0 synced shops, got %d", len(rec.shops))
		}
		if client.calls != 1 {
			t.Fatalf("expected 1 ListPublicShops call for empty catalog, got %d", client.calls)
		}
	})

	t.Run("overlapping pages stop by unique seen count instead of raw fetched count", func(t *testing.T) {
		all := makeTestShops(5)
		rec := newRecordingShopDBTX()
		client := &pagedUserClient{
			scriptedPages: [][]*userv1.Shop{
				{all[0], all[1]},
				{all[1], all[2]},
				{all[2], all[3]},
				{all[4]},
			},
			scriptedTotal: 5,
			maxCalls:      10,
		}
		idx := New(context.Background(), store.NewWithDBTX(rec), nil, nil, nil, client, nil, slog.New(slog.NewTextHandler(io.Discard, nil)))
		defer idx.Stop()

		if err := idx.syncShops(context.Background()); err != nil {
			t.Fatalf("syncShops with overlapping pages failed: %v", err)
		}
		if len(rec.shops) != 5 {
			t.Fatalf("synced %d unique shops, want 5 (stopped early on raw fetched count)", len(rec.shops))
		}
		if client.calls != 4 {
			t.Fatalf("ListPublicShops calls = %d, want 4", client.calls)
		}
	})
}

func TestHandleShopReviewed_RequiresServiceTokenManager(t *testing.T) {
	client := &pagedUserClient{}
	idx := New(context.Background(), nil, nil, nil, nil, client, nil, slog.New(slog.NewTextHandler(io.Discard, nil)))
	defer idx.Stop()

	if err := idx.HandleShopReviewed(context.Background(), "evt-approve-no-svc-auth", ShopReviewedInput{
		ShopID:   "shop-susp-7",
		ShopName: "Fallback Name",
		Decision: "APPROVE",
	}); err == nil {
		t.Fatalf("expected fail-closed error when svcAuth is nil")
	}

	client.mu.Lock()
	calls := client.getShopInternalCalls
	client.mu.Unlock()
	if calls != 0 {
		t.Fatalf("must not call GetShopInternal when svcAuth is nil, got %d calls", calls)
	}
}

func TestSyncShops_ReconcilesAbsentActiveShops(t *testing.T) {
	t.Run("refreshes absent ACTIVE shop via GetShopInternal when service auth is configured", func(t *testing.T) {
		rec := newRecordingShopDBTX()
		rec.records["shop-active"] = db.SearchShop{
			ShopID: "shop-active", Name: "Active Shop", Slug: "active-shop", Status: "ACTIVE", StatusVersion: 1,
		}
		rec.records["shop-now-suspended"] = db.SearchShop{
			ShopID: "shop-now-suspended", Name: "Was Active", Slug: "was-active", Status: "ACTIVE", StatusVersion: 2,
		}

		svcMgr, err := authtest.NewServiceManager("search-service", "test-secret", auth.ServiceTokenTTL)
		if err != nil {
			t.Fatalf("NewServiceManager: %v", err)
		}
		client := &pagedUserClient{
			shops: []*userv1.Shop{
				{Id: "shop-active", Name: "Active Shop", Slug: "active-shop", Status: userv1.ShopStatus_SHOP_STATUS_ACTIVE, StatusVersion: 1},
			},
			internalByID: map[string]*userv1.Shop{
				"shop-now-suspended": {
					Id:            "shop-now-suspended",
					Name:          "Was Active",
					Slug:          "was-active",
					Status:        userv1.ShopStatus_SHOP_STATUS_SUSPENDED,
					StatusVersion: 5,
				},
			},
		}
		idx := New(context.Background(), store.NewWithDBTX(rec), nil, nil, nil, client, svcMgr, slog.New(slog.NewTextHandler(io.Discard, nil)))
		defer idx.Stop()

		if err := idx.syncShops(context.Background()); err != nil {
			t.Fatalf("syncShops failed: %v", err)
		}
		got := rec.records["shop-now-suspended"]
		if got.Status != "SUSPENDED" || got.StatusVersion != 5 {
			t.Fatalf("M-21: expected shop-now-suspended reconciled to SUSPENDED v5, got %+v", got)
		}
		if rec.records["shop-active"].Status != "ACTIVE" {
			t.Fatalf("expected shop-active to remain ACTIVE, got %+v", rec.records["shop-active"])
		}
		if client.getShopInternalCalls != 1 {
			t.Fatalf("expected 1 GetShopInternal call for absent shop, got %d", client.getShopInternalCalls)
		}
	})

	t.Run("falls back to upserting SUSPENDED when GetShopInternal is unavailable for unversioned shop", func(t *testing.T) {
		rec := newRecordingShopDBTX()
		rec.records["shop-absent"] = db.SearchShop{
			ShopID: "shop-absent", Name: "Gone From Public", Slug: "gone", Status: "ACTIVE", StatusVersion: 0,
		}
		client := &pagedUserClient{
			shops: []*userv1.Shop{
				{Id: "shop-still-active", Name: "Still Active", Slug: "still-active", Status: userv1.ShopStatus_SHOP_STATUS_ACTIVE, StatusVersion: 1},
			},
		}
		// svcAuth is nil -> GetShopInternal is unavailable.
		idx := New(context.Background(), store.NewWithDBTX(rec), nil, nil, nil, client, nil, slog.New(slog.NewTextHandler(io.Discard, nil)))
		defer idx.Stop()

		if err := idx.syncShops(context.Background()); err != nil {
			t.Fatalf("syncShops failed: %v", err)
		}
		if got := rec.records["shop-absent"].Status; got != "SUSPENDED" {
			t.Fatalf("M-21: expected absent ACTIVE shop to be marked SUSPENDED, got %q", got)
		}
		if client.getShopInternalCalls != 0 {
			t.Fatalf("must not call GetShopInternal when svcAuth is nil, got %d", client.getShopInternalCalls)
		}
	})
}
