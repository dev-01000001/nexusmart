package router

import (
	"net/http"
	"testing"

	"github.com/nexusmart/core/pkg/common/auth"
)

func TestUCA13A15_AdminRBACAccountantPaymentMethodsAndModeratorCategories(t *testing.T) {
	restoreAssistant := setAssistantTestUpstream(&fakeAssistantClient{}, "")
	defer restoreAssistant()
	hw := newW3B2Harness(t, 0)

	accountantTok := hw.token(auth.RoleAccountant)
	moderatorTok := hw.token(auth.RoleModerator)
	cskhTok := hw.token(auth.RoleCSKH)

	// UC-A13: accountant (alongside super_admin, admin, ops) can configure payment methods.
	recAccPM := hw.do(
		http.MethodPut,
		"/api/v1/admin/payment-methods/ZALOPAY",
		accountantTok,
		"",
		`{"enabled":true,"min_order_vnd":10000,"max_order_vnd":50000000,"expiry_minutes":15,"expected_version":3}`,
		nil,
	)
	if recAccPM.Code != http.StatusOK {
		t.Fatalf("UC-A13 accountant PUT /admin/payment-methods/ZALOPAY: want 200, got %d (%s)", recAccPM.Code, recAccPM.Body.String())
	}
	// moderator and cskh must remain 403 on payment_methods.write.
	for name, tok := range map[string]string{"moderator": moderatorTok, "cskh": cskhTok} {
		rec := hw.do(
			http.MethodPut,
			"/api/v1/admin/payment-methods/ZALOPAY",
			tok,
			"",
			`{"enabled":true,"min_order_vnd":10000,"max_order_vnd":50000000,"expiry_minutes":15,"expected_version":3}`,
			nil,
		)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("%s PUT /admin/payment-methods/ZALOPAY: want 403, got %d (%s)", name, rec.Code, rec.Body.String())
		}
	}

	// UC-A15: moderator (alongside super_admin, admin, ops) can edit categories / prohibited category flag.
	recModCat := hw.do(
		http.MethodPut,
		"/api/v1/admin/categories/cat-1",
		moderatorTok,
		"",
		`{"name":"Hàng cấm","is_prohibited":true}`,
		nil,
	)
	if recModCat.Code != http.StatusOK {
		t.Fatalf("UC-A15 moderator PUT /admin/categories/cat-1: want 200, got %d (%s)", recModCat.Code, recModCat.Body.String())
	}
	// accountant and cskh must remain 403 on categories.write.
	for name, tok := range map[string]string{"accountant": accountantTok, "cskh": cskhTok} {
		rec := hw.do(
			http.MethodPut,
			"/api/v1/admin/categories/cat-1",
			tok,
			"",
			`{"name":"Hàng cấm","is_prohibited":true}`,
			nil,
		)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("%s PUT /admin/categories/cat-1: want 403, got %d (%s)", name, rec.Code, rec.Body.String())
		}
	}
}
