package auth

import (
	"bytes"
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
)

const (
	jwtIssuer = "nexusmart"
	jwtAlg    = "EdDSA"
)

var (
	// ErrInvalidJWKS indicates a missing, malformed, or unsupported JWKS document.
	ErrInvalidJWKS = errors.New("invalid or empty JWKS")
	// ErrInvalidPrivateKey indicates a missing or malformed 32-byte base64url Ed25519 seed.
	ErrInvalidPrivateKey = errors.New("invalid Ed25519 private key seed")
	// ErrDevKeyDisallowed indicates a repository dev key was supplied while ALLOW_DEV_KEYS != true.
	ErrDevKeyDisallowed = errors.New("dev JWT key is not allowed unless ALLOW_DEV_KEYS=true")
	// ErrSigningNotConfigured indicates a verify-only Manager was asked to sign a token.
	ErrSigningNotConfigured = errors.New("signing key is not configured on this auth manager")
	// ErrServiceIdentityMismatch indicates SignServiceToken was called for a service other than the configured identity.
	ErrServiceIdentityMismatch = errors.New("requested service identity does not match configured service identity")
	// ErrOverlappingKIDs indicates user and service JWKS share a key ID.
	ErrOverlappingKIDs = errors.New("user and service JWKS must not share any kid")
)

// devPublicKeyXs embeds all 12 base64url Ed25519 public keys (`x`) from dev-keys.env
// so services fail closed if dev keys are loaded without ALLOW_DEV_KEYS=true.
var devPublicKeyXs = map[string]struct{}{
	"xUQncI4mCDFtgbTZuRKYCxyxsSBnofqxcBGx-zvIQr8": {}, // user-dev-1
	"sPkgJUYCiBrZWSbTDiPsLw6ILd2WZBJ4vrE3y8sA4LE": {}, // order-service
	"ad2lGY3asSaYNL2imSUuH9-cB_a61GtEFtYl6avzyAQ": {}, // product-service
	"Qxb7REDkc5pUYQPvtdnZ_Tdj--8VJ_EJF0z8II0cUdw": {}, // cart-service
	"aa5S1hjm9QiFJBan9woQ84Z6RvAQIamEZbfNVwOYDsw": {}, // promotion-service
	"VnN2EY8TA6BhHkqOKWbVbgWYJQXZd99kUiB5yAQ-rUY": {}, // shipping-service
	"REWkdrOxerF7IpdNZ72LFH4-JcO_xc-RXESMk6OM6FU": {}, // notification-service
	"PSjIP7qWyRqS2kgOKv_I4rQXjKQ-VoQpcAoUmWtvw9I": {}, // search-service
	"Zh8hRCpPvnqKhZHL9Oyccezoxnekzi4mLgJz-PAoffQ": {}, // payment-service
	"7cVhfBWr3bIiJUTnqHTDVXLBz7O-mJANTN2wEM0KVGA": {}, // user-service
	"K2HGbqUqZfCNbh7ZOvHZWshNbDRNO28X2a6gOIPP9_g": {}, // chat-service
	"ZIPjNtqkqt7hkje_C1Qh90dFDKIZi_zouClrZ-Ik068": {}, // assistant-service
}

// ParseAllowDevKeys returns true only when raw equals "true" after trimming whitespace.
func ParseAllowDevKeys(raw string) bool {
	return strings.TrimSpace(raw) == "true"
}

type jwksDocument struct {
	Keys []jwkEntry `json:"keys"`
}

type jwkEntry struct {
	Kty string `json:"kty"`
	Crv string `json:"crv"`
	Alg string `json:"alg"`
	Use string `json:"use"`
	Kid string `json:"kid"`
	X   string `json:"x"`
}

func isDevPublicKey(pub ed25519.PublicKey) bool {
	x := base64.RawURLEncoding.EncodeToString(pub)
	_, ok := devPublicKeyXs[x]
	return ok
}

// parsePrivateKeySeed decodes a 32-byte Ed25519 seed encoded in base64url without padding.
func parsePrivateKeySeed(rawSeed string, allowDevKeys bool) (ed25519.PrivateKey, ed25519.PublicKey, error) {
	trimmed := strings.TrimSpace(rawSeed)
	if trimmed == "" {
		return nil, nil, fmt.Errorf("%w: empty seed", ErrInvalidPrivateKey)
	}
	seed, err := base64.RawURLEncoding.Strict().DecodeString(trimmed)
	if err != nil {
		return nil, nil, fmt.Errorf("%w: invalid base64url: %w", ErrInvalidPrivateKey, err)
	}
	if len(seed) != ed25519.SeedSize {
		return nil, nil, fmt.Errorf("%w: expected %d-byte seed, got %d", ErrInvalidPrivateKey, ed25519.SeedSize, len(seed))
	}
	priv := ed25519.NewKeyFromSeed(seed)
	pub, ok := priv.Public().(ed25519.PublicKey)
	if !ok || len(pub) != ed25519.PublicKeySize {
		return nil, nil, fmt.Errorf("%w: failed to derive Ed25519 public key", ErrInvalidPrivateKey)
	}
	if !allowDevKeys && isDevPublicKey(pub) {
		return nil, nil, fmt.Errorf("%w: private key matches embedded dev key", ErrDevKeyDisallowed)
	}
	return priv, pub, nil
}

// parseJWKS parses an Ed25519 OKP JWKS JSON string into a map of kid -> ed25519.PublicKey.
// It fails closed on empty/invalid JWKS, duplicate kids, non-Ed25519 keys, or embedded dev keys
// when allowDevKeys is false.
func parseJWKS(rawJWKS string, allowDevKeys bool) (map[string]ed25519.PublicKey, error) {
	trimmed := strings.TrimSpace(rawJWKS)
	if trimmed == "" {
		return nil, fmt.Errorf("%w: empty JWKS", ErrInvalidJWKS)
	}
	var doc jwksDocument
	if err := json.Unmarshal([]byte(trimmed), &doc); err != nil {
		return nil, fmt.Errorf("%w: %w", ErrInvalidJWKS, err)
	}
	if len(doc.Keys) == 0 {
		return nil, fmt.Errorf("%w: keys array is empty", ErrInvalidJWKS)
	}

	keys := make(map[string]ed25519.PublicKey, len(doc.Keys))
	for i, entry := range doc.Keys {
		if entry.Kty != "OKP" || entry.Crv != "Ed25519" {
			return nil, fmt.Errorf("%w: key[%d] must have kty=OKP and crv=Ed25519", ErrInvalidJWKS, i)
		}
		if entry.Alg != "" && entry.Alg != jwtAlg {
			return nil, fmt.Errorf("%w: key[%d] unsupported alg %q", ErrInvalidJWKS, i, entry.Alg)
		}
		if entry.Use != "" && entry.Use != "sig" {
			return nil, fmt.Errorf("%w: key[%d] unsupported use %q", ErrInvalidJWKS, i, entry.Use)
		}
		if entry.Kid == "" || strings.TrimSpace(entry.Kid) != entry.Kid {
			return nil, fmt.Errorf("%w: key[%d] kid must be non-empty without surrounding whitespace", ErrInvalidJWKS, i)
		}
		if _, dup := keys[entry.Kid]; dup {
			return nil, fmt.Errorf("%w: duplicate kid %q", ErrInvalidJWKS, entry.Kid)
		}
		rawPub, err := base64.RawURLEncoding.Strict().DecodeString(entry.X)
		if err != nil {
			return nil, fmt.Errorf("%w: key[%d] invalid base64url x: %w", ErrInvalidJWKS, i, err)
		}
		if len(rawPub) != ed25519.PublicKeySize {
			return nil, fmt.Errorf("%w: key[%d] expected %d-byte public key, got %d", ErrInvalidJWKS, i, ed25519.PublicKeySize, len(rawPub))
		}
		pub := ed25519.PublicKey(rawPub)
		if !allowDevKeys && isDevPublicKey(pub) {
			return nil, fmt.Errorf("%w: kid %q uses embedded dev public key", ErrDevKeyDisallowed, entry.Kid)
		}
		keys[entry.Kid] = pub
	}
	return keys, nil
}

// CheckDisjointKids verifies that no key ID appears in both the user and service JWKS managers.
func CheckDisjointKids(users, svc *Manager) error {
	if users == nil || svc == nil {
		return nil
	}
	for kid := range users.pubKeys {
		if _, overlap := svc.pubKeys[kid]; overlap {
			return fmt.Errorf("%w: %q", ErrOverlappingKIDs, kid)
		}
	}
	return nil
}

func publicKeyMatches(a, b ed25519.PublicKey) bool {
	return len(a) == ed25519.PublicKeySize && bytes.Equal(a, b)
}
