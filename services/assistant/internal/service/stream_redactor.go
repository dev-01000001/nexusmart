package service

import (
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/nexusmart/core/services/assistant/internal/guardrail"
)

const streamBaseLookaheadRunes = 32

var multiTokenSecretLeadIns = map[string]bool{
	"bearer":            true,
	"anthropic_api_key": true,
	"jwt_secret":        true,
	"database_url":      true,
	"redis_password":    true,
	"voyage_api_key":    true,
}

// streamingOutputRedactor keeps unemitted raw output in r.buf and only runs
// guardrail.FilterOutput on complete token prefixes before a whitespace boundary
// (or on Flush). It never writes filtered "[REDACTED]" text back into r.buf, so
// multi-chunk secrets (DSNs, API keys, env vars, JWTs, Bearer tokens) remain intact
// until terminated and cannot leak trailing characters across SSE chunks (H-18).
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

	if flushAll {
		r.buf.Reset()
		return r.g.FilterOutput(raw)
	}

	cut := safeEmitBoundary(raw, streamBaseLookaheadRunes)
	if cut <= 0 {
		return "", false
	}

	emitRaw := raw[:cut]
	tailRaw := raw[cut:]
	r.buf.Reset()
	r.buf.WriteString(tailRaw)
	return r.g.FilterOutput(emitRaw)
}

// safeEmitBoundary returns the largest byte index cut in raw ending right after
// whitespace such that raw[cut:] retains at least holdRunes runes and raw[:cut]
// does not end with a multi-token secret lead-in (e.g. "Bearer", "DATABASE_URL =").
func safeEmitBoundary(raw string, holdRunes int) int {
	totalRunes := utf8.RuneCountInString(raw)
	if totalRunes <= holdRunes {
		return 0
	}
	maxCut := 0
	target := totalRunes - holdRunes
	for i := 0; i < target; i++ {
		_, size := utf8.DecodeRuneInString(raw[maxCut:])
		maxCut += size
	}
	cut := lastWhitespaceEnd(raw[:maxCut])
	for cut > 0 && endsWithSecretLeadIn(raw[:cut]) {
		trimmed := strings.TrimRightFunc(raw[:cut], unicode.IsSpace)
		cut = lastWhitespaceEnd(trimmed)
	}
	return cut
}

func lastWhitespaceEnd(s string) int {
	i := len(s)
	for i > 0 {
		r, size := utf8.DecodeLastRuneInString(s[:i])
		if unicode.IsSpace(r) {
			return i
		}
		i -= size
	}
	return 0
}

func endsWithSecretLeadIn(prefix string) bool {
	trimmed := strings.TrimRightFunc(prefix, unicode.IsSpace)
	if trimmed == "" {
		return false
	}
	tokStart := lastWhitespaceEnd(trimmed)
	tok := strings.ToLower(trimmed[tokStart:])
	if tok == "=" || tok == ":" {
		return true
	}
	tok = strings.TrimLeft(tok, "([{\"'`")
	tok = strings.TrimRight(tok, ":=")
	return multiTokenSecretLeadIns[tok]
}
