package orderclient

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/telemetry"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/status"
)

const (
	defaultCallTimeout = 2 * time.Second
	defaultBaseBackoff = 100 * time.Millisecond
	defaultMaxAttempts = 3
	defaultMaxFailures = 5
	defaultCooldown    = 15 * time.Second
)

var (
	ErrReturnNotFound   = errors.New("return request not found")
	ErrUnauthenticated  = errors.New("caller JWT required for order return lookup")
	ErrPermissionDenied = errors.New("permission denied reading return request")
	ErrInvalidArgument  = errors.New("invalid return_id")
	ErrCircuitOpen      = errors.New("order service circuit breaker open")
)

// ReturnCase holds the minimal return-request attributes needed by chat (UC-A05).
type ReturnCase struct {
	ReturnID string
	OrderID  string
	BuyerID  string
	ShopID   string
	Status   orderv1.ReturnStatus
}

// IsOpen reports whether the return case is still open for admin dispute review.
// Terminal statuses (CLOSED, REFUNDED, EXCHANGED) and UNSPECIFIED are closed.
func (r ReturnCase) IsOpen() bool {
	switch r.Status {
	case orderv1.ReturnStatus_RETURN_STATUS_UNSPECIFIED,
		orderv1.ReturnStatus_RETURN_STATUS_CLOSED,
		orderv1.ReturnStatus_RETURN_STATUS_REFUNDED,
		orderv1.ReturnStatus_RETURN_STATUS_EXCHANGED:
		return false
	default:
		return true
	}
}

// Client reads return requests from OrderService.GetReturnRequest forwarding the caller's
// end-user JWT, protected by timeout, bounded exponential retry, and a circuit breaker.
type Client struct {
	conn        *grpc.ClientConn
	client      orderv1.OrderServiceClient
	timeout     time.Duration
	baseBackoff time.Duration
	maxAttempts int
	nowFn       func() time.Time

	cbMu        sync.Mutex
	failures    int
	openUntil   time.Time
	maxFailures int
	cooldown    time.Duration
}

// New creates a lazy-connecting gRPC client to OrderService.
func New(addr, serviceName string) (*Client, error) {
	addr = strings.TrimSpace(addr)
	if addr == "" {
		return nil, errors.New("order grpc address is empty")
	}
	conn, err := grpc.NewClient(
		addr,
		grpc.WithTransportCredentials(insecure.NewCredentials()),
		grpc.WithChainUnaryInterceptor(
			telemetry.GRPCUnaryClientInterceptor(serviceName),
		),
	)
	if err != nil {
		return nil, fmt.Errorf("dial order service %s: %w", addr, err)
	}
	c := NewWithClient(orderv1.NewOrderServiceClient(conn))
	c.conn = conn
	return c, nil
}

// NewWithClient constructs a Client around an injected OrderServiceClient (for tests).
func NewWithClient(client orderv1.OrderServiceClient) *Client {
	return &Client{
		client:      client,
		timeout:     defaultCallTimeout,
		baseBackoff: defaultBaseBackoff,
		maxAttempts: defaultMaxAttempts,
		nowFn:       func() time.Time { return time.Now().UTC() },
		maxFailures: defaultMaxFailures,
		cooldown:    defaultCooldown,
	}
}

// Close closes the underlying gRPC connection.
func (c *Client) Close() error {
	if c == nil || c.conn == nil {
		return nil
	}
	return c.conn.Close()
}

// GetReturnRequest fetches returnID from OrderService forwarding the caller's JWT from ctx.
func (c *Client) GetReturnRequest(ctx context.Context, returnID string) (ReturnCase, error) {
	returnID = strings.TrimSpace(returnID)
	if returnID == "" {
		return ReturnCase{}, ErrInvalidArgument
	}
	if c == nil || c.client == nil {
		return ReturnCase{}, errors.New("order client unavailable")
	}
	rawTok := strings.TrimSpace(auth.RawTokenFromContext(ctx))
	if rawTok == "" {
		return ReturnCase{}, ErrUnauthenticated
	}
	if err := c.allowRequest(); err != nil {
		return ReturnCase{}, err
	}

	outCtx := auth.InjectOutgoingGRPC(ctx, rawTok)
	req := &orderv1.GetReturnRequestRequest{ReturnRequestId: returnID}

	var lastErr error
	backoff := c.baseBackoff
	for attempt := 0; attempt < c.maxAttempts; attempt++ {
		callCtx, cancel := context.WithTimeout(outCtx, c.timeout)
		resp, err := c.client.GetReturnRequest(callCtx, req)
		cancel()
		if err == nil {
			c.recordSuccess()
			rr := resp.GetReturnRequest()
			if rr == nil {
				return ReturnCase{}, ErrReturnNotFound
			}
			return ReturnCase{
				ReturnID: strings.TrimSpace(rr.GetId()),
				OrderID:  strings.TrimSpace(rr.GetOrderId()),
				BuyerID:  strings.TrimSpace(rr.GetBuyerId()),
				ShopID:   strings.TrimSpace(rr.GetShopId()),
				Status:   rr.GetStatus(),
			}, nil
		}

		switch status.Code(err) {
		case codes.NotFound:
			c.recordSuccess()
			return ReturnCase{}, ErrReturnNotFound
		case codes.PermissionDenied:
			c.recordSuccess()
			return ReturnCase{}, ErrPermissionDenied
		case codes.Unauthenticated:
			c.recordSuccess()
			return ReturnCase{}, ErrUnauthenticated
		case codes.InvalidArgument:
			c.recordSuccess()
			return ReturnCase{}, fmt.Errorf("%w: %s", ErrInvalidArgument, status.Convert(err).Message())
		case codes.Unavailable, codes.DeadlineExceeded, codes.ResourceExhausted:
			lastErr = err
			if attempt < c.maxAttempts-1 {
				select {
				case <-ctx.Done():
					c.recordFailure()
					return ReturnCase{}, ctx.Err()
				case <-time.After(backoff):
				}
				backoff *= 2
				continue
			}
			c.recordFailure()
			return ReturnCase{}, fmt.Errorf("get return request: %w", lastErr)
		default:
			c.recordFailure()
			return ReturnCase{}, fmt.Errorf("get return request: %w", err)
		}
	}
	c.recordFailure()
	return ReturnCase{}, fmt.Errorf("get return request: %w", lastErr)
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
