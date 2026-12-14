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
	"github.com/jackc/pgx/v5/pgxpool"
)

// PGStore implements Store backed by PostgreSQL (assistant_db).
type PGStore struct {
	pool *pgxpool.Pool
}

// NewPGStore constructs a PostgreSQL-backed Store.
func NewPGStore(pool *pgxpool.Pool) *PGStore {
	return &PGStore{pool: pool}
}

func (s *PGStore) EnsureConversation(ctx context.Context, conv Conversation) (Conversation, error) {
	if conv.ID == "" {
		conv.ID = uuid.NewString()
	}
	now := time.Now().UTC()
	if conv.CreatedAt.IsZero() {
		conv.CreatedAt = now
	} else {
		conv.CreatedAt = conv.CreatedAt.UTC()
	}
	if conv.UpdatedAt.IsZero() {
		conv.UpdatedAt = now
	} else {
		conv.UpdatedAt = conv.UpdatedAt.UTC()
	}

	var out Conversation
	err := s.pool.QueryRow(ctx, `
		INSERT INTO assistant_conversations (id, user_id, shop_id, is_preview, created_at, updated_at)
		VALUES ($1, $2, $3, $4, $5, $6)
		ON CONFLICT (id) DO UPDATE SET
			updated_at = GREATEST(assistant_conversations.updated_at, EXCLUDED.updated_at)
		WHERE assistant_conversations.user_id = EXCLUDED.user_id
		  AND assistant_conversations.shop_id = EXCLUDED.shop_id
		  AND assistant_conversations.is_preview = EXCLUDED.is_preview
		RETURNING id, user_id, shop_id, is_preview, created_at, updated_at
	`, conv.ID, conv.UserID, conv.ShopID, conv.IsPreview, conv.CreatedAt, conv.UpdatedAt).Scan(
		&out.ID, &out.UserID, &out.ShopID, &out.IsPreview, &out.CreatedAt, &out.UpdatedAt,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Conversation{}, ErrConversationOwnershipMismatch
		}
		return Conversation{}, fmt.Errorf("ensure conversation: %w", err)
	}
	return out, nil
}

func (s *PGStore) GetConversation(ctx context.Context, id string) (*Conversation, error) {
	var out Conversation
	err := s.pool.QueryRow(ctx, `
		SELECT id, user_id, shop_id, is_preview, created_at, updated_at
		FROM assistant_conversations
		WHERE id = $1
	`, id).Scan(&out.ID, &out.UserID, &out.ShopID, &out.IsPreview, &out.CreatedAt, &out.UpdatedAt)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, fmt.Errorf("get conversation: %w", err)
	}
	return &out, nil
}

func (s *PGStore) GetConversationByMessageID(ctx context.Context, messageID string) (*Conversation, error) {
	var out Conversation
	err := s.pool.QueryRow(ctx, `
		SELECT c.id, c.user_id, c.shop_id, c.is_preview, c.created_at, c.updated_at
		FROM assistant_messages m
		JOIN assistant_conversations c ON c.id = m.conversation_id
		WHERE m.id = $1
	`, strings.TrimSpace(messageID)).Scan(&out.ID, &out.UserID, &out.ShopID, &out.IsPreview, &out.CreatedAt, &out.UpdatedAt)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, fmt.Errorf("get conversation by message_id: %w", err)
	}
	return &out, nil
}

func (s *PGStore) SaveMessage(ctx context.Context, msg Message) error {
	if msg.ID == "" {
		msg.ID = uuid.NewString()
	}
	if msg.CreatedAt.IsZero() {
		msg.CreatedAt = time.Now().UTC()
	}
	msg.Content = RedactPII(msg.Content)
	toolCalls := normalizeJSONArray(msg.ToolCallsJSON)
	retrievedIDs := normalizeJSONArray(msg.RetrievedIDsJSON)

	_, err := s.pool.Exec(ctx, `
		INSERT INTO assistant_messages (id, conversation_id, role, content, tool_calls_json, retrieved_ids_json, created_at)
		VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7)
	`, msg.ID, msg.ConversationID, msg.Role, msg.Content, string(toolCalls), string(retrievedIDs), msg.CreatedAt)
	if err != nil {
		return fmt.Errorf("save message: %w", err)
	}
	return nil
}

func (s *PGStore) ListMessages(ctx context.Context, conversationID string, limit int) ([]Message, error) {
	if limit <= 0 {
		limit = 50
	}
	rows, err := s.pool.Query(ctx, `
		SELECT id, conversation_id, role, content, tool_calls_json, retrieved_ids_json, created_at
		FROM (
			SELECT id, conversation_id, role, content, tool_calls_json, retrieved_ids_json, created_at
			FROM assistant_messages
			WHERE conversation_id = $1
			ORDER BY created_at DESC
			LIMIT $2
		) sub
		ORDER BY created_at ASC
	`, conversationID, limit)
	if err != nil {
		return nil, fmt.Errorf("list messages: %w", err)
	}
	defer rows.Close()

	var out []Message
	for rows.Next() {
		var m Message
		var tcRaw, retRaw []byte
		if scanErr := rows.Scan(&m.ID, &m.ConversationID, &m.Role, &m.Content, &tcRaw, &retRaw, &m.CreatedAt); scanErr != nil {
			return nil, fmt.Errorf("scan message: %w", scanErr)
		}
		m.ToolCallsJSON = json.RawMessage(tcRaw)
		m.RetrievedIDsJSON = json.RawMessage(retRaw)
		out = append(out, m)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate messages: %w", err)
	}
	return out, nil
}

func (s *PGStore) SaveFeedback(ctx context.Context, fb Feedback) error {
	if fb.ID == "" {
		fb.ID = uuid.NewString()
	}
	if fb.CreatedAt.IsZero() {
		fb.CreatedAt = time.Now().UTC()
	}
	fb.Comment = RedactPII(fb.Comment)
	fb.PromptVersion = strings.TrimSpace(fb.PromptVersion)
	fb.Model = strings.TrimSpace(fb.Model)

	_, err := s.pool.Exec(ctx, `
		INSERT INTO assistant_feedback (id, conversation_id, message_id, user_id, helpful, comment, prompt_version, model, created_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
	`, fb.ID, fb.ConversationID, fb.MessageID, fb.UserID, fb.Helpful, fb.Comment, fb.PromptVersion, fb.Model, fb.CreatedAt)
	if err != nil {
		return fmt.Errorf("save feedback: %w", err)
	}
	return nil
}

func (s *PGStore) GetFeedbackQualityStats(ctx context.Context, from, to time.Time) ([]FeedbackQualityBucket, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT
			COALESCE(NULLIF(TRIM(f.prompt_version), ''), 'unknown') AS prompt_version,
			COALESCE(NULLIF(TRIM(f.model), ''), 'unknown') AS model,
			COUNT(*)::BIGINT AS total_feedback,
			COUNT(*) FILTER (WHERE f.helpful = TRUE)::BIGINT AS helpful_count,
			COUNT(*) FILTER (WHERE f.helpful = FALSE)::BIGINT AS unhelpful_count
		FROM assistant_feedback f
		LEFT JOIN assistant_conversations c ON c.id = f.conversation_id AND f.conversation_id <> ''
		LEFT JOIN assistant_messages m ON m.id = f.message_id AND f.message_id <> '' AND f.conversation_id = ''
		LEFT JOIN assistant_conversations mc ON mc.id = m.conversation_id
		WHERE f.created_at >= $1 AND f.created_at <= $2
		  AND COALESCE(c.is_preview, mc.is_preview, FALSE) = FALSE
		GROUP BY 1, 2
		ORDER BY total_feedback DESC, prompt_version ASC, model ASC
	`, from.UTC(), to.UTC())
	if err != nil {
		return nil, fmt.Errorf("get feedback quality stats: %w", err)
	}
	defer rows.Close()

	out := make([]FeedbackQualityBucket, 0)
	for rows.Next() {
		var b FeedbackQualityBucket
		if scanErr := rows.Scan(&b.PromptVersion, &b.Model, &b.TotalFeedback, &b.HelpfulCount, &b.UnhelpfulCount); scanErr != nil {
			return nil, fmt.Errorf("scan feedback quality bucket: %w", scanErr)
		}
		out = append(out, b)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate feedback quality stats: %w", err)
	}
	return out, nil
}

func (s *PGStore) UpsertReviews(ctx context.Context, reviews []Review) error {
	if len(reviews) == 0 {
		return nil
	}
	now := time.Now().UTC()
	batch := &pgx.Batch{}
	for _, r := range reviews {
		if r.ProductID == "" {
			continue
		}
		if r.ID == "" {
			r.ID = uuid.NewString()
		}
		if r.CreatedAt.IsZero() {
			r.CreatedAt = now
		}
		if r.Rating < 1 {
			r.Rating = 1
		} else if r.Rating > 5 {
			r.Rating = 5
		}
		r.Comment = RedactPII(r.Comment)
		batch.Queue(`
			INSERT INTO assistant_reviews (id, product_id, shop_id, rating, comment, created_at)
			VALUES ($1, $2, $3, $4, $5, $6)
			ON CONFLICT (id) DO UPDATE SET
				rating = EXCLUDED.rating,
				comment = EXCLUDED.comment
		`, r.ID, r.ProductID, r.ShopID, r.Rating, r.Comment, r.CreatedAt)
	}
	br := s.pool.SendBatch(ctx, batch)
	defer func() { _ = br.Close() }()
	for i := 0; i < batch.Len(); i++ {
		if _, err := br.Exec(); err != nil {
			return fmt.Errorf("upsert review %d: %w", i, err)
		}
	}
	return nil
}

func (s *PGStore) ListReviewsByProduct(ctx context.Context, productID string) ([]Review, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT id, product_id, shop_id, rating, comment, created_at
		FROM assistant_reviews
		WHERE product_id = $1
		ORDER BY created_at ASC
	`, productID)
	if err != nil {
		return nil, fmt.Errorf("list reviews: %w", err)
	}
	defer rows.Close()

	var out []Review
	for rows.Next() {
		var r Review
		if scanErr := rows.Scan(&r.ID, &r.ProductID, &r.ShopID, &r.Rating, &r.Comment, &r.CreatedAt); scanErr != nil {
			return nil, fmt.Errorf("scan review: %w", scanErr)
		}
		out = append(out, r)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate reviews: %w", err)
	}
	return out, nil
}

func (s *PGStore) GetReviewSummary(ctx context.Context, productID string) (*ReviewSummary, error) {
	var out ReviewSummary
	var prosRaw, consRaw []byte
	err := s.pool.QueryRow(ctx, `
		SELECT product_id, shop_id, review_count, average_rating, summary, pros_json, cons_json, updated_at
		FROM assistant_review_summaries
		WHERE product_id = $1
	`, productID).Scan(
		&out.ProductID, &out.ShopID, &out.ReviewCount, &out.AverageRating,
		&out.Summary, &prosRaw, &consRaw, &out.UpdatedAt,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, fmt.Errorf("get review summary: %w", err)
	}
	_ = json.Unmarshal(prosRaw, &out.Pros)
	_ = json.Unmarshal(consRaw, &out.Cons)
	return &out, nil
}

func (s *PGStore) UpsertReviewSummary(ctx context.Context, summary ReviewSummary) error {
	if summary.UpdatedAt.IsZero() {
		summary.UpdatedAt = time.Now().UTC()
	}
	prosBytes, err := json.Marshal(nonNilSlice(summary.Pros))
	if err != nil {
		return fmt.Errorf("marshal pros: %w", err)
	}
	consBytes, err := json.Marshal(nonNilSlice(summary.Cons))
	if err != nil {
		return fmt.Errorf("marshal cons: %w", err)
	}

	_, err = s.pool.Exec(ctx, `
		INSERT INTO assistant_review_summaries (product_id, shop_id, review_count, average_rating, summary, pros_json, cons_json, updated_at)
		VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8)
		ON CONFLICT (product_id) DO UPDATE SET
			shop_id = CASE WHEN assistant_review_summaries.shop_id = '' THEN EXCLUDED.shop_id ELSE assistant_review_summaries.shop_id END,
			review_count = EXCLUDED.review_count,
			average_rating = EXCLUDED.average_rating,
			summary = EXCLUDED.summary,
			pros_json = EXCLUDED.pros_json,
			cons_json = EXCLUDED.cons_json,
			updated_at = EXCLUDED.updated_at
	`, summary.ProductID, summary.ShopID, summary.ReviewCount, summary.AverageRating,
		summary.Summary, string(prosBytes), string(consBytes), summary.UpdatedAt)
	if err != nil {
		return fmt.Errorf("upsert review summary: %w", err)
	}
	return nil
}

func (s *PGStore) SaveHandoffTicket(ctx context.Context, ticket HandoffTicket) error {
	if ticket.ID == "" {
		ticket.ID = uuid.NewString()
	}
	if ticket.CreatedAt.IsZero() {
		ticket.CreatedAt = time.Now().UTC()
	}
	if ticket.UpdatedAt.IsZero() {
		ticket.UpdatedAt = ticket.CreatedAt
	}
	ticket.Status = strings.ToLower(strings.TrimSpace(ticket.Status))
	if ticket.Status == "" {
		ticket.Status = "open"
	}
	ticket.Reason = RedactPII(ticket.Reason)
	ticket.Summary = RedactPII(ticket.Summary)
	ticket.ResolutionNote = RedactPII(ticket.ResolutionNote)

	ev, err := buildHandoffOutboxEvent(ctx, EventHandoffCreated, ticket, ticket.UserID, ticket.CreatedAt)
	if err != nil {
		return err
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin save handoff ticket tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	if _, err := tx.Exec(ctx, `
		INSERT INTO assistant_handoff_tickets (
			id, user_id, shop_id, conversation_id, chat_conversation_id,
			reason, summary, status, assigned_to, resolution_note,
			created_at, updated_at, first_response_at, closed_at
		)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
	`, ticket.ID, ticket.UserID, ticket.ShopID, ticket.ConversationID, ticket.ChatConversationID,
		ticket.Reason, ticket.Summary, ticket.Status, ticket.AssignedTo, ticket.ResolutionNote,
		ticket.CreatedAt, ticket.UpdatedAt, ticket.FirstResponseAt, ticket.ClosedAt); err != nil {
		return fmt.Errorf("save handoff ticket: %w", err)
	}
	if err := insertOutboxEventTx(ctx, tx, ev); err != nil {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit save handoff ticket tx: %w", err)
	}
	return nil
}

func (s *PGStore) GetHandoffTicket(ctx context.Context, id string) (*HandoffTicket, error) {
	var t HandoffTicket
	err := s.pool.QueryRow(ctx, `
		SELECT id, user_id, shop_id, conversation_id, chat_conversation_id,
		       reason, summary, status, assigned_to, resolution_note,
		       created_at, updated_at, first_response_at, closed_at
		FROM assistant_handoff_tickets
		WHERE id = $1
	`, id).Scan(
		&t.ID, &t.UserID, &t.ShopID, &t.ConversationID, &t.ChatConversationID,
		&t.Reason, &t.Summary, &t.Status, &t.AssignedTo, &t.ResolutionNote,
		&t.CreatedAt, &t.UpdatedAt, &t.FirstResponseAt, &t.ClosedAt,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, fmt.Errorf("get handoff ticket: %w", err)
	}
	return &t, nil
}

func (s *PGStore) FindRecentOpenHandoffTicket(ctx context.Context, userID, shopID string, since time.Time) (*HandoffTicket, error) {
	var t HandoffTicket
	err := s.pool.QueryRow(ctx, `
		SELECT id, user_id, shop_id, conversation_id, chat_conversation_id,
		       reason, summary, status, assigned_to, resolution_note,
		       created_at, updated_at, first_response_at, closed_at
		FROM assistant_handoff_tickets
		WHERE user_id = $1
		  AND shop_id = $2
		  AND created_at >= $3
		  AND LOWER(status) NOT IN ('closed', 'resolved', 'cancelled')
		ORDER BY created_at DESC
		LIMIT 1
	`, userID, shopID, since.UTC()).Scan(
		&t.ID, &t.UserID, &t.ShopID, &t.ConversationID, &t.ChatConversationID,
		&t.Reason, &t.Summary, &t.Status, &t.AssignedTo, &t.ResolutionNote,
		&t.CreatedAt, &t.UpdatedAt, &t.FirstResponseAt, &t.ClosedAt,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, fmt.Errorf("find recent open handoff ticket: %w", err)
	}
	return &t, nil
}

func (s *PGStore) ListHandoffTickets(ctx context.Context, filter ListHandoffTicketsFilter) ([]HandoffTicket, int, error) {
	page := filter.Page
	if page < 1 {
		page = 1
	}
	pageSize := filter.PageSize
	if pageSize <= 0 {
		pageSize = 20
	}
	if page > MaxHandoffListPage {
		page = MaxHandoffListPage
	}
	if pageSize > 100 {
		pageSize = 100
	}

	where := make([]string, 0, 3)
	args := make([]any, 0, 5)

	if st := strings.ToLower(strings.TrimSpace(filter.Status)); st != "" {
		if st == "active" {
			where = append(where, "status IN ('open', 'connected', 'queued_offline')")
		} else {
			args = append(args, st)
			where = append(where, fmt.Sprintf("status = $%d", len(args)))
		}
	}
	if shopID := strings.TrimSpace(filter.ShopID); shopID != "" {
		args = append(args, shopID)
		where = append(where, fmt.Sprintf("shop_id = $%d", len(args)))
	}
	if assignedTo := strings.TrimSpace(filter.AssignedTo); assignedTo != "" {
		if strings.EqualFold(assignedTo, "unassigned") {
			where = append(where, "assigned_to = ''")
		} else {
			args = append(args, assignedTo)
			where = append(where, fmt.Sprintf("assigned_to = $%d", len(args)))
		}
	}

	whereClause := ""
	if len(where) > 0 {
		whereClause = " WHERE " + strings.Join(where, " AND ")
	}

	var total int
	if err := s.pool.QueryRow(ctx, "SELECT COUNT(*) FROM assistant_handoff_tickets"+whereClause, args...).Scan(&total); err != nil {
		return nil, 0, fmt.Errorf("count handoff tickets: %w", err)
	}

	limitIdx := len(args) + 1
	offsetIdx := len(args) + 2
	listArgs := append(append([]any(nil), args...), pageSize, (page-1)*pageSize)

	rows, err := s.pool.Query(ctx, fmt.Sprintf(`
		SELECT id, user_id, shop_id, conversation_id, chat_conversation_id,
		       reason, summary, status, assigned_to, resolution_note,
		       created_at, updated_at, first_response_at, closed_at
		FROM assistant_handoff_tickets%s
		ORDER BY created_at DESC, id DESC
		LIMIT $%d OFFSET $%d
	`, whereClause, limitIdx, offsetIdx), listArgs...)
	if err != nil {
		return nil, 0, fmt.Errorf("list handoff tickets: %w", err)
	}
	defer rows.Close()

	items := make([]HandoffTicket, 0, pageSize)
	for rows.Next() {
		var t HandoffTicket
		if err := rows.Scan(
			&t.ID, &t.UserID, &t.ShopID, &t.ConversationID, &t.ChatConversationID,
			&t.Reason, &t.Summary, &t.Status, &t.AssignedTo, &t.ResolutionNote,
			&t.CreatedAt, &t.UpdatedAt, &t.FirstResponseAt, &t.ClosedAt,
		); err != nil {
			return nil, 0, fmt.Errorf("scan handoff ticket: %w", err)
		}
		items = append(items, t)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, fmt.Errorf("iterate handoff tickets: %w", err)
	}
	return items, total, nil
}

func (s *PGStore) UpdateHandoffTicket(ctx context.Context, in UpdateHandoffTicketInput) (*HandoffTicket, error) {
	updatedAt := in.UpdatedAt
	if updatedAt.IsZero() {
		updatedAt = time.Now().UTC()
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("begin update handoff ticket tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	id := strings.TrimSpace(in.ID)
	var cur HandoffTicket
	err = tx.QueryRow(ctx, `
		SELECT id, user_id, shop_id, conversation_id, chat_conversation_id,
		       reason, summary, status, assigned_to, resolution_note,
		       created_at, updated_at, first_response_at, closed_at
		FROM assistant_handoff_tickets
		WHERE id = $1
		FOR UPDATE
	`, id).Scan(
		&cur.ID, &cur.UserID, &cur.ShopID, &cur.ConversationID, &cur.ChatConversationID,
		&cur.Reason, &cur.Summary, &cur.Status, &cur.AssignedTo, &cur.ResolutionNote,
		&cur.CreatedAt, &cur.UpdatedAt, &cur.FirstResponseAt, &cur.ClosedAt,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, fmt.Errorf("lock handoff ticket: %w", err)
	}

	curStatus := strings.ToLower(strings.TrimSpace(cur.Status))
	if curStatus == "closed" {
		return nil, ErrTicketClosed
	}
	if len(in.OnlyIfStatuses) > 0 && !containsStatus(in.OnlyIfStatuses, curStatus) {
		return nil, ErrTicketStatusConflict
	}

	targetStatus := strings.ToLower(strings.TrimSpace(in.Status))
	assignedTo := strings.TrimSpace(in.AssignedTo)
	hasAssigned := in.HasAssignedTo
	if targetStatus == "" && hasAssigned && assignedTo != "" &&
		(curStatus == "open" || curStatus == "connected" || curStatus == "queued_offline") {
		targetStatus = "in_progress"
	}
	if !hasAssigned && strings.TrimSpace(cur.AssignedTo) == "" && strings.TrimSpace(in.AutoClaimActorID) != "" &&
		(targetStatus == "in_progress" || targetStatus == "resolved" || targetStatus == "closed") {
		assignedTo = strings.TrimSpace(in.AutoClaimActorID)
		hasAssigned = true
	}

	setClauses := []string{"updated_at = $1"}
	args := []any{updatedAt.UTC()}

	if targetStatus != "" {
		args = append(args, targetStatus)
		setClauses = append(setClauses, fmt.Sprintf("status = $%d", len(args)))
	}
	if hasAssigned {
		args = append(args, assignedTo)
		setClauses = append(setClauses, fmt.Sprintf("assigned_to = $%d", len(args)))
	}
	if in.HasResolutionNote {
		args = append(args, RedactPII(strings.TrimSpace(in.ResolutionNote)))
		setClauses = append(setClauses, fmt.Sprintf("resolution_note = $%d", len(args)))
	}
	if in.FirstResponseAt != nil && cur.FirstResponseAt == nil {
		args = append(args, in.FirstResponseAt.UTC())
		setClauses = append(setClauses, fmt.Sprintf("first_response_at = COALESCE(first_response_at, $%d)", len(args)))
	}
	if in.ClearClosedAt || (targetStatus == "in_progress" && cur.ClosedAt != nil) {
		setClauses = append(setClauses, "closed_at = NULL")
	} else if in.ClosedAt != nil {
		closedUTC := in.ClosedAt.UTC()
		args = append(args, closedUTC)
		setClauses = append(setClauses, fmt.Sprintf("closed_at = $%d", len(args)))
	} else if targetStatus == "resolved" || targetStatus == "closed" {
		args = append(args, updatedAt.UTC())
		setClauses = append(setClauses, fmt.Sprintf("closed_at = $%d", len(args)))
	}

	args = append(args, id)
	idIdx := len(args)

	var t HandoffTicket
	err = tx.QueryRow(ctx, fmt.Sprintf(`
		UPDATE assistant_handoff_tickets
		SET %s
		WHERE id = $%d
		RETURNING id, user_id, shop_id, conversation_id, chat_conversation_id,
		          reason, summary, status, assigned_to, resolution_note,
		          created_at, updated_at, first_response_at, closed_at
	`, strings.Join(setClauses, ", "), idIdx), args...).Scan(
		&t.ID, &t.UserID, &t.ShopID, &t.ConversationID, &t.ChatConversationID,
		&t.Reason, &t.Summary, &t.Status, &t.AssignedTo, &t.ResolutionNote,
		&t.CreatedAt, &t.UpdatedAt, &t.FirstResponseAt, &t.ClosedAt,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, fmt.Errorf("update handoff ticket: %w", err)
	}

	actorID := strings.TrimSpace(in.ActorID)
	if actorID == "" {
		actorID = strings.TrimSpace(in.AutoClaimActorID)
	}
	if strings.TrimSpace(t.AssignedTo) != "" && strings.TrimSpace(t.AssignedTo) != strings.TrimSpace(cur.AssignedTo) {
		ev, evErr := buildHandoffOutboxEvent(ctx, EventHandoffAssigned, t, actorID, t.UpdatedAt)
		if evErr != nil {
			return nil, evErr
		}
		if err := insertOutboxEventTx(ctx, tx, ev); err != nil {
			return nil, err
		}
	}
	newStatus := strings.ToLower(strings.TrimSpace(t.Status))
	if (newStatus == "resolved" || newStatus == "closed") && newStatus != curStatus {
		ev, evErr := buildHandoffOutboxEvent(ctx, EventHandoffClosed, t, actorID, t.UpdatedAt)
		if evErr != nil {
			return nil, evErr
		}
		if err := insertOutboxEventTx(ctx, tx, ev); err != nil {
			return nil, err
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit update handoff ticket tx: %w", err)
	}
	return &t, nil
}

func (s *PGStore) GetShopAssistantSettings(ctx context.Context, shopID string) (ShopAssistantSettings, error) {
	shopID = strings.TrimSpace(shopID)
	var out ShopAssistantSettings
	err := s.pool.QueryRow(ctx, `
		SELECT shop_id, suggest_reply_enabled, updated_at
		FROM assistant_shop_settings
		WHERE shop_id = $1
	`, shopID).Scan(&out.ShopID, &out.SuggestReplyEnabled, &out.UpdatedAt)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return ShopAssistantSettings{
				ShopID:              shopID,
				SuggestReplyEnabled: true,
			}, nil
		}
		return ShopAssistantSettings{}, fmt.Errorf("get shop assistant settings: %w", err)
	}
	return out, nil
}

func (s *PGStore) UpsertShopAssistantSettings(ctx context.Context, settings ShopAssistantSettings) (ShopAssistantSettings, error) {
	settings.ShopID = strings.TrimSpace(settings.ShopID)
	if settings.UpdatedAt.IsZero() {
		settings.UpdatedAt = time.Now().UTC()
	} else {
		settings.UpdatedAt = settings.UpdatedAt.UTC()
	}
	var out ShopAssistantSettings
	err := s.pool.QueryRow(ctx, `
		INSERT INTO assistant_shop_settings (shop_id, suggest_reply_enabled, updated_at)
		VALUES ($1, $2, $3)
		ON CONFLICT (shop_id) DO UPDATE SET
			suggest_reply_enabled = EXCLUDED.suggest_reply_enabled,
			updated_at = EXCLUDED.updated_at
		RETURNING shop_id, suggest_reply_enabled, updated_at
	`, settings.ShopID, settings.SuggestReplyEnabled, settings.UpdatedAt).Scan(
		&out.ShopID, &out.SuggestReplyEnabled, &out.UpdatedAt,
	)
	if err != nil {
		return ShopAssistantSettings{}, fmt.Errorf("upsert shop assistant settings: %w", err)
	}
	return out, nil
}

func (s *PGStore) SaveReplySuggestion(ctx context.Context, rec ReplySuggestionRecord) error {
	if rec.ID == "" {
		rec.ID = uuid.NewString()
	}
	if rec.CreatedAt.IsZero() {
		rec.CreatedAt = time.Now().UTC()
	} else {
		rec.CreatedAt = rec.CreatedAt.UTC()
	}
	_, err := s.pool.Exec(ctx, `
		INSERT INTO assistant_reply_suggestions (
			id, shop_id, user_id, conversation_id, suggestion_count,
			outcome, selected_option_id, created_at, decided_at
		)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
	`, rec.ID, rec.ShopID, rec.UserID, rec.ConversationID, rec.SuggestionCount,
		rec.Outcome, rec.SelectedOptionID, rec.CreatedAt, rec.DecidedAt)
	if err != nil {
		return fmt.Errorf("save reply suggestion: %w", err)
	}
	return nil
}

func (s *PGStore) RecordReplySuggestionOutcome(ctx context.Context, id, shopID, outcome, selectedOptionID string, decidedAt time.Time) (ReplySuggestionRecord, bool, error) {
	id = strings.TrimSpace(id)
	shopID = strings.TrimSpace(shopID)
	ts := decidedAt.UTC()
	if ts.IsZero() {
		ts = time.Now().UTC()
	}

	var rec ReplySuggestionRecord
	err := s.pool.QueryRow(ctx, `
		UPDATE assistant_reply_suggestions
		SET outcome = $2, selected_option_id = $3, decided_at = $4
		WHERE id = $1 AND shop_id = $5 AND outcome = ''
		RETURNING id, shop_id, user_id, conversation_id, suggestion_count,
		          outcome, selected_option_id, created_at, decided_at
	`, id, outcome, selectedOptionID, ts, shopID).Scan(
		&rec.ID, &rec.ShopID, &rec.UserID, &rec.ConversationID, &rec.SuggestionCount,
		&rec.Outcome, &rec.SelectedOptionID, &rec.CreatedAt, &rec.DecidedAt,
	)
	if err == nil {
		return rec, false, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return ReplySuggestionRecord{}, false, fmt.Errorf("record reply suggestion outcome: %w", err)
	}

	err = s.pool.QueryRow(ctx, `
		SELECT id, shop_id, user_id, conversation_id, suggestion_count,
		       outcome, selected_option_id, created_at, decided_at
		FROM assistant_reply_suggestions
		WHERE id = $1
	`, id).Scan(
		&rec.ID, &rec.ShopID, &rec.UserID, &rec.ConversationID, &rec.SuggestionCount,
		&rec.Outcome, &rec.SelectedOptionID, &rec.CreatedAt, &rec.DecidedAt,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return ReplySuggestionRecord{}, false, ErrNotFound
		}
		return ReplySuggestionRecord{}, false, fmt.Errorf("load reply suggestion: %w", err)
	}
	if rec.ShopID != shopID {
		return ReplySuggestionRecord{}, false, ErrReplySuggestionOwnershipMismatch
	}
	return rec, true, nil
}

func (s *PGStore) GetReplySuggestionStats(ctx context.Context, shopID string, since *time.Time) (ReplySuggestionStats, error) {
	shopID = strings.TrimSpace(shopID)
	var sinceArg any
	if since != nil {
		sinceArg = since.UTC()
	}
	stats := ReplySuggestionStats{ShopID: shopID}
	err := s.pool.QueryRow(ctx, `
		SELECT
			COUNT(*)::BIGINT,
			COUNT(*) FILTER (WHERE outcome = 'accepted')::BIGINT,
			COUNT(*) FILTER (WHERE outcome = 'edited')::BIGINT,
			COUNT(*) FILTER (WHERE outcome = 'dismissed')::BIGINT
		FROM assistant_reply_suggestions
		WHERE shop_id = $1 AND ($2::TIMESTAMPTZ IS NULL OR created_at >= $2)
	`, shopID, sinceArg).Scan(
		&stats.TotalSuggestions, &stats.AcceptedCount, &stats.EditedCount, &stats.DismissedCount,
	)
	if err != nil {
		return ReplySuggestionStats{}, fmt.Errorf("get reply suggestion stats: %w", err)
	}
	stats.AdoptionRatePct = computeAdoptionRatePct(stats.TotalSuggestions, stats.AcceptedCount, stats.EditedCount)
	return stats, nil
}

func (s *PGStore) ListPolicyDocs(ctx context.Context) ([]PolicyDoc, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT slug, title, body_markdown, updated_by, created_at, updated_at
		FROM assistant_policy_docs
		ORDER BY slug ASC
	`)
	if err != nil {
		return nil, fmt.Errorf("list policy docs: %w", err)
	}
	defer rows.Close()

	out := make([]PolicyDoc, 0)
	for rows.Next() {
		var d PolicyDoc
		if scanErr := rows.Scan(&d.Slug, &d.Title, &d.BodyMarkdown, &d.UpdatedBy, &d.CreatedAt, &d.UpdatedAt); scanErr != nil {
			return nil, fmt.Errorf("scan policy doc: %w", scanErr)
		}
		out = append(out, d)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate policy docs: %w", err)
	}
	return out, nil
}

func (s *PGStore) UpsertPolicyDoc(ctx context.Context, doc PolicyDoc) (PolicyDoc, bool, error) {
	doc.Slug = strings.ToLower(strings.TrimSpace(doc.Slug))
	doc.Title = strings.TrimSpace(doc.Title)
	doc.BodyMarkdown = strings.TrimSpace(doc.BodyMarkdown)
	doc.UpdatedBy = strings.TrimSpace(doc.UpdatedBy)
	now := doc.UpdatedAt.UTC()
	if now.IsZero() {
		now = time.Now().UTC()
	}
	createdAt := doc.CreatedAt.UTC()
	if createdAt.IsZero() {
		createdAt = now
	}

	var (
		out     PolicyDoc
		created bool
	)
	err := s.pool.QueryRow(ctx, `
		INSERT INTO assistant_policy_docs (slug, title, body_markdown, updated_by, created_at, updated_at)
		VALUES ($1, $2, $3, $4, $5, $6)
		ON CONFLICT (slug) DO UPDATE SET
			title = EXCLUDED.title,
			body_markdown = EXCLUDED.body_markdown,
			updated_by = EXCLUDED.updated_by,
			updated_at = EXCLUDED.updated_at
		RETURNING slug, title, body_markdown, updated_by, created_at, updated_at, (xmax = 0) AS created
	`, doc.Slug, doc.Title, doc.BodyMarkdown, doc.UpdatedBy, createdAt, now).Scan(
		&out.Slug, &out.Title, &out.BodyMarkdown, &out.UpdatedBy, &out.CreatedAt, &out.UpdatedAt, &created,
	)
	if err != nil {
		return PolicyDoc{}, false, fmt.Errorf("upsert policy doc: %w", err)
	}
	return out, created, nil
}

func (s *PGStore) DeletePolicyDoc(ctx context.Context, slug string) error {
	slug = strings.ToLower(strings.TrimSpace(slug))
	tag, err := s.pool.Exec(ctx, `DELETE FROM assistant_policy_docs WHERE slug = $1`, slug)
	if err != nil {
		return fmt.Errorf("delete policy doc: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *PGStore) SaveUsageLog(ctx context.Context, log UsageLog) error {
	if log.ID == "" {
		log.ID = uuid.NewString()
	}
	if log.CreatedAt.IsZero() {
		log.CreatedAt = time.Now().UTC()
	}

	_, err := s.pool.Exec(ctx, `
		INSERT INTO assistant_usage_logs (
			id, trace_id, user_id, shop_id, conversation_id, endpoint, model,
			input_tokens, cache_creation_input_tokens, cache_read_input_tokens, output_tokens,
			cost_vnd, latency_ms, ttft_ms, cache_hit, blocked_reason, created_at
		)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
	`, log.ID, log.TraceID, log.UserID, log.ShopID, log.ConversationID, log.Endpoint, log.Model,
		log.InputTokens, log.CacheCreationInputTokens, log.CacheReadInputTokens, log.OutputTokens,
		log.CostVND, log.LatencyMs, log.TTFTMs, log.CacheHit, log.BlockedReason, log.CreatedAt)
	if err != nil {
		return fmt.Errorf("save usage log: %w", err)
	}
	return nil
}

func (s *PGStore) IsEventProcessed(ctx context.Context, eventID string) (bool, error) {
	var exists bool
	if err := s.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM assistant_processed_events WHERE event_id = $1)`, eventID).Scan(&exists); err != nil {
		return false, fmt.Errorf("check event processed: %w", err)
	}
	return exists, nil
}

func (s *PGStore) MarkEventProcessed(ctx context.Context, eventID, subject string) (bool, error) {
	tag, err := s.pool.Exec(ctx, `
		INSERT INTO assistant_processed_events (event_id, subject, processed_at)
		VALUES ($1, $2, NOW())
		ON CONFLICT (event_id) DO NOTHING
	`, eventID, subject)
	if err != nil {
		return false, fmt.Errorf("mark event processed: %w", err)
	}
	return tag.RowsAffected() > 0, nil
}

func (s *PGStore) Ping(ctx context.Context) error {
	return s.pool.Ping(ctx)
}

func nonNilSlice(in []string) []string {
	if in == nil {
		return []string{}
	}
	return in
}
