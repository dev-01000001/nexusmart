package hub

import (
	"context"
	"testing"

	"github.com/alicebob/miniredis/v2"
	"github.com/redis/go-redis/v9"
)

func TestHubPresence_V2KeyPrefixAvoidsLegacySetWrongType(t *testing.T) {
	ctx := context.Background()
	mr := miniredis.RunT(t)
	rdb := redis.NewClient(&redis.Options{Addr: mr.Addr()})
	defer func() { _ = rdb.Close() }()

	// Simulate legacy pods writing Redis SET keys under the v1 prefix during rolling upgrade.
	if err := rdb.SAdd(ctx, "chat:presence:user:buyer-upgrade", "old-pod-1").Err(); err != nil {
		t.Fatalf("seed legacy user SET: %v", err)
	}
	if err := rdb.SAdd(ctx, "chat:presence:shop:shop-upgrade", "old-pod-1").Err(); err != nil {
		t.Fatalf("seed legacy shop SET: %v", err)
	}

	hubNew := New(rdb, "new-pod-1", nil, nil)
	hubObserver := New(rdb, "new-pod-2", nil, nil)

	client := NewClient("c-upgrade", "buyer-upgrade", "shop-upgrade")
	hubNew.Register(client)

	if !hubObserver.IsUserOnline(ctx, "buyer-upgrade") {
		t.Fatalf("expected observer to see buyer-upgrade online without WRONGTYPE collision against legacy SET")
	}
	if !hubObserver.IsShopOnline(ctx, "shop-upgrade") {
		t.Fatalf("expected observer to see shop-upgrade online without WRONGTYPE collision against legacy SET")
	}
	if got := presenceUserKey("buyer-upgrade"); got != "chat:presence:v2:user:buyer-upgrade" {
		t.Fatalf("presenceUserKey = %q, want chat:presence:v2:user:buyer-upgrade", got)
	}
	if got := presenceShopKey("shop-upgrade"); got != "chat:presence:v2:shop:shop-upgrade" {
		t.Fatalf("presenceShopKey = %q, want chat:presence:v2:shop:shop-upgrade", got)
	}

	hubNew.Unregister(client)
	if hubObserver.IsUserOnline(ctx, "buyer-upgrade") || hubObserver.IsShopOnline(ctx, "shop-upgrade") {
		t.Fatalf("expected buyer-upgrade and shop-upgrade offline after unregister")
	}
}
