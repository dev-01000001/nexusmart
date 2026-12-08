package ws

import (
	"testing"

	"github.com/nexusmart/core/services/chat/internal/service"
)

func TestClassifyFrameError_BannedContent(t *testing.T) {
	code, msg := classifyFrameError(service.ErrBannedContent)
	if code != "BANNED_CONTENT" {
		t.Fatalf("code = %q, want BANNED_CONTENT", code)
	}
	if msg == "" {
		t.Fatal("expected non-empty Vietnamese message for BANNED_CONTENT")
	}
}
