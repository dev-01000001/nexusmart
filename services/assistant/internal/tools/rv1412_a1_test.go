package tools

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/nexusmart/core/services/assistant/internal/guardrail"
	"github.com/nexusmart/core/services/assistant/internal/policy"
)

type rv1412A1ErrFAQLookup struct {
	policies    []policy.Chunk
	policyCalls int
}

func (f *rv1412A1ErrFAQLookup) GetPublicShopPolicies(_ context.Context, _ string, _ string) ([]policy.Chunk, error) {
	f.policyCalls++
	return f.policies, nil
}

func (f *rv1412A1ErrFAQLookup) GetShopFAQChunks(_ context.Context, _ string) ([]policy.Chunk, bool, error) {
	return nil, false, errors.New("postgres connection timeout")
}

// R4-ai-08: search_policies must fail closed when reading knowledge_disabled fails.
func TestRV1412_A1_08_SearchPoliciesFailsClosedOnKnowledgeDisabledError(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	platformPol := &stubPolicyRetriever{
		chunks: []policy.Chunk{
			{ID: "plat-1", DocSlug: "returns", DocTitle: "Chính sách đổi trả", Section: "Đổi trả", Citation: "/policies/returns#doi-tra", Content: "Đổi trả 7 ngày."},
		},
	}
	lookup := &rv1412A1ErrFAQLookup{
		policies: []policy.Chunk{
			{ID: "sp-1", DocTitle: "Quy định shop", Section: "Đổi trả", Citation: "/policies", Content: "Không nhận đổi trả."},
		},
	}
	reg := NewRegistry(nil, platformPol, nil, guardrail.New(), nil, WithShopPolicyLookup(lookup))

	res := reg.Execute(ctx, CallContext{ShopID: "shop-disabled"}, ToolSearchPolicies, map[string]any{"query": "đổi trả"})
	if !res.OK {
		t.Fatalf("search_policies failed: %+v", res)
	}
	if lookup.policyCalls != 0 {
		t.Fatalf("search_policies failed open on GetShopFAQChunks error and called GetPublicShopPolicies %d time(s)", lookup.policyCalls)
	}
	chunks, _ := res.Data["chunks"].([]policy.Chunk)
	for _, ch := range chunks {
		if ch.Source == "shop_policy" || ch.Source == "shop_faq" {
			t.Fatalf("expected only platform chunks on fail-closed error, got %+v", ch)
		}
	}
}

// R4-ai-10: add_to_cart error message must not expose technical "(SKU)" copy to buyers.
func TestRV1412_A1_10_AddToCartMissingVariantErrorOmitsSKU(t *testing.T) {
	t.Parallel()
	reg := NewRegistry(nil, nil, nil, guardrail.New(), nil)
	res := reg.Execute(context.Background(), CallContext{UserID: "buyer-1", ShopID: "shop-a", RawBearer: "Bearer tok"}, ToolAddToCart, map[string]any{})
	if res.OK {
		t.Fatalf("expected add_to_cart without sku_id to fail")
	}
	if strings.Contains(strings.ToUpper(res.Error), "SKU") {
		t.Fatalf("add_to_cart error must not mention SKU: %q", res.Error)
	}
}
