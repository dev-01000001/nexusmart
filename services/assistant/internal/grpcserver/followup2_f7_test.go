package grpcserver

import (
	"context"
	"strings"
	"testing"

	assistantv1 "github.com/nexusmart/core/gen/go/nexusmart/assistant/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/assistant/internal/config"
	"github.com/nexusmart/core/services/assistant/internal/guardrail"
	"github.com/nexusmart/core/services/assistant/internal/llm"
	"github.com/nexusmart/core/services/assistant/internal/service"
	"github.com/nexusmart/core/services/assistant/internal/store"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

type f7FakeBannedChecker struct {
	blockedTerm string
}

func (f *f7FakeBannedChecker) CheckBlocked(_ context.Context, text string) (bool, []string, error) {
	if strings.Contains(strings.ToLower(text), strings.ToLower(f.blockedTerm)) {
		return true, []string{f.blockedTerm}, nil
	}
	return false, nil, nil
}

func TestFollowup2_F7_GRPCDescribeProductReturnsInvalidArgumentOnBannedKeyword(t *testing.T) {
	svc := service.New(service.Deps{
		Config:         config.Load(),
		LLM:            llm.NewMockProvider(0, 0),
		Guardrail:      guardrail.New(),
		BannedKeywords: &f7FakeBannedChecker{blockedTerm: "hàng nhái"},
		Store:          store.NewMemoryStore(),
	})
	srv := New(svc)
	sellerCtx := ctxWithAuth("seller-f7", auth.RoleSeller, "shop-f7", "Bearer seller-jwt")

	_, err := srv.DescribeProduct(sellerCtx, &assistantv1.DescribeProductRequest{
		Name:     "Áo thun hàng nhái",
		Category: "Áo thun",
	})
	st, ok := status.FromError(err)
	if !ok || st.Code() != codes.InvalidArgument {
		t.Fatalf("DescribeProduct gRPC error = %v, want codes.InvalidArgument (HTTP 400)", err)
	}
	wantMsg := "Tên sản phẩm chứa từ không được phép: hàng nhái. Vui lòng sửa trước khi tạo mô tả."
	if st.Message() != wantMsg {
		t.Fatalf("DescribeProduct gRPC message = %q, want %q", st.Message(), wantMsg)
	}
}
