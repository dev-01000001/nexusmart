package e2e

import (
	"bytes"
	"context"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"
)

var (
	d0812ResetPasswordURLRe = regexp.MustCompile(`https?://[^\s"'<>]+/reset-password\?token=[^\s"'<>&]+`)
	d0812PNGMagic           = []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'}
)

type d0812ProductListResponse struct {
	Items    []ProductDTO `json:"items"`
	Page     int32        `json:"page"`
	PageSize int32        `json:"page_size"`
	Total    int64        `json:"total"`
}

type d0812LegacyCandidateDTO struct {
	ProvinceCode       string `json:"province_code"`
	ProvinceName       string `json:"province_name"`
	WardCode           string `json:"ward_code"`
	WardName           string `json:"ward_name"`
	LegacyProvince     string `json:"legacy_province"`
	LegacyDistrict     string `json:"legacy_district"`
	LegacyWard         string `json:"legacy_ward"`
	LegacyProvinceCode string `json:"legacy_province_code"`
	LegacyDistrictCode string `json:"legacy_district_code"`
	LegacyWardCode     string `json:"legacy_ward_code"`
	MergeScope         string `json:"merge_scope"`
	IsDefault          bool   `json:"is_default"`
}

type d0812MapLegacyAddressResponse struct {
	Found              bool                      `json:"found"`
	ProvinceCode       string                    `json:"province_code"`
	ProvinceName       string                    `json:"province_name"`
	WardCode           string                    `json:"ward_code"`
	WardName           string                    `json:"ward_name"`
	LegacyProvinceCode string                    `json:"legacy_province_code"`
	LegacyDistrictCode string                    `json:"legacy_district_code"`
	LegacyWardCode     string                    `json:"legacy_ward_code"`
	Ambiguous          bool                      `json:"ambiguous"`
	MatchLevel         string                    `json:"match_level"`
	Candidates         []d0812LegacyCandidateDTO `json:"candidates"`
}

type d0812KYCUploadResponse struct {
	Document struct {
		Key          string `json:"key"`
		ContentType  string `json:"content_type"`
		Bytes        int64  `json:"bytes"`
		DownloadPath string `json:"download_path"`
	} `json:"document"`
}

func d0812MakeValidPNG(t *testing.T, w, h int) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := range h {
		for x := range w {
			img.Set(x, y, color.RGBA{R: 28, G: 110, B: 184, A: 255})
		}
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatalf("encode test PNG: %v", err)
	}
	return buf.Bytes()
}

func d0812ExtractResetPasswordURL(msg *MailpitMessage) string {
	if msg == nil {
		return ""
	}
	for _, body := range []string{msg.Text, msg.HTML} {
		if m := d0812ResetPasswordURLRe.FindString(body); m != "" {
			return m
		}
	}
	return ""
}

// TestE2E_Dem0812_ProductsMinRatingFilterAndRatingDescSort verifies commit 6e16db1c:
//   - GET /api/v1/products?shop_id=...&min_rating_x100=400&sort_by=rating_desc
//     returns only reviewed products with rating_avg_x100 >= 400 in descending order.
//   - min_rating_x100=501 (and out-of-range/non-numeric values) returns 400 INVALID_ARGUMENT.
func TestE2E_Dem0812_ProductsMinRatingFilterAndRatingDescSort(t *testing.T) {
	env := getEnv()
	registerRateLimitResetCleanup(t, env)

	cat := env.ensureCategory(t)
	seller := env.createApprovedSeller(t, "d0812-rate")
	buyer := env.ensureVerifiedBuyer(t)
	if buyer.AddressID == "" {
		env.addAddress(t, buyer)
	}
	addr := AddressDTO{ID: buyer.AddressID}

	prod5, sku5 := env.createApprovedProduct(t, seller, cat.ID, "Dem0812 Rating 5 "+env.runID, 120000, 10, 300)
	prod4, sku4 := env.createApprovedProduct(t, seller, cat.ID, "Dem0812 Rating 4 "+env.runID, 130000, 10, 300)
	prod3, sku3 := env.createApprovedProduct(t, seller, cat.ID, "Dem0812 Rating 3 "+env.runID, 140000, 10, 300)
	prodUnrated, _ := env.createApprovedProduct(t, seller, cat.ID, "Dem0812 Rating Unrated "+env.runID, 150000, 10, 300)

	createReview := func(sku SKUDTO, rating int, comment string) {
		t.Helper()
		delivered := w3b41PlaceShipAndDeliverCOD(t, env, buyer, addr, seller, sku)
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

	// Create in non-monotonic order (4 -> 3 -> 5) so rating_desc cannot pass by created_at coincidence.
	createReview(sku4, 4, "Chất lượng ổn định, giao hàng đúng hẹn")
	createReview(sku3, 3, "Sản phẩm dùng tạm được, đóng gói bình thường")
	createReview(sku5, 5, "Sản phẩm rất tốt, đúng mô tả và giao nhanh")

	// 1. min_rating_x100=400&sort_by=rating_desc -> only prod5 (500) then prod4 (400).
	filteredPath := fmt.Sprintf("/api/v1/products?shop_id=%s&min_rating_x100=400&sort_by=rating_desc&page_size=20",
		url.QueryEscape(seller.ShopID))
	filteredResp := env.mustDoJSON(t, http.MethodGet, filteredPath, "", nil, nil, http.StatusOK)
	var filtered d0812ProductListResponse
	if err := DecodeJSON(filteredResp, &filtered); err != nil {
		t.Fatalf("decode filtered products: %v (body=%s)", err, string(filteredResp.Body))
	}
	if filtered.Total != 2 || len(filtered.Items) != 2 {
		t.Fatalf("min_rating_x100=400: got total=%d len=%d (items=%+v), want 2",
			filtered.Total, len(filtered.Items), filtered.Items)
	}
	if filtered.Items[0].ID != prod5.ID || filtered.Items[0].RatingAvgX100 != 500 || filtered.Items[0].ReviewCount != 1 {
		t.Fatalf("items[0] = %+v, want prod5 (%s) rating_avg_x100=500 review_count=1", filtered.Items[0], prod5.ID)
	}
	if filtered.Items[1].ID != prod4.ID || filtered.Items[1].RatingAvgX100 != 400 || filtered.Items[1].ReviewCount != 1 {
		t.Fatalf("items[1] = %+v, want prod4 (%s) rating_avg_x100=400 review_count=1", filtered.Items[1], prod4.ID)
	}

	// 2. sort_by=rating_desc without min_rating_x100 -> all 4 products ordered 500, 400, 300, 0.
	sortedPath := fmt.Sprintf("/api/v1/products?shop_id=%s&sort_by=rating_desc&page_size=20",
		url.QueryEscape(seller.ShopID))
	sortedResp := env.mustDoJSON(t, http.MethodGet, sortedPath, "", nil, nil, http.StatusOK)
	var sorted d0812ProductListResponse
	if err := DecodeJSON(sortedResp, &sorted); err != nil {
		t.Fatalf("decode rating_desc products: %v", err)
	}
	if sorted.Total != 4 || len(sorted.Items) != 4 {
		t.Fatalf("sort_by=rating_desc: got total=%d len=%d, want 4", sorted.Total, len(sorted.Items))
	}
	wantOrder := []struct {
		id     string
		rating int32
	}{
		{prod5.ID, 500},
		{prod4.ID, 400},
		{prod3.ID, 300},
		{prodUnrated.ID, 0},
	}
	for i, want := range wantOrder {
		got := sorted.Items[i]
		if got.ID != want.id || got.RatingAvgX100 != want.rating {
			t.Fatalf("rating_desc[%d]: got id=%s rating=%d, want id=%s rating=%d",
				i, got.ID, got.RatingAvgX100, want.id, want.rating)
		}
	}

	// 3. Invalid min_rating_x100 values (> 500, negative, non-numeric) -> 400 INVALID_ARGUMENT.
	for _, raw := range []string{"501", "-1", "notanumber"} {
		badPath := fmt.Sprintf("/api/v1/products?shop_id=%s&min_rating_x100=%s",
			url.QueryEscape(seller.ShopID), url.QueryEscape(raw))
		badResp := env.mustDoJSON(t, http.MethodGet, badPath, "", nil, nil, http.StatusBadRequest)
		w3b44AssertErrorCode(t, "min_rating_x100="+raw, badResp, "INVALID_ARGUMENT")
	}
}

// TestE2E_Dem0812_MapLegacyAddressesAndSplitWardAmbiguity verifies POST /api/v1/shipping/addresses/map-legacy:
//   - Subtest OneToOneMappings_BenNghe_PhuCuong_LinhTrung: affirms existing 1:1 cases
//     (Bến Nghé -> 26740, Phú Cường -> 25747) and adds fixed Linh Trung (TP Thủ Đức) -> 26800.
//   - Subtest SplitWardAmbiguousCandidates_DependsOnBe2: verifies split ward
//     (Phường Đại Mỗ, Quận Nam Từ Liêm, Hà Nội) returns found=false, ambiguous=true, >= 2 candidates
//     (depends on swarm be2 wiring ambiguous/match_level/candidates in gateway handlers_shipping.go).
func TestE2E_Dem0812_MapLegacyAddressesAndSplitWardAmbiguity(t *testing.T) {
	env := getEnv()

	callMapLegacy := func(t *testing.T, province, district, ward string) d0812MapLegacyAddressResponse {
		t.Helper()
		resp := env.mustDoJSON(t, http.MethodPost, "/api/v1/shipping/addresses/map-legacy", "", nil, map[string]string{
			"legacy_province": province,
			"legacy_district": district,
			"legacy_ward":     ward,
		}, http.StatusOK)
		var out d0812MapLegacyAddressResponse
		if err := DecodeJSON(resp, &out); err != nil {
			t.Fatalf("decode map-legacy (%s / %s / %s): %v (body=%s)", province, district, ward, err, string(resp.Body))
		}
		return out
	}

	t.Run("OneToOneMappings_BenNghe_PhuCuong_LinhTrung", func(t *testing.T) {
		cases := []struct {
			name         string
			province     string
			district     string
			ward         string
			wantProvince string
			wantWard     string
		}{
			{
				name:         "BenNghe_Q1_HCMC",
				province:     "Thành phố Hồ Chí Minh",
				district:     "Quận 1",
				ward:         "Phường Bến Nghé",
				wantProvince: "79",
				wantWard:     "26740",
			},
			{
				name:         "PhuCuong_ThuDauMot_BinhDuong",
				province:     "Bình Dương",
				district:     "Thủ Dầu Một",
				ward:         "Phú Cường",
				wantProvince: "79",
				wantWard:     "25747",
			},
			{
				name:         "LinhTrung_ThuDuc_HCMC",
				province:     "Thành phố Hồ Chí Minh",
				district:     "Thành phố Thủ Đức",
				ward:         "Phường Linh Trung",
				wantProvince: "79",
				wantWard:     "26800",
			},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				got := callMapLegacy(t, tc.province, tc.district, tc.ward)
				if !got.Found || got.Ambiguous || got.ProvinceCode != tc.wantProvince || got.WardCode != tc.wantWard {
					t.Fatalf("map-legacy(%s, %s, %s) = %+v, want found=true ambiguous=false province_code=%q ward_code=%q",
						tc.province, tc.district, tc.ward, got, tc.wantProvince, tc.wantWard)
				}
			})
		}
	})

	t.Run("SplitWardAmbiguousCandidates_DependsOnBe2", func(t *testing.T) {
		got := callMapLegacy(t, "Thành phố Hà Nội", "Quận Nam Từ Liêm", "Phường Đại Mỗ")
		if got.Found {
			t.Fatalf("split ward Đại Mỗ must return found=false, got %+v", got)
		}
		if !got.Ambiguous {
			t.Fatalf("split ward Đại Mỗ must return ambiguous=true (requires be2 gateway field wiring), got %+v", got)
		}
		if got.ProvinceCode != "01" || got.WardCode != "" {
			t.Fatalf("split ward Đại Mỗ: got province_code=%q ward_code=%q, want province_code=\"01\" ward_code=\"\"",
				got.ProvinceCode, got.WardCode)
		}
		if len(got.Candidates) < 2 {
			t.Fatalf("split ward Đại Mỗ: want >= 2 candidates, got %d (%+v)", len(got.Candidates), got.Candidates)
		}
		seenWards := make(map[string]struct{}, len(got.Candidates))
		for i, c := range got.Candidates {
			if c.ProvinceCode != "01" || c.WardCode == "" || c.WardName == "" {
				t.Fatalf("candidate[%d] incomplete: %+v", i, c)
			}
			seenWards[c.WardCode] = struct{}{}
		}
		if len(seenWards) < 2 {
			t.Fatalf("split ward Đại Mỗ: want >= 2 distinct candidate ward codes, got %v", seenWards)
		}
	})
}

// TestE2E_Dem0812_ForgotPasswordSiteHostResetLinks verifies commit 6e16db1c:
//   - POST /api/v1/auth/forgot-password with site_host of a published shop site produces a Mailpit email
//     containing http(s)://<subdomain>.<SITE_ROOT_DOMAIN>[:port]/reset-password?token=...
//   - Foreign/untrusted site_host (and unpublished subdomain) falls back to the platform root host link
//     and never echoes the untrusted host into the email.
func TestE2E_Dem0812_ForgotPasswordSiteHostResetLinks(t *testing.T) {
	env := getEnv()
	registerRateLimitResetCleanup(t, env)
	adminTok := env.adminLogin(t)

	seller := env.createApprovedSeller(t, "d0812-fp-site")
	sub := fmt.Sprintf("e2e-d0812-fp-%s", env.runID)
	publishedHost := strings.ToLower(sub + "." + env.cfg.SiteRootDomain)

	baseCfgV2 := w2FetchBaseSiteTemplateV2(t, env)
	setConfigThemeField(t, baseCfgV2, "brand_name", "Shop Reset Link "+env.runID)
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
				"reason":  "e2e dem0812 forgot-password site cleanup",
			})
	})
	env.mustDoJSON(t, http.MethodPost, "/api/v1/seller/site/publish", seller.AccessToken, nil, map[string]any{
		"note": "dem0812 forgot-password site_host test",
	}, http.StatusOK)

	// Separate buyers avoid Mailpit email collision and per-email reset rate limiting.
	buyerPublished := env.registerVerifyAndLogin(t, "d0812-fp-pub")
	buyerForeign := env.registerVerifyAndLogin(t, "d0812-fp-evil")
	buyerUnpub := env.registerVerifyAndLogin(t, "d0812-fp-unpub")

	requestAndParseResetURL := func(t *testing.T, email, siteHost string) (*MailpitMessage, *url.URL, string) {
		t.Helper()
		env.mustDoJSON(t, http.MethodPost, "/api/v1/auth/forgot-password", "", nil, map[string]string{
			"email":     email,
			"site_host": siteHost,
		}, http.StatusOK)
		msg, err := env.mailpit.WaitForEmail(env.ctx(t), email, "/reset-password?token=", env.cfg.PollTimeout)
		if err != nil {
			t.Fatalf("wait reset-password email for %s (site_host=%q): %v", email, siteHost, err)
		}
		rawURL := d0812ExtractResetPasswordURL(msg)
		if rawURL == "" {
			t.Fatalf("no reset-password URL found in Mailpit email to %s (site_host=%q); text=%q", email, siteHost, msg.Text)
		}
		parsed, err := url.Parse(rawURL)
		if err != nil {
			t.Fatalf("parse reset-password URL %q: %v", rawURL, err)
		}
		if (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Path != "/reset-password" || parsed.Query().Get("token") == "" {
			t.Fatalf("invalid reset-password URL %q (scheme=%q path=%q token_present=%v)",
				rawURL, parsed.Scheme, parsed.Path, parsed.Query().Get("token") != "")
		}
		return msg, parsed, rawURL
	}

	// 1. Published site host -> http(s)://<subdomain>.<SITE_ROOT_DOMAIN>[:port]/reset-password?token=...
	_, pubParsed, pubRaw := requestAndParseResetURL(t, buyerPublished.Email, publishedHost)
	if !strings.EqualFold(pubParsed.Hostname(), publishedHost) {
		t.Fatalf("published site_host reset URL host = %q (full=%q), want %q", pubParsed.Hostname(), pubRaw, publishedHost)
	}

	// 2. Foreign/untrusted host -> falls back to platform root host (never contains evil host or shop subdomain).
	const foreignHost = "evil-phishing.example.com"
	foreignMsg, foreignParsed, foreignRaw := requestAndParseResetURL(t, buyerForeign.Email, foreignHost)
	combinedForeign := strings.ToLower(foreignMsg.Text + "\n" + foreignMsg.HTML)
	if strings.Contains(combinedForeign, foreignHost) {
		t.Fatalf("foreign site_host %q leaked into reset-password email: %q", foreignHost, foreignRaw)
	}
	if strings.HasSuffix(strings.ToLower(foreignParsed.Hostname()), "."+env.cfg.SiteRootDomain) {
		t.Fatalf("foreign site_host unexpectedly resolved to shop subdomain %q (full=%q)", foreignParsed.Hostname(), foreignRaw)
	}
	if webBase := strings.TrimRight(strings.TrimSpace(os.Getenv("WEB_BASE_URL")), "/"); webBase != "" {
		if !strings.HasPrefix(foreignRaw, webBase+"/reset-password?token=") {
			t.Fatalf("foreign site_host reset URL = %q, want prefix %q", foreignRaw, webBase+"/reset-password?token=")
		}
	}

	// 3. Unpublished subdomain under SITE_ROOT_DOMAIN -> also falls back to the same platform root host.
	unpubHost := strings.ToLower(fmt.Sprintf("e2e-d0812-unpub-%s.%s", env.runID, env.cfg.SiteRootDomain))
	unpubMsg, unpubParsed, unpubRaw := requestAndParseResetURL(t, buyerUnpub.Email, unpubHost)
	if strings.Contains(strings.ToLower(unpubMsg.Text+"\n"+unpubMsg.HTML), unpubHost) {
		t.Fatalf("unpublished site_host %q leaked into reset-password email: %q", unpubHost, unpubRaw)
	}
	if !strings.EqualFold(unpubParsed.Host, foreignParsed.Host) {
		t.Fatalf("unpublished site_host reset URL host = %q, want same root fallback host %q (full=%q)",
			unpubParsed.Host, foreignParsed.Host, unpubRaw)
	}
}

// TestE2E_Dem0812_ShopKYCDocumentPrivateAccessControl verifies commit 75562722:
//   - Buyer without a shop can upload KYC document via POST /api/v1/shops/kyc-documents.
//   - Uploaded KYC object is NEVER publicly readable via /media/kyc/... (404 for anon, owner, and admin).
//   - Private route GET /api/v1/shops/kyc-documents/{owner_id}/{filename} is accessible only to the owner
//     and (once attached via shop registration kyc_doc_keys) to staff holding CapShopsReview.
func TestE2E_Dem0812_ShopKYCDocumentPrivateAccessControl(t *testing.T) {
	env := getEnv()
	registerRateLimitResetCleanup(t, env)
	superTok := env.adminLogin(t)

	applicant := env.registerVerifyAndLogin(t, "d0812-kyc-owner")
	otherBuyer := env.registerVerifyAndLogin(t, "d0812-kyc-other")
	accountant := w3b45ProvisionStaff(t, t, env, superTok, "d0812-kyc-acct", "accountant")
	moderator := w3b45ProvisionStaff(t, t, env, superTok, "d0812-kyc-mod", "moderator")

	pngPayload := d0812MakeValidPNG(t, 8, 8)
	uploadResp := env.mustDoJSON(t, http.MethodPost, "/api/v1/shops/kyc-documents", applicant.AccessToken, map[string]string{
		"Content-Type": "image/png",
	}, pngPayload, http.StatusCreated)
	var uploaded d0812KYCUploadResponse
	if err := DecodeJSON(uploadResp, &uploaded); err != nil {
		t.Fatalf("decode KYC upload response: %v (body=%s)", err, string(uploadResp.Body))
	}
	doc := uploaded.Document
	wantKeyPrefix := "kyc/" + strings.ToLower(applicant.UserID) + "/"
	if !strings.HasPrefix(doc.Key, wantKeyPrefix) || !strings.HasSuffix(doc.Key, ".png") {
		t.Fatalf("unexpected KYC key %q, want prefix %q and .png suffix", doc.Key, wantKeyPrefix)
	}
	if doc.ContentType != "image/png" || doc.Bytes <= 0 || !strings.HasPrefix(doc.DownloadPath, "/api/v1/shops/kyc-documents/") {
		t.Fatalf("unexpected KYC upload metadata: %+v", doc)
	}

	assertPNGPrivateDownload := func(label, tok string) {
		t.Helper()
		resp := env.mustDoJSON(t, http.MethodGet, doc.DownloadPath, tok, nil, nil, http.StatusOK)
		if !bytes.HasPrefix(resp.Body, d0812PNGMagic) {
			t.Fatalf("%s: downloaded KYC body does not start with PNG magic (len=%d)", label, len(resp.Body))
		}
		if ct := resp.Headers.Get("Content-Type"); !strings.HasPrefix(ct, "image/png") {
			t.Fatalf("%s: Content-Type = %q, want image/png", label, ct)
		}
		if cc := resp.Headers.Get("Cache-Control"); cc != "private, no-store" {
			t.Fatalf("%s: Cache-Control = %q, want %q", label, cc, "private, no-store")
		}
		if nosniff := resp.Headers.Get("X-Content-Type-Options"); nosniff != "nosniff" {
			t.Fatalf("%s: X-Content-Type-Options = %q, want nosniff", label, nosniff)
		}
	}

	// 1. Public /media/kyc/... MUST return 404 (anon, owner, and super_admin).
	publicMediaPath := "/media/" + doc.Key
	for _, tok := range []string{"", applicant.AccessToken, superTok} {
		env.mustDoJSON(t, http.MethodGet, publicMediaPath, tok, nil, nil, http.StatusNotFound)
	}

	// 2. Private KYC download BEFORE shop registration attaches kyc_doc_keys:
	//    anon -> 401; unrelated buyer & staff without CapShopsReview -> 403;
	//    owner -> 200; CapShopsReview staff -> 404 (unattached upload cannot be enumerated).
	env.mustDoJSON(t, http.MethodGet, doc.DownloadPath, "", nil, nil, http.StatusUnauthorized)
	env.mustDoJSON(t, http.MethodGet, doc.DownloadPath, otherBuyer.AccessToken, nil, nil, http.StatusForbidden)
	env.mustDoJSON(t, http.MethodGet, doc.DownloadPath, accountant.AccessToken, nil, nil, http.StatusForbidden)
	assertPNGPrivateDownload("owner_before_register", applicant.AccessToken)
	env.mustDoJSON(t, http.MethodGet, doc.DownloadPath, superTok, nil, nil, http.StatusNotFound)
	env.mustDoJSON(t, http.MethodGet, doc.DownloadPath, moderator.AccessToken, nil, nil, http.StatusNotFound)

	// 3. Attach uploaded KYC key in shop registration -> CapShopsReview staff can now read via private route,
	//    while /media/kyc/... remains 404 and non-reviewers remain 403.
	pickupAddr := env.addAddress(t, applicant)
	regResp := env.mustDoJSON(t, http.MethodPost, "/api/v1/shops/register", applicant.AccessToken, nil, map[string]any{
		"name":              fmt.Sprintf("KYCShop-%s-%d", env.runID, env.nextSeq()),
		"description":       "E2E KYC privacy verification shop",
		"pickup_address_id": pickupAddr.ID,
		"contact_phone":     applicant.Phone,
		"kyc_doc_keys":      []string{doc.Key},
	}, http.StatusCreated)
	var regOut struct {
		Shop struct {
			ID         string   `json:"id"`
			KYCDocKeys []string `json:"kyc_doc_keys"`
		} `json:"shop"`
	}
	if err := DecodeJSON(regResp, &regOut); err != nil || regOut.Shop.ID == "" {
		t.Fatalf("decode shop register response: err=%v body=%s", err, string(regResp.Body))
	}
	if !slices.Contains(regOut.Shop.KYCDocKeys, doc.Key) {
		t.Fatalf("register response kyc_doc_keys=%v missing %q", regOut.Shop.KYCDocKeys, doc.Key)
	}

	// 4. Admin list (UC-A01) MUST include kyc_doc_keys on PENDING shop so reviewers can inspect uploaded KYC documents.
	adminListPath := fmt.Sprintf("/api/v1/admin/shops?status=PENDING&keyword=%s", url.QueryEscape(regOut.Shop.ID))
	adminListResp := env.mustDoJSON(t, http.MethodGet, adminListPath, superTok, nil, nil, http.StatusOK)
	var adminList struct {
		Items []struct {
			ID         string   `json:"id"`
			Status     string   `json:"status"`
			KYCDocKeys []string `json:"kyc_doc_keys"`
		} `json:"items"`
		Total int64 `json:"total"`
	}
	if err := DecodeJSON(adminListResp, &adminList); err != nil {
		t.Fatalf("decode admin shops list: %v (body=%s)", err, string(adminListResp.Body))
	}
	var listedKYCDocs []string
	foundInAdminList := false
	for _, item := range adminList.Items {
		if item.ID == regOut.Shop.ID {
			foundInAdminList = true
			listedKYCDocs = item.KYCDocKeys
			break
		}
	}
	if !foundInAdminList {
		t.Fatalf("GET %s did not return registered shop %s (items=%+v)", adminListPath, regOut.Shop.ID, adminList.Items)
	}
	if !slices.Contains(listedKYCDocs, doc.Key) {
		t.Fatalf("GET %s returned kyc_doc_keys=%v for shop %s, want %q", adminListPath, listedKYCDocs, regOut.Shop.ID, doc.Key)
	}

	env.mustDoJSON(t, http.MethodGet, publicMediaPath, "", nil, nil, http.StatusNotFound)
	assertPNGPrivateDownload("owner_after_register", applicant.AccessToken)
	assertPNGPrivateDownload("super_admin_after_register", superTok)
	assertPNGPrivateDownload("moderator_cap_shops_review", moderator.AccessToken)
	env.mustDoJSON(t, http.MethodGet, doc.DownloadPath, accountant.AccessToken, nil, nil, http.StatusForbidden)
	env.mustDoJSON(t, http.MethodGet, doc.DownloadPath, otherBuyer.AccessToken, nil, nil, http.StatusForbidden)
}

// TestE2E_Dem0812_AdminRBAC_AccountantPaymentMethodsAndModeratorCategories verifies RBAC changes from commit 6e16db1c:
//   - accountant: PUT /api/v1/admin/payment-methods/{method} -> 200 (moderator -> 403).
//   - moderator: POST /api/v1/admin/categories -> 201 (accountant -> 403).
func TestE2E_Dem0812_AdminRBAC_AccountantPaymentMethodsAndModeratorCategories(t *testing.T) {
	env := getEnv()
	registerRateLimitResetCleanup(t, env)
	superTok := env.adminLogin(t)

	accountant := w3b45ProvisionStaff(t, t, env, superTok, "d0812-rbac-acct", "accountant")
	moderator := w3b45ProvisionStaff(t, t, env, superTok, "d0812-rbac-mod", "moderator")

	t.Run("Accountant_UpdatePaymentMethod_200_Moderator_403", func(t *testing.T) {
		origMethods := w3b44GetAdminPaymentMethods(t, env, superTok)
		t.Cleanup(func() {
			w3b44RestorePaymentMethods(t, env, superTok, origMethods)
		})

		acctMethods := w3b44GetAdminPaymentMethods(t, env, accountant.AccessToken)
		cur, ok := acctMethods["ZALOPAY"]
		if !ok {
			t.Fatalf("ZALOPAY payment method missing from GET /api/v1/admin/payment-methods: %+v", acctMethods)
		}

		wantNote := "dem0812 accountant rbac " + env.runID
		putResp := env.mustDoJSON(t, http.MethodPut, "/api/v1/admin/payment-methods/ZALOPAY", accountant.AccessToken, nil,
			w3b44PaymentMethodUpdateRequest{
				Enabled:         cur.Enabled,
				MinOrderVND:     cur.MinOrderVND,
				MaxOrderVND:     cur.MaxOrderVND,
				ExpiryMinutes:   cur.ExpiryMinutes,
				Note:            wantNote,
				ExpectedVersion: cur.Version,
			}, http.StatusOK)
		var updated w3b44PaymentMethodUpdateResponse
		if err := DecodeJSON(putResp, &updated); err != nil {
			t.Fatalf("decode accountant payment-method update: %v (body=%s)", err, string(putResp.Body))
		}
		if updated.Method.Version != cur.Version+1 || updated.Method.Note != wantNote {
			t.Fatalf("unexpected updated payment method: got version=%d note=%q, want version=%d note=%q",
				updated.Method.Version, updated.Method.Note, cur.Version+1, wantNote)
		}

		// Negative check: moderator lacks payment_methods.write -> 403.
		env.mustDoJSON(t, http.MethodPut, "/api/v1/admin/payment-methods/ZALOPAY", moderator.AccessToken, nil,
			w3b44PaymentMethodUpdateRequest{
				Enabled:         cur.Enabled,
				MinOrderVND:     cur.MinOrderVND,
				MaxOrderVND:     cur.MaxOrderVND,
				ExpiryMinutes:   cur.ExpiryMinutes,
				Note:            "moderator should be forbidden",
				ExpectedVersion: updated.Method.Version,
			}, http.StatusForbidden)
	})

	t.Run("Moderator_CreateCategory_201_Accountant_403", func(t *testing.T) {
		slug := strings.ToLower(env.uniqueCode("d0812-modcat-"))
		catName := "Dem0812 Mod Category " + env.runID

		createResp := env.mustDoJSON(t, http.MethodPost, "/api/v1/admin/categories", moderator.AccessToken, nil,
			CreateCategoryRequest{
				Name:              catName,
				Slug:              slug,
				CommissionRateBps: 500,
				SortOrder:         99,
			}, http.StatusCreated)
		var created CategoryResponse
		if err := DecodeJSON(createResp, &created); err != nil {
			t.Fatalf("decode moderator create category: %v (body=%s)", err, string(createResp.Body))
		}
		if created.Category.ID == "" || created.Category.Name != catName || created.Category.Slug != slug {
			t.Fatalf("unexpected created category: %+v", created.Category)
		}
		catID := created.Category.ID
		t.Cleanup(func() {
			cleanCtx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
			defer cancel()
			cleanTok, err := env.adminTokenCtx(cleanCtx)
			if err != nil {
				cleanTok = superTok
			}
			_, _ = env.client.DoJSON(cleanCtx, http.MethodDelete, "/api/v1/admin/categories/"+url.PathEscape(catID), cleanTok, nil, nil)
		})

		// Negative check: accountant lacks categories.write -> 403.
		env.mustDoJSON(t, http.MethodPost, "/api/v1/admin/categories", accountant.AccessToken, nil,
			CreateCategoryRequest{
				Name:              "Dem0812 Acct Forbidden " + env.runID,
				Slug:              strings.ToLower(env.uniqueCode("d0812-acctcat-")),
				CommissionRateBps: 500,
				SortOrder:         100,
			}, http.StatusForbidden)
	})
}
