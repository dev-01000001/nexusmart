// Package invoicepdf renders the A4 order invoice that buyers and sellers download (UC-PAY08).
package invoicepdf

import (
	_ "embed"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/boombuler/barcode/code128"
	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	"github.com/signintech/gopdf"
	"golang.org/x/text/unicode/norm"
)

const (
	pageW    = 210.0
	pageH    = 297.0
	margin   = 18.0
	contentW = pageW - 2*margin
	footerY  = pageH - 24.0

	regular = "regular"
	bold    = "bold"

	mmPerPT = 25.4 / 72.0

	barModuleW = 0.254 // narrowest bar: 3 dots on a 300 dpi printer
	barcodeH   = 11.0
)

// Item table columns: left edge and width in mm.
const (
	nameX, nameW   = margin, 88.0
	priceX, priceW = 108.0, 30.0
	qtyX, qtyW     = 138.0, 16.0
	totalX, totalW = 154.0, 38.0
	sumX, sumW     = 96.0, 58.0
)

type color struct{ r, g, b uint8 }

var (
	ink   = color{24, 24, 27}
	muted = color{98, 98, 107}
	line  = color{212, 212, 216}
)

//go:embed fonts/LiberationSans-Regular.ttf
var regularTTF []byte

//go:embed fonts/LiberationSans-Bold.ttf
var boldTTF []byte

// vietnamTime is fixed UTC+7 so dates never depend on the container's tzdata.
var vietnamTime = time.FixedZone("ICT", 7*60*60)

// Invoice is everything printed on the document. Order must carry the money snapshot stored at
// checkout; nothing is recomputed from live prices.
type Invoice struct {
	Order       *orderv1.Order
	ShopName    string
	RefundedVND int64
}

type amountLine struct {
	label string
	vnd   int64
}

// Render returns one PDF with every invoice, each on its own pages with its own page numbers.
func Render(invoices ...Invoice) ([]byte, error) {
	title := fmt.Sprintf("Hóa đơn đặt hàng (%d đơn)", len(invoices))
	if len(invoices) == 1 {
		title = "Hóa đơn đặt hàng " + invoices[0].Order.GetOrderCode()
	}
	pdf := &gopdf.GoPdf{}
	pdf.Start(gopdf.Config{Unit: gopdf.UnitMM, PageSize: gopdf.Rect{W: pageW, H: pageH}})
	pdf.SetInfo(gopdf.PdfInfo{Title: title, Producer: "NexusMart"})
	if err := pdf.AddTTFFontData(regular, regularTTF); err != nil {
		return nil, fmt.Errorf("load regular font: %w", err)
	}
	if err := pdf.AddTTFFontData(bold, boldTTF); err != nil {
		return nil, fmt.Errorf("load bold font: %w", err)
	}

	w := &writer{pdf: pdf}
	for _, inv := range invoices {
		first := pdf.GetNumberOfPages() + 1
		w.newPage()
		w.header(inv)
		w.parties(inv)
		w.items(inv.Order.GetItems())
		w.totals(inv)
		w.footers(inv.Order.GetOrderCode(), first)
		if w.err != nil {
			return nil, fmt.Errorf("render invoice %s: %w", inv.Order.GetOrderCode(), w.err)
		}
	}
	return pdf.GetBytesPdfReturnErr()
}

func (w *writer) header(inv Invoice) {
	o := inv.Order
	const halfW = contentW / 2
	top := w.y

	w.font(bold, 15, ink)
	w.y += w.text(margin, halfW-4, gopdf.Left, orDash(inv.ShopName))
	w.font(regular, 9, muted)
	w.y += w.text(margin, halfW-4, gopdf.Left, "Cửa hàng trên NexusMart")
	leftBottom := w.y

	w.y = top
	w.font(bold, 15, ink)
	w.y += w.text(margin+halfW, halfW, gopdf.Right, "HÓA ĐƠN ĐẶT HÀNG")
	w.font(regular, 9, muted)
	w.y += w.text(margin+halfW, halfW, gopdf.Right, "Mã đơn hàng: "+o.GetOrderCode())
	if created := o.GetCreatedAt(); created != nil {
		w.y += w.text(margin+halfW, halfW, gopdf.Right, "Ngày đặt: "+formatTime(created.AsTime()))
	}
	w.barcode(margin+contentW, o.GetOrderCode())

	w.y = max(w.y, leftBottom) + 4
	w.rule(margin, contentW, 0.3, ink)
	w.y += 5
}

func (w *writer) parties(inv Invoice) {
	o := inv.Order
	addr := o.GetShippingAddress()
	const colW = contentW/2 - 5

	column := func(x float64, heading, lead string, lines ...string) float64 {
		w.font(regular, 8.5, muted)
		y := w.y
		y += w.textAt(x, y, colW, gopdf.Left, heading) + 0.5
		w.font(bold, 10.5, ink)
		y += w.textAt(x, y, colW, gopdf.Left, lead) + 0.5
		w.font(regular, 9.5, ink)
		for _, l := range lines {
			y += w.textAt(x, y, colW, gopdf.Left, l)
		}
		return y
	}

	left := column(margin, "Người nhận", orDash(addr.GetRecipientName()),
		addr.GetRecipientPhone(),
		joinNonEmpty(", ", addr.GetStreetAddress(), addr.GetWardName(), addr.GetProvinceName()))

	details := []string{
		paymentMethodLabel(o.GetPaymentMethod()),
		"Trạng thái đơn: " + orderStatusLabel(o.GetStatus()),
	}
	if delivered := o.GetDeliveredAt(); delivered != nil {
		details = append(details, "Ngày giao: "+formatTime(delivered.AsTime()))
	}
	if code := strings.TrimSpace(o.GetTrackingCode()); code != "" {
		details = append(details, "Mã vận đơn: "+code)
	}
	right := column(margin+contentW/2+5, "Thanh toán", PaymentLabel(o, inv.RefundedVND), details...)

	w.y = max(left, right) + 6
}

func (w *writer) items(items []*orderv1.OrderItem) {
	head := func() {
		w.font(bold, 9, ink)
		h := w.textAt(nameX, w.y, nameW, gopdf.Left, "Sản phẩm")
		w.textAt(priceX, w.y, priceW, gopdf.Right, "Đơn giá")
		w.textAt(qtyX, w.y, qtyW, gopdf.Right, "SL")
		w.textAt(totalX, w.y, totalW, gopdf.Right, "Thành tiền")
		w.y += h + 1.5
		w.rule(margin, contentW, 0.3, ink)
		w.y += 2.5
	}
	head()
	for _, it := range items {
		name := orDash(it.GetProductName())
		note := itemNote(it)

		w.font(bold, 9.5, ink)
		rowH := w.height(nameW, name)
		w.font(regular, 8.5, muted)
		rowH += w.height(nameW, note)
		if w.y+rowH+5 > footerY {
			w.newPage()
			head()
		}

		w.font(bold, 9.5, ink)
		y := w.y + w.textAt(nameX, w.y, nameW, gopdf.Left, name)
		w.font(regular, 8.5, muted)
		w.textAt(nameX, y, nameW, gopdf.Left, note)
		w.font(regular, 9.5, ink)
		// List price × quantity, so the lines add up to "Tạm tính"; discounts are itemised below.
		w.textAt(priceX, w.y, priceW, gopdf.Right, formatVND(unitPrice(it)))
		w.textAt(qtyX, w.y, qtyW, gopdf.Right, strconv.Itoa(int(it.GetQuantity())))
		w.textAt(totalX, w.y, totalW, gopdf.Right, formatVND(unitPrice(it)*int64(it.GetQuantity())))
		w.y += rowH + 2
		w.rule(margin, contentW, 0.15, line)
		w.y += 2.5
	}
}

func (w *writer) totals(inv Invoice) {
	o := inv.Order
	lines := summaryLines(o)
	const rowH = 5.6
	// Keep the whole summary together so a total never lands alone on the next page.
	if w.y+float64(len(lines)+5)*rowH+14 > footerY {
		w.newPage()
	}
	w.y += 1.5
	row := func(face string, size float64, l amountLine) {
		w.font(face, size, ink)
		w.textAt(sumX, w.y, sumW, gopdf.Left, l.label)
		w.textAt(totalX, w.y, totalW, gopdf.Right, formatVND(l.vnd))
		w.y += rowH
	}
	for _, l := range lines {
		row(regular, 9.5, l)
	}
	w.y += 0.8
	w.rule(sumX, totalX+totalW-sumX, 0.3, ink)
	w.y += 2.4
	row(bold, 11.5, amountLine{"Tổng thanh toán", o.GetTotalPayableVnd()})
	if o.GetVatVnd() > 0 {
		row(regular, 9.5, amountLine{vatLabel(o.GetVatBps()), o.GetVatVnd()})
	}
	if inv.RefundedVND > 0 {
		w.y += 1.5
		row(regular, 9.5, amountLine{"Đã hoàn tiền", -inv.RefundedVND})
		row(bold, 9.5, amountLine{"Còn lại sau hoàn tiền", o.GetTotalPayableVnd() - inv.RefundedVND})
	}
}

// footers closes the invoice whose first page is `first`; it must be the last one drawn so far.
func (w *writer) footers(orderCode string, first int) {
	last := w.pdf.GetNumberOfPages()
	for page := first; page <= last && w.err == nil; page++ {
		if w.err = w.pdf.SetPage(page); w.err != nil {
			return
		}
		w.y = footerY + 2
		w.rule(margin, contentW, 0.15, line)
		w.y += 2.5
		w.font(regular, 8, muted)
		w.textAt(margin, w.y, contentW-32, gopdf.Left,
			"Hóa đơn này xác nhận đơn hàng "+orderCode+" trên NexusMart, không thay thế hóa đơn điện tử theo quy định về thuế.")
		w.textAt(pageW-margin-30, w.y, 30, gopdf.Right, fmt.Sprintf("Trang %d/%d", page-first+1, last-first+1))
	}
}

// summaryLines lists every amount between the goods total and the payable total. Zero discounts are
// omitted; goods and shipping always show.
func summaryLines(o *orderv1.Order) []amountLine {
	lines := []amountLine{{"Tạm tính", o.GetSubtotalVnd()}}
	add := func(label string, vnd int64) {
		if vnd != 0 {
			lines = append(lines, amountLine{label, vnd})
		}
	}
	add("Giảm giá Flash Sale", -o.GetFlashSaleDiscountVnd())
	add("Giảm giá chương trình cửa hàng", -o.GetShopProgramDiscountVnd())
	add("Mã giảm giá của cửa hàng", -o.GetShopVoucherDiscountVnd())
	add("Mã giảm giá NexusMart", -o.GetPlatformVoucherDiscountVnd())
	lines = append(lines, amountLine{"Phí vận chuyển", o.GetShippingFeeVnd()})
	add("Cửa hàng hỗ trợ phí vận chuyển", -o.GetShopFreeshipDiscountVnd())
	add("NexusMart hỗ trợ phí vận chuyển", -o.GetFreeshipDiscountVnd())
	add("Trừ Xu NexusMart", -o.GetCoinsDiscountVnd())
	return lines
}

// vatLabel names the VAT already inside the total: 800 is "8%", 850 is "8,5%".
func vatLabel(bps int32) string {
	percent := strconv.FormatFloat(float64(bps)/100, 'f', -1, 64)
	return "Đã gồm thuế GTGT (" + strings.Replace(percent, ".", ",", 1) + "%)"
}

// unitPrice is the list price, or 0 for a gift: gifts are not part of the goods total.
func unitPrice(it *orderv1.OrderItem) int64 {
	if it.GetGiftProgramId() != "" {
		return 0
	}
	return it.GetUnitPriceVnd()
}

func itemNote(it *orderv1.OrderItem) string {
	gift := ""
	if it.GetGiftProgramId() != "" {
		gift = "Quà tặng (giá bán " + formatVND(it.GetUnitPriceVnd()) + ")"
	}
	return joinNonEmpty(" · ", it.GetSkuName(), gift)
}

// PaymentLabel states in words whether money has changed hands for this order.
func PaymentLabel(o *orderv1.Order, refundedVND int64) string {
	if refundedVND > 0 {
		if refundedVND >= o.GetTotalPayableVnd() {
			return "Đã hoàn tiền"
		}
		return "Đã hoàn tiền một phần"
	}
	paid := strings.EqualFold(o.GetPaymentStatus(), "SUCCEEDED")
	switch st := o.GetStatus(); {
	case o.GetTotalPayableVnd() == 0:
		return "Không phải thanh toán"
	case st == orderv1.OrderStatus_ORDER_STATUS_CANCELLED && !paid:
		return "Không thu tiền"
	case paid:
		return "Đã thanh toán"
	case o.GetPaymentMethod() != orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_COD:
		return "Chưa thanh toán"
	case st == orderv1.OrderStatus_ORDER_STATUS_DELIVERED,
		st == orderv1.OrderStatus_ORDER_STATUS_COMPLETED,
		st == orderv1.OrderStatus_ORDER_STATUS_RETURN_REQUESTED:
		return "Đã thanh toán khi nhận hàng"
	case st == orderv1.OrderStatus_ORDER_STATUS_RETURNED:
		return "Không thu tiền"
	default:
		return "Chưa thanh toán, thu khi giao hàng"
	}
}

func paymentMethodLabel(m orderv1.OrderPaymentMethod) string {
	switch m {
	case orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_COD:
		return "Thanh toán khi nhận hàng (COD)"
	case orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_VIETQR:
		return "Chuyển khoản VietQR"
	case orderv1.OrderPaymentMethod_ORDER_PAYMENT_METHOD_ZALOPAY:
		return "Ví ZaloPay"
	default:
		return "—"
	}
}

func orderStatusLabel(s orderv1.OrderStatus) string {
	switch s {
	case orderv1.OrderStatus_ORDER_STATUS_PENDING:
		return "Chờ thanh toán"
	case orderv1.OrderStatus_ORDER_STATUS_CONFIRMED:
		return "Đã xác nhận"
	case orderv1.OrderStatus_ORDER_STATUS_PREPARING:
		return "Đang chuẩn bị"
	case orderv1.OrderStatus_ORDER_STATUS_SHIPPING:
		return "Đang giao"
	case orderv1.OrderStatus_ORDER_STATUS_DELIVERED:
		return "Đã giao"
	case orderv1.OrderStatus_ORDER_STATUS_COMPLETED:
		return "Hoàn tất"
	case orderv1.OrderStatus_ORDER_STATUS_CANCELLED:
		return "Đã hủy"
	case orderv1.OrderStatus_ORDER_STATUS_RETURN_REQUESTED:
		return "Yêu cầu trả hàng/hoàn tiền"
	case orderv1.OrderStatus_ORDER_STATUS_RETURNED:
		return "Trả hàng/Hoàn tiền"
	default:
		return "—"
	}
}

// formatVND groups thousands with dots and uses a real minus sign, matching the web app.
func formatVND(amount int64) string {
	sign := ""
	if amount < 0 {
		sign, amount = "−", -amount
	}
	digits := strconv.FormatInt(amount, 10)
	for i := len(digits) - 3; i > 0; i -= 3 {
		digits = digits[:i] + "." + digits[i:]
	}
	return sign + digits + "₫"
}

func formatTime(t time.Time) string {
	return t.In(vietnamTime).Format("15:04 02/01/2006")
}

func orDash(s string) string {
	if strings.TrimSpace(s) == "" {
		return "—"
	}
	return s
}

func joinNonEmpty(sep string, parts ...string) string {
	kept := parts[:0:0]
	for _, p := range parts {
		if p = strings.TrimSpace(p); p != "" {
			kept = append(kept, p)
		}
	}
	return strings.Join(kept, sep)
}

// clean composes Vietnamese diacritics into single glyphs (NFC) and flattens line breaks.
func clean(s string) string {
	return strings.Join(strings.Fields(norm.NFC.String(s)), " ")
}

// writer keeps the vertical cursor and the first drawing error, so layout code reads top to bottom.
type writer struct {
	pdf   *gopdf.GoPdf
	y     float64
	lineH float64
	err   error
}

func (w *writer) newPage() {
	w.pdf.AddPage()
	w.y = margin
}

func (w *writer) font(face string, sizePT float64, c color) {
	if w.err != nil {
		return
	}
	w.err = w.pdf.SetFont(face, "", sizePT)
	w.pdf.SetTextColor(c.r, c.g, c.b)
	w.lineH = sizePT * mmPerPT * 1.4
}

func (w *writer) wrap(width float64, s string) []string {
	if s = clean(s); s == "" || w.err != nil {
		return nil
	}
	lines, err := w.pdf.SplitTextWithWordWrap(s, width)
	w.err = err
	return lines
}

func (w *writer) height(width float64, s string) float64 {
	return float64(len(w.wrap(width, s))) * w.lineH
}

// textAt draws s wrapped inside [x, x+width] from y down and returns the height used.
func (w *writer) textAt(x, y, width float64, align int, s string) float64 {
	lines := w.wrap(width, s)
	for i, l := range lines {
		if w.err != nil {
			return 0
		}
		w.pdf.SetXY(x, y+float64(i)*w.lineH)
		w.err = w.pdf.CellWithOption(&gopdf.Rect{W: width, H: w.lineH}, strings.TrimSpace(l),
			gopdf.CellOption{Align: align | gopdf.Middle})
	}
	return float64(len(lines)) * w.lineH
}

func (w *writer) text(x, width float64, align int, s string) float64 {
	return w.textAt(x, w.y, width, align, s)
}

func (w *writer) rule(x, width, thickness float64, c color) {
	w.pdf.SetStrokeColor(c.r, c.g, c.b)
	w.pdf.SetLineWidth(thickness)
	w.pdf.Line(x, w.y, x+width, w.y)
}

// barcode draws the order code as Code 128 ending at the right edge, so a scanner can type it into
// the order search box.
func (w *writer) barcode(right float64, code string) {
	if code == "" || w.err != nil {
		return
	}
	bars, modules, err := barRuns(code)
	if err != nil {
		w.err = fmt.Errorf("encode barcode: %w", err)
		return
	}
	w.y += 2.5
	left := right - float64(modules)*barModuleW
	w.pdf.SetFillColor(0, 0, 0)
	for _, b := range bars {
		w.pdf.RectFromUpperLeftWithStyle(left+float64(b.start)*barModuleW, w.y, float64(b.width)*barModuleW, barcodeH, "F")
	}
	w.y += barcodeH
}

type barRun struct{ start, width int }

// barRuns returns the black bars of the Code 128 symbol for code, and the symbol's width, in modules.
func barRuns(code string) (bars []barRun, modules int, err error) {
	img, err := code128.Encode(code)
	if err != nil {
		return nil, 0, err
	}
	modules = img.Bounds().Dx()
	for x := 0; x < modules; x++ {
		if r, _, _, _ := img.At(x, 0).RGBA(); r != 0 {
			continue
		}
		if n := len(bars); n > 0 && bars[n-1].start+bars[n-1].width == x {
			bars[n-1].width++
		} else {
			bars = append(bars, barRun{x, 1})
		}
	}
	return bars, modules, nil
}
