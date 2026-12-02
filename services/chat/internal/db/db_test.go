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
	for _, want := range []string{"000001_init.sql", "000002_last_human_sender_role.sql"} {
		if !found[want] {
			t.Fatalf("expected %s in embedded migrations", want)
		}
	}

	raw, err := fs.ReadFile(migrations.FS, "000002_last_human_sender_role.sql")
	if err != nil {
		t.Fatalf("read 000002_last_human_sender_role.sql: %v", err)
	}
	sqlText := string(raw)
	for _, want := range []string{
		"DO $$",
		"information_schema.columns",
		"column_name = 'last_human_sender_role'",
		"pg_indexes",
		"indexname = 'idx_chat_conversations_shop_unreplied'",
	} {
		if !strings.Contains(sqlText, want) {
			t.Errorf("000002_last_human_sender_role.sql missing %q", want)
		}
	}
	if strings.Contains(strings.ToUpper(sqlText), "ADD COLUMN IF NOT EXISTS") {
		t.Errorf("000002_last_human_sender_role.sql must guard ADD COLUMN via information_schema.columns instead of ADD COLUMN IF NOT EXISTS")
	}
}
