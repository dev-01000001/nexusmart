package site

import (
	"bytes"
	"encoding/json"
	"fmt"
	"strings"
	"testing"
)

func baseV2Map(t *testing.T) map[string]any {
	t.Helper()
	raw, err := BuiltInTemplates()[0].ConfigJSON()
	if err != nil {
		t.Fatalf("base template json: %v", err)
	}
	var m map[string]any
	if err := json.Unmarshal(raw, &m); err != nil {
		t.Fatalf("unmarshal base v2: %v", err)
	}
	return m
}

func TestConfigV2_NavigationAndSEO_ValidAndBackCompat(t *testing.T) {
	// 1. Legacy ConfigV2 without navigation/seo remains 100% valid and omits both keys.
	baseRaw, err := BuiltInTemplates()[0].ConfigJSON()
	if err != nil {
		t.Fatalf("base template json: %v", err)
	}
	v2Old, canonOld, err := ValidateAndCanonicalizeConfigV2ForShop(baseRaw, w2ShopID)
	if err != nil {
		t.Fatalf("legacy v2 config failed: %v", err)
	}
	if v2Old.Navigation != nil || v2Old.SEO != nil {
		t.Fatalf("expected nil navigation/seo for legacy config, got nav=%+v seo=%+v", v2Old.Navigation, v2Old.SEO)
	}
	if strings.Contains(string(canonOld), `"navigation"`) || strings.Contains(string(canonOld), `"seo"`) {
		t.Fatalf("legacy canonical JSON must omit navigation and seo: %s", canonOld)
	}

	// 2. Full navigation (all 7 builtin allowlist targets + page/collection/product/external + max bounds) & SEO.
	m := baseV2Map(t)
	m["navigation"] = map[string]any{
		"header": []any{
			map[string]any{"id": "h1", "label": "Trang chủ", "kind": "builtin", "target": "/"},
			map[string]any{"id": "h2", "label": "Sản phẩm", "kind": "builtin", "target": "/products"},
			map[string]any{"id": "h3", "label": "Flash Sale", "kind": "builtin", "target": "/flash-sale"},
			map[string]any{"id": "h4", "label": "Mã giảm giá", "kind": "builtin", "target": "/vouchers"},
			map[string]any{"id": "h5", "label": "Bộ sưu tập", "kind": "collection", "target": "gom-tuyen-chon"},
			map[string]any{"id": "h6", "label": "Bảo quản", "kind": "page", "target": "huong-dan-bao-quan"},
			map[string]any{"id": "h7", "label": "Nổi bật", "kind": "product", "target": "binh-gom-bat-trang-01"},
			map[string]any{"id": "h8", "label": "Kênh YouTube", "kind": "external", "target": "https://youtube.com/@myshop", "open_in_new_tab": true},
		},
		"footer_columns": []any{
			map[string]any{
				"id":    "col-1",
				"title": "Về cửa hàng",
				"links": []any{
					map[string]any{"id": "f1", "label": "Giới thiệu", "kind": "builtin", "target": "/about"},
					map[string]any{"id": "f2", "label": "Chính sách", "kind": "builtin", "target": "/policies"},
					map[string]any{"id": "f3", "label": "Tra cứu đơn", "kind": "builtin", "target": "/track-order"},
					map[string]any{"id": "f4", "label": "Trang giới thiệu", "kind": "page", "target": "about"},
				},
			},
			map[string]any{
				"title": "Liên kết ngoài", // optional FooterColumn.id omitted
				"links": []any{
					map[string]any{"id": "f1", "label": "Website chính", "kind": "external", "target": "https://example.com/shop?ref=footer", "open_in_new_tab": true},
				},
			},
			map[string]any{
				"id":    "col-3",
				"title": "Khám phá",
				"links": func() []any {
					links := make([]any, MaxNavFooterLinksPerColumn)
					for i := 0; i < MaxNavFooterLinksPerColumn; i++ {
						links[i] = map[string]any{
							"id":     fmt.Sprintf("k-%d", i+1),
							"label":  fmt.Sprintf("Mục %d", i+1),
							"kind":   "collection",
							"target": fmt.Sprintf("bo-suu-tap-%d", i+1),
						}
					}
					return links
				}(),
			},
		},
	}
	m["seo"] = map[string]any{
		"meta_title":       "  Gốm Bát Tràng — Thủ công tinh xảo  ",
		"meta_description": "Sản phẩm gốm sứ thủ công giao toàn quốc, đổi trả dễ dàng.",
		"og_image_url":     w2OwnImage,
	}

	raw := mustMarshal(t, m)
	cfg, canon, err := ValidateAndCanonicalizeConfigV2ForShop(raw, w2ShopID)
	if err != nil {
		t.Fatalf("valid navigation+seo failed: %v", err)
	}
	if cfg.Navigation == nil || len(cfg.Navigation.Header) != 8 || len(cfg.Navigation.FooterColumns) != 3 {
		t.Fatalf("unexpected navigation parsed: %+v", cfg.Navigation)
	}
	if !cfg.Navigation.Header[7].OpenInNewTab {
		t.Fatalf("expected open_in_new_tab=true preserved")
	}
	if cfg.SEO == nil || cfg.SEO.MetaTitle != "Gốm Bát Tràng — Thủ công tinh xảo" || cfg.SEO.OGImageURL != w2OwnImage {
		t.Fatalf("unexpected seo parsed: %+v", cfg.SEO)
	}
	// Idempotent re-validation through main entry point.
	if _, canon2, err := ValidateAndCanonicalizeConfigForShop(canon, w2ShopID); err != nil || !bytes.Equal(canon, canon2) {
		t.Fatalf("canonical output not idempotent: err=%v", err)
	}

	// 3. Empty navigation/seo objects are allowed.
	mEmpty := baseV2Map(t)
	mEmpty["navigation"] = map[string]any{}
	mEmpty["seo"] = map[string]any{}
	if _, _, err := ValidateAndCanonicalizeConfigV2ForShop(mustMarshal(t, mEmpty), w2ShopID); err != nil {
		t.Fatalf("empty navigation/seo should be allowed: %v", err)
	}
}

func TestConfigV2_Navigation_Rejects(t *testing.T) {
	makeNav := func(nav map[string]any) []byte {
		m := baseV2Map(t)
		m["navigation"] = nav
		return mustMarshal(t, m)
	}
	link := func(id, label, kind, target string) map[string]any {
		return map[string]any{"id": id, "label": label, "kind": kind, "target": target}
	}

	nineLinks := make([]any, 9)
	for i := range nineLinks {
		nineLinks[i] = link(fmt.Sprintf("id-%d", i), "Link", "builtin", "/products")
	}
	fourCols := make([]any, 4)
	for i := range fourCols {
		fourCols[i] = map[string]any{
			"id":    fmt.Sprintf("c-%d", i),
			"title": "Cột",
			"links": []any{link("l1", "Sản phẩm", "builtin", "/products")},
		}
	}

	cases := map[string]map[string]any{
		"header > 8":           {"header": nineLinks},
		"footer > 3 cols":      {"footer_columns": fourCols},
		"footer col 0 links":   {"footer_columns": []any{map[string]any{"id": "c1", "title": "Hỗ trợ", "links": []any{}}}},
		"footer col 9 links":   {"footer_columns": []any{map[string]any{"id": "c1", "title": "Hỗ trợ", "links": nineLinks}}},
		"footer col empty tit": {"footer_columns": []any{map[string]any{"id": "c1", "title": "   ", "links": []any{link("l1", "SP", "builtin", "/products")}}}},
		"footer col title 41":  {"footer_columns": []any{map[string]any{"id": "c1", "title": strings.Repeat("a", 41), "links": []any{link("l1", "SP", "builtin", "/products")}}}},
		"footer col dup id": {
			"footer_columns": []any{
				map[string]any{"id": "c1", "title": "Cột 1", "links": []any{link("l1", "SP", "builtin", "/products")}},
				map[string]any{"id": "c1", "title": "Cột 2", "links": []any{link("l2", "GT", "builtin", "/about")}},
			},
		},
		"footer col space id":  {"footer_columns": []any{map[string]any{"id": "   ", "title": "Cột", "links": []any{link("l1", "SP", "builtin", "/products")}}}},
		"footer dup link id":   {"footer_columns": []any{map[string]any{"id": "c1", "title": "Cột", "links": []any{link("l1", "SP", "builtin", "/products"), link("l1", "GT", "builtin", "/about")}}}},
		"header dup id":        {"header": []any{link("h1", "SP", "builtin", "/products"), link("h1", "GT", "builtin", "/about")}},
		"empty link id":        {"header": []any{link("", "SP", "builtin", "/products")}},
		"link id > 64":         {"header": []any{link(strings.Repeat("a", 65), "SP", "builtin", "/products")}},
		"empty label":          {"header": []any{link("h1", "   ", "builtin", "/products")}},
		"label > 40":           {"header": []any{link("h1", strings.Repeat("a", 41), "builtin", "/products")}},
		"label xss":            {"header": []any{link("h1", "<script>x</script>", "builtin", "/products")}},
		"unknown kind":         {"header": []any{link("h1", "SP", "custom", "/products")}},
		"builtin legacy vi":    {"header": []any{link("h1", "SP", "builtin", "/san-pham")}},
		"builtin disallowed":   {"header": []any{link("h1", "Admin", "builtin", "/admin")}},
		"builtin with query":   {"header": []any{link("h1", "SP", "builtin", "/products?x=1")}},
		"page bad slug upper":  {"header": []any{link("h1", "Trang", "page", "About")}},
		"page bad slug slash":  {"header": []any{link("h1", "Trang", "page", "a/b")}},
		"page slug > 80":       {"header": []any{link("h1", "Trang", "page", strings.Repeat("a", 81))}},
		"collection bad slug":  {"header": []any{link("h1", "BST", "collection", "a_b")}},
		"product empty slug":   {"header": []any{link("h1", "SP", "product", "")}},
		"external http":        {"header": []any{link("h1", "Web", "external", "http://example.com")}},
		"external relative":    {"header": []any{link("h1", "Web", "external", "/products")}},
		"external proto rel":   {"header": []any{link("h1", "Web", "external", "//example.com")}},
		"external javascript":  {"header": []any{link("h1", "Web", "external", "javascript:alert(1)")}},
		"external userinfo":    {"header": []any{link("h1", "Web", "external", "https://user:pass@example.com/a")}},
		"external user only":   {"header": []any{link("h1", "Web", "external", "https://user@example.com/a")}},
		"external ip v4":       {"header": []any{link("h1", "Web", "external", "https://127.0.0.1/a")}},
		"external metadata ip": {"header": []any{link("h1", "Web", "external", "https://169.254.169.254/latest")}},
		"external ipv6":        {"header": []any{link("h1", "Web", "external", "https://[::1]/a")}},
		"external localhost":   {"header": []any{link("h1", "Web", "external", "https://localhost/a")}},
		"external internal":    {"header": []any{link("h1", "Web", "external", "https://gateway.internal/a")}},
		"external single lbl":  {"header": []any{link("h1", "Web", "external", "https://gateway:8080/a")}},
		"external too long":    {"header": []any{link("h1", "Web", "external", "https://example.com/"+strings.Repeat("a", 500))}},
		"unknown nav field":    {"header": []any{}, "extra": 1},
		"unknown link field":   {"header": []any{map[string]any{"id": "h1", "label": "SP", "kind": "builtin", "target": "/products", "extra": true}}},
	}

	for name, nav := range cases {
		t.Run(name, func(t *testing.T) {
			if _, _, err := ValidateAndCanonicalizeConfigV2ForShop(makeNav(nav), w2ShopID); err == nil {
				t.Fatalf("expected navigation rejection for %s", name)
			}
		})
	}
}

func TestConfigV2_SEO_Rejects(t *testing.T) {
	otherMedia := "/media/shops/99999999-2222-4333-8444-555555555555/" + strings.Repeat("a", 64) + ".png"
	makeSEO := func(seo map[string]any) []byte {
		m := baseV2Map(t)
		m["seo"] = seo
		return mustMarshal(t, m)
	}
	cases := map[string]map[string]any{
		"meta_title > 70":        {"meta_title": strings.Repeat("ả", 71)},
		"meta_description > 160": {"meta_description": strings.Repeat("b", 161)},
		"meta_title script":      {"meta_title": "<script>alert(1)</script>"},
		"meta_title newline":     {"meta_title": "line1\nline2"},
		"meta_desc newline":      {"meta_description": "line1\nline2"},
		"og other shop media":    {"og_image_url": otherMedia},
		"og svg":                 {"og_image_url": "https://cdn.example.com/og.svg"},
		"og ssrf ip":             {"og_image_url": "https://169.254.169.254/og.png"},
		"og http":                {"og_image_url": "http://cdn.example.com/og.png"},
		"og javascript":          {"og_image_url": "javascript:alert(1)"},
		"unknown seo field":      {"meta_title": "OK", "keywords": "nope"},
	}
	for name, seo := range cases {
		t.Run(name, func(t *testing.T) {
			if _, _, err := ValidateAndCanonicalizeConfigV2ForShop(makeSEO(seo), w2ShopID); err == nil {
				t.Fatalf("expected seo rejection for %s", name)
			}
		})
	}
	// Empty shopID fails closed on /media/shops/ for seo.og_image_url.
	if _, _, err := ValidateAndCanonicalizeConfigV2(makeSEO(map[string]any{"og_image_url": w2OwnImage})); err == nil {
		t.Fatal("expected ValidateAndCanonicalizeConfigV2 (empty shopID) to reject /media/shops/ og_image_url")
	}
}

func TestConfigV2_ShopMediaOwnership(t *testing.T) {
	otherMedia := "/media/shops/99999999-2222-4333-8444-555555555555/" + strings.Repeat("b", 64) + ".jpg"

	mutators := map[string]func(m map[string]any, img string){
		"theme.logo_url": func(m map[string]any, img string) {
			m["theme"].(map[string]any)["logo_url"] = img
		},
		"theme.banner_url": func(m map[string]any, img string) {
			m["theme"].(map[string]any)["banner_url"] = img
		},
		"hero.image_url": func(m map[string]any, img string) {
			m["sections"] = []any{
				map[string]any{
					"id": "s1", "type": "hero", "visible": true,
					"props": map[string]any{"title": "Hero", "image_url": img},
				},
			}
		},
		"banner.image_url": func(m map[string]any, img string) {
			m["sections"] = []any{
				map[string]any{
					"id": "s1", "type": "banner", "visible": true,
					"props": map[string]any{"title": "Banner", "image_url": img},
				},
			}
		},
		"image_block.image_url": func(m map[string]any, img string) {
			m["sections"] = []any{
				map[string]any{
					"id": "s1", "type": "lookbook", "visible": true,
					"props": map[string]any{"title": "Lookbook"},
					"blocks": []any{
						map[string]any{
							"id": "b1", "type": "image",
							"props": map[string]any{"image_url": img, "alt": "Ảnh", "caption": "", "aspect": "4:3"},
						},
					},
				},
			}
		},
	}

	for name, mutate := range mutators {
		t.Run(name, func(t *testing.T) {
			ownMap := baseV2Map(t)
			mutate(ownMap, w2OwnImage)
			if _, _, err := ValidateAndCanonicalizeConfigV2ForShop(mustMarshal(t, ownMap), w2ShopID); err != nil {
				t.Fatalf("%s own shop media rejected: %v", name, err)
			}

			otherMap := baseV2Map(t)
			mutate(otherMap, otherMedia)
			if _, _, err := ValidateAndCanonicalizeConfigV2ForShop(mustMarshal(t, otherMap), w2ShopID); err == nil {
				t.Fatalf("%s other shop media MUST be rejected", name)
			}
		})
	}
}

func TestApplyTemplateToConfig_PreservesNavigationAndSEO(t *testing.T) {
	existingMap := baseV2Map(t)
	existingMap["theme"].(map[string]any)["brand_name"] = "Gốm Làng Nghề"
	existingMap["theme"].(map[string]any)["logo_url"] = w2OwnImage
	existingMap["navigation"] = map[string]any{
		"header": []any{
			map[string]any{"id": "nav-1", "label": "Bộ sưu tập", "kind": "collection", "target": "gom-tuyen-chon"},
			map[string]any{"id": "nav-2", "label": "Bảo quản", "kind": "page", "target": "huong-dan-bao-quan"},
		},
		"footer_columns": []any{
			map[string]any{
				"id":    "col-1",
				"title": "Hỗ trợ",
				"links": []any{
					map[string]any{"id": "f-1", "label": "Chính sách", "kind": "builtin", "target": "/policies"},
				},
			},
		},
	}
	existingMap["seo"] = map[string]any{
		"meta_title":       "Gốm Làng Nghề — Trang chủ",
		"meta_description": "Sản phẩm gốm thủ công Bát Tràng.",
		"og_image_url":     w2OwnImage,
	}
	existingRaw := mustMarshal(t, existingMap)

	newTmplJSON, err := BuiltInTemplates()[1].ConfigJSON() // editorial
	if err != nil {
		t.Fatalf("editorial template json: %v", err)
	}

	merged, err := ApplyTemplateToConfigForShop(newTmplJSON, existingRaw, "Fallback", "Desc", w2ShopID)
	if err != nil {
		t.Fatalf("ApplyTemplateToConfigForShop: %v", err)
	}
	v2, _, err := ValidateAndCanonicalizeConfigV2ForShop(merged, w2ShopID)
	if err != nil {
		t.Fatalf("ValidateAndCanonicalizeConfigV2ForShop merged: %v", err)
	}
	if v2.TemplateID != "editorial" {
		t.Fatalf("expected template switched to editorial, got %q", v2.TemplateID)
	}
	if v2.Theme.LogoURL != w2OwnImage || v2.Theme.BrandName != "Gốm Làng Nghề" {
		t.Fatalf("expected brand/logo preserved, got %+v", v2.Theme)
	}
	if v2.Navigation == nil || len(v2.Navigation.Header) != 2 || len(v2.Navigation.FooterColumns) != 1 {
		t.Fatalf("expected navigation preserved, got %+v", v2.Navigation)
	}
	if v2.Navigation.Header[0].Target != "gom-tuyen-chon" || v2.Navigation.FooterColumns[0].Links[0].Target != "/policies" {
		t.Fatalf("navigation items altered: %+v", v2.Navigation)
	}
	if v2.SEO == nil || v2.SEO.MetaTitle != "Gốm Làng Nghề — Trang chủ" || v2.SEO.OGImageURL != w2OwnImage {
		t.Fatalf("expected seo preserved, got %+v", v2.SEO)
	}

	// Legacy 4-arg ApplyTemplateToConfig also preserves navigation & non-shop-media seo.
	existingMap["theme"].(map[string]any)["logo_url"] = "/banners/vietnam-workshop.jpg"
	existingMap["seo"].(map[string]any)["og_image_url"] = "https://cdn.example.com/og.jpg"
	merged4, err := ApplyTemplateToConfig(newTmplJSON, mustMarshal(t, existingMap), "Fallback", "Desc")
	if err != nil {
		t.Fatalf("ApplyTemplateToConfig (4-arg): %v", err)
	}
	v2Four, _, err := ValidateAndCanonicalizeConfigV2(merged4)
	if err != nil {
		t.Fatalf("ValidateAndCanonicalizeConfigV2 merged4: %v", err)
	}
	if v2Four.Navigation == nil || len(v2Four.Navigation.Header) != 2 || v2Four.SEO == nil || v2Four.SEO.OGImageURL != "https://cdn.example.com/og.jpg" {
		t.Fatalf("4-arg ApplyTemplateToConfig lost nav/seo: nav=%+v seo=%+v", v2Four.Navigation, v2Four.SEO)
	}
}
