package carrier

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/nexusmart/core/services/shipping/internal/carrier/ghntest"
	"github.com/sony/gobreaker/v2"
)

// fakeGHN answers each path with a fixed body (404 for the others) and records what it was sent.
type fakeGHN struct {
	mu      sync.Mutex
	answers map[string]string
	sent    map[string][]map[string]any
}

func newFakeGHN(t *testing.T, answers map[string]string) (*fakeGHN, *GHNAdapter) {
	t.Helper()
	f := &fakeGHN{answers: answers, sent: map[string][]map[string]any{}}
	const prefix = "/shiip/public-api" // as on GHN's hosts, so that label links can be checked to leave it
	srv := httptest.NewServer(http.StripPrefix(prefix, ghntest.WithUnits(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		body := map[string]any{}
		_ = json.Unmarshal(raw, &body)
		f.mu.Lock()
		f.sent[r.URL.Path] = append(f.sent[r.URL.Path], body)
		answer, ok := f.answers[r.URL.Path]
		f.mu.Unlock()
		if !ok {
			http.NotFound(w, r)
			return
		}
		_, _ = w.Write([]byte(answer))
	})))
	t.Cleanup(srv.Close)
	return f, NewGHNAdapter(GHNConfig{Mode: ModeSandbox, BaseURL: srv.URL + prefix, Token: "valid-ghn-token", ShopID: 1})
}

func (f *fakeGHN) last(path string) map[string]any {
	f.mu.Lock()
	defer f.mu.Unlock()
	if n := len(f.sent[path]); n > 0 {
		return f.sent[path][n-1]
	}
	return nil
}

const (
	ghnOKFee    = `{"code":200,"data":{"total":33000}}`
	ghnOKCreate = `{"code":200,"data":{"order_code":"LY1","total_fee":33000,"expected_delivery_time":"2026-12-26T16:59:59Z"}}`
	ghnOK       = `{"code":200,"message":"Success"}`
	ghnRefused  = `{"code":200,"message":"Success","data":[{"order_code":"LY1","result":false,"message":"Trạng thái đơn hàng không hợp lệ"}]}`
)

var (
	ghnFrom = Address{Name: "Shop", Phone: "0901234567", ProvinceCode: "79", WardCode: "26740", StreetAddress: "1 Lê Lợi"}
	ghnTo   = Address{Name: "Khách", Phone: "0901234568", ProvinceCode: "01", WardCode: "00070", StreetAddress: "2 Tràng Tiền"}
)

// The buyer pays the quoted fee, so quote, create and update must describe the parcel to GHN the same way.
func TestGHNParcelIsTheSameInFeeCreateAndUpdate(t *testing.T) {
	size := Dimensions{LengthCM: 60, WidthCM: 50, HeightCM: 40}
	for _, tc := range []struct {
		grams int32
		want  string
	}{
		{19_999, `{"items":null,"service_type_id":2,"weight":19999}`},
		{20_000, `{"items":[{"height":40,"length":60,"quantity":1,"weight":20000,"width":50}],"service_type_id":5,"weight":20000}`},
	} {
		f, g := newFakeGHN(t, map[string]string{
			"/v2/shipping-order/fee": ghnOKFee, "/v2/shipping-order/create": ghnOKCreate, "/v2/shipping-order/update": ghnOK,
		})
		ctx := context.Background()
		if _, err := g.CalculateFee(ctx, FeeRequest{FromWardCode: "26740", ToWardCode: "00070", WeightGrams: tc.grams, Size: size}); err != nil {
			t.Fatal(err)
		}
		quoted := f.last("/v2/shipping-order/fee")
		if _, err := g.CreateShipment(ctx, ShipmentRequest{OrderID: "o1", WeightGrams: tc.grams, Size: size, FromAddress: ghnFrom, ToAddress: ghnTo}); err != nil {
			t.Fatal(err)
		}
		if _, err := g.UpdateShipment(ctx, UpdateShipmentRequest{TrackingCode: "LY1", WeightGrams: tc.grams, Size: size, FromAddress: ghnFrom, ToAddress: ghnTo}); err != nil {
			t.Fatal(err)
		}
		for name, sent := range map[string]map[string]any{
			"quote": quoted, "create": f.last("/v2/shipping-order/create"), "update": f.last("/v2/shipping-order/fee"),
		} {
			if items, ok := sent["items"].([]any); ok {
				if items[0].(map[string]any)["name"] == "" {
					t.Errorf("%d g %s: item without a name", tc.grams, name)
				}
				delete(items[0].(map[string]any), "name")
			}
			got, _ := json.Marshal(map[string]any{"service_type_id": sent["service_type_id"], "weight": sent["weight"], "items": sent["items"]})
			if string(got) != tc.want || sent["length"] != nil {
				t.Errorf("%d g %s sent %s, want %s without a parcel size", tc.grams, name, got, tc.want)
			}
		}
	}
}

func TestGHNQuotedDaysComeFromGHNWhenItAnswers(t *testing.T) {
	req := FeeRequest{FromProvinceCode: "79", FromWardCode: "26740", ToProvinceCode: "01", ToWardCode: "00070", WeightGrams: 500}
	due, _ := json.Marshal(time.Now().Add(6 * 24 * time.Hour).Unix())
	for name, tc := range map[string]struct {
		leadtime string
		want     int32
	}{
		"GHN's own date": {`{"code":200,"data":{"leadtime":` + string(due) + `}}`, 6},
		"already due":    {`{"code":200,"data":{"leadtime":1700000000}}`, 1},
		"no date":        {`{"code":200,"data":null}`, EstimatedDeliveryDays("STANDARD", "79", "01")},
		"error":          {"", EstimatedDeliveryDays("STANDARD", "79", "01")},
	} {
		answers := map[string]string{"/v2/shipping-order/fee": ghnOKFee}
		if tc.leadtime != "" {
			answers["/v2/shipping-order/leadtime"] = tc.leadtime
		}
		_, g := newFakeGHN(t, answers)
		quotes, err := g.CalculateFee(context.Background(), req)
		if err != nil || len(quotes) != 1 || quotes[0].EstimatedDays != tc.want || quotes[0].FeeVND != 33000 {
			t.Errorf("%s: quotes=%+v err=%v, want %d days", name, quotes, err, tc.want)
		}
	}
	lateNight := time.Date(2026, 12, 23, 23, 30, 0, 0, vietnamLocation)
	if got := daysBetween(lateNight, lateNight.Add(time.Hour)); got != 1 {
		t.Errorf("half an hour after midnight in Vietnam is the next day, got %d", got)
	}
}

func TestGHNCreateChoices(t *testing.T) {
	shifts := `{"code":200,"data":[{"id":2,"title":"Ca lấy 24-12-2026 (7h00 - 12h00)"},{"id":3,"title":"Ca lấy 24-12-2026 (12h00 - 18h00)"}]}`
	for name, tc := range map[string]struct {
		policy, shift, summary string
		note, content          string
		pick                   any
	}{
		"defaults":          {"", "", " ", "CHOXEMHANGKHONGTHU", "Hàng hóa", nil},
		"no inspection":     {InspectionNotAllowed, "", "Áo", "KHONGCHOXEMHANG", "Áo", nil},
		"try on, 2nd slot":  {InspectionTryOn, "Ca lấy 24-12-2026 (12h00 - 18h00)", "Áo", "CHOTHUHANG", "Áo", []any{3.0}},
		"slot has passed":   {InspectionViewOnly, "Ca lấy 23-12-2026 (12h00 - 18h00)", "Áo", "CHOXEMHANGKHONGTHU", "Áo", nil},
		"very long summary": {"", "", strings.Repeat("ệ", 600), "CHOXEMHANGKHONGTHU", strings.Repeat("ệ", 512), nil},
	} {
		f, g := newFakeGHN(t, map[string]string{"/v2/shift/date": shifts, "/v2/shipping-order/create": ghnOKCreate})
		res, err := g.CreateShipment(context.Background(), ShipmentRequest{
			OrderID: "o1", WeightGrams: 500, FromAddress: ghnFrom, ToAddress: ghnTo,
			InspectionPolicy: tc.policy, PickupShift: tc.shift, ItemsSummary: tc.summary,
		})
		if err != nil || !res.ExpectedDeliveryAt.Equal(time.Date(2026, 12, 26, 16, 59, 59, 0, time.UTC)) {
			t.Fatalf("%s: res=%+v err=%v", name, res, err)
		}
		sent := f.last("/v2/shipping-order/create")
		pick, _ := json.Marshal(sent["pick_shift"])
		wantPick, _ := json.Marshal(tc.pick)
		if sent["required_note"] != tc.note || sent["content"] != tc.content || string(pick) != string(wantPick) {
			t.Errorf("%s: sent note=%v content=%v pick_shift=%s, want pick_shift=%s", name, sent["required_note"], sent["content"], pick, wantPick)
		}
	}

	// GHN cannot say which slot is which: retry later rather than pick up at another time than the seller chose.
	f, g := newFakeGHN(t, map[string]string{"/v2/shift/date": `{"code":500}`, "/v2/shipping-order/create": ghnOKCreate})
	req := ShipmentRequest{OrderID: "o1", WeightGrams: 500, FromAddress: ghnFrom, ToAddress: ghnTo, PickupShift: "Ca lấy 24-12-2026 (7h00 - 12h00)"}
	if _, err := g.CreateShipment(context.Background(), req); err == nil || IsNonRetryable(err) || f.last("/v2/shipping-order/create") != nil {
		t.Errorf("want a retryable error and no order, got err=%v", err)
	}

	// An unreadable date must not fail a call that already created the order.
	_, g = newFakeGHN(t, map[string]string{"/v2/shipping-order/create": `{"code":200,"data":{"order_code":"LY1","total_fee":1,"expected_delivery_time":1784221199}}`})
	req.PickupShift = ""
	if res, err := g.CreateShipment(context.Background(), req); err != nil || !res.ExpectedDeliveryAt.IsZero() {
		t.Errorf("res=%+v err=%v", res, err)
	}
}

func TestGHNRefusalsAreErrors(t *testing.T) {
	ctx := context.Background()
	_, g := newFakeGHN(t, map[string]string{"/v2/switch-status/storing": ghnRefused, "/v2/switch-status/return": ghnRefused, "/v2/switch-status/cancel": ghnRefused})
	for name, err := range map[string]error{
		"redelivery": g.RequestRedelivery(ctx, "LY1", "", ""),
		"return":     g.requestReturn(ctx, "LY1"),
		"cancel":     g.CancelShipment(ctx, "LY1", ""),
	} {
		if !IsNonRetryable(err) || !strings.Contains(err.Error(), "không hợp lệ") {
			t.Errorf("%s: err = %v, want GHN's refusal", name, err)
		}
	}
}

func TestGHNCancelReason(t *testing.T) {
	for reason, want := range map[string][2]string{
		"buyer_cancelled":                {"GHN-CO003", "Người mua hủy đơn"},
		"Không còn nhu cầu mua":          {"GHN-CO003", "Không còn nhu cầu mua"},
		"Hết hàng: size M":               {"GHN-CO002", "Hết hàng: size M"},
		"seller_cancelled":               {"GHN-CANCEL-OTHER", "Cửa hàng hủy đơn"},
		"buyer updated shipping address": {"GHN-CANCEL-OTHER", "Người mua đổi địa chỉ nhận hàng"},
		"Sai giá":                        {"GHN-CANCEL-OTHER", "Sai giá"},
	} {
		f, g := newFakeGHN(t, map[string]string{"/v2/switch-status/cancel": ghnOK})
		if err := g.CancelShipment(context.Background(), "LY1", reason); err != nil {
			t.Fatal(err)
		}
		sent := f.last("/v2/switch-status/cancel")
		if sent["reason_code"] != want[0] || sent["reason"] != want[1] {
			t.Errorf("%q sent %v, want %v", reason, sent, want)
		}
	}
}

func TestGHNUpdateRefusesCODItCannotSetBeforeMovingTheAddress(t *testing.T) {
	f, g := newFakeGHN(t, map[string]string{"/v2/shipping-order/update": ghnOK, "/v2/shipping-order/updateCOD": ghnOK, "/v2/shipping-order/fee": ghnOKFee})
	req := UpdateShipmentRequest{TrackingCode: "LY1", WeightGrams: 500, FromAddress: ghnFrom, ToAddress: ghnTo, CODAmountVND: 5_000_001, HasCODAmountVND: true}
	if _, err := g.UpdateShipment(context.Background(), req); !errors.Is(err, ErrUpdateUnsupported) || f.last("/v2/shipping-order/update") != nil {
		t.Fatalf("err = %v, want ErrUpdateUnsupported before any change at GHN", err)
	}
	req.CODAmountVND = 5_000_000
	if _, err := g.UpdateShipment(context.Background(), req); err != nil || f.last("/v2/shipping-order/updateCOD") == nil {
		t.Fatalf("err = %v, want the COD updated", err)
	}
}

func TestGHNOnlyOperations(t *testing.T) {
	ctx := context.Background()
	wrap := func(c Carrier) Carrier {
		return NewResilientCarrier(c, ResilienceConfig{MaxAttempts: 1, Logger: discardLogger()})
	}
	settle := func(c Carrier) (*Settlement, error) {
		return AskGHN(ctx, c, func(g *GHNAdapter, ctx context.Context) (*Settlement, error) { return g.Settlement(ctx, "LY1") })
	}
	label := func(c Carrier, size string) (string, error) {
		return AskGHN(ctx, c, func(g *GHNAdapter, ctx context.Context) (string, error) {
			return g.LabelURL(ctx, []string{"LY1"}, size)
		})
	}

	if _, err := AskGHN(ctx, wrap(NewMockExpressAdapter()), (*GHNAdapter).PickupShifts); !errors.Is(err, ErrGHNOnly) {
		t.Errorf("another carrier: err = %v, want ErrGHNOnly", err)
	}
	mock := wrap(NewGHNAdapter(GHNConfig{Mode: ModeMock}))
	if shifts, err := AskGHN(ctx, mock, (*GHNAdapter).PickupShifts); err != nil || shifts != nil {
		t.Errorf("mock shifts = %v, %v", shifts, err)
	}
	if st, err := settle(mock); err != nil || st != nil {
		t.Errorf("mock settlement = %v, %v", st, err)
	}
	if _, err := label(mock, "A5"); !errors.Is(err, ErrGHNOnly) {
		t.Errorf("mock label: err = %v", err)
	}

	f, g := newFakeGHN(t, map[string]string{
		"/v2/shift/date":                   `{"code":200,"data":[{"id":2,"title":"Ca 1"},{"id":3,"title":"Ca 2"}]}`,
		"/v2/shipping-order/delivery-info": `{"code":200,"data":{"overload_warning":{"message":"Khu vực đang quá tải"}}}`,
		"/v2/shipping-order/soc":           `{"code":200,"data":{"detail":{"main_service":60500,"return":5000,"coupon":500}}}`,
		"/v2/shipping-order/detail":        `{"code":200,"data":{"status":"delivered","is_cod_collected":true,"cod_collect_date":"2026-12-24T03:00:00Z","is_cod_transferred":false,"cod_transfer_date":"0001-01-01T00:00:00Z"}}`,
		"/v2/a5/gen-token":                 `{"code":200,"data":{"token":"t&1"}}`,
	})
	ghn := wrap(g)
	if shifts, err := AskGHN(ctx, ghn, (*GHNAdapter).PickupShifts); err != nil || strings.Join(shifts, ",") != "Ca 1,Ca 2" {
		t.Errorf("shifts = %v, %v", shifts, err)
	}
	if msg, err := g.DeliveryWarning(ctx, "00070", "2 Tràng Tiền"); err != nil || msg != "Khu vực đang quá tải" ||
		!strings.HasPrefix(f.last("/v2/shipping-order/delivery-info")["to_address_v2"].(string), "2 Tràng Tiền, ") {
		t.Errorf("warning = %q, %v", msg, err)
	}
	st, err := settle(ghn)
	if err != nil || st.ActualFeeVND != 65000 || !st.CODCollectedAt.Equal(time.Date(2026, 12, 24, 3, 0, 0, 0, time.UTC)) || !st.CODTransferredAt.IsZero() {
		t.Errorf("settlement = %+v, %v", st, err)
	}
	f.answers["/v2/shipping-order/soc"] = `{"code":200,"data":{"detail":{"main_service":60500,"return":5000,"total":65500}}}`
	if st, err = settle(ghn); err != nil || st.ActualFeeVND != 65500 {
		t.Errorf("settlement with a total = %+v, %v", st, err)
	}
	link, err := label(ghn, "80x80")
	if err != nil || !strings.HasPrefix(link, "http://127.0.0.1") || !strings.HasSuffix(link, "/a5/public-api/print80x80?token=t%261") || strings.Contains(link, "shiip") {
		t.Errorf("label = %q, %v", link, err)
	}
	if _, err := label(ghn, "A4"); err == nil {
		t.Error("an unknown size must be refused")
	}
	if err := RequestGHNReturn(ctx, wrap(NewMockExpressAdapter()), "ME1"); !errors.Is(err, ErrGHNOnly) {
		t.Errorf("return with another carrier: err = %v, want ErrGHNOnly", err)
	}
}

// A broken extra, such as the pickup slots, must not keep sellers from creating shipments.
func TestGHNExtrasStayOutOfTheCircuitBreaker(t *testing.T) {
	ctx := context.Background()
	_, g := newFakeGHN(t, map[string]string{"/v2/shift/date": `{"code":500,"message":"down"}`})
	c := NewResilientCarrier(g, ResilienceConfig{MaxAttempts: 1, CBMaxFailures: 1, Logger: discardLogger()})
	if _, err := AskGHN(ctx, c, (*GHNAdapter).PickupShifts); err == nil || c.State() != gobreaker.StateClosed {
		t.Fatalf("err = %v, breaker = %v; want an error and a closed breaker", err, c.State())
	}
	// Nothing listens there, so the return request fails and opens the breaker.
	g.baseURL = "http://127.0.0.1:1"
	if err := RequestGHNReturn(ctx, c, "LY1"); err == nil || c.State() != gobreaker.StateOpen {
		t.Fatalf("err = %v, breaker = %v; want an error and an open breaker", err, c.State())
	}
	if _, err := AskGHN(ctx, c, (*GHNAdapter).PickupShifts); !IsCircuitBreakerOpen(err) {
		t.Fatalf("err = %v, want no call while the breaker is open", err)
	}
}
