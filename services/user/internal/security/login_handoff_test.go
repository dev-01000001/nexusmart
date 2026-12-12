package security

import (
	"context"
	"encoding/json"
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
	if got := tokenSessionKey("jti-456"); got != "user:token_session:jti-456" {
		t.Fatalf("tokenSessionKey = %q, want user:token_session:jti-456", got)
	}
}

func TestLoginHandoffRecordJSONRoundTrip(t *testing.T) {
	exp := time.Date(2026, 12, 19, 12, 0, 0, 0, time.UTC)
	in := LoginHandoffRecord{
		UserID:          "user-123",
		TargetHost:      "shop.nexusmart.localhost",
		SourceJTI:       "jti-789",
		SourceIAT:       1797090000,
		SourceSessionID: "fam-123",
		SourceExpiresAt: exp,
	}
	raw, err := json.Marshal(in)
	if err != nil {
		t.Fatalf("marshal LoginHandoffRecord: %v", err)
	}
	var out LoginHandoffRecord
	if err := json.Unmarshal(raw, &out); err != nil {
		t.Fatalf("unmarshal LoginHandoffRecord: %v", err)
	}
	if out.UserID != in.UserID || out.TargetHost != in.TargetHost ||
		out.SourceJTI != in.SourceJTI || out.SourceIAT != in.SourceIAT ||
		out.SourceSessionID != in.SourceSessionID || !out.SourceExpiresAt.Equal(in.SourceExpiresAt) {
		t.Fatalf("round-trip mismatch: got %+v, want %+v", out, in)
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
	suffix := time.Now().UTC().Format("150405.000000000")
	hash := "handoff-test-hash-" + suffix
	exp := time.Now().UTC().Add(2 * time.Hour).Truncate(time.Second)
	want := LoginHandoffRecord{
		UserID:          "user-123",
		TargetHost:      "shop.nexusmart.localhost",
		SourceJTI:       "jti-" + suffix,
		SourceIAT:       time.Now().UTC().Unix(),
		SourceSessionID: "session-family-123",
		SourceExpiresAt: exp,
	}
	if err := st.SaveLoginHandoff(ctx, hash, want, 60*time.Second); err != nil {
		t.Fatalf("SaveLoginHandoff: %v", err)
	}

	got, err := st.ConsumeLoginHandoff(ctx, hash)
	if err != nil || got.UserID != want.UserID || got.TargetHost != want.TargetHost ||
		got.SourceJTI != want.SourceJTI || got.SourceIAT != want.SourceIAT ||
		got.SourceSessionID != want.SourceSessionID || !got.SourceExpiresAt.Equal(want.SourceExpiresAt) {
		t.Fatalf("ConsumeLoginHandoff: got=%+v want=%+v err=%v", got, want, err)
	}

	// Second consume must return ErrLoginHandoffNotFound (atomic GETDEL).
	if _, err := st.ConsumeLoginHandoff(ctx, hash); !errors.Is(err, ErrLoginHandoffNotFound) {
		t.Fatalf("second ConsumeLoginHandoff: want ErrLoginHandoffNotFound, got %v", err)
	}

	// Token session binding save + lookup + missing error.
	jti := "tok-sess-jti-" + suffix
	if err := st.SaveTokenSession(ctx, jti, "user-123", "session-family-123", 60*time.Second); err != nil {
		t.Fatalf("SaveTokenSession: %v", err)
	}
	uid, sid, err := st.GetTokenSession(ctx, jti)
	if err != nil || uid != "user-123" || sid != "session-family-123" {
		t.Fatalf("GetTokenSession: uid=%q sid=%q err=%v", uid, sid, err)
	}
	if _, _, err := st.GetTokenSession(ctx, "missing-"+suffix); !errors.Is(err, ErrTokenSessionNotFound) {
		t.Fatalf("missing GetTokenSession: want ErrTokenSessionNotFound, got %v", err)
	}
}
