package userclient

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/status"

	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/telemetry"
)

const (
	serviceTokenName    = "promotion-service"
	defaultCallTimeout  = 2 * time.Second
	defaultMaxAttempts  = 2
	defaultBaseBackoff  = 50 * time.Millisecond
	defaultCBMaxFailure = 5
	defaultCBReset      = 15 * time.Second
)

// ErrCircuitOpen is returned when the user client circuit breaker is open.
var ErrCircuitOpen = errors.New("user service circuit breaker is open")

type cbState int

const (
	cbClosed cbState = iota
	cbOpen
	cbHalfOpen
)

// GRPCClient calls UserService.RecordShopViolation with a promotion-service EdDSA service token,
// per-attempt timeout, retry with backoff, and circuit breaking (UC-S18).
type GRPCClient struct {
	conn        *grpc.ClientConn
	client      userv1.UserServiceClient
	svcMgr      *auth.Manager
	timeout     time.Duration
	maxAttempts int
	baseBackoff time.Duration

	mu               sync.Mutex
	state            cbState
	failures         int
	maxFailures      int
	resetTimeout     time.Duration
	openedAt         time.Time
	halfOpenInFlight bool
	nowFn            func() time.Time
}

// New creates a lazy-connecting gRPC client to UserService.
func New(addr, serviceName string, svcMgr *auth.Manager, timeout time.Duration) (*GRPCClient, error) {
	addr = strings.TrimSpace(addr)
	if addr == "" {
		return nil, fmt.Errorf("user grpc address is empty")
	}
	conn, err := grpc.NewClient(
		addr,
		grpc.WithTransportCredentials(insecure.NewCredentials()),
		grpc.WithChainUnaryInterceptor(
			telemetry.GRPCUnaryClientInterceptor(serviceName),
		),
	)
	if err != nil {
		return nil, fmt.Errorf("dial user service %s: %w", addr, err)
	}
	c := NewWithClient(userv1.NewUserServiceClient(conn), svcMgr, timeout)
	c.conn = conn
	return c, nil
}

// NewWithClient wraps an existing UserServiceClient (intended for unit tests).
func NewWithClient(raw userv1.UserServiceClient, svcMgr *auth.Manager, timeout time.Duration) *GRPCClient {
	if timeout <= 0 {
		timeout = defaultCallTimeout
	}
	return &GRPCClient{
		client:       raw,
		svcMgr:       svcMgr,
		timeout:      timeout,
		maxAttempts:  defaultMaxAttempts,
		baseBackoff:  defaultBaseBackoff,
		state:        cbClosed,
		maxFailures:  defaultCBMaxFailure,
		resetTimeout: defaultCBReset,
		nowFn:        time.Now,
	}
}

// Close closes the underlying gRPC connection if owned by this client.
func (c *GRPCClient) Close() error {
	if c == nil || c.conn == nil {
		return nil
	}
	return c.conn.Close()
}

// RecordShopViolation records a shop violation idempotently on UserService using promotion-service token.
func (c *GRPCClient) RecordShopViolation(ctx context.Context, shopID, kind, refType, refID, note string) error {
	if c == nil || c.client == nil {
		return fmt.Errorf("user client is not initialized")
	}
	if c.svcMgr == nil {
		return fmt.Errorf("service token manager is required for RecordShopViolation")
	}
	tok, err := c.svcMgr.SignServiceToken(serviceTokenName)
	if err != nil {
		return fmt.Errorf("sign service token: %w", err)
	}

	allowed, isProbe := c.acquire()
	if !allowed {
		return ErrCircuitOpen
	}
	attempts := c.maxAttempts
	if isProbe {
		attempts = 1
		defer c.releaseUnfinishedProbe()
	}

	req := &userv1.RecordShopViolationRequest{
		ShopId:  strings.TrimSpace(shopID),
		Kind:    strings.TrimSpace(kind),
		RefType: strings.TrimSpace(refType),
		RefId:   strings.TrimSpace(refID),
		Note:    strings.TrimSpace(note),
	}

	var lastErr error
	for i := 0; i < attempts; i++ {
		if i > 0 {
			backoff := c.baseBackoff * time.Duration(1<<(i-1))
			timer := time.NewTimer(backoff)
			select {
			case <-ctx.Done():
				timer.Stop()
				return ctx.Err()
			case <-timer.C:
			}
		}

		attemptCtx, cancel := context.WithTimeout(auth.InjectOutgoingGRPC(ctx, tok), c.timeout)
		_, callErr := c.client.RecordShopViolation(attemptCtx, req)
		cancel()

		if callErr == nil {
			c.recordSuccess()
			return nil
		}
		lastErr = callErr
		if !isTransientGRPCError(callErr) {
			c.recordSuccess()
			return callErr
		}
		c.recordFailure()
		if isProbe {
			return lastErr
		}
	}
	return lastErr
}

func (c *GRPCClient) acquire() (allowed, isProbe bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	switch c.state {
	case cbClosed:
		return true, false
	case cbOpen:
		if c.nowFn().Sub(c.openedAt) >= c.resetTimeout {
			c.state = cbHalfOpen
			c.halfOpenInFlight = true
			return true, true
		}
		return false, false
	case cbHalfOpen:
		if c.halfOpenInFlight {
			return false, false
		}
		c.halfOpenInFlight = true
		return true, true
	default:
		return false, false
	}
}

func (c *GRPCClient) recordSuccess() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.state = cbClosed
	c.failures = 0
	c.halfOpenInFlight = false
}

func (c *GRPCClient) recordFailure() {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.state == cbHalfOpen {
		c.state = cbOpen
		c.openedAt = c.nowFn()
		c.halfOpenInFlight = false
		return
	}
	c.failures++
	if c.failures >= c.maxFailures {
		c.state = cbOpen
		c.openedAt = c.nowFn()
		c.halfOpenInFlight = false
	}
}

func (c *GRPCClient) releaseUnfinishedProbe() {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.state == cbHalfOpen && c.halfOpenInFlight {
		c.halfOpenInFlight = false
	}
}

func isTransientGRPCError(err error) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return true
	}
	switch status.Code(err) {
	case codes.Unavailable, codes.DeadlineExceeded, codes.ResourceExhausted, codes.Aborted:
		return true
	default:
		return false
	}
}
