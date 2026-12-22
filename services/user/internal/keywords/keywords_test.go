package keywords

import (
	"context"
	"errors"
	"fmt"
	"net"
	"testing"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"

	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	"github.com/nexusmart/core/pkg/common/moderation"
)

type signer struct{}

func (signer) SignServiceToken(name string) (string, error) { return "token-for-" + name, nil }

type productServer struct {
	productv1.UnimplementedProductServiceServer
	keywords []*productv1.BannedKeyword
	failures int
	code     codes.Code
	calls    int
	auth     []string
}

func (p *productServer) ListBannedKeywords(ctx context.Context, req *productv1.ListBannedKeywordsRequest) (*productv1.ListBannedKeywordsResponse, error) {
	p.calls++
	md, _ := metadata.FromIncomingContext(ctx)
	p.auth = md.Get("authorization")
	if p.calls <= p.failures {
		return nil, status.Error(p.code, "down")
	}
	start := min(int((req.GetPage()-1)*req.GetPageSize()), len(p.keywords))
	end := min(start+int(req.GetPageSize()), len(p.keywords))
	return &productv1.ListBannedKeywordsResponse{Keywords: p.keywords[start:end], Total: int64(len(p.keywords))}, nil
}

func dial(t *testing.T, p *productServer) Client {
	t.Helper()
	lis, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	srv := grpc.NewServer()
	productv1.RegisterProductServiceServer(srv, p)
	go func() { _ = srv.Serve(lis) }()
	t.Cleanup(srv.Stop)
	conn, err := grpc.NewClient(lis.Addr().String(),
		grpc.WithTransportCredentials(insecure.NewCredentials()), grpc.WithDefaultServiceConfig(ServiceConfig))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = conn.Close() })
	return productv1.NewProductServiceClient(conn)
}

func keyword(i int, action productv1.BannedKeywordAction, active bool) *productv1.BannedKeyword {
	return &productv1.BannedKeyword{Id: fmt.Sprint(i), Term: fmt.Sprintf("cam %d", i), Action: action, IsActive: active}
}

func TestFetchAllReadsEveryPageWithServiceToken(t *testing.T) {
	p := &productServer{failures: 2, code: codes.Unavailable}
	for i := range 149 {
		p.keywords = append(p.keywords, keyword(i, productv1.BannedKeywordAction_BANNED_KEYWORD_ACTION_REVIEW, true))
	}
	p.keywords = append(p.keywords,
		keyword(149, productv1.BannedKeywordAction_BANNED_KEYWORD_ACTION_BLOCK, true),
		keyword(150, productv1.BannedKeywordAction_BANNED_KEYWORD_ACTION_BLOCK, false),
		keyword(151, productv1.BannedKeywordAction_BANNED_KEYWORD_ACTION_UNSPECIFIED, true))

	rules, err := fetchAll(context.Background(), dial(t, p), signer{})
	if err != nil {
		t.Fatalf("fetchAll after two transient failures: %v", err)
	}
	if len(rules) != 150 || rules[149].Action != moderation.ActionBlock {
		t.Fatalf("got %d rules, last %+v; want 150 active ones ending in a block rule", len(rules), rules[len(rules)-1])
	}
	if len(p.auth) != 1 || p.auth[0] != "Bearer token-for-user-service" {
		t.Fatalf("authorization = %v; want the user-service token", p.auth)
	}
}

func TestCacheReportsAnUnavailableListOnce(t *testing.T) {
	p := &productServer{failures: 100, code: codes.PermissionDenied}
	cache := NewCache(dial(t, p), signer{})
	for range 3 {
		if _, err := cache.Rules(context.Background()); err == nil {
			t.Fatal("Rules returned no error while the list is unavailable")
		}
	}
	if p.calls != 1 {
		t.Fatalf("product-service called %d times during the cooldown; want 1", p.calls)
	}
}

type endlessClient struct{ page []*productv1.BannedKeyword }

func (e endlessClient) ListBannedKeywords(context.Context, *productv1.ListBannedKeywordsRequest, ...grpc.CallOption) (*productv1.ListBannedKeywordsResponse, error) {
	if len(e.page) == 0 {
		return nil, errors.New("no page")
	}
	return &productv1.ListBannedKeywordsResponse{Keywords: e.page}, nil
}

func TestFetchAllRefusesACutOffList(t *testing.T) {
	full := make([]*productv1.BannedKeyword, pageSize)
	for i := range full {
		full[i] = keyword(i, productv1.BannedKeywordAction_BANNED_KEYWORD_ACTION_REVIEW, true)
	}
	if _, err := fetchAll(context.Background(), endlessClient{full}, signer{}); err == nil {
		t.Fatal("a list longer than maxPages must be an error, not a partial list")
	}
}
