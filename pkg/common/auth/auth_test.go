package auth

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
)

// Dev keys & sample tokens copied verbatim from .agents/briefs/kien-truc-3-4-6/dev-keys.env & dev-tokens.env.
const (
	devUserKID     = "user-dev-1"
	devUserPrivKey = "clb5jrFnLTK2hyK1O_FOsX_alagAotBJ1_53uK0uzb4"
	devUserJWKS    = `{"keys":[{"kty":"OKP","crv":"Ed25519","alg":"EdDSA","use":"sig","kid":"user-dev-1","x":"xUQncI4mCDFtgbTZuRKYCxyxsSBnofqxcBGx-zvIQr8"}]}`

	devOrderPrivKey        = "JYSSkAh4XsKA8nAWIDYoIakfyj47_Yi0LFRrWql3D3s"
	devProductPrivKey      = "tXJ37t06TYdKF8wxVDYEVKYfrHot-uyD0McJ5vvjJ7w"
	devCartPrivKey         = "HwFl6qmr6rFoJcJ_k7IJ1fws2Ct7wlKYce8oZ_vWu84"
	devPromotionPrivKey    = "laKC3Od2SiKnz_D5Zthda0YMeXaGYpQwwvkJmV8Mlxo"
	devShippingPrivKey     = "wYKQxzRTUa6HG6OPKDUzHyd0VUznY9JN8MOqlFkiU-8"
	devNotificationPrivKey = "Y9RN1OVvr5N-UgvARiwDlrx8t_9ccTZhMCGtoYZQ1-M"
	devSearchPrivKey       = "LwNEwBqc9hWCXYm0wxea0cQWg8Bse0WhBaKF50s3jpU"
	devPaymentPrivKey      = "1ANUKiXJUeW2JBIF7AUgeFLJc9m1joLUhPTmdQD9Vqs"
	devUserSvcPrivKey      = "6SDWTxl7valdlr0B16wOskVGbW3L4H4wt68p6_EVK_4"
	devChatPrivKey         = "BbgrPtBINHZVo3CoHH8ryf2qIoYPzUITIhG9l60Nm4Y"
	devAssistantPrivKey    = "ansl7UnYo1apKDUKUGPL52bgU2oGWoZVEzr_tuT9wpI"

	devServiceJWKS = `{"keys":[{"kty":"OKP","crv":"Ed25519","alg":"EdDSA","use":"sig","kid":"order-service","x":"sPkgJUYCiBrZWSbTDiPsLw6ILd2WZBJ4vrE3y8sA4LE"},{"kty":"OKP","crv":"Ed25519","alg":"EdDSA","use":"sig","kid":"product-service","x":"ad2lGY3asSaYNL2imSUuH9-cB_a61GtEFtYl6avzyAQ"},{"kty":"OKP","crv":"Ed25519","alg":"EdDSA","use":"sig","kid":"cart-service","x":"Qxb7REDkc5pUYQPvtdnZ_Tdj--8VJ_EJF0z8II0cUdw"},{"kty":"OKP","crv":"Ed25519","alg":"EdDSA","use":"sig","kid":"promotion-service","x":"aa5S1hjm9QiFJBan9woQ84Z6RvAQIamEZbfNVwOYDsw"},{"kty":"OKP","crv":"Ed25519","alg":"EdDSA","use":"sig","kid":"shipping-service","x":"VnN2EY8TA6BhHkqOKWbVbgWYJQXZd99kUiB5yAQ-rUY"},{"kty":"OKP","crv":"Ed25519","alg":"EdDSA","use":"sig","kid":"notification-service","x":"REWkdrOxerF7IpdNZ72LFH4-JcO_xc-RXESMk6OM6FU"},{"kty":"OKP","crv":"Ed25519","alg":"EdDSA","use":"sig","kid":"search-service","x":"PSjIP7qWyRqS2kgOKv_I4rQXjKQ-VoQpcAoUmWtvw9I"},{"kty":"OKP","crv":"Ed25519","alg":"EdDSA","use":"sig","kid":"payment-service","x":"Zh8hRCpPvnqKhZHL9Oyccezoxnekzi4mLgJz-PAoffQ"},{"kty":"OKP","crv":"Ed25519","alg":"EdDSA","use":"sig","kid":"user-service","x":"7cVhfBWr3bIiJUTnqHTDVXLBz7O-mJANTN2wEM0KVGA"},{"kty":"OKP","crv":"Ed25519","alg":"EdDSA","use":"sig","kid":"chat-service","x":"K2HGbqUqZfCNbh7ZOvHZWshNbDRNO28X2a6gOIPP9_g"},{"kty":"OKP","crv":"Ed25519","alg":"EdDSA","use":"sig","kid":"assistant-service","x":"ZIPjNtqkqt7hkje_C1Qh90dFDKIZi_zouClrZ-Ik068"}]}`

	sampleUserTokenBuyer             = "eyJhbGciOiJFZERTQSIsInR5cCI6IkpXVCIsImtpZCI6InVzZXItZGV2LTEifQ.eyJzdWIiOiIxMTExMTExMS0xMTExLTExMTEtMTExMS0xMTExMTExMTExMTEiLCJyb2xlIjoiYnV5ZXIiLCJqdGkiOiJ0ZXN0LWp0aS0xIiwiaWF0IjoxNzY0NTQ3MjAwLCJleHAiOjQxMDI0NDQ4MDAsImlzcyI6Im5leHVzbWFydCJ9.Yp-lKHe2mg5IjjNKYK-wod-41Y0Yw7S22zvinQgAZ5y237l85xo0yW8G0CeeadHU_cE-CNNEdDfZvZLTnAUKBQ"
	sampleServiceTokenOrder          = "eyJhbGciOiJFZERTQSIsInR5cCI6IkpXVCIsImtpZCI6Im9yZGVyLXNlcnZpY2UifQ.eyJzdWIiOiJvcmRlci1zZXJ2aWNlIiwicm9sZSI6ImFkbWluIiwic2VydmljZSI6Im9yZGVyLXNlcnZpY2UiLCJqdGkiOiJ0ZXN0LWp0aS0yIiwiaWF0IjoxNzY0NTQ3MjAwLCJleHAiOjQxMDI0NDQ4MDAsImlzcyI6Im5leHVzbWFydCJ9._sHUzYz3Jt6do4fgQvf3rz_HA-47VXAZTTOuVrqbB_DRH4-B_v5zEkmqjY-ijhL6DypX6BdpAK06vQ4hGDERAA"
	sampleServiceTokenChatForgeOrder = "eyJhbGciOiJFZERTQSIsInR5cCI6IkpXVCIsImtpZCI6Im9yZGVyLXNlcnZpY2UifQ.eyJzdWIiOiJvcmRlci1zZXJ2aWNlIiwicm9sZSI6ImFkbWluIiwic2VydmljZSI6Im9yZGVyLXNlcnZpY2UiLCJqdGkiOiJ0ZXN0LWp0aS0zIiwiaWF0IjoxNzY0NTQ3MjAwLCJleHAiOjQxMDI0NDQ4MDAsImlzcyI6Im5leHVzbWFydCJ9.WDEY6r7eO8bduKp1LRg8vPV5mgsZaxtBdNh5jnePnhva7NXTjQUF03oMi6xCAlJ-MUvSOJo8-pla1m8Fw20ACw"
)

type testKeypair struct {
	kid     string
	seedB64 string
	xB64    string
	priv    ed25519.PrivateKey
	pub     ed25519.PublicKey
}

func genTestKeypair(t *testing.T, kid string) testKeypair {
	t.Helper()
	seed := make([]byte, ed25519.SeedSize)
	if _, err := rand.Read(seed); err != nil {
		t.Fatalf("rand.Read: %v", err)
	}
	priv := ed25519.NewKeyFromSeed(seed)
	pub := priv.Public().(ed25519.PublicKey)
	return testKeypair{
		kid:     kid,
		seedB64: base64.RawURLEncoding.EncodeToString(seed),
		xB64:    base64.RawURLEncoding.EncodeToString(pub),
		priv:    priv,
		pub:     pub,
	}
}

func buildTestJWKS(t *testing.T, pairs ...testKeypair) string {
	t.Helper()
	entries := make([]jwkEntry, 0, len(pairs))
	for _, p := range pairs {
		entries = append(entries, jwkEntry{
			Kty: "OKP",
			Crv: "Ed25519",
			Alg: "EdDSA",
			Use: "sig",
			Kid: p.kid,
			X:   p.xB64,
		})
	}
	raw, err := json.Marshal(jwksDocument{Keys: entries})
	if err != nil {
		t.Fatalf("marshal jwks: %v", err)
	}
	return string(raw)
}

func TestDevTokensContractVectors(t *testing.T) {
	userVer, err := NewUserVerifier(devUserJWKS, true)
	if err != nil {
		t.Fatalf("NewUserVerifier(dev): %v", err)
	}
	svcVer, err := NewServiceVerifier(devServiceJWKS, true)
	if err != nil {
		t.Fatalf("NewServiceVerifier(dev): %v", err)
	}

	// 1. USER_TOKEN_BUYER is valid for user verifier and rejected by service verifier.
	buyerClaims, err := userVer.VerifyAccessToken(sampleUserTokenBuyer)
	if err != nil {
		t.Fatalf("USER_TOKEN_BUYER must verify: %v", err)
	}
	if buyerClaims.UserID() != "11111111-1111-1111-1111-111111111111" || buyerClaims.Role != "buyer" || buyerClaims.JTI() != "test-jti-1" {
		t.Fatalf("unexpected buyer claims: %+v", buyerClaims)
	}
	if _, err := svcVer.VerifyServiceToken(sampleUserTokenBuyer); err == nil {
		t.Fatal("USER_TOKEN_BUYER must be rejected by service verifier")
	}

	// 2. SERVICE_TOKEN_ORDER is valid for service verifier and rejected by user verifier.
	orderClaims, err := svcVer.VerifyServiceToken("Bearer " + sampleServiceTokenOrder)
	if err != nil {
		t.Fatalf("SERVICE_TOKEN_ORDER must verify: %v", err)
	}
	if orderClaims.Service != "order-service" || orderClaims.Subject != "order-service" || orderClaims.Role != ServiceRole {
		t.Fatalf("unexpected order service claims: %+v", orderClaims)
	}
	if _, err := userVer.VerifyAccessToken(sampleServiceTokenOrder); err == nil {
		t.Fatal("SERVICE_TOKEN_ORDER must be rejected by user verifier")
	}

	// 3. SERVICE_TOKEN_CHAT_FORGING_ORDER MUST be rejected by both verifiers.
	if _, err := svcVer.VerifyServiceToken(sampleServiceTokenChatForgeOrder); err == nil {
		t.Fatal("SERVICE_TOKEN_CHAT_FORGING_ORDER must be rejected by service verifier")
	}
	if _, err := userVer.VerifyAccessToken(sampleServiceTokenChatForgeOrder); err == nil {
		t.Fatal("SERVICE_TOKEN_CHAT_FORGING_ORDER must be rejected by user verifier")
	}
}

func TestDevKeysFailClosedWhenDisallowed(t *testing.T) {
	if _, err := NewUserVerifier(devUserJWKS, false); !errors.Is(err, ErrDevKeyDisallowed) {
		t.Fatalf("NewUserVerifier(dev, false): want ErrDevKeyDisallowed, got %v", err)
	}
	if _, err := NewUserSigner(devUserPrivKey, devUserKID, devUserJWKS, DefaultAccessTTL, false); !errors.Is(err, ErrDevKeyDisallowed) {
		t.Fatalf("NewUserSigner(dev, false): want ErrDevKeyDisallowed, got %v", err)
	}
	if _, err := NewServiceVerifier(devServiceJWKS, false); !errors.Is(err, ErrDevKeyDisallowed) {
		t.Fatalf("NewServiceVerifier(dev, false): want ErrDevKeyDisallowed, got %v", err)
	}
	if _, err := NewServiceManager("order-service", devOrderPrivKey, devServiceJWKS, ServiceTokenTTL, false); !errors.Is(err, ErrDevKeyDisallowed) {
		t.Fatalf("NewServiceManager(dev, false): want ErrDevKeyDisallowed, got %v", err)
	}

	// Every single dev private key seed in dev-keys.env must trigger ErrDevKeyDisallowed when allowDevKeys=false,
	// and succeed with matching public key in JWKS when allowDevKeys=true.
	allDevServices := map[string]string{
		"order-service":        devOrderPrivKey,
		"product-service":      devProductPrivKey,
		"cart-service":         devCartPrivKey,
		"promotion-service":    devPromotionPrivKey,
		"shipping-service":     devShippingPrivKey,
		"notification-service": devNotificationPrivKey,
		"search-service":       devSearchPrivKey,
		"payment-service":      devPaymentPrivKey,
		"user-service":         devUserSvcPrivKey,
		"chat-service":         devChatPrivKey,
		"assistant-service":    devAssistantPrivKey,
	}
	for svcName, seed := range allDevServices {
		if _, _, err := parsePrivateKeySeed(seed, false); !errors.Is(err, ErrDevKeyDisallowed) {
			t.Fatalf("dev seed for %s must fail closed when allowDevKeys=false, got %v", svcName, err)
		}
		if _, err := NewServiceManager(svcName, seed, devServiceJWKS, ServiceTokenTTL, true); err != nil {
			t.Fatalf("dev seed for %s must match SERVICE_PUBLIC_JWKS when allowDevKeys=true: %v", svcName, err)
		}
	}

	// Mixing a fresh prod key with one dev key in the same JWKS must STILL fail closed when allowDevKeys=false.
	prodKP := genTestKeypair(t, "user-prod-1")
	mixedJWKS := `{"keys":[{"kty":"OKP","crv":"Ed25519","alg":"EdDSA","use":"sig","kid":"user-prod-1","x":"` + prodKP.xB64 + `"},{"kty":"OKP","crv":"Ed25519","alg":"EdDSA","use":"sig","kid":"user-dev-1","x":"xUQncI4mCDFtgbTZuRKYCxyxsSBnofqxcBGx-zvIQr8"}]}`
	if _, err := NewUserVerifier(mixedJWKS, false); !errors.Is(err, ErrDevKeyDisallowed) {
		t.Fatalf("mixed prod+dev JWKS with allowDevKeys=false: want ErrDevKeyDisallowed, got %v", err)
	}

	// ParseAllowDevKeys must strictly require "true".
	for _, falsy := range []string{"", "false", "1", "TRUE", "True", "yes"} {
		if ParseAllowDevKeys(falsy) {
			t.Fatalf("ParseAllowDevKeys(%q) = true, want false", falsy)
		}
	}
	if !ParseAllowDevKeys("true") || !ParseAllowDevKeys(" true ") {
		t.Fatal("ParseAllowDevKeys(\"true\") must return true")
	}
}

func TestEdDSASignVerifyRotationAndAttacks(t *testing.T) {
	u1 := genTestKeypair(t, "user-k1")
	u2 := genTestKeypair(t, "user-k2")
	uOther := genTestKeypair(t, "user-other")
	userJWKS := buildTestJWKS(t, u1, u2)

	sOrder := genTestKeypair(t, "order-service")
	sChat := genTestKeypair(t, "chat-service")
	svcJWKS := buildTestJWKS(t, sOrder, sChat)

	// Missing/invalid constructors fail closed.
	if _, err := NewUserVerifier("", false); !errors.Is(err, ErrInvalidJWKS) {
		t.Fatalf("empty JWKS: want ErrInvalidJWKS, got %v", err)
	}
	if _, err := NewUserSigner("", u1.kid, userJWKS, DefaultAccessTTL, false); !errors.Is(err, ErrInvalidPrivateKey) {
		t.Fatalf("empty private key: want ErrInvalidPrivateKey, got %v", err)
	}
	if _, err := NewUserSigner(uOther.seedB64, u1.kid, userJWKS, DefaultAccessTTL, false); !errors.Is(err, ErrInvalidPrivateKey) {
		t.Fatalf("mismatched private key for kid: want ErrInvalidPrivateKey, got %v", err)
	}
	if _, err := NewServiceManager("order-service", sChat.seedB64, svcJWKS, ServiceTokenTTL, false); !errors.Is(err, ErrInvalidPrivateKey) {
		t.Fatalf("mismatched service private key: want ErrInvalidPrivateKey, got %v", err)
	}

	userSigner, err := NewUserSigner(u1.seedB64, u1.kid, userJWKS, 15*time.Minute, false)
	if err != nil {
		t.Fatalf("NewUserSigner: %v", err)
	}
	userSignerK2, err := NewUserSigner(u2.seedB64, u2.kid, userJWKS, 15*time.Minute, false)
	if err != nil {
		t.Fatalf("NewUserSigner k2: %v", err)
	}
	userVerifier, err := NewUserVerifier(userJWKS, false)
	if err != nil {
		t.Fatalf("NewUserVerifier: %v", err)
	}
	orderSvcMgr, err := NewServiceManager("order-service", sOrder.seedB64, svcJWKS, ServiceTokenTTL, false)
	if err != nil {
		t.Fatalf("NewServiceManager(order): %v", err)
	}
	chatSvcMgr, err := NewServiceManager("chat-service", sChat.seedB64, svcJWKS, ServiceTokenTTL, false)
	if err != nil {
		t.Fatalf("NewServiceManager(chat): %v", err)
	}
	svcVerifier, err := NewServiceVerifier(svcJWKS, false)
	if err != nil {
		t.Fatalf("NewServiceVerifier: %v", err)
	}

	// Verify-only managers cannot sign.
	if _, _, _, err := userVerifier.SignAccessToken("u1", "buyer", ""); !errors.Is(err, ErrSigningNotConfigured) {
		t.Fatalf("verify-only user SignAccessToken: want ErrSigningNotConfigured, got %v", err)
	}
	if _, err := svcVerifier.SignServiceToken("order-service"); !errors.Is(err, ErrSigningNotConfigured) {
		t.Fatalf("verify-only svc SignServiceToken: want ErrSigningNotConfigured, got %v", err)
	}
	if _, err := userSigner.SignServiceToken("order-service"); !errors.Is(err, ErrSigningNotConfigured) {
		t.Fatalf("userSigner SignServiceToken: want ErrSigningNotConfigured, got %v", err)
	}
	if _, _, _, err := orderSvcMgr.SignAccessToken("u1", "buyer", ""); !errors.Is(err, ErrSigningNotConfigured) {
		t.Fatalf("orderSvcMgr SignAccessToken: want ErrSigningNotConfigured, got %v", err)
	}

	// SignServiceToken rejects any service identity different from configured serviceName.
	if _, err := orderSvcMgr.SignServiceToken("payment-service"); !errors.Is(err, ErrServiceIdentityMismatch) {
		t.Fatalf("SignServiceToken wrong identity: want ErrServiceIdentityMismatch, got %v", err)
	}
	if _, err := orderSvcMgr.SignServiceToken(""); !errors.Is(err, ErrServiceIdentityMismatch) {
		t.Fatalf("SignServiceToken empty identity: want ErrServiceIdentityMismatch, got %v", err)
	}

	// Rotation: tokens signed by both k1 and k2 verify against multi-key JWKS.
	tok1, jti1, exp1, err := userSigner.SignAccessToken("user-123", "seller", "shop-456")
	if err != nil || tok1 == "" || jti1 == "" || time.Until(exp1) < 14*time.Minute {
		t.Fatalf("SignAccessToken k1: err=%v jti=%q exp=%v", err, jti1, exp1)
	}
	claims1, err := userVerifier.VerifyAccessToken("Bearer " + tok1)
	if err != nil || claims1.UserID() != "user-123" || claims1.Role != "seller" || claims1.ShopID != "shop-456" || claims1.JTI() != jti1 {
		t.Fatalf("VerifyAccessToken k1: claims=%+v err=%v", claims1, err)
	}
	tok2, _, _, err := userSignerK2.SignAccessToken("user-456", "buyer", "")
	if err != nil {
		t.Fatalf("SignAccessToken k2: %v", err)
	}
	if c2, err := userVerifier.VerifyAccessToken(tok2); err != nil || c2.UserID() != "user-456" {
		t.Fatalf("VerifyAccessToken k2 rotation failed: claims=%+v err=%v", c2, err)
	}

	// Service token sign & cross-verify.
	orderTok, err := orderSvcMgr.SignServiceToken("order-service")
	if err != nil {
		t.Fatalf("SignServiceToken(order-service): %v", err)
	}
	orderClaims, err := svcVerifier.VerifyServiceToken(orderTok)
	if err != nil || orderClaims.Service != "order-service" || orderClaims.Subject != "order-service" || orderClaims.Role != ServiceRole {
		t.Fatalf("VerifyServiceToken(order-service): claims=%+v err=%v", orderClaims, err)
	}
	if _, err := chatSvcMgr.VerifyServiceToken(orderTok); err != nil {
		t.Fatalf("chatSvcMgr should verify order-service via shared SERVICE_PUBLIC_JWKS: %v", err)
	}

	// Cross-kind rejection: service token as user token and user token as service token.
	if _, err := userVerifier.VerifyAccessToken(orderTok); err == nil {
		t.Fatal("service token must be rejected by VerifyAccessToken")
	}
	if _, err := svcVerifier.VerifyServiceToken(tok1); err == nil {
		t.Fatal("user token must be rejected by VerifyServiceToken")
	}
	if _, err := userSigner.VerifyServiceToken(orderTok); err == nil {
		t.Fatal("user manager must never verify service tokens")
	}
	if _, err := orderSvcMgr.VerifyAccessToken(tok1); err == nil {
		t.Fatal("service manager must never verify user tokens")
	}

	now := time.Now().UTC()

	// Attack 1: HS256 token signed using raw JWKS string as HMAC key (algorithm confusion).
	hsTok := jwt.NewWithClaims(jwt.SigningMethodHS256, Claims{
		Role: "admin",
		RegisteredClaims: jwt.RegisteredClaims{
			Subject:   "attacker",
			ID:        "jti-hs",
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(now.Add(time.Hour)),
			Issuer:    jwtIssuer,
		},
	})
	hsTok.Header["kid"] = u1.kid
	hsSigned, err := hsTok.SignedString([]byte(userJWKS))
	if err != nil {
		t.Fatalf("sign HS256 attack token: %v", err)
	}
	if _, err := userVerifier.VerifyAccessToken(hsSigned); err == nil {
		t.Fatal("HS256 token signed with JWKS string must be rejected")
	}

	hsSvcTok := jwt.NewWithClaims(jwt.SigningMethodHS256, Claims{
		Role:    ServiceRole,
		Service: "order-service",
		RegisteredClaims: jwt.RegisteredClaims{
			Subject:   "order-service",
			ID:        "jti-hs-svc",
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(now.Add(time.Hour)),
			Issuer:    jwtIssuer,
		},
	})
	hsSvcTok.Header["kid"] = "order-service"
	hsSvcSigned, err := hsSvcTok.SignedString([]byte(svcJWKS))
	if err != nil {
		t.Fatalf("sign HS256 svc attack token: %v", err)
	}
	if _, err := svcVerifier.VerifyServiceToken(hsSvcSigned); err == nil {
		t.Fatal("HS256 service token signed with SERVICE_PUBLIC_JWKS string must be rejected")
	}

	// Attack 2: alg=none token.
	noneHeader := base64.RawURLEncoding.EncodeToString([]byte(`{"alg":"none","typ":"JWT","kid":"user-k1"}`))
	nonePayload, _ := json.Marshal(Claims{
		Role: "admin",
		RegisteredClaims: jwt.RegisteredClaims{
			Subject:   "attacker",
			ID:        "jti-none",
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(now.Add(time.Hour)),
			Issuer:    jwtIssuer,
		},
	})
	noneTok := noneHeader + "." + base64.RawURLEncoding.EncodeToString(nonePayload) + "."
	if _, err := userVerifier.VerifyAccessToken(noneTok); err == nil {
		t.Fatal("alg:none user token must be rejected")
	}
	if _, err := svcVerifier.VerifyServiceToken(noneTok); err == nil {
		t.Fatal("alg:none service token must be rejected")
	}

	// Attack 3: Unknown kid (valid EdDSA signature with unlisted key or wrong kid header).
	unknownKidTok := jwt.NewWithClaims(jwt.SigningMethodEdDSA, Claims{
		Role: "buyer",
		RegisteredClaims: jwt.RegisteredClaims{
			Subject:   "user-1",
			ID:        "jti-unk",
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(now.Add(time.Hour)),
			Issuer:    jwtIssuer,
		},
	})
	unknownKidTok.Header["kid"] = "unknown-kid"
	unknownSigned, _ := unknownKidTok.SignedString(u1.priv)
	if _, err := userVerifier.VerifyAccessToken(unknownSigned); err == nil {
		t.Fatal("token with unknown kid must be rejected")
	}

	// Attack 4: Missing kid header.
	noKidTok := jwt.NewWithClaims(jwt.SigningMethodEdDSA, Claims{
		Role: "buyer",
		RegisteredClaims: jwt.RegisteredClaims{
			Subject:   "user-1",
			ID:        "jti-nokid",
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(now.Add(time.Hour)),
			Issuer:    jwtIssuer,
		},
	})
	noKidSigned, _ := noKidTok.SignedString(u1.priv)
	if _, err := userVerifier.VerifyAccessToken(noKidSigned); err == nil {
		t.Fatal("token missing kid must be rejected")
	}

	// Attack 5: Missing exp claim.
	noExpTok := jwt.NewWithClaims(jwt.SigningMethodEdDSA, Claims{
		Role: "admin",
		RegisteredClaims: jwt.RegisteredClaims{
			Subject:  "user-no-exp",
			ID:       "jti-no-exp",
			IssuedAt: jwt.NewNumericDate(now),
			Issuer:   jwtIssuer,
		},
	})
	noExpTok.Header["kid"] = u1.kid
	noExpSigned, _ := noExpTok.SignedString(u1.priv)
	if _, err := userVerifier.VerifyAccessToken(noExpSigned); err == nil {
		t.Fatal("token missing exp must be rejected")
	}

	// Attack 6: Wrong issuer.
	wrongIssTok := jwt.NewWithClaims(jwt.SigningMethodEdDSA, Claims{
		Role: "buyer",
		RegisteredClaims: jwt.RegisteredClaims{
			Subject:   "user-1",
			ID:        "jti-iss",
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(now.Add(time.Hour)),
			Issuer:    "other-issuer",
		},
	})
	wrongIssTok.Header["kid"] = u1.kid
	wrongIssSigned, _ := wrongIssTok.SignedString(u1.priv)
	if _, err := userVerifier.VerifyAccessToken(wrongIssSigned); err == nil {
		t.Fatal("token with wrong issuer must be rejected")
	}

	// Attack 7: Expired token.
	expiredSigner, err := NewUserSigner(u1.seedB64, u1.kid, userJWKS, time.Millisecond, false)
	if err != nil {
		t.Fatalf("expiredSigner: %v", err)
	}
	shortTok, _, _, err := expiredSigner.SignAccessToken("u1", "buyer", "")
	if err != nil {
		t.Fatalf("sign short token: %v", err)
	}
	time.Sleep(10 * time.Millisecond)
	if _, err := userVerifier.VerifyAccessToken(shortTok); err == nil {
		t.Fatal("expired token must be rejected")
	}

	// Attack 8: Valid chat-service signature claiming service="order-service" (kid != service) or sub != service.
	spoofSvcClaimTok := jwt.NewWithClaims(jwt.SigningMethodEdDSA, Claims{
		Role:    ServiceRole,
		Service: "order-service",
		RegisteredClaims: jwt.RegisteredClaims{
			Subject:   "order-service",
			ID:        "jti-spoof-claim",
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(now.Add(time.Hour)),
			Issuer:    jwtIssuer,
		},
	})
	spoofSvcClaimTok.Header["kid"] = "chat-service"
	spoofSvcClaimSigned, _ := spoofSvcClaimTok.SignedString(sChat.priv)
	if _, err := svcVerifier.VerifyServiceToken(spoofSvcClaimSigned); err == nil {
		t.Fatal("service token with kid != claims.service must be rejected")
	}

	spoofSubTok := jwt.NewWithClaims(jwt.SigningMethodEdDSA, Claims{
		Role:    ServiceRole,
		Service: "chat-service",
		RegisteredClaims: jwt.RegisteredClaims{
			Subject:   "order-service",
			ID:        "jti-spoof-sub",
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(now.Add(time.Hour)),
			Issuer:    jwtIssuer,
		},
	})
	spoofSubTok.Header["kid"] = "chat-service"
	spoofSubSigned, _ := spoofSubTok.SignedString(sChat.priv)
	if _, err := svcVerifier.VerifyServiceToken(spoofSubSigned); err == nil {
		t.Fatal("service token with sub != service must be rejected")
	}

	// Attack 9: Overlapping kids between user and service JWKS must fail CheckDisjointKids and interceptor.
	overlapKP := genTestKeypair(t, "shared-kid")
	overlapUserVer, err := NewUserVerifier(buildTestJWKS(t, overlapKP), false)
	if err != nil {
		t.Fatalf("overlapUserVer: %v", err)
	}
	overlapSvcVer, err := NewServiceVerifier(buildTestJWKS(t, overlapKP), false)
	if err != nil {
		t.Fatalf("overlapSvcVer: %v", err)
	}
	if err := CheckDisjointKids(overlapUserVer, overlapSvcVer); !errors.Is(err, ErrOverlappingKIDs) {
		t.Fatalf("CheckDisjointKids: want ErrOverlappingKIDs, got %v", err)
	}
	overlapInt := GRPCUnaryServerInterceptor(overlapUserVer, overlapSvcVer)
	if _, err := overlapInt(context.Background(), "req", &grpc.UnaryServerInfo{FullMethod: publicRPC}, func(context.Context, any) (any, error) {
		return "ok", nil
	}); status.Code(err) != codes.Internal {
		t.Fatalf("interceptor with overlapping kids: want Internal, got %v", err)
	}

	// Context helpers.
	ctx := WithClaims(context.Background(), claims1)
	if UserIDFromContext(ctx) != "user-123" || RoleFromContext(ctx) != "seller" || ShopIDFromContext(ctx) != "shop-456" {
		t.Fatal("context getters mismatch")
	}
	if !HasRole(claims1, "admin", "seller") || HasRole(claims1, "admin") {
		t.Fatal("HasRole check failed")
	}
}

func TestGRPCMetadataPropagationAndInterceptor(t *testing.T) {
	u := genTestKeypair(t, "user-grpc-1")
	jwks := buildTestJWKS(t, u)
	signer, err := NewUserSigner(u.seedB64, u.kid, jwks, 15*time.Minute, false)
	if err != nil {
		t.Fatalf("NewUserSigner: %v", err)
	}
	verifier, err := NewUserVerifier(jwks, false)
	if err != nil {
		t.Fatalf("NewUserVerifier: %v", err)
	}

	token, _, _, err := signer.SignAccessToken("user-9", "admin", "")
	if err != nil {
		t.Fatalf("sign: %v", err)
	}

	outCtx := InjectOutgoingGRPC(context.Background(), token)
	outMD, ok := metadata.FromOutgoingContext(outCtx)
	if !ok {
		t.Fatalf("expected outgoing metadata")
	}
	inCtx := metadata.NewIncomingContext(context.Background(), outMD)

	interceptor := GRPCUnaryServerInterceptor(verifier, nil)
	var gotUID, gotRole string
	_, err = interceptor(inCtx, "req", &grpc.UnaryServerInfo{FullMethod: "/test.Svc/Call"}, func(ctx context.Context, _ any) (any, error) {
		gotUID = UserIDFromContext(ctx)
		gotRole = RoleFromContext(ctx)
		return "ok", nil
	})
	if err != nil {
		t.Fatalf("interceptor returned error: %v", err)
	}
	if gotUID != "user-9" || gotRole != "admin" {
		t.Fatalf("got uid=%q role=%q, want user-9/admin", gotUID, gotRole)
	}

	badMD := metadata.Pairs(MDAuthorization, "Bearer invalid.jwt.token")
	_, err = interceptor(metadata.NewIncomingContext(context.Background(), badMD), "req", &grpc.UnaryServerInfo{FullMethod: "/test.Svc/Call"}, func(context.Context, any) (any, error) {
		return "ok", nil
	})
	if status.Code(err) != codes.Unauthenticated {
		t.Fatalf("expected Unauthenticated, got %v", err)
	}
}

func TestHTTPAuthAndRBACMiddleware(t *testing.T) {
	u := genTestKeypair(t, "user-http-1")
	jwks := buildTestJWKS(t, u)
	signer, err := NewUserSigner(u.seedB64, u.kid, jwks, 15*time.Minute, false)
	if err != nil {
		t.Fatalf("NewUserSigner: %v", err)
	}
	verifier, err := NewUserVerifier(jwks, false)
	if err != nil {
		t.Fatalf("NewUserVerifier: %v", err)
	}

	buyerTok, _, _, _ := signer.SignAccessToken("buyer-1", "buyer", "")
	adminTok, _, _, _ := signer.SignAccessToken("admin-1", "admin", "")

	h := HTTPMiddleware(verifier, true)(RequireRolesHTTP("admin")(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(UserIDFromContext(r.Context())))
	})))

	// Missing header -> 401
	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest(http.MethodGet, "/admin", nil))
	if rr.Code != http.StatusUnauthorized {
		t.Fatalf("missing header code=%d, want 401", rr.Code)
	}

	// Buyer role -> 403
	rr = httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/admin", nil)
	req.Header.Set("Authorization", "Bearer "+buyerTok)
	h.ServeHTTP(rr, req)
	if rr.Code != http.StatusForbidden {
		t.Fatalf("buyer role code=%d, want 403", rr.Code)
	}

	// Admin role -> 200
	rr = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodGet, "/admin", nil)
	req.Header.Set("Authorization", "Bearer "+adminTok)
	h.ServeHTTP(rr, req)
	if rr.Code != http.StatusOK || rr.Body.String() != "admin-1" {
		t.Fatalf("admin role code=%d body=%q", rr.Code, rr.Body.String())
	}

	// Service token on HTTPMiddleware -> 401
	sOrder := genTestKeypair(t, "order-service")
	orderSvc, err := NewServiceManager("order-service", sOrder.seedB64, buildTestJWKS(t, sOrder), ServiceTokenTTL, false)
	if err != nil {
		t.Fatalf("NewServiceManager: %v", err)
	}
	svcTok, _ := orderSvc.SignServiceToken("order-service")
	rr = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodGet, "/admin", nil)
	req.Header.Set("Authorization", "Bearer "+svcTok)
	h.ServeHTTP(rr, req)
	if rr.Code != http.StatusUnauthorized {
		t.Fatalf("service token on HTTPMiddleware code=%d, want 401", rr.Code)
	}
}

func TestGenJWTKeysScriptOutputLoadsWithAllowDevKeysFalse(t *testing.T) {
	scriptPath := filepath.Clean(filepath.Join("..", "..", "..", "tools", "keys", "gen-jwt-keys.sh"))
	out, err := exec.Command("bash", scriptPath).CombinedOutput()
	if err != nil {
		t.Fatalf("run %s failed: %v\noutput:\n%s", scriptPath, err, string(out))
	}

	envVars := make(map[string]string)
	for _, rawLine := range strings.Split(string(out), "\n") {
		line := strings.TrimSpace(rawLine)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		k, v, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}
		v = strings.Trim(v, "'")
		envVars[k] = v
	}

	userSigner, err := NewUserSigner(
		envVars["USER_JWT_PRIVATE_KEY"],
		envVars["USER_JWT_KID"],
		envVars["USER_JWT_PUBLIC_JWKS"],
		DefaultAccessTTL,
		false,
	)
	if err != nil {
		t.Fatalf("NewUserSigner from gen-jwt-keys.sh (allowDevKeys=false): %v", err)
	}
	tok, _, _, err := userSigner.SignAccessToken("u-prod-1", "buyer", "")
	if err != nil {
		t.Fatalf("SignAccessToken: %v", err)
	}
	if _, err := userSigner.VerifyAccessToken(tok); err != nil {
		t.Fatalf("VerifyAccessToken: %v", err)
	}

	services := map[string]string{
		"user-service":         "USER_SERVICE_JWT_PRIVATE_KEY",
		"product-service":      "PRODUCT_SERVICE_JWT_PRIVATE_KEY",
		"cart-service":         "CART_SERVICE_JWT_PRIVATE_KEY",
		"promotion-service":    "PROMOTION_SERVICE_JWT_PRIVATE_KEY",
		"order-service":        "ORDER_SERVICE_JWT_PRIVATE_KEY",
		"payment-service":      "PAYMENT_SERVICE_JWT_PRIVATE_KEY",
		"shipping-service":     "SHIPPING_SERVICE_JWT_PRIVATE_KEY",
		"notification-service": "NOTIFICATION_SERVICE_JWT_PRIVATE_KEY",
		"search-service":       "SEARCH_SERVICE_JWT_PRIVATE_KEY",
		"chat-service":         "CHAT_SERVICE_JWT_PRIVATE_KEY",
		"assistant-service":    "ASSISTANT_SERVICE_JWT_PRIVATE_KEY",
	}
	for svcName, envKey := range services {
		mgr, err := NewServiceManager(svcName, envVars[envKey], envVars["SERVICE_PUBLIC_JWKS"], ServiceTokenTTL, false)
		if err != nil {
			t.Fatalf("NewServiceManager(%s) from gen-jwt-keys.sh (allowDevKeys=false): %v", svcName, err)
		}
		if err := CheckDisjointKids(userSigner, mgr); err != nil {
			t.Fatalf("CheckDisjointKids(%s): %v", svcName, err)
		}
		svcTok, err := mgr.SignServiceToken(svcName)
		if err != nil {
			t.Fatalf("SignServiceToken(%s): %v", svcName, err)
		}
		claims, err := mgr.VerifyServiceToken(svcTok)
		if err != nil || claims.Service != svcName {
			t.Fatalf("VerifyServiceToken(%s): claims=%+v err=%v", svcName, claims, err)
		}
	}
	if strings.TrimSpace(envVars["CHAT_WS_TICKET_SECRET"]) == "" {
		t.Fatal("gen-jwt-keys.sh must emit CHAT_WS_TICKET_SECRET")
	}
}
