package store

import (
	"context"
	"math"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
)

// MemoryStore is a thread-safe in-memory Store implementation for unit tests,
// standalone dev mode, and offline evaluation runners.
type MemoryStore struct {
	mu               sync.RWMutex
	conversations    map[string]Conversation
	messages         map[string][]Message
	feedback         []Feedback
	reviews          map[string]map[string]Review // productID -> reviewID -> Review
	reviewSummaries  map[string]ReviewSummary
	handoffs         map[string]HandoffTicket
	shopSettings     map[string]ShopAssistantSettings
	shopProfiles     map[string]ShopAssistantProfile
	shopKnowledge    map[string][]ShopKnowledgeItem
	replySuggestions map[string]ReplySuggestionRecord
	policyDocs       map[string]PolicyDoc
	usageLogs        []UsageLog
	processedEvents  map[string]time.Time
	outboxSeq        int64
	outbox           []memOutboxRow
}

// NewMemoryStore constructs an empty MemoryStore.
func NewMemoryStore() *MemoryStore {
	return &MemoryStore{
		conversations:    make(map[string]Conversation),
		messages:         make(map[string][]Message),
		reviews:          make(map[string]map[string]Review),
		reviewSummaries:  make(map[string]ReviewSummary),
		handoffs:         make(map[string]HandoffTicket),
		shopSettings:     make(map[string]ShopAssistantSettings),
		shopProfiles:     make(map[string]ShopAssistantProfile),
		shopKnowledge:    make(map[string][]ShopKnowledgeItem),
		replySuggestions: make(map[string]ReplySuggestionRecord),
		policyDocs:       make(map[string]PolicyDoc),
		processedEvents:  make(map[string]time.Time),
	}
}

func (m *MemoryStore) EnsureConversation(_ context.Context, conv Conversation) (Conversation, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	now := time.Now().UTC()
	if conv.ID == "" {
		conv.ID = uuid.NewString()
	}
	if existing, ok := m.conversations[conv.ID]; ok {
		if existing.UserID != conv.UserID || existing.ShopID != conv.ShopID || existing.IsPreview != conv.IsPreview {
			return Conversation{}, ErrConversationOwnershipMismatch
		}
		if !conv.UpdatedAt.IsZero() && conv.UpdatedAt.After(existing.UpdatedAt) {
			existing.UpdatedAt = conv.UpdatedAt.UTC()
		} else {
			existing.UpdatedAt = now
		}
		m.conversations[conv.ID] = existing
		return existing, nil
	}
	if conv.CreatedAt.IsZero() {
		conv.CreatedAt = now
	} else {
		conv.CreatedAt = conv.CreatedAt.UTC()
	}
	if conv.UpdatedAt.IsZero() {
		conv.UpdatedAt = conv.CreatedAt
	} else {
		conv.UpdatedAt = conv.UpdatedAt.UTC()
	}
	m.conversations[conv.ID] = conv
	return conv, nil
}

func (m *MemoryStore) GetConversation(_ context.Context, id string) (*Conversation, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()

	conv, ok := m.conversations[id]
	if !ok {
		return nil, ErrNotFound
	}
	cp := conv
	return &cp, nil
}

func (m *MemoryStore) GetConversationByMessageID(_ context.Context, messageID string) (*Conversation, error) {
	msgID := strings.TrimSpace(messageID)
	if msgID == "" {
		return nil, ErrNotFound
	}
	m.mu.RLock()
	defer m.mu.RUnlock()

	for convID, list := range m.messages {
		for _, msg := range list {
			if msg.ID == msgID {
				if conv, ok := m.conversations[convID]; ok {
					cp := conv
					return &cp, nil
				}
				return nil, ErrNotFound
			}
		}
	}
	return nil, ErrNotFound
}

func (m *MemoryStore) SaveMessage(_ context.Context, msg Message) error {
	m.mu.Lock()
	defer m.mu.Unlock()

	now := time.Now().UTC()
	if msg.ID == "" {
		msg.ID = uuid.NewString()
	}
	if msg.CreatedAt.IsZero() {
		msg.CreatedAt = now
	}
	msg.Content = RedactPII(msg.Content)
	msg.ToolCallsJSON = normalizeJSONArray(msg.ToolCallsJSON)
	msg.RetrievedIDsJSON = normalizeJSONArray(msg.RetrievedIDsJSON)

	if _, ok := m.conversations[msg.ConversationID]; !ok && msg.ConversationID != "" {
		m.conversations[msg.ConversationID] = Conversation{
			ID:        msg.ConversationID,
			CreatedAt: msg.CreatedAt,
			UpdatedAt: msg.CreatedAt,
		}
	} else if conv, ok := m.conversations[msg.ConversationID]; ok {
		if msg.CreatedAt.After(conv.UpdatedAt) {
			conv.UpdatedAt = msg.CreatedAt
		}
		m.conversations[msg.ConversationID] = conv
	}
	m.messages[msg.ConversationID] = append(m.messages[msg.ConversationID], msg)
	return nil
}

func (m *MemoryStore) ListMessages(_ context.Context, conversationID string, limit int) ([]Message, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()

	list := m.messages[conversationID]
	if len(list) == 0 {
		return nil, nil
	}
	if limit > 0 && len(list) > limit {
		list = list[len(list)-limit:]
	}
	out := make([]Message, len(list))
	copy(out, list)
	return out, nil
}

func (m *MemoryStore) SaveFeedback(_ context.Context, fb Feedback) error {
	m.mu.Lock()
	defer m.mu.Unlock()

	if fb.ID == "" {
		fb.ID = uuid.NewString()
	}
	if fb.CreatedAt.IsZero() {
		fb.CreatedAt = time.Now().UTC()
	}
	fb.Comment = RedactPII(fb.Comment)
	fb.PromptVersion = strings.TrimSpace(fb.PromptVersion)
	fb.Model = strings.TrimSpace(fb.Model)
	m.feedback = append(m.feedback, fb)
	return nil
}

func (m *MemoryStore) GetFeedbackQualityStats(_ context.Context, from, to time.Time) ([]FeedbackQualityBucket, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()

	fromUTC := from.UTC()
	toUTC := to.UTC()
	type bucketKey struct {
		promptVersion string
		model         string
	}
	msgConv := make(map[string]string)
	for convID, list := range m.messages {
		for _, msg := range list {
			if msg.ID != "" {
				msgConv[msg.ID] = convID
			}
		}
	}
	agg := make(map[bucketKey]*FeedbackQualityBucket)
	for _, fb := range m.feedback {
		ts := fb.CreatedAt.UTC()
		if ts.Before(fromUTC) || ts.After(toUTC) {
			continue
		}
		if convID := strings.TrimSpace(fb.ConversationID); convID != "" {
			if conv, ok := m.conversations[convID]; ok && conv.IsPreview {
				continue
			}
		}
		if msgID := strings.TrimSpace(fb.MessageID); msgID != "" {
			if msgConvID := msgConv[msgID]; msgConvID != "" {
				if conv, ok := m.conversations[msgConvID]; ok && conv.IsPreview {
					continue
				}
			}
		}
		pv := strings.TrimSpace(fb.PromptVersion)
		if pv == "" {
			pv = "unknown"
		}
		md := strings.TrimSpace(fb.Model)
		if md == "" {
			md = "unknown"
		}
		k := bucketKey{promptVersion: pv, model: md}
		b, ok := agg[k]
		if !ok {
			b = &FeedbackQualityBucket{PromptVersion: pv, Model: md}
			agg[k] = b
		}
		b.TotalFeedback++
		if fb.Helpful {
			b.HelpfulCount++
		} else {
			b.UnhelpfulCount++
		}
	}
	out := make([]FeedbackQualityBucket, 0, len(agg))
	for _, b := range agg {
		out = append(out, *b)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].TotalFeedback != out[j].TotalFeedback {
			return out[i].TotalFeedback > out[j].TotalFeedback
		}
		if out[i].PromptVersion != out[j].PromptVersion {
			return out[i].PromptVersion < out[j].PromptVersion
		}
		return out[i].Model < out[j].Model
	})
	return out, nil
}

func (m *MemoryStore) UpsertReviews(_ context.Context, reviews []Review) error {
	m.mu.Lock()
	defer m.mu.Unlock()

	now := time.Now().UTC()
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
		if m.reviews[r.ProductID] == nil {
			m.reviews[r.ProductID] = make(map[string]Review)
		}
		m.reviews[r.ProductID][r.ID] = r
	}
	return nil
}

func (m *MemoryStore) ListReviewsByProduct(_ context.Context, productID string) ([]Review, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()

	byID := m.reviews[productID]
	if len(byID) == 0 {
		return nil, nil
	}
	out := make([]Review, 0, len(byID))
	for _, r := range byID {
		out = append(out, r)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].CreatedAt.Equal(out[j].CreatedAt) {
			return out[i].ID < out[j].ID
		}
		return out[i].CreatedAt.Before(out[j].CreatedAt)
	})
	return out, nil
}

func (m *MemoryStore) GetReviewSummary(_ context.Context, productID string) (*ReviewSummary, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()

	s, ok := m.reviewSummaries[productID]
	if !ok {
		return nil, ErrNotFound
	}
	cp := s
	cp.Pros = append([]string(nil), s.Pros...)
	cp.Cons = append([]string(nil), s.Cons...)
	return &cp, nil
}

func (m *MemoryStore) UpsertReviewSummary(_ context.Context, summary ReviewSummary) error {
	m.mu.Lock()
	defer m.mu.Unlock()

	if summary.UpdatedAt.IsZero() {
		summary.UpdatedAt = time.Now().UTC()
	}
	cp := summary
	if existing, ok := m.reviewSummaries[summary.ProductID]; ok && existing.ShopID != "" {
		cp.ShopID = existing.ShopID
	}
	cp.Pros = append([]string(nil), summary.Pros...)
	cp.Cons = append([]string(nil), summary.Cons...)
	m.reviewSummaries[summary.ProductID] = cp
	return nil
}

func (m *MemoryStore) SaveHandoffTicket(ctx context.Context, ticket HandoffTicket) error {
	m.mu.Lock()
	defer m.mu.Unlock()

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
	if ticket.ClosedAt != nil {
		ts := ticket.ClosedAt.UTC()
		ticket.ClosedAt = &ts
	}
	ev, err := buildHandoffOutboxEvent(ctx, EventHandoffCreated, ticket, ticket.UserID, ticket.CreatedAt)
	if err != nil {
		return err
	}
	m.handoffs[ticket.ID] = ticket
	m.enqueueOutboxLocked(ev)
	return nil
}

func (m *MemoryStore) GetHandoffTicket(_ context.Context, id string) (*HandoffTicket, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()

	t, ok := m.handoffs[id]
	if !ok {
		return nil, ErrNotFound
	}
	cp := cloneHandoffTicket(t)
	return &cp, nil
}

func (m *MemoryStore) FindRecentOpenHandoffTicket(_ context.Context, userID, shopID string, since time.Time) (*HandoffTicket, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()

	var latest *HandoffTicket
	for _, t := range m.handoffs {
		if t.UserID != userID || t.ShopID != shopID {
			continue
		}
		if t.CreatedAt.Before(since) {
			continue
		}
		switch strings.ToLower(strings.TrimSpace(t.Status)) {
		case "closed", "resolved", "cancelled":
			continue
		}
		if latest == nil || t.CreatedAt.After(latest.CreatedAt) {
			cp := cloneHandoffTicket(t)
			latest = &cp
		}
	}
	if latest == nil {
		return nil, ErrNotFound
	}
	return latest, nil
}

func (m *MemoryStore) ListHandoffTickets(_ context.Context, filter ListHandoffTicketsFilter) ([]HandoffTicket, int, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()

	page := filter.Page
	if page < 1 {
		page = 1
	}
	if page > MaxHandoffListPage {
		page = MaxHandoffListPage
	}
	pageSize := filter.PageSize
	if pageSize <= 0 {
		pageSize = 20
	}
	if pageSize > 100 {
		pageSize = 100
	}

	wantStatus := strings.ToLower(strings.TrimSpace(filter.Status))
	wantShop := strings.TrimSpace(filter.ShopID)
	wantAssigned := strings.TrimSpace(filter.AssignedTo)

	matched := make([]HandoffTicket, 0, len(m.handoffs))
	for _, t := range m.handoffs {
		st := strings.ToLower(strings.TrimSpace(t.Status))
		if wantStatus != "" {
			if wantStatus == "active" {
				if st != "open" && st != "connected" && st != "queued_offline" {
					continue
				}
			} else if st != wantStatus {
				continue
			}
		}
		if wantShop != "" && t.ShopID != wantShop {
			continue
		}
		if wantAssigned != "" {
			if strings.EqualFold(wantAssigned, "unassigned") {
				if t.AssignedTo != "" {
					continue
				}
			} else if t.AssignedTo != wantAssigned {
				continue
			}
		}
		matched = append(matched, cloneHandoffTicket(t))
	}

	sort.Slice(matched, func(i, j int) bool {
		if matched[i].CreatedAt.Equal(matched[j].CreatedAt) {
			return matched[i].ID > matched[j].ID
		}
		return matched[i].CreatedAt.After(matched[j].CreatedAt)
	})

	total := len(matched)
	offset := (page - 1) * pageSize
	if offset >= total {
		return []HandoffTicket{}, total, nil
	}
	end := offset + pageSize
	if end > total {
		end = total
	}
	return matched[offset:end], total, nil
}

func (m *MemoryStore) UpdateHandoffTicket(ctx context.Context, in UpdateHandoffTicketInput) (*HandoffTicket, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	id := strings.TrimSpace(in.ID)
	t, ok := m.handoffs[id]
	if !ok {
		return nil, ErrNotFound
	}
	prevAssignedTo := strings.TrimSpace(t.AssignedTo)
	curStatus := strings.ToLower(strings.TrimSpace(t.Status))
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
	if !hasAssigned && prevAssignedTo == "" && strings.TrimSpace(in.AutoClaimActorID) != "" &&
		(targetStatus == "in_progress" || targetStatus == "resolved" || targetStatus == "closed") {
		assignedTo = strings.TrimSpace(in.AutoClaimActorID)
		hasAssigned = true
	}

	if targetStatus != "" {
		t.Status = targetStatus
	}
	if hasAssigned {
		t.AssignedTo = assignedTo
	}
	if in.HasResolutionNote {
		t.ResolutionNote = RedactPII(strings.TrimSpace(in.ResolutionNote))
	}
	if in.UpdatedAt.IsZero() {
		t.UpdatedAt = time.Now().UTC()
	} else {
		t.UpdatedAt = in.UpdatedAt.UTC()
	}
	if in.FirstResponseAt != nil && t.FirstResponseAt == nil {
		ts := in.FirstResponseAt.UTC()
		t.FirstResponseAt = &ts
	}
	if in.ClearClosedAt || (targetStatus == "in_progress" && t.ClosedAt != nil) {
		t.ClosedAt = nil
	} else if in.ClosedAt != nil {
		ts := in.ClosedAt.UTC()
		t.ClosedAt = &ts
	} else if targetStatus == "resolved" || targetStatus == "closed" {
		ts := t.UpdatedAt.UTC()
		t.ClosedAt = &ts
	}

	actorID := strings.TrimSpace(in.ActorID)
	if actorID == "" {
		actorID = strings.TrimSpace(in.AutoClaimActorID)
	}
	var toEnqueue []OutboxEvent
	if strings.TrimSpace(t.AssignedTo) != "" && strings.TrimSpace(t.AssignedTo) != prevAssignedTo {
		ev, err := buildHandoffOutboxEvent(ctx, EventHandoffAssigned, t, actorID, t.UpdatedAt)
		if err != nil {
			return nil, err
		}
		toEnqueue = append(toEnqueue, ev)
	}
	newStatus := strings.ToLower(strings.TrimSpace(t.Status))
	if (newStatus == "resolved" || newStatus == "closed") && newStatus != curStatus {
		ev, err := buildHandoffOutboxEvent(ctx, EventHandoffClosed, t, actorID, t.UpdatedAt)
		if err != nil {
			return nil, err
		}
		toEnqueue = append(toEnqueue, ev)
	}

	m.handoffs[id] = t
	for _, ev := range toEnqueue {
		m.enqueueOutboxLocked(ev)
	}
	cp := cloneHandoffTicket(t)
	return &cp, nil
}

func cloneHandoffTicket(t HandoffTicket) HandoffTicket {
	cp := t
	if t.FirstResponseAt != nil {
		ts := t.FirstResponseAt.UTC()
		cp.FirstResponseAt = &ts
	}
	if t.ClosedAt != nil {
		ts := t.ClosedAt.UTC()
		cp.ClosedAt = &ts
	}
	return cp
}

func containsStatus(allowed []string, cur string) bool {
	for _, s := range allowed {
		if strings.EqualFold(strings.TrimSpace(s), cur) {
			return true
		}
	}
	return false
}

func (m *MemoryStore) GetShopAssistantSettings(_ context.Context, shopID string) (ShopAssistantSettings, error) {
	shopID = strings.TrimSpace(shopID)
	m.mu.RLock()
	defer m.mu.RUnlock()
	if s, ok := m.shopSettings[shopID]; ok {
		return s, nil
	}
	return ShopAssistantSettings{
		ShopID:              shopID,
		SuggestReplyEnabled: true,
	}, nil
}

func (m *MemoryStore) UpsertShopAssistantSettings(_ context.Context, settings ShopAssistantSettings) (ShopAssistantSettings, error) {
	settings.ShopID = strings.TrimSpace(settings.ShopID)
	if settings.UpdatedAt.IsZero() {
		settings.UpdatedAt = time.Now().UTC()
	} else {
		settings.UpdatedAt = settings.UpdatedAt.UTC()
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	m.shopSettings[settings.ShopID] = settings
	return settings, nil
}

func (m *MemoryStore) SaveReplySuggestion(_ context.Context, rec ReplySuggestionRecord) error {
	if rec.ID == "" {
		rec.ID = uuid.NewString()
	}
	if rec.CreatedAt.IsZero() {
		rec.CreatedAt = time.Now().UTC()
	} else {
		rec.CreatedAt = rec.CreatedAt.UTC()
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	m.replySuggestions[rec.ID] = cloneReplySuggestionRecord(rec)
	return nil
}

func (m *MemoryStore) RecordReplySuggestionOutcome(_ context.Context, id, shopID, outcome, selectedOptionID string, decidedAt time.Time) (ReplySuggestionRecord, bool, error) {
	id = strings.TrimSpace(id)
	shopID = strings.TrimSpace(shopID)
	m.mu.Lock()
	defer m.mu.Unlock()

	rec, ok := m.replySuggestions[id]
	if !ok {
		return ReplySuggestionRecord{}, false, ErrNotFound
	}
	if rec.ShopID != shopID {
		return ReplySuggestionRecord{}, false, ErrReplySuggestionOwnershipMismatch
	}
	if rec.Outcome != "" {
		return cloneReplySuggestionRecord(rec), true, nil
	}
	ts := decidedAt.UTC()
	if ts.IsZero() {
		ts = time.Now().UTC()
	}
	rec.Outcome = outcome
	rec.SelectedOptionID = selectedOptionID
	rec.DecidedAt = &ts
	m.replySuggestions[id] = rec
	return cloneReplySuggestionRecord(rec), false, nil
}

func (m *MemoryStore) GetReplySuggestionStats(_ context.Context, shopID string, since *time.Time) (ReplySuggestionStats, error) {
	shopID = strings.TrimSpace(shopID)
	m.mu.RLock()
	defer m.mu.RUnlock()

	stats := ReplySuggestionStats{ShopID: shopID}
	for _, rec := range m.replySuggestions {
		if rec.ShopID != shopID {
			continue
		}
		if since != nil && rec.CreatedAt.Before(since.UTC()) {
			continue
		}
		stats.TotalSuggestions++
		switch rec.Outcome {
		case "accepted":
			stats.AcceptedCount++
		case "edited":
			stats.EditedCount++
		case "dismissed":
			stats.DismissedCount++
		}
	}
	stats.AdoptionRatePct = computeAdoptionRatePct(stats.TotalSuggestions, stats.AcceptedCount, stats.EditedCount)
	return stats, nil
}

func cloneReplySuggestionRecord(rec ReplySuggestionRecord) ReplySuggestionRecord {
	cp := rec
	if rec.DecidedAt != nil {
		ts := rec.DecidedAt.UTC()
		cp.DecidedAt = &ts
	}
	return cp
}

func computeAdoptionRatePct(total, accepted, edited int64) float64 {
	if total <= 0 {
		return 0
	}
	return math.Round(float64(accepted+edited)*10000/float64(total)) / 100
}

func (m *MemoryStore) ListPolicyDocs(_ context.Context) ([]PolicyDoc, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()

	out := make([]PolicyDoc, 0, len(m.policyDocs))
	for _, doc := range m.policyDocs {
		out = append(out, doc)
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].Slug < out[j].Slug
	})
	return out, nil
}

func (m *MemoryStore) UpsertPolicyDoc(_ context.Context, doc PolicyDoc) (PolicyDoc, bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	slug := strings.ToLower(strings.TrimSpace(doc.Slug))
	now := doc.UpdatedAt.UTC()
	if now.IsZero() {
		now = time.Now().UTC()
	}
	existing, exists := m.policyDocs[slug]
	created := !exists
	createdAt := doc.CreatedAt.UTC()
	if exists {
		createdAt = existing.CreatedAt
	} else if createdAt.IsZero() {
		createdAt = now
	}
	saved := PolicyDoc{
		Slug:         slug,
		Title:        strings.TrimSpace(doc.Title),
		BodyMarkdown: strings.TrimSpace(doc.BodyMarkdown),
		UpdatedBy:    strings.TrimSpace(doc.UpdatedBy),
		CreatedAt:    createdAt,
		UpdatedAt:    now,
	}
	m.policyDocs[slug] = saved
	return saved, created, nil
}

func (m *MemoryStore) DeletePolicyDoc(_ context.Context, slug string) error {
	m.mu.Lock()
	defer m.mu.Unlock()

	slug = strings.ToLower(strings.TrimSpace(slug))
	if _, ok := m.policyDocs[slug]; !ok {
		return ErrNotFound
	}
	delete(m.policyDocs, slug)
	return nil
}

func (m *MemoryStore) SaveUsageLog(_ context.Context, log UsageLog) error {
	m.mu.Lock()
	defer m.mu.Unlock()

	if log.ID == "" {
		log.ID = uuid.NewString()
	}
	if log.CreatedAt.IsZero() {
		log.CreatedAt = time.Now().UTC()
	}
	m.usageLogs = append(m.usageLogs, log)
	return nil
}

func (m *MemoryStore) IsEventProcessed(_ context.Context, eventID string) (bool, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	_, exists := m.processedEvents[eventID]
	return exists, nil
}

func (m *MemoryStore) MarkEventProcessed(_ context.Context, eventID, _ string) (bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	if _, exists := m.processedEvents[eventID]; exists {
		return false, nil
	}
	m.processedEvents[eventID] = time.Now().UTC()
	return true, nil
}

func (m *MemoryStore) Ping(_ context.Context) error {
	return nil
}

// UsageLogs returns a snapshot of recorded usage logs (for tests and metrics verification).
func (m *MemoryStore) UsageLogs() []UsageLog {
	m.mu.RLock()
	defer m.mu.RUnlock()
	out := make([]UsageLog, len(m.usageLogs))
	copy(out, m.usageLogs)
	return out
}

// FeedbackEntries returns a snapshot of recorded feedback entries (for tests).
func (m *MemoryStore) FeedbackEntries() []Feedback {
	m.mu.RLock()
	defer m.mu.RUnlock()
	out := make([]Feedback, len(m.feedback))
	copy(out, m.feedback)
	return out
}
