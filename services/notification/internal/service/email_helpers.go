package service

import "strings"

func maskEmailAddress(raw string) string {
	clean := strings.ToLower(strings.TrimSpace(raw))
	at := strings.IndexByte(clean, '@')
	if at <= 0 || at >= len(clean)-1 {
		return "***"
	}
	local := []rune(clean[:at])
	domain := clean[at+1:]
	switch {
	case len(local) <= 1:
		return "*@" + domain
	case len(local) == 2:
		return string(local[0]) + "*@" + domain
	default:
		return string(local[:2]) + "***" + string(local[len(local)-1]) + "@" + domain
	}
}
