package productclient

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
	chatmetrics "github.com/nexusmart/core/services/chat/internal/metrics"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/status"
)

const (
	// InternalServiceName is the EdDSA service identity bound to chat-service tokens.
	InternalServiceName = "chat-service"

	// DefaultCacheTTL is the default in-memory cache lifetime for active banned keywords.
	DefaultCacheTTL = 5 * time.Minute

	defaultCallTimeout = 2 * time.Second
	defaultBaseBackoff = 100 * time.Millisecond
	defaultMaxAttempts = 3
	defaultMaxFailures = 5
	defaultCooldown    = 15 * time.Second
	listPageSize       = int32(100)
	maxListPages       = 50
)

// ErrCircuitOpen is returned when the product gRPC circuit breaker is open.
var ErrCircuitOpen = errors.New("product service circuit breaker open")

// TokenSigner signs short-lived internal service JWTs for chat-service.
type TokenSigner interface {
	SignServiceToken(serviceName string) (string, error)
}

// Option configures optional productclient.Client observability hooks.
type Option func(*Client)

// WithLogger attaches a structured logger used when stale rules are served after a refresh error.
func WithLogger(l *slog.Logger) Option {
	return func(c *Client) { c.log = l }
}

// WithMetrics attaches chat Prometheus metrics for stale refresh error counting.
func WithMetrics(m *chatmetrics.Metrics) Option {
	return func(c *Client) { c.metrics = m }
}

// Client fetches active banned keywords from ProductService.ListBannedKeywords using a
// chat-service internal JWT, compiles them via the shared pkg/common/moderation E9 engine,
// caches them in memory with TTL (preserving stale rules on refresh failure and negative-caching
// cold-start failures for a short retry window), and protects calls with per-call timeout,
// exponential retry backoff, and a circuit breaker (UC-A15).
type Client struct {
	conn          *grpc.ClientConn
	client        productv1.ProductServiceClient
	signer        TokenSigner
	log           *slog.Logger
	metrics       *chatmetrics.Metrics
	timeout       time.Duration
	baseBackoff   time.Duration
	maxAttempts   int
	cacheTTL      time.Duration
	retryCooldown time.Duration
	nowFn         func() time.Time

	cbMu        sync.Mutex
	failures    int
	openUntil   time.Time
	maxFailures int
	cooldown    time.Duration

	refreshMu      sync.Mutex
	cacheMu        sync.RWMutex
	cachedRules    []moderation.CompiledRule
	cacheLoaded    bool
	cacheExpiresAt time.Time
	lastRefreshErr error
	retryAfter     time.Time
}

// New creates a lazy-connecting gRPC client to ProductService for banned keyword moderation.
func New(addr, serviceName string, signer TokenSigner, cacheTTL time.Duration, opts ...Option) (*Client, error) {
	addr = strings.TrimSpace(addr)
	if addr == "" {
		return nil, errors.New("product grpc address is empty")
	}
	if signer == nil {
		return nil, errors.New("service token signer is required")
	}
	conn, err := grpc.NewClient(
		addr,
		grpc.WithTransportCredentials(insecure.NewCredentials()),
		grpc.WithChainUnaryInterceptor(
			telemetry.GRPCUnaryClientInterceptor(serviceName),
		),
	)
	if err != nil {
		return nil, fmt.Errorf("dial product service %s: %w", addr, err)
	}
	c := NewWithClient(productv1.NewProductServiceClient(conn), signer, cacheTTL, opts...)
	c.conn = conn
	return c, nil
}

// NewWithClient constructs a Client around an injected ProductServiceClient (for tests).
func NewWithClient(client productv1.ProductServiceClient, signer TokenSigner, cacheTTL time.Duration, opts ...Option) *Client {
	if cacheTTL <= 0 {
		cacheTTL = DefaultCacheTTL
	}
	c := &Client{
		client:        client,
		signer:        signer,
		timeout:       defaultCallTimeout,
		baseBackoff:   defaultBaseBackoff,
		maxAttempts:   defaultMaxAttempts,
		cacheTTL:      cacheTTL,
		retryCooldown: defaultCooldown,
		nowFn:         time.Now,
		maxFailures:   defaultMaxFailures,
		cooldown:      defaultCooldown,
	}
	for _, opt := range opts {
		if opt != nil {
			opt(c)
		}
	}
	return c
}

// Close closes the underlying gRPC connection.
func (c *Client) Close() error {
	if c == nil || c.conn == nil {
		return nil
	}
	return c.conn.Close()
}

// CheckBannedKeyword evaluates text against active platform banned keywords using the shared
// pkg/common/moderation E9 engine, separating BANNED_KEYWORD_ACTION_BLOCK (blocked=true) from
// BANNED_KEYWORD_ACTION_REVIEW (reviewMatch=true && !blocked).
// On refresh errors when cached rules already exist, stale rules remain enforced while deferring
// the next refresh by retryCooldown. On cold-start fetch errors with no cached rules yet, the error
// is returned (fail-open in ChatService) and remembered for retryCooldown to prevent request queueing.
func (c *Client) CheckBannedKeyword(ctx context.Context, text string) (blocked bool, reviewMatch bool, err error) {
	if c == nil || c.client == nil || strings.TrimSpace(text) == "" {
		return false, false, nil
	}
	rules, err := c.getRules(ctx)
	if err != nil {
		return false, false, err
	}
	res := moderation.MatchCompiled(rules, text)
	return res.Blocked, res.Flagged && !res.Blocked, nil
}

func (c *Client) getRules(ctx context.Context) ([]moderation.CompiledRule, error) {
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
			// Keep serving last known good rules and back off next refresh by retryCooldown.
			c.cacheExpiresAt = retryUntil
		} else {
			// Remember cold-start error for retryCooldown so concurrent/subsequent senders fail-open
			// immediately instead of queueing behind product RPC timeouts.
			c.lastRefreshErr = err
			c.retryAfter = retryUntil
		}
		c.cacheMu.Unlock()

		if hasStale {
			if c.log != nil {
				c.log.WarnContext(ctx, "banned keyword refresh failed; continuing with cached rules",
					slog.String("error", err.Error()),
					slog.Duration("retry_after", c.retryCooldown),
				)
			}
			if c.metrics != nil {
				c.metrics.BannedKeywordChecksTotal.WithLabelValues("stale_refresh_error").Inc()
			}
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

func (c *Client) fetchAllActiveKeywords(ctx context.Context) ([]moderation.Rule, error) {
	if c.signer == nil {
		return nil, errors.New("service token signer is nil")
	}
	token, err := c.signer.SignServiceToken(InternalServiceName)
	if err != nil {
		return nil, fmt.Errorf("sign chat-service token: %w", err)
	}
	outCtx := auth.InjectOutgoingGRPC(ctx, token)

	var (
		rules    []moderation.Rule
		seenRows int64
	)
	for page := int32(1); page <= maxListPages; page++ {
		resp, err := c.listPageWithResilience(outCtx, page)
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
		if len(kws) < int(listPageSize) || (resp.GetTotal() > 0 && seenRows >= resp.GetTotal()) {
			break
		}
	}
	return rules, nil
}

func (c *Client) listPageWithResilience(outCtx context.Context, page int32) (*productv1.ListBannedKeywordsResponse, error) {
	if err := c.allowRequest(); err != nil {
		return nil, err
	}

	var lastErr error
	backoff := c.baseBackoff
	for attempt := 0; attempt < c.maxAttempts; attempt++ {
		callCtx, cancel := context.WithTimeout(outCtx, c.timeout)
		resp, err := c.client.ListBannedKeywords(callCtx, &productv1.ListBannedKeywordsRequest{
			IncludeInactive: false,
			Page:            page,
			PageSize:        listPageSize,
		})
		cancel()
		if err == nil {
			c.recordSuccess()
			return resp, nil
		}

		switch status.Code(err) {
		case codes.Unavailable, codes.DeadlineExceeded, codes.ResourceExhausted:
			lastErr = err
			if attempt < c.maxAttempts-1 {
				select {
				case <-outCtx.Done():
					c.recordFailure()
					return nil, outCtx.Err()
				case <-time.After(backoff):
				}
				backoff *= 2
				continue
			}
			c.recordFailure()
			return nil, fmt.Errorf("list banned keywords (page %d): %w", page, lastErr)
		default:
			c.recordFailure()
			return nil, fmt.Errorf("list banned keywords (page %d): %w", page, err)
		}
	}
	c.recordFailure()
	return nil, fmt.Errorf("list banned keywords (page %d): %w", page, lastErr)
}

func (c *Client) allowRequest() error {
	c.cbMu.Lock()
	defer c.cbMu.Unlock()
	if !c.openUntil.IsZero() && c.nowFn().Before(c.openUntil) {
		return ErrCircuitOpen
	}
	return nil
}

func (c *Client) recordSuccess() {
	c.cbMu.Lock()
	c.failures = 0
	c.openUntil = time.Time{}
	c.cbMu.Unlock()
}

func (c *Client) recordFailure() {
	c.cbMu.Lock()
	c.failures++
	if c.failures >= c.maxFailures {
		c.openUntil = c.nowFn().Add(c.cooldown)
	}
	c.cbMu.Unlock()
}
