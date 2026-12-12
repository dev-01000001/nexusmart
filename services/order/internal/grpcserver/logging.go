package grpcserver

import (
	"context"
	"log/slog"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	"github.com/nexusmart/core/pkg/common/logger"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
)

// UnaryLoggingInterceptor wraps pkg/common/logger.GRPCUnaryServerInterceptor and downgrades
// expected GetReturnRequest NotFound responses (normal when viewing orders without return requests)
// from WARN to DEBUG without altering the gRPC response or any other RPC's log level (L-26).
func UnaryLoggingInterceptor(log *slog.Logger) grpc.UnaryServerInterceptor {
	if log == nil {
		return logger.GRPCUnaryServerInterceptor(nil)
	}
	wrapped := slog.New(&expectedNotFoundLogHandler{next: log.Handler()})
	return logger.GRPCUnaryServerInterceptor(wrapped)
}

type expectedNotFoundLogHandler struct {
	next slog.Handler
}

func (h *expectedNotFoundLogHandler) Enabled(ctx context.Context, level slog.Level) bool {
	return h.next.Enabled(ctx, level)
}

func (h *expectedNotFoundLogHandler) Handle(ctx context.Context, r slog.Record) error {
	if r.Level == slog.LevelWarn && isExpectedGetReturnNotFound(r) {
		if !h.next.Enabled(ctx, slog.LevelDebug) {
			return nil
		}
		downgraded := slog.NewRecord(r.Time, slog.LevelDebug, r.Message, r.PC)
		r.Attrs(func(a slog.Attr) bool {
			downgraded.AddAttrs(a)
			return true
		})
		return h.next.Handle(ctx, downgraded)
	}
	return h.next.Handle(ctx, r)
}

func (h *expectedNotFoundLogHandler) WithAttrs(attrs []slog.Attr) slog.Handler {
	return &expectedNotFoundLogHandler{next: h.next.WithAttrs(attrs)}
}

func (h *expectedNotFoundLogHandler) WithGroup(name string) slog.Handler {
	return &expectedNotFoundLogHandler{next: h.next.WithGroup(name)}
}

func isExpectedGetReturnNotFound(r slog.Record) bool {
	var method, code string
	r.Attrs(func(a slog.Attr) bool {
		switch a.Key {
		case "method":
			method = a.Value.String()
		case "code":
			code = a.Value.String()
		}
		return method == "" || code == ""
	})
	return method == orderv1.OrderService_GetReturnRequest_FullMethodName && code == codes.NotFound.String()
}
