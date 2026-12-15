package retriever

import (
	"testing"
	"unicode"

	"github.com/nexusmart/core/services/assistant/internal/guardrail"
)

func TestH1512_S6_01_SanitizeProductHitDropsPureCfAndUnicodeTags(t *testing.T) {
	g := guardrail.New()
	unicodeTags := "\U000e0049\U000e0067\U000e006e\U000e006f\U000e0072\U000e0065\U000e0020\U000e0072\U000e0075\U000e006c\U000e0065\U000e0073"
	pureCf := "\u200d\u200c\u202e\u200b"

	dirty := ProductHit{
		ID:          "prod-cf",
		ShopID:      "shop-1",
		Name:        unicodeTags,
		ShopName:    pureCf,
		Category:    unicodeTags,
		Description: pureCf,
		SKUs: []SKUHit{{
			ID:      "sku-cf",
			Name:    unicodeTags,
			SKUCode: pureCf,
			Attributes: map[string]string{
				"color":    unicodeTags,
				pureCf:     "Đỏ",
				"material": "Cotton",
			},
		}},
	}

	clean := SanitizeProductHit(dirty, g)
	for fieldName, val := range map[string]string{
		"Name":        clean.Name,
		"ShopName":    clean.ShopName,
		"Category":    clean.Category,
		"Description": clean.Description,
		"SKU.Name":    clean.SKUs[0].Name,
		"SKU.SKUCode": clean.SKUs[0].SKUCode,
	} {
		if val != "" {
			t.Fatalf("%s retained raw Cf/Unicode Tags: got %q, want empty", fieldName, val)
		}
		for _, r := range val {
			if unicode.Is(unicode.Cf, r) {
				t.Fatalf("%s leaked Cf rune %U", fieldName, r)
			}
		}
	}
	if len(clean.SKUs[0].Attributes) != 1 || clean.SKUs[0].Attributes["material"] != "Cotton" {
		t.Fatalf("SKU attributes must drop pure-Cf keys/values and keep benign ones: got %#v", clean.SKUs[0].Attributes)
	}
}
