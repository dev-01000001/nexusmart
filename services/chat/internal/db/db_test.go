package db

import (
	"io/fs"
	"strings"
	"testing"

	"github.com/nexusmart/core/services/chat/migrations"
)

func TestValidateDatabaseName(t *testing.T) {
	valid := []string{"chat_db", "a", "chat_test_123", strings.Repeat("a", 63)}
	for _, name := range valid {
		if err := ValidateDatabaseName(name); err != nil {
			t.Errorf("expected %q to be valid, got %v", name, err)
		}
	}

	invalid := []string{
		"",
		"Chat_DB",
		"1chat",
		"chat-db",
		"chat; DROP TABLE users;",
		"chat\"db",
		strings.Repeat("a", 64),
	}
	for _, name := range invalid {
		if err := ValidateDatabaseName(name); err == nil {
			t.Errorf("expected %q to be rejected", name)
		}
	}
}

func TestEmbeddedMigrationsPresent(t *testing.T) {
	entries, err := fs.ReadDir(migrations.FS, ".")
	if err != nil {
		t.Fatalf("read embedded migrations: %v", err)
	}
	found := map[string]bool{}
	for _, e := range entries {
		found[e.Name()] = true
	}
	for _, want := range []string{"000001_init.sql", "000002_last_human_sender_role.sql", "000005_conversation_last_greeting_at.sql"} {
		if !found[want] {
			t.Fatalf("expected %s in embedded migrations", want)
		}
	}

	raw005, err := fs.ReadFile(migrations.FS, "000005_conversation_last_greeting_at.sql")
	if err != nil {
		t.Fatalf("read 000005_conversation_last_greeting_at.sql: %v", err)
	}
	sql005 := string(raw005)
	for _, want := range []string{
		"DO $$",
		"pg_advisory_xact_lock(",
		"to_regclass('chat_conversations')",
		"pg_attribute",
		"attname = 'last_greeting_at'",
		"ADD COLUMN IF NOT EXISTS last_greeting_at",
	} {
		if !strings.Contains(sql005, want) {
			t.Errorf("000005_conversation_last_greeting_at.sql missing %q", want)
		}
	}
	if strings.Contains(sql005, "current_schema()") {
		t.Errorf("000005_conversation_last_greeting_at.sql must NOT rely on current_schema()")
	}

	raw, err := fs.ReadFile(migrations.FS, "000002_last_human_sender_role.sql")
	if err != nil {
		t.Fatalf("read 000002_last_human_sender_role.sql: %v", err)
	}
	sqlText := string(raw)
	for _, want := range []string{
		"DO $$",
		"pg_advisory_xact_lock(",
		"to_regclass('chat_conversations')",
		"pg_attribute",
		"attname = 'last_human_sender_role'",
		"ADD COLUMN IF NOT EXISTS",
		"pg_index",
		"idx.relname = 'idx_chat_conversations_shop_unreplied'",
		"CREATE INDEX IF NOT EXISTS",
	} {
		if !strings.Contains(sqlText, want) {
			t.Errorf("000002_last_human_sender_role.sql missing %q", want)
		}
	}
	if strings.Contains(sqlText, "current_schema()") {
		t.Errorf("000002_last_human_sender_role.sql must NOT rely on current_schema() (breaks when search_path has another leading schema)")
	}
}
