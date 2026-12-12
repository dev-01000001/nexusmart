package service

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"time"

	chatv1 "github.com/nexusmart/core/gen/go/nexusmart/chat/v1"
	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	"github.com/nexusmart/core/pkg/common/telemetry"
	"github.com/nexusmart/core/services/assistant/internal/resilience"
	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"
)

// LowStockItem describes a single low-stock active SKU belonging to the seller's shop (L4).
type LowStockItem struct {
	ProductID    string `json:"product_id"`
	ProductName  string `json:"product_name"`
	VariantLabel string `json:"variant_label"`
	Available    int32  `json:"available"`
}

// LowStockProductClient lists low-stock SKUs for a seller using strictly the seller's own JWT.
type LowStockProductClient interface {
	ListLowStockItems(ctx context.Context, shopID, rawBearer string) ([]LowStockItem, error)
}

// GRPCLowStockProductClient calls ProductService.ListProducts(low_stock=true) forwarding the seller JWT.
type GRPCLowStockProductClient struct {
	conn    *grpc.ClientConn
	client  productv1.ProductServiceClient
	timeout time.Duration
	cb      *resilience.CircuitBreaker
}

// NewGRPCLowStockProductClient dials ProductService lazily with OpenTelemetry propagation.
func NewGRPCLowStockProductClient(addr, serviceName string, timeout time.Duration, cb *resilience.CircuitBreaker) (*GRPCLowStockProductClient, error) {
	addr = strings.TrimSpace(addr)
	if addr == "" {
		return nil, fmt.Errorf("product gRPC address is required")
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
		return nil, fmt.Errorf("init product grpc client (%s): %w", addr, err)
	}
	c := NewGRPCLowStockProductClientWithClient(productv1.NewProductServiceClient(conn), timeout, cb)
	c.conn = conn
	return c, nil
}

// NewGRPCLowStockProductClientWithClient wraps an existing ProductServiceClient (for unit tests).
func NewGRPCLowStockProductClientWithClient(client productv1.ProductServiceClient, timeout time.Duration, cb *resilience.CircuitBreaker) *GRPCLowStockProductClient {
	if timeout <= 0 {
		timeout = 5 * time.Second
	}
	if cb == nil {
		cb = resilience.NewCircuitBreaker(5, 15*time.Second)
	}
	return &GRPCLowStockProductClient{
		client:  client,
		timeout: timeout,
		cb:      cb,
	}
}

// Close closes the underlying gRPC connection if owned by this client.
func (c *GRPCLowStockProductClient) Close() error {
	if c == nil || c.conn == nil {
		return nil
	}
	return c.conn.Close()
}

// ListLowStockItems calls ProductService.ListProducts with low_stock=true using the seller's JWT.
func (c *GRPCLowStockProductClient) ListLowStockItems(ctx context.Context, shopID, rawBearer string) ([]LowStockItem, error) {
	if c == nil || c.client == nil {
		return nil, nil
	}
	shopID = strings.TrimSpace(shopID)
	token := stripBearerPrefix(rawBearer)
	if shopID == "" || token == "" {
		return nil, nil
	}
	authHeader := "Bearer " + token

	resp, err := resilience.CallWithRetry(
		ctx,
		c.cb,
		2,
		100*time.Millisecond,
		c.timeout,
		resilience.IsTransientGRPCError,
		func(attemptCtx context.Context) (*productv1.ListProductsResponse, error) {
			callCtx := replaceOutgoingAuth(attemptCtx, authHeader)
			return c.client.ListProducts(callCtx, &productv1.ListProductsRequest{
				ShopId:   shopID,
				LowStock: true,
				Page:     1,
				PageSize: 50,
			})
		},
	)
	if err != nil {
		return nil, err
	}

	const lowStockThreshold int32 = 5
	out := make([]LowStockItem, 0)
	for _, p := range resp.GetProducts() {
		if p == nil {
			continue
		}
		if strings.TrimSpace(p.GetShopId()) != "" && strings.TrimSpace(p.GetShopId()) != shopID {
			continue
		}
		prodName := strings.TrimSpace(p.GetName())
		for _, sku := range p.GetSkus() {
			if sku == nil || !sku.GetIsActive() {
				continue
			}
			avail := sku.GetAvailableStock()
			if avail == 0 && sku.GetStock() > 0 {
				computed := sku.GetStock() - sku.GetReservedStock()
				if computed >= 0 {
					avail = computed
				}
			}
			if avail > lowStockThreshold {
				continue
			}
			variantLabel := formatSKUVariantLabel(sku)
			out = append(out, LowStockItem{
				ProductID:    strings.TrimSpace(p.GetId()),
				ProductName:  prodName,
				VariantLabel: variantLabel,
				Available:    avail,
			})
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Available != out[j].Available {
			return out[i].Available < out[j].Available
		}
		if out[i].ProductName != out[j].ProductName {
			return out[i].ProductName < out[j].ProductName
		}
		return out[i].VariantLabel < out[j].VariantLabel
	})
	return out, nil
}

func formatSKUVariantLabel(sku *productv1.SKU) string {
	if sku == nil {
		return "Mặc định"
	}
	if name := strings.TrimSpace(sku.GetName()); name != "" && !strings.EqualFold(name, "default") {
		return name
	}
	attrs := sku.GetAttributes()
	if len(attrs) > 0 {
		keys := make([]string, 0, len(attrs))
		for k := range attrs {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		parts := make([]string, 0, len(keys))
		for _, k := range keys {
			if v := strings.TrimSpace(attrs[k]); v != "" {
				parts = append(parts, v)
			}
		}
		if len(parts) > 0 {
			return strings.Join(parts, " / ")
		}
	}
	return "Mặc định"
}

// ChatMessageInfo carries minimal metadata from ChatService/ListMessages for ticket reconciliation (L6).
type ChatMessageInfo struct {
	SenderRole  string
	IsAutoReply bool
	CreatedAt   time.Time
}

// ChatMessageReader reads recent chat messages using strictly the seller's own JWT (L6).
type ChatMessageReader interface {
	ListMessages(ctx context.Context, rawBearer, chatConversationID string, limit int32) ([]ChatMessageInfo, error)
}

// GRPCChatMessageReader calls ChatService.ListMessages over gRPC forwarding the seller's JWT.
type GRPCChatMessageReader struct {
	conn    *grpc.ClientConn
	client  chatv1.ChatServiceClient
	timeout time.Duration
	cb      *resilience.CircuitBreaker
}

// NewGRPCChatMessageReader dials ChatService lazily with OpenTelemetry propagation.
func NewGRPCChatMessageReader(addr, serviceName string, timeout time.Duration, cb *resilience.CircuitBreaker) (*GRPCChatMessageReader, error) {
	addr = strings.TrimSpace(addr)
	if addr == "" {
		return nil, fmt.Errorf("chat gRPC address is required")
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
		return nil, fmt.Errorf("init chat grpc client (%s): %w", addr, err)
	}
	c := NewGRPCChatMessageReaderWithClient(chatv1.NewChatServiceClient(conn), timeout, cb)
	c.conn = conn
	return c, nil
}

// NewGRPCChatMessageReaderWithClient wraps an existing ChatServiceClient (for unit tests).
func NewGRPCChatMessageReaderWithClient(client chatv1.ChatServiceClient, timeout time.Duration, cb *resilience.CircuitBreaker) *GRPCChatMessageReader {
	if timeout <= 0 {
		timeout = 2 * time.Second
	}
	if cb == nil {
		cb = resilience.NewCircuitBreaker(5, 15*time.Second)
	}
	return &GRPCChatMessageReader{
		client:  client,
		timeout: timeout,
		cb:      cb,
	}
}

// Close closes the underlying gRPC connection if owned by this client.
func (c *GRPCChatMessageReader) Close() error {
	if c == nil || c.conn == nil {
		return nil
	}
	return c.conn.Close()
}

// ListMessages fetches recent chat messages using strictly the caller's JWT.
func (c *GRPCChatMessageReader) ListMessages(ctx context.Context, rawBearer, chatConversationID string, limit int32) ([]ChatMessageInfo, error) {
	if c == nil || c.client == nil {
		return nil, nil
	}
	convID := strings.TrimSpace(chatConversationID)
	token := stripBearerPrefix(rawBearer)
	if convID == "" || token == "" {
		return nil, nil
	}
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	authHeader := "Bearer " + token

	resp, err := resilience.CallWithRetry(
		ctx,
		c.cb,
		1,
		0,
		c.timeout,
		resilience.IsTransientGRPCError,
		func(attemptCtx context.Context) (*chatv1.ListMessagesResponse, error) {
			callCtx := replaceOutgoingAuth(attemptCtx, authHeader)
			return c.client.ListMessages(callCtx, &chatv1.ListMessagesRequest{
				ConversationId: convID,
				Limit:          limit,
			})
		},
	)
	if err != nil {
		return nil, err
	}

	msgs := resp.GetMessages()
	out := make([]ChatMessageInfo, 0, len(msgs))
	for _, m := range msgs {
		if m == nil {
			continue
		}
		var ts time.Time
		if m.GetCreatedAt() != nil {
			ts = m.GetCreatedAt().AsTime().UTC()
		}
		out = append(out, ChatMessageInfo{
			SenderRole:  strings.TrimSpace(m.GetSenderRole()),
			IsAutoReply: m.GetIsAutoReply(),
			CreatedAt:   ts,
		})
	}
	return out, nil
}
