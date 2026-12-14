package events

import (
	"encoding/json"
	"time"
)

// Event subject constants matching docs/contracts.md Section 5.
const (
	SubjectOrderCreated        = "order.created"
	SubjectOrderConfirmed      = "order.confirmed"
	SubjectOrderPreparing      = "order.preparing"
	SubjectOrderAddressUpdated = "order.address_updated"
	SubjectOrderCancelled      = "order.cancelled"
	SubjectOrderShipped        = "order.shipped"
	SubjectOrderDelivered      = "order.delivered"
	SubjectOrderReturned       = "order.returned"
	SubjectOrderReturnUpdated  = "order.return_updated"
	SubjectOrderCompleted      = "order.completed"

	SubjectPaymentSucceeded      = "payment.succeeded"
	SubjectPaymentFailed         = "payment.failed"
	SubjectPaymentExpired        = "payment.expired"
	SubjectPaymentRefunded       = "payment.refunded"
	SubjectPaymentRefundSettled  = "payment.refund_settled"
	SubjectPaymentRefundRejected = "payment.refund_rejected"

	SubjectShipmentUpdated      = "shipment.updated"
	SubjectShipmentCreateFailed = "shipment.create_failed"

	DLQStreamName = "NEXUSMART_DLQ"
)

// Envelope is the canonical JSON message wrapper for all NEXUSMART NATS JetStream events.
type Envelope struct {
	EventID    string          `json:"event_id"`
	EventType  string          `json:"event_type"`
	TraceID    string          `json:"trace_id"`
	OccurredAt time.Time       `json:"occurred_at"`
	Payload    json.RawMessage `json:"payload"`
}

// OrderCreatedPayload matches docs/contracts.md Section 5.
type OrderCreatedPayload struct {
	CheckoutGroupID  string `json:"checkout_group_id"`
	OrderID          string `json:"order_id"`
	OrderCode        string `json:"order_code"`
	BuyerID          string `json:"buyer_id"`
	ShopID           string `json:"shop_id"`
	StorefrontShopID string `json:"storefront_shop_id,omitempty"`
	PaymentMethod    string `json:"payment_method"`
	TotalPayableVND  int64  `json:"total_payable_vnd"`
	PaymentExpiresAt string `json:"payment_expires_at,omitempty"`
}

// OrderConfirmedPayload matches docs/contracts.md Section 5.
type OrderConfirmedPayload struct {
	OrderID          string `json:"order_id"`
	OrderCode        string `json:"order_code"`
	BuyerID          string `json:"buyer_id"`
	ShopID           string `json:"shop_id"`
	StorefrontShopID string `json:"storefront_shop_id,omitempty"`
	PaymentMethod    string `json:"payment_method"`
	TotalPayableVND  int64  `json:"total_payable_vnd"`
}

// OrderPreparingPayload matches docs/contracts.md Section 5.
type OrderPreparingPayload struct {
	OrderID          string `json:"order_id"`
	OrderCode        string `json:"order_code"`
	BuyerID          string `json:"buyer_id"`
	ShopID           string `json:"shop_id"`
	StorefrontShopID string `json:"storefront_shop_id,omitempty"`
	PaymentMethod    string `json:"payment_method"`
	TotalPayableVND  int64  `json:"total_payable_vnd"`
}

// OrderAddressUpdatedPayload matches docs/contracts.md Section 5 (G3).
// PII-safe: strictly omits street_address, phone, and full recipient name.
type OrderAddressUpdatedPayload struct {
	OrderID           string `json:"order_id"`
	OrderCode         string `json:"order_code"`
	BuyerID           string `json:"buyer_id"`
	ShopID            string `json:"shop_id"`
	StorefrontShopID  string `json:"storefront_shop_id,omitempty"`
	OldFeeVND         int64  `json:"old_fee_vnd"`
	NewFeeVND         int64  `json:"new_fee_vnd"`
	TrackingCode      string `json:"tracking_code"`
	ShipmentRecreated bool   `json:"shipment_recreated"`
	ShipmentQueued    bool   `json:"shipment_queued"`
	ProvinceName      string `json:"province_name"`
	WardName          string `json:"ward_name"`
}

// OrderCancelledPayload matches docs/contracts.md Section 5.
type OrderCancelledPayload struct {
	OrderID          string   `json:"order_id"`
	OrderCode        string   `json:"order_code"`
	BuyerID          string   `json:"buyer_id"`
	ShopID           string   `json:"shop_id"`
	StorefrontShopID string   `json:"storefront_shop_id,omitempty"`
	Reason           string   `json:"reason"`
	WasPaid          bool     `json:"was_paid"`
	SurchargeRefs    []string `json:"surcharge_refs,omitempty"`
}

// OrderShippedPayload matches docs/contracts.md Section 5.
type OrderShippedPayload struct {
	OrderID          string `json:"order_id"`
	OrderCode        string `json:"order_code"`
	BuyerID          string `json:"buyer_id"`
	ShopID           string `json:"shop_id"`
	StorefrontShopID string `json:"storefront_shop_id,omitempty"`
	CarrierCode      string `json:"carrier_code"`
	TrackingCode     string `json:"tracking_code"`
}

// OrderDeliveredPayload matches docs/contracts.md Section 5 (E20).
type OrderDeliveredPayload struct {
	OrderID          string `json:"order_id"`
	OrderCode        string `json:"order_code"`
	BuyerID          string `json:"buyer_id"`
	ShopID           string `json:"shop_id"`
	StorefrontShopID string `json:"storefront_shop_id,omitempty"`
	CarrierCode      string `json:"carrier_code"`
	TrackingCode     string `json:"tracking_code"`
}

// OrderReturnedPayload is emitted via outbox when an order transitions to RETURNED.
type OrderReturnedPayload struct {
	OrderID          string `json:"order_id"`
	OrderCode        string `json:"order_code"`
	CheckoutGroupID  string `json:"checkout_group_id"`
	BuyerID          string `json:"buyer_id"`
	ShopID           string `json:"shop_id"`
	StorefrontShopID string `json:"storefront_shop_id,omitempty"`
	PaymentMethod    string `json:"payment_method"`
	FromStatus       string `json:"from_status"`
	TotalPayableVND  int64  `json:"total_payable_vnd"`
	Reason           string `json:"reason"`
	WasPaid          bool   `json:"was_paid"`
	RefundOnly       bool   `json:"refund_only,omitempty"`
}

// OrderReturnUpdatedPayload matches docs/contracts.md Section 5.
type OrderReturnUpdatedPayload struct {
	ReturnRequestID      string `json:"return_request_id"`
	OrderID              string `json:"order_id"`
	OrderCode            string `json:"order_code"`
	CheckoutGroupID      string `json:"checkout_group_id"`
	BuyerID              string `json:"buyer_id"`
	ShopID               string `json:"shop_id"`
	StorefrontShopID     string `json:"storefront_shop_id,omitempty"`
	ReturnType           string `json:"return_type,omitempty"`
	Status               string `json:"status"`
	PreviousStatus       string `json:"previous_status"`
	Reason               string `json:"reason"`
	ReturnTrackingCode   string `json:"return_tracking_code"`
	DeadlineAt           string `json:"deadline_at,omitempty"`
	ActorRole            string `json:"actor_role"`
	RefundApprovalStatus string `json:"refund_approval_status,omitempty"`
	RefundOnly           bool   `json:"refund_only,omitempty"`
	RefundAmountVND      *int64 `json:"refund_amount_vnd,omitempty"`
	RefundMethod         string `json:"refund_method,omitempty"`
}

// OrderCompletedPayload matches docs/contracts.md Section 5.
type OrderCompletedPayload struct {
	OrderID          string   `json:"order_id"`
	OrderCode        string   `json:"order_code"`
	BuyerID          string   `json:"buyer_id"`
	ShopID           string   `json:"shop_id"`
	StorefrontShopID string   `json:"storefront_shop_id,omitempty"`
	SubtotalVND      int64    `json:"subtotal_vnd"`
	CommissionVND    int64    `json:"commission_vnd"`
	PaymentFeeVND    int64    `json:"payment_fee_vnd"`
	TotalPayableVND  int64    `json:"total_payable_vnd"`
	CoinsReward      int64    `json:"coins_reward"`
	SurchargeRefs    []string `json:"surcharge_refs,omitempty"`
}

// PaymentSucceededPayload matches docs/contracts.md Section 5.
type PaymentSucceededPayload struct {
	PaymentID    string `json:"payment_id"`
	OrderGroupID string `json:"order_group_id"`
	OrderID      string `json:"order_id"`
	UserID       string `json:"user_id"`
	AmountVND    int64  `json:"amount_vnd"`
	Method       string `json:"method"`
	ProviderTxID string `json:"provider_tx_id"`
}

// PaymentFailedPayload matches payment.failed and payment.expired events.
type PaymentFailedPayload struct {
	PaymentID    string `json:"payment_id"`
	OrderGroupID string `json:"order_group_id"`
	OrderID      string `json:"order_id"`
	UserID       string `json:"user_id"`
	Reason       string `json:"reason"`
}

// PaymentRefundedPayload matches payment.refunded and payment.refund_settled events.
type PaymentRefundedPayload struct {
	RefundID         string `json:"refund_id"`
	PaymentID        string `json:"payment_id"`
	OrderID          string `json:"order_id"`
	UserID           string `json:"user_id"`
	AmountVND        int64  `json:"amount_vnd"`
	Reason           string `json:"reason"`
	Status           string `json:"status,omitempty"`
	IdempotencyKey   string `json:"idempotency_key,omitempty"`
	IsPostSettlement *bool  `json:"is_post_settlement,omitempty"`
	IsLatePayment    bool   `json:"is_late_payment,omitempty"`
	AffectsEscrow    *bool  `json:"affects_escrow,omitempty"`
	Method           string `json:"method,omitempty"`
}

// PaymentRefundRejectedPayload matches payment.refund_rejected events (F11 large-refund rejection).
type PaymentRefundRejectedPayload struct {
	RefundID       string `json:"refund_id"`
	PaymentID      string `json:"payment_id"`
	OrderID        string `json:"order_id"`
	UserID         string `json:"user_id"`
	AmountVND      int64  `json:"amount_vnd"`
	Reason         string `json:"reason"`
	IdempotencyKey string `json:"idempotency_key,omitempty"`
	RejectedBy     string `json:"rejected_by,omitempty"`
}

// ShipmentUpdatedPayload matches shipment.updated events (E18).
type ShipmentUpdatedPayload struct {
	ShipmentID      string `json:"shipment_id"`
	OrderID         string `json:"order_id"`
	ShopID          string `json:"shop_id"`
	CarrierCode     string `json:"carrier_code"`
	ServiceCode     string `json:"service_code"`
	TrackingCode    string `json:"tracking_code"`
	LabelURL        string `json:"label_url"`
	Status          string `json:"status"`
	RawStatus       string `json:"raw_status"`
	Description     string `json:"description"`
	OccurredAt      string `json:"occurred_at"`
	Direction       string `json:"direction"`
	ReturnRequestID string `json:"return_request_id"`
	RedeliveryCount int32  `json:"redelivery_count"`
}

// ShipmentCreateFailedPayload matches shipment.create_failed events (E18).
type ShipmentCreateFailedPayload struct {
	JobID        string `json:"job_id"`
	OrderID      string `json:"order_id"`
	ShopID       string `json:"shop_id"`
	CarrierCode  string `json:"carrier_code"`
	ServiceCode  string `json:"service_code"`
	Attempts     int32  `json:"attempts"`
	ErrorMessage string `json:"error_message"`
	OccurredAt   string `json:"occurred_at"`
}
