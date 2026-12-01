package service

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"strings"
	"testing"

	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/services/user/internal/db"
	"github.com/nexusmart/core/services/user/internal/events"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

type failAuditQuerier struct {
	db.Querier
	err error
}

func (q *failAuditQuerier) InsertAuditLog(_ context.Context, _ db.InsertAuditLogParams) (db.AuditLog, error) {
	return db.AuditLog{}, q.err
}

type failAuditStore struct {
	db.Store
	err error
}

func (s *failAuditStore) WithTx(ctx context.Context, fn func(q db.Querier) error) error {
	return s.Store.WithTx(ctx, func(q db.Querier) error {
		return fn(&failAuditQuerier{Querier: q, err: s.err})
	})
}

func TestUCA01_AdminReviewShop_WritesOutboxAndRollsBackOnTxError(t *testing.T) {
	srv, store, _, pub, _ := newTestHarness(t)
	trigger := make(chan struct{}, 4)
	srv.outboxTrigger = trigger

	adminCtx := ctxWithUser("admin-uc-a01", RoleSuperAdmin, "")

	createPendingShop := func(email, fullName, shopName string) (ownerID, shopID string) {
		t.Helper()
		reg, err := srv.Register(context.Background(), &userv1.RegisterRequest{
			FullName: fullName,
			Email:    email,
			Phone:    "0912345678",
			Password: "Password123!",
		})
		if err != nil {
			t.Fatalf("Register %s: %v", email, err)
		}
		otp := pub.userRegistered[len(pub.userRegistered)-1].OTP
		if _, err := srv.VerifyOTP(context.Background(), &userv1.VerifyOTPRequest{Email: email, Otp: otp}); err != nil {
			t.Fatalf("VerifyOTP %s: %v", email, err)
		}
		ownerCtx := ctxWithUser(reg.GetUserId(), RoleBuyer, "")
		addr, err := srv.CreateAddress(ownerCtx, &userv1.CreateAddressRequest{
			RecipientName:  fullName,
			RecipientPhone: "0912345678",
			ProvinceCode:   "79",
			ProvinceName:   "Ho Chi Minh",
			WardCode:       "26734",
			WardName:       "Ben Nghe",
			StreetAddress:  "123 Le Loi",
			IsDefault:      true,
		})
		if err != nil {
			t.Fatalf("CreateAddress: %v", err)
		}
		shopResp, err := srv.RegisterShop(ownerCtx, &userv1.RegisterShopRequest{
			Name:               shopName,
			Description:        "Shop test",
			PickupAddressId:    addr.GetAddress().GetId(),
			ContactPhone:       "0912345678",
			BusinessLicenseDoc: "GPKD-A01.pdf",
		})
		if err != nil {
			t.Fatalf("RegisterShop: %v", err)
		}
		return reg.GetUserId(), shopResp.GetShop().GetId()
	}

	// 1. APPROVE writes 1 outbox row in transaction and notifies outbox relay; works even with nil publisher.
	owner1, shop1 := createPendingShop("a01-approve@example.com", "Chủ Cửa Hàng Một", "Cửa Hàng Một")
	srv.pub = nil // Prove AdminReviewShop does not depend on direct NATS publisher.
	if _, err := srv.AdminReviewShop(adminCtx, &userv1.AdminReviewShopRequest{
		ShopId:   shop1,
		Decision: userv1.ReviewDecision_REVIEW_DECISION_APPROVE,
	}); err != nil {
		t.Fatalf("AdminReviewShop(APPROVE): %v", err)
	}
	srv.pub = pub

	store.mu.Lock()
	outboxSnap := append([]db.OutboxEvent(nil), store.outboxEvents...)
	store.mu.Unlock()
	if len(outboxSnap) != 1 {
		t.Fatalf("outbox count after APPROVE = %d, want 1", len(outboxSnap))
	}
	ev := outboxSnap[0]
	if ev.EventType != events.SubjectShopReviewed || ev.AggregateID != shop1 {
		t.Fatalf("outbox row = (type=%q agg=%q), want (%q, %q)", ev.EventType, ev.AggregateID, events.SubjectShopReviewed, shop1)
	}
	var payload events.ShopReviewedPayload
	if err := json.Unmarshal(ev.PayloadJSON, &payload); err != nil {
		t.Fatalf("unmarshal payload: %v", err)
	}
	if payload.ShopID != shop1 || payload.OwnerUserID != owner1 || payload.ShopName != "Cửa Hàng Một" || payload.Decision != "APPROVE" || payload.Reason != "" {
		t.Fatalf("unexpected APPROVE payload: %+v", payload)
	}
	select {
	case <-trigger:
	default:
		t.Fatalf("expected outboxTrigger notification after AdminReviewShop")
	}

	// 2. REJECT writes 1 outbox row with decision=REJECT and reason.
	owner2, shop2 := createPendingShop("a01-reject@example.com", "Chủ Cửa Hàng Hai", "Cửa Hàng Hai")
	if _, err := srv.AdminReviewShop(adminCtx, &userv1.AdminReviewShopRequest{
		ShopId:   shop2,
		Decision: userv1.ReviewDecision_REVIEW_DECISION_REJECT,
		Reason:   "Thiếu giấy phép kinh doanh",
	}); err != nil {
		t.Fatalf("AdminReviewShop(REJECT): %v", err)
	}
	store.mu.Lock()
	outboxSnap = append([]db.OutboxEvent(nil), store.outboxEvents...)
	store.mu.Unlock()
	if len(outboxSnap) != 2 {
		t.Fatalf("outbox count after REJECT = %d, want 2", len(outboxSnap))
	}
	var rejPayload events.ShopReviewedPayload
	if err := json.Unmarshal(outboxSnap[1].PayloadJSON, &rejPayload); err != nil {
		t.Fatalf("unmarshal REJECT payload: %v", err)
	}
	if rejPayload.ShopID != shop2 || rejPayload.OwnerUserID != owner2 || rejPayload.Decision != "REJECT" || rejPayload.Reason != "Thiếu giấy phép kinh doanh" {
		t.Fatalf("unexpected REJECT payload: %+v", rejPayload)
	}

	// 3. Transaction error (audit insert fails after outbox insert) rolls back outbox row atomically.
	_, shop3 := createPendingShop("a01-rollback@example.com", "Chủ Cửa Hàng Ba", "Cửa Hàng Ba")
	origStore := srv.store
	srv.store = &failAuditStore{Store: origStore, err: errors.New("simulated audit failure")}
	_, err := srv.AdminReviewShop(adminCtx, &userv1.AdminReviewShopRequest{
		ShopId:   shop3,
		Decision: userv1.ReviewDecision_REVIEW_DECISION_APPROVE,
	})
	srv.store = origStore
	if status.Code(err) != codes.Internal {
		t.Fatalf("AdminReviewShop on tx failure = %v, want Internal", err)
	}
	store.mu.Lock()
	outboxAfterFail := len(store.outboxEvents)
	store.mu.Unlock()
	if outboxAfterFail != 2 {
		t.Fatalf("outbox count after failed tx = %d, want 2 (rolled back)", outboxAfterFail)
	}
}

func TestUCA01_AdminReviewShop_PostgresOutboxAtomic(t *testing.T) {
	if strings.TrimSpace(os.Getenv("TEST_USER_DB_URL")) == "" {
		t.Skip("set TEST_USER_DB_URL to run real Postgres integration tests")
	}

	ctx := context.Background()
	pool, _ := openTempUserPGPool(t)
	if err := db.RunMigrations(ctx, pool); err != nil {
		t.Fatalf("RunMigrations: %v", err)
	}

	box := newTestBankAccountBox(t)
	srv, _, _ := newPGServerWithLog(t, pool, box, nil)

	adminID := insertPGUserWithRole(ctx, t, pool, "Admin Review PG", "pg-a01-admin@example.com", RoleSuperAdmin)
	adminCtx := ctxWithUser(adminID, RoleSuperAdmin, "")

	ownerID, shopID := insertPGUserShop(ctx, t, pool, "Shop PG A01", RoleBuyer, ShopStatusPending)

	if _, err := srv.AdminReviewShop(adminCtx, &userv1.AdminReviewShopRequest{
		ShopId:   shopID,
		Decision: userv1.ReviewDecision_REVIEW_DECISION_APPROVE,
	}); err != nil {
		t.Fatalf("AdminReviewShop(APPROVE) PG: %v", err)
	}

	var cnt int
	var payloadRaw []byte
	if err := pool.QueryRow(ctx, `
		SELECT COUNT(*), COALESCE((array_agg(payload_json))[1], '{}'::jsonb)
		FROM outbox_events
		WHERE aggregate_id = $1 AND event_type = 'user.shop_reviewed'
	`, shopID).Scan(&cnt, &payloadRaw); err != nil {
		t.Fatalf("query outbox_events: %v", err)
	}
	if cnt != 1 {
		t.Fatalf("PG outbox count = %d, want 1", cnt)
	}
	var got events.ShopReviewedPayload
	if err := json.Unmarshal(payloadRaw, &got); err != nil {
		t.Fatalf("unmarshal PG payload: %v", err)
	}
	if got.ShopID != shopID || got.OwnerUserID != ownerID || got.Decision != "APPROVE" {
		t.Fatalf("unexpected PG payload: %+v", got)
	}

	// Failed transaction (OWNER_NAME_CHANGED) must leave 0 outbox rows for the shop.
	_, shopFailID := insertPGUserShop(ctx, t, pool, "Shop PG A01 Fail", RoleBuyer, ShopStatusPending)
	if _, err := srv.AdminReviewShop(adminCtx, &userv1.AdminReviewShopRequest{
		ShopId:            shopFailID,
		Decision:          userv1.ReviewDecision_REVIEW_DECISION_APPROVE,
		ExpectedOwnerName: "Tên Khác Hoàn Toàn",
	}); status.Code(err) != codes.FailedPrecondition {
		t.Fatalf("AdminReviewShop mismatch PG = %v, want FailedPrecondition", err)
	}
	if err := pool.QueryRow(ctx, `
		SELECT COUNT(*) FROM outbox_events WHERE aggregate_id = $1
	`, shopFailID).Scan(&cnt); err != nil {
		t.Fatalf("count failed shop outbox: %v", err)
	}
	if cnt != 0 {
		t.Fatalf("PG outbox count after failed tx = %d, want 0", cnt)
	}
}
