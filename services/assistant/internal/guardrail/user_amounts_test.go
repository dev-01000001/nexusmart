package guardrail

import (
	"reflect"
	"strings"
	"testing"
)

func TestExtractUserAmountsVND(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name string
		text string
		want []int64
	}{
		{
			name: "10k budget",
			text: "Có áo thun nào dưới 10k không?",
			want: []int64{10000},
		},
		{
			name: "300k budget",
			text: "Tìm áo dưới 300k giúp mình",
			want: []int64{300000},
		},
		{
			name: "shared-unit range 300 den 400 nghin",
			text: "Tìm áo khoác từ 300 đến 400 nghìn",
			want: []int64{300000, 400000},
		},
		{
			name: "shared-unit hyphen range 300-400k",
			text: "Áo tầm 300-400k có không?",
			want: []int64{300000, 400000},
		},
		{
			name: "shared-unit million range 1 den 1,5 trieu",
			text: "Đồ gia dụng từ 1 đến 1,5 triệu",
			want: []int64{1000000, 1500000},
		},
		{
			name: "formatted grouped VND without currency suffix",
			text: "Tầm 130.000 đến 250.000 hoặc 300,000",
			want: []int64{130000, 250000, 300000},
		},
		{
			name: "bare integer VND amounts",
			text: "Ngân sách khoảng 300000 tới 1500000",
			want: []int64{300000, 1500000},
		},
		{
			name: "million shorthands 1tr, 1,5 trieu, 2tr5",
			text: "Máy khoảng 1tr, 1,5 triệu hoặc 2tr5",
			want: []int64{2500000, 1000000, 1500000},
		},
		{
			name: "adjacent unit range 10k-20k",
			text: "Có món nào 10k-20k không?",
			want: []int64{10000, 20000},
		},
		{
			name: "grouped k amount does not emit unscaled number",
			text: "Ngân sách tối đa 1.500k",
			want: []int64{1500000},
		},
		{
			name: "ignores non-price numbers, years, phones, SKUs, order codes, words with tr",
			text: "Kiểm tra đơn NM-20261212-0001 năm 2026 sđt 0901234567 sku-10000 mã SALE50 áo 250gsm size 42 mua 2 chiếc TV 4K 10k lượt bán 100 trang",
			want: nil,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			got := ExtractUserAmountsVND(tc.text)
			if !reflect.DeepEqual(got, tc.want) {
				t.Errorf("ExtractUserAmountsVND(%q) = %v, want %v", tc.text, got, tc.want)
			}
		})
	}
}

func TestVerifyGrounding_UserStatedBudgetAllowedAndFakePriceBlocked(t *testing.T) {
	t.Parallel()
	eng := New()

	t.Run("user budget 10k allows no-match sentence even with bold price", func(t *testing.T) {
		t.Parallel()
		userAmts := ExtractUserAmountsVND("Có áo thun nào dưới 10k không?")
		for _, sentence := range []string{
			"Cửa hàng hiện chưa có áo thun nào có giá dưới 10.000₫.",
			"Cửa hàng hiện chưa có áo thun nào có giá dưới **10.000₫**.",
		} {
			if bad, reasons := eng.VerifyGrounding(sentence, "shop-bach-dang", nil, GroundingExtras{AmountsVND: userAmts}); bad {
				t.Errorf("expected user budget echo %q to pass, got reasons=%v", sentence, reasons)
			}
		}
		// Unmentioned fabricated price must still be blocked.
		if bad, reasons := eng.VerifyGrounding("Cửa hàng có áo thun giá 99.000₫.", "shop-bach-dang", nil, GroundingExtras{AmountsVND: userAmts}); !bad {
			t.Errorf("expected fabricated 99.000₫ to be blocked, got pass (reasons=%v)", reasons)
		}
		// Fabricated bold product name at user budget must still be blocked.
		if bad, _ := eng.VerifyGrounding("- **Áo Thun Siêu Rẻ Bịa** giá 10.000₫.", "shop-bach-dang", nil, GroundingExtras{AmountsVND: userAmts}); !bad {
			t.Errorf("expected fabricated bold product name to remain blocked even when price matches user budget")
		}
	})

	t.Run("user range 300-400 nghin allows range echo while blocking ungrounded product price", func(t *testing.T) {
		t.Parallel()
		userAmts := ExtractUserAmountsVND("Tìm áo polo từ 300 đến 400 nghìn")
		retrieved := []GroundedProduct{
			{ID: "prod-polo-1", ShopID: "shop-bach-dang", Name: "Áo Polo Cổ Đức", PricesVND: []int64{320000}},
		}
		okText := "Trong tầm từ 300.000₫ đến 400.000₫, cửa hàng có **Áo Polo Cổ Đức** giá 320.000₫."
		if bad, reasons := eng.VerifyGrounding(okText, "shop-bach-dang", retrieved, GroundingExtras{AmountsVND: userAmts}); bad {
			t.Errorf("expected range echo + real product price to pass, got reasons=%v", reasons)
		}
		badText := "Trong tầm từ 300.000₫ đến 400.000₫, **Áo Polo Cổ Đức** đang giảm còn 199.000₫."
		bad, reasons := eng.VerifyGrounding(badText, "shop-bach-dang", retrieved, GroundingExtras{AmountsVND: userAmts})
		if !bad || !strings.Contains(strings.Join(reasons, ","), "199.000₫") {
			t.Errorf("expected fabricated price 199.000₫ to be blocked, bad=%v reasons=%v", bad, reasons)
		}
	})

	t.Run("does not relax ungrounded SKU or voucher codes mentioned by user", func(t *testing.T) {
		t.Parallel()
		userAmts := ExtractUserAmountsVND("Kiểm tra sku-fake-999 và mã SALE50 giá 250k")
		if bad, _ := eng.VerifyGrounding("Mã sku-fake-999 đang còn hàng với giá 250.000₫.", "shop-bach-dang", nil, GroundingExtras{AmountsVND: userAmts}); !bad {
			t.Errorf("expected ungrounded sku-fake-999 to remain blocked")
		}
		if bad, _ := eng.VerifyGrounding("- **SALE50** — giảm 250.000₫", "shop-bach-dang", nil, GroundingExtras{AmountsVND: userAmts}); !bad {
			t.Errorf("expected ungrounded bold voucher code SALE50 to remain blocked")
		}
	})
}
