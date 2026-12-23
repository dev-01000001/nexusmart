package telemetry

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"time"

	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/codes"
	"go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracegrpc"
	"go.opentelemetry.io/otel/propagation"
	"go.opentelemetry.io/otel/sdk/resource"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	semconv "go.opentelemetry.io/otel/semconv/v1.26.0"
	"go.opentelemetry.io/otel/trace"
	"google.golang.org/grpc"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/resolver"
	"google.golang.org/grpc/resolver/dns"
	grpcstatus "google.golang.org/grpc/status"
)

// A replaced container can come back with another address. By default gRPC looks a service name up again at
// most every 30 seconds, and a connection that was idle waits for the next request to notice, so after a
// deploy callers kept dialling the old address and returned 503.
func init() {
	dns.SetMinResolutionInterval(time.Second)
	resolver.Register(redialingDNS{resolver.Get("dns")})
}

// redialingDNS is gRPC's DNS resolver with round_robin as balancing policy, which reconnects by itself.
// Its service config wins over a client's own WithDefaultServiceConfig. gRPC spaces its retries up to two
// minutes apart, so after a long outage callers can come back that much later.
type redialingDNS struct{ resolver.Builder }

func (b redialingDNS) Build(target resolver.Target, cc resolver.ClientConn, opts resolver.BuildOptions) (resolver.Resolver, error) {
	r, err := b.Builder.Build(target, roundRobinConn{cc}, opts)
	if err != nil {
		return nil, err
	}
	return refresh(r, 15*time.Second), nil
}

// refreshing looks the name up again at a fixed interval. gRPC only does that when a connection breaks, so it
// would never use a pod that was added, and would keep sending requests to a machine that died without a word.
type refreshing struct {
	resolver.Resolver
	stop chan struct{}
}

func refresh(r resolver.Resolver, every time.Duration) refreshing {
	f := refreshing{r, make(chan struct{})}
	go func() {
		t := time.NewTicker(every)
		defer t.Stop()
		for {
			select {
			case <-t.C:
				r.ResolveNow(resolver.ResolveNowOptions{})
			case <-f.stop:
				return
			}
		}
	}()
	return f
}

func (f refreshing) Close() {
	close(f.stop)
	f.Resolver.Close()
}

type roundRobinConn struct{ resolver.ClientConn }

func (cc roundRobinConn) UpdateState(state resolver.State) error {
	state.ServiceConfig = cc.ParseServiceConfig(`{"loadBalancingConfig":[{"round_robin":{}}]}`)
	return cc.ClientConn.UpdateState(state)
}

// Config configures the OpenTelemetry TracerProvider.
type Config struct {
	ServiceName  string
	OTLPEndpoint string
	Insecure     bool
	SampleRatio  float64
}

// Init initializes the global OpenTelemetry TracerProvider and W3C TraceContext propagator.
// If OTLPEndpoint is empty or exporter creation fails, it gracefully falls back to a local
// TracerProvider so trace/span IDs remain generated and propagated without blocking startup.
func Init(ctx context.Context, cfg Config) (func(context.Context) error, error) {
	if cfg.ServiceName == "" {
		cfg.ServiceName = "nexusmart-service"
	}
	if cfg.SampleRatio <= 0 || cfg.SampleRatio > 1 {
		cfg.SampleRatio = 1.0
	}

	res, err := resource.New(ctx,
		resource.WithAttributes(semconv.ServiceName(cfg.ServiceName)),
	)
	if err != nil {
		return nil, fmt.Errorf("create otel resource: %w", err)
	}

	tpOpts := []sdktrace.TracerProviderOption{
		sdktrace.WithResource(res),
		sdktrace.WithSampler(sdktrace.ParentBased(sdktrace.TraceIDRatioBased(cfg.SampleRatio))),
	}

	if endpoint := strings.TrimSpace(cfg.OTLPEndpoint); endpoint != "" {
		expOpts := []otlptracegrpc.Option{
			otlptracegrpc.WithEndpoint(endpoint),
			otlptracegrpc.WithTimeout(3 * time.Second),
		}
		if cfg.Insecure {
			expOpts = append(expOpts, otlptracegrpc.WithInsecure())
		}
		if exp, expErr := otlptracegrpc.New(ctx, expOpts...); expErr == nil {
			tpOpts = append(tpOpts, sdktrace.WithBatcher(exp))
		}
	}

	tp := sdktrace.NewTracerProvider(tpOpts...)
	otel.SetTracerProvider(tp)
	otel.SetTextMapPropagator(propagation.NewCompositeTextMapPropagator(
		propagation.TraceContext{},
		propagation.Baggage{},
	))

	return tp.Shutdown, nil
}

// TraceIDFromContext extracts the current OTel trace ID string, or empty if none.
func TraceIDFromContext(ctx context.Context) string {
	sc := trace.SpanFromContext(ctx).SpanContext()
	if !sc.IsValid() {
		return ""
	}
	return sc.TraceID().String()
}

// SpanIDFromContext extracts the current OTel span ID string, or empty if none.
func SpanIDFromContext(ctx context.Context) string {
	sc := trace.SpanFromContext(ctx).SpanContext()
	if !sc.IsValid() {
		return ""
	}
	return sc.SpanID().String()
}

// InjectTraceHeaders injects W3C traceparent/tracestate headers into a string map (e.g. NATS headers).
func InjectTraceHeaders(ctx context.Context, carrier map[string]string) {
	otel.GetTextMapPropagator().Inject(ctx, propagation.MapCarrier(carrier))
}

// ExtractTraceHeaders extracts W3C traceparent/tracestate headers from a string map into ctx.
func ExtractTraceHeaders(ctx context.Context, carrier map[string]string) context.Context {
	return otel.GetTextMapPropagator().Extract(ctx, propagation.MapCarrier(carrier))
}

// StartConsumerSpan extracts W3C trace context from a string header map (case-insensitive)
// and starts a child OpenTelemetry consumer span for the given subject.
func StartConsumerSpan(ctx context.Context, service, subject string, carrier map[string]string) (context.Context, trace.Span) {
	if len(carrier) > 0 {
		normalized := make(map[string]string, len(carrier))
		for k, v := range carrier {
			normalized[strings.ToLower(k)] = v
		}
		ctx = ExtractTraceHeaders(ctx, normalized)
	}
	return otel.Tracer(service).Start(ctx, "nats.consume "+subject,
		trace.WithSpanKind(trace.SpanKindConsumer),
		trace.WithAttributes(attribute.String("messaging.destination", subject)),
	)
}

// HTTPMiddleware extracts W3C trace context, starts a server span, and adds X-Trace-Id to responses.
func HTTPMiddleware(service string) func(http.Handler) http.Handler {
	tracer := otel.Tracer(service)
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			ctx := otel.GetTextMapPropagator().Extract(r.Context(), propagation.HeaderCarrier(r.Header))
			ctx, span := tracer.Start(ctx, r.Method+" "+r.URL.Path,
				trace.WithSpanKind(trace.SpanKindServer),
				trace.WithAttributes(
					attribute.String("http.method", r.Method),
					attribute.String("http.target", r.URL.Path),
				),
			)
			defer span.End()

			if traceID := TraceIDFromContext(ctx); traceID != "" {
				w.Header().Set("X-Trace-Id", traceID)
			}

			sw := &statusWriter{ResponseWriter: w, status: http.StatusOK}
			next.ServeHTTP(sw, r.WithContext(ctx))

			span.SetAttributes(attribute.Int("http.status_code", sw.status))
			if sw.status >= http.StatusInternalServerError {
				span.SetStatus(codes.Error, http.StatusText(sw.status))
			}
		})
	}
}

// GRPCUnaryServerInterceptor extracts W3C trace context from incoming gRPC metadata and starts a server span.
func GRPCUnaryServerInterceptor(service string) grpc.UnaryServerInterceptor {
	tracer := otel.Tracer(service)
	return func(
		ctx context.Context,
		req any,
		info *grpc.UnaryServerInfo,
		handler grpc.UnaryHandler,
	) (any, error) {
		md, _ := metadata.FromIncomingContext(ctx)
		ctx = otel.GetTextMapPropagator().Extract(ctx, metadataCarrier(md))

		ctx, span := tracer.Start(ctx, info.FullMethod,
			trace.WithSpanKind(trace.SpanKindServer),
			trace.WithAttributes(attribute.String("rpc.method", info.FullMethod)),
		)
		defer span.End()

		resp, err := handler(ctx, req)
		if err != nil {
			st, _ := grpcstatus.FromError(err)
			span.RecordError(err)
			span.SetStatus(codes.Error, st.Message())
			span.SetAttributes(attribute.String("rpc.grpc.status_code", st.Code().String()))
		} else {
			span.SetAttributes(attribute.String("rpc.grpc.status_code", "OK"))
		}
		return resp, err
	}
}

// GRPCUnaryClientInterceptor starts a client span and injects W3C trace context into outgoing gRPC metadata.
func GRPCUnaryClientInterceptor(service string) grpc.UnaryClientInterceptor {
	tracer := otel.Tracer(service)
	return func(
		ctx context.Context,
		method string,
		req, reply any,
		cc *grpc.ClientConn,
		invoker grpc.UnaryInvoker,
		opts ...grpc.CallOption,
	) error {
		ctx, span := tracer.Start(ctx, method,
			trace.WithSpanKind(trace.SpanKindClient),
			trace.WithAttributes(attribute.String("rpc.method", method)),
		)
		defer span.End()

		md, ok := metadata.FromOutgoingContext(ctx)
		if ok {
			md = md.Copy()
		} else {
			md = metadata.New(nil)
		}
		otel.GetTextMapPropagator().Inject(ctx, metadataCarrier(md))
		ctx = metadata.NewOutgoingContext(ctx, md)

		err := invoker(ctx, method, req, reply, cc, opts...)
		if err != nil {
			st, _ := grpcstatus.FromError(err)
			span.RecordError(err)
			span.SetStatus(codes.Error, st.Message())
			span.SetAttributes(attribute.String("rpc.grpc.status_code", st.Code().String()))
		}
		return err
	}
}

type metadataCarrier metadata.MD

func (m metadataCarrier) Get(key string) string {
	vals := metadata.MD(m).Get(strings.ToLower(key))
	if len(vals) == 0 {
		return ""
	}
	return vals[0]
}

func (m metadataCarrier) Set(key, val string) {
	metadata.MD(m).Set(strings.ToLower(key), val)
}

func (m metadataCarrier) Keys() []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	return keys
}

type statusWriter struct {
	http.ResponseWriter
	status      int
	wroteHeader bool
}

func (w *statusWriter) WriteHeader(code int) {
	if !w.wroteHeader {
		w.status = code
		w.wroteHeader = true
	}
	w.ResponseWriter.WriteHeader(code)
}

func (w *statusWriter) Write(b []byte) (int, error) {
	if !w.wroteHeader {
		w.WriteHeader(http.StatusOK)
	}
	return w.ResponseWriter.Write(b)
}

// Flush delegates to the underlying http.Flusher so SSE streams flush immediately.
func (w *statusWriter) Flush() {
	if flusher, ok := w.ResponseWriter.(http.Flusher); ok {
		flusher.Flush()
	}
}

// Unwrap exposes the wrapped ResponseWriter to http.ResponseController.
func (w *statusWriter) Unwrap() http.ResponseWriter {
	return w.ResponseWriter
}
