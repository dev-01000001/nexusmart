package site

import (
	"encoding/json"
	"strings"
	"testing"
)

const w2ShopID = "11111111-2222-4333-8444-555555555555"

var w2OwnImage = "/media/shops/" + w2ShopID + "/" + strings.Repeat("a", 64) + ".webp"

func TestW2PageBlocks_AllFiveTypesCanonical(t *testing.T) {
	in := `[
	 {"type":"heading","props":{"text":"  Câu chuyện  ","level":"h2"}},
	 {"type":"paragraph","props":{"text":"Dòng 1\nDòng 2"}},
	 {"type":"list","props":{"style":"ordered","items":["Một","Hai"]}},
	 {"type":"image","props":{"image_url":"` + w2OwnImage + `","alt":"Ảnh","caption":"","aspect":"4:3"}},
	 {"type":"faq","props":{"title":"Hỏi đáp","items":[{"question":"Đổi trả?","answer":"Trong 7 ngày."}]}}
	]`
	out, err := ValidatePageBlocks([]byte(in), w2ShopID)
	if err != nil {
		t.Fatalf("ValidatePageBlocks: %v", err)
	}
	var got []map[string]any
	if err := json.Unmarshal(out, &got); err != nil || len(got) != 5 {
		t.Fatalf("canonical output %s: %v", out, err)
	}
	if got[0]["props"].(map[string]any)["text"] != "Câu chuyện" {
		t.Fatalf("heading text not trimmed: %s", out)
	}
	if empty, err := ValidatePageBlocks(nil, w2ShopID); err != nil || string(empty) != "[]" {
		t.Fatalf("empty blocks: %q %v", empty, err)
	}
}

func TestW2PageBlocks_OptionalID(t *testing.T) {
	id40 := strings.Repeat("a", 40)
	in := `[
	 {"id":"blk-1","type":"heading","props":{"text":"Tiêu đề","level":"h2"}},
	 {"type":"paragraph","props":{"text":"Không có id"}},
	 {"id":"` + id40 + `","type":"paragraph","props":{"text":"Có id 40 ký tự"}},
	 {"type":"paragraph","props":{"text":"Khối thứ hai không có id"}}
	]`
	out, err := ValidatePageBlocks([]byte(in), w2ShopID)
	if err != nil {
		t.Fatalf("ValidatePageBlocks with optional id: %v", err)
	}
	var got []map[string]any
	if err := json.Unmarshal(out, &got); err != nil || len(got) != 4 {
		t.Fatalf("canonical output %s: %v", out, err)
	}
	if got[0]["id"] != "blk-1" || got[2]["id"] != id40 {
		t.Fatalf("expected valid ids preserved, got %s", out)
	}
	if _, has := got[1]["id"]; has {
		t.Fatalf("omitted id should be omitted in canonical JSON, got %s", out)
	}
	if _, has := got[3]["id"]; has {
		t.Fatalf("second omitted id should be omitted in canonical JSON, got %s", out)
	}

	rejectCases := map[string]string{
		"uppercase id":          `[{"id":"Blk-1","type":"paragraph","props":{"text":"x"}}]`,
		"underscore id":         `[{"id":"blk_1","type":"paragraph","props":{"text":"x"}}]`,
		"space in id":           `[{"id":"blk 1","type":"paragraph","props":{"text":"x"}}]`,
		"whitespace only id":    `[{"id":"   ","type":"paragraph","props":{"text":"x"}}]`,
		"id too long 41":        `[{"id":"` + strings.Repeat("a", 41) + `","type":"paragraph","props":{"text":"x"}}]`,
		"special char id":       `[{"id":"blk.1","type":"paragraph","props":{"text":"x"}}]`,
		"duplicate id":          `[{"id":"blk-1","type":"paragraph","props":{"text":"x"}},{"id":"blk-1","type":"heading","props":{"text":"y","level":"h2"}}]`,
		"unknown field with id": `[{"id":"blk-1","type":"paragraph","props":{"text":"x"},"unknown":true}]`,
	}
	for name, payload := range rejectCases {
		t.Run(name, func(t *testing.T) {
			if out, err := ValidatePageBlocks([]byte(payload), w2ShopID); err == nil {
				t.Fatalf("expected rejection for %s, got %s", name, out)
			}
		})
	}
}

func TestW2PageBlocks_Rejects(t *testing.T) {
	block := func(typ, props string) string { return `[{"type":"` + typ + `","props":` + props + `}]` }
	many := make([]string, MaxPageBlocks+1)
	for i := range many {
		many[i] = `{"type":"paragraph","props":{"text":"x"}}`
	}
	cases := map[string]string{
		"script in paragraph":       block("paragraph", `{"text":"<script>alert(1)</script>"}`),
		"inline handler":            block("heading", `{"text":"x onclick=alert(1)","level":"h2"}`),
		"javascript image":          block("image", `{"image_url":"javascript:alert(1)","alt":"","caption":"","aspect":""}`),
		"svg image":                 block("image", `{"image_url":"https://cdn.example.com/a.svg","alt":"","caption":"","aspect":""}`),
		"metadata ip image":         block("image", `{"image_url":"https://169.254.169.254/latest/meta-data","alt":"","caption":"","aspect":""}`),
		"internal host image":       block("image", `{"image_url":"https://minio.internal/a.png","alt":"","caption":"","aspect":""}`),
		"http image":                block("image", `{"image_url":"http://cdn.example.com/a.png","alt":"","caption":"","aspect":""}`),
		"other shop media":          block("image", `{"image_url":"/media/shops/99999999-2222-4333-8444-555555555555/`+strings.Repeat("a", 64)+`.png","alt":"","caption":"","aspect":""}`),
		"missing image url":         block("image", `{"image_url":"","alt":"","caption":"","aspect":""}`),
		"bad aspect":                block("image", `{"image_url":"`+w2OwnImage+`","alt":"","caption":"","aspect":"2:1"}`),
		"unknown type":              block("html", `{"text":"x"}`),
		"unknown prop":              block("paragraph", `{"text":"x","html":"<b>"}`),
		"unknown block field":       `[{"type":"paragraph","props":{"text":"x"},"extra":"nope"}]`,
		"duplicate key":             `[{"type":"paragraph","type":"heading","props":{"text":"x"}}]`,
		"duplicate nested key":      block("paragraph", `{"text":"x","text":"y"}`),
		"heading level h1":          block("heading", `{"text":"x","level":"h1"}`),
		"heading newline":           block("heading", `{"text":"a\nb","level":"h2"}`),
		"heading too long":          block("heading", `{"text":"`+strings.Repeat("a", 161)+`","level":"h2"}`),
		"empty paragraph":           block("paragraph", `{"text":"   "}`),
		"list no items":             block("list", `{"style":"bullet","items":[]}`),
		"list 31 items":             block("list", `{"style":"bullet","items":[`+strings.TrimSuffix(strings.Repeat(`"x",`, 31), ",")+`]}`),
		"list bad style":            block("list", `{"style":"dash","items":["x"]}`),
		"faq no items":              block("faq", `{"title":"","items":[]}`),
		"faq answer too long":       block("faq", `{"title":"","items":[{"question":"q","answer":"`+strings.Repeat("a", 1501)+`"}]}`),
		"props not object":          block("paragraph", `"x"`),
		"props missing":             `[{"type":"paragraph"}]`,
		"root object":               `{"type":"paragraph"}`,
		"trailing token":            `[] []`,
		"too deep":                  block("paragraph", `{"text":[[[[["x"]]]]]}`),
		"more than 40 blocks":       "[" + strings.Join(many, ",") + "]",
		"larger than 64 KiB":        block("paragraph", `{"text":"`+strings.Repeat("a", MaxPageBlocksBytes)+`"}`),
		"data uri text":             block("paragraph", `{"text":"data:text/html;base64,xx"}`),
		"null byte":                 block("paragraph", `{"text":"a\u0000b"}`),
		"faq question with iframe":  block("faq", `{"title":"","items":[{"question":"<iframe src=x>","answer":"a"}]}`),
		"list item with css url()":  block("list", `{"style":"bullet","items":["url(javascript:x)"]}`),
		"image alt with style tag":  block("image", `{"image_url":"`+w2OwnImage+`","alt":"<style>","caption":"","aspect":""}`),
		"image encoded other shop":  block("image", `{"image_url":"/media/shops/%39999/`+strings.Repeat("a", 64)+`.png","alt":"","caption":"","aspect":""}`),
		"image traversal own shop":  block("image", `{"image_url":"/media/shops/`+w2ShopID+`/../x/`+strings.Repeat("a", 64)+`.png","alt":"","caption":"","aspect":""}`),
		"image media bad file name": block("image", `{"image_url":"/media/shops/`+w2ShopID+`/logo.png","alt":"","caption":"","aspect":""}`),
	}
	for name, in := range cases {
		t.Run(name, func(t *testing.T) {
			if out, err := ValidatePageBlocks([]byte(in), w2ShopID); err == nil {
				t.Fatalf("expected rejection, got %s", out)
			}
		})
	}
}

func TestW2ShopMediaOwnership(t *testing.T) {
	file := strings.Repeat("b", 64) + ".png"
	ok := []string{
		"/media/shops/" + w2ShopID + "/" + file,
		"/banners/campaign-everyday.jpg",
		"https://cdn.example.com/media/x.jpg",
	}
	for _, u := range ok {
		if _, err := ValidateShopImageURL("img", u, w2ShopID); err != nil {
			t.Errorf("%s: unexpected error %v", u, err)
		}
	}
	bad := []string{
		"/media/shops/99999999-2222-4333-8444-555555555555/" + file,
		"/MEDIA/shops/" + w2ShopID + "/" + file,
		"/media/shops/" + strings.ToUpper(w2ShopID) + "x/" + file,
		"/media/shops/" + w2ShopID + "/" + file + "?x=1",
		"/media/shops/" + w2ShopID + "/sub/" + file,
		"/%6Dedia/shops/99999999-2222-4333-8444-555555555555/" + file,
		"/media//shops/99999999-2222-4333-8444-555555555555/" + file,
		"/banners/../media/shops/x/" + file,
		"https://shop.example.com/media/shops/99999999-2222-4333-8444-555555555555/" + file,
	}
	for _, u := range bad {
		if _, err := ValidateShopImageURL("img", u, w2ShopID); err == nil {
			t.Errorf("%s: expected rejection", u)
		}
	}
	if _, err := ValidateShopImageURL("img", "/media/shops/"+w2ShopID+"/"+file, ""); err == nil {
		t.Error("empty owner shop id must reject /media/shops/ paths")
	}
}

func TestW2PageSlug(t *testing.T) {
	for _, s := range []string{"huong-dan-bao-quan", "about", "policies", " FAQ-2026 ", strings.Repeat("a", 80)} {
		if _, err := NormalizePageSlug(s); err != nil {
			t.Errorf("%q: unexpected error %v", s, err)
		}
	}
	for _, s := range []string{"", "-a", "a-", "a--b", "a_b", "trang-giới-thiệu", strings.Repeat("a", 81), "a/b"} {
		if _, err := NormalizePageSlug(s); err == nil || strings.HasPrefix(err.Error(), "SITE_PAGE_RESERVED_SLUG") {
			t.Errorf("%q: want INVALID_SITE_PAGE, got %v", s, err)
		}
	}
	for _, s := range []string{"products", "collections", "pages", "search", "flash-sale", "vouchers", "cart", "checkout",
		"orders", "track-order", "account", "login", "register", "forgot-password", "reset-password",
		"api", "s", "seller", "admin", "media", "robots", "sitemap", "new", "Edit"} {
		if _, err := NormalizePageSlug(s); err == nil || !strings.HasPrefix(err.Error(), "SITE_PAGE_RESERVED_SLUG:") {
			t.Errorf("%q: want SITE_PAGE_RESERVED_SLUG, got %v", s, err)
		}
	}
	if !IsSystemPageSlug("about") || !IsSystemPageSlug("policies") || IsSystemPageSlug("faq") {
		t.Fatal("IsSystemPageSlug mismatch")
	}
}

func TestW2PageMeta(t *testing.T) {
	if _, err := ValidatePageMeta("Giới thiệu", "SEO", "Mô tả", w2OwnImage, w2ShopID); err != nil {
		t.Fatalf("valid meta: %v", err)
	}
	for name, m := range map[string][4]string{
		"empty title":        {"", "", "", ""},
		"title 121":          {strings.Repeat("a", 121), "", "", ""},
		"meta title 71":      {"t", strings.Repeat("a", 71), "", ""},
		"meta desc 161":      {"t", "", strings.Repeat("a", 161), ""},
		"og other shop":      {"t", "", "", "/media/shops/99999999-2222-4333-8444-555555555555/" + strings.Repeat("a", 64) + ".png"},
		"og dot segment":     {"t", "", "", "/./media/shops/99999999-2222-4333-8444-555555555555/" + strings.Repeat("a", 64) + ".png"},
		"og abs dot segment": {"t", "", "", "https://cdn.example.com/./media/shops/99999999-2222-4333-8444-555555555555/" + strings.Repeat("a", 64) + ".png"},
		"og svg":             {"t", "", "", "https://cdn.example.com/og.svg"},
		"og javascript":      {"t", "", "", "javascript:alert(1)"},
		"og metadata ip":     {"t", "", "", "https://169.254.169.254/og.png"},
		"title with <script": {"<script>", "", "", ""},
	} {
		if _, err := ValidatePageMeta(m[0], m[1], m[2], m[3], w2ShopID); err == nil {
			t.Errorf("%s: expected rejection", name)
		}
	}
}
