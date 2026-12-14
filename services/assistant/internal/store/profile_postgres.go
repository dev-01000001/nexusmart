package store

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

func (s *PGStore) CountConversationUserMessages(ctx context.Context, conversationID string) (int, error) {
	var count int
	err := s.pool.QueryRow(ctx, `
		SELECT COUNT(*)::INT
		FROM assistant_messages
		WHERE conversation_id = $1 AND LOWER(role) = 'user'
	`, strings.TrimSpace(conversationID)).Scan(&count)
	if err != nil {
		return 0, fmt.Errorf("count conversation user messages: %w", err)
	}
	return count, nil
}

func (s *PGStore) GetShopAssistantProfile(ctx context.Context, shopID string) (ShopAssistantProfile, []ShopKnowledgeItem, error) {
	shopID = strings.TrimSpace(shopID)
	profile := defaultShopAssistantProfile(shopID)

	var startersRaw, presetRaw, customRaw []byte
	err := s.pool.QueryRow(ctx, `
		SELECT shop_id, enabled, display_name, greeting, tone,
		       starter_prompts, handoff_preset_topics, handoff_custom_topics,
		       daily_cost_limit_vnd, knowledge_disabled, updated_at
		FROM assistant_shop_profiles
		WHERE shop_id = $1
	`, shopID).Scan(
		&profile.ShopID, &profile.Enabled, &profile.DisplayName, &profile.Greeting, &profile.Tone,
		&startersRaw, &presetRaw, &customRaw,
		&profile.DailyCostLimitVND, &profile.KnowledgeDisabled, &profile.UpdatedAt,
	)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return ShopAssistantProfile{}, nil, fmt.Errorf("get shop assistant profile: %w", err)
	}
	if err == nil {
		_ = json.Unmarshal(startersRaw, &profile.StarterPrompts)
		_ = json.Unmarshal(presetRaw, &profile.HandoffPresetTopics)
		_ = json.Unmarshal(customRaw, &profile.HandoffCustomTopics)
		profile.StarterPrompts = nonNilSlice(profile.StarterPrompts)
		profile.HandoffPresetTopics = nonNilSlice(profile.HandoffPresetTopics)
		profile.HandoffCustomTopics = nonNilSlice(profile.HandoffCustomTopics)
	}

	items, err := s.ListShopKnowledge(ctx, shopID, false)
	if err != nil {
		return ShopAssistantProfile{}, nil, err
	}
	return profile, items, nil
}

func (s *PGStore) ReplaceShopAssistantProfile(ctx context.Context, profile ShopAssistantProfile, knowledge []ShopKnowledgeItem) (ShopAssistantProfile, []ShopKnowledgeItem, error) {
	shopID := strings.TrimSpace(profile.ShopID)
	now := profile.UpdatedAt.UTC()
	if now.IsZero() {
		now = time.Now().UTC()
	}
	tone := strings.TrimSpace(profile.Tone)
	if tone != "friendly" {
		tone = "formal"
	}

	startersBytes, err := json.Marshal(nonNilSlice(profile.StarterPrompts))
	if err != nil {
		return ShopAssistantProfile{}, nil, fmt.Errorf("marshal starter_prompts: %w", err)
	}
	presetBytes, err := json.Marshal(nonNilSlice(profile.HandoffPresetTopics))
	if err != nil {
		return ShopAssistantProfile{}, nil, fmt.Errorf("marshal handoff_preset_topics: %w", err)
	}
	customBytes, err := json.Marshal(nonNilSlice(profile.HandoffCustomTopics))
	if err != nil {
		return ShopAssistantProfile{}, nil, fmt.Errorf("marshal handoff_custom_topics: %w", err)
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return ShopAssistantProfile{}, nil, fmt.Errorf("begin replace shop assistant profile tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var (
		savedProfile                      ShopAssistantProfile
		outStarters, outPreset, outCustom []byte
	)
	err = tx.QueryRow(ctx, `
		INSERT INTO assistant_shop_profiles (
			shop_id, enabled, display_name, greeting, tone,
			starter_prompts, handoff_preset_topics, handoff_custom_topics,
			updated_at
		)
		VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8::jsonb, $9)
		ON CONFLICT (shop_id) DO UPDATE SET
			enabled = EXCLUDED.enabled,
			display_name = EXCLUDED.display_name,
			greeting = EXCLUDED.greeting,
			tone = EXCLUDED.tone,
			starter_prompts = EXCLUDED.starter_prompts,
			handoff_preset_topics = EXCLUDED.handoff_preset_topics,
			handoff_custom_topics = EXCLUDED.handoff_custom_topics,
			updated_at = EXCLUDED.updated_at
		RETURNING shop_id, enabled, display_name, greeting, tone,
		          starter_prompts, handoff_preset_topics, handoff_custom_topics,
		          daily_cost_limit_vnd, knowledge_disabled, updated_at
	`, shopID, profile.Enabled, strings.TrimSpace(profile.DisplayName), strings.TrimSpace(profile.Greeting), tone,
		string(startersBytes), string(presetBytes), string(customBytes), now,
	).Scan(
		&savedProfile.ShopID, &savedProfile.Enabled, &savedProfile.DisplayName, &savedProfile.Greeting, &savedProfile.Tone,
		&outStarters, &outPreset, &outCustom,
		&savedProfile.DailyCostLimitVND, &savedProfile.KnowledgeDisabled, &savedProfile.UpdatedAt,
	)
	if err != nil {
		return ShopAssistantProfile{}, nil, fmt.Errorf("upsert shop assistant profile: %w", err)
	}
	_ = json.Unmarshal(outStarters, &savedProfile.StarterPrompts)
	_ = json.Unmarshal(outPreset, &savedProfile.HandoffPresetTopics)
	_ = json.Unmarshal(outCustom, &savedProfile.HandoffCustomTopics)
	savedProfile.StarterPrompts = nonNilSlice(savedProfile.StarterPrompts)
	savedProfile.HandoffPresetTopics = nonNilSlice(savedProfile.HandoffPresetTopics)
	savedProfile.HandoffCustomTopics = nonNilSlice(savedProfile.HandoffCustomTopics)

	// Load existing IDs owned by this shop so client-supplied IDs are only preserved if owned by this shop.
	existingCreated := make(map[string]time.Time)
	existingRows, err := tx.Query(ctx, `SELECT id, created_at FROM assistant_shop_knowledge WHERE shop_id = $1 FOR UPDATE`, shopID)
	if err != nil {
		return ShopAssistantProfile{}, nil, fmt.Errorf("lock existing shop knowledge: %w", err)
	}
	for existingRows.Next() {
		var id string
		var createdAt time.Time
		if scanErr := existingRows.Scan(&id, &createdAt); scanErr != nil {
			existingRows.Close()
			return ShopAssistantProfile{}, nil, fmt.Errorf("scan existing shop knowledge: %w", scanErr)
		}
		existingCreated[id] = createdAt
	}
	existingRows.Close()
	if err := existingRows.Err(); err != nil {
		return ShopAssistantProfile{}, nil, fmt.Errorf("iterate existing shop knowledge: %w", err)
	}

	if _, err := tx.Exec(ctx, `DELETE FROM assistant_shop_knowledge WHERE shop_id = $1`, shopID); err != nil {
		return ShopAssistantProfile{}, nil, fmt.Errorf("delete old shop knowledge: %w", err)
	}

	usedIDs := make(map[string]struct{}, len(knowledge))
	savedItems := make([]ShopKnowledgeItem, 0, len(knowledge))
	for i, it := range knowledge {
		id := strings.TrimSpace(it.ID)
		createdAt := now
		if prevCreated, ok := existingCreated[id]; ok {
			if _, dup := usedIDs[id]; !dup {
				createdAt = prevCreated
			} else {
				id = uuid.NewString()
			}
		} else {
			id = uuid.NewString()
		}
		usedIDs[id] = struct{}{}
		item := ShopKnowledgeItem{
			ID:        id,
			ShopID:    shopID,
			Category:  strings.TrimSpace(it.Category),
			Question:  strings.TrimSpace(it.Question),
			Answer:    strings.TrimSpace(it.Answer),
			Enabled:   it.Enabled,
			Position:  i,
			CreatedAt: createdAt,
			UpdatedAt: now,
		}
		if _, err := tx.Exec(ctx, `
			INSERT INTO assistant_shop_knowledge (
				id, shop_id, category, question, answer, enabled, position, created_at, updated_at
			)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
		`, item.ID, item.ShopID, item.Category, item.Question, item.Answer, item.Enabled, item.Position, item.CreatedAt, item.UpdatedAt); err != nil {
			return ShopAssistantProfile{}, nil, fmt.Errorf("insert shop knowledge item %d: %w", i, err)
		}
		savedItems = append(savedItems, item)
	}

	if err := tx.Commit(ctx); err != nil {
		return ShopAssistantProfile{}, nil, fmt.Errorf("commit replace shop assistant profile tx: %w", err)
	}
	return savedProfile, savedItems, nil
}

func (s *PGStore) ListShopKnowledge(ctx context.Context, shopID string, enabledOnly bool) ([]ShopKnowledgeItem, error) {
	shopID = strings.TrimSpace(shopID)
	query := `
		SELECT id, shop_id, category, question, answer, enabled, position, created_at, updated_at
		FROM assistant_shop_knowledge
		WHERE shop_id = $1
	`
	if enabledOnly {
		query += ` AND enabled = TRUE`
	}
	query += ` ORDER BY position ASC, created_at ASC`

	rows, err := s.pool.Query(ctx, query, shopID)
	if err != nil {
		return nil, fmt.Errorf("list shop knowledge: %w", err)
	}
	defer rows.Close()

	out := make([]ShopKnowledgeItem, 0)
	for rows.Next() {
		var it ShopKnowledgeItem
		if scanErr := rows.Scan(
			&it.ID, &it.ShopID, &it.Category, &it.Question, &it.Answer,
			&it.Enabled, &it.Position, &it.CreatedAt, &it.UpdatedAt,
		); scanErr != nil {
			return nil, fmt.Errorf("scan shop knowledge: %w", scanErr)
		}
		out = append(out, it)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate shop knowledge: %w", err)
	}
	return out, nil
}

func (s *PGStore) UpdateShopAssistantControls(ctx context.Context, shopID string, dailyCostLimitVND int64, knowledgeDisabled bool, updatedAt time.Time) (ShopAssistantProfile, error) {
	shopID = strings.TrimSpace(shopID)
	ts := updatedAt.UTC()
	if ts.IsZero() {
		ts = time.Now().UTC()
	}

	var (
		out                               ShopAssistantProfile
		outStarters, outPreset, outCustom []byte
	)
	err := s.pool.QueryRow(ctx, `
		INSERT INTO assistant_shop_profiles (
			shop_id, daily_cost_limit_vnd, knowledge_disabled, updated_at
		)
		VALUES ($1, $2, $3, $4)
		ON CONFLICT (shop_id) DO UPDATE SET
			daily_cost_limit_vnd = EXCLUDED.daily_cost_limit_vnd,
			knowledge_disabled = EXCLUDED.knowledge_disabled,
			updated_at = EXCLUDED.updated_at
		RETURNING shop_id, enabled, display_name, greeting, tone,
		          starter_prompts, handoff_preset_topics, handoff_custom_topics,
		          daily_cost_limit_vnd, knowledge_disabled, updated_at
	`, shopID, dailyCostLimitVND, knowledgeDisabled, ts).Scan(
		&out.ShopID, &out.Enabled, &out.DisplayName, &out.Greeting, &out.Tone,
		&outStarters, &outPreset, &outCustom,
		&out.DailyCostLimitVND, &out.KnowledgeDisabled, &out.UpdatedAt,
	)
	if err != nil {
		return ShopAssistantProfile{}, fmt.Errorf("update shop assistant controls: %w", err)
	}
	_ = json.Unmarshal(outStarters, &out.StarterPrompts)
	_ = json.Unmarshal(outPreset, &out.HandoffPresetTopics)
	_ = json.Unmarshal(outCustom, &out.HandoffCustomTopics)
	out.StarterPrompts = nonNilSlice(out.StarterPrompts)
	out.HandoffPresetTopics = nonNilSlice(out.HandoffPresetTopics)
	out.HandoffCustomTopics = nonNilSlice(out.HandoffCustomTopics)
	return out, nil
}

func (s *PGStore) ListShopConversations(ctx context.Context, filter ListShopConversationsFilter) ([]ShopConversationSummary, int, ShopConversationStats, error) {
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

	// 1. Compute stats over all non-preview conversations in the `since` window (ignoring filterKind).
	var stats ShopConversationStats
	if err := s.pool.QueryRow(ctx, `
		WITH scoped AS (
			SELECT id
			FROM assistant_conversations
			WHERE shop_id = $1 AND is_preview = FALSE AND created_at >= $2
		)
		SELECT
			(SELECT COUNT(*)::BIGINT FROM scoped),
			(SELECT COUNT(DISTINCT s.id)::BIGINT
			 FROM scoped s
			 JOIN assistant_handoff_tickets t ON t.conversation_id = s.id),
			(SELECT COUNT(*)::BIGINT
			 FROM assistant_feedback f
			 JOIN scoped s ON s.id = f.conversation_id),
			(SELECT COUNT(*) FILTER (WHERE f.helpful = TRUE)::BIGINT
			 FROM assistant_feedback f
			 JOIN scoped s ON s.id = f.conversation_id),
			(SELECT COUNT(*)::BIGINT
			 FROM assistant_usage_logs u
			 LEFT JOIN assistant_conversations c ON c.id = u.conversation_id AND u.conversation_id <> ''
			 WHERE u.shop_id = $1
			   AND u.blocked_reason <> ''
			   AND LOWER(TRIM(u.blocked_reason)) NOT IN ('llm_error', 'llm_error_keyword_fallback', 'invalid_response')
			   AND u.created_at >= $2
			   AND COALESCE(c.is_preview, FALSE) = FALSE)
	`, shopID, sinceUTC).Scan(
		&stats.Conversations, &stats.HandedOff, &stats.FeedbackTotal, &stats.Helpful, &stats.Blocked,
	); err != nil {
		return nil, 0, ShopConversationStats{}, fmt.Errorf("get shop conversation stats: %w", err)
	}

	// 2. Build filtered conversation query.
	extraWhere := ""
	switch filterKind {
	case "handed_off":
		extraWhere = " AND t.id IS NOT NULL"
	case "disliked":
		extraWhere = " AND COALESCE(fb.disliked, FALSE) = TRUE"
	case "blocked":
		extraWhere = " AND COALESCE(bl.blocked, FALSE) = TRUE"
	}

	baseCTE := `
		WITH base AS (
			SELECT
				c.id,
				c.user_id,
				c.shop_id,
				c.created_at AS started_at,
				COALESCE(ms.last_message_at, c.updated_at, c.created_at) AS last_message_at,
				COALESCE(ms.message_count, 0)::INT AS message_count,
				COALESCE(fq.content, '') AS first_question,
				(t.id IS NOT NULL) AS handed_off,
				COALESCE(t.id, '') AS ticket_id,
				COALESCE(t.status, '') AS ticket_status,
				COALESCE(t.chat_conversation_id, '') AS chat_conversation_id,
				COALESCE(t.created_at, TIMESTAMP WITH TIME ZONE 'epoch') AS ticket_created_at,
				COALESCE(fb.disliked, FALSE) AS disliked,
				COALESCE(bl.blocked, FALSE) AS blocked
			FROM assistant_conversations c
			LEFT JOIN LATERAL (
				SELECT COUNT(*)::INT AS message_count, MAX(created_at) AS last_message_at
				FROM assistant_messages m
				WHERE m.conversation_id = c.id AND LOWER(m.role) IN ('user', 'assistant')
			) ms ON TRUE
			LEFT JOIN LATERAL (
				SELECT m.content
				FROM assistant_messages m
				WHERE m.conversation_id = c.id AND LOWER(m.role) = 'user'
				ORDER BY m.created_at ASC, m.id ASC
				LIMIT 1
			) fq ON TRUE
			LEFT JOIN LATERAL (
				SELECT h.id, h.status, h.chat_conversation_id, h.created_at
				FROM assistant_handoff_tickets h
				WHERE h.conversation_id = c.id
				ORDER BY h.created_at DESC, h.id DESC
				LIMIT 1
			) t ON TRUE
			LEFT JOIN LATERAL (
				SELECT EXISTS(
					SELECT 1 FROM assistant_feedback f
					WHERE f.conversation_id = c.id AND f.helpful = FALSE
				) AS disliked
			) fb ON TRUE
			LEFT JOIN LATERAL (
				SELECT EXISTS(
					SELECT 1 FROM assistant_usage_logs u
					WHERE u.conversation_id = c.id
					  AND u.blocked_reason <> ''
					  AND LOWER(TRIM(u.blocked_reason)) NOT IN ('llm_error', 'llm_error_keyword_fallback', 'invalid_response')
				) AS blocked
			) bl ON TRUE
			WHERE c.shop_id = $1
			  AND c.is_preview = FALSE
			  AND c.created_at >= $2` + extraWhere + `
		)
	`

	var total int
	if err := s.pool.QueryRow(ctx, baseCTE+`SELECT COUNT(*)::INT FROM base`, shopID, sinceUTC).Scan(&total); err != nil {
		return nil, 0, ShopConversationStats{}, fmt.Errorf("count shop conversations: %w", err)
	}

	offset := (page - 1) * pageSize
	rows, err := s.pool.Query(ctx, baseCTE+`
		SELECT id, user_id, shop_id, first_question, message_count,
		       handed_off, ticket_id, ticket_status, chat_conversation_id, ticket_created_at,
		       disliked, blocked, started_at, last_message_at
		FROM base
		ORDER BY last_message_at DESC, started_at DESC, id DESC
		LIMIT $3 OFFSET $4
	`, shopID, sinceUTC, pageSize, offset)
	if err != nil {
		return nil, 0, ShopConversationStats{}, fmt.Errorf("list shop conversations: %w", err)
	}
	defer rows.Close()

	items := make([]ShopConversationSummary, 0, pageSize)
	for rows.Next() {
		var sum ShopConversationSummary
		if scanErr := rows.Scan(
			&sum.ID, &sum.UserID, &sum.ShopID, &sum.FirstQuestion, &sum.MessageCount,
			&sum.HandedOff, &sum.TicketID, &sum.TicketStatus, &sum.ChatConversationID, &sum.TicketCreatedAt,
			&sum.Disliked, &sum.Blocked, &sum.StartedAt, &sum.LastMessageAt,
		); scanErr != nil {
			return nil, 0, ShopConversationStats{}, fmt.Errorf("scan shop conversation: %w", scanErr)
		}
		sum.FirstQuestion = truncateSummaryRunes(sum.FirstQuestion, 120)
		if !sum.HandedOff {
			sum.TicketCreatedAt = time.Time{}
		}
		items = append(items, sum)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, ShopConversationStats{}, fmt.Errorf("iterate shop conversations: %w", err)
	}
	return items, total, stats, nil
}

func (s *PGStore) GetShopConversationDetail(ctx context.Context, conversationID string) (*Conversation, *ShopConversationSummary, []Message, map[string]string, error) {
	conversationID = strings.TrimSpace(conversationID)
	conv, err := s.GetConversation(ctx, conversationID)
	if err != nil {
		return nil, nil, nil, nil, err
	}

	// Load all user/assistant messages in chronological order.
	msgRows, err := s.pool.Query(ctx, `
		SELECT id, conversation_id, role, content, tool_calls_json, retrieved_ids_json, created_at
		FROM assistant_messages
		WHERE conversation_id = $1 AND LOWER(role) IN ('user', 'assistant')
		ORDER BY created_at ASC, id ASC
	`, conversationID)
	if err != nil {
		return nil, nil, nil, nil, fmt.Errorf("list conversation transcript messages: %w", err)
	}
	defer msgRows.Close()

	var (
		msgs          []Message
		firstQuestion string
		lastMsgAt     = conv.UpdatedAt
	)
	for msgRows.Next() {
		var m Message
		var tcRaw, retRaw []byte
		if scanErr := msgRows.Scan(&m.ID, &m.ConversationID, &m.Role, &m.Content, &tcRaw, &retRaw, &m.CreatedAt); scanErr != nil {
			return nil, nil, nil, nil, fmt.Errorf("scan transcript message: %w", scanErr)
		}
		m.ToolCallsJSON = json.RawMessage(tcRaw)
		m.RetrievedIDsJSON = json.RawMessage(retRaw)
		if strings.EqualFold(m.Role, "user") && firstQuestion == "" {
			firstQuestion = truncateSummaryRunes(m.Content, 120)
		}
		if m.CreatedAt.After(lastMsgAt) {
			lastMsgAt = m.CreatedAt
		}
		msgs = append(msgs, m)
	}
	if err := msgRows.Err(); err != nil {
		return nil, nil, nil, nil, fmt.Errorf("iterate transcript messages: %w", err)
	}
	if lastMsgAt.IsZero() {
		lastMsgAt = conv.CreatedAt
	}

	// Load feedback per message_id.
	fbMap := make(map[string]string)
	disliked := false
	fbRows, err := s.pool.Query(ctx, `
		SELECT message_id, helpful
		FROM assistant_feedback
		WHERE conversation_id = $1
		ORDER BY created_at ASC, id ASC
	`, conversationID)
	if err != nil {
		return nil, nil, nil, nil, fmt.Errorf("list conversation feedback: %w", err)
	}
	defer fbRows.Close()
	for fbRows.Next() {
		var msgID string
		var helpful bool
		if scanErr := fbRows.Scan(&msgID, &helpful); scanErr != nil {
			return nil, nil, nil, nil, fmt.Errorf("scan conversation feedback: %w", scanErr)
		}
		if !helpful {
			disliked = true
		}
		if strings.TrimSpace(msgID) != "" {
			if helpful {
				fbMap[msgID] = "up"
			} else {
				fbMap[msgID] = "down"
			}
		}
	}
	if err := fbRows.Err(); err != nil {
		return nil, nil, nil, nil, fmt.Errorf("iterate conversation feedback: %w", err)
	}

	// Latest handoff ticket for this conversation.
	var (
		handedOff    bool
		ticketID     string
		ticketStatus string
		chatConvID   string
		ticketTime   time.Time
	)
	err = s.pool.QueryRow(ctx, `
		SELECT id, status, chat_conversation_id, created_at
		FROM assistant_handoff_tickets
		WHERE conversation_id = $1
		ORDER BY created_at DESC, id DESC
		LIMIT 1
	`, conversationID).Scan(&ticketID, &ticketStatus, &chatConvID, &ticketTime)
	if err == nil {
		handedOff = true
	} else if !errors.Is(err, pgx.ErrNoRows) {
		return nil, nil, nil, nil, fmt.Errorf("lookup conversation ticket: %w", err)
	}

	var blocked bool
	if err := s.pool.QueryRow(ctx, `
		SELECT EXISTS(
			SELECT 1 FROM assistant_usage_logs
			WHERE conversation_id = $1
			  AND blocked_reason <> ''
			  AND LOWER(TRIM(blocked_reason)) NOT IN ('llm_error', 'llm_error_keyword_fallback', 'invalid_response')
		)
	`, conversationID).Scan(&blocked); err != nil {
		return nil, nil, nil, nil, fmt.Errorf("check conversation blocked: %w", err)
	}

	sum := &ShopConversationSummary{
		ID:                 conv.ID,
		UserID:             conv.UserID,
		ShopID:             conv.ShopID,
		FirstQuestion:      firstQuestion,
		MessageCount:       int32(len(msgs)),
		HandedOff:          handedOff,
		TicketID:           ticketID,
		TicketStatus:       ticketStatus,
		ChatConversationID: chatConvID,
		TicketCreatedAt:    ticketTime,
		Disliked:           disliked,
		Blocked:            blocked,
		StartedAt:          conv.CreatedAt,
		LastMessageAt:      lastMsgAt,
	}
	return conv, sum, msgs, fbMap, nil
}

func (s *PGStore) AdminListShopAssistantUsage(ctx context.Context, filter AdminShopUsageFilter) ([]ShopAssistantUsageRow, int, error) {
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

	baseCTE := `
		WITH shops AS (
			SELECT DISTINCT shop_id FROM assistant_usage_logs WHERE shop_id <> '' AND (created_at >= $1 OR created_at >= $2)
			UNION
			SELECT DISTINCT shop_id FROM assistant_conversations WHERE shop_id <> '' AND is_preview = FALSE AND created_at >= $1
			UNION
			SELECT DISTINCT shop_id FROM assistant_shop_profiles WHERE shop_id <> ''
		),
		usage_agg AS (
			SELECT
				u.shop_id,
				COUNT(*) FILTER (WHERE u.created_at >= $1 AND COALESCE(c.is_preview, FALSE) = FALSE)::BIGINT AS requests,
				COALESCE(SUM(u.cost_vnd) FILTER (WHERE u.created_at >= $1), 0)::BIGINT AS cost_vnd,
				COALESCE(SUM(u.cost_vnd) FILTER (WHERE u.created_at >= $2), 0)::BIGINT AS today_cost_vnd,
				COUNT(*) FILTER (
					WHERE u.created_at >= $1
					  AND COALESCE(c.is_preview, FALSE) = FALSE
					  AND u.blocked_reason <> ''
					  AND LOWER(TRIM(u.blocked_reason)) NOT IN ('llm_error', 'llm_error_keyword_fallback', 'invalid_response')
				)::BIGINT AS blocked
			FROM assistant_usage_logs u
			LEFT JOIN assistant_conversations c ON c.id = u.conversation_id AND u.conversation_id <> ''
			WHERE u.shop_id <> '' AND (u.created_at >= $1 OR u.created_at >= $2)
			GROUP BY u.shop_id
		),
		conv_agg AS (
			SELECT shop_id, COUNT(*)::BIGINT AS conversations
			FROM assistant_conversations
			WHERE shop_id <> '' AND is_preview = FALSE AND created_at >= $1
			GROUP BY shop_id
		),
		fb_agg AS (
			SELECT
				c.shop_id,
				COUNT(*)::BIGINT AS feedback_total,
				COUNT(*) FILTER (WHERE f.helpful = FALSE)::BIGINT AS disliked_count
			FROM assistant_feedback f
			JOIN assistant_conversations c ON c.id = f.conversation_id
			WHERE c.shop_id <> '' AND c.is_preview = FALSE AND f.created_at >= $1
			GROUP BY c.shop_id
		),
		know_agg AS (
			SELECT shop_id, COUNT(*)::INT AS knowledge_items
			FROM assistant_shop_knowledge
			GROUP BY shop_id
		),
		combined AS (
			SELECT
				sh.shop_id,
				COALESCE(ca.conversations, 0)::BIGINT AS conversations,
				COALESCE(ua.requests, 0)::BIGINT AS requests,
				COALESCE(ua.cost_vnd, 0)::BIGINT AS cost_vnd,
				COALESCE(ua.today_cost_vnd, 0)::BIGINT AS today_cost_vnd,
				COALESCE(p.daily_cost_limit_vnd, 0)::BIGINT AS daily_cost_limit_vnd,
				COALESCE(fa.feedback_total, 0)::BIGINT AS feedback_total,
				COALESCE(fa.disliked_count, 0)::BIGINT AS disliked_count,
				COALESCE(ua.blocked, 0)::BIGINT AS blocked,
				COALESCE(ka.knowledge_items, 0)::INT AS knowledge_items,
				COALESCE(p.knowledge_disabled, FALSE) AS knowledge_disabled
			FROM shops sh
			LEFT JOIN usage_agg ua ON ua.shop_id = sh.shop_id
			LEFT JOIN conv_agg ca ON ca.shop_id = sh.shop_id
			LEFT JOIN fb_agg fa ON fa.shop_id = sh.shop_id
			LEFT JOIN know_agg ka ON ka.shop_id = sh.shop_id
			LEFT JOIN assistant_shop_profiles p ON p.shop_id = sh.shop_id
		)
	`

	var total int
	if err := s.pool.QueryRow(ctx, baseCTE+`SELECT COUNT(*)::INT FROM combined`, sinceUTC, todayStartUTC).Scan(&total); err != nil {
		return nil, 0, fmt.Errorf("count admin shop usage: %w", err)
	}

	offset := (page - 1) * pageSize
	rows, err := s.pool.Query(ctx, baseCTE+`
		SELECT shop_id, conversations, requests, cost_vnd, today_cost_vnd,
		       daily_cost_limit_vnd, feedback_total, disliked_count, blocked,
		       knowledge_items, knowledge_disabled
		FROM combined
		ORDER BY cost_vnd DESC, requests DESC, shop_id ASC
		LIMIT $3 OFFSET $4
	`, sinceUTC, todayStartUTC, pageSize, offset)
	if err != nil {
		return nil, 0, fmt.Errorf("list admin shop usage: %w", err)
	}
	defer rows.Close()

	out := make([]ShopAssistantUsageRow, 0, pageSize)
	for rows.Next() {
		var r ShopAssistantUsageRow
		if scanErr := rows.Scan(
			&r.ShopID, &r.Conversations, &r.Requests, &r.CostVND, &r.TodayCostVND,
			&r.DailyCostLimitVND, &r.FeedbackTotal, &r.DislikedCount, &r.Blocked,
			&r.KnowledgeItems, &r.KnowledgeDisabled,
		); scanErr != nil {
			return nil, 0, fmt.Errorf("scan admin shop usage: %w", scanErr)
		}
		out = append(out, r)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, fmt.Errorf("iterate admin shop usage: %w", err)
	}
	return out, total, nil
}
