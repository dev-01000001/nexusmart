package server

import (
	"context"
	"strings"
	"time"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	"github.com/nexusmart/core/pkg/common/auth"
)

const (
	platformStatsDateLayout  = "2006-01-02"
	maxPlatformStatsDays     = 1825 // ~5 years (UC-A06)
	defaultPlatformStatsDays = 30
)

// vietnamLocation is fixed UTC+07:00 (Asia/Ho_Chi_Minh has no DST).
var vietnamLocation = time.FixedZone("Asia/Ho_Chi_Minh", 7*3600)

func parsePlatformStatsDateRange(fromRaw, toRaw string, now time.Time) (startUTC, endUTC time.Time, err error) {
	nowVN := now.In(vietnamLocation)
	todayVN := time.Date(nowVN.Year(), nowVN.Month(), nowVN.Day(), 0, 0, 0, 0, vietnamLocation)

	fromRaw = strings.TrimSpace(fromRaw)
	toRaw = strings.TrimSpace(toRaw)

	var toDay time.Time
	if toRaw == "" {
		toDay = todayVN
	} else {
		if len(toRaw) != len(platformStatsDateLayout) {
			return time.Time{}, time.Time{}, status.Error(codes.InvalidArgument, "to_date must be YYYY-MM-DD")
		}
		parsed, pErr := time.ParseInLocation(platformStatsDateLayout, toRaw, vietnamLocation)
		if pErr != nil {
			return time.Time{}, time.Time{}, status.Error(codes.InvalidArgument, "to_date must be YYYY-MM-DD")
		}
		toDay = parsed
	}

	var fromDay time.Time
	if fromRaw == "" {
		fromDay = toDay.AddDate(0, 0, -(defaultPlatformStatsDays - 1))
	} else {
		if len(fromRaw) != len(platformStatsDateLayout) {
			return time.Time{}, time.Time{}, status.Error(codes.InvalidArgument, "from_date must be YYYY-MM-DD")
		}
		parsed, pErr := time.ParseInLocation(platformStatsDateLayout, fromRaw, vietnamLocation)
		if pErr != nil {
			return time.Time{}, time.Time{}, status.Error(codes.InvalidArgument, "from_date must be YYYY-MM-DD")
		}
		fromDay = parsed
	}

	if fromDay.After(toDay) {
		return time.Time{}, time.Time{}, status.Error(codes.InvalidArgument, "from_date must not be after to_date")
	}

	numDays := int(toDay.Sub(fromDay)/(24*time.Hour)) + 1
	if numDays > maxPlatformStatsDays {
		return time.Time{}, time.Time{}, status.Error(codes.InvalidArgument, "date range must not exceed 1825 days")
	}

	return fromDay.UTC(), toDay.AddDate(0, 0, 1).UTC(), nil
}

// GetPlatformProductStats returns platform-wide product KPIs for admin reports (UC-A06).
// Requires end-user JWT with reports.read capability (super_admin, admin, accountant, ops).
func (s *Server) GetPlatformProductStats(ctx context.Context, req *productv1.GetPlatformProductStatsRequest) (*productv1.GetPlatformProductStatsResponse, error) {
	if _, err := requireCapability(ctx, auth.CapReportsRead); err != nil {
		return nil, err
	}

	startUTC, endUTC, err := parsePlatformStatsDateRange(req.GetFromDate(), req.GetToDate(), s.now())
	if err != nil {
		return nil, err
	}

	stats, err := s.store.GetPlatformProductStats(ctx, startUTC, endUTC)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "get platform product stats: %v", err)
	}

	return &productv1.GetPlatformProductStatsResponse{
		ActiveProducts:     stats.ActiveProducts,
		NewProductsInRange: stats.NewProductsInRange,
		PendingModeration:  stats.PendingModeration,
		TotalProducts:      stats.TotalProducts,
	}, nil
}
