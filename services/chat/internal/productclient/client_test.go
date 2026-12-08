package productclient

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	chatmetrics "github.com/nexusmart/core/services/chat/internal/metrics"
	"github.com/prometheus/client_golang/prometheus"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

type fakeProductServer struct {
	productv1.UnimplementedProductServiceServer
	mu             sync.Mutex
	keywords       []*productv1.BannedKeyword
	failCount      int
	alwaysFailErr  error
	calls          atomic.Int32
	lastCallerSvc  string
	seenPageCounts []int32
}

func (f *fakeProductServer) ListBannedKeywords(ctx context.Context, req *productv1.ListBannedKeywordsRequest) (*productv1.ListBannedKeywordsResponse, error) {
	f.calls.Add(1)
	claims, ok := auth.ClaimsFromContext(ctx)
	if !ok {
		return nil, status.Error(codes.Unauthenticated, "missing auth")
	}
	if claims.Service != InternalServiceName {
		return nil, status.Error(codes.PermissionDenied, "only chat-service allowed")
	}

	f.mu.Lock()
	defer f.mu.Unlock()
	f.lastCallerSvc = claims.Service
	f.seenPageCounts = append(f.seenPageCounts, req.GetPage())

	if f.alwaysFailErr != nil {
		return nil, f.alwaysFailErr
	}
	if f.failCount > 0 {
		f.failCount--
		return nil, status.Error(codes.Unavailable, "transient product outage")
	}

	page := req.GetPage()
	if page <= 0 {
		page = 1
	}
	pageSize := req.GetPageSize()
	if pageSize <= 0 {
		pageSize = 20
	}
	start := int((page - 1) * pageSize)
	if start >= len(f.keywords) {
		return &productv1.ListBannedKeywordsResponse{Total: int64(len(f.keywords))}, nil
	}
	end := start + int(pageSize)
	if end > len(f.keywords) {
		end = len(f.keywords)
	}
	return &productv1.ListBannedKeywordsResponse{
		Keywords: f.keywords[start:end],
		Total:    int64(len(f.keywords)),
	}, nil
}

func startFakeProductGRPC(t *testing.T, fake *fakeProductServer) (string, *auth.Manager) {
	t.Helper()
	userMgr, err := authtest.NewManager("chat-prod-test-user", time.Minute)
	if err != nil {
		t.Fatalf("NewManager(user): %v", err)
	}
	svcMgr, err := authtest.NewServiceManager(InternalServiceName, "chat-prod-test-svc", auth.ServiceTokenTTL)
	if err != nil {
		t.Fatalf("NewServiceManager: %v", err)
	}

	lis, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	srv := grpc.NewServer(grpc.UnaryInterceptor(auth.GRPCUnaryServerInterceptor(userMgr, svcMgr)))
	productv1.RegisterProductServiceServer(srv, fake)
	go func() { _ = srv.Serve(lis) }()
	t.Cleanup(func() {
		srv.Stop()
		_ = lis.Close()
	})
	return lis.Addr().String(), svcMgr
}

func gatherCounter(t *testing.T, reg *prometheus.Registry, metricName, labelName, labelVal string) float64 {
	t.Helper()
	fams, err := reg.Gather()
	if err != nil {
		t.Fatalf("gather metrics: %v", err)
	}
	for _, fam := range fams {
		if fam.GetName() != metricName {
			continue
		}
		for _, m := range fam.GetMetric() {
			for _, lp := range m.GetLabel() {
				if lp.GetName() == labelName && lp.GetValue() == labelVal {
					return m.GetCounter().GetValue()
				}
			}
		}
	}
	return 0
}

func TestClient_ServiceJWTAuthCacheTTLAndPagination(t *testing.T) {
	// Populate 105 keywords so page 1 (100) + page 2 (5) are both fetched.
	kws := make([]*productv1.BannedKeyword, 0, 105)
	for i := 0; i < 103; i++ {
		kws = append(kws, &productv1.BannedKeyword{
			Id:       fmt.Sprintf("kw-%03d", i),
			Term:     fmt.Sprintf("camtest%03d", i),
			Action:   productv1.BannedKeywordAction_BANNED_KEYWORD_ACTION_BLOCK,
			IsActive: true,
		})
	}
	kws = append(kws,
		&productv1.BannedKeyword{
			Id:       "kw-review",
			Term:     "hàng giả",
			Action:   productv1.BannedKeywordAction_BANNED_KEYWORD_ACTION_REVIEW,
			IsActive: true,
		},
		&productv1.BannedKeyword{
			Id:       "kw-inactive",
			Term:     "khuyến mãi",
			Action:   productv1.BannedKeywordAction_BANNED_KEYWORD_ACTION_BLOCK,
			IsActive: false,
		},
	)

	fake := &fakeProductServer{keywords: kws}
	addr, svcMgr := startFakeProductGRPC(t, fake)

	client, err := New(addr, "chat-test", svcMgr, 5*time.Minute)
	if err != nil {
		t.Fatalf("New productclient: %v", err)
	}
	t.Cleanup(func() { _ = client.Close() })

	now := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)
	client.nowFn = func() time.Time { return now }

	ctx := context.Background()

	// 1. First call fetches both pages with chat-service EdDSA JWT; page-2 keyword 'hàng giả' is REVIEW -> reviewMatch=true, blocked=false.
	blocked, reviewMatch, err := client.CheckBannedKeyword(ctx, "Shop bán hang gia giá rẻ")
	if err != nil || blocked || !reviewMatch {
		t.Fatalf("expected page-2 REVIEW keyword 'hàng giả' -> blocked=false, reviewMatch=true; got blocked=%v reviewMatch=%v err=%v", blocked, reviewMatch, err)
	}
	if fake.calls.Load() != 2 {
		t.Fatalf("expected 2 paginated RPCs for 105 keywords, got %d", fake.calls.Load())
	}
	fake.mu.Lock()
	callerSvc := fake.lastCallerSvc
	fake.mu.Unlock()
	if callerSvc != InternalServiceName {
		t.Fatalf("caller service = %q, want %q", callerSvc, InternalServiceName)
	}

	// 2. Inactive keyword is ignored; cached BLOCK keyword blocks; mixed BLOCK+REVIEW resolves to blocked=true (0 extra RPCs).
	blocked, reviewMatch, err = client.CheckBannedKeyword(ctx, "Chương trình khuyến mãi hôm nay")
	if err != nil || blocked || reviewMatch {
		t.Fatalf("inactive keyword must not match: blocked=%v reviewMatch=%v err=%v", blocked, reviewMatch, err)
	}
	blocked, _, err = client.CheckBannedKeyword(ctx, "Hỏi về camtest042 ạ")
	if err != nil || !blocked {
		t.Fatalf("cached BLOCK keyword from page 1 must block: blocked=%v err=%v", blocked, err)
	}
	blocked, reviewMatch, err = client.CheckBannedKeyword(ctx, "Bán hàng giả kèm camtest042")
	if err != nil || !blocked || reviewMatch {
		t.Fatalf("message matching both REVIEW and BLOCK must return blocked=true, reviewMatch=false; got blocked=%v reviewMatch=%v err=%v", blocked, reviewMatch, err)
	}
	if fake.calls.Load() != 2 {
		t.Fatalf("cache hit must not call product again within TTL, calls=%d", fake.calls.Load())
	}

	// 3. Advance past TTL -> refreshes from product and picks up updated rules (verified with E9 evasion "m.a t.u.y").
	fake.mu.Lock()
	fake.keywords = []*productv1.BannedKeyword{
		{Id: "kw-new", Term: "ma túy", Action: productv1.BannedKeywordAction_BANNED_KEYWORD_ACTION_BLOCK, IsActive: true},
	}
	fake.mu.Unlock()
	now = now.Add(6 * time.Minute)

	blocked, reviewMatch, err = client.CheckBannedKeyword(ctx, "Bán hàng giả")
	if err != nil || blocked || reviewMatch {
		t.Fatalf("removed keyword should no longer match after TTL refresh: blocked=%v reviewMatch=%v err=%v", blocked, reviewMatch, err)
	}
	blocked, _, err = client.CheckBannedKeyword(ctx, "Bán m.a t.u.y giá rẻ")
	if err != nil || !blocked {
		t.Fatalf("new BLOCK keyword after TTL refresh must block: blocked=%v err=%v", blocked, err)
	}
	if fake.calls.Load() != 3 {
		t.Fatalf("expected exactly 1 refresh RPC after TTL expiry, total calls=%d", fake.calls.Load())
	}
}

func TestClient_StaleCachePreservedOnRefreshError(t *testing.T) {
	fake := &fakeProductServer{
		keywords: []*productv1.BannedKeyword{
			{Id: "kw-block", Term: "ma túy", Action: productv1.BannedKeywordAction_BANNED_KEYWORD_ACTION_BLOCK, IsActive: true},
			{Id: "kw-review", Term: "hàng giả", Action: productv1.BannedKeywordAction_BANNED_KEYWORD_ACTION_REVIEW, IsActive: true},
		},
	}
	addr, svcMgr := startFakeProductGRPC(t, fake)

	reg := prometheus.NewRegistry()
	cm := chatmetrics.New(reg)
	var logBuf bytes.Buffer
	log := slog.New(slog.NewJSONHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelWarn}))

	client, err := New(addr, "chat-test", svcMgr, 5*time.Minute, WithLogger(log), WithMetrics(cm))
	if err != nil {
		t.Fatalf("New productclient: %v", err)
	}
	t.Cleanup(func() { _ = client.Close() })

	now := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)
	client.nowFn = func() time.Time { return now }
	client.maxAttempts = 1
	client.retryCooldown = 15 * time.Second

	ctx := context.Background()

	// Warm the cache.
	blocked, _, err := client.CheckBannedKeyword(ctx, "Bán ma túy")
	if err != nil || !blocked {
		t.Fatalf("initial cache warm failed: blocked=%v err=%v", blocked, err)
	}
	if fake.calls.Load() != 1 {
		t.Fatalf("expected 1 initial RPC, got %d", fake.calls.Load())
	}

	// Expire TTL and take product down.
	now = now.Add(6 * time.Minute)
	fake.mu.Lock()
	fake.alwaysFailErr = status.Error(codes.Unavailable, "product down")
	fake.mu.Unlock()

	callsBeforeOutage := fake.calls.Load()

	// 1st call after TTL expiry: tries refresh once, logs Warn + metric, and STILL enforces stale BLOCK rule.
	blocked, reviewMatch, err := client.CheckBannedKeyword(ctx, "Bán ma túy")
	if err != nil || !blocked || reviewMatch {
		t.Fatalf("stale cache must still block BLOCK keyword on refresh error: blocked=%v reviewMatch=%v err=%v", blocked, reviewMatch, err)
	}
	if !strings.Contains(logBuf.String(), "continuing with cached rules") {
		t.Fatalf("expected Warn log on stale refresh fallback, got %s", logBuf.String())
	}
	if got := gatherCounter(t, reg, "chat_banned_keyword_checks_total", "result", "stale_refresh_error"); got != 1 {
		t.Fatalf("stale_refresh_error metric = %v, want 1", got)
	}

	// Subsequent calls within the 15s retryCooldown window must still enforce stale rules without calling product.
	now = now.Add(5 * time.Second)
	blocked, _, err = client.CheckBannedKeyword(ctx, "m.a t.u.y")
	if err != nil || !blocked {
		t.Fatalf("2nd call within retryCooldown must still block stale BLOCK rule: blocked=%v err=%v", blocked, err)
	}
	blocked, reviewMatch, err = client.CheckBannedKeyword(ctx, "hàng giả")
	if err != nil || blocked || !reviewMatch {
		t.Fatalf("3rd call within retryCooldown must still match stale REVIEW rule: blocked=%v reviewMatch=%v err=%v", blocked, reviewMatch, err)
	}
	if got := fake.calls.Load() - callsBeforeOutage; got != 1 {
		t.Fatalf("product should be called exactly 1 time during retry window, got %d", got)
	}

	// After retryCooldown elapses and product recovers, next call refreshes cleanly with new rules.
	now = now.Add(11 * time.Second)
	fake.mu.Lock()
	fake.alwaysFailErr = nil
	fake.keywords = []*productv1.BannedKeyword{
		{Id: "kw-new", Term: "vũ khí", Action: productv1.BannedKeywordAction_BANNED_KEYWORD_ACTION_BLOCK, IsActive: true},
	}
	fake.mu.Unlock()

	blocked, _, err = client.CheckBannedKeyword(ctx, "Bán vũ khí")
	if err != nil || !blocked {
		t.Fatalf("after retryCooldown recovery must load new BLOCK rule: blocked=%v err=%v", blocked, err)
	}
	blocked, _, err = client.CheckBannedKeyword(ctx, "Bán ma túy")
	if err != nil || blocked {
		t.Fatalf("removed rule must no longer block after recovery refresh: blocked=%v err=%v", blocked, err)
	}
}

func TestClient_ColdStartErrorCachedDuringRetryWindow(t *testing.T) {
	fake := &fakeProductServer{
		alwaysFailErr: status.Error(codes.Unavailable, "product down at cold start"),
	}
	addr, svcMgr := startFakeProductGRPC(t, fake)

	client, err := New(addr, "chat-test", svcMgr, 5*time.Minute)
	if err != nil {
		t.Fatalf("New productclient: %v", err)
	}
	t.Cleanup(func() { _ = client.Close() })

	now := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)
	client.nowFn = func() time.Time { return now }
	client.maxAttempts = 1
	client.retryCooldown = 15 * time.Second

	ctx := context.Background()

	// 1st call on empty cache hits product, fails, and caches the error for retryCooldown.
	blocked, reviewMatch, err := client.CheckBannedKeyword(ctx, "Bán hàng giả")
	if err == nil || blocked || reviewMatch {
		t.Fatalf("cold-start failure must return error (fail-open): blocked=%v reviewMatch=%v err=%v", blocked, reviewMatch, err)
	}
	callsAfterFirst := fake.calls.Load()
	if callsAfterFirst != 1 {
		t.Fatalf("expected 1 RPC on first cold-start failure, got %d", callsAfterFirst)
	}

	// 2nd and 3rd calls within retryCooldown return cached error immediately without calling product.
	now = now.Add(5 * time.Second)
	for i := 2; i <= 3; i++ {
		if _, _, err := client.CheckBannedKeyword(ctx, "tin nhắn khác"); err == nil {
			t.Fatalf("call %d within negative-cache window must return error immediately", i)
		}
	}
	if fake.calls.Load() != callsAfterFirst {
		t.Fatalf("calls within retryCooldown must not hit product: want %d, got %d", callsAfterFirst, fake.calls.Load())
	}

	// After retryCooldown elapses and product recovers, next call fetches rules and enforces them.
	now = now.Add(11 * time.Second)
	fake.mu.Lock()
	fake.alwaysFailErr = nil
	fake.keywords = []*productv1.BannedKeyword{
		{Id: "kw-1", Term: "hàng giả", Action: productv1.BannedKeywordAction_BANNED_KEYWORD_ACTION_BLOCK, IsActive: true},
	}
	fake.mu.Unlock()

	blocked, _, err = client.CheckBannedKeyword(ctx, "Bán hàng giả")
	if err != nil || !blocked {
		t.Fatalf("expected recovery after retryCooldown: blocked=%v err=%v", blocked, err)
	}
}

func TestClient_RetryBackoffAndCircuitBreaker(t *testing.T) {
	// 1. Transient Unavailable retries with backoff and succeeds.
	fakeTransient := &fakeProductServer{
		keywords: []*productv1.BannedKeyword{
			{Id: "kw-1", Term: "hàng giả", Action: productv1.BannedKeywordAction_BANNED_KEYWORD_ACTION_BLOCK, IsActive: true},
		},
		failCount: 1,
	}
	addr1, svcMgr1 := startFakeProductGRPC(t, fakeTransient)
	client1, err := New(addr1, "chat-test", svcMgr1, 1*time.Minute)
	if err != nil {
		t.Fatalf("New productclient: %v", err)
	}
	t.Cleanup(func() { _ = client1.Close() })
	client1.baseBackoff = 5 * time.Millisecond

	blocked, _, err := client1.CheckBannedKeyword(context.Background(), "hàng giả")
	if err != nil || !blocked {
		t.Fatalf("transient retry should succeed: blocked=%v err=%v", blocked, err)
	}
	if fakeTransient.calls.Load() != 2 {
		t.Fatalf("expected 2 attempts on 1 transient error, got %d", fakeTransient.calls.Load())
	}

	// 2. Repeated cold-start failures across retry windows open the circuit breaker until cooldown elapses.
	fakeDown := &fakeProductServer{
		alwaysFailErr: status.Error(codes.Unavailable, "product down"),
	}
	addr2, svcMgr2 := startFakeProductGRPC(t, fakeDown)
	client2, err := New(addr2, "chat-test", svcMgr2, 1*time.Minute)
	if err != nil {
		t.Fatalf("New productclient(down): %v", err)
	}
	t.Cleanup(func() { _ = client2.Close() })

	now := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)
	client2.nowFn = func() time.Time { return now }
	client2.baseBackoff = 1 * time.Millisecond
	client2.maxAttempts = 1
	client2.maxFailures = 2
	client2.retryCooldown = 5 * time.Second
	client2.cooldown = 30 * time.Second

	// Failure 1 at t0, Failure 2 at t0+6s -> trips breaker for 30s.
	if _, _, err := client2.CheckBannedKeyword(context.Background(), "hello"); err == nil {
		t.Fatal("expected error on failure 1")
	}
	now = now.Add(6 * time.Second)
	if _, _, err := client2.CheckBannedKeyword(context.Background(), "hello"); err == nil {
		t.Fatal("expected error on failure 2")
	}

	// Past retryCooldown (6s) but inside breaker cooldown (30s) -> returns ErrCircuitOpen with 0 RPCs.
	now = now.Add(6 * time.Second)
	callsBeforeOpen := fakeDown.calls.Load()
	_, _, err = client2.CheckBannedKeyword(context.Background(), "hello")
	if !errors.Is(err, ErrCircuitOpen) {
		t.Fatalf("expected ErrCircuitOpen after %d failures, got %v", client2.maxFailures, err)
	}
	if fakeDown.calls.Load() != callsBeforeOpen {
		t.Fatalf("open circuit must not call product gRPC: before=%d after=%d", callsBeforeOpen, fakeDown.calls.Load())
	}

	// After breaker cooldown elapses and product recovers, next call succeeds.
	now = now.Add(31 * time.Second)
	fakeDown.mu.Lock()
	fakeDown.alwaysFailErr = nil
	fakeDown.keywords = []*productv1.BannedKeyword{
		{Id: "kw-1", Term: "hàng giả", Action: productv1.BannedKeywordAction_BANNED_KEYWORD_ACTION_BLOCK, IsActive: true},
	}
	fakeDown.mu.Unlock()

	blocked, _, err = client2.CheckBannedKeyword(context.Background(), "Bán hàng giả")
	if err != nil || !blocked {
		t.Fatalf("expected recovery after circuit cooldown: blocked=%v err=%v", blocked, err)
	}
}
