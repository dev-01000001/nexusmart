package store

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	"github.com/nexusmart/core/services/order/internal/db"
	"github.com/nexusmart/core/services/order/internal/events"
	"github.com/nexusmart/core/services/order/internal/statemachine"
)

func formatOptionalRFC3339(t *time.Time) string {
	if t == nil {
		return ""
	}
	return t.UTC().Format(time.RFC3339)
}

func buildReturnUpdatedOutbox(
	rr db.ReturnRequest,
	checkoutGroupID, storefrontShopID, prevStatus, reason, actorRole, traceID, traceparent string,
) (db.InsertOutboxEventParams, error) {
	isRefundOnly := (rr.Status == statemachine.ReturnStatusToString(orderv1.ReturnStatus_RETURN_STATUS_REFUNDING) ||
		rr.Status == statemachine.ReturnStatusToString(orderv1.ReturnStatus_RETURN_STATUS_REFUNDED)) &&
		!rr.GoodsReceived &&
		strings.TrimSpace(rr.ReturnTrackingCode) == ""
	returnType := statemachine.ReturnTypeToString(statemachine.StringToReturnType(rr.ReturnType))
	if rr.Status == statemachine.ReturnStatusToString(orderv1.ReturnStatus_RETURN_STATUS_EXCHANGED) {
		returnType = statemachine.ReturnTypeToString(orderv1.ReturnType_RETURN_TYPE_EXCHANGE)
	}
	var refundAmountVND *int64
	var refundMethod string
	if rr.Status == statemachine.ReturnStatusToString(orderv1.ReturnStatus_RETURN_STATUS_REFUNDED) {
		amt, method := ResolveReturnRefundedOutboxSummary(rr)
		refundAmountVND = &amt
		refundMethod = method
	}
	payloadBytes, err := json.Marshal(events.OrderReturnUpdatedPayload{
		ReturnRequestID:      rr.ID,
		OrderID:              rr.OrderID,
		OrderCode:            rr.OrderCode,
		CheckoutGroupID:      checkoutGroupID,
		BuyerID:              rr.BuyerID,
		ShopID:               rr.ShopID,
		StorefrontShopID:     storefrontShopID,
		ReturnType:           returnType,
		Status:               rr.Status,
		PreviousStatus:       prevStatus,
		Reason:               reason,
		ReturnTrackingCode:   rr.ReturnTrackingCode,
		DeadlineAt:           formatOptionalRFC3339(rr.DeadlineAt),
		ActorRole:            actorRole,
		RefundApprovalStatus: rr.RefundApprovalStatus,
		RefundOnly:           isRefundOnly,
		RefundAmountVND:      refundAmountVND,
		RefundMethod:         refundMethod,
	})
	if err != nil {
		return db.InsertOutboxEventParams{}, err
	}
	return db.InsertOutboxEventParams{
		ID:          uuid.NewString(),
		EventType:   events.SubjectOrderReturnUpdated,
		TraceID:     traceID,
		Traceparent: traceparent,
		PayloadJSON: payloadBytes,
	}, nil
}

func (s *PostgresStore) GetReturnRequest(ctx context.Context, returnRequestID, orderID string) (*ReturnAggregate, error) {
	var (
		rr  db.ReturnRequest
		err error
	)
	if strings.TrimSpace(returnRequestID) != "" {
		rr, err = s.queries.GetReturnRequestByID(ctx, strings.TrimSpace(returnRequestID))
	} else {
		rr, err = s.queries.GetReturnRequestByOrderID(ctx, strings.TrimSpace(orderID))
	}
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	evs, err := s.queries.ListReturnEventsByRequestID(ctx, rr.ID)
	if err != nil {
		return nil, err
	}
	return &ReturnAggregate{Request: rr, Events: evs}, nil
}

func (s *PostgresStore) ListReturnRequestsFiltered(ctx context.Context, buyerID, shopID, status string, limit, offset int32) ([]ReturnAggregate, int64, error) {
	total, err := s.queries.CountReturnRequestsFiltered(ctx, db.CountReturnRequestsFilteredParams{
		BuyerID: buyerID,
		ShopID:  shopID,
		Status:  status,
	})
	if err != nil {
		return nil, 0, err
	}
	rows, err := s.queries.ListReturnRequestsFiltered(ctx, db.ListReturnRequestsFilteredParams{
		BuyerID:    buyerID,
		ShopID:     shopID,
		Status:     status,
		PageLimit:  limit,
		PageOffset: offset,
	})
	if err != nil {
		return nil, 0, err
	}
	out := make([]ReturnAggregate, 0, len(rows))
	for _, rr := range rows {
		evs, err := s.queries.ListReturnEventsByRequestID(ctx, rr.ID)
		if err != nil {
			return nil, 0, err
		}
		out = append(out, ReturnAggregate{Request: rr, Events: evs})
	}
	return out, total, nil
}

func (s *PostgresStore) TransitionReturnRequest(ctx context.Context, params ReturnTransitionParams) (*ReturnTransitionResult, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("begin return transition tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	q := s.queries.WithTx(tx)

	// Non-locking peek to acquire locks in canonical order (orders first, then return_requests).
	// D9-bis §9: EVERY TransitionReturnRequest emits an outbox event keyed by order_id
	// (COALESCE(NULLIF(payload_json->>'order_id',''), id)), so we MUST lock the orders row
	// FOR UPDATE before inserting into outbox_events on all target statuses.
	peek, err := q.GetReturnRequestByID(ctx, params.ReturnRequestID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}

	ord, err := q.GetOrderByIDForUpdate(ctx, peek.OrderID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}

	rr, err := q.GetReturnRequestByIDForUpdate(ctx, params.ReturnRequestID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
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

	nextEvidence := rr.EvidenceURLsJSON
	if params.EvidenceURLsJSON != nil {
		nextEvidence = params.EvidenceURLsJSON
	}
	nextEvidenceKeys := rr.EvidenceKeysJSON
	if params.EvidenceKeysJSON != nil {
		nextEvidenceKeys = params.EvidenceKeysJSON
	}
	if len(nextEvidenceKeys) == 0 {
		nextEvidenceKeys = []byte("[]")
	}
	nextSellerResp := rr.SellerResponse
	if params.SellerResponse != nil {
		nextSellerResp = *params.SellerResponse
	}
	nextSellerEv := rr.SellerEvidenceURLsJSON
	if params.SellerEvidenceURLsJSON != nil {
		nextSellerEv = params.SellerEvidenceURLsJSON
	}
	nextSellerEvKeys := rr.SellerEvidenceKeysJSON
	if params.SellerEvidenceKeysJSON != nil {
		nextSellerEvKeys = params.SellerEvidenceKeysJSON
	}
	if len(nextSellerEvKeys) == 0 {
		nextSellerEvKeys = []byte("[]")
	}
	nextExchangeSKU := rr.ExchangeSKUID
	if params.ExchangeSKUID != nil {
		nextExchangeSKU = strings.TrimSpace(*params.ExchangeSKUID)
	}
	nextReplacementOrderID := rr.ReplacementOrderID
	if params.ReplacementOrderID != nil {
		nextReplacementOrderID = strings.TrimSpace(*params.ReplacementOrderID)
	}
	nextDispute := rr.DisputeReason
	if params.DisputeReason != nil {
		nextDispute = *params.DisputeReason
	}
	nextAdminNote := rr.AdminNote
	if params.AdminNote != nil {
		nextAdminNote = *params.AdminNote
	}
	nextBearer := rr.ReturnFeeBearer
	if params.ReturnFeeBearer != nil {
		nextBearer = *params.ReturnFeeBearer
	}
	nextGoodsRecv := rr.GoodsReceived
	if params.GoodsReceived != nil {
		nextGoodsRecv = *params.GoodsReceived
	}
	nextShouldRestock := rr.ShouldRestock
	if params.ShouldRestock != nil {
		nextShouldRestock = *params.ShouldRestock
	}
	nextShipmentTerminal := rr.ReturnShipmentTerminal
	if params.ReturnShipmentTerminal != nil {
		nextShipmentTerminal = *params.ReturnShipmentTerminal
	}
	nextEscTransit := rr.EscalatedFromTransitTimeout
	if params.EscalatedFromTransitTimeout != nil {
		nextEscTransit = *params.EscalatedFromTransitTimeout
	}
	nextEscCancelFail := rr.EscalatedFromCancelFailure
	if params.EscalatedFromCancelFailure != nil {
		nextEscCancelFail = *params.EscalatedFromCancelFailure
	}
	nextRequireApproval := rr.RequireApprovalIfLarge
	if params.RequireApprovalIfLarge != nil {
		nextRequireApproval = *params.RequireApprovalIfLarge
	}
	nextRefundRequestedBy := rr.RefundRequestedBy
	if params.RefundRequestedBy != nil {
		nextRefundRequestedBy = *params.RefundRequestedBy
	}
	nextRefundID := rr.RefundID
	if params.RefundID != nil {
		nextRefundID = *params.RefundID
	}
	nextRefundApprovalStatus := rr.RefundApprovalStatus
	if params.RefundApprovalStatus != nil {
		nextRefundApprovalStatus = *params.RefundApprovalStatus
	}
	nextRefundAttempt := rr.RefundAttempt
	if params.IncrementRefundAttempt {
		nextRefundAttempt++
	}
	nextExtCount := rr.DeadlineExtensionCount
	nextPrevTrackings := rr.PreviousReturnTrackingsJSON
	if len(nextPrevTrackings) == 0 {
		nextPrevTrackings = []byte("[]")
	}
	nextDeadline := rr.DeadlineAt
	if params.UpdateDeadline {
		nextDeadline = params.DeadlineAt
	}
	nextRefundAmt := rr.RefundAmountVND
	nextBuyerFeeWithheld := rr.BuyerFeeWithheldVND
	clearRefundLegs := false
	hasUnrefundedPartialRemainder := false
	if params.TargetStatus == orderv1.ReturnStatus_RETURN_STATUS_REFUNDING {
		var isPartial bool
		if HasRawReturnItems(rr.ItemsJSON) {
			ordItems, iErr := q.ListOrderItemsByOrderID(ctx, ord.ID)
			if iErr != nil {
				return nil, iErr
			}
			_, isPartial = SelectReturnItems(ordItems, rr.ItemsJSON)
		}
		rem := max64(0, ord.TotalPayableVND-ord.RefundedVND)
		rrForCalc := rr
		rrForCalc.ReturnFeeBearer = nextBearer
		grossTarget := ResolveReturnGrossRefundTarget(ord, rrForCalc, isPartial)
		buyerWithheld := BuyerReturnFeeDeductionVND(grossTarget, rrForCalc)
		nextRefundAmt = grossTarget - buyerWithheld
		if strings.EqualFold(strings.TrimSpace(nextBearer), "BUYER") {
			w := buyerWithheld
			nextBuyerFeeWithheld = &w
		} else {
			nextBuyerFeeWithheld = nil
		}
		hasUnrefundedPartialRemainder = isPartial && grossTarget < rem
	}

	markOrderReturnedInTx := func(note string) error {
		ordCur := statemachine.StringToStatus(ord.Status)
		if err := statemachine.ValidateTransition(ordCur, orderv1.OrderStatus_ORDER_STATUS_RETURNED); err != nil {
			return err
		}
		nextOrdPayStatus := ""
		if ord.TotalPayableVND == 0 {
			nextOrdPayStatus = "CANCELLED"
		}
		prevOrdStatus := ord.Status
		updatedOrd, err := q.UpdateOrderStatus(ctx, db.UpdateOrderStatusParams{
			ID:            ord.ID,
			Status:        statemachine.StatusToString(orderv1.OrderStatus_ORDER_STATUS_RETURNED),
			PaymentStatus: nextOrdPayStatus,
		})
		if err != nil {
			return err
		}
		// P3-1(a): serialize checkout_groups payment_status sync via group row lock (orders -> checkout_groups order).
		if nextOrdPayStatus != "" {
			if _, gErr := q.GetCheckoutGroupByIDForUpdate(ctx, ord.CheckoutGroupID); gErr == nil {
				if siblings, sErr := q.ListOrdersByCheckoutGroup(ctx, ord.CheckoutGroupID); sErr == nil {
					if shouldMarkGroupRefunded(siblings, updatedOrd.ID, updatedOrd.Status, updatedOrd.PaymentStatus) {
						if err := q.UpdateCheckoutGroupPaymentStatus(ctx, db.UpdateCheckoutGroupPaymentStatusParams{
							ID: ord.CheckoutGroupID, PaymentStatus: "REFUNDED", PaymentID: "",
						}); err != nil {
							return err
						}
					} else if shouldMarkGroupCancelled(siblings, updatedOrd.ID, updatedOrd.Status, updatedOrd.PaymentStatus) {
						if err := q.UpdateCheckoutGroupPaymentStatus(ctx, db.UpdateCheckoutGroupPaymentStatusParams{
							ID: ord.CheckoutGroupID, PaymentStatus: "CANCELLED", PaymentID: "",
						}); err != nil {
							return err
						}
					}
				}
			}
		}
		if _, err := q.InsertTimelineEvent(ctx, db.InsertTimelineEventParams{
			ID:         uuid.NewString(),
			OrderID:    ord.ID,
			FromStatus: prevOrdStatus,
			ToStatus:   statemachine.StatusToString(orderv1.OrderStatus_ORDER_STATUS_RETURNED),
			ActorID:    params.ActorID,
			ActorRole:  params.ActorRole,
			Note:       note,
		}); err != nil {
			return err
		}
		wasPaid := updatedOrd.TotalPayableVND > 0 &&
			(strings.EqualFold(updatedOrd.PaymentStatus, "SUCCEEDED") ||
				statemachine.StringToPaymentMethod(updatedOrd.PaymentMethod) == orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_COD)
		retPayload, err := json.Marshal(events.OrderReturnedPayload{
			OrderID:          updatedOrd.ID,
			OrderCode:        updatedOrd.OrderCode,
			CheckoutGroupID:  updatedOrd.CheckoutGroupID,
			BuyerID:          updatedOrd.BuyerID,
			ShopID:           updatedOrd.ShopID,
			StorefrontShopID: updatedOrd.StorefrontShopID,
			PaymentMethod:    updatedOrd.PaymentMethod,
			FromStatus:       prevOrdStatus,
			TotalPayableVND:  updatedOrd.TotalPayableVND,
			Reason:           note,
			WasPaid:          wasPaid,
			RefundOnly:       !nextGoodsRecv,
		})
		if err != nil {
			return err
		}
		if err := q.InsertOutboxEvent(ctx, db.InsertOutboxEventParams{
			ID:          uuid.NewString(),
			EventType:   events.SubjectOrderReturned,
			TraceID:     params.TraceID,
			Traceparent: params.Traceparent,
			PayloadJSON: retPayload,
		}); err != nil {
			return err
		}
		ord = updatedOrd
		return nil
	}

	if params.TargetStatus == orderv1.ReturnStatus_RETURN_STATUS_REFUNDING {
		if hasUnrefundedPartialRemainder {
			// Migrated phase-0b partial return with kept items: keep order in RETURN_REQUESTED
			// until partial refund finishes, then complete order on REFUNDED so payment settles remaining escrow.
			ordCur := statemachine.StringToStatus(ord.Status)
			if ordCur != orderv1.OrderStatus_ORDER_STATUS_RETURN_REQUESTED {
				return nil, fmt.Errorf("%w: partial return refund requires order status RETURN_REQUESTED, got %s",
					statemachine.ErrInvalidTransition, statemachine.StatusToString(ordCur))
			}
		} else if err := markOrderReturnedInTx(params.Note); err != nil {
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
		var timeline []db.OrderTimelineEvent
		timelineLoaded := false
		ordCur := statemachine.StringToStatus(ord.Status)
		if ordCur == orderv1.OrderStatus_ORDER_STATUS_RETURN_REQUESTED {
			var tErr error
			timeline, tErr = q.ListOrderTimelineByOrderID(ctx, ord.ID)
			if tErr != nil {
				return nil, tErr
			}
			timelineLoaded = true
			effectiveRefunded := ComputeEffectiveReturnRefunded(ord, timeline, rr)
			if ord.TotalPayableVND > 0 && effectiveRefunded < ord.TotalPayableVND {
				if err := statemachine.ValidateTransition(ordCur, orderv1.OrderStatus_ORDER_STATUS_COMPLETED); err != nil {
					return nil, err
				}
				var completedOutbox db.InsertOutboxEventParams
				if params.BuildPartialCompletedOutboxFn != nil {
					completedOutbox, err = params.BuildPartialCompletedOutboxFn(ord, effectiveRefunded)
					if err != nil {
						return nil, err
					}
				} else if params.BuildCompletedOutboxFn != nil {
					completedOutbox, err = params.BuildCompletedOutboxFn(ord)
					if err != nil {
						return nil, err
					}
				}
				completedOrd, err := completeOrderInTx(ctx, q, ord, params.ActorID, params.ActorRole, "Đã hoàn tiền phần trả hàng; đơn hàng hoàn tất cho các sản phẩm còn lại.", completedOutbox)
				if err != nil {
					return nil, err
				}
				ord = completedOrd
			} else {
				if params.RequirePromoReleasedOnFullReturn && !rr.PromoReleased {
					return nil, ErrReturnNeedsPromoRelease
				}
				if err := markOrderReturnedInTx(params.Note); err != nil {
					return nil, err
				}
			}
		}
		// T38 (L-38): When a RETURNED order's return finishes REFUNDED with a buyer-borne return
		// shipping fee withheld and effective refunded + withheld fee covers TotalPayableVND,
		// mark orders.payment_status = REFUNDED and sync checkout_groups.payment_status.
		if statemachine.StringToStatus(ord.Status) == orderv1.OrderStatus_ORDER_STATUS_RETURNED &&
			!strings.EqualFold(ord.PaymentStatus, "REFUNDED") {
			if !timelineLoaded {
				var tErr error
				timeline, tErr = q.ListOrderTimelineByOrderID(ctx, ord.ID)
				if tErr != nil {
					return nil, tErr
				}
			}
			rrAfter := rr
			rrAfter.Status = statemachine.ReturnStatusToString(params.TargetStatus)
			if ShouldMarkOrderRefundedForReturn(ord, timeline, rrAfter) {
				if err := q.UpdateOrderPaymentStatus(ctx, db.UpdateOrderPaymentStatusParams{
					ID:            ord.ID,
					PaymentStatus: "REFUNDED",
				}); err != nil {
					return nil, err
				}
				ord.PaymentStatus = "REFUNDED"
				// P3-1(a): serialize checkout_groups payment_status sync via group row lock (orders -> checkout_groups order).
				if _, gErr := q.GetCheckoutGroupByIDForUpdate(ctx, ord.CheckoutGroupID); gErr == nil {
					siblings, sErr := q.ListOrdersByCheckoutGroup(ctx, ord.CheckoutGroupID)
					if sErr != nil {
						return nil, sErr
					}
					if shouldMarkGroupRefunded(siblings, ord.ID, ord.Status, ord.PaymentStatus) {
						if err := q.UpdateCheckoutGroupPaymentStatus(ctx, db.UpdateCheckoutGroupPaymentStatusParams{
							ID:            ord.CheckoutGroupID,
							PaymentStatus: "REFUNDED",
							PaymentID:     "",
						}); err != nil {
							return nil, err
						}
					}
				} else if !errors.Is(gErr, pgx.ErrNoRows) {
					return nil, gErr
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
			completedOutbox, err = params.BuildCompletedOutboxFn(ord)
			if err != nil {
				return nil, err
			}
		}
		if _, err := completeOrderInTx(ctx, q, ord, params.ActorID, params.ActorRole, params.Note, completedOutbox); err != nil {
			return nil, err
		}
	} else if curStatus == orderv1.ReturnStatus_RETURN_STATUS_REFUNDING &&
		params.TargetStatus == orderv1.ReturnStatus_RETURN_STATUS_ESCALATED {
		if params.EscalateRefundShortfall {
			// S1-01: Escalate a partially-settled REFUNDING return whose top-up leg cannot be created,
			// preserving settled refund_legs_json and buyer fee accounting for manual admin resolution.
			if rr.RefundDone {
				return nil, fmt.Errorf("%w: cannot escalate REFUNDING return after refund_done is already true", statemachine.ErrInvalidReturnTransition)
			}
		} else {
			// F11: Large refund approval was rejected by checker before any refund/promo/restock ran.
			// Re-escalate the return cleanly and restore order RETURNED -> RETURN_REQUESTED so admin can re-arbitrate.
			if rr.RefundDone || rr.PromoReleased || rr.RestockDone || rr.ReturnFeeRecorded {
				return nil, fmt.Errorf("%w: cannot re-escalate REFUNDING return after refund/compensation already executed", statemachine.ErrInvalidReturnTransition)
			}
			if rr.BuyerFeeWithheldVND != nil {
				nextRefundAmt = rr.RefundAmountVND + max64(0, *rr.BuyerFeeWithheldVND)
				nextBuyerFeeWithheld = nil
			}
			// Clear frozen legs from the rejected attempt so the next attempt re-plans cleanly with `:r<attempt>` keys.
			clearRefundLegs = true
			ordCur := statemachine.StringToStatus(ord.Status)
			if ordCur == orderv1.OrderStatus_ORDER_STATUS_RETURNED {
				if err := statemachine.ValidateTransition(ordCur, orderv1.OrderStatus_ORDER_STATUS_RETURN_REQUESTED); err != nil {
					return nil, err
				}
				if _, err := q.UpdateOrderStatus(ctx, db.UpdateOrderStatusParams{
					ID:     ord.ID,
					Status: statemachine.StatusToString(orderv1.OrderStatus_ORDER_STATUS_RETURN_REQUESTED),
				}); err != nil {
					return nil, err
				}
				if _, err := q.InsertTimelineEvent(ctx, db.InsertTimelineEventParams{
					ID:         uuid.NewString(),
					OrderID:    ord.ID,
					FromStatus: ord.Status,
					ToStatus:   statemachine.StatusToString(orderv1.OrderStatus_ORDER_STATUS_RETURN_REQUESTED),
					ActorID:    params.ActorID,
					ActorRole:  params.ActorRole,
					Note:       params.Note,
				}); err != nil {
					return nil, err
				}
			}
		}
	}

	prevStatusStr := rr.Status
	nextTrackingCode := rr.ReturnTrackingCode
	nextLabelURL := rr.ReturnLabelURL
	nextFeeVND := rr.ReturnFeeVND
	if params.ClearReturnFee {
		nextFeeVND = 0
		nextBuyerFeeWithheld = nil
	}
	eventNote := params.Note
	if params.TargetStatus == orderv1.ReturnStatus_RETURN_STATUS_AWAITING_SHIPMENT {
		if prevTrk := strings.TrimSpace(rr.ReturnTrackingCode); prevTrk != "" {
			eventNote = fmt.Sprintf("%s (previous return tracking: %s)", eventNote, prevTrk)
			updatedPrev, pErr := appendPreviousReturnTracking(nextPrevTrackings, prevTrk)
			if pErr != nil {
				return nil, pErr
			}
			nextPrevTrackings = updatedPrev
		}
		nextTrackingCode = ""
		nextLabelURL = ""
		nextFeeVND = 0
		nextBuyerFeeWithheld = nil
		nextShipmentTerminal = false
		nextExtCount = 0
		nextEscTransit = false
		nextEscCancelFail = false
	}

	updatedRR, err := q.UpdateReturnRequestState(ctx, db.UpdateReturnRequestStateParams{
		ID:                          rr.ID,
		Status:                      statemachine.ReturnStatusToString(params.TargetStatus),
		EvidenceURLsJSON:            nextEvidence,
		SellerResponse:              nextSellerResp,
		SellerEvidenceURLsJSON:      nextSellerEv,
		DisputeReason:               nextDispute,
		AdminNote:                   nextAdminNote,
		RefundAmountVND:             nextRefundAmt,
		ReturnTrackingCode:          nextTrackingCode,
		ReturnLabelURL:              nextLabelURL,
		ReturnFeeVND:                nextFeeVND,
		ReturnFeeBearer:             nextBearer,
		GoodsReceived:               nextGoodsRecv,
		ShouldRestock:               nextShouldRestock,
		DeadlineAt:                  nextDeadline,
		ReturnShipmentTerminal:      nextShipmentTerminal,
		PreviousReturnTrackingsJSON: nextPrevTrackings,
		DeadlineExtensionCount:      nextExtCount,
		EscalatedFromTransitTimeout: nextEscTransit,
		EscalatedFromCancelFailure:  nextEscCancelFail,
		RequireApprovalIfLarge:      nextRequireApproval,
		RefundRequestedBy:           nextRefundRequestedBy,
		RefundID:                    nextRefundID,
		RefundApprovalStatus:        nextRefundApprovalStatus,
		RefundAttempt:               nextRefundAttempt,
		ExchangeSKUID:               nextExchangeSKU,
		ReplacementOrderID:          nextReplacementOrderID,
		EvidenceKeysJSON:            nextEvidenceKeys,
		SellerEvidenceKeysJSON:      nextSellerEvKeys,
		BuyerFeeWithheldVND:         nextBuyerFeeWithheld,
		ClearRefundLegs:             clearRefundLegs,
	})
	if err != nil {
		return nil, err
	}

	if _, err := q.InsertReturnEvent(ctx, db.InsertReturnEventParams{
		ID:              uuid.NewString(),
		ReturnRequestID: rr.ID,
		FromStatus:      prevStatusStr,
		ToStatus:        updatedRR.Status,
		ActorID:         params.ActorID,
		ActorRole:       params.ActorRole,
		Note:            eventNote,
	}); err != nil {
		return nil, err
	}

	if !params.SkipOutbox {
		outboxReason := strings.TrimSpace(params.OutboxReason)
		if outboxReason == "" {
			if curStatus == orderv1.ReturnStatus_RETURN_STATUS_REFUNDING &&
				params.TargetStatus == orderv1.ReturnStatus_RETURN_STATUS_ESCALATED &&
				strings.EqualFold(updatedRR.RefundApprovalStatus, "REJECTED") {
				outboxReason = "refund_rejected"
			} else {
				outboxReason = eventNote
			}
		}
		ob, err := buildReturnUpdatedOutbox(updatedRR, ord.CheckoutGroupID, ord.StorefrontShopID, prevStatusStr, outboxReason, params.ActorRole, params.TraceID, params.Traceparent)
		if err != nil {
			return nil, err
		}
		if err := q.InsertOutboxEvent(ctx, ob); err != nil {
			return nil, err
		}
	}

	evs, err := q.ListReturnEventsByRequestID(ctx, rr.ID)
	if err != nil {
		return nil, err
	}
	ordAgg, err := loadOrderAggregate(ctx, q, ord.ID)
	if err != nil {
		return nil, err
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return &ReturnTransitionResult{
		Return:     &ReturnAggregate{Request: updatedRR, Events: evs},
		Order:      ordAgg,
		PrevStatus: curStatus,
	}, nil
}

func (s *PostgresStore) ExtendReturnDeadline(ctx context.Context, returnRequestID string, expectedStatus orderv1.ReturnStatus, newDeadline, now time.Time, maxExtensions int32) (bool, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return false, fmt.Errorf("begin extend return deadline tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	q := s.queries.WithTx(tx)
	rr, err := q.GetReturnRequestByIDForUpdate(ctx, returnRequestID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return false, ErrNotFound
		}
		return false, err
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
	if _, err := q.ExtendReturnRequestDeadline(ctx, db.ExtendReturnRequestDeadlineParams{
		ID:         rr.ID,
		DeadlineAt: &dl,
	}); err != nil {
		return false, err
	}
	if err := tx.Commit(ctx); err != nil {
		return false, err
	}
	return true, nil
}

func (s *PostgresStore) SaveReturnShipmentInfo(ctx context.Context, params SaveReturnShipmentParams) (*ReturnAggregate, bool, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, false, fmt.Errorf("begin save return shipment tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	q := s.queries.WithTx(tx)
	// D9-bis §9: Non-locking peek then canonical lock order (orders FOR UPDATE -> return_requests FOR UPDATE)
	// because SaveReturnShipmentInfo inserts an outbox event keyed by rr.OrderID.
	peek, err := q.GetReturnRequestByID(ctx, params.ReturnRequestID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, false, ErrNotFound
		}
		return nil, false, err
	}
	ord, err := q.GetOrderByIDForUpdate(ctx, peek.OrderID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, false, ErrNotFound
		}
		return nil, false, err
	}
	rr, err := q.GetReturnRequestByIDForUpdate(ctx, params.ReturnRequestID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, false, ErrNotFound
		}
		return nil, false, err
	}

	evs, err := q.ListReturnEventsByRequestID(ctx, rr.ID)
	if err != nil {
		return nil, false, err
	}

	updated := false
	if statemachine.StringToReturnStatus(rr.Status) == orderv1.ReturnStatus_RETURN_STATUS_AWAITING_SHIPMENT &&
		strings.TrimSpace(rr.ReturnTrackingCode) == "" {
		fee := params.FeeVND
		if fee < 0 {
			fee = 0
		}
		rr, err = q.UpdateReturnShipmentInfo(ctx, db.UpdateReturnShipmentInfoParams{
			ID:                 rr.ID,
			ReturnTrackingCode: params.TrackingCode,
			ReturnLabelURL:     params.LabelURL,
			ReturnFeeVND:       fee,
			DeadlineAt:         params.DeadlineAt,
		})
		if err != nil {
			return nil, false, err
		}
		updated = true
		// L-21 + P2-3: Emit the single AWAITING_SHIPMENT order.return_updated event once the
		// return tracking code is persisted, preserving the originating transition metadata
		// (e.g. PENDING/ESCALATED -> AWAITING_SHIPMENT) rather than self-transitioning.
		prevStatus, reason, actorRole := resolveAwaitingShipmentOutboxMeta(evs)
		ob, obErr := buildReturnUpdatedOutbox(rr, ord.CheckoutGroupID, ord.StorefrontShopID, prevStatus, reason, actorRole, params.TraceID, params.Traceparent)
		if obErr != nil {
			return nil, false, obErr
		}
		if err := q.InsertOutboxEvent(ctx, ob); err != nil {
			return nil, false, err
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, false, err
	}
	return &ReturnAggregate{Request: rr, Events: evs}, updated, nil
}

// resolveAwaitingShipmentOutboxMeta extracts the originating transition metadata (previous status,
// note, actor role) for the latest entry into AWAITING_SHIPMENT so SaveReturnShipmentInfo emits
// a single non-self-transition order.return_updated event carrying the tracking code.
func resolveAwaitingShipmentOutboxMeta(evs []db.ReturnEvent) (prevStatus, reason, actorRole string) {
	awaitingStr := statemachine.ReturnStatusToString(orderv1.ReturnStatus_RETURN_STATUS_AWAITING_SHIPMENT)
	reason = "Đã tạo phiếu vận đơn trả hàng."
	actorRole = "system"
	for i := len(evs) - 1; i >= 0; i-- {
		ev := evs[i]
		if ev.ToStatus == awaitingStr && ev.FromStatus != awaitingStr {
			prevStatus = ev.FromStatus
			if note := strings.TrimSpace(ev.Note); note != "" {
				reason = note
			}
			if role := strings.TrimSpace(ev.ActorRole); role != "" {
				actorRole = role
			}
			return prevStatus, reason, actorRole
		}
	}
	return prevStatus, reason, actorRole
}

func (s *PostgresStore) UpdateReturnSideEffectProgress(ctx context.Context, returnRequestID string, refundDone, promoReleased, restockDone bool, refundAmountVND *int64) (*db.ReturnRequest, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	q := s.queries.WithTx(tx)
	rr, err := q.GetReturnRequestByIDForUpdate(ctx, returnRequestID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	var updAmt bool
	var amt int64
	if refundAmountVND != nil {
		updAmt = true
		amt = *refundAmountVND
		if amt < 0 {
			amt = 0
		}
	}
	updated, err := q.UpdateReturnRequestSideEffects(ctx, db.UpdateReturnRequestSideEffectsParams{
		ID:                         rr.ID,
		RefundDone:                 rr.RefundDone || refundDone,
		PromoReleased:              rr.PromoReleased || promoReleased,
		RestockDone:                rr.RestockDone || restockDone,
		UpdateRefundAmount:         updAmt,
		RefundAmountVND:            amt,
		UpdateRefundID:             false,
		RefundID:                   rr.RefundID,
		UpdateRefundApprovalStatus: false,
		RefundApprovalStatus:       rr.RefundApprovalStatus,
		UpdateRefundLegs:           false,
		RefundLegsJSON:             []byte("[]"),
	})
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return &updated, nil
}

func (s *PostgresStore) UpdateReturnRefundApprovalState(ctx context.Context, returnRequestID, refundID, approvalStatus string, refundDone bool, refundAmountVND *int64) (*db.ReturnRequest, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	q := s.queries.WithTx(tx)
	rr, err := q.GetReturnRequestByIDForUpdate(ctx, returnRequestID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	cleanApprovalStatus := strings.TrimSpace(approvalStatus)
	if statemachine.StringToReturnStatus(rr.Status) != orderv1.ReturnStatus_RETURN_STATUS_REFUNDING {
		return nil, fmt.Errorf("%w: cannot update refund approval state from return status %s", statemachine.ErrInvalidReturnTransition, rr.Status)
	}
	if strings.EqualFold(cleanApprovalStatus, "PENDING_APPROVAL") &&
		(rr.RefundDone || strings.EqualFold(rr.RefundApprovalStatus, "APPROVED") || strings.EqualFold(rr.RefundApprovalStatus, "REJECTED")) {
		return nil, fmt.Errorf("%w: cannot downgrade refund approval status from %q to PENDING_APPROVAL", statemachine.ErrInvalidReturnTransition, rr.RefundApprovalStatus)
	}
	var updAmt bool
	var amt int64
	if refundAmountVND != nil {
		updAmt = true
		amt = *refundAmountVND
		if amt < 0 {
			amt = 0
		}
	}
	nextRefundID := strings.TrimSpace(refundID)
	updRefundID := nextRefundID != ""
	updated, err := q.UpdateReturnRequestSideEffects(ctx, db.UpdateReturnRequestSideEffectsParams{
		ID:                         rr.ID,
		RefundDone:                 rr.RefundDone || refundDone,
		PromoReleased:              rr.PromoReleased,
		RestockDone:                rr.RestockDone,
		UpdateRefundAmount:         updAmt,
		RefundAmountVND:            amt,
		UpdateRefundID:             updRefundID,
		RefundID:                   nextRefundID,
		UpdateRefundApprovalStatus: true,
		RefundApprovalStatus:       cleanApprovalStatus,
		UpdateRefundLegs:           false,
		RefundLegsJSON:             []byte("[]"),
	})
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return &updated, nil
}

func (s *PostgresStore) SaveReturnRefundLegs(ctx context.Context, params SaveReturnRefundLegsParams) (*db.ReturnRequest, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	q := s.queries.WithTx(tx)
	rr, err := q.GetReturnRequestByIDForUpdate(ctx, params.ReturnRequestID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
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
	nextRefundDone := rr.RefundDone
	if !params.DeferRefundDone {
		nextRefundDone = rr.RefundDone || AllRefundLegsSettled(merged) || (params.ForceRefundDoneIfEmpty && len(merged) == 0)
	}
	nextApprovalStatus := rr.RefundApprovalStatus
	updApproval := false
	if params.UpdateApprovalStatus {
		if !strings.EqualFold(rr.RefundApprovalStatus, "APPROVED") || strings.EqualFold(cleanApprovalStatus, "APPROVED") {
			nextApprovalStatus = cleanApprovalStatus
			updApproval = true
		}
	}
	nextRefID := strings.TrimSpace(params.PrimaryRefundID)
	if nextRefID == "" && len(merged) > 0 {
		nextRefID = strings.TrimSpace(merged[0].RefundID)
	}
	updRefID := nextRefID != "" && strings.TrimSpace(rr.RefundID) == ""
	var updAmt bool
	var amt int64
	if params.RefundAmountVND != nil {
		if len(merged) > 0 {
			// T27f P3-5: Always derive RefundAmountVND from authoritative merged legs under the row lock
			// so a stale pod cannot overwrite a reduced leg total with an older caller-side totalOpVND.
			updAmt = true
			amt = SumRefundLegsVND(merged)
		} else if params.AllowAdjustUncreated {
			// Only zero RefundAmountVND when finalizing an empty leg list; preserve the original
			// target if waiting on unsettled external refunds so a retry after failure still knows it.
			if params.ForceRefundDoneIfEmpty && !params.DeferRefundDone {
				updAmt = true
				amt = 0
			}
		} else {
			updAmt = true
			amt = max64(0, *params.RefundAmountVND)
		}
	}
	updated, err := q.UpdateReturnRequestSideEffects(ctx, db.UpdateReturnRequestSideEffectsParams{
		ID:                         rr.ID,
		RefundDone:                 nextRefundDone,
		PromoReleased:              rr.PromoReleased,
		RestockDone:                rr.RestockDone,
		UpdateRefundAmount:         updAmt,
		RefundAmountVND:            amt,
		UpdateRefundID:             updRefID,
		RefundID:                   nextRefID,
		UpdateRefundApprovalStatus: updApproval,
		RefundApprovalStatus:       nextApprovalStatus,
		UpdateRefundLegs:           true,
		RefundLegsJSON:             encoded,
	})
	if err != nil {
		return nil, err
	}
	if note := strings.TrimSpace(params.TimelineNote); note != "" {
		if _, rErr := q.InsertReturnEvent(ctx, db.InsertReturnEventParams{
			ID:              uuid.NewString(),
			ReturnRequestID: rr.ID,
			FromStatus:      rr.Status,
			ToStatus:        updated.Status,
			ActorID:         "order-service",
			ActorRole:       "system",
			Note:            note,
		}); rErr != nil {
			return nil, rErr
		}
		if ord, oErr := q.GetOrderByID(ctx, rr.OrderID); oErr == nil {
			if _, tErr := q.InsertTimelineEvent(ctx, db.InsertTimelineEventParams{
				ID:         uuid.NewString(),
				OrderID:    ord.ID,
				FromStatus: ord.Status,
				ToStatus:   ord.Status,
				ActorID:    "order-service",
				ActorRole:  "system",
				Note:       note,
			}); tErr != nil {
				return nil, tErr
			}
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return &updated, nil
}

func (s *PostgresStore) ApplyReturnShipmentUpdate(ctx context.Context, params ReturnShipmentUpdateParams) (*ReturnShipmentUpdateOutcome, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("begin return shipment update tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	q := s.queries.WithTx(tx)
	if params.EventID != "" {
		inserted, err := q.TryMarkEventProcessed(ctx, db.TryMarkEventProcessedParams{
			EventID:   params.EventID,
			EventType: params.EventType,
		})
		if err != nil {
			return nil, err
		}
		if inserted == 0 {
			return &ReturnShipmentUpdateOutcome{AlreadyProcessed: true}, nil
		}
	}

	// D9-bis §9: Non-locking peek then canonical lock order (orders FOR UPDATE -> return_requests FOR UPDATE)
	// because ApplyReturnShipmentUpdate inserts an outbox event keyed by rr.OrderID.
	var peek db.ReturnRequest
	if strings.TrimSpace(params.ReturnRequestID) != "" {
		peek, err = q.GetReturnRequestByID(ctx, strings.TrimSpace(params.ReturnRequestID))
	} else {
		peek, err = q.GetReturnRequestByOrderID(ctx, strings.TrimSpace(params.OrderID))
	}
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			if err := tx.Commit(ctx); err != nil {
				return nil, err
			}
			return &ReturnShipmentUpdateOutcome{NotFound: true}, nil
		}
		return nil, err
	}
	ord, err := q.GetOrderByIDForUpdate(ctx, peek.OrderID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			if err := tx.Commit(ctx); err != nil {
				return nil, err
			}
			return &ReturnShipmentUpdateOutcome{NotFound: true}, nil
		}
		return nil, err
	}
	rr, err := q.GetReturnRequestByIDForUpdate(ctx, peek.ID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			if err := tx.Commit(ctx); err != nil {
				return nil, err
			}
			return &ReturnShipmentUpdateOutcome{NotFound: true}, nil
		}
		return nil, err
	}

	curStatus := statemachine.StringToReturnStatus(rr.Status)
	if statemachine.IsTerminalReturnStatus(curStatus) {
		if err := tx.Commit(ctx); err != nil {
			return nil, err
		}
		return &ReturnShipmentUpdateOutcome{}, nil
	}

	// P1-1 + P1-2(a): Check previous_return_trackings ONLY when return_tracking_code is empty (pending save).
	// If return_tracking_code is set, matching current tracking ALWAYS takes precedence.
	curTracking := strings.TrimSpace(rr.ReturnTrackingCode)
	evTracking := strings.TrimSpace(params.TrackingCode)
	if evTracking == "" {
		if err := tx.Commit(ctx); err != nil {
			return nil, err
		}
		return &ReturnShipmentUpdateOutcome{}, nil
	}
	if curTracking == "" {
		if isPreviousReturnTracking(rr.PreviousReturnTrackingsJSON, evTracking) {
			if err := tx.Commit(ctx); err != nil {
				return nil, err
			}
			return &ReturnShipmentUpdateOutcome{}, nil
		}
		if curStatus == orderv1.ReturnStatus_RETURN_STATUS_AWAITING_SHIPMENT {
			return nil, ErrReturnTrackingPending
		}
		if err := tx.Commit(ctx); err != nil {
			return nil, err
		}
		return &ReturnShipmentUpdateOutcome{}, nil
	}
	if !strings.EqualFold(evTracking, curTracking) {
		if err := tx.Commit(ctx); err != nil {
			return nil, err
		}
		return &ReturnShipmentUpdateOutcome{}, nil
	}

	shipStatus := strings.ToLower(strings.TrimSpace(params.ShipmentStatus))
	now := params.Now
	if now.IsZero() {
		now = time.Now().UTC()
	}
	note := strings.TrimSpace(params.Description)
	if note == "" {
		note = fmt.Sprintf("Cập nhật vận đơn trả hàng: %s", shipStatus)
	}

	var targetStatus orderv1.ReturnStatus
	var nextDeadline *time.Time
	nextGoodsRecv := rr.GoodsReceived
	nextDispute := rr.DisputeReason
	nextShipmentTerminal := rr.ReturnShipmentTerminal
	nextFeeVND := rr.ReturnFeeVND

	switch shipStatus {
	case "delivering", "returning":
		if curStatus == orderv1.ReturnStatus_RETURN_STATUS_AWAITING_SHIPMENT {
			targetStatus = orderv1.ReturnStatus_RETURN_STATUS_IN_TRANSIT
			transitDur := params.TransitDuration
			if transitDur <= 0 {
				transitDur = 14 * 24 * time.Hour
			}
			dl := now.Add(transitDur)
			nextDeadline = &dl
		}
	case "delivered":
		if curStatus == orderv1.ReturnStatus_RETURN_STATUS_AWAITING_SHIPMENT ||
			curStatus == orderv1.ReturnStatus_RETURN_STATUS_IN_TRANSIT {
			targetStatus = orderv1.ReturnStatus_RETURN_STATUS_RECEIVED
			nextGoodsRecv = true
			inspectDur := params.InspectDuration
			if inspectDur <= 0 {
				inspectDur = 3 * 24 * time.Hour
			}
			dl := now.Add(inspectDur)
			nextDeadline = &dl
		}
	case "returned", "cancelled":
		if curStatus == orderv1.ReturnStatus_RETURN_STATUS_AWAITING_SHIPMENT ||
			curStatus == orderv1.ReturnStatus_RETURN_STATUS_IN_TRANSIT {
			targetStatus = orderv1.ReturnStatus_RETURN_STATUS_ESCALATED
			nextDeadline = nil
			nextShipmentTerminal = true
			nextDispute = note
			if shipStatus == "cancelled" && curStatus == orderv1.ReturnStatus_RETURN_STATUS_AWAITING_SHIPMENT {
				nextFeeVND = 0
			}
		}
	case "failed":
		if (curStatus == orderv1.ReturnStatus_RETURN_STATUS_AWAITING_SHIPMENT ||
			curStatus == orderv1.ReturnStatus_RETURN_STATUS_IN_TRANSIT) &&
			IsTerminalReturnFailureRawStatus(params.RawStatus) {
			targetStatus = orderv1.ReturnStatus_RETURN_STATUS_ESCALATED
			nextDeadline = nil
			nextShipmentTerminal = true
			nextDispute = note
		}
	}

	if targetStatus == orderv1.ReturnStatus_RETURN_STATUS_UNSPECIFIED {
		if err := tx.Commit(ctx); err != nil {
			return nil, err
		}
		return &ReturnShipmentUpdateOutcome{}, nil
	}

	prevStatusStr := rr.Status
	prevTrackingsJSON := rr.PreviousReturnTrackingsJSON
	if len(prevTrackingsJSON) == 0 {
		prevTrackingsJSON = []byte("[]")
	}
	nextExtCount := rr.DeadlineExtensionCount
	if targetStatus == orderv1.ReturnStatus_RETURN_STATUS_IN_TRANSIT ||
		targetStatus == orderv1.ReturnStatus_RETURN_STATUS_RECEIVED ||
		targetStatus == orderv1.ReturnStatus_RETURN_STATUS_ESCALATED {
		nextExtCount = 0
	}
	updatedRR, err := q.UpdateReturnRequestState(ctx, db.UpdateReturnRequestStateParams{
		ID:                          rr.ID,
		Status:                      statemachine.ReturnStatusToString(targetStatus),
		EvidenceURLsJSON:            rr.EvidenceURLsJSON,
		SellerResponse:              rr.SellerResponse,
		SellerEvidenceURLsJSON:      rr.SellerEvidenceURLsJSON,
		DisputeReason:               nextDispute,
		AdminNote:                   rr.AdminNote,
		RefundAmountVND:             rr.RefundAmountVND,
		ReturnTrackingCode:          rr.ReturnTrackingCode,
		ReturnLabelURL:              rr.ReturnLabelURL,
		ReturnFeeVND:                nextFeeVND,
		ReturnFeeBearer:             rr.ReturnFeeBearer,
		GoodsReceived:               nextGoodsRecv,
		ShouldRestock:               rr.ShouldRestock,
		DeadlineAt:                  nextDeadline,
		ReturnShipmentTerminal:      nextShipmentTerminal,
		PreviousReturnTrackingsJSON: prevTrackingsJSON,
		DeadlineExtensionCount:      nextExtCount,
		EscalatedFromTransitTimeout: rr.EscalatedFromTransitTimeout,
		EscalatedFromCancelFailure:  rr.EscalatedFromCancelFailure,
		RequireApprovalIfLarge:      rr.RequireApprovalIfLarge,
		RefundRequestedBy:           rr.RefundRequestedBy,
		RefundID:                    rr.RefundID,
		RefundApprovalStatus:        rr.RefundApprovalStatus,
		RefundAttempt:               rr.RefundAttempt,
		ExchangeSKUID:               rr.ExchangeSKUID,
		ReplacementOrderID:          rr.ReplacementOrderID,
		EvidenceKeysJSON:            fallbackJSONBytes(rr.EvidenceKeysJSON),
		SellerEvidenceKeysJSON:      fallbackJSONBytes(rr.SellerEvidenceKeysJSON),
		BuyerFeeWithheldVND:         rr.BuyerFeeWithheldVND,
		ClearRefundLegs:             false,
	})
	if err != nil {
		return nil, err
	}

	if _, err := q.InsertReturnEvent(ctx, db.InsertReturnEventParams{
		ID:              uuid.NewString(),
		ReturnRequestID: rr.ID,
		FromStatus:      prevStatusStr,
		ToStatus:        updatedRR.Status,
		ActorID:         "shipping-service",
		ActorRole:       "system",
		Note:            note,
	}); err != nil {
		return nil, err
	}

	ob, err := buildReturnUpdatedOutbox(updatedRR, ord.CheckoutGroupID, ord.StorefrontShopID, prevStatusStr, note, "system", params.TraceID, params.Traceparent)
	if err != nil {
		return nil, err
	}
	if err := q.InsertOutboxEvent(ctx, ob); err != nil {
		return nil, err
	}

	evs, err := q.ListReturnEventsByRequestID(ctx, rr.ID)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return &ReturnShipmentUpdateOutcome{
		Transitioned: true,
		Return:       &ReturnAggregate{Request: updatedRR, Events: evs},
	}, nil
}

func (s *PostgresStore) FindConfirmedOrdersForAutoCancel(ctx context.Context, cutoff time.Time, limit int32) ([]string, error) {
	return s.queries.FindConfirmedOrdersPastTimeout(ctx, db.FindConfirmedOrdersPastTimeoutParams{
		Cutoff:     cutoff.UTC(),
		BatchLimit: limit,
	})
}

func (s *PostgresStore) FindDeliveredOrdersForAutoComplete(ctx context.Context, cutoff time.Time, limit int32) ([]string, error) {
	return s.queries.FindDeliveredOrdersForAutoComplete(ctx, db.FindDeliveredOrdersForAutoCompleteParams{
		Cutoff:     cutoff.UTC(),
		BatchLimit: limit,
	})
}

func (s *PostgresStore) FindExpiredReturnRequests(ctx context.Context, now time.Time, limit int32) ([]string, error) {
	return s.queries.FindExpiredReturnRequests(ctx, db.FindExpiredReturnRequestsParams{
		Now:        now.UTC(),
		BatchLimit: limit,
	})
}

func (s *PostgresStore) FindAwaitingShipmentReturnsWithoutTracking(ctx context.Context, limit int32) ([]string, error) {
	return s.queries.FindAwaitingShipmentReturnsWithoutTracking(ctx, limit)
}

func (s *PostgresStore) FindRefundingReturnRequests(ctx context.Context, limit int32) ([]string, error) {
	return s.queries.FindRefundingReturnRequests(ctx, limit)
}

func (s *PostgresStore) MarkReturnFeeRecorded(ctx context.Context, returnRequestID string) error {
	return s.queries.MarkReturnFeeRecorded(ctx, strings.TrimSpace(returnRequestID))
}

func (s *PostgresStore) FindReturnsPendingFeeRecord(ctx context.Context, limit int32) ([]string, error) {
	return s.queries.FindReturnsPendingFeeRecord(ctx, limit)
}

func fallbackJSONBytes(b []byte) []byte {
	if len(b) == 0 {
		return []byte("[]")
	}
	return b
}

func buildReplacementOrderOutbox(ord db.Order, traceID, traceparent string) ([]db.InsertOutboxEventParams, error) {
	createdBytes, err := json.Marshal(events.OrderCreatedPayload{
		CheckoutGroupID:  ord.CheckoutGroupID,
		OrderID:          ord.ID,
		OrderCode:        ord.OrderCode,
		BuyerID:          ord.BuyerID,
		ShopID:           ord.ShopID,
		StorefrontShopID: ord.StorefrontShopID,
		PaymentMethod:    ord.PaymentMethod,
		TotalPayableVND:  ord.TotalPayableVND,
	})
	if err != nil {
		return nil, err
	}
	confirmedBytes, err := json.Marshal(events.OrderConfirmedPayload{
		OrderID:          ord.ID,
		OrderCode:        ord.OrderCode,
		BuyerID:          ord.BuyerID,
		ShopID:           ord.ShopID,
		StorefrontShopID: ord.StorefrontShopID,
		PaymentMethod:    ord.PaymentMethod,
		TotalPayableVND:  ord.TotalPayableVND,
	})
	if err != nil {
		return nil, err
	}
	return []db.InsertOutboxEventParams{
		{
			ID:          uuid.NewString(),
			EventType:   events.SubjectOrderCreated,
			TraceID:     traceID,
			Traceparent: traceparent,
			PayloadJSON: createdBytes,
		},
		{
			ID:          uuid.NewString(),
			EventType:   events.SubjectOrderConfirmed,
			TraceID:     traceID,
			Traceparent: traceparent,
			PayloadJSON: confirmedBytes,
		},
	}, nil
}

// TransitionReturnExchange atomically transitions a return request to EXCHANGED, completes the original
// order (no refund), creates the 0-VND replacement order in the same sales channel, and inserts all
// timeline/return/outbox events in one transaction (UC-B09/A05).
func (s *PostgresStore) TransitionReturnExchange(ctx context.Context, params ReturnExchangeParams) (*ReturnExchangeResult, error) {
	now := params.Now
	if now.IsZero() {
		now = time.Now().UTC()
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("begin return exchange tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	q := s.queries.WithTx(tx)
	peek, err := q.GetReturnRequestByID(ctx, params.ReturnRequestID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}

	// Canonical lock order: orders -> return_requests.
	ord, err := q.GetOrderByIDForUpdate(ctx, peek.OrderID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	rr, err := q.GetReturnRequestByIDForUpdate(ctx, params.ReturnRequestID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}

	curStatus := statemachine.StringToReturnStatus(rr.Status)
	if curStatus == orderv1.ReturnStatus_RETURN_STATUS_EXCHANGED && strings.TrimSpace(rr.ReplacementOrderID) != "" {
		evs, err := q.ListReturnEventsByRequestID(ctx, rr.ID)
		if err != nil {
			return nil, err
		}
		origAgg, err := loadOrderAggregate(ctx, q, ord.ID)
		if err != nil {
			return nil, err
		}
		replAgg, err := loadOrderAggregate(ctx, q, rr.ReplacementOrderID)
		if err != nil {
			return nil, err
		}
		if err := tx.Commit(ctx); err != nil {
			return nil, err
		}
		return &ReturnExchangeResult{
			Return:           &ReturnAggregate{Request: rr, Events: evs},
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
		completedOutbox, err = params.BuildCompletedOutboxFn(ord)
		if err != nil {
			return nil, err
		}
	}
	if _, err := completeOrderInTx(ctx, q, ord, params.ActorID, params.ActorRole, params.Note, completedOutbox); err != nil {
		return nil, err
	}

	salesChannel := strings.TrimSpace(ord.SalesChannel)
	if salesChannel == "" {
		salesChannel = "MARKETPLACE"
	}
	if _, err := q.CreateCheckoutGroup(ctx, db.CreateCheckoutGroupParams{
		ID:               params.ReplacementGroupID,
		BuyerID:          ord.BuyerID,
		IdempotencyKey:   "exchange:" + rr.ID,
		RequestHash:      "",
		Status:           "COMPLETED",
		PaymentMethod:    statemachine.PaymentMethodToString(orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_COD),
		TotalPayableVND:  0,
		SalesChannel:     salesChannel,
		StorefrontShopID: ord.StorefrontShopID,
	}); err != nil {
		return nil, fmt.Errorf("create replacement checkout group: %w", err)
	}
	if err := q.UpdateCheckoutGroupPaymentStatus(ctx, db.UpdateCheckoutGroupPaymentStatusParams{
		ID:            params.ReplacementGroupID,
		PaymentStatus: "SUCCEEDED",
		PaymentID:     "",
	}); err != nil {
		return nil, fmt.Errorf("mark replacement checkout group succeeded: %w", err)
	}
	if err := q.SetCheckoutGroupPendingStockConfirm(ctx, db.SetCheckoutGroupPendingStockConfirmParams{
		ID:                  params.ReplacementGroupID,
		PendingStockConfirm: true,
	}); err != nil {
		return nil, fmt.Errorf("mark replacement checkout group pending_stock_confirm: %w", err)
	}

	confirmedAt := now
	replOrder, err := q.InsertOrder(ctx, db.InsertOrderParams{
		ID:                    params.ReplacementOrderID,
		OrderCode:             params.ReplacementOrderCode,
		CheckoutGroupID:       params.ReplacementGroupID,
		BuyerID:               ord.BuyerID,
		ShopID:                ord.ShopID,
		Status:                statemachine.StatusToString(orderv1.OrderStatus_ORDER_STATUS_CONFIRMED),
		PaymentMethod:         statemachine.PaymentMethodToString(orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_COD),
		PaymentID:             "",
		PaymentStatus:         "SUCCEEDED",
		CarrierCode:           ord.CarrierCode,
		ServiceCode:           ord.ServiceCode,
		ShippingAddressJSON:   ord.ShippingAddressJSON,
		ConfirmedAt:           &confirmedAt,
		SalesChannel:          salesChannel,
		StorefrontShopID:      ord.StorefrontShopID,
		PickupProvinceCode:    ord.PickupProvinceCode,
		PickupWardCode:        ord.PickupWardCode,
		ReplacementForOrderID: ord.ID,
	})
	if err != nil {
		return nil, fmt.Errorf("insert replacement order: %w", err)
	}

	itemParams := params.ReplacementItem
	if itemParams.ID == "" {
		itemParams.ID = uuid.NewString()
	}
	itemParams.OrderID = replOrder.ID
	itemParams.UnitPriceVND = 0
	itemParams.EffectiveUnitPriceVND = 0
	itemParams.LineTotalVND = 0
	if _, err := q.InsertOrderItem(ctx, itemParams); err != nil {
		return nil, fmt.Errorf("insert replacement order item: %w", err)
	}

	if _, err := q.InsertTimelineEvent(ctx, db.InsertTimelineEventParams{
		ID:         uuid.NewString(),
		OrderID:    replOrder.ID,
		FromStatus: "UNSPECIFIED",
		ToStatus:   replOrder.Status,
		ActorID:    params.ActorID,
		ActorRole:  params.ActorRole,
		Note:       fmt.Sprintf("Đơn hàng thay thế 0 đồng cho yêu cầu đổi hàng của đơn %s", ord.OrderCode),
	}); err != nil {
		return nil, fmt.Errorf("insert replacement timeline: %w", err)
	}

	replOutboxes, err := buildReplacementOrderOutbox(replOrder, params.TraceID, params.Traceparent)
	if err != nil {
		return nil, err
	}
	for _, ob := range replOutboxes {
		if err := q.InsertOutboxEvent(ctx, ob); err != nil {
			return nil, fmt.Errorf("insert replacement outbox: %w", err)
		}
	}

	nextSellerResp := rr.SellerResponse
	if params.SellerResponse != nil {
		nextSellerResp = *params.SellerResponse
	}
	nextSellerEv := fallbackJSONBytes(rr.SellerEvidenceURLsJSON)
	if params.SellerEvidenceURLsJSON != nil {
		nextSellerEv = params.SellerEvidenceURLsJSON
	}
	nextSellerEvKeys := fallbackJSONBytes(rr.SellerEvidenceKeysJSON)
	if params.SellerEvidenceKeysJSON != nil {
		nextSellerEvKeys = params.SellerEvidenceKeysJSON
	}
	nextAdminNote := rr.AdminNote
	if params.AdminNote != nil {
		nextAdminNote = *params.AdminNote
	}
	nextBearer := rr.ReturnFeeBearer
	if params.ReturnFeeBearer != nil {
		nextBearer = *params.ReturnFeeBearer
	}

	prevStatusStr := rr.Status
	updatedRR, err := q.UpdateReturnRequestState(ctx, db.UpdateReturnRequestStateParams{
		ID:                          rr.ID,
		Status:                      statemachine.ReturnStatusToString(orderv1.ReturnStatus_RETURN_STATUS_EXCHANGED),
		EvidenceURLsJSON:            fallbackJSONBytes(rr.EvidenceURLsJSON),
		SellerResponse:              nextSellerResp,
		SellerEvidenceURLsJSON:      nextSellerEv,
		DisputeReason:               rr.DisputeReason,
		AdminNote:                   nextAdminNote,
		RefundAmountVND:             0,
		ReturnTrackingCode:          rr.ReturnTrackingCode,
		ReturnLabelURL:              rr.ReturnLabelURL,
		ReturnFeeVND:                rr.ReturnFeeVND,
		ReturnFeeBearer:             nextBearer,
		GoodsReceived:               rr.GoodsReceived,
		ShouldRestock:               false,
		DeadlineAt:                  nil,
		ReturnShipmentTerminal:      rr.ReturnShipmentTerminal,
		PreviousReturnTrackingsJSON: fallbackJSONBytes(rr.PreviousReturnTrackingsJSON),
		DeadlineExtensionCount:      rr.DeadlineExtensionCount,
		EscalatedFromTransitTimeout: rr.EscalatedFromTransitTimeout,
		EscalatedFromCancelFailure:  rr.EscalatedFromCancelFailure,
		RequireApprovalIfLarge:      rr.RequireApprovalIfLarge,
		RefundRequestedBy:           rr.RefundRequestedBy,
		RefundID:                    rr.RefundID,
		RefundApprovalStatus:        rr.RefundApprovalStatus,
		RefundAttempt:               rr.RefundAttempt,
		ExchangeSKUID:               strings.TrimSpace(params.ExchangeSKUID),
		ReplacementOrderID:          replOrder.ID,
		EvidenceKeysJSON:            fallbackJSONBytes(rr.EvidenceKeysJSON),
		SellerEvidenceKeysJSON:      nextSellerEvKeys,
	})
	if err != nil {
		return nil, fmt.Errorf("update return request EXCHANGED: %w", err)
	}

	if _, err := q.InsertReturnEvent(ctx, db.InsertReturnEventParams{
		ID:              uuid.NewString(),
		ReturnRequestID: rr.ID,
		FromStatus:      prevStatusStr,
		ToStatus:        updatedRR.Status,
		ActorID:         params.ActorID,
		ActorRole:       params.ActorRole,
		Note:            params.Note,
	}); err != nil {
		return nil, err
	}

	ob, err := buildReturnUpdatedOutbox(updatedRR, ord.CheckoutGroupID, ord.StorefrontShopID, prevStatusStr, params.Note, params.ActorRole, params.TraceID, params.Traceparent)
	if err != nil {
		return nil, err
	}
	if err := q.InsertOutboxEvent(ctx, ob); err != nil {
		return nil, err
	}

	evs, err := q.ListReturnEventsByRequestID(ctx, rr.ID)
	if err != nil {
		return nil, err
	}
	origAgg, err := loadOrderAggregate(ctx, q, ord.ID)
	if err != nil {
		return nil, err
	}
	replAgg, err := loadOrderAggregate(ctx, q, replOrder.ID)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit return exchange tx: %w", err)
	}
	return &ReturnExchangeResult{
		Return:           &ReturnAggregate{Request: updatedRR, Events: evs},
		OriginalOrder:    origAgg,
		ReplacementOrder: replAgg,
	}, nil
}
