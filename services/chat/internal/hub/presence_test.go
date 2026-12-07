package hub

import (
	"context"
	"testing"

	"github.com/alicebob/miniredis/v2"
	"github.com/redis/go-redis/v9"
)

func TestHubPresenceLocalAndCrossInstanceRedis(t *testing.T) {
	ctx := context.Background()

	// Local-only mode (rdb == nil)
	localHub := New(nil, "inst-local", nil, nil)
	if localHub.IsUserOnline(ctx, "buyer-1") || localHub.IsShopOnline(ctx, "shop-1") {
		t.Fatalf("expected offline before register")
	}
	cBuyer := NewClient("c1", "buyer-1", "")
	cSeller := NewClient("c2", "seller-1", "shop-1")
	localHub.Register(cBuyer)
	localHub.Register(cSeller)
	if !localHub.IsUserOnline(ctx, "buyer-1") || !localHub.IsShopOnline(ctx, "shop-1") {
		t.Fatalf("expected online after register")
	}
	localHub.Unregister(cBuyer)
	localHub.Unregister(cSeller)
	if localHub.IsUserOnline(ctx, "buyer-1") || localHub.IsShopOnline(ctx, "shop-1") {
		t.Fatalf("expected offline after unregister")
	}

	// Cross-instance Redis presence
	mr := miniredis.RunT(t)
	rdb := redis.NewClient(&redis.Options{Addr: mr.Addr()})
	defer func() { _ = rdb.Close() }()

	hubA := New(rdb, "chat-a", nil, nil)
	hubB := New(rdb, "chat-b", nil, nil)

	sellerSock := NewClient("s1", "seller-owner", "shop-42")
	hubA.Register(sellerSock)

	// hubB has no local connection for shop-42, yet must see shop-42 online via Redis presence.
	if !hubB.IsShopOnline(ctx, "shop-42") {
		t.Fatalf("expected hubB to detect shop-42 online on hubA via Redis")
	}
	if hubB.IsShopOnline(ctx, "shop-999") {
		t.Fatalf("expected shop-999 to be offline")
	}

	hubA.Unregister(sellerSock)
	if hubB.IsShopOnline(ctx, "shop-42") {
		t.Fatalf("expected hubB to detect shop-42 offline after hubA unregister")
	}
}
