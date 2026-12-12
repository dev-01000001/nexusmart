package service

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"strings"
	"sync"
	"testing"
	"time"

	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	"github.com/nexusmart/core/services/assistant/internal/config"
	"github.com/nexusmart/core/services/assistant/internal/guardrail"
	"github.com/nexusmart/core/services/assistant/internal/store"
	"github.com/nexusmart/core/services/assistant/internal/tools"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

type dynamicProductBannedRPC struct {
	productv1.ProductServiceClient
	mu    sync.Mutex
	calls int
	resp  *productv1.ListBannedKeywordsResponse
	err   error
}

func (f *dynamicProductBannedRPC) ListBannedKeywords(_ context.Context, _ *productv1.ListBannedKeywordsRequest, _ ...grpc.CallOption) (*productv1.ListBannedKeywordsResponse, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls++
	if f.err != nil {
		return nil, f.err
	}
	return f.resp, nil
}

func (f *dynamicProductBannedRPC) setResult(resp *productv1.ListBannedKeywordsResponse, err error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.resp = resp
	f.err = err
}

func (f *dynamicProductBannedRPC) callCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.calls
}

func TestFollowup4_BannedKeywordCacheTTLIs60Seconds(t *testing.T) {
	if bannedKeywordCacheTTL != 60*time.Second {
		t.Fatalf("bannedKeywordCacheTTL = %v, want 60s", bannedKeywordCacheTTL)
	}
}

func TestFollowup4_ProfileSaveFailsClosedWhenBannedKeywordCheckUnavailable(t *testing.T) {
	const wantMsg = "Chưa kiểm tra được nội dung. Vui lòng thử lại sau."
	const secretSellerText = "Lời chào bí mật của người bán không được in vào log"

	cases := []struct {
		name         string
		signer       ServiceTokenSigner
		rpcErr       error
		wantGRPCCode string
	}{
		{
			name:         "missing signer",
			signer:       nil,
			rpcErr:       nil,
			wantGRPCCode: "",
		},
		{
			name:         "PermissionDenied",
			signer:       fakeTokenSigner{},
			rpcErr:       status.Error(codes.PermissionDenied, "service not allowlisted"),
			wantGRPCCode: codes.PermissionDenied.String(),
		},
		{
			name:         "Unauthenticated",
			signer:       fakeTokenSigner{},
			rpcErr:       status.Error(codes.Unauthenticated, "invalid service jwt"),
			wantGRPCCode: codes.Unauthenticated.String(),
		},
		{
			name:         "Unavailable",
			signer:       fakeTokenSigner{},
			rpcErr:       status.Error(codes.Unavailable, "product service down"),
			wantGRPCCode: codes.Unavailable.String(),
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			ctx := context.Background()
			st := store.NewMemoryStore()
			cc := tools.CallContext{
				UserID:       "seller-k6",
				UserRole:     "seller",
				SellerShopID: "shop-k6",
				RawBearer:    "Bearer seller-jwt",
			}

			// Seed an existing clean profile so we prove the failed save does NOT overwrite it.
			existing, _, err := st.ReplaceShopAssistantProfile(ctx, store.ShopAssistantProfile{
				ShopID:      "shop-k6",
				Enabled:     true,
				DisplayName: "Hồ sơ cũ",
				Greeting:    "Lời chào cũ",
				Tone:        "formal",
				UpdatedAt:   time.Now().UTC(),
			}, nil)
			if err != nil {
				t.Fatalf("seed profile: %v", err)
			}

			var logBuf bytes.Buffer
			logger := slog.New(slog.NewJSONHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelDebug}))

			bkClient := NewGRPCBannedKeywordClientWithClient(
				&fakeProductBannedRPC{err: tc.rpcErr},
				tc.signer,
				logger,
			)

			// Direct CheckBlocked must fail closed with ErrBannedKeywordCheckUnavailable.
			blocked, terms, checkErr := bkClient.CheckBlocked(ctx, secretSellerText)
			if blocked || len(terms) != 0 {
				t.Fatalf("expected blocked=false terms=nil on error, got blocked=%v terms=%v", blocked, terms)
			}
			if !errors.Is(checkErr, ErrBannedKeywordCheckUnavailable) {
				t.Fatalf("CheckBlocked err = %v, want errors.Is(ErrBannedKeywordCheckUnavailable)", checkErr)
			}

			svc := New(Deps{
				Config:         config.Load(),
				Guardrail:      guardrail.New(),
				BannedKeywords: bkClient,
				Store:          st,
				Logger:         logger,
			})

			saved, err := svc.UpdateAssistantProfile(ctx, cc, UpdateAssistantProfileInput{
				Enabled:     true,
				DisplayName: "Hồ sơ mới",
				Greeting:    secretSellerText,
				Tone:        "friendly",
			})
			if saved != nil {
				t.Fatalf("expected nil profile when check unavailable, got %+v", saved)
			}
			if !errors.Is(err, ErrUnavailable) {
				t.Fatalf("UpdateAssistantProfile err = %v, want errors.Is(ErrUnavailable)", err)
			}
			if ErrorCode(err) != "MODERATION_UNAVAILABLE" {
				t.Fatalf("ErrorCode(err) = %q, want %q", ErrorCode(err), "MODERATION_UNAVAILABLE")
			}
			if err.Error() != wantMsg {
				t.Fatalf("err.Error() = %q, want %q", err.Error(), wantMsg)
			}

			// Verify store still holds the original profile untouched (save did NOT persist).
			gotProf, _, getErr := st.GetShopAssistantProfile(ctx, "shop-k6")
			if getErr != nil {
				t.Fatalf("GetShopAssistantProfile after failed save: err=%v", getErr)
			}
			if gotProf.DisplayName != existing.DisplayName || gotProf.Greeting != existing.Greeting || gotProf.Tone != existing.Tone {
				t.Fatalf("profile MUST NOT be saved on moderation error: got %+v, want %+v", gotProf, existing)
			}

			// Verify ERROR log emitted, includes grpc_code when applicable, and NEVER logs seller text.
			logs := logBuf.String()
			if !strings.Contains(logs, `"level":"ERROR"`) {
				t.Fatalf("expected ERROR log on moderation failure, got: %s", logs)
			}
			if tc.wantGRPCCode != "" && !strings.Contains(logs, `"grpc_code":"`+tc.wantGRPCCode+`"`) {
				t.Fatalf("expected grpc_code=%q in ERROR log, got: %s", tc.wantGRPCCode, logs)
			}
			if strings.Contains(logs, secretSellerText) {
				t.Fatalf("log leaked seller-authored text: %s", logs)
			}
		})
	}
}

func TestFollowup4_BannedKeywordCacheStaleRulesOnRefreshFailure(t *testing.T) {
	ctx := context.Background()
	cc := tools.CallContext{
		UserID:       "seller-cache",
		UserRole:     "seller",
		SellerShopID: "shop-cache",
		RawBearer:    "Bearer seller-jwt",
	}

	makeSeededClient := func(nowPtr *time.Time) (*GRPCBannedKeywordClient, *dynamicProductBannedRPC) {
		rpc := &dynamicProductBannedRPC{
			resp: &productv1.ListBannedKeywordsResponse{
				Keywords: []*productv1.BannedKeyword{
					{
						Id:       "kw-old",
						Term:     "từ cấm cũ",
						Action:   productv1.BannedKeywordAction_BANNED_KEYWORD_ACTION_BLOCK,
						IsActive: true,
					},
				},
				Total: 1,
			},
		}
		var buf bytes.Buffer
		bk := NewGRPCBannedKeywordClientWithClient(rpc, fakeTokenSigner{}, slog.New(slog.NewJSONHandler(&buf, nil)))
		bk.nowFn = func() time.Time { return *nowPtr }
		return bk, rpc
	}

	t.Run("fresh cache and failed refresh still block matching text with cached rule", func(t *testing.T) {
		now := time.Date(2026, 12, 13, 10, 0, 0, 0, time.UTC)
		bk, rpc := makeSeededClient(&now)
		st := store.NewMemoryStore()
		svc := New(Deps{
			Config:         config.Load(),
			Guardrail:      guardrail.New(),
			BannedKeywords: bk,
			Store:          st,
		})

		// Warm cache at t=0 via a clean save.
		if _, err := svc.UpdateAssistantProfile(ctx, cc, UpdateAssistantProfileInput{
			Enabled:  true,
			Greeting: "Chào bạn đến cửa hàng.",
			Tone:     "formal",
		}); err != nil {
			t.Fatalf("initial clean save: %v", err)
		}
		if rpc.callCount() != 1 {
			t.Fatalf("expected 1 RPC call to warm cache, got %d", rpc.callCount())
		}

		// At t+30s (within 60s TTL), cache is fresh: no RPC call, blocks old rule.
		now = now.Add(30 * time.Second)
		rpc.setResult(nil, status.Error(codes.Unavailable, "product down"))
		_, err := svc.UpdateAssistantProfile(ctx, cc, UpdateAssistantProfileInput{
			Enabled:  true,
			Greeting: "Cửa hàng có bán từ cấm cũ.",
			Tone:     "formal",
		})
		if !errors.Is(err, ErrInvalidArgument) || !strings.HasPrefix(err.Error(), "greeting: ") {
			t.Fatalf("fresh cache should reject with ErrInvalidArgument greeting prefix, got %v", err)
		}
		if rpc.callCount() != 1 {
			t.Fatalf("fresh cache must not hit RPC before 60s TTL, got %d calls", rpc.callCount())
		}

		// At t+61s (past 60s TTL), refresh fails -> falls back to stale rules and still blocks old rule.
		now = now.Add(31 * time.Second)
		_, err = svc.UpdateAssistantProfile(ctx, cc, UpdateAssistantProfileInput{
			Enabled:  true,
			Greeting: "Lời chào chứa từ cấm cũ nhé.",
			Tone:     "formal",
		})
		if !errors.Is(err, ErrInvalidArgument) || !strings.HasPrefix(err.Error(), "greeting: ") {
			t.Fatalf("stale cache after failed refresh must still block old rule, got %v", err)
		}
		if rpc.callCount() < 2 {
			t.Fatalf("expected refresh attempt after 60s TTL, got %d calls", rpc.callCount())
		}
	})

	t.Run("warm cache with failed refresh uses stale rules and does not falsely block clean text", func(t *testing.T) {
		now := time.Date(2026, 12, 13, 11, 0, 0, 0, time.UTC)
		bk, rpc := makeSeededClient(&now)
		st := store.NewMemoryStore()
		svc := New(Deps{
			Config:         config.Load(),
			Guardrail:      guardrail.New(),
			BannedKeywords: bk,
			Store:          st,
		})

		// Warm cache at t=0.
		if _, err := svc.UpdateAssistantProfile(ctx, cc, UpdateAssistantProfileInput{
			Enabled:  true,
			Greeting: "Xin chào quý khách.",
			Tone:     "formal",
		}); err != nil {
			t.Fatalf("initial clean save: %v", err)
		}

		// Expire cache (t+61s) and make refresh fail with Unavailable.
		now = now.Add(61 * time.Second)
		rpc.setResult(nil, status.Error(codes.Unavailable, "product temporarily restarting"))

		// Clean profile save must succeed using stale rules without returning MODERATION_UNAVAILABLE.
		saved, err := svc.UpdateAssistantProfile(ctx, cc, UpdateAssistantProfileInput{
			Enabled:     true,
			DisplayName: "Trợ lý sạch",
			Greeting:    "Chào bạn, cửa hàng hỗ trợ tư vấn sản phẩm.",
			Tone:        "friendly",
		})
		if err != nil {
			t.Fatalf("clean save with stale cache during refresh failure must succeed, got %v", err)
		}
		if saved == nil || saved.DisplayName != "Trợ lý sạch" {
			t.Fatalf("expected updated clean profile saved, got %+v", saved)
		}
		if rpc.callCount() < 2 {
			t.Fatalf("expected refresh attempt after TTL expiry, got %d calls", rpc.callCount())
		}
	})
}

func TestFollowup4b_HyphenatedRareKeywordMatchesGreetingAndKnowledgeAnswer(t *testing.T) {
	ctx := context.Background()
	cc := tools.CallContext{
		UserID:       "seller-a4b",
		UserRole:     "seller",
		SellerShopID: "shop-a4b",
		RawBearer:    "Bearer seller-jwt",
	}
	const rareTerm = "nmtestblk-ghijkabcd"
	rpc := &dynamicProductBannedRPC{
		resp: &productv1.ListBannedKeywordsResponse{
			Keywords: []*productv1.BannedKeyword{
				{
					Id:       "kw-rare",
					Term:     rareTerm,
					Action:   productv1.BannedKeywordAction_BANNED_KEYWORD_ACTION_BLOCK,
					IsActive: true,
				},
			},
			Total: 1,
		},
	}
	bk := NewGRPCBannedKeywordClientWithClient(rpc, fakeTokenSigner{}, slog.Default())
	svc := New(Deps{
		Config:         config.Load(),
		Guardrail:      guardrail.New(),
		BannedKeywords: bk,
		Store:          store.NewMemoryStore(),
	})

	// Must block inside greeting with exact field prefix and term.
	_, err := svc.UpdateAssistantProfile(ctx, cc, UpdateAssistantProfileInput{
		Enabled:  true,
		Greeting: "Chào bạn, cửa hàng giới thiệu " + rareTerm + " mới về.",
		Tone:     "formal",
	})
	if !errors.Is(err, ErrInvalidArgument) || !strings.HasPrefix(err.Error(), "greeting: ") || !strings.Contains(err.Error(), rareTerm) {
		t.Fatalf("greeting with hyphenated rare keyword must be blocked with field+term, got %v", err)
	}

	// Must block inside knowledge[0].answer with exact field prefix and term.
	_, err = svc.UpdateAssistantProfile(ctx, cc, UpdateAssistantProfileInput{
		Enabled:  true,
		Greeting: "Chào bạn đến cửa hàng.",
		Tone:     "formal",
		Knowledge: []ShopKnowledgeItemRecord{
			{
				Category: "other",
				Question: "Cửa hàng có ưu đãi gì không?",
				Answer:   "Liên hệ để nhận " + rareTerm + " ngay hôm nay.",
				Enabled:  true,
			},
		},
	})
	if !errors.Is(err, ErrInvalidArgument) || !strings.HasPrefix(err.Error(), "knowledge[0].answer: ") || !strings.Contains(err.Error(), rareTerm) {
		t.Fatalf("knowledge[0].answer with hyphenated rare keyword must be blocked with field+term, got %v", err)
	}
}
