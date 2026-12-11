package service

import (
	"testing"
	"time"

	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestUCA06_GetPlatformUserStats_SupportsUpTo1825Days(t *testing.T) {
	// Now = 2026-12-11 15:00 VN = 2026-12-11 08:00 UTC.
	clk := newW2BClock(time.Date(2026, 12, 11, 8, 0, 0, 0, time.UTC))
	srv, store, _, _, _ := newW2BHarness(t, Options{Now: clk.Now})

	admin, _ := seedUserAndShop(store, "Admin A06", "admin-a06@example.com", RoleAdmin, StatusActive, "", time.Date(2023, 1, 15, 3, 0, 0, 0, time.UTC))
	_, _ = seedUserAndShop(store, "Buyer A06", "buyer-a06@example.com", RoleBuyer, StatusActive, "", time.Date(2024, 2, 29, 5, 0, 0, 0, time.UTC))
	adminCtx := ctxWithUser(admin.ID, RoleAdmin, "")

	// 1. "3 năm" preset (1095 days inclusive: 2023-12-13 .. 2026-12-11, includes 2024 leap day) must succeed.
	span3y, err := srv.GetPlatformUserStats(adminCtx, &userv1.GetPlatformUserStatsRequest{
		FromDate: "2023-12-13",
		ToDate:   "2026-12-11",
	})
	if err != nil {
		t.Fatalf("3-year (1095-day) span must succeed, got %v", err)
	}
	if len(span3y.GetDaily()) != 1095 {
		t.Fatalf("want 1095 daily points, got %d", len(span3y.GetDaily()))
	}
	if span3y.GetNewUsers() != 1 {
		t.Fatalf("want 1 new user inside 3-year window, got %d", span3y.GetNewUsers())
	}

	// 2. Exact 1825-day inclusive span (2021-12-13 .. 2026-12-11) must succeed.
	span1825, err := srv.GetPlatformUserStats(adminCtx, &userv1.GetPlatformUserStatsRequest{
		FromDate: "2021-12-13",
		ToDate:   "2026-12-11",
	})
	if err != nil {
		t.Fatalf("exact 1825-day span must succeed, got %v", err)
	}
	if len(span1825.GetDaily()) != 1825 {
		t.Fatalf("want 1825 daily points, got %d", len(span1825.GetDaily()))
	}
	if span1825.GetNewUsers() != 2 {
		t.Fatalf("want 2 new users inside 1825-day window, got %d", span1825.GetNewUsers())
	}

	// 3. 1826-day span (2021-12-12 .. 2026-12-11) must fail with InvalidArgument.
	if _, err := srv.GetPlatformUserStats(adminCtx, &userv1.GetPlatformUserStatsRequest{
		FromDate: "2021-12-12",
		ToDate:   "2026-12-11",
	}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("1826-day span: want InvalidArgument, got %v", err)
	}
}
