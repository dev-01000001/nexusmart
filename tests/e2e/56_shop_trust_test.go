package e2e

import (
	"context"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"
)

type ucb21ShopRatingSummaryResponse struct {
	RatingAvgX100 int32 `json:"rating_avg_x100"`
	RatingCount   int64 `json:"rating_count"`
}

// TestE2E_UCB21_ShopTrustMetrics verifies UC-B21 using self-created E2E data (no seed dependency):
//   - Public shop endpoints (GET /api/v1/shops/{id}, GET /api/v1/sites/by-host, GET /api/v1/sites/by-shop/{id})
//     expose shop.created_at in RFC3339 format without leaking private shop fields.
//   - Public GET /api/v1/shops/{id}/rating-summary (no JWT) returns 0/0 before reviews, then the exact
//     weighted rating_avg_x100 and rating_count across multiple products after buyer reviews.
//   - Missing or non-ACTIVE (PENDING) shops return 404 on /rating-summary.
func TestE2E_UCB21_ShopTrustMetrics(t *testing.T) {
	env := getEnv()
	registerRateLimitResetCleanup(t, env)
	adminTok := env.adminLogin(t)

	cat := env.ensureCategory(t)
	seller := env.createApprovedSeller(t, "ucb21-trust")
	buyer := env.ensureVerifiedBuyer(t)
	if buyer.AddressID == "" {
		env.addAddress(t, buyer)
	}
	buyerAddr := AddressDTO{ID: buyer.AddressID}

	// Publish a site for this seller so GET /api/v1/sites/by-host and /by-shop can be verified.
	sub := fmt.Sprintf("e2e-ucb21-%s-%d", env.runID, env.nextSeq())
	siteHost := strings.ToLower(sub + "." + env.cfg.SiteRootDomain)
	baseCfgV2 := w2FetchBaseSiteTemplateV2(t, env)
	setConfigThemeField(t, baseCfgV2, "brand_name", "Trust Shop "+env.runID)
	draftResp := env.mustDoJSON(t, http.MethodPut, "/api/v1/seller/site/draft", seller.AccessToken, nil, map[string]any{
		"subdomain": sub,
		"config":    baseCfgV2,
	}, http.StatusOK)
	var draftSite SellerSiteResponse
	if err := DecodeJSON(draftResp, &draftSite); err != nil || draftSite.Site.ID == "" {
		t.Fatalf("decode site draft: err=%v body=%s", err, string(draftResp.Body))
	}
	siteID := draftSite.Site.ID
	t.Cleanup(func() {
		cleanCtx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		cleanTok, err := env.adminTokenCtx(cleanCtx)
		if err != nil {
			cleanTok = adminTok
		}
		_, _ = env.client.DoJSON(cleanCtx, http.MethodPost,
			"/api/v1/admin/sites/"+url.PathEscape(siteID)+"/suspend",
			cleanTok, nil, map[string]any{
				"suspend": true,
				"reason":  "e2e ucb21 shop trust test cleanup",
			})
	})
	env.mustDoJSON(t, http.MethodPost, "/api/v1/seller/site/publish", seller.AccessToken, nil, map[string]any{
		"note": "ucb21 shop trust verification",
	}, http.StatusOK)

	// 1. Verify created_at (RFC3339) on public shop and public site endpoints.
	parseShopCreatedAt := func(label, path string) time.Time {
		t.Helper()
		resp := env.mustDoJSON(t, http.MethodGet, path, "", nil, nil, http.StatusOK)
		var out struct {
			Shop map[string]any `json:"shop"`
		}
		if err := DecodeJSON(resp, &out); err != nil {
			t.Fatalf("%s decode: %v (body=%s)", label, err, string(resp.Body))
		}
		rawCreated, _ := out.Shop["created_at"].(string)
		if strings.TrimSpace(rawCreated) == "" {
			t.Fatalf("%s: shop.created_at missing/empty in %s", label, string(resp.Body))
		}
		ts, err := time.Parse(time.RFC3339, rawCreated)
		if err != nil {
			t.Fatalf("%s: shop.created_at=%q not valid RFC3339: %v", label, rawCreated, err)
		}
		for _, privateField := range []string{"owner_user_id", "contact_phone", "business_license_doc", "kyc_doc_keys"} {
			if _, leaked := out.Shop[privateField]; leaked {
				t.Fatalf("%s: leaked private field %q", label, privateField)
			}
		}
		return ts
	}

	shopCreatedAt := parseShopCreatedAt("public_get_shop", "/api/v1/shops/"+url.PathEscape(seller.ShopID))
	siteHostCreatedAt := parseShopCreatedAt("site_by_host", "/api/v1/sites/by-host?host="+url.QueryEscape(siteHost))
	siteShopCreatedAt := parseShopCreatedAt("site_by_shop", "/api/v1/sites/by-shop/"+url.PathEscape(seller.ShopID))
	if !siteHostCreatedAt.Equal(shopCreatedAt) || !siteShopCreatedAt.Equal(shopCreatedAt) {
		t.Fatalf("site PublicShop.created_at mismatch: shop=%v by_host=%v by_shop=%v",
			shopCreatedAt, siteHostCreatedAt, siteShopCreatedAt)
	}

	// 2. Public rating-summary before any reviews -> 0 / 0.
	ratingPath := "/api/v1/shops/" + url.PathEscape(seller.ShopID) + "/rating-summary"
	zeroResp := env.mustDoJSON(t, http.MethodGet, ratingPath, "", nil, nil, http.StatusOK)
	var zeroSummary ucb21ShopRatingSummaryResponse
	if err := DecodeJSON(zeroResp, &zeroSummary); err != nil {
		t.Fatalf("decode zero rating summary: %v (body=%s)", err, string(zeroResp.Body))
	}
	if zeroSummary.RatingAvgX100 != 0 || zeroSummary.RatingCount != 0 {
		t.Fatalf("before reviews: got %+v, want {0 0}", zeroSummary)
	}

	// 3. Create 2 products, deliver 2 orders, submit 5-star and 4-star reviews -> weighted avg 450, count 2.
	_, sku1 := env.createApprovedProduct(t, seller, cat.ID, "UCB21 Prod A "+env.runID, 120000, 10, 300)
	_, sku2 := env.createApprovedProduct(t, seller, cat.ID, "UCB21 Prod B "+env.runID, 140000, 10, 300)

	submitReview := func(sku SKUDTO, rating int, comment string) {
		t.Helper()
		delivered := w3b41PlaceShipAndDeliverCOD(t, env, buyer, buyerAddr, seller, sku)
		if len(delivered.Items) == 0 {
			t.Fatalf("delivered order %s has no items", delivered.ID)
		}
		env.mustDoJSON(t, http.MethodPost, fmt.Sprintf("/api/v1/orders/%s/confirm-received", url.PathEscape(delivered.ID)),
			buyer.AccessToken, nil, nil, http.StatusOK)
		env.mustDoJSON(t, http.MethodPost, fmt.Sprintf("/api/v1/orders/%s/reviews", url.PathEscape(delivered.ID)),
			buyer.AccessToken, nil, map[string]any{
				"order_item_id": delivered.Items[0].ID,
				"rating":        rating,
				"comment":       comment,
			}, http.StatusCreated)
	}

	submitReview(sku1, 5, "Sản phẩm rất tốt, đóng gói cẩn thận")
	submitReview(sku2, 4, "Chất lượng khá ổn, giao hàng đúng hẹn")

	ratedResp := env.mustDoJSON(t, http.MethodGet, ratingPath, "", nil, nil, http.StatusOK)
	var ratedSummary ucb21ShopRatingSummaryResponse
	if err := DecodeJSON(ratedResp, &ratedSummary); err != nil {
		t.Fatalf("decode rated summary: %v (body=%s)", err, string(ratedResp.Body))
	}
	if ratedSummary.RatingCount != 2 || ratedSummary.RatingAvgX100 != 450 {
		t.Fatalf("after 5-star + 4-star reviews: got %+v, want {RatingAvgX100:450 RatingCount:2}", ratedSummary)
	}

	// 4. Missing shop and non-ACTIVE (PENDING) shop -> 404.
	env.mustDoJSON(t, http.MethodGet, "/api/v1/shops/00000000-0000-4000-8000-000000000099/rating-summary",
		"", nil, nil, http.StatusNotFound)

	pendingApplicant := env.registerVerifyAndLogin(t, "ucb21-pend-shop")
	pendingAddr := env.addAddress(t, pendingApplicant)
	pendingRegResp := env.mustDoJSON(t, http.MethodPost, "/api/v1/shops/register", pendingApplicant.AccessToken, nil, map[string]any{
		"name":                 fmt.Sprintf("UCB21Pending-%s-%d", env.runID, env.nextSeq()),
		"description":          "Pending shop for rating-summary 404 check",
		"pickup_address_id":    pendingAddr.ID,
		"contact_phone":        pendingApplicant.Phone,
		"business_license_doc": "GPKD-UCB21-PENDING",
	}, http.StatusCreated)
	var pendingReg ShopResponse
	if err := DecodeJSON(pendingRegResp, &pendingReg); err != nil || pendingReg.Shop.ID == "" {
		t.Fatalf("decode pending shop register: err=%v body=%s", err, string(pendingRegResp.Body))
	}
	env.mustDoJSON(t, http.MethodGet, "/api/v1/shops/"+url.PathEscape(pendingReg.Shop.ID)+"/rating-summary",
		"", nil, nil, http.StatusNotFound)
}
