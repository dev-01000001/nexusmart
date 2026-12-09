package promotionclient

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"sync"
	"time"

	promotionv1 "github.com/nexusmart/core/gen/go/nexusmart/promotion/v1"
	"github.com/nexusmart/core/pkg/common/telemetry"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/metadata"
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
	ErrVoucherUnavailable = errors.New("voucher not found for shop or not active")
	ErrCircuitOpen        = errors.New("promotion service circuit breaker open")
)

// VerifiedVoucher holds authoritative voucher fields resolved from PromotionService.
type VerifiedVoucher struct {
	ID            string
	Code          string
	Title         string
	DiscountLabel string
	MinOrderVND   int64
	EndsAt        string
}

// Client verifies shop vouchers against public PromotionService.ListAvailableVouchers
// with per-call timeout, bounded exponential retry, and a circuit breaker.
type Client struct {
	conn        *grpc.ClientConn
	client      promotionv1.PromotionServiceClient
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

// New creates a lazy-connecting gRPC client to PromotionService.
func New(addr, serviceName string) (*Client, error) {
	addr = strings.TrimSpace(addr)
	if addr == "" {
		return nil, errors.New("promotion grpc address is empty")
	}
	conn, err := grpc.NewClient(
		addr,
		grpc.WithTransportCredentials(insecure.NewCredentials()),
		grpc.WithChainUnaryInterceptor(
			telemetry.GRPCUnaryClientInterceptor(serviceName),
		),
	)
	if err != nil {
		return nil, fmt.Errorf("dial promotion service %s: %w", addr, err)
	}
	c := NewWithClient(promotionv1.NewPromotionServiceClient(conn))
	c.conn = conn
	return c, nil
}

// NewWithClient constructs a Client around an injected PromotionServiceClient (for tests).
func NewWithClient(client promotionv1.PromotionServiceClient) *Client {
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

// VerifyShopVoucher calls the public PromotionService.ListAvailableVouchers RPC (storefront shop scope,
// no auth metadata) to confirm the voucher belongs to shopID and is currently active & valid.
func (c *Client) VerifyShopVoucher(ctx context.Context, shopID, voucherID, code string) (VerifiedVoucher, error) {
	shopID = strings.TrimSpace(shopID)
	voucherID = strings.TrimSpace(voucherID)
	code = strings.TrimSpace(code)
	if c == nil || c.client == nil {
		return VerifiedVoucher{}, errors.New("promotion client unavailable")
	}
	if shopID == "" || (voucherID == "" && code == "") {
		return VerifiedVoucher{}, ErrVoucherUnavailable
	}
	if err := c.allowRequest(); err != nil {
		return VerifiedVoucher{}, err
	}

	// Ensure no auth metadata is sent so ListAvailableVouchers runs in strict public storefront mode
	// (filtering out paused/deleted/expired/scheduled/exhausted/suspended-shop vouchers).
	outCtx := metadata.NewOutgoingContext(ctx, metadata.MD{})
	req := &promotionv1.ListAvailableVouchersRequest{
		ShopId:           shopID,
		Scope:            promotionv1.VoucherScope_VOUCHER_SCOPE_SHOP,
		SalesChannel:     "STOREFRONT",
		StorefrontShopId: shopID,
	}

	var (
		resp    *promotionv1.ListAvailableVouchersResponse
		lastErr error
	)
	backoff := c.baseBackoff
	for attempt := 0; attempt < c.maxAttempts; attempt++ {
		callCtx, cancel := context.WithTimeout(outCtx, c.timeout)
		r, err := c.client.ListAvailableVouchers(callCtx, req)
		cancel()
		if err == nil {
			c.recordSuccess()
			resp = r
			break
		}
		switch status.Code(err) {
		case codes.InvalidArgument, codes.NotFound:
			c.recordSuccess()
			return VerifiedVoucher{}, ErrVoucherUnavailable
		case codes.Unavailable, codes.DeadlineExceeded, codes.ResourceExhausted:
			lastErr = err
			if attempt < c.maxAttempts-1 {
				select {
				case <-ctx.Done():
					c.recordFailure()
					return VerifiedVoucher{}, ctx.Err()
				case <-time.After(backoff):
				}
				backoff *= 2
				continue
			}
			c.recordFailure()
			return VerifiedVoucher{}, fmt.Errorf("list shop vouchers: %w", lastErr)
		default:
			c.recordFailure()
			return VerifiedVoucher{}, fmt.Errorf("list shop vouchers: %w", err)
		}
	}
	if resp == nil {
		c.recordFailure()
		return VerifiedVoucher{}, fmt.Errorf("list shop vouchers: %w", lastErr)
	}

	now := c.nowFn().UTC()
	for _, v := range resp.GetVouchers() {
		if v == nil || v.GetShopId() != shopID || v.GetScope() != promotionv1.VoucherScope_VOUCHER_SCOPE_SHOP {
			continue
		}
		if voucherID != "" {
			if v.GetId() != voucherID {
				continue
			}
			if code != "" && !strings.EqualFold(strings.TrimSpace(v.GetCode()), code) {
				return VerifiedVoucher{}, ErrVoucherUnavailable
			}
		} else if !strings.EqualFold(strings.TrimSpace(v.GetCode()), code) {
			continue
		}

		if !isVoucherCurrentlyValid(v, now) {
			return VerifiedVoucher{}, ErrVoucherUnavailable
		}

		endsAt := ""
		if v.GetEndsAt() != nil {
			endsAt = v.GetEndsAt().AsTime().UTC().Format(time.RFC3339)
		}
		return VerifiedVoucher{
			ID:            strings.TrimSpace(v.GetId()),
			Code:          strings.TrimSpace(v.GetCode()),
			Title:         strings.TrimSpace(v.GetName()),
			DiscountLabel: formatDiscountLabel(v),
			MinOrderVND:   v.GetMinOrderVnd(),
			EndsAt:        endsAt,
		}, nil
	}

	return VerifiedVoucher{}, ErrVoucherUnavailable
}

func isVoucherCurrentlyValid(v *promotionv1.Voucher, now time.Time) bool {
	if !v.GetIsActive() {
		return false
	}
	if st := v.GetStatus(); st != promotionv1.VoucherStatus_VOUCHER_STATUS_UNSPECIFIED && st != promotionv1.VoucherStatus_VOUCHER_STATUS_ACTIVE {
		return false
	}
	if v.GetQuota() > 0 && v.GetRemainingQuota() <= 0 {
		return false
	}
	if v.GetBudgetVnd() > 0 && v.GetUsedBudgetVnd() >= v.GetBudgetVnd() {
		return false
	}
	if v.GetStartsAt() != nil && now.Before(v.GetStartsAt().AsTime().UTC()) {
		return false
	}
	if v.GetEndsAt() != nil && now.After(v.GetEndsAt().AsTime().UTC()) {
		return false
	}
	return true
}

func formatDiscountLabel(v *promotionv1.Voucher) string {
	switch v.GetDiscountType() {
	case promotionv1.DiscountType_DISCOUNT_TYPE_PERCENT:
		if v.GetMaxDiscountVnd() > 0 {
			return fmt.Sprintf("Giảm %d%% (tối đa %s)", v.GetDiscountPercent(), formatVND(v.GetMaxDiscountVnd()))
		}
		return fmt.Sprintf("Giảm %d%%", v.GetDiscountPercent())
	case promotionv1.DiscountType_DISCOUNT_TYPE_FIXED:
		return fmt.Sprintf("Giảm %s", formatVND(v.GetValueVnd()))
	default:
		if v.GetValueVnd() > 0 {
			return fmt.Sprintf("Giảm %s", formatVND(v.GetValueVnd()))
		}
		if v.GetDiscountPercent() > 0 {
			return fmt.Sprintf("Giảm %d%%", v.GetDiscountPercent())
		}
		return ""
	}
}

func formatVND(amount int64) string {
	neg := amount < 0
	if neg {
		amount = -amount
	}
	s := strconv.FormatInt(amount, 10)
	var b strings.Builder
	if neg {
		b.WriteByte('-')
	}
	rem := len(s) % 3
	if rem > 0 {
		b.WriteString(s[:rem])
	}
	for i := rem; i < len(s); i += 3 {
		if i > 0 {
			b.WriteByte('.')
		}
		b.WriteString(s[i : i+3])
	}
	b.WriteString("₫")
	return b.String()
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
