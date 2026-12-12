package store

import (
	"context"
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
)

type memOutboxRow struct {
	ev        OutboxEvent
	published bool
}

// MemStore is a thread-safe in-memory implementation of Store intended for unit tests.
type MemStore struct {
	mu            sync.RWMutex
	convsByID     map[string]*Conversation
	convByPair    map[string]string
	messages      []Message
	msgByID       map[string]int64
	clientMsgIdx  map[string]int64
	autoReplies   map[string]AutoReplyConfig
	blockedBuyers map[string]BlockedBuyer
	nextSeq       int64
	outbox        []*memOutboxRow
	nextOutboxSeq int64
}

// NewMemStore creates an empty in-memory Store.
func NewMemStore() *MemStore {
	return &MemStore{
		convsByID:     make(map[string]*Conversation),
		convByPair:    make(map[string]string),
		msgByID:       make(map[string]int64),
		clientMsgIdx:  make(map[string]int64),
		autoReplies:   make(map[string]AutoReplyConfig),
		blockedBuyers: make(map[string]BlockedBuyer),
	}
}

func pairKey(buyerID, shopID string) string {
	return buyerID + "\x00" + shopID
}

func clientMsgKey(convID, senderID, clientMsgID string) string {
	return convID + "\x00" + senderID + "\x00" + clientMsgID
}

func copyConversation(c *Conversation) Conversation {
	out := *c
	if c.LastMessageAt != nil {
		t := *c.LastMessageAt
		out.LastMessageAt = &t
	}
	if c.BuyerLastReadAt != nil {
		t := *c.BuyerLastReadAt
		out.BuyerLastReadAt = &t
	}
	if c.SellerLastReadAt != nil {
		t := *c.SellerLastReadAt
		out.SellerLastReadAt = &t
	}
	if c.LastAutoReplyAt != nil {
		t := *c.LastAutoReplyAt
		out.LastAutoReplyAt = &t
	}
	if c.LastGreetingAt != nil {
		t := *c.LastGreetingAt
		out.LastGreetingAt = &t
	}
	return out
}

func copyMessage(m Message) Message {
	m.Metadata = cloneMetadata(m.Metadata)
	return m
}

func (m *MemStore) CreateOrGetConversation(_ context.Context, buyerID, shopID, siteHost string) (Conversation, bool, error) {
	buyerID = strings.TrimSpace(buyerID)
	shopID = strings.TrimSpace(shopID)
	siteHost = strings.TrimSpace(siteHost)
	if buyerID == "" || shopID == "" {
		return Conversation{}, false, fmt.Errorf("%w: buyer_id and shop_id are required", ErrInvalidArgument)
	}

	m.mu.Lock()
	defer m.mu.Unlock()

	pk := pairKey(buyerID, shopID)
	if existingID, ok := m.convByPair[pk]; ok {
		return copyConversation(m.convsByID[existingID]), false, nil
	}

	now := time.Now().UTC()
	conv := &Conversation{
		ID:        uuid.NewString(),
		BuyerID:   buyerID,
		ShopID:    shopID,
		SiteHost:  siteHost,
		CreatedAt: now,
		UpdatedAt: now,
	}
	m.convsByID[conv.ID] = conv
	m.convByPair[pk] = conv.ID
	return copyConversation(conv), true, nil
}

func (m *MemStore) GetConversation(_ context.Context, conversationID string) (Conversation, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()

	c, ok := m.convsByID[strings.TrimSpace(conversationID)]
	if !ok {
		return Conversation{}, ErrNotFound
	}
	return copyConversation(c), nil
}

func (m *MemStore) GetConversationByBuyerAndShop(_ context.Context, buyerID, shopID string) (Conversation, error) {
	buyerID = strings.TrimSpace(buyerID)
	shopID = strings.TrimSpace(shopID)
	if buyerID == "" || shopID == "" {
		return Conversation{}, ErrNotFound
	}
	m.mu.RLock()
	defer m.mu.RUnlock()

	convID, ok := m.convByPair[pairKey(buyerID, shopID)]
	if !ok {
		return Conversation{}, ErrNotFound
	}
	c, ok := m.convsByID[convID]
	if !ok {
		return Conversation{}, ErrNotFound
	}
	return copyConversation(c), nil
}

func (m *MemStore) CountUnread(_ context.Context, conversationID, viewerRole string) (int64, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()

	c, ok := m.convsByID[strings.TrimSpace(conversationID)]
	if !ok {
		return 0, ErrNotFound
	}
	return m.countUnreadLocked(c, viewerRole), nil
}

func (m *MemStore) countUnreadLocked(c *Conversation, viewerRole string) int64 {
	lastRead := c.BuyerLastReadSeq
	skipRole := RoleBuyer
	if viewerRole == RoleSeller {
		lastRead = c.SellerLastReadSeq
		skipRole = RoleSeller
	}
	var count int64
	for _, msg := range m.messages {
		if msg.ConversationID == c.ID && msg.Seq > lastRead && msg.SenderRole != skipRole {
			count++
		}
	}
	return count
}

func (m *MemStore) ListConversations(_ context.Context, filter ListConversationsFilter) (ListConversationsResult, error) {
	page, pageSize := normalizePagination(filter.Page, filter.PageSize)
	scope := strings.ToLower(strings.TrimSpace(filter.Scope))

	if scope == ScopeSeller && strings.TrimSpace(filter.CallerShopID) == "" {
		return ListConversationsResult{Conversations: []Conversation{}}, nil
	}

	m.mu.RLock()
	defer m.mu.RUnlock()

	matched := make([]Conversation, 0)
	var totalUnread int64
	var unreadConversations int64
	for _, c := range m.convsByID {
		var viewerRole string
		switch scope {
		case ScopeBuyer:
			if c.BuyerID != filter.UserID {
				continue
			}
			viewerRole = RoleBuyer
		case ScopeSeller:
			if c.ShopID != filter.CallerShopID {
				continue
			}
			viewerRole = RoleSeller
		default:
			if c.BuyerID == filter.UserID {
				viewerRole = RoleBuyer
			} else if filter.CallerShopID != "" && c.ShopID == filter.CallerShopID {
				viewerRole = RoleSeller
			} else {
				continue
			}
		}
		if filter.FilterShopID != "" && c.ShopID != filter.FilterShopID {
			continue
		}
		if filter.UnrepliedOnly && c.LastHumanSenderRole != RoleBuyer {
			continue
		}

		cp := copyConversation(c)
		cp.UnreadCount = m.countUnreadLocked(c, viewerRole)
		totalUnread += cp.UnreadCount
		if cp.UnreadCount > 0 {
			unreadConversations++
		}
		matched = append(matched, cp)
	}

	sort.Slice(matched, func(i, j int) bool {
		ti := matched[i].CreatedAt
		if matched[i].LastMessageAt != nil {
			ti = *matched[i].LastMessageAt
		}
		tj := matched[j].CreatedAt
		if matched[j].LastMessageAt != nil {
			tj = *matched[j].LastMessageAt
		}
		if !ti.Equal(tj) {
			return ti.After(tj)
		}
		return matched[i].CreatedAt.After(matched[j].CreatedAt)
	})

	total := int64(len(matched))
	start := int((page - 1) * pageSize)
	if start >= len(matched) {
		return ListConversationsResult{
			Conversations:       []Conversation{},
			Total:               total,
			TotalUnread:         totalUnread,
			UnreadConversations: unreadConversations,
		}, nil
	}
	end := start + int(pageSize)
	if end > len(matched) {
		end = len(matched)
	}
	return ListConversationsResult{
		Conversations:       matched[start:end],
		Total:               total,
		TotalUnread:         totalUnread,
		UnreadConversations: unreadConversations,
	}, nil
}

func (m *MemStore) CreateMessage(_ context.Context, in CreateMessageInput) (Message, bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	c, ok := m.convsByID[strings.TrimSpace(in.ConversationID)]
	if !ok {
		return Message{}, false, ErrNotFound
	}

	clientMsgID := strings.TrimSpace(in.ClientMsgID)
	if clientMsgID != "" {
		ck := clientMsgKey(c.ID, in.SenderID, clientMsgID)
		if seq, exists := m.clientMsgIdx[ck]; exists {
			for _, msg := range m.messages {
				if msg.Seq == seq {
					return copyMessage(msg), false, nil
				}
			}
		}
	}

	now := in.Now.UTC()
	if now.IsZero() {
		now = time.Now().UTC()
	}

	m.nextSeq++
	msg := Message{
		ID:             uuid.NewString(),
		Seq:            m.nextSeq,
		ConversationID: c.ID,
		SenderID:       in.SenderID,
		SenderRole:     in.SenderRole,
		Kind:           in.Kind,
		Body:           in.Body,
		RefID:          in.RefID,
		Metadata:       cloneMetadata(in.Metadata),
		IsAutoReply:    in.IsAutoReply,
		ClientMsgID:    clientMsgID,
		CreatedAt:      now,
	}
	m.messages = append(m.messages, msg)
	m.msgByID[msg.ID] = msg.Seq
	if clientMsgID != "" {
		m.clientMsgIdx[clientMsgKey(c.ID, in.SenderID, clientMsgID)] = msg.Seq
	}

	c.LastMessageID = msg.ID
	if msg.Seq > c.LastMessageSeq {
		c.LastMessageSeq = msg.Seq
	}
	c.LastMessagePreview = BuildMessagePreview(msg.Kind, msg.Body, msg.RefID)
	c.LastMessageSenderRole = msg.SenderRole
	if !msg.IsAutoReply {
		c.LastHumanSenderRole = msg.SenderRole
	}
	ts := msg.CreatedAt
	c.LastMessageAt = &ts
	if ts.After(c.UpdatedAt) {
		c.UpdatedAt = ts
	}

	if in.BuildOutboxFn != nil {
		if ob := in.BuildOutboxFn(copyMessage(msg)); ob != nil {
			m.nextOutboxSeq++
			payloadCopy := append([]byte(nil), ob.PayloadJSON...)
			if len(payloadCopy) == 0 {
				payloadCopy = []byte("{}")
			}
			m.outbox = append(m.outbox, &memOutboxRow{
				ev: OutboxEvent{
					ID:            uuid.NewString(),
					Seq:           m.nextOutboxSeq,
					AggregateType: ob.AggregateType,
					AggregateID:   ob.AggregateID,
					EventType:     ob.EventType,
					PayloadJSON:   payloadCopy,
					TraceID:       ob.TraceID,
					Traceparent:   ob.Traceparent,
					CreatedAt:     msg.CreatedAt,
				},
			})
		}
	}

	return copyMessage(msg), true, nil
}

func (m *MemStore) ListMessages(_ context.Context, in ListMessagesInput) (ListMessagesResult, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()

	c, ok := m.convsByID[strings.TrimSpace(in.ConversationID)]
	if !ok {
		return ListMessagesResult{}, ErrNotFound
	}

	before := strings.TrimSpace(in.Before)
	after := strings.TrimSpace(in.After)
	if before != "" && after != "" {
		return ListMessagesResult{}, fmt.Errorf("%w: before and after cursors are mutually exclusive", ErrInvalidArgument)
	}
	limit := int(normalizeMessageLimit(in.Limit))

	convMsgs := make([]Message, 0)
	for _, msg := range m.messages {
		if msg.ConversationID == c.ID {
			convMsgs = append(convMsgs, copyMessage(msg))
		}
	}

	var (
		filtered []Message
		hasMore  bool
		isAfter  bool
	)
	switch {
	case after != "":
		isAfter = true
		afterSeq, err := m.resolveCursorLocked(c.ID, after, true)
		if err != nil {
			return ListMessagesResult{}, err
		}
		for _, msg := range convMsgs {
			if msg.Seq > afterSeq {
				filtered = append(filtered, msg)
			}
		}
		if len(filtered) > limit {
			hasMore = true
			filtered = filtered[:limit]
		}
	case before != "":
		beforeSeq, err := m.resolveCursorLocked(c.ID, before, false)
		if err != nil {
			return ListMessagesResult{}, err
		}
		for _, msg := range convMsgs {
			if msg.Seq < beforeSeq {
				filtered = append(filtered, msg)
			}
		}
		if len(filtered) > limit {
			hasMore = true
			filtered = filtered[len(filtered)-limit:]
		}
	default:
		filtered = convMsgs
		if len(filtered) > limit {
			hasMore = true
			filtered = filtered[len(filtered)-limit:]
		}
	}

	res := ListMessagesResult{
		Messages: filtered,
		HasMore:  hasMore,
	}
	if len(filtered) > 0 {
		if (!isAfter && hasMore) || isAfter {
			res.NextBefore = strconv.FormatInt(filtered[0].Seq, 10)
		}
		res.LatestCursor = strconv.FormatInt(filtered[len(filtered)-1].Seq, 10)
	} else if after != "" {
		res.LatestCursor = after
	}
	return res, nil
}

func (m *MemStore) ListMissedMessages(_ context.Context, userID, shopID, afterCursor string, limit int32) (ListMissedResult, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()

	afterSeq, err := m.resolveGlobalCursorLocked(userID, shopID, afterCursor)
	if err != nil {
		return ListMissedResult{}, err
	}
	lim := int(normalizeMessageLimit(limit))

	var matched []Message
	for _, msg := range m.messages {
		if msg.Seq <= afterSeq {
			continue
		}
		c, ok := m.convsByID[msg.ConversationID]
		if !ok {
			continue
		}
		if c.BuyerID == userID || (shopID != "" && c.ShopID == shopID) {
			matched = append(matched, copyMessage(msg))
		}
	}

	hasMore := false
	if len(matched) > lim {
		hasMore = true
		matched = matched[:lim]
	}

	latest := ""
	if afterSeq > 0 {
		latest = strconv.FormatInt(afterSeq, 10)
	}
	if len(matched) > 0 {
		latest = strconv.FormatInt(matched[len(matched)-1].Seq, 10)
	}
	return ListMissedResult{
		Messages:     matched,
		LatestCursor: latest,
		HasMore:      hasMore,
	}, nil
}

func (m *MemStore) MarkRead(_ context.Context, conversationID, readerRole string, lastReadSeq int64, messageID string) (MarkReadResult, error) {
	if readerRole != RoleBuyer && readerRole != RoleSeller {
		return MarkReadResult{}, fmt.Errorf("%w: invalid reader role %q", ErrInvalidArgument, readerRole)
	}

	m.mu.Lock()
	defer m.mu.Unlock()

	c, ok := m.convsByID[strings.TrimSpace(conversationID)]
	if !ok {
		return MarkReadResult{}, ErrNotFound
	}

	targetSeq := c.LastMessageSeq
	if trimmedMsgID := strings.TrimSpace(messageID); trimmedMsgID != "" {
		found := false
		for _, msg := range m.messages {
			if msg.ID == trimmedMsgID && msg.ConversationID == c.ID {
				targetSeq = msg.Seq
				found = true
				break
			}
		}
		if !found {
			return MarkReadResult{}, ErrNotFound
		}
	} else if lastReadSeq > 0 {
		targetSeq = lastReadSeq
		if targetSeq > c.LastMessageSeq {
			targetSeq = c.LastMessageSeq
		}
	}

	now := time.Now().UTC()
	var updatedSeq int64
	if readerRole == RoleBuyer {
		if targetSeq > c.BuyerLastReadSeq {
			c.BuyerLastReadSeq = targetSeq
		}
		c.BuyerLastReadAt = &now
		updatedSeq = c.BuyerLastReadSeq
	} else {
		if targetSeq > c.SellerLastReadSeq {
			c.SellerLastReadSeq = targetSeq
		}
		c.SellerLastReadAt = &now
		updatedSeq = c.SellerLastReadSeq
	}
	if now.After(c.UpdatedAt) {
		c.UpdatedAt = now
	}

	return MarkReadResult{
		ConversationID: c.ID,
		LastReadSeq:    updatedSeq,
		UnreadCount:    m.countUnreadLocked(c, readerRole),
	}, nil
}

func (m *MemStore) ClaimAutoReplySlot(_ context.Context, conversationID string, now time.Time, cooldown time.Duration) (bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	c, ok := m.convsByID[strings.TrimSpace(conversationID)]
	if !ok {
		return false, ErrNotFound
	}
	if now.IsZero() {
		now = time.Now().UTC()
	}
	if cooldown < 0 {
		cooldown = 0
	}
	cutoff := now.Add(-cooldown)
	if c.LastAutoReplyAt != nil && c.LastAutoReplyAt.After(cutoff) {
		return false, nil
	}
	ts := now.UTC()
	c.LastAutoReplyAt = &ts
	if ts.After(c.UpdatedAt) {
		c.UpdatedAt = ts
	}
	return true, nil
}

func (m *MemStore) ClaimGreetingSlot(_ context.Context, conversationID string, now time.Time, window time.Duration) (bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	c, ok := m.convsByID[strings.TrimSpace(conversationID)]
	if !ok {
		return false, ErrNotFound
	}
	if now.IsZero() {
		now = time.Now().UTC()
	}
	if window < 0 {
		window = 0
	}
	cutoff := now.Add(-window)
	if (c.LastGreetingAt != nil && c.LastGreetingAt.After(cutoff)) ||
		(c.LastAutoReplyAt != nil && c.LastAutoReplyAt.After(cutoff)) {
		return false, nil
	}
	ts := now.UTC()
	c.LastGreetingAt = &ts
	if ts.After(c.UpdatedAt) {
		c.UpdatedAt = ts
	}
	return true, nil
}

func (m *MemStore) GetAutoReplyConfig(_ context.Context, shopID string) (AutoReplyConfig, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()

	cfg, ok := m.autoReplies[strings.TrimSpace(shopID)]
	if !ok {
		return AutoReplyConfig{}, ErrNotFound
	}
	return cloneAutoReplyConfig(cfg), nil
}

func (m *MemStore) UpsertAutoReplyConfig(_ context.Context, cfg AutoReplyConfig) (AutoReplyConfig, error) {
	cfg.ShopID = strings.TrimSpace(cfg.ShopID)
	if cfg.ShopID == "" {
		return AutoReplyConfig{}, fmt.Errorf("%w: shop_id is required", ErrInvalidArgument)
	}
	cfg.UpdatedAt = time.Now().UTC()
	if cfg.KeywordRules == nil {
		cfg.KeywordRules = []KeywordRule{}
	}
	if cfg.QuickReplies == nil {
		cfg.QuickReplies = []QuickReply{}
	}

	m.mu.Lock()
	defer m.mu.Unlock()
	m.autoReplies[cfg.ShopID] = cloneAutoReplyConfig(cfg)
	return cloneAutoReplyConfig(cfg), nil
}

func (m *MemStore) BlockBuyer(_ context.Context, in BlockBuyerInput) (BlockedBuyer, bool, error) {
	shopID := strings.TrimSpace(in.ShopID)
	buyerID := strings.TrimSpace(in.BuyerID)
	if shopID == "" || buyerID == "" {
		return BlockedBuyer{}, false, fmt.Errorf("%w: shop_id and buyer_id are required", ErrInvalidArgument)
	}
	now := in.Now.UTC()
	if now.IsZero() {
		now = time.Now().UTC()
	}

	m.mu.Lock()
	defer m.mu.Unlock()
	k := pairKey(buyerID, shopID)
	if existing, ok := m.blockedBuyers[k]; ok {
		return existing, true, nil
	}
	rec := BlockedBuyer{
		ShopID:    shopID,
		BuyerID:   buyerID,
		Reason:    strings.TrimSpace(in.Reason),
		BlockedBy: strings.TrimSpace(in.BlockedBy),
		CreatedAt: now,
	}
	m.blockedBuyers[k] = rec
	return rec, false, nil
}

func (m *MemStore) UnblockBuyer(_ context.Context, shopID, buyerID string) (bool, error) {
	shopID = strings.TrimSpace(shopID)
	buyerID = strings.TrimSpace(buyerID)
	if shopID == "" || buyerID == "" {
		return false, fmt.Errorf("%w: shop_id and buyer_id are required", ErrInvalidArgument)
	}

	m.mu.Lock()
	defer m.mu.Unlock()
	k := pairKey(buyerID, shopID)
	if _, ok := m.blockedBuyers[k]; !ok {
		return false, nil
	}
	delete(m.blockedBuyers, k)
	return true, nil
}

func (m *MemStore) ListBlockedBuyers(_ context.Context, shopID string, page, pageSize int32) (ListBlockedBuyersResult, error) {
	shopID = strings.TrimSpace(shopID)
	if shopID == "" {
		return ListBlockedBuyersResult{Items: []BlockedBuyer{}}, nil
	}
	page, pageSize = normalizePagination(page, pageSize)

	m.mu.RLock()
	defer m.mu.RUnlock()

	matched := make([]BlockedBuyer, 0)
	for _, rec := range m.blockedBuyers {
		if rec.ShopID == shopID {
			matched = append(matched, rec)
		}
	}
	sort.Slice(matched, func(i, j int) bool {
		if !matched[i].CreatedAt.Equal(matched[j].CreatedAt) {
			return matched[i].CreatedAt.After(matched[j].CreatedAt)
		}
		return matched[i].BuyerID < matched[j].BuyerID
	})

	total := int64(len(matched))
	start := int((page - 1) * pageSize)
	if start >= len(matched) {
		return ListBlockedBuyersResult{Items: []BlockedBuyer{}, Total: total}, nil
	}
	end := start + int(pageSize)
	if end > len(matched) {
		end = len(matched)
	}
	return ListBlockedBuyersResult{
		Items: matched[start:end],
		Total: total,
	}, nil
}

func (m *MemStore) IsBuyerBlocked(_ context.Context, shopID, buyerID string) (bool, error) {
	shopID = strings.TrimSpace(shopID)
	buyerID = strings.TrimSpace(buyerID)
	if shopID == "" || buyerID == "" {
		return false, nil
	}
	m.mu.RLock()
	defer m.mu.RUnlock()
	_, ok := m.blockedBuyers[pairKey(buyerID, shopID)]
	return ok, nil
}

func (m *MemStore) GetShopResponseStats(_ context.Context, shopID string, since time.Time, windowDays int32) (ShopResponseStats, error) {
	shopID = strings.TrimSpace(shopID)
	out := ShopResponseStats{
		ShopID:     shopID,
		WindowDays: windowDays,
	}
	if shopID == "" {
		return out, nil
	}
	since = since.UTC()

	m.mu.RLock()
	defer m.mu.RUnlock()

	shopConvs := make(map[string]struct{})
	for id, c := range m.convsByID {
		if c.ShopID == shopID {
			shopConvs[id] = struct{}{}
		}
	}
	if len(shopConvs) == 0 {
		return out, nil
	}

	type convAgg struct {
		firstBuyerSeq int64
		firstBuyerAt  time.Time
		hasBuyer      bool
		firstReplyAt  time.Time
		hasReply      bool
	}
	perConv := make(map[string]*convAgg, len(shopConvs))
	for _, msg := range m.messages {
		if _, ok := shopConvs[msg.ConversationID]; !ok || msg.IsAutoReply {
			continue
		}
		agg := perConv[msg.ConversationID]
		if msg.SenderRole == RoleBuyer && !msg.CreatedAt.UTC().Before(since) {
			if agg == nil {
				agg = &convAgg{
					firstBuyerSeq: msg.Seq,
					firstBuyerAt:  msg.CreatedAt.UTC(),
					hasBuyer:      true,
				}
				perConv[msg.ConversationID] = agg
			} else if !agg.hasBuyer || msg.Seq < agg.firstBuyerSeq {
				agg.firstBuyerSeq = msg.Seq
				agg.firstBuyerAt = msg.CreatedAt.UTC()
				agg.hasBuyer = true
			}
		}
	}

	for _, msg := range m.messages {
		if msg.IsAutoReply || (msg.SenderRole != RoleSeller && msg.SenderRole != RoleSupport) {
			continue
		}
		agg, ok := perConv[msg.ConversationID]
		if !ok || !agg.hasBuyer || msg.Seq <= agg.firstBuyerSeq {
			continue
		}
		if !agg.hasReply {
			agg.firstReplyAt = msg.CreatedAt.UTC()
			agg.hasReply = true
		}
	}

	var (
		considered       int32
		repliedWithin24h int32
		repliedCount     int64
		totalRespSec     float64
	)
	for _, agg := range perConv {
		if !agg.hasBuyer {
			continue
		}
		considered++
		if agg.hasReply {
			repliedCount++
			deltaSec := agg.firstReplyAt.Sub(agg.firstBuyerAt).Seconds()
			if deltaSec < 0 {
				deltaSec = 0
			}
			totalRespSec += deltaSec
			if !agg.firstReplyAt.After(agg.firstBuyerAt.Add(24 * time.Hour)) {
				repliedWithin24h++
			}
		}
	}

	out.ConversationsConsidered = considered
	out.ResponseRatePct = computeResponseRatePct(repliedWithin24h, considered)
	if repliedCount > 0 {
		out.AvgFirstResponseSeconds = int64(math.Round(totalRespSec / float64(repliedCount)))
	}
	return out, nil
}

func (m *MemStore) resolveCursorLocked(convID, raw string, allowZero bool) (int64, error) {
	if n, err := strconv.ParseInt(raw, 10, 64); err == nil {
		if n > 0 || (allowZero && n == 0) {
			return n, nil
		}
		return 0, fmt.Errorf("%w: non-positive cursor", ErrInvalidCursor)
	}
	if _, err := uuid.Parse(raw); err != nil {
		return 0, fmt.Errorf("%w: invalid cursor format", ErrInvalidCursor)
	}
	for _, msg := range m.messages {
		if msg.ID == raw && msg.ConversationID == convID {
			return msg.Seq, nil
		}
	}
	return 0, fmt.Errorf("%w: cursor message not found", ErrInvalidCursor)
}

func (m *MemStore) resolveGlobalCursorLocked(userID, shopID, raw string) (int64, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return 0, nil
	}
	if n, err := strconv.ParseInt(raw, 10, 64); err == nil {
		if n < 0 {
			return 0, fmt.Errorf("%w: negative cursor", ErrInvalidCursor)
		}
		return n, nil
	}
	if _, err := uuid.Parse(raw); err != nil {
		return 0, fmt.Errorf("%w: invalid cursor format", ErrInvalidCursor)
	}
	for _, msg := range m.messages {
		if msg.ID == raw {
			if c, ok := m.convsByID[msg.ConversationID]; ok && (c.BuyerID == userID || (shopID != "" && c.ShopID == shopID)) {
				return msg.Seq, nil
			}
			break
		}
	}
	return 0, fmt.Errorf("%w: cursor message not found", ErrInvalidCursor)
}

func cloneAutoReplyConfig(in AutoReplyConfig) AutoReplyConfig {
	out := in
	out.KeywordRules = make([]KeywordRule, len(in.KeywordRules))
	for i, r := range in.KeywordRules {
		kws := make([]string, len(r.Keywords))
		copy(kws, r.Keywords)
		out.KeywordRules[i] = KeywordRule{
			Keywords: kws,
			Reply:    r.Reply,
		}
	}
	out.QuickReplies = make([]QuickReply, len(in.QuickReplies))
	copy(out.QuickReplies, in.QuickReplies)
	return out
}

// PendingOutboxEvents returns a snapshot of unpublished outbox events for unit tests.
func (m *MemStore) PendingOutboxEvents() []OutboxEvent {
	m.mu.RLock()
	defer m.mu.RUnlock()
	var out []OutboxEvent
	for _, row := range m.outbox {
		if row.published {
			continue
		}
		cp := row.ev
		cp.PayloadJSON = append([]byte(nil), row.ev.PayloadJSON...)
		out = append(out, cp)
	}
	return out
}

// ProcessPendingOutbox publishes unpublished outbox rows in seq order outside the store lock.
func (m *MemStore) ProcessPendingOutbox(ctx context.Context, limit int32, publishFn func(ctx context.Context, ev OutboxEvent) error) (int, error) {
	if limit <= 0 {
		return 0, nil
	}
	m.mu.RLock()
	var batch []*memOutboxRow
	for _, row := range m.outbox {
		if row.published {
			continue
		}
		batch = append(batch, row)
		if int32(len(batch)) >= limit {
			break
		}
	}
	snapshots := make([]OutboxEvent, len(batch))
	for i, row := range batch {
		cp := row.ev
		cp.PayloadJSON = append([]byte(nil), row.ev.PayloadJSON...)
		snapshots[i] = cp
	}
	m.mu.RUnlock()

	published := 0
	for i, ev := range snapshots {
		if err := publishFn(ctx, ev); err != nil {
			m.mu.Lock()
			batch[i].ev.Attempts++
			batch[i].ev.LastError = err.Error()
			m.mu.Unlock()
			return published, err
		}
		m.mu.Lock()
		batch[i].published = true
		m.mu.Unlock()
		published++
	}
	return published, nil
}
