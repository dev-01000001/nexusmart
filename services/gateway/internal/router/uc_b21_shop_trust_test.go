package router

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/pkg/common/logger"
	"github.com/nexusmart/core/services/gateway/internal/clients"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"
)

type ucb21UserClient struct {
	userv1.UserServiceClient
	shops   map[string]*userv1.Shop
	pubShop *userv1.PublicShop
}

func (u *ucb21UserClient) GetShop(_ context.Context, in *userv1.GetShopRequest, _ ...grpc.CallOption) (*userv1.GetShopResponse, error) {
	sh, ok := u.shops[in.GetShopId()]
	if !ok {
		return nil, status.Error(codes.NotFound, "shop not found")
	}
	return &userv1.GetShopResponse{Shop: sh}, nil
}

func (u *ucb21UserClient) GetSiteByHost(_ context.Context, in *userv1.GetSiteByHostRequest, _ ...grpc.CallOption) (*userv1.GetSiteByHostResponse, error) {
	if in.GetHost() != "trust-demo.nexusmart.localhost" {
		return nil, status.Error(codes.NotFound, "site not found")
	}
	return &userv1.GetSiteByHostResponse{
		Site: &userv1.Site{
			Id:          "site-trust-1",
			ShopId:      u.pubShop.GetId(),
			ShopName:    u.pubShop.GetName(),
			Subdomain:   "trust-demo",
			PrimaryHost: "trust-demo.nexusmart.localhost",
			Status:      userv1.SiteStatus_SITE_STATUS_PUBLISHED,
			ConfigJson:  `{}`,
		},
		Shop: u.pubShop,
	}, nil
}

func (u *ucb21UserClient) GetSiteByShop(_ context.Context, in *userv1.GetSiteByShopRequest, _ ...grpc.CallOption) (*userv1.GetSiteByShopResponse, error) {
	if in.GetShopId() != u.pubShop.GetId() {
		return nil, status.Error(codes.NotFound, "site not found")
	}
	return &userv1.GetSiteByShopResponse{
		Site: &userv1.Site{
			Id:          "site-trust-1",
			ShopId:      u.pubShop.GetId(),
			ShopName:    u.pubShop.GetName(),
			Subdomain:   "trust-demo",
			PrimaryHost: "trust-demo.nexusmart.localhost",
			Status:      userv1.SiteStatus_SITE_STATUS_PUBLISHED,
			ConfigJson:  `{}`,
		},
		Shop: u.pubShop,
	}, nil
}

type ucb21ProductClient struct {
	productv1.ProductServiceClient
	summaries map[string]*productv1.GetShopRatingSummaryResponse
	calls     []string
}

func (p *ucb21ProductClient) GetShopRatingSummary(_ context.Context, in *productv1.GetShopRatingSummaryRequest, _ ...grpc.CallOption) (*productv1.GetShopRatingSummaryResponse, error) {
	p.calls = append(p.calls, in.GetShopId())
	if resp, ok := p.summaries[in.GetShopId()]; ok {
		return resp, nil
	}
	return &productv1.GetShopRatingSummaryResponse{RatingAvgX100: 0, RatingCount: 0}, nil
}

func TestUCB21_GatewayShopRatingSummaryAndPublicShopCreatedAt(t *testing.T) {
	authMgr, err := authtest.NewManager("ucb21-gateway-secret", 15*time.Minute)
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	joinedAt := time.Date(2025, 3, 15, 8, 30, 0, 0, time.UTC)

	userCli := &ucb21UserClient{
		shops: map[string]*userv1.Shop{
			"shop-active-rated": {
				Id:        "shop-active-rated",
				Name:      "Rated Shop",
				Slug:      "rated-shop",
				Status:    userv1.ShopStatus_SHOP_STATUS_ACTIVE,
				CreatedAt: timestamppb.New(joinedAt),
			},
			"shop-active-zero": {
				Id:        "shop-active-zero",
				Name:      "Zero Shop",
				Slug:      "zero-shop",
				Status:    userv1.ShopStatus_SHOP_STATUS_ACTIVE,
				CreatedAt: timestamppb.New(joinedAt),
			},
			"shop-pending": {
				Id:     "shop-pending",
				Name:   "Pending Shop",
				Status: userv1.ShopStatus_SHOP_STATUS_PENDING,
			},
			"shop-suspended": {
				Id:     "shop-suspended",
				Name:   "Suspended Shop",
				Status: userv1.ShopStatus_SHOP_STATUS_SUSPENDED,
			},
		},
		pubShop: &userv1.PublicShop{
			Id:          "shop-active-rated",
			Name:        "Rated Shop",
			Description: "Public trust shop",
			Status:      userv1.ShopStatus_SHOP_STATUS_ACTIVE,
			CreatedAt:   timestamppb.New(joinedAt),
		},
	}
	prodCli := &ucb21ProductClient{
		summaries: map[string]*productv1.GetShopRatingSummaryResponse{
			"shop-active-rated": {RatingAvgX100: 463, RatingCount: 128},
			"shop-active-zero":  {RatingAvgX100: 0, RatingCount: 0},
		},
	}

	h := New(Dependencies{
		ServiceName: "gateway-ucb21",
		AuthManager: authMgr,
		Clients: &clients.Clients{
			User:    userCli,
			Product: prodCli,
			Timeout: 5 * time.Second,
		},
		Logger: logger.New("gateway-ucb21", logger.WithWriter(io.Discard)),
	})

	doGet := func(path string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodGet, path, nil)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	t.Run("ActiveShopWithReviews_Returns200ExactJSON", func(t *testing.T) {
		rec := doGet("/api/v1/shops/shop-active-rated/rating-summary")
		if rec.Code != http.StatusOK {
			t.Fatalf("want 200, got %d body=%s", rec.Code, rec.Body.String())
		}
		var body map[string]any
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatalf("unmarshal: %v", err)
		}
		if body["rating_avg_x100"] != float64(463) || body["rating_count"] != float64(128) {
			t.Fatalf("unexpected body: %s", rec.Body.String())
		}
	})

	t.Run("ActiveShopZeroReviews_Returns200WithZeroFields", func(t *testing.T) {
		rec := doGet("/api/v1/shops/shop-active-zero/rating-summary")
		if rec.Code != http.StatusOK {
			t.Fatalf("want 200, got %d body=%s", rec.Code, rec.Body.String())
		}
		var body map[string]any
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatalf("unmarshal: %v", err)
		}
		avgVal, hasAvg := body["rating_avg_x100"]
		cntVal, hasCnt := body["rating_count"]
		if !hasAvg || !hasCnt || avgVal != float64(0) || cntVal != float64(0) {
			t.Fatalf("zero rating summary must include explicit 0 fields, got %s", rec.Body.String())
		}
	})

	t.Run("MissingOrNonActiveShop_Returns404WithoutCallingProduct", func(t *testing.T) {
		beforeCalls := len(prodCli.calls)
		for _, id := range []string{"shop-missing", "shop-pending", "shop-suspended"} {
			rec := doGet("/api/v1/shops/" + id + "/rating-summary")
			if rec.Code != http.StatusNotFound {
				t.Fatalf("shop %s: want 404, got %d body=%s", id, rec.Code, rec.Body.String())
			}
		}
		if len(prodCli.calls) != beforeCalls {
			t.Fatalf("ProductService.GetShopRatingSummary must not be called for non-active/missing shops, got %d extra calls", len(prodCli.calls)-beforeCalls)
		}
	})

	t.Run("SiteByHostAndByShop_IncludePublicShopCreatedAtRFC3339", func(t *testing.T) {
		wantRFC3339 := joinedAt.Format(time.RFC3339)
		for _, path := range []string{
			"/api/v1/sites/by-host?host=trust-demo.nexusmart.localhost",
			"/api/v1/sites/by-shop/shop-active-rated",
		} {
			rec := doGet(path)
			if rec.Code != http.StatusOK {
				t.Fatalf("GET %s: want 200, got %d body=%s", path, rec.Code, rec.Body.String())
			}
			var payload struct {
				Shop map[string]any `json:"shop"`
			}
			if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
				t.Fatalf("GET %s unmarshal: %v", path, err)
			}
			if got := payload.Shop["created_at"]; got != wantRFC3339 {
				t.Fatalf("GET %s shop.created_at = %v, want %q", path, got, wantRFC3339)
			}
			for _, forbidden := range []string{"owner_user_id", "contact_phone", "business_license_doc", "kyc_doc_keys"} {
				if _, leaked := payload.Shop[forbidden]; leaked {
					t.Fatalf("GET %s leaked private field %q", path, forbidden)
				}
			}
		}
	})
}
