package moderation

import (
	"context"
	"errors"
	"testing"
	"time"
)

func TestRuleCache(t *testing.T) {
	now := time.Unix(1_000_000, 0)
	calls := 0
	var fetchErr error
	c := NewRuleCache(func(context.Context) ([]Rule, error) {
		calls++
		if fetchErr != nil {
			return nil, fetchErr
		}
		return []Rule{{ID: "1", Term: "hàng giả", Action: ActionBlock}}, nil
	}, time.Minute, 10*time.Second)
	c.now = func() time.Time { return now }
	ctx := context.Background()

	// Never loaded: the error reaches the caller and is remembered for the cooldown.
	fetchErr = errors.New("product down")
	for i := 0; i < 2; i++ {
		if _, err := c.Rules(ctx); !errors.Is(err, fetchErr) {
			t.Fatalf("cold cache: want fetch error, got %v", err)
		}
	}
	if calls != 1 {
		t.Fatalf("cooldown must stop repeated fetches, got %d calls", calls)
	}

	// Source is back after the cooldown, then served from memory.
	fetchErr = nil
	now = now.Add(11 * time.Second)
	for i := 0; i < 2; i++ {
		rules, err := c.Rules(ctx)
		if err != nil || !MatchCompiled(rules, "bán hàng giả").Blocked {
			t.Fatalf("want loaded rules, got %v, %v", rules, err)
		}
	}
	if calls != 2 {
		t.Fatalf("want one fetch within the TTL, got %d calls", calls)
	}

	// Refresh fails: the last known rules stay in force.
	fetchErr = errors.New("product down again")
	now = now.Add(2 * time.Minute)
	rules, err := c.Rules(ctx)
	if err != nil || !MatchCompiled(rules, "bán hàng giả").Blocked {
		t.Fatalf("stale rules must stay in force, got %v, %v", rules, err)
	}
}

func TestRuleCacheIgnoresCancelledCaller(t *testing.T) {
	c := NewRuleCache(func(ctx context.Context) ([]Rule, error) { return nil, ctx.Err() }, time.Minute, time.Minute)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := c.Rules(ctx); err == nil {
		t.Fatal("want the caller's cancellation error")
	}
	if _, err := c.Rules(context.Background()); err != nil {
		t.Fatalf("a cancelled caller must not block the next one, got %v", err)
	}
}
