package service

import (
	"encoding/json"
	"strings"
	"time"

	"github.com/nexusmart/core/services/assistant/internal/guardrail"
	"github.com/nexusmart/core/services/assistant/internal/policy"
	"github.com/nexusmart/core/services/assistant/internal/retriever"
	"github.com/nexusmart/core/services/assistant/internal/tools"
)

var defaultCompactGuardrail guardrail.Engine = guardrail.New()

func sanitizeCompactSellerText(g guardrail.Engine, source, raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	if g == nil {
		g = defaultCompactGuardrail
	}
	san := g.SanitizeUntrustedData(source, trimmed)
	return strings.TrimSpace(san.SanitizedText)
}

var vietnamLocation = loadVietnamLocation()

func loadVietnamLocation() *time.Location {
	if loc, err := time.LoadLocation("Asia/Ho_Chi_Minh"); err == nil && loc != nil {
		return loc
	}
	return time.FixedZone("ICT", 7*3600)
}

func formatFlashSaleEndsAtLocal(raw string) string {
	s := strings.TrimSpace(raw)
	if s == "" {
		return ""
	}
	t, err := time.Parse(time.RFC3339, s)
	if err != nil {
		t, err = time.Parse(time.RFC3339Nano, s)
		if err != nil {
			return s
		}
	}
	return t.In(vietnamLocation).Format("15:04 02/01/2006")
}

type llmCompactToolResult struct {
	OK                   bool           `json:"ok"`
	RequiresAuth         bool           `json:"requires_auth,omitempty"`
	RequiresConfirmation bool           `json:"requires_confirmation,omitempty"`
	Error                string         `json:"error,omitempty"`
	Data                 map[string]any `json:"data,omitempty"`
}

type llmCompactSKU struct {
	ID               string            `json:"id"`
	Name             string            `json:"name,omitempty"`
	PriceVND         int64             `json:"price_vnd,omitempty"`
	FlashPriceVND    int64             `json:"flash_price_vnd,omitempty"`
	OriginalPriceVND int64             `json:"original_price_vnd,omitempty"`
	AvailableStock   int32             `json:"available_stock"`
	Attributes       map[string]string `json:"attributes,omitempty"`
	Inactive         bool              `json:"inactive,omitempty"`
}

type llmCompactProduct struct {
	ID                   string          `json:"id"`
	Name                 string          `json:"name"`
	Category             string          `json:"category,omitempty"`
	Description          string          `json:"description,omitempty"`
	MinPriceVND          int64           `json:"min_price_vnd,omitempty"`
	MaxPriceVND          int64           `json:"max_price_vnd,omitempty"`
	FlashSaleEndsAtLocal string          `json:"flash_sale_ends_at_local,omitempty"`
	InStock              bool            `json:"in_stock"`
	DefaultSKUID         string          `json:"default_sku_id,omitempty"`
	SKUs                 []llmCompactSKU `json:"skus,omitempty"`
}

type llmCompactPolicyChunk struct {
	DocTitle string `json:"doc_title,omitempty"`
	Section  string `json:"section,omitempty"`
	Citation string `json:"citation,omitempty"`
	Source   string `json:"source,omitempty"`
	Content  string `json:"content"`
}

type llmCompactVoucher struct {
	Code                 string `json:"code"`
	Name                 string `json:"name,omitempty"`
	Description          string `json:"description,omitempty"`
	DiscountType         string `json:"discount_type,omitempty"`
	ValueVND             int64  `json:"value_vnd,omitempty"`
	DiscountPercent      int32  `json:"discount_percent,omitempty"`
	MaxDiscountVND       int64  `json:"max_discount_vnd,omitempty"`
	MinOrderVND          int64  `json:"min_order_vnd,omitempty"`
	StartsAt             string `json:"starts_at,omitempty"`
	EndsAt               string `json:"ends_at,omitempty"`
	RemainingQuota       int32  `json:"remaining_quota,omitempty"`
	Eligible             bool   `json:"eligible"`
	IneligibleReason     string `json:"ineligible_reason,omitempty"`
	ShortfallVND         int64  `json:"shortfall_vnd,omitempty"`
	EstimatedDiscountVND int64  `json:"estimated_discount_vnd,omitempty"`
}

// compactToolResultForLLM strips UI-only, duplicate, and empty/null fields from res
// and sanitizes all seller-authored free text strictly for the RoleTool message sent to
// the LLM. SSE tool_result events sent to the web widget and grounding metadata extraction
// continue to use the full res unchanged.
func compactToolResultForLLM(res tools.Result) []byte {
	return compactToolResultForLLMWithGuardrail(res, defaultCompactGuardrail)
}

func compactToolResultForLLMWithGuardrail(res tools.Result, g guardrail.Engine) []byte {
	if g == nil {
		g = defaultCompactGuardrail
	}
	out := llmCompactToolResult{
		OK:                   res.OK,
		RequiresAuth:         res.RequiresAuth,
		RequiresConfirmation: res.RequiresConfirmation,
		Error:                strings.TrimSpace(res.Error),
	}
	if len(res.Data) > 0 {
		var compactData map[string]any
		switch res.Name {
		case tools.ToolSearchProducts:
			compactData = compactSearchProductsData(res.Data, g)
		case tools.ToolSearchPolicies:
			compactData = compactSearchPoliciesData(res.Data, g)
		case tools.ToolListVouchers:
			compactData = compactListVouchersData(res.Data, g)
		case tools.ToolGetOrderStatus:
			compactData = compactGetOrderStatusData(res.Data, g)
		case tools.ToolAddToCart:
			compactData = compactAddToCartData(res.Data, g)
		case tools.ToolGetSellerReport:
			compactData = compactSellerReportData(res.Data, g)
		case tools.ToolHandoffToAgent:
			compactData = compactHandoffData(res.Data)
		default:
			compactData = compactGenericMap(res.Data)
		}
		if len(compactData) > 0 {
			out.Data = compactData
		}
	}
	raw, err := json.Marshal(out)
	if err != nil {
		fallback, _ := json.Marshal(res)
		return fallback
	}
	return raw
}

func compactSearchProductsData(data map[string]any, g guardrail.Engine) map[string]any {
	out := make(map[string]any, 2)
	products := compactProductsForLLM(data["products"], g)
	out["products"] = products
	if total := int64FromAny(data["total"]); total > int64(len(products)) {
		out["total"] = total
	}
	return out
}

func compactProductsForLLM(raw any, g guardrail.Engine) []llmCompactProduct {
	if raw == nil {
		return []llmCompactProduct{}
	}
	var hits []retriever.ProductHit
	switch typed := raw.(type) {
	case []retriever.ProductHit:
		hits = typed
	default:
		b, err := json.Marshal(raw)
		if err != nil {
			return []llmCompactProduct{}
		}
		if err := json.Unmarshal(b, &hits); err != nil {
			return []llmCompactProduct{}
		}
	}
	out := make([]llmCompactProduct, 0, len(hits))
	for _, h := range hits {
		skus := make([]llmCompactSKU, 0, len(h.SKUs))
		for _, s := range h.SKUs {
			var attrs map[string]string
			if len(s.Attributes) > 0 {
				attrs = make(map[string]string, len(s.Attributes))
				for k, v := range s.Attributes {
					cleanK := sanitizeCompactSellerText(g, "variant_attribute", k)
					cleanV := sanitizeCompactSellerText(g, "variant_attribute", v)
					if cleanK != "" && cleanV != "" {
						attrs[cleanK] = cleanV
					}
				}
				if len(attrs) == 0 {
					attrs = nil
				}
			}
			var flashPrice, origPrice int64
			if s.FlashPriceVND > 0 {
				flashPrice = s.FlashPriceVND
				origPrice = s.OriginalPriceVND
				if origPrice <= 0 {
					origPrice = s.PriceVND
				}
			}
			skus = append(skus, llmCompactSKU{
				ID:               strings.TrimSpace(s.ID),
				Name:             sanitizeCompactSellerText(g, "variant_label", s.Name),
				PriceVND:         s.PriceVND,
				FlashPriceVND:    flashPrice,
				OriginalPriceVND: origPrice,
				AvailableStock:   s.AvailableStock,
				Attributes:       attrs,
				Inactive:         s.Inactive,
			})
		}
		maxPrice := h.MaxPriceVND
		if maxPrice <= h.MinPriceVND {
			maxPrice = 0
		}
		defaultSKU := ""
		if len(skus) == 0 {
			defaultSKU = strings.TrimSpace(h.DefaultSKUID)
			if defaultSKU == "" && len(h.SKUIDs) > 0 {
				defaultSKU = strings.TrimSpace(h.SKUIDs[0])
			}
		}
		out = append(out, llmCompactProduct{
			ID:                   strings.TrimSpace(h.ID),
			Name:                 sanitizeCompactSellerText(g, "product_name", h.Name),
			Category:             sanitizeCompactSellerText(g, "product_category", h.Category),
			Description:          sanitizeCompactSellerText(g, "product_description", h.Description),
			MinPriceVND:          h.MinPriceVND,
			MaxPriceVND:          maxPrice,
			FlashSaleEndsAtLocal: formatFlashSaleEndsAtLocal(h.FlashSaleEndsAt),
			InStock:              h.InStock,
			DefaultSKUID:         defaultSKU,
			SKUs:                 skus,
		})
	}
	return out
}

func compactSearchPoliciesData(data map[string]any, g guardrail.Engine) map[string]any {
	var chunks []policy.Chunk
	if raw := data["chunks"]; raw != nil {
		switch typed := raw.(type) {
		case []policy.Chunk:
			chunks = typed
		default:
			if b, err := json.Marshal(raw); err == nil {
				_ = json.Unmarshal(b, &chunks)
			}
		}
	}
	compactChunks := make([]llmCompactPolicyChunk, 0, len(chunks))
	for _, c := range chunks {
		src := strings.TrimSpace(c.Source)
		sec := strings.TrimSpace(c.Section)
		body := strings.TrimSpace(c.Content)
		if src == "shop_policy" || src == "shop_faq" {
			sec = sanitizeCompactSellerText(g, src, sec)
			body = sanitizeCompactSellerText(g, src, body)
			if sec != "" {
				sec, _ = g.FilterOutput(sec)
				sec = strings.TrimSpace(sec)
			}
			if body != "" {
				body, _ = g.FilterOutput(body)
				body = strings.TrimSpace(body)
			}
			if isSanitizedPlaceholderOnly(body) {
				continue
			}
			if isSanitizedPlaceholderOnly(sec) {
				if src == "shop_faq" {
					sec = "Câu hỏi thường gặp của cửa hàng"
				} else {
					sec = "Quy định của cửa hàng"
				}
			}
		}
		compactChunks = append(compactChunks, llmCompactPolicyChunk{
			DocTitle: strings.TrimSpace(c.DocTitle),
			Section:  sec,
			Citation: strings.TrimSpace(c.Citation),
			Source:   src,
			Content:  body,
		})
	}
	return map[string]any{
		"chunks": compactChunks,
	}
}

func compactListVouchersData(data map[string]any, g guardrail.Engine) map[string]any {
	var items []tools.VoucherItem
	if raw := data["vouchers"]; raw != nil {
		switch typed := raw.(type) {
		case []tools.VoucherItem:
			items = typed
		default:
			if b, err := json.Marshal(raw); err == nil {
				_ = json.Unmarshal(b, &items)
			}
		}
	}
	compact := make([]llmCompactVoucher, 0, len(items))
	for _, v := range items {
		startsAt := ""
		if !v.Eligible {
			startsAt = strings.TrimSpace(v.StartsAt)
		}
		name := strings.TrimSpace(v.Name)
		if strings.EqualFold(name, strings.TrimSpace(v.Code)) {
			name = ""
		} else if name != "" {
			name = sanitizeCompactSellerText(g, "voucher_name", name)
		}
		desc := sanitizeCompactSellerText(g, "voucher_description", v.Description)
		compact = append(compact, llmCompactVoucher{
			Code:                 strings.TrimSpace(v.Code),
			Name:                 name,
			Description:          desc,
			DiscountType:         strings.TrimSpace(v.DiscountType),
			ValueVND:             v.ValueVND,
			DiscountPercent:      v.DiscountPercent,
			MaxDiscountVND:       v.MaxDiscountVND,
			MinOrderVND:          v.MinOrderVND,
			StartsAt:             startsAt,
			EndsAt:               strings.TrimSpace(v.EndsAt),
			RemainingQuota:       v.RemainingQuota,
			Eligible:             v.Eligible,
			IneligibleReason:     strings.TrimSpace(v.IneligibleReason),
			ShortfallVND:         v.ShortfallVND,
			EstimatedDiscountVND: v.EstimatedDiscountVND,
		})
	}
	out := map[string]any{
		"vouchers": compact,
	}
	if _, hasSub := data["cart_subtotal_vnd"]; hasSub {
		out["cart_subtotal_vnd"] = int64FromAny(data["cart_subtotal_vnd"])
	}
	return out
}

func compactGetOrderStatusData(data map[string]any, g guardrail.Engine) map[string]any {
	if needsSel, _ := data["needs_selection"].(bool); needsSel {
		out := map[string]any{
			"needs_selection": true,
		}
		if cnt := int64FromAny(data["count"]); cnt > 0 {
			out["count"] = cnt
		}
		if choices := toCompactChoiceSlice(data["choices"]); len(choices) > 0 {
			out["choices"] = choices
		}
		return out
	}

	if orderMap := toStringMap(data["order"]); len(orderMap) > 0 {
		return map[string]any{
			"order": compactOrderMap(orderMap, g),
		}
	}

	orders := toStringMapSlice(data["orders"])
	if len(orders) == 1 {
		return map[string]any{
			"order": compactOrderMap(orders[0], g),
		}
	}
	compactOrders := make([]map[string]any, 0, len(orders))
	for _, o := range orders {
		compactOrders = append(compactOrders, compactOrderMap(o, g))
	}
	return map[string]any{
		"orders": compactOrders,
	}
}

func compactOrderMap(raw map[string]any, g guardrail.Engine) map[string]any {
	out := make(map[string]any, 12)
	if code := firstNonEmptyString(raw, "order_code", "orderCode", "order_number", "order_id", "id"); code != "" {
		out["order_code"] = code
	}
	for _, key := range []string{
		"status",
		"payment_status",
		"payment_method",
		"shipping_status",
		"carrier",
		"tracking_code",
		"estimated_delivery",
		"created_at",
		"cancel_reason",
	} {
		if s := stringVal(raw[key]); s != "" {
			if key == "cancel_reason" {
				s = sanitizeCompactSellerText(g, "order_cancel_reason", s)
			}
			if s != "" {
				out[key] = s
			}
		}
	}
	if total := firstPositiveInt64FromMap(raw, "total_payable_vnd", "totalPayableVnd", "total_vnd", "total_amount_vnd", "grand_total_vnd"); total > 0 {
		out["total_payable_vnd"] = total
	}
	for k, v := range raw {
		if !strings.HasSuffix(k, "_vnd") || k == "total_payable_vnd" {
			continue
		}
		if amt := int64FromAny(v); amt > 0 {
			out[k] = amt
		}
	}
	if rawItems := toStringMapSlice(raw["items"]); len(rawItems) > 0 {
		items := make([]map[string]any, 0, len(rawItems))
		for _, it := range rawItems {
			ci := make(map[string]any, 6)
			if name := firstNonEmptyString(it, "product_name", "name", "title"); name != "" {
				if clean := sanitizeCompactSellerText(g, "order_product_name", name); clean != "" {
					ci["product_name"] = clean
				}
			}
			if variant := firstNonEmptyString(it, "variant_label", "sku_name", "variant"); variant != "" {
				if clean := sanitizeCompactSellerText(g, "order_variant_label", variant); clean != "" {
					ci["variant_label"] = clean
				}
			}
			if qty := int64FromAny(it["quantity"]); qty > 0 {
				ci["quantity"] = qty
			}
			if stringVal(it["gift_program_id"]) != "" {
				ci["is_gift"] = true
			}
			for k, v := range it {
				if strings.HasSuffix(k, "_vnd") {
					if amt := int64FromAny(v); amt > 0 {
						ci[k] = amt
					}
				}
			}
			if len(ci) > 0 {
				items = append(items, ci)
			}
		}
		if len(items) > 0 {
			out["items"] = items
		}
	}
	return out
}

func toCompactChoiceSlice(raw any) []map[string]any {
	items := toStringMapSlice(raw)
	out := make([]map[string]any, 0, len(items))
	for _, it := range items {
		c := make(map[string]any, 4)
		if code := firstNonEmptyString(it, "order_code", "orderCode", "order_number", "order_id", "id"); code != "" {
			c["order_code"] = code
		}
		if st := stringVal(it["status"]); st != "" {
			c["status"] = st
		}
		if total := firstPositiveInt64FromMap(it, "total_payable_vnd", "totalPayableVnd", "total_vnd", "total_amount_vnd", "grand_total_vnd"); total > 0 {
			c["total_payable_vnd"] = total
		}
		if created := stringVal(it["created_at"]); created != "" {
			c["created_at"] = created
		}
		if len(c) > 0 {
			out = append(out, c)
		}
	}
	return out
}

func compactAddToCartData(data map[string]any, g guardrail.Engine) map[string]any {
	out := make(map[string]any, 12)
	isPreview, _ := data["preview"].(bool)
	for _, key := range []string{"sku_id", "product_id", "product_name", "variant_label"} {
		if s := stringVal(data[key]); s != "" {
			if key == "product_name" || key == "variant_label" {
				s = sanitizeCompactSellerText(g, key, s)
			}
			if s != "" {
				out[key] = s
			}
		}
	}
	if isPreview {
		if s := stringVal(data["message"]); s != "" {
			out["message"] = s
		}
	}
	for _, key := range []string{"quantity", "cart_quantity", "requested_quantity", "available_stock", "price_vnd"} {
		if n := int64FromAny(data[key]); n > 0 {
			out[key] = n
		}
	}
	for _, key := range []string{"clamped_to_stock", "out_of_stock", "preview"} {
		if b, ok := data[key].(bool); ok && b {
			out[key] = true
		}
	}
	if alts := data["alternatives"]; alts != nil {
		compactAlts := compactProductsForLLM(alts, g)
		if len(compactAlts) > 0 {
			out["alternatives"] = compactAlts
		}
	}
	return out
}

func compactSellerReportData(data map[string]any, g guardrail.Engine) map[string]any {
	src := data
	if nested := toStringMap(data["metrics"]); len(nested) > 0 {
		src = nested
	}
	out := make(map[string]any, 10)
	if period := firstNonEmptyString(data, "period"); period != "" {
		out["period"] = period
	} else if period := firstNonEmptyString(src, "period"); period != "" {
		out["period"] = period
	}
	if shopName := firstNonEmptyString(data, "shop_name"); shopName != "" {
		if clean := sanitizeCompactSellerText(g, "shop_name", shopName); clean != "" {
			out["shop_name"] = clean
		}
	} else if shopName := firstNonEmptyString(src, "shop_name"); shopName != "" {
		if clean := sanitizeCompactSellerText(g, "shop_name", shopName); clean != "" {
			out["shop_name"] = clean
		}
	}
	for _, key := range []string{
		"total_orders",
		"completed_orders",
		"cancelled_orders",
		"gross_revenue_vnd",
		"available_balance_vnd",
		"pending_balance_vnd",
	} {
		if v, exists := src[key]; exists {
			out[key] = int64FromAny(v)
		}
	}
	if v, exists := src["cancel_rate_pct"]; exists {
		out["cancel_rate_pct"] = v
	}
	rawTop := src["top_products"]
	if rawTop == nil {
		rawTop = data["top_products"]
	}
	if topItems := toStringMapSlice(rawTop); len(topItems) > 0 {
		compactTop := make([]map[string]any, 0, len(topItems))
		for _, it := range topItems {
			entry := make(map[string]any, 4)
			if id := stringVal(it["product_id"]); id != "" {
				entry["product_id"] = id
			}
			if name := stringVal(it["product_name"]); name != "" {
				if clean := sanitizeCompactSellerText(g, "product_name", name); clean != "" {
					entry["product_name"] = clean
				}
			}
			if units := int64FromAny(it["units_sold"]); units > 0 {
				entry["units_sold"] = units
			}
			if rev := int64FromAny(it["revenue_vnd"]); rev > 0 {
				entry["revenue_vnd"] = rev
			}
			if len(entry) > 0 {
				compactTop = append(compactTop, entry)
			}
		}
		if len(compactTop) > 0 {
			out["top_products"] = compactTop
		}
	}
	return out
}

func compactHandoffData(data map[string]any) map[string]any {
	out := make(map[string]any, 6)
	isPreview, _ := data["preview"].(bool)
	for _, key := range []string{"ticket_code", "chat_conversation_id", "status", "estimated_response"} {
		if s := stringVal(data[key]); s != "" {
			out[key] = s
		}
	}
	if isPreview {
		if s := stringVal(data["message"]); s != "" {
			out["message"] = s
		}
	}
	for _, key := range []string{"handoff_offer", "within_business_hours", "preview"} {
		if v, exists := data[key]; exists {
			if b, ok := v.(bool); ok {
				out[key] = b
			}
		}
	}
	return out
}

var uiOnlyFieldSet = map[string]bool{
	"image_url":     true,
	"thumbnail_url": true,
	"avatar_url":    true,
	"slug":          true,
	"product_slug":  true,
	"url":           true,
	"href":          true,
	"cart_url":      true,
	"score":         true,
	"sku_code":      true,
}

func compactGenericMap(in map[string]any) map[string]any {
	out := make(map[string]any, len(in))
	for k, v := range in {
		if uiOnlyFieldSet[k] || v == nil {
			continue
		}
		if s, ok := v.(string); ok && strings.TrimSpace(s) == "" {
			continue
		}
		out[k] = v
	}
	return out
}

func stringVal(v any) string {
	s, ok := v.(string)
	if !ok {
		return ""
	}
	return strings.TrimSpace(s)
}

func firstNonEmptyString(m map[string]any, keys ...string) string {
	for _, k := range keys {
		if s := stringVal(m[k]); s != "" {
			return s
		}
	}
	return ""
}

func firstPositiveInt64FromMap(m map[string]any, keys ...string) int64 {
	for _, k := range keys {
		if n := int64FromAny(m[k]); n > 0 {
			return n
		}
	}
	return 0
}

func toStringMap(v any) map[string]any {
	if v == nil {
		return nil
	}
	if m, ok := v.(map[string]any); ok {
		return m
	}
	b, err := json.Marshal(v)
	if err != nil {
		return nil
	}
	var out map[string]any
	if json.Unmarshal(b, &out) != nil {
		return nil
	}
	return out
}

func toStringMapSlice(v any) []map[string]any {
	if v == nil {
		return nil
	}
	if typed, ok := v.([]map[string]any); ok {
		return typed
	}
	b, err := json.Marshal(v)
	if err != nil {
		return nil
	}
	var out []map[string]any
	if json.Unmarshal(b, &out) != nil {
		return nil
	}
	return out
}
