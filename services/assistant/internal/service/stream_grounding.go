package service

import (
	"strings"
	"unicode/utf8"
)

const maxSentenceBufferRunes = 1200

// streamSentenceBuffer buffers streamed text chunks until a sentence or line boundary
// so each sentence can be grounding-verified before being emitted over SSE (UC-AI01).
// Valid sentences are returned with their original whitespace/newlines intact.
type streamSentenceBuffer struct {
	buf strings.Builder
}

func (b *streamSentenceBuffer) Write(chunk string) []string {
	if chunk == "" {
		return nil
	}
	b.buf.WriteString(chunk)

	var out []string
	rem := b.buf.String()
	for len(rem) > 0 {
		idx := nextSentenceEnd(rem)
		if idx <= 0 {
			break
		}
		out = append(out, rem[:idx])
		rem = rem[idx:]
	}
	if len(out) > 0 {
		b.buf.Reset()
		b.buf.WriteString(rem)
	}
	return out
}

func (b *streamSentenceBuffer) Flush() string {
	if b.buf.Len() == 0 {
		return ""
	}
	s := b.buf.String()
	b.buf.Reset()
	return s
}

func (b *streamSentenceBuffer) Reset() {
	b.buf.Reset()
}

func nextSentenceEnd(s string) int {
	for i := 0; i < len(s); i++ {
		c := s[i]
		if c == '\n' {
			return i + 1
		}
		if (c == '.' || c == '!' || c == '?') && i+1 < len(s) && isInlineSpace(s[i+1]) {
			if c == '.' && (isNumberedListDot(s, i) || isAbbreviationDot(s, i)) {
				continue
			}
			return i + 2
		}
	}
	if utf8.RuneCountInString(s) > maxSentenceBufferRunes {
		if idx := strings.LastIndexByte(s, ' '); idx > 0 {
			return idx + 1
		}
		return len(s)
	}
	return 0
}

func isInlineSpace(c byte) bool {
	return c == ' ' || c == '\t' || c == '\r'
}

func isNumberedListDot(s string, dotIdx int) bool {
	if dotIdx <= 0 || s[dotIdx-1] < '0' || s[dotIdx-1] > '9' {
		return false
	}
	j := dotIdx - 1
	digits := 0
	for j >= 0 && s[j] >= '0' && s[j] <= '9' {
		digits++
		j--
	}
	if digits > 2 {
		return false
	}
	return j < 0 || s[j] == '\n' || isInlineSpace(s[j])
}

func isAbbreviationDot(s string, dotIdx int) bool {
	j := dotIdx - 1
	for j >= 0 && ((s[j] >= 'a' && s[j] <= 'z') || (s[j] >= 'A' && s[j] <= 'Z')) {
		j--
	}
	if j >= 0 && !isInlineSpace(s[j]) && s[j] != '\n' && s[j] != '(' {
		return false
	}
	word := strings.ToLower(s[j+1 : dotIdx])
	switch word {
	case "vd", "tp", "st", "dr", "mr", "ms", "mrs", "vs", "no":
		return true
	default:
		return false
	}
}

func filterHardIDGroundingReasons(reasons []string) []string {
	var hard []string
	for _, r := range reasons {
		if strings.Contains(r, "product id:") ||
			strings.Contains(r, "sku id:") ||
			strings.Contains(r, "product uuid:") {
			hard = append(hard, r)
		}
	}
	return hard
}
