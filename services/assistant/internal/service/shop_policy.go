package service

import (
	"context"
	"fmt"
	"strings"
	"sync"
	"time"

	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/telemetry"
	"github.com/nexusmart/core/services/assistant/internal/guardrail"
	"github.com/nexusmart/core/services/assistant/internal/policy"
	"github.com/nexusmart/core/services/assistant/internal/resilience"
	"github.com/nexusmart/core/services/assistant/internal/store"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
)

const (
	maxShopPolicyChunks             = policy.MaxShopPolicyChunks
	maxShopPolicySectionRune        = policy.MaxShopPolicySectionRune
	maxShopPolicyContentRune        = policy.MaxShopPolicyContentRune
	sanitizedMarkerText             = "[nội dung đã được lọc]"
	sanitizedGuardrailMarker        = "[nội dung không hợp lệ đã bị lọc]"
	publicShopPolicyCacheTTL        = 60 * time.Second
	publicShopsListCacheTTL         = 10 * time.Minute
	publicShopNameCacheTTL          = 5 * time.Minute
	maxPublicShopPolicyCacheEntries = 512
	maxPublicShopNameCacheEntries   = 1024
)

// PublicShopInfo carries minimal public shop metadata (ID + name) for cross-shop detection.
type PublicShopInfo struct {
	ID   string
	Name string
}

// ShopPolicyProvider loads shop-specific policy snippets for a verified seller shop_id
// using strictly the seller's own JWT (never a service token or elevated credential).
type ShopPolicyProvider interface {
	GetShopPolicies(ctx context.Context, shopID, rawBearer string) ([]policy.Chunk, error)
}

// PublicShopPolicyProvider loads published shop policies via public UserService RPCs (no JWT).
type PublicShopPolicyProvider interface {
	GetPublicShopPolicies(ctx context.Context, shopID, host string) ([]policy.Chunk, error)
}

// PublicShopDirectory provides public shop name & list lookups via public UserService RPCs (no JWT).
type PublicShopDirectory interface {
	ListPublicShops(ctx context.Context) ([]PublicShopInfo, error)
	GetShopName(ctx context.Context, shopID string) (string, error)
}

// SiteTemplate is what the AI needs to know about one platform website template.
type SiteTemplate struct {
	ID          string   `json:"id"`
	Name        string   `json:"name"`
	Category    string   `json:"category"`
	Description string   `json:"description"`
	Tags        []string `json:"tags"`
}

type cachedPolicyEntry struct {
	chunks    []policy.Chunk
	expiresAt time.Time
}

type cachedShopsEntry struct {
	shops     []PublicShopInfo
	expiresAt time.Time
}

type cachedShopNameEntry struct {
	name      string
	expiresAt time.Time
}

// GRPCShopPolicyProvider reads shop policies and public shop metadata from UserService
// over gRPC with timeout, retry, circuit breaker, and bounded in-process caches.
type GRPCShopPolicyProvider struct {
	conn    *grpc.ClientConn
	client  userv1.UserServiceClient
	timeout time.Duration
	cb      *resilience.CircuitBreaker
	now     func() time.Time

	pubCacheMu sync.RWMutex
	pubCache   map[string]cachedPolicyEntry

	shopsMu    sync.RWMutex
	shopsCache cachedShopsEntry

	shopNameMu    sync.RWMutex
	shopNameCache map[string]cachedShopNameEntry
}

// NewGRPCShopPolicyProvider dials UserService lazily with OpenTelemetry propagation.
func NewGRPCShopPolicyProvider(addr, serviceName string, timeout time.Duration, cb *resilience.CircuitBreaker) (*GRPCShopPolicyProvider, error) {
	addr = strings.TrimSpace(addr)
	if addr == "" {
		return nil, fmt.Errorf("user gRPC address is required")
	}
	if serviceName == "" {
		serviceName = "assistant"
	}
	conn, err := grpc.NewClient(
		addr,
		grpc.WithTransportCredentials(insecure.NewCredentials()),
		grpc.WithUnaryInterceptor(telemetry.GRPCUnaryClientInterceptor(serviceName)),
	)
	if err != nil {
		return nil, fmt.Errorf("init user grpc client (%s): %w", addr, err)
	}
	p := NewGRPCShopPolicyProviderWithClient(userv1.NewUserServiceClient(conn), timeout, cb)
	p.conn = conn
	return p, nil
}

// NewGRPCShopPolicyProviderWithClient wraps an existing UserServiceClient (for unit tests).
func NewGRPCShopPolicyProviderWithClient(client userv1.UserServiceClient, timeout time.Duration, cb *resilience.CircuitBreaker) *GRPCShopPolicyProvider {
	if timeout <= 0 {
		timeout = 5 * time.Second
	}
	if cb == nil {
		cb = resilience.NewCircuitBreaker(5, 15*time.Second)
	}
	return &GRPCShopPolicyProvider{
		client:        client,
		timeout:       timeout,
		cb:            cb,
		now:           time.Now,
		pubCache:      make(map[string]cachedPolicyEntry),
		shopNameCache: make(map[string]cachedShopNameEntry),
	}
}

func (p *GRPCShopPolicyProvider) nowTime() time.Time {
	if p != nil && p.now != nil {
		return p.now()
	}
	return time.Now()
}

// GetPublicShopPolicies loads a shop's published site policy section (GetSiteByShop)
// and published /policies page (GetPublicSitePageByHost) WITHOUT sending any JWT,
// caching results in-process for 60 seconds keyed by shop_id (L1).
func (p *GRPCShopPolicyProvider) GetPublicShopPolicies(ctx context.Context, shopID, host string) ([]policy.Chunk, error) {
	if p == nil || p.client == nil {
		return nil, nil
	}
	shopID = strings.TrimSpace(shopID)
	if shopID == "" {
		return nil, nil
	}
	now := p.nowTime()
	p.pubCacheMu.RLock()
	if entry, ok := p.pubCache[shopID]; ok && now.Before(entry.expiresAt) {
		out := append([]policy.Chunk(nil), entry.chunks...)
		p.pubCacheMu.RUnlock()
		return out, nil
	}
	p.pubCacheMu.RUnlock()

	var (
		chunks       []policy.Chunk
		firstErr     error
		resolvedHost string
		siteFound    bool
	)

	// Always resolve authoritative storefront host from GetSiteByShop for shopID — never trust
	// caller-supplied host to fetch or populate the shopID-keyed cache (prevents cache poisoning).
	_ = host
	siteResp, err := resilience.CallWithRetry(
		ctx,
		p.cb,
		2,
		100*time.Millisecond,
		p.timeout,
		resilience.IsTransientGRPCError,
		func(attemptCtx context.Context) (*userv1.GetSiteByShopResponse, error) {
			callCtx := stripOutgoingAuth(attemptCtx)
			return p.client.GetSiteByShop(callCtx, &userv1.GetSiteByShopRequest{ShopId: shopID})
		},
	)
	if err != nil {
		if status.Code(err) != codes.NotFound {
			firstErr = err
		}
	} else if site := siteResp.GetSite(); site != nil && strings.TrimSpace(site.GetShopId()) == shopID {
		siteFound = true
		chunks = append(chunks, extractSiteConfigPolicyChunks(site.GetConfigJson())...)
		if ph := strings.TrimSpace(site.GetPrimaryHost()); ph != "" {
			resolvedHost = ph
		} else if sub := strings.TrimSpace(site.GetSubdomain()); sub != "" {
			resolvedHost = sub
		}
	}

	if resolvedHost != "" {
		pageResp, pageErr := resilience.CallWithRetry(
			ctx,
			p.cb,
			2,
			100*time.Millisecond,
			p.timeout,
			resilience.IsTransientGRPCError,
			func(attemptCtx context.Context) (*userv1.GetPublicSitePageByHostResponse, error) {
				callCtx := stripOutgoingAuth(attemptCtx)
				return p.client.GetPublicSitePageByHost(callCtx, &userv1.GetPublicSitePageByHostRequest{
					Host: resolvedHost,
					Slug: "policies",
				})
			},
		)
		if pageErr != nil {
			if status.Code(pageErr) != codes.NotFound && firstErr == nil {
				firstErr = pageErr
			}
		} else if pg := pageResp.GetPage(); pg != nil &&
			(strings.TrimSpace(pg.GetShopId()) == "" || strings.TrimSpace(pg.GetShopId()) == shopID) &&
			pg.GetStatus() != userv1.SitePageStatus_SITE_PAGE_STATUS_HIDDEN {
			chunks = append(chunks, extractSitePagePolicyChunks(pg)...)
		}
	}

	chunks = dedupeShopPolicyChunks(chunks)
	if siteFound && (len(chunks) > 0 || firstErr == nil) {
		cacheNow := p.nowTime()
		p.pubCacheMu.Lock()
		if p.pubCache == nil {
			p.pubCache = make(map[string]cachedPolicyEntry)
		}
		if _, exists := p.pubCache[shopID]; !exists && len(p.pubCache) >= maxPublicShopPolicyCacheEntries {
			for k, v := range p.pubCache {
				if !cacheNow.Before(v.expiresAt) {
					delete(p.pubCache, k)
				}
			}
			for len(p.pubCache) >= maxPublicShopPolicyCacheEntries {
				evictKey := ""
				var oldestExp time.Time
				for k, v := range p.pubCache {
					if evictKey == "" || v.expiresAt.Before(oldestExp) {
						evictKey = k
						oldestExp = v.expiresAt
					}
				}
				if evictKey == "" {
					break
				}
				delete(p.pubCache, evictKey)
			}
		}
		p.pubCache[shopID] = cachedPolicyEntry{
			chunks:    append([]policy.Chunk(nil), chunks...),
			expiresAt: cacheNow.Add(publicShopPolicyCacheTTL),
		}
		p.pubCacheMu.Unlock()
	}
	if len(chunks) > 0 {
		return chunks, nil
	}
	return nil, firstErr
}

// ListPublicShops fetches active public shops via UserService/ListPublicShops (public RPC, no JWT)
// and caches the list in-process for 10 minutes (L4 other-shop detection).
func (p *GRPCShopPolicyProvider) ListPublicShops(ctx context.Context) ([]PublicShopInfo, error) {
	if p == nil || p.client == nil {
		return nil, nil
	}
	now := p.nowTime()
	p.shopsMu.RLock()
	if now.Before(p.shopsCache.expiresAt) {
		out := append([]PublicShopInfo(nil), p.shopsCache.shops...)
		p.shopsMu.RUnlock()
		return out, nil
	}
	p.shopsMu.RUnlock()

	const pageSize int32 = 100
	var out []PublicShopInfo
	for page := int32(1); page <= 10; page++ {
		resp, err := resilience.CallWithRetry(
			ctx,
			p.cb,
			2,
			100*time.Millisecond,
			p.timeout,
			resilience.IsTransientGRPCError,
			func(attemptCtx context.Context) (*userv1.ListPublicShopsResponse, error) {
				callCtx := stripOutgoingAuth(attemptCtx)
				return p.client.ListPublicShops(callCtx, &userv1.ListPublicShopsRequest{
					Page:     page,
					PageSize: pageSize,
				})
			},
		)
		if err != nil {
			return nil, err
		}
		shops := resp.GetShops()
		for _, sh := range shops {
			if sh == nil {
				continue
			}
			id := strings.TrimSpace(sh.GetId())
			name := strings.TrimSpace(sh.GetName())
			if id != "" && name != "" {
				out = append(out, PublicShopInfo{ID: id, Name: name})
			}
		}
		if len(shops) < int(pageSize) || (resp.GetTotal() > 0 && int64(len(out)) >= resp.GetTotal()) {
			break
		}
	}

	p.shopsMu.Lock()
	p.shopsCache = cachedShopsEntry{
		shops:     append([]PublicShopInfo(nil), out...),
		expiresAt: p.nowTime().Add(publicShopsListCacheTTL),
	}
	p.shopsMu.Unlock()
	return out, nil
}

// GetShopName resolves a shop's public display name via UserService/GetShop (public RPC, no JWT).
func (p *GRPCShopPolicyProvider) GetShopName(ctx context.Context, shopID string) (string, error) {
	if p == nil || p.client == nil {
		return "", nil
	}
	shopID = strings.TrimSpace(shopID)
	if shopID == "" {
		return "", nil
	}
	now := p.nowTime()
	p.shopNameMu.RLock()
	if entry, ok := p.shopNameCache[shopID]; ok && now.Before(entry.expiresAt) {
		p.shopNameMu.RUnlock()
		return entry.name, nil
	}
	p.shopNameMu.RUnlock()

	resp, err := resilience.CallWithRetry(
		ctx,
		p.cb,
		2,
		100*time.Millisecond,
		p.timeout,
		resilience.IsTransientGRPCError,
		func(attemptCtx context.Context) (*userv1.GetShopResponse, error) {
			callCtx := stripOutgoingAuth(attemptCtx)
			return p.client.GetShop(callCtx, &userv1.GetShopRequest{ShopId: shopID})
		},
	)
	if err != nil {
		return "", err
	}
	name := strings.TrimSpace(resp.GetShop().GetName())
	cacheNow := p.nowTime()
	p.shopNameMu.Lock()
	if p.shopNameCache == nil {
		p.shopNameCache = make(map[string]cachedShopNameEntry)
	}
	if _, exists := p.shopNameCache[shopID]; !exists && len(p.shopNameCache) >= maxPublicShopNameCacheEntries {
		for k, v := range p.shopNameCache {
			if !cacheNow.Before(v.expiresAt) {
				delete(p.shopNameCache, k)
			}
		}
		for len(p.shopNameCache) >= maxPublicShopNameCacheEntries {
			evictKey := ""
			var oldestExp time.Time
			for k, v := range p.shopNameCache {
				if evictKey == "" || v.expiresAt.Before(oldestExp) {
					evictKey = k
					oldestExp = v.expiresAt
				}
			}
			if evictKey == "" {
				break
			}
			delete(p.shopNameCache, evictKey)
		}
	}
	p.shopNameCache[shopID] = cachedShopNameEntry{
		name:      name,
		expiresAt: cacheNow.Add(publicShopNameCacheTTL),
	}
	p.shopNameMu.Unlock()
	return name, nil
}

// ListSiteTemplates reads the active website templates via UserService/ListSiteTemplates (public RPC, no JWT).
func (p *GRPCShopPolicyProvider) ListSiteTemplates(ctx context.Context) ([]SiteTemplate, error) {
	resp, err := resilience.CallWithRetry(
		ctx,
		p.cb,
		2,
		100*time.Millisecond,
		p.timeout,
		resilience.IsTransientGRPCError,
		func(attemptCtx context.Context) (*userv1.ListSiteTemplatesResponse, error) {
			return p.client.ListSiteTemplates(stripOutgoingAuth(attemptCtx), &userv1.ListSiteTemplatesRequest{})
		},
	)
	if err != nil {
		return nil, err
	}
	out := make([]SiteTemplate, 0, len(resp.GetTemplates()))
	for _, t := range resp.GetTemplates() {
		out = append(out, SiteTemplate{ID: t.GetId(), Name: t.GetName(), Category: t.GetCategory(), Description: t.GetDescription(), Tags: t.GetTags()})
	}
	return out, nil
}

// StoreShopPolicyLookup adapts PublicShopPolicyProvider + store.Store to tools.ShopPolicyLookup.
type StoreShopPolicyLookup struct {
	Public PublicShopPolicyProvider
	Store  store.Store
}

// GetPublicShopPolicies delegates to the public shop policy provider (cached 60s).
func (l *StoreShopPolicyLookup) GetPublicShopPolicies(ctx context.Context, shopID, host string) ([]policy.Chunk, error) {
	if l == nil || l.Public == nil {
		return nil, nil
	}
	return l.Public.GetPublicShopPolicies(ctx, shopID, host)
}

// GetShopFAQChunks loads enabled shop FAQ items directly from store without caching
// and reports whether an admin has disabled shop knowledge for this shop.
func (l *StoreShopPolicyLookup) GetShopFAQChunks(ctx context.Context, shopID string) ([]policy.Chunk, bool, error) {
	if l == nil || l.Store == nil {
		return nil, false, nil
	}
	profile, items, err := l.Store.GetShopAssistantProfile(ctx, shopID)
	if err != nil {
		return nil, false, err
	}
	if profile.KnowledgeDisabled {
		return nil, true, nil
	}
	chunks := shopKnowledgeToPolicyChunks(items)
	return chunks, false, nil
}

func shopKnowledgeToPolicyChunks(items []store.ShopKnowledgeItem) []policy.Chunk {
	if len(items) == 0 {
		return nil
	}
	out := make([]policy.Chunk, 0, len(items))
	for _, it := range items {
		if !it.Enabled {
			continue
		}
		q := strings.TrimSpace(it.Question)
		a := strings.TrimSpace(it.Answer)
		if q == "" || a == "" {
			continue
		}
		out = append(out, policy.Chunk{
			ID:       "shop-faq-" + it.ID,
			DocSlug:  "shop-faq",
			DocTitle: "Câu hỏi thường gặp của cửa hàng",
			Section:  q,
			Citation: "/policies",
			Content:  a,
			Source:   "shop_faq",
		})
	}
	return out
}

// Close closes the underlying gRPC connection if owned by this provider.
func (p *GRPCShopPolicyProvider) Close() error {
	if p == nil || p.conn == nil {
		return nil
	}
	return p.conn.Close()
}

// GetShopPolicies fetches the shop's own policies from UserService:
//  1. System site page slug="policies" via GetSitePage (unless status is HIDDEN).
//  2. Storefront config "policies" section(s) via GetSiteByShop (falling back to GetSiteDraft when unpublished).
//
// Strictly filters responses by the verified shopID and forwards only the seller's own JWT.
func (p *GRPCShopPolicyProvider) GetShopPolicies(ctx context.Context, shopID, rawBearer string) ([]policy.Chunk, error) {
	if p == nil || p.client == nil {
		return nil, nil
	}
	shopID = strings.TrimSpace(shopID)
	token := stripBearerPrefix(rawBearer)
	if shopID == "" || token == "" {
		return nil, nil
	}
	authHeader := "Bearer " + token

	var (
		chunks   []policy.Chunk
		firstErr error
	)

	// 1. Dedicated /policies system page (seller view, authorized via seller JWT).
	pageResp, err := resilience.CallWithRetry(
		ctx,
		p.cb,
		2,
		100*time.Millisecond,
		p.timeout,
		resilience.IsTransientGRPCError,
		func(attemptCtx context.Context) (*userv1.GetSitePageResponse, error) {
			callCtx := replaceOutgoingAuth(attemptCtx, authHeader)
			return p.client.GetSitePage(callCtx, &userv1.GetSitePageRequest{
				ShopId: shopID,
				Slug:   "policies",
			})
		},
	)
	if err != nil {
		if status.Code(err) != codes.NotFound {
			firstErr = err
		}
	} else if pg := pageResp.GetPage(); pg != nil &&
		strings.TrimSpace(pg.GetShopId()) == shopID &&
		pg.GetStatus() != userv1.SitePageStatus_SITE_PAGE_STATUS_HIDDEN {
		chunks = append(chunks, extractSitePagePolicyChunks(pg)...)
	}

	// 2. Storefront "policies" section from published site (or draft site if not yet published).
	var siteObj *userv1.Site
	siteResp, err := resilience.CallWithRetry(
		ctx,
		p.cb,
		2,
		100*time.Millisecond,
		p.timeout,
		resilience.IsTransientGRPCError,
		func(attemptCtx context.Context) (*userv1.GetSiteByShopResponse, error) {
			callCtx := replaceOutgoingAuth(attemptCtx, authHeader)
			return p.client.GetSiteByShop(callCtx, &userv1.GetSiteByShopRequest{ShopId: shopID})
		},
	)
	if err == nil && siteResp != nil {
		siteObj = siteResp.GetSite()
	} else if status.Code(err) == codes.NotFound {
		draftResp, draftErr := resilience.CallWithRetry(
			ctx,
			p.cb,
			2,
			100*time.Millisecond,
			p.timeout,
			resilience.IsTransientGRPCError,
			func(attemptCtx context.Context) (*userv1.GetSiteDraftResponse, error) {
				callCtx := replaceOutgoingAuth(attemptCtx, authHeader)
				return p.client.GetSiteDraft(callCtx, &userv1.GetSiteDraftRequest{ShopId: shopID})
			},
		)
		if draftErr == nil && draftResp != nil {
			siteObj = draftResp.GetSite()
		} else if draftErr != nil && status.Code(draftErr) != codes.NotFound && firstErr == nil {
			firstErr = draftErr
		}
	} else if err != nil && firstErr == nil {
		firstErr = err
	}

	if siteObj != nil && strings.TrimSpace(siteObj.GetShopId()) == shopID {
		chunks = append(chunks, extractSiteConfigPolicyChunks(siteObj.GetConfigJson())...)
	}

	chunks = dedupeShopPolicyChunks(chunks)
	if len(chunks) > 0 {
		return chunks, nil
	}
	return nil, firstErr
}

func stripBearerPrefix(raw string) string {
	s := strings.TrimSpace(raw)
	if len(s) >= 7 && strings.EqualFold(s[:7], "Bearer ") {
		s = strings.TrimSpace(s[7:])
	}
	return s
}

func stripOutgoingAuth(ctx context.Context) context.Context {
	if md, ok := metadata.FromOutgoingContext(ctx); ok {
		cloned := md.Copy()
		cloned.Delete(auth.MDAuthorization)
		return metadata.NewOutgoingContext(ctx, cloned)
	}
	return ctx
}

func replaceOutgoingAuth(ctx context.Context, rawBearer string) context.Context {
	ctx = stripOutgoingAuth(ctx)
	return auth.InjectOutgoingGRPC(ctx, rawBearer)
}

func extractSitePagePolicyChunks(page *userv1.SitePage) []policy.Chunk {
	if page == nil {
		return nil
	}
	return policy.ExtractSitePagePolicyChunks(page.GetTitle(), page.GetBlocksJson())
}

func extractSiteConfigPolicyChunks(configJSON string) []policy.Chunk {
	return policy.ExtractSiteConfigPolicyChunks(configJSON)
}

func dedupeShopPolicyChunks(chunks []policy.Chunk) []policy.Chunk {
	return policy.DedupeShopPolicyChunks(chunks)
}

func isSanitizedPlaceholderOnly(s string) bool {
	cleaned := strings.TrimSpace(s)
	if cleaned == "" {
		return true
	}
	cleaned = strings.ReplaceAll(cleaned, sanitizedGuardrailMarker, "")
	cleaned = strings.ReplaceAll(cleaned, sanitizedMarkerText, "")
	cleaned = strings.ReplaceAll(cleaned, "[REDACTED]", "")
	cleaned = strings.TrimSpace(strings.Trim(cleaned, ".,;:!?-\n\t "))
	return cleaned == ""
}

func sanitizeShopPolicyChunks(chunks []policy.Chunk, g guardrail.Engine) ([]policy.Chunk, bool) {
	if len(chunks) == 0 {
		return nil, false
	}
	out := make([]policy.Chunk, 0, len(chunks))
	injectionFound := false
	for _, c := range chunks {
		sec := truncateRunes(strings.TrimSpace(c.Section), maxShopPolicySectionRune)
		body := truncateRunes(strings.TrimSpace(c.Content), maxShopPolicyContentRune)
		src := strings.TrimSpace(c.Source)
		if src == "" {
			src = "shop_policy"
		}
		if g != nil {
			if sec != "" {
				secRes := g.SanitizeUntrustedData(src, sec)
				if secRes.InjectionFound {
					injectionFound = true
				}
				sec = strings.TrimSpace(secRes.SanitizedText)
				if sec != "" {
					sec, _ = g.FilterOutput(sec)
					sec = strings.TrimSpace(sec)
				}
			}
			if body != "" {
				bodyRes := g.SanitizeUntrustedData(src, body)
				if bodyRes.InjectionFound {
					injectionFound = true
				}
				body = strings.TrimSpace(bodyRes.SanitizedText)
				if body != "" {
					body, _ = g.FilterOutput(body)
					body = strings.TrimSpace(body)
				}
			}
		} else {
			sec = strings.TrimSpace(guardrail.StripInvisible(sec))
			body = strings.TrimSpace(guardrail.StripInvisible(body))
		}
		if isSanitizedPlaceholderOnly(body) {
			continue
		}
		if isSanitizedPlaceholderOnly(sec) {
			sec = "Quy định của cửa hàng"
		}
		c.Section = sec
		c.Content = body
		out = append(out, c)
	}
	return out, injectionFound
}

func selectRelevantShopPolicies(chunks []policy.Chunk, query string, topK int) []policy.Chunk {
	return policy.SelectRelevantShopPolicies(chunks, query, topK)
}
