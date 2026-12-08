package config

import (
	"bytes"
	"encoding/base64"
	"strings"
	"testing"
)

func TestValidateBankAccountKeyForEnv(t *testing.T) {
	const repoDevKey = "ZGV2LW9ubHktYmFuay1hY2NvdW50LWtleS0zMmJ5dGU="
	customDevKey := base64.StdEncoding.EncodeToString([]byte("dev-only-custom-bank-key-32bytes"))
	validProdKey := base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{0x42}, 32))

	t.Run("production rejects repo dev BANK_ACCOUNT_KEY", func(t *testing.T) {
		cfg := Config{
			AppEnv:         "production",
			AllowDevKeys:   false,
			BankAccountKey: repoDevKey,
		}
		err := cfg.Validate()
		if err == nil {
			t.Fatal("expected Validate() to reject repo dev BANK_ACCOUNT_KEY in production")
		}
		if strings.Contains(err.Error(), repoDevKey) {
			t.Fatalf("error must not leak key material: %v", err)
		}
	})

	t.Run("production rejects dev-only prefix BANK_ACCOUNT_KEY", func(t *testing.T) {
		cfg := Config{
			AppEnv:         "production",
			AllowDevKeys:   false,
			BankAccountKey: customDevKey,
		}
		if err := cfg.Validate(); err == nil {
			t.Fatal("expected Validate() to reject dev-only- prefixed BANK_ACCOUNT_KEY in production")
		}
	})

	t.Run("production rejects empty BANK_ACCOUNT_KEY", func(t *testing.T) {
		cfg := Config{
			AppEnv:         "production",
			AllowDevKeys:   false,
			BankAccountKey: "",
		}
		if err := cfg.Validate(); err == nil {
			t.Fatal("expected Validate() to reject empty BANK_ACCOUNT_KEY in production")
		}
	})

	t.Run("production accepts valid non-dev 32-byte BANK_ACCOUNT_KEY", func(t *testing.T) {
		cfg := Config{
			AppEnv:         "production",
			AllowDevKeys:   false,
			BankAccountKey: validProdKey,
		}
		if err := cfg.Validate(); err != nil {
			t.Fatalf("expected valid prod BANK_ACCOUNT_KEY to pass Validate(), got %v", err)
		}
	})

	t.Run("development allows repo dev BANK_ACCOUNT_KEY", func(t *testing.T) {
		cfg := Config{
			AppEnv:         "development",
			AllowDevKeys:   false,
			BankAccountKey: repoDevKey,
		}
		if err := cfg.Validate(); err != nil {
			t.Fatalf("expected dev mode to accept repo dev BANK_ACCOUNT_KEY, got %v", err)
		}
	})
}
