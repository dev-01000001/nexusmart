package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/url"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	paymentv1 "github.com/nexusmart/core/gen/go/nexusmart/payment/v1"
	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	shippingv1 "github.com/nexusmart/core/gen/go/nexusmart/shipping/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/order/internal/clients"
	"github.com/nexusmart/core/services/order/internal/db"
	"github.com/nexusmart/core/services/order/internal/events"
	"github.com/nexusmart/core/services/order/internal/statemachine"
	"github.com/nexusmart/core/services/order/internal/store"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

const (
	maxEvidenceURLs             = 5
	maxEvidenceURLLength        = 500
	returnRejectWindow          = 3 * 24 * time.Hour
	returnEvidenceWindow        = 3 * 24 * time.Hour
	returnTransitWindow         = 14 * 24 * time.Hour
	returnPickupGraceWindow     = 24 * time.Hour
	maxReturnDeadlineExtensions = 3
	feeBearerSeller             = "SELLER"
	feeBearerBuyer              = "BUYER"
	feeBearerPlatform           = "PLATFORM"
)

func validateEvidenceURLs(urls []string) ([]string, error) {
	if len(urls) > maxEvidenceURLs {
		return nil, status.Errorf(codes.InvalidArgument, "at most %d evidence URLs are allowed", maxEvidenceURLs)
	}
	cleaned := make([]string, 0, len(urls))
	seen := make(map[string]struct{}, len(urls))
	for _, raw := range urls {
		u := strings.TrimSpace(raw)
		if u == "" {
			return nil, status.Error(codes.InvalidArgument, "evidence URL must not be empty")
		}
		if len(u) > maxEvidenceURLLength {
			return nil, status.Errorf(codes.InvalidArgument, "evidence URL exceeds maximum length of %d characters", maxEvidenceURLLength)
		}
		parsed, err := url.Parse(u)
		if err != nil || parsed.Host == "" || (parsed.Scheme != "http" && parsed.Scheme != "https") {
			return nil, status.Errorf(codes.InvalidArgument, "evidence URL must be a valid http(s) URL: %q", u)
		}
		if _, dup := seen[u]; !dup {
			seen[u] = struct{}{}
			cleaned = append(cleaned, u)
		}
	}
	return cleaned, nil
}

func mergeEvidenceURLs(existingJSON []byte, incoming []string) ([]byte, error) {
	validNew, err := validateEvidenceURLs(incoming)
	if err != nil {
		return nil, err
	}
	var existing []string
	if len(existingJSON) > 0 {
		_ = json.Unmarshal(existingJSON, &existing)
	}
	merged := make([]string, 0, len(existing)+len(validNew))
	seen := make(map[string]struct{}, len(existing)+len(validNew))
	for _, u := range existing {
		u = strings.TrimSpace(u)
		if u != "" {
			if _, ok := seen[u]; !ok {
				seen[u] = struct{}{}
				merged = append(merged, u)
			}
		}
	}
	for _, u := range validNew {
		if _, ok := seen[u]; !ok {
			seen[u] = struct{}{}
			merged = append(merged, u)
		}
	}
	if len(merged) > maxEvidenceURLs {
		return nil, status.Errorf(codes.InvalidArgument, "total evidence URLs cannot exceed %d", maxEvidenceURLs)
	}
	return json.Marshal(merged)
}

func isValidEvidenceKeyForOrder(orderID, key string) bool {
	prefix := "evidence/" + orderID + "/"
	if !strings.HasPrefix(key, prefix) {
		return false
	}
	file := strings.TrimPrefix(key, prefix)
	if file == "" || strings.Contains(file, "/") || strings.Contains(file, "..") {
		return false
	}
	dot := strings.IndexByte(file, '.')
	if dot != 64 || strings.IndexByte(file[dot+1:], '.') != -1 {
		return false
	}
	hash := file[:dot]
	for i := 0; i < len(hash); i++ {
		c := hash[i]
		if (c < '0' || c > '9') && (c < 'a' || c > 'f') {
			return false
		}
	}
	switch file[dot+1:] {
	case "jpg", "png", "webp":
		return true
	default:
		return false
	}
}

func validateEvidenceKeys(orderID string, keys []string) ([]string, error) {
	if len(keys) > maxEvidenceURLs {
		return nil, status.Errorf(codes.InvalidArgument, "at most %d evidence keys are allowed", maxEvidenceURLs)
	}
	cleaned := make([]string, 0, len(keys))
	seen := make(map[string]struct{}, len(keys))
	for _, raw := range keys {
		k := strings.TrimSpace(raw)
		if !isValidEvidenceKeyForOrder(orderID, k) {
			return nil, status.Errorf(codes.InvalidArgument, "invalid evidence key %q (must match evidence/%s/<64-hex>.(jpg|png|webp))", k, orderID)
		}
		if _, dup := seen[k]; !dup {
			seen[k] = struct{}{}
			cleaned = append(cleaned, k)
		}
	}
	return cleaned, nil
}

func mergeEvidenceKeys(orderID string, existingJSON []byte, incoming []string) ([]byte, error) {
	validNew, err := validateEvidenceKeys(orderID, incoming)
	if err != nil {
		return nil, err
	}
	var existing []string
	if len(existingJSON) > 0 {
		_ = json.Unmarshal(existingJSON, &existing)
	}
	merged := make([]string, 0, len(existing)+len(validNew))
	seen := make(map[string]struct{}, len(existing)+len(validNew))
	for _, k := range existing {
		k = strings.TrimSpace(k)
		if k != "" {
			if _, ok := seen[k]; !ok {
				seen[k] = struct{}{}
				merged = append(merged, k)
			}
		}
	}
	for _, k := range validNew {
		if _, ok := seen[k]; !ok {
			seen[k] = struct{}{}
			merged = append(merged, k)
		}
	}
	if len(merged) > maxEvidenceURLs {
		return nil, status.Errorf(codes.InvalidArgument, "total evidence keys cannot exceed %d", maxEvidenceURLs)
	}
	return json.Marshal(merged)
}

func feeBearerToPaymentEnum(bearer string) (paymentv1.ReturnFeeBearer, bool) {
	switch strings.ToUpper(strings.TrimSpace(bearer)) {
	case feeBearerSeller:
		return paymentv1.ReturnFeeBearer_RETURN_FEE_BEARER_SELLER, true
	case feeBearerBuyer:
		return paymentv1.ReturnFeeBearer_RETURN_FEE_BEARER_BUYER, true
	case feeBearerPlatform:
		return paymentv1.ReturnFeeBearer_RETURN_FEE_BEARER_PLATFORM, true
	default:
		return paymentv1.ReturnFeeBearer_RETURN_FEE_BEARER_UNSPECIFIED, false
	}
}

func normalizeFeeBearer(raw string, defaultVal string) (string, error) {
	v := strings.ToUpper(strings.TrimSpace(raw))
	if v == "" {
		return defaultVal, nil
	}
	switch v {
	case feeBearerSeller, feeBearerBuyer, feeBearerPlatform:
		return v, nil
	default:
		return "", status.Errorf(codes.InvalidArgument, "invalid return_fee_bearer %q (must be SELLER, BUYER, or PLATFORM)", raw)
	}
}

func canViewReturnRequest(caller callerIdentity, rr db.ReturnRequest) bool {
	if caller.HasCapability(auth.CapReturnsRead) {
		return true
	}
	if caller.UserID != "" && caller.UserID == rr.BuyerID {
		return true
	}
	if caller.Role == "seller" && caller.ShopID != "" && caller.ShopID == rr.ShopID {
		return true
	}
	return false
}

func canActAsReturnBuyer(caller callerIdentity, rr db.ReturnRequest) bool {
	return caller.UserID != "" && caller.UserID == rr.BuyerID
}

func canActAsReturnSeller(caller callerIdentity, rr db.ReturnRequest) bool {
	return caller.Role == "seller" && caller.ShopID != "" && caller.ShopID == rr.ShopID
}

// RequestReturn transitions DELIVERED -> RETURN_REQUESTED and creates a unique PENDING ReturnRequest.
func (s *OrderService) RequestReturn(ctx context.Context, req *orderv1.RequestReturnRequest) (*orderv1.RequestReturnResponse, error) {
	caller, err := requireAuthenticatedCaller(ctx)
	if err != nil {
		return nil, err
	}
	orderID := strings.TrimSpace(req.GetOrderId())
	if orderID == "" {
		return nil, status.Error(codes.InvalidArgument, "order_id is required")
	}
	reason := strings.TrimSpace(req.GetReason())
	if reason == "" {
		return nil, status.Error(codes.InvalidArgument, "return reason is required")
	}
	evidence, err := validateEvidenceURLs(req.GetEvidenceUrls())
	if err != nil {
		return nil, err
	}
	evidenceJSON, err := json.Marshal(evidence)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "marshal evidence_urls: %v", err)
	}
	evidenceKeys, err := validateEvidenceKeys(orderID, req.GetEvidenceKeys())
	if err != nil {
		return nil, err
	}
	evidenceKeysJSON, err := json.Marshal(evidenceKeys)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "marshal evidence_keys: %v", err)
	}

	switch req.GetReturnType() {
	case orderv1.ReturnType_RETURN_TYPE_UNSPECIFIED,
		orderv1.ReturnType_RETURN_TYPE_REFUND,
		orderv1.ReturnType_RETURN_TYPE_EXCHANGE:
	default:
		return nil, status.Error(codes.InvalidArgument, "invalid return_type")
	}
	returnTypeStr := statemachine.ReturnTypeToString(req.GetReturnType())
	exchangeSKUID := strings.TrimSpace(req.GetExchangeSkuId())
	if returnTypeStr == "EXCHANGE" {
		if exchangeSKUID == "" {
			return nil, status.Error(codes.InvalidArgument, "exchange_sku_id is required when return_type is EXCHANGE")
		}
	} else {
		exchangeSKUID = ""
	}

	agg, err := s.store.GetOrderWithDetails(ctx, orderID)
	if err != nil {
		return nil, mapStoreError(err)
	}

	if !canActAsBuyer(caller, agg.Order, req.GetBuyerId()) {
		return nil, status.Error(codes.PermissionDenied, "only the buyer who owns this order can request a return")
	}

	curStatus := statemachine.StringToStatus(agg.Order.Status)
	if curStatus != orderv1.OrderStatus_ORDER_STATUS_DELIVERED {
		return nil, status.Errorf(codes.FailedPrecondition, "cannot request return for order in status %s (must be DELIVERED)", statemachine.StatusToString(curStatus))
	}
	if err := statemachine.ValidateTransition(curStatus, orderv1.OrderStatus_ORDER_STATUS_RETURN_REQUESTED); err != nil {
		return nil, status.Error(codes.FailedPrecondition, err.Error())
	}
	// P0 M1: Refuse post-delivery return request while checkout payment initialization is still IN_PROGRESS.
	if err := s.requireCheckoutPaymentInitialized(ctx, agg.Order.CheckoutGroupID); err != nil {
		return nil, err
	}

	if returnTypeStr == "EXCHANGE" {
		if _, _, vErr := s.validateExchangeSKU(ctx, agg, exchangeSKUID, false); vErr != nil {
			return nil, vErr
		}
	}

	now := s.nowFn()
	if agg.Order.DeliveredAt != nil && now.Sub(*agg.Order.DeliveredAt) > s.autoCompleteDuration() {
		return nil, status.Error(codes.FailedPrecondition, "return request window (7 days) has expired")
	}

	deadline := now.Add(s.returnSellerResponseDuration())
	returnID := uuid.NewString()
	refundAmt := maxInt64(0, agg.Order.TotalPayableVND-agg.Order.RefundedVND)
	traceID, traceparent := traceMetaFromContext(ctx)
	actorRole := fallbackStr(caller.Role, "buyer")

	retUpdatedPayload, err := json.Marshal(events.OrderReturnUpdatedPayload{
		ReturnRequestID:    returnID,
		OrderID:            agg.Order.ID,
		OrderCode:          agg.Order.OrderCode,
		CheckoutGroupID:    agg.Order.CheckoutGroupID,
		BuyerID:            agg.Order.BuyerID,
		ShopID:             agg.Order.ShopID,
		StorefrontShopID:   agg.Order.StorefrontShopID,
		ReturnType:         returnTypeStr,
		Status:             statemachine.ReturnStatusToString(orderv1.ReturnStatus_RETURN_STATUS_PENDING),
		PreviousStatus:     "",
		Reason:             reason,
		ReturnTrackingCode: "",
		DeadlineAt:         deadline.UTC().Format(time.RFC3339),
		ActorRole:          actorRole,
	})
	if err != nil {
		return nil, status.Errorf(codes.Internal, "marshal order.return_updated: %v", err)
	}

	updatedAgg, _, err := s.store.TransitionOrderReturnRequested(ctx, store.ReturnRequestParams{
		OrderID:          agg.Order.ID,
		OrderCode:        agg.Order.OrderCode,
		BuyerID:          agg.Order.BuyerID,
		ShopID:           agg.Order.ShopID,
		ReturnRequestID:  returnID,
		ReturnType:       returnTypeStr,
		ExchangeSKUID:    exchangeSKUID,
		Reason:           reason,
		EvidenceURLsJSON: evidenceJSON,
		EvidenceKeysJSON: evidenceKeysJSON,
		RefundAmountVND:  refundAmt,
		DeadlineAt:       &deadline,
		ActorID:          fallbackStr(caller.UserID, agg.Order.BuyerID),
		ActorRole:        actorRole,
		Note:             "Return requested: " + reason,
		OutboxEvent: db.InsertOutboxEventParams{
			ID:          uuid.NewString(),
			EventType:   events.SubjectOrderReturnUpdated,
			TraceID:     traceID,
			Traceparent: traceparent,
			PayloadJSON: retUpdatedPayload,
		},
		Now: now,
	})
	if err != nil {
		return nil, mapStoreError(err)
	}

	s.notifyOutbox()
	return &orderv1.RequestReturnResponse{
		Order:           aggregateToProtoForCaller(*updatedAgg, caller),
		ReturnRequestId: returnID,
	}, nil
}

// GetReturnRequest returns a single return request (by return_request_id or order_id) with object-level RBAC.
func (s *OrderService) GetReturnRequest(ctx context.Context, req *orderv1.GetReturnRequestRequest) (*orderv1.GetReturnRequestResponse, error) {
	caller, err := requireAuthenticatedCaller(ctx)
	if err != nil {
		return nil, err
	}
	retID := strings.TrimSpace(req.GetReturnRequestId())
	ordID := strings.TrimSpace(req.GetOrderId())
	if retID == "" && ordID == "" {
		return nil, status.Error(codes.InvalidArgument, "return_request_id or order_id is required")
	}

	agg, err := s.store.GetReturnRequest(ctx, retID, ordID)
	if err != nil {
		return nil, mapStoreError(err)
	}
	if !canViewReturnRequest(caller, agg.Request) {
		return nil, status.Error(codes.PermissionDenied, "access denied to this return request")
	}
	return &orderv1.GetReturnRequestResponse{
		ReturnRequest: returnAggregateToProto(*agg),
	}, nil
}

// ListReturnRequests returns paginated return requests scoped to buyer, seller shop, or admin.
func (s *OrderService) ListReturnRequests(ctx context.Context, req *orderv1.ListReturnRequestsRequest) (*orderv1.ListReturnRequestsResponse, error) {
	caller, err := requireAuthenticatedCaller(ctx)
	if err != nil {
		return nil, err
	}
	scope := strings.ToLower(strings.TrimSpace(req.GetRoleScope()))
	canReadReturns := caller.HasCapability(auth.CapReturnsRead)
	var buyerFilter, shopFilter string

	switch scope {
	case "admin":
		if !canReadReturns {
			return nil, status.Error(codes.PermissionDenied, "returns.read capability required to list all return requests")
		}
	case "seller":
		if canReadReturns {
			shopFilter = caller.ShopID
		} else {
			if caller.Role != "seller" || caller.ShopID == "" {
				return nil, status.Error(codes.PermissionDenied, "seller shop identity is required")
			}
			shopFilter = caller.ShopID
		}
	default:
		if canReadReturns && scope == "" {
			buyerFilter = ""
		} else {
			buyerFilter = caller.UserID
		}
	}

	var statusFilter string
	if req.GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_UNSPECIFIED {
		statusFilter = statemachine.ReturnStatusToString(req.GetStatus())
	}

	page := req.GetPage()
	if page < 1 {
		page = 1
	}
	pageSize := req.GetPageSize()
	if pageSize <= 0 {
		pageSize = 20
	}
	if pageSize > 100 {
		pageSize = 100
	}
	offset64 := int64(page-1) * int64(pageSize)
	if offset64 > math.MaxInt32 {
		return nil, status.Error(codes.InvalidArgument, "page offset exceeds supported range")
	}
	offset := int32(offset64)

	aggs, total, err := s.store.ListReturnRequestsFiltered(ctx, buyerFilter, shopFilter, statusFilter, pageSize, offset)
	if err != nil {
		return nil, mapStoreError(err)
	}

	items := make([]*orderv1.ReturnRequest, 0, len(aggs))
	for _, agg := range aggs {
		items = append(items, returnAggregateToProto(agg))
	}
	return &orderv1.ListReturnRequestsResponse{
		ReturnRequests: items,
		Total:          total,
	}, nil
}

// RespondReturn lets the owning shop seller ACCEPT_REFUND, ACCEPT_RETURN, or REJECT a PENDING return request.
func (s *OrderService) RespondReturn(ctx context.Context, req *orderv1.RespondReturnRequest) (*orderv1.RespondReturnResponse, error) {
	caller, err := requireAuthenticatedCaller(ctx)
	if err != nil {
		return nil, err
	}
	retID := strings.TrimSpace(req.GetReturnRequestId())
	if retID == "" {
		return nil, status.Error(codes.InvalidArgument, "return_request_id is required")
	}

	agg, err := s.store.GetReturnRequest(ctx, retID, "")
	if err != nil {
		return nil, mapStoreError(err)
	}
	if !canActAsReturnSeller(caller, agg.Request) {
		return nil, status.Error(codes.PermissionDenied, "only the owning shop seller can respond to this return request")
	}

	note := strings.TrimSpace(req.GetNote())
	if req.GetDecision() == orderv1.ReturnSellerDecision_RETURN_SELLER_DECISION_EXCHANGE {
		retAgg, exErr := s.executeReturnExchange(
			ctx,
			caller,
			retID,
			orderv1.ReturnStatus_RETURN_STATUS_PENDING,
			req.GetExchangeSkuId(),
			note,
			req.GetEvidenceUrls(),
			req.GetEvidenceKeys(),
			"",
			false,
		)
		if exErr != nil {
			return nil, exErr
		}
		return &orderv1.RespondReturnResponse{
			ReturnRequest: returnAggregateToProto(*retAgg),
		}, nil
	}

	sellerEvJSON, err := mergeEvidenceURLs(agg.Request.SellerEvidenceURLsJSON, req.GetEvidenceUrls())
	if err != nil {
		return nil, err
	}
	sellerEvKeysJSON, err := mergeEvidenceKeys(agg.Request.OrderID, agg.Request.SellerEvidenceKeysJSON, req.GetEvidenceKeys())
	if err != nil {
		return nil, err
	}

	now := s.nowFn()
	traceID, traceparent := traceMetaFromContext(ctx)
	params := store.ReturnTransitionParams{
		ReturnRequestID:        retID,
		ExpectedStatus:         orderv1.ReturnStatus_RETURN_STATUS_PENDING,
		ActorID:                caller.UserID,
		ActorRole:              "seller",
		SellerResponse:         &note,
		SellerEvidenceURLsJSON: sellerEvJSON,
		SellerEvidenceKeysJSON: sellerEvKeysJSON,
		UpdateDeadline:         true,
		TraceID:                traceID,
		Traceparent:            traceparent,
		Now:                    now,
	}

	switch req.GetDecision() {
	case orderv1.ReturnSellerDecision_RETURN_SELLER_DECISION_ACCEPT_REFUND:
		shouldRestock := false
		requireApproval := false
		empty := ""
		bearer := feeBearerSeller
		params.TargetStatus = orderv1.ReturnStatus_RETURN_STATUS_REFUNDING
		params.ShouldRestock = &shouldRestock
		params.ReturnFeeBearer = &bearer
		params.RequireApprovalIfLarge = &requireApproval
		params.RefundRequestedBy = &empty
		params.RefundID = &empty
		params.RefundApprovalStatus = &empty
		params.DeadlineAt = nil
		params.Note = fallbackStr(note, "Seller accepted refund without return shipment")
	case orderv1.ReturnSellerDecision_RETURN_SELLER_DECISION_ACCEPT_RETURN:
		bearer := feeBearerSeller
		dl := now.Add(s.returnShipDuration())
		params.TargetStatus = orderv1.ReturnStatus_RETURN_STATUS_AWAITING_SHIPMENT
		params.ReturnFeeBearer = &bearer
		params.DeadlineAt = &dl // Refreshed once tracking attaches; if never created, escalates on expiry.
		params.Note = fallbackStr(note, "Seller accepted return; awaiting buyer return shipment")
		// L-21: Defer order.return_updated until SaveReturnShipmentInfo attaches the tracking code
		// so buyer and seller receive a single AWAITING_SHIPMENT notification with tracking info.
		params.SkipOutbox = s.clients.Shipping != nil
	case orderv1.ReturnSellerDecision_RETURN_SELLER_DECISION_REJECT:
		if note == "" {
			return nil, status.Error(codes.InvalidArgument, "rejection note is required")
		}
		dl := now.Add(returnRejectWindow)
		params.TargetStatus = orderv1.ReturnStatus_RETURN_STATUS_REJECTED
		params.DeadlineAt = &dl
		params.Note = note
	default:
		return nil, status.Error(codes.InvalidArgument, "valid seller decision is required")
	}

	res, err := s.store.TransitionReturnRequest(ctx, params)
	if err != nil {
		return nil, mapStoreError(err)
	}
	if !params.SkipOutbox {
		s.notifyOutbox()
	}

	finalRet := res.Return
	switch params.TargetStatus {
	case orderv1.ReturnStatus_RETURN_STATUS_AWAITING_SHIPMENT:
		if updated, sErr := s.ensureReturnShipment(ctx, res.Return.Request, res.Order); sErr != nil {
			s.logger.WarnContext(ctx, "post-commit CreateReturnShipment failed; watchdog will retry",
				"return_request_id", retID, "order_id", res.Return.Request.OrderID, "error", sErr)
		} else if updated != nil {
			finalRet = updated
		}
	case orderv1.ReturnStatus_RETURN_STATUS_REFUNDING:
		if updated, rErr := s.executeRefundingSideEffects(ctx, res.Return.Request, res.Order); rErr != nil {
			s.logger.WarnContext(ctx, "post-commit REFUNDING side effects incomplete; watchdog will retry",
				"return_request_id", retID, "order_id", res.Return.Request.OrderID, "error", rErr)
		} else if updated != nil {
			finalRet = updated
		}
	case orderv1.ReturnStatus_RETURN_STATUS_CLOSED:
		s.recordReturnShippingFeeIfNeeded(ctx, res.Return.Request)
	}

	return &orderv1.RespondReturnResponse{
		ReturnRequest: returnAggregateToProto(*finalRet),
	}, nil
}

// EscalateReturn lets the owning buyer escalate a REJECTED return request to admin review (ESCALATED).
func (s *OrderService) EscalateReturn(ctx context.Context, req *orderv1.EscalateReturnRequest) (*orderv1.EscalateReturnResponse, error) {
	caller, err := requireAuthenticatedCaller(ctx)
	if err != nil {
		return nil, err
	}
	retID := strings.TrimSpace(req.GetReturnRequestId())
	if retID == "" {
		return nil, status.Error(codes.InvalidArgument, "return_request_id is required")
	}
	reason := strings.TrimSpace(req.GetReason())
	if reason == "" {
		return nil, status.Error(codes.InvalidArgument, "escalation reason is required")
	}

	agg, err := s.store.GetReturnRequest(ctx, retID, "")
	if err != nil {
		return nil, mapStoreError(err)
	}
	if !canActAsReturnBuyer(caller, agg.Request) {
		return nil, status.Error(codes.PermissionDenied, "only the owning buyer can escalate this return request")
	}

	evJSON, err := mergeEvidenceURLs(agg.Request.EvidenceURLsJSON, req.GetEvidenceUrls())
	if err != nil {
		return nil, err
	}
	evKeysJSON, err := mergeEvidenceKeys(agg.Request.OrderID, agg.Request.EvidenceKeysJSON, req.GetEvidenceKeys())
	if err != nil {
		return nil, err
	}

	traceID, traceparent := traceMetaFromContext(ctx)
	res, err := s.store.TransitionReturnRequest(ctx, store.ReturnTransitionParams{
		ReturnRequestID:  retID,
		ExpectedStatus:   orderv1.ReturnStatus_RETURN_STATUS_REJECTED,
		TargetStatus:     orderv1.ReturnStatus_RETURN_STATUS_ESCALATED,
		ActorID:          caller.UserID,
		ActorRole:        "buyer",
		Note:             reason,
		EvidenceURLsJSON: evJSON,
		EvidenceKeysJSON: evKeysJSON,
		DisputeReason:    &reason,
		UpdateDeadline:   true,
		DeadlineAt:       nil,
		TraceID:          traceID,
		Traceparent:      traceparent,
		Now:              s.nowFn(),
	})
	if err != nil {
		return nil, mapStoreError(err)
	}

	s.notifyOutbox()
	return &orderv1.EscalateReturnResponse{
		ReturnRequest: returnAggregateToProto(*res.Return),
	}, nil
}

// AddReturnEvidence lets the owning buyer submit requested evidence (EVIDENCE_REQUESTED -> ESCALATED).
func (s *OrderService) AddReturnEvidence(ctx context.Context, req *orderv1.AddReturnEvidenceRequest) (*orderv1.AddReturnEvidenceResponse, error) {
	caller, err := requireAuthenticatedCaller(ctx)
	if err != nil {
		return nil, err
	}
	retID := strings.TrimSpace(req.GetReturnRequestId())
	if retID == "" {
		return nil, status.Error(codes.InvalidArgument, "return_request_id is required")
	}
	note := strings.TrimSpace(req.GetNote())
	if note == "" && len(req.GetEvidenceUrls()) == 0 && len(req.GetEvidenceKeys()) == 0 {
		return nil, status.Error(codes.InvalidArgument, "evidence note, evidence_urls, or evidence_keys is required")
	}

	agg, err := s.store.GetReturnRequest(ctx, retID, "")
	if err != nil {
		return nil, mapStoreError(err)
	}
	if !canActAsReturnBuyer(caller, agg.Request) {
		return nil, status.Error(codes.PermissionDenied, "only the owning buyer can submit return evidence")
	}

	evJSON, err := mergeEvidenceURLs(agg.Request.EvidenceURLsJSON, req.GetEvidenceUrls())
	if err != nil {
		return nil, err
	}
	evKeysJSON, err := mergeEvidenceKeys(agg.Request.OrderID, agg.Request.EvidenceKeysJSON, req.GetEvidenceKeys())
	if err != nil {
		return nil, err
	}

	traceID, traceparent := traceMetaFromContext(ctx)
	res, err := s.store.TransitionReturnRequest(ctx, store.ReturnTransitionParams{
		ReturnRequestID:  retID,
		ExpectedStatus:   orderv1.ReturnStatus_RETURN_STATUS_EVIDENCE_REQUESTED,
		TargetStatus:     orderv1.ReturnStatus_RETURN_STATUS_ESCALATED,
		ActorID:          caller.UserID,
		ActorRole:        "buyer",
		Note:             fallbackStr(note, "Buyer submitted additional evidence"),
		EvidenceURLsJSON: evJSON,
		EvidenceKeysJSON: evKeysJSON,
		UpdateDeadline:   true,
		DeadlineAt:       nil,
		TraceID:          traceID,
		Traceparent:      traceparent,
		Now:              s.nowFn(),
	})
	if err != nil {
		return nil, mapStoreError(err)
	}

	s.notifyOutbox()
	return &orderv1.AddReturnEvidenceResponse{
		ReturnRequest: returnAggregateToProto(*res.Return),
	}, nil
}

// ConfirmReturnReceived lets the owning shop seller confirm received return goods (RECEIVED -> REFUNDING -> REFUNDED).
func (s *OrderService) ConfirmReturnReceived(ctx context.Context, req *orderv1.ConfirmReturnReceivedRequest) (*orderv1.ConfirmReturnReceivedResponse, error) {
	caller, err := requireAuthenticatedCaller(ctx)
	if err != nil {
		return nil, err
	}
	retID := strings.TrimSpace(req.GetReturnRequestId())
	if retID == "" {
		return nil, status.Error(codes.InvalidArgument, "return_request_id is required")
	}

	agg, err := s.store.GetReturnRequest(ctx, retID, "")
	if err != nil {
		return nil, mapStoreError(err)
	}
	if !canActAsReturnSeller(caller, agg.Request) {
		return nil, status.Error(codes.PermissionDenied, "only the owning shop seller can confirm returned goods")
	}

	shouldRestock := true
	requireApproval := false
	empty := ""
	traceID, traceparent := traceMetaFromContext(ctx)
	res, err := s.store.TransitionReturnRequest(ctx, store.ReturnTransitionParams{
		ReturnRequestID:        retID,
		ExpectedStatus:         orderv1.ReturnStatus_RETURN_STATUS_RECEIVED,
		TargetStatus:           orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
		ActorID:                caller.UserID,
		ActorRole:              "seller",
		Note:                   "Seller confirmed returned goods received in good condition",
		ShouldRestock:          &shouldRestock,
		RequireApprovalIfLarge: &requireApproval,
		RefundRequestedBy:      &empty,
		RefundID:               &empty,
		RefundApprovalStatus:   &empty,
		UpdateDeadline:         true,
		DeadlineAt:             nil,
		TraceID:                traceID,
		Traceparent:            traceparent,
		Now:                    s.nowFn(),
	})
	if err != nil {
		return nil, mapStoreError(err)
	}
	s.notifyOutbox()

	finalRet := res.Return
	if updated, rErr := s.executeRefundingSideEffects(ctx, res.Return.Request, res.Order); rErr != nil {
		s.logger.WarnContext(ctx, "post-commit REFUNDING side effects incomplete; watchdog will retry",
			"return_request_id", retID, "order_id", res.Return.Request.OrderID, "error", rErr)
	} else if updated != nil {
		finalRet = updated
	}

	return &orderv1.ConfirmReturnReceivedResponse{
		ReturnRequest: returnAggregateToProto(*finalRet),
	}, nil
}

// DisputeReturnGoods lets the owning shop seller dispute wrong/damaged returned goods (RECEIVED -> ESCALATED).
func (s *OrderService) DisputeReturnGoods(ctx context.Context, req *orderv1.DisputeReturnGoodsRequest) (*orderv1.DisputeReturnGoodsResponse, error) {
	caller, err := requireAuthenticatedCaller(ctx)
	if err != nil {
		return nil, err
	}
	retID := strings.TrimSpace(req.GetReturnRequestId())
	if retID == "" {
		return nil, status.Error(codes.InvalidArgument, "return_request_id is required")
	}
	reason := strings.TrimSpace(req.GetReason())
	if reason == "" {
		return nil, status.Error(codes.InvalidArgument, "dispute reason is required")
	}

	agg, err := s.store.GetReturnRequest(ctx, retID, "")
	if err != nil {
		return nil, mapStoreError(err)
	}
	if !canActAsReturnSeller(caller, agg.Request) {
		return nil, status.Error(codes.PermissionDenied, "only the owning shop seller can dispute returned goods")
	}

	sellerEvJSON, err := mergeEvidenceURLs(agg.Request.SellerEvidenceURLsJSON, req.GetEvidenceUrls())
	if err != nil {
		return nil, err
	}
	sellerEvKeysJSON, err := mergeEvidenceKeys(agg.Request.OrderID, agg.Request.SellerEvidenceKeysJSON, req.GetEvidenceKeys())
	if err != nil {
		return nil, err
	}

	traceID, traceparent := traceMetaFromContext(ctx)
	res, err := s.store.TransitionReturnRequest(ctx, store.ReturnTransitionParams{
		ReturnRequestID:        retID,
		ExpectedStatus:         orderv1.ReturnStatus_RETURN_STATUS_RECEIVED,
		TargetStatus:           orderv1.ReturnStatus_RETURN_STATUS_ESCALATED,
		ActorID:                caller.UserID,
		ActorRole:              "seller",
		Note:                   reason,
		SellerEvidenceURLsJSON: sellerEvJSON,
		SellerEvidenceKeysJSON: sellerEvKeysJSON,
		DisputeReason:          &reason,
		UpdateDeadline:         true,
		DeadlineAt:             nil,
		TraceID:                traceID,
		Traceparent:            traceparent,
		Now:                    s.nowFn(),
	})
	if err != nil {
		return nil, mapStoreError(err)
	}

	s.notifyOutbox()
	return &orderv1.DisputeReturnGoodsResponse{
		ReturnRequest: returnAggregateToProto(*res.Return),
	}, nil
}

// AdminResolveReturn lets authorized staff (returns.resolve) arbitrate an ESCALATED return request.
func (s *OrderService) AdminResolveReturn(ctx context.Context, req *orderv1.AdminResolveReturnRequest) (*orderv1.AdminResolveReturnResponse, error) {
	caller, err := requireAuthenticatedCaller(ctx)
	if err != nil {
		return nil, err
	}
	if !caller.HasCapability(auth.CapReturnsResolve) {
		return nil, status.Error(codes.PermissionDenied, "returns.resolve capability required to resolve return disputes")
	}
	retID := strings.TrimSpace(req.GetReturnRequestId())
	if retID == "" {
		return nil, status.Error(codes.InvalidArgument, "return_request_id is required")
	}

	defaultBearer := ""
	if req.GetDecision() == orderv1.ReturnAdminDecision_RETURN_ADMIN_DECISION_RETURN_AND_REFUND {
		defaultBearer = feeBearerSeller
	}
	bearer, err := normalizeFeeBearer(req.GetReturnFeeBearer(), defaultBearer)
	if err != nil {
		return nil, err
	}

	note := strings.TrimSpace(req.GetNote())
	now := s.nowFn()
	traceID, traceparent := traceMetaFromContext(ctx)

	params := store.ReturnTransitionParams{
		ReturnRequestID: retID,
		ExpectedStatus:  orderv1.ReturnStatus_RETURN_STATUS_ESCALATED,
		ActorID:         caller.UserID,
		ActorRole:       fallbackStr(caller.Role, "admin"),
		AdminNote:       &note,
		UpdateDeadline:  true,
		TraceID:         traceID,
		Traceparent:     traceparent,
		Now:             now,
	}
	if bearer != "" {
		params.ReturnFeeBearer = &bearer
	}

	switch req.GetDecision() {
	case orderv1.ReturnAdminDecision_RETURN_ADMIN_DECISION_REQUEST_EVIDENCE:
		dl := now.Add(returnEvidenceWindow)
		params.TargetStatus = orderv1.ReturnStatus_RETURN_STATUS_EVIDENCE_REQUESTED
		params.DeadlineAt = &dl
		params.Note = fallbackStr(note, "Admin requested additional evidence from buyer")
	case orderv1.ReturnAdminDecision_RETURN_ADMIN_DECISION_REFUND:
		// Never restock on admin REFUND branch (goods were either not returned or disputed as wrong/damaged).
		// F11: Persist maker identity and require_approval_if_large=true so watchdog retries preserve maker != checker.
		defaultNote := "Admin approved refund"
		if agg, gErr := s.store.GetReturnRequest(ctx, retID, ""); gErr == nil && agg != nil &&
			!agg.Request.GoodsReceived && strings.TrimSpace(agg.Request.ReturnTrackingCode) == "" {
			defaultNote = "Admin approved refund without return shipment"
		}
		shouldRestock := false
		requireApproval := true
		requestedBy := caller.UserID
		empty := ""
		params.TargetStatus = orderv1.ReturnStatus_RETURN_STATUS_REFUNDING
		params.ShouldRestock = &shouldRestock
		params.RequireApprovalIfLarge = &requireApproval
		params.RefundRequestedBy = &requestedBy
		params.RefundID = &empty
		params.RefundApprovalStatus = &empty
		params.DeadlineAt = nil
		params.Note = fallbackStr(note, defaultNote)
	case orderv1.ReturnAdminDecision_RETURN_ADMIN_DECISION_RETURN_AND_REFUND:
		agg, gErr := s.store.GetReturnRequest(ctx, retID, "")
		if gErr != nil {
			return nil, mapStoreError(gErr)
		}
		if statemachine.StringToReturnStatus(agg.Request.Status) != orderv1.ReturnStatus_RETURN_STATUS_ESCALATED {
			return nil, status.Errorf(codes.FailedPrecondition,
				"invalid return status transition: expected ESCALATED, got %s", agg.Request.Status)
		}
		if agg.Request.GoodsReceived {
			return nil, status.Error(codes.FailedPrecondition, "Hàng trả đã giao về cửa hàng nên không thể yêu cầu gửi trả thêm lần nữa.")
		}
		// P1-3: Block RETURN_AND_REFUND when the previous RETURN shipment is still delivering/returning
		// or failed (lost/damaged), or escalated from IN_TRANSIT timeout; admin must choose REFUND or REJECT.
		if strings.TrimSpace(agg.Request.ReturnTrackingCode) != "" {
			shResp, shErr := s.getReturnShipment(ctx, agg.Request.OrderID, agg.Request.ReturnTrackingCode)
			if shErr != nil {
				if status.Code(shErr) != codes.NotFound {
					s.logger.WarnContext(ctx, "failed to inspect previous return shipment status",
						"return_request_id", retID, "order_id", agg.Request.OrderID, "error", shErr)
					return nil, status.Error(codes.Unavailable,
						"Không thể kiểm tra trạng thái vận đơn trả hàng trước đó. Vui lòng thử lại sau.")
				}
			} else if shResp.GetShipment() != nil {
				switch shResp.GetShipment().GetStatus() {
				case shippingv1.ShipmentStatus_SHIPMENT_STATUS_CREATED,
					shippingv1.ShipmentStatus_SHIPMENT_STATUS_PICKING:
					return nil, status.Error(codes.FailedPrecondition,
						"Vận đơn hoàn trả cũ vẫn đang hoạt động ở đơn vị vận chuyển, không thể tạo vận đơn mới; vui lòng chờ xử lý hoặc chọn hoàn tiền trực tiếp hoặc từ chối khiếu nại")
				case shippingv1.ShipmentStatus_SHIPMENT_STATUS_DELIVERING,
					shippingv1.ShipmentStatus_SHIPMENT_STATUS_RETURNING:
					return nil, status.Error(codes.FailedPrecondition,
						"Vận đơn hoàn trả cũ vẫn đang vận chuyển, không thể tạo vận đơn mới; vui lòng chọn hoàn tiền trực tiếp hoặc từ chối khiếu nại")
				case shippingv1.ShipmentStatus_SHIPMENT_STATUS_FAILED:
					return nil, status.Error(codes.FailedPrecondition,
						"Vận đơn hoàn trả cũ gặp sự cố mất/hỏng ở đơn vị vận chuyển, không thể tạo vận đơn mới; vui lòng chọn hoàn tiền trực tiếp hoặc từ chối khiếu nại")
				case shippingv1.ShipmentStatus_SHIPMENT_STATUS_DELIVERED:
					return nil, status.Error(codes.FailedPrecondition,
						"Hàng hoàn trả đã được giao về cửa hàng, không thể tạo vận đơn mới; vui lòng chọn hoàn tiền trực tiếp hoặc từ chối khiếu nại")
				}
			}
		}
		if agg.Request.EscalatedFromTransitTimeout {
			return nil, status.Error(codes.FailedPrecondition,
				"Vận đơn hoàn trả cũ đã quá hạn vận chuyển 14 ngày, không thể tạo vận đơn mới; vui lòng chọn hoàn tiền trực tiếp hoặc từ chối khiếu nại")
		}
		dl := now.Add(s.returnShipDuration())
		params.TargetStatus = orderv1.ReturnStatus_RETURN_STATUS_AWAITING_SHIPMENT
		params.RequireNotGoodsRecv = true
		params.DeadlineAt = &dl // Refreshed once tracking attaches; if never created, escalates on expiry.
		params.Note = fallbackStr(note, "Admin approved return and refund")
		params.SkipOutbox = s.clients.Shipping != nil
	case orderv1.ReturnAdminDecision_RETURN_ADMIN_DECISION_REJECT:
		agg, gErr := s.store.GetReturnRequest(ctx, retID, "")
		if gErr != nil {
			return nil, mapStoreError(gErr)
		}
		if statemachine.StringToReturnStatus(agg.Request.Status) != orderv1.ReturnStatus_RETURN_STATUS_ESCALATED {
			return nil, status.Errorf(codes.FailedPrecondition,
				"invalid return status transition: expected ESCALATED, got %s", agg.Request.Status)
		}
		rejectNote := fallbackStr(note, "Admin rejected return dispute")
		// P1-3 + P1-2(b): Allow admin REJECT with audit note when auto-escalated from 14-day IN_TRANSIT timeout
		// or after 3 AWAITING_SHIPMENT deadline extensions because the return shipment could not be cancelled.
		if agg.Request.EscalatedFromTransitTimeout {
			rejectNote += " (vận đơn trả hàng đã quá thời hạn vận chuyển 14 ngày; yêu cầu được đóng và giữ nguyên vận đơn đã lấy hàng)"
		} else if agg.Request.EscalatedFromCancelFailure {
			rejectNote += fmt.Sprintf(" (vận đơn trả hàng không thể hủy sau %d lần gia hạn; yêu cầu được đóng và giữ nguyên vận đơn)", maxReturnDeadlineExtensions)
		} else if strings.TrimSpace(agg.Request.ReturnTrackingCode) != "" &&
			!agg.Request.GoodsReceived &&
			!agg.Request.ReturnShipmentTerminal {
			// Cancel any still-live RETURN shipment BEFORE closing so we never close & pay seller
			// while the carrier has already picked up the buyer's parcel.
			cancelled, cErr := s.cancelReturnShipment(ctx, agg.Request.OrderID, rejectNote)
			if cErr != nil {
				return nil, cErr
			}
			if cancelled {
				params.ClearReturnFee = true
			}
		}
		rejectSurchargeRefs, sErr := s.listAppliedPaidSurchargeRefs(ctx, agg.Request.OrderID)
		if sErr != nil {
			return nil, mapStoreError(sErr)
		}
		params.TargetStatus = orderv1.ReturnStatus_RETURN_STATUS_CLOSED
		params.DeadlineAt = nil
		params.Note = rejectNote
		params.BuildCompletedOutboxFn = func(ord db.Order) (db.InsertOutboxEventParams, error) {
			return s.buildOrderCompletedOutbox(ord, traceID, traceparent, rejectSurchargeRefs...)
		}
	case orderv1.ReturnAdminDecision_RETURN_ADMIN_DECISION_EXCHANGE:
		retAgg, exErr := s.executeReturnExchange(
			ctx,
			caller,
			retID,
			orderv1.ReturnStatus_RETURN_STATUS_ESCALATED,
			req.GetExchangeSkuId(),
			note,
			nil,
			nil,
			bearer,
			true,
		)
		if exErr != nil {
			return nil, exErr
		}
		return &orderv1.AdminResolveReturnResponse{
			ReturnRequest: returnAggregateToProto(*retAgg),
		}, nil
	default:
		return nil, status.Error(codes.InvalidArgument, "valid admin decision is required")
	}

	res, err := s.store.TransitionReturnRequest(ctx, params)
	if err != nil {
		return nil, mapStoreError(err)
	}
	if !params.SkipOutbox {
		s.notifyOutbox()
	}

	finalRet := res.Return
	switch params.TargetStatus {
	case orderv1.ReturnStatus_RETURN_STATUS_AWAITING_SHIPMENT:
		if updated, sErr := s.ensureReturnShipment(ctx, res.Return.Request, res.Order); sErr != nil {
			s.logger.WarnContext(ctx, "post-commit CreateReturnShipment failed; watchdog will retry",
				"return_request_id", retID, "order_id", res.Return.Request.OrderID, "error", sErr)
		} else if updated != nil {
			finalRet = updated
		}
	case orderv1.ReturnStatus_RETURN_STATUS_REFUNDING:
		if updated, rErr := s.executeRefundingSideEffects(ctx, res.Return.Request, res.Order); rErr != nil {
			s.logger.WarnContext(ctx, "post-commit REFUNDING side effects incomplete; watchdog will retry",
				"return_request_id", retID, "order_id", res.Return.Request.OrderID, "error", rErr)
		} else if updated != nil {
			finalRet = updated
		}
	case orderv1.ReturnStatus_RETURN_STATUS_CLOSED:
		s.recordReturnShippingFeeIfNeeded(ctx, res.Return.Request)
	}

	return &orderv1.AdminResolveReturnResponse{
		ReturnRequest: returnAggregateToProto(*finalRet),
	}, nil
}

// ensureReturnShipment creates the RETURN shipment post-commit using a service token and sets the 5-day ship deadline.
func (s *OrderService) ensureReturnShipment(ctx context.Context, rr db.ReturnRequest, ordAgg *store.OrderAggregate) (*store.ReturnAggregate, error) {
	unlock := s.idemLocks.Lock("retship:" + rr.ID)
	defer unlock()

	latest, err := s.store.GetReturnRequest(ctx, rr.ID, "")
	if err != nil {
		return nil, err
	}
	if statemachine.StringToReturnStatus(latest.Request.Status) != orderv1.ReturnStatus_RETURN_STATUS_AWAITING_SHIPMENT ||
		strings.TrimSpace(latest.Request.ReturnTrackingCode) != "" {
		return latest, nil
	}
	if s.clients.Shipping == nil {
		return latest, nil
	}
	if ordAgg == nil {
		ordAgg, err = s.store.GetOrderWithDetails(ctx, latest.Request.OrderID)
		if err != nil {
			return nil, err
		}
	}

	ord := ordAgg.Order
	parcelItems, _ := store.SelectReturnItems(ordAgg.Items, latest.Request.ItemsJSON)
	totalWeight, itemsSummary, err := summarizeOrderParcel(parcelItems)
	if err != nil {
		return nil, err
	}
	buyerAddr := orderAddressToShipmentAddress(ord.ShippingAddressJSON)
	svcCtx, cancel := detachedCompensationContext(ctx, s.cfg.GRPCCallTimeout)
	defer cancel()
	shopAddr, err := s.resolveShopPickupAddress(svcCtx, ord.ShopID)
	if err != nil {
		return nil, fmt.Errorf("resolve return destination address for shop %s: %w", ord.ShopID, err)
	}

	createShip := func(carrierCode, serviceCode string) (*shippingv1.CreateReturnShipmentResponse, error) {
		var respOut *shippingv1.CreateReturnShipmentResponse
		callErr := clients.RetryIdempotent(svcCtx, 3, func(c context.Context) error {
			resp, cErr := s.clients.Shipping.CreateReturnShipment(c, &shippingv1.CreateReturnShipmentRequest{
				OrderId:         ord.ID,
				OrderCode:       ord.OrderCode,
				ReturnRequestId: latest.Request.ID,
				ShopId:          ord.ShopID,
				BuyerId:         ord.BuyerID,
				FromAddress:     buyerAddr,
				ToAddress:       shopAddr,
				WeightGrams:     totalWeight,
				CarrierCode:     carrierCode,
				ServiceCode:     serviceCode,
				ItemsSummary:    itemsSummary,
			})
			if cErr != nil {
				return cErr
			}
			respOut = resp
			return nil
		})
		return respOut, callErr
	}

	shipResp, err := createShip(ord.CarrierCode, ord.ServiceCode)
	if err != nil &&
		(strings.TrimSpace(ord.CarrierCode) != "" || strings.TrimSpace(ord.ServiceCode) != "") &&
		(status.Code(err) == codes.InvalidArgument || status.Code(err) == codes.FailedPrecondition) {
		// Original carrier/service is disabled or does not serve return route: let shipping auto-select.
		s.logger.WarnContext(ctx, "CreateReturnShipment failed for order carrier/service; retrying with auto-selection",
			"return_request_id", latest.Request.ID, "order_id", ord.ID,
			"carrier_code", ord.CarrierCode, "service_code", ord.ServiceCode, "error", err)
		shipResp, err = createShip("", "")
	}
	if err != nil {
		return nil, fmt.Errorf("CreateReturnShipment(%s): %w", latest.Request.ID, err)
	}

	ship := shipResp.GetShipment()
	if ship == nil || strings.TrimSpace(ship.GetTrackingCode()) == "" {
		return nil, fmt.Errorf("CreateReturnShipment(%s) returned empty tracking code", latest.Request.ID)
	}

	now := s.nowFn()
	deadline := now.Add(s.returnShipDuration())
	traceID, traceparent := traceMetaFromContext(ctx)
	updated, didUpdate, err := s.store.SaveReturnShipmentInfo(ctx, store.SaveReturnShipmentParams{
		ReturnRequestID: latest.Request.ID,
		TrackingCode:    ship.GetTrackingCode(),
		LabelURL:        ship.GetLabelUrl(),
		FeeVND:          maxInt64(0, ship.GetFeeVnd()),
		DeadlineAt:      &deadline,
		TraceID:         traceID,
		Traceparent:     traceparent,
		Now:             now,
	})
	if err != nil {
		return nil, err
	}
	if didUpdate {
		s.notifyOutbox()
	}
	// P3-1(d): If shipping returned an already-existing RETURN shipment that is already past pickup
	// (delivering/returning/delivered/terminal), sync return status immediately instead of waiting 5 days.
	if shipResp.GetAlreadyExisted() && protoShipmentStatusToString(ship.GetStatus()) != "" {
		if s.syncReturnFromShipping(ctx, updated.Request, traceID, traceparent, now) {
			if reloaded, rErr := s.store.GetReturnRequest(ctx, updated.Request.ID, ""); rErr == nil {
				updated = reloaded
			}
		}
	}
	return updated, nil
}

func returnRefundIdempotencyKey(orderID string, attempt int32) string {
	return statemachine.ReturnRefundIdempotencyKey(orderID, attempt)
}

// hydrateCommittedReturnLegs recovers any legs already created in payment_db under this attempt's
// deterministic idempotency keys (e.g. upgrade mid-flight before migration 0028 populated refund_legs_json).
func hydrateCommittedReturnLegs(ord db.Order, surcharges []db.OrderAddressChange, attempt int32, savedRefundID string, committed *committedOrderRefunds) []store.RefundLeg {
	if committed == nil || len(committed.ByIdemKey) == 0 {
		return nil
	}
	baseKey := returnRefundIdempotencyKey(ord.ID, attempt)
	var legs []store.RefundLeg
	primaryRef := committed.ByIdemKey[baseKey]
	if primaryRef == nil && strings.TrimSpace(savedRefundID) != "" {
		wantID := strings.TrimSpace(savedRefundID)
		for _, r := range committed.ByIdemKey {
			if r != nil && strings.TrimSpace(r.GetRefundId()) == wantID &&
				strings.TrimSpace(r.GetPaymentId()) == strings.TrimSpace(ord.PaymentID) {
				primaryRef = r
				break
			}
		}
	}
	if primaryRef != nil {
		st, settled := protoRefundStatusToLegState(primaryRef.GetStatus())
		idemKey := strings.TrimSpace(primaryRef.GetIdempotencyKey())
		if idemKey == "" {
			idemKey = baseKey
		}
		legs = append(legs, store.RefundLeg{
			PaymentID:      strings.TrimSpace(primaryRef.GetPaymentId()),
			OrderID:        ord.ID,
			AmountVND:      primaryRef.GetAmountVnd(),
			IdempotencyKey: idemKey,
			IsSurcharge:    false,
			RefundID:       strings.TrimSpace(primaryRef.GetRefundId()),
			Status:         st,
			Settled:        settled,
		})
	}
	for _, ch := range surcharges {
		if !store.IsAppliedPaidAddressSurcharge(ch) {
			continue
		}
		surPID := strings.TrimSpace(ch.SurchargePaymentID)
		key := baseKey + ":" + surPID
		if r, ok := committed.ByIdemKey[key]; ok && r != nil {
			st, settled := protoRefundStatusToLegState(r.GetStatus())
			legs = append(legs, store.RefundLeg{
				PaymentID:      surPID,
				OrderID:        addressSurchargeRefPrefix + ch.ID,
				AmountVND:      r.GetAmountVnd(),
				IdempotencyKey: key,
				IsSurcharge:    true,
				RefundID:       strings.TrimSpace(r.GetRefundId()),
				Status:         st,
				Settled:        settled,
			})
		}
	}
	// S1-01: Also hydrate any top-up legs created under `<baseKey>:topup:<seq>[:<surPID>]` so
	// summarizeReturnCommittedRefunds and crash recovery always classify them as this return's own legs.
	topupPrefix := baseKey + ":topup:"
	surchargeByPID := make(map[string]db.OrderAddressChange, len(surcharges))
	for _, ch := range surcharges {
		if store.IsAppliedPaidAddressSurcharge(ch) {
			if pid := strings.TrimSpace(ch.SurchargePaymentID); pid != "" {
				surchargeByPID[pid] = ch
			}
		}
	}
	primaryPID := strings.TrimSpace(ord.PaymentID)
	var topupLegs []store.RefundLeg
	for key, r := range committed.ByIdemKey {
		if r == nil || !strings.HasPrefix(key, topupPrefix) {
			continue
		}
		rpid := strings.TrimSpace(r.GetPaymentId())
		st, settled := protoRefundStatusToLegState(r.GetStatus())
		if ch, isSur := surchargeByPID[rpid]; isSur {
			topupLegs = append(topupLegs, store.RefundLeg{
				PaymentID:      rpid,
				OrderID:        addressSurchargeRefPrefix + ch.ID,
				AmountVND:      r.GetAmountVnd(),
				IdempotencyKey: key,
				IsSurcharge:    true,
				RefundID:       strings.TrimSpace(r.GetRefundId()),
				Status:         st,
				Settled:        settled,
			})
		} else if rpid == "" || rpid == primaryPID {
			topupLegs = append(topupLegs, store.RefundLeg{
				PaymentID:      fallbackStr(rpid, primaryPID),
				OrderID:        ord.ID,
				AmountVND:      r.GetAmountVnd(),
				IdempotencyKey: key,
				IsSurcharge:    false,
				RefundID:       strings.TrimSpace(r.GetRefundId()),
				Status:         st,
				Settled:        settled,
			})
		}
	}
	if len(topupLegs) > 0 {
		sort.Slice(topupLegs, func(i, j int) bool {
			return topupLegs[i].IdempotencyKey < topupLegs[j].IdempotencyKey
		})
		legs = append(legs, topupLegs...)
	}
	return legs
}

// mergeHydratedAndPlannedReturnLegs combines legs already committed in payment_db for this
// return attempt with newly planned legs for remaining uncreated payments, preserving canonical
// order (primary P1 first, then applied surcharges in order) without ever dropping hydrated legs
// (T27d P1-2).
func mergeHydratedAndPlannedReturnLegs(
	ord db.Order,
	surcharges []db.OrderAddressChange,
	attempt int32,
	hydrated []store.RefundLeg,
	planned []store.RefundLeg,
) []store.RefundLeg {
	if len(hydrated) == 0 {
		return planned
	}
	if len(planned) == 0 {
		return hydrated
	}
	byKey := make(map[string]store.RefundLeg, len(hydrated)+len(planned))
	for _, l := range hydrated {
		byKey[strings.TrimSpace(l.IdempotencyKey)] = l
	}
	for _, l := range planned {
		k := strings.TrimSpace(l.IdempotencyKey)
		if _, exists := byKey[k]; !exists {
			byKey[k] = l
		}
	}
	baseKey := returnRefundIdempotencyKey(ord.ID, attempt)
	used := make(map[string]struct{}, len(byKey))
	out := make([]store.RefundLeg, 0, len(byKey))
	// Primary leg first (exact baseKey, or any non-surcharge hydrated leg matched by RefundID).
	if l, ok := byKey[baseKey]; ok {
		out = append(out, l)
		used[baseKey] = struct{}{}
	} else {
		for _, l := range hydrated {
			if !l.IsSurcharge {
				k := strings.TrimSpace(l.IdempotencyKey)
				out = append(out, l)
				used[k] = struct{}{}
				break
			}
		}
	}
	for _, ch := range surcharges {
		if !store.IsAppliedPaidAddressSurcharge(ch) {
			continue
		}
		k := baseKey + ":" + strings.TrimSpace(ch.SurchargePaymentID)
		if l, ok := byKey[k]; ok {
			if _, seen := used[k]; !seen {
				out = append(out, l)
				used[k] = struct{}{}
			}
		}
	}
	for _, l := range hydrated {
		k := strings.TrimSpace(l.IdempotencyKey)
		if _, seen := used[k]; !seen {
			out = append(out, l)
			used[k] = struct{}{}
		}
	}
	for _, l := range planned {
		k := strings.TrimSpace(l.IdempotencyKey)
		if _, seen := used[k]; !seen {
			out = append(out, l)
			used[k] = struct{}{}
		}
	}
	return out
}

func sumByPaymentForOrder(ord db.Order, surcharges []db.OrderAddressChange, byPayment map[string]int64) int64 {
	if len(byPayment) == 0 {
		return 0
	}
	seen := make(map[string]struct{}, 1+len(surcharges))
	var total int64
	if pid := strings.TrimSpace(ord.PaymentID); pid != "" {
		seen[pid] = struct{}{}
		total += byPayment[pid]
	}
	for _, ch := range surcharges {
		if !store.IsAppliedPaidAddressSurcharge(ch) {
			continue
		}
		if pid := strings.TrimSpace(ch.SurchargePaymentID); pid != "" {
			if _, ok := seen[pid]; !ok {
				seen[pid] = struct{}{}
				total += byPayment[pid]
			}
		}
	}
	return total
}

func sumCommittedForOrderPayments(ord db.Order, surcharges []db.OrderAddressChange, committed *committedOrderRefunds) int64 {
	if committed == nil {
		return 0
	}
	return sumByPaymentForOrder(ord, surcharges, committed.ByPayment)
}

// computeReturnOrderNetCap is the single source of truth for the order-wide net refund ceiling
// of a return request after external settled (DONE) refunds and buyer-borne return shipping fee
// deduction (UC-SHIP08 / L-30 / R2-ord-01 / S1-01).
func computeReturnOrderNetCap(ord db.Order, rr db.ReturnRequest, externalSettled int64) int64 {
	grossCap := maxInt64(0, ord.TotalPayableVND-maxInt64(0, externalSettled))
	buyerFee := store.BuyerReturnFeeDeductionVND(grossCap, rr)
	if rr.BuyerFeeWithheldVND != nil {
		buyerFee = min(buyerFee, maxInt64(0, *rr.BuyerFeeWithheldVND))
	}
	return maxInt64(0, grossCap-buyerFee)
}

// computeReturnAuthoritativeTarget returns the authoritative net refund amount that this return
// request itself must disburse given the order's settled (DONE) external refunds (S1-01).
func computeReturnAuthoritativeTarget(ord db.Order, rr db.ReturnRequest, isPartial bool, externalSettled int64) int64 {
	orderNetCap := computeReturnOrderNetCap(ord, rr, externalSettled)
	if !isPartial {
		return orderNetCap
	}
	return min(maxInt64(0, rr.RefundAmountVND), orderNetCap)
}

func isReturnTopupLegKey(idemKey string) bool {
	return strings.Contains(strings.TrimSpace(idemKey), ":topup:")
}

func nextReturnTopupBaseKey(orderID string, attempt int32, legs []store.RefundLeg, committed *committedOrderRefunds) string {
	baseKey := returnRefundIdempotencyKey(orderID, attempt)
	used := make([]string, 0, len(legs))
	for _, l := range legs {
		if k := strings.TrimSpace(l.IdempotencyKey); k != "" {
			used = append(used, k)
		}
	}
	if committed != nil {
		for k := range committed.ByIdemKey {
			if kk := strings.TrimSpace(k); kk != "" {
				used = append(used, kk)
			}
		}
	}
	for seq := 1; ; seq++ {
		cand := fmt.Sprintf("%s:topup:%d", baseKey, seq)
		prefix := cand + ":"
		collision := false
		for _, k := range used {
			if k == cand || strings.HasPrefix(k, prefix) {
				collision = true
				break
			}
		}
		if !collision {
			return cand
		}
	}
}

func isPermanentReturnRefundErr(err error) bool {
	if err == nil {
		return false
	}
	st, ok := status.FromError(err)
	if !ok {
		return false
	}
	switch st.Code() {
	case codes.InvalidArgument, codes.FailedPrecondition, codes.NotFound,
		codes.PermissionDenied, codes.AlreadyExists, codes.OutOfRange, codes.Unimplemented:
		return true
	default:
		return false
	}
}

type returnCommittedSnapshot struct {
	TotalCommitted          int64
	TotalUnsettled          int64
	TotalSettled            int64
	TotalPendingApproval    int64
	OwnCommittedInByPay     int64
	OwnCreatedTotal         int64
	OwnUnsettled            int64
	OwnSettled              int64
	OwnPendingApproval      int64
	OwnRecordedOnOrder      int64
	ExternalCommitted       int64
	ExternalUnsettled       int64
	ExternalSettled         int64
	ExternalPendingApproval int64
	ExternalRecordedOnOrd   int64
	HasAuthoritativeList    bool
}

// HasBlockingExternalRefund reports whether external (non-this-return) refunds on the order are
// still unsettled or unapproved in payment_db (PENDING / MANUAL_REVIEW / PENDING_APPROVAL), or
// have settled in payment_db without yet being reflected in orders.refunded_vnd (R2-ord-02 / S1-01).
func (s returnCommittedSnapshot) HasBlockingExternalRefund() bool {
	return s.ExternalUnsettled > 0 || s.ExternalPendingApproval > 0 || s.ExternalSettled > s.ExternalRecordedOnOrd
}

// EffectiveExternalSettled returns the authoritative external DONE refund total on the order:
// uses ListRefunds' settled total whenever ListRefunds returned refunds for the order, falling
// back to orders.refunded_vnd only for minimal unit mocks where ListRefunds returns empty.
func (s returnCommittedSnapshot) EffectiveExternalSettled() int64 {
	if s.HasAuthoritativeList {
		return s.ExternalSettled
	}
	return maxInt64(s.ExternalSettled, s.ExternalRecordedOnOrd)
}

func summarizeReturnCommittedRefunds(
	ordAgg *store.OrderAggregate,
	surcharges []db.OrderAddressChange,
	curRR db.ReturnRequest,
	legs []store.RefundLeg,
	committed *committedOrderRefunds,
) returnCommittedSnapshot {
	var snap returnCommittedSnapshot
	if ordAgg == nil {
		return snap
	}
	ord := ordAgg.Order
	if committed != nil {
		snap.TotalCommitted = sumByPaymentForOrder(ord, surcharges, committed.ByPayment)
		snap.TotalUnsettled = sumByPaymentForOrder(ord, surcharges, committed.UnsettledByPayment)
		snap.TotalSettled = sumByPaymentForOrder(ord, surcharges, committed.SettledByPayment)
		snap.TotalPendingApproval = sumByPaymentForOrder(ord, surcharges, committed.PendingApprovalByPayment)
		snap.HasAuthoritativeList = len(committed.ByIdemKey) > 0 || snap.TotalCommitted > 0 || snap.TotalPendingApproval > 0
	}

	hydrated := hydrateCommittedReturnLegs(ord, surcharges, curRR.RefundAttempt, curRR.RefundID, committed)
	seenKeys := make(map[string]struct{}, len(hydrated)+len(legs))
	seenRefIDs := make(map[string]struct{}, len(hydrated)+len(legs))

	recordOwnTimeline := func(refID string, amt int64) {
		rid := strings.TrimSpace(refID)
		if rid == "" || amt <= 0 {
			return
		}
		if _, dup := seenRefIDs[rid]; dup {
			return
		}
		seenRefIDs[rid] = struct{}{}
		if store.IsReturnRefundRecordedOnOrder(ordAgg.Timeline, rid) {
			snap.OwnRecordedOnOrder += amt
		}
	}

	var ownUnsettledInList, ownSettledInList, ownPendingApprovalInList int64
	for _, hLeg := range hydrated {
		if hLeg.AmountVND <= 0 {
			continue
		}
		if k := strings.TrimSpace(hLeg.IdempotencyKey); k != "" {
			seenKeys[k] = struct{}{}
		}
		snap.OwnCreatedTotal += hLeg.AmountVND
		st := strings.ToUpper(strings.TrimSpace(hLeg.Status))
		if st == "PENDING_APPROVAL" {
			snap.OwnPendingApproval += hLeg.AmountVND
			ownPendingApprovalInList += hLeg.AmountVND
		} else {
			snap.OwnCommittedInByPay += hLeg.AmountVND
			if st == "PENDING" || st == "MANUAL_REVIEW" {
				snap.OwnUnsettled += hLeg.AmountVND
				ownUnsettledInList += hLeg.AmountVND
			} else if st == "DONE" {
				snap.OwnSettled += hLeg.AmountVND
				ownSettledInList += hLeg.AmountVND
			}
		}
		recordOwnTimeline(hLeg.RefundID, hLeg.AmountVND)
	}

	for _, l := range legs {
		if l.AmountVND <= 0 {
			continue
		}
		k := strings.TrimSpace(l.IdempotencyKey)
		if _, ok := seenKeys[k]; ok {
			continue
		}
		st := strings.ToUpper(strings.TrimSpace(l.Status))
		created := strings.TrimSpace(l.RefundID) != "" || l.Settled ||
			st == "DONE" || st == "PENDING" || st == "MANUAL_REVIEW" || st == "PENDING_APPROVAL"
		if !created {
			continue
		}
		seenKeys[k] = struct{}{}
		snap.OwnCreatedTotal += l.AmountVND
		if l.Settled || st == "DONE" {
			snap.OwnSettled += l.AmountVND
		} else if st == "PENDING" || st == "MANUAL_REVIEW" {
			snap.OwnUnsettled += l.AmountVND
		} else if st == "PENDING_APPROVAL" {
			snap.OwnPendingApproval += l.AmountVND
		}
		recordOwnTimeline(l.RefundID, l.AmountVND)
	}

	snap.ExternalCommitted = maxInt64(0, snap.TotalCommitted-snap.OwnCommittedInByPay)
	snap.ExternalUnsettled = maxInt64(0, snap.TotalUnsettled-ownUnsettledInList)
	snap.ExternalSettled = maxInt64(0, snap.TotalSettled-ownSettledInList)
	snap.ExternalPendingApproval = maxInt64(0, snap.TotalPendingApproval-ownPendingApprovalInList)
	snap.ExternalRecordedOnOrd = maxInt64(0, ord.RefundedVND-snap.OwnRecordedOnOrder)
	return snap
}

type reconcileReturnLegResult struct {
	ExistingRef  *paymentv1.Refund
	NewAmountVND int64
	Adjusted     bool
	WaitExternal bool
	Snap         returnCommittedSnapshot
	SavedRR      *db.ReturnRequest
	UpdatedLegs  []store.RefundLeg
}

// reconcileUncreatedReturnLeg recomputes an uncreated return leg against both per-payment
// remaining cap and the shared order-wide net cap (computeReturnOrderNetCap), waiting whenever
// any external refund is still unsettled/unapproved so no leg is ever shrunk against an external
// refund that later fails (R2-ord-01 / R2-ord-02 / S1-01).
func (s *OrderService) reconcileUncreatedReturnLeg(
	compCtx context.Context,
	ordAgg *store.OrderAggregate,
	surcharges []db.OrderAddressChange,
	curRR db.ReturnRequest,
	legs []store.RefundLeg,
	legIdx int,
	committed *committedOrderRefunds,
) (reconcileReturnLegResult, error) {
	leg := legs[legIdx]
	snap := summarizeReturnCommittedRefunds(ordAgg, surcharges, curRR, legs, committed)
	out := reconcileReturnLegResult{
		NewAmountVND: leg.AmountVND,
		Snap:         snap,
		UpdatedLegs:  legs,
	}
	if committed != nil && committed.ByIdemKey != nil {
		if existing, ok := committed.ByIdemKey[strings.TrimSpace(leg.IdempotencyKey)]; ok && existing != nil {
			out.ExistingRef = existing
			return out, nil
		}
	}
	// S1-01: Never shrink, drop, or execute an uncreated leg while an external refund on this order
	// is still PENDING / MANUAL_REVIEW / PENDING_APPROVAL or unrecorded DONE; watchdog retries later.
	if snap.HasBlockingExternalRefund() {
		out.WaitExternal = true
		return out, nil
	}
	orderNetCap := computeReturnOrderNetCap(ordAgg.Order, curRR, snap.EffectiveExternalSettled())
	remainingOrderNetCap := maxInt64(0, orderNetCap-snap.OwnCreatedTotal)
	newAmt, existingRef := recomputeUncreatedLegAmount(ordAgg.Order, surcharges, leg, committed, &remainingOrderNetCap)
	out.ExistingRef = existingRef
	out.NewAmountVND = newAmt
	if existingRef != nil || newAmt >= leg.AmountVND {
		return out, nil
	}

	oldAmt := leg.AmountVND
	note := formatRefundLegReductionNote(leg, oldAmt, newAmt)
	adjustedLegs := make([]store.RefundLeg, 0, len(legs))
	for j, l := range legs {
		if j == legIdx {
			if newAmt > 0 {
				l.AmountVND = newAmt
				adjustedLegs = append(adjustedLegs, l)
			}
			continue
		}
		adjustedLegs = append(adjustedLegs, l)
	}
	newTotal := store.SumRefundLegsVND(adjustedLegs)
	attempt := curRR.RefundAttempt
	// S1-02: Always defer RefundDone here; only verifyAndFinalizeReturnRefundDone flips RefundDone=true.
	savedRR, sErr := s.store.SaveReturnRefundLegs(compCtx, store.SaveReturnRefundLegsParams{
		ReturnRequestID:        curRR.ID,
		ExpectedRefundAttempt:  &attempt,
		Legs:                   adjustedLegs,
		RefundAmountVND:        &newTotal,
		AllowAdjustUncreated:   true,
		ForceRefundDoneIfEmpty: false,
		DeferRefundDone:        true,
		TimelineNote:           note,
	})
	if sErr != nil {
		return out, sErr
	}
	out.Adjusted = true
	out.SavedRR = savedRR
	out.UpdatedLegs = store.ParseRefundLegs(savedRR.RefundLegsJSON)
	return out, nil
}

type returnRefundFinalizeResult struct {
	Done      bool
	Escalated bool
	RetryLoop bool
	ReturnAgg *store.ReturnAggregate
	CurRR     db.ReturnRequest
	Legs      []store.RefundLeg
	OrdAgg    *store.OrderAggregate
}

// verifyAndFinalizeReturnRefundDone is the single shared invariant guarding ALL transitions of
// return_requests.refund_done -> true (S1-01 / S1-02 / S1-05):
//   - Re-queries authoritative ListRefunds and reloads the order aggregate;
//   - Refuses to flip refund_done while any external refund is unsettled/unapproved or unrecorded;
//   - Recomputes expectedTarget against external DONE refunds only; if this return's settled legs
//     fall short of expectedTarget, appends top-up leg(s) with a fresh `:topup:<seq>` key (or
//     escalates to ESCALATED with reason "refund_shortfall" if a top-up cannot cover the gap);
//   - When finalizing with zero legs (target <= 0), always persists RefundAmountVND = 0 (S1-05).
func (s *OrderService) verifyAndFinalizeReturnRefundDone(
	compCtx context.Context,
	origCtx context.Context,
	ordAgg *store.OrderAggregate,
	surcharges []db.OrderAddressChange,
	curRR db.ReturnRequest,
	legs []store.RefundLeg,
	isPartial bool,
	pass int,
) (returnRefundFinalizeResult, error) {
	res := returnRefundFinalizeResult{
		CurRR:  curRR,
		Legs:   legs,
		OrdAgg: ordAgg,
	}
	if curRR.RefundDone {
		res.Done = true
		return res, nil
	}
	ord := ordAgg.Order
	if ord.TotalPayableVND <= 0 {
		var refundAmtToSave *int64
		if len(legs) == 0 {
			zero := int64(0)
			refundAmtToSave = &zero
		}
		updated, uErr := s.store.UpdateReturnSideEffectProgress(compCtx, curRR.ID, true, false, false, refundAmtToSave)
		if uErr != nil {
			return res, fmt.Errorf("mark zero-payable refund_done for return %s (order %s): %w", curRR.ID, ord.ID, uErr)
		}
		if updated != nil {
			res.CurRR = *updated
		}
		res.Done = true
		return res, nil
	}

	if s.clients.Payment == nil {
		expectedTarget := computeReturnAuthoritativeTarget(ord, curRR, isPartial, ord.RefundedVND)
		var ownSettled int64
		for _, l := range legs {
			if l.Settled && l.AmountVND > 0 {
				ownSettled += l.AmountVND
			}
		}
		if expectedTarget > ownSettled {
			return res, fmt.Errorf("CreateRefund for return %s (order %s): payment client is not configured", curRR.ID, ord.ID)
		}
		var refundAmtToSave *int64
		if len(legs) == 0 {
			zero := int64(0)
			refundAmtToSave = &zero
		}
		updated, uErr := s.store.UpdateReturnSideEffectProgress(compCtx, curRR.ID, true, false, false, refundAmtToSave)
		if uErr != nil {
			return res, fmt.Errorf("mark refund_done for return %s (order %s): %w", curRR.ID, ord.ID, uErr)
		}
		if updated != nil {
			res.CurRR = *updated
		}
		res.Done = true
		return res, nil
	}

	if freshAgg, gErr := s.store.GetOrderWithDetails(compCtx, curRR.OrderID); gErr == nil && freshAgg != nil {
		ordAgg = freshAgg
		ord = freshAgg.Order
		res.OrdAgg = freshAgg
	}
	committed, fErr := s.fetchCommittedRefundsForOrder(compCtx, ord, surcharges)
	if fErr != nil {
		return res, fmt.Errorf("ListRefunds before finalizing refund_done for return %s (order %s): %w", curRR.ID, ord.ID, fErr)
	}
	snap := summarizeReturnCommittedRefunds(ordAgg, surcharges, curRR, legs, committed)
	if snap.HasBlockingExternalRefund() {
		return res, nil
	}

	expectedTarget := computeReturnAuthoritativeTarget(ord, curRR, isPartial, snap.EffectiveExternalSettled())
	shortfall := expectedTarget - snap.OwnSettled
	if shortfall > 0 {
		if pass >= 1 {
			escAgg, escErr := s.transitionReturnRefundShortfallEscalatedLocked(
				origCtx,
				curRR,
				fmt.Sprintf("Return refund settled %d VND < authoritative net ceiling %d VND after top-up pass", snap.OwnSettled, expectedTarget),
			)
			if escErr != nil {
				return res, escErr
			}
			res.Escalated = true
			res.ReturnAgg = escAgg
			return res, nil
		}
		topupBaseKey := nextReturnTopupBaseKey(ord.ID, curRR.RefundAttempt, legs, committed)
		topupLegs := planFrozenOrderRefundLegs(ord, surcharges, shortfall, topupBaseKey, committed)
		if len(topupLegs) == 0 || store.SumRefundLegsVND(topupLegs) < shortfall {
			escAgg, escErr := s.transitionReturnRefundShortfallEscalatedLocked(
				origCtx,
				curRR,
				fmt.Sprintf("Unable to plan top-up refund leg for remaining %d VND shortfall (settled %d VND, expected %d VND)", shortfall, snap.OwnSettled, expectedTarget),
			)
			if escErr != nil {
				return res, escErr
			}
			res.Escalated = true
			res.ReturnAgg = escAgg
			return res, nil
		}
		combined := make([]store.RefundLeg, 0, len(legs)+len(topupLegs))
		combined = append(combined, legs...)
		combined = append(combined, topupLegs...)
		newTotal := store.SumRefundLegsVND(combined)
		attempt := curRR.RefundAttempt
		note := fmt.Sprintf("Tạo chân hoàn tiền bổ sung %d VND để đạt đủ trần hoàn tiền %d VND.", shortfall, expectedTarget)
		savedRR, sErr := s.store.SaveReturnRefundLegs(compCtx, store.SaveReturnRefundLegsParams{
			ReturnRequestID:       curRR.ID,
			ExpectedRefundAttempt: &attempt,
			Legs:                  combined,
			RefundAmountVND:       &newTotal,
			AllowAdjustUncreated:  true,
			DeferRefundDone:       true,
			TimelineNote:          note,
		})
		if sErr != nil {
			if errors.Is(sErr, statemachine.ErrInvalidReturnTransition) {
				if reloaded, gErr := s.store.GetReturnRequest(compCtx, curRR.ID, ""); gErr == nil && reloaded != nil {
					res.CurRR = reloaded.Request
					res.Legs = store.ParseRefundLegs(reloaded.Request.RefundLegsJSON)
				}
				return res, nil
			}
			return res, fmt.Errorf("persist top-up refund legs for return %s (order %s): %w", curRR.ID, ord.ID, sErr)
		}
		res.RetryLoop = true
		res.CurRR = *savedRR
		res.Legs = store.ParseRefundLegs(savedRR.RefundLegsJSON)
		return res, nil
	}

	// S1-05: Whenever refund_done is finalized with zero legs (target <= 0), always persist
	// RefundAmountVND = 0 so order.return_updated(REFUNDED) emits refund_amount_vnd = 0.
	var refundAmtToSave *int64
	if len(legs) == 0 {
		zero := int64(0)
		refundAmtToSave = &zero
	}
	updated, uErr := s.store.UpdateReturnSideEffectProgress(compCtx, curRR.ID, true, false, false, refundAmtToSave)
	if uErr != nil {
		return res, fmt.Errorf("mark refund_done for return %s (order %s): %w", curRR.ID, ord.ID, uErr)
	}
	if updated != nil {
		res.CurRR = *updated
	}
	res.Done = true
	return res, nil
}

// executeRefundingSideEffects runs all idempotent post-commit side effects for a REFUNDING return
// (conditional RestockOrderItems, CreateRefund, and ReleasePromotionShop) and marks it REFUNDED once all succeed.
// When ShouldRestock && !RestockDone (seller confirmed returned goods received), stock is restocked immediately
// before CreateRefund regardless of whether the refund starts in PENDING or DONE, preserving ConfirmStock -> RestockOrderItems (P0-2).
// For F11 large refunds that enter PENDING_APPROVAL, the return remains REFUNDING (not REFUNDED) without
// releasing promotions/stock or re-invoking CreateRefund on watchdog ticks until approved or rejected.
func (s *OrderService) executeRefundingSideEffects(ctx context.Context, rr db.ReturnRequest, ordAgg *store.OrderAggregate) (*store.ReturnAggregate, error) {
	unlock := s.idemLocks.Lock("refund:" + rr.ID)
	defer unlock()

	latest, err := s.store.GetReturnRequest(ctx, rr.ID, "")
	if err != nil {
		return nil, err
	}
	curRR := latest.Request
	if statemachine.StringToReturnStatus(curRR.Status) != orderv1.ReturnStatus_RETURN_STATUS_REFUNDING {
		return latest, nil
	}
	if ordAgg == nil {
		ordAgg, err = s.store.GetOrderWithDetails(ctx, curRR.OrderID)
		if err != nil {
			return nil, err
		}
	}
	ord := ordAgg.Order
	restockItems, isPartial := store.SelectReturnItems(ordAgg.Items, curRR.ItemsJSON)
	isPartialWithRemainder := isPartial && statemachine.StringToStatus(ord.Status) == orderv1.OrderStatus_ORDER_STATUS_RETURN_REQUESTED
	compCtx, cancel := detachedCompensationContext(ctx, s.cfg.GRPCCallTimeout)
	defer cancel()

	// 1. Restock items immediately when goods physically reached the seller (ShouldRestock && !RestockDone),
	// independent of refund settlement status (L-15; applies to both COD and VietQR).
	// For migrated phase-0b partial returns, restockItems contains only the returned SKUs/quantities from items_json.
	// P0-2: ConfirmStock(checkout_group_id) runs before RestockOrderItems so stock is never double-added.
	if curRR.ShouldRestock && !curRR.RestockDone {
		if sErr := s.restockOrderItemsWithConfirmErr(compCtx, ord.CheckoutGroupID, ord.ID, restockItems); sErr != nil {
			return nil, fmt.Errorf("RestockOrderItems for return %s (order %s): %w", curRR.ID, ord.ID, sErr)
		}
		updated, uErr := s.store.UpdateReturnSideEffectProgress(compCtx, curRR.ID, false, false, true, nil)
		if uErr != nil {
			return nil, fmt.Errorf("mark restock_done for return %s (order %s): %w", curRR.ID, ord.ID, uErr)
		}
		if updated != nil {
			curRR = *updated
			latest.Request = curRR
		}
	}

	surcharges, sErr := s.store.ListAppliedPaidAddressSurchargesByOrderID(compCtx, ord.ID)
	if sErr != nil {
		return nil, fmt.Errorf("list applied address surcharges for return %s (order %s): %w", curRR.ID, ord.ID, sErr)
	}
	surchargeRefs := surchargeRefsFromChanges(surcharges)

	// 2. Plan & freeze per-payment refund legs once, then execute every uncreated leg idempotently
	// (L-29 / REF-01 / T27b Items B & C). A return advances past Step 2 ONLY when EVERY leg in
	// refund_legs_json has settled (or total refund target is 0 VND).
	if !curRR.RefundDone {
		// F11: Already waiting for two-person checker approval — never create another refund or mark REFUNDED.
		if strings.EqualFold(curRR.RefundApprovalStatus, "PENDING_APPROVAL") {
			return latest, nil
		}

		legs := store.ParseRefundLegs(curRR.RefundLegsJSON)
		var prefetchedCommitted *committedOrderRefunds
		if len(legs) == 0 {
			if len(surcharges) == 0 && strings.TrimSpace(curRR.RefundID) != "" {
				// Legacy pre-0028 single-payment return row that already persisted RefundID without
				// refund_legs_json: still waiting for bank/async settlement unless already marked RefundDone.
				if shouldRecordBuyerFeeInRefunding(curRR) {
					if s.recordReturnShippingFeeIfNeeded(ctx, curRR) {
						curRR.ReturnFeeRecorded = true
						latest.Request = curRR
					}
				}
				if reloaded, gErr := s.store.GetReturnRequest(compCtx, curRR.ID, ""); gErr == nil {
					return reloaded, nil
				}
				return latest, nil
			}

			if ord.TotalPayableVND > 0 {
				if s.clients.Payment == nil {
					if computeReturnAuthoritativeTarget(ord, curRR, isPartial, ord.RefundedVND) > 0 {
						return nil, fmt.Errorf("CreateRefund for return %s (order %s): payment client is not configured", curRR.ID, ord.ID)
					}
				} else {
					// S1-01 / S1-02: ALWAYS consult authoritative ListRefunds before planning any leg
					// (both single-payment and multi-payment, with or without buyer fee). Never plan
					// or create a leg while any external refund is PENDING, MANUAL_REVIEW,
					// PENDING_APPROVAL, or unrecorded DONE; subtract ONLY external DONE refunds.
					committed, lErr := s.fetchCommittedRefundsForOrder(compCtx, ord, surcharges)
					if lErr != nil {
						return nil, fmt.Errorf("ListRefunds for return %s (order %s): %w", curRR.ID, ord.ID, lErr)
					}
					baseKey := returnRefundIdempotencyKey(ord.ID, curRR.RefundAttempt)
					hydrated := hydrateCommittedReturnLegs(ord, surcharges, curRR.RefundAttempt, curRR.RefundID, committed)
					snap := summarizeReturnCommittedRefunds(ordAgg, surcharges, curRR, nil, committed)
					if snap.HasBlockingExternalRefund() {
						if len(hydrated) > 0 {
							totalHydrated := store.SumRefundLegsVND(hydrated)
							attempt := curRR.RefundAttempt
							saveInit := store.SaveReturnRefundLegsParams{
								ReturnRequestID:       curRR.ID,
								ExpectedRefundAttempt: &attempt,
								Legs:                  hydrated,
								RefundAmountVND:       &totalHydrated,
								DeferRefundDone:       true,
							}
							if strings.EqualFold(hydrated[0].Status, "PENDING_APPROVAL") && !strings.EqualFold(curRR.RefundApprovalStatus, "APPROVED") {
								saveInit.UpdateApprovalStatus = true
								saveInit.ApprovalStatus = "PENDING_APPROVAL"
							}
							if savedRR, sErr := s.store.SaveReturnRefundLegs(compCtx, saveInit); sErr != nil {
								if errors.Is(sErr, statemachine.ErrInvalidReturnTransition) {
									if reloaded, gErr := s.store.GetReturnRequest(compCtx, curRR.ID, ""); gErr == nil {
										return reloaded, nil
									}
									return latest, nil
								}
								return nil, fmt.Errorf("persist hydrated refund legs for return %s (order %s): %w", curRR.ID, ord.ID, sErr)
							} else if savedRR != nil {
								curRR = *savedRR
								latest.Request = curRR
							}
						}
						return latest, nil
					}

					hydratedTotal := store.SumRefundLegsVND(hydrated)
					// T27f P1-2: Reserve hydrated PENDING_APPROVAL leg amounts on their payments so
					// planFrozenOrderRefundLegs allocates missingNeed onto remaining payments.
					var pendingApprovalByPayment map[string]int64
					for _, hLeg := range hydrated {
						if hLeg.AmountVND <= 0 {
							continue
						}
						if strings.EqualFold(hLeg.Status, "PENDING_APPROVAL") {
							if pendingApprovalByPayment == nil {
								pendingApprovalByPayment = make(map[string]int64)
							}
							if pid := strings.TrimSpace(hLeg.PaymentID); pid != "" {
								pendingApprovalByPayment[pid] += hLeg.AmountVND
							}
						}
					}
					committedForPlan := committed
					if len(pendingApprovalByPayment) > 0 {
						clonedByPayment := make(map[string]int64, len(committed.ByPayment)+len(pendingApprovalByPayment))
						for k, v := range committed.ByPayment {
							clonedByPayment[k] = v
						}
						for pid, amt := range pendingApprovalByPayment {
							clonedByPayment[pid] += amt
						}
						committedForPlan = &committedOrderRefunds{
							ByPayment:                clonedByPayment,
							SettledByPayment:         committed.SettledByPayment,
							UnsettledByPayment:       committed.UnsettledByPayment,
							PendingApprovalByPayment: committed.PendingApprovalByPayment,
							ByIdemKey:                committed.ByIdemKey,
						}
					}

					operationTarget := computeReturnAuthoritativeTarget(ord, curRR, isPartial, snap.EffectiveExternalSettled())
					missingNeed := maxInt64(0, operationTarget-hydratedTotal)
					planned := planFrozenOrderRefundLegs(ord, surcharges, missingNeed, baseKey, committedForPlan)
					legs = mergeHydratedAndPlannedReturnLegs(ord, surcharges, curRR.RefundAttempt, hydrated, planned)

					if len(legs) == 0 && operationTarget > 0 {
						return nil, fmt.Errorf("CreateRefund for return %s (order %s): order payment_id is empty for remaining %d VND", curRR.ID, ord.ID, operationTarget)
					}
					if len(legs) > 0 && (len(surcharges) > 0 || len(hydrated) > 0) {
						totalPlanned := store.SumRefundLegsVND(legs)
						attempt := curRR.RefundAttempt
						saveInit := store.SaveReturnRefundLegsParams{
							ReturnRequestID:       curRR.ID,
							ExpectedRefundAttempt: &attempt,
							Legs:                  legs,
							RefundAmountVND:       &totalPlanned,
							DeferRefundDone:       true,
						}
						if strings.EqualFold(legs[0].Status, "PENDING_APPROVAL") && !strings.EqualFold(curRR.RefundApprovalStatus, "APPROVED") {
							saveInit.UpdateApprovalStatus = true
							saveInit.ApprovalStatus = "PENDING_APPROVAL"
						}
						savedRR, sErr := s.store.SaveReturnRefundLegs(compCtx, saveInit)
						if sErr != nil {
							if errors.Is(sErr, statemachine.ErrInvalidReturnTransition) {
								if reloaded, gErr := s.store.GetReturnRequest(compCtx, curRR.ID, ""); gErr == nil {
									return reloaded, nil
								}
								return latest, nil
							}
							return nil, fmt.Errorf("persist frozen refund legs for return %s (order %s): %w", curRR.ID, ord.ID, sErr)
						}
						curRR = *savedRR
						latest.Request = curRR
						legs = store.ParseRefundLegs(curRR.RefundLegsJSON)
					}
					prefetchedCommitted = committed
				}
			}
		}

		for pass := 0; pass < 2 && !curRR.RefundDone; pass++ {
			if len(legs) > 0 {
				if s.clients.Payment == nil {
					return nil, fmt.Errorf("CreateRefund for return %s (order %s): payment client is not configured", curRR.ID, ord.ID)
				}
				totalOpVND := store.SumRefundLegsVND(legs)
				for i := 0; i < len(legs); i++ {
					leg := legs[i]
					st := strings.ToUpper(strings.TrimSpace(leg.Status))
					if leg.Settled || st == "DONE" || st == "PENDING" || st == "MANUAL_REVIEW" {
						continue
					}
					if st == "PENDING_APPROVAL" {
						if !strings.EqualFold(curRR.RefundApprovalStatus, "APPROVED") {
							return latest, nil
						}
						continue
					}

					// T27b Item C (P2-1) + PRE-01:
					//   - Leg 0 enforces F11 against totalOpVND (and sets RequireApprovalIfLarge when not yet APPROVED).
					//   - Pass RequestedBy on EVERY leg of an admin-decided return so payment_db's 24h F11
					//     cumulative sum includes surcharge and top-up legs too.
					requireApproval := i == 0 && curRR.RequireApprovalIfLarge && !strings.EqualFold(curRR.RefundApprovalStatus, "APPROVED")
					reqBy := strings.TrimSpace(curRR.RefundRequestedBy)
					opTotal := int64(0)
					if requireApproval {
						opTotal = totalOpVND
					}

					callCreate := func(reqLeg store.RefundLeg, opTotalVND int64) (*paymentv1.Refund, error) {
						var out *paymentv1.Refund
						err := clients.RetryIdempotent(compCtx, 3, func(c context.Context) error {
							resp, cErr := s.clients.Payment.CreateRefund(c, &paymentv1.CreateRefundRequest{
								PaymentId:              reqLeg.PaymentID,
								OrderId:                reqLeg.OrderID,
								AmountVnd:              reqLeg.AmountVND,
								Reason:                 "Order return refund",
								IdempotencyKey:         reqLeg.IdempotencyKey,
								RequireApprovalIfLarge: requireApproval,
								RequestedBy:            reqBy,
								OperationTotalVnd:      opTotalVND,
							})
							if cErr != nil {
								return cErr
							}
							out = resp.GetRefund()
							return nil
						})
						return out, err
					}

					var refundObj *paymentv1.Refund
					var rErr error

					// S1-04 / R2-ord-01 / S1-01: Whenever prefetchedCommitted is nil (including EVERY
					// leg i >= 1 after leg 0 executes, and persisted uncreated legs after F11 approval
					// or crash recovery), re-query authoritative ListRefunds before CreateRefund.
					if prefetchedCommitted == nil && strings.TrimSpace(leg.RefundID) == "" && s.clients.Payment != nil {
						committed, fErr := s.fetchCommittedRefundsForOrder(compCtx, ord, surcharges)
						if fErr != nil {
							return nil, fmt.Errorf("ListRefunds before CreateRefund leg %d (%s) for return %s (order %s): %w", i, leg.PaymentID, curRR.ID, ord.ID, fErr)
						}
						if freshAgg, gErr := s.store.GetOrderWithDetails(compCtx, curRR.OrderID); gErr == nil && freshAgg != nil {
							ordAgg = freshAgg
							ord = freshAgg.Order
						}
						rec, recErr := s.reconcileUncreatedReturnLeg(compCtx, ordAgg, surcharges, curRR, legs, i, committed)
						if recErr != nil {
							if errors.Is(recErr, statemachine.ErrInvalidReturnTransition) {
								if reloaded, gErr := s.store.GetReturnRequest(compCtx, curRR.ID, ""); gErr == nil {
									return reloaded, nil
								}
								return latest, nil
							}
							return nil, fmt.Errorf("pre-check refund legs for return %s (order %s): %w", curRR.ID, ord.ID, recErr)
						}
						if rec.WaitExternal {
							return latest, nil
						}
						if rec.ExistingRef != nil {
							refundObj = rec.ExistingRef
						} else if rec.Adjusted {
							curRR = *rec.SavedRR
							latest.Request = curRR
							legs = rec.UpdatedLegs
							totalOpVND = store.SumRefundLegsVND(legs)
							if curRR.RefundDone {
								break
							}
							if rec.NewAmountVND <= 0 {
								i--
								continue
							}
							leg.AmountVND = rec.NewAmountVND
							if requireApproval {
								opTotal = totalOpVND
							}
						}
					}

					if refundObj == nil {
						refundObj, rErr = callCreate(leg, opTotal)
					}
					if rErr != nil {
						if isRefundExceedsPaidErr(rErr) && strings.TrimSpace(leg.RefundID) == "" {
							committed, fErr := s.fetchCommittedRefundsForOrder(compCtx, ord, surcharges)
							if fErr == nil {
								if freshAgg, gErr := s.store.GetOrderWithDetails(compCtx, curRR.OrderID); gErr == nil && freshAgg != nil {
									ordAgg = freshAgg
									ord = freshAgg.Order
								}
								rec, recErr := s.reconcileUncreatedReturnLeg(compCtx, ordAgg, surcharges, curRR, legs, i, committed)
								if recErr != nil {
									if errors.Is(recErr, statemachine.ErrInvalidReturnTransition) {
										if reloaded, gErr := s.store.GetReturnRequest(compCtx, curRR.ID, ""); gErr == nil {
											return reloaded, nil
										}
										return latest, nil
									}
									return nil, fmt.Errorf("reconcile refund legs for return %s (order %s): %w", curRR.ID, ord.ID, recErr)
								}
								if rec.WaitExternal {
									return latest, nil
								}
								if rec.ExistingRef != nil {
									refundObj = rec.ExistingRef
									rErr = nil
								} else if rec.Adjusted {
									curRR = *rec.SavedRR
									latest.Request = curRR
									legs = rec.UpdatedLegs
									totalOpVND = store.SumRefundLegsVND(legs)
									if curRR.RefundDone {
										break
									}
									if rec.NewAmountVND <= 0 {
										i--
										continue
									}
									leg.AmountVND = rec.NewAmountVND
									if requireApproval {
										opTotal = totalOpVND
									}
									refundObj, rErr = callCreate(leg, opTotal)
								}
							}
						}
						if rErr != nil {
							if isReturnTopupLegKey(leg.IdempotencyKey) && isPermanentReturnRefundErr(rErr) {
								leg.Status = "FAILED"
								attempt := curRR.RefundAttempt
								if upd, sErr := s.store.SaveReturnRefundLegs(compCtx, store.SaveReturnRefundLegsParams{
									ReturnRequestID:       curRR.ID,
									ExpectedRefundAttempt: &attempt,
									Legs:                  []store.RefundLeg{leg},
									DeferRefundDone:       true,
								}); sErr == nil && upd != nil {
									curRR = *upd
								}
								return s.transitionReturnRefundShortfallEscalatedLocked(
									ctx,
									curRR,
									fmt.Sprintf("Top-up refund leg %s (%d VND) permanently rejected: %v", leg.IdempotencyKey, leg.AmountVND, rErr),
								)
							}
							return nil, fmt.Errorf("CreateRefund leg %d (%s) for return %s (order %s): %w", i, leg.PaymentID, curRR.ID, ord.ID, rErr)
						}
					}

					// S1-04: Invalidate prefetched ListRefunds after each leg execution so leg i+1
					// always checks authoritative payment_db state before CreateRefund.
					prefetchedCommitted = nil

					refundID := ""
					refundStatus := paymentv1.RefundStatus_REFUND_STATUS_UNSPECIFIED
					approvalNote := ""
					if refundObj != nil {
						refundID = strings.TrimSpace(refundObj.GetRefundId())
						refundStatus = refundObj.GetStatus()
						approvalNote = strings.TrimSpace(refundObj.GetApprovalNote())
					}

					switch refundStatus {
					case paymentv1.RefundStatus_REFUND_STATUS_PENDING_APPROVAL:
						leg.RefundID = refundID
						leg.Status = "PENDING_APPROVAL"
						leg.Settled = false
						attempt := curRR.RefundAttempt
						if _, uErr := s.store.SaveReturnRefundLegs(compCtx, store.SaveReturnRefundLegsParams{
							ReturnRequestID:       curRR.ID,
							ExpectedRefundAttempt: &attempt,
							Legs:                  []store.RefundLeg{leg},
							PrimaryRefundID:       refundID,
							UpdateApprovalStatus:  true,
							ApprovalStatus:        "PENDING_APPROVAL",
							RefundAmountVND:       &totalOpVND,
							DeferRefundDone:       true,
						}); uErr != nil && !errors.Is(uErr, statemachine.ErrInvalidReturnTransition) {
							return nil, fmt.Errorf("record PENDING_APPROVAL refund state for return %s: %w", curRR.ID, uErr)
						}
						if reloaded, gErr := s.store.GetReturnRequest(compCtx, curRR.ID, ""); gErr == nil {
							return reloaded, nil
						}
						return latest, nil

					case paymentv1.RefundStatus_REFUND_STATUS_REJECTED:
						if isReturnTopupLegKey(leg.IdempotencyKey) {
							return s.transitionReturnRefundShortfallEscalatedLocked(
								ctx,
								curRR,
								fallbackStr(approvalNote, "Top-up refund leg rejected by payment service"),
							)
						}
						return s.transitionReturnRefundRejectedLocked(
							compCtx,
							curRR,
							refundID,
							"payment-service",
							fallbackStr(approvalNote, "Large refund approval rejected by checker"),
						)

					case paymentv1.RefundStatus_REFUND_STATUS_FAILED:
						if isReturnTopupLegKey(leg.IdempotencyKey) {
							leg.RefundID = refundID
							leg.Status = "FAILED"
							leg.Settled = false
							attempt := curRR.RefundAttempt
							if upd, sErr := s.store.SaveReturnRefundLegs(compCtx, store.SaveReturnRefundLegsParams{
								ReturnRequestID:       curRR.ID,
								ExpectedRefundAttempt: &attempt,
								Legs:                  []store.RefundLeg{leg},
								DeferRefundDone:       true,
							}); sErr == nil && upd != nil {
								curRR = *upd
							}
							return s.transitionReturnRefundShortfallEscalatedLocked(
								ctx,
								curRR,
								fmt.Sprintf("Top-up refund leg %s (%d VND) returned FAILED status", leg.IdempotencyKey, leg.AmountVND),
							)
						}
						return nil, fmt.Errorf("CreateRefund leg %d (%s) for return %s (order %s) returned FAILED status", i, leg.PaymentID, curRR.ID, ord.ID)
					}

					legSt, legSettled := protoRefundStatusToLegState(refundStatus)
					leg.RefundID = refundID
					leg.Status = legSt
					leg.Settled = legSettled

					attempt := curRR.RefundAttempt
					// S1-02: Never auto-flip refund_done inside SaveReturnRefundLegs; defer to
					// verifyAndFinalizeReturnRefundDone after all legs settle.
					saveParams := store.SaveReturnRefundLegsParams{
						ReturnRequestID:       curRR.ID,
						ExpectedRefundAttempt: &attempt,
						Legs:                  []store.RefundLeg{leg},
						RefundAmountVND:       &totalOpVND,
						DeferRefundDone:       true,
					}
					if i == 0 {
						saveParams.PrimaryRefundID = refundID
						if curRR.RequireApprovalIfLarge {
							saveParams.UpdateApprovalStatus = true
							saveParams.ApprovalStatus = "APPROVED"
						}
					}
					updated, uErr := s.store.SaveReturnRefundLegs(compCtx, saveParams)
					if uErr != nil {
						if errors.Is(uErr, statemachine.ErrInvalidReturnTransition) {
							if reloaded, gErr := s.store.GetReturnRequest(compCtx, curRR.ID, ""); gErr == nil {
								return reloaded, nil
							}
							return latest, nil
						}
						return nil, fmt.Errorf("save refund leg %d progress for return %s: %w", i, curRR.ID, uErr)
					}
					curRR = *updated
					latest.Request = curRR
					legs = store.ParseRefundLegs(curRR.RefundLegsJSON)
				}
			}

			// Shared refund_done invariant (S1-01 / S1-02 / S1-05): the ONLY place flipping refund_done=true.
			if !curRR.RefundDone && (len(legs) == 0 || store.AllRefundLegsSettled(legs)) {
				fin, fErr := s.verifyAndFinalizeReturnRefundDone(compCtx, ctx, ordAgg, surcharges, curRR, legs, isPartial, pass)
				if fErr != nil {
					return nil, fErr
				}
				if fin.OrdAgg != nil {
					ordAgg = fin.OrdAgg
					ord = fin.OrdAgg.Order
				}
				if fin.Escalated {
					return fin.ReturnAgg, nil
				}
				curRR = fin.CurRR
				latest.Request = curRR
				legs = fin.Legs
				if fin.RetryLoop {
					prefetchedCommitted = nil
					continue
				}
			}
			break
		}

		// Do NOT advance to promo release or REFUNDED until EVERY leg has settled and the net
		// ceiling invariant has passed (P0-1A / P1-4 / S1-01 / S1-02).
		if !curRR.RefundDone {
			if shouldRecordBuyerFeeInRefunding(curRR) && s.allReturnRefundLegsCreatedForBuyerFee(compCtx, curRR) {
				if s.recordReturnShippingFeeIfNeeded(ctx, curRR) {
					curRR.ReturnFeeRecorded = true
					latest.Request = curRR
				}
			}
			if reloaded, gErr := s.store.GetReturnRequest(compCtx, curRR.ID, ""); gErr == nil {
				return reloaded, nil
			}
			return latest, nil
		}
	}

	// 3. Release shop-scoped promotions (coins, shop voucher, flash slots).
	// For migrated phase-0b partial returns where buyer keeps remaining items (effectiveRefunded < total),
	// leave promo_released=false and skip ReleasePromotionShop. If concurrent refunds have pushed
	// effectiveRefunded to 100%, release promotions immediately (and Step 4 re-verifies under lock).
	if !curRR.PromoReleased {
		shouldReleasePromo := !isPartialWithRemainder
		if isPartialWithRemainder {
			freshOrdAgg, gErr := s.store.GetOrderWithDetails(compCtx, curRR.OrderID)
			if gErr != nil {
				return nil, fmt.Errorf("reload order %s for partial return promo check: %w", curRR.OrderID, gErr)
			}
			ordAgg = freshOrdAgg
			ord = freshOrdAgg.Order
			effectiveRefunded := store.ComputeEffectiveReturnRefunded(freshOrdAgg.Order, freshOrdAgg.Timeline, curRR)
			shouldReleasePromo = effectiveRefunded >= freshOrdAgg.Order.TotalPayableVND
		}
		if shouldReleasePromo {
			if pErr := s.releasePromotionShopErr(compCtx, ord.CheckoutGroupID, ord.ShopID, ord.ID, "order_returned"); pErr != nil {
				return nil, fmt.Errorf("ReleasePromotionShop for return %s (order %s): %w", curRR.ID, ord.ID, pErr)
			}
			if updated, uErr := s.store.UpdateReturnSideEffectProgress(compCtx, curRR.ID, false, true, false, nil); uErr == nil && updated != nil {
				curRR = *updated
			}
		}
	}

	// UC-SHIP08: For partial returns where buyer bears return shipping, record the buyer return
	// shipping fee in payment_db BEFORE emitting order.completed so escrow settlement deducts both
	// the refunded amount and the buyer-borne return shipping fee from escrow_liability.
	if isPartialWithRemainder &&
		!curRR.ReturnFeeRecorded &&
		curRR.ReturnFeeVND > 0 &&
		strings.EqualFold(strings.TrimSpace(curRR.ReturnFeeBearer), feeBearerBuyer) &&
		s.clients.Payment != nil {
		if !s.recordReturnShippingFeeIfNeeded(ctx, curRR) {
			return nil, fmt.Errorf("RecordReturnShippingFee for partial return %s (order %s): failed before order completion", curRR.ID, ord.ID)
		}
		curRR.ReturnFeeRecorded = true
	}

	traceID, traceparent := traceMetaFromContext(ctx)
	transitionParams := store.ReturnTransitionParams{
		ReturnRequestID:                  curRR.ID,
		ExpectedStatus:                   orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
		TargetStatus:                     orderv1.ReturnStatus_RETURN_STATUS_REFUNDED,
		ActorID:                          "order-service",
		ActorRole:                        "system",
		Note:                             "Return refund and compensations completed",
		UpdateDeadline:                   true,
		DeadlineAt:                       nil,
		RequirePromoReleasedOnFullReturn: true,
		RequireRefundDone:                true,
		TraceID:                          traceID,
		Traceparent:                      traceparent,
		Now:                              s.nowFn(),
		BuildPartialCompletedOutboxFn: func(o db.Order, effectiveRefundedVND int64) (db.InsertOutboxEventParams, error) {
			return s.buildOrderCompletedOutboxWithEffectiveRefunded(o, effectiveRefundedVND, traceID, traceparent, surchargeRefs...)
		},
	}
	res, err := s.store.TransitionReturnRequest(compCtx, transitionParams)
	if errors.Is(err, store.ErrReturnNeedsPromoRelease) {
		// Concurrent refund pushed effectiveRefunded to 100% between Step 2 and Step 4:
		// release shop promotions before finalizing the order as RETURNED.
		if pErr := s.releasePromotionShopErr(compCtx, ord.CheckoutGroupID, ord.ShopID, ord.ID, "order_returned"); pErr != nil {
			return nil, fmt.Errorf("ReleasePromotionShop for full-refunded partial return %s (order %s): %w", curRR.ID, ord.ID, pErr)
		}
		if updated, uErr := s.store.UpdateReturnSideEffectProgress(compCtx, curRR.ID, false, true, false, nil); uErr != nil {
			return nil, fmt.Errorf("mark promo_released for return %s: %w", curRR.ID, uErr)
		} else if updated != nil {
			curRR = *updated
		}
		transitionParams.Now = s.nowFn()
		res, err = s.store.TransitionReturnRequest(compCtx, transitionParams)
	}
	if err != nil {
		if errors.Is(err, statemachine.ErrInvalidReturnTransition) {
			return s.store.GetReturnRequest(ctx, curRR.ID, "")
		}
		return nil, err
	}
	s.notifyOutbox()
	s.recordReturnShippingFeeIfNeeded(ctx, res.Return.Request)
	return res.Return, nil
}

// transitionReturnRefundRejectedLocked transitions REFUNDING -> ESCALATED (reverting order to RETURN_REQUESTED
// and incrementing refund_attempt) while caller holds idemLocks.Lock("refund:" + curRR.ID).
func (s *OrderService) transitionReturnRefundRejectedLocked(
	ctx context.Context,
	curRR db.ReturnRequest,
	refundID, actorID, reason string,
) (*store.ReturnAggregate, error) {
	if curRR.RefundDone || curRR.PromoReleased || curRR.RestockDone || curRR.ReturnFeeRecorded {
		return s.store.GetReturnRequest(ctx, curRR.ID, "")
	}
	compCtx, cancel := detachedCompensationContext(ctx, s.cfg.GRPCCallTimeout)
	defer cancel()

	refID := fallbackStr(strings.TrimSpace(refundID), curRR.RefundID)
	rejectedStatus := "REJECTED"
	cleanReason := fallbackStr(strings.TrimSpace(reason), "Large refund approval rejected by checker")
	note := "Large refund approval rejected: " + cleanReason
	traceID, traceparent := traceMetaFromContext(ctx)

	res, err := s.store.TransitionReturnRequest(compCtx, store.ReturnTransitionParams{
		ReturnRequestID:        curRR.ID,
		ExpectedStatus:         orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
		TargetStatus:           orderv1.ReturnStatus_RETURN_STATUS_ESCALATED,
		ActorID:                fallbackStr(strings.TrimSpace(actorID), "payment-service"),
		ActorRole:              "system",
		Note:                   note,
		OutboxReason:           "refund_rejected",
		RefundID:               &refID,
		RefundApprovalStatus:   &rejectedStatus,
		IncrementRefundAttempt: true,
		UpdateDeadline:         true,
		DeadlineAt:             nil,
		TraceID:                traceID,
		Traceparent:            traceparent,
		Now:                    s.nowFn(),
	})
	if err != nil {
		if errors.Is(err, statemachine.ErrInvalidReturnTransition) {
			return s.store.GetReturnRequest(compCtx, curRR.ID, "")
		}
		return nil, err
	}
	s.notifyOutbox()
	return res.Return, nil
}

// transitionReturnRefundShortfallEscalatedLocked transitions a partially-settled REFUNDING return
// to ESCALATED (preserving settled legs and buyer fee withholding) when a top-up leg cannot be
// created to reach the authoritative net refund ceiling (S1-01). Caller holds refund lock.
func (s *OrderService) transitionReturnRefundShortfallEscalatedLocked(
	ctx context.Context,
	curRR db.ReturnRequest,
	reason string,
) (*store.ReturnAggregate, error) {
	if curRR.RefundDone {
		return s.store.GetReturnRequest(ctx, curRR.ID, "")
	}
	compCtx, cancel := detachedCompensationContext(ctx, s.cfg.GRPCCallTimeout)
	defer cancel()

	cleanReason := fallbackStr(strings.TrimSpace(reason), "Unable to complete remaining return refund shortfall")
	note := "Return refund shortfall escalated for manual resolution: " + cleanReason
	traceID, traceparent := traceMetaFromContext(ctx)

	res, err := s.store.TransitionReturnRequest(compCtx, store.ReturnTransitionParams{
		ReturnRequestID:         curRR.ID,
		ExpectedStatus:          orderv1.ReturnStatus_RETURN_STATUS_REFUNDING,
		TargetStatus:            orderv1.ReturnStatus_RETURN_STATUS_ESCALATED,
		ActorID:                 "order-service",
		ActorRole:               "system",
		Note:                    note,
		OutboxReason:            "refund_shortfall",
		EscalateRefundShortfall: true,
		UpdateDeadline:          true,
		DeadlineAt:              nil,
		TraceID:                 traceID,
		Traceparent:             traceparent,
		Now:                     s.nowFn(),
	})
	if err != nil {
		if errors.Is(err, statemachine.ErrInvalidReturnTransition) {
			return s.store.GetReturnRequest(compCtx, curRR.ID, "")
		}
		return nil, err
	}
	s.notifyOutbox()
	return res.Return, nil
}

// onPaymentRefundRejectedForReturn handles payment.refund_rejected under the per-return lock,
// supporting both normal in-order delivery (matching saved refund_id) and out-of-order delivery
// arriving before return_requests persisted refund_id, while cleanly ignoring manual admin refunds
// that do not belong to an approval-gated REFUNDING return.
func (s *OrderService) onPaymentRefundRejectedForReturn(ctx context.Context, payload events.PaymentRefundRejectedPayload) error {
	orderID, ok, rErr := s.resolveOrderIDFromRefundRef(ctx, payload.OrderID, payload.PaymentID)
	if rErr != nil {
		return rErr
	}
	if !ok || orderID == "" {
		return nil
	}
	retAgg, err := s.store.GetReturnRequest(ctx, "", orderID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return nil
		}
		return err
	}
	if statemachine.StringToReturnStatus(retAgg.Request.Status) != orderv1.ReturnStatus_RETURN_STATUS_REFUNDING {
		return nil
	}

	unlock := s.idemLocks.Lock("refund:" + retAgg.Request.ID)
	defer unlock()

	latest, err := s.store.GetReturnRequest(ctx, retAgg.Request.ID, "")
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return nil
		}
		return err
	}
	curRR := latest.Request
	// Only F11 approval-gated REFUNDING returns that have not yet executed a refund may be re-escalated.
	if statemachine.StringToReturnStatus(curRR.Status) != orderv1.ReturnStatus_RETURN_STATUS_REFUNDING ||
		curRR.RefundDone ||
		!curRR.RequireApprovalIfLarge {
		return nil
	}

	payloadRefID := strings.TrimSpace(payload.RefundID)
	legs := store.ParseRefundLegs(curRR.RefundLegsJSON)
	matchedLeg := len(legs) > 0 && store.MatchRefundLegIndex(legs, payloadRefID, payload.IdempotencyKey) >= 0
	if !matchedLeg {
		switch statemachine.MatchReturnRefundEvent(curRR.OrderID, curRR.RefundID, curRR.RefundAttempt, payloadRefID, payload.IdempotencyKey) {
		case statemachine.ReturnRefundMatchMatched:
		case statemachine.ReturnRefundMatchMissingKeys:
			s.logger.WarnContext(ctx, "payment.refund_rejected missing refund_id/idempotency_key correlation for approval-gated REFUNDING return; ignoring",
				"order_id", curRR.OrderID,
				"return_request_id", curRR.ID,
				"saved_refund_id", curRR.RefundID,
				"event_refund_id", payloadRefID,
				"idempotency_key", payload.IdempotencyKey,
			)
			return nil
		default:
			return nil
		}
	}

	_, err = s.transitionReturnRefundRejectedLocked(
		ctx,
		curRR,
		payloadRefID,
		payload.RejectedBy,
		payload.Reason,
	)
	return err
}

// onPaymentRefundSettledForReturn advances a REFUNDING return to REFUNDED once ALL of its refund
// legs are settled (via payment.refund_settled or legacy/completed payment.refunded), matching
// strictly by frozen refund_legs_json, saved refund_id, or deterministic idempotency_key.
func (s *OrderService) onPaymentRefundSettledForReturn(ctx context.Context, payload events.PaymentRefundedPayload, fromSettlement bool) error {
	orderID := strings.TrimSpace(payload.OrderID)
	if orderID == "" {
		return nil
	}
	retAgg, err := s.store.GetReturnRequest(ctx, "", orderID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return nil
		}
		return err
	}
	if statemachine.StringToReturnStatus(retAgg.Request.Status) != orderv1.ReturnStatus_RETURN_STATUS_REFUNDING {
		return nil
	}

	var shouldExecute bool
	var rrSnapshot db.ReturnRequest
	func() {
		unlock := s.idemLocks.Lock("refund:" + retAgg.Request.ID)
		defer unlock()

		latest, gErr := s.store.GetReturnRequest(ctx, retAgg.Request.ID, "")
		if gErr != nil {
			err = gErr
			return
		}
		curRR := latest.Request
		if statemachine.StringToReturnStatus(curRR.Status) != orderv1.ReturnStatus_RETURN_STATUS_REFUNDING {
			return
		}
		payloadRefID := strings.TrimSpace(payload.RefundID)
		legs := store.ParseRefundLegs(curRR.RefundLegsJSON)
		if len(legs) > 0 {
			legIdx := store.MatchRefundLegIndex(legs, payloadRefID, payload.IdempotencyKey)
			if legIdx < 0 {
				switch statemachine.MatchReturnRefundEvent(curRR.OrderID, curRR.RefundID, curRR.RefundAttempt, payloadRefID, payload.IdempotencyKey) {
				case statemachine.ReturnRefundMatchMatched:
					if len(legs) == 1 {
						legIdx = 0
					}
				case statemachine.ReturnRefundMatchMissingKeys:
					s.logger.WarnContext(ctx, "payment refund event missing refund_id/idempotency_key correlation for REFUNDING return; ignoring",
						"order_id", curRR.OrderID,
						"return_request_id", curRR.ID,
						"saved_refund_id", curRR.RefundID,
						"event_refund_id", payloadRefID,
						"idempotency_key", payload.IdempotencyKey,
					)
					return
				default:
					// R2-ord-02: An external manual refund just settled on this order. If this
					// non-approval-gated return was waiting on external settlement (uncreated leg
					// or all own legs settled with refund_done deferred), wake executeRefundingSideEffects.
					if fromSettlement && !curRR.RefundDone &&
						!strings.EqualFold(curRR.RefundApprovalStatus, "PENDING_APPROVAL") &&
						!strings.EqualFold(curRR.RefundApprovalStatus, "REJECTED") &&
						(store.HasUncreatedRefundLeg(curRR.RefundLegsJSON) || store.AllRefundLegsSettled(legs)) {
						shouldExecute = true
						rrSnapshot = curRR
					}
					return
				}
			}
			if legIdx < 0 {
				return
			}
			settledMethod := store.NormalizeRefundMethod(payload.Method)
			needsLegUpdate := (!curRR.RefundDone && !legs[legIdx].Settled) ||
				(fromSettlement && settledMethod != "" && strings.TrimSpace(legs[legIdx].RefundMethod) == "")
			if needsLegUpdate {
				if !fromSettlement && !curRR.RequireApprovalIfLarge && !strings.EqualFold(curRR.RefundApprovalStatus, "PENDING_APPROVAL") {
					return
				}
				compCtx, cancel := detachedCompensationContext(ctx, s.cfg.GRPCCallTimeout)
				defer cancel()
				legUpd := legs[legIdx]
				legUpd.RefundID = fallbackStr(payloadRefID, legUpd.RefundID)
				legUpd.Status = "DONE"
				legUpd.Settled = true
				if settledMethod != "" {
					legUpd.RefundMethod = settledMethod
				}
				attempt := curRR.RefundAttempt
				// S1-02: Never flip refund_done inside onPaymentRefundSettledForReturn; only mark
				// the leg settled and wake executeRefundingSideEffects to check ListRefunds + invariant.
				saveParams := store.SaveReturnRefundLegsParams{
					ReturnRequestID:       curRR.ID,
					ExpectedRefundAttempt: &attempt,
					Legs:                  []store.RefundLeg{legUpd},
					DeferRefundDone:       true,
				}
				if legIdx == 0 {
					saveParams.PrimaryRefundID = legUpd.RefundID
				}
				if curRR.RequireApprovalIfLarge || strings.EqualFold(curRR.RefundApprovalStatus, "PENDING_APPROVAL") {
					saveParams.UpdateApprovalStatus = true
					saveParams.ApprovalStatus = "APPROVED"
				}
				updated, uErr := s.store.SaveReturnRefundLegs(compCtx, saveParams)
				if uErr != nil {
					if errors.Is(uErr, statemachine.ErrInvalidReturnTransition) {
						return
					}
					err = fmt.Errorf("mark settled return %s leg %d: %w", curRR.ID, legIdx, uErr)
					return
				}
				if updated != nil {
					curRR = *updated
					legs = store.ParseRefundLegs(curRR.RefundLegsJSON)
				}
			}
			if curRR.RefundDone || store.AllRefundLegsSettled(legs) {
				shouldExecute = true
				rrSnapshot = curRR
				return
			}
			// F11 multi-leg: checker approved leg 0 and leg 0 settled, unlocking uncreated legs 1..N.
			if strings.EqualFold(curRR.RefundApprovalStatus, "APPROVED") && store.HasUncreatedRefundLeg(curRR.RefundLegsJSON) {
				shouldExecute = true
				rrSnapshot = curRR
				return
			}
			// At least one leg is still pending settlement; wait for remaining leg(s) before finalizing REFUNDED.
			return
		}

		if curRR.RefundDone {
			if statemachine.MatchReturnRefundEvent(curRR.OrderID, curRR.RefundID, curRR.RefundAttempt, payloadRefID, payload.IdempotencyKey) == statemachine.ReturnRefundMatchMatched ||
				strings.EqualFold(curRR.RefundApprovalStatus, "APPROVED") {
				shouldExecute = true
				rrSnapshot = curRR
			}
			return
		}
		if !fromSettlement && !curRR.RequireApprovalIfLarge && !strings.EqualFold(curRR.RefundApprovalStatus, "PENDING_APPROVAL") {
			return
		}
		switch statemachine.MatchReturnRefundEvent(curRR.OrderID, curRR.RefundID, curRR.RefundAttempt, payloadRefID, payload.IdempotencyKey) {
		case statemachine.ReturnRefundMatchMatched:
		case statemachine.ReturnRefundMatchMissingKeys:
			s.logger.WarnContext(ctx, "payment refund event missing refund_id/idempotency_key correlation for REFUNDING return; ignoring",
				"order_id", curRR.OrderID,
				"return_request_id", curRR.ID,
				"saved_refund_id", curRR.RefundID,
				"event_refund_id", payloadRefID,
				"idempotency_key", payload.IdempotencyKey,
			)
			return
		default:
			// R2-ord-02: An external manual refund settled while this non-approval-gated return
			// had no created leg yet (waiting on external PENDING refund). Resume side effects.
			if fromSettlement && strings.TrimSpace(curRR.RefundID) == "" &&
				!strings.EqualFold(curRR.RefundApprovalStatus, "PENDING_APPROVAL") &&
				!strings.EqualFold(curRR.RefundApprovalStatus, "REJECTED") {
				shouldExecute = true
				rrSnapshot = curRR
			}
			return
		}

		compCtx, cancel := detachedCompensationContext(ctx, s.cfg.GRPCCallTimeout)
		defer cancel()
		appliedSurcharges, sErr := s.store.ListAppliedPaidAddressSurchargesByOrderID(compCtx, curRR.OrderID)
		if sErr != nil {
			err = fmt.Errorf("list applied address surcharges for return %s: %w", curRR.ID, sErr)
			return
		}
		var amtPtr *int64
		if payload.AmountVND > 0 && (curRR.RefundAmountVND <= 0 || payload.AmountVND > curRR.RefundAmountVND) {
			amt := payload.AmountVND
			amtPtr = &amt
		}
		nextApproval := curRR.RefundApprovalStatus
		if curRR.RequireApprovalIfLarge || strings.EqualFold(curRR.RefundApprovalStatus, "PENDING_APPROVAL") {
			nextApproval = "APPROVED"
		}
		// S1-02: Never flip refund_done=true here. For a settled legacy single-payment row without
		// applied surcharges, persist a 1-element settled leg (DeferRefundDone: true) and wake
		// executeRefundingSideEffects to check ListRefunds + net ceiling invariant. When applied
		// surcharges exist (T27d P1-2), leave legs empty so executeRefundingSideEffects hydrates R1
		// and refunds P2..Pn.
		var updated *db.ReturnRequest
		var uErr error
		if len(appliedSurcharges) == 0 {
			legKey := strings.TrimSpace(payload.IdempotencyKey)
			if legKey == "" {
				legKey = returnRefundIdempotencyKey(curRR.OrderID, curRR.RefundAttempt)
			}
			legAmt := payload.AmountVND
			if legAmt <= 0 {
				legAmt = curRR.RefundAmountVND
			}
			attempt := curRR.RefundAttempt
			saveParams := store.SaveReturnRefundLegsParams{
				ReturnRequestID:       curRR.ID,
				ExpectedRefundAttempt: &attempt,
				Legs: []store.RefundLeg{{
					PaymentID:      strings.TrimSpace(payload.PaymentID),
					OrderID:        curRR.OrderID,
					AmountVND:      legAmt,
					IdempotencyKey: legKey,
					IsSurcharge:    false,
					RefundID:       fallbackStr(payloadRefID, curRR.RefundID),
					Status:         "DONE",
					Settled:        true,
					RefundMethod:   store.NormalizeRefundMethod(payload.Method),
				}},
				PrimaryRefundID: fallbackStr(payloadRefID, curRR.RefundID),
				RefundAmountVND: amtPtr,
				DeferRefundDone: true,
			}
			if curRR.RequireApprovalIfLarge || strings.EqualFold(curRR.RefundApprovalStatus, "PENDING_APPROVAL") {
				saveParams.UpdateApprovalStatus = true
				saveParams.ApprovalStatus = "APPROVED"
			}
			updated, uErr = s.store.SaveReturnRefundLegs(compCtx, saveParams)
		} else {
			updated, uErr = s.store.UpdateReturnRefundApprovalState(
				compCtx,
				curRR.ID,
				fallbackStr(payloadRefID, curRR.RefundID),
				nextApproval,
				false,
				amtPtr,
			)
		}
		if uErr != nil {
			if errors.Is(uErr, statemachine.ErrInvalidReturnTransition) {
				return
			}
			err = fmt.Errorf("record settled return %s leg state: %w", curRR.ID, uErr)
			return
		}
		if updated != nil {
			rrSnapshot = *updated
		} else {
			rrSnapshot = curRR
		}
		shouldExecute = true
	}()
	if err != nil {
		return err
	}
	if !shouldExecute {
		return nil
	}
	_, err = s.executeRefundingSideEffects(ctx, rrSnapshot, nil)
	return err
}

func (s *OrderService) getReturnShipment(ctx context.Context, orderID, trackingCode string) (*shippingv1.GetShipmentResponse, error) {
	if s.clients.Shipping == nil || strings.TrimSpace(orderID) == "" {
		return nil, status.Error(codes.NotFound, "shipping client unavailable")
	}
	// ShippingService.GetShipment is registered in internalRPCs=true (anonymous calls return Unauthenticated);
	// always mint a service token via detachedCompensationContext like CancelShipment so watchdogs and handlers both succeed.
	callCtx, cancel := detachedCompensationContext(ctx, s.cfg.GRPCCallTimeout)
	defer cancel()
	return s.clients.Shipping.GetShipment(callCtx, &shippingv1.GetShipmentRequest{
		OrderId:      orderID,
		TrackingCode: strings.TrimSpace(trackingCode),
		Direction:    shippingv1.ShipmentDirection_SHIPMENT_DIRECTION_RETURN,
	})
}

func protoShipmentStatusToString(st shippingv1.ShipmentStatus) string {
	switch st {
	case shippingv1.ShipmentStatus_SHIPMENT_STATUS_DELIVERING:
		return "delivering"
	case shippingv1.ShipmentStatus_SHIPMENT_STATUS_RETURNING:
		return "returning"
	case shippingv1.ShipmentStatus_SHIPMENT_STATUS_DELIVERED:
		return "delivered"
	case shippingv1.ShipmentStatus_SHIPMENT_STATUS_RETURNED:
		return "returned"
	case shippingv1.ShipmentStatus_SHIPMENT_STATUS_CANCELLED:
		return "cancelled"
	case shippingv1.ShipmentStatus_SHIPMENT_STATUS_FAILED:
		return "failed"
	default:
		return ""
	}
}

func (s *OrderService) syncReturnFromShipping(ctx context.Context, rr db.ReturnRequest, traceID, traceparent string, now time.Time) bool {
	shResp, err := s.getReturnShipment(ctx, rr.OrderID, rr.ReturnTrackingCode)
	if err != nil || shResp.GetShipment() == nil {
		return false
	}
	sh := shResp.GetShipment()
	shipStatusStr := protoShipmentStatusToString(sh.GetStatus())
	if shipStatusStr == "" {
		return false
	}
	var rawStatus, desc string
	if evs := shResp.GetEvents(); len(evs) > 0 {
		last := evs[len(evs)-1]
		rawStatus = last.GetRawStatus()
		desc = last.GetDescription()
	}
	if desc == "" {
		desc = "Synced return shipment status from shipping service: " + shipStatusStr
	}
	trk := sh.GetTrackingCode()
	if trk == "" {
		trk = rr.ReturnTrackingCode
	}
	outcome, aErr := s.store.ApplyReturnShipmentUpdate(ctx, store.ReturnShipmentUpdateParams{
		EventID:         "",
		EventType:       events.SubjectShipmentUpdated,
		OrderID:         rr.OrderID,
		ReturnRequestID: rr.ID,
		ShipmentStatus:  shipStatusStr,
		RawStatus:       rawStatus,
		TrackingCode:    trk,
		Description:     desc,
		InspectDuration: s.returnInspectDuration(),
		TransitDuration: returnTransitWindow,
		TraceID:         traceID,
		Traceparent:     traceparent,
		Now:             now,
	})
	if aErr != nil {
		s.logger.WarnContext(ctx, "syncReturnFromShipping failed", "return_request_id", rr.ID, "error", aErr)
		return false
	}
	if outcome.Transitioned {
		s.notifyOutbox()
		return true
	}
	return false
}

func (s *OrderService) cancelReturnShipment(ctx context.Context, orderID, reason string) (bool, error) {
	if s.clients.Shipping == nil || strings.TrimSpace(orderID) == "" {
		return false, nil
	}
	svcCtx, cancel := detachedCompensationContext(ctx, s.cfg.GRPCCallTimeout)
	defer cancel()
	err := clients.RetryIdempotent(svcCtx, 3, func(c context.Context) error {
		_, cErr := s.clients.Shipping.CancelShipment(c, &shippingv1.CancelShipmentRequest{
			OrderId:   orderID,
			Reason:    reason,
			Direction: shippingv1.ShipmentDirection_SHIPMENT_DIRECTION_RETURN,
		})
		return cErr
	})
	if err != nil && status.Code(err) == codes.NotFound {
		return true, nil
	}
	if err != nil {
		return false, err
	}
	return true, nil
}

// ScanReturnDeadlines processes expired return request deadlines
// (PENDING, AWAITING_SHIPMENT, IN_TRANSIT, REJECTED, RECEIVED, EVIDENCE_REQUESTED).
func (s *OrderService) ScanReturnDeadlines(ctx context.Context) (int, error) {
	now := s.nowFn()
	ids, err := s.store.FindExpiredReturnRequests(ctx, now, 20)
	if err != nil {
		return 0, err
	}

	handled := 0
	for _, id := range ids {
		if err := s.processExpiredReturnDeadline(ctx, id, now); err != nil {
			if errors.Is(err, statemachine.ErrInvalidReturnTransition) || errors.Is(err, store.ErrReturnDeadlineNotReached) {
				continue
			}
			s.logger.WarnContext(ctx, "return deadline sweep skipped item due to error", "return_request_id", id, "error", err)
			continue
		}
		handled++
	}
	return handled, nil
}

func (s *OrderService) processExpiredReturnDeadline(ctx context.Context, returnID string, now time.Time) error {
	agg, err := s.store.GetReturnRequest(ctx, returnID, "")
	if err != nil {
		return err
	}
	rr := agg.Request
	curStatus := statemachine.StringToReturnStatus(rr.Status)
	traceID, traceparent := traceMetaFromContext(ctx)

	deadlineSurchargeRefs, sErr := s.listAppliedPaidSurchargeRefs(ctx, rr.OrderID)
	if sErr != nil {
		return sErr
	}

	params := store.ReturnTransitionParams{
		ReturnRequestID:        rr.ID,
		ExpectedStatus:         curStatus,
		RequireDeadlineExpired: true,
		ActorID:                "order-return-watchdog",
		ActorRole:              "system",
		UpdateDeadline:         true,
		DeadlineAt:             nil,
		TraceID:                traceID,
		Traceparent:            traceparent,
		Now:                    now,
	}

	switch curStatus {
	case orderv1.ReturnStatus_RETURN_STATUS_PENDING:
		bearer := feeBearerSeller
		dl := now.Add(s.returnShipDuration())
		params.TargetStatus = orderv1.ReturnStatus_RETURN_STATUS_AWAITING_SHIPMENT
		params.ReturnFeeBearer = &bearer
		params.DeadlineAt = &dl
		params.Note = "Auto-accepted return after seller response deadline expired"
		params.SkipOutbox = s.clients.Shipping != nil
	case orderv1.ReturnStatus_RETURN_STATUS_AWAITING_SHIPMENT:
		if rr.DeadlineAt == nil || rr.DeadlineAt.After(now) {
			return store.ErrReturnDeadlineNotReached
		}
		if strings.TrimSpace(rr.ReturnTrackingCode) == "" {
			// Return shipment could never be created: escalate to admin rather than blaming/closing on buyer.
			reason := "Escalated automatically: unable to create return shipment before deadline"
			params.TargetStatus = orderv1.ReturnStatus_RETURN_STATUS_ESCALATED
			params.RequireNoTracking = true
			params.DisputeReason = &reason
			params.Note = reason
		} else {
			closeNote := "Closed automatically: buyer did not ship return within deadline"
			// Cancel RETURN shipment BEFORE closing so an already-picked-up parcel never causes buyer to lose goods + money.
			cancelled, cErr := s.cancelReturnShipment(ctx, rr.OrderID, closeNote)
			if cErr != nil {
				if status.Code(cErr) == codes.FailedPrecondition {
					// P1-2: First sync live status via GetShipment(RETURN) in case delivering/delivered webhook was missed.
					if s.syncReturnFromShipping(ctx, rr, traceID, traceparent, now) {
						return nil
					}
					// Otherwise allow up to maxReturnDeadlineExtensions (+24h each), then auto-escalate to admin.
					extended, extErr := s.store.ExtendReturnDeadline(
						ctx,
						rr.ID,
						orderv1.ReturnStatus_RETURN_STATUS_AWAITING_SHIPMENT,
						now.Add(returnPickupGraceWindow),
						now,
						maxReturnDeadlineExtensions,
					)
					if extErr != nil {
						return extErr
					}
					if extended {
						s.logger.WarnContext(ctx, "extended AWAITING_SHIPMENT deadline after CancelShipment FailedPrecondition",
							"return_request_id", rr.ID, "extension_count", rr.DeadlineExtensionCount+1)
						return nil
					}
					reason := fmt.Sprintf("Escalated automatically: return shipment could not be cancelled and remained unsynced after %d deadline extensions", maxReturnDeadlineExtensions)
					escCancelFail := true
					params.TargetStatus = orderv1.ReturnStatus_RETURN_STATUS_ESCALATED
					params.EscalatedFromCancelFailure = &escCancelFail
					params.DisputeReason = &reason
					params.Note = reason
				} else {
					return cErr
				}
			} else {
				params.TargetStatus = orderv1.ReturnStatus_RETURN_STATUS_CLOSED
				params.RequireHasTracking = true
				params.ClearReturnFee = cancelled
				params.Note = closeNote
				params.BuildCompletedOutboxFn = func(ord db.Order) (db.InsertOutboxEventParams, error) {
					return s.buildOrderCompletedOutbox(ord, traceID, traceparent, deadlineSurchargeRefs...)
				}
			}
		}
	case orderv1.ReturnStatus_RETURN_STATUS_IN_TRANSIT:
		reason := "Escalated automatically: return shipment exceeded transit deadline (14 days)"
		escTransit := true
		params.TargetStatus = orderv1.ReturnStatus_RETURN_STATUS_ESCALATED
		params.EscalatedFromTransitTimeout = &escTransit
		params.DisputeReason = &reason
		params.Note = reason
	case orderv1.ReturnStatus_RETURN_STATUS_REJECTED:
		params.TargetStatus = orderv1.ReturnStatus_RETURN_STATUS_CLOSED
		params.Note = "Closed automatically: buyer did not escalate rejection within deadline"
		params.BuildCompletedOutboxFn = func(ord db.Order) (db.InsertOutboxEventParams, error) {
			return s.buildOrderCompletedOutbox(ord, traceID, traceparent, deadlineSurchargeRefs...)
		}
	case orderv1.ReturnStatus_RETURN_STATUS_RECEIVED:
		shouldRestock := true
		requireApproval := false
		empty := ""
		params.TargetStatus = orderv1.ReturnStatus_RETURN_STATUS_REFUNDING
		params.ShouldRestock = &shouldRestock
		params.RequireApprovalIfLarge = &requireApproval
		params.RefundRequestedBy = &empty
		params.RefundID = &empty
		params.RefundApprovalStatus = &empty
		params.Note = "Auto-confirmed returned goods after seller inspection deadline expired"
	case orderv1.ReturnStatus_RETURN_STATUS_EVIDENCE_REQUESTED:
		params.TargetStatus = orderv1.ReturnStatus_RETURN_STATUS_CLOSED
		params.Note = "Closed automatically: buyer did not provide requested evidence within deadline"
		params.BuildCompletedOutboxFn = func(ord db.Order) (db.InsertOutboxEventParams, error) {
			return s.buildOrderCompletedOutbox(ord, traceID, traceparent, deadlineSurchargeRefs...)
		}
	default:
		return nil
	}

	res, err := s.store.TransitionReturnRequest(ctx, params)
	if err != nil {
		return err
	}
	if !params.SkipOutbox {
		s.notifyOutbox()
	}

	switch params.TargetStatus {
	case orderv1.ReturnStatus_RETURN_STATUS_AWAITING_SHIPMENT:
		if _, sErr := s.ensureReturnShipment(ctx, res.Return.Request, res.Order); sErr != nil {
			s.logger.WarnContext(ctx, "deadline auto-accept CreateReturnShipment failed; pending-shipment watchdog will retry",
				"return_request_id", rr.ID, "error", sErr)
		}
	case orderv1.ReturnStatus_RETURN_STATUS_REFUNDING:
		if _, rErr := s.executeRefundingSideEffects(ctx, res.Return.Request, res.Order); rErr != nil {
			s.logger.WarnContext(ctx, "deadline auto-confirm REFUNDING side effects incomplete; refunding watchdog will retry",
				"return_request_id", rr.ID, "error", rErr)
		}
	case orderv1.ReturnStatus_RETURN_STATUS_CLOSED:
		s.recordReturnShippingFeeIfNeeded(ctx, res.Return.Request)
	}
	return nil
}

// ScanReturnPendingShipments retries CreateReturnShipment for AWAITING_SHIPMENT returns that do not yet have a tracking code.
func (s *OrderService) ScanReturnPendingShipments(ctx context.Context) (int, error) {
	ids, err := s.store.FindAwaitingShipmentReturnsWithoutTracking(ctx, 20)
	if err != nil {
		return 0, err
	}
	handled := 0
	for _, id := range ids {
		agg, gErr := s.store.GetReturnRequest(ctx, id, "")
		if gErr != nil {
			continue
		}
		if _, sErr := s.ensureReturnShipment(ctx, agg.Request, nil); sErr != nil {
			s.logger.WarnContext(ctx, "retry CreateReturnShipment failed, continuing batch", "return_request_id", id, "error", sErr)
			continue
		}
		handled++
	}
	return handled, nil
}

// ScanRefundingReturns retries post-commit refund/promotion/restock side effects for returns stuck in REFUNDING.
func (s *OrderService) ScanRefundingReturns(ctx context.Context) (int, error) {
	ids, err := s.store.FindRefundingReturnRequests(ctx, 20)
	if err != nil {
		return 0, err
	}
	handled := 0
	for _, id := range ids {
		agg, gErr := s.store.GetReturnRequest(ctx, id, "")
		if gErr != nil {
			continue
		}
		if _, rErr := s.executeRefundingSideEffects(ctx, agg.Request, nil); rErr != nil {
			s.logger.WarnContext(ctx, "retry REFUNDING side effects failed, continuing batch", "return_request_id", id, "error", rErr)
			continue
		}
		handled++
	}
	return handled, nil
}

// validateExchangeSKU verifies that exchangeSKUID is an active SKU in the same shop, belongs to
// a product present in the original order, does not exceed the price of the originally purchased
// variant(s), and (when checkStock is true) has sufficient stock, returning its info and total
// quantity to replace.
func (s *OrderService) validateExchangeSKU(
	ctx context.Context,
	ordAgg *store.OrderAggregate,
	exchangeSKUID string,
	checkStock bool,
) (*productv1.SKU, int32, error) {
	if s.clients.Product == nil {
		return nil, 0, status.Error(codes.Unavailable, "product service client is not configured")
	}
	skuIDs := make([]string, 0, 1+len(ordAgg.Items))
	seen := make(map[string]struct{}, 1+len(ordAgg.Items))
	skuIDs = append(skuIDs, exchangeSKUID)
	seen[exchangeSKUID] = struct{}{}
	for _, it := range ordAgg.Items {
		id := strings.TrimSpace(it.SKUID)
		if id == "" {
			continue
		}
		if _, ok := seen[id]; ok {
			continue
		}
		seen[id] = struct{}{}
		skuIDs = append(skuIDs, id)
	}
	skuResp, err := s.clients.Product.GetSKUsBatch(ctx, &productv1.GetSKUsBatchRequest{
		SkuIds: skuIDs,
	})
	if err != nil {
		return nil, 0, wrapDownstreamError("validate exchange sku", err)
	}
	skuByID := make(map[string]*productv1.SKU, len(skuResp.GetSkus()))
	for _, sk := range skuResp.GetSkus() {
		if sk != nil && sk.GetId() != "" {
			skuByID[sk.GetId()] = sk
		}
	}
	targetSKU := skuByID[exchangeSKUID]
	if targetSKU == nil || !targetSKU.GetIsActive() {
		return nil, 0, status.Error(codes.InvalidArgument, "Mã SKU đổi hàng không tồn tại hoặc đã ngừng kinh doanh.")
	}
	if targetSKU.GetShopId() != ordAgg.Order.ShopID {
		return nil, 0, status.Error(codes.InvalidArgument, "SKU đổi hàng phải thuộc cùng cửa hàng với đơn hàng gốc.")
	}
	var qty int32
	var totalAllowedVND int64
	for _, it := range ordAgg.Items {
		if it.ProductID != targetSKU.GetProductId() || it.Quantity <= 0 {
			continue
		}
		qty += it.Quantity
		itemCapVND := it.UnitPriceVND
		if origSKU := skuByID[strings.TrimSpace(it.SKUID)]; origSKU != nil &&
			origSKU.GetProductId() == targetSKU.GetProductId() &&
			origSKU.GetShopId() == ordAgg.Order.ShopID &&
			origSKU.GetPriceVnd() > itemCapVND {
			itemCapVND = origSKU.GetPriceVnd()
		}
		if itemCapVND < 0 {
			itemCapVND = 0
		}
		totalAllowedVND += itemCapVND * int64(it.Quantity)
	}
	if qty <= 0 {
		return nil, 0, status.Error(codes.InvalidArgument, "SKU đổi hàng phải thuộc cùng sản phẩm với đơn hàng gốc.")
	}
	if targetSKU.GetPriceVnd() > totalAllowedVND/int64(qty) {
		return nil, 0, status.Error(codes.FailedPrecondition, "EXCHANGE_PRICE_HIGHER: Phân loại muốn đổi có giá cao hơn phân loại đã mua. Vui lòng chọn phân loại cùng giá hoặc chuyển sang trả hàng/hoàn tiền.")
	}
	if checkStock && targetSKU.GetAvailableStock() < qty {
		return nil, 0, status.Error(codes.FailedPrecondition, "EXCHANGE_OUT_OF_STOCK: Sản phẩm cần đổi đã hết hàng. Vui lòng chuyển sang hoàn tiền.")
	}
	return targetSKU, qty, nil
}

// executeReturnExchange reserves replacement SKU stock (forwarding caller JWT) and atomically transitions
// the return request to EXCHANGED while creating a 0-VND replacement order (UC-B09/A05).
func (s *OrderService) executeReturnExchange(
	ctx context.Context,
	caller callerIdentity,
	retID string,
	expectedStatus orderv1.ReturnStatus,
	reqExchangeSKUID string,
	note string,
	sellerEvidenceURLs []string,
	sellerEvidenceKeys []string,
	feeBearer string,
	isAdmin bool,
) (*store.ReturnAggregate, error) {
	unlock := s.idemLocks.Lock("exchange:" + retID)
	defer unlock()

	agg, err := s.store.GetReturnRequest(ctx, retID, "")
	if err != nil {
		return nil, mapStoreError(err)
	}
	if isAdmin {
		if !caller.HasCapability(auth.CapReturnsResolve) {
			return nil, status.Error(codes.PermissionDenied, "returns.resolve capability required to resolve return disputes")
		}
	} else if !canActAsReturnSeller(caller, agg.Request) {
		return nil, status.Error(codes.PermissionDenied, "only the owning shop seller can respond to this return request")
	}

	reqSKU := strings.TrimSpace(reqExchangeSKUID)
	curStatus := statemachine.StringToReturnStatus(agg.Request.Status)
	if curStatus == orderv1.ReturnStatus_RETURN_STATUS_EXCHANGED && strings.TrimSpace(agg.Request.ReplacementOrderID) != "" {
		if reqSKU != "" && reqSKU != strings.TrimSpace(agg.Request.ExchangeSKUID) {
			return nil, status.Errorf(codes.FailedPrecondition, "return request already exchanged with SKU %s", agg.Request.ExchangeSKUID)
		}
		return agg, nil
	}
	if curStatus != expectedStatus {
		return nil, status.Errorf(codes.FailedPrecondition,
			"invalid return status transition: expected %s, got %s",
			statemachine.ReturnStatusToString(expectedStatus),
			statemachine.ReturnStatusToString(curStatus))
	}
	if !isAdmin && strings.ToUpper(strings.TrimSpace(agg.Request.ReturnType)) != "EXCHANGE" {
		return nil, status.Error(codes.FailedPrecondition, "chỉ yêu cầu đổi hàng (EXCHANGE) mới được chấp nhận đổi sản phẩm")
	}

	targetSKUID := fallbackStr(reqSKU, strings.TrimSpace(agg.Request.ExchangeSKUID))
	if targetSKUID == "" {
		return nil, status.Error(codes.InvalidArgument, "exchange_sku_id is required for EXCHANGE decision")
	}

	var sellerEvJSON, sellerEvKeysJSON []byte
	if !isAdmin {
		sellerEvJSON, err = mergeEvidenceURLs(agg.Request.SellerEvidenceURLsJSON, sellerEvidenceURLs)
		if err != nil {
			return nil, err
		}
		sellerEvKeysJSON, err = mergeEvidenceKeys(agg.Request.OrderID, agg.Request.SellerEvidenceKeysJSON, sellerEvidenceKeys)
		if err != nil {
			return nil, err
		}
	}

	ordAgg, err := s.store.GetOrderWithDetails(ctx, agg.Request.OrderID)
	if err != nil {
		return nil, mapStoreError(err)
	}
	targetSKU, exchangeQty, err := s.validateExchangeSKU(ctx, ordAgg, targetSKUID, true)
	if err != nil {
		return nil, err
	}

	now := s.nowFn()
	replacementGroupID := uuid.NewString()
	replacementOrderID := uuid.NewString()
	replacementOrderCode := generateOrderCode(now)

	// Reserve replacement SKU stock using order-service's internal service token (v-07).
	if _, rErr := s.clients.Product.ReserveStock(clients.WithInternalAdminContext(ctx), &productv1.ReserveStockRequest{
		OrderId: replacementGroupID,
		Items: []*productv1.StockReservationItem{
			{
				SkuId:    targetSKU.GetId(),
				Quantity: exchangeQty,
			},
		},
	}); rErr != nil {
		code := status.Code(rErr)
		upper := strings.ToUpper(rErr.Error())
		if code == codes.FailedPrecondition || code == codes.ResourceExhausted ||
			strings.Contains(upper, "INSUFFICIENT") || strings.Contains(upper, "OUT_OF_STOCK") {
			return nil, status.Error(codes.FailedPrecondition, "EXCHANGE_OUT_OF_STOCK: Sản phẩm cần đổi đã hết hàng. Vui lòng chuyển sang hoàn tiền.")
		}
		return nil, wrapDownstreamError("reserve exchange stock", rErr)
	}

	traceID, traceparent := traceMetaFromContext(ctx)
	actorRole := "seller"
	defaultNote := "Người bán chấp nhận đổi hàng và tạo đơn thay thế 0 đồng."
	if isAdmin {
		actorRole = fallbackStr(caller.Role, "admin")
		defaultNote = "Quản trị viên phê duyệt đổi hàng và tạo đơn thay thế 0 đồng."
	}
	finalNote := fallbackStr(note, defaultNote)

	itemWeight := targetSKU.GetWeightGrams()
	if itemWeight <= 0 {
		itemWeight = 500
	}
	exSurchargeRefs, sErr := s.listAppliedPaidSurchargeRefs(ctx, agg.Request.OrderID)
	if sErr != nil {
		return nil, mapStoreError(sErr)
	}
	txParams := store.ReturnExchangeParams{
		ReturnRequestID:      retID,
		ExpectedStatus:       expectedStatus,
		ExchangeSKUID:        targetSKU.GetId(),
		ReplacementGroupID:   replacementGroupID,
		ReplacementOrderID:   replacementOrderID,
		ReplacementOrderCode: replacementOrderCode,
		ReplacementItem: db.InsertOrderItemParams{
			ID:          uuid.NewString(),
			OrderID:     replacementOrderID,
			SKUID:       targetSKU.GetId(),
			ProductID:   targetSKU.GetProductId(),
			ProductName: targetSKU.GetProductName(),
			SKUName:     targetSKU.GetName(),
			Quantity:    exchangeQty,
			WeightGrams: itemWeight,
			CategoryID:  targetSKU.GetCategoryId(),
		},
		ActorID:     caller.UserID,
		ActorRole:   actorRole,
		Note:        finalNote,
		TraceID:     traceID,
		Traceparent: traceparent,
		Now:         now,
		BuildCompletedOutboxFn: func(ord db.Order) (db.InsertOutboxEventParams, error) {
			return s.buildOrderCompletedOutbox(ord, traceID, traceparent, exSurchargeRefs...)
		},
	}
	if isAdmin {
		txParams.AdminNote = &note
		if feeBearer != "" {
			txParams.ReturnFeeBearer = &feeBearer
		}
	} else {
		txParams.SellerResponse = &note
		txParams.SellerEvidenceURLsJSON = sellerEvJSON
		txParams.SellerEvidenceKeysJSON = sellerEvKeysJSON
	}

	res, err := s.store.TransitionReturnExchange(ctx, txParams)
	if err != nil {
		compCtx, cancel := detachedCompensationContext(ctx, s.cfg.GRPCCallTimeout)
		defer cancel()
		if _, relErr := s.releaseStockErr(compCtx, replacementGroupID); relErr != nil {
			s.logger.WarnContext(ctx, "failed to release exchange stock after TX error",
				"return_request_id", retID, "replacement_group_id", replacementGroupID, "error", relErr)
		}
		return nil, mapStoreError(err)
	}
	if res.AlreadyExchanged {
		compCtx, cancel := detachedCompensationContext(ctx, s.cfg.GRPCCallTimeout)
		defer cancel()
		if _, relErr := s.releaseStockErr(compCtx, replacementGroupID); relErr != nil {
			s.logger.WarnContext(ctx, "failed to release redundant exchange stock on idempotent replay",
				"return_request_id", retID, "replacement_group_id", replacementGroupID, "error", relErr)
		}
		return res.Return, nil
	}

	s.notifyOutbox()
	if cErr := s.confirmGroupStockAndClear(ctx, replacementGroupID); cErr != nil {
		s.logger.WarnContext(ctx, "post-commit ConfirmStock for exchange replacement failed; watchdog will retry",
			"return_request_id", retID, "replacement_group_id", replacementGroupID, "error", cErr)
	}
	s.recordReturnShippingFeeIfNeeded(ctx, res.Return.Request)
	return res.Return, nil
}

func shouldRecordBuyerFeeInRefunding(rr db.ReturnRequest) bool {
	return strings.EqualFold(strings.TrimSpace(rr.ReturnFeeBearer), feeBearerBuyer) &&
		rr.ReturnFeeVND > 0 &&
		!rr.ReturnFeeRecorded &&
		!strings.EqualFold(strings.TrimSpace(rr.RefundApprovalStatus), "PENDING_APPROVAL") &&
		!strings.EqualFold(strings.TrimSpace(rr.RefundApprovalStatus), "REJECTED")
}

func (s *OrderService) allReturnRefundLegsCreatedForBuyerFee(ctx context.Context, rr db.ReturnRequest) bool {
	if rr.RefundDone {
		return true
	}
	legs := store.ParseRefundLegs(rr.RefundLegsJSON)
	if len(legs) > 0 {
		for _, leg := range legs {
			switch strings.ToUpper(strings.TrimSpace(leg.Status)) {
			case "", "FAILED", "PENDING_APPROVAL", "REJECTED":
				return false
			}
		}
		return true
	}
	if strings.TrimSpace(rr.RefundID) == "" {
		return false
	}
	surcharges, err := s.store.ListAppliedPaidAddressSurchargesByOrderID(ctx, rr.OrderID)
	return err == nil && len(surcharges) == 0
}

// recordReturnShippingFeeIfNeeded calls Payment.RecordReturnShippingFee idempotently by return_id
// when a completed return has return_fee_vnd > 0 (SHIP08). Errors are logged and retried by watchdog;
// they never block refund/return completion.
func (s *OrderService) recordReturnShippingFeeIfNeeded(ctx context.Context, rr db.ReturnRequest) bool {
	if rr.ReturnFeeRecorded || rr.ReturnFeeVND <= 0 || s.clients.Payment == nil {
		return false
	}
	bearerEnum, ok := feeBearerToPaymentEnum(rr.ReturnFeeBearer)
	if !ok {
		return false
	}
	st := statemachine.StringToReturnStatus(rr.Status)
	if st == orderv1.ReturnStatus_RETURN_STATUS_REFUNDING &&
		(strings.EqualFold(strings.TrimSpace(rr.RefundApprovalStatus), "PENDING_APPROVAL") ||
			strings.EqualFold(strings.TrimSpace(rr.RefundApprovalStatus), "REJECTED")) {
		return false
	}
	isRefundOutcome := st == orderv1.ReturnStatus_RETURN_STATUS_REFUNDING ||
		st == orderv1.ReturnStatus_RETURN_STATUS_REFUNDED
	effectiveBearer := bearerEnum
	if bearerEnum == paymentv1.ReturnFeeBearer_RETURN_FEE_BEARER_BUYER && !isRefundOutcome {
		effectiveBearer = paymentv1.ReturnFeeBearer_RETURN_FEE_BEARER_PLATFORM
		s.logger.InfoContext(ctx, "return closed without refund under BUYER return fee bearer; recording under PLATFORM to protect seller payout",
			"return_request_id", rr.ID,
			"order_id", rr.OrderID,
			"return_status", rr.Status,
			"stored_bearer", rr.ReturnFeeBearer,
			"effective_bearer", feeBearerPlatform,
			"fee_vnd", rr.ReturnFeeVND,
		)
	}
	compCtx, cancel := detachedCompensationContext(ctx, s.cfg.GRPCCallTimeout)
	defer cancel()

	var buyerWithheldPtr *int64
	var surchargeRefs []string
	if effectiveBearer == paymentv1.ReturnFeeBearer_RETURN_FEE_BEARER_BUYER {
		var sErr error
		surchargeRefs, sErr = s.listAppliedPaidSurchargeRefs(compCtx, rr.OrderID)
		if sErr != nil {
			s.logger.WarnContext(ctx, "listAppliedPaidSurchargeRefs failed before RecordReturnShippingFee; watchdog will retry",
				"return_request_id", rr.ID, "order_id", rr.OrderID, "error", sErr)
			return false
		}
		if rr.BuyerFeeWithheldVND != nil {
			w := min(maxInt64(0, *rr.BuyerFeeWithheldVND), rr.ReturnFeeVND)
			buyerWithheldPtr = &w
		} else {
			var ord db.Order
			var ordItems []db.OrderItem
			if rr.RefundAmountVND == 0 {
				ordAgg, oErr := s.store.GetOrderWithDetails(compCtx, rr.OrderID)
				if oErr != nil {
					s.logger.WarnContext(ctx, "GetOrderWithDetails failed before RecordReturnShippingFee; watchdog will retry",
						"return_request_id", rr.ID, "order_id", rr.OrderID, "error", oErr)
					return false
				}
				ord = ordAgg.Order
				ordItems = ordAgg.Items
			}
			w := store.ResolveBuyerReturnFeeWithheldVND(ord, ordItems, rr)
			buyerWithheldPtr = &w
		}
	}

	err := clients.RetryIdempotent(compCtx, 3, func(callCtx context.Context) error {
		_, callErr := s.clients.Payment.RecordReturnShippingFee(callCtx, &paymentv1.RecordReturnShippingFeeRequest{
			ReturnId:         rr.ID,
			OrderId:          rr.OrderID,
			ShopId:           rr.ShopID,
			FeeVnd:           rr.ReturnFeeVND,
			Bearer:           effectiveBearer,
			BuyerWithheldVnd: buyerWithheldPtr,
			SurchargeRefs:    surchargeRefs,
		})
		return callErr
	})
	if err != nil {
		s.logger.WarnContext(ctx, "RecordReturnShippingFee failed; watchdog will retry",
			"return_request_id", rr.ID, "order_id", rr.OrderID, "fee_vnd", rr.ReturnFeeVND,
			"stored_bearer", rr.ReturnFeeBearer, "effective_bearer", effectiveBearer.String(), "error", err)
		return false
	}
	if mErr := s.store.MarkReturnFeeRecorded(compCtx, rr.ID); mErr != nil {
		s.logger.WarnContext(ctx, "MarkReturnFeeRecorded failed; watchdog will retry idempotently",
			"return_request_id", rr.ID, "error", mErr)
		return false
	}
	return true
}

// ScanPendingReturnShippingFees retries Payment.RecordReturnShippingFee for completed returns
// with return_fee_vnd > 0 whose fee has not yet been marked recorded (SHIP08).
func (s *OrderService) ScanPendingReturnShippingFees(ctx context.Context) (int, error) {
	if s.clients.Payment == nil {
		return 0, nil
	}
	ids, err := s.store.FindReturnsPendingFeeRecord(ctx, 20)
	if err != nil {
		return 0, err
	}
	handled := 0
	for _, id := range ids {
		agg, gErr := s.store.GetReturnRequest(ctx, id, "")
		if gErr != nil {
			continue
		}
		if s.recordReturnShippingFeeIfNeeded(ctx, agg.Request) {
			handled++
		}
	}
	return handled, nil
}
