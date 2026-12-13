package service

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/nexusmart/core/services/assistant/internal/store"
	"github.com/nexusmart/core/services/assistant/internal/tools"
)

// ListShopConversationsInput configures a seller's query over buyer-assistant conversations.
type ListShopConversationsInput struct {
	Filter   string // "" | "handed_off" | "disliked" | "blocked"
	Days     int32  // default 30, max 90
	Page     int32
	PageSize int32 // default 20, max 50
}

// ShopConversationSummaryRecord is the seller-facing summary of one buyer-assistant conversation.
type ShopConversationSummaryRecord struct {
	ID            string
	CustomerLabel string
	FirstQuestion string
	MessageCount  int32
	HandedOff     bool
	TicketID      string
	TicketCode    string
	TicketStatus  string
	Disliked      bool
	Blocked       bool
	StartedAt     time.Time
	LastMessageAt time.Time
}

// ShopAssistantStatsRecord holds aggregated shop-level assistant metrics over the same days window.
type ShopAssistantStatsRecord struct {
	Conversations  int64
	HandedOff      int64
	HandoffRatePct float64
	FeedbackTotal  int64
	Helpful        int64
	HelpfulRatePct float64
	Blocked        int64
}

// ListShopConversationsResult is returned by Service.ListAssistantConversations.
type ListShopConversationsResult struct {
	Items    []ShopConversationSummaryRecord
	Total    int32
	Page     int32
	PageSize int32
	Stats    ShopAssistantStatsRecord
}

// TranscriptMessageRecord is one customer/assistant message in a conversation transcript.
type TranscriptMessageRecord struct {
	ID        string
	Role      string // "customer" | "assistant"
	Content   string
	Feedback  string // "" | "up" | "down"
	CreatedAt time.Time
}

// GetShopConversationResult is returned by Service.GetAssistantConversation.
type GetShopConversationResult struct {
	Conversation ShopConversationSummaryRecord
	Messages     []TranscriptMessageRecord
}

// ListAssistantConversations lists non-preview conversations for the verified seller's shop,
// reconciles open handoff tickets on the current page against ChatService (L6), and returns
// window-wide statistics independent of the active filter.
func (s *Service) ListAssistantConversations(ctx context.Context, cc tools.CallContext, in ListShopConversationsInput) (*ListShopConversationsResult, error) {
	if err := requireVerifiedSeller(cc); err != nil {
		return nil, err
	}
	filter := strings.ToLower(strings.TrimSpace(in.Filter))
	switch filter {
	case "", "handed_off", "disliked", "blocked":
	default:
		return nil, newDomainErr(ErrInvalidArgument, "INVALID_ARGUMENT", "Bộ lọc hội thoại không hợp lệ.", 0)
	}

	days := int(in.Days)
	if days <= 0 {
		days = 30
	}
	if days > 90 {
		days = 90
	}
	page := int(in.Page)
	if page < 1 {
		page = 1
	}
	pageSize := int(in.PageSize)
	if pageSize <= 0 {
		pageSize = 20
	}
	if pageSize > 50 {
		pageSize = 50
	}

	if s.store == nil {
		return &ListShopConversationsResult{
			Items:    []ShopConversationSummaryRecord{},
			Total:    0,
			Page:     int32(page),
			PageSize: int32(pageSize),
		}, nil
	}

	since := s.now().UTC().Add(-time.Duration(days) * 24 * time.Hour)
	rows, total, stats, err := s.store.ListShopConversations(ctx, store.ListShopConversationsFilter{
		ShopID:   cc.SellerShopID,
		Filter:   filter,
		Since:    since,
		Page:     page,
		PageSize: pageSize,
	})
	if err != nil {
		return nil, fmt.Errorf("list shop assistant conversations: %w", err)
	}

	// Reconcile open handoff tickets on this page against real seller replies in chat (L6).
	s.reconcileOpenHandoffTickets(ctx, cc, rows)

	items := make([]ShopConversationSummaryRecord, 0, len(rows))
	for _, r := range rows {
		items = append(items, toShopConversationSummaryRecord(r))
	}

	return &ListShopConversationsResult{
		Items:    items,
		Total:    int32(total),
		Page:     int32(page),
		PageSize: int32(pageSize),
		Stats: ShopAssistantStatsRecord{
			Conversations:  stats.Conversations,
			HandedOff:      stats.HandedOff,
			HandoffRatePct: computePercent(stats.HandedOff, stats.Conversations),
			FeedbackTotal:  stats.FeedbackTotal,
			Helpful:        stats.Helpful,
			HelpfulRatePct: computePercent(stats.Helpful, stats.FeedbackTotal),
			Blocked:        stats.Blocked,
		},
	}, nil
}

// GetAssistantConversation returns the summary and PII-redacted customer/assistant transcript
// of a single conversation owned by the verified seller's shop. Cross-shop or preview
// conversations return ErrForbidden.
func (s *Service) GetAssistantConversation(ctx context.Context, cc tools.CallContext, conversationID string) (*GetShopConversationResult, error) {
	if err := requireVerifiedSeller(cc); err != nil {
		return nil, err
	}
	convID := strings.TrimSpace(conversationID)
	if convID == "" {
		return nil, newDomainErr(ErrInvalidArgument, "INVALID_ARGUMENT", "Mã hội thoại không hợp lệ.", 0)
	}
	if s.store == nil {
		return nil, newDomainErr(ErrNotFound, "NOT_FOUND", "Không tìm thấy hội thoại.", 0)
	}

	conv, summary, msgs, fbByMsg, err := s.store.GetShopConversationDetail(ctx, convID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return nil, newDomainErr(ErrNotFound, "NOT_FOUND", "Không tìm thấy hội thoại.", 0)
		}
		return nil, fmt.Errorf("get shop assistant conversation: %w", err)
	}
	if strings.TrimSpace(conv.ShopID) != strings.TrimSpace(cc.SellerShopID) || conv.IsPreview {
		return nil, newDomainErr(ErrForbidden, "FORBIDDEN", "Tài khoản này không có quyền xem hội thoại này.", 0)
	}

	var sumVal store.ShopConversationSummary
	if summary != nil {
		sumVal = *summary
	}
	// Reconcile open handoff ticket if present (L6).
	if sumVal.HandedOff && isReconcilableHandoffStatus(sumVal.TicketStatus) {
		slice := []store.ShopConversationSummary{sumVal}
		s.reconcileOpenHandoffTickets(ctx, cc, slice)
		sumVal = slice[0]
	}

	transcript := make([]TranscriptMessageRecord, 0, len(msgs))
	for _, m := range msgs {
		role := strings.ToLower(strings.TrimSpace(m.Role))
		switch role {
		case "user":
			role = "customer"
		case "assistant":
			role = "assistant"
		default:
			continue
		}
		transcript = append(transcript, TranscriptMessageRecord{
			ID:        m.ID,
			Role:      role,
			Content:   m.Content,
			Feedback:  fbByMsg[m.ID],
			CreatedAt: m.CreatedAt,
		})
	}

	return &GetShopConversationResult{
		Conversation: toShopConversationSummaryRecord(sumVal),
		Messages:     transcript,
	}, nil
}

func toShopConversationSummaryRecord(s store.ShopConversationSummary) ShopConversationSummaryRecord {
	ticketCode := ""
	if strings.TrimSpace(s.TicketID) != "" {
		ticketCode = FormatHandoffTicketCode(s.TicketID)
	}
	return ShopConversationSummaryRecord{
		ID:            s.ID,
		CustomerLabel: formatMaskedCustomerLabel(s.UserID),
		FirstQuestion: s.FirstQuestion,
		MessageCount:  s.MessageCount,
		HandedOff:     s.HandedOff,
		TicketID:      s.TicketID,
		TicketCode:    ticketCode,
		TicketStatus:  s.TicketStatus,
		Disliked:      s.Disliked,
		Blocked:       s.Blocked,
		StartedAt:     s.StartedAt,
		LastMessageAt: s.LastMessageAt,
	}
}

func formatMaskedCustomerLabel(userID string) string {
	uid := strings.TrimSpace(userID)
	if uid == "" {
		return "Khách hàng chưa đăng nhập"
	}
	runes := []rune(uid)
	if len(runes) > 6 {
		runes = runes[len(runes)-6:]
	}
	return "Khách #" + string(runes)
}
