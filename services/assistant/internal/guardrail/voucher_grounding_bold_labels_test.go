package guardrail

import (
	"strings"
	"testing"
)

func TestVerifyGrounding_VoucherKnownAmounts(t *testing.T) {
	eng := New()

	t.Run("grounded voucher amounts pass even with empty product retrieval", func(t *testing.T) {
		cases := []struct {
			text    string
			amounts []int64
		}{
			{
				text:    "Mã NHACOBE10 giảm 10%, tối đa 40.000₫ cho đơn từ 250.000₫.",
				amounts: []int64{40000, 250000},
			},
			{
				text:    "Mã MEVABE25 giảm 25.000₫ cho đơn từ 200.000₫, mua thêm 5.000₫ để dùng.",
				amounts: []int64{25000, 200000, 5000},
			},
			{
				text:    "Giỏ hàng tạm tính 990.000₫ đủ điều kiện dùng mã NHACOBE10, ước tính giảm 40.000₫.",
				amounts: []int64{990000, 40000, 250000},
			},
		}
		for _, tc := range cases {
			if bad, reasons := eng.VerifyGrounding(tc.text, "shop-nha-co-be", nil, GroundingExtras{AmountsVND: tc.amounts}); bad {
				t.Errorf("expected grounded voucher text %q to pass, got reasons=%v", tc.text, reasons)
			}
		}
	})

	t.Run("fabricated voucher amounts are blocked", func(t *testing.T) {
		badCases := []struct {
			name    string
			text    string
			amounts []int64
		}{
			{
				name:    "empty retrieval and no known amounts",
				text:    "Mã NHACOBE10 giảm 10%, tối đa 40.000₫ cho đơn từ 250.000₫.",
				amounts: nil,
			},
			{
				name:    "hallucinated max discount",
				text:    "Mã NHACOBE10 giảm 10%, tối đa 99.000₫ cho đơn từ 250.000₫.",
				amounts: []int64{40000, 250000},
			},
			{
				name:    "hallucinated min order",
				text:    "Mã MEVABE25 giảm 25.000₫ cho đơn từ 100.000₫.",
				amounts: []int64{25000, 200000},
			},
		}
		for _, tc := range badCases {
			if bad, reasons := eng.VerifyGrounding(tc.text, "shop-nha-co-be", nil, GroundingExtras{AmountsVND: tc.amounts}); !bad {
				t.Errorf("%s: expected hallucinated amount in %q to be blocked (reasons=%v)", tc.name, tc.text, reasons)
			}
		}
	})

	t.Run("bold voucher code allowed via GroundingExtras while fake bold product still blocked", func(t *testing.T) {
		extras := GroundingExtras{
			AmountsVND:   []int64{40000, 250000},
			VoucherCodes: []string{"NHACOBE10"},
		}
		okLine := "- **NHACOBE10** — giảm 10%, tối đa 40.000₫ cho đơn từ 250.000₫"
		if bad, reasons := eng.VerifyGrounding(okLine, "shop-nha-co-be", nil, extras); bad {
			t.Errorf("expected grounded bold voucher code to pass, got reasons=%v", reasons)
		}
		badLine := "- **Áo Khoác Bịa** — giá 40.000₫"
		if bad, reasons := eng.VerifyGrounding(badLine, "shop-nha-co-be", nil, extras); !bad {
			t.Errorf("expected fabricated bold product to be blocked, got pass (reasons=%v)", reasons)
		}
	})
}

func TestVerifyGrounding_CommonBoldFieldLabelsWithoutColon(t *testing.T) {
	eng := New()
	retrieved := []GroundedProduct{
		{
			ID:        "prod-but-chi-24",
			ShopID:    "shop-nha-co-be",
			Name:      "Bộ bút chì màu gỗ 24 sắc",
			PricesVND: []int64{120000},
		},
	}

	t.Run("common field labels without trailing colon pass in lists and table cells", func(t *testing.T) {
		okLines := []string{
			"- **Phân loại** 24 màu",
			"- **Số lượng** 2 hộp",
			"- **Giá** 120.000₫",
			"- **Giá bán** 120.000₫",
			"- **Tình trạng** Còn hàng",
			"- **Quy cách** Hộp 24 cây",
			"- **Kích thước** 18 cm",
			"- **Màu sắc** 24 màu",
			"- **Chất liệu** Gỗ tự nhiên",
			"- **Mã giảm giá** NHACOBE10",
			"- **Điều kiện** Đơn từ 120.000₫",
			"- **Hạn dùng** 31/12/2026",
			"- **Tạm tính** 120.000₫",
			"- **Phí vận chuyển** 0₫",
			"- **Tổng cộng** 120.000₫",
			"- **Trạng thái** Đang giao",
			"- **Mã đơn** NM-2026-1001",
			"| **Phân loại** | **Số lượng** | **Giá bán** | **Tình trạng** |",
		}
		for _, line := range okLines {
			if bad, reasons := eng.VerifyGrounding(line, "shop-nha-co-be", retrieved, GroundingExtras{}); bad {
				t.Errorf("expected bold field label line %q to pass, got reasons=%v", line, reasons)
			}
		}
	})

	t.Run("fabricated bold product names remain blocked", func(t *testing.T) {
		badLines := []string{
			"- **Bộ Bút Sáp Dầu 48 Màu Giả Mạo**",
			"- **Xe Đẩy Em Bé Siêu Nhẹ** — Giá 120.000₫",
			"- **Sữa Bột Nhập Khẩu Bịa** 2 hộp",
		}
		for _, line := range badLines {
			bad, reasons := eng.VerifyGrounding(line, "shop-nha-co-be", retrieved, GroundingExtras{})
			if !bad {
				t.Errorf("expected fabricated bold product %q to be blocked", line)
			}
			if !strings.Contains(strings.Join(reasons, ","), "ungrounded product name") {
				t.Errorf("expected ungrounded product name reason for %q, got %v", line, reasons)
			}
		}
	})
}
