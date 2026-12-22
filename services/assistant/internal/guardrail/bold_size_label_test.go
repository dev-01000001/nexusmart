package guardrail

import (
	"strings"
	"testing"
)

// A bold size ("chọn **size L**") is a size, not a product name; blocking it dropped the
// main sentence of every size answer.
func TestVerifyGrounding_BoldSizeIsNotAProductName(t *testing.T) {
	eng := New()
	retrieved := []GroundedProduct{{
		ID: "prod-ao-thun-xam-da", ShopID: "shop-bach-dang",
		Name: "Áo thun Cotton Compact 220gsm Xám đá", PricesVND: []int64{189000},
	}}

	for _, text := range []string{
		"Với chiều cao 1m70, nặng 65kg, bạn nên chọn **size L** để mặc thoải mái.",
		"Bạn nên chọn **size L.**",
		"Bạn có thể chọn **size M hoặc L**.",
		"Bạn có thể chọn **size M hoặc size L**.",
		"Bạn nên chọn **cỡ XL**.",
		"Bạn nên chọn **2XL**.",
		"Tôi gợi ý **M/L**.",
		"Bạn nên mua **size 42**.",
		"Bạn nên chọn **size 41–42**.",
		"Bạn nên chọn **size 42,5**.",
		"Bạn nên chọn **free size**.",
		"- **Size L** rộng rãi, dễ mặc.",
		"Bạn nên chọn **size L**, giá 189.000₫.",
	} {
		if bad, reasons := eng.VerifyGrounding(text, "shop-bach-dang", retrieved, GroundingExtras{}); bad {
			t.Errorf("expected %q to pass, got %v", text, reasons)
		}
	}

	for text, want := range map[string]string{
		"Bạn nên chọn **Áo khoác Gucci size L**.": "ungrounded product name",
		"Bạn nên chọn **size L Áo khoác Gucci**.": "ungrounded product name",
		"Bạn nên mua **Áo Hoodie Premium**.":      "ungrounded product name",
		"Bạn nên chọn **size L**, giá 999.000₫.":  "ungrounded product price",
	} {
		bad, reasons := eng.VerifyGrounding(text, "shop-bach-dang", retrieved, GroundingExtras{})
		if !bad || !strings.Contains(strings.Join(reasons, ","), want) {
			t.Errorf("expected %q to be blocked for %q, got %v", text, want, reasons)
		}
	}
}
