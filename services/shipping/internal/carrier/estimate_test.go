package carrier

import (
	"context"
	"testing"
)

func TestQuotedDaysMatchTrackingEstimate(t *testing.T) {
	// from Ha Noi (01): same province, same region (Hai Phong 31), cross region (Ho Chi Minh City 79)
	routes := map[string]int32{"01": 2, "31": 3, "79": 4}
	fast := map[string]bool{"FAST": true, "EXPRESS": true, ghtkServiceXFast: true}

	for to, standard := range routes {
		req := FeeRequest{FromProvinceCode: "01", ToProvinceCode: to, WeightGrams: 500}
		quotes, err := NewMockExpressAdapter().CalculateFee(context.Background(), req)
		if err != nil {
			t.Fatal(err)
		}
		quotes = append(quotes, (&GHNAdapter{}).mockQuotes(req)...)
		quotes = append(quotes, (&GHTKAdapter{}).mockQuotes(req)...)
		quotes = append(quotes, FallbackQuotesWithRates(req, nil)...)
		if len(quotes) != 7 {
			t.Fatalf("got %d quotes, want 7", len(quotes))
		}
		for _, q := range quotes {
			want := standard
			switch {
			case fast[q.ServiceCode]:
				want--
			case q.IsFallback:
				want++
			}
			if tracked := EstimatedDeliveryDays(q.ServiceCode, "01", to); q.EstimatedDays != want || tracked != want {
				t.Errorf("%s/%s to %s: quoted %d, tracked %d, want %d", q.CarrierCode, q.ServiceCode, to, q.EstimatedDays, tracked, want)
			}
		}
	}
}
