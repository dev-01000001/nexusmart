package service

import (
	"context"
	"log/slog"
	"strings"
	"time"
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
	ShopViolationKindProhibitedCategoryProduct = "PROHIBITED_CATEGORY_PRODUCT"
	ShopViolationKindOrderConfirmTimeout       = "ORDER_CONFIRM_TIMEOUT"
	ShopViolationKindOrderShipTimeout          = "ORDER_SHIP_TIMEOUT"
	ShopViolationKindPriceInflation            = "PRICE_INFLATION"

	maxShopViolationRefIDLen = 128
	maxShopViolationNoteRune = 1000
)

func expectedShopViolationRefType(kind string) (string, bool) {
	switch kind {
	case ShopViolationKindProhibitedCategoryProduct:
		return "product", true
	case ShopViolationKindOrderConfirmTimeout, ShopViolationKindOrderShipTimeout:
		return "order", true
	case ShopViolationKindPriceInflation:
		return "shop_discount_program", true
	default:
		return "", false
	}
}

func truncateRunes(s string, maxRunes int) string {
	if utf8.RuneCountInString(s) <= maxRunes {
		return s
	}
	var b strings.Builder
	b.Grow(len(s))
	count := 0
	for _, r := range s {
		if count >= maxRunes {
			break
		}
		b.WriteRune(r)
		count++
	}
	return b.String()
}

func toProtoShopViolation(v db.ShopViolation) *userv1.ShopViolation {
	return &userv1.ShopViolation{
		Id:               v.ID,
		ShopId:           v.ShopID,
		Kind:             v.Kind,
		RefType:          v.RefType,
		RefId:            v.RefID,
		Note:             v.Note,
		CreatedByService: v.CreatedByService,
		CreatedAt:        timestamppb.New(v.CreatedAt),
	}
}

func allowedServiceForShopViolationKind(kind string) string {
	switch kind {
	case ShopViolationKindProhibitedCategoryProduct:
		return "product-service"
	case ShopViolationKindOrderConfirmTimeout, ShopViolationKindOrderShipTimeout:
		return "order-service"
	case ShopViolationKindPriceInflation:
		return "promotion-service"
	default:
		return ""
	}
}

// RecordShopViolation records a shop violation idempotently per (kind, ref_id).
// Internal service-token only (allowlisted: product-service, order-service, promotion-service).
func (s *Server) RecordShopViolation(ctx context.Context, req *userv1.RecordShopViolationRequest) (*userv1.RecordShopViolationResponse, error) {
	claims, err := requireAuthClaims(ctx)
	if err != nil {
		return nil, err
	}
	if claims.Service == "" {
		return nil, status.Error(codes.PermissionDenied, "service token required")
	}
	if claims.Service != "product-service" && claims.Service != "order-service" && claims.Service != "promotion-service" {
		return nil, status.Error(codes.PermissionDenied, "service identity not allowed to record shop violations")
	}

	shopID := strings.TrimSpace(req.GetShopId())
	kind := strings.TrimSpace(req.GetKind())
	refType := strings.TrimSpace(req.GetRefType())
	refID := strings.TrimSpace(req.GetRefId())
	note := truncateRunes(strings.TrimSpace(req.GetNote()), maxShopViolationNoteRune)

	if shopID == "" || refID == "" {
		return nil, status.Error(codes.InvalidArgument, "shop_id and ref_id are required")
	}
	if len(refID) > maxShopViolationRefIDLen {
		return nil, status.Error(codes.InvalidArgument, "ref_id is too long")
	}
	expectedRefType, ok := expectedShopViolationRefType(kind)
	if !ok {
		return nil, status.Error(codes.InvalidArgument, "invalid violation kind")
	}
	if allowedSvc := allowedServiceForShopViolationKind(kind); allowedSvc == "" || claims.Service != allowedSvc {
		return nil, status.Error(codes.PermissionDenied, "service identity not allowed for this violation kind")
	}
	if refType == "" {
		refType = expectedRefType
	} else if refType != expectedRefType {
		return nil, status.Errorf(codes.InvalidArgument, "ref_type must be %q for kind %s", expectedRefType, kind)
	}
	if !isValidUUID(shopID) {
		return nil, status.Error(codes.NotFound, "shop not found")
	}

	var (
		recorded       db.ShopViolation
		alreadyExisted bool
	)
	now := time.Now().UTC()
	newID := uuid.NewString()

	err = s.store.WithTx(ctx, func(q db.Querier) error {
		shop, txErr := q.GetShopByID(ctx, shopID)
		if txErr != nil {
			if isNotFoundErr(txErr) {
				return status.Error(codes.NotFound, "shop not found")
			}
			return txErr
		}
		params := db.InsertShopViolationParams{
			ID:               newID,
			ShopID:           shop.ID,
			Kind:             kind,
			RefType:          refType,
			RefID:            refID,
			Note:             note,
			CreatedByService: claims.Service,
			CreatedAt:        now,
		}
		rows, txErr := q.InsertShopViolation(ctx, params)
		if txErr != nil {
			return txErr
		}
		if rows == 0 {
			alreadyExisted = true
			existing, gErr := q.GetShopViolationByKindAndRef(ctx, db.GetShopViolationByKindAndRefParams{
				Kind:  kind,
				RefID: refID,
			})
			if gErr != nil {
				return gErr
			}
			recorded = existing
			return nil
		}
		recorded = db.ShopViolation(params)
		return nil
	})
	if err != nil {
		if _, ok := status.FromError(err); ok {
			return nil, err
		}
		return nil, status.Error(codes.Internal, "failed to record shop violation")
	}

	s.log.InfoContext(ctx, "shop violation recorded",
		slog.String("shop_id", recorded.ShopID),
		slog.String("kind", recorded.Kind),
		slog.String("ref_type", recorded.RefType),
		slog.String("ref_id", recorded.RefID),
		slog.String("created_by_service", recorded.CreatedByService),
		slog.Bool("already_existed", alreadyExisted),
	)
	return &userv1.RecordShopViolationResponse{
		Violation:      toProtoShopViolation(recorded),
		AlreadyExisted: alreadyExisted,
	}, nil
}

// ListShopViolations returns paginated violations for a shop.
// Staff with shops.read may inspect any existing shop; sellers may only inspect their own shop from verified JWT claims.
func (s *Server) ListShopViolations(ctx context.Context, req *userv1.ListShopViolationsRequest) (*userv1.ListShopViolationsResponse, error) {
	claims, err := s.requireAuthClaims(ctx)
	if err != nil {
		return nil, err
	}
	if claims.Service != "" {
		return nil, status.Error(codes.PermissionDenied, "end-user authentication required")
	}

	var targetShopID string
	switch {
	case auth.HasCapability(claims, auth.CapShopsRead):
		targetShopID = strings.TrimSpace(req.GetShopId())
		if targetShopID == "" {
			return nil, status.Error(codes.InvalidArgument, "shop_id is required")
		}
		if !isValidUUID(targetShopID) {
			return nil, status.Error(codes.NotFound, "shop not found")
		}
		if _, gErr := s.store.GetShopByID(ctx, targetShopID); gErr != nil {
			if isNotFoundErr(gErr) {
				return nil, status.Error(codes.NotFound, "shop not found")
			}
			return nil, status.Error(codes.Internal, "failed to load shop")
		}
	case strings.EqualFold(claims.Role, RoleSeller):
		claimShopID := strings.TrimSpace(claims.ShopID)
		if claimShopID == "" {
			return nil, status.Error(codes.PermissionDenied, "seller shop claim missing")
		}
		if reqShopID := strings.TrimSpace(req.GetShopId()); reqShopID != "" && reqShopID != claimShopID {
			return nil, status.Error(codes.PermissionDenied, "cannot view violations of another shop")
		}
		targetShopID = claimShopID
	default:
		return nil, status.Error(codes.PermissionDenied, "insufficient permissions to list shop violations")
	}

	page, pageSize, err := normalizePagination(req.GetPage(), req.GetPageSize())
	if err != nil {
		return nil, err
	}
	offset := (page - 1) * pageSize

	rows, err := s.store.ListShopViolations(ctx, db.ListShopViolationsParams{
		ShopID: targetShopID,
		Limit:  pageSize,
		Offset: offset,
	})
	if err != nil {
		return nil, status.Error(codes.Internal, "failed to list shop violations")
	}
	total, err := s.store.CountShopViolations(ctx, targetShopID)
	if err != nil {
		return nil, status.Error(codes.Internal, "failed to count shop violations")
	}

	out := make([]*userv1.ShopViolation, 0, len(rows))
	for _, r := range rows {
		out = append(out, toProtoShopViolation(r))
	}
	return &userv1.ListShopViolationsResponse{
		Violations: out,
		Total:      total,
	}, nil
}
