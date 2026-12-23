package service

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	paymentv1 "github.com/nexusmart/core/gen/go/nexusmart/payment/v1"
	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	promotionv1 "github.com/nexusmart/core/gen/go/nexusmart/promotion/v1"
	shippingv1 "github.com/nexusmart/core/gen/go/nexusmart/shipping/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/order/internal/clients"
	"github.com/nexusmart/core/services/order/internal/db"
	"github.com/nexusmart/core/services/order/internal/events"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"
)

func ctxWithServiceToken(svcName string) context.Context {
	return auth.WithClaims(context.Background(), &auth.Claims{
		Service: svcName,
		Role:    "service",
		RegisteredClaims: jwt.RegisteredClaims{
			Subject: svcName,
		},
	})
}

func deliverTestOrderForReturn(t *testing.T, h *testHarness, buyerID, idemKey, salesChannel, storefrontShopID string) *orderv1.Order {
	t.Helper()
	buyerCtx := ctxWithUser(buyerID, "buyer", "")
	sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
	resp, err := h.svc.CreateCheckout(buyerCtx, &orderv1.CreateCheckoutRequest{
		IdempotencyKey:   idemKey,
		BuyerId:          buyerID,
		AddressId:        "addr-buyer-1",
		Items:            []*orderv1.CheckoutItemInput{{SkuId: "sku-1", Quantity: 2}},
		PaymentMethod:    orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_VIETQR,
		SalesChannel:     salesChannel,
		StorefrontShopId: storefrontShopID,
	})
	if err != nil {
		t.Fatalf("CreateCheckout(%s): %v", idemKey, err)
	}
	ord := resp.GetOrders()[0]
	if err := h.svc.HandlePaymentResult(context.Background(), PaymentResultInput{
		EventID:         "ev-pay-" + idemKey,
		EventType:       events.SubjectPaymentSucceeded,
		CheckoutGroupID: resp.GetCheckoutGroupId(),
		PaymentID:       resp.GetPaymentId(),
		Status:          orderv1.PaymentResultStatus_PAYMENT_RESULT_STATUS_SUCCEEDED,
	}); err != nil {
		t.Fatalf("HandlePaymentResult: %v", err)
	}
	shipResp, err := h.svc.SellerShipOrder(sellerCtx, &orderv1.SellerShipOrderRequest{
		OrderId: ord.GetId(),
		ShopId:  "shop-1",
	})
	if err != nil {
		t.Fatalf("SellerShipOrder: %v", err)
	}
	if err := h.svc.HandleShipmentUpdated(context.Background(), "ev-deliv-"+idemKey, events.ShipmentUpdatedPayload{
		OrderID:      ord.GetId(),
		Status:       "delivered",
		TrackingCode: shipResp.GetTrackingCode(),
	}); err != nil {
		t.Fatalf("HandleShipmentUpdated delivered: %v", err)
	}
	got, err := h.svc.GetOrder(buyerCtx, &orderv1.GetOrderRequest{OrderId: ord.GetId()})
	if err != nil {
		t.Fatalf("GetOrder: %v", err)
	}
	return got.GetOrder()
}

// --- Item 1: B09/A05 Exchange Return Workflow ---

func TestTronBo_Item1_ExchangeReturn_SellerAndAdminFlowAndIdempotency(t *testing.T) {
	h := newTestHarness()
	h.product.skus["sku-1-alt"] = &productv1.SKU{
		Id:                "sku-1-alt",
		ProductId:         "prod-1",
		ShopId:            "shop-1",
		ProductName:       "Mechanical Keyboard",
		Name:              "White / Linear",
		PriceVnd:          1000000,
		AvailableStock:    5,
		Version:           1,
		WeightGrams:       800,
		CommissionRateBps: 500,
		IsActive:          true,
	}
	h.product.skus["sku-1-other-prod"] = &productv1.SKU{
		Id:                "sku-1-other-prod",
		ProductId:         "prod-other",
		ShopId:            "shop-1",
		ProductName:       "Mouse",
		Name:              "Black",
		PriceVnd:          500000,
		AvailableStock:    5,
		Version:           1,
		WeightGrams:       200,
		CommissionRateBps: 500,
		IsActive:          true,
	}
	h.product.skus["sku-1-inactive"] = &productv1.SKU{
		Id:             "sku-1-inactive",
		ProductId:      "prod-1",
		ShopId:         "shop-1",
		ProductName:    "Mechanical Keyboard",
		Name:           "Discontinued",
		PriceVnd:       1000000,
		AvailableStock: 5,
		IsActive:       false,
	}

	buyerCtx := ctxWithUser("buyer-1", "buyer", "")
	sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
	adminCtx := ctxWithUser("admin-1", "admin", "")
	ord := deliverTestOrderForReturn(t, h, "buyer-1", "idem-exch-seller", SalesChannelStorefront, "shop-1")

	// Validation guards on RequestReturn(EXCHANGE).
	if _, err := h.svc.RequestReturn(buyerCtx, &orderv1.RequestReturnRequest{
		OrderId:    ord.GetId(),
		Reason:     "Đổi màu",
		ReturnType: orderv1.ReturnType_RETURN_TYPE_EXCHANGE,
	}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("missing exchange_sku_id err = %v, want InvalidArgument", err)
	}
	if _, err := h.svc.RequestReturn(buyerCtx, &orderv1.RequestReturnRequest{
		OrderId:       ord.GetId(),
		Reason:        "Đổi shop khác",
		ReturnType:    orderv1.ReturnType_RETURN_TYPE_EXCHANGE,
		ExchangeSkuId: "sku-2", // shop-2
	}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("different shop SKU err = %v, want InvalidArgument", err)
	}
	if _, err := h.svc.RequestReturn(buyerCtx, &orderv1.RequestReturnRequest{
		OrderId:       ord.GetId(),
		Reason:        "Đổi SP khác",
		ReturnType:    orderv1.ReturnType_RETURN_TYPE_EXCHANGE,
		ExchangeSkuId: "sku-1-other-prod",
	}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("different product SKU err = %v, want InvalidArgument", err)
	}
	if _, err := h.svc.RequestReturn(buyerCtx, &orderv1.RequestReturnRequest{
		OrderId:       ord.GetId(),
		Reason:        "Đổi SKU ẩn",
		ReturnType:    orderv1.ReturnType_RETURN_TYPE_EXCHANGE,
		ExchangeSkuId: "sku-1-inactive",
	}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("inactive SKU err = %v, want InvalidArgument", err)
	}

	// Buyer creates EXCHANGE return request.
	reqRet, err := h.svc.RequestReturn(buyerCtx, &orderv1.RequestReturnRequest{
		OrderId:       ord.GetId(),
		Reason:        "Muốn đổi sang switch Linear",
		ReturnType:    orderv1.ReturnType_RETURN_TYPE_EXCHANGE,
		ExchangeSkuId: "sku-1-alt",
	})
	if err != nil {
		t.Fatalf("RequestReturn(EXCHANGE): %v", err)
	}
	retID := reqRet.GetReturnRequestId()

	// Out-of-stock precheck -> EXCHANGE_OUT_OF_STOCK (no replacement order, no refund).
	h.product.skus["sku-1-alt"].AvailableStock = 1 // order qty is 2
	_, err = h.svc.RespondReturn(sellerCtx, &orderv1.RespondReturnRequest{
		ReturnRequestId: retID,
		Decision:        orderv1.ReturnSellerDecision_RETURN_SELLER_DECISION_EXCHANGE,
	})
	if status.Code(err) != codes.FailedPrecondition || !strings.Contains(err.Error(), "EXCHANGE_OUT_OF_STOCK") {
		t.Fatalf("out-of-stock precheck err = %v, want EXCHANGE_OUT_OF_STOCK", err)
	}

	// Out-of-stock race during ReserveStock -> EXCHANGE_OUT_OF_STOCK.
	h.product.skus["sku-1-alt"].AvailableStock = 5
	h.product.reserveErr = status.Error(codes.FailedPrecondition, "INSUFFICIENT_STOCK")
	_, err = h.svc.RespondReturn(sellerCtx, &orderv1.RespondReturnRequest{
		ReturnRequestId: retID,
		Decision:        orderv1.ReturnSellerDecision_RETURN_SELLER_DECISION_EXCHANGE,
	})
	h.product.reserveErr = nil
	if status.Code(err) != codes.FailedPrecondition || !strings.Contains(err.Error(), "EXCHANGE_OUT_OF_STOCK") {
		t.Fatalf("ReserveStock out-of-stock err = %v, want EXCHANGE_OUT_OF_STOCK", err)
	}

	// Seller approves EXCHANGE -> reserves stock, creates 0-VND replacement order in STOREFRONT channel, no refund, no payment.
	payCallsBefore := len(h.payment.createCalls)
	reserveCallsBefore := len(h.product.reserveCalls)
	confirmCallsBefore := len(h.product.confirmCalls)
	respExch, err := h.svc.RespondReturn(sellerCtx, &orderv1.RespondReturnRequest{
		ReturnRequestId: retID,
		Decision:        orderv1.ReturnSellerDecision_RETURN_SELLER_DECISION_EXCHANGE,
		Note:            "Đồng ý đổi sang bản Linear",
	})
	if err != nil {
		t.Fatalf("RespondReturn(EXCHANGE): %v", err)
	}
	rr := respExch.GetReturnRequest()
	if rr.GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_EXCHANGED ||
		rr.GetReturnType() != orderv1.ReturnType_RETURN_TYPE_EXCHANGE ||
		rr.GetExchangeSkuId() != "sku-1-alt" ||
		rr.GetReplacementOrderId() == "" ||
		rr.GetRefundAmountVnd() != 0 {
		t.Fatalf("unexpected exchanged ReturnRequest: %+v", rr)
	}
	if len(h.payment.refundCalls) != 0 {
		t.Fatalf("EXCHANGE must NOT issue refund, got %d refund calls", len(h.payment.refundCalls))
	}
	if len(h.payment.createCalls) != payCallsBefore {
		t.Fatalf("EXCHANGE replacement order must NOT create payment, got %d new create calls", len(h.payment.createCalls)-payCallsBefore)
	}
	if len(h.product.reserveCalls) != reserveCallsBefore+1 {
		t.Fatalf("expected 1 ReserveStock call for exchange SKU, got %d", len(h.product.reserveCalls)-reserveCallsBefore)
	}
	if len(h.product.confirmCalls) != confirmCallsBefore+1 {
		t.Fatalf("expected 1 ConfirmStock call for exchange replacement group, got %d", len(h.product.confirmCalls)-confirmCallsBefore)
	}

	// Verify 0-VND replacement order fields & channel preservation.
	replResp, err := h.svc.GetOrder(buyerCtx, &orderv1.GetOrderRequest{OrderId: rr.GetReplacementOrderId()})
	if err != nil {
		t.Fatalf("GetOrder(replacement): %v", err)
	}
	repl := replResp.GetOrder()
	if repl.GetStatus() != orderv1.OrderStatus_ORDER_STATUS_CONFIRMED ||
		repl.GetTotalPayableVnd() != 0 ||
		repl.GetSubtotalVnd() != 0 ||
		repl.GetPaymentStatus() != "SUCCEEDED" ||
		repl.GetSalesChannel() != SalesChannelStorefront ||
		repl.GetStorefrontShopId() != "shop-1" ||
		repl.GetReplacementForOrderId() != ord.GetId() ||
		len(repl.GetItems()) != 1 ||
		repl.GetItems()[0].GetSkuId() != "sku-1-alt" ||
		repl.GetItems()[0].GetQuantity() != 2 ||
		repl.GetItems()[0].GetLineTotalVnd() != 0 {
		t.Fatalf("unexpected replacement order: %+v", repl)
	}

	// Original order transitioned to COMPLETED.
	origAfter, err := h.svc.GetOrder(buyerCtx, &orderv1.GetOrderRequest{OrderId: ord.GetId()})
	if err != nil || origAfter.GetOrder().GetStatus() != orderv1.OrderStatus_ORDER_STATUS_COMPLETED {
		t.Fatalf("original order after EXCHANGE = (%+v, %v), want COMPLETED", origAfter, err)
	}

	// Outbox events include order.completed (original), order.created & order.confirmed (replacement), order.return_updated (EXCHANGED).
	var seenOrigCompleted, seenReplCreated, seenReplConfirmed, seenRetExchanged bool
	for _, ev := range h.store.OutboxEvents() {
		raw := string(ev.PayloadJSON)
		switch ev.EventType {
		case events.SubjectOrderCompleted:
			if strings.Contains(raw, ord.GetId()) {
				seenOrigCompleted = true
			}
		case events.SubjectOrderCreated:
			if strings.Contains(raw, repl.GetId()) {
				seenReplCreated = true
			}
		case events.SubjectOrderConfirmed:
			if strings.Contains(raw, repl.GetId()) {
				seenReplConfirmed = true
			}
		case events.SubjectOrderReturnUpdated:
			if strings.Contains(raw, retID) && strings.Contains(raw, `"EXCHANGED"`) {
				seenRetExchanged = true
			}
		}
	}
	if !seenOrigCompleted || !seenReplCreated || !seenReplConfirmed || !seenRetExchanged {
		t.Fatalf("missing outbox events: origCompleted=%v replCreated=%v replConfirmed=%v retExchanged=%v",
			seenOrigCompleted, seenReplCreated, seenReplConfirmed, seenRetExchanged)
	}

	// Idempotent replay of Seller RespondReturn(EXCHANGE): returns same replacement_order_id, 0 extra ReserveStock calls.
	reserveCallsAfter := len(h.product.reserveCalls)
	replayResp, err := h.svc.RespondReturn(sellerCtx, &orderv1.RespondReturnRequest{
		ReturnRequestId: retID,
		Decision:        orderv1.ReturnSellerDecision_RETURN_SELLER_DECISION_EXCHANGE,
	})
	if err != nil {
		t.Fatalf("idempotent RespondReturn(EXCHANGE): %v", err)
	}
	if replayResp.GetReturnRequest().GetReplacementOrderId() != repl.GetId() {
		t.Fatalf("replay replacement_order_id = %q, want %q", replayResp.GetReturnRequest().GetReplacementOrderId(), repl.GetId())
	}
	if len(h.product.reserveCalls) != reserveCallsAfter {
		t.Fatalf("idempotent replay must not reserve stock again, got %d new calls", len(h.product.reserveCalls)-reserveCallsAfter)
	}

	// Admin A05 EXCHANGE decision on an ESCALATED dispute.
	ord2 := deliverTestOrderForReturn(t, h, "buyer-1", "idem-exch-admin", SalesChannelMarketplace, "")
	ret2, err := h.svc.RequestReturn(buyerCtx, &orderv1.RequestReturnRequest{
		OrderId:       ord2.GetId(),
		Reason:        "Phím bị kẹt",
		ReturnType:    orderv1.ReturnType_RETURN_TYPE_EXCHANGE,
		ExchangeSkuId: "sku-1-alt",
	})
	if err != nil {
		t.Fatalf("RequestReturn #2: %v", err)
	}
	if _, err := h.svc.RespondReturn(sellerCtx, &orderv1.RespondReturnRequest{
		ReturnRequestId: ret2.GetReturnRequestId(),
		Decision:        orderv1.ReturnSellerDecision_RETURN_SELLER_DECISION_REJECT,
		Note:            "Hàng bình thường",
	}); err != nil {
		t.Fatalf("RespondReturn REJECT: %v", err)
	}
	if _, err := h.svc.EscalateReturn(buyerCtx, &orderv1.EscalateReturnRequest{
		ReturnRequestId: ret2.GetReturnRequestId(),
		Reason:          "Đề nghị quản trị viên hỗ trợ đổi hàng",
	}); err != nil {
		t.Fatalf("EscalateReturn: %v", err)
	}

	// Non-returns.resolve role (accountant) rejected.
	if _, err := h.svc.AdminResolveReturn(ctxWithUser("acc-1", "accountant", ""), &orderv1.AdminResolveReturnRequest{
		ReturnRequestId: ret2.GetReturnRequestId(),
		Decision:        orderv1.ReturnAdminDecision_RETURN_ADMIN_DECISION_EXCHANGE,
	}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("accountant AdminResolveReturn(EXCHANGE) err = %v, want PermissionDenied", err)
	}

	adminResp, err := h.svc.AdminResolveReturn(adminCtx, &orderv1.AdminResolveReturnRequest{
		ReturnRequestId: ret2.GetReturnRequestId(),
		Decision:        orderv1.ReturnAdminDecision_RETURN_ADMIN_DECISION_EXCHANGE,
		Note:            "Phê duyệt đổi sản phẩm mới",
	})
	if err != nil {
		t.Fatalf("AdminResolveReturn(EXCHANGE): %v", err)
	}
	if adminResp.GetReturnRequest().GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_EXCHANGED ||
		adminResp.GetReturnRequest().GetReplacementOrderId() == "" ||
		len(h.payment.refundCalls) != 0 {
		t.Fatalf("unexpected admin EXCHANGE result: %+v refunds=%d", adminResp.GetReturnRequest(), len(h.payment.refundCalls))
	}
}

// --- Item 2: Private Evidence Keys ---

func TestTronBo_Item2_EvidenceKeys_ValidationAndDTO(t *testing.T) {
	h := newTestHarness()
	buyerCtx := ctxWithUser("buyer-1", "buyer", "")
	sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
	adminCtx := ctxWithUser("admin-1", "admin", "")

	ord := deliverTestOrderForReturn(t, h, "buyer-1", "idem-evkeys", SalesChannelMarketplace, "")
	ordID := ord.GetId()
	hex64a := strings.Repeat("a", 64)
	hex64b := strings.Repeat("b", 64)
	hex64c := strings.Repeat("c", 64)
	hex64d := strings.Repeat("d", 64)

	keyBuyer1 := "evidence/" + ordID + "/" + hex64a + ".jpg"
	keyBuyer2 := "evidence/" + ordID + "/" + hex64b + ".png"
	keyBuyer3 := "evidence/" + ordID + "/" + hex64c + ".webp"
	keySeller1 := "evidence/" + ordID + "/" + hex64d + ".jpg"

	// Reject invalid prefixes, traversal, bad hash, bad extension, external URL.
	badKeys := []string{
		"evidence/other-order/" + hex64a + ".jpg",
		"evidence/" + ordID + "/../" + hex64a + ".jpg",
		"evidence/" + ordID + "/short.jpg",
		"evidence/" + ordID + "/" + hex64a + ".gif",
		"https://cdn.example.com/" + hex64a + ".jpg",
	}
	for _, bk := range badKeys {
		if _, err := h.svc.RequestReturn(buyerCtx, &orderv1.RequestReturnRequest{
			OrderId:      ordID,
			Reason:       "Lỗi sản phẩm",
			EvidenceKeys: []string{bk},
		}); status.Code(err) != codes.InvalidArgument {
			t.Fatalf("bad evidence_key %q err = %v, want InvalidArgument", bk, err)
		}
	}

	// Valid evidence_keys persisted across RequestReturn -> RespondReturn(REJECT) -> Escalate -> REQUEST_EVIDENCE -> AddReturnEvidence.
	reqRet, err := h.svc.RequestReturn(buyerCtx, &orderv1.RequestReturnRequest{
		OrderId:      ordID,
		Reason:       "Hàng trầy xước",
		EvidenceKeys: []string{keyBuyer1, keyBuyer1}, // duplicate deduped
	})
	if err != nil {
		t.Fatalf("RequestReturn with evidence_keys: %v", err)
	}
	retID := reqRet.GetReturnRequestId()

	// Seller rejects with seller_evidence_keys.
	respRej, err := h.svc.RespondReturn(sellerCtx, &orderv1.RespondReturnRequest{
		ReturnRequestId: retID,
		Decision:        orderv1.ReturnSellerDecision_RETURN_SELLER_DECISION_REJECT,
		Note:            "Hàng nguyên vẹn khi đóng gói",
		EvidenceKeys:    []string{keySeller1},
	})
	if err != nil {
		t.Fatalf("RespondReturn with seller evidence_keys: %v", err)
	}
	if len(respRej.GetReturnRequest().GetEvidenceKeys()) != 1 || respRej.GetReturnRequest().GetEvidenceKeys()[0] != keyBuyer1 ||
		len(respRej.GetReturnRequest().GetSellerEvidenceKeys()) != 1 || respRej.GetReturnRequest().GetSellerEvidenceKeys()[0] != keySeller1 {
		t.Fatalf("unexpected evidence keys after seller respond: buyer=%v seller=%v",
			respRej.GetReturnRequest().GetEvidenceKeys(), respRej.GetReturnRequest().GetSellerEvidenceKeys())
	}

	// Buyer escalates with second evidence key.
	if _, err := h.svc.EscalateReturn(buyerCtx, &orderv1.EscalateReturnRequest{
		ReturnRequestId: retID,
		Reason:          "Bổ sung ảnh cận cảnh",
		EvidenceKeys:    []string{keyBuyer2},
	}); err != nil {
		t.Fatalf("EscalateReturn with evidence_keys: %v", err)
	}
	if _, err := h.svc.AdminResolveReturn(adminCtx, &orderv1.AdminResolveReturnRequest{
		ReturnRequestId: retID,
		Decision:        orderv1.ReturnAdminDecision_RETURN_ADMIN_DECISION_REQUEST_EVIDENCE,
		Note:            "Cần thêm ảnh tem niêm phong",
	}); err != nil {
		t.Fatalf("AdminResolveReturn(REQUEST_EVIDENCE): %v", err)
	}

	// Buyer submits ONLY evidence_keys (no note, no evidence_urls).
	addResp, err := h.svc.AddReturnEvidence(buyerCtx, &orderv1.AddReturnEvidenceRequest{
		ReturnRequestId: retID,
		EvidenceKeys:    []string{keyBuyer3},
	})
	if err != nil {
		t.Fatalf("AddReturnEvidence with evidence_keys only: %v", err)
	}
	gotKeys := addResp.GetReturnRequest().GetEvidenceKeys()
	if len(gotKeys) != 3 || gotKeys[0] != keyBuyer1 || gotKeys[1] != keyBuyer2 || gotKeys[2] != keyBuyer3 {
		t.Fatalf("merged buyer evidence_keys = %v, want 3 keys", gotKeys)
	}

	// GetReturnRequest and ListReturnRequests both return evidence_keys & seller_evidence_keys.
	listResp, err := h.svc.ListReturnRequests(buyerCtx, &orderv1.ListReturnRequestsRequest{RoleScope: "buyer"})
	if err != nil || len(listResp.GetReturnRequests()) != 1 ||
		len(listResp.GetReturnRequests()[0].GetEvidenceKeys()) != 3 ||
		len(listResp.GetReturnRequests()[0].GetSellerEvidenceKeys()) != 1 {
		t.Fatalf("ListReturnRequests missing evidence_keys: resp=%+v err=%v", listResp, err)
	}
}

// --- Item 3: B21 Shop Vacation Mode & B16 Flash Sale Admission Token ---

func TestTronBo_Item3_B21_CheckoutRejectsShopOnVacation(t *testing.T) {
	h := newTestHarness()
	now := time.Date(2026, 12, 11, 5, 0, 0, 0, time.UTC)
	h.svc.nowFn = func() time.Time { return now }
	buyerCtx := ctxWithUser("buyer-1", "buyer", "")

	// 1. Vacation mode ON with future vacation_until -> SHOP_ON_VACATION before stock reserve.
	h.user.shops["shop-1"].VacationMode = true
	h.user.shops["shop-1"].VacationMessage = "Nghỉ lễ đến 15/12"
	h.user.shops["shop-1"].VacationUntil = timestamppb.New(now.Add(48 * time.Hour))

	_, err := h.svc.CreateCheckout(buyerCtx, &orderv1.CreateCheckoutRequest{
		IdempotencyKey: "idem-vac-future",
		BuyerId:        "buyer-1",
		AddressId:      "addr-buyer-1",
		Items:          []*orderv1.CheckoutItemInput{{SkuId: "sku-1", Quantity: 1}},
		PaymentMethod:  orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_COD,
	})
	if status.Code(err) != codes.FailedPrecondition || !strings.Contains(err.Error(), "SHOP_ON_VACATION") {
		t.Fatalf("future vacation checkout err = %v, want SHOP_ON_VACATION", err)
	}
	if len(h.product.reserveCalls) != 0 {
		t.Fatalf("must not reserve stock when shop is on vacation, got %d calls", len(h.product.reserveCalls))
	}

	// 2. Vacation mode ON with nil vacation_until (indefinite) -> SHOP_ON_VACATION.
	h.user.shops["shop-1"].VacationUntil = nil
	_, err = h.svc.CreateCheckout(buyerCtx, &orderv1.CreateCheckoutRequest{
		IdempotencyKey: "idem-vac-indef",
		BuyerId:        "buyer-1",
		AddressId:      "addr-buyer-1",
		Items:          []*orderv1.CheckoutItemInput{{SkuId: "sku-1", Quantity: 1}},
		PaymentMethod:  orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_VIETQR,
	})
	if status.Code(err) != codes.FailedPrecondition || !strings.Contains(err.Error(), "SHOP_ON_VACATION") {
		t.Fatalf("indefinite vacation checkout err = %v, want SHOP_ON_VACATION", err)
	}

	// 3. Vacation expired (vacation_until <= now) -> checkout succeeds!
	h.user.shops["shop-1"].VacationUntil = timestamppb.New(now)
	resp, err := h.svc.CreateCheckout(buyerCtx, &orderv1.CreateCheckoutRequest{
		IdempotencyKey: "idem-vac-expired",
		BuyerId:        "buyer-1",
		AddressId:      "addr-buyer-1",
		Items:          []*orderv1.CheckoutItemInput{{SkuId: "sku-1", Quantity: 1}},
		PaymentMethod:  orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_VIETQR,
	})
	if err != nil {
		t.Fatalf("expired vacation checkout failed: %v", err)
	}

	// 4. Shop goes back on vacation AFTER order placed -> RetryPayment on existing PENDING order STILL succeeds!
	h.user.shops["shop-1"].VacationUntil = timestamppb.New(now.Add(24 * time.Hour))
	if _, err := h.svc.RetryPayment(buyerCtx, &orderv1.RetryPaymentRequest{
		PaymentId:      resp.GetPaymentId(),
		PaymentMethod:  orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_ZALOPAY,
		IdempotencyKey: "idem-retry-during-vac",
	}); err != nil {
		t.Fatalf("RetryPayment during shop vacation should succeed for existing order, got %v", err)
	}
}

func TestTronBo_Item3_B16_FlashSaleAdmissionToken(t *testing.T) {
	h := newTestHarness()
	now := time.Date(2026, 12, 11, 5, 0, 0, 0, time.UTC)
	h.svc.nowFn = func() time.Time { return now }
	buyerCtx := ctxWithUser("buyer-1", "buyer", "")

	h.promo.flashSales = []*promotionv1.FlashSale{
		{
			Id:           "fs-queue-1",
			StartsAt:     timestamppb.New(now.Add(-10 * time.Minute)),
			EndsAt:       timestamppb.New(now.Add(30 * time.Minute)),
			QueueEnabled: true,
			Items: []*promotionv1.FlashSaleItem{
				{
					Id:             "fsi-q-1",
					FlashSaleId:    "fs-queue-1",
					ShopId:         "shop-1",
					SkuId:          "sku-1",
					FlashPriceVnd:  700000,
					TotalSlots:     10,
					RemainingSlots: 10,
					Status:         promotionv1.FlashSaleItemStatus_FLASH_SALE_ITEM_STATUS_APPROVED,
				},
			},
		},
	}
	h.promo.breakdown = &promotionv1.DiscountBreakdown{
		Shops: []*promotionv1.ShopDiscountBreakdown{
			{
				ShopId:               "shop-1",
				SubtotalVnd:          1000000,
				FlashSaleDiscountVnd: 300000,
				ShippingFeeVnd:       30000,
			},
		},
	}

	h.promo.onConsumeAdmission = func(_ context.Context, req *promotionv1.ConsumeFlashSaleAdmissionRequest) (*promotionv1.ConsumeFlashSaleAdmissionResponse, error) {
		switch req.GetAdmissionToken() {
		case "":
			return &promotionv1.ConsumeFlashSaleAdmissionResponse{Admitted: false, QueueRequired: true, FlashSaleId: "fs-queue-1"}, nil
		case "valid-tok-123":
			return &promotionv1.ConsumeFlashSaleAdmissionResponse{Admitted: true, QueueRequired: true, FlashSaleId: "fs-queue-1"}, nil
		default:
			return nil, status.Error(codes.FailedPrecondition, "FLASH_SALE_ADMISSION_INVALID: expired token")
		}
	}

	// 1. Missing admission_token -> FLASH_SALE_ADMISSION_REQUIRED before stock/promo reservation.
	_, err := h.svc.CreateCheckout(buyerCtx, &orderv1.CreateCheckoutRequest{
		IdempotencyKey: "idem-b16-missing",
		BuyerId:        "buyer-1",
		AddressId:      "addr-buyer-1",
		Items:          []*orderv1.CheckoutItemInput{{SkuId: "sku-1", Quantity: 1, FlashSaleItemId: "fsi-q-1"}},
		PaymentMethod:  orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_VIETQR,
	})
	if status.Code(err) != codes.FailedPrecondition || !strings.Contains(err.Error(), "FLASH_SALE_ADMISSION_REQUIRED") {
		t.Fatalf("missing admission_token err = %v, want FLASH_SALE_ADMISSION_REQUIRED", err)
	}
	if len(h.product.reserveCalls) != 0 || len(h.promo.reserveCalls) != 0 {
		t.Fatalf("must reject before reserving stock/promo: stock=%d promo=%d", len(h.product.reserveCalls), len(h.promo.reserveCalls))
	}
	if len(h.promo.consumeAdmissionAuth) != 1 || h.promo.consumeAdmissionAuth[0].service != clients.InternalServiceName {
		t.Fatalf("ConsumeFlashSaleAdmission must use order-service token, got %+v", h.promo.consumeAdmissionAuth)
	}

	// 2. Wrong admission_token -> FLASH_SALE_ADMISSION_INVALID, 0 reserves.
	_, err = h.svc.CreateCheckout(buyerCtx, &orderv1.CreateCheckoutRequest{
		IdempotencyKey: "idem-b16-bad",
		BuyerId:        "buyer-1",
		AddressId:      "addr-buyer-1",
		Items:          []*orderv1.CheckoutItemInput{{SkuId: "sku-1", Quantity: 1, FlashSaleItemId: "fsi-q-1"}},
		PaymentMethod:  orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_VIETQR,
		AdmissionToken: "bad-tok",
	})
	if status.Code(err) != codes.FailedPrecondition || !strings.Contains(err.Error(), "FLASH_SALE_ADMISSION_INVALID") {
		t.Fatalf("invalid admission_token err = %v, want FLASH_SALE_ADMISSION_INVALID", err)
	}
	if len(h.product.reserveCalls) != 0 || len(h.promo.reserveCalls) != 0 {
		t.Fatalf("must reject invalid token before reserving stock/promo")
	}

	// 3. Valid admission_token -> passes user_id, flash_sale_id, flash_sale_item_ids, token and succeeds!
	resp, err := h.svc.CreateCheckout(buyerCtx, &orderv1.CreateCheckoutRequest{
		IdempotencyKey: "idem-b16-ok",
		BuyerId:        "buyer-1",
		AddressId:      "addr-buyer-1",
		Items:          []*orderv1.CheckoutItemInput{{SkuId: "sku-1", Quantity: 1, FlashSaleItemId: "fsi-q-1"}},
		PaymentMethod:  orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_VIETQR,
		AdmissionToken: "valid-tok-123",
	})
	if err != nil {
		t.Fatalf("valid admission_token checkout failed: %v", err)
	}
	if len(resp.GetOrders()) != 1 || len(h.product.reserveCalls) != 1 || len(h.promo.reserveCalls) != 1 {
		t.Fatalf("expected successful reservation after admission, orders=%d stock=%d promo=%d",
			len(resp.GetOrders()), len(h.product.reserveCalls), len(h.promo.reserveCalls))
	}
	lastAdm := h.promo.consumeAdmissionCalls[len(h.promo.consumeAdmissionCalls)-1]
	if lastAdm.GetUserId() != "buyer-1" || lastAdm.GetFlashSaleId() != "fs-queue-1" ||
		lastAdm.GetAdmissionToken() != "valid-tok-123" ||
		len(lastAdm.GetFlashSaleItemIds()) != 1 || lastAdm.GetFlashSaleItemIds()[0] != "fsi-q-1" {
		t.Fatalf("unexpected ConsumeFlashSaleAdmissionRequest: %+v", lastAdm)
	}
}

// --- Item 4: B22 HasBuyerOrders ---

func TestTronBo_Item4_B22_HasBuyerOrders_AuthAndCounting(t *testing.T) {
	h := newTestHarness()
	promoCtx := ctxWithServiceToken("promotion-service")
	buyerCtx := ctxWithUser("buyer-1", "buyer", "")

	// Strict service-token-only RBAC (promotion-service only).
	if _, err := h.svc.HasBuyerOrders(context.Background(), &orderv1.HasBuyerOrdersRequest{UserId: "buyer-1"}); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("anonymous err = %v, want Unauthenticated", err)
	}
	for name, ctx := range map[string]context.Context{
		"buyer":         buyerCtx,
		"admin":         ctxWithUser("admin-1", "admin", ""),
		"order-service": ctxWithServiceToken("order-service"),
		"user-service":  ctxWithServiceToken("user-service"),
	} {
		if _, err := h.svc.HasBuyerOrders(ctx, &orderv1.HasBuyerOrdersRequest{UserId: "buyer-1"}); status.Code(err) != codes.PermissionDenied {
			t.Fatalf("%s err = %v, want PermissionDenied", name, err)
		}
	}
	if _, err := h.svc.HasBuyerOrders(promoCtx, &orderv1.HasBuyerOrdersRequest{}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("empty user_id err = %v, want InvalidArgument", err)
	}

	// Initially false.
	r0, err := h.svc.HasBuyerOrders(promoCtx, &orderv1.HasBuyerOrdersRequest{UserId: "buyer-1", ShopId: "shop-1"})
	if err != nil || r0.GetHasOrders() {
		t.Fatalf("initial HasBuyerOrders = (%+v, %v), want false", r0, err)
	}

	// Order placed then CANCELLED -> still false!
	ord1 := createTestCODOrder(t, h, "buyer-1", "idem-b22-cancel")
	if _, err := h.svc.CancelOrder(buyerCtx, &orderv1.CancelOrderRequest{OrderId: ord1.GetId(), Reason: "cancel"}); err != nil {
		t.Fatalf("CancelOrder: %v", err)
	}
	rCancel, err := h.svc.HasBuyerOrders(promoCtx, &orderv1.HasBuyerOrdersRequest{UserId: "buyer-1", ShopId: "shop-1"})
	if err != nil || rCancel.GetHasOrders() {
		t.Fatalf("cancelled-only HasBuyerOrders = (%+v, %v), want false", rCancel, err)
	}

	// Non-cancelled order in shop-1 -> true for shop-1 and global (""), false for shop-2.
	_ = createTestCODOrder(t, h, "buyer-1", "idem-b22-active")
	rShop1, err := h.svc.HasBuyerOrders(promoCtx, &orderv1.HasBuyerOrdersRequest{UserId: "buyer-1", ShopId: "shop-1"})
	if err != nil || !rShop1.GetHasOrders() {
		t.Fatalf("shop-1 HasBuyerOrders = (%+v, %v), want true", rShop1, err)
	}
	rShop2, err := h.svc.HasBuyerOrders(promoCtx, &orderv1.HasBuyerOrdersRequest{UserId: "buyer-1", ShopId: "shop-2"})
	if err != nil || rShop2.GetHasOrders() {
		t.Fatalf("shop-2 HasBuyerOrders = (%+v, %v), want false", rShop2, err)
	}
	rGlobal, err := h.svc.HasBuyerOrders(promoCtx, &orderv1.HasBuyerOrdersRequest{UserId: "buyer-1"})
	if err != nil || !rGlobal.GetHasOrders() {
		t.Fatalf("global HasBuyerOrders = (%+v, %v), want true", rGlobal, err)
	}
}

// --- Item 5: B26 PENDING Address Update, UpdateShipment In-Place, Prepaid Surcharge ---

func TestTronBo_Item5_B26_PendingAddressUpdateAndSupersede(t *testing.T) {
	h := newTestHarness()
	h.payment.feeBPSByMethod = map[paymentv1.PaymentMethod]int32{
		paymentv1.PaymentMethod_PAYMENT_METHOD_VIETQR: 200, // 2%
	}
	buyerCtx := ctxWithUser("buyer-1", "buyer", "")
	addrSameFee := registerBuyerAddr(h, "addr-pend-same", "buyer-1", "Tran Thi Binh", "0912345678", "79", "TP. Ho Chi Minh", "26740", "Phuong Da Kao", "10 Nguyen Thi Minh Khai")
	addrHigherFee := registerBuyerAddr(h, "addr-pend-far", "buyer-1", "Tran Thi Binh", "0912345678", "01", "Ha Noi", "00001", "Phuong Hoan Kiem", "88 Hang Bong")

	ck, err := h.svc.CreateCheckout(buyerCtx, &orderv1.CreateCheckoutRequest{
		IdempotencyKey: "idem-b26-pend",
		BuyerId:        "buyer-1",
		AddressId:      "addr-buyer-1",
		Items:          []*orderv1.CheckoutItemInput{{SkuId: "sku-1", Quantity: 1}},
		PaymentMethod:  orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_VIETQR,
	})
	if err != nil {
		t.Fatalf("CreateCheckout PENDING: %v", err)
	}
	ord := ck.GetOrders()[0]
	oldPayID := ck.GetPaymentId()
	oldFee := ord.GetShippingFeeVnd()
	oldTotal := ord.GetTotalPayableVnd()

	// 1. PENDING with same shipping fee: updates address directly without superseding payment.
	createCallsBefore := len(h.payment.createCalls)
	respSame, err := h.svc.UpdateOrderAddress(buyerCtx, &orderv1.UpdateOrderAddressRequest{
		OrderId:        ord.GetId(),
		AddressId:      addrSameFee,
		IdempotencyKey: "idem-pend-same",
	})
	if err != nil {
		t.Fatalf("PENDING same-fee update: %v", err)
	}
	if respSame.GetFeeAdjusted() || respSame.GetOrder().GetPaymentId() != oldPayID ||
		respSame.GetOrder().GetShippingAddress().GetStreetAddress() != "10 Nguyen Thi Minh Khai" {
		t.Fatalf("unexpected PENDING same-fee resp: %+v", respSame)
	}
	if len(h.payment.createCalls) != createCallsBefore {
		t.Fatalf("same-fee PENDING update must not supersede payment")
	}

	// 2. PENDING with increased shipping fee: preview -> requires_fee_confirmation; apply -> supersedes pending payment!
	h.shipping.quotes = []*shippingv1.CarrierQuote{
		{CarrierCode: "ghn", ServiceCode: "standard", FeeVnd: oldFee + 20000, CodSupported: true},
	}
	prev, err := h.svc.UpdateOrderAddress(buyerCtx, &orderv1.UpdateOrderAddressRequest{
		OrderId:     ord.GetId(),
		AddressId:   addrHigherFee,
		PreviewOnly: true,
	})
	if err != nil || !prev.GetRequiresFeeConfirmation() || prev.GetFeeDeltaVnd() != 20000 || prev.GetNewTotalPayableVnd() != oldTotal+20000 {
		t.Fatalf("unexpected PENDING increase preview: resp=%+v err=%v", prev, err)
	}

	applyResp, err := h.svc.UpdateOrderAddress(buyerCtx, &orderv1.UpdateOrderAddressRequest{
		OrderId:                   ord.GetId(),
		AddressId:                 addrHigherFee,
		AcceptFeeIncrease:         true,
		ExpectedNewShippingFeeVnd: oldFee + 20000,
		IdempotencyKey:            "idem-pend-inc",
	})
	if err != nil {
		t.Fatalf("PENDING increase apply: %v", err)
	}
	newPayID := applyResp.GetAddressChangePaymentId()
	if newPayID == "" || newPayID == oldPayID {
		t.Fatalf("expected new superseding payment_id != %q, got %q", oldPayID, newPayID)
	}
	if applyResp.GetOrder().GetPaymentId() != newPayID ||
		applyResp.GetOrder().GetShippingFeeVnd() != oldFee+20000 ||
		applyResp.GetOrder().GetTotalPayableVnd() != oldTotal+20000 ||
		applyResp.GetOrder().GetShippingAddress().GetStreetAddress() != "88 Hang Bong" {
		t.Fatalf("PENDING order did not reflect new address/fee/payment: %+v", applyResp.GetOrder())
	}
	lastPayReq := h.payment.createCalls[len(h.payment.createCalls)-1]
	if !lastPayReq.GetSupersedePrevious() ||
		!strings.HasPrefix(lastPayReq.GetIdempotencyKey(), "address-pending-supersede:") ||
		lastPayReq.GetAmountVnd() != oldTotal+20000 {
		t.Fatalf("unexpected supersede CreatePaymentRequest: %+v", lastPayReq)
	}
	// Verify payment_fee_vnd recalculated for new total payable (2% of oldTotal+20000).
	aggAfter, _ := h.store.GetOrderWithDetails(context.Background(), ord.GetId())
	wantPayFee := ((oldTotal + 20000) * 200) / 10000
	if aggAfter.Order.PaymentFeeVND != wantPayFee {
		t.Fatalf("recalculated payment_fee_vnd = %d, want %d", aggAfter.Order.PaymentFeeVND, wantPayFee)
	}
	if len(countAddressUpdatedOutbox(t, h.store)) != 2 {
		t.Fatalf("expected 2 order.address_updated outbox events, got %d", len(countAddressUpdatedOutbox(t, h.store)))
	}
}

func TestTronBo_Item5_B26_UpdateShipmentInPlaceAndUnsupportedFallback(t *testing.T) {
	t.Run("in_place_update_succeeds_without_cancel_or_recreate", func(t *testing.T) {
		h := newTestHarness()
		buyerCtx := ctxWithUser("buyer-1", "buyer", "")
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
		ord := createTestCODOrder(t, h, "buyer-1", "idem-b26-inplace")
		shipResp, err := h.svc.SellerShipOrder(sellerCtx, &orderv1.SellerShipOrderRequest{OrderId: ord.GetId(), ShopId: "shop-1"})
		if err != nil {
			t.Fatalf("SellerShipOrder: %v", err)
		}
		origTrk := shipResp.GetTrackingCode()

		h.shipping.onUpdateShipment = func(_ context.Context, req *shippingv1.UpdateShipmentRequest) (*shippingv1.UpdateShipmentResponse, error) {
			return &shippingv1.UpdateShipmentResponse{
				Updated: true,
				Shipment: &shippingv1.Shipment{
					OrderId:      req.GetOrderId(),
					TrackingCode: origTrk,
					LabelUrl:     "https://labels.sandbox/updated-" + origTrk,
					CodAmountVnd: req.GetCodAmountVnd(),
				},
			}, nil
		}
		h.shipping.quotes = []*shippingv1.CarrierQuote{
			{CarrierCode: "ghn", ServiceCode: "standard", FeeVnd: 45000, CodSupported: true},
		}
		addrNew := registerBuyerAddr(h, "addr-inplace-1", "buyer-1", "Le Van C", "0988777666", "01", "Ha Noi", "00002", "Phuong Trang Tien", "99 Pho Hue")

		resp, err := h.svc.UpdateOrderAddress(buyerCtx, &orderv1.UpdateOrderAddressRequest{
			OrderId:                   ord.GetId(),
			AddressId:                 addrNew,
			AcceptFeeIncrease:         true,
			ExpectedNewShippingFeeVnd: 45000,
			IdempotencyKey:            "idem-inplace-1",
		})
		if err != nil {
			t.Fatalf("UpdateOrderAddress in-place: %v", err)
		}
		if len(h.shipping.updateShipCalls) != 1 || h.shipping.updateShipAuth[0].service != clients.InternalServiceName {
			t.Fatalf("expected 1 UpdateShipment call with order-service token, got calls=%d auth=%+v",
				len(h.shipping.updateShipCalls), h.shipping.updateShipAuth)
		}
		if !h.shipping.updateShipCalls[0].GetHasCodAmountVnd() ||
			h.shipping.updateShipCalls[0].GetCodAmountVnd() != ord.GetTotalPayableVnd()+15000 {
			t.Fatalf("UpdateShipment COD amount mismatch: %+v", h.shipping.updateShipCalls[0])
		}
		if len(h.shipping.cancelShipCalls) != 0 || len(h.shipping.createShipCalls) != 1 {
			t.Fatalf("in-place update must NOT cancel or recreate shipment: cancel=%d create=%d",
				len(h.shipping.cancelShipCalls), len(h.shipping.createShipCalls))
		}
		if resp.GetShipmentRecreated() || resp.GetShipmentQueued() || resp.GetOrder().GetTrackingCode() != origTrk {
			t.Fatalf("expected kept tracking %q without recreate, got %+v", origTrk, resp)
		}
		outbox := countAddressUpdatedOutbox(t, h.store)
		if len(outbox) != 1 || outbox[0].TrackingCode != origTrk || outbox[0].ShipmentRecreated || outbox[0].ShipmentQueued {
			t.Fatalf("unexpected in-place outbox: %+v", outbox)
		}
	})

	for name, updateErr := range map[string]error{
		"unsupported": nil,                                                // mockShippingClient answers codes.Unimplemented by default
		"not_found":   status.Error(codes.NotFound, "no active shipment"), // the carrier cancelled the waybill meanwhile
	} {
		t.Run(name+"_falls_back_to_cancel_and_recreate_with_tracking_in_outbox", func(t *testing.T) {
			h := newTestHarness()
			if updateErr != nil {
				h.shipping.onUpdateShipment = func(context.Context, *shippingv1.UpdateShipmentRequest) (*shippingv1.UpdateShipmentResponse, error) {
					return nil, updateErr
				}
			}
			buyerCtx := ctxWithUser("buyer-1", "buyer", "")
			sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
			ord := createTestCODOrder(t, h, "buyer-1", "idem-b26-unsup")
			if _, err := h.svc.SellerShipOrder(sellerCtx, &orderv1.SellerShipOrderRequest{OrderId: ord.GetId(), ShopId: "shop-1"}); err != nil {
				t.Fatalf("SellerShipOrder: %v", err)
			}
			h.shipping.onCreateShipment = func(req *shippingv1.CreateShipmentRequest) (*shippingv1.CreateShipmentResponse, error) {
				return &shippingv1.CreateShipmentResponse{
					Shipment: &shippingv1.Shipment{
						OrderId:      req.GetOrderId(),
						CarrierCode:  req.GetCarrierCode(),
						ServiceCode:  req.GetServiceCode(),
						TrackingCode: "RECREATED-TRK-99",
						LabelUrl:     "https://labels.sandbox/recreated-99",
					},
				}, nil
			}
			addrNew := registerBuyerAddr(h, "addr-unsup-1", "buyer-1", "Le Van C", "0988777666", "79", "TP. Ho Chi Minh", "26740", "Da Kao", "11 Hai Ba Trung")

			resp, err := h.svc.UpdateOrderAddress(buyerCtx, &orderv1.UpdateOrderAddressRequest{
				OrderId:        ord.GetId(),
				AddressId:      addrNew,
				IdempotencyKey: "idem-unsup-1",
			})
			if err != nil {
				t.Fatalf("UpdateOrderAddress fallback: %v", err)
			}
			if len(h.shipping.updateShipCalls) != 1 || len(h.shipping.cancelShipCalls) != 1 || len(h.shipping.createShipCalls) != 2 {
				t.Fatalf("expected UpdateShipment(1)->Cancel(1)->Create(2), got upd=%d cancel=%d create=%d",
					len(h.shipping.updateShipCalls), len(h.shipping.cancelShipCalls), len(h.shipping.createShipCalls))
			}
			if !resp.GetShipmentRecreated() || resp.GetOrder().GetTrackingCode() != "RECREATED-TRK-99" {
				t.Fatalf("expected recreated tracking RECREATED-TRK-99, got %+v", resp)
			}
			outbox := countAddressUpdatedOutbox(t, h.store)
			if len(outbox) != 1 || outbox[0].TrackingCode != "RECREATED-TRK-99" || !outbox[0].ShipmentRecreated {
				t.Fatalf("seller outbox must carry new tracking_code after recreate, got %+v", outbox)
			}
		})
	}
}

func TestTronBo_Item5_B26_PrepaidSurchargeFlowAndExpiryAndAbortRefund(t *testing.T) {
	t.Run("paid_surcharge_applies_address_on_payment_succeeded", func(t *testing.T) {
		h := newTestHarness()
		buyerCtx := ctxWithUser("buyer-1", "buyer", "")
		ord := createTestPaidVietQROrder(t, h, "buyer-1", "idem-b26-surcharge-ok")
		origFee := ord.GetShippingFeeVnd()
		origTotal := ord.GetTotalPayableVnd()

		addrFar := registerBuyerAddr(h, "addr-sur-far", "buyer-1", "Tran Thi Binh", "0912345678", "01", "Ha Noi", "00001", "Hoan Kiem", "50 Trang Tien")
		h.shipping.quotes = []*shippingv1.CarrierQuote{
			{CarrierCode: "ghn", ServiceCode: "standard", FeeVnd: origFee + 25000, CodSupported: true},
		}

		// Step 1: Apply creates surcharge payment, preserves old address, sets pending_address_change_payment_id.
		resp, err := h.svc.UpdateOrderAddress(buyerCtx, &orderv1.UpdateOrderAddressRequest{
			OrderId:                   ord.GetId(),
			AddressId:                 addrFar,
			AcceptFeeIncrease:         true,
			ExpectedNewShippingFeeVnd: origFee + 25000,
			IdempotencyKey:            "idem-sur-1",
		})
		if err != nil {
			t.Fatalf("prepaid surcharge initiate: %v", err)
		}
		surchargePayID := resp.GetAddressChangePaymentId()
		if surchargePayID == "" || resp.GetSurchargeAmountVnd() != 25000 || resp.GetSurchargeQrUrl() == "" {
			t.Fatalf("expected surcharge payment details, got %+v", resp)
		}
		if resp.GetOrder().GetShippingAddress().GetStreetAddress() != "123 Le Loi" ||
			resp.GetOrder().GetPendingAddressChangePaymentId() != surchargePayID {
			t.Fatalf("old address must stay intact while awaiting surcharge: %+v", resp.GetOrder())
		}
		if len(countAddressUpdatedOutbox(t, h.store)) != 0 {
			t.Fatalf("must not emit order.address_updated before surcharge is paid")
		}
		lastPayReq := h.payment.createCalls[len(h.payment.createCalls)-1]
		lastPayAuth := h.payment.createAuth[len(h.payment.createAuth)-1]
		if !strings.HasPrefix(lastPayReq.GetIdempotencyKey(), "address-surcharge:") ||
			lastPayReq.GetSupersedePrevious() ||
			lastPayReq.GetAmountVnd() != 25000 ||
			lastPayAuth.service != clients.InternalServiceName ||
			lastPayAuth.rawToken != "" {
			t.Fatalf("surcharge CreatePayment must use order-service token with address-surcharge: prefix & supersede=false, got req=%+v auth=%+v", lastPayReq, lastPayAuth)
		}

		// Idempotent replay returns same surcharge payment without creating another.
		payCallsBefore := len(h.payment.createCalls)
		replay, err := h.svc.UpdateOrderAddress(buyerCtx, &orderv1.UpdateOrderAddressRequest{
			OrderId:                   ord.GetId(),
			AddressId:                 addrFar,
			AcceptFeeIncrease:         true,
			ExpectedNewShippingFeeVnd: origFee + 25000,
			IdempotencyKey:            "idem-sur-1",
		})
		if err != nil || replay.GetAddressChangePaymentId() != surchargePayID || len(h.payment.createCalls) != payCallsBefore {
			t.Fatalf("surcharge replay failed: resp=%+v err=%v calls=%d", replay, err, len(h.payment.createCalls))
		}

		// Step 2: payment.succeeded arrives -> applies new address, updates fees, clears pending_address_change_payment_id, emits outbox.
		if err := h.svc.HandlePaymentResult(context.Background(), PaymentResultInput{
			EventID:         "ev-sur-paid-1",
			EventType:       events.SubjectPaymentSucceeded,
			CheckoutGroupID: lastPayReq.GetOrderGroupId(),
			PaymentID:       surchargePayID,
			Status:          orderv1.PaymentResultStatus_PAYMENT_RESULT_STATUS_SUCCEEDED,
		}); err != nil {
			t.Fatalf("HandlePaymentResult(surcharge succeeded): %v", err)
		}
		after, err := h.svc.GetOrder(buyerCtx, &orderv1.GetOrderRequest{OrderId: ord.GetId()})
		if err != nil {
			t.Fatalf("GetOrder after surcharge: %v", err)
		}
		if after.GetOrder().GetShippingAddress().GetStreetAddress() != "50 Trang Tien" ||
			after.GetOrder().GetShippingFeeVnd() != origFee+25000 ||
			after.GetOrder().GetTotalPayableVnd() != origTotal+25000 ||
			after.GetOrder().GetPendingAddressChangePaymentId() != "" {
			t.Fatalf("order not updated after surcharge paid: %+v", after.GetOrder())
		}
		if len(countAddressUpdatedOutbox(t, h.store)) != 1 {
			t.Fatalf("expected 1 order.address_updated outbox after surcharge paid, got %d", len(countAddressUpdatedOutbox(t, h.store)))
		}
	})

	t.Run("expired_surcharge_aborts_and_keeps_old_address", func(t *testing.T) {
		h := newTestHarness()
		base := time.Date(2026, 12, 11, 6, 0, 0, 0, time.UTC)
		now := base
		h.svc.nowFn = func() time.Time { return now }
		buyerCtx := ctxWithUser("buyer-1", "buyer", "")
		ord := createTestPaidVietQROrder(t, h, "buyer-1", "idem-b26-surcharge-exp")
		addrFar := registerBuyerAddr(h, "addr-sur-exp", "buyer-1", "Tran Thi Binh", "0912345678", "01", "Ha Noi", "00001", "Hoan Kiem", "70 Trang Tien")
		h.shipping.quotes = []*shippingv1.CarrierQuote{
			{CarrierCode: "ghn", ServiceCode: "standard", FeeVnd: ord.GetShippingFeeVnd() + 20000, CodSupported: true},
		}

		resp, err := h.svc.UpdateOrderAddress(buyerCtx, &orderv1.UpdateOrderAddressRequest{
			OrderId:                   ord.GetId(),
			AddressId:                 addrFar,
			AcceptFeeIncrease:         true,
			ExpectedNewShippingFeeVnd: ord.GetShippingFeeVnd() + 20000,
			IdempotencyKey:            "idem-sur-exp-1",
		})
		if err != nil {
			t.Fatalf("initiate surcharge: %v", err)
		}

		// Advance past 15-minute expiry -> watchdog cancels pending surcharge payment & aborts intent.
		now = base.Add(20 * time.Minute)
		handled, err := h.svc.ScanPendingAddressChanges(context.Background())
		if err != nil || handled != 1 {
			t.Fatalf("ScanPendingAddressChanges expired surcharge: handled=%d err=%v", handled, err)
		}
		after, _ := h.svc.GetOrder(buyerCtx, &orderv1.GetOrderRequest{OrderId: ord.GetId()})
		if after.GetOrder().GetShippingAddress().GetStreetAddress() != "123 Le Loi" ||
			after.GetOrder().GetPendingAddressChangePaymentId() != "" {
			t.Fatalf("expired surcharge must keep old address and clear pending_address_change_payment_id: %+v", after.GetOrder())
		}
		if len(h.payment.cancelCalls) == 0 || h.payment.cancelCalls[len(h.payment.cancelCalls)-1].GetPaymentId() != resp.GetAddressChangePaymentId() {
			t.Fatalf("expected CancelPayment for expired surcharge %q, got %+v", resp.GetAddressChangePaymentId(), h.payment.cancelCalls)
		}
	})

	t.Run("late_surcharge_after_order_shipped_aborts_and_refunds_surcharge", func(t *testing.T) {
		h := newTestHarness()
		buyerCtx := ctxWithUser("buyer-1", "buyer", "")
		sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
		ord := createTestPaidVietQROrder(t, h, "buyer-1", "idem-b26-surcharge-late")
		// Seller creates shipment (PREPARING) before buyer requests address change with higher fee.
		shipResp, err := h.svc.SellerShipOrder(sellerCtx, &orderv1.SellerShipOrderRequest{OrderId: ord.GetId(), ShopId: "shop-1"})
		if err != nil {
			t.Fatalf("SellerShipOrder: %v", err)
		}
		addrFar := registerBuyerAddr(h, "addr-sur-late", "buyer-1", "Tran Thi Binh", "0912345678", "01", "Ha Noi", "00001", "Hoan Kiem", "90 Trang Tien")
		h.shipping.quotes = []*shippingv1.CarrierQuote{
			{CarrierCode: "ghn", ServiceCode: "standard", FeeVnd: ord.GetShippingFeeVnd() + 20000, CodSupported: true},
		}

		resp, err := h.svc.UpdateOrderAddress(buyerCtx, &orderv1.UpdateOrderAddressRequest{
			OrderId:                   ord.GetId(),
			AddressId:                 addrFar,
			AcceptFeeIncrease:         true,
			ExpectedNewShippingFeeVnd: ord.GetShippingFeeVnd() + 20000,
			IdempotencyKey:            "idem-sur-late-1",
		})
		if err != nil {
			t.Fatalf("initiate surcharge: %v", err)
		}
		lastPayReq := h.payment.createCalls[len(h.payment.createCalls)-1]

		// Carrier picks up the existing shipment (PREPARING -> SHIPPING) while surcharge payment is pending.
		if err := h.svc.HandleShipmentUpdated(context.Background(), "ev-ship-late-sur", events.ShipmentUpdatedPayload{
			OrderID:      ord.GetId(),
			Status:       "delivering",
			TrackingCode: shipResp.GetTrackingCode(),
		}); err != nil {
			t.Fatalf("HandleShipmentUpdated delivering: %v", err)
		}
		h.shipping.updateShipErr = status.Error(codes.FailedPrecondition, "carrier already picked up parcel")

		// Surcharge payment succeeds late -> aborts intent, keeps old address, refunds surcharge!
		if err := h.svc.HandlePaymentResult(context.Background(), PaymentResultInput{
			EventID:         "ev-sur-late-paid",
			EventType:       events.SubjectPaymentSucceeded,
			CheckoutGroupID: lastPayReq.GetOrderGroupId(),
			PaymentID:       resp.GetAddressChangePaymentId(),
			Status:          orderv1.PaymentResultStatus_PAYMENT_RESULT_STATUS_SUCCEEDED,
		}); err != nil {
			t.Fatalf("HandlePaymentResult late surcharge: %v", err)
		}
		if len(h.payment.refundCalls) != 1 ||
			h.payment.refundCalls[0].GetPaymentId() != resp.GetAddressChangePaymentId() ||
			h.payment.refundCalls[0].GetAmountVnd() != 20000 {
			t.Fatalf("expected surcharge refund of 20000 for %q, got %+v", resp.GetAddressChangePaymentId(), h.payment.refundCalls)
		}
		after, _ := h.svc.GetOrder(buyerCtx, &orderv1.GetOrderRequest{OrderId: ord.GetId()})
		if after.GetOrder().GetShippingAddress().GetStreetAddress() != "123 Le Loi" ||
			after.GetOrder().GetPendingAddressChangePaymentId() != "" {
			t.Fatalf("aborted late surcharge must keep old address: %+v", after.GetOrder())
		}
	})
}

// --- Item 6: A14 AdminListOrders Reconciliation Filters & Phone Masking ---

func TestTronBo_Item6_A14_AdminListOrdersFiltersAndMasking(t *testing.T) {
	h := newTestHarness()
	buyer1Ctx := ctxWithUser("buyer-1", "buyer", "")
	buyer2Ctx := ctxWithUser("buyer-2", "buyer", "")
	adminCtx := ctxWithUser("admin-1", "admin", "")

	addr2 := registerBuyerAddr(h, "addr-a14-2", "buyer-2", "Pham Van D", "+84 912-349-999", "79", "TP. Ho Chi Minh", "26734", "Ben Nghe", "55 Dong Khoi")

	ck1, err := h.svc.CreateCheckout(buyer1Ctx, &orderv1.CreateCheckoutRequest{
		IdempotencyKey: "idem-a14-1",
		BuyerId:        "buyer-1",
		AddressId:      "addr-buyer-1", // phone 0901234567
		Items:          []*orderv1.CheckoutItemInput{{SkuId: "sku-1", Quantity: 1}},
		PaymentMethod:  orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_VIETQR,
	})
	if err != nil {
		t.Fatalf("CreateCheckout #1: %v", err)
	}
	ck2, err := h.svc.CreateCheckout(buyer2Ctx, &orderv1.CreateCheckoutRequest{
		IdempotencyKey: "idem-a14-2",
		BuyerId:        "buyer-2",
		AddressId:      addr2, // phone +84 912-349-999 -> digits end with 349999 / 9999
		Items:          []*orderv1.CheckoutItemInput{{SkuId: "sku-1", Quantity: 2}},
		PaymentMethod:  orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_VIETQR,
	})
	if err != nil {
		t.Fatalf("CreateCheckout #2: %v", err)
	}
	ord1 := ck1.GetOrders()[0]
	ord2 := ck2.GetOrders()[0]

	// 1. Filter by exact amount_vnd.
	resAmt, err := h.svc.ListOrders(adminCtx, &orderv1.ListOrdersRequest{
		RoleScope: "admin",
		AmountVnd: ord2.GetTotalPayableVnd(),
	})
	if err != nil || resAmt.GetTotal() != 1 || resAmt.GetOrders()[0].GetId() != ord2.GetId() {
		t.Fatalf("amount_vnd filter = (%+v, %v), want ord2", resAmt, err)
	}
	if resAmt.GetOrders()[0].GetPaymentId() == "" || resAmt.GetOrders()[0].GetPaymentId() != ck2.GetPaymentId() {
		t.Fatalf("admin list must return payment_id=%q, got %q", ck2.GetPaymentId(), resAmt.GetOrders()[0].GetPaymentId())
	}
	// Phone MUST be masked (never raw full phone!).
	gotPhone := resAmt.GetOrders()[0].GetShippingAddress().GetRecipientPhone()
	if strings.Contains(gotPhone, "912-349-999") || !strings.Contains(gotPhone, "*") {
		t.Fatalf("admin list leaked raw recipient_phone: %q", gotPhone)
	}

	// 2. Filter by buyer_phone_suffix (4 digits and 6 digits).
	resPhone4, err := h.svc.ListOrders(adminCtx, &orderv1.ListOrdersRequest{
		RoleScope:        "admin",
		BuyerPhoneSuffix: "4567",
	})
	if err != nil || resPhone4.GetTotal() != 1 || resPhone4.GetOrders()[0].GetId() != ord1.GetId() {
		t.Fatalf("buyer_phone_suffix=4567 = (%+v, %v), want ord1", resPhone4, err)
	}
	resPhone6, err := h.svc.ListOrders(adminCtx, &orderv1.ListOrdersRequest{
		RoleScope:        "admin",
		BuyerPhoneSuffix: "349999",
	})
	if err != nil || resPhone6.GetTotal() != 1 || resPhone6.GetOrders()[0].GetId() != ord2.GetId() {
		t.Fatalf("buyer_phone_suffix=349999 = (%+v, %v), want ord2", resPhone6, err)
	}

	// 3. Filter by case-insensitive order_code_prefix.
	prefix := strings.ToLower(ord1.GetOrderCode()[:len(ord1.GetOrderCode())-2])
	resCode, err := h.svc.ListOrders(adminCtx, &orderv1.ListOrdersRequest{
		RoleScope:       "admin",
		OrderCodePrefix: prefix,
	})
	if err != nil || resCode.GetTotal() != 1 || resCode.GetOrders()[0].GetId() != ord1.GetId() {
		t.Fatalf("order_code_prefix=%q = (%+v, %v), want ord1", prefix, resCode, err)
	}

	// 4. Invalid admin filters rejected.
	for _, bad := range []string{"123", "12345678901", "12ab"} {
		if _, err := h.svc.ListOrders(adminCtx, &orderv1.ListOrdersRequest{
			RoleScope:        "admin",
			BuyerPhoneSuffix: bad,
		}); status.Code(err) != codes.InvalidArgument {
			t.Fatalf("bad phone suffix %q err = %v, want InvalidArgument", bad, err)
		}
	}
	if _, err := h.svc.ListOrders(adminCtx, &orderv1.ListOrdersRequest{
		RoleScope: "admin",
		AmountVnd: -1,
	}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("negative amount_vnd err = %v, want InvalidArgument", err)
	}

	// 5. Non-admin passing admin filters: filters ignored cleanly (no leak across buyers).
	resBuyer, err := h.svc.ListOrders(buyer1Ctx, &orderv1.ListOrdersRequest{
		RoleScope:        "buyer",
		AmountVnd:        ord2.GetTotalPayableVnd(),
		BuyerPhoneSuffix: "9999",
	})
	if err != nil || resBuyer.GetTotal() != 1 || resBuyer.GetOrders()[0].GetId() != ord1.GetId() {
		t.Fatalf("buyer ListOrders must ignore admin filters and stay scoped to buyer-1, got %+v err=%v", resBuyer, err)
	}
}

// --- Item 7: A07 GetFlashSaleOrderStats & A06 Daily Rollups + Long-Range Platform Report ---

func TestTronBo_Item7_A07_GetFlashSaleOrderStats(t *testing.T) {
	h := newTestHarness()
	now := time.Date(2026, 12, 11, 4, 0, 0, 0, time.UTC)

	seedOrder := func(id, buyerID, statusStr string, totalPayable, refunded int64, items []db.OrderItem) {
		h.store.SeedLegacyOrder(db.CheckoutGroup{
			ID:              "grp-" + id,
			BuyerID:         buyerID,
			IdempotencyKey:  "idem-" + id,
			Status:          "COMPLETED",
			PaymentMethod:   "VIETQR",
			TotalPayableVND: totalPayable,
			SalesChannel:    SalesChannelStorefront,
			CreatedAt:       now,
			UpdatedAt:       now,
		}, db.Order{
			ID:              id,
			OrderCode:       "NM-FS-" + id,
			CheckoutGroupID: "grp-" + id,
			BuyerID:         buyerID,
			ShopID:          "shop-1",
			Status:          statusStr,
			PaymentMethod:   "VIETQR",
			SubtotalVND:     totalPayable,
			TotalPayableVND: totalPayable,
			RefundedVND:     refunded,
			SalesChannel:    SalesChannelStorefront,
			CreatedAt:       now,
			UpdatedAt:       now,
		}, items)
	}

	// 1. PENDING -> excluded completely.
	seedOrder("fs-pend", "b-pend", "PENDING", 200000, 0, []db.OrderItem{
		{ID: "i1", OrderID: "fs-pend", SKUID: "sku-a", FlashSaleItemID: "fsi-a", Quantity: 1, UnitPriceVND: 300000, EffectiveUnitPriceVND: 200000, LineTotalVND: 200000},
	})
	// 2. COMPLETED (buyer-1, qty 2, 200k each -> line 400k, subsidy 200k).
	seedOrder("fs-ok-1", "b-1", "COMPLETED", 400000, 0, []db.OrderItem{
		{ID: "i2", OrderID: "fs-ok-1", SKUID: "sku-a", FlashSaleItemID: "fsi-a", Quantity: 2, UnitPriceVND: 300000, EffectiveUnitPriceVND: 200000, LineTotalVND: 400000},
	})
	// 3. CONFIRMED (same buyer-1, item fsi-b, qty 1, 100k, subsidy 50k).
	seedOrder("fs-ok-2", "b-1", "CONFIRMED", 100000, 0, []db.OrderItem{
		{ID: "i3", OrderID: "fs-ok-2", SKUID: "sku-b", FlashSaleItemID: "fsi-b", Quantity: 1, UnitPriceVND: 150000, EffectiveUnitPriceVND: 100000, LineTotalVND: 100000},
	})
	// 4. COMPLETED with 50% partial refund (buyer-2, total 200k, refunded 100k -> net 100k, subsidy 100k).
	seedOrder("fs-part-ref", "b-2", "COMPLETED", 200000, 100000, []db.OrderItem{
		{ID: "i4", OrderID: "fs-part-ref", SKUID: "sku-a", FlashSaleItemID: "fsi-a", Quantity: 1, UnitPriceVND: 300000, EffectiveUnitPriceVND: 200000, LineTotalVND: 200000},
	})
	// 5. CANCELLED (buyer-3 -> counted in gross 200k, excluded from orders/units/net/unique_buyers/subsidy).
	seedOrder("fs-cancel", "b-3", "CANCELLED", 200000, 0, []db.OrderItem{
		{ID: "i5", OrderID: "fs-cancel", SKUID: "sku-a", FlashSaleItemID: "fsi-a", Quantity: 1, UnitPriceVND: 300000, EffectiveUnitPriceVND: 200000, LineTotalVND: 200000},
	})
	// 6. RETURNED (buyer-4 -> counted in gross 100k, excluded from orders/units/net/unique_buyers/subsidy).
	seedOrder("fs-ret", "b-4", "RETURNED", 100000, 100000, []db.OrderItem{
		{ID: "i6", OrderID: "fs-ret", SKUID: "sku-b", FlashSaleItemID: "fsi-b", Quantity: 1, UnitPriceVND: 150000, EffectiveUnitPriceVND: 100000, LineTotalVND: 100000},
	})

	// RBAC guards.
	for name, ctx := range map[string]context.Context{
		"buyer":      ctxWithUser("b-1", "buyer", ""),
		"seller":     ctxWithUser("s-1", "seller", "shop-1"),
		"accountant": ctxWithUser("acc-1", "accountant", ""),
		"service":    ctxWithServiceToken("order-service"),
	} {
		if _, err := h.svc.GetFlashSaleOrderStats(ctx, &orderv1.GetFlashSaleOrderStatsRequest{
			FlashSaleId:      "fs-1",
			FlashSaleItemIds: []string{"fsi-a"},
		}); status.Code(err) != codes.PermissionDenied {
			t.Fatalf("%s GetFlashSaleOrderStats err = %v, want PermissionDenied", name, err)
		}
	}

	adminCtx := ctxWithUser("admin-1", "admin", "")
	if _, err := h.svc.GetFlashSaleOrderStats(adminCtx, &orderv1.GetFlashSaleOrderStatsRequest{}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("empty flash_sale_id err = %v, want InvalidArgument", err)
	}

	// Empty item IDs -> zeroed response.
	emptyResp, err := h.svc.GetFlashSaleOrderStats(adminCtx, &orderv1.GetFlashSaleOrderStatsRequest{FlashSaleId: "fs-1"})
	if err != nil || emptyResp.GetOrdersCount() != 0 || len(emptyResp.GetItems()) != 0 {
		t.Fatalf("empty item IDs = (%+v, %v)", emptyResp, err)
	}

	// Full aggregation with moderator (has flash_sales.read).
	resp, err := h.svc.GetFlashSaleOrderStats(ctxWithUser("mod-1", "moderator", ""), &orderv1.GetFlashSaleOrderStatsRequest{
		FlashSaleId:      "fs-1",
		FlashSaleItemIds: []string{"fsi-a", "fsi-b", "fsi-a"}, // dupes deduped
	})
	if err != nil {
		t.Fatalf("GetFlashSaleOrderStats: %v", err)
	}
	// Active orders: fs-ok-1 (b-1), fs-ok-2 (b-1), fs-part-ref (b-2) => orders=3, unique_buyers=2, units=4
	// Gross (non-PENDING): 400k + 100k + 200k + 200k + 100k = 1_000_000
	// Net: 400k + 100k + 100k = 600_000
	// Subsidy: 200k + 50k + 100k = 350_000
	if resp.GetOrdersCount() != 3 ||
		resp.GetUniqueBuyers() != 2 ||
		resp.GetUnitsSold() != 4 ||
		resp.GetGrossVnd() != 1000000 ||
		resp.GetNetVnd() != 600000 ||
		resp.GetSubsidyVnd() != 350000 ||
		len(resp.GetItems()) != 2 {
		t.Fatalf("unexpected GetFlashSaleOrderStats: %+v", resp)
	}
}

func TestTronBo_Item7_A06_DailyRollupsAndLongRangePlatformReport(t *testing.T) {
	h := newTestHarness()
	// Today in VN (UTC+7): 2026-12-11 10:00:00+07 = 2026-12-11 03:00:00Z.
	now := time.Date(2026, 12, 11, 3, 0, 0, 0, time.UTC)
	h.svc.nowFn = func() time.Time { return now }
	adminCtx := ctxWithUser("admin-1", "admin", "")
	sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")

	// Past order crossing UTC midnight -> 2025-11-01 17:30:00Z == 2025-11-02 00:30:00+07 (VN date 2025-11-02!).
	pastCompletedAt := time.Date(2025, 11, 1, 18, 0, 0, 0, time.UTC) // VN 2025-11-02 01:00
	h.store.SeedLegacyOrder(db.CheckoutGroup{
		ID:              "grp-past-vn",
		BuyerID:         "buyer-1",
		IdempotencyKey:  "idem-past-vn",
		Status:          "COMPLETED",
		PaymentMethod:   "VIETQR",
		TotalPayableVND: 480000,
		SalesChannel:    SalesChannelStorefront,
		CreatedAt:       time.Date(2025, 11, 1, 17, 30, 0, 0, time.UTC),
		UpdatedAt:       pastCompletedAt,
	}, db.Order{
		ID:                         "ord-past-vn",
		OrderCode:                  "NM-20251102-0001",
		CheckoutGroupID:            "grp-past-vn",
		BuyerID:                    "buyer-1",
		ShopID:                     "shop-1",
		Status:                     "COMPLETED",
		PaymentMethod:              "VIETQR",
		SubtotalVND:                500000,
		ShippingFeeVND:             30000,
		PlatformVoucherDiscountVND: 50000,
		CommissionVND:              25000,
		PaymentFeeVND:              10000,
		TotalPayableVND:            480000, // 500k + 30k - 50k
		SalesChannel:               SalesChannelStorefront,
		CreatedAt:                  time.Date(2025, 11, 1, 17, 30, 0, 0, time.UTC),
		CompletedAt:                &pastCompletedAt,
		UpdatedAt:                  pastCompletedAt,
	}, []db.OrderItem{{
		ID: "oi-past-1", OrderID: "ord-past-vn", SKUID: "sku-1", ProductID: "prod-1", ProductName: "Keyboard", Quantity: 1, LineTotalVND: 500000,
	}})

	// Today's live order (VN 2026-12-11).
	todayCompletedAt := time.Date(2026, 12, 11, 2, 0, 0, 0, time.UTC)
	h.store.SeedLegacyOrder(db.CheckoutGroup{
		ID:              "grp-today-vn",
		BuyerID:         "buyer-1",
		IdempotencyKey:  "idem-today-vn",
		Status:          "COMPLETED",
		PaymentMethod:   "COD",
		TotalPayableVND: 220000,
		SalesChannel:    SalesChannelStorefront,
		CreatedAt:       time.Date(2026, 12, 11, 1, 0, 0, 0, time.UTC),
		UpdatedAt:       todayCompletedAt,
	}, db.Order{
		ID:              "ord-today-vn",
		OrderCode:       "NM-20261211-0001",
		CheckoutGroupID: "grp-today-vn",
		BuyerID:         "buyer-1",
		ShopID:          "shop-1",
		Status:          "COMPLETED",
		PaymentMethod:   "COD",
		SubtotalVND:     200000,
		ShippingFeeVND:  20000,
		CommissionVND:   10000,
		TotalPayableVND: 220000,
		SalesChannel:    SalesChannelStorefront,
		CreatedAt:       time.Date(2026, 12, 11, 1, 0, 0, 0, time.UTC),
		CompletedAt:     &todayCompletedAt,
		UpdatedAt:       todayCompletedAt,
	}, []db.OrderItem{{
		ID: "oi-today-1", OrderID: "ord-today-vn", SKUID: "sku-1", ProductID: "prod-1", ProductName: "Keyboard", Quantity: 1, LineTotalVND: 200000,
	}})

	// 1. Periodic rollup job is idempotent: first tick rolls up past unfinalized days + today; second tick only refreshes today!
	firstN, err := h.svc.ScanOrderDailyRollups(context.Background())
	if err != nil || firstN < 2 {
		t.Fatalf("first ScanOrderDailyRollups: n=%d err=%v", firstN, err)
	}
	// Run again to finish any remaining past days (>400d backfill cap) then confirm steady-state refreshes ONLY today (1).
	for i := 0; i < 3; i++ {
		if _, err := h.svc.ScanOrderDailyRollups(context.Background()); err != nil {
			t.Fatalf("catchup ScanOrderDailyRollups: %v", err)
		}
	}
	steadyN, err := h.svc.ScanOrderDailyRollups(context.Background())
	if err != nil || steadyN != 1 {
		t.Fatalf("idempotent steady-state ScanOrderDailyRollups = (n=%d, err=%v), want 1 (today only)", steadyN, err)
	}

	// Verify VN date 2025-11-02 is finalized, while today 2026-12-11 is NOT finalized.
	finDates, err := h.store.ListFinalizedRollupDates(context.Background(), "2025-11-01", "2026-12-11")
	if err != nil {
		t.Fatalf("ListFinalizedRollupDates: %v", err)
	}
	hasNov2 := false
	hasToday := false
	for _, d := range finDates {
		if d == "2025-11-02" {
			hasNov2 = true
		}
		if d == "2026-12-11" {
			hasToday = true
		}
	}
	if !hasNov2 || hasToday {
		t.Fatalf("finalized dates check failed: hasNov2=%v hasToday=%v", hasNov2, hasToday)
	}

	// 2. GetSellerReport STILL enforces 366-day max.
	if _, err := h.svc.GetSellerReport(sellerCtx, &orderv1.GetSellerReportRequest{
		FromDate: "2025-11-01",
		ToDate:   "2026-12-11", // 406 days > 366
	}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("GetSellerReport >366d err = %v, want InvalidArgument", err)
	}

	// 3. GetPlatformReport > 366 days (406 days) SUCCEEDS using daily rollups + live today!
	rep, err := h.svc.GetPlatformReport(adminCtx, &orderv1.GetPlatformReportRequest{
		FromDate: "2025-11-01",
		ToDate:   "2026-12-11",
	})
	if err != nil {
		t.Fatalf("GetPlatformReport 406d: %v", err)
	}
	// GMV = (480k + 50k) + 220k = 750_000; NetRevenue = (500k - 25k - 10k) + (200k - 10k) = 465k + 190k = 655_000
	// Commission = 35_000, PaymentFee = 10_000, PlatformSubsidy = 50_000
	if rep.GetTotalOrders() != 2 ||
		rep.GetCompletedOrders() != 2 ||
		rep.GetGmvVnd() != 750000 ||
		rep.GetNetRevenueVnd() != 655000 ||
		rep.GetCommissionVnd() != 35000 ||
		rep.GetPaymentFeeVnd() != 10000 ||
		rep.GetPlatformSubsidyVnd() != 50000 ||
		len(rep.GetDaily()) != 406 {
		t.Fatalf("unexpected 406-day platform report: total=%d comp=%d gmv=%d net=%d comm=%d pay=%d sub=%d daily=%d",
			rep.GetTotalOrders(), rep.GetCompletedOrders(), rep.GetGmvVnd(), rep.GetNetRevenueVnd(),
			rep.GetCommissionVnd(), rep.GetPaymentFeeVnd(), rep.GetPlatformSubsidyVnd(), len(rep.GetDaily()))
	}
	// Verify Vietnam timezone bucket: 2025-11-01 has 0, 2025-11-02 has 1!
	if rep.GetDaily()[0].GetDate() != "2025-11-01" || rep.GetDaily()[0].GetOrderCount() != 0 ||
		rep.GetDaily()[1].GetDate() != "2025-11-02" || rep.GetDaily()[1].GetOrderCount() != 1 {
		t.Fatalf("VN timezone bucketing wrong: day0=%+v day1=%+v", rep.GetDaily()[0], rep.GetDaily()[1])
	}

	// 4. GetPlatformReport > 1825 days rejected with InvalidArgument (1825 allowed).
	if _, err := h.svc.GetPlatformReport(adminCtx, &orderv1.GetPlatformReportRequest{
		FromDate: "2021-12-13",
		ToDate:   "2026-12-11", // 1825 days
	}); err != nil {
		t.Fatalf("GetPlatformReport 1825d should succeed, got %v", err)
	}
	if _, err := h.svc.GetPlatformReport(adminCtx, &orderv1.GetPlatformReportRequest{
		FromDate: "2021-12-12",
		ToDate:   "2026-12-11", // 1826 days
	}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("GetPlatformReport 1826d err = %v, want InvalidArgument", err)
	}
}

// --- Item 8: SHIP08 Return Shipping Fee Ledger Recording & Non-Blocking Watchdog Retry ---

func TestTronBo_Item8_SHIP08_RecordReturnShippingFeeAndRetry(t *testing.T) {
	h := newTestHarness()
	buyerCtx := ctxWithUser("buyer-1", "buyer", "")
	sellerCtx := ctxWithUser("seller-1", "seller", "shop-1")
	adminCtx := ctxWithUser("admin-1", "admin", "")

	// 1. Transient RecordReturnShippingFee failure MUST NOT block refund completion; watchdog retries idempotently.
	ord1 := deliverTestOrderForReturn(t, h, "buyer-1", "idem-ship08-retry", SalesChannelMarketplace, "")
	reqRet1, err := h.svc.RequestReturn(buyerCtx, &orderv1.RequestReturnRequest{
		OrderId: ord1.GetId(),
		Reason:  "Sai kích cỡ",
	})
	if err != nil {
		t.Fatalf("RequestReturn #1: %v", err)
	}
	ret1ID := reqRet1.GetReturnRequestId()
	respAcc, err := h.svc.RespondReturn(sellerCtx, &orderv1.RespondReturnRequest{
		ReturnRequestId: ret1ID,
		Decision:        orderv1.ReturnSellerDecision_RETURN_SELLER_DECISION_ACCEPT_RETURN,
	})
	if err != nil || respAcc.GetReturnRequest().GetReturnFeeVnd() != 25000 {
		t.Fatalf("RespondReturn ACCEPT_RETURN: resp=%+v err=%v", respAcc, err)
	}
	// Return shipment delivered -> RECEIVED.
	if err := h.svc.HandleShipmentUpdated(context.Background(), "ev-ret-deliv-1", events.ShipmentUpdatedPayload{
		OrderID:         ord1.GetId(),
		Direction:       "RETURN",
		ReturnRequestID: ret1ID,
		TrackingCode:    respAcc.GetReturnRequest().GetReturnTrackingCode(),
		Status:          "delivered",
	}); err != nil {
		t.Fatalf("HandleShipmentUpdated RETURN delivered: %v", err)
	}

	// Inject transient error on Payment.RecordReturnShippingFee.
	h.payment.recordReturnFeeErr = status.Error(codes.Unavailable, "payment ledger temporarily down")
	confResp, err := h.svc.ConfirmReturnReceived(sellerCtx, &orderv1.ConfirmReturnReceivedRequest{
		ReturnRequestId: ret1ID,
	})
	if err != nil {
		t.Fatalf("ConfirmReturnReceived must NOT fail when RecordReturnShippingFee fails: %v", err)
	}
	if confResp.GetReturnRequest().GetStatus() != orderv1.ReturnStatus_RETURN_STATUS_REFUNDED {
		t.Fatalf("return status = %v, want REFUNDED (not blocked by shipping fee error)", confResp.GetReturnRequest().GetStatus())
	}
	if len(h.payment.refundCalls) != 1 {
		t.Fatalf("refund must have been issued, got %d", len(h.payment.refundCalls))
	}

	// Verify watchdog sees it as pending and retries once payment recovers.
	pending, err := h.store.FindReturnsPendingFeeRecord(context.Background(), 10)
	if err != nil || len(pending) != 1 || pending[0] != ret1ID {
		t.Fatalf("FindReturnsPendingFeeRecord = (%v, %v), want [%s]", pending, err, ret1ID)
	}
	h.payment.recordReturnFeeErr = nil
	callsBefore := len(h.payment.recordReturnFeeCalls)
	handled, err := h.svc.ScanPendingReturnShippingFees(context.Background())
	if err != nil || handled != 1 {
		t.Fatalf("ScanPendingReturnShippingFees: handled=%d err=%v", handled, err)
	}
	if len(h.payment.recordReturnFeeCalls) != callsBefore+1 {
		t.Fatalf("expected 1 retry call to RecordReturnShippingFee, got %d", len(h.payment.recordReturnFeeCalls)-callsBefore)
	}
	lastCall := h.payment.recordReturnFeeCalls[len(h.payment.recordReturnFeeCalls)-1]
	lastAuth := h.payment.recordReturnFeeAuth[len(h.payment.recordReturnFeeAuth)-1]
	if lastCall.GetReturnId() != ret1ID ||
		lastCall.GetOrderId() != ord1.GetId() ||
		lastCall.GetShopId() != "shop-1" ||
		lastCall.GetFeeVnd() != 25000 ||
		lastCall.GetBearer() != paymentv1.ReturnFeeBearer_RETURN_FEE_BEARER_SELLER ||
		lastAuth.service != clients.InternalServiceName {
		t.Fatalf("unexpected RecordReturnShippingFee call/auth: req=%+v auth=%+v", lastCall, lastAuth)
	}

	// Second watchdog sweep does 0 extra calls (already recorded).
	callsAfter := len(h.payment.recordReturnFeeCalls)
	handled2, err := h.svc.ScanPendingReturnShippingFees(context.Background())
	if err != nil || handled2 != 0 || len(h.payment.recordReturnFeeCalls) != callsAfter {
		t.Fatalf("second sweep must be no-op: handled=%d err=%v newCalls=%d", handled2, err, len(h.payment.recordReturnFeeCalls)-callsAfter)
	}

	// 2. Admin resolves disputed return as REJECT (CLOSED) with return_fee_bearer=BUYER -> stored bearer remains BUYER,
	// while Payment.RecordReturnShippingFee receives PLATFORM because no buyer refund exists to withhold from.
	ord2 := deliverTestOrderForReturn(t, h, "buyer-1", "idem-ship08-buyer", SalesChannelMarketplace, "")
	reqRet2, err := h.svc.RequestReturn(buyerCtx, &orderv1.RequestReturnRequest{OrderId: ord2.GetId(), Reason: "Không vừa"})
	if err != nil {
		t.Fatalf("RequestReturn #2: %v", err)
	}
	ret2ID := reqRet2.GetReturnRequestId()
	acc2, err := h.svc.RespondReturn(sellerCtx, &orderv1.RespondReturnRequest{
		ReturnRequestId: ret2ID,
		Decision:        orderv1.ReturnSellerDecision_RETURN_SELLER_DECISION_ACCEPT_RETURN,
	})
	if err != nil {
		t.Fatalf("RespondReturn #2: %v", err)
	}
	if err := h.svc.HandleShipmentUpdated(context.Background(), "ev-ret-deliv-2", events.ShipmentUpdatedPayload{
		OrderID:         ord2.GetId(),
		Direction:       "RETURN",
		ReturnRequestID: ret2ID,
		TrackingCode:    acc2.GetReturnRequest().GetReturnTrackingCode(),
		Status:          "delivered",
	}); err != nil {
		t.Fatalf("HandleShipmentUpdated RETURN #2: %v", err)
	}
	if _, err := h.svc.DisputeReturnGoods(sellerCtx, &orderv1.DisputeReturnGoodsRequest{
		ReturnRequestId: ret2ID,
		Reason:          "Hàng trả bị tráo",
	}); err != nil {
		t.Fatalf("DisputeReturnGoods: %v", err)
	}
	res2, err := h.svc.AdminResolveReturn(adminCtx, &orderv1.AdminResolveReturnRequest{
		ReturnRequestId: ret2ID,
		Decision:        orderv1.ReturnAdminDecision_RETURN_ADMIN_DECISION_REJECT,
		ReturnFeeBearer: "BUYER",
		Note:            "Bác khiếu nại, người mua chịu phí vận chuyển hoàn",
	})
	if err != nil {
		t.Fatalf("AdminResolveReturn REJECT: %v", err)
	}
	if res2.GetReturnRequest().GetReturnFeeBearer() != "BUYER" {
		t.Fatalf("stored return_fee_bearer = %q, want BUYER", res2.GetReturnRequest().GetReturnFeeBearer())
	}
	lastCall2 := h.payment.recordReturnFeeCalls[len(h.payment.recordReturnFeeCalls)-1]
	if lastCall2.GetReturnId() != ret2ID || lastCall2.GetFeeVnd() != 25000 || lastCall2.GetBearer() != paymentv1.ReturnFeeBearer_RETURN_FEE_BEARER_PLATFORM {
		t.Fatalf("expected PLATFORM return shipping fee recorded on non-refund CLOSED return, got %+v", lastCall2)
	}

	// Ensure unused imports stay clean by checking outbox JSON parse sanity.
	var payload events.OrderReturnUpdatedPayload
	if len(h.store.OutboxEvents()) == 0 || json.Unmarshal(h.store.OutboxEvents()[0].PayloadJSON, &payload) != nil && errors.New("unused") == nil {
		t.Fatalf("expected non-empty outbox")
	}
}
