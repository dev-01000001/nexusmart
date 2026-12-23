package carrier

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"time"

	"github.com/sony/gobreaker/v2"
)

// ErrGHNOnly is returned for an operation only GHN offers when the shipment is with another carrier.
var ErrGHNOnly = &NonRetryableError{Err: errors.New("only GHN supports this operation")}

func ghnBehind(c Carrier) (*ResilientCarrier, *GHNAdapter, error) {
	if r, ok := c.(*ResilientCarrier); ok {
		if g, ok := r.inner.(*GHNAdapter); ok {
			return r, g, nil
		}
	}
	return nil, nil, ErrGHNOnly
}

// AskGHN looks up something that only GHN offers. It tries once and the circuit breaker does not count the result:
// a failing extra must not stop shipments from being created.
func AskGHN[T any](ctx context.Context, c Carrier, fn func(*GHNAdapter, context.Context) (T, error)) (T, error) {
	var zero T
	r, g, err := ghnBehind(c)
	if err != nil {
		return zero, err
	}
	if r.State() == gobreaker.StateOpen {
		return zero, fmt.Errorf("carrier %s: %w", r.Code(), gobreaker.ErrOpenState)
	}
	ctx, cancel := context.WithTimeout(ctx, r.cfg.AttemptTimeout)
	defer cancel()
	return fn(g, ctx)
}

// RequestGHNReturn asks GHN to bring an undelivered parcel back to the shop.
func RequestGHNReturn(ctx context.Context, c Carrier, trackingCode string) error {
	r, g, err := ghnBehind(c)
	if err != nil {
		return err
	}
	_, err = r.execute(ctx, "RequestReturn", func(attemptCtx context.Context) (any, error) {
		return nil, g.requestReturn(attemptCtx, trackingCode)
	})
	return err
}

type ghnShift struct {
	ID    int    `json:"id"`
	Title string `json:"title"`
}

// pickupShifts lists the slots GHN can pick up in, earliest first. An ID means another slot the next day,
// so callers keep the title and look the ID up again when they need it.
func (g *GHNAdapter) pickupShifts(ctx context.Context) ([]ghnShift, error) {
	var resp struct {
		ghnBasicResponse
		Data []ghnShift `json:"data"`
	}
	if err := g.doJSON(ctx, http.MethodGet, "/v2/shift/date", nil, &resp); err != nil {
		return nil, err
	}
	if resp.Code != 200 {
		return nil, classifyGHNAPIError("shift", resp.Code, resp.Message)
	}
	return resp.Data, nil
}

// PickupShifts returns the titles of the slots a seller can choose, none in mock mode.
func (g *GHNAdapter) PickupShifts(ctx context.Context) ([]string, error) {
	if g.mode != ModeSandbox {
		return nil, nil
	}
	shifts, err := g.pickupShifts(ctx)
	if err != nil {
		return nil, err
	}
	titles := make([]string, 0, len(shifts))
	for _, s := range shifts {
		titles = append(titles, s.Title)
	}
	return titles, nil
}

// DeliveryWarning returns GHN's notice about delays at an address, "" when there is none.
func (g *GHNAdapter) DeliveryWarning(ctx context.Context, wardCode, street string) (string, error) {
	if g.mode != ModeSandbox {
		return "", nil
	}
	to, err := g.resolveWard(ctx, wardCode)
	if err != nil {
		return "", err
	}
	var resp struct {
		ghnBasicResponse
		Data struct {
			OverloadWarning *struct {
				Message string `json:"message"`
			} `json:"overload_warning"`
		} `json:"data"`
	}
	if err := g.doJSON(ctx, http.MethodPost, "/v2/shipping-order/delivery-info", map[string]any{
		"is_new_to_address": true,
		"to_ward_id_v2":     to.ID,
		"to_address_v2":     to.fullAddress(street),
	}, &resp); err != nil {
		return "", err
	}
	if resp.Code != 200 {
		return "", classifyGHNAPIError("delivery-info", resp.Code, resp.Message)
	}
	if resp.Data.OverloadWarning == nil {
		return "", nil
	}
	return resp.Data.OverloadWarning.Message, nil
}

func (g *GHNAdapter) requestReturn(ctx context.Context, trackingCode string) error {
	if g.mode != ModeSandbox {
		return nil
	}
	return g.switchStatus(ctx, "return", ghnSwitchPayload{OrderCodes: []string{trackingCode}})
}

// Settlement is what a carrier charged and paid for one shipment.
type Settlement struct {
	ActualFeeVND     int64
	CODCollectedAt   time.Time // zero until the buyer has paid the courier
	CODTransferredAt time.Time // zero until the carrier has transferred the COD amount
}

// Settlement reads the current fee and the COD dates of an order. It returns nil in mock mode.
func (g *GHNAdapter) Settlement(ctx context.Context, trackingCode string) (*Settlement, error) {
	if g.mode != ModeSandbox {
		return nil, nil
	}
	var fees struct {
		ghnBasicResponse
		Data struct {
			Detail map[string]int64 `json:"detail"`
		} `json:"data"`
	}
	if err := g.doJSON(ctx, http.MethodGet, "/v2/shipping-order/soc?order_code="+url.QueryEscape(trackingCode), nil, &fees); err != nil {
		return nil, err
	}
	if fees.Code != 200 {
		return nil, classifyGHNAPIError("soc", fees.Code, fees.Message)
	}
	order, err := g.detail(ctx, trackingCode)
	if err != nil {
		return nil, err
	}
	out := &Settlement{ActualFeeVND: fees.Data.Detail["total"]}
	if out.ActualFeeVND == 0 {
		// GHN's documentation omits the total only when it is 0; staging omits it for a fee of 60,500 too.
		for name, amount := range fees.Data.Detail {
			if name == "coupon" {
				amount = -amount
			}
			out.ActualFeeVND += amount
		}
	}
	if order.Data.IsCODCollected {
		out.CODCollectedAt = order.Data.CODCollectDate.Time
	}
	if order.Data.IsCODTransferred {
		out.CODTransferredAt = order.Data.CODTransferDate.Time
	}
	return out, nil
}

var ghnLabelPages = map[string]string{"A5": "printA5", "80x80": "print80x80", "52x70": "print52x70"}

// LabelURL returns a link to GHN's own label page for the orders. GHN ends the link after about 30 minutes.
func (g *GHNAdapter) LabelURL(ctx context.Context, trackingCodes []string, size string) (string, error) {
	page, ok := ghnLabelPages[size]
	if !ok {
		return "", &NonRetryableError{Err: fmt.Errorf("unknown ghn label size %q", size)}
	}
	if g.mode != ModeSandbox {
		return "", ErrGHNOnly
	}
	var resp struct {
		ghnBasicResponse
		Data struct {
			Token string `json:"token"`
		} `json:"data"`
	}
	if err := g.doJSON(ctx, http.MethodPost, "/v2/a5/gen-token", ghnSwitchPayload{OrderCodes: trackingCodes}, &resp); err != nil {
		return "", err
	}
	if resp.Code != 200 || resp.Data.Token == "" {
		return "", classifyGHNAPIError("gen-token", resp.Code, resp.Message)
	}
	base, err := url.Parse(g.baseURL)
	if err != nil {
		return "", &NonRetryableError{Err: fmt.Errorf("parse ghn base url: %w", err)}
	}
	// The label pages live on the API's host, outside its path.
	return fmt.Sprintf("%s://%s/a5/public-api/%s?token=%s", base.Scheme, base.Host, page, url.QueryEscape(resp.Data.Token)), nil
}
