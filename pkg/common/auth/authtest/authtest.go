// Package authtest provides deterministic EdDSA (Ed25519) test helpers built on the real
// production constructors in pkg/common/auth. Production (non-test) code MUST NOT import this package.
package authtest

import (
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/nexusmart/core/pkg/common/auth"
)

// DefaultServices lists the service identities included in a test SERVICE_PUBLIC_JWKS ring.
var DefaultServices = []string{
	"user-service",
	"product-service",
	"cart-service",
	"promotion-service",
	"order-service",
	"payment-service",
	"shipping-service",
	"notification-service",
	"search-service",
	"chat-service",
	"assistant-service",
	"gateway-service",
}

type jwkEntry struct {
	Kty string `json:"kty"`
	Crv string `json:"crv"`
	Alg string `json:"alg"`
	Use string `json:"use"`
	KID string `json:"kid"`
	X   string `json:"x"`
}

type jwksDoc struct {
	Keys []jwkEntry `json:"keys"`
}

func deriveUserKey(label string) (ed25519.PrivateKey, ed25519.PublicKey, string, error) {
	if strings.TrimSpace(label) == "" {
		return nil, nil, "", auth.ErrEmptySecret
	}
	sum := sha256.Sum256([]byte("nexusmart-authtest-user:" + label))
	priv := ed25519.NewKeyFromSeed(sum[:])
	pub := priv.Public().(ed25519.PublicKey)
	kid := "authtest-user-" + hex.EncodeToString(sum[:4])
	return priv, pub, kid, nil
}

func deriveServiceKey(label, serviceName string) (ed25519.PrivateKey, ed25519.PublicKey, error) {
	if strings.TrimSpace(label) == "" || strings.TrimSpace(serviceName) == "" {
		return nil, nil, auth.ErrEmptySecret
	}
	sum := sha256.Sum256([]byte("nexusmart-authtest-svc:" + label + ":" + serviceName))
	priv := ed25519.NewKeyFromSeed(sum[:])
	pub := priv.Public().(ed25519.PublicKey)
	return priv, pub, nil
}

func buildJWKS(entries []jwkEntry) (string, error) {
	raw, err := json.Marshal(jwksDoc{Keys: entries})
	if err != nil {
		return "", fmt.Errorf("marshal test jwks: %w", err)
	}
	return string(raw), nil
}

func buildServiceRing(label string, extraServices ...string) (string, map[string]string, error) {
	if strings.TrimSpace(label) == "" {
		return "", nil, auth.ErrEmptySecret
	}
	seen := make(map[string]bool, len(DefaultServices)+len(extraServices))
	names := make([]string, 0, len(DefaultServices)+len(extraServices))
	for _, s := range DefaultServices {
		if !seen[s] {
			seen[s] = true
			names = append(names, s)
		}
	}
	for _, s := range extraServices {
		trimmed := strings.TrimSpace(s)
		if trimmed != "" && !seen[trimmed] {
			seen[trimmed] = true
			names = append(names, trimmed)
		}
	}

	entries := make([]jwkEntry, 0, len(names))
	seeds := make(map[string]string, len(names))
	for _, svc := range names {
		priv, pub, err := deriveServiceKey(label, svc)
		if err != nil {
			return "", nil, err
		}
		seeds[svc] = base64.RawURLEncoding.EncodeToString(priv.Seed())
		entries = append(entries, jwkEntry{
			Kty: "OKP",
			Crv: "Ed25519",
			Alg: "EdDSA",
			Use: "sig",
			KID: svc,
			X:   base64.RawURLEncoding.EncodeToString(pub),
		})
	}
	jwks, err := buildJWKS(entries)
	if err != nil {
		return "", nil, err
	}
	return jwks, seeds, nil
}

// NewManager builds a real EdDSA user-token *auth.Manager (via auth.NewUserSigner) whose
// keypair is deterministically derived from label. Same label yields the same keypair so
// tests can construct short-lived/expired signers against the same verifier.
func NewManager(label string, ttl time.Duration) (*auth.Manager, error) {
	priv, pub, kid, err := deriveUserKey(label)
	if err != nil {
		return nil, err
	}
	jwks, err := buildJWKS([]jwkEntry{{
		Kty: "OKP",
		Crv: "Ed25519",
		Alg: "EdDSA",
		Use: "sig",
		KID: kid,
		X:   base64.RawURLEncoding.EncodeToString(pub),
	}})
	if err != nil {
		return nil, err
	}
	return auth.NewUserSigner(base64.RawURLEncoding.EncodeToString(priv.Seed()), kid, jwks, ttl, false)
}

// NewServiceManager builds a real EdDSA service-token *auth.Manager (via auth.NewServiceManager)
// bound to serviceName, backed by a deterministic SERVICE_PUBLIC_JWKS ring containing
// DefaultServices plus serviceName and any extraServices.
func NewServiceManager(serviceName, label string, ttl time.Duration, extraServices ...string) (*auth.Manager, error) {
	extra := append([]string{serviceName}, extraServices...)
	jwks, seeds, err := buildServiceRing(label, extra...)
	if err != nil {
		return nil, err
	}
	seed, ok := seeds[strings.TrimSpace(serviceName)]
	if !ok {
		return nil, auth.ErrInvalidPrivateKey
	}
	return auth.NewServiceManager(serviceName, seed, jwks, ttl, false)
}

// NewServiceVerifier builds a verify-only EdDSA service *auth.Manager (via auth.NewServiceVerifier)
// trusting every service in DefaultServices plus any extraServices derived from label.
func NewServiceVerifier(label string, extraServices ...string) (*auth.Manager, error) {
	jwks, _, err := buildServiceRing(label, extraServices...)
	if err != nil {
		return nil, err
	}
	return auth.NewServiceVerifier(jwks, false)
}

// SignServiceToken mints a real EdDSA service token for serviceName using the deterministic
// key derived from label, verifiable by any NewServiceManager/NewServiceVerifier using label.
func SignServiceToken(label, serviceName string, ttl time.Duration) (string, error) {
	mgr, err := NewServiceManager(serviceName, label, ttl)
	if err != nil {
		return "", err
	}
	return mgr.SignServiceToken(serviceName)
}

// SignAccessTokenWithClaims signs custom auth.Claims with the deterministic EdDSA user key
// for label (matching NewManager(label, ...)). Useful for tests controlling iat, jti, or
// injecting negative-test fields such as claims.Service on a user-signed token.
func SignAccessTokenWithClaims(label string, claims auth.Claims) (string, error) {
	priv, _, kid, err := deriveUserKey(label)
	if err != nil {
		return "", err
	}
	if claims.Issuer == "" {
		claims.Issuer = "nexusmart"
	}
	if claims.ExpiresAt == nil {
		claims.ExpiresAt = jwt.NewNumericDate(time.Now().UTC().Add(auth.DefaultAccessTTL))
	}
	tok := jwt.NewWithClaims(jwt.SigningMethodEdDSA, claims)
	tok.Header["kid"] = kid
	signed, err := tok.SignedString(priv)
	if err != nil {
		return "", fmt.Errorf("sign custom test jwt: %w", err)
	}
	return signed, nil
}

// SignServiceTokenWithUserKey signs a token carrying claims.Service = serviceName using the
// user signing key for userLabel (matching NewManager(userLabel, ...)), for negative defense-in-depth
// tests asserting VerifyAccessToken rejects tokens with claims.Service != "".
func SignServiceTokenWithUserKey(userLabel, serviceName string, ttl time.Duration) (string, error) {
	if ttl <= 0 {
		ttl = auth.ServiceTokenTTL
	}
	now := time.Now().UTC()
	return SignAccessTokenWithClaims(userLabel, auth.Claims{
		Role:    auth.ServiceRole,
		Service: serviceName,
		RegisteredClaims: jwt.RegisteredClaims{
			Subject:   serviceName,
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(now.Add(ttl)),
		},
	})
}
