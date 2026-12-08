package service

import (
	"context"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"time"

	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/telemetry"
	"github.com/nexusmart/core/services/assistant/internal/guardrail"
	"github.com/nexusmart/core/services/assistant/internal/policy"
	"github.com/nexusmart/core/services/assistant/internal/resilience"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
)

const (
	maxShopPolicyChunks      = 24
	maxShopPolicySectionRune = 160
	maxShopPolicyContentRune = 800
	sanitizedMarkerText      = "[nội dung đã được lọc]"
)

// ShopPolicyProvider loads shop-specific policy snippets for a verified seller shop_id
// using strictly the seller's own JWT (never a service token or elevated credential).
type ShopPolicyProvider interface {
	GetShopPolicies(ctx context.Context, shopID, rawBearer string) ([]policy.Chunk, error)
}

// GRPCShopPolicyProvider reads shop policies from UserService (dedicated /policies site page
// and storefront policies section) over gRPC with timeout, retry, and circuit breaker.
type GRPCShopPolicyProvider struct {
	conn    *grpc.ClientConn
	client  userv1.UserServiceClient
	timeout time.Duration
	cb      *resilience.CircuitBreaker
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
		client:  client,
		timeout: timeout,
		cb:      cb,
	}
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

func replaceOutgoingAuth(ctx context.Context, rawBearer string) context.Context {
	if md, ok := metadata.FromOutgoingContext(ctx); ok {
		cloned := md.Copy()
		cloned.Delete(auth.MDAuthorization)
		ctx = metadata.NewOutgoingContext(ctx, cloned)
	}
	return auth.InjectOutgoingGRPC(ctx, rawBearer)
}

func extractSitePagePolicyChunks(page *userv1.SitePage) []policy.Chunk {
	if page == nil {
		return nil
	}
	raw := strings.TrimSpace(page.GetBlocksJson())
	if raw == "" {
		return nil
	}
	var blocks []struct {
		Type  string          `json:"type"`
		Props json.RawMessage `json:"props"`
	}
	if err := json.Unmarshal([]byte(raw), &blocks); err != nil {
		return nil
	}

	pageTitle := strings.TrimSpace(page.GetTitle())
	if pageTitle == "" {
		pageTitle = "Chính sách cửa hàng"
	}

	var (
		chunks         []policy.Chunk
		currentHeading = pageTitle
		currentLines   []string
	)
	flush := func() {
		if len(currentLines) == 0 {
			return
		}
		content := strings.TrimSpace(strings.Join(currentLines, "\n"))
		currentLines = nil
		if content == "" {
			return
		}
		chunks = append(chunks, policy.Chunk{
			ID:       fmt.Sprintf("shop-page-%d", len(chunks)+1),
			DocSlug:  "shop-policies-page",
			DocTitle: pageTitle,
			Section:  currentHeading,
			Citation: "/policies",
			Content:  content,
		})
	}

	for _, blk := range blocks {
		switch strings.ToLower(strings.TrimSpace(blk.Type)) {
		case "heading":
			var p struct {
				Text string `json:"text"`
			}
			if json.Unmarshal(blk.Props, &p) == nil && strings.TrimSpace(p.Text) != "" {
				flush()
				currentHeading = strings.TrimSpace(p.Text)
			}
		case "paragraph":
			var p struct {
				Text string `json:"text"`
			}
			if json.Unmarshal(blk.Props, &p) == nil && strings.TrimSpace(p.Text) != "" {
				currentLines = append(currentLines, strings.TrimSpace(p.Text))
			}
		case "list":
			var p struct {
				Items []string `json:"items"`
			}
			if json.Unmarshal(blk.Props, &p) == nil {
				for _, item := range p.Items {
					if trimmed := strings.TrimSpace(item); trimmed != "" {
						currentLines = append(currentLines, "- "+trimmed)
					}
				}
			}
		case "faq":
			var p struct {
				Title string `json:"title"`
				Items []struct {
					Question string `json:"question"`
					Answer   string `json:"answer"`
				} `json:"items"`
			}
			if json.Unmarshal(blk.Props, &p) == nil && len(p.Items) > 0 {
				flush()
				for _, item := range p.Items {
					q := strings.TrimSpace(item.Question)
					a := strings.TrimSpace(item.Answer)
					if q == "" || a == "" {
						continue
					}
					chunks = append(chunks, policy.Chunk{
						ID:       fmt.Sprintf("shop-page-%d", len(chunks)+1),
						DocSlug:  "shop-policies-page",
						DocTitle: pageTitle,
						Section:  q,
						Citation: "/policies",
						Content:  a,
					})
				}
			}
		}
	}
	flush()
	return chunks
}

func extractSiteConfigPolicyChunks(configJSON string) []policy.Chunk {
	raw := strings.TrimSpace(configJSON)
	if raw == "" {
		return nil
	}
	var doc struct {
		Sections []struct {
			Type    string          `json:"type"`
			Visible *bool           `json:"visible"`
			Props   json.RawMessage `json:"props"`
			Blocks  []struct {
				Type  string          `json:"type"`
				Props json.RawMessage `json:"props"`
			} `json:"blocks"`
		} `json:"sections"`
	}
	if err := json.Unmarshal([]byte(raw), &doc); err != nil {
		return nil
	}

	var chunks []policy.Chunk
	appendItem := func(docTitle, heading, detail string) {
		heading = strings.TrimSpace(heading)
		detail = strings.TrimSpace(detail)
		if heading == "" && detail == "" {
			return
		}
		if heading == "" {
			heading = docTitle
		}
		if detail == "" {
			detail = heading
		}
		chunks = append(chunks, policy.Chunk{
			ID:       fmt.Sprintf("shop-site-%d", len(chunks)+1),
			DocSlug:  "shop-site-policies",
			DocTitle: docTitle,
			Section:  heading,
			Citation: "/policies",
			Content:  detail,
		})
	}

	for _, sec := range doc.Sections {
		if !strings.EqualFold(strings.TrimSpace(sec.Type), "policies") {
			continue
		}
		if sec.Visible != nil && !*sec.Visible {
			continue
		}
		var props struct {
			Title string `json:"title"`
			Items []struct {
				Heading string `json:"heading"`
				Detail  string `json:"detail"`
			} `json:"items"`
		}
		_ = json.Unmarshal(sec.Props, &props)
		docTitle := strings.TrimSpace(props.Title)
		if docTitle == "" {
			docTitle = "Chính sách cửa hàng"
		}
		for _, item := range props.Items {
			appendItem(docTitle, item.Heading, item.Detail)
		}
		for _, blk := range sec.Blocks {
			if !strings.EqualFold(strings.TrimSpace(blk.Type), "policy") {
				continue
			}
			var bp struct {
				Heading string `json:"heading"`
				Detail  string `json:"detail"`
			}
			if json.Unmarshal(blk.Props, &bp) == nil {
				appendItem(docTitle, bp.Heading, bp.Detail)
			}
		}
	}
	return chunks
}

func dedupeShopPolicyChunks(chunks []policy.Chunk) []policy.Chunk {
	if len(chunks) == 0 {
		return nil
	}
	seen := make(map[string]struct{}, len(chunks))
	out := make([]policy.Chunk, 0, len(chunks))
	for _, c := range chunks {
		key := policy.NormalizeVietnamese(c.Section) + "\x00" + policy.NormalizeVietnamese(c.Content)
		if key == "\x00" {
			continue
		}
		if _, dup := seen[key]; dup {
			continue
		}
		seen[key] = struct{}{}
		out = append(out, c)
		if len(out) >= maxShopPolicyChunks {
			break
		}
	}
	return out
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
		if g != nil {
			if sec != "" {
				secRes := g.SanitizeUntrustedData("shop_policy", sec)
				if secRes.InjectionFound {
					injectionFound = true
				}
				sec = strings.TrimSpace(secRes.SanitizedText)
			}
			if body != "" {
				bodyRes := g.SanitizeUntrustedData("shop_policy", body)
				if bodyRes.InjectionFound {
					injectionFound = true
				}
				body = strings.TrimSpace(bodyRes.SanitizedText)
			}
		}
		if body == "" || body == sanitizedMarkerText {
			continue
		}
		if sec == "" || sec == sanitizedMarkerText {
			sec = "Chính sách cửa hàng"
		}
		c.Section = sec
		c.Content = body
		out = append(out, c)
	}
	return out, injectionFound
}

func selectRelevantShopPolicies(chunks []policy.Chunk, query string, topK int) []policy.Chunk {
	if len(chunks) == 0 || topK <= 0 {
		return nil
	}
	if len(chunks) == 1 {
		return []policy.Chunk{chunks[0]}
	}

	qTokens := policy.TokenizeVietnamese(query)
	qUni := make(map[string]struct{}, len(qTokens))
	qBi := make(map[string]struct{}, len(qTokens))
	for i, tok := range qTokens {
		qUni[tok] = struct{}{}
		if i+1 < len(qTokens) {
			qBi[tok+"_"+qTokens[i+1]] = struct{}{}
		}
	}

	type scored struct {
		chunk policy.Chunk
		score int
	}
	items := make([]scored, len(chunks))
	for i, c := range chunks {
		tokens := policy.TokenizeVietnamese(c.Section + " " + c.Content)
		seenUni := make(map[string]struct{}, len(tokens))
		seenBi := make(map[string]struct{}, len(tokens))
		score := 0
		for j, tok := range tokens {
			if _, want := qUni[tok]; want {
				if _, dup := seenUni[tok]; !dup {
					seenUni[tok] = struct{}{}
					score++
				}
			}
			if j+1 < len(tokens) {
				bi := tok + "_" + tokens[j+1]
				if _, want := qBi[bi]; want {
					if _, dup := seenBi[bi]; !dup {
						seenBi[bi] = struct{}{}
						score += 3
					}
				}
			}
		}
		items[i] = scored{chunk: c, score: score}
	}

	sort.SliceStable(items, func(i, j int) bool {
		return items[i].score > items[j].score
	})

	limit := min(topK, len(items))
	out := make([]policy.Chunk, limit)
	for i := 0; i < limit; i++ {
		out[i] = items[i].chunk
	}
	return out
}
