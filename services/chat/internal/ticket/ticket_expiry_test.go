package ticket

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/golang-jwt/jwt/v5"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/redis/go-redis/v9"
)

func TestTicketRedeem_RejectsExpiredOriginalJWT(t *testing.T) {
	mr := miniredis.RunT(t)
	rdb := redis.NewClient(&redis.Options{Addr: mr.Addr()})
	defer rdb.Close()

	mgr, err := NewManager(rdb, "test-expiry-ticket-secret", 60*time.Second)
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	ctx := context.Background()

	// 1. Original JWT already expired while Redis ticket is still within its 60s TTL.
	expiredClaims := &auth.Claims{
		Role: "buyer",
		RegisteredClaims: jwt.RegisteredClaims{
			Subject:   "buyer-exp-1",
			ID:        "jti-exp-1",
			IssuedAt:  jwt.NewNumericDate(time.Now().UTC().Add(-15 * time.Minute)),
			ExpiresAt: jwt.NewNumericDate(time.Now().UTC().Add(-2 * time.Second)),
		},
	}
	expiredTicket, _, err := mgr.Create(ctx, expiredClaims)
	if err != nil {
		t.Fatalf("Create expired ticket: %v", err)
	}
	if _, err := mgr.Redeem(ctx, expiredTicket); !errors.Is(err, ErrInvalidTicket) {
		t.Fatalf("Redeem with expired JWT exp: got err=%v, want ErrInvalidTicket", err)
	}

	// 2. Original JWT expiring right now (exp == now) must also be rejected.
	boundaryClaims := &auth.Claims{
		Role: "buyer",
		RegisteredClaims: jwt.RegisteredClaims{
			Subject:   "buyer-exp-boundary",
			ID:        "jti-exp-boundary",
			IssuedAt:  jwt.NewNumericDate(time.Now().UTC().Add(-15 * time.Minute)),
			ExpiresAt: jwt.NewNumericDate(time.Now().UTC()),
		},
	}
	boundaryTicket, _, err := mgr.Create(ctx, boundaryClaims)
	if err != nil {
		t.Fatalf("Create boundary ticket: %v", err)
	}
	if _, err := mgr.Redeem(ctx, boundaryTicket); !errors.Is(err, ErrInvalidTicket) {
		t.Fatalf("Redeem at exact JWT exp boundary: got err=%v, want ErrInvalidTicket", err)
	}

	// 3. Valid JWT with 15s remaining succeeds, and minted ws_token exp does not outlive original JWT.
	remainingExp := time.Now().UTC().Add(15 * time.Second).Truncate(time.Second)
	validClaims := &auth.Claims{
		Role: "buyer",
		RegisteredClaims: jwt.RegisteredClaims{
			Subject:   "buyer-exp-valid",
			ID:        "jti-exp-valid",
			IssuedAt:  jwt.NewNumericDate(time.Now().UTC().Add(-14 * time.Minute)),
			ExpiresAt: jwt.NewNumericDate(remainingExp),
		},
	}
	validTicket, _, err := mgr.Create(ctx, validClaims)
	if err != nil {
		t.Fatalf("Create valid ticket: %v", err)
	}
	redeemed, err := mgr.Redeem(ctx, validTicket)
	if err != nil {
		t.Fatalf("Redeem valid ticket failed: %v", err)
	}
	wsClaims, err := mgr.VerifyWSToken(redeemed.WSToken)
	if err != nil {
		t.Fatalf("VerifyWSToken failed: %v", err)
	}
	if wsClaims.ExpiresAt == nil || wsClaims.ExpiresAt.Time.After(remainingExp) {
		t.Fatalf("ws_token exp (%v) must not outlive original JWT exp (%v)", wsClaims.ExpiresAt, remainingExp)
	}
}
