package guardrail

import "testing"

func TestReviewR4_F13_GroundingCODShortPricesAndMultiUnitTotals(t *testing.T) {
	eng := New()

	shirt := []GroundedProduct{
		{
			ID:        "prod-ao-thun-1",
			ShopID:    "shop-bach-dang",
			Name:      "Áo thun Cotton",
			PricesVND: []int64{250000},
		},
	}

	// (b) Scenario 2 from review-night.md: "cod" substring must NOT exempt hallucinated prices or bold product names.
	t.Run("cod_must_not_exempt_fake_product_or_price", func(t *testing.T) {
		badCases := []string{
			"Sản phẩm **iPhone 99 Giả Mạo** giá 1.000đ, hỗ trợ COD.",
			"Sản phẩm **iPhone 99 Giả Mạo** giá 1.000đ, thanh toán COD tận nơi.",
			"Sản phẩm **Áo Khoác Bịa** giá 99.000đ, có mã barcode chính hãng.",
			"Sản phẩm **Tai Nghe Bịa** giá 199.000đ, nhập code giảm giá.",
		}
		for _, txt := range badCases {
			if bad, reasons := eng.VerifyGrounding(txt, "shop-bach-dang", nil, GroundingExtras{}); !bad {
				t.Errorf("expected hallucination with COD/barcode/code to be flagged, got pass for %q (reasons=%v)", txt, reasons)
			}
		}
	})

	// (b) Legitimate COD limit/fee policy sentences remain allowed.
	t.Run("cod_fee_and_limit_policy_allowed", func(t *testing.T) {
		okCases := []string{
			"Theo chính sách thanh toán, đơn COD áp dụng tối đa 5.000.000 VNĐ.",
			"Hạn mức thanh toán COD tối đa là 5 triệu đồng.",
			"Phí thu hộ COD là 15.000đ cho mỗi đơn hàng.",
		}
		for _, txt := range okCases {
			if bad, reasons := eng.VerifyGrounding(txt, "shop-bach-dang", nil, GroundingExtras{}); bad {
				t.Errorf("expected COD fee/limit policy %q to pass, got reasons=%v", txt, reasons)
			}
		}
	})

	// (c) Abbreviated Vietnamese prices ("150k", "2,5 triệu", "250 nghìn") must be parsed and checked.
	t.Run("abbreviated_prices_flagged_when_ungrounded", func(t *testing.T) {
		badCases := []string{
			"Bạn có thể mua iPhone 99 giá 150k tại cửa hàng.",
			"Mẫu điện thoại mới có giá 2,5 triệu đồng.",
			"Sản phẩm này đang bán 2,5 triệu.",
			"Giá bán ưu đãi chỉ 99 nghìn.",
			"Áo thun Cotton hiện có giá 150k.",
		}
		for _, txt := range badCases {
			if bad, _ := eng.VerifyGrounding(txt, "shop-bach-dang", nil, GroundingExtras{}); !bad {
				t.Errorf("expected ungrounded abbreviated price in %q to be flagged on empty retrieval", txt)
			}
		}
		// Wrong abbreviated price even when a product is retrieved.
		if bad, _ := eng.VerifyGrounding("Sản phẩm **Áo thun Cotton** đang bán giá 150k.", "shop-bach-dang", shirt, GroundingExtras{}); !bad {
			t.Errorf("expected mismatched abbreviated price 150k (vs 250000) to be flagged")
		}
		if bad, _ := eng.VerifyGrounding("Sản phẩm **Áo thun Cotton** đang bán giá 2,5 triệu.", "shop-bach-dang", shirt, GroundingExtras{}); !bad {
			t.Errorf("expected mismatched abbreviated price 2,5 triệu (vs 250000) to be flagged")
		}
	})

	t.Run("abbreviated_prices_pass_when_matching_grounded_and_ignore_non_price_units", func(t *testing.T) {
		okCases := []string{
			"Sản phẩm **Áo thun Cotton** có giá 250k.",
			"Sản phẩm **Áo thun Cotton** có giá 250 nghìn.",
			"Camera độ phân giải 4K, trọng lượng nhẹ 2kg, giao nhanh 5km.",
			"Sản phẩm đã đạt 10k lượt bán và 2k đánh giá tích cực.",
		}
		for _, txt := range okCases {
			if bad, reasons := eng.VerifyGrounding(txt, "shop-bach-dang", shirt, GroundingExtras{}); bad {
				t.Errorf("expected %q to pass grounding, got reasons=%v", txt, reasons)
			}
		}
		// Million-level grounded product matching "2,5 triệu".
		expensive := []GroundedProduct{{ID: "prod-sofa-1", ShopID: "shop-bach-dang", Name: "Bàn gỗ sồi", PricesVND: []int64{2500000}}}
		if bad, reasons := eng.VerifyGrounding("Sản phẩm **Bàn gỗ sồi** có giá 2,5 triệu.", "shop-bach-dang", expensive, GroundingExtras{}); bad {
			t.Errorf("expected 2,5 triệu to match 2500000, got reasons=%v", reasons)
		}
	})

	// (d) Multi-unit totals = exact integer multiple of a grounded unit price must NOT be blocked.
	t.Run("multi_unit_total_allowed_but_wrong_unit_or_wrong_total_blocked", func(t *testing.T) {
		okTotals := []string{
			"2 chiếc **Áo thun Cotton** có tổng cộng 500.000đ.",
			"Mua 3 áo **Áo thun Cotton** (250.000đ/chiếc), thành tiền 750.000đ.",
			"Tổng cộng 4 sản phẩm là 1 triệu.",
			"Tổng tiền của bạn là 500k.",
		}
		for _, txt := range okTotals {
			if bad, reasons := eng.VerifyGrounding(txt, "shop-bach-dang", shirt, GroundingExtras{}); bad {
				t.Errorf("expected multi-unit total %q to pass grounding, got reasons=%v", txt, reasons)
			}
		}

		badPrices := []string{
			// Wrong single-unit price (2x real price, no quantity or total cue).
			"Sản phẩm **Áo thun Cotton** có giá 500.000đ.",
			// Wrong total math (2 * 250k != 600k).
			"2 chiếc **Áo thun Cotton** có tổng cộng 600.000đ.",
		}
		for _, txt := range badPrices {
			if bad, _ := eng.VerifyGrounding(txt, "shop-bach-dang", shirt, GroundingExtras{}); !bad {
				t.Errorf("expected invalid price/total %q to be flagged", txt)
			}
		}
	})
}
