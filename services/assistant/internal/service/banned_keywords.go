package service

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"time"

	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/moderation"
	"github.com/nexusmart/core/pkg/common/telemetry"
	"github.com/nexusmart/core/services/assistant/internal/guardrail"
	"github.com/nexusmart/core/services/assistant/internal/resilience"
	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/status"
)

// ErrBannedKeywordCheckUnavailable is returned when banned keyword moderation cannot
// verify text (missing service token signer, denied/unauthenticated RPC, or upstream error
// without cached rules).
var ErrBannedKeywordCheckUnavailable = errors.New("banned keyword check unavailable")

// BannedKeywordChecker checks seller-authored text against platform BLOCK banned keywords (§6).
type BannedKeywordChecker interface {
	CheckBlocked(ctx context.Context, text string) (blocked bool, blockedTerms []string, err error)
}

// ServiceTokenSigner signs short-lived internal service JWTs for assistant-service
// strictly for ProductService/ListBannedKeywords moderation sync (never for AI tools).
type ServiceTokenSigner interface {
	SignServiceToken(serviceName string) (string, error)
}

const (
	assistantInternalServiceName = "assistant-service"
	bannedKeywordCacheTTL        = 60 * time.Second
	bannedKeywordRetryCooldown   = 15 * time.Second
	bannedKeywordPageSize        = int32(100)
	bannedKeywordMaxPages        = 50
)

// GRPCBannedKeywordClient fetches active banned keywords from ProductService.ListBannedKeywords
// using an assistant-service internal token and caches compiled moderation rules in memory for 60s.
// When SERVICE_JWT_PRIVATE_KEY is unset or fetching rules fails without cached rules, CheckBlocked
// fails closed with ErrBannedKeywordCheckUnavailable and logs at Error level.
type GRPCBannedKeywordClient struct {
	conn          *grpc.ClientConn
	client        productv1.ProductServiceClient
	signer        ServiceTokenSigner
	log           *slog.Logger
	timeout       time.Duration
	cb            *resilience.CircuitBreaker
	cacheTTL      time.Duration
	retryCooldown time.Duration
	nowFn         func() time.Time

	refreshMu      sync.Mutex
	cacheMu        sync.RWMutex
	cachedRules    []moderation.CompiledRule
	cacheLoaded    bool
	cacheExpiresAt time.Time
	lastRefreshErr error
	retryAfter     time.Time
}

// NewGRPCBannedKeywordClient creates a lazy gRPC client for banned keyword moderation (§6).
func NewGRPCBannedKeywordClient(addr, serviceName string, signer ServiceTokenSigner, log *slog.Logger) (*GRPCBannedKeywordClient, error) {
	addr = strings.TrimSpace(addr)
	if addr == "" {
		return nil, errors.New("product grpc address is empty")
	}
	if serviceName == "" {
		serviceName = "assistant"
	}
	conn, err := grpc.NewClient(
		addr,
		grpc.WithTransportCredentials(insecure.NewCredentials()),
		grpc.WithUnaryInterceptor(telemetry.GRPCUnaryClientInterceptor(serviceName)),
	)
	if err != nil {
		return nil, fmt.Errorf("dial product service %s: %w", addr, err)
	}
	c := NewGRPCBannedKeywordClientWithClient(productv1.NewProductServiceClient(conn), signer, log)
	c.conn = conn
	return c, nil
}

// NewGRPCBannedKeywordClientWithClient wraps an existing ProductServiceClient (for unit tests).
func NewGRPCBannedKeywordClientWithClient(client productv1.ProductServiceClient, signer ServiceTokenSigner, log *slog.Logger) *GRPCBannedKeywordClient {
	if log == nil {
		log = slog.Default()
	}
	return &GRPCBannedKeywordClient{
		client:        client,
		signer:        signer,
		log:           log,
		timeout:       2 * time.Second,
		cb:            resilience.NewCircuitBreaker(5, 15*time.Second),
		cacheTTL:      bannedKeywordCacheTTL,
		retryCooldown: bannedKeywordRetryCooldown,
		nowFn:         time.Now,
	}
}

// Close closes the underlying gRPC connection if owned by this client.
func (c *GRPCBannedKeywordClient) Close() error {
	if c == nil || c.conn == nil {
		return nil
	}
	return c.conn.Close()
}

// CheckBlocked checks text against active BLOCK banned keywords.
// It fails closed with ErrBannedKeywordCheckUnavailable (logging at Error level with grpc_code,
// never logging seller text) when no signer is configured or ListBannedKeywords fails without a
// warm cache. Cached rules remain active while fresh and are reused if a background refresh fails.
func (c *GRPCBannedKeywordClient) CheckBlocked(ctx context.Context, text string) (bool, []string, error) {
	text = guardrail.StripInvisible(text)
	if strings.TrimSpace(text) == "" {
		return false, nil, nil
	}
	if c == nil || c.client == nil {
		return false, nil, fmt.Errorf("%w: product service client not configured", ErrBannedKeywordCheckUnavailable)
	}
	if c.signer == nil {
		c.log.ErrorContext(ctx, "banned keyword check unavailable: SERVICE_JWT_PRIVATE_KEY not configured for assistant-service")
		return false, nil, fmt.Errorf("%w: service token signer not configured", ErrBannedKeywordCheckUnavailable)
	}
	rules, err := c.getRules(ctx)
	if err != nil {
		code := status.Code(err)
		c.log.ErrorContext(ctx, "banned keyword check unavailable: ProductService/ListBannedKeywords failed",
			slog.String("grpc_code", code.String()),
			slog.String("error", err.Error()),
		)
		return false, nil, fmt.Errorf("%w: %w", ErrBannedKeywordCheckUnavailable, err)
	}
	res := moderation.MatchCompiled(rules, text)
	if res.Blocked {
		return true, res.BlockedTerms, nil
	}
	return false, nil, nil
}

func (c *GRPCBannedKeywordClient) getRules(ctx context.Context) ([]moderation.CompiledRule, error) {
	now := c.nowFn()
	c.cacheMu.RLock()
	if c.cacheLoaded && now.Before(c.cacheExpiresAt) {
		rules := c.cachedRules
		c.cacheMu.RUnlock()
		return rules, nil
	}
	if !c.cacheLoaded && c.lastRefreshErr != nil && now.Before(c.retryAfter) {
		err := c.lastRefreshErr
		c.cacheMu.RUnlock()
		return nil, err
	}
	c.cacheMu.RUnlock()

	c.refreshMu.Lock()
	defer c.refreshMu.Unlock()

	now = c.nowFn()
	c.cacheMu.RLock()
	if c.cacheLoaded && now.Before(c.cacheExpiresAt) {
		rules := c.cachedRules
		c.cacheMu.RUnlock()
		return rules, nil
	}
	if !c.cacheLoaded && c.lastRefreshErr != nil && now.Before(c.retryAfter) {
		err := c.lastRefreshErr
		c.cacheMu.RUnlock()
		return nil, err
	}
	c.cacheMu.RUnlock()

	rawRules, err := c.fetchAllActiveKeywords(ctx)
	if err != nil {
		retryUntil := c.nowFn().Add(c.retryCooldown)
		c.cacheMu.Lock()
		hasStale := c.cacheLoaded
		staleRules := c.cachedRules
		if hasStale {
			c.cacheExpiresAt = retryUntil
		} else {
			c.lastRefreshErr = err
			c.retryAfter = retryUntil
		}
		c.cacheMu.Unlock()
		if hasStale {
			c.log.ErrorContext(ctx, "banned keyword cache refresh failed; using stale rules",
				slog.String("grpc_code", status.Code(err).String()),
				slog.String("error", err.Error()),
			)
			return staleRules, nil
		}
		return nil, err
	}

	compiled := moderation.CompileRules(rawRules)
	c.cacheMu.Lock()
	c.cachedRules = compiled
	c.cacheLoaded = true
	c.cacheExpiresAt = c.nowFn().Add(c.cacheTTL)
	c.lastRefreshErr = nil
	c.retryAfter = time.Time{}
	c.cacheMu.Unlock()
	return compiled, nil
}

func (c *GRPCBannedKeywordClient) fetchAllActiveKeywords(ctx context.Context) ([]moderation.Rule, error) {
	tok, err := c.signer.SignServiceToken(assistantInternalServiceName)
	if err != nil {
		return nil, fmt.Errorf("sign assistant-service token: %w", err)
	}
	outCtx := auth.InjectOutgoingGRPC(ctx, tok)

	var (
		rules    []moderation.Rule
		seenRows int64
	)
	for page := int32(1); page <= bannedKeywordMaxPages; page++ {
		resp, err := resilience.CallWithRetry(
			outCtx,
			c.cb,
			2,
			100*time.Millisecond,
			c.timeout,
			resilience.IsTransientGRPCError,
			func(attemptCtx context.Context) (*productv1.ListBannedKeywordsResponse, error) {
				return c.client.ListBannedKeywords(attemptCtx, &productv1.ListBannedKeywordsRequest{
					IncludeInactive: false,
					Page:            page,
					PageSize:        bannedKeywordPageSize,
				})
			},
		)
		if err != nil {
			return nil, err
		}
		kws := resp.GetKeywords()
		seenRows += int64(len(kws))
		for _, kw := range kws {
			if kw == nil || !kw.GetIsActive() {
				continue
			}
			var action moderation.Action
			switch kw.GetAction() {
			case productv1.BannedKeywordAction_BANNED_KEYWORD_ACTION_BLOCK:
				action = moderation.ActionBlock
			case productv1.BannedKeywordAction_BANNED_KEYWORD_ACTION_REVIEW:
				action = moderation.ActionReview
			default:
				continue
			}
			if t := strings.TrimSpace(kw.GetTerm()); t != "" {
				rules = append(rules, moderation.Rule{
					ID:     kw.GetId(),
					Term:   t,
					Action: action,
				})
			}
		}
		if len(kws) < int(bannedKeywordPageSize) || (resp.GetTotal() > 0 && seenRows >= resp.GetTotal()) {
			break
		}
	}
	return rules, nil
}
