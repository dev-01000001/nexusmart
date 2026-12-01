package service

import (
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/services/user/internal/db"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestUCA11_ListAuditLogsActionPrefixAndActorRoleFilters(t *testing.T) {
	srv, store, _, _, _ := newTestHarness(t)

	superAdminID := uuid.NewString()
	adminID := uuid.NewString()
	cskhID := uuid.NewString()
	sellerID := uuid.NewString()
	buyerID := uuid.NewString()

	base := time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC)
	seedLogs := []db.AuditLog{
		{ID: uuid.NewString(), ActorID: sellerID, ActorRole: RoleSeller, Action: "seller.shop.pickup_address.update", TargetType: "shop", TargetID: "s1", CreatedAt: base.Add(1 * time.Minute)},
		{ID: uuid.NewString(), ActorID: sellerID, ActorRole: RoleSeller, Action: "seller.shop_bank_account.add", TargetType: "shop_bank_account", TargetID: "b1", CreatedAt: base.Add(2 * time.Minute)},
		{ID: uuid.NewString(), ActorID: adminID, ActorRole: RoleAdmin, Action: "admin.shop.review", TargetType: "shop", TargetID: "s1", CreatedAt: base.Add(3 * time.Minute)},
		{ID: uuid.NewString(), ActorID: superAdminID, ActorRole: RoleSuperAdmin, Action: "admin.user.role.update", TargetType: "user", TargetID: "u1", CreatedAt: base.Add(4 * time.Minute)},
		{ID: uuid.NewString(), ActorID: cskhID, ActorRole: RoleCSKH, Action: "admin.user.status.update", TargetType: "user", TargetID: "u2", CreatedAt: base.Add(5 * time.Minute)},
		{ID: uuid.NewString(), ActorID: buyerID, ActorRole: RoleBuyer, Action: "user.phone.verified", TargetType: "user", TargetID: buyerID, CreatedAt: base.Add(6 * time.Minute)},
		{ID: uuid.NewString(), ActorID: adminID, ActorRole: RoleAdmin, Action: "other.seller.shop.note", TargetType: "shop", TargetID: "s2", CreatedAt: base.Add(7 * time.Minute)},
	}
	store.mu.Lock()
	store.auditLogs = append(store.auditLogs, seedLogs...)
	store.mu.Unlock()

	superCtx := ctxWithUser(superAdminID, RoleSuperAdmin, "")

	t.Run("action filters by case-insensitive prefix only and updates total", func(t *testing.T) {
		resp, err := srv.ListAuditLogs(superCtx, &userv1.ListAuditLogsRequest{
			Action:   "  SELLER.SHOP  ",
			Page:     1,
			PageSize: 20,
		})
		if err != nil {
			t.Fatalf("ListAuditLogs(action): %v", err)
		}
		if resp.GetTotal() != 2 || len(resp.GetLogs()) != 2 {
			t.Fatalf("action prefix seller.shop: want 2 logs / total=2, got len=%d total=%d logs=%+v", len(resp.GetLogs()), resp.GetTotal(), resp.GetLogs())
		}
		for _, l := range resp.GetLogs() {
			if !strings.HasPrefix(l.GetAction(), "seller.shop") {
				t.Fatalf("unexpected non-prefix match: %q", l.GetAction())
			}
		}
	})

	t.Run("wildcard characters in action are treated literally (no wildcard match)", func(t *testing.T) {
		for _, wild := range []string{"%", "_", "seller.shop_%", "admin.%"} {
			resp, err := srv.ListAuditLogs(superCtx, &userv1.ListAuditLogsRequest{
				Action:   wild,
				Page:     1,
				PageSize: 20,
			})
			if err != nil {
				t.Fatalf("ListAuditLogs(%q): %v", wild, err)
			}
			if resp.GetTotal() != 0 || len(resp.GetLogs()) != 0 {
				t.Fatalf("wildcard %q must not match unrelated rows: got total=%d logs=%+v", wild, resp.GetTotal(), resp.GetLogs())
			}
		}
	})

	t.Run("action longer than 100 runes returns InvalidArgument", func(t *testing.T) {
		longAction := strings.Repeat("a", 101)
		if _, err := srv.ListAuditLogs(superCtx, &userv1.ListAuditLogsRequest{Action: longAction}); status.Code(err) != codes.InvalidArgument {
			t.Fatalf("action >100 runes: want InvalidArgument, got %v", err)
		}
	})

	t.Run("actor_role accepts whitelisted staff + seller + buyer roles and combines with action", func(t *testing.T) {
		for _, role := range []string{"super_admin", "admin", "moderator", "cskh", "accountant", "ops", "seller", "buyer", "  SELLER  "} {
			if _, err := srv.ListAuditLogs(superCtx, &userv1.ListAuditLogsRequest{ActorRole: role}); err != nil {
				t.Fatalf("whitelisted actor_role %q rejected: %v", role, err)
			}
		}

		resp, err := srv.ListAuditLogs(superCtx, &userv1.ListAuditLogsRequest{
			ActorRole: "seller",
			Action:    "seller.shop.pickup",
			Page:      1,
			PageSize:  20,
		})
		if err != nil {
			t.Fatalf("ListAuditLogs(seller + prefix): %v", err)
		}
		if resp.GetTotal() != 1 || len(resp.GetLogs()) != 1 || resp.GetLogs()[0].GetAction() != "seller.shop.pickup_address.update" {
			t.Fatalf("combined filter mismatch: total=%d logs=%+v", resp.GetTotal(), resp.GetLogs())
		}

		buyerResp, err := srv.ListAuditLogs(superCtx, &userv1.ListAuditLogsRequest{
			ActorRole: "buyer",
			Page:      1,
			PageSize:  20,
		})
		if err != nil {
			t.Fatalf("ListAuditLogs(buyer): %v", err)
		}
		if buyerResp.GetTotal() != 1 || len(buyerResp.GetLogs()) != 1 || buyerResp.GetLogs()[0].GetAction() != "user.phone.verified" {
			t.Fatalf("buyer actor_role mismatch: total=%d logs=%+v", buyerResp.GetTotal(), buyerResp.GetLogs())
		}
	})

	t.Run("unknown actor_role returns InvalidArgument", func(t *testing.T) {
		for _, bad := range []string{"root", "hacker", "system", "guest"} {
			if _, err := srv.ListAuditLogs(superCtx, &userv1.ListAuditLogsRequest{ActorRole: bad}); status.Code(err) != codes.InvalidArgument {
				t.Fatalf("invalid actor_role %q: want InvalidArgument, got %v", bad, err)
			}
		}
	})

	t.Run("scoped role (cskh) filtering by another actor_role never leaks other actors", func(t *testing.T) {
		cskhCtx := ctxWithUser(cskhID, RoleCSKH, "")
		resp, err := srv.ListAuditLogs(cskhCtx, &userv1.ListAuditLogsRequest{
			ActorRole: "super_admin",
			Page:      1,
			PageSize:  20,
		})
		if err != nil {
			t.Fatalf("cskh ListAuditLogs(actor_role=super_admin): %v", err)
		}
		if resp.GetTotal() != 0 || len(resp.GetLogs()) != 0 {
			t.Fatalf("cskh must see 0 logs for actor_role=super_admin, got total=%d logs=%+v", resp.GetTotal(), resp.GetLogs())
		}
	})
}
