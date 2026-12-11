package resilience

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"math/rand/v2"
	"sync"
	"time"
)

// ErrCircuitOpen is returned when the circuit breaker rejects calls while open.
var ErrCircuitOpen = errors.New("circuit breaker is open")

// NonRetryableError marks permanent client/validation errors (e.g. 4xx) that must not be retried
// and must not trip the circuit breaker.
type NonRetryableError struct {
	Err error
}

func (e *NonRetryableError) Error() string {
	if e == nil || e.Err == nil {
		return "non-retryable error"
	}
	return e.Err.Error()
}

func (e *NonRetryableError) Unwrap() error {
	if e == nil {
		return nil
	}
	return e.Err
}

// IsNonRetryable reports whether err is wrapped in NonRetryableError.
func IsNonRetryable(err error) bool {
	var nr *NonRetryableError
	return errors.As(err, &nr)
}

// State represents the 3-state circuit breaker state.
type State string

const (
	StateClosed   State = "closed"
	StateOpen     State = "open"
	StateHalfOpen State = "half_open"
)

// Config configures timeout, exponential backoff retry, and circuit breaker protection.
type Config struct {
	Name           string
	AttemptTimeout time.Duration
	MaxAttempts    int
	BaseBackoff    time.Duration
	MaxBackoff     time.Duration
	CBMaxFailures  int
	CBOpenTimeout  time.Duration
	Logger         *slog.Logger
	NowFn          func() time.Time
}

// Executor wraps outbound provider calls with per-attempt timeout, exponential backoff retry with jitter,
// and a consecutive-failure circuit breaker.
type Executor struct {
	cfg Config
	log *slog.Logger
	now func() time.Time

	mu                  sync.Mutex
	state               State
	consecutiveFailures int
	openedAt            time.Time
	halfOpenInFlight    bool
}

// NewExecutor creates a new resilience Executor with safe defaults.
func NewExecutor(cfg Config) *Executor {
	if cfg.Name == "" {
		cfg.Name = "outbound"
	}
	if cfg.AttemptTimeout <= 0 {
		cfg.AttemptTimeout = 5 * time.Second
	}
	if cfg.MaxAttempts <= 0 {
		cfg.MaxAttempts = 3
	}
	if cfg.BaseBackoff <= 0 {
		cfg.BaseBackoff = 150 * time.Millisecond
	}
	if cfg.MaxBackoff <= 0 {
		cfg.MaxBackoff = 2 * time.Second
	}
	if cfg.CBMaxFailures <= 0 {
		cfg.CBMaxFailures = 5
	}
	if cfg.CBOpenTimeout <= 0 {
		cfg.CBOpenTimeout = 30 * time.Second
	}
	log := cfg.Logger
	if log == nil {
		log = slog.Default()
	}
	now := cfg.NowFn
	if now == nil {
		now = func() time.Time { return time.Now().UTC() }
	}
	return &Executor{
		cfg:   cfg,
		log:   log,
		now:   now,
		state: StateClosed,
	}
}

// State returns the current effective circuit breaker state.
func (e *Executor) State() State {
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.state == StateOpen && e.now().Sub(e.openedAt) >= e.cfg.CBOpenTimeout {
		return StateHalfOpen
	}
	return e.state
}

func (e *Executor) allow() error {
	e.mu.Lock()
	defer e.mu.Unlock()
	switch e.state {
	case StateClosed:
		return nil
	case StateOpen:
		if e.now().Sub(e.openedAt) < e.cfg.CBOpenTimeout {
			return fmt.Errorf("%s: %w", e.cfg.Name, ErrCircuitOpen)
		}
		e.state = StateHalfOpen
		e.halfOpenInFlight = true
		return nil
	case StateHalfOpen:
		if e.halfOpenInFlight {
			return fmt.Errorf("%s: %w", e.cfg.Name, ErrCircuitOpen)
		}
		e.halfOpenInFlight = true
		return nil
	default:
		return nil
	}
}

func (e *Executor) record(err error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	success := err == nil || IsNonRetryable(err)
	if success {
		prev := e.state
		e.state = StateClosed
		e.consecutiveFailures = 0
		e.halfOpenInFlight = false
		if prev != StateClosed {
			e.log.Info("circuit breaker closed", slog.String("breaker", e.cfg.Name))
		}
		return
	}

	if e.state == StateHalfOpen {
		e.state = StateOpen
		e.openedAt = e.now()
		e.halfOpenInFlight = false
		e.log.Warn("circuit breaker re-opened from half-open", slog.String("breaker", e.cfg.Name))
		return
	}

	e.consecutiveFailures++
	if e.consecutiveFailures >= e.cfg.CBMaxFailures {
		e.state = StateOpen
		e.openedAt = e.now()
		e.log.Warn("circuit breaker opened",
			slog.String("breaker", e.cfg.Name),
			slog.Int("consecutive_failures", e.consecutiveFailures),
		)
	}
}

// Do invokes fn with per-attempt timeout, exponential backoff retry, and circuit breaker protection.
func (e *Executor) Do(ctx context.Context, fn func(attemptCtx context.Context) error) error {
	var lastErr error
	for attempt := 0; attempt < e.cfg.MaxAttempts; attempt++ {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if err := e.allow(); err != nil {
			return err
		}

		attemptCtx, cancel := context.WithTimeout(ctx, e.cfg.AttemptTimeout)
		err := fn(attemptCtx)
		cancel()
		e.record(err)

		if err == nil {
			return nil
		}
		lastErr = err
		if IsNonRetryable(err) || ctx.Err() != nil {
			return err
		}
		if attempt+1 < e.cfg.MaxAttempts {
			delay := e.backoff(attempt)
			timer := time.NewTimer(delay)
			select {
			case <-ctx.Done():
				timer.Stop()
				return ctx.Err()
			case <-timer.C:
			}
		}
	}
	return fmt.Errorf("%s failed after %d attempts: %w", e.cfg.Name, e.cfg.MaxAttempts, lastErr)
}

func (e *Executor) backoff(attempt int) time.Duration {
	delay := e.cfg.BaseBackoff
	for i := 0; i < attempt; i++ {
		delay *= 2
		if delay >= e.cfg.MaxBackoff {
			delay = e.cfg.MaxBackoff
			break
		}
	}
	half := delay / 2
	if half <= 0 {
		return delay
	}
	return half + time.Duration(rand.Int64N(int64(half)+1))
}
