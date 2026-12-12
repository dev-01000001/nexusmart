package auth

import (
	"context"
	"testing"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
)

func TestReviewR3_UCA15_ChatServiceAllowedListBannedKeywords(t *testing.T) {
	const method = "/nexusmart.product.v1.ProductService/ListBannedKeywords"
	suite := newEd25519TestSuite(t)
	interceptor := GRPCUnaryServerInterceptor(suite.userVerifier, suite.svcVerifier)

	// 1. chat-service token is allowlisted on ListBannedKeywords.
	chatTok, err := suite.svcSigners["chat-service"].SignServiceToken("chat-service")
	if err != nil {
		t.Fatalf("SignServiceToken(chat): %v", err)
	}
	chatCtx := metadata.NewIncomingContext(context.Background(), metadata.Pairs(MDAuthorization, "Bearer "+chatTok))
	var gotSvc string
	_, err = interceptor(chatCtx, nil, &grpc.UnaryServerInfo{FullMethod: method}, func(ctx context.Context, _ any) (any, error) {
		if c, ok := ClaimsFromContext(ctx); ok {
			gotSvc = c.Service
		}
		return "ok", nil
	})
	if err != nil || gotSvc != "chat-service" {
		t.Fatalf("UC-A15: chat-service token on ListBannedKeywords failed: gotSvc=%q err=%v", gotSvc, err)
	}

	// 2. Non-allowlisted order-service token MUST be rejected with PermissionDenied.
	orderTok, err := suite.svcSigners["order-service"].SignServiceToken("order-service")
	if err != nil {
		t.Fatalf("SignServiceToken(order): %v", err)
	}
	orderCtx := metadata.NewIncomingContext(context.Background(), metadata.Pairs(MDAuthorization, "Bearer "+orderTok))
	_, err = interceptor(orderCtx, nil, &grpc.UnaryServerInfo{FullMethod: method}, func(_ context.Context, _ any) (any, error) {
		return "ok", nil
	})
	if status.Code(err) != codes.PermissionDenied {
		t.Fatalf("UC-A15: order-service token on ListBannedKeywords = %v, want PermissionDenied", err)
	}
}

func TestD11_AssistantServiceAllowedListBannedKeywords(t *testing.T) {
	const method = "/nexusmart.product.v1.ProductService/ListBannedKeywords"
	suite := newEd25519TestSuite(t)
	interceptor := GRPCUnaryServerInterceptor(suite.userVerifier, suite.svcVerifier)

	// 1. assistant-service token is allowlisted on ListBannedKeywords (D11).
	asstTok, err := suite.svcSigners["assistant-service"].SignServiceToken("assistant-service")
	if err != nil {
		t.Fatalf("SignServiceToken(assistant-service): %v", err)
	}
	asstCtx := metadata.NewIncomingContext(context.Background(), metadata.Pairs(MDAuthorization, "Bearer "+asstTok))
	var gotSvc string
	_, err = interceptor(asstCtx, nil, &grpc.UnaryServerInfo{FullMethod: method}, func(ctx context.Context, _ any) (any, error) {
		if c, ok := ClaimsFromContext(ctx); ok {
			gotSvc = c.Service
		}
		return "ok", nil
	})
	if err != nil || gotSvc != "assistant-service" {
		t.Fatalf("D11: assistant-service token on ListBannedKeywords failed: gotSvc=%q err=%v", gotSvc, err)
	}

	// 2. Non-allowlisted order-service token MUST still be rejected with PermissionDenied.
	orderTok, err := suite.svcSigners["order-service"].SignServiceToken("order-service")
	if err != nil {
		t.Fatalf("SignServiceToken(order-service): %v", err)
	}
	orderCtx := metadata.NewIncomingContext(context.Background(), metadata.Pairs(MDAuthorization, "Bearer "+orderTok))
	_, err = interceptor(orderCtx, nil, &grpc.UnaryServerInfo{FullMethod: method}, func(_ context.Context, _ any) (any, error) {
		return "ok", nil
	})
	if status.Code(err) != codes.PermissionDenied {
		t.Fatalf("D11: order-service token on ListBannedKeywords = %v, want PermissionDenied", err)
	}
}
