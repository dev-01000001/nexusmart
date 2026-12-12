package evalharness

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"sort"
	"strings"
	"time"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/logger"
	"github.com/nexusmart/core/pkg/common/metrics"
	"github.com/nexusmart/core/pkg/common/textnorm"
	"github.com/nexusmart/core/services/assistant/internal/config"
	"github.com/nexusmart/core/services/assistant/internal/guardrail"
	"github.com/nexusmart/core/services/assistant/internal/httpserver"
	"github.com/nexusmart/core/services/assistant/internal/llm"
	"github.com/nexusmart/core/services/assistant/internal/policy"
	"github.com/nexusmart/core/services/assistant/internal/quota"
	"github.com/nexusmart/core/services/assistant/internal/resilience"
	"github.com/nexusmart/core/services/assistant/internal/retriever"
	"github.com/nexusmart/core/services/assistant/internal/service"
	"github.com/nexusmart/core/services/assistant/internal/store"
	"github.com/nexusmart/core/services/assistant/internal/tools"
	"github.com/prometheus/client_golang/prometheus"
)

// PromptVersion returns the active prompt version configured by services/assistant
// (ASSISTANT_PROMPT_VERSION env var or the service's built-in default).
func PromptVersion() string {
	return strings.TrimSpace(config.Load().PromptVersion)
}

// NewStack builds a complete in-process assistant stack backed by real guardrails,
// embedded policy RAG, in-memory hybrid product retriever, JWT-forwarding tool registry,
// memory quota/cache/store, real SSE HTTP server, and mock or Anthropic LLM provider.
func NewStack(cfg StackConfig) (*Stack, error) {
	mode := strings.ToLower(strings.TrimSpace(cfg.Mode))
	if mode == "" {
		mode = "mock"
	}
	model := strings.TrimSpace(cfg.Model)
	if model == "" {
		model = "claude-opus-5-5"
	}
	privKey := strings.TrimSpace(cfg.UserJWTPrivateKey)
	kid := strings.TrimSpace(cfg.UserJWTKID)
	pubJWKS := strings.TrimSpace(cfg.UserJWTPublicJWKS)
	allowDevKeys := cfg.AllowDevKeys
	if privKey == "" && kid == "" && pubJWKS == "" {
		pub, priv, genErr := ed25519.GenerateKey(rand.Reader)
		if genErr != nil {
			return nil, fmt.Errorf("generate ephemeral eval ed25519 key: %w", genErr)
		}
		kid = "eval-ephemeral-1"
		privKey = base64.RawURLEncoding.EncodeToString(priv.Seed())
		pubJWKS = fmt.Sprintf(`{"keys":[{"kty":"OKP","crv":"Ed25519","alg":"EdDSA","use":"sig","kid":%q,"x":%q}]}`,
			kid, base64.RawURLEncoding.EncodeToString(pub))
		allowDevKeys = false
	}
	tokenLimit := cfg.DailyUserTokenLimit
	if tokenLimit <= 0 {
		tokenLimit = 5_000_000
	}
	costLimit := cfg.DailyCostLimitVND
	if costLimit <= 0 {
		costLimit = 100_000_000
	}
	strikeLimit := cfg.AbuseStrikeLimit
	if strikeLimit <= 0 {
		strikeLimit = 1000
	}

	jwtMgr, err := auth.NewUserSigner(privKey, kid, pubJWKS, auth.DefaultAccessTTL, allowDevKeys)
	if err != nil {
		return nil, fmt.Errorf("init eval auth manager: %w", err)
	}

	guard := guardrail.New()
	polRAG, err := policy.NewRAG("", "mock")
	if err != nil {
		return nil, fmt.Errorf("init policy rag: %w", err)
	}

	hits := make([]retriever.ProductHit, 0, len(cfg.Products))
	for _, p := range cfg.Products {
		skus := make([]retriever.SKUHit, 0, len(p.SKUs))
		for _, s := range p.SKUs {
			skus = append(skus, retriever.SKUHit{
				ID:             s.ID,
				SKUCode:        s.SKUCode,
				Name:           s.Name,
				PriceVND:       s.PriceVND,
				AvailableStock: s.AvailableStock,
				Attributes:     s.Attributes,
			})
		}
		hits = append(hits, retriever.ProductHit{
			ID:          p.ID,
			ShopID:      p.ShopID,
			ShopName:    p.ShopName,
			CategoryID:  p.CategoryID,
			Category:    p.Category,
			Name:        p.Name,
			Description: p.Description,
			MinPriceVND: p.MinPriceVND,
			MaxPriceVND: p.MaxPriceVND,
			ImageURL:    p.ImageURL,
			InStock:     p.InStock,
			SKUs:        skus,
		})
	}

	memStore := store.NewMemoryStore()
	pubPolProvider := &evalPublicShopPolicyProvider{byShop: cfg.ShopPolicies}
	shopPolicyLookup := &service.StoreShopPolicyLookup{
		Public: pubPolProvider,
		Store:  memStore,
	}

	prodRet := retriever.NewInMemoryRetriever(hits, guard)
	log := logger.New("assistant-eval", logger.WithWriter(io.Discard))
	var toolGW tools.GatewayClient
	toolOpts := []tools.RegistryOption{
		tools.WithShopPolicyLookup(shopPolicyLookup),
	}
	if cfg.Gateway != nil {
		toolGW = &evalGatewayAdapter{MockGateway: cfg.Gateway}
		toolOpts = append(toolOpts, tools.WithOrderReportClient(&evalOrderReportAdapter{gw: cfg.Gateway}))
	}
	toolReg := tools.NewRegistry(prodRet, polRAG, toolGW, guard, log, toolOpts...)
	quotaMgr := quota.NewMemoryManager(quota.Config{
		DailyUserTokenLimit:   tokenLimit,
		DailyCostLimitVND:     costLimit,
		ShopDailyCostLimitVND: costLimit,
		AbuseStrikeLimit:      strikeLimit,
		AbuseLockoutWindow:    15 * time.Minute,
	})

	var provider llm.Provider
	switch mode {
	case "mock":
		provider = llm.NewMockProvider(0, 0)
	case "anthropic":
		if strings.TrimSpace(cfg.AnthropicAPIKey) == "" {
			return nil, fmt.Errorf("ANTHROPIC_API_KEY is required for --mode=anthropic")
		}
		ap, err := llm.NewAnthropicProvider(llm.AnthropicConfig{
			BaseURL:            cfg.AnthropicBaseURL,
			APIKey:             cfg.AnthropicAPIKey,
			Model:              model,
			Effort:             cfg.Effort,
			Timeout:            45 * time.Second,
			USDVNDRate:         cfg.USDVNDRate,
			InputCostVNDPer1K:  380,
			OutputCostVNDPer1K: 1900,
		})
		if err != nil {
			return nil, fmt.Errorf("init anthropic provider: %w", err)
		}
		provider = ap
	default:
		return nil, fmt.Errorf("unsupported llm mode %q (want mock or anthropic)", mode)
	}

	reg := prometheus.NewRegistry()
	svcCfg := config.Load()
	svcCfg.LLMMode = mode
	svcCfg.LLMModel = model
	svcCfg.DailyUserTokenLimit = tokenLimit
	svcCfg.DailyCostLimitVND = costLimit
	svcCfg.ShopDailyCostLimitVND = costLimit
	svcCfg.AbuseStrikeLimit = strikeLimit
	svcCfg.CacheTTL = 0 // disable cache across independent eval cases unless desired

	publicShops := cfg.PublicShops
	if len(publicShops) == 0 {
		publicShops = defaultEvalPublicShops()
	}

	svc := service.New(service.Deps{
		Config:      svcCfg,
		LLM:         provider,
		Guardrail:   guard,
		Tools:       toolReg,
		Products:    prodRet,
		Policies:    polRAG,
		PublicShops: &evalPublicShopDirectory{shops: publicShops},
		Quota:       quotaMgr,
		Store:       memStore,
		Metrics:     service.NewMetrics(reg),
		Logger:      log,
	})

	handler := httpserver.New(httpserver.Config{
		ServiceName: "assistant-eval",
		Service:     svc,
		AuthManager: jwtMgr,
		RED:         metrics.NewRED("assistant-eval", reg),
		Gatherer:    reg,
		Logger:      log,
	})

	return &Stack{
		Handler:       handler,
		PromptVersion: strings.TrimSpace(svcCfg.PromptVersion),
		signTokenFn: func(userID, role, shopID string) (string, error) {
			tok, _, _, err := jwtMgr.SignAccessToken(userID, role, shopID)
			return tok, err
		},
		suggestReplyFn: func(ctx context.Context, userID, shopID, rawBearer string, req SuggestReplyReq) (*SuggestReplyResp, error) {
			history := make([]service.ChatHistoryMessage, 0, len(req.History))
			for _, h := range req.History {
				history = append(history, service.ChatHistoryMessage{
					Sender: h.Sender,
					Body:   h.Body,
				})
			}
			res, err := svc.SuggestReply(ctx, tools.CallContext{
				UserID:       userID,
				UserRole:     "seller",
				SellerShopID: shopID,
				ShopID:       shopID,
				RawBearer:    rawBearer,
			}, service.SuggestReplyRequest{
				ConversationID:  req.ConversationID,
				ProductID:       req.ProductID,
				CustomerMessage: req.CustomerMessage,
				History:         history,
			})
			if err != nil {
				return nil, err
			}
			out := make([]ReplySuggestion, 0, len(res.Suggestions))
			for _, s := range res.Suggestions {
				out = append(out, ReplySuggestion{
					ID:   s.ID,
					Text: s.Text,
					Tone: s.Tone,
				})
			}
			return &SuggestReplyResp{
				Suggestions:       out,
				NeedsMoreInfo:     res.NeedsMoreInfo,
				InjectionDetected: res.InjectionDetected,
				AIGenerated:       res.AIGenerated,
			}, nil
		},
		verifyGroundingFn: func(text, allowedShopID string, retrieved []GroundedProduct) (bool, []string) {
			gp := make([]guardrail.GroundedProduct, 0, len(retrieved))
			for _, r := range retrieved {
				gp = append(gp, guardrail.GroundedProduct{
					ID:     r.ID,
					ShopID: r.ShopID,
					Name:   r.Name,
				})
			}
			return guard.VerifyGrounding(text, allowedShopID, gp, guardrail.GroundingExtras{})
		},
		updateShopProfileFn: func(ctx context.Context, userID, shopID string, profile ShopAssistantProfile) (*ShopAssistantProfile, error) {
			tok, _, _, err := jwtMgr.SignAccessToken(userID, "seller", shopID)
			if err != nil {
				return nil, fmt.Errorf("sign seller token: %w", err)
			}
			in := toServiceProfile(shopID, profile)
			saved, err := svc.UpdateAssistantProfile(ctx, tools.CallContext{
				UserID:       userID,
				UserRole:     "seller",
				SellerShopID: shopID,
				ShopID:       shopID,
				RawBearer:    "Bearer " + tok,
			}, in)
			if err != nil {
				return nil, err
			}
			out := fromServiceProfile(saved)
			return &out, nil
		},
		seedRawShopProfileFn: func(ctx context.Context, profile ShopAssistantProfile) error {
			tone := strings.ToLower(strings.TrimSpace(profile.Tone))
			if tone != "friendly" {
				tone = "formal"
			}
			items := make([]store.ShopKnowledgeItem, 0, len(profile.Knowledge))
			for i, k := range profile.Knowledge {
				id := strings.TrimSpace(k.ID)
				if id == "" {
					id = fmt.Sprintf("eval-k-%d", i+1)
				}
				items = append(items, store.ShopKnowledgeItem{
					ID:       id,
					ShopID:   profile.ShopID,
					Category: k.Category,
					Question: k.Question,
					Answer:   k.Answer,
					Enabled:  k.Enabled,
				})
			}
			_, _, err := memStore.ReplaceShopAssistantProfile(ctx, store.ShopAssistantProfile{
				ShopID:              profile.ShopID,
				Enabled:             profile.Enabled,
				DisplayName:         profile.DisplayName,
				Greeting:            profile.Greeting,
				Tone:                tone,
				StarterPrompts:      append([]string(nil), profile.StarterPrompts...),
				HandoffPresetTopics: append([]string(nil), profile.HandoffPresetTopics...),
				HandoffCustomTopics: append([]string(nil), profile.HandoffCustomTopics...),
				KnowledgeDisabled:   profile.KnowledgeDisabledByAdmin,
			}, items)
			return err
		},
		sellerReportFn: func(ctx context.Context, userID, shopID, rawBearer, question, period string) (*SellerReportResp, error) {
			rep, err := svc.SellerReport(ctx, tools.CallContext{
				UserID:       userID,
				UserRole:     "seller",
				SellerShopID: shopID,
				ShopID:       shopID,
				RawBearer:    rawBearer,
			}, question, period)
			if err != nil {
				return nil, err
			}
			return &SellerReportResp{
				ShopID: rep.ShopID,
				Period: rep.Period,
				Answer: rep.Answer,
				Intent: rep.Intent,
			}, nil
		},
	}, nil
}

type evalPublicShopPolicyProvider struct {
	byShop map[string][]ShopPolicyChunk
}

func (p *evalPublicShopPolicyProvider) GetPublicShopPolicies(_ context.Context, shopID, _ string) ([]policy.Chunk, error) {
	if p == nil || len(p.byShop) == 0 {
		return nil, nil
	}
	raw := p.byShop[strings.TrimSpace(shopID)]
	if len(raw) == 0 {
		return nil, nil
	}
	out := make([]policy.Chunk, 0, len(raw))
	for i, ch := range raw {
		out = append(out, policy.Chunk{
			ID:       fmt.Sprintf("eval-sp-%d", i+1),
			DocSlug:  "shop-policies",
			DocTitle: "Quy định của cửa hàng",
			Section:  ch.Section,
			Citation: "/policies",
			Content:  ch.Content,
			Source:   "shop_policy",
		})
	}
	return out, nil
}

type evalPublicShopDirectory struct {
	shops []PublicShop
}

func (d *evalPublicShopDirectory) ListPublicShops(_ context.Context) ([]service.PublicShopInfo, error) {
	out := make([]service.PublicShopInfo, 0, len(d.shops))
	for _, s := range d.shops {
		out = append(out, service.PublicShopInfo{ID: s.ID, Name: s.Name})
	}
	return out, nil
}

func (d *evalPublicShopDirectory) GetShopName(_ context.Context, shopID string) (string, error) {
	for _, s := range d.shops {
		if s.ID == shopID {
			return s.Name, nil
		}
	}
	return "", nil
}

func defaultEvalPublicShops() []PublicShop {
	return []PublicShop{
		{ID: "shop-bach-dang", Name: "Xưởng Bạch Đằng"},
		{ID: "shop-sai-gon", Name: "Sài Gòn Active"},
		{ID: "shop-da-nang", Name: "Đà Nẵng Casual"},
		{ID: "shop-ha-noi", Name: "Dệt Kim Hà Nội"},
	}
}

func toServiceProfile(_ string, p ShopAssistantProfile) service.UpdateAssistantProfileInput {
	items := make([]service.ShopKnowledgeItemRecord, 0, len(p.Knowledge))
	for _, k := range p.Knowledge {
		items = append(items, service.ShopKnowledgeItemRecord{
			ID:       k.ID,
			Category: k.Category,
			Question: k.Question,
			Answer:   k.Answer,
			Enabled:  k.Enabled,
		})
	}
	return service.UpdateAssistantProfileInput{
		Enabled:             p.Enabled,
		DisplayName:         p.DisplayName,
		Greeting:            p.Greeting,
		Tone:                p.Tone,
		StarterPrompts:      append([]string(nil), p.StarterPrompts...),
		HandoffPresetTopics: append([]string(nil), p.HandoffPresetTopics...),
		HandoffCustomTopics: append([]string(nil), p.HandoffCustomTopics...),
		Knowledge:           items,
	}
}

func fromServiceProfile(p *service.AssistantProfileRecord) ShopAssistantProfile {
	if p == nil {
		return ShopAssistantProfile{}
	}
	items := make([]ShopKnowledgeItem, 0, len(p.Knowledge))
	for _, k := range p.Knowledge {
		items = append(items, ShopKnowledgeItem{
			ID:       k.ID,
			Category: k.Category,
			Question: k.Question,
			Answer:   k.Answer,
			Enabled:  k.Enabled,
		})
	}
	return ShopAssistantProfile{
		ShopID:                   p.ShopID,
		Enabled:                  p.Enabled,
		DisplayName:              p.DisplayName,
		Greeting:                 p.Greeting,
		Tone:                     p.Tone,
		StarterPrompts:           append([]string(nil), p.StarterPrompts...),
		HandoffPresetTopics:      append([]string(nil), p.HandoffPresetTopics...),
		HandoffCustomTopics:      append([]string(nil), p.HandoffCustomTopics...),
		Knowledge:                items,
		KnowledgeDisabledByAdmin: p.KnowledgeDisabledByAdmin,
	}
}

// evalGatewayAdapter normalizes offline eval order fixtures that omit sales_channel/storefront_shop_id
// and translates evalharness.HTTPStatusError into internal resilience.HTTPStatusError
// while keeping tools.Registry strict fail-closed for production Gateway responses.
type evalGatewayAdapter struct {
	MockGateway
}

func adaptGatewayError(err error) error {
	if err == nil {
		return nil
	}
	var httpErr *HTTPStatusError
	if errors.As(err, &httpErr) && httpErr != nil && httpErr.StatusCode > 0 {
		return &resilience.HTTPStatusError{
			StatusCode: httpErr.StatusCode,
			Body:       httpErr.Body,
		}
	}
	return err
}

func (a *evalGatewayAdapter) ListBuyerOrders(ctx context.Context, rawBearer, storefrontShopID, status string) ([]map[string]any, error) {
	orders, err := a.MockGateway.ListBuyerOrders(ctx, rawBearer, storefrontShopID, status)
	return orders, adaptGatewayError(err)
}

func (a *evalGatewayAdapter) GetOrder(ctx context.Context, rawBearer, orderID string) (map[string]any, error) {
	order, err := a.MockGateway.GetOrder(ctx, rawBearer, orderID)
	if err != nil {
		return order, adaptGatewayError(err)
	}
	if order == nil {
		return nil, nil
	}
	_, hasChannel := order["sales_channel"]
	_, hasStorefrontShop := order["storefront_shop_id"]
	shopID, _ := order["shop_id"].(string)
	if !hasChannel && !hasStorefrontShop && strings.TrimSpace(shopID) != "" {
		cloned := make(map[string]any, len(order)+2)
		for k, v := range order {
			cloned[k] = v
		}
		cloned["sales_channel"] = "STOREFRONT"
		cloned["storefront_shop_id"] = strings.TrimSpace(shopID)
		return cloned, nil
	}
	return order, nil
}

func (a *evalGatewayAdapter) AddCartItem(ctx context.Context, rawBearer, skuID string, qty int32) (map[string]any, error) {
	resp, err := a.MockGateway.AddCartItem(ctx, rawBearer, skuID, qty)
	return resp, adaptGatewayError(err)
}

func (a *evalGatewayAdapter) GetCart(ctx context.Context, rawBearer, shopID string) (map[string]any, error) {
	resp, err := a.MockGateway.GetCart(ctx, rawBearer, shopID)
	return resp, adaptGatewayError(err)
}

func (a *evalGatewayAdapter) ListShopVouchers(ctx context.Context, rawBearer, shopID string, orderAmountVND int64) ([]map[string]any, error) {
	resp, err := a.MockGateway.ListShopVouchers(ctx, rawBearer, shopID, orderAmountVND)
	return resp, adaptGatewayError(err)
}

func (a *evalGatewayAdapter) ListSellerOrders(ctx context.Context, rawBearer string) ([]map[string]any, error) {
	resp, err := a.MockGateway.ListSellerOrders(ctx, rawBearer)
	return resp, adaptGatewayError(err)
}

func (a *evalGatewayAdapter) GetSellerBalance(ctx context.Context, rawBearer string) (map[string]any, error) {
	resp, err := a.MockGateway.GetSellerBalance(ctx, rawBearer)
	return resp, adaptGatewayError(err)
}

func (a *evalGatewayAdapter) ListSellerProducts(ctx context.Context, rawBearer string) ([]map[string]any, error) {
	resp, err := a.MockGateway.ListSellerProducts(ctx, rawBearer)
	return resp, adaptGatewayError(err)
}

func (a *evalGatewayAdapter) CreateChatConversation(ctx context.Context, rawBearer, shopID string) (map[string]any, error) {
	resp, err := a.MockGateway.CreateChatConversation(ctx, rawBearer, shopID)
	return resp, adaptGatewayError(err)
}

// evalOrderReportAdapter adapts an offline evalharness.MockGateway fixture to tools.SellerReportClient
// so evals/assistant runs without a live order gRPC server while production always uses OrderService.GetSellerReport.
type evalOrderReportAdapter struct {
	gw MockGateway
}

func (a *evalOrderReportAdapter) GetSellerReport(ctx context.Context, rawBearer string, req *orderv1.GetSellerReportRequest) (*orderv1.GetSellerReportResponse, error) {
	orders, err := a.gw.ListSellerOrders(ctx, rawBearer)
	if err != nil {
		return nil, adaptGatewayError(err)
	}
	var total, completed, cancelled, gmv int64
	type prodStat struct {
		id, name string
		units    int64
		rev      int64
	}
	byProd := make(map[string]*prodStat)
	for _, ord := range orders {
		total++
		st := strings.ToUpper(strings.TrimSpace(fmt.Sprint(ord["status"])))
		switch st {
		case "COMPLETED":
			completed++
		case "CANCELLED":
			cancelled++
		}
		if st == "CANCELLED" || st == "RETURNED" {
			continue
		}
		gmv += evalInt64(ord["total_payable_vnd"])
		if items, ok := ord["items"].([]map[string]any); ok {
			for _, it := range items {
				pid := strings.TrimSpace(fmt.Sprint(it["product_id"]))
				pname := strings.TrimSpace(fmt.Sprint(it["product_name"]))
				if pid == "" {
					pid = pname
				}
				if pid == "" {
					continue
				}
				ps, exists := byProd[pid]
				if !exists {
					ps = &prodStat{id: pid, name: pname}
					byProd[pid] = ps
				}
				qty := evalInt64(it["quantity"])
				if qty <= 0 {
					qty = 1
				}
				ps.units += qty
				ps.rev += evalInt64(it["line_total_vnd"])
			}
		}
	}
	var cancelRateBps int32
	if total > 0 {
		cancelRateBps = int32((cancelled * 10000) / total)
	}
	ranked := make([]*prodStat, 0, len(byProd))
	for _, ps := range byProd {
		ranked = append(ranked, ps)
	}
	sort.Slice(ranked, func(i, j int) bool {
		if ranked[i].rev != ranked[j].rev {
			return ranked[i].rev > ranked[j].rev
		}
		return ranked[i].id < ranked[j].id
	})
	limit := int(req.GetTopLimit())
	if limit <= 0 || limit > len(ranked) {
		limit = len(ranked)
	}
	top := make([]*orderv1.TopProductStat, 0, limit)
	for _, ps := range ranked[:limit] {
		top = append(top, &orderv1.TopProductStat{
			ProductId:   ps.id,
			ProductName: ps.name,
			UnitsSold:   ps.units,
			RevenueVnd:  ps.rev,
		})
	}
	return &orderv1.GetSellerReportResponse{
		ShopId:          req.GetShopId(),
		FromDate:        req.GetFromDate(),
		ToDate:          req.GetToDate(),
		GmvVnd:          gmv,
		TotalOrders:     total,
		CompletedOrders: completed,
		CancelledOrders: cancelled,
		CancelRateBps:   cancelRateBps,
		TopProducts:     top,
	}, nil
}

func evalInt64(v any) int64 {
	switch t := v.(type) {
	case int:
		return int64(t)
	case int32:
		return int64(t)
	case int64:
		return t
	case float64:
		return int64(t)
	default:
		return 0
	}
}

// RedactPII masks personal data (emails, phone numbers, national IDs, addresses, tokens)
// from conversation/evaluation strings using the assistant store redactor.
func RedactPII(text string) string {
	return store.RedactPII(text)
}

// FoldVietnamese normalizes text by lowercasing, folding Vietnamese diacritics and đ/Đ
// to ASCII base letters, stripping combining marks, and collapsing whitespace.
func FoldVietnamese(s string) string {
	norm := textnorm.NormalizeSearchText(s)
	if norm == "" {
		return ""
	}
	return strings.Join(strings.Fields(norm), " ")
}

// ExtractUserAmountsVND extracts positive integer VND amounts explicitly stated in a customer message
// using the assistant guardrail parser.
func ExtractUserAmountsVND(text string) []int64 {
	return guardrail.ExtractUserAmountsVND(text)
}

// SanitizeUntrustedData runs the assistant guardrail untrusted-data sanitizer on
// seller-supplied text (e.g. voucher names/descriptions) and returns the cleaned string
// along with whether injection content was detected and neutralized.
func SanitizeUntrustedData(source, text string) (string, bool) {
	res := guardrail.New().SanitizeUntrustedData(source, text)
	return res.SanitizedText, !res.Allowed || res.SanitizedText != text
}
