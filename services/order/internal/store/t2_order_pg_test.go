package store

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"github.com/google/uuid"
	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	"github.com/nexusmart/core/services/order/internal/db"
	"github.com/nexusmart/core/services/order/internal/events"
)

func TestT2_L21_ResolveAwaitingShipmentOutboxMeta(t *testing.T) {
	evs := []db.ReturnEvent{
		{FromStatus: "PENDING", ToStatus: "AWAITING_SHIPMENT", ActorRole: "seller", Note: "Shop đồng ý"},
		{FromStatus: "AWAITING_SHIPMENT", ToStatus: "ESCALATED", ActorRole: "system", Note: "Quá hạn"},
		{FromStatus: "ESCALATED", ToStatus: "AWAITING_SHIPMENT", ActorRole: "admin", Note: "Admin duyệt gửi trả lại"},
	}
	prev, reason, role := resolveAwaitingShipmentOutboxMeta(evs)
	if prev != "ESCALATED" || reason != "Admin duyệt gửi trả lại" || role != "admin" {
		t.Fatalf("resolveAwaitingShipmentOutboxMeta = (%q, %q, %q), want (ESCALATED, Admin duyệt gửi trả lại, admin)", prev, reason, role)
	}

	prevEmpty, reasonEmpty, roleEmpty := resolveAwaitingShipmentOutboxMeta(nil)
	if prevEmpty != "" || reasonEmpty != "Đã tạo phiếu vận đơn trả hàng." || roleEmpty != "system" {
		t.Fatalf("resolveAwaitingShipmentOutboxMeta(nil) = (%q, %q, %q)", prevEmpty, reasonEmpty, roleEmpty)
	}
}

func TestPostgres_T2_L21_SkipOutboxAndSaveReturnShipmentSingleEvent(t *testing.T) {
	st, pool := openTempPostgresStore(t)
	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Second)

	ordID := uuid.NewString()
	retID := uuid.NewString()
	seedPGCheckoutGroupWithOrder(t, st, "grp-"+ordID, "buyer-l21", "shop-1", "idem-"+ordID, db.InsertOrderParams{
		ID: ordID, OrderCode: "NM-L21PG-1", Status: "DELIVERED",
		PaymentMethod: "VIETQR", PaymentStatus: "SUCCEEDED", SubtotalVND: 200000, TotalPayableVND: 200000,
	}, now)

	dl := now.Add(72 * time.Hour)
	if _, _, err := st.TransitionOrderReturnRequested(ctx, ReturnRequestParams{
		OrderID: ordID, OrderCode: "NM-L21PG-1", BuyerID: "buyer-l21", ShopID: "shop-1",
		ReturnRequestID: retID, Reason: "Hàng lỗi", EvidenceURLsJSON: []byte(`[]`),
		RefundAmountVND: 200000, DeadlineAt: &dl, ActorID: "buyer-l21", ActorRole: "buyer", Note: "Hàng lỗi",
		OutboxEvent: db.InsertOutboxEventParams{
			ID:          uuid.NewString(),
			EventType:   events.SubjectOrderReturnUpdated,
			PayloadJSON: []byte(`{"order_id":"` + ordID + `","return_request_id":"` + retID + `","status":"PENDING"}`),
		},
		Now: now,
	}); err != nil {
		t.Fatalf("TransitionOrderReturnRequested: %v", err)
	}

	if _, err := pool.Exec(ctx, `DELETE FROM outbox_events`); err != nil {
		t.Fatalf("clear outbox_events: %v", err)
	}

	note := "Đồng ý nhận trả hàng"
	if _, err := st.TransitionReturnRequest(ctx, ReturnTransitionParams{
		ReturnRequestID: retID,
		ExpectedStatus:  orderv1.ReturnStatus_RETURN_STATUS_PENDING,
		TargetStatus:    orderv1.ReturnStatus_RETURN_STATUS_AWAITING_SHIPMENT,
		ActorID:         "seller-1",
		ActorRole:       "seller",
		Note:            note,
		SellerResponse:  &note,
		SkipOutbox:      true,
		Now:             now,
	}); err != nil {
		t.Fatalf("TransitionReturnRequest(SkipOutbox=true): %v", err)
	}

	var countAfterTransition int
	if err := pool.QueryRow(ctx, `SELECT COUNT(*) FROM outbox_events`).Scan(&countAfterTransition); err != nil {
		t.Fatalf("count outbox after transition: %v", err)
	}
	if countAfterTransition != 0 {
		t.Fatalf("expected 0 outbox events when SkipOutbox=true, got %d", countAfterTransition)
	}

	shipDL := now.Add(5 * 24 * time.Hour)
	if _, saved, err := st.SaveReturnShipmentInfo(ctx, SaveReturnShipmentParams{
		ReturnRequestID: retID,
		TrackingCode:    "RET-PG-L21-1",
		LabelURL:        "https://labels.sandbox/ret-pg-l21-1",
		FeeVND:          25000,
		DeadlineAt:      &shipDL,
		Now:             now,
	}); err != nil || !saved {
		t.Fatalf("SaveReturnShipmentInfo = (saved=%v, err=%v), want (true, nil)", saved, err)
	}

	var payloads [][]byte
	rows, err := pool.Query(ctx, `SELECT payload_json FROM outbox_events WHERE event_type = $1`, events.SubjectOrderReturnUpdated)
	if err != nil {
		t.Fatalf("query outbox_events: %v", err)
	}
	defer rows.Close()
	for rows.Next() {
		var raw []byte
		if err := rows.Scan(&raw); err != nil {
			t.Fatalf("scan payload_json: %v", err)
		}
		payloads = append(payloads, raw)
	}
	if len(payloads) != 1 {
		t.Fatalf("expected exactly 1 AWAITING_SHIPMENT outbox event in postgres, got %d", len(payloads))
	}
	var p events.OrderReturnUpdatedPayload
	if err := json.Unmarshal(payloads[0], &p); err != nil {
		t.Fatalf("unmarshal payload: %v", err)
	}
	if p.Status != "AWAITING_SHIPMENT" || p.PreviousStatus != "PENDING" || p.ReturnTrackingCode != "RET-PG-L21-1" || p.ActorRole != "seller" {
		t.Fatalf("unexpected postgres AWAITING_SHIPMENT payload: %+v", p)
	}
}
