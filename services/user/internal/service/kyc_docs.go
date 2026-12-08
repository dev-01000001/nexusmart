package service

import (
	"regexp"
	"strings"

	"github.com/google/uuid"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

const maxShopKYCDocKeys = 5

var kycDocKeyPattern = regexp.MustCompile(`^kyc/[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpg|png|pdf)$`)

// validateAndNormalizeKYCDocKeys ensures every KYC document key belongs to ownerID,
// uses the private kyc/<owner_uuid>/<file_uuid>.(jpg|png|pdf) format, and stays within the 5-file cap.
func validateAndNormalizeKYCDocKeys(ownerID string, rawKeys []string) ([]string, error) {
	if len(rawKeys) == 0 {
		return []string{}, nil
	}
	expectedPrefix := "kyc/" + strings.ToLower(strings.TrimSpace(ownerID)) + "/"
	seen := make(map[string]struct{}, len(rawKeys))
	out := make([]string, 0, len(rawKeys))

	for _, raw := range rawKeys {
		key := strings.TrimSpace(raw)
		if key == "" {
			continue
		}
		if !kycDocKeyPattern.MatchString(key) {
			return nil, status.Error(codes.InvalidArgument, "invalid kyc_doc_keys entry")
		}
		if !strings.HasPrefix(key, expectedPrefix) {
			return nil, status.Error(codes.InvalidArgument, "kyc_doc_keys entry must belong to shop owner")
		}
		rest := strings.TrimPrefix(key, expectedPrefix)
		dot := strings.LastIndex(rest, ".")
		if dot <= 0 {
			return nil, status.Error(codes.InvalidArgument, "invalid kyc_doc_keys entry")
		}
		if _, err := uuid.Parse(rest[:dot]); err != nil {
			return nil, status.Error(codes.InvalidArgument, "invalid kyc_doc_keys entry")
		}
		if _, dup := seen[key]; dup {
			continue
		}
		seen[key] = struct{}{}
		out = append(out, key)
		if len(out) > maxShopKYCDocKeys {
			return nil, status.Errorf(codes.InvalidArgument, "at most %d KYC documents are allowed", maxShopKYCDocKeys)
		}
	}
	return out, nil
}
