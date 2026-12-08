package hub

import (
	"context"
	"sync"
	"testing"
	"time"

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

func TestHubPresenceZSETExpiresCrashedReplicaWithoutGhostOnline(t *testing.T) {
	ctx := context.Background()
	mr := miniredis.RunT(t)
	rdb := redis.NewClient(&redis.Options{Addr: mr.Addr()})
	defer func() { _ = rdb.Close() }()

	var (
		clockMu sync.Mutex
		now     = time.Date(2026, 12, 8, 10, 0, 0, 0, time.UTC)
	)
	nowFn := func() time.Time {
		clockMu.Lock()
		defer clockMu.Unlock()
		return now
	}
	advance := func(d time.Duration) {
		clockMu.Lock()
		now = now.Add(d)
		clockMu.Unlock()
	}

	hubA := New(rdb, "replica-crashed", nil, nil)
	hubB := New(rdb, "replica-live", nil, nil)
	hubObserver := New(rdb, "replica-observer", nil, nil)
	for _, h := range []*Hub{hubA, hubB, hubObserver} {
		h.presenceTTL = 5 * time.Minute
		h.nowFn = nowFn
	}

	// Both replica-crashed and replica-live hold connections for shop-ghost.
	cA := NewClient("c-a", "seller-a", "shop-ghost")
	cB := NewClient("c-b", "seller-b", "shop-ghost")
	hubA.Register(cA)
	hubB.Register(cB)

	// Simulate replica-crashed dying (never unregisters / never heartbeats) while replica-live
	// refreshes its heartbeat at +2m, +4m, +6m (which under old SET+EXPIRE extended replica-crashed forever).
	advance(2 * time.Minute)
	hubB.refreshPresenceHeartbeat(ctx)
	advance(2 * time.Minute)
	hubB.refreshPresenceHeartbeat(ctx)
	advance(2 * time.Minute) // now = +6m > replica-crashed's +5m expiry
	hubB.refreshPresenceHeartbeat(ctx)

	// replica-live is still online, so shop-ghost is online.
	if !hubObserver.IsShopOnline(ctx, "shop-ghost") {
		t.Fatalf("expected shop-ghost online while replica-live is connected")
	}

	// Now replica-live disconnects cleanly -> replica-crashed's stale ZSET member MUST be pruned!
	hubB.Unregister(cB)
	if hubObserver.IsShopOnline(ctx, "shop-ghost") {
		t.Fatalf("H-05: crashed replica caused ghost-online after live replica disconnected")
	}
	if hubObserver.IsUserOnline(ctx, "seller-a") {
		t.Fatalf("H-05: crashed replica caused user ghost-online after expiry")
	}
}

func TestHubPresenceRegisterUnregisterConcurrency(t *testing.T) {
	ctx := context.Background()
	mr := miniredis.RunT(t)
	rdb := redis.NewClient(&redis.Options{Addr: mr.Addr()})
	defer func() { _ = rdb.Close() }()

	h := New(rdb, "replica-race", nil, nil)
	observer := New(rdb, "replica-obs", nil, nil)

	var wg sync.WaitGroup
	for i := 0; i < 32; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			c := NewClient("c", "buyer-race", "shop-race")
			h.Register(c)
			h.Unregister(c)
		}(i)
	}
	wg.Wait()

	if h.ActiveConnections() != 0 {
		t.Fatalf("expected 0 active connections, got %d", h.ActiveConnections())
	}
	if observer.IsUserOnline(ctx, "buyer-race") || observer.IsShopOnline(ctx, "shop-race") {
		t.Fatalf("H-05: concurrent Register/Unregister left ghost presence in Redis")
	}
}
