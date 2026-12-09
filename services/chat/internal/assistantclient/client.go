package assistantclient

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	assistantv1 "github.com/nexusmart/core/gen/go/nexusmart/assistant/v1"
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
	ErrTicketNotFound   = errors.New("support ticket not found")
	ErrUnauthenticated  = errors.New("caller JWT required for support ticket lookup")
	ErrPermissionDenied = errors.New("permission denied reading support ticket")
	ErrInvalidArgument  = errors.New("invalid ticket_id")
	ErrCircuitOpen      = errors.New("assistant service circuit breaker open")
)

// SupportTicket holds the verified support-ticket attributes needed by chat (UC-AI12).
type SupportTicket struct {
	ID                 string
	UserID             string
	ShopID             string
	ChatConversationID string
	Status             string
	AssignedTo         string
}

// IsOpen reports whether the support ticket is currently open for live messaging.
func (t SupportTicket) IsOpen() bool {
	switch strings.ToLower(strings.TrimSpace(t.Status)) {
	case "open", "connected", "queued_offline", "in_progress":
		return true
	default:
		return false
	}
}

// Client reads support tickets from AssistantService.GetSupportTicket forwarding the caller's
// end-user JWT, protected by timeout, bounded exponential retry, and a circuit breaker.
type Client struct {
	conn        *grpc.ClientConn
	client      assistantv1.AssistantServiceClient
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

// New creates a lazy-connecting gRPC client to AssistantService.
func New(addr, serviceName string) (*Client, error) {
	addr = strings.TrimSpace(addr)
	if addr == "" {
		return nil, errors.New("assistant grpc address is empty")
	}
	conn, err := grpc.NewClient(
		addr,
		grpc.WithTransportCredentials(insecure.NewCredentials()),
		grpc.WithChainUnaryInterceptor(
			telemetry.GRPCUnaryClientInterceptor(serviceName),
		),
	)
	if err != nil {
		return nil, fmt.Errorf("dial assistant service %s: %w", addr, err)
	}
	c := NewWithClient(assistantv1.NewAssistantServiceClient(conn))
	c.conn = conn
	return c, nil
}

// NewWithClient constructs a Client around an injected AssistantServiceClient (for tests).
func NewWithClient(client assistantv1.AssistantServiceClient) *Client {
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

// GetSupportTicket fetches ticketID from AssistantService forwarding the caller's JWT from ctx.
func (c *Client) GetSupportTicket(ctx context.Context, ticketID string) (SupportTicket, error) {
	ticketID = strings.TrimSpace(ticketID)
	if ticketID == "" {
		return SupportTicket{}, ErrInvalidArgument
	}
	if c == nil || c.client == nil {
		return SupportTicket{}, errors.New("assistant client unavailable")
	}
	rawTok := strings.TrimSpace(auth.RawTokenFromContext(ctx))
	if rawTok == "" {
		return SupportTicket{}, ErrUnauthenticated
	}
	if err := c.allowRequest(); err != nil {
		return SupportTicket{}, err
	}

	outCtx := auth.InjectOutgoingGRPC(ctx, rawTok)
	req := &assistantv1.GetSupportTicketRequest{TicketId: ticketID}

	var lastErr error
	backoff := c.baseBackoff
	for attempt := 0; attempt < c.maxAttempts; attempt++ {
		callCtx, cancel := context.WithTimeout(outCtx, c.timeout)
		resp, err := c.client.GetSupportTicket(callCtx, req)
		cancel()
		if err == nil {
			c.recordSuccess()
			tk := resp.GetTicket()
			if tk == nil {
				return SupportTicket{}, ErrTicketNotFound
			}
			return SupportTicket{
				ID:                 strings.TrimSpace(tk.GetId()),
				UserID:             strings.TrimSpace(tk.GetUserId()),
				ShopID:             strings.TrimSpace(tk.GetShopId()),
				ChatConversationID: strings.TrimSpace(tk.GetChatConversationId()),
				Status:             strings.TrimSpace(tk.GetStatus()),
				AssignedTo:         strings.TrimSpace(tk.GetAssignedTo()),
			}, nil
		}

		switch status.Code(err) {
		case codes.NotFound:
			c.recordSuccess()
			return SupportTicket{}, ErrTicketNotFound
		case codes.PermissionDenied:
			c.recordSuccess()
			return SupportTicket{}, ErrPermissionDenied
		case codes.Unauthenticated:
			c.recordSuccess()
			return SupportTicket{}, ErrUnauthenticated
		case codes.InvalidArgument:
			c.recordSuccess()
			return SupportTicket{}, fmt.Errorf("%w: %s", ErrInvalidArgument, status.Convert(err).Message())
		case codes.Unavailable, codes.DeadlineExceeded, codes.ResourceExhausted:
			lastErr = err
			if attempt < c.maxAttempts-1 {
				select {
				case <-ctx.Done():
					c.recordFailure()
					return SupportTicket{}, ctx.Err()
				case <-time.After(backoff):
				}
				backoff *= 2
				continue
			}
			c.recordFailure()
			return SupportTicket{}, fmt.Errorf("get support ticket: %w", lastErr)
		default:
			c.recordFailure()
			return SupportTicket{}, fmt.Errorf("get support ticket: %w", err)
		}
	}
	c.recordFailure()
	return SupportTicket{}, fmt.Errorf("get support ticket: %w", lastErr)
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
