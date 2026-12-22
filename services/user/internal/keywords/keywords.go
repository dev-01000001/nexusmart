// Package keywords reads the platform's banned keywords from product-service for storefront review.
package keywords

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"google.golang.org/grpc"

	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/moderation"
)

const (
	serviceName  = "user-service"
	cacheTTL     = time.Minute
	retryAfter   = 15 * time.Second
	fetchTimeout = 5 * time.Second
	pageSize     = int32(100)
	maxPages     = 50
)

// ServiceConfig gives ListBannedKeywords a 2s deadline and retries with backoff. The rule cache holds
// off for retryAfter once a fetch has failed, which is the circuit breaker for this dependency.
const ServiceConfig = `{"methodConfig":[{"name":[{"service":"nexusmart.product.v1.ProductService","method":"ListBannedKeywords"}],"timeout":"2s","retryPolicy":{"maxAttempts":3,"initialBackoff":"0.1s","maxBackoff":"0.5s","backoffMultiplier":2,"retryableStatusCodes":["UNAVAILABLE","RESOURCE_EXHAUSTED"]}}]}`

// TokenSigner signs short-lived internal service tokens.
type TokenSigner interface {
	SignServiceToken(serviceName string) (string, error)
}

// Client is the one product-service RPC this package needs.
type Client interface {
	ListBannedKeywords(ctx context.Context, in *productv1.ListBannedKeywordsRequest, opts ...grpc.CallOption) (*productv1.ListBannedKeywordsResponse, error)
}

// NewCache returns a cached view of the active banned keywords.
func NewCache(client Client, signer TokenSigner) *moderation.RuleCache {
	return moderation.NewRuleCache(func(ctx context.Context) ([]moderation.Rule, error) {
		return fetchAll(ctx, client, signer)
	}, cacheTTL, retryAfter)
}

func fetchAll(ctx context.Context, client Client, signer TokenSigner) ([]moderation.Rule, error) {
	token, err := signer.SignServiceToken(serviceName)
	if err != nil {
		return nil, fmt.Errorf("sign %s token: %w", serviceName, err)
	}
	ctx, cancel := context.WithTimeout(auth.InjectOutgoingGRPC(ctx, token), fetchTimeout)
	defer cancel()

	var rules []moderation.Rule
	for page := int32(1); page <= maxPages; page++ {
		resp, err := client.ListBannedKeywords(ctx, &productv1.ListBannedKeywordsRequest{Page: page, PageSize: pageSize})
		if err != nil {
			return nil, fmt.Errorf("list banned keywords (page %d): %w", page, err)
		}
		for _, kw := range resp.GetKeywords() {
			term := strings.TrimSpace(kw.GetTerm())
			if !kw.GetIsActive() || term == "" {
				continue
			}
			switch kw.GetAction() {
			case productv1.BannedKeywordAction_BANNED_KEYWORD_ACTION_BLOCK:
				rules = append(rules, moderation.Rule{ID: kw.GetId(), Term: term, Action: moderation.ActionBlock})
			case productv1.BannedKeywordAction_BANNED_KEYWORD_ACTION_REVIEW:
				rules = append(rules, moderation.Rule{ID: kw.GetId(), Term: term, Action: moderation.ActionReview})
			}
		}
		if len(resp.GetKeywords()) < int(pageSize) {
			return rules, nil
		}
	}
	// A cut-off list would let blocked terms through unnoticed, so treat it as unavailable.
	return nil, errors.New("banned keyword list is longer than the supported number of pages")
}
