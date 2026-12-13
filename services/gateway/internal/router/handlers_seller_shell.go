package router

import (
	"context"
	"log/slog"
	"net/http"
	"sync"

	chatv1 "github.com/nexusmart/core/gen/go/nexusmart/chat/v1"
	notificationv1 "github.com/nexusmart/core/gen/go/nexusmart/notification/v1"
	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/gateway/internal/httpx"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

const sellerShellOrdersPageSize int32 = 20

type sellerShellOrderItemDTO struct {
	Status string `json:"status"`
}

type sellerShellOrdersDTO struct {
	Items        []sellerShellOrderItemDTO `json:"items"`
	Total        int64                     `json:"total"`
	StatusCounts []*orderStatusCountDTO    `json:"status_counts"`
}

type sellerShellSiteDTO struct {
	ID              string `json:"id"`
	ShopID          string `json:"shop_id"`
	Subdomain       string `json:"subdomain"`
	PrimaryHost     string `json:"primary_host"`
	Status          string `json:"status"`
	SuspendedReason string `json:"suspended_reason"`
}

type sellerShellResponseDTO struct {
	Shop                     *shopDTO              `json:"shop"`
	Orders                   *sellerShellOrdersDTO `json:"orders"`
	PendingReturnsCount      int64                 `json:"pending_returns_count"`
	UnreadChatCount          int64                 `json:"unread_chat_count"`
	UnreadConversationsCount int64                 `json:"unread_conversations_count"`
	UnreadNotificationsCount int64                 `json:"unread_notifications_count"`
	Site                     *sellerShellSiteDTO   `json:"site"`
	Degraded                 []string              `json:"degraded,omitempty"`
}

func mapSellerShellSite(s *userv1.Site) *sellerShellSiteDTO {
	if s == nil {
		return nil
	}
	return &sellerShellSiteDTO{
		ID:              s.GetId(),
		ShopID:          s.GetShopId(),
		Subdomain:       s.GetSubdomain(),
		PrimaryHost:     s.GetPrimaryHost(),
		Status:          siteStatusString(s.GetStatus()),
		SuspendedReason: s.GetSuspendedReason(),
	}
}

func clampNonNegativeInt64(v int64) int64 {
	if v < 0 {
		return 0
	}
	return v
}

func (h *handler) logSellerShellDegraded(ctx context.Context, shopID, section string, err error) {
	if h.log == nil {
		return
	}
	attrs := []any{
		slog.String("shop_id", shopID),
		slog.String("section", section),
	}
	if err != nil {
		attrs = append(attrs, slog.String("grpc_code", status.Code(err).String()))
	}
	h.log.WarnContext(ctx, "seller shell upstream degraded", attrs...)
}

// handleSellerShell aggregates the Seller Center layout chrome data in a single gateway request
// (1 rate-limit hit) by fanning out in parallel to the exact 6 gRPC RPCs backing /seller/shop,
// /seller/orders, /seller/returns, /seller/chat/conversations, /seller/site, and /notifications
// under the caller's JWT.
// Partial upstream failures fall back to per-section defaults without failing the shell response.
func (h *handler) handleSellerShell(w http.ResponseWriter, r *http.Request) {
	shopID, ok := requireSellerShopID(w, r)
	if !ok {
		return
	}

	reqCtx := r.Context()

	var (
		shopVal                  *shopDTO
		shopDegraded             bool
		ordersVal                *sellerShellOrdersDTO
		ordersDegraded           bool
		pendingReturnsCount      int64
		returnsDegraded          bool
		unreadChatCount          int64
		unreadConversationsCount int64
		chatDegraded             bool
		siteVal                  *sellerShellSiteDTO
		siteDegraded             bool
		unreadNotificationsCount int64
		notificationsDegraded    bool
	)

	var wg sync.WaitGroup

	// 1. Shop profile (same RPC & DTO as GET /api/v1/seller/shop).
	wg.Add(1)
	go func() {
		defer wg.Done()
		if h.clients == nil || h.clients.User == nil {
			shopDegraded = true
			return
		}
		ctx, cancel := h.clients.OutgoingContext(reqCtx)
		defer cancel()

		resp, err := h.clients.User.GetShop(ctx, &userv1.GetShopRequest{
			ShopId: shopID,
		})
		if err != nil {
			if status.Code(err) == codes.NotFound {
				return
			}
			shopDegraded = true
			h.logSellerShellDegraded(reqCtx, shopID, "shop", err)
			return
		}
		shopVal = mapShop(resp.GetShop())
	}()

	// 2. Seller orders summary (same RPC as GET /api/v1/seller/orders?page=1&page_size=20&include_status_counts=true).
	wg.Add(1)
	go func() {
		defer wg.Done()
		if h.clients == nil || h.clients.Order == nil {
			ordersDegraded = true
			return
		}
		ctx, cancel := h.clients.OutgoingContext(reqCtx)
		defer cancel()

		resp, err := h.clients.Order.ListOrders(ctx, &orderv1.ListOrdersRequest{
			ShopId:              shopID,
			IncludeStatusCounts: true,
			RoleScope:           "seller",
			Page:                1,
			PageSize:            sellerShellOrdersPageSize,
		})
		if err != nil {
			ordersDegraded = true
			h.logSellerShellDegraded(reqCtx, shopID, "orders", err)
			return
		}

		rawOrders := resp.GetOrders()
		items := make([]sellerShellOrderItemDTO, 0, len(rawOrders))
		for _, o := range rawOrders {
			items = append(items, sellerShellOrderItemDTO{
				Status: orderStatusString(o.GetStatus()),
			})
		}
		ordersVal = &sellerShellOrdersDTO{
			Items:        items,
			Total:        resp.GetTotal(),
			StatusCounts: mapOrderStatusCounts(resp.GetStatusCounts()),
		}
	}()

	// 3. Pending return requests count (same RPC as GET /api/v1/seller/returns?status=PENDING&page=1&page_size=1).
	wg.Add(1)
	go func() {
		defer wg.Done()
		if h.clients == nil || h.clients.Order == nil {
			returnsDegraded = true
			return
		}
		ctx, cancel := h.clients.OutgoingContext(reqCtx)
		defer cancel()

		resp, err := h.clients.Order.ListReturnRequests(ctx, &orderv1.ListReturnRequestsRequest{
			RoleScope: "seller",
			Status:    orderv1.ReturnStatus_RETURN_STATUS_PENDING,
			Page:      1,
			PageSize:  1,
		})
		if err != nil {
			returnsDegraded = true
			h.logSellerShellDegraded(reqCtx, shopID, "returns", err)
			return
		}
		pendingReturnsCount = clampNonNegativeInt64(resp.GetTotal())
	}()

	// 4. Unread seller chat messages and conversations counts (same RPC as GET /api/v1/seller/chat/conversations?page=1&page_size=1).
	wg.Add(1)
	go func() {
		defer wg.Done()
		if h.chat == nil {
			chatDegraded = true
			return
		}
		cli, err := h.chat.client()
		if err != nil || cli == nil {
			chatDegraded = true
			h.logSellerShellDegraded(reqCtx, shopID, "chat", err)
			return
		}
		ctx, cancel := h.chat.outgoingContext(reqCtx)
		defer cancel()

		resp, err := cli.ListConversations(ctx, &chatv1.ListConversationsRequest{
			Scope:    "seller",
			ShopId:   shopID,
			Page:     1,
			PageSize: 1,
		})
		if err != nil {
			chatDegraded = true
			h.logSellerShellDegraded(reqCtx, shopID, "chat", err)
			return
		}
		unreadChatCount = clampNonNegativeInt64(resp.GetTotalUnread())
		unreadConversationsCount = clampNonNegativeInt64(resp.GetUnreadConversations())
	}()

	// 5. Storefront site summary metadata (same RPC as GET /api/v1/seller/site, omitting heavy config JSON).
	wg.Add(1)
	go func() {
		defer wg.Done()
		if h.clients == nil || h.clients.User == nil {
			siteDegraded = true
			return
		}
		ctx, cancel := h.clients.OutgoingContext(reqCtx)
		defer cancel()

		resp, err := h.clients.User.GetSiteDraft(ctx, &userv1.GetSiteDraftRequest{
			ShopId: shopID,
		})
		if err != nil {
			if status.Code(err) == codes.NotFound {
				return
			}
			siteDegraded = true
			h.logSellerShellDegraded(reqCtx, shopID, "site", err)
			return
		}
		siteVal = mapSellerShellSite(resp.GetSite())
	}()

	// 6. Unread seller notifications count (same RPC as GET /api/v1/notifications?unread_only=true&page=1&page_size=1).
	wg.Add(1)
	go func() {
		defer wg.Done()
		if h.clients == nil || h.clients.Notification == nil {
			notificationsDegraded = true
			h.logSellerShellDegraded(reqCtx, shopID, "notifications", nil)
			return
		}
		ctx, cancel := h.clients.OutgoingContext(reqCtx)
		defer cancel()

		resp, err := h.clients.Notification.ListNotifications(ctx, &notificationv1.ListNotificationsRequest{
			UserId:     auth.UserIDFromContext(reqCtx),
			UnreadOnly: true,
			Page:       1,
			PageSize:   1,
		})
		if err != nil {
			notificationsDegraded = true
			h.logSellerShellDegraded(reqCtx, shopID, "notifications", err)
			return
		}
		unreadNotificationsCount = clampNonNegativeInt64(resp.GetUnreadCount())
	}()

	wg.Wait()

	var degraded []string
	if shopDegraded {
		degraded = append(degraded, "shop")
	}
	if ordersDegraded {
		degraded = append(degraded, "orders")
	}
	if returnsDegraded {
		degraded = append(degraded, "returns")
	}
	if chatDegraded {
		degraded = append(degraded, "chat")
	}
	if siteDegraded {
		degraded = append(degraded, "site")
	}
	if notificationsDegraded {
		degraded = append(degraded, "notifications")
	}

	httpx.WriteJSON(w, http.StatusOK, sellerShellResponseDTO{
		Shop:                     shopVal,
		Orders:                   ordersVal,
		PendingReturnsCount:      pendingReturnsCount,
		UnreadChatCount:          unreadChatCount,
		UnreadConversationsCount: unreadConversationsCount,
		UnreadNotificationsCount: unreadNotificationsCount,
		Site:                     siteVal,
		Degraded:                 degraded,
	})
}
