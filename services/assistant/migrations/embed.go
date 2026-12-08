package migrations

import (
	"context"
	"embed"
	"fmt"
	"io/fs"
	"log/slog"
	"sort"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

//go:embed *.sql
var files embed.FS

// migrationAdvisoryLockKey is a fixed session-level advisory lock key serializing
// concurrent startup migrations across multiple assistant replicas (M-25).
const (
	migrationAdvisoryLockKey int64 = 0x6e6d5f6173736973 // "nm_assis"
	migrationUnlockTimeout         = 5 * time.Second
)

func releaseMigrationLock(
	ctx context.Context,
	timeout time.Duration,
	unlockFn func(context.Context) error,
	closeFn func(context.Context) error,
	log *slog.Logger,
) {
	if timeout <= 0 {
		timeout = migrationUnlockTimeout
	}
	unlockCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), timeout)
	defer cancel()

	if err := unlockFn(unlockCtx); err != nil {
		if log == nil {
			log = slog.Default()
		}
		log.ErrorContext(unlockCtx, "failed to release migration advisory lock; closing connection before pool release",
			slog.Int64("lock_key", migrationAdvisoryLockKey),
			slog.String("error", err.Error()),
		)
		closeCtx, closeCancel := context.WithTimeout(context.WithoutCancel(ctx), timeout)
		defer closeCancel()
		if closeErr := closeFn(closeCtx); closeErr != nil {
			log.WarnContext(closeCtx, "failed to close migration connection after advisory unlock error",
				slog.String("error", closeErr.Error()),
			)
		}
	}
}

// Apply executes embedded SQL migrations idempotently in lexical filename order.
func Apply(ctx context.Context, pool *pgxpool.Pool) error {
	conn, err := pool.Acquire(ctx)
	if err != nil {
		return fmt.Errorf("acquire migration connection: %w", err)
	}
	defer conn.Release()

	if _, err := conn.Exec(ctx, `SELECT pg_advisory_lock($1)`, migrationAdvisoryLockKey); err != nil {
		return fmt.Errorf("acquire migration advisory lock: %w", err)
	}
	defer func() {
		releaseMigrationLock(
			ctx,
			migrationUnlockTimeout,
			func(unlockCtx context.Context) error {
				_, unlockErr := conn.Exec(unlockCtx, `SELECT pg_advisory_unlock($1)`, migrationAdvisoryLockKey)
				return unlockErr
			},
			func(closeCtx context.Context) error {
				return conn.Conn().Close(closeCtx)
			},
			slog.Default(),
		)
	}()

	if _, err := conn.Exec(ctx, `
		CREATE TABLE IF NOT EXISTS schema_migrations (
			filename TEXT PRIMARY KEY,
			applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
		)
	`); err != nil {
		return fmt.Errorf("ensure schema_migrations table: %w", err)
	}

	entries, err := fs.Glob(files, "*.sql")
	if err != nil {
		return fmt.Errorf("list embedded migrations: %w", err)
	}
	sort.Strings(entries)

	for _, name := range entries {
		var already bool
		if err := conn.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM schema_migrations WHERE filename = $1)`, name).Scan(&already); err != nil {
			return fmt.Errorf("check migration %s: %w", name, err)
		}
		if already {
			continue
		}

		sqlBytes, err := files.ReadFile(name)
		if err != nil {
			return fmt.Errorf("read migration %s: %w", name, err)
		}

		tx, err := conn.Begin(ctx)
		if err != nil {
			return fmt.Errorf("begin migration tx %s: %w", name, err)
		}

		if _, err := tx.Exec(ctx, string(sqlBytes)); err != nil {
			_ = tx.Rollback(ctx)
			return fmt.Errorf("exec migration %s: %w", name, err)
		}
		if _, err := tx.Exec(ctx, `INSERT INTO schema_migrations (filename) VALUES ($1)`, name); err != nil {
			_ = tx.Rollback(ctx)
			return fmt.Errorf("record migration %s: %w", name, err)
		}
		if err := tx.Commit(ctx); err != nil {
			return fmt.Errorf("commit migration %s: %w", name, err)
		}
	}
	return nil
}
