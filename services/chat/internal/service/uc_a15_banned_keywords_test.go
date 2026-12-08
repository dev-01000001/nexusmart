package service

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"strings"
	"testing"

	"github.com/nexusmart/core/services/chat/internal/hub"
	chatmetrics "github.com/nexusmart/core/services/chat/internal/metrics"
	"github.com/nexusmart/core/services/chat/internal/store"
	"github.com/nexusmart/core/services/chat/internal/validator"
	"github.com/prometheus/client_golang/prometheus"
)

func counterValue(t *testing.T, reg *prometheus.Registry, metricName, labelName, labelValue string) float64 {
	t.Helper()
	fams, err := reg.Gather()
	if err != nil {
		t.Fatalf("gather metrics: %v", err)
	}
	for _, fam := range fams {
		if fam.GetName() != metricName {
			continue
		}
		for _, m := range fam.GetMetric() {
			for _, lp := range m.GetLabel() {
				if lp.GetName() == labelName && lp.GetValue() == labelValue {
					return m.GetCounter().GetValue()
				}
			}
		}
	}
	return 0
}

type stubBannedChecker struct {
	blocked     bool
	reviewMatch bool
	err         error
	calls       int
	lastTxt     string
}

func (s *stubBannedChecker) CheckBannedKeyword(_ context.Context, text string) (bool, bool, error) {
	s.calls++
	s.lastTxt = text
	if s.err != nil {
		return false, false, s.err
	}
	return s.blocked, s.reviewMatch, nil
}

func TestSendMessage_UCA15_BannedKeywordsAndFailOpen(t *testing.T) {
	ctx := context.Background()
	st := store.NewMemStore()
	h := hub.New(nil, "inst-uca15", nil, nil)
	reg := prometheus.NewRegistry()
	cm := chatmetrics.New(reg)
	var logBuf bytes.Buffer
	log := slog.New(slog.NewJSONHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelInfo}))
	imgVal := validator.NewImageValidator(validator.ImageValidatorConfig{Mode: validator.ModeMetadata})

	checker := &stubBannedChecker{}
	svc := NewChatService(st, h, nil, imgVal, log,
		WithMetrics(cm),
		WithBannedKeywordChecker(checker),
		WithOutboxEnabled(false),
	)

	buyer := makeClaims("buyer-a15", "buyer", "")
	conv, _, _, err := svc.CreateOrGetConversation(ctx, buyer, "shop-a15", "shop.nexusmart.localhost", "")
	if err != nil {
		t.Fatalf("CreateOrGetConversation: %v", err)
	}

	// 1. BLOCK keyword in TEXT message -> rejected with ErrBannedContent, not persisted, metric incremented, body not logged.
	checker.blocked = true
	checker.reviewMatch = false
	checker.err = nil
	secretBody := "Shop có bán hàng giả siêu cấp không"
	if _, err := svc.SendMessage(ctx, buyer, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindText,
		Body:           secretBody,
	}); !errors.Is(err, ErrBannedContent) {
		t.Fatalf("SendMessage(banned text): want ErrBannedContent, got %v", err)
	}
	if !strings.HasPrefix(ErrBannedContent.Error(), "BANNED_CONTENT:") {
		t.Fatalf("ErrBannedContent must start with BANNED_CONTENT:, got %q", ErrBannedContent.Error())
	}
	if strings.Contains(logBuf.String(), secretBody) {
		t.Fatalf("log must not contain raw message body PII: %s", logBuf.String())
	}
	if got := counterValue(t, reg, "chat_banned_keyword_checks_total", "result", "blocked"); got != 1 {
		t.Fatalf("blocked metric = %v, want 1", got)
	}
	// Verify rejected message was NOT persisted.
	_, listed, err := svc.ListMessages(ctx, buyer, conv.ID, "", "", 20)
	if err != nil || len(listed.Messages) != 0 {
		t.Fatalf("blocked message must not be persisted: len=%d err=%v", len(listed.Messages), err)
	}

	// 2. REVIEW-only keyword -> allowed (chat has no pending review queue), increments review_match metric, never logs raw body.
	logBuf.Reset()
	checker.blocked = false
	checker.reviewMatch = true
	checker.err = nil
	reviewBody := "Cam kết 100% hàng tự làm"
	outReview, err := svc.SendMessage(ctx, buyer, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindText,
		Body:           reviewBody,
	})
	if err != nil || outReview.Message.ID == "" {
		t.Fatalf("REVIEW keyword must not block chat message: out=%+v err=%v", outReview, err)
	}
	if got := counterValue(t, reg, "chat_banned_keyword_checks_total", "result", "review_match"); got != 1 {
		t.Fatalf("review_match metric = %v, want 1", got)
	}
	if strings.Contains(logBuf.String(), reviewBody) {
		t.Fatalf("REVIEW match must not log raw message body: %s", logBuf.String())
	}

	// 3. CreateOrGetConversation initial_message also blocks on BLOCK keyword (even if REVIEW also matched).
	checker.blocked = true
	checker.reviewMatch = true
	checker.err = nil
	if _, _, _, err := svc.CreateOrGetConversation(ctx, buyer, "shop-a15", "shop.nexusmart.localhost", "hàng giả"); !errors.Is(err, ErrBannedContent) {
		t.Fatalf("CreateOrGetConversation(banned initial_message): want ErrBannedContent, got %v", err)
	}

	// 4. Clean TEXT message passes and increments allowed metric.
	checker.blocked = false
	checker.reviewMatch = false
	checker.err = nil
	outOK, err := svc.SendMessage(ctx, buyer, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindText,
		Body:           "Shop ơi áo này còn size M không?",
	})
	if err != nil || outOK.Message.ID == "" {
		t.Fatalf("clean text message failed: out=%+v err=%v", outOK, err)
	}
	if got := counterValue(t, reg, "chat_banned_keyword_checks_total", "result", "allowed"); got != 1 {
		t.Fatalf("allowed metric = %v, want 1", got)
	}

	// 5. Product service error -> fail-open with Warn log + fail_open metric; message is sent.
	logBuf.Reset()
	checker.blocked = true
	checker.reviewMatch = false
	checker.err = errors.New("product grpc unavailable")
	outFailOpen, err := svc.SendMessage(ctx, buyer, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindText,
		Body:           "Tin nhắn khi product gặp sự cố",
	})
	if err != nil || outFailOpen.Message.ID == "" {
		t.Fatalf("expected fail-open when product unavailable, got out=%+v err=%v", outFailOpen, err)
	}
	if got := counterValue(t, reg, "chat_banned_keyword_checks_total", "result", "fail_open"); got != 1 {
		t.Fatalf("fail_open metric = %v, want 1", got)
	}
	if !strings.Contains(logBuf.String(), "failing open") {
		t.Fatalf("expected warn log on fail-open, got %s", logBuf.String())
	}

	// 5. Non-TEXT kind (IMAGE) does not invoke banned keyword checker.
	callsBeforeImage := checker.calls
	if _, err := svc.SendMessage(ctx, buyer, SendMessageInput{
		ConversationID: conv.ID,
		Kind:           store.KindImage,
		Body:           "https://cdn.example.com/item.jpg",
		Metadata:       map[string]any{"content_type": "image/jpeg", "size_bytes": 2048},
	}); err != nil {
		t.Fatalf("SendMessage(image) failed: %v", err)
	}
	if checker.calls != callsBeforeImage {
		t.Fatalf("image message should not invoke TEXT banned keyword checker: before=%d after=%d", callsBeforeImage, checker.calls)
	}
}
