package security

import (
	"context"
	"errors"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/redis/go-redis/v9"
)

func TestLoginHandoffKeyPrefix(t *testing.T) {
	if got := loginHandoffKey("abc123"); got != "user:login_handoff:abc123" {
		t.Fatalf("loginHandoffKey = %q, want user:login_handoff:abc123", got)
	}
}

func TestRedisStore_LoginHandoff_SingleUseAndTTL(t *testing.T) {
	addr := strings.TrimSpace(os.Getenv("TEST_REDIS_ADDR"))
	if addr == "" {
		t.Skip("set TEST_REDIS_ADDR to run Redis integration tests")
	}

	rdb := redis.NewClient(&redis.Options{Addr: addr})
	t.Cleanup(func() { _ = rdb.Close() })
	ctx := context.Background()
	if err := rdb.Ping(ctx).Err(); err != nil {
		t.Fatalf("ping redis: %v", err)
	}

	st := NewRedisStore(rdb)
	hash := "handoff-test-hash-" + time.Now().UTC().Format("150405.000000000")
	if err := st.SaveLoginHandoff(ctx, hash, "user-123", "shop.nexusmart.localhost", 60*time.Second); err != nil {
		t.Fatalf("SaveLoginHandoff: %v", err)
	}

	uid, host, err := st.ConsumeLoginHandoff(ctx, hash)
	if err != nil || uid != "user-123" || host != "shop.nexusmart.localhost" {
		t.Fatalf("ConsumeLoginHandoff: uid=%q host=%q err=%v", uid, host, err)
	}

	// Second consume must return ErrLoginHandoffNotFound (atomic GETDEL).
	if _, _, err := st.ConsumeLoginHandoff(ctx, hash); !errors.Is(err, ErrLoginHandoffNotFound) {
		t.Fatalf("second ConsumeLoginHandoff: want ErrLoginHandoffNotFound, got %v", err)
	}
}
