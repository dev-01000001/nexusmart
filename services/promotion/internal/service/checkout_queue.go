package service

import (
	"context"
	"strings"
	"time"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	promotionv1 "github.com/nexusmart/core/gen/go/nexusmart/promotion/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/promotion/internal/lua"
)

const (
	checkoutQueueFullMsg = "CHECKOUT_QUEUE_FULL: Sản phẩm đang có quá nhiều người chờ đặt. Vui lòng thử lại sau ít phút."
	// checkoutQueueTTL outlives the longest wait (10,000 buyers at 20 per second is about 8 minutes).
	checkoutQueueTTL = 30 * time.Minute
)

// SetCheckoutQueueRate sets how many ordinary orders per second one SKU takes before buyers wait. 0 turns it off.
func (s *PromotionService) SetCheckoutQueueRate(admitPerSecond int) {
	s.checkoutQueueRate = max(0, admitPerSecond)
}

func (s *PromotionService) checkoutQueueInput(skuID, userID string) lua.FlashQueueInput {
	in := s.flashQueueInput(lua.CheckoutQueueID(skuID), userID, nil, s.nowFn())
	in.AdmitPerSecond = s.checkoutQueueRate
	in.QueueTTL = checkoutQueueTTL
	return in
}

// AdmitCheckout gives every SKU its own waiting room, which starts by itself: the first orders of each second
// pass at once, later ones wait in line. Only order-service calls it, right before it reserves stock.
func (s *PromotionService) AdmitCheckout(ctx context.Context, req *promotionv1.AdmitCheckoutRequest) (*promotionv1.AdmitCheckoutResponse, error) {
	claims, ok := auth.ClaimsFromContext(ctx)
	if !ok {
		return nil, status.Error(codes.Unauthenticated, "authentication required")
	}
	if claims.Service != orderServiceTokenName {
		return nil, status.Error(codes.PermissionDenied, "only order-service may admit checkouts")
	}
	userID := strings.TrimSpace(req.GetUserId())
	if userID == "" {
		return nil, status.Error(codes.InvalidArgument, "user_id is required")
	}
	if s.checkoutQueueRate == 0 {
		return &promotionv1.AdmitCheckoutResponse{Admitted: true}, nil
	}
	if s.engine == nil {
		return nil, status.Error(codes.Unavailable, "checkout queue unavailable")
	}

	for _, skuID := range req.GetSkuIds() {
		out, err := s.engine.JoinFlashSaleQueue(ctx, s.checkoutQueueInput(skuID, userID))
		if err != nil {
			return nil, status.Errorf(codes.Unavailable, "join checkout queue: %v", err)
		}
		switch out.State {
		case lua.FlashQueueStateAdmitted:
			// Not spent yet: when a later SKU makes the buyer wait, this turn stays theirs until it expires.
		case lua.FlashQueueStateFull:
			return nil, status.Error(codes.ResourceExhausted, checkoutQueueFullMsg)
		default:
			if err := s.engine.RememberCheckoutQueue(ctx, userID, skuID, checkoutQueueTTL); err != nil {
				return nil, status.Errorf(codes.Unavailable, "remember checkout queue: %v", err)
			}
			return &promotionv1.AdmitCheckoutResponse{Position: out.Position, TotalWaiting: out.TotalWaiting}, nil
		}
	}
	if err := s.engine.SpendCheckoutAdmissions(ctx, userID, req.GetSkuIds()); err != nil {
		return nil, status.Errorf(codes.Unavailable, "spend checkout admissions: %v", err)
	}
	return &promotionv1.AdmitCheckoutResponse{Admitted: true}, nil
}

// GetCheckoutQueueStatus tells the caller their place and keeps it alive. ADMITTED and NOT_IN_QUEUE both mean
// "send the order again": the turn is kept on the server, bound to the caller's account.
func (s *PromotionService) GetCheckoutQueueStatus(ctx context.Context, _ *promotionv1.GetCheckoutQueueStatusRequest) (*promotionv1.GetCheckoutQueueStatusResponse, error) {
	claims, err := requireEndUserClaims(ctx)
	if err != nil {
		return nil, err
	}
	userID := strings.TrimSpace(claims.UserID())
	if userID == "" {
		return nil, status.Error(codes.Unauthenticated, "authentication required")
	}
	notWaiting := &promotionv1.GetCheckoutQueueStatusResponse{
		Status: promotionv1.FlashSaleQueueStatus_FLASH_SALE_QUEUE_STATUS_NOT_IN_QUEUE,
	}
	if s.checkoutQueueRate == 0 {
		return notWaiting, nil
	}
	if s.engine == nil {
		return nil, status.Error(codes.Unavailable, "checkout queue unavailable")
	}
	skuID, err := s.engine.CheckoutQueueOf(ctx, userID)
	if err != nil {
		return nil, status.Errorf(codes.Unavailable, "get checkout queue: %v", err)
	}
	if skuID == "" {
		return notWaiting, nil
	}
	out, err := s.engine.GetFlashSaleQueueStatus(ctx, s.checkoutQueueInput(skuID, userID))
	if err != nil {
		return nil, status.Errorf(codes.Unavailable, "get checkout queue status: %v", err)
	}
	switch out.State {
	case lua.FlashQueueStateAdmitted, lua.FlashQueueStateAlreadyAdmitted:
		return &promotionv1.GetCheckoutQueueStatusResponse{
			Status:       promotionv1.FlashSaleQueueStatus_FLASH_SALE_QUEUE_STATUS_ADMITTED,
			TotalWaiting: out.TotalWaiting,
		}, nil
	case lua.FlashQueueStateWaiting:
		return &promotionv1.GetCheckoutQueueStatusResponse{
			Status:       promotionv1.FlashSaleQueueStatus_FLASH_SALE_QUEUE_STATUS_WAITING,
			Position:     out.Position,
			TotalWaiting: out.TotalWaiting,
			RetryAfterMs: out.RetryAfterMS,
		}, nil
	default:
		return notWaiting, nil
	}
}
