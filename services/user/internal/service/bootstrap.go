package service

import (
	"context"
	"fmt"
	"log/slog"
	"strings"

	"github.com/google/uuid"
	"github.com/nexusmart/core/services/user/internal/db"
	"github.com/nexusmart/core/services/user/internal/password"
)

// BootstrapAdmin idempotently seeds the initial bootstrap super_admin account if it does not yet exist.
// SECURITY (H-01): If an account with that email already exists, BootstrapAdmin NEVER silently re-promotes
// a demoted account or unlocks a locked account on restart, and records an audit log entry on initial creation.
func BootstrapAdmin(ctx context.Context, store db.Store, hasher *password.Hasher, log *slog.Logger, email, plainPassword string) error {
	email = normalizeEmail(email)
	if email == "" || strings.TrimSpace(plainPassword) == "" {
		return nil
	}

	existing, err := store.GetUserByEmail(ctx, email)
	if err == nil {
		if log != nil {
			log.InfoContext(ctx, "bootstrap admin already exists; leaving role and status unchanged",
				slog.String("user_id", existing.ID),
				slog.String("role", existing.Role),
				slog.String("status", existing.Status),
			)
		}
		return nil
	}
	if !isNotFoundErr(err) {
		return fmt.Errorf("lookup bootstrap admin: %w", err)
	}

	hash, err := hasher.Hash(plainPassword)
	if err != nil {
		return fmt.Errorf("hash bootstrap admin password: %w", err)
	}

	userID := uuid.NewString()
	created, err := store.CreateUser(ctx, db.CreateUserParams{
		ID:            userID,
		FullName:      "Quản trị viên cấp cao NexusMart",
		Email:         email,
		Phone:         canonicalizeAccountPhone(""),
		PasswordHash:  hash,
		Role:          RoleSuperAdmin,
		Status:        StatusActive,
		PhoneVerified: false,
	})
	if err != nil {
		if isUniqueViolation(err) {
			return nil
		}
		return fmt.Errorf("create bootstrap admin: %w", err)
	}

	if _, auditErr := store.InsertAuditLog(ctx, db.InsertAuditLogParams{
		ID:         uuid.NewString(),
		ActorID:    created.ID,
		ActorRole:  RoleSuperAdmin,
		Action:     "system.bootstrap_admin.create",
		TargetType: "user",
		TargetID:   created.ID,
		BeforeJSON: "{}",
		AfterJSON:  marshalAuditJSON(auditUserSnapshot(created)),
		Reason:     "initial bootstrap super_admin creation",
		IPAddress:  "127.0.0.1",
	}); auditErr != nil && log != nil {
		log.WarnContext(ctx, "failed to write bootstrap admin audit log",
			slog.String("user_id", created.ID),
			slog.String("error", auditErr.Error()),
		)
	}

	if log != nil {
		log.InfoContext(ctx, "bootstrap admin created", slog.String("user_id", created.ID), slog.String("email", created.Email))
	}
	return nil
}
