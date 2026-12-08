package router

import (
	"net/http"
	"testing"
)

func TestUCB03B20_GatewayListProducts_MinRatingAndSortRatingDesc(t *testing.T) {
	h, _, _, prodMock, _, _ := newW3ATestHarness(t)

	rec := w3aDoRequest(h, http.MethodGet, "/api/v1/products?shop_id=shop-a&min_rating_x100=450&sort_by=rating_desc", "", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /api/v1/products with min_rating_x100=450&sort_by=rating_desc: want 200, got %d (%s)", rec.Code, rec.Body.String())
	}
	if prodMock.lastListProdReq == nil {
		t.Fatalf("expected ListProducts gRPC call")
	}
	if got := prodMock.lastListProdReq.GetMinRatingX100(); got != 450 {
		t.Fatalf("forwarded MinRatingX100 = %d, want 450", got)
	}
	if got := prodMock.lastListProdReq.GetSortBy(); got != "rating_desc" {
		t.Fatalf("forwarded SortBy = %q, want rating_desc", got)
	}

	// Dash alias sort_by=rating-desc normalizes to rating_desc.
	recDash := w3aDoRequest(h, http.MethodGet, "/api/v1/products?sort_by=rating-desc", "", "")
	if recDash.Code != http.StatusOK {
		t.Fatalf("GET /api/v1/products?sort_by=rating-desc: want 200, got %d (%s)", recDash.Code, recDash.Body.String())
	}
	if got := prodMock.lastListProdReq.GetSortBy(); got != "rating_desc" {
		t.Fatalf("normalized SortBy for rating-desc = %q, want rating_desc", got)
	}

	// Out-of-range or non-integer min_rating_x100 returns HTTP 400.
	for _, raw := range []string{"-1", "501", "abc", "4.5"} {
		badRec := w3aDoRequest(h, http.MethodGet, "/api/v1/products?min_rating_x100="+raw, "", "")
		if badRec.Code != http.StatusBadRequest {
			t.Fatalf("GET /api/v1/products?min_rating_x100=%s: want 400, got %d (%s)", raw, badRec.Code, badRec.Body.String())
		}
	}
}
