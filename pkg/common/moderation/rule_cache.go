package moderation

import (
	"context"
	"sync"
	"time"
)

// RuleCache keeps compiled banned-keyword rules in memory. When a refresh fails it keeps serving the
// last known rules and retries after the cooldown. When rules never loaded it returns the error, so
// the caller decides how to fail.
type RuleCache struct {
	fetch func(context.Context) ([]Rule, error)
	ttl   time.Duration
	retry time.Duration
	now   func() time.Time

	// ponytail: one lock also covers the fetch, so callers queue during a refresh. Split it if a hot
	// path (chat, assistant) moves onto this type.
	mu      sync.Mutex
	rules   []CompiledRule
	loaded  bool
	nextTry time.Time
	lastErr error
}

// NewRuleCache wraps fetch, which must return every active rule.
func NewRuleCache(fetch func(context.Context) ([]Rule, error), ttl, retry time.Duration) *RuleCache {
	return &RuleCache{fetch: fetch, ttl: ttl, retry: retry, now: time.Now}
}

// Rules returns the compiled rules, refreshing them once the TTL has passed.
func (c *RuleCache) Rules(ctx context.Context) ([]CompiledRule, error) {
	c.mu.Lock()
	defer c.mu.Unlock()

	if c.now().Before(c.nextTry) {
		if c.loaded {
			return c.rules, nil
		}
		return nil, c.lastErr
	}
	raw, err := c.fetch(ctx)
	if err != nil {
		// A caller that gave up says nothing about the source, so do not hold the others back.
		if ctx.Err() == nil {
			c.nextTry = c.now().Add(c.retry)
		}
		if c.loaded {
			return c.rules, nil
		}
		c.lastErr = err
		return nil, err
	}
	c.rules, c.loaded, c.lastErr = CompileRules(raw), true, nil
	c.nextTry = c.now().Add(c.ttl)
	return c.rules, nil
}
