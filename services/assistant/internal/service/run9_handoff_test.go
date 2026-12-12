package service

import (
	"context"
	"net/http"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/google/uuid"
	"github.com/nexusmart/core/services/assistant/internal/config"
	"github.com/nexusmart/core/services/assistant/internal/guardrail"
	"github.com/nexusmart/core/services/assistant/internal/llm"
	"github.com/nexusmart/core/services/assistant/internal/resilience"
	"github.com/nexusmart/core/services/assistant/internal/store"
	"github.com/nexusmart/core/services/assistant/internal/tools"
	"github.com/redis/go-redis/v9"
)

type slowCountingChatGW struct {
	qaBuyer306FakeGW
	delay      time.Duration
	atomicCall atomic.Int32
}

func (g *slowCountingChatGW) CreateChatConversation(ctx context.Context, rawBearer, shopID string) (map[string]any, error) {
	if g.delay > 0 {
		select {
		case <-time.After(g.delay):
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
	g.atomicCall.Add(1)
	if g.createErr != nil {
		return nil, g.createErr
	}
	return map[string]any{"conversation": map[string]any{"id": g.chatConvID}}, nil
}

func (g *slowCountingChatGW) CreateChatConversationWithMessage(ctx context.Context, rawBearer, shopID, body string) (map[string]any, error) {
	return g.CreateChatConversation(ctx, rawBearer, shopID)
}

func TestRun9Item4_HandoffQueuedOfflineNeverReturnsAIConversationID(t *testing.T) {
	const shopID = "shop-bach-dang"
	aiConvID := uuid.NewString()
	vnLoc := time.FixedZone("ICT", 7*3600)
	now := time.Date(2026, 12, 2, 14, 0, 0, 0, vnLoc)

	memStore := store.NewMemoryStore()
	if _, err := memStore.EnsureConversation(context.Background(), store.Conversation{
		ID:        aiConvID,
		UserID:    "buyer-r9-4",
		ShopID:    shopID,
		CreatedAt: now.UTC(),
	}); err != nil {
		t.Fatalf("EnsureConversation: %v", err)
	}

	gw := &qaBuyer306FakeGW{createErr: &resilience.HTTPStatusError{StatusCode: http.StatusServiceUnavailable, Body: "chat down"}}
	reg := tools.NewRegistry(nil, nil, gw, guardrail.New(), nil)
	svc := New(Deps{
		Config:    config.Load(),
		LLM:       llm.NewMockProvider(380, 1900),
		Guardrail: guardrail.New(),
		Tools:     reg,
		Store:     memStore,
		Now:       func() time.Time { return now },
	})

	cc := tools.CallContext{UserID: "buyer-r9-4", UserRole: "buyer", ShopID: shopID, RawBearer: "Bearer tok-4"}
	first, err := svc.Handoff(context.Background(), cc, HandoffRequest{
		ShopID:         shopID,
		ConversationID: aiConvID,
		Reason:         "Tôi cần gặp nhân viên",
	})
	if err != nil {
		t.Fatalf("first Handoff: %v", err)
	}
	if first.Status != "queued_offline" {
		t.Fatalf("first.Status = %q, want queued_offline", first.Status)
	}
	if first.ConversationID != "" || first.ChatConversationID != "" {
		t.Fatalf("queued_offline must return empty conversation_id (never AI conv %q), got conv=%q chat=%q",
			aiConvID, first.ConversationID, first.ChatConversationID)
	}

	// Second call within 10m hits dedup branch — must STILL return empty ConversationID.
	now = now.Add(2 * time.Minute)
	second, err := svc.Handoff(context.Background(), cc, HandoffRequest{
		ShopID:         shopID,
		ConversationID: aiConvID,
		Reason:         "Bấm lại nút gặp nhân viên",
	})
	if err != nil {
		t.Fatalf("dedup Handoff: %v", err)
	}
	if second.TicketID != first.TicketID {
		t.Fatalf("expected dedup reuse of ticket %q, got %q", first.TicketID, second.TicketID)
	}
	if second.ConversationID != "" || second.ChatConversationID != "" {
		t.Fatalf("dedup queued_offline must return empty conversation_id, got conv=%q chat=%q",
			second.ConversationID, second.ChatConversationID)
	}
	if gw.createCalls != 1 {
		t.Fatalf("dedup must not call chat gateway again, got %d calls", gw.createCalls)
	}

	// Audit ticket still keeps the owned AI conversation_id internally.
	saved, err := memStore.FindRecentOpenHandoffTicket(context.Background(), "buyer-r9-4", shopID, now.Add(-time.Hour).UTC())
	if err != nil || saved == nil || saved.ConversationID != aiConvID {
		t.Fatalf("expected saved ticket audit ConversationID=%q, got %+v err=%v", aiConvID, saved, err)
	}
}

func TestRun9Item5_HandoffMaxOncePerTurnCachesErrors(t *testing.T) {
	vnLoc := time.FixedZone("ICT", 7*3600)
	now := time.Date(2026, 12, 2, 14, 0, 0, 0, vnLoc)

	t.Run("caches handoff_to_agent error across repeated tool calls in same turn with zero chat/summary side effects", func(t *testing.T) {
		gw := &qaBuyer306FakeGW{createErr: &resilience.HTTPStatusError{StatusCode: http.StatusForbidden, Body: "blocked"}}
		memStore := store.NewMemoryStore()
		reg := tools.NewRegistry(nil, nil, gw, guardrail.New(), nil)

		var execCalls int
		countingTools := &fakeTools{
			execFn: func(ctx context.Context, cc tools.CallContext, name string, args map[string]any) tools.Result {
				if name == tools.ToolHandoffToAgent {
					execCalls++
				}
				return reg.Execute(ctx, cc, name, args)
			},
		}

		var round int
		fl := &fakeLLM{
			streamFn: func(_ context.Context, _ llm.ChatRequest, onEvent func(llm.StreamEvent) error) (llm.Usage, error) {
				round++
				switch round {
				case 1:
					_ = onEvent(llm.StreamEvent{Type: llm.EventToolCall, ToolCall: &llm.ToolCall{ID: "tc-err-1", Name: tools.ToolHandoffToAgent, Arguments: map[string]any{}}})
					_ = onEvent(llm.StreamEvent{Type: llm.EventToolCall, ToolCall: &llm.ToolCall{ID: "tc-err-2", Name: tools.ToolHandoffToAgent, Arguments: map[string]any{}}})
				case 2:
					_ = onEvent(llm.StreamEvent{Type: llm.EventToolCall, ToolCall: &llm.ToolCall{ID: "tc-err-3", Name: tools.ToolHandoffToAgent, Arguments: map[string]any{}}})
				default:
					_ = onEvent(llm.StreamEvent{Type: llm.EventToken, Text: "Không thể chuyển tiếp lúc này."})
				}
				return llm.Usage{InputTokens: 10, OutputTokens: 10, TotalTokens: 20}, nil
			},
			completeFn: func(_ context.Context, _ llm.CompleteRequest) (llm.CompleteResponse, error) {
				return llm.CompleteResponse{Text: "Tóm tắt", Usage: llm.Usage{TotalTokens: 10}}, nil
			},
		}

		cfg := config.Load()
		cfg.CacheTTL = 0
		svc := New(Deps{
			Config:    cfg,
			LLM:       fl,
			Guardrail: guardrail.New(),
			Tools:     countingTools,
			Store:     memStore,
			Now:       func() time.Time { return now },
		})

		var results []ToolResultEventData
		// Missing ShopID triggers deterministic tool error cached across all 3 calls in the turn.
		err := svc.StreamChat(context.Background(), tools.CallContext{
			UserID:    "buyer-r9-5",
			UserRole:  "buyer",
			ShopID:    "",
			RawBearer: "Bearer tok-5",
		}, ChatRequest{
			Messages: []ChatMessage{{Role: "user", Content: "Tôi cần gặp nhân viên"}},
		}, func(ev SSEEvent) error {
			if ev.Type == "tool_result" {
				if tr, ok := ev.Data.(ToolResultEventData); ok && tr.Name == tools.ToolHandoffToAgent {
					results = append(results, tr)
				}
			}
			return nil
		})
		if err != nil {
			t.Fatalf("StreamChat: %v", err)
		}
		if len(results) != 3 {
			t.Fatalf("expected 3 tool_result events, got %d", len(results))
		}
		if execCalls != 1 {
			t.Fatalf("handoff_to_agent must be executed AT MOST ONCE per turn even on error, got %d", execCalls)
		}
		if gw.createCalls != 0 {
			t.Fatalf("v-10: handoff_to_agent in chat must NEVER call chat gateway, got %d", gw.createCalls)
		}
		if fl.completeCalls != 0 {
			t.Fatalf("v-10: handoff_to_agent in chat must NEVER call summarizeForHandoff, got %d", fl.completeCalls)
		}
		for i, r := range results {
			if r.OK {
				t.Errorf("call %d expected OK=false, got %+v", i, r)
			}
			if r.Error != results[0].Error {
				t.Errorf("call %d error=%q != first error=%q", i, r.Error, results[0].Error)
			}
		}
	})
}

func TestRun9Item6a_DedupReconcilesAfterHoursTicketStatusInBusinessHours(t *testing.T) {
	const (
		shopID     = "shop-bach-dang"
		chatConvID = "5ac8378c-16d9-4567-9902-89af6c884e4d"
	)
	vnLoc := time.FixedZone("ICT", 7*3600)
	// 07:55 VN (5 minutes before 08:00 business hours start).
	now := time.Date(2026, 12, 2, 7, 55, 0, 0, vnLoc)

	gw := &qaBuyer306FakeGW{chatConvID: chatConvID}
	memStore := store.NewMemoryStore()
	reg := tools.NewRegistry(nil, nil, gw, guardrail.New(), nil)
	svc := New(Deps{
		Config:    config.Load(),
		LLM:       llm.NewMockProvider(380, 1900),
		Guardrail: guardrail.New(),
		Tools:     reg,
		Store:     memStore,
		Now:       func() time.Time { return now },
	})

	cc := tools.CallContext{UserID: "buyer-r9-6a", UserRole: "buyer", ShopID: shopID, RawBearer: "Bearer tok-6a"}
	afterHours, err := svc.Handoff(context.Background(), cc, HandoffRequest{
		ShopID: shopID,
		Reason: "Cần hỗ trợ lúc 7:55",
	})
	if err != nil {
		t.Fatalf("07:55 Handoff: %v", err)
	}
	if !afterHours.WithinBusinessHours || afterHours.Status != "connected" || afterHours.ConversationID != chatConvID || afterHours.EstimatedResponse != "" {
		t.Fatalf("07:55 unexpected result (L2 healthy chat always connected): %+v", afterHours)
	}

	// 08:01 VN (6 minutes later, inside business hours, within 10m dedup window).
	now = time.Date(2026, 12, 2, 8, 1, 0, 0, vnLoc)
	inHours, err := svc.Handoff(context.Background(), cc, HandoffRequest{
		ShopID: shopID,
		Reason: "Cần hỗ trợ lúc 8:01",
	})
	if err != nil {
		t.Fatalf("08:01 dedup Handoff: %v", err)
	}
	if inHours.TicketID != afterHours.TicketID {
		t.Fatalf("expected dedup ticket %q, got %q", afterHours.TicketID, inHours.TicketID)
	}
	if !inHours.WithinBusinessHours {
		t.Fatalf("08:01 expected WithinBusinessHours=true, got %+v", inHours)
	}
	if inHours.Status == "queued_offline" || inHours.Status != "connected" {
		t.Fatalf("08:01 dedup with real chat room must return status=connected (not queued_offline), got %+v", inHours)
	}
	if inHours.ConversationID != chatConvID {
		t.Fatalf("08:01 expected real chat conversation_id=%q, got %q", chatConvID, inHours.ConversationID)
	}
	if gw.createCalls != 1 {
		t.Fatalf("expected 1 gateway call across dedup, got %d", gw.createCalls)
	}
}

func TestRun9Item6b_ConcurrentHandoffSerializedByRedisLock(t *testing.T) {
	if got := NewRedisHandoffLocker(nil); got != nil {
		t.Fatalf("NewRedisHandoffLocker(nil) must return untyped nil interface, got %#v", got)
	}

	mr := miniredis.RunT(t)
	rdb := redis.NewClient(&redis.Options{Addr: mr.Addr()})
	t.Cleanup(func() { _ = rdb.Close() })

	locker := NewRedisHandoffLocker(rdb)

	// Verify owner-checked release: wrong token must NOT unlock another caller's lock.
	ctx := context.Background()
	tok, ok, err := locker.AcquireHandoffLock(ctx, "u-check", "s-check", 10*time.Second)
	if err != nil || !ok || tok == "" {
		t.Fatalf("AcquireHandoffLock: tok=%q ok=%v err=%v", tok, ok, err)
	}
	if _, ok2, err2 := locker.AcquireHandoffLock(ctx, "u-check", "s-check", 10*time.Second); err2 != nil || ok2 {
		t.Fatalf("second acquire while held must return ok=false, got ok=%v err=%v", ok2, err2)
	}
	if err := locker.ReleaseHandoffLock(ctx, "u-check", "s-check", "wrong-token"); err != nil {
		t.Fatalf("ReleaseHandoffLock wrong token: %v", err)
	}
	if _, ok3, err3 := locker.AcquireHandoffLock(ctx, "u-check", "s-check", 10*time.Second); err3 != nil || ok3 {
		t.Fatalf("wrong token must NOT release lock, got ok=%v err=%v", ok3, err3)
	}
	if err := locker.ReleaseHandoffLock(ctx, "u-check", "s-check", tok); err != nil {
		t.Fatalf("ReleaseHandoffLock owner token: %v", err)
	}

	// End-to-end concurrent Handoff race test: 2 simultaneous callers -> 1 gateway call, 1 ticket.
	const (
		shopID     = "shop-bach-dang"
		chatConvID = "5ac8378c-16d9-4567-9902-89af6c884e4d"
	)
	vnLoc := time.FixedZone("ICT", 7*3600)
	now := time.Date(2026, 12, 2, 14, 0, 0, 0, vnLoc)

	gw := &slowCountingChatGW{
		qaBuyer306FakeGW: qaBuyer306FakeGW{chatConvID: chatConvID},
		delay:            150 * time.Millisecond,
	}
	memStore := store.NewMemoryStore()
	reg := tools.NewRegistry(nil, nil, gw, guardrail.New(), nil)
	svc := New(Deps{
		Config:        config.Load(),
		LLM:           llm.NewMockProvider(380, 1900),
		Guardrail:     guardrail.New(),
		Tools:         reg,
		Store:         memStore,
		HandoffLocker: locker,
		Now:           func() time.Time { return now },
	})

	cc := tools.CallContext{UserID: "buyer-r9-6b", UserRole: "buyer", ShopID: shopID, RawBearer: "Bearer tok-6b"}
	startGate := make(chan struct{})
	var (
		wg      sync.WaitGroup
		results [2]*HandoffResult
		errs    [2]error
	)
	for i := 0; i < 2; i++ {
		idx := i
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-startGate
			results[idx], errs[idx] = svc.Handoff(ctx, cc, HandoffRequest{
				ShopID: shopID,
				Reason: "Tôi cần gặp nhân viên ngay",
			})
		}()
	}
	close(startGate)
	wg.Wait()

	for i := 0; i < 2; i++ {
		if errs[i] != nil || results[i] == nil {
			t.Fatalf("caller %d failed: res=%+v err=%v", i, results[i], errs[i])
		}
	}
	if results[0].TicketID != results[1].TicketID {
		t.Fatalf("concurrent callers created distinct tickets: %q vs %q", results[0].TicketID, results[1].TicketID)
	}
	if results[0].ConversationID != chatConvID || results[1].ConversationID != chatConvID {
		t.Fatalf("unexpected conversation IDs: %q, %q", results[0].ConversationID, results[1].ConversationID)
	}
	if calls := gw.atomicCall.Load(); calls != 1 {
		t.Fatalf("expected exactly 1 gateway CreateChatConversation call, got %d", calls)
	}
}

func TestRun9Item8_HandoffIgnoresNonUUIDConversationID(t *testing.T) {
	const (
		shopID     = "shop-bach-dang"
		chatConvID = "5ac8378c-16d9-4567-9902-89af6c884e4d"
	)
	vnLoc := time.FixedZone("ICT", 7*3600)
	now := time.Date(2026, 12, 2, 14, 0, 0, 0, vnLoc)

	gw := &qaBuyer306FakeGW{chatConvID: chatConvID}
	memStore := store.NewMemoryStore()
	reg := tools.NewRegistry(nil, nil, gw, guardrail.New(), nil)
	svc := New(Deps{
		Config:    config.Load(),
		LLM:       llm.NewMockProvider(380, 1900),
		Guardrail: guardrail.New(),
		Tools:     reg,
		Store:     memStore,
		Now:       func() time.Time { return now },
	})

	cc := tools.CallContext{UserID: "buyer-r9-8", UserRole: "buyer", ShopID: shopID, RawBearer: "Bearer tok-8"}
	res, err := svc.Handoff(context.Background(), cc, HandoffRequest{
		ShopID:         shopID,
		ConversationID: "chuoi-khong-phai-uuid",
		Reason:         "Tôi cần gặp nhân viên",
	})
	if err != nil {
		t.Fatalf("Handoff: %v", err)
	}
	if res.ConversationID != chatConvID {
		t.Fatalf("res.ConversationID = %q, want %q", res.ConversationID, chatConvID)
	}
	saved, err := memStore.FindRecentOpenHandoffTicket(context.Background(), "buyer-r9-8", shopID, now.Add(-time.Hour).UTC())
	if err != nil || saved == nil {
		t.Fatalf("FindRecentOpenHandoffTicket: saved=%+v err=%v", saved, err)
	}
	if saved.ConversationID != "" {
		t.Fatalf("non-UUID conversation_id must be cleared before saving ticket, got %q", saved.ConversationID)
	}
}
