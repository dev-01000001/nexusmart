package grpcserver

import (
	"bytes"
	"context"
	"encoding/json"
	"log/slog"
	"net"
	"strings"
	"testing"
	"time"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/pkg/common/logger"
	"github.com/nexusmart/core/services/order/internal/clients"
	"github.com/nexusmart/core/services/order/internal/config"
	"github.com/nexusmart/core/services/order/internal/db"
	"github.com/nexusmart/core/services/order/internal/service"
	"github.com/nexusmart/core/services/order/internal/store"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
	"google.golang.org/grpc/test/bufconn"
)

type loggedGRPCRecord struct {
	Level  string `json:"level"`
	Msg    string `json:"msg"`
	Method string `json:"method"`
	Code   string `json:"code"`
}

func parseLoggedRecords(t *testing.T, raw string) []loggedGRPCRecord {
	t.Helper()
	var out []loggedGRPCRecord
	for _, line := range strings.Split(strings.TrimSpace(raw), "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		var rec loggedGRPCRecord
		if err := json.Unmarshal([]byte(line), &rec); err != nil {
			t.Fatalf("unmarshal log line %q: %v", line, err)
		}
		out = append(out, rec)
	}
	return out
}

func startBufconnServerWithLogging(t *testing.T, level slog.Level) (orderv1.OrderServiceClient, *store.MemoryStore, *bytes.Buffer, context.Context) {
	t.Helper()
	st := store.NewMemoryStore()
	cfg := config.Config{
		ServiceName:     "order",
		GRPCCallTimeout: 5 * time.Second,
	}
	var buf bytes.Buffer
	log := logger.New("order", logger.WithWriter(&buf), logger.WithLevel(level))
	svc := service.NewOrderService(cfg, st, &clients.Bundle{}, log)

	userMgr, err := authtest.NewManager("grpc-log-user-secret", 15*time.Minute)
	if err != nil {
		t.Fatalf("NewManager user: %v", err)
	}
	svcMgr, err := authtest.NewServiceManager("payment-service", "grpc-log-svc-secret", auth.ServiceTokenTTL)
	if err != nil {
		t.Fatalf("NewManager svc: %v", err)
	}

	lis := bufconn.Listen(1 << 20)
	gs := grpc.NewServer(grpc.ChainUnaryInterceptor(
		UnaryLoggingInterceptor(log),
		auth.GRPCUnaryServerInterceptor(userMgr, svcMgr),
	))
	orderv1.RegisterOrderServiceServer(gs, New(svc))
	go func() { _ = gs.Serve(lis) }()
	t.Cleanup(gs.Stop)

	conn, err := grpc.NewClient(
		"passthrough:///bufnet",
		grpc.WithContextDialer(func(ctx context.Context, _ string) (net.Conn, error) { return lis.DialContext(ctx) }),
		grpc.WithTransportCredentials(insecure.NewCredentials()),
	)
	if err != nil {
		t.Fatalf("dial bufconn: %v", err)
	}
	t.Cleanup(func() { _ = conn.Close() })

	buyerTok, _, _, err := userMgr.SignAccessToken("buyer-1", "buyer", "")
	if err != nil {
		t.Fatalf("sign buyer token: %v", err)
	}
	buyerCtx := metadata.NewOutgoingContext(context.Background(), metadata.Pairs("authorization", "Bearer "+buyerTok))
	return orderv1.NewOrderServiceClient(conn), st, &buf, buyerCtx
}

func TestT2_L26_GetReturnRequestNotFoundDowngradedToDebug(t *testing.T) {
	t.Run("InfoLevel_SuppressesGetReturnRequestNotFoundWarnWhilePreservingReturnAndOtherLogs", func(t *testing.T) {
		client, st, buf, buyerCtx := startBufconnServerWithLogging(t, slog.LevelInfo)
		now := time.Now().UTC()
		st.SeedReturnRequestForTest(db.ReturnRequest{
			ID: "rr-existing", OrderID: "ord-with-return", BuyerID: "buyer-1", ShopID: "shop-1",
			Status: "PENDING", CreatedAt: now, UpdatedAt: now,
		})

		// 1. Order without return request -> still returns NotFound, MUST NOT log WARN at INFO level.
		if _, err := client.GetReturnRequest(buyerCtx, &orderv1.GetReturnRequestRequest{OrderId: "ord-without-return"}); status.Code(err) != codes.NotFound {
			t.Fatalf("GetReturnRequest(missing) err = %v, want NotFound", err)
		}
		if recs := parseLoggedRecords(t, buf.String()); len(recs) != 0 {
			t.Fatalf("expected 0 log lines at INFO level for GetReturnRequest NotFound, got %+v", recs)
		}

		// 2. GetReturnRequest InvalidArgument still logs WARN.
		buf.Reset()
		if _, err := client.GetReturnRequest(buyerCtx, &orderv1.GetReturnRequestRequest{}); status.Code(err) != codes.InvalidArgument {
			t.Fatalf("GetReturnRequest(empty) err = %v, want InvalidArgument", err)
		}
		recs := parseLoggedRecords(t, buf.String())
		if len(recs) != 1 || recs[0].Level != "WARN" || recs[0].Code != codes.InvalidArgument.String() {
			t.Fatalf("expected WARN for GetReturnRequest InvalidArgument, got %+v", recs)
		}

		// 3. GetOrder NotFound still logs WARN.
		buf.Reset()
		if _, err := client.GetOrder(buyerCtx, &orderv1.GetOrderRequest{OrderId: "ord-missing"}); status.Code(err) != codes.NotFound {
			t.Fatalf("GetOrder(missing) err = %v, want NotFound", err)
		}
		recs = parseLoggedRecords(t, buf.String())
		if len(recs) != 1 || recs[0].Level != "WARN" || recs[0].Code != codes.NotFound.String() {
			t.Fatalf("expected WARN for GetOrder NotFound, got %+v", recs)
		}

		// 4. GetReturnRequest OK still logs INFO.
		buf.Reset()
		if resp, err := client.GetReturnRequest(buyerCtx, &orderv1.GetReturnRequestRequest{OrderId: "ord-with-return"}); err != nil || resp.GetReturnRequest().GetId() != "rr-existing" {
			t.Fatalf("GetReturnRequest(existing) = (%+v, %v), want rr-existing", resp, err)
		}
		recs = parseLoggedRecords(t, buf.String())
		if len(recs) != 1 || recs[0].Level != "INFO" || recs[0].Code != codes.OK.String() {
			t.Fatalf("expected INFO for GetReturnRequest OK, got %+v", recs)
		}
	})

	t.Run("DebugLevel_LogsGetReturnRequestNotFoundAtDebug", func(t *testing.T) {
		client, _, buf, buyerCtx := startBufconnServerWithLogging(t, slog.LevelDebug)

		if _, err := client.GetReturnRequest(buyerCtx, &orderv1.GetReturnRequestRequest{OrderId: "ord-without-return"}); status.Code(err) != codes.NotFound {
			t.Fatalf("GetReturnRequest(missing) err = %v, want NotFound", err)
		}
		recs := parseLoggedRecords(t, buf.String())
		if len(recs) != 1 {
			t.Fatalf("expected 1 DEBUG log line for GetReturnRequest NotFound, got %+v", recs)
		}
		if recs[0].Level != "DEBUG" || recs[0].Method != orderv1.OrderService_GetReturnRequest_FullMethodName || recs[0].Code != codes.NotFound.String() {
			t.Fatalf("expected DEBUG log for GetReturnRequest NotFound, got %+v", recs[0])
		}
	})
}
