package service

import (
	"context"
	"errors"
	"log/slog"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/google/uuid"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/user/internal/db"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"
)

const (
	errMsgShopNotFound          = "SHOP_NOT_FOUND: Không tìm thấy cửa hàng hoặc cửa hàng hiện không hoạt động."
	errMsgInvalidVacationUntil  = "INVALID_VACATION_UNTIL: Thời điểm mở lại cửa hàng phải nằm trong tương lai."
	errMsgVacationUntilTooFar   = "INVALID_VACATION_UNTIL: Thời điểm mở lại cửa hàng không được vượt quá 90 ngày kể từ hiện tại."
	maxVacationMessageRunes     = 200
	maxVacationDuration         = 90 * 24 * time.Hour
	actionSellerShopVacationUpd = "seller.shop.vacation.update"
)

// effectiveShopVacation evaluates whether a shop's vacation mode is currently active at now.
// An expired vacation_until (vacation_until <= now) is treated as not on vacation.
func effectiveShopVacation(vacationMode bool, vacationMessage string, vacationUntil *time.Time, now time.Time) (bool, string, *timestamppb.Timestamp) {
	if !vacationMode {
		return false, "", nil
	}
	if vacationUntil != nil && !now.Before(*vacationUntil) {
		return false, "", nil
	}
	var ts *timestamppb.Timestamp
	if vacationUntil != nil {
		ts = timestamppb.New(vacationUntil.UTC())
	}
	return true, vacationMessage, ts
}

// sanitizeVacationMessage removes control characters and validates the 200-rune limit.
func sanitizeVacationMessage(raw string) (string, error) {
	var b strings.Builder
	b.Grow(len(raw))
	for _, r := range raw {
		if r < 0x20 || r == 0x7f || unicode.IsControl(r) {
			continue
		}
		b.WriteRune(r)
	}
	cleaned := strings.TrimSpace(b.String())
	if utf8.RuneCountInString(cleaned) > maxVacationMessageRunes {
		return "", errors.New("Thông báo tạm nghỉ tối đa 200 ký tự.")
	}
	return cleaned, nil
}

// FollowShop adds the authenticated buyer/user as a follower of an ACTIVE shop (idempotent; UC-B21).
func (s *Server) FollowShop(ctx context.Context, req *userv1.FollowShopRequest) (*userv1.FollowShopResponse, error) {
	claims, err := s.requireAuthClaims(ctx)
	if err != nil {
		return nil, err
	}
	if claims.Service != "" {
		return nil, status.Error(codes.PermissionDenied, "end-user authentication required")
	}
	userID := strings.TrimSpace(claims.UserID())
	if !isValidUUID(userID) {
		return nil, status.Error(codes.NotFound, "user not found")
	}

	shopID := strings.TrimSpace(req.GetShopId())
	if shopID == "" {
		return nil, status.Error(codes.InvalidArgument, "shop_id is required")
	}
	if !isValidUUID(shopID) {
		return nil, status.Error(codes.NotFound, errMsgShopNotFound)
	}

	var count int64
	now := s.now()
	err = s.store.WithTx(ctx, func(q db.Querier) error {
		shop, txErr := q.GetShopByID(ctx, shopID)
		if txErr != nil {
			if isNotFoundErr(txErr) {
				return status.Error(codes.NotFound, errMsgShopNotFound)
			}
			return txErr
		}
		if shop.Status != ShopStatusActive {
			return status.Error(codes.NotFound, errMsgShopNotFound)
		}
		if _, txErr = q.InsertShopFollower(ctx, db.InsertShopFollowerParams{
			ShopID:    shop.ID,
			UserID:    userID,
			CreatedAt: now,
		}); txErr != nil {
			return txErr
		}
		count, txErr = q.CountShopFollowers(ctx, shop.ID)
		return txErr
	})
	if err != nil {
		if _, ok := status.FromError(err); ok {
			return nil, err
		}
		return nil, status.Error(codes.Internal, "failed to follow shop")
	}

	return &userv1.FollowShopResponse{
		Following:     true,
		FollowerCount: count,
	}, nil
}

// UnfollowShop removes the authenticated user from an ACTIVE shop's followers (idempotent; UC-B21).
func (s *Server) UnfollowShop(ctx context.Context, req *userv1.UnfollowShopRequest) (*userv1.UnfollowShopResponse, error) {
	claims, err := s.requireAuthClaims(ctx)
	if err != nil {
		return nil, err
	}
	if claims.Service != "" {
		return nil, status.Error(codes.PermissionDenied, "end-user authentication required")
	}
	userID := strings.TrimSpace(claims.UserID())
	if !isValidUUID(userID) {
		return nil, status.Error(codes.NotFound, "user not found")
	}

	shopID := strings.TrimSpace(req.GetShopId())
	if shopID == "" {
		return nil, status.Error(codes.InvalidArgument, "shop_id is required")
	}
	if !isValidUUID(shopID) {
		return nil, status.Error(codes.NotFound, errMsgShopNotFound)
	}

	var count int64
	err = s.store.WithTx(ctx, func(q db.Querier) error {
		shop, txErr := q.GetShopByID(ctx, shopID)
		if txErr != nil {
			if isNotFoundErr(txErr) {
				return status.Error(codes.NotFound, errMsgShopNotFound)
			}
			return txErr
		}
		if shop.Status != ShopStatusActive {
			return status.Error(codes.NotFound, errMsgShopNotFound)
		}
		if _, txErr = q.DeleteShopFollower(ctx, db.DeleteShopFollowerParams{
			ShopID: shop.ID,
			UserID: userID,
		}); txErr != nil {
			return txErr
		}
		count, txErr = q.CountShopFollowers(ctx, shop.ID)
		return txErr
	})
	if err != nil {
		if _, ok := status.FromError(err); ok {
			return nil, err
		}
		return nil, status.Error(codes.Internal, "failed to unfollow shop")
	}

	return &userv1.UnfollowShopResponse{
		Following:     false,
		FollowerCount: count,
	}, nil
}

// GetShopFollowState returns follower_count and whether the optional authenticated caller follows the shop (UC-B21).
// Never exposes the list of follower identities.
func (s *Server) GetShopFollowState(ctx context.Context, req *userv1.GetShopFollowStateRequest) (*userv1.GetShopFollowStateResponse, error) {
	shopID := strings.TrimSpace(req.GetShopId())
	if shopID == "" {
		return nil, status.Error(codes.InvalidArgument, "shop_id is required")
	}

	var claims *auth.Claims
	if rawClaims, ok := auth.ClaimsFromContext(ctx); ok && rawClaims != nil {
		if rawClaims.Service != "" {
			return nil, status.Error(codes.PermissionDenied, "service identity not allowed for this RPC")
		}
		verified, err := s.requireAuthClaims(ctx)
		if err != nil {
			return nil, err
		}
		claims = verified
	}

	if !isValidUUID(shopID) {
		return nil, status.Error(codes.NotFound, errMsgShopNotFound)
	}
	shop, err := s.store.GetShopByID(ctx, shopID)
	if err != nil {
		if isNotFoundErr(err) {
			return nil, status.Error(codes.NotFound, errMsgShopNotFound)
		}
		return nil, status.Error(codes.Internal, "failed to load shop")
	}
	if shop.Status != ShopStatusActive {
		return nil, status.Error(codes.NotFound, errMsgShopNotFound)
	}

	count, err := s.store.CountShopFollowers(ctx, shop.ID)
	if err != nil {
		return nil, status.Error(codes.Internal, "failed to count shop followers")
	}

	following := false
	if claims != nil && isValidUUID(claims.UserID()) {
		following, err = s.store.IsShopFollowedByUser(ctx, db.IsShopFollowedByUserParams{
			ShopID: shop.ID,
			UserID: claims.UserID(),
		})
		if err != nil {
			return nil, status.Error(codes.Internal, "failed to check follow state")
		}
	}

	return &userv1.GetShopFollowStateResponse{
		Following:     following,
		FollowerCount: count,
	}, nil
}

func auditShopVacationSnapshot(s db.Shop) map[string]any {
	out := map[string]any{
		"shop_id":          s.ID,
		"vacation_mode":    s.VacationMode,
		"vacation_message": s.VacationMessage,
	}
	if s.VacationUntil != nil {
		out["vacation_until"] = s.VacationUntil.UTC().Format(time.RFC3339)
	}
	return out
}

// UpdateShopVacation enables or disables vacation mode for the caller's ACTIVE shop (shop_id from verified JWT; UC-B21).
func (s *Server) UpdateShopVacation(ctx context.Context, req *userv1.UpdateShopVacationRequest) (*userv1.UpdateShopVacationResponse, error) {
	claims, err := s.requireAuthClaims(ctx)
	if err != nil {
		return nil, err
	}
	if claims.Service != "" {
		return nil, status.Error(codes.PermissionDenied, "service identity not allowed for seller vacation endpoint")
	}
	shopID := strings.TrimSpace(claims.ShopID)
	if !auth.HasRole(claims, RoleSeller) || shopID == "" {
		return nil, status.Error(codes.PermissionDenied, "seller role with active shop required")
	}
	if !isValidUUID(shopID) {
		return nil, status.Error(codes.NotFound, errMsgShopNotFound)
	}

	now := s.now()
	vacationMode := req.GetVacationMode()
	var (
		vacationMessage string
		vacationUntil   *time.Time
	)
	if vacationMode {
		cleaned, msgErr := sanitizeVacationMessage(req.GetVacationMessage())
		if msgErr != nil {
			return nil, status.Error(codes.InvalidArgument, msgErr.Error())
		}
		vacationMessage = cleaned

		if ts := req.GetVacationUntil(); ts != nil {
			if !ts.IsValid() {
				return nil, status.Error(codes.InvalidArgument, errMsgInvalidVacationUntil)
			}
			until := ts.AsTime().UTC()
			if !until.After(now) {
				return nil, status.Error(codes.InvalidArgument, errMsgInvalidVacationUntil)
			}
			if until.After(now.Add(maxVacationDuration)) {
				return nil, status.Error(codes.InvalidArgument, errMsgVacationUntilTooFar)
			}
			vacationUntil = &until
		}
	}

	var (
		updated       db.Shop
		followerCount int64
	)
	err = s.store.WithTx(ctx, func(q db.Querier) error {
		shop, txErr := q.GetShopByIDForUpdate(ctx, shopID)
		if txErr != nil {
			if isNotFoundErr(txErr) {
				return status.Error(codes.NotFound, errMsgShopNotFound)
			}
			return txErr
		}
		if shop.OwnerUserID != claims.UserID() {
			return status.Error(codes.PermissionDenied, "caller is not the owner of this shop")
		}
		if shop.Status == ShopStatusSuspended {
			return status.Error(codes.FailedPrecondition, "SHOP_SUSPENDED: Cửa hàng đang bị tạm khóa, không thể thay đổi chế độ tạm nghỉ.")
		}
		if shop.Status != ShopStatusActive {
			return status.Error(codes.FailedPrecondition, "SHOP_NOT_ACTIVE: Chỉ cửa hàng đang hoạt động mới có thể thay đổi chế độ tạm nghỉ.")
		}

		updated, txErr = q.UpdateShopVacation(ctx, db.UpdateShopVacationParams{
			ID:              shop.ID,
			VacationMode:    vacationMode,
			VacationMessage: vacationMessage,
			VacationUntil:   vacationUntil,
			UpdatedAt:       now,
		})
		if txErr != nil {
			if isNotFoundErr(txErr) {
				return status.Error(codes.FailedPrecondition, "SHOP_NOT_ACTIVE: Chỉ cửa hàng đang hoạt động mới có thể thay đổi chế độ tạm nghỉ.")
			}
			return txErr
		}
		followerCount, txErr = q.CountShopFollowers(ctx, updated.ID)
		if txErr != nil {
			return txErr
		}

		_, txErr = q.InsertAuditLog(ctx, db.InsertAuditLogParams{
			ID:         uuid.NewString(),
			ActorID:    claims.UserID(),
			ActorRole:  claims.Role,
			Action:     actionSellerShopVacationUpd,
			TargetType: "shop",
			TargetID:   updated.ID,
			BeforeJSON: marshalAuditJSON(auditShopVacationSnapshot(shop)),
			AfterJSON:  marshalAuditJSON(auditShopVacationSnapshot(updated)),
			Reason:     "",
			IPAddress:  auditIPFromContext(ctx, claims, ""),
		})
		return txErr
	})
	if err != nil {
		if _, ok := status.FromError(err); ok {
			return nil, err
		}
		return nil, status.Error(codes.Internal, "failed to update shop vacation mode")
	}

	s.log.InfoContext(ctx, "shop vacation mode updated",
		slog.String("shop_id", updated.ID),
		slog.Bool("vacation_mode", updated.VacationMode),
	)

	protoShop := toProtoShopAt(updated, now)
	protoShop.FollowerCount = followerCount
	return &userv1.UpdateShopVacationResponse{Shop: protoShop}, nil
}
