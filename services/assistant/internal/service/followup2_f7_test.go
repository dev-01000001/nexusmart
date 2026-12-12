package service

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"strings"
	"testing"

	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	"github.com/nexusmart/core/services/assistant/internal/config"
	"github.com/nexusmart/core/services/assistant/internal/guardrail"
	"github.com/nexusmart/core/services/assistant/internal/llm"
	"github.com/nexusmart/core/services/assistant/internal/store"
	"github.com/nexusmart/core/services/assistant/internal/tools"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

type f7ProductBannedListRPC struct {
	productv1.ProductServiceClient
	keywords []*productv1.BannedKeyword
	err      error
}

func (f *f7ProductBannedListRPC) ListBannedKeywords(_ context.Context, _ *productv1.ListBannedKeywordsRequest, _ ...grpc.CallOption) (*productv1.ListBannedKeywordsResponse, error) {
	if f.err != nil {
		return nil, f.err
	}
	return &productv1.ListBannedKeywordsResponse{
		Keywords: f.keywords,
		Total:    int64(len(f.keywords)),
	}, nil
}

func TestFollowup2_F7_DescribeProductBannedKeywords(t *testing.T) {
	ctx := context.Background()
	sellerCC := tools.CallContext{
		UserID:       "seller-f7",
		UserRole:     "seller",
		SellerShopID: "shop-f7",
		RawBearer:    "Bearer seller-f7-jwt",
	}

	makeModerationClient := func(log *slog.Logger) *GRPCBannedKeywordClient {
		return NewGRPCBannedKeywordClientWithClient(
			&f7ProductBannedListRPC{
				keywords: []*productv1.BannedKeyword{
					{
						Id:       "kw-1",
						Term:     "hàng nhái",
						Action:   productv1.BannedKeywordAction_BANNED_KEYWORD_ACTION_BLOCK,
						IsActive: true,
					},
					{
						Id:       "kw-2",
						Term:     "từ cảnh báo",
						Action:   productv1.BannedKeywordAction_BANNED_KEYWORD_ACTION_REVIEW,
						IsActive: true,
					},
				},
			},
			fakeTokenSigner{},
			log,
		)
	}

	t.Run("rejects name, category, and attribute containing BLOCK keyword with InvalidArgument and zero LLM calls", func(t *testing.T) {
		fl := &fakeLLM{name: "must-not-run"}
		svc := New(Deps{
			Config:         config.Load(),
			LLM:            fl,
			Guardrail:      guardrail.New(),
			BannedKeywords: makeModerationClient(slog.Default()),
			Quota:          newFakeQuota(),
			Store:          store.NewMemoryStore(),
		})

		const wantBannedMsg = "product contains banned keywords: hàng nhái"

		// 1. Name contains BLOCK keyword -> ErrInvalidArgument (BANNED_CONTENT) matching product service format.
		_, err := svc.DescribeProduct(ctx, sellerCC, DescribeProductRequest{
			Name:     "Áo thun hàng nhái siêu cấp",
			Category: "Áo thun",
		})
		if !errors.Is(err, ErrInvalidArgument) || ErrorCode(err) != "BANNED_CONTENT" {
			t.Fatalf("blocked name: want ErrInvalidArgument/BANNED_CONTENT, got err=%v code=%q", err, ErrorCode(err))
		}
		if got := err.Error(); got != wantBannedMsg {
			t.Fatalf("blocked name message = %q, want %q", got, wantBannedMsg)
		}

		// 2. Category contains BLOCK keyword -> ErrInvalidArgument (BANNED_CONTENT).
		_, err = svc.DescribeProduct(ctx, sellerCC, DescribeProductRequest{
			Name:     "Áo thun cotton",
			Category: "Thời trang hàng nhái",
		})
		if !errors.Is(err, ErrInvalidArgument) || ErrorCode(err) != "BANNED_CONTENT" {
			t.Fatalf("blocked category: want ErrInvalidArgument/BANNED_CONTENT, got err=%v code=%q", err, ErrorCode(err))
		}
		if got := err.Error(); got != wantBannedMsg {
			t.Fatalf("blocked category message = %q, want %q", got, wantBannedMsg)
		}

		// 3. Attribute value contains BLOCK keyword -> ErrInvalidArgument (BANNED_CONTENT).
		_, err = svc.DescribeProduct(ctx, sellerCC, DescribeProductRequest{
			Name:       "Áo thun cotton",
			Category:   "Áo thun",
			Attributes: map[string]string{"Chất liệu": "vải hàng nhái loại 1"},
		})
		if !errors.Is(err, ErrInvalidArgument) || ErrorCode(err) != "BANNED_CONTENT" {
			t.Fatalf("blocked attribute value: want ErrInvalidArgument/BANNED_CONTENT, got err=%v code=%q", err, ErrorCode(err))
		}
		if got := err.Error(); got != wantBannedMsg {
			t.Fatalf("blocked attribute value message = %q, want %q", got, wantBannedMsg)
		}

		// 4. Attribute key contains BLOCK keyword -> ErrInvalidArgument (BANNED_CONTENT).
		_, err = svc.DescribeProduct(ctx, sellerCC, DescribeProductRequest{
			Name:       "Áo thun cotton",
			Category:   "Áo thun",
			Attributes: map[string]string{"Loại hàng nhái": "cao cấp"},
		})
		if !errors.Is(err, ErrInvalidArgument) || ErrorCode(err) != "BANNED_CONTENT" {
			t.Fatalf("blocked attribute key: want ErrInvalidArgument/BANNED_CONTENT, got err=%v code=%q", err, ErrorCode(err))
		}
		if got := err.Error(); got != wantBannedMsg {
			t.Fatalf("blocked attribute key message = %q, want %q", got, wantBannedMsg)
		}

		if fl.completeCalls != 0 {
			t.Fatalf("blocked inputs must never invoke LLM, got completeCalls=%d", fl.completeCalls)
		}
	})

	t.Run("filters BLOCK keywords out of LLM title_suggestion, description sentences, and highlights", func(t *testing.T) {
		fl := &fakeLLM{
			name: "leaky-describe-llm",
			completeFn: func(_ context.Context, _ llm.CompleteRequest) (llm.CompleteResponse, error) {
				return llm.CompleteResponse{
					Text: `{
						"title_suggestion": "Áo thun hàng nhái siêu mềm",
						"description": "Áo thun cotton 220gsm giá 199.000₫ mặc rất thoáng mát. Mẫu này giống hàng nhái cao cấp trên thị trường.\n\nĐường may chắc chắn và giữ form bền lâu.",
						"highlights": [
							"Chất vải cotton 100% thấm hút tốt",
							"Hàng nhái loại 1 cực đẹp",
							"Đường may tinh tế. Không phải hàng nhái."
						]
					}`,
					Usage: llm.Usage{InputTokens: 40, OutputTokens: 60, TotalTokens: 100},
				}, nil
			},
		}
		svc := New(Deps{
			Config:         config.Load(),
			LLM:            fl,
			Guardrail:      guardrail.New(),
			BannedKeywords: makeModerationClient(slog.Default()),
			Quota:          newFakeQuota(),
			Store:          store.NewMemoryStore(),
		})

		res, err := svc.DescribeProduct(ctx, sellerCC, DescribeProductRequest{
			Name:     "Áo thun cotton cơ bản",
			Category: "Áo thun",
		})
		if err != nil {
			t.Fatalf("DescribeProduct: %v", err)
		}
		if res.TitleSuggestion != "" {
			t.Fatalf("title_suggestion containing BLOCK keyword must be cleared to empty string, got %q", res.TitleSuggestion)
		}
		if strings.Contains(strings.ToLower(res.Description), "hàng nhái") {
			t.Fatalf("description still contains BLOCK keyword: %q", res.Description)
		}
		if !strings.Contains(res.Description, "199.000₫") || !strings.Contains(res.Description, "Đường may chắc chắn") {
			t.Fatalf("description dropped clean sentences or split formatted price: %q", res.Description)
		}
		if len(res.Highlights) != 2 {
			t.Fatalf("expected 2 cleaned highlights (dropping the blocked-only item), got %+v", res.Highlights)
		}
		if res.Highlights[0] != "Chất vải cotton 100% thấm hút tốt" || res.Highlights[1] != "Đường may tinh tế." {
			t.Fatalf("unexpected cleaned highlights: %+v", res.Highlights)
		}
	})

	t.Run("post-filter safeguard clears description if banned term spans sentence boundary", func(t *testing.T) {
		fl := &fakeLLM{
			name: "split-phrase-llm",
			completeFn: func(_ context.Context, _ llm.CompleteRequest) (llm.CompleteResponse, error) {
				return llm.CompleteResponse{
					Text: `{"title_suggestion":"Áo thun đẹp","description":"Đây là hàng. Nhái theo phong cách tối giản.","highlights":["Bền đẹp"]}`,
				}, nil
			},
		}
		svc := New(Deps{
			Config:         config.Load(),
			LLM:            fl,
			Guardrail:      guardrail.New(),
			BannedKeywords: makeModerationClient(slog.Default()),
			Quota:          newFakeQuota(),
			Store:          store.NewMemoryStore(),
		})

		res, err := svc.DescribeProduct(ctx, sellerCC, DescribeProductRequest{
			Name:     "Áo thun tối giản",
			Category: "Áo thun",
		})
		if err != nil {
			t.Fatalf("DescribeProduct: %v", err)
		}
		if res.TitleSuggestion != "Áo thun đẹp" {
			t.Fatalf("clean title_suggestion should be preserved, got %q", res.TitleSuggestion)
		}
		if res.Description != "" {
			t.Fatalf("description containing cross-sentence BLOCK phrase must be cleared, got %q", res.Description)
		}
	})

	t.Run("skips filter and logs ERROR with grpc_code when ListBannedKeywords returns PermissionDenied", func(t *testing.T) {
		var logBuf bytes.Buffer
		errLogger := slog.New(slog.NewJSONHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelDebug}))
		deniedClient := NewGRPCBannedKeywordClientWithClient(
			&fakeProductBannedRPC{err: status.Error(codes.PermissionDenied, "service not allowlisted")},
			fakeTokenSigner{},
			errLogger,
		)
		fl := &fakeLLM{
			name: "clean-describe-llm",
			completeFn: func(_ context.Context, _ llm.CompleteRequest) (llm.CompleteResponse, error) {
				return llm.CompleteResponse{
					Text: `{"title_suggestion":"Áo thun hàng nhái","description":"Mô tả thử nghiệm hàng nhái.","highlights":["Mềm mịn"]}`,
				}, nil
			},
		}
		svc := New(Deps{
			Config:         config.Load(),
			LLM:            fl,
			Guardrail:      guardrail.New(),
			BannedKeywords: deniedClient,
			Quota:          newFakeQuota(),
			Store:          store.NewMemoryStore(),
			Logger:         errLogger,
		})

		res, err := svc.DescribeProduct(ctx, sellerCC, DescribeProductRequest{
			Name:     "Áo thun hàng nhái",
			Category: "Áo thun",
		})
		if err != nil {
			t.Fatalf("DescribeProduct must still succeed when banned keyword check fails, got err=%v", err)
		}
		if res == nil || res.Description == "" {
			t.Fatalf("expected normal description when skipping filter on error, got %+v", res)
		}
		logs := logBuf.String()
		if !strings.Contains(logs, `"level":"ERROR"`) {
			t.Fatalf("expected ERROR log when DescribeProduct banned keyword check fails, got: %s", logs)
		}
		if !strings.Contains(logs, `"grpc_code":"PermissionDenied"`) {
			t.Fatalf("expected grpc_code=PermissionDenied in DescribeProduct ERROR log, got: %s", logs)
		}
	})

	t.Run("nil BannedKeywords client keeps existing behavior unchanged", func(t *testing.T) {
		fl := &fakeLLM{
			name: "nil-client-llm",
			completeFn: func(_ context.Context, _ llm.CompleteRequest) (llm.CompleteResponse, error) {
				return llm.CompleteResponse{
					Text: `{"title_suggestion":"Áo thun hàng nhái","description":"Áo thun hàng nhái thoáng mát.","highlights":["Thoáng mát"]}`,
				}, nil
			},
		}
		svc := New(Deps{
			Config:         config.Load(),
			LLM:            fl,
			Guardrail:      guardrail.New(),
			BannedKeywords: nil,
			Quota:          newFakeQuota(),
			Store:          store.NewMemoryStore(),
		})

		res, err := svc.DescribeProduct(ctx, sellerCC, DescribeProductRequest{
			Name:     "Áo thun hàng nhái",
			Category: "Áo thun",
		})
		if err != nil {
			t.Fatalf("nil BannedKeywords client must succeed as before, got %v", err)
		}
		if res.TitleSuggestion != "Áo thun hàng nhái" || res.Description != "Áo thun hàng nhái thoáng mát." {
			t.Fatalf("unexpected response with nil client: %+v", res)
		}
	})
}
