package userclient

import (
	"context"
	"fmt"
	"strings"
	"time"

	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/telemetry"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/status"
)

// Resolver looks up user contact information (email + display name), shop owner, and staff by capability via UserService.
type Resolver interface {
	GetUserContact(ctx context.Context, userID string) (email string, fullName string, err error)
	GetShopOwner(ctx context.Context, shopID string) (ownerUserID string, shopName string, err error)
	ListStaffByCapability(ctx context.Context, capability string) ([]string, error)
}

// Client wraps a gRPC UserService client with timeout and OTel propagation.
type Client struct {
	conn    *grpc.ClientConn
	client  userv1.UserServiceClient
	svc     *auth.Manager
	timeout time.Duration
}

// serviceTokenName is the service identity notification presents to UserService.
const serviceTokenName = "notification-service"

// New creates a lazy-connecting gRPC client to UserService. svc signs the service token
// sent on each call (consumers have no end user).
func New(addr, serviceName string, svc *auth.Manager) (*Client, error) {
	if strings.TrimSpace(addr) == "" {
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
	return &Client{
		conn:    conn,
		client:  userv1.NewUserServiceClient(conn),
		svc:     svc,
		timeout: 3 * time.Second,
	}, nil
}

// Close closes the underlying gRPC connection.
func (c *Client) Close() error {
	if c == nil || c.conn == nil {
		return nil
	}
	return c.conn.Close()
}

// GetUserContact calls UserService.GetProfile to resolve a user's email and full name.
func (c *Client) GetUserContact(ctx context.Context, userID string) (string, string, error) {
	if c == nil || c.client == nil || strings.TrimSpace(userID) == "" {
		return "", "", nil
	}
	tok, err := c.svc.SignServiceToken(serviceTokenName)
	if err != nil {
		return "", "", err
	}
	callCtx, cancel := context.WithTimeout(auth.InjectOutgoingGRPC(ctx, tok), c.timeout)
	defer cancel()

	resp, err := c.client.GetProfile(callCtx, &userv1.GetProfileRequest{UserId: userID})
	if err != nil {
		return "", "", err
	}
	if resp.GetUser() == nil {
		return "", "", nil
	}
	return strings.TrimSpace(resp.GetUser().GetEmail()), strings.TrimSpace(resp.GetUser().GetFullName()), nil
}

// GetShopOwner calls UserService.GetShopInternal with an internal service token
// to resolve a shop's owner user ID and display name (regardless of shop status).
func (c *Client) GetShopOwner(ctx context.Context, shopID string) (string, string, error) {
	shopID = strings.TrimSpace(shopID)
	if c == nil || c.client == nil || shopID == "" {
		return "", "", nil
	}
	if c.svc == nil {
		return "", "", fmt.Errorf("service token manager not initialized")
	}
	tok, err := c.svc.SignServiceToken(serviceTokenName)
	if err != nil {
		return "", "", err
	}
	callCtx, cancel := context.WithTimeout(auth.InjectOutgoingGRPC(ctx, tok), c.timeout)
	defer cancel()

	resp, err := c.client.GetShopInternal(callCtx, &userv1.GetShopInternalRequest{ShopId: shopID})
	if err != nil {
		return "", "", err
	}
	if resp.GetShop() == nil {
		return "", "", nil
	}
	return strings.TrimSpace(resp.GetShop().GetOwnerUserId()), strings.TrimSpace(resp.GetShop().GetName()), nil
}

// ListStaffByCapability calls UserService.ListStaffByCapability with an internal service token
// to list active internal staff user IDs holding the given capability.
func (c *Client) ListStaffByCapability(ctx context.Context, capability string) ([]string, error) {
	capability = strings.TrimSpace(capability)
	if c == nil || c.client == nil || capability == "" {
		return nil, nil
	}
	if c.svc == nil {
		return nil, fmt.Errorf("service token manager not initialized")
	}
	tok, err := c.svc.SignServiceToken(serviceTokenName)
	if err != nil {
		return nil, err
	}
	callCtx, cancel := context.WithTimeout(auth.InjectOutgoingGRPC(ctx, tok), c.timeout)
	defer cancel()

	resp, err := c.client.ListStaffByCapability(callCtx, &userv1.ListStaffByCapabilityRequest{
		Capability: capability,
	})
	if err != nil {
		return nil, err
	}
	rawIDs := resp.GetUserIds()
	if len(rawIDs) == 0 {
		return nil, nil
	}
	out := make([]string, 0, len(rawIDs))
	for _, id := range rawIDs {
		if trimmed := strings.TrimSpace(id); trimmed != "" {
			out = append(out, trimmed)
		}
	}
	return out, nil
}

// SiteResolver resolves the platform subdomain of a shop's PUBLISHED site.
type SiteResolver interface {
	// GetSiteSubdomain returns the platform subdomain (e.g. "bach-dang") of the shop's
	// PUBLISHED site, or "" with a nil error when the shop has no published site.
	GetSiteSubdomain(ctx context.Context, shopID string) (string, error)
}

// GetSiteSubdomain calls the public UserService.GetSiteByShop RPC (no JWT required)
// and returns the site's platform subdomain regardless of whether a custom primary host is active.
func (c *Client) GetSiteSubdomain(ctx context.Context, shopID string) (string, error) {
	if c == nil || c.client == nil || strings.TrimSpace(shopID) == "" {
		return "", nil
	}
	callCtx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	resp, err := c.client.GetSiteByShop(callCtx, &userv1.GetSiteByShopRequest{ShopId: strings.TrimSpace(shopID)})
	if err != nil {
		if status.Code(err) == codes.NotFound {
			return "", nil
		}
		return "", err
	}
	site := resp.GetSite()
	if site == nil || site.GetStatus() != userv1.SiteStatus_SITE_STATUS_PUBLISHED {
		return "", nil
	}
	return strings.TrimSpace(site.GetSubdomain()), nil
}
