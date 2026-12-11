package router

import (
	"context"
	"net/http"
	"strings"
	"time"

	assistantv1 "github.com/nexusmart/core/gen/go/nexusmart/assistant/v1"
	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	paymentv1 "github.com/nexusmart/core/gen/go/nexusmart/payment/v1"
	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	promotionv1 "github.com/nexusmart/core/gen/go/nexusmart/promotion/v1"
	shippingv1 "github.com/nexusmart/core/gen/go/nexusmart/shipping/v1"
	"github.com/nexusmart/core/services/gateway/internal/httpx"
	"github.com/nexusmart/core/services/gateway/internal/middleware"
)

const (
	auditBeforeLookupTimeout = 1 * time.Second
	auditBeforeListPageSize  = 100
)

// captureAuditBefore performs a best-effort pre-mutation state lookup for /api/v1/admin/*
// routes and attaches the business-field snapshot (no secrets/raw PII) to the request context
// for AdminAudit. Lookup errors never block or fail the admin mutation.
func (h *handler) captureAuditBefore(r *http.Request, fetch func(ctx context.Context) map[string]any) {
	if h == nil || h.clients == nil || r == nil || !strings.HasPrefix(r.URL.Path, "/api/v1/admin/") {
		return
	}
	ctx, cancel := h.clients.OutgoingContext(r.Context())
	defer cancel()
	captureAuditBeforeWithCtx(ctx, r, fetch)
}

func captureAuditBeforeWithCtx(baseCtx context.Context, r *http.Request, fetch func(ctx context.Context) map[string]any) {
	if r == nil || !strings.HasPrefix(r.URL.Path, "/api/v1/admin/") {
		return
	}
	ctx, cancel := context.WithTimeout(baseCtx, auditBeforeLookupTimeout)
	defer cancel()

	var before map[string]any
	func() {
		// Guard against embedded nil gRPC client interfaces in unit test stubs.
		defer func() { _ = recover() }()
		before = fetch(ctx)
	}()
	if len(before) > 0 {
		middleware.SetAuditBefore(r.Context(), before)
	}
}

func (h *handler) captureCategoryAuditBefore(r *http.Request, categoryID string) {
	if h.clients == nil || h.clients.Product == nil || strings.TrimSpace(categoryID) == "" {
		return
	}
	h.captureAuditBefore(r, func(ctx context.Context) map[string]any {
		resp, err := h.clients.Product.ListCategories(ctx, &productv1.ListCategoriesRequest{})
		if err != nil {
			return nil
		}
		for _, c := range resp.GetCategories() {
			if c.GetId() == categoryID {
				return map[string]any{
					"id":                  c.GetId(),
					"name":                c.GetName(),
					"slug":                c.GetSlug(),
					"parent_id":           c.GetParentId(),
					"commission_rate_bps": c.GetCommissionRateBps(),
					"sort_order":          c.GetSortOrder(),
					"is_prohibited":       c.GetIsProhibited(),
				}
			}
		}
		return nil
	})
}

func (h *handler) captureCategoryFeeScheduleAuditBefore(r *http.Request, categoryID string) {
	if h.clients == nil || h.clients.Product == nil || strings.TrimSpace(categoryID) == "" {
		return
	}
	h.captureAuditBefore(r, func(ctx context.Context) map[string]any {
		if resp, err := h.clients.Product.ListCategoryFeeSchedules(ctx, &productv1.ListCategoryFeeSchedulesRequest{
			CategoryId: categoryID,
			Page:       1,
			PageSize:   1,
		}); err == nil && len(resp.GetSchedules()) > 0 {
			s := resp.GetSchedules()[0]
			return map[string]any{
				"category_id":         s.GetCategoryId(),
				"schedule_id":         s.GetId(),
				"commission_rate_bps": s.GetCommissionRateBps(),
				"effective_from":      httpx.FormatTimestamp(s.GetEffectiveFrom()),
				"note":                s.GetNote(),
			}
		}
		if cats, err := h.clients.Product.ListCategories(ctx, &productv1.ListCategoriesRequest{}); err == nil {
			for _, c := range cats.GetCategories() {
				if c.GetId() == categoryID {
					return map[string]any{
						"category_id":         c.GetId(),
						"commission_rate_bps": c.GetCommissionRateBps(),
					}
				}
			}
		}
		return nil
	})
}

func (h *handler) captureProductAuditBefore(r *http.Request, productID string) {
	if h.clients == nil || h.clients.Product == nil || strings.TrimSpace(productID) == "" {
		return
	}
	h.captureAuditBefore(r, func(ctx context.Context) map[string]any {
		resp, err := h.clients.Product.GetProduct(ctx, &productv1.GetProductRequest{Id: productID})
		if err != nil || resp.GetProduct() == nil {
			return nil
		}
		p := resp.GetProduct()
		return map[string]any{
			"id":               p.GetId(),
			"shop_id":          p.GetShopId(),
			"category_id":      p.GetCategoryId(),
			"name":             p.GetName(),
			"slug":             p.GetSlug(),
			"status":           productStatusString(p.GetStatus()),
			"rejection_reason": p.GetRejectionReason(),
			"flagged_keywords": p.GetFlaggedKeywords(),
		}
	})
}

func (h *handler) captureBannedKeywordAuditBefore(r *http.Request, keywordID string) {
	if h.clients == nil || h.clients.Product == nil || strings.TrimSpace(keywordID) == "" {
		return
	}
	// ponytail: ListBannedKeywords has no single-ID Get RPC; scans page 1 (up to 100 items).
	h.captureAuditBefore(r, func(ctx context.Context) map[string]any {
		resp, err := h.clients.Product.ListBannedKeywords(ctx, &productv1.ListBannedKeywordsRequest{
			IncludeInactive: true,
			Page:            1,
			PageSize:        auditBeforeListPageSize,
		})
		if err != nil {
			return nil
		}
		for _, k := range resp.GetKeywords() {
			if k.GetId() == keywordID {
				return map[string]any{
					"id":        k.GetId(),
					"term":      k.GetTerm(),
					"category":  k.GetCategory(),
					"action":    bannedKeywordActionString(k.GetAction()),
					"is_active": k.GetIsActive(),
				}
			}
		}
		return nil
	})
}

func (h *handler) captureVoucherAuditBefore(r *http.Request, voucherID string) {
	if h.clients == nil || h.clients.Promotion == nil || strings.TrimSpace(voucherID) == "" {
		return
	}
	// ponytail: PromotionService has no GetVoucher RPC; matches via ListAvailableVouchers(include_inactive=true).
	h.captureAuditBefore(r, func(ctx context.Context) map[string]any {
		resp, err := h.clients.Promotion.ListAvailableVouchers(ctx, &promotionv1.ListAvailableVouchersRequest{
			IncludeInactive: true,
		})
		if err != nil {
			return nil
		}
		for _, v := range resp.GetVouchers() {
			if v.GetId() == voucherID {
				return map[string]any{
					"id":               v.GetId(),
					"code":             v.GetCode(),
					"name":             v.GetName(),
					"scope":            voucherScopeString(v.GetScope()),
					"shop_id":          v.GetShopId(),
					"status":           voucherStatusString(v.GetStatus()),
					"discount_type":    discountTypeString(v.GetDiscountType()),
					"value_vnd":        v.GetValueVnd(),
					"discount_percent": v.GetDiscountPercent(),
					"max_discount_vnd": v.GetMaxDiscountVnd(),
					"min_order_vnd":    v.GetMinOrderVnd(),
					"quota":            v.GetQuota(),
					"used_count":       v.GetUsedCount(),
					"per_user_limit":   v.GetPerUserLimit(),
					"budget_vnd":       v.GetBudgetVnd(),
					"used_budget_vnd":  v.GetUsedBudgetVnd(),
					"new_user_only":    v.GetNewUserOnly(),
					"starts_at":        httpx.FormatTimestamp(v.GetStartsAt()),
					"ends_at":          httpx.FormatTimestamp(v.GetEndsAt()),
				}
			}
		}
		return nil
	})
}

func (h *handler) captureFlashSaleWindowAuditBefore(r *http.Request, windowID string) {
	if h.clients == nil || h.clients.Promotion == nil || strings.TrimSpace(windowID) == "" {
		return
	}
	// ponytail: PromotionService has no GetFlashSale RPC; scans page 1 (up to 100 windows).
	h.captureAuditBefore(r, func(ctx context.Context) map[string]any {
		resp, err := h.clients.Promotion.ListAllFlashSales(ctx, &promotionv1.ListAllFlashSalesRequest{
			Page:     1,
			PageSize: auditBeforeListPageSize,
		})
		if err != nil {
			return nil
		}
		for _, w := range resp.GetFlashSales() {
			if w.GetId() == windowID {
				return map[string]any{
					"id":        w.GetId(),
					"name":      w.GetName(),
					"status":    w.GetStatus(),
					"starts_at": httpx.FormatTimestamp(w.GetStartsAt()),
					"ends_at":   httpx.FormatTimestamp(w.GetEndsAt()),
				}
			}
		}
		return nil
	})
}

func (h *handler) captureFlashSaleItemAuditBefore(r *http.Request, itemID string) {
	if h.clients == nil || h.clients.Promotion == nil || strings.TrimSpace(itemID) == "" {
		return
	}
	// ponytail: PromotionService has no GetFlashSaleItem RPC; scans page 1 (up to 100 items).
	h.captureAuditBefore(r, func(ctx context.Context) map[string]any {
		resp, err := h.clients.Promotion.ListFlashSaleItems(ctx, &promotionv1.ListFlashSaleItemsRequest{
			Page:     1,
			PageSize: auditBeforeListPageSize,
		})
		if err != nil {
			return nil
		}
		for _, it := range resp.GetItems() {
			if it.GetId() == itemID {
				return map[string]any{
					"id":              it.GetId(),
					"flash_sale_id":   it.GetFlashSaleId(),
					"shop_id":         it.GetShopId(),
					"sku_id":          it.GetSkuId(),
					"status":          flashSaleItemStatusString(it.GetStatus()),
					"flash_price_vnd": it.GetFlashPriceVnd(),
					"total_slots":     it.GetTotalSlots(),
					"remaining_slots": it.GetRemainingSlots(),
					"per_user_limit":  it.GetPerUserLimit(),
				}
			}
		}
		return nil
	})
}

func (h *handler) captureCoinBalanceAuditBefore(r *http.Request, userID string) {
	if h.clients == nil || h.clients.Promotion == nil || strings.TrimSpace(userID) == "" {
		return
	}
	h.captureAuditBefore(r, func(ctx context.Context) map[string]any {
		resp, err := h.clients.Promotion.GetCoinBalance(ctx, &promotionv1.GetCoinBalanceRequest{UserId: userID})
		if err != nil {
			return nil
		}
		return map[string]any{
			"user_id": resp.GetUserId(),
			"balance": resp.GetBalance(),
		}
	})
}

func (h *handler) captureOrderAuditBefore(r *http.Request, orderID string) {
	if h.clients == nil || h.clients.Order == nil || strings.TrimSpace(orderID) == "" {
		return
	}
	h.captureAuditBefore(r, func(ctx context.Context) map[string]any {
		resp, err := h.clients.Order.GetOrder(ctx, &orderv1.GetOrderRequest{OrderId: orderID})
		if err != nil || resp.GetOrder() == nil {
			return nil
		}
		o := resp.GetOrder()
		return map[string]any{
			"id":                  o.GetId(),
			"order_code":          o.GetOrderCode(),
			"shop_id":             o.GetShopId(),
			"status":              orderStatusString(o.GetStatus()),
			"payment_method":      orderPaymentMethodString(o.GetPaymentMethod()),
			"payment_status":      o.GetPaymentStatus(),
			"needs_manual_review": o.GetNeedsManualReview(),
			"total_payable_vnd":   o.GetTotalPayableVnd(),
		}
	})
}

func (h *handler) captureReturnAuditBefore(r *http.Request, returnID string) {
	if h.clients == nil || h.clients.Order == nil || strings.TrimSpace(returnID) == "" {
		return
	}
	h.captureAuditBefore(r, func(ctx context.Context) map[string]any {
		resp, err := h.clients.Order.GetReturnRequest(ctx, &orderv1.GetReturnRequestRequest{ReturnRequestId: returnID})
		if err != nil || resp.GetReturnRequest() == nil {
			return nil
		}
		rr := resp.GetReturnRequest()
		return map[string]any{
			"id":                rr.GetId(),
			"order_id":          rr.GetOrderId(),
			"shop_id":           rr.GetShopId(),
			"status":            returnStatusString(rr.GetStatus()),
			"reason":            rr.GetReason(),
			"refund_amount_vnd": rr.GetRefundAmountVnd(),
			"return_fee_bearer": rr.GetReturnFeeBearer(),
			"admin_note":        rr.GetAdminNote(),
		}
	})
}

func (h *handler) capturePaymentAuditBefore(r *http.Request, paymentID string) {
	if h.clients == nil || h.clients.Payment == nil || strings.TrimSpace(paymentID) == "" {
		return
	}
	h.captureAuditBefore(r, func(ctx context.Context) map[string]any {
		resp, err := h.clients.Payment.GetPayment(ctx, &paymentv1.GetPaymentRequest{PaymentId: paymentID})
		if err != nil || resp.GetPayment() == nil {
			return nil
		}
		p := resp.GetPayment()
		return map[string]any{
			"payment_id":     p.GetPaymentId(),
			"order_group_id": p.GetOrderGroupId(),
			"order_id":       p.GetOrderId(),
			"method":         paymentMethodString(p.GetMethod()),
			"status":         paymentStatusString(p.GetStatus()),
			"amount_vnd":     p.GetAmountVnd(),
			"provider":       p.GetProvider(),
		}
	})
}

func (h *handler) capturePaymentFeeConfigAuditBefore(r *http.Request, pm paymentv1.PaymentMethod) {
	if h.clients == nil || h.clients.Payment == nil {
		return
	}
	h.captureAuditBefore(r, func(ctx context.Context) map[string]any {
		resp, err := h.clients.Payment.GetFeeConfig(ctx, &paymentv1.GetFeeConfigRequest{PaymentMethod: pm})
		if err != nil {
			return nil
		}
		for _, c := range resp.GetActiveConfigs() {
			if c.GetPaymentMethod() == pm {
				return map[string]any{
					"id":             c.GetId(),
					"payment_method": paymentMethodString(c.GetPaymentMethod()),
					"fee_bps":        c.GetFeeBps(),
					"effective_from": httpx.FormatTimestamp(c.GetEffectiveFrom()),
					"note":           c.GetNote(),
				}
			}
		}
		return nil
	})
}

func (h *handler) captureRefundAuditBefore(r *http.Request, refundID string) {
	if h.clients == nil || h.clients.Payment == nil || strings.TrimSpace(refundID) == "" {
		return
	}
	// ponytail: PaymentService has no GetRefund RPC; scans page 1 (up to 100 refunds).
	h.captureAuditBefore(r, func(ctx context.Context) map[string]any {
		resp, err := h.clients.Payment.ListRefunds(ctx, &paymentv1.ListRefundsRequest{
			Page:     1,
			PageSize: auditBeforeListPageSize,
		})
		if err != nil {
			return nil
		}
		for _, rf := range resp.GetRefunds() {
			if rf.GetRefundId() == refundID {
				return map[string]any{
					"refund_id":  rf.GetRefundId(),
					"payment_id": rf.GetPaymentId(),
					"order_id":   rf.GetOrderId(),
					"status":     refundStatusString(rf.GetStatus()),
					"amount_vnd": rf.GetAmountVnd(),
					"reason":     rf.GetReason(),
				}
			}
		}
		return nil
	})
}

func (h *handler) capturePayoutAuditBefore(r *http.Request, payoutID string) {
	if h.clients == nil || h.clients.Payment == nil || strings.TrimSpace(payoutID) == "" {
		return
	}
	// ponytail: PaymentService has no GetSellerPayout RPC; scans page 1 (up to 100 payouts).
	h.captureAuditBefore(r, func(ctx context.Context) map[string]any {
		resp, err := h.clients.Payment.ListSellerPayouts(ctx, &paymentv1.ListSellerPayoutsRequest{
			Page:     1,
			PageSize: auditBeforeListPageSize,
		})
		if err != nil {
			return nil
		}
		for _, p := range resp.GetItems() {
			if p.GetId() == payoutID {
				return map[string]any{
					"id":            p.GetId(),
					"shop_id":       p.GetShopId(),
					"status":        strings.ToUpper(strings.TrimSpace(p.GetStatus())),
					"amount_vnd":    p.GetAmountVnd(),
					"reject_reason": p.GetRejectReason(),
				}
			}
		}
		return nil
	})
}

func (h *handler) captureReconciliationItemAuditBefore(r *http.Request, itemID string) {
	if h.clients == nil || h.clients.Payment == nil || strings.TrimSpace(itemID) == "" {
		return
	}
	// ponytail: PaymentService has no GetReconciliationQueueItem RPC; scans page 1 (up to 100 items).
	h.captureAuditBefore(r, func(ctx context.Context) map[string]any {
		resp, err := h.clients.Payment.ListReconciliationQueue(ctx, &paymentv1.ListReconciliationQueueRequest{
			Page:     1,
			PageSize: auditBeforeListPageSize,
		})
		if err != nil {
			return nil
		}
		for _, it := range resp.GetItems() {
			if it.GetId() == itemID {
				return map[string]any{
					"id":                  it.GetId(),
					"provider":            it.GetProvider(),
					"provider_tx_id":      it.GetProviderTxId(),
					"expected_payment_id": it.GetExpectedPaymentId(),
					"expected_amount_vnd": it.GetExpectedAmountVnd(),
					"actual_amount_vnd":   it.GetActualAmountVnd(),
					"reason":              it.GetReason(),
					"resolution_status":   it.GetResolutionStatus(),
				}
			}
		}
		return nil
	})
}

func (h *handler) captureCarrierAuditBefore(r *http.Request, carrierCode string) {
	if h.clients == nil || h.clients.Shipping == nil || strings.TrimSpace(carrierCode) == "" {
		return
	}
	h.captureAuditBefore(r, func(ctx context.Context) map[string]any {
		resp, err := h.clients.Shipping.AdminListCarriers(ctx, &shippingv1.AdminListCarriersRequest{})
		if err != nil {
			return nil
		}
		for _, c := range resp.GetCarriers() {
			if strings.EqualFold(c.GetCarrierCode(), carrierCode) {
				return map[string]any{
					"carrier_code":         c.GetCarrierCode(),
					"name":                 c.GetName(),
					"enabled":              c.GetEnabled(),
					"token_configured":     c.GetTokenConfigured(),
					"fallback_rates_count": len(c.GetFallbackRates()),
				}
			}
		}
		return nil
	})
}

func captureSupportTicketAuditBefore(baseCtx context.Context, r *http.Request, c assistantv1.AssistantServiceClient, ticketID string) {
	if c == nil || strings.TrimSpace(ticketID) == "" {
		return
	}
	// ponytail: AssistantService has no GetHandoffTicket RPC; scans page 1 (up to 100 tickets).
	captureAuditBeforeWithCtx(baseCtx, r, func(ctx context.Context) map[string]any {
		resp, err := c.ListHandoffTickets(ctx, &assistantv1.ListHandoffTicketsRequest{
			Page:     1,
			PageSize: auditBeforeListPageSize,
		})
		if err != nil {
			return nil
		}
		for _, it := range resp.GetItems() {
			if it.GetId() == ticketID {
				return map[string]any{
					"id":              it.GetId(),
					"ticket_code":     it.GetTicketCode(),
					"shop_id":         it.GetShopId(),
					"status":          it.GetStatus(),
					"assigned_to":     it.GetAssignedTo(),
					"resolution_note": it.GetResolutionNote(),
				}
			}
		}
		return nil
	})
}
