package webhook

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/services/shipping/internal/carrier"
	"github.com/nexusmart/core/services/shipping/internal/labelpdf"
	"github.com/nexusmart/core/services/shipping/internal/service"
	"github.com/nexusmart/core/services/shipping/internal/store"
)

func TestRenderLabelHTML_F04_SenderRecipientEscapingAndNoRawUUID(t *testing.T) {
	orderUUID := "550e8400-e29b-41d4-a716-446655440000"
	shopUUID := "990e8400-e29b-41d4-a716-446655449999"

	t.Run("renders_sender_recipient_short_order_and_hides_shop_uuid", func(t *testing.T) {
		out := renderLabelHTML(labelpdf.LabelData{
			TrackingCode:      "GHN-UNIT-001",
			OrderID:           orderUUID,
			ShopID:            shopUUID,
			Direction:         store.DirectionForward,
			CarrierCode:       carrier.CodeGHN,
			ServiceCode:       "STANDARD",
			Status:            carrier.StatusCreated,
			CODAmountVND:      0,
			FeeVND:            24000,
			WeightGrams:       500,
			FromName:          "Cửa Hàng Gốm Sứ Minh Long",
			FromPhone:         "0909111222",
			FromStreetAddress: "15 Lê Lợi",
			FromWardName:      "Phường Sài Gòn",
			FromProvinceName:  "Thành phố Hồ Chí Minh",
			ToName:            "Trần Thị Bích Ngọc",
			ToPhone:           "0912345678",
			ToStreetAddress:   "20 Phố Huế",
			ToWardName:        "Phường Hải Châu",
			ToProvinceName:    "Thành phố Đà Nẵng",
			CreatedAt:         time.Date(2026, 11, 25, 10, 30, 0, 0, time.UTC),
		})

		for _, want := range []string{
			"NGƯỜI GỬI",
			"Cửa Hàng Gốm Sứ Minh Long — 0909111222",
			"15 Lê Lợi",
			"Phường Sài Gòn, Thành phố Hồ Chí Minh",
			"NGƯỜI NHẬN",
			"Trần Thị Bích Ngọc — 0912345678",
			"20 Phố Huế",
			"Phường Hải Châu, Thành phố Đà Nẵng",
			"#550E8400",
			"Đã thanh toán / Không thu hộ",
			"25/11/2026 17:30",
		} {
			if !strings.Contains(out, want) {
				t.Errorf("renderLabelHTML missing %q:\n%s", want, out)
			}
		}
		for _, forbidden := range []string{shopUUID, orderUUID, "Mã cửa hàng"} {
			if strings.Contains(out, forbidden) {
				t.Errorf("renderLabelHTML must not contain %q:\n%s", forbidden, out)
			}
		}
	})

	t.Run("escapes_special_characters_in_all_contact_and_address_fields", func(t *testing.T) {
		out := renderLabelHTML(labelpdf.LabelData{
			TrackingCode:      `TRK<"1">`,
			OrderID:           "NM-20261125-ABC123",
			ShopID:            shopUUID,
			Direction:         store.DirectionForward,
			CarrierCode:       carrier.CodeMockExpress,
			ServiceCode:       "FAST",
			Status:            carrier.StatusDelivering,
			CODAmountVND:      150000,
			FeeVND:            18000,
			WeightGrams:       300,
			FromName:          `Shop & <script>alert("from")</script>`,
			FromPhone:         `0901<img src=x>`,
			FromStreetAddress: `12 "Nguyễn" & 'Huệ'`,
			FromWardName:      `Phường <A>`,
			FromProvinceName:  `TP "HCM"`,
			ToName:            `Nguyễn <script>alert(1)</script> & Anh`,
			ToPhone:           `0987'654"321`,
			ToStreetAddress:   `<img src=x onerror=alert(1)> Số 5`,
			ToWardName:        `Phường & <B>`,
			ToProvinceName:    `Hà Nội <test>`,
		})

		for _, forbidden := range []string{"<script>", "<img ", "<a>", "<b>", "<test>"} {
			if strings.Contains(strings.ToLower(out), forbidden) {
				t.Errorf("renderLabelHTML contains unescaped %q:\n%s", forbidden, out)
			}
		}
		for _, want := range []string{
			"NM-20261125-ABC123",
			"Shop &amp; &lt;script&gt;alert(&#34;from&#34;)&lt;/script&gt;",
			"Nguyễn &lt;script&gt;alert(1)&lt;/script&gt; &amp; Anh",
			"&lt;img src=x onerror=alert(1)&gt; Số 5",
			"Phường &amp; &lt;B&gt;, Hà Nội &lt;test&gt;",
			"Thu tiền mặt khi giao hàng",
		} {
			if !strings.Contains(out, want) {
				t.Errorf("renderLabelHTML missing escaped %q:\n%s", want, out)
			}
		}
		if strings.Contains(out, shopUUID) {
			t.Errorf("renderLabelHTML must not leak raw shop UUID %q", shopUUID)
		}
	})
}

func TestLabelHandler_F04_IncludesSenderRecipientAndResolvedLocations(t *testing.T) {
	repo := newStubRepo()
	orderUUID := "0195c8e0-7c4d-7f3a-9b1e-123456789abc"
	shopUUID := "0195c8e0-1111-7f3a-9b1e-987654321def"

	_, _, err := repo.CreateShipment(context.Background(), &store.Shipment{
		ID:                uuid.NewString(),
		OrderID:           orderUUID,
		ShopID:            shopUUID,
		BuyerID:           "buyer-f04",
		Direction:         store.DirectionForward,
		CarrierCode:       carrier.CodeGHN,
		ServiceCode:       "STANDARD",
		TrackingCode:      "GHN-F04-001",
		Status:            carrier.StatusCreated,
		FeeVND:            22000,
		CODAmountVND:      350000,
		WeightGrams:       750,
		FromName:          "Xưởng Áo Thun Việt",
		FromPhone:         "0901234567",
		FromStreetAddress: "12 Đường Nguyễn Huệ",
		FromProvinceCode:  "79",
		FromWardCode:      "26740",
		ToName:            "Nguyễn Văn Ánh",
		ToPhone:           "0987654321",
		ToStreetAddress:   "88 Phố Hàng Trống",
		ToProvinceCode:    "01",
		ToWardCode:        "00070",
		CreatedAt:         time.Date(2026, 11, 25, 3, 0, 0, 0, time.UTC),
	}, nil)
	if err != nil {
		t.Fatalf("CreateShipment: %v", err)
	}

	jwtMgr, err := authtest.NewManager("test-f04-label-secret", auth.DefaultAccessTTL)
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	sellerTok, _, _, err := jwtMgr.SignAccessToken("seller-f04", auth.RoleSeller, shopUUID)
	if err != nil {
		t.Fatalf("SignAccessToken: %v", err)
	}

	agg := carrier.NewAggregator(slog.New(slog.NewTextHandler(io.Discard, nil)))
	svc := service.NewShippingService(repo, agg, nil, nil, slog.New(slog.NewTextHandler(io.Discard, nil)))
	lh := NewLabelHandler(svc)

	r := chi.NewRouter()
	r.Group(func(authed chi.Router) {
		authed.Use(auth.HTTPMiddleware(jwtMgr, true))
		authed.Get("/labels/{tracking_code}", lh.ServeHTTP)
	})

	req := httptest.NewRequest(http.MethodGet, "/labels/GHN-F04-001", nil)
	req.Header.Set("Authorization", "Bearer "+sellerTok)
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("GET /labels/GHN-F04-001 status=%d, want 200 (body=%s)", rec.Code, rec.Body.String())
	}

	body := rec.Body.String()
	for _, want := range []string{
		"NGƯỜI GỬI",
		"Xưởng Áo Thun Việt",
		"0901234567",
		"12 Đường Nguyễn Huệ",
		"Phường Sài Gòn",
		"Thành phố Hồ Chí Minh",
		"NGƯỜI NHẬN",
		"Nguyễn Văn Ánh",
		"0987654321",
		"88 Phố Hàng Trống",
		"Phường Hoàn Kiếm",
		"Thành phố Hà Nội",
		"#0195C8E0",
		"350.000₫",
		"22.000₫",
	} {
		if !strings.Contains(body, want) {
			t.Errorf("HTML label missing %q:\n%s", want, body)
		}
	}
	for _, forbidden := range []string{
		shopUUID,
		orderUUID,
		"79/26740",
		"01/00070",
	} {
		if strings.Contains(body, forbidden) {
			t.Errorf("HTML label must not contain raw %q:\n%s", forbidden, body)
		}
	}
}

func TestRenderLabelHTML_OrderCodeAndLegacyFallback(t *testing.T) {
	orderUUID := "c440a4b1-1111-4222-8333-123456789abc"
	shopUUID := "990e8400-e29b-41d4-a716-446655449999"

	t.Run("prefers_order_code_over_short_uuid", func(t *testing.T) {
		out := renderLabelHTML(labelpdf.LabelData{
			TrackingCode: "MOCK-1EAF593629B6",
			OrderID:      orderUUID,
			OrderCode:    "NM-20261202-291FA3BA",
			ShopID:       shopUUID,
			Direction:    store.DirectionForward,
			CarrierCode:  carrier.CodeMockExpress,
			ServiceCode:  "STANDARD",
			Status:       carrier.StatusCreated,
		})
		if !strings.Contains(out, "<dt>Mã đơn hàng</dt><dd>NM-20261202-291FA3BA</dd>") {
			t.Errorf("expected NM order code on label, got:\n%s", out)
		}
		if strings.Contains(out, "#C440A4B1") || strings.Contains(out, orderUUID) {
			t.Errorf("label must not fall back to UUID when OrderCode is present:\n%s", out)
		}
	})

	t.Run("falls_back_to_short_uuid_when_order_code_empty", func(t *testing.T) {
		out := renderLabelHTML(labelpdf.LabelData{
			TrackingCode: "MOCK-LEGACY-001",
			OrderID:      orderUUID,
			OrderCode:    "",
			ShopID:       shopUUID,
			Direction:    store.DirectionForward,
			CarrierCode:  carrier.CodeMockExpress,
			ServiceCode:  "STANDARD",
			Status:       carrier.StatusCreated,
		})
		if !strings.Contains(out, "<dt>Mã đơn hàng</dt><dd>#C440A4B1</dd>") {
			t.Errorf("expected #C440A4B1 fallback for legacy shipment, got:\n%s", out)
		}
		if strings.Contains(out, orderUUID) {
			t.Errorf("legacy label must not leak full order UUID:\n%s", out)
		}
	})

	t.Run("handler_renders_persisted_order_code", func(t *testing.T) {
		repo := newStubRepo()
		_, _, err := repo.CreateShipment(context.Background(), &store.Shipment{
			ID:           uuid.NewString(),
			OrderID:      orderUUID,
			OrderCode:    "NM-20261202-291FA3BA",
			ShopID:       shopUUID,
			BuyerID:      "buyer-oc-1",
			Direction:    store.DirectionForward,
			CarrierCode:  carrier.CodeMockExpress,
			ServiceCode:  "STANDARD",
			TrackingCode: "MOCK-ORDERCODE-1",
			Status:       carrier.StatusCreated,
			CreatedAt:    time.Date(2026, 12, 2, 3, 0, 0, 0, time.UTC),
		}, nil)
		if err != nil {
			t.Fatalf("CreateShipment: %v", err)
		}

		jwtMgr, err := authtest.NewManager("test-oc-label-secret", auth.DefaultAccessTTL)
		if err != nil {
			t.Fatalf("NewManager: %v", err)
		}
		sellerTok, _, _, err := jwtMgr.SignAccessToken("seller-oc", auth.RoleSeller, shopUUID)
		if err != nil {
			t.Fatalf("SignAccessToken: %v", err)
		}

		agg := carrier.NewAggregator(slog.New(slog.NewTextHandler(io.Discard, nil)))
		svc := service.NewShippingService(repo, agg, nil, nil, slog.New(slog.NewTextHandler(io.Discard, nil)))
		lh := NewLabelHandler(svc)

		r := chi.NewRouter()
		r.Group(func(authed chi.Router) {
			authed.Use(auth.HTTPMiddleware(jwtMgr, true))
			authed.Get("/labels/{tracking_code}", lh.ServeHTTP)
		})

		req := httptest.NewRequest(http.MethodGet, "/labels/MOCK-ORDERCODE-1", nil)
		req.Header.Set("Authorization", "Bearer "+sellerTok)
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("status=%d, want 200 (body=%s)", rec.Code, rec.Body.String())
		}
		body := rec.Body.String()
		if !strings.Contains(body, "NM-20261202-291FA3BA") {
			t.Errorf("HTML label missing NM-20261202-291FA3BA:\n%s", body)
		}
		if strings.Contains(body, "#C440A4B1") {
			t.Errorf("HTML label must not contain #C440A4B1 when order_code is present:\n%s", body)
		}
	})
}
