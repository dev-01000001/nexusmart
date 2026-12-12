package service

import (
	"context"
	"fmt"
	"os"
	"sort"
	"strings"
	"testing"

	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/user/internal/db"
)

func TestPG_ListStaffByCapability(t *testing.T) {
	if strings.TrimSpace(os.Getenv("TEST_USER_DB_URL")) == "" {
		t.Skip("set TEST_USER_DB_URL to run real Postgres integration tests")
	}

	ctx := context.Background()
	pool, _ := openTempUserPGPool(t)
	if err := db.RunMigrations(ctx, pool); err != nil {
		t.Fatalf("RunMigrations: %v", err)
	}
	srv, _, _ := newPGTestServer(t, pool, Options{})

	insertUser := func(id, email, role, st string) {
		t.Helper()
		if _, err := pool.Exec(ctx, `
			INSERT INTO users (id, full_name, email, phone, password_hash, role, status)
			VALUES ($1, $2, $3, '', 'hash', $4, $5)
		`, id, "User "+id, email, role, st); err != nil {
			t.Fatalf("insert user %s: %v", id, err)
		}
	}

	// Insert 205 active CSKH users + locked/pending/non-matching users to verify SQL filter, ORDER BY id ASC, and LIMIT 200.
	expectedActive := make([]string, 0, 205)
	for i := 1; i <= 205; i++ {
		id := fmt.Sprintf("10000000-0000-4000-8000-%012d", i)
		expectedActive = append(expectedActive, id)
		insertUser(id, fmt.Sprintf("pg-cskh-%03d@example.com", i), RoleCSKH, StatusActive)
	}
	// Smaller UUIDs that MUST be excluded (locked, pending, non-matching roles).
	insertUser("00000000-0000-4000-8000-000000000001", "pg-locked-cskh@example.com", RoleCSKH, StatusLocked)
	insertUser("00000000-0000-4000-8000-000000000002", "pg-pending-admin@example.com", RoleAdmin, StatusPendingVerification)
	insertUser("00000000-0000-4000-8000-000000000003", "pg-active-buyer@example.com", RoleBuyer, StatusActive)
	insertUser("00000000-0000-4000-8000-000000000004", "pg-active-ops@example.com", RoleOps, StatusActive)
	insertUser("00000000-0000-4000-8000-000000000005", "pg-active-mod@example.com", RoleModerator, StatusActive)

	sort.Strings(expectedActive)
	notifCtx := ctxWithService("notification-service")

	// 1. support_tickets.write excludes ops/moderator/buyer/locked/pending and caps at 200 sorted by id ASC.
	ticketResp, err := srv.ListStaffByCapability(notifCtx, &userv1.ListStaffByCapabilityRequest{
		Capability: auth.CapSupportTicketsWrite,
	})
	if err != nil {
		t.Fatalf("ListStaffByCapability(support_tickets.write): %v", err)
	}
	if len(ticketResp.GetUserIds()) != 200 {
		t.Fatalf("support_tickets.write len=%d, want 200", len(ticketResp.GetUserIds()))
	}
	for i := 0; i < 200; i++ {
		if ticketResp.GetUserIds()[i] != expectedActive[i] {
			t.Fatalf("support_tickets.write[%d]=%q, want %q", i, ticketResp.GetUserIds()[i], expectedActive[i])
		}
	}

	// 2. returns.resolve includes ops (UUID 000...0004 comes first before 100...0001) and still caps at 200.
	retResp, err := srv.ListStaffByCapability(notifCtx, &userv1.ListStaffByCapabilityRequest{
		Capability: auth.CapReturnsResolve,
	})
	if err != nil {
		t.Fatalf("ListStaffByCapability(returns.resolve): %v", err)
	}
	if len(retResp.GetUserIds()) != 200 {
		t.Fatalf("returns.resolve len=%d, want 200", len(retResp.GetUserIds()))
	}
	if retResp.GetUserIds()[0] != "00000000-0000-4000-8000-000000000004" {
		t.Fatalf("returns.resolve[0]=%q, want ops user 00000000-0000-4000-8000-000000000004", retResp.GetUserIds()[0])
	}
	if retResp.GetUserIds()[1] != expectedActive[0] {
		t.Fatalf("returns.resolve[1]=%q, want %q", retResp.GetUserIds()[1], expectedActive[0])
	}
}
