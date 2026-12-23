package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"strings"
	"time"

	"github.com/google/uuid"
	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	paymentv1 "github.com/nexusmart/core/gen/go/nexusmart/payment/v1"
	shippingv1 "github.com/nexusmart/core/gen/go/nexusmart/shipping/v1"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/services/order/internal/clients"
	"github.com/nexusmart/core/services/order/internal/db"
	"github.com/nexusmart/core/services/order/internal/events"
	"github.com/nexusmart/core/services/order/internal/statemachine"
	"github.com/nexusmart/core/services/order/internal/store"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"
)

const (
	addressChangeLeaseDuration     = 30 * time.Second
	addressChangeLeaseSafetyMargin = 5 * time.Second
	addressChangeBaseBackoff       = 5 * time.Second
	addressChangeMaxBackoff        = 5 * time.Minute
	// An open intent blocks manual shipping, so after this many transient failures (about 35 minutes of backoff)
	// the shipment is handed back to the seller instead of being retried forever.
	addressChangeMaxShipmentAttempts = 12

	// addressChangeStepRestoreOld is the crash-test hook fired after RESTORING_SHIPMENT is persisted.
	addressChangeStepRestoreOld = 6

	addressSurchargeDefaultExpiry = 15 * time.Minute
	addressSurchargeRefPrefix     = "address-surcharge:"
)

func (s *OrderService) addrChangeLease() time.Duration {
	if s.addressChangeLease > 0 {
		return s.addressChangeLease
	}
	return addressChangeLeaseDuration
}

func (s *OrderService) addrChangeLeaseSafety() time.Duration {
	if s.addressChangeLeaseSafety > 0 {
		return s.addressChangeLeaseSafety
	}
	return addressChangeLeaseSafetyMargin
}

// prepareAddressChangeRPCContext fences a side-effecting downstream RPC in UpdateOrderAddress:
//  1. Captures real monotonic start before renewing the intent's lease in DB guarded by claim_token and non-terminal state;
//     0 rows -> ErrAddressChangeLostLease.
//  2. Derives a detached internal-admin context via WithDeadline(base, start.Add(min(GRPCCallTimeout, lease - safetyMargin)));
//     if the deadline has already elapsed during/after Renew (e.g. VM/DB stall), returns ErrAddressChangeLostLease without calling RPC (O1).
func (s *OrderService) prepareAddressChangeRPCContext(
	parent context.Context,
	ch *db.OrderAddressChange,
) (context.Context, context.CancelFunc, error) {
	lease := s.addrChangeLease()
	safety := s.addrChangeLeaseSafety()
	start := time.Now()
	now := s.nowFn()

	renewCtx, renewCancel := detachedCompensationContext(parent, s.cfg.GRPCCallTimeout)
	renewed, err := s.store.RenewOrderAddressChangeLease(renewCtx, ch.ID, ch.ClaimToken, now, lease)
	renewCancel()
	if err != nil {
		return nil, nil, err
	}
	*ch = *renewed

	if renewed.ClaimedUntil == nil {
		return nil, nil, store.ErrAddressChangeLostLease
	}
	budget := renewed.ClaimedUntil.Sub(now) - safety
	if budget <= 0 {
		return nil, nil, store.ErrAddressChangeLostLease
	}
	timeout := budget
	if s.cfg.GRPCCallTimeout > 0 && s.cfg.GRPCCallTimeout < timeout {
		timeout = s.cfg.GRPCCallTimeout
	}

	deadline := start.Add(timeout)
	if !deadline.After(time.Now()) {
		return nil, nil, store.ErrAddressChangeLostLease
	}

	base := clients.WithInternalAdminContext(context.WithoutCancel(parent))
	rpcCtx, cancel := context.WithDeadline(base, deadline)
	return rpcCtx, cancel, nil
}

func isUncollectedCODOrder(ord db.Order) bool {
	return statemachine.IsCODMethod(ord.PaymentMethod) &&
		!strings.EqualFold(strings.TrimSpace(ord.PaymentStatus), "SUCCEEDED")
}

// UpdateOrderAddress lets the owning buyer preview or apply a shipping address change before carrier pickup (UC-B26, G1-G3).
func (s *OrderService) UpdateOrderAddress(ctx context.Context, req *orderv1.UpdateOrderAddressRequest) (*orderv1.UpdateOrderAddressResponse, error) {
	caller, err := requireAuthenticatedCaller(ctx)
	if err != nil {
		return nil, err
	}
	if caller.Service != "" {
		return nil, status.Error(codes.PermissionDenied, "service tokens cannot call UpdateOrderAddress")
	}

	orderID := strings.TrimSpace(req.GetOrderId())
	if orderID == "" {
		return nil, status.Error(codes.InvalidArgument, "order_id is required")
	}

	agg, err := s.store.GetOrderWithDetails(ctx, orderID)
	if err != nil {
		return nil, mapStoreError(err)
	}
	if caller.UserID == "" || caller.UserID != agg.Order.BuyerID {
		return nil, status.Error(codes.PermissionDenied, "only the buyer who owns this order can update its shipping address")
	}

	resolvedAddr, err := s.resolveUpdatedBuyerAddress(ctx, caller.UserID, req.GetAddressId())
	if err != nil {
		return nil, err
	}
	newAddrJSON, err := json.Marshal(resolvedAddr)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "marshal resolved address: %v", err)
	}
	requestHash := computeAddressChangeRequestHash(resolvedAddr)

	idemKey := strings.TrimSpace(req.GetIdempotencyKey())
	if !req.GetPreviewOnly() && idemKey != "" {
		existing, gErr := s.store.GetOrderAddressChangeByOrderAndIdemKey(ctx, orderID, idemKey)
		if gErr == nil {
			return s.handleExistingAddressChange(ctx, existing, requestHash, caller)
		}
		if !errors.Is(gErr, store.ErrNotFound) {
			return nil, mapStoreError(gErr)
		}
	}

	curStatus := statemachine.StringToStatus(agg.Order.Status)
	isPending := curStatus == orderv1.OrderStatus_ORDER_STATUS_PENDING
	if !isPending &&
		curStatus != orderv1.OrderStatus_ORDER_STATUS_CONFIRMED &&
		curStatus != orderv1.OrderStatus_ORDER_STATUS_PREPARING {
		return nil, status.Errorf(codes.FailedPrecondition,
			"ADDRESS_UPDATE_NOT_ALLOWED: cannot update address when order status is %s",
			statemachine.StatusToString(curStatus))
	}
	if isPending && agg.Order.PaymentExpiresAt != nil && !agg.Order.PaymentExpiresAt.After(s.nowFn()) {
		return nil, status.Error(codes.FailedPrecondition,
			"ADDRESS_UPDATE_NOT_ALLOWED: phiên thanh toán của đơn hàng đã hết hạn.")
	}
	if store.IsOrderShipmentQueued(agg.Order) || agg.Order.PendingShipmentCancel {
		return nil, status.Error(codes.FailedPrecondition, store.ErrAddressChangeInProgress.Error())
	}
	// O6(a): Reject both same-address fast-path and preview_only while another address change intent is open.
	hasOpenChange, err := s.store.HasOpenOrderAddressChange(ctx, agg.Order.ID)
	if err != nil {
		return nil, mapStoreError(err)
	}
	if hasOpenChange {
		return nil, status.Error(codes.FailedPrecondition, store.ErrAddressChangeInProgress.Error())
	}
	if err := s.requireCheckoutPaymentInitialized(ctx, agg.Order.CheckoutGroupID); err != nil {
		return nil, err
	}

	// Picking the address the order already has must not cancel and recreate its shipment.
	current := &orderv1.OrderAddressSnapshot{}
	if json.Unmarshal(agg.Order.ShippingAddressJSON, current) == nil && computeAddressChangeRequestHash(current) == requestHash {
		return &orderv1.UpdateOrderAddressResponse{
			Order:              s.aggregateToProtoForCaller(*agg, caller),
			OldShippingFeeVnd:  agg.Order.ShippingFeeVND,
			NewShippingFeeVnd:  agg.Order.ShippingFeeVND,
			OldTotalPayableVnd: agg.Order.TotalPayableVND,
			NewTotalPayableVnd: agg.Order.TotalPayableVND,
			PreviewOnly:        req.GetPreviewOnly(),
			ResolvedAddress:    resolvedAddr,
		}, nil
	}

	if s.clients.Shipping == nil {
		return nil, status.Error(codes.Unavailable, "shipping service unavailable")
	}
	var (
		fromProvince string
		fromWard     string
		fromAddr     *shippingv1.ShipmentAddress
	)
	if pProv, pWard := strings.TrimSpace(agg.Order.PickupProvinceCode), strings.TrimSpace(agg.Order.PickupWardCode); pProv != "" && pWard != "" {
		// Use the checkout pickup snapshot for fee recalculation so moving the shop's warehouse later
		// never inflates buyer fees or blocks prepaid address edits; shipment recreation still resolves
		// the shop's current pickup address because fromAddr remains nil (UC-SHIP06 / review3 #2).
		fromProvince, fromWard = pProv, pWard
	} else {
		var pErr error
		fromAddr, pErr = s.resolveShopPickupAddress(ctx, agg.Order.ShopID)
		if pErr != nil {
			return nil, pErr
		}
		fromProvince, fromWard = fromAddr.GetProvinceCode(), fromAddr.GetWardCode()
	}

	explicitWeight, fallbackQty, err := summarizeOrderFeeWeight(agg.Items)
	if err != nil {
		return nil, err
	}
	// O4: Already-settled COD orders (0-VND COD with payment_status=SUCCEEDED) keep prepaid-block behavior:
	// no COD collection at carrier, fee increases blocked before cancelling shipment, equal/decreases keep totals unchanged.
	// Unpaid PENDING online orders recalculate total payable and supersede the pending payment when fee changes (UC-B26).
	// Already-paid online orders (VIETQR/ZALOPAY, payment_status=SUCCEEDED) create a surcharge payment when fee increases (UC-B26).
	isCOD := !isPending && isUncollectedCODOrder(agg.Order)
	isPaidOnline := !isPending &&
		statemachine.IsOnlineMethod(agg.Order.PaymentMethod) &&
		strings.EqualFold(strings.TrimSpace(agg.Order.PaymentStatus), "SUCCEEDED")
	var codAmountForQuote int64
	if isCOD {
		codAmountForQuote = agg.Order.TotalPayableVND
	}

	feeResp, err := s.clients.Shipping.CalculateFee(ctx, &shippingv1.CalculateFeeRequest{
		ShopId:                agg.Order.ShopID,
		FromProvinceCode:      fromProvince,
		FromWardCode:          fromWard,
		ToProvinceCode:        resolvedAddr.GetProvinceCode(),
		ToWardCode:            resolvedAddr.GetWardCode(),
		WeightGrams:           explicitWeight,
		FallbackWeightItemQty: fallbackQty,
		CodAmountVnd:          codAmountForQuote,
	})
	if err != nil {
		return nil, err
	}
	quotes := feeResp.GetQuotes()
	if len(quotes) == 0 {
		return nil, status.Error(codes.FailedPrecondition, "SHIPPING_QUOTE_UNAVAILABLE: chưa có đơn vị vận chuyển hỗ trợ giao đến địa chỉ mới.")
	}
	quotePayMethod := ""
	if isCOD {
		quotePayMethod = agg.Order.PaymentMethod
	}
	quote := pickShippingQuote(quotes, &orderv1.ShopShippingChoice{
		CarrierCode: agg.Order.CarrierCode,
		ServiceCode: agg.Order.ServiceCode,
	}, quotePayMethod)
	if quote == nil {
		return nil, status.Error(codes.FailedPrecondition, "SHIPPING_QUOTE_UNAVAILABLE: chưa có đơn vị vận chuyển phù hợp cho địa chỉ mới.")
	}
	if isCOD && !quote.GetCodSupported() {
		return nil, status.Error(codes.FailedPrecondition, "COD_AREA_NOT_SUPPORTED: địa chỉ mới không hỗ trợ thanh toán khi nhận hàng (COD).")
	}

	oldShippingFee := agg.Order.ShippingFeeVND
	newShippingFee := quote.GetFeeVnd()
	feeDelta := newShippingFee - oldShippingFee
	oldTotalPayable := agg.Order.TotalPayableVND

	appliedShippingFee := oldShippingFee
	effectiveNewShippingFee := newShippingFee
	newTotalPayable := oldTotalPayable
	feeAdjusted := false
	needsCODAdjust := false
	needsSurchargePayment := false
	var surchargeAmountVND int64
	requiresFeeConfirmation := false
	blockedPrepaidIncrease := false
	var maxCODGroupTotalVND int64

	switch {
	case isPending:
		appliedShippingFee = maxInt64(newShippingFee, store.OrderFreeshipFloorVND(agg.Order))
		effectiveNewShippingFee = appliedShippingFee
		feeDelta = appliedShippingFee - oldShippingFee
		newTotalPayable = oldTotalPayable + feeDelta
		if newTotalPayable < 0 {
			return nil, status.Error(codes.FailedPrecondition,
				"ADDRESS_UPDATE_NOT_ALLOWED: phí vận chuyển mới thấp hơn mức giảm giá đã áp dụng cho đơn hàng.")
		}
		feeAdjusted = feeDelta != 0
		if feeDelta != 0 && statemachine.IsOnlineMethod(agg.Order.PaymentMethod) {
			if err := s.validatePendingOnlineBoundsForAddressChange(ctx, agg.Order, newTotalPayable); err != nil {
				return nil, err
			}
		}
		if feeDelta > 0 {
			requiresFeeConfirmation = true
			if !req.GetPreviewOnly() {
				if !req.GetAcceptFeeIncrease() {
					return nil, status.Error(codes.FailedPrecondition,
						"ADDRESS_FEE_CONFIRMATION_REQUIRED: phí vận chuyển mới cao hơn phí hiện tại. Vui lòng xác nhận mức phí mới.")
				}
				if req.GetExpectedNewShippingFeeVnd() != appliedShippingFee {
					return nil, status.Errorf(codes.FailedPrecondition,
						`ADDRESS_FEE_CHANGED: {"old_shipping_fee_vnd":%d,"new_shipping_fee_vnd":%d,"fee_delta_vnd":%d,"new_total_payable_vnd":%d}`,
						oldShippingFee, appliedShippingFee, feeDelta, newTotalPayable)
				}
			}
		}

	case isCOD:
		appliedShippingFee = maxInt64(newShippingFee, store.OrderFreeshipFloorVND(agg.Order))
		effectiveNewShippingFee = appliedShippingFee
		feeDelta = appliedShippingFee - oldShippingFee
		newTotalPayable = oldTotalPayable + feeDelta
		if newTotalPayable < 0 {
			return nil, status.Error(codes.FailedPrecondition,
				"ADDRESS_UPDATE_NOT_ALLOWED: phí vận chuyển mới thấp hơn mức giảm giá đã áp dụng cho đơn hàng.")
		}
		feeAdjusted = feeDelta != 0
		needsCODAdjust = feeAdjusted

		if feeDelta > 0 {
			maxCODGroupTotalVND, err = s.validateCODCeilingForAddressChange(ctx, agg.Order, newTotalPayable)
			if err != nil {
				return nil, err
			}
			requiresFeeConfirmation = true
			if !req.GetPreviewOnly() {
				if !req.GetAcceptFeeIncrease() {
					return nil, status.Error(codes.FailedPrecondition,
						"ADDRESS_FEE_CONFIRMATION_REQUIRED: phí vận chuyển mới cao hơn phí hiện tại. Vui lòng xác nhận mức phí mới.")
				}
				if req.GetExpectedNewShippingFeeVnd() != appliedShippingFee {
					return nil, status.Errorf(codes.FailedPrecondition,
						`ADDRESS_FEE_CHANGED: {"old_shipping_fee_vnd":%d,"new_shipping_fee_vnd":%d,"fee_delta_vnd":%d,"new_total_payable_vnd":%d}`,
						oldShippingFee, appliedShippingFee, feeDelta, newTotalPayable)
				}
			}
		}

	case isPaidOnline:
		// UC-B26: Already-paid online orders (VIETQR/ZALOPAY) with higher shipping fee create a surcharge payment
		// and preserve the old address until payment.succeeded; equal/lower fees keep total unchanged.
		if feeDelta > 0 {
			appliedShippingFee = maxInt64(newShippingFee, store.OrderFreeshipFloorVND(agg.Order))
			effectiveNewShippingFee = appliedShippingFee
			feeDelta = appliedShippingFee - oldShippingFee
			newTotalPayable = oldTotalPayable + feeDelta
			feeAdjusted = true
			needsSurchargePayment = true
			surchargeAmountVND = feeDelta
			requiresFeeConfirmation = true
			if !req.GetPreviewOnly() {
				if !req.GetAcceptFeeIncrease() {
					return nil, status.Error(codes.FailedPrecondition,
						"ADDRESS_FEE_CONFIRMATION_REQUIRED: phí vận chuyển mới cao hơn phí hiện tại. Vui lòng xác nhận mức phí mới.")
				}
				if req.GetExpectedNewShippingFeeVnd() != appliedShippingFee {
					return nil, status.Errorf(codes.FailedPrecondition,
						`ADDRESS_FEE_CHANGED: {"old_shipping_fee_vnd":%d,"new_shipping_fee_vnd":%d,"fee_delta_vnd":%d,"new_total_payable_vnd":%d}`,
						oldShippingFee, appliedShippingFee, feeDelta, newTotalPayable)
				}
			}
		}

	default:
		// Already-settled non-online (0-VND COD with payment_status=SUCCEEDED): block fee increases (O4).
		if feeDelta > 0 {
			blockedPrepaidIncrease = true
			if !req.GetPreviewOnly() {
				return nil, status.Error(codes.FailedPrecondition,
					"ADDRESS_FEE_INCREASE_PREPAID: đơn hàng đã thanh toán trước không hỗ trợ đổi địa chỉ có phí vận chuyển cao hơn.")
			}
		}
	}

	if req.GetPreviewOnly() {
		return &orderv1.UpdateOrderAddressResponse{
			Order:                   s.aggregateToProtoForCaller(*agg, caller),
			OldShippingFeeVnd:       oldShippingFee,
			NewShippingFeeVnd:       effectiveNewShippingFee,
			FeeDeltaVnd:             feeDelta,
			OldTotalPayableVnd:      oldTotalPayable,
			NewTotalPayableVnd:      newTotalPayable,
			PreviewOnly:             true,
			FeeAdjusted:             feeAdjusted,
			RequiresFeeConfirmation: requiresFeeConfirmation,
			BlockedPrepaidIncrease:  blockedPrepaidIncrease,
			SurchargeAmountVnd:      surchargeAmountVND,
			ResolvedAddress:         resolvedAddr,
		}, nil
	}

	needsPendingPaymentSupersede := isPending && feeAdjusted && statemachine.IsOnlineMethod(agg.Order.PaymentMethod)
	if (needsCODAdjust || needsSurchargePayment || needsPendingPaymentSupersede) && s.clients.Payment == nil {
		return nil, status.Error(codes.Unavailable, "payment service unavailable")
	}

	// Step 1: Persist durable intent under orders FOR UPDATE (enforces <= 1 open intent per order and O3 COD ceiling).
	carrierCode := strings.TrimSpace(quote.GetCarrierCode())
	if carrierCode == "" {
		carrierCode = agg.Order.CarrierCode
	}
	serviceCode := strings.TrimSpace(quote.GetServiceCode())
	if serviceCode == "" {
		serviceCode = agg.Order.ServiceCode
	}

	initialState := store.AddressChangeStateOpen
	if needsSurchargePayment {
		initialState = store.AddressChangeStateAwaitingSurcharge
	}
	surchargeMethod := ""
	if needsSurchargePayment || needsPendingPaymentSupersede {
		surchargeMethod = agg.Order.PaymentMethod
	}

	traceID, traceparent := traceMetaFromContext(ctx)
	claimToken := "req:" + uuid.NewString()
	openRes, err := s.store.OpenOrderAddressChange(ctx, store.OpenAddressChangeParams{
		ID:                        uuid.NewString(),
		OrderID:                   agg.Order.ID,
		BuyerID:                   caller.UserID,
		IdempotencyKey:            idemKey,
		RequestHash:               requestHash,
		NewAddressJSON:            newAddrJSON,
		CarrierCode:               carrierCode,
		ServiceCode:               serviceCode,
		ExpectedOldAddressJSON:    agg.Order.ShippingAddressJSON,
		ExpectedOldShippingFeeVND: oldShippingFee,
		ExpectedOldTotalPayable:   oldTotalPayable,
		NewShippingFeeVND:         effectiveNewShippingFee,
		AppliedShippingFeeVND:     appliedShippingFee,
		NewTotalPayableVND:        newTotalPayable,
		FeeAdjusted:               feeAdjusted,
		NeedsCODAdjust:            needsCODAdjust,
		AllowPending:              isPending,
		InitialState:              initialState,
		NeedsSurchargePayment:     needsSurchargePayment,
		SurchargeAmountVND:        surchargeAmountVND,
		SurchargePaymentMethod:    surchargeMethod,
		MaxCODGroupTotalVND:       maxCODGroupTotalVND,
		ClaimToken:                claimToken,
		LeaseDuration:             s.addrChangeLease(),
		TraceID:                   traceID,
		Traceparent:               traceparent,
		Now:                       s.nowFn(),
	})
	if err != nil {
		return nil, mapStoreError(err)
	}
	if openRes.Replayed {
		return s.handleExistingAddressChange(ctx, &openRes.Change, requestHash, caller)
	}

	if err := s.invokeAfterAddressChangeStep(1, openRes.Change.ID); err != nil {
		return nil, err
	}

	if needsSurchargePayment {
		return s.initiatePrepaidAddressSurcharge(ctx, openRes.Change, agg.Order, caller)
	}
	if needsPendingPaymentSupersede {
		return s.applyPendingAddressWithSupersede(ctx, openRes.Change, agg.Order, caller)
	}

	return s.completeAddressChange(ctx, openRes.Change, fromAddr, caller)
}

// completeAddressChange drives the intent and answers the buyer. Once Step 4 committed, the address and money have
// changed: a failure to recreate the shipment is reported as queued and finished by the watchdog, never as an error.
// If the buyer's request lost its lease to a watchdog (O5), re-reads the intent and returns its terminal outcome when finished,
// or 409 ADDRESS_UPDATE_SHIPMENT_IN_PROGRESS while the watchdog is still processing it.
func (s *OrderService) completeAddressChange(
	ctx context.Context,
	ch db.OrderAddressChange,
	fromAddr *shippingv1.ShipmentAddress,
	caller callerIdentity,
) (*orderv1.UpdateOrderAddressResponse, error) {
	finalChange, finalAgg, err := s.driveAddressChange(ctx, ch, fromAddr)
	if err != nil {
		if errors.Is(err, store.ErrAddressChangeLostLease) {
			if latest, gErr := s.store.GetOrderAddressChangeByID(ctx, ch.ID); gErr == nil {
				switch latest.State {
				case store.AddressChangeStateCompleted:
					if agg, aErr := s.store.GetOrderWithDetails(ctx, latest.OrderID); aErr == nil {
						return s.buildUpdateOrderAddressResponse(*latest, agg, caller), nil
					}
				case store.AddressChangeStateAborted:
					return nil, abortedAddressChangeError(*latest)
				case store.AddressChangeStateApplied:
					if agg, aErr := s.store.GetOrderWithDetails(ctx, latest.OrderID); aErr == nil {
						respChange := *latest
						respChange.ShipmentQueued = true
						return s.buildUpdateOrderAddressResponse(respChange, agg, caller), nil
					}
				}
			}
			return nil, mapStoreError(err)
		}
		if finalChange.State != store.AddressChangeStateApplied || finalAgg == nil {
			return nil, mapStoreError(err)
		}
		s.logger.WarnContext(ctx, "address change applied; shipment recreation deferred to watchdog",
			"change_id", finalChange.ID, "order_id", finalChange.OrderID, "error", err)
		finalChange.ShipmentQueued = true
	}
	return s.buildUpdateOrderAddressResponse(finalChange, finalAgg, caller), nil
}

func (s *OrderService) handleExistingAddressChange(
	ctx context.Context,
	existing *db.OrderAddressChange,
	requestHash string,
	caller callerIdentity,
) (*orderv1.UpdateOrderAddressResponse, error) {
	if existing.RequestHash != requestHash {
		return nil, status.Error(codes.FailedPrecondition, store.ErrAddressChangeIdemConflict.Error())
	}
	switch existing.State {
	case store.AddressChangeStateCompleted:
		agg, err := s.store.GetOrderWithDetails(ctx, existing.OrderID)
		if err != nil {
			return nil, mapStoreError(err)
		}
		return s.buildUpdateOrderAddressResponse(*existing, agg, caller), nil
	case store.AddressChangeStateAborted:
		return nil, abortedAddressChangeError(*existing)
	case store.AddressChangeStateAwaitingSurcharge:
		if strings.TrimSpace(existing.SurchargePaymentID) != "" &&
			(existing.SurchargeExpiresAt == nil || existing.SurchargeExpiresAt.After(s.nowFn())) {
			agg, err := s.store.GetOrderWithDetails(ctx, existing.OrderID)
			if err != nil {
				return nil, mapStoreError(err)
			}
			return s.buildUpdateOrderAddressResponse(*existing, agg, caller), nil
		}
		claimToken := "retry:" + uuid.NewString()
		claimed, err := s.store.ClaimOrderAddressChangeByID(ctx, existing.ID, claimToken, s.nowFn(), s.addrChangeLease())
		if err != nil {
			if errors.Is(err, store.ErrAddressChangeLostLease) {
				return nil, status.Error(codes.FailedPrecondition, store.ErrAddressChangeInProgress.Error())
			}
			return nil, mapStoreError(err)
		}
		return s.completeAddressChange(ctx, *claimed, nil, caller)
	default:
		claimToken := "retry:" + uuid.NewString()
		claimed, err := s.store.ClaimOrderAddressChangeByID(ctx, existing.ID, claimToken, s.nowFn(), s.addrChangeLease())
		if err != nil {
			if errors.Is(err, store.ErrAddressChangeLostLease) {
				return nil, status.Error(codes.FailedPrecondition, store.ErrAddressChangeInProgress.Error())
			}
			return nil, mapStoreError(err)
		}
		return s.completeAddressChange(ctx, *claimed, nil, caller)
	}
}

// driveAddressChange advances a claimed order_address_changes intent deterministically through
// Steps 2 -> 3 -> 4 -> 5 (or REVERTING_COD / RESTORING_SHIPMENT -> ABORTED) and is shared by synchronous requests
// and the watchdog.
func (s *OrderService) driveAddressChange(
	ctx context.Context,
	ch db.OrderAddressChange,
	cachedFromAddr *shippingv1.ShipmentAddress,
) (db.OrderAddressChange, *store.OrderAggregate, error) {
	claimToken := ch.ClaimToken
	lease := s.addrChangeLease()
	var (
		inPlaceTrackingCode string
		inPlaceLabelURL     string
	)

	// Step 0a: Durable retry of aborted-but-paid prepaid address-change surcharge refund (T27b P1-1).
	if ch.State == store.AddressChangeStateAborted && ch.SurchargePaid && !ch.SurchargeRefundDone {
		reason := "Address update aborted surcharge refund"
		if strings.TrimSpace(ch.LastError) != "" {
			reason = "Address update aborted: " + strings.TrimSpace(ch.LastError)
		}
		if err := s.refundAddressChangeSurcharge(ctx, ch, reason); err != nil {
			s.releaseAddressChangeRetry(ctx, ch, "aborted surcharge refund failed: "+err.Error())
			return ch, nil, err
		}
		doneCtx, cancel := detachedCompensationContext(ctx, s.cfg.GRPCCallTimeout)
		defer cancel()
		if err := s.store.MarkAddressChangeSurchargeRefundDone(doneCtx, ch.ID, ch.ClaimToken, s.nowFn()); err != nil {
			return ch, nil, err
		}
		ch.SurchargeRefundDone = true
		return ch, nil, nil
	}

	// Step 0 (UC-B26 prepaid surcharge watchdog/recovery): probe PaymentService for expired or uninitialized surcharge intents.
	if ch.State == store.AddressChangeStateAwaitingSurcharge {
		nextCh, cont, sErr := s.reconcileAwaitingSurchargeChange(ctx, ch)
		if sErr != nil || !cont {
			return nextCh, nil, sErr
		}
		ch = nextCh
	}

	// Step 2: Try in-place Shipping.UpdateShipment first (UC-B26); on UNSUPPORTED/Unimplemented, fall back to Cancel + Recreate.
	if ch.State == store.AddressChangeStateOpen {
		if ch.HadShipment && !ch.ShipmentCancelled && !ch.ShipmentUpdatedInPlace {
			if s.clients.Shipping == nil {
				s.releaseAddressChangeRetry(ctx, ch, "shipping service unavailable")
				return ch, nil, status.Error(codes.Unavailable, "shipping service unavailable")
			}

			updCtx, updTimeout, leaseErr := s.prepareAddressChangeRPCContext(ctx, &ch)
			if leaseErr != nil {
				return ch, nil, leaseErr
			}
			updReq := &shippingv1.UpdateShipmentRequest{
				OrderId:    ch.OrderID,
				NewAddress: orderAddressToShipmentAddress(ch.NewAddressJSON),
			}
			if ch.NeedsCODAdjust {
				updReq.HasCodAmountVnd = true
				updReq.CodAmountVnd = ch.NewTotalPayableVND
			}
			updResp, uErr := s.clients.Shipping.UpdateShipment(updCtx, updReq)
			updTimeout()

			if uErr == nil && updResp.GetUpdated() {
				if sh := updResp.GetShipment(); sh != nil {
					inPlaceTrackingCode = strings.TrimSpace(sh.GetTrackingCode())
					inPlaceLabelURL = strings.TrimSpace(sh.GetLabelUrl())
				}
				if inPlaceTrackingCode == "" {
					inPlaceTrackingCode = strings.TrimSpace(ch.OldTrackingCode)
				}
				nextLease := s.nowFn().Add(lease)
				upd, aErr := s.store.AdvanceAddressChangeState(ctx, store.AddressChangeProgressUpdate{
					ID:                     ch.ID,
					ExpectedClaimToken:     claimToken,
					State:                  store.AddressChangeStateOpen,
					ShipmentCancelled:      false,
					ShipmentUpdatedInPlace: true,
					CODAdjusted:            ch.CODAdjusted,
					SurchargePaid:          ch.SurchargePaid,
					NewTrackingCode:        inPlaceTrackingCode,
					OutboxEmitted:          ch.OutboxEmitted,
					ClaimedUntil:           &nextLease,
					ClaimToken:             claimToken,
					Now:                    s.nowFn(),
				})
				if aErr != nil {
					return ch, nil, aErr
				}
				ch = *upd
			} else if uErr != nil && !isUpdateShipmentUnsupported(uErr) && status.Code(uErr) != codes.NotFound {
				if status.Code(uErr) == codes.FailedPrecondition {
					aborted, aErr := s.store.AdvanceAddressChangeState(ctx, store.AddressChangeProgressUpdate{
						ID:                     ch.ID,
						ExpectedClaimToken:     claimToken,
						State:                  store.AddressChangeStateAborted,
						ShipmentCancelled:      false,
						ShipmentUpdatedInPlace: false,
						CODAdjusted:            ch.CODAdjusted,
						SurchargePaid:          ch.SurchargePaid,
						OutboxEmitted:          ch.OutboxEmitted,
						AbortCode:              "ADDRESS_UPDATE_CARRIER_PICKED_UP",
						LastError:              status.Convert(uErr).Message(),
						ClaimedUntil:           nil,
						ClaimToken:             "",
						Now:                    s.nowFn(),
					})
					if aErr != nil {
						return ch, nil, aErr
					}
					if aborted.SurchargePaid {
						_ = s.tryRefundAbortedAddressSurcharge(ctx, *aborted, "Address update aborted: carrier already picked up shipment")
					}
					return *aborted, nil, abortedAddressChangeError(*aborted)
				}
				s.releaseAddressChangeRetry(ctx, ch, uErr.Error())
				return ch, nil, uErr
			} else {
				// UpdateShipment returned UNSUPPORTED / Unimplemented (or updated=false), or NotFound because the carrier
				// cancelled the waybill meanwhile: fall back to CancelShipment + CreateShipment.
				cancelCtx, cancelTimeout, leaseErr := s.prepareAddressChangeRPCContext(ctx, &ch)
				if leaseErr != nil {
					return ch, nil, leaseErr
				}
				_, notFound, cErr := s.cancelForwardShipmentWithCtx(cancelCtx, ch.OrderID, "buyer updated shipping address")
				cancelTimeout()
				if cErr != nil && !notFound {
					if status.Code(cErr) == codes.FailedPrecondition {
						aborted, aErr := s.store.AdvanceAddressChangeState(ctx, store.AddressChangeProgressUpdate{
							ID:                     ch.ID,
							ExpectedClaimToken:     claimToken,
							State:                  store.AddressChangeStateAborted,
							ShipmentCancelled:      false,
							ShipmentUpdatedInPlace: false,
							CODAdjusted:            ch.CODAdjusted,
							SurchargePaid:          ch.SurchargePaid,
							OutboxEmitted:          ch.OutboxEmitted,
							AbortCode:              "ADDRESS_UPDATE_CARRIER_PICKED_UP",
							LastError:              status.Convert(cErr).Message(),
							ClaimedUntil:           nil,
							ClaimToken:             "",
							Now:                    s.nowFn(),
						})
						if aErr != nil {
							return ch, nil, aErr
						}
						if aborted.SurchargePaid {
							_ = s.tryRefundAbortedAddressSurcharge(ctx, *aborted, "Address update aborted: carrier already picked up shipment")
						}
						return *aborted, nil, abortedAddressChangeError(*aborted)
					}
					s.releaseAddressChangeRetry(ctx, ch, cErr.Error())
					return ch, nil, cErr
				}

				nextLease := s.nowFn().Add(lease)
				upd, err := s.store.AdvanceAddressChangeState(ctx, store.AddressChangeProgressUpdate{
					ID:                     ch.ID,
					ExpectedClaimToken:     claimToken,
					State:                  store.AddressChangeStateShipmentCancelled,
					ShipmentCancelled:      true,
					ShipmentUpdatedInPlace: false,
					CODAdjusted:            ch.CODAdjusted,
					SurchargePaid:          ch.SurchargePaid,
					OutboxEmitted:          ch.OutboxEmitted,
					ClaimedUntil:           &nextLease,
					ClaimToken:             claimToken,
					Now:                    s.nowFn(),
				})
				if err != nil {
					return ch, nil, err
				}
				ch = *upd
				if err := s.invokeAfterAddressChangeStep(2, ch.ID); err != nil {
					return ch, nil, err
				}
			}
		}
	}

	// Step 3: Adjust COD shipping fee on PaymentService (idempotent by intent ID).
	if ch.State == store.AddressChangeStateOpen || ch.State == store.AddressChangeStateShipmentCancelled {
		if ch.NeedsCODAdjust && !ch.CODAdjusted {
			if s.clients.Payment == nil {
				s.releaseAddressChangeRetry(ctx, ch, "payment service unavailable")
				return ch, nil, status.Error(codes.Unavailable, "payment service unavailable")
			}
			payCtx, cancel, leaseErr := s.prepareAddressChangeRPCContext(ctx, &ch)
			if leaseErr != nil {
				return ch, nil, leaseErr
			}
			pErr := clients.RetryIdempotent(payCtx, 3, func(c context.Context) error {
				_, err := s.clients.Payment.AdjustCODShippingFee(c, &paymentv1.AdjustCODShippingFeeRequest{
					OrderId:           ch.OrderID,
					NewShippingFeeVnd: ch.AppliedShippingFeeVND,
					IdempotencyKey:    ch.ID,
				})
				return err
			})
			cancel()
			if pErr != nil {
				code := status.Code(pErr)
				if code == codes.FailedPrecondition || code == codes.InvalidArgument || code == codes.NotFound {
					return s.rejectAddressChangeAfterPaymentRefusal(ctx, ch, pErr, cachedFromAddr)
				}
				s.releaseAddressChangeRetry(ctx, ch, pErr.Error())
				return ch, nil, pErr
			}

			nextLease := s.nowFn().Add(lease)
			upd, err := s.store.AdvanceAddressChangeState(ctx, store.AddressChangeProgressUpdate{
				ID:                     ch.ID,
				ExpectedClaimToken:     claimToken,
				State:                  store.AddressChangeStateCODAdjusted,
				ShipmentCancelled:      ch.ShipmentCancelled,
				ShipmentUpdatedInPlace: ch.ShipmentUpdatedInPlace,
				CODAdjusted:            true,
				SurchargePaid:          ch.SurchargePaid,
				NewTrackingCode:        ch.NewTrackingCode,
				OutboxEmitted:          ch.OutboxEmitted,
				ClaimedUntil:           &nextLease,
				ClaimToken:             claimToken,
				Now:                    s.nowFn(),
			})
			if err != nil {
				return ch, nil, err
			}
			ch = *upd
			if err := s.invokeAfterAddressChangeStep(3, ch.ID); err != nil {
				return ch, nil, err
			}
		}
	}

	// A refused change whose shipment was already cancelled: recreate the shipment for the unchanged address.
	if ch.State == store.AddressChangeStateRestoringShipment {
		return s.finishAddressChangeShipment(ctx, ch, nil, cachedFromAddr)
	}

	// Step 4: Atomically update orders + checkout_groups + timeline (+ order.address_updated outbox when no Step 5 needed).
	var latestAgg *store.OrderAggregate
	if ch.State == store.AddressChangeStateOpen ||
		ch.State == store.AddressChangeStateShipmentCancelled ||
		ch.State == store.AddressChangeStateCODAdjusted {
		applyParams := store.ApplyAddressChangeParams{
			ChangeID:      ch.ID,
			OrderID:       ch.OrderID,
			ClaimToken:    claimToken,
			LeaseDuration: lease,
			KeepShipment:  ch.ShipmentUpdatedInPlace,
			TrackingCode:  fallbackStr(inPlaceTrackingCode, ch.NewTrackingCode),
			LabelURL:      inPlaceLabelURL,
			Now:           s.nowFn(),
		}
		if !ch.NeedsSurchargePayment && strings.TrimSpace(ch.SurchargePaymentID) != "" {
			applyParams.PendingPaymentID = strings.TrimSpace(ch.SurchargePaymentID)
			applyParams.PendingPaymentQRURL = ch.SurchargeQRURL
			applyParams.PendingPaymentQRCode = ch.SurchargeQRCode
			applyParams.PendingPaymentPayURL = ch.SurchargePayURL
		}
		applyRes, err := s.store.ApplyAddressChangeToOrder(ctx, applyParams)
		if err != nil {
			return ch, nil, err
		}
		if applyRes.EmittedOutbox {
			s.notifyOutbox()
		}
		ch = applyRes.Change
		latestAgg = applyRes.Order
		if applyRes.Aborted {
			if ch.SurchargePaid {
				_ = s.tryRefundAbortedAddressSurcharge(ctx, ch, "Address update aborted after order transitioned to "+applyRes.AbortedStatus)
			}
			return ch, nil, abortedAddressChangeError(ch)
		}
		if !applyRes.NeedsCODRevert {
			if err := s.invokeAfterAddressChangeStep(4, ch.ID); err != nil {
				return ch, nil, err
			}
		}
	}

	// Compensation branch: order transitioned (e.g. CancelOrder won) between Step 3 and Step 4.
	if ch.State == store.AddressChangeStateRevertingCOD {
		if ch.CODAdjusted {
			if s.clients.Payment == nil {
				s.releaseAddressChangeRetry(ctx, ch, "payment service unavailable")
				return ch, nil, status.Error(codes.Unavailable, "payment service unavailable")
			}
			revCtx, cancel, leaseErr := s.prepareAddressChangeRPCContext(ctx, &ch)
			if leaseErr != nil {
				return ch, nil, leaseErr
			}
			revErr := clients.RetryIdempotent(revCtx, 3, func(c context.Context) error {
				_, err := s.clients.Payment.AdjustCODShippingFee(c, &paymentv1.AdjustCODShippingFeeRequest{
					OrderId:           ch.OrderID,
					NewShippingFeeVnd: ch.OldShippingFeeVND,
					IdempotencyKey:    ch.ID + ":revert",
				})
				return err
			})
			cancel()
			if revErr != nil {
				code := status.Code(revErr)
				// Payment/allocation already cancelled or settled: nothing left to revert.
				if code != codes.FailedPrecondition && code != codes.NotFound {
					s.releaseAddressChangeRetry(ctx, ch, "revert COD failed: "+revErr.Error())
					return ch, nil, revErr
				}
			}
		}
		aborted, err := s.store.AdvanceAddressChangeState(ctx, store.AddressChangeProgressUpdate{
			ID:                     ch.ID,
			ExpectedClaimToken:     claimToken,
			State:                  store.AddressChangeStateAborted,
			ShipmentCancelled:      ch.ShipmentCancelled,
			ShipmentUpdatedInPlace: ch.ShipmentUpdatedInPlace,
			CODAdjusted:            false,
			SurchargePaid:          ch.SurchargePaid,
			OutboxEmitted:          ch.OutboxEmitted,
			AbortCode:              fallbackStr(ch.AbortCode, "ADDRESS_UPDATE_NOT_ALLOWED"),
			LastError:              ch.LastError,
			ClaimedUntil:           nil,
			ClaimToken:             "",
			Now:                    s.nowFn(),
		})
		if err != nil {
			return ch, nil, err
		}
		return *aborted, nil, abortedAddressChangeError(*aborted)
	}

	// Step 5: Recreate forward shipment via Shipping.CreateShipment using order-service token (G3).
	if ch.State == store.AddressChangeStateApplied {
		return s.finishAddressChangeShipment(ctx, ch, latestAgg, cachedFromAddr)
	}

	if latestAgg == nil {
		var err error
		if latestAgg, err = s.store.GetOrderWithDetails(ctx, ch.OrderID); err != nil {
			return ch, nil, err
		}
	}
	return ch, latestAgg, nil
}

// rejectAddressChangeAfterPaymentRefusal closes an intent PaymentService permanently refused in Step 3. If Step 2 already
// cancelled the shipment of a still-shippable order, the shipment is first recreated for the unchanged address and fee.
func (s *OrderService) rejectAddressChangeAfterPaymentRefusal(
	ctx context.Context,
	ch db.OrderAddressChange,
	refusal error,
	fromAddr *shippingv1.ShipmentAddress,
) (db.OrderAddressChange, *store.OrderAggregate, error) {
	upd := store.AddressChangeProgressUpdate{
		ID:                 ch.ID,
		ExpectedClaimToken: ch.ClaimToken,
		State:              store.AddressChangeStateAborted,
		ShipmentCancelled:  ch.ShipmentCancelled,
		OutboxEmitted:      ch.OutboxEmitted,
		AbortCode:          extractAddressAbortCode(refusal, "ADDRESS_UPDATE_NOT_ALLOWED"),
		LastError:          status.Convert(refusal).Message(),
		Now:                s.nowFn(),
	}
	if ch.ShipmentCancelled {
		agg, err := s.store.GetOrderWithDetails(ctx, ch.OrderID)
		if err != nil {
			s.releaseAddressChangeRetry(ctx, ch, refusal.Error())
			return ch, nil, err
		}
		switch statemachine.StringToStatus(agg.Order.Status) {
		case orderv1.OrderStatus_ORDER_STATUS_CONFIRMED, orderv1.OrderStatus_ORDER_STATUS_PREPARING:
			lease := s.nowFn().Add(s.addrChangeLease())
			upd.State = store.AddressChangeStateRestoringShipment
			upd.ClaimedUntil = &lease
			upd.ClaimToken = ch.ClaimToken
		default:
			upd.AbortCode = "ADDRESS_UPDATE_NOT_ALLOWED"
		}
	}
	next, err := s.store.AdvanceAddressChangeState(ctx, upd)
	if err != nil {
		return ch, nil, err
	}
	if next.State == store.AddressChangeStateAborted {
		return *next, nil, abortedAddressChangeError(*next)
	}
	if err := s.invokeAfterAddressChangeStep(addressChangeStepRestoreOld, next.ID); err != nil {
		return *next, nil, err
	}
	return s.finishAddressChangeShipment(ctx, *next, nil, fromAddr)
}

// finishAddressChangeShipment recreates the forward shipment from the order's freshly reloaded address, fee and carrier
// and closes the intent. APPLIED: the order already carries the new address (Step 5). RESTORING_SHIPMENT: it still carries
// the old one. On a transient failure the intent stays open for the watchdog and (change, order, error) is returned.
func (s *OrderService) finishAddressChangeShipment(
	ctx context.Context,
	ch db.OrderAddressChange,
	agg *store.OrderAggregate,
	fromAddr *shippingv1.ShipmentAddress,
) (db.OrderAddressChange, *store.OrderAggregate, error) {
	if agg == nil {
		var err error
		if agg, err = s.store.GetOrderWithDetails(ctx, ch.OrderID); err != nil {
			return ch, nil, err
		}
	}
	fin := store.FinalizeAddressChangeShipmentParams{
		ChangeID:   ch.ID,
		OrderID:    ch.OrderID,
		ClaimToken: ch.ClaimToken,
	}
	shipErr := s.recreateAddressChangeShipment(ctx, &ch, &agg, fromAddr, &fin)
	if shipErr != nil {
		if errors.Is(shipErr, store.ErrAddressChangeLostLease) {
			return ch, agg, store.ErrAddressChangeLostLease
		}
		code := status.Code(shipErr)
		permanent := code == codes.InvalidArgument || code == codes.FailedPrecondition || code == codes.PermissionDenied
		if !permanent && ch.Attempts < addressChangeMaxShipmentAttempts {
			s.releaseAddressChangeRetry(ctx, ch, shipErr.Error())
			return ch, agg, shipErr
		}
		fin.PermanentFail = true
		fin.LastError = shipErr.Error()
	}

	fin.Now = s.nowFn()
	finCtx, finCancel := detachedCompensationContext(ctx, s.cfg.GRPCCallTimeout)
	finRes, err := s.store.FinalizeAddressChangeShipment(finCtx, fin)
	finCancel()
	if err != nil {
		return ch, agg, err
	}
	if finRes.EmittedOutbox {
		s.notifyOutbox()
	}
	if finRes.NeedsOrphanShipmentCancel {
		s.compensateOrphanForwardShipment(ctx, ch.OrderID, "order cancelled concurrently during address-update shipment recreation")
	}
	if finRes.Change.State == store.AddressChangeStateAborted {
		return finRes.Change, finRes.Order, abortedAddressChangeError(finRes.Change)
	}
	return finRes.Change, finRes.Order, nil
}

// recreateAddressChangeShipment resolves pickup address (if needed), renews the DB lease fence, reloads the latest intent
// and order so stale snapshots can never create wrong-address/wrong-COD/orphan shipments (O1), and calls Shipping.CreateShipment
// under a deadline strictly before claimed_until.
func (s *OrderService) recreateAddressChangeShipment(
	ctx context.Context,
	ch *db.OrderAddressChange,
	aggPtr **store.OrderAggregate,
	fromAddr *shippingv1.ShipmentAddress,
	fin *store.FinalizeAddressChangeShipmentParams,
) error {
	if s.clients.Shipping == nil {
		return status.Error(codes.Unavailable, "shipping service unavailable")
	}
	shopID := (*aggPtr).Order.ShopID
	if fromAddr == nil {
		var err error
		if fromAddr, err = s.resolveShopPickupAddress(ctx, shopID); err != nil {
			return err
		}
	}

	// O1: Fence lease right after slow calls (resolveShopPickupAddress) and BEFORE reloading & calling CreateShipment.
	shipCtx, cancel, leaseErr := s.prepareAddressChangeRPCContext(ctx, ch)
	if leaseErr != nil {
		return leaseErr
	}
	defer cancel()
	if ch.State != store.AddressChangeStateApplied && ch.State != store.AddressChangeStateRestoringShipment {
		return store.ErrAddressChangeLostLease
	}

	// O1: Reload the latest order state from DB so CreateShipment always uses fresh address/COD/status.
	freshAgg, err := s.store.GetOrderWithDetails(shipCtx, ch.OrderID)
	if err != nil {
		return err
	}
	*aggPtr = freshAgg
	ord := freshAgg.Order

	// A cancelled order must never get a fresh (orphan) shipment.
	if statemachine.StringToStatus(ord.Status) == orderv1.OrderStatus_ORDER_STATUS_CANCELLED {
		return status.Error(codes.FailedPrecondition, "order cancelled before shipment recreation")
	}
	var codAmountVND int64
	if isUncollectedCODOrder(ord) {
		codAmountVND = ord.TotalPayableVND
	}
	totalWeight, itemsSummary, err := summarizeOrderParcel(freshAgg.Items)
	if err != nil {
		return err
	}

	resp, err := s.clients.Shipping.CreateShipment(shipCtx, &shippingv1.CreateShipmentRequest{
		OrderId:      ord.ID,
		OrderCode:    ord.OrderCode,
		ShopId:       ord.ShopID,
		BuyerId:      ord.BuyerID,
		CarrierCode:  ord.CarrierCode,
		ServiceCode:  ord.ServiceCode,
		CodAmountVnd: codAmountVND,
		WeightGrams:  totalWeight,
		FromAddress:  fromAddr,
		ToAddress:    orderAddressToShipmentAddress(ord.ShippingAddressJSON),
		ItemsSummary: itemsSummary,
	})
	if err != nil {
		return err
	}
	if resp.GetQueued() {
		fin.Queued = true
		fin.JobID = strings.TrimSpace(resp.GetJobId())
		return nil
	}
	ship := resp.GetShipment()
	fin.CarrierCode = strings.TrimSpace(ship.GetCarrierCode())
	fin.ServiceCode = strings.TrimSpace(ship.GetServiceCode())
	fin.TrackingCode = strings.TrimSpace(ship.GetTrackingCode())
	fin.LabelURL = strings.TrimSpace(ship.GetLabelUrl())
	return nil
}

// ScanPendingAddressChanges claims due open order_address_changes intents ONE AT A TIME via FOR UPDATE SKIP LOCKED
// (up to 20 per tick), checking ctx.Err() before every claim and excluding already-attempted IDs so an errored intent
// is never re-claimed within the same sweep (UC-B26, G3, O1).
func (s *OrderService) ScanPendingAddressChanges(ctx context.Context) (int, error) {
	const maxPerSweep = 20
	handled := 0
	attempted := make([]string, 0, maxPerSweep)
	lease := s.addrChangeLease()

	for i := 0; i < maxPerSweep; i++ {
		if ctx.Err() != nil {
			break
		}
		claimToken := "watchdog:" + uuid.NewString()
		ch, err := s.store.ClaimNextDueOrderAddressChange(ctx, s.nowFn(), lease, claimToken, attempted)
		if err != nil {
			if errors.Is(err, store.ErrNotFound) {
				break
			}
			return handled, err
		}
		attempted = append(attempted, ch.ID)

		finalCh, _, driveErr := s.driveAddressChange(ctx, *ch, nil)
		if driveErr != nil {
			abortedPendingRefund := finalCh.State == store.AddressChangeStateAborted && finalCh.SurchargePaid && !finalCh.SurchargeRefundDone
			if store.IsAddressChangeTerminal(finalCh.State) && !abortedPendingRefund {
				handled++
				continue
			}
			s.logger.WarnContext(ctx, "pending address change retry deferred",
				"change_id", ch.ID,
				"order_id", ch.OrderID,
				"state", ch.State,
				"error", driveErr,
			)
			continue
		}
		handled++
	}
	return handled, nil
}

func (s *OrderService) releaseAddressChangeRetry(ctx context.Context, ch db.OrderAddressChange, errMsg string) {
	now := s.nowFn()
	nextAt := now.Add(addressChangeRetryBackoff(ch.Attempts))
	relCtx, cancel := detachedCompensationContext(ctx, s.cfg.GRPCCallTimeout)
	defer cancel()
	_ = s.store.ReleaseAddressChangeWithBackoff(relCtx, ch.ID, ch.ClaimToken, nextAt, errMsg, now)
}

func addressChangeRetryBackoff(attempts int32) time.Duration {
	if attempts < 0 {
		attempts = 0
	}
	d := addressChangeBaseBackoff
	for i := int32(0); i < attempts && d < addressChangeMaxBackoff; i++ {
		d *= 2
	}
	if d > addressChangeMaxBackoff {
		return addressChangeMaxBackoff
	}
	return d
}

func (s *OrderService) invokeAfterAddressChangeStep(step int, changeID string) error {
	if s.afterAddressChangeStep != nil {
		return s.afterAddressChangeStep(step, changeID)
	}
	return nil
}

func (s *OrderService) resolveUpdatedBuyerAddress(
	ctx context.Context,
	buyerID, addressID string,
) (*orderv1.OrderAddressSnapshot, error) {
	addrID := strings.TrimSpace(addressID)
	if addrID == "" {
		return nil, status.Error(codes.InvalidArgument, "address_id is required")
	}
	if s.clients.User == nil {
		return nil, status.Error(codes.Unavailable, "user service unavailable")
	}
	resp, err := s.clients.User.GetAddress(ctx, &userv1.GetAddressRequest{
		UserId:    buyerID,
		AddressId: addrID,
	})
	if err != nil {
		return nil, err
	}
	a := resp.GetAddress()
	if a == nil {
		return nil, status.Error(codes.NotFound, "address not found")
	}
	return validateNormalizedAddressSnapshot(&orderv1.OrderAddressSnapshot{
		RecipientName:  a.GetRecipientName(),
		RecipientPhone: a.GetRecipientPhone(),
		ProvinceCode:   a.GetProvinceCode(),
		ProvinceName:   a.GetProvinceName(),
		WardCode:       a.GetWardCode(),
		WardName:       a.GetWardName(),
		StreetAddress:  a.GetStreetAddress(),
	})
}

func validateNormalizedAddressSnapshot(in *orderv1.OrderAddressSnapshot) (*orderv1.OrderAddressSnapshot, error) {
	name := strings.TrimSpace(in.GetRecipientName())
	rawPhone := strings.TrimSpace(in.GetRecipientPhone())
	provCode := strings.TrimSpace(in.GetProvinceCode())
	provName := strings.TrimSpace(in.GetProvinceName())
	wardCode := strings.TrimSpace(in.GetWardCode())
	wardName := strings.TrimSpace(in.GetWardName())
	street := strings.TrimSpace(in.GetStreetAddress())

	if name == "" {
		return nil, status.Error(codes.InvalidArgument, "recipient_name is required")
	}
	normPhone, ok := normalizeVNPhone(rawPhone)
	if !ok {
		return nil, status.Error(codes.InvalidArgument, "valid Vietnam recipient_phone is required")
	}
	if provCode == "" {
		return nil, status.Error(codes.InvalidArgument, "province_code is required")
	}
	if wardCode == "" {
		return nil, status.Error(codes.InvalidArgument, "ward_code is required")
	}
	if street == "" {
		return nil, status.Error(codes.InvalidArgument, "street_address is required")
	}
	return &orderv1.OrderAddressSnapshot{
		RecipientName:  name,
		RecipientPhone: normPhone,
		ProvinceCode:   provCode,
		ProvinceName:   provName,
		WardCode:       wardCode,
		WardName:       wardName,
		StreetAddress:  street,
	}, nil
}

func computeAddressChangeRequestHash(addr *orderv1.OrderAddressSnapshot) string {
	h := sha256.New()
	parts := []string{
		strings.TrimSpace(addr.GetRecipientName()),
		strings.TrimSpace(addr.GetRecipientPhone()),
		strings.TrimSpace(addr.GetProvinceCode()),
		strings.TrimSpace(addr.GetProvinceName()),
		strings.TrimSpace(addr.GetWardCode()),
		strings.TrimSpace(addr.GetWardName()),
		strings.TrimSpace(addr.GetStreetAddress()),
	}
	for _, p := range parts {
		_, _ = h.Write([]byte(p))
		_, _ = h.Write([]byte{0})
	}
	return hex.EncodeToString(h.Sum(nil))
}

// summarizeOrderFeeWeight weighs what the buyer pays shipping for. As at checkout, gifts are left out, so
// changing the address never charges for their weight.
func summarizeOrderFeeWeight(items []db.OrderItem) (explicitWeight int32, fallbackQty int32, err error) {
	var explicitWeight64, fallbackQty64 int64
	for _, it := range items {
		if it.Quantity <= 0 || it.GiftProgramID != "" {
			continue
		}
		if it.WeightGrams > 0 {
			explicitWeight64 += int64(it.WeightGrams) * int64(it.Quantity)
			if explicitWeight64 > math.MaxInt32 {
				return 0, 0, status.Error(codes.InvalidArgument, "parcel weight exceeds supported limit")
			}
		} else {
			fallbackQty64 += int64(it.Quantity)
			if fallbackQty64 > math.MaxInt32 {
				return 0, 0, status.Error(codes.InvalidArgument, "parcel item quantity exceeds supported limit")
			}
		}
	}
	return int32(explicitWeight64), int32(fallbackQty64), nil
}

// validateCODCeilingForAddressChange applies the COD ceiling used at checkout to the checkout group's remaining total
// and returns the active MaxOrderVND so OpenOrderAddressChange can enforce the same ceiling transactionally (O3).
// Only the ceiling matters here: the order already exists, so a temporarily disabled COD method or the minimum do not block it.
func (s *OrderService) validateCODCeilingForAddressChange(ctx context.Context, ord db.Order, newOrderPayable int64) (int64, error) {
	if s.methodConfigs == nil {
		return 0, status.Error(codes.Unavailable, "PAYMENT_METHOD_CONFIG_UNAVAILABLE: payment method config source is not configured")
	}
	cfg, err := s.methodConfigs.GetPaymentMethodConfig(clients.WithInternalAdminContext(ctx), statemachine.PaymentMethodCOD)
	if err != nil {
		return 0, status.Errorf(codes.Unavailable, "PAYMENT_METHOD_CONFIG_UNAVAILABLE: failed to load COD config: %v", err)
	}
	if cfg == nil {
		return 0, status.Error(codes.Unavailable, "PAYMENT_METHOD_CONFIG_UNAVAILABLE: COD config is empty")
	}
	if cfg.MaxOrderVND <= 0 {
		return 0, nil
	}
	total := newOrderPayable
	if strings.TrimSpace(ord.CheckoutGroupID) != "" {
		siblings, err := s.store.ListOrdersByCheckoutGroup(ctx, ord.CheckoutGroupID)
		if err != nil {
			return 0, mapStoreError(err)
		}
		for _, sib := range siblings {
			if sib.Order.ID != ord.ID && statemachine.StringToStatus(sib.Order.Status) != orderv1.OrderStatus_ORDER_STATUS_CANCELLED {
				total += sib.Order.TotalPayableVND
			}
		}
	}
	if total > cfg.MaxOrderVND {
		return 0, status.Errorf(codes.FailedPrecondition,
			"COD_LIMIT_EXCEEDED: checkout COD total %d VND exceeds COD maximum %d VND", total, cfg.MaxOrderVND)
	}
	return cfg.MaxOrderVND, nil
}

func abortedAddressChangeError(ch db.OrderAddressChange) error {
	code := strings.TrimSpace(ch.AbortCode)
	if code == "" {
		code = "ADDRESS_UPDATE_NOT_ALLOWED"
	}
	// Only a message that already carries the business code is safe to show; other errors stay in last_error.
	if strings.HasPrefix(ch.LastError, code) {
		return status.Error(codes.FailedPrecondition, ch.LastError)
	}
	return status.Errorf(codes.FailedPrecondition, "%s: address update was aborted", code)
}

func extractAddressAbortCode(err error, fallback string) string {
	if err == nil {
		return fallback
	}
	msg := status.Convert(err).Message()
	if idx := strings.Index(msg, ":"); idx > 0 {
		candidate := strings.TrimSpace(msg[:idx])
		if candidate != "" && !strings.ContainsAny(candidate, " \t\n") {
			return candidate
		}
	}
	return fallback
}

func (s *OrderService) buildUpdateOrderAddressResponse(ch db.OrderAddressChange, agg *store.OrderAggregate, caller callerIdentity) *orderv1.UpdateOrderAddressResponse {
	var resolved orderv1.OrderAddressSnapshot
	if len(ch.NewAddressJSON) > 0 {
		_ = json.Unmarshal(ch.NewAddressJSON, &resolved)
	}
	resp := &orderv1.UpdateOrderAddressResponse{
		OldShippingFeeVnd:      ch.OldShippingFeeVND,
		NewShippingFeeVnd:      ch.NewShippingFeeVND,
		FeeDeltaVnd:            ch.NewShippingFeeVND - ch.OldShippingFeeVND,
		OldTotalPayableVnd:     ch.OldTotalPayableVND,
		NewTotalPayableVnd:     ch.NewTotalPayableVND,
		PreviewOnly:            false,
		FeeAdjusted:            ch.FeeAdjusted,
		ShipmentRecreated:      ch.ShipmentRecreated,
		ShipmentQueued:         ch.ShipmentQueued,
		ShipmentJobId:          ch.ShipmentJobID,
		ResolvedAddress:        &resolved,
		AddressChangePaymentId: ch.SurchargePaymentID,
		SurchargeAmountVnd:     ch.SurchargeAmountVND,
		SurchargeQrUrl:         ch.SurchargeQRURL,
		SurchargeQrCode:        ch.SurchargeQRCode,
		SurchargePayUrl:        ch.SurchargePayURL,
	}
	if ch.SurchargeExpiresAt != nil {
		resp.SurchargeExpiresAt = timestamppb.New(*ch.SurchargeExpiresAt)
	}
	if agg != nil {
		resp.Order = s.aggregateToProtoForCaller(*agg, caller)
	}
	return resp
}

func isUpdateShipmentUnsupported(err error) bool {
	if err == nil {
		return false
	}
	if status.Code(err) == codes.Unimplemented {
		return true
	}
	return strings.Contains(strings.ToUpper(err.Error()), "UNSUPPORTED")
}

func (s *OrderService) validatePendingOnlineBoundsForAddressChange(ctx context.Context, ord db.Order, newOrderPayable int64) error {
	if s.methodConfigs == nil {
		return nil
	}
	cfg, err := s.methodConfigs.GetPaymentMethodConfig(clients.WithInternalAdminContext(ctx), ord.PaymentMethod)
	if err != nil || cfg == nil {
		return nil
	}
	total := newOrderPayable
	if strings.TrimSpace(ord.CheckoutGroupID) != "" {
		siblings, sErr := s.store.ListOrdersByCheckoutGroup(ctx, ord.CheckoutGroupID)
		if sErr != nil {
			return mapStoreError(sErr)
		}
		for _, sib := range siblings {
			if sib.Order.ID != ord.ID && statemachine.StringToStatus(sib.Order.Status) != orderv1.OrderStatus_ORDER_STATUS_CANCELLED {
				total += sib.Order.TotalPayableVND
			}
		}
	}
	if _, boundErr := ValidatePaymentMethodAmountBounds(ord.PaymentMethod, cfg, total); boundErr != nil {
		return boundErr
	}
	return nil
}

// applyPendingAddressWithSupersede updates an unpaid PENDING online order whose shipping fee changed by
// superseding the pending payment (forwarding buyer JWT) and committing the new address/fees/payment_id (UC-B26).
func (s *OrderService) applyPendingAddressWithSupersede(
	ctx context.Context,
	ch db.OrderAddressChange,
	ord db.Order,
	caller callerIdentity,
) (*orderv1.UpdateOrderAddressResponse, error) {
	abortIntent := func(code, msg string) {
		relCtx, cancel := detachedCompensationContext(ctx, s.cfg.GRPCCallTimeout)
		defer cancel()
		_, _ = s.store.AdvanceAddressChangeState(relCtx, store.AddressChangeProgressUpdate{
			ID:                 ch.ID,
			ExpectedClaimToken: ch.ClaimToken,
			State:              store.AddressChangeStateAborted,
			AbortCode:          code,
			LastError:          msg,
			ClaimedUntil:       nil,
			ClaimToken:         "",
			Now:                s.nowFn(),
		})
	}

	payMethod, err := paymentProtoMethod(ord.PaymentMethod)
	if err != nil {
		abortIntent("ADDRESS_UPDATE_NOT_ALLOWED", err.Error())
		return nil, err
	}

	var (
		finalResp *orderv1.UpdateOrderAddressResponse
		runErr    error
	)
	lockWork := func() error {
		now := s.nowFn()
		var siblings []store.OrderAggregate
		if gid := strings.TrimSpace(ord.CheckoutGroupID); gid != "" {
			siblings, err = s.store.ListOrdersByCheckoutGroup(ctx, gid)
			if err != nil {
				abortIntent("ADDRESS_UPDATE_NOT_ALLOWED", err.Error())
				return mapStoreError(err)
			}
		} else {
			curAgg, gErr := s.store.GetOrderWithDetails(ctx, ord.ID)
			if gErr != nil {
				abortIntent("ADDRESS_UPDATE_NOT_ALLOWED", gErr.Error())
				return mapStoreError(gErr)
			}
			siblings = []store.OrderAggregate{*curAgg}
		}

		allocs := make([]*paymentv1.ShopAllocation, 0, len(siblings))
		var groupTotalPayable int64
		var expiresAt *time.Time
		foundTarget := false
		var newPaymentFeeVND *int64
		for _, sibAgg := range siblings {
			sib := sibAgg.Order
			if statemachine.StringToStatus(sib.Status) == orderv1.OrderStatus_ORDER_STATUS_CANCELLED {
				continue
			}
			if sib.ID == ord.ID {
				foundTarget = true
				if statemachine.StringToStatus(sib.Status) != orderv1.OrderStatus_ORDER_STATUS_PENDING {
					abortIntent("ADDRESS_UPDATE_NOT_ALLOWED", "order is no longer PENDING")
					return status.Error(codes.FailedPrecondition, "ADDRESS_UPDATE_NOT_ALLOWED: đơn hàng không còn ở trạng thái chờ thanh toán.")
				}
				sib.ShippingFeeVND = ch.AppliedShippingFeeVND
				sib.TotalPayableVND = ch.NewTotalPayableVND
				if sib.PaymentFeeBPS > 0 {
					sellerRev := computeSellerRevenue(sib)
					commCat := minInt64(maxInt64(0, sib.CommissionVND), sellerRev)
					rawPayFee := (maxInt64(0, sib.TotalPayableVND) * int64(sib.PaymentFeeBPS)) / 10000
					cappedPayFee := minInt64(rawPayFee, maxInt64(0, sellerRev-commCat))
					sib.PaymentFeeVND = cappedPayFee
					newPaymentFeeVND = &cappedPayFee
				}
			}
			if sib.PaymentExpiresAt != nil && (expiresAt == nil || sib.PaymentExpiresAt.Before(*expiresAt)) {
				t := *sib.PaymentExpiresAt
				expiresAt = &t
			}
			allocs = append(allocs, buildShopAllocation(sib))
			groupTotalPayable += sib.TotalPayableVND
		}
		if !foundTarget {
			abortIntent("ADDRESS_UPDATE_NOT_ALLOWED", "order not found in checkout group")
			return status.Error(codes.FailedPrecondition, "ADDRESS_UPDATE_NOT_ALLOWED: đơn hàng không còn hợp lệ để cập nhật địa chỉ.")
		}
		if expiresAt != nil && !expiresAt.After(now) {
			abortIntent("ADDRESS_UPDATE_NOT_ALLOWED", "payment window expired")
			return status.Error(codes.FailedPrecondition, "ADDRESS_UPDATE_NOT_ALLOWED: phiên thanh toán của đơn hàng đã hết hạn.")
		}

		payReq := &paymentv1.CreatePaymentRequest{
			OrderGroupId:      fallbackStr(ord.CheckoutGroupID, ord.ID),
			OrderId:           fallbackStr(ord.CheckoutGroupID, ord.ID),
			UserId:            caller.UserID,
			AmountVnd:         groupTotalPayable,
			Method:            payMethod,
			ShopAllocations:   allocs,
			IdempotencyKey:    "address-pending-supersede:" + ch.ID,
			SupersedePrevious: true,
			SalesChannel:      effectiveSalesChannel(ord.SalesChannel),
			StorefrontShopId:  ord.StorefrontShopID,
		}
		if expiresAt != nil {
			payReq.ExpiresAt = timestamppb.New(*expiresAt)
		}

		payResp, pErr := s.clients.Payment.CreatePayment(clients.WithInternalAdminContext(ctx), payReq)
		if pErr != nil {
			abortIntent(extractAddressAbortCode(pErr, "ADDRESS_PAYMENT_SUPERSEDE_FAILED"), status.Convert(pErr).Message())
			return wrapDownstreamError("supersede pending payment on address change", pErr)
		}
		pay := payResp.GetPayment()
		if pay == nil || strings.TrimSpace(pay.GetPaymentId()) == "" {
			abortIntent("ADDRESS_PAYMENT_SUPERSEDE_FAILED", "payment service returned empty payment")
			return status.Error(codes.Internal, "payment service returned empty payment")
		}

		var payExp *time.Time
		if pay.GetExpiresAt() != nil {
			t := pay.GetExpiresAt().AsTime().UTC()
			payExp = &t
		} else if expiresAt != nil {
			t := *expiresAt
			payExp = &t
		}

		savedCh, sErr := s.store.SaveAddressChangeSurchargePayment(ctx, store.SaveAddressChangeSurchargeParams{
			ChangeID:                 ch.ID,
			OrderID:                  ord.ID,
			ExpectedClaimToken:       ch.ClaimToken,
			SurchargePaymentID:       pay.GetPaymentId(),
			SurchargePaymentMethod:   ord.PaymentMethod,
			SurchargeQRURL:           pay.GetQrUrl(),
			SurchargeQRCode:          pay.GetQrCode(),
			SurchargePayURL:          pay.GetPayUrl(),
			SurchargeExpiresAt:       payExp,
			SetOrderPendingPaymentID: false,
			ReleaseLease:             false,
			Now:                      s.nowFn(),
		})
		if sErr != nil {
			return mapStoreError(sErr)
		}
		ch = *savedCh

		applyRes, aErr := s.store.ApplyAddressChangeToOrder(ctx, store.ApplyAddressChangeParams{
			ChangeID:                    ch.ID,
			OrderID:                     ord.ID,
			ClaimToken:                  ch.ClaimToken,
			LeaseDuration:               s.addrChangeLease(),
			PendingPaymentID:            pay.GetPaymentId(),
			PendingPaymentQRURL:         pay.GetQrUrl(),
			PendingPaymentQRCode:        pay.GetQrCode(),
			PendingPaymentPayURL:        pay.GetPayUrl(),
			PendingPaymentFeeVND:        newPaymentFeeVND,
			PendingGroupTotalPayableVND: &groupTotalPayable,
			Now:                         s.nowFn(),
		})
		if aErr != nil {
			return mapStoreError(aErr)
		}
		if applyRes.EmittedOutbox {
			s.notifyOutbox()
		}
		if applyRes.Aborted {
			cancelCtx, cCancel := detachedCompensationContext(ctx, s.cfg.GRPCCallTimeout)
			_, _ = s.clients.Payment.CancelPayment(cancelCtx, &paymentv1.CancelPaymentRequest{
				PaymentId:    pay.GetPaymentId(),
				OrderGroupId: fallbackStr(ord.CheckoutGroupID, ord.ID),
				Reason:       "Address update aborted after order left PENDING state",
			})
			cCancel()
			return abortedAddressChangeError(applyRes.Change)
		}
		finalResp = s.buildUpdateOrderAddressResponse(applyRes.Change, applyRes.Order, caller)
		return nil
	}

	if gid := strings.TrimSpace(ord.CheckoutGroupID); gid != "" {
		runErr = s.store.WithCheckoutGroupRetryLock(ctx, gid, lockWork)
	} else {
		runErr = lockWork()
	}
	if runErr != nil {
		return nil, runErr
	}
	return finalResp, nil
}

// initiatePrepaidAddressSurcharge creates the additional shipping-fee payment for an already-paid online
// order (VIETQR/ZALOPAY), preserving the old shipping address until payment.succeeded arrives (UC-B26).
func (s *OrderService) initiatePrepaidAddressSurcharge(
	ctx context.Context,
	ch db.OrderAddressChange,
	ord db.Order,
	caller callerIdentity,
) (*orderv1.UpdateOrderAddressResponse, error) {
	abortIntent := func(code, msg string) {
		relCtx, cancel := detachedCompensationContext(ctx, s.cfg.GRPCCallTimeout)
		defer cancel()
		_, _ = s.store.AdvanceAddressChangeState(relCtx, store.AddressChangeProgressUpdate{
			ID:                 ch.ID,
			ExpectedClaimToken: ch.ClaimToken,
			State:              store.AddressChangeStateAborted,
			AbortCode:          code,
			LastError:          msg,
			ClaimedUntil:       nil,
			ClaimToken:         "",
			Now:                s.nowFn(),
		})
	}

	payMethod, err := paymentProtoMethod(ord.PaymentMethod)
	if err != nil {
		abortIntent("ADDRESS_UPDATE_NOT_ALLOWED", err.Error())
		return nil, err
	}
	now := s.nowFn()
	expiry := addressSurchargeDefaultExpiry
	if s.methodConfigs != nil {
		if cfg, cErr := s.methodConfigs.GetPaymentMethodConfig(clients.WithInternalAdminContext(ctx), ord.PaymentMethod); cErr == nil && cfg != nil && cfg.ExpiryMinutes > 0 {
			expiry = time.Duration(cfg.ExpiryMinutes) * time.Minute
		}
	}
	expAt := now.Add(expiry)
	surchargeRef := addressSurchargeRefPrefix + ch.ID

	payResp, pErr := s.clients.Payment.CreatePayment(clients.WithInternalAdminContext(ctx), &paymentv1.CreatePaymentRequest{
		OrderGroupId:   surchargeRef,
		OrderId:        surchargeRef,
		UserId:         caller.UserID,
		AmountVnd:      ch.SurchargeAmountVND,
		Method:         payMethod,
		IdempotencyKey: surchargeRef,
		ExpiresAt:      timestamppb.New(expAt),
		ShopAllocations: []*paymentv1.ShopAllocation{
			{
				OrderId:             surchargeRef,
				OrderCode:           ord.OrderCode,
				ShopId:              ord.ShopID,
				SubtotalVnd:         0,
				CommissionVnd:       0,
				ShippingFeeVnd:      ch.SurchargeAmountVND,
				PlatformDiscountVnd: 0,
				SalesChannel:        effectiveSalesChannel(ord.SalesChannel),
				StorefrontShopId:    ord.StorefrontShopID,
			},
		},
		SalesChannel:     effectiveSalesChannel(ord.SalesChannel),
		StorefrontShopId: ord.StorefrontShopID,
	})
	if pErr != nil {
		abortIntent(extractAddressAbortCode(pErr, "ADDRESS_SURCHARGE_PAYMENT_FAILED"), status.Convert(pErr).Message())
		return nil, wrapDownstreamError("create address surcharge payment", pErr)
	}
	pay := payResp.GetPayment()
	if pay == nil || strings.TrimSpace(pay.GetPaymentId()) == "" {
		abortIntent("ADDRESS_SURCHARGE_PAYMENT_FAILED", "payment service returned empty surcharge payment")
		return nil, status.Error(codes.Internal, "payment service returned empty surcharge payment")
	}

	payExp := expAt
	if pay.GetExpiresAt() != nil {
		payExp = pay.GetExpiresAt().AsTime().UTC()
	}
	savedCh, sErr := s.store.SaveAddressChangeSurchargePayment(ctx, store.SaveAddressChangeSurchargeParams{
		ChangeID:                 ch.ID,
		OrderID:                  ord.ID,
		ExpectedClaimToken:       ch.ClaimToken,
		SurchargePaymentID:       pay.GetPaymentId(),
		SurchargePaymentMethod:   ord.PaymentMethod,
		SurchargeQRURL:           pay.GetQrUrl(),
		SurchargeQRCode:          pay.GetQrCode(),
		SurchargePayURL:          pay.GetPayUrl(),
		SurchargeExpiresAt:       &payExp,
		SetOrderPendingPaymentID: true,
		ReleaseLease:             true,
		Now:                      s.nowFn(),
	})
	if sErr != nil {
		return nil, mapStoreError(sErr)
	}

	agg, err := s.store.GetOrderWithDetails(ctx, ord.ID)
	if err != nil {
		return nil, mapStoreError(err)
	}
	return s.buildUpdateOrderAddressResponse(*savedCh, agg, caller), nil
}

// reconcileAwaitingSurchargeChange handles watchdog recovery for AWAITING_SURCHARGE_PAYMENT intents
// that either crashed before persisting surcharge_payment_id or reached surcharge_expires_at (UC-B26).
func (s *OrderService) reconcileAwaitingSurchargeChange(ctx context.Context, ch db.OrderAddressChange) (db.OrderAddressChange, bool, error) {
	claimToken := ch.ClaimToken
	abortWith := func(code, msg string) (db.OrderAddressChange, bool, error) {
		aborted, err := s.store.AdvanceAddressChangeState(ctx, store.AddressChangeProgressUpdate{
			ID:                 ch.ID,
			ExpectedClaimToken: claimToken,
			State:              store.AddressChangeStateAborted,
			AbortCode:          code,
			LastError:          msg,
			ClaimedUntil:       nil,
			ClaimToken:         "",
			Now:                s.nowFn(),
		})
		if err != nil {
			return ch, false, err
		}
		return *aborted, false, abortedAddressChangeError(*aborted)
	}

	pid := strings.TrimSpace(ch.SurchargePaymentID)
	if pid == "" {
		return abortWith("ADDRESS_SURCHARGE_PAYMENT_FAILED", "surcharge payment was not initialized")
	}
	if s.clients.Payment == nil {
		s.releaseAddressChangeRetry(ctx, ch, "payment service unavailable")
		return ch, false, status.Error(codes.Unavailable, "payment service unavailable")
	}

	payCtx, cancel, leaseErr := s.prepareAddressChangeRPCContext(ctx, &ch)
	if leaseErr != nil {
		return ch, false, leaseErr
	}
	payResp, err := s.clients.Payment.GetPayment(payCtx, &paymentv1.GetPaymentRequest{PaymentId: pid})
	cancel()
	if err != nil {
		if status.Code(err) == codes.NotFound {
			return abortWith("ADDRESS_SURCHARGE_EXPIRED", "surcharge payment not found")
		}
		s.releaseAddressChangeRetry(ctx, ch, err.Error())
		return ch, false, err
	}

	switch payResp.GetPayment().GetStatus() {
	case paymentv1.PaymentStatus_PAYMENT_STATUS_SUCCEEDED:
		nextLease := s.nowFn().Add(s.addrChangeLease())
		upd, uErr := s.store.AdvanceAddressChangeState(ctx, store.AddressChangeProgressUpdate{
			ID:                 ch.ID,
			ExpectedClaimToken: claimToken,
			State:              store.AddressChangeStateOpen,
			SurchargePaid:      true,
			ClaimedUntil:       &nextLease,
			ClaimToken:         claimToken,
			Now:                s.nowFn(),
		})
		if uErr != nil {
			return ch, false, uErr
		}
		return *upd, true, nil
	case paymentv1.PaymentStatus_PAYMENT_STATUS_PENDING:
		// Expired while still pending: cancel at payment service (best-effort) and abort intent.
		cancelCtx, cCancel := detachedCompensationContext(ctx, s.cfg.GRPCCallTimeout)
		_, _ = s.clients.Payment.CancelPayment(cancelCtx, &paymentv1.CancelPaymentRequest{
			PaymentId:    pid,
			OrderGroupId: addressSurchargeRefPrefix + ch.ID,
			Reason:       "Address change surcharge payment expired",
		})
		cCancel()
		return abortWith("ADDRESS_SURCHARGE_EXPIRED", "surcharge payment expired")
	default:
		return abortWith("ADDRESS_SURCHARGE_EXPIRED", "surcharge payment did not succeed")
	}
}

// handleAddressChangeSurchargePaymentResult processes payment.succeeded/failed/expired for a prepaid
// address-change surcharge payment (UC-B26).
func (s *OrderService) handleAddressChangeSurchargePaymentResult(ctx context.Context, ch db.OrderAddressChange, in PaymentResultInput) error {
	switch in.Status {
	case orderv1.PaymentResultStatus_PAYMENT_RESULT_STATUS_SUCCEEDED:
		if ch.State == store.AddressChangeStateCompleted {
			return nil
		}
		if ch.State == store.AddressChangeStateAborted {
			return s.handleLatePaidAbortedSurcharge(ctx, ch, in.PaymentID)
		}
		claimToken := "surcharge:" + uuid.NewString()
		claimed, err := s.store.ClaimOrderAddressChangeByID(ctx, ch.ID, claimToken, s.nowFn(), s.addrChangeLease())
		if err != nil {
			if errors.Is(err, store.ErrAddressChangeLostLease) {
				// Re-check terminal state in case another worker just finished.
				if latest, gErr := s.store.GetOrderAddressChangeByID(ctx, ch.ID); gErr == nil {
					if latest.State == store.AddressChangeStateCompleted {
						return nil
					}
					if latest.State == store.AddressChangeStateAborted {
						return s.handleLatePaidAbortedSurcharge(ctx, *latest, in.PaymentID)
					}
				}
				return fmt.Errorf("address change %s currently leased; retry event", ch.ID)
			}
			return err
		}
		nextLease := s.nowFn().Add(s.addrChangeLease())
		nextState := claimed.State
		if nextState == store.AddressChangeStateAwaitingSurcharge {
			nextState = store.AddressChangeStateOpen
		}
		upd, err := s.store.AdvanceAddressChangeState(ctx, store.AddressChangeProgressUpdate{
			ID:                     claimed.ID,
			ExpectedClaimToken:     claimToken,
			State:                  nextState,
			ShipmentCancelled:      claimed.ShipmentCancelled,
			ShipmentUpdatedInPlace: claimed.ShipmentUpdatedInPlace,
			CODAdjusted:            claimed.CODAdjusted,
			SurchargePaid:          true,
			SurchargePaymentID:     strings.TrimSpace(in.PaymentID),
			ShipmentRecreated:      claimed.ShipmentRecreated,
			ShipmentQueued:         claimed.ShipmentQueued,
			ShipmentJobID:          claimed.ShipmentJobID,
			NewTrackingCode:        claimed.NewTrackingCode,
			OutboxEmitted:          claimed.OutboxEmitted,
			ClaimedUntil:           &nextLease,
			ClaimToken:             claimToken,
			Now:                    s.nowFn(),
		})
		if err != nil {
			return err
		}
		finalCh, _, driveErr := s.driveAddressChange(ctx, *upd, nil)
		if driveErr != nil {
			if store.IsAddressChangeTerminal(finalCh.State) {
				// Terminal abort already triggered best-effort surcharge refund inside driveAddressChange.
				return nil
			}
			return driveErr
		}
		return nil

	case orderv1.PaymentResultStatus_PAYMENT_RESULT_STATUS_FAILED,
		orderv1.PaymentResultStatus_PAYMENT_RESULT_STATUS_EXPIRED:
		if store.IsAddressChangeTerminal(ch.State) || ch.SurchargePaid {
			return nil
		}
		if ch.State != store.AddressChangeStateAwaitingSurcharge {
			return nil
		}
		claimToken := "surcharge-fail:" + uuid.NewString()
		claimed, err := s.store.ClaimOrderAddressChangeByID(ctx, ch.ID, claimToken, s.nowFn(), s.addrChangeLease())
		if err != nil {
			if errors.Is(err, store.ErrAddressChangeLostLease) {
				return nil
			}
			return err
		}
		if claimed.State != store.AddressChangeStateAwaitingSurcharge || claimed.SurchargePaid {
			return nil
		}
		abortCode := "ADDRESS_SURCHARGE_PAYMENT_FAILED"
		if in.Status == orderv1.PaymentResultStatus_PAYMENT_RESULT_STATUS_EXPIRED {
			abortCode = "ADDRESS_SURCHARGE_EXPIRED"
		}
		_, err = s.store.AdvanceAddressChangeState(ctx, store.AddressChangeProgressUpdate{
			ID:                 claimed.ID,
			ExpectedClaimToken: claimToken,
			State:              store.AddressChangeStateAborted,
			AbortCode:          abortCode,
			LastError:          fallbackStr(in.Reason, "surcharge payment failed or expired"),
			ClaimedUntil:       nil,
			ClaimToken:         "",
			Now:                s.nowFn(),
		})
		return err
	default:
		return nil
	}
}

const maxAbortedSurchargeFailedKeyProbes = 16

func addressSurchargeRefundIdempotencyKey(changeID string, attempt int32) string {
	if attempt <= 0 {
		return "address-surcharge-refund:" + changeID
	}
	return fmt.Sprintf("address-surcharge-refund:%s:r%d", changeID, attempt)
}

type abortedSurchargeRefundInspection struct {
	CommittedVND       int64
	HasPendingApproval bool
	NextAttempt        int32
}

var errAbortedSurchargeRefundPendingApproval = errors.New("aborted address surcharge refund is pending checker approval")

// inspectAbortedSurchargeRefunds queries PaymentService.ListRefunds for an aborted prepaid
// address-change surcharge ref, returning:
//   - CommittedVND: total committed (non-FAILED, non-REJECTED, non-PENDING_APPROVAL) escrow-affecting,
//     non-late refunds against pid/surchargeRef (S1-03: PENDING_APPROVAL is never counted as committed);
//   - HasPendingApproval: true if any PENDING_APPROVAL refund exists for pid/surchargeRef so caller waits;
//   - NextAttempt: the smallest retry attempt >= 0 whose deterministic idempotency key
//     (`address-surcharge-refund:<ch>[:r<n>]`) is not already bound to a FAILED/REJECTED refund.
func (s *OrderService) inspectAbortedSurchargeRefunds(
	ctx context.Context,
	pid, surchargeRef, changeID string,
) (abortedSurchargeRefundInspection, error) {
	var out abortedSurchargeRefundInspection
	if s.clients.Payment == nil {
		return out, status.Error(codes.Unavailable, "payment service unavailable")
	}
	seen := make(map[string]struct{})
	failedKeys := make(map[string]struct{})
	const pageSize int32 = 100
	for page := int32(1); ; page++ {
		var resp *paymentv1.ListRefundsResponse
		if callErr := clients.RetryIdempotent(ctx, 3, func(c context.Context) error {
			r, lErr := s.clients.Payment.ListRefunds(c, &paymentv1.ListRefundsRequest{
				OrderId:  surchargeRef,
				Page:     page,
				PageSize: pageSize,
			})
			if lErr != nil {
				return lErr
			}
			resp = r
			return nil
		}); callErr != nil {
			return out, fmt.Errorf("ListRefunds(order_id=%s, page=%d): %w", surchargeRef, page, callErr)
		}
		refunds := resp.GetRefunds()
		for _, r := range refunds {
			if r == nil || r.GetIsLatePayment() {
				continue
			}
			if r.AffectsEscrow != nil && !r.GetAffectsEscrow() {
				continue
			}
			if rpid := strings.TrimSpace(r.GetPaymentId()); pid != "" && rpid != "" && rpid != pid {
				continue
			}
			dedupKey := strings.TrimSpace(r.GetRefundId())
			if dedupKey == "" {
				dedupKey = strings.TrimSpace(r.GetPaymentId()) + ":" + strings.TrimSpace(r.GetIdempotencyKey())
			}
			if _, dup := seen[dedupKey]; dup {
				continue
			}
			seen[dedupKey] = struct{}{}
			st := r.GetStatus()
			if st == paymentv1.RefundStatus_REFUND_STATUS_FAILED || st == paymentv1.RefundStatus_REFUND_STATUS_REJECTED {
				if key := strings.TrimSpace(r.GetIdempotencyKey()); key != "" {
					failedKeys[key] = struct{}{}
				}
				continue
			}
			if st == paymentv1.RefundStatus_REFUND_STATUS_PENDING_APPROVAL {
				out.HasPendingApproval = true
				continue
			}
			if r.GetAmountVnd() > 0 {
				out.CommittedVND += r.GetAmountVnd()
			}
		}
		if len(refunds) == 0 || int64(page)*int64(pageSize) >= resp.GetTotal() {
			break
		}
	}
	for {
		key := addressSurchargeRefundIdempotencyKey(changeID, out.NextAttempt)
		if _, failed := failedKeys[key]; !failed {
			break
		}
		out.NextAttempt++
	}
	return out, nil
}

func (s *OrderService) refundAddressChangeSurcharge(ctx context.Context, ch db.OrderAddressChange, reason string) error {
	pid := strings.TrimSpace(ch.SurchargePaymentID)
	if pid == "" || ch.SurchargeAmountVND <= 0 {
		return nil
	}
	if s.clients.Payment == nil {
		return status.Error(codes.Unavailable, "payment service unavailable")
	}
	compCtx, cancel := detachedCompensationContext(ctx, s.cfg.GRPCCallTimeout)
	defer cancel()
	surchargeRef := addressSurchargeRefPrefix + ch.ID

	// On the first attempt (ch.Attempts == 0), invoke CreateRefund directly with the legacy base key
	// `address-surcharge-refund:<ch_id>` (preserving T27i single-call replay semantics).
	// On retries (ch.Attempts > 0), consult authoritative ListRefunds first so:
	//  - if a prior attempt already committed a non-FAILED, non-PENDING_APPROVAL refund (or CSKH
	//    manually refunded it), we close cleanly without duplicate refunds;
	//  - if a PENDING_APPROVAL refund exists, we wait without creating duplicates or marking done (S1-03);
	//  - if the previous key is permanently bound to a FAILED/REJECTED refund in payment_db,
	//    we advance to the next unused `:r<n>` idempotency key (R2-ord-03).
	var attempt int32
	if ch.Attempts > 0 {
		insp, lErr := s.inspectAbortedSurchargeRefunds(compCtx, pid, surchargeRef, ch.ID)
		if lErr != nil {
			return lErr
		}
		if insp.CommittedVND >= ch.SurchargeAmountVND {
			return nil
		}
		if insp.HasPendingApproval {
			return fmt.Errorf("%w: change %s (payment %s)", errAbortedSurchargeRefundPendingApproval, ch.ID, pid)
		}
		attempt = insp.NextAttempt
	}

	for probe := 0; probe < maxAbortedSurchargeFailedKeyProbes; probe++ {
		idemKey := addressSurchargeRefundIdempotencyKey(ch.ID, attempt)
		var resp *paymentv1.CreateRefundResponse
		err := clients.RetryIdempotent(compCtx, 3, func(c context.Context) error {
			r, cErr := s.clients.Payment.CreateRefund(c, &paymentv1.CreateRefundRequest{
				PaymentId:              pid,
				OrderId:                surchargeRef,
				AmountVnd:              ch.SurchargeAmountVND,
				Reason:                 reason,
				IdempotencyKey:         idemKey,
				RequireApprovalIfLarge: false,
			})
			if cErr != nil {
				return cErr
			}
			resp = r
			return nil
		})
		if err != nil {
			if isRefundExceedsPaidErr(err) {
				if insp, lErr := s.inspectAbortedSurchargeRefunds(compCtx, pid, surchargeRef, ch.ID); lErr == nil {
					if insp.CommittedVND >= ch.SurchargeAmountVND {
						return nil
					}
					if insp.HasPendingApproval {
						return fmt.Errorf("%w: change %s (payment %s)", errAbortedSurchargeRefundPendingApproval, ch.ID, pid)
					}
				}
			}
			return err
		}

		st := paymentv1.RefundStatus_REFUND_STATUS_UNSPECIFIED
		if ref := resp.GetRefund(); ref != nil {
			st = ref.GetStatus()
		}
		if st == paymentv1.RefundStatus_REFUND_STATUS_PENDING_APPROVAL {
			return fmt.Errorf("%w: change %s (payment %s, key %s)", errAbortedSurchargeRefundPendingApproval, ch.ID, pid, idemKey)
		}
		if st != paymentv1.RefundStatus_REFUND_STATUS_FAILED && st != paymentv1.RefundStatus_REFUND_STATUS_REJECTED {
			return nil
		}
		// If payment replayed an already-existing FAILED/REJECTED refund under this key (e.g. legacy
		// row or minimal mock without ListRefunds), advance to `:r<n>` immediately; otherwise a
		// brand-new CreateRefund just failed now, so return an error for watchdog backoff retry.
		if resp.GetAlreadyExisted() {
			attempt++
			continue
		}
		return fmt.Errorf("CreateRefund for aborted address surcharge %s (payment %s, key %s) returned %s status",
			ch.ID, pid, idemKey, st.String())
	}
	return fmt.Errorf("CreateRefund for aborted address surcharge %s (payment %s) exhausted %d failed-key probes",
		ch.ID, pid, maxAbortedSurchargeFailedKeyProbes)
}

// tryRefundAbortedAddressSurcharge attempts an immediate idempotent refund of an aborted-but-paid
// prepaid surcharge, marking surcharge_refund_done=true on success and scheduling durable watchdog
// backoff retry on transient failure (T27b P1-1).
func (s *OrderService) tryRefundAbortedAddressSurcharge(ctx context.Context, ch db.OrderAddressChange, reason string) error {
	if ch.SurchargeRefundDone || !ch.SurchargePaid || strings.TrimSpace(ch.SurchargePaymentID) == "" || ch.SurchargeAmountVND <= 0 {
		return nil
	}
	if err := s.refundAddressChangeSurcharge(ctx, ch, reason); err != nil {
		s.logger.ErrorContext(ctx, "failed to refund prepaid address-change surcharge after abort; watchdog will retry",
			"change_id", ch.ID, "order_id", ch.OrderID, "payment_id", ch.SurchargePaymentID, "amount_vnd", ch.SurchargeAmountVND, "error", err)
		s.releaseAddressChangeRetry(ctx, ch, "aborted surcharge refund failed: "+err.Error())
		return err
	}
	doneCtx, cancel := detachedCompensationContext(ctx, s.cfg.GRPCCallTimeout)
	defer cancel()
	if mErr := s.store.MarkAddressChangeSurchargeRefundDone(doneCtx, ch.ID, ch.ClaimToken, s.nowFn()); mErr != nil {
		s.logger.WarnContext(ctx, "failed to mark aborted surcharge refund done; watchdog retry is idempotent",
			"change_id", ch.ID, "order_id", ch.OrderID, "error", mErr)
	}
	return nil
}

// handleLatePaidAbortedSurcharge records surcharge_paid=true (and persists surcharge_payment_id
// if missing after a pre-save crash — T27d P2-1) on an already-ABORTED change before attempting
// the refund so both NATS retry and ScanPendingAddressChanges back it up (T27b P1-1).
func (s *OrderService) handleLatePaidAbortedSurcharge(ctx context.Context, ch db.OrderAddressChange, paymentID string) error {
	if ch.SurchargeRefundDone {
		return nil
	}
	markCtx, cancel := detachedCompensationContext(ctx, s.cfg.GRPCCallTimeout)
	defer cancel()
	updated, err := s.store.MarkAbortedAddressChangeSurchargePaid(markCtx, ch.ID, strings.TrimSpace(paymentID), s.nowFn())
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return nil
		}
		return err
	}
	if updated.SurchargeRefundDone {
		return nil
	}
	return s.tryRefundAbortedAddressSurcharge(ctx, *updated, "Late payment succeeded for aborted address-change surcharge")
}

func surchargeRefsFromChanges(changes []db.OrderAddressChange) []string {
	if len(changes) == 0 {
		return nil
	}
	refs := make([]string, 0, len(changes))
	seen := make(map[string]struct{}, len(changes))
	for _, ch := range changes {
		if !store.IsAppliedPaidAddressSurcharge(ch) {
			continue
		}
		ref := addressSurchargeRefPrefix + ch.ID
		if _, dup := seen[ref]; dup {
			continue
		}
		seen[ref] = struct{}{}
		refs = append(refs, ref)
	}
	if len(refs) == 0 {
		return nil
	}
	return refs
}

func (s *OrderService) listAppliedPaidSurchargeRefs(ctx context.Context, orderID string) ([]string, error) {
	changes, err := s.store.ListAppliedPaidAddressSurchargesByOrderID(ctx, orderID)
	if err != nil {
		return nil, err
	}
	return surchargeRefsFromChanges(changes), nil
}

func (s *OrderService) isAppliedPaidSurchargePayment(ctx context.Context, orderID, paymentID string) (bool, error) {
	pid := strings.TrimSpace(paymentID)
	if pid == "" {
		return false, nil
	}
	ch, err := s.store.GetOrderAddressChangeBySurchargePaymentID(ctx, pid)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return false, nil
		}
		return false, err
	}
	return ch != nil && ch.OrderID == orderID && store.IsAppliedPaidAddressSurcharge(*ch), nil
}

// resolveOrderIDFromRefundRef maps a surcharge order_id ("address-surcharge:<ch_id>") back to its
// real order ID when the surcharge was applied to the order. Returns ("", false, nil) for
// aborted/unapplied surcharges so callers skip order-level financial side effects.
func (s *OrderService) resolveOrderIDFromRefundRef(ctx context.Context, orderID, paymentID string) (string, bool, error) {
	oid := strings.TrimSpace(orderID)
	if !strings.HasPrefix(oid, addressSurchargeRefPrefix) {
		return oid, oid != "", nil
	}
	chID := strings.TrimPrefix(oid, addressSurchargeRefPrefix)
	ch, err := s.store.GetOrderAddressChangeByID(ctx, chID)
	if err != nil {
		if !errors.Is(err, store.ErrNotFound) {
			return "", false, err
		}
		if pid := strings.TrimSpace(paymentID); pid != "" {
			ch, err = s.store.GetOrderAddressChangeBySurchargePaymentID(ctx, pid)
		}
	}
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return "", false, nil
		}
		return "", false, err
	}
	if ch == nil || !store.IsAppliedPaidAddressSurcharge(*ch) {
		return "", false, nil
	}
	return ch.OrderID, true, nil
}

func (s *OrderService) resolveOrderIDFromRefundPayload(ctx context.Context, payload events.PaymentRefundedPayload) (string, bool, error) {
	return s.resolveOrderIDFromRefundRef(ctx, payload.OrderID, payload.PaymentID)
}

type committedOrderRefunds struct {
	ByPayment                map[string]int64
	SettledByPayment         map[string]int64
	UnsettledByPayment       map[string]int64
	PendingApprovalByPayment map[string]int64
	ByIdemKey                map[string]*paymentv1.Refund
}

func protoRefundStatusToLegState(st paymentv1.RefundStatus) (string, bool) {
	switch st {
	case paymentv1.RefundStatus_REFUND_STATUS_PENDING_APPROVAL:
		return "PENDING_APPROVAL", false
	case paymentv1.RefundStatus_REFUND_STATUS_PENDING:
		return "PENDING", false
	case paymentv1.RefundStatus_REFUND_STATUS_MANUAL_REVIEW:
		return "MANUAL_REVIEW", false
	case paymentv1.RefundStatus_REFUND_STATUS_FAILED:
		return "FAILED", false
	case paymentv1.RefundStatus_REFUND_STATUS_REJECTED:
		return "REJECTED", false
	default:
		// REFUND_STATUS_DONE or UNSPECIFIED (minimal unit mocks).
		return "DONE", true
	}
}

// fetchCommittedRefundsForOrder queries PaymentService.ListRefunds authoritatively for the primary
// order_id and every applied paid surcharge ref (`address-surcharge:<ch_id>`), counting all
// non-FAILED, non-REJECTED, escrow-affecting, non-late refunds (including PENDING/MANUAL_REVIEW)
// so per-payment remaining caps match payment_db exactly (T27b Item B / P0-1). Fails closed on error.
func (s *OrderService) fetchCommittedRefundsForOrder(
	ctx context.Context,
	ord db.Order,
	appliedSurcharges []db.OrderAddressChange,
) (*committedOrderRefunds, error) {
	if s.clients.Payment == nil {
		return nil, status.Error(codes.Unavailable, "payment client is not configured")
	}
	out := &committedOrderRefunds{
		ByPayment:                make(map[string]int64),
		SettledByPayment:         make(map[string]int64),
		UnsettledByPayment:       make(map[string]int64),
		PendingApprovalByPayment: make(map[string]int64),
		ByIdemKey:                make(map[string]*paymentv1.Refund),
	}
	seen := make(map[string]struct{})
	queryOrderIDs := make([]string, 0, 1+len(appliedSurcharges))
	if oid := strings.TrimSpace(ord.ID); oid != "" {
		queryOrderIDs = append(queryOrderIDs, oid)
	}
	for _, ch := range appliedSurcharges {
		if !store.IsAppliedPaidAddressSurcharge(ch) {
			continue
		}
		queryOrderIDs = append(queryOrderIDs, addressSurchargeRefPrefix+ch.ID)
	}

	const pageSize int32 = 100
	for _, qOrderID := range queryOrderIDs {
		for page := int32(1); ; page++ {
			var resp *paymentv1.ListRefundsResponse
			if err := clients.RetryIdempotent(ctx, 3, func(c context.Context) error {
				r, callErr := s.clients.Payment.ListRefunds(c, &paymentv1.ListRefundsRequest{
					OrderId:  qOrderID,
					Page:     page,
					PageSize: pageSize,
				})
				if callErr != nil {
					return callErr
				}
				resp = r
				return nil
			}); err != nil {
				return nil, fmt.Errorf("ListRefunds(order_id=%s, page=%d): %w", qOrderID, page, err)
			}
			refunds := resp.GetRefunds()
			for _, r := range refunds {
				if r == nil || r.GetIsLatePayment() {
					continue
				}
				if r.AffectsEscrow != nil && !r.GetAffectsEscrow() {
					continue
				}
				st := r.GetStatus()
				if st == paymentv1.RefundStatus_REFUND_STATUS_FAILED || st == paymentv1.RefundStatus_REFUND_STATUS_REJECTED {
					continue
				}
				dedupKey := strings.TrimSpace(r.GetRefundId())
				if dedupKey == "" {
					dedupKey = strings.TrimSpace(r.GetPaymentId()) + ":" + strings.TrimSpace(r.GetIdempotencyKey())
				}
				if _, dup := seen[dedupKey]; dup {
					continue
				}
				seen[dedupKey] = struct{}{}

				if key := strings.TrimSpace(r.GetIdempotencyKey()); key != "" {
					out.ByIdemKey[key] = r
				}
				// Matches payment_db's cap query: pending, manual_review, and completed/done consume cap.
				// Track settled (DONE), unsettled (PENDING/MANUAL_REVIEW), and PENDING_APPROVAL separately
				// so return planning waits on any in-flight external refund (R2-ord-02 / S1-01).
				if r.GetAmountVnd() > 0 {
					pid := strings.TrimSpace(r.GetPaymentId())
					if pid != "" {
						if st == paymentv1.RefundStatus_REFUND_STATUS_PENDING_APPROVAL {
							out.PendingApprovalByPayment[pid] += r.GetAmountVnd()
						} else {
							out.ByPayment[pid] += r.GetAmountVnd()
							if st == paymentv1.RefundStatus_REFUND_STATUS_PENDING || st == paymentv1.RefundStatus_REFUND_STATUS_MANUAL_REVIEW {
								out.UnsettledByPayment[pid] += r.GetAmountVnd()
							} else {
								out.SettledByPayment[pid] += r.GetAmountVnd()
							}
						}
					}
				}
			}
			if len(refunds) == 0 || int64(page)*int64(pageSize) >= resp.GetTotal() {
				break
			}
		}
	}
	return out, nil
}

// planFrozenOrderRefundLegs computes the exact frozen per-payment refund legs for an order from
// authoritative ListRefunds balances (when applied surcharges exist) without ever guessing from
// aggregate orders.refunded_vnd or payments.status (T27b Item B / P0-1 / P1-4).
func planFrozenOrderRefundLegs(
	ord db.Order,
	surcharges []db.OrderAddressChange,
	targetRefundVND int64,
	primaryIdemKey string,
	committed *committedOrderRefunds,
) []store.RefundLeg {
	if targetRefundVND <= 0 {
		return nil
	}
	applied := make([]db.OrderAddressChange, 0, len(surcharges))
	var totalSurchargeVND int64
	for _, ch := range surcharges {
		if !store.IsAppliedPaidAddressSurcharge(ch) {
			continue
		}
		applied = append(applied, ch)
		totalSurchargeVND += ch.SurchargeAmountVND
	}
	if len(applied) == 0 {
		pid := strings.TrimSpace(ord.PaymentID)
		if pid == "" {
			return nil
		}
		maxRem := maxInt64(0, ord.TotalPayableVND-ord.RefundedVND)
		if committed != nil && committed.ByPayment != nil {
			maxRem = min(maxRem, maxInt64(0, ord.TotalPayableVND-committed.ByPayment[pid]))
		}
		amt := min(targetRefundVND, maxRem)
		if amt <= 0 {
			return nil
		}
		return []store.RefundLeg{
			{
				PaymentID:      pid,
				OrderID:        ord.ID,
				AmountVND:      amt,
				IdempotencyKey: primaryIdemKey,
				IsSurcharge:    false,
			},
		}
	}

	committedByPayment := map[string]int64{}
	if committed != nil && committed.ByPayment != nil {
		committedByPayment = committed.ByPayment
	}

	primaryCap := maxInt64(0, ord.TotalPayableVND-totalSurchargeVND)
	primaryPID := strings.TrimSpace(ord.PaymentID)
	primaryAvail := maxInt64(0, primaryCap-committedByPayment[primaryPID])

	need := targetRefundVND
	legs := make([]store.RefundLeg, 0, 1+len(applied))
	if need > 0 && primaryAvail > 0 && primaryPID != "" {
		amt := min(need, primaryAvail)
		legs = append(legs, store.RefundLeg{
			PaymentID:      primaryPID,
			OrderID:        ord.ID,
			AmountVND:      amt,
			IdempotencyKey: primaryIdemKey,
			IsSurcharge:    false,
		})
		need -= amt
	}
	for _, ch := range applied {
		if need <= 0 {
			break
		}
		surPID := strings.TrimSpace(ch.SurchargePaymentID)
		if surPID == "" {
			continue
		}
		avail := maxInt64(0, ch.SurchargeAmountVND-committedByPayment[surPID])
		if avail <= 0 {
			continue
		}
		amt := min(need, avail)
		legs = append(legs, store.RefundLeg{
			PaymentID:      surPID,
			OrderID:        addressSurchargeRefPrefix + ch.ID,
			AmountVND:      amt,
			IdempotencyKey: primaryIdemKey + ":" + surPID,
			IsSurcharge:    true,
		})
		need -= amt
	}
	return legs
}

func isRefundExceedsPaidErr(err error) bool {
	if err == nil {
		return false
	}
	st, ok := status.FromError(err)
	if !ok || st.Code() != codes.FailedPrecondition {
		return false
	}
	msg := strings.ToLower(st.Message())
	return strings.Contains(msg, "refund_exceeds_paid") ||
		strings.Contains(msg, "refundexceedspaid") ||
		strings.Contains(msg, "refund exceeds paid")
}

// recomputeUncreatedLegAmount checks authoritative ListRefunds state for an uncreated frozen leg
// that just hit RefundExceedsPaid or is being pre-checked under a BUYER return fee (T27d P1-1 / R2-ord-01).
// If the leg's idempotency_key already exists in payment_db, returns existingRefund without altering
// its amount; otherwise computes the reduced remaining cap clamped to [0, leg.AmountVND], both per-payment
// and against optional orderNetCapLimit (derived from computeReturnOrderNetCap for return legs).
func recomputeUncreatedLegAmount(
	ord db.Order,
	surcharges []db.OrderAddressChange,
	leg store.RefundLeg,
	committed *committedOrderRefunds,
	orderNetCapLimit *int64,
) (int64, *paymentv1.Refund) {
	if committed != nil && committed.ByIdemKey != nil {
		if existing, ok := committed.ByIdemKey[strings.TrimSpace(leg.IdempotencyKey)]; ok && existing != nil {
			return leg.AmountVND, existing
		}
	}
	var capVND int64
	if !leg.IsSurcharge {
		var totalSur int64
		for _, ch := range surcharges {
			if store.IsAppliedPaidAddressSurcharge(ch) {
				totalSur += ch.SurchargeAmountVND
			}
		}
		capVND = maxInt64(0, ord.TotalPayableVND-totalSur)
	} else {
		pid := strings.TrimSpace(leg.PaymentID)
		oid := strings.TrimSpace(leg.OrderID)
		for _, ch := range surcharges {
			if !store.IsAppliedPaidAddressSurcharge(ch) {
				continue
			}
			if (pid != "" && strings.TrimSpace(ch.SurchargePaymentID) == pid) ||
				(oid != "" && addressSurchargeRefPrefix+ch.ID == oid) {
				capVND = ch.SurchargeAmountVND
				break
			}
		}
	}
	var already int64
	if committed != nil && committed.ByPayment != nil {
		already = committed.ByPayment[strings.TrimSpace(leg.PaymentID)]
	}
	avail := maxInt64(0, capVND-already)
	out := min(leg.AmountVND, avail)
	if orderNetCapLimit != nil {
		out = min(out, maxInt64(0, *orderNetCapLimit))
	}
	return out, nil
}

func formatRefundLegReductionNote(leg store.RefundLeg, oldAmt, newAmt int64) string {
	if newAmt <= 0 {
		return fmt.Sprintf(
			"Điều chỉnh chân hoàn tiền cho thanh toán %s từ %d VND xuống 0 VND (đã hoàn hết hạn mức trước đó).",
			leg.PaymentID, oldAmt,
		)
	}
	return fmt.Sprintf(
		"Điều chỉnh chân hoàn tiền cho thanh toán %s từ %d VND xuống %d VND do đã có hoàn tiền khác trước đó.",
		leg.PaymentID, oldAmt, newAmt,
	)
}

// refundOrderWithFrozenLegs executes cancel or failed-delivery refund compensation using frozen
// persisted legs on orders.compensation_refund_legs_json so retries replay identical
// (payment_id, order_id, amount_vnd, idempotency_key) tuples with zero 409 conflicts (T27b P0-1B/C),
// while adjusting ONLY uncreated legs if a concurrent manual refund triggers RefundExceedsPaid (T27d P1-1).
func (s *OrderService) refundOrderWithFrozenLegs(
	ctx context.Context,
	ord db.Order,
	targetRefundVND int64,
	reason string,
	primaryIdemKey string,
) error {
	if s.clients.Payment == nil {
		return nil
	}
	// Reload latest order row so compensation_refund_legs_json reflects any legs already frozen on a prior attempt.
	if freshAgg, err := s.store.GetOrderWithDetails(ctx, ord.ID); err == nil && freshAgg != nil {
		ord = freshAgg.Order
	}

	var surcharges []db.OrderAddressChange
	surchargesLoaded := false
	loadSurcharges := func() ([]db.OrderAddressChange, error) {
		if surchargesLoaded {
			return surcharges, nil
		}
		list, err := s.store.ListAppliedPaidAddressSurchargesByOrderID(ctx, ord.ID)
		if err != nil {
			return nil, fmt.Errorf("list applied address surcharges for order %s: %w", ord.ID, err)
		}
		surcharges = list
		surchargesLoaded = true
		return surcharges, nil
	}

	legs := store.ParseRefundLegs(ord.CompensationRefundLegsJSON)
	hasPersistedLegs := len(legs) > 0
	if !hasPersistedLegs {
		if targetRefundVND <= 0 {
			return nil
		}
		surList, err := loadSurcharges()
		if err != nil {
			return err
		}
		var committed *committedOrderRefunds
		if len(surList) > 0 {
			committed, err = s.fetchCommittedRefundsForOrder(ctx, ord, surList)
			if err != nil {
				return fmt.Errorf("fetch committed refunds for order %s: %w", ord.ID, err)
			}
		}
		legs = planFrozenOrderRefundLegs(ord, surList, targetRefundVND, primaryIdemKey, committed)
		if len(legs) == 0 {
			return nil
		}
		if len(surList) > 0 {
			saved, sErr := s.store.SaveOrderCompensationRefundLegs(ctx, ord.ID, legs)
			if sErr != nil {
				return fmt.Errorf("persist frozen compensation refund legs for order %s: %w", ord.ID, sErr)
			}
			legs = saved
			hasPersistedLegs = true
		}
	}

	for i := 0; i < len(legs); i++ {
		leg := legs[i]
		st := strings.ToUpper(strings.TrimSpace(leg.Status))
		if leg.Settled || st == "DONE" || st == "PENDING" || st == "MANUAL_REVIEW" {
			continue
		}
		callCreate := func(reqLeg store.RefundLeg) (*paymentv1.Refund, error) {
			var out *paymentv1.Refund
			err := clients.RetryIdempotent(ctx, 3, func(c context.Context) error {
				resp, cErr := s.clients.Payment.CreateRefund(c, &paymentv1.CreateRefundRequest{
					PaymentId:      reqLeg.PaymentID,
					OrderId:        reqLeg.OrderID,
					AmountVnd:      reqLeg.AmountVND,
					Reason:         reason,
					IdempotencyKey: reqLeg.IdempotencyKey,
				})
				if cErr != nil {
					return cErr
				}
				out = resp.GetRefund()
				return nil
			})
			return out, err
		}

		refundObj, rErr := callCreate(leg)
		if rErr != nil {
			// T27d P1-1: Only an uncreated leg (RefundID == "" and key absent in ListRefunds)
			// may be recomputed when a concurrent manual refund caused RefundExceedsPaid.
			if isRefundExceedsPaidErr(rErr) && strings.TrimSpace(leg.RefundID) == "" {
				surList, sErr := loadSurcharges()
				if sErr != nil {
					return rErr
				}
				committed, fErr := s.fetchCommittedRefundsForOrder(ctx, ord, surList)
				if fErr != nil {
					return rErr
				}
				newAmt, existingRef := recomputeUncreatedLegAmount(ord, surList, leg, committed, nil)
				if existingRef != nil {
					refundObj = existingRef
					rErr = nil
				} else if newAmt < leg.AmountVND {
					oldAmt := leg.AmountVND
					note := formatRefundLegReductionNote(leg, oldAmt, newAmt)
					updatedLegs := make([]store.RefundLeg, 0, len(legs))
					for j, l := range legs {
						if j == i {
							if newAmt > 0 {
								l.AmountVND = newAmt
								updatedLegs = append(updatedLegs, l)
							}
							continue
						}
						updatedLegs = append(updatedLegs, l)
					}
					if hasPersistedLegs {
						reconciled, recErr := s.store.ReconcileOrderCompensationRefundLegs(ctx, ord.ID, updatedLegs, note)
						if recErr != nil {
							return fmt.Errorf("reconcile compensation refund legs for order %s: %w", ord.ID, recErr)
						}
						legs = reconciled
					} else {
						legs = updatedLegs
					}
					if newAmt <= 0 {
						i--
						continue
					}
					leg.AmountVND = newAmt
					refundObj, rErr = callCreate(leg)
				}
			}
			if rErr != nil {
				return rErr
			}
		}
		legSt := "DONE"
		legSettled := true
		if refundObj != nil {
			if refID := strings.TrimSpace(refundObj.GetRefundId()); refID != "" {
				leg.RefundID = refID
			}
			legSt, legSettled = protoRefundStatusToLegState(refundObj.GetStatus())
		}
		if legSt == "FAILED" {
			return fmt.Errorf("CreateRefund for order %s payment %s returned FAILED status", ord.ID, leg.PaymentID)
		}
		leg.Status = legSt
		leg.Settled = legSettled
		legs[i] = leg
		if hasPersistedLegs {
			if saved, sErr := s.store.SaveOrderCompensationRefundLegs(ctx, ord.ID, []store.RefundLeg{leg}); sErr != nil {
				s.logger.WarnContext(ctx, "failed to persist compensation refund leg progress; retry is idempotent",
					"order_id", ord.ID, "payment_id", leg.PaymentID, "idempotency_key", leg.IdempotencyKey, "error", sErr)
			} else {
				legs = saved
			}
		}
	}
	return nil
}
