package site

import (
	"reflect"
	"testing"
)

func TestExtractTexts(t *testing.T) {
	raw := `{
	  "template_id":"one-page-launch",
	  "theme":{"bg_color":"#fff","logo_url":"/media/a.png","brand_name":"Tên","tagline":"Khẩu hiệu"},
	  "layout":{"archetype":"classic","announcement_text":"Thông báo"},
	  "sections":[{"id":"s1","type":"hero","visible":false,"variant":"split","props":{"title":"Tiêu đề","cta_href":"https://xau.vn/hang-gia"},
	    "blocks":[{"id":"b1","type":"badge","props":{"label":"Nhãn","tone":"accent"}}]},
	    {"id":"s2","type":"featured_products","props":{"title":"","product_ids":["11111111-1111-1111-1111-111111111111"]}}],
	  "pages":{"cart":{"layout":"compact-table","trust_note":"Cam kết"}},
	  "navigation":{"footer_columns":[{"title":"Cột","links":[{"id":"l1","label":"Mục","kind":"external","target":"https://xau.vn"}]}]},
	  "seo":{"meta_title":"SEO","og_image_url":"/media/b.png"},
	  "items":["một","hai"],
	  "future_field":"Trường mới"
	}`
	got, err := ExtractTexts([]byte(raw))
	if err != nil {
		t.Fatal(err)
	}
	want := []TextField{
		{"future_field", "Trường mới"},
		{"items[0]", "một"},
		{"items[1]", "hai"},
		{"layout.announcement_text", "Thông báo"},
		{"navigation.footer_columns[0].links[0].label", "Mục"},
		{"navigation.footer_columns[0].links[0].target", "https://xau.vn"},
		{"navigation.footer_columns[0].title", "Cột"},
		{"pages.cart.trust_note", "Cam kết"},
		{"sections[0].blocks[0].props.label", "Nhãn"},
		{"sections[0].props.cta_href", "https://xau.vn/hang-gia"},
		{"sections[0].props.title", "Tiêu đề"},
		{"seo.meta_title", "SEO"},
		{"theme.brand_name", "Tên"},
		{"theme.tagline", "Khẩu hiệu"},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("texts mismatch\n got %v\nwant %v", got, want)
	}
	if _, err := ExtractTexts([]byte("{")); err == nil {
		t.Fatal("broken JSON must return an error")
	}
}

// Every built-in template must keep its visible copy in scope: at least one text and no colours.
func TestExtractTextsBuiltInTemplates(t *testing.T) {
	for _, tpl := range BuiltInTemplates() {
		raw, err := tpl.ConfigJSON()
		if err != nil {
			t.Fatal(err)
		}
		texts, err := ExtractTexts(raw)
		if err != nil || len(texts) == 0 {
			t.Fatalf("%s: want texts, got %d, %v", tpl.Slug, len(texts), err)
		}
		for _, f := range texts {
			if len(f.Text) == 7 && f.Text[0] == '#' {
				t.Errorf("%s: colour scanned as text at %s", tpl.Slug, f.Path)
			}
		}
	}
}
