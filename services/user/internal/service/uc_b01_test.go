package service

import (
	"context"
	"strings"
	"testing"

	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestUCB01_RegisterPhoneValidation(t *testing.T) {
	srv, store, _, _, _ := newTestHarness(t)

	invalidCases := []string{
		"not-a-phone",
		"12345",
		"0123456789",
		"09123456789",
		"+1 555-123-4567",
		"---",
		" . ",
		"...",
		" - . - ",
	}
	for i, badPhone := range invalidCases {
		email := "b01-invalid-" + string(rune('a'+i)) + "@example.com"
		_, err := srv.Register(context.Background(), &userv1.RegisterRequest{
			FullName: "Người Dùng Test",
			Email:    email,
			Phone:    badPhone,
			Password: "Password123!",
		})
		if status.Code(err) != codes.InvalidArgument {
			t.Fatalf("Register(phone=%q): got %v, want InvalidArgument", badPhone, err)
		}
		if !strings.Contains(strings.ToLower(status.Convert(err).Message()), "valid vietnamese phone is required") {
			t.Fatalf("Register(phone=%q): message = %q, want valid Vietnamese phone is required", badPhone, status.Convert(err).Message())
		}
		if _, gErr := store.GetUserByEmail(context.Background(), email); !isNotFoundErr(gErr) {
			t.Fatalf("Register(phone=%q): user must not be created on invalid phone, got err=%v", badPhone, gErr)
		}
	}

	validCases := []struct {
		email     string
		rawPhone  string
		wantPhone string
	}{
		{email: "b01-spaced@example.com", rawPhone: "0912 345.678", wantPhone: "0912345678"},
		{email: "b01-plus84@example.com", rawPhone: "+84 912-345-679", wantPhone: "0912345679"},
		{email: "b01-landline@example.com", rawPhone: "028.3822 1234", wantPhone: "02838221234"},
		{email: "b01-empty@example.com", rawPhone: "", wantPhone: ""},
		{email: "b01-spaces@example.com", rawPhone: "   ", wantPhone: ""},
	}
	for _, tc := range validCases {
		resp, err := srv.Register(context.Background(), &userv1.RegisterRequest{
			FullName: "Người Dùng Hợp Lệ",
			Email:    tc.email,
			Phone:    tc.rawPhone,
			Password: "Password123!",
		})
		if err != nil {
			t.Fatalf("Register(phone=%q): unexpected error: %v", tc.rawPhone, err)
		}
		u, err := store.GetUserByID(context.Background(), resp.GetUserId())
		if err != nil {
			t.Fatalf("GetUserByID(%s): %v", resp.GetUserId(), err)
		}
		if u.Phone != tc.wantPhone {
			t.Fatalf("Register(phone=%q): stored phone = %q, want %q", tc.rawPhone, u.Phone, tc.wantPhone)
		}
	}
}
