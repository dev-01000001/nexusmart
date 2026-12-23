package service

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"sync"

	"github.com/nexusmart/core/services/shipping/internal/carrier"
	"github.com/nexusmart/core/services/shipping/internal/store"
)

// maxGHNReasonBytes bounds the reason shown on the order page and in notifications.
const maxGHNReasonBytes = 300

// SetGHNCallbacks tells the service that GHN's webhook is registered, so that polls leave a fresh failure to it.
func (s *ShippingService) SetGHNCallbacks(registered bool) {
	s.ghnCallbacks = registered
}

// HandleGHNCallback brings a shipment up to date after GHN reported a change. GHN does not sign its callbacks, so
// one only says which order to read again. Orders this platform does not know are not an error: GHN would retry.
func (s *ShippingService) HandleGHNCallback(ctx context.Context, trackingCode, rawStatus, reason string) error {
	sh, err := s.repo.GetShipmentByTrackingCode(ctx, trackingCode)
	if errors.Is(err, store.ErrNotFound) {
		return nil
	}
	if err != nil {
		return err
	}
	provider, ok := s.aggregator.Get(carrier.CodeGHN)
	if !ok || sh.CarrierCode != carrier.CodeGHN || carrier.IsTerminalStatus(sh.Status) {
		return nil
	}
	_, _, _ = s.loadCachedConfigs(ctx)
	return s.syncShipment(ctx, provider, *sh, rawStatus, carrier.SanitizeErrorText(reason, maxGHNReasonBytes))
}

// ShipmentOptions is what a seller can choose, or should know, before the carrier gets the parcel.
type ShipmentOptions struct {
	PickupShifts    []string
	DeliveryWarning string
}

// GetShipmentOptions asks GHN for its pickup slots and for delays at the address. Both are extras: without an
// answer, or with another carrier, the seller ships without them.
func (s *ShippingService) GetShipmentOptions(ctx context.Context, carrierCode, toWardCode, toStreet string) ShipmentOptions {
	var out ShipmentOptions
	provider, ok := s.aggregator.Get(strings.ToLower(strings.TrimSpace(carrierCode)))
	if !ok || provider.Code() != carrier.CodeGHN {
		return out
	}
	_, _, _ = s.loadCachedConfigs(ctx)

	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		warning, err := carrier.AskGHN(ctx, provider, func(g *carrier.GHNAdapter, ctx context.Context) (string, error) {
			return g.DeliveryWarning(ctx, strings.TrimSpace(toWardCode), strings.TrimSpace(toStreet))
		})
		if err != nil {
			s.logger.WarnContext(ctx, "read ghn delivery warning failed", slog.String("error", err.Error()))
		}
		out.DeliveryWarning = carrier.SanitizeErrorText(warning, 2*maxGHNReasonBytes)
	}()
	shifts, err := carrier.AskGHN(ctx, provider, (*carrier.GHNAdapter).PickupShifts)
	if err != nil {
		s.logger.WarnContext(ctx, "read ghn pickup shifts failed", slog.String("error", err.Error()))
	}
	out.PickupShifts = shifts
	wg.Wait()
	return out
}

// RequestShipmentReturn asks GHN to bring a parcel it could not deliver back to the shop, without further attempts.
func (s *ShippingService) RequestShipmentReturn(ctx context.Context, shopID, orderID string) (*store.Shipment, error) {
	orderID = strings.TrimSpace(orderID)
	if orderID == "" {
		return nil, fmt.Errorf("%w: order_id is required", ErrInvalidArgument)
	}
	sh, err := s.repo.GetActiveShipmentByOrderID(ctx, orderID, store.DirectionForward)
	if err != nil {
		return nil, err
	}
	if shopID == "" || sh.ShopID != shopID {
		return nil, ErrPermissionDenied
	}
	if sh.Status != carrier.StatusFailed {
		return nil, fmt.Errorf("%w: Chỉ yêu cầu hoàn hàng được khi đơn đang giao thất bại.", ErrReturnRequestNotAllowed)
	}
	evs, err := s.repo.ListShipmentEvents(ctx, sh.ID)
	if err != nil {
		return nil, fmt.Errorf("list shipment events: %w", err)
	}
	if ShipmentExceptionKind(sh, evs) != "" {
		return nil, fmt.Errorf("%w: Kiện hàng bị thất lạc hoặc hư hỏng nên không thể hoàn.", ErrReturnRequestNotAllowed)
	}
	if last, _ := latestFailedRawStatus(evs); last == "redelivery_requested" {
		return nil, fmt.Errorf("%w: Người mua vừa yêu cầu giao lại đơn này. Vui lòng chờ kết quả lần giao tới.", ErrReturnRequestNotAllowed)
	}
	provider, ok := s.aggregator.Get(sh.CarrierCode)
	if !ok {
		return nil, fmt.Errorf("%w: %s", ErrUnknownCarrier, sh.CarrierCode)
	}
	_, _, _ = s.loadCachedConfigs(ctx)
	if err := carrier.RequestGHNReturn(ctx, provider, sh.TrackingCode); err != nil {
		switch {
		case errors.Is(err, carrier.ErrGHNOnly):
			return nil, fmt.Errorf("%w: Đơn vị vận chuyển của đơn này chưa nhận yêu cầu hoàn hàng trực tuyến.", ErrReturnRequestNotAllowed)
		case carrier.IsNonRetryable(err) && !errors.Is(err, carrier.ErrInvalidCarrierToken):
			s.logger.WarnContext(ctx, "ghn refused a return request",
				slog.String("tracking_code", sh.TrackingCode),
				slog.String("error", err.Error()),
			)
			return nil, fmt.Errorf("%w: Giao Hàng Nhanh chưa nhận yêu cầu hoàn hàng cho vận đơn này.", ErrReturnRequestNotAllowed)
		default:
			return nil, fmt.Errorf("%w: carrier return request: %w", ErrCarrierUnavailable, err)
		}
	}
	if _, _, err := s.HandleWebhook(ctx, WebhookInput{
		EventID:      "return-request:" + sh.ID,
		CarrierCode:  sh.CarrierCode,
		TrackingCode: sh.TrackingCode,
		RawStatus:    "return",
		Description:  "Cửa hàng yêu cầu hoàn hàng",
		OccurredAt:   s.nowFn(),
	}); err != nil {
		return nil, err
	}
	return s.repo.GetShipmentByID(ctx, sh.ID)
}

// CarrierSettlement reads what the carrier charged for an order's parcel and whether it has paid the COD amount.
// It returns nil when the carrier cannot tell.
func (s *ShippingService) CarrierSettlement(ctx context.Context, orderID string) (*carrier.Settlement, error) {
	sh, err := s.repo.GetShipmentByOrderID(ctx, strings.TrimSpace(orderID), store.DirectionForward)
	if err != nil {
		return nil, err
	}
	provider, ok := s.aggregator.Get(sh.CarrierCode)
	if !ok {
		return nil, nil
	}
	_, _, _ = s.loadCachedConfigs(ctx)
	out, err := carrier.AskGHN(ctx, provider, func(g *carrier.GHNAdapter, ctx context.Context) (*carrier.Settlement, error) {
		return g.Settlement(ctx, sh.TrackingCode)
	})
	if errors.Is(err, carrier.ErrGHNOnly) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("%w: read carrier settlement: %w", ErrCarrierUnavailable, err)
	}
	return out, nil
}

// CarrierLabelURL returns a short-lived link to GHN's own labels.
func (s *ShippingService) CarrierLabelURL(ctx context.Context, trackingCodes []string, size string) (string, error) {
	provider, ok := s.aggregator.Get(carrier.CodeGHN)
	if !ok {
		return "", carrier.ErrGHNOnly
	}
	_, _, _ = s.loadCachedConfigs(ctx)
	return carrier.AskGHN(ctx, provider, func(g *carrier.GHNAdapter, ctx context.Context) (string, error) {
		return g.LabelURL(ctx, trackingCodes, size)
	})
}
