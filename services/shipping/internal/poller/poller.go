package poller

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"github.com/nexusmart/core/services/shipping/internal/service"
)

const defaultPollTickTimeout = 30 * time.Second

// Poller periodically queries live carriers for active non-terminal shipments in case a webhook is missed (UC-SHIP04).
type Poller struct {
	svc         *service.ShippingService
	interval    time.Duration
	tickTimeout time.Duration
	logger      *slog.Logger
}

// New creates a fallback shipment status poller.
func New(svc *service.ShippingService, interval time.Duration, logger *slog.Logger) *Poller {
	if interval <= 0 {
		interval = 60 * time.Second
	}
	if logger == nil {
		logger = slog.Default()
	}
	return &Poller{
		svc:         svc,
		interval:    interval,
		tickTimeout: defaultPollTickTimeout,
		logger:      logger,
	}
}

// SetTickTimeout overrides the per-tick deadline for PollActiveShipments (defaults to 30s).
func (p *Poller) SetTickTimeout(d time.Duration) {
	if d > 0 {
		p.tickTimeout = d
	}
}

// Run polls active shipments until ctx is cancelled.
func (p *Poller) Run(ctx context.Context) {
	ticker := time.NewTicker(p.interval)
	defer ticker.Stop()

	tickTimeout := p.tickTimeout
	if tickTimeout <= 0 {
		tickTimeout = defaultPollTickTimeout
	}

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			pollCtx, cancel := context.WithTimeout(ctx, tickTimeout)
			if err := p.svc.PollActiveShipments(pollCtx); err != nil && ctx.Err() == nil {
				if errors.Is(err, context.DeadlineExceeded) {
					p.logger.WarnContext(pollCtx, "fallback shipment polling tick reached deadline; remaining shipments will resume next tick")
				} else {
					p.logger.WarnContext(pollCtx, "fallback shipment polling failed", slog.String("error", err.Error()))
				}
			}
			cancel()
		}
	}
}
