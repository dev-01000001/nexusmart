package service

import (
	"strings"

	"github.com/nexusmart/core/services/assistant/internal/guardrail"
)

const (
	streamBaseLookaheadRunes   = 32
	streamSecretLookaheadRunes = 512
)

var sensitiveStreamTriggers = []string{
	"eyj",
	"sk-",
	"pa-",
	"ghp_",
	"bearer",
	"postgres",
	"redis://",
	"rediss://",
	"nats://",
	"-----begin",
	"</system",
	"<system",
	"api_key",
	"apikey",
	"secret",
	"password",
	"token",
}

// streamingOutputRedactor buffers a sliding rune window across streamed LLM token chunks
// so secrets, JWTs, DSNs, or prompt delimiters split across 1-6 character SSE chunks are
// caught and redacted by guardrail.FilterOutput before being flushed to the browser (H-18).
type streamingOutputRedactor struct {
	g   guardrail.Engine
	buf strings.Builder
}

func newStreamingOutputRedactor(g guardrail.Engine) *streamingOutputRedactor {
	return &streamingOutputRedactor{g: g}
}

func (r *streamingOutputRedactor) Write(chunk string) (string, bool) {
	if chunk == "" {
		return "", false
	}
	if r.g == nil {
		return chunk, false
	}
	r.buf.WriteString(chunk)
	return r.drain(false)
}

func (r *streamingOutputRedactor) Flush() (string, bool) {
	if r.buf.Len() == 0 {
		return "", false
	}
	return r.drain(true)
}

func (r *streamingOutputRedactor) drain(flushAll bool) (string, bool) {
	raw := r.buf.String()
	if raw == "" {
		return "", false
	}
	if r.g == nil {
		r.buf.Reset()
		return raw, false
	}

	filtered, redacted := r.g.FilterOutput(raw)
	if flushAll {
		r.buf.Reset()
		return filtered, redacted
	}

	runes := []rune(filtered)
	hold := streamBaseLookaheadRunes
	if hasSensitiveStreamPrefix(filtered) {
		hold = streamSecretLookaheadRunes
	}
	if len(runes) <= hold {
		// Keep the filtered buffer in place so already-caught secrets stay redacted.
		r.buf.Reset()
		r.buf.WriteString(filtered)
		return "", redacted
	}

	emitLen := len(runes) - hold
	emitText := string(runes[:emitLen])
	tailText := string(runes[emitLen:])
	r.buf.Reset()
	r.buf.WriteString(tailText)
	return emitText, redacted
}

func hasSensitiveStreamPrefix(text string) bool {
	lower := strings.ToLower(text)
	for _, trig := range sensitiveStreamTriggers {
		if strings.Contains(lower, trig) {
			return true
		}
	}
	// Also hold if the tail could be the opening characters of a trigger or XML/tag delimiter.
	n := len(lower)
	tail := lower
	if n > 12 {
		tail = lower[n-12:]
	}
	for _, trig := range sensitiveStreamTriggers {
		maxPref := len(trig) - 1
		if maxPref > len(tail) {
			maxPref = len(tail)
		}
		for k := 1; k <= maxPref; k++ {
			if strings.HasSuffix(tail, trig[:k]) {
				return true
			}
		}
	}
	return false
}
