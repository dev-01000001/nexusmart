package store

import (
	"context"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
)

func defaultShopAssistantProfile(shopID string) ShopAssistantProfile {
	return ShopAssistantProfile{
		ShopID:              strings.TrimSpace(shopID),
		Enabled:             true,
		DisplayName:         "",
		Greeting:            "",
		Tone:                "formal",
		StarterPrompts:      []string{},
		HandoffPresetTopics: []string{},
		HandoffCustomTopics: []string{},
		DailyCostLimitVND:   0,
		KnowledgeDisabled:   false,
	}
}

func cloneShopProfile(p ShopAssistantProfile) ShopAssistantProfile {
	cp := p
	cp.StarterPrompts = append([]string{}, p.StarterPrompts...)
	cp.HandoffPresetTopics = append([]string{}, p.HandoffPresetTopics...)
	cp.HandoffCustomTopics = append([]string{}, p.HandoffCustomTopics...)
	return cp
}

func cloneShopKnowledge(items []ShopKnowledgeItem) []ShopKnowledgeItem {
	out := make([]ShopKnowledgeItem, len(items))
	copy(out, items)
	return out
}

func truncateSummaryRunes(s string, max int) string {
	s = strings.TrimSpace(s)
	if max <= 0 || utf8.RuneCountInString(s) <= max {
		return s
	}
	return string([]rune(s)[:max])
}

func (m *MemoryStore) CountConversationUserMessages(_ context.Context, conversationID string) (int, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()

	count := 0
	for _, msg := range m.messages[conversationID] {
		if strings.EqualFold(strings.TrimSpace(msg.Role), "user") {
			count++
		}
	}
	return count, nil
}

func (m *MemoryStore) GetShopAssistantProfile(_ context.Context, shopID string) (ShopAssistantProfile, []ShopKnowledgeItem, error) {
	shopID = strings.TrimSpace(shopID)
	m.mu.RLock()
	defer m.mu.RUnlock()

	profile, ok := m.shopProfiles[shopID]
	if !ok {
		profile = defaultShopAssistantProfile(shopID)
	} else {
		profile = cloneShopProfile(profile)
	}
	items := cloneShopKnowledge(m.shopKnowledge[shopID])
	sort.Slice(items, func(i, j int) bool {
		return items[i].Position < items[j].Position
	})
	return profile, items, nil
}

func (m *MemoryStore) ReplaceShopAssistantProfile(_ context.Context, profile ShopAssistantProfile, knowledge []ShopKnowledgeItem) (ShopAssistantProfile, []ShopKnowledgeItem, error) {
	shopID := strings.TrimSpace(profile.ShopID)
	now := profile.UpdatedAt.UTC()
	if now.IsZero() {
		now = time.Now().UTC()
	}

	m.mu.Lock()
	defer m.mu.Unlock()

	// Preserve admin-controlled fields on seller profile update.
	var (
		dailyLimit        int64
		knowledgeDisabled bool
	)
	if existing, ok := m.shopProfiles[shopID]; ok {
		dailyLimit = existing.DailyCostLimitVND
		knowledgeDisabled = existing.KnowledgeDisabled
	}

	existingByID := make(map[string]ShopKnowledgeItem, len(m.shopKnowledge[shopID]))
	for _, it := range m.shopKnowledge[shopID] {
		existingByID[it.ID] = it
	}

	tone := strings.TrimSpace(profile.Tone)
	if tone != "friendly" {
		tone = "formal"
	}
	savedProfile := ShopAssistantProfile{
		ShopID:              shopID,
		Enabled:             profile.Enabled,
		DisplayName:         strings.TrimSpace(profile.DisplayName),
		Greeting:            strings.TrimSpace(profile.Greeting),
		Tone:                tone,
		StarterPrompts:      append([]string{}, profile.StarterPrompts...),
		HandoffPresetTopics: append([]string{}, profile.HandoffPresetTopics...),
		HandoffCustomTopics: append([]string{}, profile.HandoffCustomTopics...),
		DailyCostLimitVND:   dailyLimit,
		KnowledgeDisabled:   knowledgeDisabled,
		UpdatedAt:           now,
	}
	m.shopProfiles[shopID] = savedProfile

	usedIDs := make(map[string]struct{}, len(knowledge))
	savedItems := make([]ShopKnowledgeItem, 0, len(knowledge))
	for i, it := range knowledge {
		id := strings.TrimSpace(it.ID)
		createdAt := now
		if prev, ok := existingByID[id]; ok {
			if _, dup := usedIDs[id]; !dup {
				createdAt = prev.CreatedAt
			} else {
				id = uuid.NewString()
			}
		} else {
			id = uuid.NewString()
		}
		usedIDs[id] = struct{}{}
		savedItems = append(savedItems, ShopKnowledgeItem{
			ID:        id,
			ShopID:    shopID,
			Category:  strings.TrimSpace(it.Category),
			Question:  strings.TrimSpace(it.Question),
			Answer:    strings.TrimSpace(it.Answer),
			Enabled:   it.Enabled,
			Position:  i,
			CreatedAt: createdAt,
			UpdatedAt: now,
		})
	}
	m.shopKnowledge[shopID] = savedItems

	return cloneShopProfile(savedProfile), cloneShopKnowledge(savedItems), nil
}

func (m *MemoryStore) ListShopKnowledge(_ context.Context, shopID string, enabledOnly bool) ([]ShopKnowledgeItem, error) {
	shopID = strings.TrimSpace(shopID)
	m.mu.RLock()
	defer m.mu.RUnlock()

	src := m.shopKnowledge[shopID]
	out := make([]ShopKnowledgeItem, 0, len(src))
	for _, it := range src {
		if enabledOnly && !it.Enabled {
			continue
		}
		out = append(out, it)
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].Position < out[j].Position
	})
	return out, nil
}

func (m *MemoryStore) UpdateShopAssistantControls(_ context.Context, shopID string, dailyCostLimitVND int64, knowledgeDisabled bool, updatedAt time.Time) (ShopAssistantProfile, error) {
	shopID = strings.TrimSpace(shopID)
	ts := updatedAt.UTC()
	if ts.IsZero() {
		ts = time.Now().UTC()
	}

	m.mu.Lock()
	defer m.mu.Unlock()

	profile, ok := m.shopProfiles[shopID]
	if !ok {
		profile = defaultShopAssistantProfile(shopID)
	}
	profile.DailyCostLimitVND = dailyCostLimitVND
	profile.KnowledgeDisabled = knowledgeDisabled
	profile.UpdatedAt = ts
	m.shopProfiles[shopID] = profile
	return cloneShopProfile(profile), nil
}

func (m *MemoryStore) buildConversationSummaryLocked(conv Conversation) ShopConversationSummary {
	msgs := m.messages[conv.ID]
	var (
		firstQuestion string
		msgCount      int32
		lastMsgAt     = conv.UpdatedAt
	)
	for _, msg := range msgs {
		role := strings.ToLower(strings.TrimSpace(msg.Role))
		if role != "user" && role != "assistant" {
			continue
		}
		msgCount++
		if role == "user" && firstQuestion == "" {
			firstQuestion = truncateSummaryRunes(msg.Content, 120)
		}
		if msg.CreatedAt.After(lastMsgAt) {
			lastMsgAt = msg.CreatedAt
		}
	}
	if lastMsgAt.IsZero() {
		lastMsgAt = conv.CreatedAt
	}

	var latestTicket *HandoffTicket
	for _, t := range m.handoffs {
		if t.ConversationID != conv.ID {
			continue
		}
		if latestTicket == nil || t.CreatedAt.After(latestTicket.CreatedAt) {
			cp := cloneHandoffTicket(t)
			latestTicket = &cp
		}
	}

	disliked := false
	for _, fb := range m.feedback {
		if fb.ConversationID == conv.ID && !fb.Helpful {
			disliked = true
			break
		}
	}

	blocked := false
	for _, ul := range m.usageLogs {
		if ul.ConversationID == conv.ID && isGuardrailBlockedReason(ul.BlockedReason) {
			blocked = true
			break
		}
	}

	sum := ShopConversationSummary{
		ID:            conv.ID,
		UserID:        conv.UserID,
		ShopID:        conv.ShopID,
		FirstQuestion: firstQuestion,
		MessageCount:  msgCount,
		Disliked:      disliked,
		Blocked:       blocked,
		StartedAt:     conv.CreatedAt,
		LastMessageAt: lastMsgAt,
	}
	if latestTicket != nil {
		sum.HandedOff = true
		sum.TicketID = latestTicket.ID
		sum.TicketStatus = latestTicket.Status
		sum.ChatConversationID = latestTicket.ChatConversationID
		sum.TicketCreatedAt = latestTicket.CreatedAt
	}
	return sum
}

func (m *MemoryStore) ListShopConversations(_ context.Context, filter ListShopConversationsFilter) ([]ShopConversationSummary, int, ShopConversationStats, error) {
	shopID := strings.TrimSpace(filter.ShopID)
	sinceUTC := filter.Since.UTC()
	page := filter.Page
	if page < 1 {
		page = 1
	}
	pageSize := filter.PageSize
	if pageSize <= 0 {
		pageSize = 20
	}
	if pageSize > 50 {
		pageSize = 50
	}
	filterKind := strings.ToLower(strings.TrimSpace(filter.Filter))

	m.mu.RLock()
	defer m.mu.RUnlock()

	var (
		stats   ShopConversationStats
		matched []ShopConversationSummary
		convSet = make(map[string]struct{})
	)
	for _, conv := range m.conversations {
		if conv.ShopID != shopID || conv.IsPreview {
			continue
		}
		if !sinceUTC.IsZero() && conv.CreatedAt.UTC().Before(sinceUTC) {
			continue
		}
		convSet[conv.ID] = struct{}{}
		sum := m.buildConversationSummaryLocked(conv)
		stats.Conversations++
		if sum.HandedOff {
			stats.HandedOff++
		}

		keep := true
		switch filterKind {
		case "handed_off":
			keep = sum.HandedOff
		case "disliked":
			keep = sum.Disliked
		case "blocked":
			keep = sum.Blocked
		}
		if keep {
			matched = append(matched, sum)
		}
	}

	for _, fb := range m.feedback {
		if _, ok := convSet[fb.ConversationID]; !ok {
			continue
		}
		stats.FeedbackTotal++
		if fb.Helpful {
			stats.Helpful++
		}
	}

	for _, ul := range m.usageLogs {
		if ul.ShopID != shopID || !isGuardrailBlockedReason(ul.BlockedReason) {
			continue
		}
		if !sinceUTC.IsZero() && ul.CreatedAt.UTC().Before(sinceUTC) {
			continue
		}
		if ul.ConversationID != "" {
			if c, ok := m.conversations[ul.ConversationID]; ok && c.IsPreview {
				continue
			}
		}
		stats.Blocked++
	}

	sort.Slice(matched, func(i, j int) bool {
		if !matched[i].LastMessageAt.Equal(matched[j].LastMessageAt) {
			return matched[i].LastMessageAt.After(matched[j].LastMessageAt)
		}
		if !matched[i].StartedAt.Equal(matched[j].StartedAt) {
			return matched[i].StartedAt.After(matched[j].StartedAt)
		}
		return matched[i].ID > matched[j].ID
	})

	total := len(matched)
	offset := (page - 1) * pageSize
	if offset >= total {
		return []ShopConversationSummary{}, total, stats, nil
	}
	end := offset + pageSize
	if end > total {
		end = total
	}
	return matched[offset:end], total, stats, nil
}

func (m *MemoryStore) GetShopConversationDetail(_ context.Context, conversationID string) (*Conversation, *ShopConversationSummary, []Message, map[string]string, error) {
	conversationID = strings.TrimSpace(conversationID)
	m.mu.RLock()
	defer m.mu.RUnlock()

	conv, ok := m.conversations[conversationID]
	if !ok {
		return nil, nil, nil, nil, ErrNotFound
	}
	convCopy := conv
	sum := m.buildConversationSummaryLocked(conv)

	rawMsgs := m.messages[conversationID]
	msgs := make([]Message, 0, len(rawMsgs))
	for _, msg := range rawMsgs {
		role := strings.ToLower(strings.TrimSpace(msg.Role))
		if role != "user" && role != "assistant" {
			continue
		}
		msgs = append(msgs, msg)
	}
	sort.SliceStable(msgs, func(i, j int) bool {
		if !msgs[i].CreatedAt.Equal(msgs[j].CreatedAt) {
			return msgs[i].CreatedAt.Before(msgs[j].CreatedAt)
		}
		return msgs[i].ID < msgs[j].ID
	})

	fbMap := make(map[string]string)
	for _, fb := range m.feedback {
		if fb.ConversationID != conversationID || strings.TrimSpace(fb.MessageID) == "" {
			continue
		}
		if fb.Helpful {
			fbMap[fb.MessageID] = "up"
		} else {
			fbMap[fb.MessageID] = "down"
		}
	}

	return &convCopy, &sum, msgs, fbMap, nil
}

func (m *MemoryStore) AdminListShopAssistantUsage(_ context.Context, filter AdminShopUsageFilter) ([]ShopAssistantUsageRow, int, error) {
	sinceUTC := filter.Since.UTC()
	todayStartUTC := filter.TodayStart.UTC()
	page := filter.Page
	if page < 1 {
		page = 1
	}
	pageSize := filter.PageSize
	if pageSize <= 0 {
		pageSize = 20
	}
	if pageSize > 100 {
		pageSize = 100
	}

	m.mu.RLock()
	defer m.mu.RUnlock()

	byShop := make(map[string]*ShopAssistantUsageRow)
	ensure := func(shopID string) *ShopAssistantUsageRow {
		shopID = strings.TrimSpace(shopID)
		if shopID == "" {
			return nil
		}
		row, ok := byShop[shopID]
		if !ok {
			row = &ShopAssistantUsageRow{ShopID: shopID}
			byShop[shopID] = row
		}
		return row
	}

	for shopID, prof := range m.shopProfiles {
		row := ensure(shopID)
		if row == nil {
			continue
		}
		row.DailyCostLimitVND = prof.DailyCostLimitVND
		row.KnowledgeDisabled = prof.KnowledgeDisabled
	}
	for shopID, items := range m.shopKnowledge {
		if len(items) == 0 {
			continue
		}
		if row := ensure(shopID); row != nil {
			row.KnowledgeItems = int32(len(items))
		}
	}

	for _, ul := range m.usageLogs {
		if strings.TrimSpace(ul.ShopID) == "" {
			continue
		}
		ts := ul.CreatedAt.UTC()
		inWindow := sinceUTC.IsZero() || !ts.Before(sinceUTC)
		inToday := !todayStartUTC.IsZero() && !ts.Before(todayStartUTC)
		if !inWindow && !inToday {
			continue
		}
		isPreview := false
		if ul.ConversationID != "" {
			if c, ok := m.conversations[ul.ConversationID]; ok && c.IsPreview {
				isPreview = true
			}
		}
		row := ensure(ul.ShopID)
		if inWindow {
			if !isPreview {
				row.Requests++
				if isGuardrailBlockedReason(ul.BlockedReason) {
					row.Blocked++
				}
			}
			row.CostVND += ul.CostVND
		}
		if inToday {
			row.TodayCostVND += ul.CostVND
		}
	}

	nonPreviewConvShop := make(map[string]string)
	for _, conv := range m.conversations {
		if strings.TrimSpace(conv.ShopID) == "" || conv.IsPreview {
			continue
		}
		nonPreviewConvShop[conv.ID] = conv.ShopID
		if !sinceUTC.IsZero() && conv.CreatedAt.UTC().Before(sinceUTC) {
			continue
		}
		if row := ensure(conv.ShopID); row != nil {
			row.Conversations++
		}
	}

	for _, fb := range m.feedback {
		shopID, ok := nonPreviewConvShop[fb.ConversationID]
		if !ok {
			continue
		}
		if !sinceUTC.IsZero() && fb.CreatedAt.UTC().Before(sinceUTC) {
			continue
		}
		if row := ensure(shopID); row != nil {
			row.FeedbackTotal++
			if !fb.Helpful {
				row.DislikedCount++
			}
		}
	}

	// Ensure profile controls & knowledge count are attached for shops that came only from logs/conversations.
	for shopID, row := range byShop {
		if prof, ok := m.shopProfiles[shopID]; ok {
			row.DailyCostLimitVND = prof.DailyCostLimitVND
			row.KnowledgeDisabled = prof.KnowledgeDisabled
		}
		row.KnowledgeItems = int32(len(m.shopKnowledge[shopID]))
	}

	rows := make([]ShopAssistantUsageRow, 0, len(byShop))
	for _, r := range byShop {
		rows = append(rows, *r)
	}
	sort.Slice(rows, func(i, j int) bool {
		if rows[i].CostVND != rows[j].CostVND {
			return rows[i].CostVND > rows[j].CostVND
		}
		if rows[i].Requests != rows[j].Requests {
			return rows[i].Requests > rows[j].Requests
		}
		return rows[i].ShopID < rows[j].ShopID
	})

	total := len(rows)
	offset := (page - 1) * pageSize
	if offset >= total {
		return []ShopAssistantUsageRow{}, total, nil
	}
	end := offset + pageSize
	if end > total {
		end = total
	}
	return rows[offset:end], total, nil
}
