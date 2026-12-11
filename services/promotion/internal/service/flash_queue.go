package service

import (
	"context"
	"errors"
	"log/slog"
	"strings"
	"time"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"

	promotionv1 "github.com/nexusmart/core/gen/go/nexusmart/promotion/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/promotion/internal/domain"
	"github.com/nexusmart/core/services/promotion/internal/lua"
	"github.com/nexusmart/core/services/promotion/internal/store"
)

const (
	flashSaleNotActiveMsg      = "FLASH_SALE_NOT_ACTIVE: Chương trình Flash Sale chưa bắt đầu hoặc đã kết thúc."
	flashSaleAdmissionReqMsg   = "FLASH_SALE_ADMISSION_REQUIRED: Chương trình Flash Sale đang có lượng truy cập lớn. Vui lòng xếp hàng chờ lượt mua."
	flashSaleAdmissionInvMsg   = "FLASH_SALE_ADMISSION_INVALID: Lượt mua Flash Sale đã hết hạn hoặc không hợp lệ. Vui lòng xếp hàng lại."
	flashSaleQueueFullMsg      = "FLASH_SALE_QUEUE_FULL: Hàng đợi Flash Sale hiện đã đầy. Vui lòng thử lại sau."
	flashSaleQueueExtraTTL     = 5 * time.Minute
	flashSaleQueueDefaultStale = 60 * time.Second
)

// SetFlashQueueConfig configures waiting-queue admission rate, maximum size, and token TTL (capped at 120s).
func (s *PromotionService) SetFlashQueueConfig(admitPerSecond, maxSize, admissionTTLSeconds int) {
	if admitPerSecond > 0 {
		s.flashQueueAdmitPerSec = admitPerSecond
	}
	if maxSize > 0 {
		s.flashQueueMaxSize = maxSize
	}
	if admissionTTLSeconds > 0 {
		if admissionTTLSeconds > lua.MaxFlashAdmissionTTLSeconds {
			admissionTTLSeconds = lua.MaxFlashAdmissionTTLSeconds
		}
		s.flashQueueAdmissionTTL = time.Duration(admissionTTLSeconds) * time.Second
	}
}

func (s *PromotionService) flashQueueInput(flashSaleID, userID string, fs *domain.FlashSale, now time.Time) lua.FlashQueueInput {
	admitPerSec := s.flashQueueAdmitPerSec
	if admitPerSec <= 0 {
		admitPerSec = lua.DefaultFlashAdmitPerSecond
	}
	maxSize := s.flashQueueMaxSize
	if maxSize <= 0 {
		maxSize = lua.DefaultFlashQueueMaxSize
	}
	admitTTL := s.flashQueueAdmissionTTL
	if admitTTL <= 0 || admitTTL > lua.MaxFlashAdmissionTTLSeconds*time.Second {
		admitTTL = lua.MaxFlashAdmissionTTLSeconds * time.Second
	}
	queueTTL := admitTTL
	if fs != nil && fs.EndsAt.After(now) {
		if rem := fs.EndsAt.Sub(now) + flashSaleQueueExtraTTL; rem > queueTTL {
			queueTTL = rem
		}
	}
	return lua.FlashQueueInput{
		FlashSaleID:    flashSaleID,
		UserID:         userID,
		Now:            now,
		AdmitPerSecond: admitPerSec,
		MaxSize:        maxSize,
		AdmissionTTL:   admitTTL,
		QueueTTL:       queueTTL,
		StaleTimeout:   flashSaleQueueDefaultStale,
	}
}

func isFlashSaleWindowActive(fs *domain.FlashSale, now time.Time) bool {
	if fs == nil {
		return false
	}
	return fs.Status != domain.FlashWindowStatusEnded && !now.Before(fs.StartsAt) && now.Before(fs.EndsAt)
}

func isFlashSaleWindowEnded(fs *domain.FlashSale, now time.Time) bool {
	if fs == nil {
		return true
	}
	return fs.Status == domain.FlashWindowStatusEnded || !now.Before(fs.EndsAt)
}

// JoinFlashSaleQueue enqueues the authenticated buyer into a flash sale waiting room (Redis ZSET)
// and issues a short-lived (<= 120s), single-use admission_token when their turn arrives (UC-B16).
func (s *PromotionService) JoinFlashSaleQueue(ctx context.Context, req *promotionv1.JoinFlashSaleQueueRequest) (*promotionv1.JoinFlashSaleQueueResponse, error) {
	claims, err := requireEndUserClaims(ctx)
	if err != nil {
		return nil, err
	}
	userID := strings.TrimSpace(claims.UserID())
	if userID == "" {
		return nil, status.Error(codes.Unauthenticated, "authentication required")
	}
	if err := validateKeySegment("user_id", userID); err != nil {
		return nil, status.Error(codes.InvalidArgument, err.Error())
	}

	flashSaleID := strings.TrimSpace(req.GetFlashSaleId())
	if flashSaleID == "" {
		return nil, status.Error(codes.InvalidArgument, "flash_sale_id is required")
	}
	if err := validateKeySegment("flash_sale_id", flashSaleID); err != nil {
		return nil, status.Error(codes.InvalidArgument, err.Error())
	}

	fs, err := s.store.GetFlashSale(ctx, flashSaleID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return nil, status.Error(codes.NotFound, "flash sale not found")
		}
		return nil, status.Errorf(codes.Internal, "get flash sale: %v", err)
	}

	now := s.nowFn()
	if !isFlashSaleWindowActive(fs, now) {
		return nil, status.Error(codes.FailedPrecondition, flashSaleNotActiveMsg)
	}
	if !fs.QueueEnabled {
		return &promotionv1.JoinFlashSaleQueueResponse{
			FlashSaleId: fs.ID,
			Status:      promotionv1.FlashSaleQueueStatus_FLASH_SALE_QUEUE_STATUS_ADMITTED,
		}, nil
	}
	if s.engine == nil {
		return nil, status.Error(codes.Unavailable, "flash sale queue unavailable")
	}

	out, err := s.engine.JoinFlashSaleQueue(ctx, s.flashQueueInput(fs.ID, userID, fs, now))
	if err != nil {
		return nil, status.Errorf(codes.Unavailable, "join flash sale queue: %v", err)
	}

	switch out.State {
	case lua.FlashQueueStateAdmitted:
		return &promotionv1.JoinFlashSaleQueueResponse{
			FlashSaleId:        fs.ID,
			Status:             promotionv1.FlashSaleQueueStatus_FLASH_SALE_QUEUE_STATUS_ADMITTED,
			Position:           0,
			TotalWaiting:       out.TotalWaiting,
			AdmissionToken:     out.AdmissionToken,
			AdmissionExpiresAt: timestamppb.New(now.Add(out.AdmissionTTL)),
			RetryAfterMs:       0,
		}, nil
	case lua.FlashQueueStateAlreadyAdmitted:
		return &promotionv1.JoinFlashSaleQueueResponse{
			FlashSaleId:        fs.ID,
			Status:             promotionv1.FlashSaleQueueStatus_FLASH_SALE_QUEUE_STATUS_ADMITTED,
			Position:           0,
			TotalWaiting:       out.TotalWaiting,
			AdmissionExpiresAt: timestamppb.New(now.Add(out.AdmissionTTL)),
			RetryAfterMs:       0,
		}, nil
	case lua.FlashQueueStateWaiting:
		return &promotionv1.JoinFlashSaleQueueResponse{
			FlashSaleId:  fs.ID,
			Status:       promotionv1.FlashSaleQueueStatus_FLASH_SALE_QUEUE_STATUS_WAITING,
			Position:     out.Position,
			TotalWaiting: out.TotalWaiting,
			RetryAfterMs: out.RetryAfterMS,
		}, nil
	case lua.FlashQueueStateFull:
		return nil, status.Error(codes.ResourceExhausted, flashSaleQueueFullMsg)
	default:
		return nil, status.Errorf(codes.Internal, "unexpected flash sale queue state: %s", out.State)
	}
}

// GetFlashSaleQueueStatus checks the authenticated buyer's position in the flash sale waiting queue
// and promotes them with a single-use admission_token once their turn arrives (UC-B16).
func (s *PromotionService) GetFlashSaleQueueStatus(ctx context.Context, req *promotionv1.GetFlashSaleQueueStatusRequest) (*promotionv1.GetFlashSaleQueueStatusResponse, error) {
	claims, err := requireEndUserClaims(ctx)
	if err != nil {
		return nil, err
	}
	userID := strings.TrimSpace(claims.UserID())
	if userID == "" {
		return nil, status.Error(codes.Unauthenticated, "authentication required")
	}
	if err := validateKeySegment("user_id", userID); err != nil {
		return nil, status.Error(codes.InvalidArgument, err.Error())
	}

	flashSaleID := strings.TrimSpace(req.GetFlashSaleId())
	if flashSaleID == "" {
		return nil, status.Error(codes.InvalidArgument, "flash_sale_id is required")
	}
	if err := validateKeySegment("flash_sale_id", flashSaleID); err != nil {
		return nil, status.Error(codes.InvalidArgument, err.Error())
	}

	fs, err := s.store.GetFlashSale(ctx, flashSaleID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return nil, status.Error(codes.NotFound, "flash sale not found")
		}
		return nil, status.Errorf(codes.Internal, "get flash sale: %v", err)
	}

	now := s.nowFn()
	if isFlashSaleWindowEnded(fs, now) {
		return &promotionv1.GetFlashSaleQueueStatusResponse{
			FlashSaleId: fs.ID,
			Status:      promotionv1.FlashSaleQueueStatus_FLASH_SALE_QUEUE_STATUS_ENDED,
		}, nil
	}
	if now.Before(fs.StartsAt) {
		return &promotionv1.GetFlashSaleQueueStatusResponse{
			FlashSaleId: fs.ID,
			Status:      promotionv1.FlashSaleQueueStatus_FLASH_SALE_QUEUE_STATUS_NOT_IN_QUEUE,
		}, nil
	}
	if !fs.QueueEnabled {
		return &promotionv1.GetFlashSaleQueueStatusResponse{
			FlashSaleId: fs.ID,
			Status:      promotionv1.FlashSaleQueueStatus_FLASH_SALE_QUEUE_STATUS_ADMITTED,
		}, nil
	}
	if s.engine == nil {
		return nil, status.Error(codes.Unavailable, "flash sale queue unavailable")
	}

	out, err := s.engine.GetFlashSaleQueueStatus(ctx, s.flashQueueInput(fs.ID, userID, fs, now))
	if err != nil {
		return nil, status.Errorf(codes.Unavailable, "get flash sale queue status: %v", err)
	}

	switch out.State {
	case lua.FlashQueueStateAdmitted:
		return &promotionv1.GetFlashSaleQueueStatusResponse{
			FlashSaleId:        fs.ID,
			Status:             promotionv1.FlashSaleQueueStatus_FLASH_SALE_QUEUE_STATUS_ADMITTED,
			Position:           0,
			TotalWaiting:       out.TotalWaiting,
			AdmissionToken:     out.AdmissionToken,
			AdmissionExpiresAt: timestamppb.New(now.Add(out.AdmissionTTL)),
			RetryAfterMs:       0,
		}, nil
	case lua.FlashQueueStateAlreadyAdmitted:
		return &promotionv1.GetFlashSaleQueueStatusResponse{
			FlashSaleId:        fs.ID,
			Status:             promotionv1.FlashSaleQueueStatus_FLASH_SALE_QUEUE_STATUS_ADMITTED,
			Position:           0,
			TotalWaiting:       out.TotalWaiting,
			AdmissionExpiresAt: timestamppb.New(now.Add(out.AdmissionTTL)),
			RetryAfterMs:       0,
		}, nil
	case lua.FlashQueueStateWaiting:
		return &promotionv1.GetFlashSaleQueueStatusResponse{
			FlashSaleId:  fs.ID,
			Status:       promotionv1.FlashSaleQueueStatus_FLASH_SALE_QUEUE_STATUS_WAITING,
			Position:     out.Position,
			TotalWaiting: out.TotalWaiting,
			RetryAfterMs: out.RetryAfterMS,
		}, nil
	case lua.FlashQueueStateNotInQueue:
		return &promotionv1.GetFlashSaleQueueStatusResponse{
			FlashSaleId:  fs.ID,
			Status:       promotionv1.FlashSaleQueueStatus_FLASH_SALE_QUEUE_STATUS_NOT_IN_QUEUE,
			Position:     0,
			TotalWaiting: out.TotalWaiting,
		}, nil
	default:
		return nil, status.Errorf(codes.Internal, "unexpected flash sale queue state: %s", out.State)
	}
}

// ConsumeFlashSaleAdmission atomically verifies and consumes a single-use flash sale admission token.
// Restricted strictly to internal service tokens issued to order-service (UC-B16).
// When none of the referenced flash sale windows have queue_enabled=true, returns admitted=true, queue_required=false.
func (s *PromotionService) ConsumeFlashSaleAdmission(ctx context.Context, req *promotionv1.ConsumeFlashSaleAdmissionRequest) (*promotionv1.ConsumeFlashSaleAdmissionResponse, error) {
	claims, ok := auth.ClaimsFromContext(ctx)
	if !ok {
		return nil, status.Error(codes.Unauthenticated, "authentication required")
	}
	if claims.Service != orderServiceTokenName {
		return nil, status.Error(codes.PermissionDenied, "only order-service may consume flash sale admission tokens")
	}

	userID := strings.TrimSpace(req.GetUserId())
	if userID == "" {
		return nil, status.Error(codes.InvalidArgument, "user_id is required")
	}
	if err := validateKeySegment("user_id", userID); err != nil {
		return nil, status.Error(codes.InvalidArgument, err.Error())
	}

	windowIDs := make([]string, 0, 1+len(req.GetFlashSaleItemIds()))
	seenWindows := make(map[string]struct{})
	addWindow := func(id string) error {
		id = strings.TrimSpace(id)
		if id == "" {
			return nil
		}
		if err := validateKeySegment("flash_sale_id", id); err != nil {
			return status.Error(codes.InvalidArgument, err.Error())
		}
		if _, exists := seenWindows[id]; exists {
			return nil
		}
		seenWindows[id] = struct{}{}
		windowIDs = append(windowIDs, id)
		return nil
	}

	if err := addWindow(req.GetFlashSaleId()); err != nil {
		return nil, err
	}
	for _, rawItemID := range req.GetFlashSaleItemIds() {
		itemID := strings.TrimSpace(rawItemID)
		if itemID == "" {
			continue
		}
		item, err := s.store.GetFlashSaleItem(ctx, itemID)
		if err != nil {
			if errors.Is(err, store.ErrNotFound) {
				return nil, status.Errorf(codes.NotFound, "flash sale item %s not found", itemID)
			}
			return nil, status.Errorf(codes.Internal, "get flash sale item %s: %v", itemID, err)
		}
		if err := addWindow(item.FlashSaleID); err != nil {
			return nil, err
		}
	}
	if len(windowIDs) == 0 {
		return nil, status.Error(codes.InvalidArgument, "flash_sale_id or flash_sale_item_ids is required")
	}

	queuedWindows := make([]*domain.FlashSale, 0, len(windowIDs))
	for _, wid := range windowIDs {
		fs, err := s.store.GetFlashSale(ctx, wid)
		if err != nil {
			if errors.Is(err, store.ErrNotFound) {
				return nil, status.Errorf(codes.NotFound, "flash sale %s not found", wid)
			}
			return nil, status.Errorf(codes.Internal, "get flash sale %s: %v", wid, err)
		}
		if fs.QueueEnabled {
			queuedWindows = append(queuedWindows, fs)
		}
	}

	if len(queuedWindows) == 0 {
		return &promotionv1.ConsumeFlashSaleAdmissionResponse{
			Admitted:      true,
			QueueRequired: false,
			FlashSaleId:   windowIDs[0],
		}, nil
	}
	if len(queuedWindows) > 1 {
		return nil, status.Error(codes.FailedPrecondition, flashSaleAdmissionInvMsg)
	}

	target := queuedWindows[0]
	now := s.nowFn()
	if !isFlashSaleWindowActive(target, now) {
		return nil, status.Error(codes.FailedPrecondition, flashSaleNotActiveMsg)
	}

	rawToken := strings.TrimSpace(req.GetAdmissionToken())
	if rawToken == "" {
		return nil, status.Error(codes.FailedPrecondition, flashSaleAdmissionReqMsg)
	}
	if s.engine == nil {
		return nil, status.Error(codes.Unavailable, "flash sale queue unavailable")
	}

	consumed, err := s.engine.ConsumeFlashSaleAdmission(ctx, target.ID, userID, rawToken)
	if err != nil {
		return nil, status.Errorf(codes.Unavailable, "consume flash sale admission: %v", err)
	}
	if !consumed {
		return nil, status.Error(codes.FailedPrecondition, flashSaleAdmissionInvMsg)
	}

	return &promotionv1.ConsumeFlashSaleAdmissionResponse{
		Admitted:      true,
		QueueRequired: true,
		FlashSaleId:   target.ID,
	}, nil
}

func (s *PromotionService) clearFlashSaleQueueBestEffort(ctx context.Context, flashSaleID string) {
	if s.engine == nil || flashSaleID == "" {
		return
	}
	if err := s.engine.ClearFlashSaleQueue(ctx, flashSaleID); err != nil {
		s.logger.WarnContext(ctx, "failed to clear flash sale waiting queue",
			slog.String("flash_sale_id", flashSaleID),
			slog.String("error", err.Error()),
		)
	}
}
