package carrier

import (
	"strings"
	"testing"
)

func TestAdapterModeValidation_RejectsUnknownMode(t *testing.T) {
	t.Run("GHN defaults empty to mock and accepts mock/sandbox", func(t *testing.T) {
		emptyAdapter, err := NewGHNAdapterStrict(GHNConfig{Mode: ""})
		if err != nil {
			t.Fatalf("GHN empty mode failed: %v", err)
		}
		if !emptyAdapter.IsMock() {
			t.Fatalf("GHN empty mode must default to mock")
		}

		mockAdapter, err := NewGHNAdapterStrict(GHNConfig{Mode: "MOCK"})
		if err != nil || !mockAdapter.IsMock() {
			t.Fatalf("GHN mock mode got adapter=%v err=%v", mockAdapter, err)
		}

		sandboxAdapter, err := NewGHNAdapterStrict(GHNConfig{Mode: "SANDBOX"})
		if err != nil || sandboxAdapter.IsMock() {
			t.Fatalf("GHN sandbox mode got isMock=%v err=%v", sandboxAdapter != nil && sandboxAdapter.IsMock(), err)
		}
	})

	t.Run("GHTK defaults empty to mock and accepts mock/sandbox", func(t *testing.T) {
		emptyAdapter, err := NewGHTKAdapterStrict(GHTKConfig{Mode: ""})
		if err != nil {
			t.Fatalf("GHTK empty mode failed: %v", err)
		}
		if !emptyAdapter.IsMock() {
			t.Fatalf("GHTK empty mode must default to mock")
		}

		mockAdapter, err := NewGHTKAdapterStrict(GHTKConfig{Mode: "mock", Token: "real-token"})
		if err != nil || !mockAdapter.IsMock() {
			t.Fatalf("GHTK mock mode got adapter=%v err=%v", mockAdapter, err)
		}

		sandboxAdapter, err := NewGHTKAdapterStrict(GHTKConfig{Mode: "SANDBOX", Token: "real-token"})
		if err != nil || sandboxAdapter.IsMock() {
			t.Fatalf("GHTK sandbox mode got isMock=%v err=%v", sandboxAdapter != nil && sandboxAdapter.IsMock(), err)
		}
	})

	for _, badMode := range []string{"live", "production", "prod", "sanbox"} {
		t.Run("GHN rejects unknown mode "+badMode, func(t *testing.T) {
			adapter, err := NewGHNAdapterStrict(GHNConfig{Mode: badMode})
			if err == nil || adapter != nil {
				t.Fatalf("expected error for GHN mode=%q, got adapter=%v err=%v", badMode, adapter, err)
			}
			if !strings.Contains(err.Error(), badMode) {
				t.Fatalf("error %q must mention invalid mode %q", err.Error(), badMode)
			}

			defer func() {
				if r := recover(); r == nil {
					t.Fatalf("NewGHNAdapter(%q) must panic instead of silently falling back to mock", badMode)
				}
			}()
			_ = NewGHNAdapter(GHNConfig{Mode: badMode})
		})

		t.Run("GHTK rejects unknown mode "+badMode, func(t *testing.T) {
			adapter, err := NewGHTKAdapterStrict(GHTKConfig{Mode: badMode, Token: "real-token"})
			if err == nil || adapter != nil {
				t.Fatalf("expected error for GHTK mode=%q, got adapter=%v err=%v", badMode, adapter, err)
			}
			if !strings.Contains(err.Error(), badMode) {
				t.Fatalf("error %q must mention invalid mode %q", err.Error(), badMode)
			}

			defer func() {
				if r := recover(); r == nil {
					t.Fatalf("NewGHTKAdapter(%q) must panic instead of silently falling back to mock", badMode)
				}
			}()
			_ = NewGHTKAdapter(GHTKConfig{Mode: badMode, Token: "real-token"})
		})
	}
}
