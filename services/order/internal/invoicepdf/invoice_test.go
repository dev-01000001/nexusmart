package invoicepdf

import (
	"bytes"
	"fmt"
	"os"
	"regexp"
	"testing"
	"time"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	"google.golang.org/protobuf/types/known/timestamppb"
)

func sampleOrder(items int) *orderv1.Order {
	o := &orderv1.Order{
		OrderCode:              "NM-20261221-22A252A2",
		Status:                 orderv1.OrderStatus_ORDER_STATUS_COMPLETED,
		PaymentMethod:          orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_VIETQR,
		PaymentStatus:          "SUCCEEDED",
		FlashSaleDiscountVnd:   20_000,
		ShopProgramDiscountVnd: 15_000,
		ShopVoucherDiscountVnd: 30_000,
		ShippingFeeVnd:         32_000,
		TrackingCode:           "GHN123456789",
		CreatedAt:              timestamppb.New(time.Date(2026, 12, 21, 7, 5, 0, 0, time.UTC)),
		DeliveredAt:            timestamppb.New(time.Date(2026, 12, 23, 3, 40, 0, 0, time.UTC)),
		ShippingAddress: &orderv1.OrderAddressSnapshot{
			RecipientName: "Nguyễn Thị Ánh Nguyệt", RecipientPhone: "0901234567",
			StreetAddress: "Số 128/45 đường Nguyễn Thị Minh Khai, khu phố 3", WardName: "Phường Bến Nghé", ProvinceName: "Thành phố Hồ Chí Minh",
		},
	}
	for i := 0; i < items; i++ {
		it := &orderv1.OrderItem{ProductName: "Áo thun cotton cổ tròn 🎁 form rộng dệt kim mềm mại thoáng khí số " + fmt.Sprint(i+1), SkuName: "Trắng / Size M", UnitPriceVnd: 199_000, Quantity: 2}
		o.Items = append(o.Items, it)
		o.SubtotalVnd += it.UnitPriceVnd * int64(it.Quantity)
	}
	o.Items = append(o.Items, &orderv1.OrderItem{ProductName: "Áo thun cotton cổ tròn", SkuName: "Trắng / Size M", UnitPriceVnd: 199_000, Quantity: 1, GiftProgramId: "gp-1"})
	o.TotalPayableVnd = o.SubtotalVnd - 20_000 - 15_000 - 30_000 + 32_000
	o.VatBps, o.VatVnd = 800, (o.TotalPayableVnd*800+5_400)/10_800
	return o
}

func TestSummaryLinesAddUpToTotal(t *testing.T) {
	o := sampleOrder(3)
	o.PlatformVoucherDiscountVnd, o.ShopFreeshipDiscountVnd, o.FreeshipDiscountVnd, o.CoinsDiscountVnd = 1_000, 2_000, 3_000, 4_000
	o.TotalPayableVnd -= 10_000
	var sum int64
	for _, l := range summaryLines(o) {
		sum += l.vnd
	}
	if sum != o.TotalPayableVnd {
		t.Fatalf("summary lines add up to %d, total payable is %d", sum, o.TotalPayableVnd)
	}
	var rows int64
	for _, it := range o.Items {
		rows += unitPrice(it) * int64(it.Quantity)
	}
	if rows != o.SubtotalVnd {
		t.Fatalf("item rows add up to %d, goods total is %d", rows, o.SubtotalVnd)
	}
}

func TestVATLabel(t *testing.T) {
	for bps, want := range map[int32]string{800: "8%", 1000: "10%", 850: "8,5%", 825: "8,25%"} {
		if got := vatLabel(bps); got != "Đã gồm thuế GTGT ("+want+")" {
			t.Errorf("vatLabel(%d) = %q", bps, got)
		}
	}
}

func TestRender(t *testing.T) {
	pages := regexp.MustCompile(`/Type /Page\s`)
	for _, tc := range []struct{ items, minPages int }{{1, 1}, {4, 1}, {60, 3}} {
		pdf, err := Render(Invoice{Order: sampleOrder(tc.items), ShopName: "Bạch Đằng Cotton", RefundedVND: 100_000})
		if err != nil {
			t.Fatalf("%d items: %v", tc.items, err)
		}
		if !bytes.HasPrefix(pdf, []byte("%PDF-")) {
			t.Fatalf("%d items: not a PDF", tc.items)
		}
		if got := len(pages.FindAll(pdf, -1)); got < tc.minPages {
			t.Errorf("%d items: %d pages, want at least %d", tc.items, got, tc.minPages)
		}
		if dir := os.Getenv("INVOICE_SAMPLE_DIR"); dir != "" {
			if err := os.WriteFile(fmt.Sprintf("%s/invoice-%d.pdf", dir, tc.items), pdf, 0o600); err != nil {
				t.Fatal(err)
			}
		}
	}
	// Several orders in one file: every invoice starts on its own page.
	long, short := Invoice{Order: sampleOrder(60), ShopName: "Bạch Đằng Cotton"}, Invoice{Order: sampleOrder(1), ShopName: "Bạch Đằng Cotton"}
	count := func(invoices ...Invoice) int {
		pdf, err := Render(invoices...)
		if err != nil {
			t.Fatal(err)
		}
		return len(pages.FindAll(pdf, -1))
	}
	if got, want := count(short, long, short), 2*count(short)+count(long); got != want {
		t.Errorf("three orders in one file: %d pages, want %d", got, want)
	}

	if _, err := Render(Invoice{Order: &orderv1.Order{}}); err != nil {
		t.Fatalf("empty order must still render: %v", err)
	}
}

func TestBarRuns(t *testing.T) {
	bars, modules, err := barRuns("NM-20261221-22A252A2")
	if err != nil {
		t.Fatal(err)
	}
	// Code 128: every symbol is 3 bars in 11 modules, the stop symbol is 4 bars in 13.
	symbols := (modules - 13) / 11
	if (modules-13)%11 != 0 || len(bars) != 3*symbols+4 {
		t.Fatalf("%d bars in %d modules is not a Code 128 symbol", len(bars), modules)
	}
	if last := bars[len(bars)-1]; bars[0].start != 0 || last.start+last.width != modules {
		t.Errorf("symbol must start and end with a bar: first %+v, last %+v, %d modules", bars[0], last, modules)
	}
	if w := float64(modules) * barModuleW; w > contentW/2 {
		t.Errorf("barcode is %.1f mm wide, the header column is %.1f mm", w, contentW/2)
	}
}

func TestPaymentLabel(t *testing.T) {
	const (
		cod    = orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_COD
		vietqr = orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_VIETQR
	)
	for _, tc := range []struct {
		method    orderv1.OrderPaymentMethod
		status    orderv1.OrderStatus
		payStatus string
		refunded  int64
		want      string
	}{
		{cod, orderv1.OrderStatus_ORDER_STATUS_CONFIRMED, "PENDING", 0, "Chưa thanh toán, thu khi giao hàng"},
		{cod, orderv1.OrderStatus_ORDER_STATUS_COMPLETED, "PENDING", 0, "Đã thanh toán khi nhận hàng"},
		{cod, orderv1.OrderStatus_ORDER_STATUS_CANCELLED, "CANCELLED", 0, "Không thu tiền"},
		{cod, orderv1.OrderStatus_ORDER_STATUS_RETURNED, "CANCELLED", 0, "Không thu tiền"},
		{vietqr, orderv1.OrderStatus_ORDER_STATUS_PENDING, "PENDING", 0, "Chưa thanh toán"},
		{vietqr, orderv1.OrderStatus_ORDER_STATUS_SHIPPING, "SUCCEEDED", 0, "Đã thanh toán"},
		{vietqr, orderv1.OrderStatus_ORDER_STATUS_COMPLETED, "SUCCEEDED", 40_000, "Đã hoàn tiền một phần"},
		{vietqr, orderv1.OrderStatus_ORDER_STATUS_RETURNED, "REFUNDED", 100_000, "Đã hoàn tiền"},
	} {
		o := &orderv1.Order{PaymentMethod: tc.method, Status: tc.status, PaymentStatus: tc.payStatus, TotalPayableVnd: 100_000}
		if got := PaymentLabel(o, tc.refunded); got != tc.want {
			t.Errorf("%s/%s/%s refunded %d: got %q, want %q", tc.method, tc.status, tc.payStatus, tc.refunded, got, tc.want)
		}
	}
}
