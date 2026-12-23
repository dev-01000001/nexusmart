package telemetry

import (
	"context"
	"net"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/connectivity"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/resolver"
)

// After a deploy replaced a service, a caller that had been idle kept the dead connection until its next
// request, and that request failed.
func TestIdleClientReconnectsWithoutARequest(t *testing.T) {
	serve := func(addr string) (*grpc.Server, string) {
		lis, err := net.Listen("tcp", addr)
		if err != nil {
			t.Fatal(err)
		}
		srv := grpc.NewServer()
		go func() { _ = srv.Serve(lis) }()
		return srv, lis.Addr().String()
	}
	old, addr := serve("127.0.0.1:0")
	conn, err := grpc.NewClient(addr, grpc.WithTransportCredentials(insecure.NewCredentials()))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = conn.Close() }()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	waitUntil := func(ready bool) {
		t.Helper()
		for s := conn.GetState(); (s == connectivity.Ready) != ready; s = conn.GetState() {
			if !conn.WaitForStateChange(ctx, s) {
				t.Fatalf("connection stayed %v", s)
			}
		}
	}
	conn.Connect()
	waitUntil(true)
	old.Stop()
	waitUntil(false)
	replacement, _ := serve(addr)
	defer replacement.Stop()
	waitUntil(true)
}

type countingResolver struct{ lookups, closed chan struct{} }

func (r countingResolver) ResolveNow(resolver.ResolveNowOptions) { r.lookups <- struct{}{} }
func (r countingResolver) Close()                                { close(r.closed) }

func TestNamesAreLookedUpAgainUntilClosed(t *testing.T) {
	r := countingResolver{make(chan struct{}), make(chan struct{})}
	f := refresh(r, time.Millisecond)
	for range 2 {
		select {
		case <-r.lookups:
		case <-time.After(5 * time.Second):
			t.Fatal("the name was not looked up again")
		}
	}
	go func() { // a lookup may be on its way while the connection closes
		for range r.lookups {
		}
	}()
	f.Close()
	select {
	case <-r.closed:
	case <-time.After(5 * time.Second):
		t.Fatal("the resolver of gRPC stayed open")
	}
}

func TestHTTPAndGRPCTracePropagation(t *testing.T) {
	shutdown, err := Init(context.Background(), Config{
		ServiceName: "test-service",
		SampleRatio: 1.0,
	})
	if err != nil {
		t.Fatalf("Init error: %v", err)
	}
	defer func() { _ = shutdown(context.Background()) }()

	// 1. HTTP middleware extracts incoming W3C traceparent and echoes X-Trace-Id
	const incomingTraceID = "4bf92f3577b34da6a3ce929d0e0e4736"
	const incomingTraceparent = "00-" + incomingTraceID + "-00f067aa0ba902b7-01"

	var handlerTraceID string
	var natsHeaders map[string]string
	h := HTTPMiddleware("gateway")(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		handlerTraceID = TraceIDFromContext(r.Context())
		natsHeaders = make(map[string]string)
		InjectTraceHeaders(r.Context(), natsHeaders)
		w.WriteHeader(http.StatusOK)
	}))

	req := httptest.NewRequest(http.MethodGet, "/api/v1/products", nil)
	req.Header.Set("traceparent", incomingTraceparent)
	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, req)

	if handlerTraceID != incomingTraceID {
		t.Fatalf("HTTP handler trace_id = %q, want %q", handlerTraceID, incomingTraceID)
	}
	if rr.Header().Get("X-Trace-Id") != incomingTraceID {
		t.Fatalf("X-Trace-Id header = %q, want %q", rr.Header().Get("X-Trace-Id"), incomingTraceID)
	}

	// 2. NATS/map header round-trip preserves trace ID
	extractedCtx := ExtractTraceHeaders(context.Background(), natsHeaders)
	if got := TraceIDFromContext(extractedCtx); got != incomingTraceID {
		t.Fatalf("NATS extracted trace_id = %q, want %q", got, incomingTraceID)
	}

	// 3. gRPC client -> server interceptor propagation preserves trace ID
	clientInt := GRPCUnaryClientInterceptor("gateway")
	serverInt := GRPCUnaryServerInterceptor("order")

	var serverTraceID string
	err = clientInt(extractedCtx, "/nexusmart.order.v1.OrderService/GetOrder", "req", nil, nil,
		func(outCtx context.Context, method string, req, _ any, _ *grpc.ClientConn, _ ...grpc.CallOption) error {
			outMD, _ := metadata.FromOutgoingContext(outCtx)
			inCtx := metadata.NewIncomingContext(context.Background(), outMD)
			_, srvErr := serverInt(inCtx, req, &grpc.UnaryServerInfo{FullMethod: method}, func(ctx context.Context, _ any) (any, error) {
				serverTraceID = TraceIDFromContext(ctx)
				return "ok", nil
			})
			return srvErr
		})
	if err != nil {
		t.Fatalf("gRPC chain error: %v", err)
	}
	if serverTraceID != incomingTraceID {
		t.Fatalf("gRPC server trace_id = %q, want %q", serverTraceID, incomingTraceID)
	}
}

func TestHTTPMiddlewareSupportsSSEFlush(t *testing.T) {
	h := HTTPMiddleware("gateway")(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = w.Write([]byte("data: ok\n\n"))
		rc := http.NewResponseController(w)
		if err := rc.Flush(); err != nil {
			t.Errorf("ResponseController.Flush failed: %v", err)
		}
		if flusher, ok := w.(http.Flusher); !ok {
			t.Errorf("ResponseWriter does not implement http.Flusher")
		} else {
			flusher.Flush()
		}
	}))

	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest(http.MethodGet, "/api/v1/payments/p1/events", nil))
	if !rr.Flushed {
		t.Fatalf("expected ResponseRecorder to be flushed")
	}
}

func TestStartConsumerSpanLinksParentTrace(t *testing.T) {
	shutdown, err := Init(context.Background(), Config{
		ServiceName: "notification",
		SampleRatio: 1.0,
	})
	if err != nil {
		t.Fatalf("Init error: %v", err)
	}
	defer func() { _ = shutdown(context.Background()) }()

	const (
		traceID      = "4bf92f3577b34da6a3ce929d0e0e4736"
		parentSpanID = "00f067aa0ba902b7"
	)
	ctx, span := StartConsumerSpan(context.Background(), "notification", "order.created", map[string]string{
		"traceparent": "00-" + traceID + "-" + parentSpanID + "-01",
	})
	defer span.End()

	if got := TraceIDFromContext(ctx); got != traceID {
		t.Fatalf("TraceIDFromContext = %q, want %q", got, traceID)
	}
	if got := SpanIDFromContext(ctx); got == "" || got == parentSpanID {
		t.Fatalf("SpanIDFromContext = %q, want new child span_id != %q", got, parentSpanID)
	}
}
