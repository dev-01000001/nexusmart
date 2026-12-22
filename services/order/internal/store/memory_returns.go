package store

import (
	"context"
	"encoding/json"
	"fmt"
	"math/rand/v2"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	"github.com/nexusmart/core/services/order/internal/db"
	"github.com/nexusmart/core/services/order/internal/events"
	"github.com/nexusmart/core/services/order/internal/statemachine"
)

// SetOrderConfirmedAt overrides confirmed_at (and updated_at) for testing seller confirm timeout.
func (m *MemoryStore) SetOrderConfirmedAt(orderID string, t *time.Time, updatedAt time.Time) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if ord, ok := m.orders[orderID]; ok {
		ord.ConfirmedAt = t
		if !updatedAt.IsZero() {
			ord.UpdatedAt = updatedAt
		}
		m.orders[orderID] = ord
	}
}

// SetOrderPaymentIDForTest overrides payment_id on an order for unit testing missing payment_id cases.
func (m *MemoryStore) SetOrderPaymentIDForTest(orderID, paymentID string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if ord, ok := m.orders[orderID]; ok {
		ord.PaymentID = paymentID
		m.orders[orderID] = ord
	}
}

// SeedClosedReturnForDeliveredOrderForTest inserts a CLOSED return_requests row on a DELIVERED order
// (simulating legacy rows backfilled by migration 0005).
func (m *MemoryStore) SeedClosedReturnForDeliveredOrderForTest(orderID string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if ord, ok := m.orders[orderID]; ok {
		id := "ret-legacy-closed-" + orderID
		m.returnRequests[id] = db.ReturnRequest{
			ID:      id,
			OrderID: ord.ID,
			BuyerID: ord.BuyerID,
			ShopID:  ord.ShopID,
			Status:  "CLOSED",
		}
	}
}

// SeedReturnRequestForTest inserts a return_requests row directly (e.g. simulating a row migrated from phase-0b).
func (m *MemoryStore) SeedReturnRequestForTest(rr db.ReturnRequest) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.returnRequests[rr.ID] = rr
}

func (m *MemoryStore) getReturnLocked(returnRequestID, orderID string) (*ReturnAggregate, error) {
	if id := strings.TrimSpace(returnRequestID); id != "" {
		rr, ok := m.returnRequests[id]
		if !ok {
			return nil, ErrNotFound
		}
		evs := append([]db.ReturnEvent(nil), m.returnEvents[rr.ID]...)
		return &ReturnAggregate{Request: rr, Events: evs}, nil
	}
	oid := strings.TrimSpace(orderID)
	for _, rr := range m.returnRequests {
		if rr.OrderID == oid {
			evs := append([]db.ReturnEvent(nil), m.returnEvents[rr.ID]...)
			return &ReturnAggregate{Request: rr, Events: evs}, nil
		}
	}
	return nil, ErrNotFound
}

func (m *MemoryStore) GetReturnRequest(_ context.Context, returnRequestID, orderID string) (*ReturnAggregate, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.getReturnLocked(returnRequestID, orderID)
}

func (m *MemoryStore) ListReturnRequestsFiltered(_ context.Context, buyerID, shopID, status string, limit, offset int32) ([]ReturnAggregate, int64, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var matched []ReturnAggregate
	for _, rr := range m.returnRequests {
		if buyerID != "" && rr.BuyerID != buyerID {
			continue
		}
		if shopID != "" && rr.ShopID != shopID {
			continue
		}
		if status != "" && rr.Status != status {
			continue
		}
		evs := append([]db.ReturnEvent(nil), m.returnEvents[rr.ID]...)
		matched = append(matched, ReturnAggregate{Request: rr, Events: evs})
	}
	sort.Slice(matched, func(i, j int) bool {
		if !matched[i].Request.CreatedAt.Equal(matched[j].Request.CreatedAt) {
			return matched[i].Request.CreatedAt.After(matched[j].Request.CreatedAt)
		}
		return matched[i].Request.ID > matched[j].Request.ID
	})
	total := int64(len(matched))
	start := int(offset)
	if start >= len(matched) {
		return []ReturnAggregate{}, total, nil
	}
	end := start + int(limit)
	if end > len(matched) {
		end = len(matched)
	}
	return matched[start:end], total, nil
}

func (m *MemoryStore) TransitionReturnRequest(_ context.Context, params ReturnTransitionParams) (*ReturnTransitionResult, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	rr, ok := m.returnRequests[params.ReturnRequestID]
	if !ok {
		return nil, ErrNotFound
	}
	ord, ok := m.orders[rr.OrderID]
	if !ok {
		return nil, ErrNotFound
	}

	now := params.Now
	if now.IsZero() {
		now = time.Now().UTC()
	}

	curStatus := statemachine.StringToReturnStatus(rr.Status)
	if params.ExpectedStatus != orderv1.ReturnStatus_RETURN_STATUS_UNSPECIFIED && curStatus != params.ExpectedStatus {
		return nil, fmt.Errorf("%w: expected return status %s, got %s",
			statemachine.ErrInvalidReturnTransition,
			statemachine.ReturnStatusToString(params.ExpectedStatus),
			statemachine.ReturnStatusToString(curStatus))
	}
	if err := statemachine.ValidateReturnTransition(curStatus, params.TargetStatus); err != nil {
		return nil, err
	}
	if params.RequireDeadlineExpired && (rr.DeadlineAt == nil || rr.DeadlineAt.After(now)) {
		return nil, ErrReturnDeadlineNotReached
	}
	if params.RequireNotGoodsRecv && rr.GoodsReceived {
		return nil, fmt.Errorf("%w: cannot require return shipment after goods were already received", statemachine.ErrInvalidReturnTransition)
	}
	if params.RequireNoTracking && strings.TrimSpace(rr.ReturnTrackingCode) != "" {
		return nil, fmt.Errorf("%w: return request already has tracking code", statemachine.ErrInvalidReturnTransition)
	}
	if params.RequireHasTracking && strings.TrimSpace(rr.ReturnTrackingCode) == "" {
		return nil, fmt.Errorf("%w: return request has no tracking code", statemachine.ErrInvalidReturnTransition)
	}

	nextGoodsRecv := rr.GoodsReceived
	if params.GoodsReceived != nil {
		nextGoodsRecv = *params.GoodsReceived
	}
	nextRefundAmt := rr.RefundAmountVND
	var nextBuyerFeeWithheld *int64
	if rr.BuyerFeeWithheldVND != nil {
		v := *rr.BuyerFeeWithheldVND
		nextBuyerFeeWithheld = &v
	}
	hasUnrefundedPartialRemainder := false
	if params.TargetStatus == orderv1.ReturnStatus_RETURN_STATUS_REFUNDING {
		_, isPartial := SelectReturnItems(m.items[ord.ID], rr.ItemsJSON)
		rem := max64(0, ord.TotalPayableVND-ord.RefundedVND)
		rrForCalc := rr
		if params.ReturnFeeBearer != nil {
			rrForCalc.ReturnFeeBearer = *params.ReturnFeeBearer
		}
		grossTarget := ResolveReturnGrossRefundTarget(ord, rrForCalc, isPartial)
		buyerWithheld := BuyerReturnFeeDeductionVND(grossTarget, rrForCalc)
		nextRefundAmt = grossTarget - buyerWithheld
		if strings.EqualFold(strings.TrimSpace(rrForCalc.ReturnFeeBearer), "BUYER") {
			w := buyerWithheld
			nextBuyerFeeWithheld = &w
		} else {
			nextBuyerFeeWithheld = nil
		}
		hasUnrefundedPartialRemainder = isPartial && grossTarget < rem
	}

	markOrderReturnedLocked := func(note string) error {
		ordCur := statemachine.StringToStatus(ord.Status)
		if err := statemachine.ValidateTransition(ordCur, orderv1.OrderStatus_ORDER_STATUS_RETURNED); err != nil {
			return err
		}
		prevOrdStatus := ord.Status
		ord.Status = statemachine.StatusToString(orderv1.OrderStatus_ORDER_STATUS_RETURNED)
		if ord.TotalPayableVND == 0 {
			ord.PaymentStatus = "CANCELLED"
		}
		ord.UpdatedAt = now
		m.orders[ord.ID] = ord
		if ord.TotalPayableVND == 0 {
			var siblings []db.Order
			for _, sib := range m.orders {
				if sib.CheckoutGroupID == ord.CheckoutGroupID {
					siblings = append(siblings, sib)
				}
			}
			if g, ok := m.groups[ord.CheckoutGroupID]; ok {
				if shouldMarkGroupRefunded(siblings, ord.ID, ord.Status, ord.PaymentStatus) {
					g.PaymentStatus = "REFUNDED"
					g.UpdatedAt = now
					m.groups[ord.CheckoutGroupID] = g
				} else if shouldMarkGroupCancelled(siblings, ord.ID, ord.Status, ord.PaymentStatus) {
					g.PaymentStatus = "CANCELLED"
					g.UpdatedAt = now
					m.groups[ord.CheckoutGroupID] = g
				}
			}
		}
		m.timelines[ord.ID] = append(m.timelines[ord.ID], db.OrderTimelineEvent{
			ID:         uuid.NewString(),
			OrderID:    ord.ID,
			FromStatus: prevOrdStatus,
			ToStatus:   ord.Status,
			ActorID:    params.ActorID,
			ActorRole:  params.ActorRole,
			Note:       note,
			CreatedAt:  now,
		})
		wasPaid := ord.TotalPayableVND > 0 &&
			(strings.EqualFold(ord.PaymentStatus, "SUCCEEDED") ||
				statemachine.StringToPaymentMethod(ord.PaymentMethod) == orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_COD)
		retPayload, err := json.Marshal(events.OrderReturnedPayload{
			OrderID:          ord.ID,
			OrderCode:        ord.OrderCode,
			CheckoutGroupID:  ord.CheckoutGroupID,
			BuyerID:          ord.BuyerID,
			ShopID:           ord.ShopID,
			StorefrontShopID: ord.StorefrontShopID,
			PaymentMethod:    ord.PaymentMethod,
			FromStatus:       prevOrdStatus,
			TotalPayableVND:  ord.TotalPayableVND,
			Reason:           note,
			WasPaid:          wasPaid,
			RefundOnly:       !nextGoodsRecv,
		})
		if err != nil {
			return err
		}
		m.appendOutboxLocked(db.OutboxEvent{
			ID:          uuid.NewString(),
			EventType:   events.SubjectOrderReturned,
			TraceID:     params.TraceID,
			Traceparent: params.Traceparent,
			PayloadJSON: retPayload,
			CreatedAt:   now,
		})
		return nil
	}

	if params.TargetStatus == orderv1.ReturnStatus_RETURN_STATUS_REFUNDING {
		if hasUnrefundedPartialRemainder {
			ordCur := statemachine.StringToStatus(ord.Status)
			if ordCur != orderv1.OrderStatus_ORDER_STATUS_RETURN_REQUESTED {
				return nil, fmt.Errorf("%w: partial return refund requires order status RETURN_REQUESTED, got %s",
					statemachine.ErrInvalidTransition, statemachine.StatusToString(ordCur))
			}
		} else if err := markOrderReturnedLocked(params.Note); err != nil {
			return nil, err
		}
	} else if params.TargetStatus == orderv1.ReturnStatus_RETURN_STATUS_REFUNDED {
		if strings.EqualFold(rr.RefundApprovalStatus, "PENDING_APPROVAL") || strings.EqualFold(rr.RefundApprovalStatus, "REJECTED") {
			return nil, fmt.Errorf("%w: cannot mark return REFUNDED while refund_approval_status is %q", statemachine.ErrInvalidReturnTransition, rr.RefundApprovalStatus)
		}
		if params.RequireRefundDone && !rr.RefundDone {
			return nil, fmt.Errorf("%w: cannot mark return REFUNDED before refund_done is true", statemachine.ErrInvalidReturnTransition)
		}
		if legs := ParseRefundLegs(rr.RefundLegsJSON); len(legs) > 0 && !AllRefundLegsSettled(legs) {
			return nil, fmt.Errorf("%w: cannot mark return REFUNDED while refund legs are still unsettled", statemachine.ErrInvalidReturnTransition)
		}
		ordCur := statemachine.StringToStatus(ord.Status)
		if ordCur == orderv1.OrderStatus_ORDER_STATUS_RETURN_REQUESTED {
			effectiveRefunded := ComputeEffectiveReturnRefunded(ord, m.timelines[ord.ID], rr)
			if ord.TotalPayableVND > 0 && effectiveRefunded < ord.TotalPayableVND {
				if err := statemachine.ValidateTransition(ordCur, orderv1.OrderStatus_ORDER_STATUS_COMPLETED); err != nil {
					return nil, err
				}
				var completedOutbox db.InsertOutboxEventParams
				if params.BuildPartialCompletedOutboxFn != nil {
					var err error
					completedOutbox, err = params.BuildPartialCompletedOutboxFn(ord, effectiveRefunded)
					if err != nil {
						return nil, err
					}
				} else if params.BuildCompletedOutboxFn != nil {
					var err error
					completedOutbox, err = params.BuildCompletedOutboxFn(ord)
					if err != nil {
						return nil, err
					}
				}
				ord = m.completeOrderLocked(ord, params.ActorID, params.ActorRole, "Đã hoàn tiền phần trả hàng; đơn hàng hoàn tất cho các sản phẩm còn lại.", completedOutbox, now)
			} else {
				if params.RequirePromoReleasedOnFullReturn && !rr.PromoReleased {
					return nil, ErrReturnNeedsPromoRelease
				}
				if err := markOrderReturnedLocked(params.Note); err != nil {
					return nil, err
				}
			}
		}
		// T38 (L-38): When a RETURNED order's return finishes REFUNDED with a buyer-borne return
		// shipping fee withheld and effective refunded + withheld fee covers TotalPayableVND,
		// mark orders.payment_status = REFUNDED and sync checkout_groups.payment_status.
		if statemachine.StringToStatus(ord.Status) == orderv1.OrderStatus_ORDER_STATUS_RETURNED &&
			!strings.EqualFold(ord.PaymentStatus, "REFUNDED") {
			rrAfter := rr
			rrAfter.Status = statemachine.ReturnStatusToString(params.TargetStatus)
			if ShouldMarkOrderRefundedForReturn(ord, m.timelines[ord.ID], rrAfter) {
				ord.PaymentStatus = "REFUNDED"
				ord.UpdatedAt = now
				m.orders[ord.ID] = ord
				if g, ok := m.groups[ord.CheckoutGroupID]; ok {
					var siblings []db.Order
					for _, sib := range m.orders {
						if sib.CheckoutGroupID == ord.CheckoutGroupID {
							siblings = append(siblings, sib)
						}
					}
					if shouldMarkGroupRefunded(siblings, ord.ID, ord.Status, ord.PaymentStatus) {
						g.PaymentStatus = "REFUNDED"
						g.UpdatedAt = now
						m.groups[ord.CheckoutGroupID] = g
					}
				}
			}
		}
	} else if params.TargetStatus == orderv1.ReturnStatus_RETURN_STATUS_CLOSED {
		ordCur := statemachine.StringToStatus(ord.Status)
		if err := statemachine.ValidateTransition(ordCur, orderv1.OrderStatus_ORDER_STATUS_COMPLETED); err != nil {
			return nil, err
		}
		var completedOutbox db.InsertOutboxEventParams
		if params.BuildCompletedOutboxFn != nil {
			var err error
			completedOutbox, err = params.BuildCompletedOutboxFn(ord)
			if err != nil {
				return nil, err
			}
		}
		m.completeOrderLocked(ord, params.ActorID, params.ActorRole, params.Note, completedOutbox, now)
	} else if curStatus == orderv1.ReturnStatus_RETURN_STATUS_REFUNDING &&
		params.TargetStatus == orderv1.ReturnStatus_RETURN_STATUS_ESCALATED {
		if rr.RefundDone || rr.PromoReleased || rr.RestockDone || rr.ReturnFeeRecorded {
			return nil, fmt.Errorf("%w: cannot re-escalate REFUNDING return after refund/compensation already executed", statemachine.ErrInvalidReturnTransition)
		}
		if rr.BuyerFeeWithheldVND != nil {
			nextRefundAmt = rr.RefundAmountVND + max64(0, *rr.BuyerFeeWithheldVND)
			nextBuyerFeeWithheld = nil
		}
		ordCur := statemachine.StringToStatus(ord.Status)
		if ordCur == orderv1.OrderStatus_ORDER_STATUS_RETURNED {
			if err := statemachine.ValidateTransition(ordCur, orderv1.OrderStatus_ORDER_STATUS_RETURN_REQUESTED); err != nil {
				return nil, err
			}
			prevOrdStatus := ord.Status
			ord.Status = statemachine.StatusToString(orderv1.OrderStatus_ORDER_STATUS_RETURN_REQUESTED)
			ord.UpdatedAt = now
			m.orders[ord.ID] = ord
			m.timelines[ord.ID] = append(m.timelines[ord.ID], db.OrderTimelineEvent{
				ID:         uuid.NewString(),
				OrderID:    ord.ID,
				FromStatus: prevOrdStatus,
				ToStatus:   ord.Status,
				ActorID:    params.ActorID,
				ActorRole:  params.ActorRole,
				Note:       params.Note,
				CreatedAt:  now,
			})
		}
	}

	prevStatusStr := rr.Status
	eventNote := params.Note
	rr.Status = statemachine.ReturnStatusToString(params.TargetStatus)
	if params.EvidenceURLsJSON != nil {
		rr.EvidenceURLsJSON = params.EvidenceURLsJSON
	}
	if params.EvidenceKeysJSON != nil {
		rr.EvidenceKeysJSON = params.EvidenceKeysJSON
	}
	if params.SellerResponse != nil {
		rr.SellerResponse = *params.SellerResponse
	}
	if params.SellerEvidenceURLsJSON != nil {
		rr.SellerEvidenceURLsJSON = params.SellerEvidenceURLsJSON
	}
	if params.SellerEvidenceKeysJSON != nil {
		rr.SellerEvidenceKeysJSON = params.SellerEvidenceKeysJSON
	}
	if params.ExchangeSKUID != nil {
		rr.ExchangeSKUID = strings.TrimSpace(*params.ExchangeSKUID)
	}
	if params.ReplacementOrderID != nil {
		rr.ReplacementOrderID = strings.TrimSpace(*params.ReplacementOrderID)
	}
	if params.DisputeReason != nil {
		rr.DisputeReason = *params.DisputeReason
	}
	if params.AdminNote != nil {
		rr.AdminNote = *params.AdminNote
	}
	if params.ReturnFeeBearer != nil {
		rr.ReturnFeeBearer = *params.ReturnFeeBearer
	}
	if params.ClearReturnFee {
		rr.ReturnFeeVND = 0
		nextBuyerFeeWithheld = nil
	}
	if params.GoodsReceived != nil {
		rr.GoodsReceived = *params.GoodsReceived
	}
	if params.ShouldRestock != nil {
		rr.ShouldRestock = *params.ShouldRestock
	}
	if params.ReturnShipmentTerminal != nil {
		rr.ReturnShipmentTerminal = *params.ReturnShipmentTerminal
	}
	if params.EscalatedFromTransitTimeout != nil {
		rr.EscalatedFromTransitTimeout = *params.EscalatedFromTransitTimeout
	}
	if params.EscalatedFromCancelFailure != nil {
		rr.EscalatedFromCancelFailure = *params.EscalatedFromCancelFailure
	}
	if params.RequireApprovalIfLarge != nil {
		rr.RequireApprovalIfLarge = *params.RequireApprovalIfLarge
	}
	if params.RefundRequestedBy != nil {
		rr.RefundRequestedBy = *params.RefundRequestedBy
	}
	if params.RefundID != nil {
		rr.RefundID = *params.RefundID
	}
	if params.RefundApprovalStatus != nil {
		rr.RefundApprovalStatus = *params.RefundApprovalStatus
	}
	if params.IncrementRefundAttempt {
		rr.RefundAttempt++
	}
	if curStatus == orderv1.ReturnStatus_RETURN_STATUS_REFUNDING &&
		params.TargetStatus == orderv1.ReturnStatus_RETURN_STATUS_ESCALATED {
		rr.RefundLegsJSON = []byte("[]")
	}
	if params.UpdateDeadline {
		rr.DeadlineAt = params.DeadlineAt
	}
	if params.TargetStatus == orderv1.ReturnStatus_RETURN_STATUS_AWAITING_SHIPMENT {
		if prevTrk := strings.TrimSpace(rr.ReturnTrackingCode); prevTrk != "" {
			eventNote = fmt.Sprintf("%s (previous return tracking: %s)", eventNote, prevTrk)
			updatedPrev, pErr := appendPreviousReturnTracking(rr.PreviousReturnTrackingsJSON, prevTrk)
			if pErr != nil {
				return nil, pErr
			}
			rr.PreviousReturnTrackingsJSON = updatedPrev
		}
		rr.ReturnTrackingCode = ""
		rr.ReturnLabelURL = ""
		rr.ReturnFeeVND = 0
		nextBuyerFeeWithheld = nil
		rr.ReturnShipmentTerminal = false
		rr.DeadlineExtensionCount = 0
		rr.EscalatedFromTransitTimeout = false
		rr.EscalatedFromCancelFailure = false
	}
	rr.RefundAmountVND = nextRefundAmt
	rr.BuyerFeeWithheldVND = nextBuyerFeeWithheld
	rr.UpdatedAt = now
	m.returnRequests[rr.ID] = rr

	m.returnEvents[rr.ID] = append(m.returnEvents[rr.ID], db.ReturnEvent{
		ID:              uuid.NewString(),
		ReturnRequestID: rr.ID,
		FromStatus:      prevStatusStr,
		ToStatus:        rr.Status,
		ActorID:         params.ActorID,
		ActorRole:       params.ActorRole,
		Note:            eventNote,
		CreatedAt:       now,
	})

	if !params.SkipOutbox {
		outboxReason := strings.TrimSpace(params.OutboxReason)
		if outboxReason == "" {
			if curStatus == orderv1.ReturnStatus_RETURN_STATUS_REFUNDING &&
				params.TargetStatus == orderv1.ReturnStatus_RETURN_STATUS_ESCALATED &&
				strings.EqualFold(rr.RefundApprovalStatus, "REJECTED") {
				outboxReason = "refund_rejected"
			} else {
				outboxReason = eventNote
			}
		}
		ob, err := buildReturnUpdatedOutbox(rr, ord.CheckoutGroupID, ord.StorefrontShopID, prevStatusStr, outboxReason, params.ActorRole, params.TraceID, params.Traceparent)
		if err != nil {
			return nil, err
		}
		m.appendOutboxLocked(db.OutboxEvent{
			ID:          ob.ID,
			EventType:   ob.EventType,
			TraceID:     ob.TraceID,
			Traceparent: ob.Traceparent,
			PayloadJSON: ob.PayloadJSON,
			CreatedAt:   now,
		})
	}

	retAgg, _ := m.getReturnLocked(rr.ID, "")
	ordAgg, _ := m.getOrderLocked(ord.ID)
	return &ReturnTransitionResult{
		Return:     retAgg,
		Order:      ordAgg,
		PrevStatus: curStatus,
	}, nil
}

func (m *MemoryStore) ExtendReturnDeadline(_ context.Context, returnRequestID string, expectedStatus orderv1.ReturnStatus, newDeadline, now time.Time, maxExtensions int32) (bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	rr, ok := m.returnRequests[returnRequestID]
	if !ok {
		return false, ErrNotFound
	}
	if now.IsZero() {
		now = time.Now().UTC()
	}
	if expectedStatus != orderv1.ReturnStatus_RETURN_STATUS_UNSPECIFIED &&
		statemachine.StringToReturnStatus(rr.Status) != expectedStatus {
		return false, nil
	}
	if rr.DeadlineAt != nil && rr.DeadlineAt.After(now) {
		return false, nil
	}
	if maxExtensions > 0 && rr.DeadlineExtensionCount >= maxExtensions {
		return false, nil
	}
	dl := newDeadline.UTC()
	rr.DeadlineAt = &dl
	rr.DeadlineExtensionCount++
	rr.UpdatedAt = now
	m.returnRequests[rr.ID] = rr
	return true, nil
}

func (m *MemoryStore) SaveReturnShipmentInfo(_ context.Context, params SaveReturnShipmentParams) (*ReturnAggregate, bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	rr, ok := m.returnRequests[params.ReturnRequestID]
	if !ok {
		return nil, false, ErrNotFound
	}
	now := params.Now
	if now.IsZero() {
		now = time.Now().UTC()
	}
	updated := false
	if statemachine.StringToReturnStatus(rr.Status) == orderv1.ReturnStatus_RETURN_STATUS_AWAITING_SHIPMENT &&
		strings.TrimSpace(rr.ReturnTrackingCode) == "" {
		fee := params.FeeVND
		if fee < 0 {
			fee = 0
		}
		rr.ReturnTrackingCode = params.TrackingCode
		rr.ReturnLabelURL = params.LabelURL
		rr.ReturnFeeVND = fee
		rr.DeadlineAt = params.DeadlineAt
		rr.ReturnShipmentTerminal = false
		rr.DeadlineExtensionCount = 0
		rr.EscalatedFromTransitTimeout = false
		rr.EscalatedFromCancelFailure = false
		rr.UpdatedAt = now
		m.returnRequests[rr.ID] = rr
		updated = true

		var checkoutGroupID, storefrontShopID string
		if ord, ok := m.orders[rr.OrderID]; ok {
			checkoutGroupID = ord.CheckoutGroupID
			storefrontShopID = ord.StorefrontShopID
		}
		prevStatus, reason, actorRole := resolveAwaitingShipmentOutboxMeta(m.returnEvents[rr.ID])
		ob, obErr := buildReturnUpdatedOutbox(rr, checkoutGroupID, storefrontShopID, prevStatus, reason, actorRole, params.TraceID, params.Traceparent)
		if obErr != nil {
			return nil, false, obErr
		}
		m.appendOutboxLocked(db.OutboxEvent{
			ID:          ob.ID,
			EventType:   ob.EventType,
			TraceID:     ob.TraceID,
			Traceparent: ob.Traceparent,
			PayloadJSON: ob.PayloadJSON,
			CreatedAt:   now,
		})
	}
	agg, err := m.getReturnLocked(rr.ID, "")
	return agg, updated, err
}

func (m *MemoryStore) UpdateReturnSideEffectProgress(_ context.Context, returnRequestID string, refundDone, promoReleased, restockDone bool, refundAmountVND *int64) (*db.ReturnRequest, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	rr, ok := m.returnRequests[returnRequestID]
	if !ok {
		return nil, ErrNotFound
	}
	rr.RefundDone = rr.RefundDone || refundDone
	rr.PromoReleased = rr.PromoReleased || promoReleased
	rr.RestockDone = rr.RestockDone || restockDone
	if refundAmountVND != nil {
		amt := *refundAmountVND
		if amt < 0 {
			amt = 0
		}
		rr.RefundAmountVND = amt
	}
	rr.UpdatedAt = time.Now().UTC()
	m.returnRequests[rr.ID] = rr
	cp := rr
	return &cp, nil
}

func (m *MemoryStore) UpdateReturnRefundApprovalState(_ context.Context, returnRequestID, refundID, approvalStatus string, refundDone bool, refundAmountVND *int64) (*db.ReturnRequest, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	rr, ok := m.returnRequests[returnRequestID]
	if !ok {
		return nil, ErrNotFound
	}
	cleanApprovalStatus := strings.TrimSpace(approvalStatus)
	if statemachine.StringToReturnStatus(rr.Status) != orderv1.ReturnStatus_RETURN_STATUS_REFUNDING {
		return nil, fmt.Errorf("%w: cannot update refund approval state from return status %s", statemachine.ErrInvalidReturnTransition, rr.Status)
	}
	if strings.EqualFold(cleanApprovalStatus, "PENDING_APPROVAL") &&
		(rr.RefundDone || strings.EqualFold(rr.RefundApprovalStatus, "APPROVED") || strings.EqualFold(rr.RefundApprovalStatus, "REJECTED")) {
		return nil, fmt.Errorf("%w: cannot downgrade refund approval status from %q to PENDING_APPROVAL", statemachine.ErrInvalidReturnTransition, rr.RefundApprovalStatus)
	}
	nextRefundDone := rr.RefundDone || refundDone
	if nextRefundDone && (strings.EqualFold(cleanApprovalStatus, "PENDING_APPROVAL") || strings.EqualFold(cleanApprovalStatus, "REJECTED")) {
		return nil, fmt.Errorf("%w: cannot set refund_done=true while refund_approval_status is %q", statemachine.ErrInvalidReturnTransition, cleanApprovalStatus)
	}
	rr.RefundDone = nextRefundDone
	if id := strings.TrimSpace(refundID); id != "" {
		rr.RefundID = id
	}
	rr.RefundApprovalStatus = cleanApprovalStatus
	if refundAmountVND != nil {
		amt := *refundAmountVND
		if amt < 0 {
			amt = 0
		}
		rr.RefundAmountVND = amt
	}
	rr.UpdatedAt = time.Now().UTC()
	m.returnRequests[rr.ID] = rr
	cp := rr
	return &cp, nil
}

func (m *MemoryStore) SaveReturnRefundLegs(_ context.Context, params SaveReturnRefundLegsParams) (*db.ReturnRequest, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	rr, ok := m.returnRequests[params.ReturnRequestID]
	if !ok {
		return nil, ErrNotFound
	}
	if statemachine.StringToReturnStatus(rr.Status) != orderv1.ReturnStatus_RETURN_STATUS_REFUNDING {
		return nil, fmt.Errorf("%w: cannot save refund legs from return status %s", statemachine.ErrInvalidReturnTransition, rr.Status)
	}
	if params.ExpectedRefundAttempt != nil && rr.RefundAttempt != *params.ExpectedRefundAttempt {
		return nil, fmt.Errorf("%w: refund attempt mismatch (stored=%d, expected=%d)", statemachine.ErrInvalidReturnTransition, rr.RefundAttempt, *params.ExpectedRefundAttempt)
	}
	cleanApprovalStatus := strings.TrimSpace(params.ApprovalStatus)
	if params.UpdateApprovalStatus && strings.EqualFold(cleanApprovalStatus, "PENDING_APPROVAL") &&
		(rr.RefundDone || strings.EqualFold(rr.RefundApprovalStatus, "APPROVED") || strings.EqualFold(rr.RefundApprovalStatus, "REJECTED")) {
		return nil, fmt.Errorf("%w: cannot downgrade refund approval status from %q to PENDING_APPROVAL", statemachine.ErrInvalidReturnTransition, rr.RefundApprovalStatus)
	}
	var merged []RefundLeg
	if params.AllowAdjustUncreated {
		merged = ReconcileUncreatedRefundLegs(ParseRefundLegs(rr.RefundLegsJSON), params.Legs)
	} else {
		merged = MergeRefundLegs(ParseRefundLegs(rr.RefundLegsJSON), params.Legs)
	}
	encoded, err := MarshalRefundLegs(merged)
	if err != nil {
		return nil, err
	}
	rr.RefundLegsJSON = append([]byte(nil), encoded...)
	if !params.DeferRefundDone && (AllRefundLegsSettled(merged) || (params.ForceRefundDoneIfEmpty && len(merged) == 0)) {
		rr.RefundDone = true
	}
	if params.UpdateApprovalStatus {
		if !strings.EqualFold(rr.RefundApprovalStatus, "APPROVED") || strings.EqualFold(cleanApprovalStatus, "APPROVED") {
			rr.RefundApprovalStatus = cleanApprovalStatus
		}
	}
	nextRefID := strings.TrimSpace(params.PrimaryRefundID)
	if nextRefID == "" && len(merged) > 0 {
		nextRefID = strings.TrimSpace(merged[0].RefundID)
	}
	if nextRefID != "" && strings.TrimSpace(rr.RefundID) == "" {
		rr.RefundID = nextRefID
	}
	if params.RefundAmountVND != nil {
		if len(merged) > 0 {
			rr.RefundAmountVND = SumRefundLegsVND(merged)
		} else if params.AllowAdjustUncreated {
			if params.ForceRefundDoneIfEmpty && !params.DeferRefundDone {
				rr.RefundAmountVND = 0
			}
		} else {
			rr.RefundAmountVND = max64(0, *params.RefundAmountVND)
		}
	}
	now := time.Now().UTC()
	rr.UpdatedAt = now
	m.returnRequests[rr.ID] = rr
	if note := strings.TrimSpace(params.TimelineNote); note != "" {
		m.returnEvents[rr.ID] = append(m.returnEvents[rr.ID], db.ReturnEvent{
			ID:              uuid.NewString(),
			ReturnRequestID: rr.ID,
			FromStatus:      rr.Status,
			ToStatus:        rr.Status,
			ActorID:         "order-service",
			ActorRole:       "system",
			Note:            note,
			CreatedAt:       now,
		})
		if ord, oOK := m.orders[rr.OrderID]; oOK {
			m.timelines[ord.ID] = append(m.timelines[ord.ID], db.OrderTimelineEvent{
				ID:         uuid.NewString(),
				OrderID:    ord.ID,
				FromStatus: ord.Status,
				ToStatus:   ord.Status,
				ActorID:    "order-service",
				ActorRole:  "system",
				Note:       note,
				CreatedAt:  now,
			})
		}
	}
	cp := rr
	cp.RefundLegsJSON = append([]byte(nil), rr.RefundLegsJSON...)
	return &cp, nil
}

func (m *MemoryStore) ApplyReturnShipmentUpdate(_ context.Context, params ReturnShipmentUpdateParams) (*ReturnShipmentUpdateOutcome, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	now := params.Now
	if now.IsZero() {
		now = time.Now().UTC()
	}
	if params.EventID != "" {
		if _, exists := m.processedEvents[params.EventID]; exists {
			return &ReturnShipmentUpdateOutcome{AlreadyProcessed: true}, nil
		}
	}
	markProcessed := func() {
		if params.EventID != "" {
			m.processedEvents[params.EventID] = db.ProcessedEvent{
				EventID:     params.EventID,
				EventType:   params.EventType,
				ProcessedAt: now,
			}
		}
	}

	agg, err := m.getReturnLocked(params.ReturnRequestID, params.OrderID)
	if err != nil {
		markProcessed()
		return &ReturnShipmentUpdateOutcome{NotFound: true}, nil
	}
	rr := agg.Request
	curStatus := statemachine.StringToReturnStatus(rr.Status)
	if statemachine.IsTerminalReturnStatus(curStatus) {
		markProcessed()
		return &ReturnShipmentUpdateOutcome{}, nil
	}

	curTracking := strings.TrimSpace(rr.ReturnTrackingCode)
	evTracking := strings.TrimSpace(params.TrackingCode)
	if evTracking == "" {
		markProcessed()
		return &ReturnShipmentUpdateOutcome{}, nil
	}
	if curTracking == "" {
		if isPreviousReturnTracking(rr.PreviousReturnTrackingsJSON, evTracking) {
			markProcessed()
			return &ReturnShipmentUpdateOutcome{}, nil
		}
		if curStatus == orderv1.ReturnStatus_RETURN_STATUS_AWAITING_SHIPMENT {
			// Early event before SaveReturnShipmentInfo: do NOT mark processed so NATS redelivers.
			return nil, ErrReturnTrackingPending
		}
		markProcessed()
		return &ReturnShipmentUpdateOutcome{}, nil
	}
	if !strings.EqualFold(evTracking, curTracking) {
		markProcessed()
		return &ReturnShipmentUpdateOutcome{}, nil
	}
	markProcessed()

	shipStatus := strings.ToLower(strings.TrimSpace(params.ShipmentStatus))
	note := strings.TrimSpace(params.Description)
	if note == "" {
		note = fmt.Sprintf("Cập nhật vận đơn trả hàng: %s", shipStatus)
	}

	var targetStatus orderv1.ReturnStatus
	switch shipStatus {
	case "delivering", "returning":
		if curStatus == orderv1.ReturnStatus_RETURN_STATUS_AWAITING_SHIPMENT {
			targetStatus = orderv1.ReturnStatus_RETURN_STATUS_IN_TRANSIT
			transitDur := params.TransitDuration
			if transitDur <= 0 {
				transitDur = 14 * 24 * time.Hour
			}
			dl := now.Add(transitDur)
			rr.DeadlineAt = &dl
		}
	case "delivered":
		if curStatus == orderv1.ReturnStatus_RETURN_STATUS_AWAITING_SHIPMENT ||
			curStatus == orderv1.ReturnStatus_RETURN_STATUS_IN_TRANSIT {
			targetStatus = orderv1.ReturnStatus_RETURN_STATUS_RECEIVED
			rr.GoodsReceived = true
			inspectDur := params.InspectDuration
			if inspectDur <= 0 {
				inspectDur = 3 * 24 * time.Hour
			}
			dl := now.Add(inspectDur)
			rr.DeadlineAt = &dl
		}
	case "returned", "cancelled":
		if curStatus == orderv1.ReturnStatus_RETURN_STATUS_AWAITING_SHIPMENT ||
			curStatus == orderv1.ReturnStatus_RETURN_STATUS_IN_TRANSIT {
			targetStatus = orderv1.ReturnStatus_RETURN_STATUS_ESCALATED
			rr.DeadlineAt = nil
			rr.ReturnShipmentTerminal = true
			rr.DisputeReason = note
			if shipStatus == "cancelled" && curStatus == orderv1.ReturnStatus_RETURN_STATUS_AWAITING_SHIPMENT {
				rr.ReturnFeeVND = 0
			}
		}
	case "failed":
		if (curStatus == orderv1.ReturnStatus_RETURN_STATUS_AWAITING_SHIPMENT ||
			curStatus == orderv1.ReturnStatus_RETURN_STATUS_IN_TRANSIT) &&
			IsTerminalReturnFailureRawStatus(params.RawStatus) {
			targetStatus = orderv1.ReturnStatus_RETURN_STATUS_ESCALATED
			rr.DeadlineAt = nil
			rr.ReturnShipmentTerminal = true
			rr.DisputeReason = note
		}
	}

	if targetStatus == orderv1.ReturnStatus_RETURN_STATUS_UNSPECIFIED {
		return &ReturnShipmentUpdateOutcome{}, nil
	}

	prevStatusStr := rr.Status
	rr.Status = statemachine.ReturnStatusToString(targetStatus)
	rr.DeadlineExtensionCount = 0
	rr.UpdatedAt = now
	m.returnRequests[rr.ID] = rr

	m.returnEvents[rr.ID] = append(m.returnEvents[rr.ID], db.ReturnEvent{
		ID:              uuid.NewString(),
		ReturnRequestID: rr.ID,
		FromStatus:      prevStatusStr,
		ToStatus:        rr.Status,
		ActorID:         "shipping-service",
		ActorRole:       "system",
		Note:            note,
		CreatedAt:       now,
	})

	var checkoutGroupID, storefrontShopID string
	if ord, ok := m.orders[rr.OrderID]; ok {
		checkoutGroupID = ord.CheckoutGroupID
		storefrontShopID = ord.StorefrontShopID
	}
	ob, err := buildReturnUpdatedOutbox(rr, checkoutGroupID, storefrontShopID, prevStatusStr, note, "system", params.TraceID, params.Traceparent)
	if err != nil {
		return nil, err
	}
	m.appendOutboxLocked(db.OutboxEvent{
		ID:          ob.ID,
		EventType:   ob.EventType,
		TraceID:     ob.TraceID,
		Traceparent: ob.Traceparent,
		PayloadJSON: ob.PayloadJSON,
		CreatedAt:   now,
	})

	updatedAgg, _ := m.getReturnLocked(rr.ID, "")
	return &ReturnShipmentUpdateOutcome{Transitioned: true, Return: updatedAgg}, nil
}

func (m *MemoryStore) FindConfirmedOrdersForAutoCancel(_ context.Context, cutoff time.Time, limit int32) ([]string, error) {
	return m.findOrdersConfirmedBefore(cutoff, limit, func(ord db.Order) bool { return ord.Status == "CONFIRMED" })
}

func (m *MemoryStore) FindUnshippedOrdersForAutoCancel(_ context.Context, cutoff time.Time, limit int32) ([]string, error) {
	return m.findOrdersConfirmedBefore(cutoff, limit, func(ord db.Order) bool {
		return ord.Status == "PREPARING" && ord.TrackingCode == "" && !IsOrderShipmentQueued(ord) && !ord.PendingShipmentCancel
	})
}

func (m *MemoryStore) findOrdersConfirmedBefore(cutoff time.Time, limit int32, match func(db.Order) bool) ([]string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var matched []string
	for _, ord := range m.orders {
		if match(ord) && !OrderConfirmedAt(ord).After(cutoff) {
			matched = append(matched, ord.ID)
		}
	}
	// ponytail: random order mirrors SQL ORDER BY random() to prevent starvation behind permanently failing rows.
	rand.Shuffle(len(matched), func(i, j int) { matched[i], matched[j] = matched[j], matched[i] })
	if limit > 0 && int32(len(matched)) > limit {
		matched = matched[:limit]
	}
	return matched, nil
}

func (m *MemoryStore) FindDeliveredOrdersForAutoComplete(_ context.Context, cutoff time.Time, limit int32) ([]string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	hasActiveReturn := make(map[string]struct{}, len(m.returnRequests))
	for _, rr := range m.returnRequests {
		if rr.Status != "CLOSED" {
			hasActiveReturn[rr.OrderID] = struct{}{}
		}
	}
	var matched []string
	for _, ord := range m.orders {
		if ord.Status != "DELIVERED" || ord.DeliveredAt == nil {
			continue
		}
		if _, has := hasActiveReturn[ord.ID]; has {
			continue
		}
		if !ord.DeliveredAt.After(cutoff) {
			matched = append(matched, ord.ID)
		}
	}
	// ponytail: random order mirrors SQL ORDER BY random() to prevent starvation behind permanently failing rows.
	rand.Shuffle(len(matched), func(i, j int) { matched[i], matched[j] = matched[j], matched[i] })
	if limit > 0 && int32(len(matched)) > limit {
		matched = matched[:limit]
	}
	return matched, nil
}

func (m *MemoryStore) FindExpiredReturnRequests(_ context.Context, now time.Time, limit int32) ([]string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var matched []string
	for _, rr := range m.returnRequests {
		switch rr.Status {
		case "PENDING", "AWAITING_SHIPMENT", "IN_TRANSIT", "REJECTED", "RECEIVED", "EVIDENCE_REQUESTED":
		default:
			continue
		}
		if rr.DeadlineAt != nil && !rr.DeadlineAt.After(now) {
			matched = append(matched, rr.ID)
		}
	}
	// ponytail: random order mirrors SQL ORDER BY random() to prevent starvation behind permanently failing rows.
	rand.Shuffle(len(matched), func(i, j int) { matched[i], matched[j] = matched[j], matched[i] })
	if limit > 0 && int32(len(matched)) > limit {
		matched = matched[:limit]
	}
	return matched, nil
}

func (m *MemoryStore) FindAwaitingShipmentReturnsWithoutTracking(_ context.Context, limit int32) ([]string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var matched []string
	for _, rr := range m.returnRequests {
		if rr.Status == "AWAITING_SHIPMENT" && strings.TrimSpace(rr.ReturnTrackingCode) == "" {
			matched = append(matched, rr.ID)
		}
	}
	// ponytail: random order mirrors SQL ORDER BY random() to prevent starvation behind permanently failing rows.
	rand.Shuffle(len(matched), func(i, j int) { matched[i], matched[j] = matched[j], matched[i] })
	if limit > 0 && int32(len(matched)) > limit {
		matched = matched[:limit]
	}
	return matched, nil
}

func (m *MemoryStore) FindRefundingReturnRequests(_ context.Context, limit int32) ([]string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var matched []string
	for _, rr := range m.returnRequests {
		if rr.Status != "REFUNDING" || rr.RefundApprovalStatus == "PENDING_APPROVAL" {
			continue
		}
		needsUpgradeSurchargeHydrate := false
		if len(ParseRefundLegs(rr.RefundLegsJSON)) == 0 {
			for _, ch := range m.addressChanges {
				if ch.OrderID == rr.OrderID && IsAppliedPaidAddressSurcharge(ch) {
					needsUpgradeSurchargeHydrate = true
					break
				}
			}
		}
		if rr.RefundDone || strings.TrimSpace(rr.RefundID) == "" || HasUncreatedRefundLeg(rr.RefundLegsJSON) ||
			AllRefundLegsSettled(ParseRefundLegs(rr.RefundLegsJSON)) || needsUpgradeSurchargeHydrate {
			matched = append(matched, rr.ID)
		}
	}
	// ponytail: random order mirrors SQL ORDER BY random() to prevent starvation behind permanently failing rows.
	rand.Shuffle(len(matched), func(i, j int) { matched[i], matched[j] = matched[j], matched[i] })
	if limit > 0 && int32(len(matched)) > limit {
		matched = matched[:limit]
	}
	return matched, nil
}

func (m *MemoryStore) MarkReturnFeeRecorded(_ context.Context, returnRequestID string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if rr, ok := m.returnRequests[strings.TrimSpace(returnRequestID)]; ok {
		rr.ReturnFeeRecorded = true
		m.returnRequests[rr.ID] = rr
	}
	return nil
}

func (m *MemoryStore) hasAppliedPaidAddressSurchargeLocked(orderID string) bool {
	for _, ch := range m.addressChanges {
		if ch.OrderID == orderID && IsAppliedPaidAddressSurcharge(ch) {
			return true
		}
	}
	return false
}

func allRefundLegsCreatedForFeeRecord(rr db.ReturnRequest, hasAppliedPaidSurcharge bool) bool {
	if rr.RefundDone {
		return true
	}
	legs := ParseRefundLegs(rr.RefundLegsJSON)
	if len(legs) > 0 {
		for _, leg := range legs {
			switch strings.ToUpper(strings.TrimSpace(leg.Status)) {
			case "", "FAILED", "PENDING_APPROVAL", "REJECTED":
				return false
			}
		}
		return true
	}
	return strings.TrimSpace(rr.RefundID) != "" && !hasAppliedPaidSurcharge
}

func (m *MemoryStore) FindReturnsPendingFeeRecord(_ context.Context, limit int32) ([]string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var matched []string
	for _, rr := range m.returnRequests {
		if rr.ReturnFeeVND <= 0 || strings.TrimSpace(rr.ReturnFeeBearer) == "" || rr.ReturnFeeRecorded {
			continue
		}
		eligible := rr.Status == "REFUNDED" || rr.Status == "EXCHANGED" || rr.Status == "CLOSED"
		if !eligible && rr.Status == "REFUNDING" &&
			strings.EqualFold(strings.TrimSpace(rr.ReturnFeeBearer), "BUYER") &&
			!strings.EqualFold(strings.TrimSpace(rr.RefundApprovalStatus), "PENDING_APPROVAL") &&
			!strings.EqualFold(strings.TrimSpace(rr.RefundApprovalStatus), "REJECTED") &&
			allRefundLegsCreatedForFeeRecord(rr, m.hasAppliedPaidAddressSurchargeLocked(rr.OrderID)) {
			eligible = true
		}
		if eligible {
			matched = append(matched, rr.ID)
		}
	}
	sort.Strings(matched)
	if limit > 0 && int32(len(matched)) > limit {
		matched = matched[:limit]
	}
	return matched, nil
}

func (m *MemoryStore) TransitionReturnExchange(_ context.Context, params ReturnExchangeParams) (*ReturnExchangeResult, error) {
	now := params.Now
	if now.IsZero() {
		now = time.Now().UTC()
	}

	m.mu.Lock()
	defer m.mu.Unlock()

	rr, ok := m.returnRequests[params.ReturnRequestID]
	if !ok {
		return nil, ErrNotFound
	}
	ord, ok := m.orders[rr.OrderID]
	if !ok {
		return nil, ErrNotFound
	}

	curStatus := statemachine.StringToReturnStatus(rr.Status)
	if curStatus == orderv1.ReturnStatus_RETURN_STATUS_EXCHANGED && strings.TrimSpace(rr.ReplacementOrderID) != "" {
		retAgg, _ := m.getReturnLocked(rr.ID, "")
		origAgg, _ := m.getOrderLocked(ord.ID)
		replAgg, _ := m.getOrderLocked(rr.ReplacementOrderID)
		return &ReturnExchangeResult{
			Return:           retAgg,
			OriginalOrder:    origAgg,
			ReplacementOrder: replAgg,
			AlreadyExchanged: true,
		}, nil
	}

	if params.ExpectedStatus != orderv1.ReturnStatus_RETURN_STATUS_UNSPECIFIED && curStatus != params.ExpectedStatus {
		return nil, fmt.Errorf("%w: expected return status %s, got %s",
			statemachine.ErrInvalidReturnTransition,
			statemachine.ReturnStatusToString(params.ExpectedStatus),
			statemachine.ReturnStatusToString(curStatus))
	}
	if err := statemachine.ValidateReturnTransition(curStatus, orderv1.ReturnStatus_RETURN_STATUS_EXCHANGED); err != nil {
		return nil, err
	}

	ordCur := statemachine.StringToStatus(ord.Status)
	if err := statemachine.ValidateTransition(ordCur, orderv1.OrderStatus_ORDER_STATUS_COMPLETED); err != nil {
		return nil, err
	}

	var completedOutbox db.InsertOutboxEventParams
	if params.BuildCompletedOutboxFn != nil {
		var err error
		completedOutbox, err = params.BuildCompletedOutboxFn(ord)
		if err != nil {
			return nil, err
		}
	}
	m.completeOrderLocked(ord, params.ActorID, params.ActorRole, params.Note, completedOutbox, now)

	salesChannel := strings.TrimSpace(ord.SalesChannel)
	if salesChannel == "" {
		salesChannel = "MARKETPLACE"
	}
	m.groups[params.ReplacementGroupID] = db.CheckoutGroup{
		ID:                  params.ReplacementGroupID,
		BuyerID:             ord.BuyerID,
		IdempotencyKey:      "exchange:" + rr.ID,
		Status:              "COMPLETED",
		PaymentMethod:       statemachine.PaymentMethodToString(orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_COD),
		PaymentStatus:       "SUCCEEDED",
		TotalPayableVND:     0,
		SalesChannel:        salesChannel,
		StorefrontShopID:    ord.StorefrontShopID,
		PendingStockConfirm: true,
		CreatedAt:           now,
		UpdatedAt:           now,
	}

	confirmedAt := now
	replOrder := db.Order{
		ID:                    params.ReplacementOrderID,
		OrderCode:             params.ReplacementOrderCode,
		CheckoutGroupID:       params.ReplacementGroupID,
		BuyerID:               ord.BuyerID,
		ShopID:                ord.ShopID,
		Status:                statemachine.StatusToString(orderv1.OrderStatus_ORDER_STATUS_CONFIRMED),
		PaymentMethod:         statemachine.PaymentMethodToString(orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_COD),
		PaymentStatus:         "SUCCEEDED",
		CarrierCode:           ord.CarrierCode,
		ServiceCode:           ord.ServiceCode,
		ShippingAddressJSON:   append([]byte(nil), ord.ShippingAddressJSON...),
		ConfirmedAt:           &confirmedAt,
		SalesChannel:          salesChannel,
		StorefrontShopID:      ord.StorefrontShopID,
		PickupProvinceCode:    ord.PickupProvinceCode,
		PickupWardCode:        ord.PickupWardCode,
		ReplacementForOrderID: ord.ID,
		CreatedAt:             now,
		UpdatedAt:             now,
	}
	m.orders[replOrder.ID] = replOrder

	itemParams := params.ReplacementItem
	if itemParams.ID == "" {
		itemParams.ID = uuid.NewString()
	}
	itemParams.OrderID = replOrder.ID
	itemParams.UnitPriceVND = 0
	itemParams.EffectiveUnitPriceVND = 0
	itemParams.LineTotalVND = 0
	m.items[replOrder.ID] = []db.OrderItem{db.OrderItem(itemParams)}
	m.timelines[replOrder.ID] = []db.OrderTimelineEvent{
		{
			ID:         uuid.NewString(),
			OrderID:    replOrder.ID,
			FromStatus: "UNSPECIFIED",
			ToStatus:   replOrder.Status,
			ActorID:    params.ActorID,
			ActorRole:  params.ActorRole,
			Note:       fmt.Sprintf("Đơn hàng thay thế 0 đồng cho yêu cầu đổi hàng của đơn %s", ord.OrderCode),
			CreatedAt:  now,
		},
	}

	replOutboxes, err := buildReplacementOrderOutbox(replOrder, params.TraceID, params.Traceparent)
	if err != nil {
		return nil, err
	}
	for _, ob := range replOutboxes {
		m.appendOutboxLocked(db.OutboxEvent{
			ID:          ob.ID,
			EventType:   ob.EventType,
			TraceID:     ob.TraceID,
			Traceparent: ob.Traceparent,
			PayloadJSON: ob.PayloadJSON,
			CreatedAt:   now,
		})
	}

	prevStatusStr := rr.Status
	rr.Status = statemachine.ReturnStatusToString(orderv1.ReturnStatus_RETURN_STATUS_EXCHANGED)
	if params.SellerResponse != nil {
		rr.SellerResponse = *params.SellerResponse
	}
	if params.SellerEvidenceURLsJSON != nil {
		rr.SellerEvidenceURLsJSON = params.SellerEvidenceURLsJSON
	}
	if params.SellerEvidenceKeysJSON != nil {
		rr.SellerEvidenceKeysJSON = params.SellerEvidenceKeysJSON
	}
	if params.AdminNote != nil {
		rr.AdminNote = *params.AdminNote
	}
	if params.ReturnFeeBearer != nil {
		rr.ReturnFeeBearer = *params.ReturnFeeBearer
	}
	rr.RefundAmountVND = 0
	rr.ShouldRestock = false
	rr.DeadlineAt = nil
	rr.ExchangeSKUID = strings.TrimSpace(params.ExchangeSKUID)
	rr.ReplacementOrderID = replOrder.ID
	rr.UpdatedAt = now
	m.returnRequests[rr.ID] = rr

	m.returnEvents[rr.ID] = append(m.returnEvents[rr.ID], db.ReturnEvent{
		ID:              uuid.NewString(),
		ReturnRequestID: rr.ID,
		FromStatus:      prevStatusStr,
		ToStatus:        rr.Status,
		ActorID:         params.ActorID,
		ActorRole:       params.ActorRole,
		Note:            params.Note,
		CreatedAt:       now,
	})

	ob, err := buildReturnUpdatedOutbox(rr, ord.CheckoutGroupID, ord.StorefrontShopID, prevStatusStr, params.Note, params.ActorRole, params.TraceID, params.Traceparent)
	if err != nil {
		return nil, err
	}
	m.appendOutboxLocked(db.OutboxEvent{
		ID:          ob.ID,
		EventType:   ob.EventType,
		TraceID:     ob.TraceID,
		Traceparent: ob.Traceparent,
		PayloadJSON: ob.PayloadJSON,
		CreatedAt:   now,
	})

	retAgg, _ := m.getReturnLocked(rr.ID, "")
	origAgg, _ := m.getOrderLocked(ord.ID)
	replAgg, _ := m.getOrderLocked(replOrder.ID)
	return &ReturnExchangeResult{
		Return:           retAgg,
		OriginalOrder:    origAgg,
		ReplacementOrder: replAgg,
	}, nil
}
