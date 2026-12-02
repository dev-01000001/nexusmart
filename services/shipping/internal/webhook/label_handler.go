package webhook

import (
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/shipping/internal/carrier"
	"github.com/nexusmart/core/services/shipping/internal/labelpdf"
	"github.com/nexusmart/core/services/shipping/internal/service"
	"github.com/nexusmart/core/services/shipping/internal/store"
)

const labelContentSecurityPolicy = "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'none'"

func formatVNDLabel(amount int64) string {
	neg := amount < 0
	var digits string
	if neg {
		digits = strconv.FormatUint(uint64(-amount), 10)
	} else {
		digits = strconv.FormatUint(uint64(amount), 10)
	}
	n := len(digits)
	if n <= 3 {
		if neg {
			return "-" + digits + "₫"
		}
		return digits + "₫"
	}
	var b strings.Builder
	if neg {
		b.WriteByte('-')
	}
	rem := n % 3
	if rem == 0 {
		rem = 3
	}
	b.WriteString(digits[:rem])
	for i := rem; i < n; i += 3 {
		b.WriteByte('.')
		b.WriteString(digits[i : i+3])
	}
	b.WriteString("₫")
	return b.String()
}

// LabelHandler renders a printable HTML shipping label with JWT object-level authorization (SHP-B8).
type LabelHandler struct {
	svc *service.ShippingService
}

// NewLabelHandler constructs a shipping label HTTP handler.
func NewLabelHandler(svc *service.ShippingService) *LabelHandler {
	return &LabelHandler{svc: svc}
}

func writeLabelJSONError(w http.ResponseWriter, statusCode int, message string) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(statusCode)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": message})
}

// ServeHTTP handles GET /labels/{tracking_code} (and optional .html/.pdf suffix).
// Expects auth.HTTPMiddleware(jwtMgr, true) to have validated the end-user JWT.
func (h *LabelHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	claims, ok := auth.ClaimsFromContext(r.Context())
	if !ok || claims.Service != "" {
		writeLabelJSONError(w, http.StatusUnauthorized, "unauthenticated")
		return
	}

	rawCode := strings.TrimSpace(chi.URLParam(r, "tracking_code"))
	rawCode = strings.TrimSuffix(rawCode, ".html")
	rawCode = strings.TrimSuffix(rawCode, ".pdf")
	if rawCode == "" {
		writeLabelJSONError(w, http.StatusBadRequest, "tracking_code is required")
		return
	}

	sh, _, err := h.svc.GetShipment(r.Context(), "", rawCode, "")
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeLabelJSONError(w, http.StatusNotFound, "shipment not found")
			return
		}
		writeLabelJSONError(w, http.StatusInternalServerError, "failed to load shipment")
		return
	}

	// Object-level authorization: staff with orders.read or carriers.read, seller owning the shop,
	// or buyer_id owner (independent of role). Service tokens are rejected above.
	canAdminRead := auth.HasCapability(claims, auth.CapOrdersRead) || auth.HasCapability(claims, auth.CapCarriersRead)
	isShopOwner := auth.HasRole(claims, auth.RoleSeller) && claims.ShopID != "" && claims.ShopID == sh.ShopID
	isBuyerOwner := sh.BuyerID != "" && sh.BuyerID == claims.UserID()
	if !canAdminRead && !isShopOwner && !isBuyerOwner {
		writeLabelJSONError(w, http.StatusForbidden, "forbidden")
		return
	}

	fromProv, fromWard := h.svc.ResolveLocationNames(r.Context(), sh.FromProvinceCode, sh.FromWardCode)
	toProv, toWard := h.svc.ResolveLocationNames(r.Context(), sh.ToProvinceCode, sh.ToWardCode)

	body := renderLabelHTML(labelpdf.LabelData{
		TrackingCode:      sh.TrackingCode,
		OrderID:           sh.OrderID,
		OrderCode:         sh.OrderCode,
		ShopID:            sh.ShopID,
		Direction:         sh.Direction,
		CarrierCode:       sh.CarrierCode,
		ServiceCode:       sh.ServiceCode,
		Status:            sh.Status,
		CODAmountVND:      sh.CODAmountVND,
		FeeVND:            sh.FeeVND,
		WeightGrams:       sh.WeightGrams,
		FromName:          sh.FromName,
		FromPhone:         sh.FromPhone,
		FromStreetAddress: sh.FromStreetAddress,
		FromWardName:      fromWard,
		FromProvinceName:  fromProv,
		ToName:            sh.ToName,
		ToPhone:           sh.ToPhone,
		ToStreetAddress:   sh.ToStreetAddress,
		ToWardName:        toWard,
		ToProvinceName:    toProv,
		CreatedAt:         sh.CreatedAt,
	})

	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", labelContentSecurityPolicy)
	w.Header().Set("Cache-Control", "private, no-store")
	w.WriteHeader(http.StatusOK)
	_, _ = fmt.Fprint(w, body)
}

func formatLabelOrderCode(orderCode, orderID string) string {
	if code := strings.TrimSpace(orderCode); code != "" {
		return code
	}
	return formatShortOrderID(orderID)
}

func formatShortOrderID(orderID string) string {
	trimmed := strings.TrimSpace(orderID)
	if trimmed == "" {
		return "—"
	}
	if _, err := uuid.Parse(trimmed); err == nil {
		return "#" + strings.ToUpper(trimmed[:8])
	}
	return trimmed
}

func formatLabelContact(name, phone string) string {
	n := strings.TrimSpace(name)
	p := strings.TrimSpace(phone)
	switch {
	case n != "" && p != "":
		return n + " — " + p
	case n != "":
		return n
	case p != "":
		return p
	default:
		return "—"
	}
}

func formatLabelLocation(ward, province string) string {
	w := strings.TrimSpace(ward)
	p := strings.TrimSpace(province)
	switch {
	case w != "" && p != "":
		return w + ", " + p
	case w != "":
		return w
	case p != "":
		return p
	default:
		return ""
	}
}

func formatLabelCreatedAt(t time.Time) string {
	if t.IsZero() {
		return "—"
	}
	return t.In(vietnamLocation).Format("02/01/2006 15:04")
}

func renderPartyBlock(title, name, phone, street, ward, province string, highlight bool) string {
	var b strings.Builder
	className := "party"
	if highlight {
		className = "party party-recipient"
	}
	b.WriteString(`<section class="`)
	b.WriteString(className)
	b.WriteString(`"><div class="party-title">`)
	b.WriteString(html.EscapeString(title))
	b.WriteString(`</div><div class="party-contact">`)
	b.WriteString(html.EscapeString(formatLabelContact(name, phone)))
	b.WriteString(`</div>`)
	if s := strings.TrimSpace(street); s != "" {
		b.WriteString(`<div class="party-addr">`)
		b.WriteString(html.EscapeString(s))
		b.WriteString(`</div>`)
	}
	if loc := formatLabelLocation(ward, province); loc != "" {
		b.WriteString(`<div class="party-addr">`)
		b.WriteString(html.EscapeString(loc))
		b.WriteString(`</div>`)
	}
	b.WriteString(`</section>`)
	return b.String()
}

func renderLabelHTML(data labelpdf.LabelData) string {
	dirLabel := "Giao hàng (chiều đi)"
	if store.NormalizeDirection(data.Direction) == store.DirectionReturn {
		dirLabel = "Trả hàng (chiều về)"
	}
	codHint := "Đã thanh toán / Không thu hộ"
	if data.CODAmountVND > 0 {
		codHint = "Thu tiền mặt khi giao hàng"
	}

	senderHTML := renderPartyBlock(
		"NGƯỜI GỬI",
		data.FromName,
		data.FromPhone,
		data.FromStreetAddress,
		data.FromWardName,
		data.FromProvinceName,
		false,
	)
	recipientHTML := renderPartyBlock(
		"NGƯỜI NHẬN",
		data.ToName,
		data.ToPhone,
		data.ToStreetAddress,
		data.ToWardName,
		data.ToProvinceName,
		true,
	)

	return fmt.Sprintf(`<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8">
<title>Phiếu vận đơn %s</title>
<style>
body{font-family:system-ui,sans-serif;max-width:560px;margin:24px auto;padding:16px;color:#111}
.card{border:2px solid #111;padding:20px}
h1{font-size:20px;margin:0 0 12px}
.code{font-family:monospace;font-size:24px;font-weight:700;letter-spacing:1px;padding:8px 0;border-top:1px dashed #666;border-bottom:1px dashed #666;margin:12px 0}
.party{padding:10px 0;border-bottom:1px solid #ddd}
.party-title{font-size:11px;font-weight:700;letter-spacing:.5px;color:#555;margin:0 0 4px}
.party-contact{font-size:15px;font-weight:700;margin:0 0 2px}
.party-recipient .party-contact{font-size:16px}
.party-addr{font-size:14px;line-height:1.4;margin:2px 0 0}
dl{display:grid;grid-template-columns:180px 1fr;gap:6px 12px;margin:12px 0;font-size:14px}
dt{color:#555}
dd{margin:0;font-weight:600}
.cod-note{font-weight:400;color:#555;font-size:12px;margin-left:6px}
.hint{margin:16px 0 0;font-size:12px;color:#555}
@media print{.no-print{display:none}}
</style>
</head>
<body>
<div class="card">
  <h1>NexusMart — Phiếu vận đơn</h1>
  <div class="code">%s</div>
  %s
  %s
  <dl>
    <dt>Chiều vận đơn</dt><dd>%s</dd>
    <dt>Đơn vị vận chuyển / dịch vụ</dt><dd>%s</dd>
    <dt>Trạng thái</dt><dd>%s</dd>
    <dt>Mã đơn hàng</dt><dd>%s</dd>
    <dt>Khối lượng</dt><dd>%d g</dd>
    <dt>Thu hộ COD</dt><dd>%s<span class="cod-note">(%s)</span></dd>
    <dt>Cước phí</dt><dd>%s</dd>
    <dt>Ngày tạo</dt><dd>%s</dd>
  </dl>
  <p class="hint no-print">Sử dụng chức năng in của trình duyệt (Ctrl+P / Cmd+P) để in phiếu vận đơn.</p>
</div>
</body>
</html>`,
		html.EscapeString(data.TrackingCode),
		html.EscapeString(data.TrackingCode),
		senderHTML,
		recipientHTML,
		html.EscapeString(dirLabel),
		html.EscapeString(carrier.FormatCarrierService(data.CarrierCode, data.ServiceCode)),
		html.EscapeString(carrier.StatusDescriptionVI(data.Status)),
		html.EscapeString(formatLabelOrderCode(data.OrderCode, data.OrderID)),
		data.WeightGrams,
		html.EscapeString(formatVNDLabel(data.CODAmountVND)),
		html.EscapeString(codHint),
		html.EscapeString(formatVNDLabel(data.FeeVND)),
		html.EscapeString(formatLabelCreatedAt(data.CreatedAt)),
	)
}
