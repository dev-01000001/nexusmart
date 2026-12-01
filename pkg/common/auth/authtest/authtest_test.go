package authtest

import (
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/nexusmart/core/pkg/common/auth"
)

func TestAuthtestUserAndServiceHelpers(t *testing.T) {
	userMgr, err := NewManager("unit-user-label", auth.DefaultAccessTTL)
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	tok, _, _, err := userMgr.SignAccessToken("u-1", auth.RoleBuyer, "")
	if err != nil {
		t.Fatalf("SignAccessToken: %v", err)
	}
	claims, err := userMgr.VerifyAccessToken(tok)
	if err != nil || claims.UserID() != "u-1" || claims.Role != auth.RoleBuyer {
		t.Fatalf("VerifyAccessToken: claims=%+v err=%v", claims, err)
	}

	// Same label with different TTL verifies with same key.
	shortMgr, err := NewManager("unit-user-label", time.Millisecond)
	if err != nil {
		t.Fatalf("NewManager(short): %v", err)
	}
	expTok, _, _, err := shortMgr.SignAccessToken("u-1", auth.RoleBuyer, "")
	if err != nil {
		t.Fatalf("SignAccessToken(short): %v", err)
	}
	time.Sleep(5 * time.Millisecond)
	if _, err := userMgr.VerifyAccessToken(expTok); err == nil {
		t.Fatal("expected expired user token to fail")
	}

	// Custom claims signed with user key (e.g., nil iat / custom jti / service-on-user-key rejection).
	customTok, err := SignAccessTokenWithClaims("unit-user-label", auth.Claims{
		Role: auth.RoleBuyer,
		RegisteredClaims: jwt.RegisteredClaims{
			Subject: "u-custom",
			ID:      "jti-custom",
		},
	})
	if err != nil {
		t.Fatalf("SignAccessTokenWithClaims: %v", err)
	}
	cClaims, err := userMgr.VerifyAccessToken(customTok)
	if err != nil || cClaims.UserID() != "u-custom" || cClaims.JTI() != "jti-custom" || cClaims.IssuedAt != nil {
		t.Fatalf("custom claims mismatch: %+v err=%v", cClaims, err)
	}

	// Service ring verifies peers signed under same label, rejects wrong label & wrong identity.
	svcVerifier, err := NewServiceVerifier("unit-svc-label")
	if err != nil {
		t.Fatalf("NewServiceVerifier: %v", err)
	}
	if err := auth.CheckDisjointKids(userMgr, svcVerifier); err != nil {
		t.Fatalf("CheckDisjointKids: %v", err)
	}
	orderMgr, err := NewServiceManager("order-service", "unit-svc-label", auth.ServiceTokenTTL)
	if err != nil {
		t.Fatalf("NewServiceManager: %v", err)
	}
	orderTok, err := orderMgr.SignServiceToken("order-service")
	if err != nil {
		t.Fatalf("SignServiceToken: %v", err)
	}
	if _, err := orderMgr.SignServiceToken("payment-service"); err == nil {
		t.Fatal("expected identity mismatch error for payment-service on order-service manager")
	}
	payTok, err := SignServiceToken("unit-svc-label", "payment-service", auth.ServiceTokenTTL)
	if err != nil {
		t.Fatalf("SignServiceToken(payment-service): %v", err)
	}
	for wantSvc, raw := range map[string]string{"order-service": orderTok, "payment-service": payTok} {
		sc, vErr := svcVerifier.VerifyServiceToken(raw)
		if vErr != nil || sc.Service != wantSvc {
			t.Fatalf("VerifyServiceToken(%s): claims=%+v err=%v", wantSvc, sc, vErr)
		}
	}

	wrongTok, err := SignServiceToken("other-svc-label", "order-service", auth.ServiceTokenTTL)
	if err != nil {
		t.Fatalf("SignServiceToken(wrong): %v", err)
	}
	if _, err := svcVerifier.VerifyServiceToken(wrongTok); err == nil {
		t.Fatal("expected wrong-label service token to be rejected")
	}
}
