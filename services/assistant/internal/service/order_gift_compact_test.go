package service

import "testing"

// The model must be able to tell a free gift from a paid line of the same product.
func TestCompactOrderMapMarksGiftItems(t *testing.T) {
	out := compactOrderMap(map[string]any{
		"order_code": "NM-1",
		"items": []any{
			map[string]any{"product_name": "Áo thun", "quantity": 1, "line_total_vnd": 199000, "gift_program_id": ""},
			map[string]any{"product_name": "Áo thun", "quantity": 1, "line_total_vnd": 0, "gift_program_id": "gp-1"},
		},
	}, nil)
	items, _ := out["items"].([]map[string]any)
	if len(items) != 2 {
		t.Fatalf("want 2 items, got %+v", out["items"])
	}
	if _, marked := items[0]["is_gift"]; marked || items[1]["is_gift"] != true {
		t.Fatalf("only the second row is a gift: %+v", items)
	}
}
