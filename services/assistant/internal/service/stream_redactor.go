package service

import (
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/nexusmart/core/services/assistant/internal/guardrail"
)

const streamBaseLookaheadRunes = 32

// streamingOutputRedactor keeps unemitted raw output in r.buf and only runs
// guardrail.FilterOutput on complete token prefixes before a whitespace boundary
// (or on Flush). It never writes filtered "[REDACTED]" text back into r.buf, so
// multi-chunk secrets (DSNs, API keys, env vars, generic KV secrets, JWTs, Bearer
// tokens, and multi-line PEM private keys) remain intact until terminated (H-18).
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
// whitespace such that raw[cut:] retains at least holdRunes runes, never splits
// an open or straddling PEM block ("-----BEGIN" .. "-----END ...-----"), and
// raw[:cut] does not end with a multi-token secret lead-in (e.g. "Bearer",
// "password:", "secret =", "DATABASE_URL =").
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
	maxCut = capCutOutsidePEM(raw, maxCut)
	if maxCut <= 0 {
		return 0
	}
	cut := lastWhitespaceEnd(raw[:maxCut])
	for cut > 0 && endsWithSecretLeadIn(raw[:cut]) {
		trimmed := strings.TrimRightFunc(raw[:cut], unicode.IsSpace)
		cut = lastWhitespaceEnd(trimmed)
	}
	return cut
}

// capCutOutsidePEM prevents cutting inside any open or boundary-straddling PEM
// block so everything from "-----BEGIN" through "-----END ...-----" (or Flush)
// stays intact in r.buf. It strips invisible runes (matching guardrail.StripInvisible)
// and applies byte-for-byte ASCII lowercasing while tracking exact original byte
// offsets in raw so neither multi-byte UTF-8 characters (e.g. 'İ') nor ZWJ/Cf runes
// injected inside "-----BEGIN" can skew offsets or split a PEM block.
func capCutOutsidePEM(raw string, maxCut int) int {
	const (
		beginMarker  = "-----begin"
		endMarker    = "-----end"
		footerDashes = "-----"
	)
	lower, origPos := normalizeForPEMScan(raw)
	searchFrom := 0
	for {
		relBegin := strings.Index(lower[searchFrom:], beginMarker)
		if relBegin < 0 {
			return maxCut
		}
		beginIdx := searchFrom + relBegin
		rawBeginIdx := origPos[beginIdx]
		if rawBeginIdx >= maxCut {
			return maxCut
		}
		afterBegin := beginIdx + len(beginMarker)
		relEnd := strings.Index(lower[afterBegin:], endMarker)
		if relEnd < 0 {
			return rawBeginIdx
		}
		afterEnd := afterBegin + relEnd + len(endMarker)
		relDashes := strings.Index(lower[afterEnd:], footerDashes)
		if relDashes < 0 {
			return rawBeginIdx
		}
		closeEnd := afterEnd + relDashes + len(footerDashes)
		rawCloseEnd := len(raw)
		if closeEnd < len(origPos) {
			rawCloseEnd = origPos[closeEnd]
		}
		if rawCloseEnd > maxCut {
			return rawBeginIdx
		}
		searchFrom = closeEnd
	}
}

func normalizeForPEMScan(s string) (string, []int) {
	b := make([]byte, 0, len(s))
	origPos := make([]int, 0, len(s))
	for i := 0; i < len(s); {
		r, size := utf8.DecodeRuneInString(s[i:])
		if guardrail.IsInvisibleRune(r) {
			i += size
			continue
		}
		if size == 1 {
			c := s[i]
			if c >= 'A' && c <= 'Z' {
				c += 'a' - 'A'
			}
			b = append(b, c)
			origPos = append(origPos, i)
		} else {
			for j := 0; j < size; j++ {
				b = append(b, s[i+j])
				origPos = append(origPos, i)
			}
		}
		i += size
	}
	return string(b), origPos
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

func isASCIIIdentByte(b byte) bool {
	return (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z') || (b >= '0' && b <= '9') || b == '_' || b == '-'
}

func isSecretLeadInTrailingPunct(b byte) bool {
	switch b {
	case ':', '=', '"', '\'', '`', '*', '~', ')', ']', '}':
		return true
	default:
		return false
	}
}

func endsWithSecretLeadIn(prefix string) bool {
	if matchSecretLeadIn(prefix) {
		return true
	}
	stripped := guardrail.StripInvisible(prefix)
	return stripped != prefix && matchSecretLeadIn(stripped)
}

func matchSecretLeadIn(text string) bool {
	trimmed := strings.TrimRightFunc(text, func(r rune) bool {
		return unicode.IsSpace(r) || guardrail.IsInvisibleRune(r)
	})
	if trimmed == "" {
		return false
	}
	// Standalone separator token ("=" or ":") after whitespace (e.g. "secret = <val>")
	// keeps the preceding key and following value together in r.buf.
	tokStart := lastWhitespaceEnd(trimmed)
	if tail := trimmed[tokStart:]; tail == "=" || tail == ":" {
		return true
	}

	// Strip trailing Markdown/JSON punctuation around the key (e.g. **Bearer, "token":, `password`:)
	// and extract the final ASCII identifier by [A-Za-z0-9_-] boundary.
	end := len(trimmed)
	for end > 0 && isSecretLeadInTrailingPunct(trimmed[end-1]) {
		end--
	}
	if end == 0 || !isASCIIIdentByte(trimmed[end-1]) {
		return false
	}
	start := end
	for start > 0 && isASCIIIdentByte(trimmed[start-1]) {
		start--
	}
	ident := strings.Trim(trimmed[start:end], "_-")
	return guardrail.IsSecretLeadInKey(ident)
}
