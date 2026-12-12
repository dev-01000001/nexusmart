package tools

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	"github.com/nexusmart/core/services/assistant/internal/guardrail"
	"github.com/nexusmart/core/services/assistant/internal/llm"
	"github.com/nexusmart/core/services/assistant/internal/policy"
	"github.com/nexusmart/core/services/assistant/internal/resilience"
	"github.com/nexusmart/core/services/assistant/internal/retriever"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

// Tool names exposed by the AI Assistant registry.
const (
	ToolSearchProducts  = "search_products"
	ToolSearchPolicies  = "search_policies"
	ToolListVouchers    = "list_vouchers"
	ToolGetOrderStatus  = "get_order_status"
	ToolAddToCart       = "add_to_cart"
	ToolHandoffToAgent  = "handoff_to_agent"
	ToolGetSellerReport = "get_seller_report"
)

const maxListVouchers = 8

// VoucherItem is the buyer-facing storefront voucher payload emitted by list_vouchers (H2).
type VoucherItem struct {
	ID                   string `json:"id"`
	Code                 string `json:"code"`
	Name                 string `json:"name"`
	Scope                string `json:"scope,omitempty"`
	ShopID               string `json:"shop_id,omitempty"`
	DiscountType         string `json:"discount_type"`
	ValueVND             int64  `json:"value_vnd"`
	DiscountPercent      int32  `json:"discount_percent"`
	MaxDiscountVND       int64  `json:"max_discount_vnd"`
	MinOrderVND          int64  `json:"min_order_vnd"`
	StartsAt             string `json:"starts_at,omitempty"`
	EndsAt               string `json:"ends_at,omitempty"`
	RemainingQuota       int32  `json:"remaining_quota"`
	IsActive             bool   `json:"is_active"`
	Saved                bool   `json:"saved"`
	Eligible             bool   `json:"eligible"`
	IneligibleReason     string `json:"ineligible_reason"`
	ShortfallVND         int64  `json:"shortfall_vnd"`
	EstimatedDiscountVND int64  `json:"estimated_discount_vnd"`
}

// RegistryOption configures optional dependencies on Registry.
type RegistryOption func(*Registry)

// WithOrderReportClient configures the OrderService.GetSellerReport client used by get_seller_report.
func WithOrderReportClient(c SellerReportClient) RegistryOption {
	return func(r *Registry) {
		r.orderReports = c
	}
}

// WithNow overrides the clock used for Asia/Ho_Chi_Minh report date-range calculation (for unit tests).
func WithNow(fn func() time.Time) RegistryOption {
	return func(r *Registry) {
		r.now = fn
	}
}

// ShopPolicyLookup fetches published shop policy chunks (public RPC, cached 60s)
// and enabled shop FAQ chunks (uncached) for storefront search_policies (L1).
type ShopPolicyLookup interface {
	GetPublicShopPolicies(ctx context.Context, shopID, host string) ([]policy.Chunk, error)
	GetShopFAQChunks(ctx context.Context, shopID string) (chunks []policy.Chunk, knowledgeDisabled bool, err error)
}

// WithShopPolicyLookup configures storefront shop policy & FAQ retrieval for search_policies.
func WithShopPolicyLookup(l ShopPolicyLookup) RegistryOption {
	return func(r *Registry) {
		r.shopPolicyLookup = l
	}
}

// WithPendingCartStore configures the store used to bind add_to_cart confirmations to
// server-side pending actions (Redis in production, in-memory fallback otherwise).
func WithPendingCartStore(store PendingCartStore) RegistryOption {
	return func(r *Registry) {
		r.pendingCart = store
	}
}

// Registry implements tools.Executor with strict role-based tool exposure,
// end-user JWT forwarding, storefront shop isolation, and confirmation checks.
type Registry struct {
	productRet       retriever.ProductRetriever
	policyRet        policy.Retriever
	shopPolicyLookup ShopPolicyLookup
	gw               GatewayClient
	orderReports     SellerReportClient
	guardrail        guardrail.Engine
	pendingCart      PendingCartStore
	pendingCartTTL   time.Duration
	log              *slog.Logger
	now              func() time.Time
}

// NewRegistry constructs a tool Registry.
func NewRegistry(
	productRet retriever.ProductRetriever,
	policyRet policy.Retriever,
	gw GatewayClient,
	g guardrail.Engine,
	log *slog.Logger,
	opts ...RegistryOption,
) *Registry {
	if log == nil {
		log = slog.Default()
	}
	reg := &Registry{
		productRet:     productRet,
		policyRet:      policyRet,
		gw:             gw,
		guardrail:      g,
		pendingCartTTL: defaultPendingCartTTL,
		log:            log,
		now:            time.Now,
	}
	for _, opt := range opts {
		if opt != nil {
			opt(reg)
		}
	}
	if reg.pendingCart == nil {
		reg.pendingCart = NewMemoryPendingCartStore(reg.now)
	}
	return reg
}

func (r *Registry) nowTime() time.Time {
	if r != nil && r.now != nil {
		return r.now()
	}
	return time.Now()
}

// AllowedTools returns the role-filtered set of LLM tool schemas.
// Never exposes checkout, payment, refund-execution, or SQL tools.
func (r *Registry) AllowedTools(role string) []llm.ToolDefinition {
	defs := []llm.ToolDefinition{
		{
			Name:        ToolSearchProducts,
			Description: "Tìm kiếm sản phẩm thực tế trên NexusMart (tự động giới hạn theo đúng cửa hàng đang xem).",
			InputSchema: map[string]any{
				"type": "object",
				"properties": map[string]any{
					"query":         map[string]any{"type": "string", "description": "Từ khóa hoặc mô tả nhu cầu sản phẩm"},
					"shop_id":       map[string]any{"type": "string", "description": "Mã cửa hàng (bị ghi đè bởi ngữ cảnh cửa hàng nếu có)"},
					"category":      map[string]any{"type": "string", "description": "Danh mục sản phẩm"},
					"min_price_vnd": map[string]any{"type": "integer", "description": "Giá tối thiểu (VNĐ)"},
					"max_price_vnd": map[string]any{"type": "integer", "description": "Giá tối đa (VNĐ)"},
					"sort":          map[string]any{"type": "string", "enum": []string{"relevance", "price_asc", "price_desc", "newest"}},
					"page_size":     map[string]any{"type": "integer", "description": "Số sản phẩm tối đa (mặc định 6)"},
				},
			},
		},
		{
			Name:        ToolSearchPolicies,
			Description: "Tra cứu tài liệu quy định, chính sách chung của NexusMart cùng quy định và câu hỏi thường gặp của cửa hàng hiện tại (đổi trả, đổi size, vận chuyển, thanh toán, COD, phí nền tảng, ưu đãi, Flash Sale, bảo mật). Không dùng để liệt kê danh sách mã giảm giá đang hoạt động của cửa hàng (dùng list_vouchers).",
			InputSchema: map[string]any{
				"type":     "object",
				"required": []string{"query"},
				"properties": map[string]any{
					"query": map[string]any{"type": "string", "description": "Câu hỏi hoặc chủ đề chính sách cần tra cứu"},
					"top_k": map[string]any{"type": "integer", "description": "Số đoạn chính sách cần trả về (mặc định 4)"},
				},
			},
		},
		{
			Name:        ToolListVouchers,
			Description: "Liệt kê mã giảm giá đang hoạt động của chính cửa hàng này, kèm điều kiện và (nếu khách hàng đã đăng nhập) mức đủ điều kiện theo giỏ hàng hiện tại.",
			InputSchema: map[string]any{
				"type":       "object",
				"properties": map[string]any{},
			},
		},
		{
			Name:        ToolGetOrderStatus,
			Description: "Tra cứu trạng thái đơn hàng của chính khách hàng đang đăng nhập. Khi khách hỏi đơn gần nhất / mới nhất / vừa đặt, đặt latest=true để trả đúng 1 đơn mới nhất. Khi người mua chưa chỉ rõ đơn và kết quả trả về needs_selection=true cùng danh sách choices (mã NM-), chỉ đưa danh sách lựa chọn ngắn và hỏi người mua chọn đơn cần xem chi tiết.",
			InputSchema: map[string]any{
				"type": "object",
				"properties": map[string]any{
					"order_id": map[string]any{"type": "string", "description": "Mã đơn hàng cụ thể (để trống để xem danh sách đơn gần đây)"},
					"status":   map[string]any{"type": "string", "description": "Lọc trạng thái đơn hàng"},
					"latest":   map[string]any{"type": "boolean", "description": "Chỉ trả về đúng 1 đơn hàng mới nhất của khách hàng"},
				},
			},
		},
		{
			Name:        ToolAddToCart,
			Description: "Thêm SKU sản phẩm vào giỏ hàng của khách hàng (yêu cầu đăng nhập và xác nhận rõ ràng trước khi thực thi).",
			InputSchema: map[string]any{
				"type":     "object",
				"required": []string{"sku_id", "quantity"},
				"properties": map[string]any{
					"sku_id":       map[string]any{"type": "string", "description": "Mã SKU cần thêm vào giỏ"},
					"quantity":     map[string]any{"type": "integer", "description": "Số lượng (> 0)"},
					"product_name": map[string]any{"type": "string", "description": "Tên sản phẩm để hiển thị xác nhận"},
				},
			},
		},
		{
			Name:        ToolHandoffToAgent,
			Description: "Chuyển tiếp hội thoại cho nhân viên cửa hàng, tạo phiếu hỗ trợ (#HT-...) và mở hội thoại tin nhắn với cửa hàng. Khi trả lời khách hàng, nêu mã phiếu (ticket_code) và không hiển thị chuỗi UUID nội bộ hoặc tự bịa khung giờ hỗ trợ.",
			InputSchema: map[string]any{
				"type": "object",
				"properties": map[string]any{
					"shop_id": map[string]any{"type": "string", "description": "Mã cửa hàng cần liên hệ"},
					"reason":  map[string]any{"type": "string", "description": "Lý do chuyển tiếp"},
					"summary": map[string]any{"type": "string", "description": "Tóm tắt vấn đề của khách hàng"},
				},
			},
		},
	}

	if strings.EqualFold(strings.TrimSpace(role), "seller") {
		defs = append(defs, llm.ToolDefinition{
			Name:        ToolGetSellerReport,
			Description: "Xem báo cáo kinh doanh (doanh thu tính bằng đồng, số đơn, tỷ lệ hủy, số dư, sản phẩm bán chạy) của chính cửa hàng người bán.",
			InputSchema: map[string]any{
				"type": "object",
				"properties": map[string]any{
					"period":   map[string]any{"type": "string", "description": "Khoảng thời gian báo cáo (ví dụ: 7d, 30d, 90d, this_week, this_month)"},
					"question": map[string]any{"type": "string", "description": "Câu hỏi kinh doanh của người bán"},
				},
			},
		})
	}

	return defs
}

// Execute dispatches and enforces RBAC, shop isolation, auth, confirmation, and JWT forwarding.
func (r *Registry) Execute(ctx context.Context, cc CallContext, name string, args map[string]any) Result {
	if args == nil {
		args = map[string]any{}
	}
	switch name {
	case ToolSearchProducts:
		return r.execSearchProducts(ctx, cc, args)
	case ToolSearchPolicies:
		return r.execSearchPolicies(ctx, cc, args)
	case ToolListVouchers:
		return r.execListVouchers(ctx, cc)
	case ToolGetOrderStatus:
		return r.execGetOrderStatus(ctx, cc, args)
	case ToolAddToCart:
		return r.execAddToCart(ctx, cc, args)
	case ToolGetSellerReport:
		return r.execGetSellerReport(ctx, cc, args)
	case ToolHandoffToAgent:
		return r.execHandoffToAgent(ctx, cc, args)
	default:
		return Result{
			Name:  name,
			OK:    false,
			Error: "công cụ không được hỗ trợ hoặc không nằm trong phạm vi cho phép",
		}
	}
}

func (r *Registry) execSearchProducts(ctx context.Context, cc CallContext, args map[string]any) Result {
	if r.productRet == nil {
		return Result{Name: ToolSearchProducts, OK: false, Error: "dịch vụ tìm kiếm sản phẩm tạm thời chưa khả dụng"}
	}

	// CRITICAL TENANT ISOLATION: storefront cc.ShopID always overrides LLM-supplied shop_id.
	shopID := stringArg(args, "shop_id")
	if scoped := strings.TrimSpace(cc.ShopID); scoped != "" {
		shopID = scoped
	}

	pageSize := int32Arg(args, "page_size", 6)
	if pageSize <= 0 {
		pageSize = 6
	}
	if pageSize > 20 {
		pageSize = 20
	}

	q := retriever.SearchQuery{
		Query:       stringArg(args, "query"),
		ShopID:      shopID,
		Category:    stringArg(args, "category"),
		MinPriceVND: int64Arg(args, "min_price_vnd", 0),
		MaxPriceVND: int64Arg(args, "max_price_vnd", 0),
		Sort:        stringArg(args, "sort"),
		Page:        1,
		PageSize:    pageSize,
	}

	hits, total, err := r.productRet.Search(ctx, q)
	if err != nil {
		r.log.Warn("search_products failed", slog.String("error", err.Error()))
		return Result{Name: ToolSearchProducts, OK: false, Error: "Không thể tìm kiếm sản phẩm lúc này. Vui lòng thử lại sau."}
	}

	// Defense-in-depth post-filter & full product/SKU sanitization even if upstream retriever is a custom stub (H-19).
	safeHits := make([]retriever.ProductHit, 0, len(hits))
	for _, h := range hits {
		if shopID != "" && h.ShopID != shopID {
			continue
		}
		safeHits = append(safeHits, retriever.SanitizeProductHit(h, r.guardrail))
	}
	if shopID != "" && int64(len(safeHits)) < total && len(safeHits) != len(hits) {
		total = int64(len(safeHits))
	}

	return Result{
		Name:    ToolSearchProducts,
		OK:      true,
		Private: false,
		Data: map[string]any{
			"shop_id":  shopID,
			"products": safeHits,
			"total":    total,
			"count":    len(safeHits),
		},
	}
}

func (r *Registry) execSearchPolicies(ctx context.Context, cc CallContext, args map[string]any) Result {
	if r.policyRet == nil {
		return Result{Name: ToolSearchPolicies, OK: false, Error: "kho tài liệu chính sách tạm thời chưa khả dụng"}
	}
	query := stringArg(args, "query")
	if query == "" {
		return Result{Name: ToolSearchPolicies, OK: false, Error: "vui lòng cung cấp nội dung chính sách cần tra cứu"}
	}
	topK := int(int32Arg(args, "top_k", 4))
	if topK <= 0 {
		topK = 4
	}
	if topK > 6 {
		topK = 6
	}

	platformChunks, err := r.policyRet.Search(ctx, query, topK)
	if err != nil {
		r.log.Warn("search_policies failed", slog.String("error", err.Error()))
		return Result{Name: ToolSearchPolicies, OK: false, Error: "không thể tra cứu chính sách lúc này"}
	}
	chunks := make([]policy.Chunk, 0, len(platformChunks)+8)
	for _, c := range platformChunks {
		c.Source = "platform"
		chunks = append(chunks, c)
	}

	shopID := strings.TrimSpace(cc.ShopID)
	if shopID != "" && r.shopPolicyLookup != nil {
		faqChunks, knowledgeDisabled, faqErr := r.shopPolicyLookup.GetShopFAQChunks(ctx, shopID)
		if faqErr != nil {
			r.log.WarnContext(ctx, "search_policies load shop FAQ failed; continuing",
				slog.String("shop_id", shopID),
				slog.String("error", faqErr.Error()),
			)
		}
		if !knowledgeDisabled {
			rawShopPolicy, spErr := r.shopPolicyLookup.GetPublicShopPolicies(ctx, shopID, cc.SiteHost)
			if spErr != nil {
				r.log.WarnContext(ctx, "search_policies load public shop policies failed; continuing",
					slog.String("shop_id", shopID),
					slog.String("error", spErr.Error()),
				)
			} else if len(rawShopPolicy) > 0 {
				sanitized := sanitizeToolShopChunks(rawShopPolicy, r.guardrail, "shop_policy", "Quy định của cửa hàng")
				selected := policy.SelectRelevantShopPolicies(sanitized, query, 3)
				chunks = append(chunks, selected...)
			}
			if len(faqChunks) > 0 {
				sanitizedFAQ := sanitizeToolShopChunks(faqChunks, r.guardrail, "shop_faq", "Câu hỏi thường gặp của cửa hàng")
				selectedFAQ := policy.SelectRelevantShopPolicies(sanitizedFAQ, query, 5)
				chunks = append(chunks, selectedFAQ...)
			}
		}
	}

	citations := make([]string, 0, len(chunks))
	seen := make(map[string]struct{}, len(chunks))
	for _, c := range chunks {
		if c.Citation == "" {
			continue
		}
		if _, dup := seen[c.Citation]; !dup {
			seen[c.Citation] = struct{}{}
			citations = append(citations, c.Citation)
		}
	}

	return Result{
		Name:    ToolSearchPolicies,
		OK:      true,
		Private: false,
		Data: map[string]any{
			"chunks":    chunks,
			"citations": citations,
			"count":     len(chunks),
		},
	}
}

func sanitizeToolShopChunks(chunks []policy.Chunk, g guardrail.Engine, source, docTitle string) []policy.Chunk {
	if len(chunks) == 0 {
		return nil
	}
	out := make([]policy.Chunk, 0, len(chunks))
	for _, c := range chunks {
		sec := policy.TruncateRunes(strings.TrimSpace(c.Section), policy.MaxShopPolicySectionRune)
		body := policy.TruncateRunes(strings.TrimSpace(c.Content), policy.MaxShopPolicyContentRune)
		if g != nil {
			if sec != "" {
				sec = strings.TrimSpace(g.SanitizeUntrustedData(source, sec).SanitizedText)
			}
			if body != "" {
				body = strings.TrimSpace(g.SanitizeUntrustedData(source, body).SanitizedText)
			}
		}
		if isOnlySanitizedPlaceholder(body) {
			continue
		}
		if isOnlySanitizedPlaceholder(sec) {
			sec = docTitle
		}
		c.DocTitle = docTitle
		c.Section = sec
		c.Content = body
		c.Citation = "/policies"
		c.Source = source
		out = append(out, c)
	}
	return out
}

func isOnlySanitizedPlaceholder(s string) bool {
	cleaned := strings.TrimSpace(s)
	if cleaned == "" {
		return true
	}
	cleaned = strings.ReplaceAll(cleaned, "[nội dung không hợp lệ đã bị lọc]", "")
	cleaned = strings.ReplaceAll(cleaned, "[nội dung đã được lọc]", "")
	cleaned = strings.TrimSpace(strings.Trim(cleaned, ".,;:!?-\n\t "))
	return cleaned == ""
}

func (r *Registry) execListVouchers(ctx context.Context, cc CallContext) Result {
	shopID := strings.TrimSpace(cc.ShopID)
	if shopID == "" {
		return Result{
			Name:  ToolListVouchers,
			OK:    false,
			Error: "Chỉ tra cứu mã giảm giá trên website cửa hàng.",
		}
	}
	if r.gw == nil {
		return Result{
			Name:  ToolListVouchers,
			OK:    false,
			Error: "Dịch vụ mã giảm giá tạm thời chưa khả dụng.",
		}
	}

	var (
		hasCartSubtotal bool
		cartSubtotalVND int64
	)
	if sanitizeBearerToken(cc.RawBearer) != "" {
		cartMap, cartErr := r.gw.GetCart(ctx, cc.RawBearer, shopID)
		if cartErr != nil {
			r.log.WarnContext(ctx, "list_vouchers get_cart failed; continuing without cart subtotal",
				slog.String("shop_id", shopID),
				slog.String("error", cartErr.Error()),
			)
		} else if subtotal := computeShopCartSubtotalVND(cartMap, shopID); subtotal > 0 {
			hasCartSubtotal = true
			cartSubtotalVND = subtotal
		}
	}

	orderAmountVND := int64(0)
	if hasCartSubtotal {
		orderAmountVND = cartSubtotalVND
	}
	rawVouchers, err := r.gw.ListShopVouchers(ctx, cc.RawBearer, shopID, orderAmountVND)
	if err != nil {
		r.log.WarnContext(ctx, "list_vouchers gateway call failed",
			slog.String("shop_id", shopID),
			slog.String("error", err.Error()),
		)
		return Result{
			Name:    ToolListVouchers,
			OK:      false,
			Private: hasCartSubtotal,
			Error:   "Không thể tra cứu mã giảm giá lúc này. Vui lòng thử lại sau.",
		}
	}

	items := make([]VoucherItem, 0, len(rawVouchers))
	for _, raw := range rawVouchers {
		if raw == nil {
			continue
		}
		scope := strings.ToUpper(strings.TrimSpace(stringFromAny(raw["scope"])))
		if scope != "SHOP" {
			continue
		}
		if !boolFromAny(raw["is_active"]) {
			continue
		}
		vShopID := strings.TrimSpace(stringFromAny(raw["shop_id"]))
		if vShopID != shopID {
			continue
		}

		discountType := strings.ToUpper(strings.TrimSpace(stringFromAny(raw["discount_type"])))
		valueVND := int64FromAny(raw["value_vnd"])
		if valueVND < 0 {
			valueVND = 0
		}
		discountPct := int32FromAny(raw["discount_percent"])
		if discountPct < 0 {
			discountPct = 0
		}
		maxDiscountVND := int64FromAny(raw["max_discount_vnd"])
		if maxDiscountVND < 0 {
			maxDiscountVND = 0
		}
		minOrderVND := int64FromAny(raw["min_order_vnd"])
		if minOrderVND < 0 {
			minOrderVND = 0
		}
		remQuota := int32FromAny(raw["remaining_quota"])
		if remQuota < 0 {
			remQuota = 0
		}

		eligible := boolFromAny(raw["eligible"])
		rawIneligibleReason := strings.TrimSpace(stringFromAny(raw["ineligible_reason"]))

		var (
			shortfallVND         int64
			estimatedDiscountVND int64
		)
		if hasCartSubtotal {
			if minOrderVND > 0 && cartSubtotalVND < minOrderVND {
				shortfallVND = minOrderVND - cartSubtotalVND
				eligible = false
			}
			if eligible {
				estimatedDiscountVND = computeEstimatedVoucherDiscountVND(discountType, valueVND, discountPct, maxDiscountVND, cartSubtotalVND)
			}
		}
		ineligibleReason := localizeVoucherIneligibleReason(rawIneligibleReason, eligible, minOrderVND, shortfallVND)

		items = append(items, VoucherItem{
			ID:                   strings.TrimSpace(stringFromAny(raw["id"])),
			Code:                 strings.TrimSpace(stringFromAny(raw["code"])),
			Name:                 strings.TrimSpace(stringFromAny(raw["name"])),
			Scope:                scope,
			ShopID:               vShopID,
			DiscountType:         discountType,
			ValueVND:             valueVND,
			DiscountPercent:      discountPct,
			MaxDiscountVND:       maxDiscountVND,
			MinOrderVND:          minOrderVND,
			StartsAt:             strings.TrimSpace(stringFromAny(raw["starts_at"])),
			EndsAt:               strings.TrimSpace(stringFromAny(raw["ends_at"])),
			RemainingQuota:       remQuota,
			IsActive:             true,
			Saved:                boolFromAny(raw["saved"]),
			Eligible:             eligible,
			IneligibleReason:     ineligibleReason,
			ShortfallVND:         shortfallVND,
			EstimatedDiscountVND: estimatedDiscountVND,
		})
	}

	sort.SliceStable(items, func(i, j int) bool {
		a, b := items[i], items[j]
		if a.Eligible != b.Eligible {
			return a.Eligible
		}
		da := voucherSortDiscountVND(a, hasCartSubtotal, cartSubtotalVND)
		db := voucherSortDiscountVND(b, hasCartSubtotal, cartSubtotalVND)
		if da != db {
			return da > db
		}
		if a.DiscountPercent != b.DiscountPercent {
			return a.DiscountPercent > b.DiscountPercent
		}
		if a.MinOrderVND != b.MinOrderVND {
			return a.MinOrderVND < b.MinOrderVND
		}
		return a.Code < b.Code
	})

	if len(items) > maxListVouchers {
		items = items[:maxListVouchers]
	}

	data := map[string]any{
		"vouchers": items,
	}
	if hasCartSubtotal {
		data["cart_subtotal_vnd"] = cartSubtotalVND
	}
	return Result{
		Name:    ToolListVouchers,
		OK:      true,
		Private: hasCartSubtotal,
		Data:    data,
	}
}

var minimumOrderAmountRe = regexp.MustCompile(`^minimum order\s+(\d+)\b`)

// localizeVoucherIneligibleReason converts raw English/code reasons returned by promotion
// into concise buyer-facing Vietnamese strings conforming to the NexusMart glossary.
// It never leaks raw English strings or internal error codes.
func localizeVoucherIneligibleReason(raw string, eligible bool, minOrderVND, shortfallVND int64) string {
	if eligible {
		return ""
	}
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	lower := strings.ToLower(trimmed)
	upper := strings.ToUpper(trimmed)
	switch {
	case lower == "voucher has been deleted":
		return "Mã giảm giá đã bị xóa."
	case lower == "voucher is paused":
		return "Mã giảm giá đang tạm ngưng."
	case lower == "voucher is inactive":
		return "Mã giảm giá hiện không còn hiệu lực."
	case lower == "voucher has not started yet":
		return "Mã chưa đến thời gian áp dụng."
	case lower == "voucher has expired":
		return "Mã giảm giá đã hết hạn sử dụng."
	case lower == "voucher is out of quota":
		return "Mã giảm giá đã hết lượt sử dụng."
	case lower == "voucher budget exhausted":
		return "Mã giảm giá đã hết ngân sách khuyến mãi."
	case lower == "per-user usage limit reached":
		return "Bạn đã dùng hết lượt áp dụng mã này."
	case strings.HasPrefix(upper, "VOUCHER_NEW_USER_ONLY"):
		return "Mã chỉ áp dụng cho khách hàng mua lần đầu tại cửa hàng."
	case strings.HasPrefix(upper, "ORDER_HISTORY_CHECK_UNAVAILABLE"):
		return "Không thể xác minh lịch sử đơn hàng lúc này. Vui lòng thử lại sau."
	case strings.HasPrefix(lower, "minimum order"):
		if shortfallVND > 0 {
			return ""
		}
		minVND := minOrderVND
		if minVND <= 0 {
			if m := minimumOrderAmountRe.FindStringSubmatch(lower); len(m) == 2 {
				if parsed, err := strconv.ParseInt(m[1], 10, 64); err == nil && parsed > 0 {
					minVND = parsed
				}
			}
		}
		if minVND > 0 {
			return fmt.Sprintf("Áp dụng cho đơn từ %s", formatVND(minVND))
		}
		return "Mã giảm giá chưa đủ điều kiện áp dụng."
	default:
		return "Mã giảm giá chưa đủ điều kiện áp dụng."
	}
}

func formatVND(amount int64) string {
	neg := amount < 0
	if neg {
		amount = -amount
	}
	raw := strconv.FormatInt(amount, 10)
	n := len(raw)
	if n <= 3 {
		if neg {
			return "-" + raw + "₫"
		}
		return raw + "₫"
	}
	var b strings.Builder
	if neg {
		b.WriteByte('-')
	}
	rem := n % 3
	if rem > 0 {
		b.WriteString(raw[:rem])
		b.WriteByte('.')
	}
	for i := rem; i < n; i += 3 {
		if i > rem {
			b.WriteByte('.')
		}
		b.WriteString(raw[i : i+3])
	}
	b.WriteString("₫")
	return b.String()
}

func computeEstimatedVoucherDiscountVND(discountType string, valueVND int64, discountPct int32, maxDiscountVND, subtotalVND int64) int64 {
	switch discountType {
	case "FIXED":
		if valueVND > 0 {
			return valueVND
		}
		return 0
	case "PERCENT":
		if subtotalVND <= 0 || discountPct <= 0 {
			return 0
		}
		est := (subtotalVND * int64(discountPct)) / 100
		if maxDiscountVND > 0 && est > maxDiscountVND {
			est = maxDiscountVND
		}
		if est < 0 {
			return 0
		}
		return est
	default:
		return 0
	}
}

func voucherSortDiscountVND(v VoucherItem, hasCartSubtotal bool, cartSubtotalVND int64) int64 {
	if v.EstimatedDiscountVND > 0 {
		return v.EstimatedDiscountVND
	}
	switch v.DiscountType {
	case "FIXED":
		return v.ValueVND
	case "PERCENT":
		if hasCartSubtotal && cartSubtotalVND > 0 {
			return computeEstimatedVoucherDiscountVND(v.DiscountType, v.ValueVND, v.DiscountPercent, v.MaxDiscountVND, cartSubtotalVND)
		}
		if v.MaxDiscountVND > 0 {
			return v.MaxDiscountVND
		}
		if v.MinOrderVND > 0 && v.DiscountPercent > 0 {
			return (v.MinOrderVND * int64(v.DiscountPercent)) / 100
		}
		return 0
	default:
		return v.ValueVND
	}
}

func computeShopCartSubtotalVND(rawCart map[string]any, shopID string) int64 {
	if len(rawCart) == 0 || shopID == "" {
		return 0
	}
	if inner, ok := rawCart["cart"].(map[string]any); ok && inner != nil {
		rawCart = inner
	}
	var subtotal int64
	if rawGroups, hasGroups := rawCart["shop_groups"]; hasGroups {
		for _, g := range toMapSlice(rawGroups) {
			if strings.TrimSpace(stringFromAny(g["shop_id"])) != shopID {
				continue
			}
			for _, it := range toMapSlice(g["items"]) {
				if itShop := strings.TrimSpace(stringFromAny(it["shop_id"])); itShop != "" && itShop != shopID {
					continue
				}
				if boolFromAny(it["unavailable"]) {
					continue
				}
				price := int64FromAny(it["price_vnd"])
				qty := int64FromAny(it["quantity"])
				if price > 0 && qty > 0 {
					subtotal += price * qty
				}
			}
		}
		return subtotal
	}
	return 0
}

func pickLatestOrder(orders []map[string]any) map[string]any {
	if len(orders) == 0 {
		return nil
	}
	best := orders[0]
	bestTime, hasBest := parseOrderCreatedAt(best)
	for _, o := range orders[1:] {
		ts, ok := parseOrderCreatedAt(o)
		if ok && (!hasBest || ts.After(bestTime)) {
			best = o
			bestTime = ts
			hasBest = true
		}
	}
	return best
}

func parseOrderCreatedAt(order map[string]any) (time.Time, bool) {
	raw := strings.TrimSpace(stringFromAny(order["created_at"]))
	if raw == "" {
		return time.Time{}, false
	}
	if ts, err := time.Parse(time.RFC3339Nano, raw); err == nil {
		return ts, true
	}
	if ts, err := time.Parse(time.RFC3339, raw); err == nil {
		return ts, true
	}
	return time.Time{}, false
}

func (r *Registry) execGetOrderStatus(ctx context.Context, cc CallContext, args map[string]any) Result {
	if sanitizeBearerToken(cc.RawBearer) == "" {
		return Result{
			Name:         ToolGetOrderStatus,
			OK:           false,
			RequiresAuth: true,
			Private:      true,
			Error:        "bạn cần đăng nhập để tra cứu trạng thái đơn hàng",
		}
	}
	if r.gw == nil {
		return Result{Name: ToolGetOrderStatus, OK: false, Private: true, Error: "dịch vụ đơn hàng tạm thời chưa khả dụng"}
	}

	orderID := stringArg(args, "order_id")
	if orderID != "" {
		order, err := r.gw.GetOrder(ctx, cc.RawBearer, orderID)
		if err != nil {
			// OrderService.GetOrder keys by UUID id; if buyer provided a human-readable order_code
			// (e.g. NM-YYYYMMDD-XXXXXXXX) and GetOrder returned 404/400, resolve it within the
			// buyer's own orders (strictly using buyer's own JWT and storefront scope).
			var statusErr *resilience.HTTPStatusError
			if errors.As(err, &statusErr) &&
				(statusErr.StatusCode == http.StatusNotFound || statusErr.StatusCode == http.StatusBadRequest) &&
				!isUUIDString(orderID) {
				if matched := r.lookupBuyerOrderByCode(ctx, cc, orderID); matched != nil {
					order = matched
					err = nil
				}
			}
		}
		if err != nil {
			return mapOrderError(ToolGetOrderStatus, err)
		}
		if scopedShop := strings.TrimSpace(cc.ShopID); scopedShop != "" && !orderBelongsToStorefront(order, scopedShop) {
			return Result{
				Name:    ToolGetOrderStatus,
				OK:      false,
				Private: true,
				Error:   errOrderNotFoundOrForbidden,
			}
		}
		return Result{
			Name:    ToolGetOrderStatus,
			OK:      true,
			Private: true,
			Data: map[string]any{
				"order": order,
			},
		}
	}

	orders, err := r.gw.ListBuyerOrders(ctx, cc.RawBearer, cc.ShopID, normalizeOrderStatusFilter(stringArg(args, "status")))
	if err != nil {
		return mapOrderError(ToolGetOrderStatus, err)
	}
	if boolFromAny(args["latest"]) && len(orders) > 0 {
		newest := pickLatestOrder(orders)
		return Result{
			Name:    ToolGetOrderStatus,
			OK:      true,
			Private: true,
			Data: map[string]any{
				"order":  newest,
				"orders": []map[string]any{newest},
				"count":  1,
				"latest": true,
			},
		}
	}
	data := map[string]any{
		"orders": orders,
		"count":  len(orders),
	}
	if len(orders) == 1 {
		data["order"] = orders[0]
	} else if len(orders) > 1 {
		data["needs_selection"] = true
		data["choices"] = buildOrderSelectionChoices(orders, 5)
		data["prompt"] = "Bạn hiện có nhiều đơn hàng phù hợp. Vui lòng chọn mã đơn hàng bạn muốn kiểm tra chi tiết."
	}
	return Result{
		Name:    ToolGetOrderStatus,
		OK:      true,
		Private: true,
		Data:    data,
	}
}

type preparedAddToCart struct {
	scopedShop     string
	skuID          string
	qty            int32
	requestedQty   int32
	availableStock int32
	clampedToStock bool
	skuCode        string
	productID      string
	productName    string
	variantLabel   string
	priceVND       int64
}

func (r *Registry) prepareAddToCart(ctx context.Context, cc CallContext, args map[string]any) (preparedAddToCart, *Result) {
	if sanitizeBearerToken(cc.RawBearer) == "" {
		res := Result{
			Name:         ToolAddToCart,
			OK:           false,
			RequiresAuth: true,
			Private:      true,
			Error:        "bạn cần đăng nhập để thêm sản phẩm vào giỏ hàng",
		}
		return preparedAddToCart{}, &res
	}

	skuID := stringArg(args, "sku_id")
	if skuID == "" {
		res := Result{
			Name:    ToolAddToCart,
			OK:      false,
			Private: true,
			Error:   "vui lòng chọn phân loại (SKU) cụ thể trước khi thêm vào giỏ hàng",
		}
		return preparedAddToCart{}, &res
	}

	qty := int32Arg(args, "quantity", 1)
	if qty <= 0 {
		res := Result{
			Name:    ToolAddToCart,
			OK:      false,
			Private: true,
			Error:   "số lượng sản phẩm phải lớn hơn 0",
		}
		return preparedAddToCart{}, &res
	}

	scopedShop := strings.TrimSpace(cc.ShopID)
	skuInfo, skuErr := r.resolveSKUForCart(ctx, scopedShop, skuID)
	if errors.Is(skuErr, retriever.ErrSKUNotFound) {
		errMsg := "Sản phẩm không tồn tại hoặc đã ngừng bán."
		if scopedShop != "" {
			errMsg = "Sản phẩm không thuộc cửa hàng này hoặc đã ngừng bán."
		}
		res := Result{
			Name:    ToolAddToCart,
			OK:      false,
			Private: true,
			Error:   errMsg,
		}
		return preparedAddToCart{}, &res
	}
	if scopedShop != "" {
		if skuErr != nil {
			r.log.Warn("add_to_cart sku verification failed", slog.String("sku_id", skuID), slog.String("error", skuErr.Error()))
			res := Result{
				Name:    ToolAddToCart,
				OK:      false,
				Private: true,
				Error:   "không thể xác minh sản phẩm của cửa hàng lúc này",
			}
			return preparedAddToCart{}, &res
		}
		if skuInfo == nil || skuInfo.ShopID != scopedShop || !skuInfo.IsActive {
			res := Result{
				Name:    ToolAddToCart,
				OK:      false,
				Private: true,
				Error:   "Sản phẩm không thuộc cửa hàng này hoặc đã ngừng bán.",
			}
			return preparedAddToCart{}, &res
		}
	} else if skuInfo != nil && !skuInfo.IsActive {
		res := Result{
			Name:    ToolAddToCart,
			OK:      false,
			Private: true,
			Error:   "Sản phẩm không tồn tại hoặc đã ngừng bán.",
		}
		return preparedAddToCart{}, &res
	}

	out := preparedAddToCart{
		scopedShop:   scopedShop,
		skuID:        skuID,
		qty:          qty,
		requestedQty: qty,
		productName:  stringArg(args, "product_name"),
		priceVND:     int64Arg(args, "price_vnd", 0),
	}
	if skuInfo != nil {
		if skuInfo.AvailableStock <= 0 {
			targetShop := scopedShop
			if targetShop == "" {
				targetShop = strings.TrimSpace(skuInfo.ShopID)
			}
			alts := r.findInStockAlternatives(ctx, skuInfo.ProductID, targetShop, 3)
			data := map[string]any{
				"out_of_stock": true,
				"sku_id":       strings.TrimSpace(skuInfo.ID),
				"product_id":   strings.TrimSpace(skuInfo.ProductID),
				"product_name": strings.TrimSpace(skuInfo.ProductName),
			}
			if len(alts) > 0 {
				data["alternatives"] = alts
				data["products"] = alts
			}
			res := Result{
				Name:                 ToolAddToCart,
				OK:                   false,
				RequiresConfirmation: false,
				Private:              true,
				Error:                "Sản phẩm hiện đã hết hàng, không thể thêm vào giỏ hàng.",
				Data:                 data,
			}
			return preparedAddToCart{}, &res
		}
		out.availableStock = skuInfo.AvailableStock
		if out.qty > skuInfo.AvailableStock {
			out.qty = skuInfo.AvailableStock
			out.clampedToStock = true
		}
		if canonicalID := strings.TrimSpace(skuInfo.ID); canonicalID != "" {
			out.skuID = canonicalID
		}
		out.skuCode = strings.TrimSpace(skuInfo.SKUCode)
		out.productID = strings.TrimSpace(skuInfo.ProductID)
		if name := strings.TrimSpace(skuInfo.ProductName); name != "" {
			out.productName = name
		}
		if v := strings.TrimSpace(skuInfo.Name); v != "" && !strings.EqualFold(v, "default") {
			out.variantLabel = v
		}
		if skuInfo.PriceVND > 0 {
			out.priceVND = skuInfo.PriceVND
		}
	}
	return out, nil
}

// execAddToCart is invoked by the LLM tool loop and ALWAYS saves a pending server-side
// confirmation card without mutating the cart directly. Actual cart mutation happens only
// when the server consumes the pending action via ConfirmPendingAddToCart on a confirmed turn.
func (r *Registry) execAddToCart(ctx context.Context, cc CallContext, args map[string]any) Result {
	prepared, errRes := r.prepareAddToCart(ctx, cc, args)
	if errRes != nil {
		return *errRes
	}

	pendingAction := PendingCartAction{
		SKUID:    prepared.skuID,
		Quantity: prepared.qty,
	}
	if r.pendingCart != nil {
		if saveErr := r.pendingCart.SavePendingCart(ctx, cc.UserID, prepared.scopedShop, pendingAction, r.pendingCartTTL); saveErr != nil {
			r.log.WarnContext(ctx, "failed to save pending add_to_cart confirmation",
				slog.String("user_id", cc.UserID),
				slog.String("shop_id", prepared.scopedShop),
				slog.String("error", saveErr.Error()),
			)
		}
	}
	displayLabel := strings.TrimSpace(prepared.productName)
	if prepared.variantLabel != "" && !strings.EqualFold(prepared.variantLabel, "default") {
		if displayLabel != "" {
			displayLabel = fmt.Sprintf("%s (%s)", displayLabel, prepared.variantLabel)
		} else {
			displayLabel = prepared.variantLabel
		}
	}
	if displayLabel == "" {
		displayLabel = "sản phẩm đã chọn"
	}
	confirmMsg := fmt.Sprintf("Vui lòng xác nhận thêm %d × %s vào giỏ hàng của bạn.", prepared.qty, displayLabel)
	if prepared.clampedToStock {
		confirmMsg = fmt.Sprintf(
			"Cửa hàng chỉ còn %d sản phẩm %s, nên hệ thống điều chỉnh từ %d xuống tối đa %d. Vui lòng xác nhận thêm vào giỏ hàng.",
			prepared.availableStock, displayLabel, prepared.requestedQty, prepared.qty,
		)
	}
	data := map[string]any{
		"action":       ToolAddToCart,
		"sku_id":       prepared.skuID,
		"quantity":     prepared.qty,
		"product_name": prepared.productName,
		"message":      confirmMsg,
	}
	if prepared.availableStock > 0 {
		data["available_stock"] = prepared.availableStock
	}
	if prepared.clampedToStock {
		data["requested_quantity"] = prepared.requestedQty
		data["clamped_to_stock"] = true
	}
	if prepared.skuCode != "" {
		data["sku_code"] = prepared.skuCode
	}
	if prepared.productID != "" {
		data["product_id"] = prepared.productID
	}
	if prepared.variantLabel != "" {
		data["variant_label"] = prepared.variantLabel
	}
	if prepared.priceVND > 0 {
		data["price_vnd"] = prepared.priceVND
	}
	return Result{
		Name:                 ToolAddToCart,
		OK:                   true,
		RequiresConfirmation: true,
		Private:              true,
		Data:                 data,
	}
}

// ConfirmPendingAddToCart atomically consumes the pending add_to_cart action stored for
// (cc.UserID, cc.ShopID) and executes it via the Gateway under the caller's own JWT after
// re-verifying shop ownership, active status, and stock availability.
// Returns executed=false without mutating anything when the caller is unauthenticated or no
// pending action exists.
func (r *Registry) ConfirmPendingAddToCart(ctx context.Context, cc CallContext) (PendingCartAction, Result, bool) {
	if sanitizeBearerToken(cc.RawBearer) == "" || strings.TrimSpace(cc.UserID) == "" {
		return PendingCartAction{}, Result{}, false
	}
	if r.pendingCart == nil {
		return PendingCartAction{}, Result{}, false
	}

	scopedShop := strings.TrimSpace(cc.ShopID)
	action, found, err := r.pendingCart.TakePendingCart(ctx, cc.UserID, scopedShop)
	if err != nil {
		r.log.WarnContext(ctx, "failed to consume pending add_to_cart confirmation",
			slog.String("user_id", cc.UserID),
			slog.String("shop_id", scopedShop),
			slog.String("error", err.Error()),
		)
		return PendingCartAction{}, Result{}, false
	}
	if !found {
		return PendingCartAction{}, Result{}, false
	}

	prepared, errRes := r.prepareAddToCart(ctx, cc, map[string]any{
		"sku_id":   action.SKUID,
		"quantity": action.Quantity,
	})
	if errRes != nil {
		return action, *errRes, true
	}

	if r.gw == nil {
		return action, Result{Name: ToolAddToCart, OK: false, Private: true, Error: "dịch vụ giỏ hàng tạm thời chưa khả dụng"}, true
	}

	resp, gwErr := r.gw.AddCartItem(ctx, cc.RawBearer, prepared.skuID, prepared.qty)
	if gwErr != nil {
		var statusErr *resilience.HTTPStatusError
		if errors.As(gwErr, &statusErr) {
			switch statusErr.StatusCode {
			case http.StatusUnauthorized:
				return action, Result{Name: ToolAddToCart, OK: false, RequiresAuth: true, Private: true, Error: "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại."}, true
			case http.StatusConflict, http.StatusUnprocessableEntity:
				alts := r.findInStockAlternatives(ctx, prepared.productID, prepared.scopedShop, 3)
				var data map[string]any
				if len(alts) > 0 {
					data = map[string]any{
						"out_of_stock": true,
						"product_id":   prepared.productID,
						"product_name": prepared.productName,
						"alternatives": alts,
						"products":     alts,
					}
				}
				return action, Result{Name: ToolAddToCart, OK: false, Private: true, Error: "Sản phẩm tạm hết hàng hoặc không đủ tồn kho để thêm vào giỏ.", Data: data}, true
			case http.StatusNotFound, http.StatusBadRequest:
				return action, Result{Name: ToolAddToCart, OK: false, Private: true, Error: "không tìm thấy phân loại sản phẩm hợp lệ"}, true
			}
		}
		return action, Result{Name: ToolAddToCart, OK: false, Private: true, Error: "không thể thêm sản phẩm vào giỏ hàng lúc này"}, true
	}

	var rawCart, clamped any
	if resp != nil {
		rawCart = resp["cart"]
		clamped = resp["clamped_to_stock"]
	}

	scopedCart := scopeCartToShop(rawCart, prepared.scopedShop)
	cartQty, cartAvailStock, foundInCart := extractCartItemSnapshot(scopedCart, prepared.skuID)
	clampedToStock := boolFromAny(clamped) || prepared.clampedToStock
	effectiveAvailStock := cartAvailStock
	if effectiveAvailStock <= 0 {
		effectiveAvailStock = prepared.availableStock
	}

	reportedQty := prepared.qty
	if !clampedToStock && foundInCart && cartQty > 0 && cartQty < reportedQty {
		clampedToStock = true
	}
	if clampedToStock {
		switch {
		case foundInCart && cartQty > 0:
			reportedQty = cartQty
		case effectiveAvailStock > 0 && reportedQty > effectiveAvailStock:
			reportedQty = effectiveAvailStock
		case !foundInCart && effectiveAvailStock <= 0:
			reportedQty = 0
		}
	}

	data := map[string]any{
		"sku_id":           prepared.skuID,
		"quantity":         reportedQty,
		"cart":             scopedCart,
		"clamped_to_stock": clampedToStock,
		"cart_url":         "/cart",
	}
	if foundInCart && cartQty > 0 {
		data["cart_quantity"] = cartQty
	}
	if effectiveAvailStock > 0 {
		data["available_stock"] = effectiveAvailStock
	}
	if clampedToStock && action.Quantity > 0 {
		data["requested_quantity"] = action.Quantity
	}
	if prepared.skuCode != "" {
		data["sku_code"] = prepared.skuCode
	}
	if prepared.productID != "" {
		data["product_id"] = prepared.productID
	}
	if prepared.productName != "" {
		data["product_name"] = prepared.productName
	}
	if prepared.variantLabel != "" {
		data["variant_label"] = prepared.variantLabel
	}
	if prepared.priceVND > 0 {
		data["price_vnd"] = prepared.priceVND
	}

	return action, Result{
		Name:    ToolAddToCart,
		OK:      true,
		Private: true,
		Data:    data,
	}, true
}

func (r *Registry) resolveSKUForCart(ctx context.Context, scopedShop, rawSKU string) (*retriever.SKUInfo, error) {
	rawSKU = strings.TrimSpace(rawSKU)
	lookup, hasLookup := r.productRet.(retriever.SKULookup)
	if scopedShop != "" && (!hasLookup || lookup == nil) {
		return nil, errors.New("sku lookup unavailable")
	}

	if hasLookup && lookup != nil {
		info, err := lookup.GetSKU(ctx, rawSKU)
		if err == nil {
			return info, nil
		}
		if !errors.Is(err, retriever.ErrSKUNotFound) {
			return nil, err
		}
	}

	// Fallback: resolve human-readable sku_code (e.g. GML-AC01-S) within scopedShop via catalog search,
	// then verify authoritative ownership/active/stock via GetSKU.
	// Note: if r.productRet == nil, the scopedShop != "" check above already exited, so scopedShop == "" here.
	if r.productRet == nil {
		return nil, nil
	}
	hits, _, err := r.productRet.Search(ctx, retriever.SearchQuery{
		Query:    rawSKU,
		ShopID:   scopedShop,
		Page:     1,
		PageSize: 5,
	})
	if err != nil {
		return nil, err
	}
	for _, h := range hits {
		if scopedShop != "" && h.ShopID != scopedShop {
			continue
		}
		for _, s := range h.SKUs {
			if !strings.EqualFold(strings.TrimSpace(s.SKUCode), rawSKU) && !strings.EqualFold(strings.TrimSpace(s.ID), rawSKU) {
				continue
			}
			if hasLookup && lookup != nil && strings.TrimSpace(s.ID) != "" {
				return lookup.GetSKU(ctx, s.ID)
			}
			return &retriever.SKUInfo{
				ID:             s.ID,
				ProductID:      h.ID,
				ShopID:         h.ShopID,
				ProductName:    h.Name,
				SKUCode:        s.SKUCode,
				Name:           s.Name,
				PriceVND:       s.PriceVND,
				AvailableStock: s.AvailableStock,
				IsActive:       !s.Inactive,
			}, nil
		}
	}
	return nil, retriever.ErrSKUNotFound
}

func (r *Registry) execGetSellerReport(ctx context.Context, cc CallContext, args map[string]any) Result {
	if sanitizeBearerToken(cc.RawBearer) == "" ||
		!strings.EqualFold(strings.TrimSpace(cc.UserRole), "seller") ||
		strings.TrimSpace(cc.SellerShopID) == "" {
		return Result{
			Name:    ToolGetSellerReport,
			OK:      false,
			Private: true,
			Error:   "chỉ người bán đã xác thực cửa hàng mới có quyền xem báo cáo kinh doanh",
		}
	}

	if requestedShop := stringArg(args, "shop_id"); requestedShop != "" && requestedShop != cc.SellerShopID {
		return Result{
			Name:    ToolGetSellerReport,
			OK:      false,
			Private: true,
			Error:   "không có quyền xem báo cáo kinh doanh của cửa hàng khác",
		}
	}

	const sellerReportTopLimit = 5
	period, fromDate, toDate := reportDateRangeForPeriod(stringArg(args, "period"), r.nowTime())
	if rawFrom, rawTo := stringArg(args, "from_date"), stringArg(args, "to_date"); rawFrom != "" && rawTo != "" {
		if _, errFrom := time.Parse("2006-01-02", rawFrom); errFrom == nil {
			if _, errTo := time.Parse("2006-01-02", rawTo); errTo == nil {
				fromDate = rawFrom
				toDate = rawTo
			}
		}
	}

	var (
		metrics sellerReportMetrics
		err     error
	)
	switch {
	case r.orderReports != nil:
		rep, repErr := r.orderReports.GetSellerReport(ctx, cc.RawBearer, &orderv1.GetSellerReportRequest{
			ShopId:   cc.SellerShopID,
			FromDate: fromDate,
			ToDate:   toDate,
			TopLimit: sellerReportTopLimit,
		})
		if repErr != nil {
			return mapSellerReportError(repErr)
		}
		var balance map[string]any
		if r.gw != nil {
			balance, err = r.gw.GetSellerBalance(ctx, cc.RawBearer)
			if err != nil {
				return mapSellerReportError(err)
			}
		}
		metrics = sellerMetricsFromOrderReport(rep, balance)
	default:
		gwRep, ok := r.gw.(interface {
			GetSellerReport(ctx context.Context, rawBearer, fromDate, toDate string, topLimit int32) (map[string]any, error)
		})
		if !ok || r.gw == nil {
			return Result{Name: ToolGetSellerReport, OK: false, Private: true, Error: "dịch vụ báo cáo người bán tạm thời chưa khả dụng"}
		}
		repMap, repErr := gwRep.GetSellerReport(ctx, cc.RawBearer, fromDate, toDate, sellerReportTopLimit)
		if repErr != nil {
			return mapSellerReportError(repErr)
		}
		balance, balErr := r.gw.GetSellerBalance(ctx, cc.RawBearer)
		if balErr != nil {
			return mapSellerReportError(balErr)
		}
		metrics = sellerMetricsFromReportMap(repMap, balance)
	}

	metricsMap := map[string]any{
		"total_orders":          metrics.totalOrders,
		"completed_orders":      metrics.completedOrders,
		"cancelled_orders":      metrics.cancelledOrders,
		"cancel_rate_pct":       metrics.cancelRatePct,
		"gross_revenue_vnd":     metrics.grossRevenueVND,
		"available_balance_vnd": metrics.availableBalanceVND,
		"pending_balance_vnd":   metrics.pendingBalanceVND,
		"top_products":          metrics.topProducts,
	}

	return Result{
		Name:    ToolGetSellerReport,
		OK:      true,
		Private: true,
		Data: map[string]any{
			"shop_id":               cc.SellerShopID,
			"period":                period,
			"metrics":               metricsMap,
			"total_orders":          metrics.totalOrders,
			"completed_orders":      metrics.completedOrders,
			"cancelled_orders":      metrics.cancelledOrders,
			"cancel_rate_pct":       metrics.cancelRatePct,
			"gross_revenue_vnd":     metrics.grossRevenueVND,
			"available_balance_vnd": metrics.availableBalanceVND,
			"pending_balance_vnd":   metrics.pendingBalanceVND,
			"top_products":          metrics.topProducts,
		},
	}
}

func (r *Registry) execHandoffToAgent(ctx context.Context, cc CallContext, args map[string]any) Result {
	if sanitizeBearerToken(cc.RawBearer) == "" {
		return Result{
			Name:         ToolHandoffToAgent,
			OK:           false,
			RequiresAuth: true,
			Private:      true,
			Error:        "bạn cần đăng nhập để chuyển cho nhân viên cửa hàng",
		}
	}

	// Never trust LLM-supplied shop_id: require a verified shop_id from CallContext.
	shopID := strings.TrimSpace(cc.ShopID)
	if shopID == "" {
		return Result{
			Name:      ToolHandoffToAgent,
			OK:        false,
			Private:   true,
			ErrorCode: "INVALID_ARGUMENT",
			Error:     "Vui lòng mở Trợ lý AI từ website của cửa hàng bạn muốn liên hệ để chuyển cho nhân viên cửa hàng.",
		}
	}
	reason := stringArg(args, "reason")
	summary := stringArg(args, "summary")

	if r.gw == nil {
		return Result{
			Name:    ToolHandoffToAgent,
			OK:      true,
			Private: true,
			Data: map[string]any{
				"status":  "queued_offline",
				"shop_id": shopID,
				"reason":  reason,
				"summary": summary,
				"message": "Đã ghi nhận yêu cầu hỗ trợ của bạn. Nhân viên chăm sóc khách hàng sẽ sớm phản hồi.",
			},
		}
	}

	initialMsg := summary
	if initialMsg == "" {
		initialMsg = reason
	}
	var (
		resp map[string]any
		err  error
	)
	if msgClient, ok := r.gw.(interface {
		CreateChatConversationWithMessage(ctx context.Context, rawBearer, shopID, initialMessage string) (map[string]any, error)
	}); ok && initialMsg != "" {
		resp, err = msgClient.CreateChatConversationWithMessage(ctx, cc.RawBearer, shopID, initialMsg)
	} else {
		resp, err = r.gw.CreateChatConversation(ctx, cc.RawBearer, shopID)
	}
	if err != nil {
		var statusErr *resilience.HTTPStatusError
		hasHTTPStatus := errors.As(err, &statusErr)
		if errors.Is(err, ErrMissingBearerToken) || (hasHTTPStatus && statusErr.StatusCode == http.StatusUnauthorized) {
			return Result{
				Name:         ToolHandoffToAgent,
				OK:           false,
				RequiresAuth: true,
				Private:      true,
				ErrorCode:    "UNAUTHENTICATED",
				Error:        "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.",
			}
		}
		if st, ok := status.FromError(err); ok && st.Code() == codes.Unauthenticated {
			return Result{
				Name:         ToolHandoffToAgent,
				OK:           false,
				RequiresAuth: true,
				Private:      true,
				ErrorCode:    "UNAUTHENTICATED",
				Error:        "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.",
			}
		}
		if isChatServiceUnavailableError(err) {
			r.log.Warn("handoff chat service unavailable, degrading to queued_offline",
				slog.String("shop_id", shopID),
				slog.String("error", err.Error()),
			)
			return Result{
				Name:    ToolHandoffToAgent,
				OK:      true,
				Private: true,
				Data: map[string]any{
					"status":  "queued_offline",
					"shop_id": shopID,
					"reason":  reason,
					"summary": summary,
					"message": "Hệ thống nhắn tin trực tiếp đang tạm bận. Yêu cầu hỗ trợ của bạn đã được ghi nhận.",
				},
			}
		}
		return mapHandoffBusinessError(r.log, shopID, err, statusErr, hasHTTPStatus)
	}

	chatConvID := extractConversationID(resp)
	return Result{
		Name:    ToolHandoffToAgent,
		OK:      true,
		Private: true,
		Data: map[string]any{
			"status":               "connected",
			"shop_id":              shopID,
			"chat_conversation_id": chatConvID,
			"conversation_id":      chatConvID,
			"conversation":         resp,
			"reason":               reason,
			"summary":              summary,
		},
	}
}

func isChatServiceUnavailableError(err error) bool {
	if err == nil || errors.Is(err, context.Canceled) {
		return false
	}
	if errors.Is(err, context.DeadlineExceeded) || errors.Is(err, resilience.ErrCircuitOpen) {
		return true
	}
	var statusErr *resilience.HTTPStatusError
	if errors.As(err, &statusErr) {
		return statusErr.StatusCode >= http.StatusInternalServerError
	}
	if st, ok := status.FromError(err); ok && st.Code() != codes.OK && st.Code() != codes.Unknown {
		switch st.Code() {
		case codes.Unavailable, codes.DeadlineExceeded, codes.Internal:
			return true
		default:
			return false
		}
	}
	// Network / transport errors without an HTTP 4xx or non-transient gRPC status.
	return true
}

func mapHandoffBusinessError(log *slog.Logger, shopID string, err error, statusErr *resilience.HTTPStatusError, hasHTTPStatus bool) Result {
	if hasHTTPStatus {
		log.Warn("handoff chat request rejected",
			slog.String("shop_id", shopID),
			slog.Int("status_code", statusErr.StatusCode),
		)
		switch statusErr.StatusCode {
		case http.StatusForbidden:
			return Result{Name: ToolHandoffToAgent, OK: false, Private: true, ErrorCode: "FORBIDDEN", Error: "Bạn không có quyền nhắn tin với cửa hàng này."}
		case http.StatusNotFound:
			return Result{Name: ToolHandoffToAgent, OK: false, Private: true, ErrorCode: "NOT_FOUND", Error: "Không tìm thấy cửa hàng để kết nối nhân viên hỗ trợ."}
		case http.StatusTooManyRequests:
			return Result{Name: ToolHandoffToAgent, OK: false, Private: true, ErrorCode: "RATE_LIMITED", Error: "Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút."}
		case http.StatusBadRequest, http.StatusUnprocessableEntity:
			return Result{Name: ToolHandoffToAgent, OK: false, Private: true, ErrorCode: "INVALID_ARGUMENT", Error: "Thông tin yêu cầu kết nối nhân viên hỗ trợ không hợp lệ."}
		}
	} else if st, ok := status.FromError(err); ok {
		log.Warn("handoff chat request rejected",
			slog.String("shop_id", shopID),
			slog.String("grpc_code", st.Code().String()),
		)
		switch st.Code() {
		case codes.PermissionDenied:
			return Result{Name: ToolHandoffToAgent, OK: false, Private: true, ErrorCode: "FORBIDDEN", Error: "Bạn không có quyền nhắn tin với cửa hàng này."}
		case codes.NotFound:
			return Result{Name: ToolHandoffToAgent, OK: false, Private: true, ErrorCode: "NOT_FOUND", Error: "Không tìm thấy cửa hàng để kết nối nhân viên hỗ trợ."}
		case codes.ResourceExhausted:
			return Result{Name: ToolHandoffToAgent, OK: false, Private: true, ErrorCode: "RATE_LIMITED", Error: "Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút."}
		case codes.InvalidArgument, codes.FailedPrecondition:
			return Result{Name: ToolHandoffToAgent, OK: false, Private: true, ErrorCode: "INVALID_ARGUMENT", Error: "Thông tin yêu cầu kết nối nhân viên hỗ trợ không hợp lệ."}
		}
	}
	return Result{
		Name:      ToolHandoffToAgent,
		OK:        false,
		Private:   true,
		ErrorCode: "INVALID_ARGUMENT",
		Error:     "Không thể kết nối với nhân viên hỗ trợ lúc này.",
	}
}

type sellerReportMetrics struct {
	totalOrders         int
	completedOrders     int
	cancelledOrders     int
	cancelRatePct       float64
	grossRevenueVND     int64
	availableBalanceVND int64
	pendingBalanceVND   int64
	topProducts         []map[string]any
}

func sellerMetricsFromOrderReport(rep *orderv1.GetSellerReportResponse, balance map[string]any) sellerReportMetrics {
	var m sellerReportMetrics
	if rep != nil {
		m.totalOrders = int(clampInt32(rep.GetTotalOrders()))
		m.completedOrders = int(clampInt32(rep.GetCompletedOrders()))
		m.cancelledOrders = int(clampInt32(rep.GetCancelledOrders()))
		m.cancelRatePct = float64(rep.GetCancelRateBps()) / 100.0
		m.grossRevenueVND = rep.GetGmvVnd()

		srcTop := rep.GetTopProducts()
		if len(srcTop) > 5 {
			srcTop = srcTop[:5]
		}
		m.topProducts = make([]map[string]any, 0, len(srcTop))
		for _, tp := range srcTop {
			if tp == nil {
				continue
			}
			m.topProducts = append(m.topProducts, map[string]any{
				"product_id":   tp.GetProductId(),
				"product_name": tp.GetProductName(),
				"units_sold":   clampInt32(tp.GetUnitsSold()),
				"revenue_vnd":  tp.GetRevenueVnd(),
			})
		}
	} else {
		m.topProducts = []map[string]any{}
	}
	populateBalanceMetrics(&m, balance)
	return m
}

func sellerMetricsFromReportMap(rep map[string]any, balance map[string]any) sellerReportMetrics {
	var m sellerReportMetrics
	m.totalOrders = int(clampInt32(int64FromAny(rep["total_orders"])))
	m.completedOrders = int(clampInt32(int64FromAny(rep["completed_orders"])))
	m.cancelledOrders = int(clampInt32(int64FromAny(rep["cancelled_orders"])))
	m.cancelRatePct = float64(int64FromAny(rep["cancel_rate_bps"])) / 100.0
	m.grossRevenueVND = int64FromAny(rep["gmv_vnd"])

	m.topProducts = []map[string]any{}
	if rawTop, ok := rep["top_products"].([]any); ok {
		for _, rawIt := range rawTop {
			if len(m.topProducts) >= 5 {
				break
			}
			it, ok := rawIt.(map[string]any)
			if !ok {
				continue
			}
			m.topProducts = append(m.topProducts, map[string]any{
				"product_id":   strings.TrimSpace(stringFromAny(it["product_id"])),
				"product_name": strings.TrimSpace(stringFromAny(it["product_name"])),
				"units_sold":   clampInt32(int64FromAny(it["units_sold"])),
				"revenue_vnd":  int64FromAny(it["revenue_vnd"]),
			})
		}
	}
	populateBalanceMetrics(&m, balance)
	return m
}

func populateBalanceMetrics(m *sellerReportMetrics, balance map[string]any) {
	if m == nil || balance == nil {
		return
	}
	m.availableBalanceVND = int64FromAny(balance["available_vnd"])
	if m.availableBalanceVND == 0 {
		m.availableBalanceVND = int64FromAny(balance["available_balance_vnd"])
	}
	m.pendingBalanceVND = int64FromAny(balance["pending_vnd"])
	if m.pendingBalanceVND == 0 {
		m.pendingBalanceVND = int64FromAny(balance["pending_balance_vnd"])
	}
}

func clampInt32(v int64) int32 {
	if v > math.MaxInt32 {
		return math.MaxInt32
	}
	if v < math.MinInt32 {
		return math.MinInt32
	}
	return int32(v)
}

const errOrderNotFoundOrForbidden = "không tìm thấy đơn hàng hoặc bạn không có quyền truy cập đơn hàng này"

// orderBelongsToStorefront enforces the same storefront rule as web/src/lib/server/storefront.ts assertInStorefront:
// sales_channel must be STOREFRONT, storefront_shop_id must equal shopID, and if shop_id is set it must match shopID.
func orderBelongsToStorefront(order map[string]any, shopID string) bool {
	shopID = strings.TrimSpace(shopID)
	if order == nil || shopID == "" {
		return false
	}
	if strings.ToUpper(strings.TrimSpace(stringFromAny(order["sales_channel"]))) != "STOREFRONT" {
		return false
	}
	if strings.TrimSpace(stringFromAny(order["storefront_shop_id"])) != shopID {
		return false
	}
	if orderShopID := strings.TrimSpace(stringFromAny(order["shop_id"])); orderShopID != "" && orderShopID != shopID {
		return false
	}
	return true
}

// scopeCartToShop filters a gateway cartDTO map to keep only shop_groups matching shopID
// and recomputes total_items, total_vnd, subtotal_vnd, and total_weight_grams (excluding unavailable items),
// matching web/src/lib/server/storefront.ts scopeCartToShop and services/gateway/internal/router/handlers_cart.go cartDTO.
func scopeCartToShop(rawCart any, shopID string) any {
	if shopID == "" || rawCart == nil {
		return rawCart
	}
	cartMap, ok := rawCart.(map[string]any)
	if !ok {
		return nil
	}
	rawGroups, hasGroups := cartMap["shop_groups"]
	if !hasGroups {
		if cartShop := strings.TrimSpace(stringFromAny(cartMap["shop_id"])); cartShop != "" && cartShop != shopID {
			return map[string]any{
				"user_id":     stringFromAny(cartMap["user_id"]),
				"shop_groups": []map[string]any{},
				"total_items": int32(0),
				"total_vnd":   int64(0),
			}
		}
		cloned := make(map[string]any, len(cartMap))
		for k, v := range cartMap {
			cloned[k] = v
		}
		return cloned
	}

	origGroups := toMapSlice(rawGroups)
	filteredGroups := make([]map[string]any, 0, len(origGroups))
	var totalItems int64
	var totalVND int64

	for _, g := range origGroups {
		if strings.TrimSpace(stringFromAny(g["shop_id"])) != shopID {
			continue
		}
		origItems := toMapSlice(g["items"])
		filteredItems := make([]map[string]any, 0, len(origItems))
		var hasUnavailable bool
		var computedSubtotal int64
		var computedWeight int64
		for _, it := range origItems {
			if itShop := strings.TrimSpace(stringFromAny(it["shop_id"])); itShop != "" && itShop != shopID {
				continue
			}
			itCopy := make(map[string]any, len(it))
			for k, v := range it {
				itCopy[k] = v
			}
			filteredItems = append(filteredItems, itCopy)
			if boolFromAny(it["unavailable"]) {
				hasUnavailable = true
				continue
			}
			qty := int64FromAny(it["quantity"])
			totalItems += qty
			computedSubtotal += int64FromAny(it["price_vnd"]) * qty
			computedWeight += int64FromAny(it["weight_grams"]) * qty
		}

		subtotalVND := computedSubtotal
		if _, hasSub := g["subtotal_vnd"]; hasSub && !hasUnavailable && len(filteredItems) == len(origItems) {
			subtotalVND = int64FromAny(g["subtotal_vnd"])
		}
		totalWeightGrams := clampInt32(computedWeight)
		if _, hasW := g["total_weight_grams"]; hasW && !hasUnavailable && len(filteredItems) == len(origItems) {
			totalWeightGrams = clampInt32(int64FromAny(g["total_weight_grams"]))
		}

		gCopy := make(map[string]any, len(g))
		for k, v := range g {
			gCopy[k] = v
		}
		gCopy["items"] = filteredItems
		gCopy["subtotal_vnd"] = subtotalVND
		gCopy["total_weight_grams"] = totalWeightGrams

		filteredGroups = append(filteredGroups, gCopy)
		totalVND += subtotalVND
	}

	return map[string]any{
		"user_id":     stringFromAny(cartMap["user_id"]),
		"shop_groups": filteredGroups,
		"total_items": clampInt32(totalItems),
		"total_vnd":   totalVND,
	}
}

func toMapSlice(v any) []map[string]any {
	switch s := v.(type) {
	case []map[string]any:
		return s
	case []any:
		out := make([]map[string]any, 0, len(s))
		for _, el := range s {
			if m, ok := el.(map[string]any); ok {
				out = append(out, m)
			}
		}
		return out
	default:
		return nil
	}
}

func extractCartItemSnapshot(rawCart any, skuID string) (qty int32, availStock int32, found bool) {
	cartMap, ok := rawCart.(map[string]any)
	if !ok || cartMap == nil {
		return 0, 0, false
	}
	wantSKU := strings.TrimSpace(skuID)
	if wantSKU == "" {
		return 0, 0, false
	}
	if rawGroups, hasGroups := cartMap["shop_groups"]; hasGroups {
		for _, g := range toMapSlice(rawGroups) {
			for _, it := range toMapSlice(g["items"]) {
				if strings.EqualFold(strings.TrimSpace(stringFromAny(it["sku_id"])), wantSKU) {
					return clampInt32(int64FromAny(it["quantity"])), clampInt32(int64FromAny(it["available_stock"])), true
				}
			}
		}
		return 0, 0, false
	}
	if strings.EqualFold(strings.TrimSpace(stringFromAny(cartMap["sku_id"])), wantSKU) {
		return clampInt32(int64FromAny(cartMap["quantity"])), clampInt32(int64FromAny(cartMap["available_stock"])), true
	}
	return 0, 0, false
}

func boolFromAny(v any) bool {
	b, _ := v.(bool)
	return b
}

func mapOrderError(toolName string, err error) Result {
	var statusErr *resilience.HTTPStatusError
	if errors.As(err, &statusErr) {
		switch statusErr.StatusCode {
		case http.StatusUnauthorized:
			return Result{Name: toolName, OK: false, RequiresAuth: true, Private: true, Error: "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại."}
		case http.StatusForbidden, http.StatusNotFound:
			return Result{Name: toolName, OK: false, Private: true, Error: errOrderNotFoundOrForbidden}
		}
	}
	return Result{Name: toolName, OK: false, Private: true, Error: "Không thể tra cứu đơn hàng lúc này. Vui lòng thử lại sau."}
}

func mapSellerReportError(err error) Result {
	if errors.Is(err, ErrMissingBearerToken) {
		return Result{Name: ToolGetSellerReport, OK: false, RequiresAuth: true, Private: true, Error: "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại."}
	}
	if st, ok := status.FromError(err); ok {
		switch st.Code() {
		case codes.Unauthenticated:
			return Result{Name: ToolGetSellerReport, OK: false, RequiresAuth: true, Private: true, Error: "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại."}
		case codes.PermissionDenied:
			return Result{Name: ToolGetSellerReport, OK: false, Private: true, Error: "chỉ người bán đã xác thực cửa hàng mới có quyền xem báo cáo kinh doanh"}
		}
	}
	var statusErr *resilience.HTTPStatusError
	if errors.As(err, &statusErr) {
		switch statusErr.StatusCode {
		case http.StatusUnauthorized:
			return Result{Name: ToolGetSellerReport, OK: false, RequiresAuth: true, Private: true, Error: "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại."}
		case http.StatusForbidden:
			return Result{Name: ToolGetSellerReport, OK: false, Private: true, Error: "chỉ người bán đã xác thực cửa hàng mới có quyền xem báo cáo kinh doanh"}
		}
	}
	return Result{Name: ToolGetSellerReport, OK: false, Private: true, Error: "không thể tải số liệu kinh doanh của cửa hàng lúc này"}
}

func extractConversationID(resp map[string]any) string {
	if resp == nil {
		return ""
	}
	if id := strings.TrimSpace(stringFromAny(resp["id"])); id != "" {
		return id
	}
	if id := strings.TrimSpace(stringFromAny(resp["conversation_id"])); id != "" {
		return id
	}
	if conv, ok := resp["conversation"].(map[string]any); ok {
		return strings.TrimSpace(stringFromAny(conv["id"]))
	}
	return ""
}

func stringArg(args map[string]any, key string) string {
	return strings.TrimSpace(stringFromAny(args[key]))
}

func int64Arg(args map[string]any, key string, fallback int64) int64 {
	v, ok := args[key]
	if !ok || v == nil {
		return fallback
	}
	return int64FromAny(v)
}

func int32Arg(args map[string]any, key string, fallback int32) int32 {
	v, ok := args[key]
	if !ok || v == nil {
		return fallback
	}
	return int32FromAny(v)
}

func stringFromAny(v any) string {
	if v == nil {
		return ""
	}
	switch t := v.(type) {
	case string:
		return t
	case fmt.Stringer:
		return t.String()
	default:
		return ""
	}
}

func int64FromAny(v any) int64 {
	switch t := v.(type) {
	case int:
		return int64(t)
	case int32:
		return int64(t)
	case int64:
		return t
	case uint:
		return int64(t)
	case uint32:
		return int64(t)
	case uint64:
		return int64(t)
	case float32:
		return int64(t)
	case float64:
		return int64(t)
	case json.Number:
		if n, err := t.Int64(); err == nil {
			return n
		}
		if f, err := t.Float64(); err == nil {
			return int64(f)
		}
	case string:
		if n, err := strconv.ParseInt(strings.TrimSpace(t), 10, 64); err == nil {
			return n
		}
	}
	return 0
}

func int32FromAny(v any) int32 {
	return int32(int64FromAny(v))
}

// normalizeOrderStatusFilter maps legacy phase-0b return order statuses onto the canonical main order state machine.
func normalizeOrderStatusFilter(raw string) string {
	st := strings.ToUpper(strings.TrimSpace(raw))
	switch st {
	case "RETURN_APPROVED", "RETURN_REJECTED", "RETURNING":
		return "RETURN_REQUESTED"
	case "REFUNDED":
		return "RETURNED"
	default:
		return st
	}
}

func isUUIDString(s string) bool {
	_, err := uuid.Parse(strings.TrimSpace(s))
	return err == nil
}

// ponytail: GET /api/v1/orders does not support filtering by order_code, so order_code fallback
// paginates up to 5 pages x 20 orders (100 recent orders) per lookup.
// Upgrade path: add an order_code filter to GET /api/v1/orders and OrderService.ListOrders.
const (
	maxOrderCodeLookupPages = 5
	orderCodeLookupPageSize = 20
)

type buyerOrdersPageLister interface {
	ListBuyerOrdersPage(ctx context.Context, rawBearer, storefrontShopID, status string, page, pageSize int) ([]map[string]any, error)
}

func (r *Registry) lookupBuyerOrderByCode(ctx context.Context, cc CallContext, orderCode string) map[string]any {
	if pager, ok := r.gw.(buyerOrdersPageLister); ok {
		for page := 1; page <= maxOrderCodeLookupPages; page++ {
			orders, err := pager.ListBuyerOrdersPage(ctx, cc.RawBearer, cc.ShopID, "", page, orderCodeLookupPageSize)
			if err != nil {
				return nil
			}
			if matched := findOrderByCodeOrID(orders, orderCode); matched != nil {
				return matched
			}
			if len(orders) < orderCodeLookupPageSize {
				return nil
			}
		}
		return nil
	}
	orders, err := r.gw.ListBuyerOrders(ctx, cc.RawBearer, cc.ShopID, "")
	if err != nil {
		return nil
	}
	return findOrderByCodeOrID(orders, orderCode)
}

func findOrderByCodeOrID(orders []map[string]any, target string) map[string]any {
	want := strings.TrimSpace(target)
	if want == "" {
		return nil
	}
	for _, o := range orders {
		for _, key := range []string{"order_code", "orderCode", "order_number", "id", "order_id"} {
			if strings.EqualFold(strings.TrimSpace(stringFromAny(o[key])), want) {
				return o
			}
		}
	}
	return nil
}

func (r *Registry) findInStockAlternatives(ctx context.Context, productID, shopID string, maxCount int) []retriever.ProductHit {
	productID = strings.TrimSpace(productID)
	shopID = strings.TrimSpace(shopID)
	if r.productRet == nil || productID == "" || maxCount <= 0 {
		return nil
	}
	fetchLimit := int32(maxCount * 2)
	if fetchLimit < 6 {
		fetchLimit = 6
	}
	hits, err := r.productRet.SimilarProducts(ctx, productID, shopID, fetchLimit)
	if err != nil {
		r.log.WarnContext(ctx, "failed to retrieve similar in-stock alternatives",
			slog.String("product_id", productID),
			slog.String("shop_id", shopID),
			slog.String("error", err.Error()),
		)
		return nil
	}
	out := make([]retriever.ProductHit, 0, maxCount)
	seen := make(map[string]bool, len(hits))
	for _, h := range hits {
		id := strings.TrimSpace(h.ID)
		if id == "" || id == productID || seen[id] {
			continue
		}
		if shopID != "" && h.ShopID != shopID {
			continue
		}
		if !isProductHitInStock(h) {
			continue
		}
		seen[id] = true
		out = append(out, h)
		if len(out) >= maxCount {
			break
		}
	}
	return out
}

func isProductHitInStock(h retriever.ProductHit) bool {
	if len(h.SKUs) > 0 {
		for _, sku := range h.SKUs {
			if !sku.Inactive && sku.AvailableStock > 0 {
				return true
			}
		}
		return false
	}
	return h.InStock
}

func buildOrderSelectionChoices(orders []map[string]any, maxChoices int) []map[string]any {
	limit := len(orders)
	if maxChoices > 0 && limit > maxChoices {
		limit = maxChoices
	}
	choices := make([]map[string]any, 0, limit)
	for i := 0; i < limit; i++ {
		o := orders[i]
		code := ""
		for _, key := range []string{"order_code", "orderCode", "order_number", "order_id", "id"} {
			if v := strings.TrimSpace(stringFromAny(o[key])); v != "" {
				code = v
				break
			}
		}
		choice := map[string]any{
			"order_code": code,
			"status":     strings.TrimSpace(stringFromAny(o["status"])),
		}
		for _, key := range []string{"total_payable_vnd", "totalPayableVnd", "total_vnd", "total_amount_vnd", "grand_total_vnd"} {
			if v := int64FromAnyValue(o[key]); v > 0 {
				choice["total_payable_vnd"] = v
				break
			}
		}
		if createdAt := strings.TrimSpace(stringFromAny(o["created_at"])); createdAt != "" {
			choice["created_at"] = createdAt
		}
		choices = append(choices, choice)
	}
	return choices
}

func int64FromAnyValue(v any) int64 {
	switch n := v.(type) {
	case int64:
		return n
	case int:
		return int64(n)
	case int32:
		return int64(n)
	case float64:
		return int64(n)
	case json.Number:
		if parsed, err := n.Int64(); err == nil {
			return parsed
		}
	}
	return 0
}
