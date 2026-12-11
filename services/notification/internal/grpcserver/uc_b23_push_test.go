package grpcserver

import (
	"context"
	"crypto/ecdh"
	"crypto/rand"
	"encoding/base64"
	"io"
	"log/slog"
	"strings"
	"testing"

	"github.com/golang-jwt/jwt/v5"
	notificationv1 "github.com/nexusmart/core/gen/go/nexusmart/notification/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/notification/internal/push"
	"github.com/nexusmart/core/services/notification/internal/service"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestUCB23_GRPCPushConfigAndSubscriptionLifecycle(t *testing.T) {
	ctx := context.Background()
	buyerCtx := auth.WithClaims(ctx, &auth.Claims{
		Role:             auth.RoleBuyer,
		RegisteredClaims: jwt.RegisteredClaims{Subject: "buyer-grpc-1"},
	})
	otherBuyerCtx := auth.WithClaims(ctx, &auth.Claims{
		Role:             auth.RoleBuyer,
		RegisteredClaims: jwt.RegisteredClaims{Subject: "buyer-grpc-2"},
	})
	svcTokenCtx := auth.WithClaims(ctx, &auth.Claims{
		Role:             auth.ServiceRole,
		Service:          "order-service",
		RegisteredClaims: jwt.RegisteredClaims{Subject: "order-service"},
	})

	// 1. Disabled Web Push -> GetPushConfig returns enabled=false; Register returns FailedPrecondition PUSH_DISABLED.
	disabledPusher, err := push.NewWebPushSender(push.Config{})
	if err != nil {
		t.Fatalf("NewWebPushSender(disabled): %v", err)
	}
	disabledSrv := New(service.NewNotificationService(&stubRepo{}, nil, nil, slog.New(slog.NewTextHandler(io.Discard, nil)), service.WithPushSender(disabledPusher)))

	if _, err := disabledSrv.GetPushConfig(ctx, &notificationv1.GetPushConfigRequest{}); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("anonymous GetPushConfig: want Unauthenticated, got %v", err)
	}
	if _, err := disabledSrv.GetPushConfig(svcTokenCtx, &notificationv1.GetPushConfigRequest{}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("service token GetPushConfig: want PermissionDenied, got %v", err)
	}
	cfgResp, err := disabledSrv.GetPushConfig(buyerCtx, &notificationv1.GetPushConfigRequest{})
	if err != nil || cfgResp.GetEnabled() || cfgResp.GetVapidPublicKey() != "" {
		t.Fatalf("disabled GetPushConfig = (%+v, %v), want enabled=false", cfgResp, err)
	}
	if _, err := disabledSrv.RegisterPushSubscription(buyerCtx, &notificationv1.RegisterPushSubscriptionRequest{
		Endpoint: "https://fcm.googleapis.com/fcm/send/sub-1",
	}); status.Code(err) != codes.FailedPrecondition || !strings.Contains(err.Error(), "PUSH_DISABLED:") {
		t.Fatalf("disabled RegisterPushSubscription: want FailedPrecondition/PUSH_DISABLED, got %v", err)
	}

	// 2. Enabled Web Push -> full register/validate/unregister flow.
	vapidPub, vapidPriv, err := push.GenerateVAPIDKeys()
	if err != nil {
		t.Fatalf("GenerateVAPIDKeys: %v", err)
	}
	enabledPusher, err := push.NewWebPushSender(push.Config{
		VAPIDPublicKey:  vapidPub,
		VAPIDPrivateKey: vapidPriv,
		Subject:         "mailto:push@nexusmartai.store",
		Logger:          slog.New(slog.NewTextHandler(io.Discard, nil)),
	})
	if err != nil {
		t.Fatalf("NewWebPushSender(enabled): %v", err)
	}
	srv := New(service.NewNotificationService(&stubRepo{}, nil, nil, slog.New(slog.NewTextHandler(io.Discard, nil)), service.WithPushSender(enabledPusher)))

	cfgResp, err = srv.GetPushConfig(buyerCtx, &notificationv1.GetPushConfigRequest{})
	if err != nil || !cfgResp.GetEnabled() || cfgResp.GetVapidPublicKey() != vapidPub {
		t.Fatalf("enabled GetPushConfig = (%+v, %v)", cfgResp, err)
	}

	uaPriv, _ := ecdh.P256().GenerateKey(rand.Reader)
	authBytes := make([]byte, 16)
	_, _ = io.ReadFull(rand.Reader, authBytes)
	p256dh := base64.RawURLEncoding.EncodeToString(uaPriv.PublicKey().Bytes())
	authStr := base64.RawURLEncoding.EncodeToString(authBytes)

	// Invalid endpoint (SSRF/HTTP) -> InvalidArgument INVALID_PUSH_ENDPOINT.
	if _, err := srv.RegisterPushSubscription(buyerCtx, &notificationv1.RegisterPushSubscriptionRequest{
		Endpoint: "https://127.0.0.1/push",
		P256Dh:   p256dh,
		Auth:     authStr,
	}); status.Code(err) != codes.InvalidArgument || !strings.Contains(err.Error(), "INVALID_PUSH_ENDPOINT:") {
		t.Fatalf("SSRF endpoint: want InvalidArgument/INVALID_PUSH_ENDPOINT, got %v", err)
	}

	// Invalid keys -> InvalidArgument INVALID_PUSH_KEYS.
	if _, err := srv.RegisterPushSubscription(buyerCtx, &notificationv1.RegisterPushSubscriptionRequest{
		Endpoint: "https://fcm.googleapis.com/fcm/send/sub-1",
		P256Dh:   "not-a-valid-key",
		Auth:     "short",
	}); status.Code(err) != codes.InvalidArgument || !strings.Contains(err.Error(), "INVALID_PUSH_KEYS:") {
		t.Fatalf("invalid keys: want InvalidArgument/INVALID_PUSH_KEYS, got %v", err)
	}

	// Valid registration.
	regResp, err := srv.RegisterPushSubscription(buyerCtx, &notificationv1.RegisterPushSubscriptionRequest{
		Endpoint:  "https://fcm.googleapis.com/fcm/send/sub-1",
		P256Dh:    p256dh,
		Auth:      authStr,
		UserAgent: "Chrome/130",
	})
	if err != nil {
		t.Fatalf("RegisterPushSubscription: %v", err)
	}
	if regResp.GetSubscription().GetUserId() != "buyer-grpc-1" || regResp.GetSubscription().GetEndpoint() != "https://fcm.googleapis.com/fcm/send/sub-1" {
		t.Fatalf("unexpected subscription response: %+v", regResp.GetSubscription())
	}

	// Another user cannot unregister buyer-grpc-1's subscription.
	unregOther, err := srv.UnregisterPushSubscription(otherBuyerCtx, &notificationv1.UnregisterPushSubscriptionRequest{
		Endpoint: "https://fcm.googleapis.com/fcm/send/sub-1",
	})
	if err != nil || !unregOther.GetOk() || unregOther.GetRemoved() {
		t.Fatalf("foreign UnregisterPushSubscription = (%+v, %v), want removed=false", unregOther, err)
	}

	// Owner unregisters cleanly.
	unregOwner, err := srv.UnregisterPushSubscription(buyerCtx, &notificationv1.UnregisterPushSubscriptionRequest{
		Endpoint: "https://fcm.googleapis.com/fcm/send/sub-1",
	})
	if err != nil || !unregOwner.GetOk() || !unregOwner.GetRemoved() {
		t.Fatalf("owner UnregisterPushSubscription = (%+v, %v), want removed=true", unregOwner, err)
	}
}
