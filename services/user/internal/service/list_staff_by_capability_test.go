package service

import (
	"context"
	"fmt"
	"net"
	"sort"
	"testing"
	"time"

	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/services/user/internal/db"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
	"google.golang.org/grpc/test/bufconn"
)

func TestListStaffByCapability_FiltersActiveStaffByRolesAndSorts(t *testing.T) {
	srv, st, _, _, _ := newTestHarness(t)
	now := time.Now().UTC()

	seed := []db.User{
		{ID: "00000000-0000-4000-8000-000000000005", FullName: "Ops Active", Email: "ops@example.com", Role: RoleOps, Status: StatusActive, CreatedAt: now, UpdatedAt: now},
		{ID: "00000000-0000-4000-8000-000000000002", FullName: "Admin Active", Email: "admin@example.com", Role: RoleAdmin, Status: StatusActive, CreatedAt: now, UpdatedAt: now},
		{ID: "00000000-0000-4000-8000-000000000001", FullName: "Super Active", Email: "super@example.com", Role: RoleSuperAdmin, Status: StatusActive, CreatedAt: now, UpdatedAt: now},
		{ID: "00000000-0000-4000-8000-000000000003", FullName: "CSKH Active", Email: "cskh@example.com", Role: RoleCSKH, Status: StatusActive, CreatedAt: now, UpdatedAt: now},
		// Locked and pending staff must be excluded.
		{ID: "00000000-0000-4000-8000-000000000004", FullName: "CSKH Locked", Email: "cskh-locked@example.com", Role: RoleCSKH, Status: StatusLocked, CreatedAt: now, UpdatedAt: now},
		{ID: "00000000-0000-4000-8000-000000000006", FullName: "Admin Pending", Email: "admin-pending@example.com", Role: RoleAdmin, Status: StatusPendingVerification, CreatedAt: now, UpdatedAt: now},
		// Roles without returns.resolve / support_tickets.write must be excluded.
		{ID: "00000000-0000-4000-8000-000000000007", FullName: "Moderator Active", Email: "mod@example.com", Role: RoleModerator, Status: StatusActive, CreatedAt: now, UpdatedAt: now},
		{ID: "00000000-0000-4000-8000-000000000008", FullName: "Accountant Active", Email: "acc@example.com", Role: RoleAccountant, Status: StatusActive, CreatedAt: now, UpdatedAt: now},
		{ID: "00000000-0000-4000-8000-000000000009", FullName: "Buyer Active", Email: "buyer@example.com", Role: RoleBuyer, Status: StatusActive, CreatedAt: now, UpdatedAt: now},
		{ID: "00000000-0000-4000-8000-000000000010", FullName: "Seller Active", Email: "seller@example.com", Role: RoleSeller, Status: StatusActive, CreatedAt: now, UpdatedAt: now},
	}
	for _, u := range seed {
		st.users[u.ID] = u
	}

	notifCtx := ctxWithService("notification-service")

	// returns.resolve -> super_admin, admin, cskh, ops (active only, sorted by user_id).
	retResp, err := srv.ListStaffByCapability(notifCtx, &userv1.ListStaffByCapabilityRequest{
		Capability: auth.CapReturnsResolve,
	})
	if err != nil {
		t.Fatalf("ListStaffByCapability(returns.resolve): %v", err)
	}
	wantReturns := []string{
		"00000000-0000-4000-8000-000000000001",
		"00000000-0000-4000-8000-000000000002",
		"00000000-0000-4000-8000-000000000003",
		"00000000-0000-4000-8000-000000000005",
	}
	if len(retResp.GetUserIds()) != len(wantReturns) {
		t.Fatalf("returns.resolve user_ids=%v, want %v", retResp.GetUserIds(), wantReturns)
	}
	for i, want := range wantReturns {
		if retResp.GetUserIds()[i] != want {
			t.Fatalf("returns.resolve[%d]=%q, want %q", i, retResp.GetUserIds()[i], want)
		}
	}

	// support_tickets.write -> super_admin, admin, cskh (ops is NOT in support_tickets.write).
	ticketResp, err := srv.ListStaffByCapability(notifCtx, &userv1.ListStaffByCapabilityRequest{
		Capability: auth.CapSupportTicketsWrite,
	})
	if err != nil {
		t.Fatalf("ListStaffByCapability(support_tickets.write): %v", err)
	}
	wantTickets := []string{
		"00000000-0000-4000-8000-000000000001",
		"00000000-0000-4000-8000-000000000002",
		"00000000-0000-4000-8000-000000000003",
	}
	if len(ticketResp.GetUserIds()) != len(wantTickets) {
		t.Fatalf("support_tickets.write user_ids=%v, want %v", ticketResp.GetUserIds(), wantTickets)
	}
	for i, want := range wantTickets {
		if ticketResp.GetUserIds()[i] != want {
			t.Fatalf("support_tickets.write[%d]=%q, want %q", i, ticketResp.GetUserIds()[i], want)
		}
	}
}

func TestListStaffByCapability_InvalidCapabilityReturnsInvalidArgument(t *testing.T) {
	srv, _, _, _, _ := newTestHarness(t)
	notifCtx := ctxWithService("notification-service")

	for _, bad := range []string{"", "   ", "unknown.capability", "RETURNS.RESOLVE", "returns.resolve; DROP TABLE users"} {
		if _, err := srv.ListStaffByCapability(notifCtx, &userv1.ListStaffByCapabilityRequest{Capability: bad}); status.Code(err) != codes.InvalidArgument {
			t.Fatalf("capability=%q: want InvalidArgument, got %v", bad, err)
		}
	}
}

func TestListStaffByCapability_LimitsTo200SortedByUserID(t *testing.T) {
	srv, st, _, _, _ := newTestHarness(t)
	now := time.Now().UTC()

	allIDs := make([]string, 0, 215)
	for i := 1; i <= 215; i++ {
		id := fmt.Sprintf("00000000-0000-4000-8000-%012d", i)
		allIDs = append(allIDs, id)
		st.users[id] = db.User{
			ID:        id,
			FullName:  fmt.Sprintf("CSKH %03d", i),
			Email:     fmt.Sprintf("cskh-%03d@example.com", i),
			Role:      RoleCSKH,
			Status:    StatusActive,
			CreatedAt: now,
			UpdatedAt: now,
		}
	}
	sort.Strings(allIDs)

	resp, err := srv.ListStaffByCapability(ctxWithService("notification-service"), &userv1.ListStaffByCapabilityRequest{
		Capability: auth.CapSupportTicketsWrite,
	})
	if err != nil {
		t.Fatalf("ListStaffByCapability: %v", err)
	}
	got := resp.GetUserIds()
	if len(got) != 200 {
		t.Fatalf("expected limit 200 user_ids, got %d", len(got))
	}
	for i := range got {
		if got[i] != allIDs[i] {
			t.Fatalf("user_ids[%d]=%q, want %q", i, got[i], allIDs[i])
		}
	}
}

func TestListStaffByCapability_AuthorizationDirectAndGRPCInterceptor(t *testing.T) {
	srv, st, _, _, users := newTestHarness(t)
	svcMgr, err := authtest.NewServiceVerifier("user-test-staff-cap-key")
	if err != nil {
		t.Fatalf("new service verifier: %v", err)
	}
	now := time.Now().UTC()
	staffID := "00000000-0000-4000-8000-000000000099"
	st.users[staffID] = db.User{
		ID:        staffID,
		FullName:  "CSKH One",
		Email:     "cskh1@example.com",
		Role:      RoleCSKH,
		Status:    StatusActive,
		CreatedAt: now,
		UpdatedAt: now,
	}

	req := &userv1.ListStaffByCapabilityRequest{Capability: auth.CapReturnsResolve}

	// Direct handler checks.
	if _, err := srv.ListStaffByCapability(context.Background(), req); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("direct anonymous: want Unauthenticated, got %v", err)
	}
	for _, role := range []string{RoleBuyer, RoleSeller, RoleCSKH, RoleAdmin, RoleSuperAdmin} {
		if _, err := srv.ListStaffByCapability(ctxWithUser("u-"+role, role, ""), req); status.Code(err) != codes.PermissionDenied {
			t.Fatalf("direct end-user role=%s: want PermissionDenied, got %v", role, err)
		}
	}
	for _, otherSvc := range []string{"order-service", "payment-service", "chat-service", "assistant-service"} {
		if _, err := srv.ListStaffByCapability(ctxWithService(otherSvc), req); status.Code(err) != codes.PermissionDenied {
			t.Fatalf("direct service=%s: want PermissionDenied, got %v", otherSvc, err)
		}
	}

	// Full bufconn stack with auth.GRPCUnaryServerInterceptor.
	lis := bufconn.Listen(1 << 20)
	gs := grpc.NewServer(grpc.ChainUnaryInterceptor(auth.GRPCUnaryServerInterceptor(users, svcMgr)))
	userv1.RegisterUserServiceServer(gs, srv)
	go func() { _ = gs.Serve(lis) }()
	t.Cleanup(gs.Stop)

	conn, err := grpc.NewClient("passthrough:///bufnet",
		grpc.WithContextDialer(func(ctx context.Context, _ string) (net.Conn, error) { return lis.DialContext(ctx) }),
		grpc.WithTransportCredentials(insecure.NewCredentials()))
	if err != nil {
		t.Fatalf("dial bufconn: %v", err)
	}
	t.Cleanup(func() { _ = conn.Close() })
	client := userv1.NewUserServiceClient(conn)

	bearer := func(tok string) context.Context {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		t.Cleanup(cancel)
		return metadata.NewOutgoingContext(ctx, metadata.Pairs("authorization", "Bearer "+tok))
	}

	buyerTok, _, _, _ := users.SignAccessToken("buyer-1", RoleBuyer, "")
	adminTok, _, _, _ := users.SignAccessToken("admin-1", RoleAdmin, "")
	superTok, _, _, _ := users.SignAccessToken("super-1", RoleSuperAdmin, "")
	orderSvcTok, _ := authtest.SignServiceToken("user-test-staff-cap-key", "order-service", auth.ServiceTokenTTL)
	notifSvcTok, _ := authtest.SignServiceToken("user-test-staff-cap-key", "notification-service", auth.ServiceTokenTTL)

	// Anonymous -> Unauthenticated.
	if _, err := client.ListStaffByCapability(context.Background(), req); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("bufconn anonymous: want Unauthenticated, got %v", err)
	}
	// End-user tokens (including admin/super_admin) -> PermissionDenied.
	for name, tok := range map[string]string{"buyer": buyerTok, "admin": adminTok, "super_admin": superTok} {
		if _, err := client.ListStaffByCapability(bearer(tok), req); status.Code(err) != codes.PermissionDenied {
			t.Fatalf("bufconn %s JWT: want PermissionDenied, got %v", name, err)
		}
	}
	// Disallowed service token -> PermissionDenied.
	if _, err := client.ListStaffByCapability(bearer(orderSvcTok), req); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("bufconn order-service token: want PermissionDenied, got %v", err)
	}
	// notification-service token -> OK.
	resp, err := client.ListStaffByCapability(bearer(notifSvcTok), req)
	if err != nil {
		t.Fatalf("bufconn notification-service token: %v", err)
	}
	if len(resp.GetUserIds()) != 1 || resp.GetUserIds()[0] != staffID {
		t.Fatalf("bufconn notification-service user_ids=%v, want [%s]", resp.GetUserIds(), staffID)
	}
}
