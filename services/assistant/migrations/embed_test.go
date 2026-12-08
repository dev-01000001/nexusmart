package migrations

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

func TestReviewR2_ReleaseMigrationLock_UnlockErrorClosesConnWithBoundedTimeoutAndLogs(t *testing.T) {
	parentCtx, cancelParent := context.WithCancel(context.Background())
	cancelParent() // Simulate caller ctx already cancelled when defer runs.

	var logBuf bytes.Buffer
	log := slog.New(slog.NewJSONHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelDebug}))

	var (
		unlockCalled      bool
		unlockHasDeadline bool
		unlockCtxErr      error
		closeCalled       bool
		closeCtxErr       error
		closeHasDeadline  bool
	)

	releaseMigrationLock(
		parentCtx,
		migrationUnlockTimeout,
		func(unlockCtx context.Context) error {
			unlockCalled = true
			unlockCtxErr = unlockCtx.Err()
			if dl, ok := unlockCtx.Deadline(); ok {
				rem := time.Until(dl)
				unlockHasDeadline = rem > 0 && rem <= migrationUnlockTimeout+time.Second
			}
			return errors.New("connection reset by peer")
		},
		func(closeCtx context.Context) error {
			closeCalled = true
			closeCtxErr = closeCtx.Err()
			_, closeHasDeadline = closeCtx.Deadline()
			return nil
		},
		log,
	)

	if !unlockCalled {
		t.Fatalf("expected unlockFn to be called")
	}
	if unlockCtxErr != nil {
		t.Fatalf("expected unlockCtx detached from cancelled parent ctx, got err=%v", unlockCtxErr)
	}
	if !unlockHasDeadline {
		t.Fatalf("expected unlockCtx to have bounded deadline <= %v", migrationUnlockTimeout)
	}
	if !closeCalled {
		t.Fatalf("expected conn.Conn().Close to be called before pool Release when unlock fails")
	}
	if closeCtxErr != nil || !closeHasDeadline {
		t.Fatalf("expected closeCtx to be live and bounded, got err=%v hasDeadline=%v", closeCtxErr, closeHasDeadline)
	}
	if !strings.Contains(logBuf.String(), "connection reset by peer") {
		t.Fatalf("expected unlock error to be logged, got log=%q", logBuf.String())
	}
}

func TestReviewR2_ReleaseMigrationLock_UnlockTimeoutStillClosesConnWithLiveContext(t *testing.T) {
	var logBuf bytes.Buffer
	log := slog.New(slog.NewJSONHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelDebug}))

	var (
		closeCalled bool
		closeCtxErr error
	)

	releaseMigrationLock(
		context.Background(),
		25*time.Millisecond,
		func(unlockCtx context.Context) error {
			<-unlockCtx.Done()
			return unlockCtx.Err()
		},
		func(closeCtx context.Context) error {
			closeCalled = true
			closeCtxErr = closeCtx.Err()
			return nil
		},
		log,
	)

	if !closeCalled {
		t.Fatalf("expected conn.Conn().Close to be called when unlock times out")
	}
	if closeCtxErr != nil {
		t.Fatalf("expected closeCtx to remain live even after unlockCtx timed out, got err=%v", closeCtxErr)
	}
}

func TestReviewR2_ReleaseMigrationLock_UnlockSuccessDoesNotCloseConn(t *testing.T) {
	parentCtx, cancelParent := context.WithCancel(context.Background())
	cancelParent()

	var (
		unlockHasDeadline bool
		closeCalled       bool
	)

	releaseMigrationLock(
		parentCtx,
		migrationUnlockTimeout,
		func(unlockCtx context.Context) error {
			if unlockCtx.Err() != nil {
				return unlockCtx.Err()
			}
			_, unlockHasDeadline = unlockCtx.Deadline()
			return nil
		},
		func(_ context.Context) error {
			closeCalled = true
			return nil
		},
		slog.Default(),
	)

	if !unlockHasDeadline {
		t.Fatalf("expected unlockCtx to carry bounded timeout on normal unlock path")
	}
	if closeCalled {
		t.Fatalf("must not close healthy connection when advisory unlock succeeds")
	}
}

func TestReviewR2_ApplyMigrationAdvisoryLock_Postgres(t *testing.T) {
	dsn := strings.TrimSpace(os.Getenv("TEST_ASSISTANT_DB_URL"))
	if dsn == "" {
		t.Skip("TEST_ASSISTANT_DB_URL not set; skipping real Postgres advisory lock integration test")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatalf("pgxpool.New: %v", err)
	}
	defer pool.Close()

	if err := Apply(ctx, pool); err != nil {
		t.Fatalf("Apply: %v", err)
	}

	// Verify the session advisory lock is no longer held after Apply returns.
	var acquired bool
	if err := pool.QueryRow(ctx, `SELECT pg_try_advisory_lock($1)`, migrationAdvisoryLockKey).Scan(&acquired); err != nil {
		t.Fatalf("pg_try_advisory_lock: %v", err)
	}
	if !acquired {
		t.Fatalf("advisory lock %d remained held after Apply returned", migrationAdvisoryLockKey)
	}
	_, _ = pool.Exec(ctx, `SELECT pg_advisory_unlock($1)`, migrationAdvisoryLockKey)
}
