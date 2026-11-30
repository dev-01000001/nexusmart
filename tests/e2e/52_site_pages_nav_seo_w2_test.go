package e2e

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"testing"
)

type w2SitePageDTO struct {
	ID                    string          `json:"id"`
	SiteID                string          `json:"site_id"`
	ShopID                string          `json:"shop_id"`
	Slug                  string          `json:"slug"`
	IsSystem              bool            `json:"is_system"`
	Status                string          `json:"status"`
	Title                 string          `json:"title"`
	MetaTitle             string          `json:"meta_title"`
	MetaDescription       string          `json:"meta_description"`
	OgImageURL            string          `json:"og_image_url"`
	Blocks                json.RawMessage `json:"blocks"`
	HasUnpublishedChanges bool            `json:"has_unpublished_changes"`
	PublishedAt           string          `json:"published_at"`
	CreatedAt             string          `json:"created_at"`
	UpdatedAt             string          `json:"updated_at"`
}

type w2SitePageResp struct {
	Page w2SitePageDTO `json:"page"`
}

type w2SellerSitePagesListResp struct {
	Pages    []w2SitePageDTO `json:"pages"`
	Page     int32           `json:"page"`
	PageSize int32           `json:"page_size"`
	Total    int64           `json:"total"`
}

type w2PublicSitePageListItem struct {
	ID          string `json:"id"`
	Slug        string `json:"slug"`
	IsSystem    bool   `json:"is_system"`
	Title       string `json:"title"`
	PublishedAt string `json:"published_at"`
	UpdatedAt   string `json:"updated_at"`
}

type w2PublicSitePagesListResp struct {
	Pages []w2PublicSitePageListItem `json:"pages"`
}

func w2FetchBaseSiteTemplateV2(t *testing.T, env *testEnv) map[string]any {
	t.Helper()
	resp := env.mustDoJSON(t, http.MethodGet, "/api/v1/site-templates", "", nil, nil, http.StatusOK)
	var out e2eSiteTemplatesListResponse
	if err := DecodeJSON(resp, &out); err != nil || len(out.Templates) == 0 {
		t.Fatalf("GET /api/v1/site-templates: err=%v count=%d", err, len(out.Templates))
	}
	return cloneJSONMap(t, out.Templates[0].Config)
}

func TestE2E_W2_SitePages_Navigation_SEO_LifecycleAndSecurity(t *testing.T) {
	env := getEnv()
	registerRateLimitResetCleanup(t, env)
	adminTok := env.adminLogin(t)

	sellerA := env.createApprovedSeller(t, "w2site-a")
	sellerB := env.createApprovedSeller(t, "w2site-b")
	buyer := env.ensureVerifiedBuyer(t)

	subA := fmt.Sprintf("e2e-w2site-%s", env.runID)
	hostA := subA + "." + env.cfg.SiteRootDomain

	// Initialize and publish sellerA's site using a real v2 template config.
	baseCfgV2 := w2FetchBaseSiteTemplateV2(t, env)
	setConfigThemeField(t, baseCfgV2, "brand_name", "Gốm Sứ W2 "+env.runID)
	draftResp := env.mustDoJSON(t, http.MethodPut, "/api/v1/seller/site/draft", sellerA.AccessToken, nil, map[string]any{
		"subdomain": subA,
		"config":    baseCfgV2,
	}, http.StatusOK)
	var draftSite SellerSiteResponse
	if err := DecodeJSON(draftResp, &draftSite); err != nil || draftSite.Site.ID == "" {
		t.Fatalf("decode initial site draft: err=%v body=%s", err, string(draftResp.Body))
	}
	ephemeralSiteID := draftSite.Site.ID
	t.Cleanup(func() {
		_, _ = env.client.DoJSON(context.Background(), http.MethodPost,
			"/api/v1/admin/sites/"+url.PathEscape(ephemeralSiteID)+"/suspend",
			adminTok, nil, map[string]any{
				"suspend": true,
				"reason":  "e2e wave2 site pages test cleanup",
			})
	})
	env.mustDoJSON(t, http.MethodPost, "/api/v1/seller/site/publish", sellerA.AccessToken, nil, map[string]any{
		"note": "W2 initial publish",
	}, http.StatusOK)

	var aboutPageID string
	var customPageID string
	const customSlug = "huong-dan-bao-quan"

	t.Run("RBACAndSystemAboutPageLifecycle", func(t *testing.T) {
		env.mustDoJSON(t, http.MethodGet, "/api/v1/seller/site/pages", "", nil, nil, http.StatusUnauthorized)
		env.mustDoJSON(t, http.MethodGet, "/api/v1/seller/site/pages", buyer.AccessToken, nil, nil, http.StatusForbidden)
		env.mustDoJSON(t, http.MethodPost, "/api/v1/seller/site/pages", buyer.AccessToken, nil, map[string]any{
			"slug": "test", "title": "Test", "blocks": []any{},
		}, http.StatusForbidden)

		// Create system page "about" -> DRAFT, is_system=true.
		createAbout := env.mustDoJSON(t, http.MethodPost, "/api/v1/seller/site/pages", sellerA.AccessToken, nil, map[string]any{
			"slug":             "about",
			"title":            "Về xưởng gốm W2",
			"meta_title":       "Giới thiệu xưởng gốm W2",
			"meta_description": "Câu chuyện làng nghề gốm thủ công Bát Tràng.",
			"og_image_url":     "/banners/vietnam-workshop.jpg",
			"blocks": []map[string]any{
				{"id": "h-1", "type": "heading", "props": map[string]any{"text": "Di sản làng nghề", "level": "h2"}},
				{"id": "p-1", "type": "paragraph", "props": map[string]any{"text": "Mỗi sản phẩm được nung ở 1280 độ C trong 18 giờ."}},
			},
		}, http.StatusCreated)
		var aboutOut w2SitePageResp
		if err := DecodeJSON(createAbout, &aboutOut); err != nil {
			t.Fatalf("decode create about page: %v", err)
		}
		if aboutOut.Page.ID == "" || !aboutOut.Page.IsSystem || aboutOut.Page.Status != "DRAFT" {
			t.Fatalf("unexpected about page after create: %+v", aboutOut.Page)
		}
		aboutPageID = aboutOut.Page.ID

		// While DRAFT, public by-host/pages/about MUST return 404 (even with sellerA JWT attached).
		pubAboutPath := "/api/v1/sites/by-host/pages/about?host=" + url.QueryEscape(hostA)
		env.mustDoJSON(t, http.MethodGet, pubAboutPath, sellerA.AccessToken, nil, nil, http.StatusNotFound)

		// Publish about -> public endpoint serves 200 with published content.
		pubAboutResp := env.mustDoJSON(t, http.MethodPost, fmt.Sprintf("/api/v1/seller/site/pages/%s/publish", url.PathEscape(aboutPageID)), sellerA.AccessToken, nil, nil, http.StatusOK)
		var aboutPubOut w2SitePageResp
		if err := DecodeJSON(pubAboutResp, &aboutPubOut); err != nil || aboutPubOut.Page.Status != "PUBLISHED" || aboutPubOut.Page.HasUnpublishedChanges {
			t.Fatalf("unexpected publish about: err=%v page=%+v", err, aboutPubOut.Page)
		}

		gotPublicAbout := env.mustDoJSON(t, http.MethodGet, pubAboutPath, "", nil, nil, http.StatusOK)
		var pubAbout w2SitePageResp
		if err := DecodeJSON(gotPublicAbout, &pubAbout); err != nil {
			t.Fatalf("decode public about: %v", err)
		}
		if pubAbout.Page.Title != "Về xưởng gốm W2" || !strings.Contains(string(pubAbout.Page.Blocks), "1280 độ C") {
			t.Fatalf("unexpected public about content: %+v", pubAbout.Page)
		}

		// System page slug rename and delete MUST be rejected with 409 SITE_PAGE_SYSTEM_PROTECTED.
		renameSys := env.mustDoJSON(t, http.MethodPut, fmt.Sprintf("/api/v1/seller/site/pages/%s", url.PathEscape(aboutPageID)), sellerA.AccessToken, nil, map[string]any{
			"slug":   "about-renamed",
			"title":  "Về xưởng gốm W2",
			"blocks": []any{},
		}, http.StatusConflict)
		w2AssertErrorCode(t, "rename system page slug", renameSys, "SITE_PAGE_SYSTEM_PROTECTED")

		delSys := env.mustDoJSON(t, http.MethodDelete, fmt.Sprintf("/api/v1/seller/site/pages/%s", url.PathEscape(aboutPageID)), sellerA.AccessToken, nil, nil, http.StatusConflict)
		w2AssertErrorCode(t, "delete system page", delSys, "SITE_PAGE_SYSTEM_PROTECTED")
	})

	t.Run("CustomPage_DraftVsPublished_Hide_Delete_AndIDOR", func(t *testing.T) {
		v1Blocks := []map[string]any{
			{"id": "b1", "type": "heading", "props": map[string]any{"text": "Cách vệ sinh gốm men lam", "level": "h2"}},
			{"id": "b2", "type": "paragraph", "props": map[string]any{"text": "Rửa nhẹ bằng nước ấm và khăn mềm sau khi sử dụng."}},
			{"id": "b3", "type": "list", "props": map[string]any{"style": "bullet", "items": []string{"Tránh sốc nhiệt đột ngột", "Không dùng búi sắt chà xát"}}},
			{"id": "b4", "type": "image", "props": map[string]any{"image_url": "/banners/vietnam-workshop.jpg", "alt": "Xưởng gốm", "caption": "Quy trình tráng men", "aspect": "16:9"}},
			{"id": "b5", "type": "faq", "props": map[string]any{
				"title": "Câu hỏi thường gặp",
				"items": []map[string]any{
					{"question": "Có dùng được máy rửa bát không?", "answer": "Nên rửa tay để giữ lớp men bền màu lâu dài."},
				},
			}},
		}
		createCustom := env.mustDoJSON(t, http.MethodPost, "/api/v1/seller/site/pages", sellerA.AccessToken, nil, map[string]any{
			"slug":             customSlug,
			"title":            "Hướng dẫn bảo quản V1",
			"meta_title":       "Hướng dẫn bảo quản gốm sứ",
			"meta_description": "Mẹo giữ sản phẩm gốm bền đẹp qua nhiều năm.",
			"og_image_url":     "/banners/vietnam-workshop.jpg",
			"blocks":           v1Blocks,
		}, http.StatusCreated)
		var customOut w2SitePageResp
		if err := DecodeJSON(createCustom, &customOut); err != nil {
			t.Fatalf("decode create custom page: %v", err)
		}
		if customOut.Page.ID == "" || customOut.Page.IsSystem || customOut.Page.Status != "DRAFT" {
			t.Fatalf("unexpected custom page: %+v", customOut.Page)
		}
		customPageID = customOut.Page.ID

		// Duplicate slug -> 409 SITE_PAGE_SLUG_TAKEN.
		dupPage := env.mustDoJSON(t, http.MethodPost, "/api/v1/seller/site/pages", sellerA.AccessToken, nil, map[string]any{
			"slug":   customSlug,
			"title":  "Trùng đường dẫn",
			"blocks": []any{},
		}, http.StatusConflict)
		w2AssertErrorCode(t, "duplicate page slug", dupPage, "SITE_PAGE_SLUG_TAKEN")

		// Publish custom page.
		customBase := fmt.Sprintf("/api/v1/seller/site/pages/%s", url.PathEscape(customPageID))
		env.mustDoJSON(t, http.MethodPost, customBase+"/publish", sellerA.AccessToken, nil, nil, http.StatusOK)

		// Public list has both about and huong-dan-bao-quan.
		pubListResp := env.mustDoJSON(t, http.MethodGet, "/api/v1/sites/by-host/pages?host="+url.QueryEscape(hostA), "", nil, nil, http.StatusOK)
		var pubList w2PublicSitePagesListResp
		if err := DecodeJSON(pubListResp, &pubList); err != nil {
			t.Fatalf("decode public pages list: %v", err)
		}
		slugs := map[string]bool{}
		for _, p := range pubList.Pages {
			slugs[p.Slug] = true
		}
		if !slugs["about"] || !slugs[customSlug] {
			t.Fatalf("public pages list missing expected slugs: %+v", pubList.Pages)
		}

		// Edit draft to V2 WITHOUT publishing -> seller sees V2 & has_unpublished_changes=true; public STILL sees V1!
		updResp := env.mustDoJSON(t, http.MethodPut, customBase, sellerA.AccessToken, nil, map[string]any{
			"slug":             customSlug,
			"title":            "Hướng dẫn bảo quản V2 Nháp",
			"meta_title":       "Hướng dẫn bảo quản V2",
			"meta_description": "Bản nháp chưa xuất bản.",
			"blocks": []map[string]any{
				{"id": "b1", "type": "paragraph", "props": map[string]any{"text": "Nội dung bản nháp V2."}},
			},
		}, http.StatusOK)
		var updOut w2SitePageResp
		if err := DecodeJSON(updResp, &updOut); err != nil {
			t.Fatalf("decode update custom draft: %v", err)
		}
		if updOut.Page.Title != "Hướng dẫn bảo quản V2 Nháp" || !updOut.Page.HasUnpublishedChanges {
			t.Fatalf("expected V2 draft with has_unpublished_changes=true, got %+v", updOut.Page)
		}

		pubCustomPath := fmt.Sprintf("/api/v1/sites/by-host/pages/%s?host=%s", url.PathEscape(customSlug), url.QueryEscape(hostA))
		pubStillV1 := env.mustDoJSON(t, http.MethodGet, pubCustomPath, "", nil, nil, http.StatusOK)
		var stillV1 w2SitePageResp
		if err := DecodeJSON(pubStillV1, &stillV1); err != nil {
			t.Fatalf("decode public custom page still V1: %v", err)
		}
		if stillV1.Page.Title != "Hướng dẫn bảo quản V1" || strings.Contains(string(stillV1.Page.Blocks), "bản nháp V2") {
			t.Fatalf("unpublished draft V2 leaked to public endpoint: %+v", stillV1.Page)
		}

		// Publish V2 -> public now returns V2.
		pubV2Resp := env.mustDoJSON(t, http.MethodPost, customBase+"/publish", sellerA.AccessToken, nil, nil, http.StatusOK)
		var pubV2Out w2SitePageResp
		if err := DecodeJSON(pubV2Resp, &pubV2Out); err != nil || pubV2Out.Page.HasUnpublishedChanges {
			t.Fatalf("after publishing V2, has_unpublished_changes must be false: %+v", pubV2Out.Page)
		}
		gotPubV2 := env.mustDoJSON(t, http.MethodGet, pubCustomPath, "", nil, nil, http.StatusOK)
		var pubV2 w2SitePageResp
		if err := DecodeJSON(gotPubV2, &pubV2); err != nil || pubV2.Page.Title != "Hướng dẫn bảo quản V2 Nháp" {
			t.Fatalf("expected public V2 title after publish, got err=%v page=%+v", err, pubV2.Page)
		}

		// Unpublish (HIDE) -> public returns 404 and omits page from public list.
		unpubResp := env.mustDoJSON(t, http.MethodPost, customBase+"/unpublish", sellerA.AccessToken, nil, nil, http.StatusOK)
		var unpubOut w2SitePageResp
		if err := DecodeJSON(unpubResp, &unpubOut); err != nil || unpubOut.Page.Status != "HIDDEN" {
			t.Fatalf("expected HIDDEN after unpublish, got err=%v page=%+v", err, unpubOut.Page)
		}
		env.mustDoJSON(t, http.MethodGet, pubCustomPath, "", nil, nil, http.StatusNotFound)

		// Seller B IDOR against Seller A's page -> 404/403.
		env.mustDoJSON(t, http.MethodGet, customBase, sellerB.AccessToken, nil, nil, http.StatusNotFound, http.StatusForbidden)
		env.mustDoJSON(t, http.MethodPut, customBase, sellerB.AccessToken, nil, map[string]any{
			"slug": customSlug, "title": "Hijack", "blocks": []any{},
		}, http.StatusNotFound, http.StatusForbidden)
		env.mustDoJSON(t, http.MethodPost, customBase+"/publish", sellerB.AccessToken, nil, nil, http.StatusNotFound, http.StatusForbidden)
		env.mustDoJSON(t, http.MethodDelete, customBase, sellerB.AccessToken, nil, nil, http.StatusNotFound, http.StatusForbidden)

		// Seller A deletes custom page -> 200 ok=true, then 404.
		env.mustDoJSON(t, http.MethodDelete, customBase, sellerA.AccessToken, nil, nil, http.StatusOK)
		env.mustDoJSON(t, http.MethodGet, customBase, sellerA.AccessToken, nil, nil, http.StatusNotFound)

		// Seller list confirms only system page "about" remains.
		sellerListResp := env.mustDoJSON(t, http.MethodGet, "/api/v1/seller/site/pages?page=1&page_size=20", sellerA.AccessToken, nil, nil, http.StatusOK)
		var sellerList w2SellerSitePagesListResp
		if err := DecodeJSON(sellerListResp, &sellerList); err != nil {
			t.Fatalf("decode seller site pages: %v", err)
		}
		if sellerList.Total != 1 || len(sellerList.Pages) != 1 || sellerList.Pages[0].Slug != "about" {
			t.Fatalf("expected only 'about' remaining, got %+v", sellerList)
		}
	})

	t.Run("NavigationAndSEO_DraftThenPublish_ReflectedOnByHost", func(t *testing.T) {
		cfgWithNavSEO := w2FetchBaseSiteTemplateV2(t, env)
		setConfigThemeField(t, cfgWithNavSEO, "brand_name", "Gốm Sứ W2 "+env.runID)
		seoTitle := "Gốm Bát Tràng W2 Chính Hãng"
		seoDesc := "Bộ ấm chén và bình hoa gốm sứ thủ công giao nhanh toàn quốc."
		cfgWithNavSEO["navigation"] = map[string]any{
			"header": []map[string]any{
				{"id": "nav-1", "label": "Sản phẩm", "kind": "builtin", "target": "/products"},
				{"id": "nav-2", "label": "Bộ sưu tập", "kind": "collection", "target": "gom-tuyen-chon"},
				{"id": "nav-3", "label": "Giới thiệu", "kind": "page", "target": "about"},
				{"id": "nav-4", "label": "Kênh tham khảo", "kind": "external", "target": "https://example.com/gom-su", "open_in_new_tab": true},
			},
			"footer_columns": []map[string]any{
				{
					"id":    "fcol-1",
					"title": "Hỗ trợ khách hàng",
					"links": []map[string]any{
						{"id": "fl-1", "label": "Tra cứu đơn hàng", "kind": "builtin", "target": "/track-order"},
						{"id": "fl-2", "label": "Chính sách bán hàng", "kind": "builtin", "target": "/policies"},
					},
				},
			},
		}
		cfgWithNavSEO["seo"] = map[string]any{
			"meta_title":       seoTitle,
			"meta_description": seoDesc,
			"og_image_url":     "/banners/vietnam-workshop.jpg",
		}

		// Save draft ONLY -> public GET /sites/by-host MUST NOT leak draft navigation/seo yet.
		env.mustDoJSON(t, http.MethodPut, "/api/v1/seller/site/draft", sellerA.AccessToken, nil, map[string]any{
			"subdomain": subA,
			"config":    cfgWithNavSEO,
		}, http.StatusOK)

		beforePub := env.mustDoJSON(t, http.MethodGet, "/api/v1/sites/by-host?host="+url.QueryEscape(hostA), "", nil, nil, http.StatusOK)
		if strings.Contains(string(beforePub.Body), seoTitle) || strings.Contains(string(beforePub.Body), "Hỗ trợ khách hàng") {
			t.Fatalf("draft navigation/seo leaked to public /sites/by-host before publish: %s", string(beforePub.Body))
		}

		// Publish -> public GET /sites/by-host reflects exact navigation & seo.
		env.mustDoJSON(t, http.MethodPost, "/api/v1/seller/site/publish", sellerA.AccessToken, nil, map[string]any{
			"note": "W2 publish navigation and SEO",
		}, http.StatusOK)

		afterPub := env.mustDoJSON(t, http.MethodGet, "/api/v1/sites/by-host?host="+url.QueryEscape(hostA), "", nil, nil, http.StatusOK)
		var pubSite PublicSiteResponse
		if err := DecodeJSON(afterPub, &pubSite); err != nil {
			t.Fatalf("decode public site after nav/seo publish: %v", err)
		}
		var parsedCfg struct {
			Navigation struct {
				Header []struct {
					Label  string `json:"label"`
					Kind   string `json:"kind"`
					Target string `json:"target"`
				} `json:"header"`
				FooterColumns []struct {
					Title string `json:"title"`
				} `json:"footer_columns"`
			} `json:"navigation"`
			SEO struct {
				MetaTitle       string `json:"meta_title"`
				MetaDescription string `json:"meta_description"`
				OgImageURL      string `json:"og_image_url"`
			} `json:"seo"`
		}
		if err := json.Unmarshal(pubSite.Site.Config, &parsedCfg); err != nil {
			t.Fatalf("unmarshal published site config: %v (raw=%s)", err, string(pubSite.Site.Config))
		}
		if len(parsedCfg.Navigation.Header) != 4 ||
			parsedCfg.Navigation.Header[1].Kind != "collection" ||
			parsedCfg.Navigation.Header[1].Target != "gom-tuyen-chon" ||
			len(parsedCfg.Navigation.FooterColumns) != 1 ||
			parsedCfg.Navigation.FooterColumns[0].Title != "Hỗ trợ khách hàng" {
			t.Fatalf("published navigation mismatch: %+v", parsedCfg.Navigation)
		}
		if parsedCfg.SEO.MetaTitle != seoTitle ||
			parsedCfg.SEO.MetaDescription != seoDesc ||
			parsedCfg.SEO.OgImageURL != "/banners/vietnam-workshop.jpg" {
			t.Fatalf("published seo mismatch: %+v", parsedCfg.SEO)
		}
	})

	t.Run("SecurityRejects_ReservedSlugs_XSS_SSRF_AndCrossShopMedia", func(t *testing.T) {
		// 1. Reserved slugs -> 400 SITE_PAGE_RESERVED_SLUG.
		for _, reserved := range []string{"products", "collections", "pages", "checkout", "admin", "api", "sitemap"} {
			r := env.mustDoJSON(t, http.MethodPost, "/api/v1/seller/site/pages", sellerA.AccessToken, nil, map[string]any{
				"slug":   reserved,
				"title":  "Trang trùng đường dẫn",
				"blocks": []any{},
			}, http.StatusBadRequest)
			w2AssertErrorCode(t, "reserved slug "+reserved, r, "SITE_PAGE_RESERVED_SLUG")
		}

		// 2. XSS, unknown block type, SSRF & cross-shop media on site pages -> 400.
		otherShopMedia := fmt.Sprintf("/media/shops/%s/%s.png", sellerB.ShopID, strings.Repeat("b", 64))
		badPagePayloads := []struct {
			name string
			body map[string]any
		}{
			{
				name: "xss in title",
				body: map[string]any{"slug": "xss-title", "title": "<script>alert(1)</script>", "blocks": []any{}},
			},
			{
				name: "xss in paragraph block",
				body: map[string]any{
					"slug":  "xss-para",
					"title": "An toàn",
					"blocks": []map[string]any{
						{"type": "paragraph", "props": map[string]any{"text": "Hello <script>alert(1)</script>"}},
					},
				},
			},
			{
				name: "unsupported html block",
				body: map[string]any{
					"slug":  "raw-html-block",
					"title": "Raw HTML",
					"blocks": []map[string]any{
						{"type": "html", "props": map[string]any{"html": "<img src=x onerror=alert(1)>"}},
					},
				},
			},
			{
				name: "ssrf metadata ip in image block",
				body: map[string]any{
					"slug":  "ssrf-img",
					"title": "SSRF Img",
					"blocks": []map[string]any{
						{"type": "image", "props": map[string]any{"image_url": "https://169.254.169.254/latest/meta-data", "alt": "x", "caption": "", "aspect": ""}},
					},
				},
			},
			{
				name: "javascript url in og_image_url",
				body: map[string]any{
					"slug":         "js-og",
					"title":        "JS OG",
					"og_image_url": "javascript:alert(1)",
					"blocks":       []any{},
				},
			},
			{
				name: "svg in og_image_url",
				body: map[string]any{
					"slug":         "svg-og",
					"title":        "SVG OG",
					"og_image_url": "https://cdn.example.com/evil.svg",
					"blocks":       []any{},
				},
			},
			{
				name: "cross-shop media in image block",
				body: map[string]any{
					"slug":  "cross-media-img",
					"title": "Cross Media",
					"blocks": []map[string]any{
						{"type": "image", "props": map[string]any{"image_url": otherShopMedia, "alt": "x", "caption": "", "aspect": ""}},
					},
				},
			},
		}
		for _, tc := range badPagePayloads {
			env.mustDoJSON(t, http.MethodPost, "/api/v1/seller/site/pages", sellerA.AccessToken, nil, tc.body, http.StatusBadRequest)
		}

		// 3. XSS / SSRF / bounds / cross-shop media in ConfigV2 navigation & seo -> 400.
		badDraftMutators := []struct {
			name   string
			mutate func(cfg map[string]any)
		}{
			{
				name: "nav external http",
				mutate: func(cfg map[string]any) {
					cfg["navigation"] = map[string]any{
						"header": []map[string]any{
							{"id": "n1", "label": "Link", "kind": "external", "target": "http://example.com"},
						},
					}
				},
			},
			{
				name: "nav external ssrf metadata ip",
				mutate: func(cfg map[string]any) {
					cfg["navigation"] = map[string]any{
						"header": []map[string]any{
							{"id": "n1", "label": "Meta", "kind": "external", "target": "https://169.254.169.254/latest"},
						},
					}
				},
			},
			{
				name: "nav external localhost",
				mutate: func(cfg map[string]any) {
					cfg["navigation"] = map[string]any{
						"header": []map[string]any{
							{"id": "n1", "label": "Local", "kind": "external", "target": "https://127.0.0.1/admin"},
						},
					}
				},
			},
			{
				name: "nav label xss",
				mutate: func(cfg map[string]any) {
					cfg["navigation"] = map[string]any{
						"header": []map[string]any{
							{"id": "n1", "label": "<script>alert(1)</script>", "kind": "builtin", "target": "/products"},
						},
					}
				},
			},
			{
				name: "seo meta_title xss",
				mutate: func(cfg map[string]any) {
					cfg["seo"] = map[string]any{"meta_title": "<script>alert(1)</script>"}
				},
			},
			{
				name: "seo og_image ssrf",
				mutate: func(cfg map[string]any) {
					cfg["seo"] = map[string]any{"og_image_url": "https://169.254.169.254/og.png"}
				},
			},
			{
				name: "seo og_image cross-shop media",
				mutate: func(cfg map[string]any) {
					cfg["seo"] = map[string]any{"og_image_url": otherShopMedia}
				},
			},
		}
		for _, tc := range badDraftMutators {
			cfg := w2FetchBaseSiteTemplateV2(t, env)
			tc.mutate(cfg)
			env.mustDoJSON(t, http.MethodPut, "/api/v1/seller/site/draft", sellerA.AccessToken, nil, map[string]any{
				"subdomain": subA,
				"config":    cfg,
			}, http.StatusBadRequest)
		}
	})
}
