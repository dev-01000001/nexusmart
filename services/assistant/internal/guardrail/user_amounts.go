package guardrail

import (
	"regexp"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

const (
	minBareUserAmountVND int64 = 1000
	maxUserAmountVND     int64 = 1_000_000_000
)

var (
	// Shared-unit range: "từ 300 đến 400 nghìn", "300-400k", "1 đến 1,5 triệu", "1-2tr".
	userRangeUnitRe = regexp.MustCompile(`(?i)(\d[\d.,]*)\s*(?:đến|den|tới|toi|-|–|—|~)\s*(\d[\d.,]*)\s*(triệu|trieu|tr|nghìn|nghin|ngàn|ngan|k)(?:\s*(?:vnđ|vnd|đồng|dong|₫|đ))?`)

	// Vietnamese compact million shorthand without space after unit: "1tr5" -> 1_500_000, "1tr250" -> 1_250_000.
	userCompactMillionRe = regexp.MustCompile(`(?i)(\d{1,3})\s*(?:triệu|trieu|tr)(\d{1,3})`)

	// Single amount with explicit unit: "10k", "300k", "300 nghìn", "300.000₫", "1tr", "1,5 triệu", "300000 VND".
	userUnitAmountRe = regexp.MustCompile(`(?i)(\d[\d.,]*)\s*(triệu|trieu|tr|nghìn|nghin|ngàn|ngan|vnđ|vnd|đồng|dong|₫|đ|k)(?:\s*(?:vnđ|vnd|đồng|dong|₫|đ))?`)

	// Formatted thousands-grouped VND without unit: "10.000", "300.000", "1.500.000", "300,000".
	userGroupedVNDRe = regexp.MustCompile(`([1-9]\d{0,2}(?:(?:\.\d{3})+|(?:,\d{3})+))`)

	// Bare integer VND without unit: "10000", "250000", "300000", "1500000".
	userBareVNDRe = regexp.MustCompile(`([1-9]\d{3,8})`)
)

// ExtractUserAmountsVND extracts positive integer VND budget/price amounts explicitly stated
// in the current user turn (e.g. "10k", "300k", "từ 300 đến 400 nghìn", "300.000", "300000",
// "1tr", "1,5 triệu"). It never extracts SKU/product codes, voucher codes, phone numbers,
// years, or non-price shorthand (e.g. "4K", "10k lượt bán").
func ExtractUserAmountsVND(text string) []int64 {
	text = StripInvisible(text)
	if strings.TrimSpace(text) == "" {
		return nil
	}

	var (
		out     []int64
		seen    = make(map[int64]bool)
		covered [][2]int
	)
	addAmount := func(v int64) {
		if v <= 0 || v > maxUserAmountVND || seen[v] {
			return
		}
		seen[v] = true
		out = append(out, v)
	}
	overlapsCovered := func(start, end int) bool {
		for _, sp := range covered {
			if start < sp[1] && end > sp[0] {
				return true
			}
		}
		return false
	}

	// 1. Shared-unit ranges first so both bounds inherit the trailing unit ("từ 300 đến 400 nghìn").
	for _, loc := range userRangeUnitRe.FindAllStringSubmatchIndex(text, -1) {
		if len(loc) < 8 || !isAmountStart(text, loc[0], false) || !isAmountEnd(text, loc[1], false) {
			continue
		}
		num1 := text[loc[2]:loc[3]]
		num2 := text[loc[4]:loc[5]]
		unit := text[loc[6]:loc[7]]
		if isNonPriceShorthand(text, loc[4], loc[1], num2, unit) {
			continue
		}
		v1 := parseVNDAmountWithUnit(num1, unit)
		v2 := parseVNDAmountWithUnit(num2, unit)
		if v1 > 0 || v2 > 0 {
			addAmount(v1)
			addAmount(v2)
			covered = append(covered, [2]int{loc[0], loc[1]})
		}
	}

	// 2. Compact million shorthand ("1tr5" -> 1_500_000, "1tr250" -> 1_250_000).
	for _, loc := range userCompactMillionRe.FindAllStringSubmatchIndex(text, -1) {
		if len(loc) < 6 || overlapsCovered(loc[0], loc[1]) {
			continue
		}
		if !isAmountStart(text, loc[0], false) || !isAmountEnd(text, loc[1], false) {
			continue
		}
		whole, errW := strconv.ParseInt(text[loc[2]:loc[3]], 10, 64)
		fracStr := text[loc[4]:loc[5]]
		frac, errF := strconv.ParseInt(fracStr, 10, 64)
		if errW != nil || errF != nil || whole <= 0 {
			continue
		}
		var scale int64
		switch len(fracStr) {
		case 1:
			scale = 100_000
		case 2:
			scale = 10_000
		case 3:
			scale = 1_000
		default:
			continue
		}
		addAmount(whole*1_000_000 + frac*scale)
		covered = append(covered, [2]int{loc[0], loc[1]})
	}

	// 3. Explicit unit amounts ("10k", "300 nghìn", "1tr", "1,5 triệu", "300.000₫", "300000 VND").
	for _, loc := range userUnitAmountRe.FindAllStringSubmatchIndex(text, -1) {
		if len(loc) < 6 || overlapsCovered(loc[0], loc[1]) {
			continue
		}
		if !isAmountStart(text, loc[0], false) || !isAmountEnd(text, loc[1], false) {
			continue
		}
		numStr := text[loc[2]:loc[3]]
		unitStr := text[loc[4]:loc[5]]
		if isNonPriceShorthand(text, loc[0], loc[1], numStr, unitStr) {
			continue
		}
		if v := parseVNDAmountWithUnit(numStr, unitStr); v > 0 {
			addAmount(v)
			covered = append(covered, [2]int{loc[0], loc[1]})
		}
	}

	// 4. Thousands-grouped VND numbers without unit ("10.000", "300.000", "1.500.000", "300,000").
	for _, loc := range userGroupedVNDRe.FindAllStringSubmatchIndex(text, -1) {
		if len(loc) < 4 || overlapsCovered(loc[0], loc[1]) {
			continue
		}
		if !isAmountStart(text, loc[0], true) || !isAmountEnd(text, loc[1], true) {
			continue
		}
		digits := stripNumSeparators(text[loc[2]:loc[3]])
		v, err := strconv.ParseInt(digits, 10, 64)
		if err != nil || v < minBareUserAmountVND {
			continue
		}
		addAmount(v)
		covered = append(covered, [2]int{loc[0], loc[1]})
	}

	// 5. Bare integer VND amounts without unit ("10000", "250000", "300000", "1500000").
	for _, loc := range userBareVNDRe.FindAllStringSubmatchIndex(text, -1) {
		if len(loc) < 4 || overlapsCovered(loc[0], loc[1]) {
			continue
		}
		if !isAmountStart(text, loc[0], true) || !isAmountEnd(text, loc[1], true) {
			continue
		}
		v, err := strconv.ParseInt(text[loc[2]:loc[3]], 10, 64)
		if err != nil || v < minBareUserAmountVND || v%100 != 0 || (v >= 1900 && v <= 2099) {
			continue
		}
		addAmount(v)
		covered = append(covered, [2]int{loc[0], loc[1]})
	}

	return out
}

func isAmountStart(text string, start int, strictCodeBoundary bool) bool {
	if start <= 0 {
		return true
	}
	prev, size := utf8.DecodeLastRuneInString(text[:start])
	if unicode.IsLetter(prev) || unicode.IsDigit(prev) || prev == '_' {
		return false
	}
	if strictCodeBoundary {
		if prev == '.' || prev == ',' {
			return false
		}
		// Reject hyphenated identifiers like "sku-10000" or "NM-20260000" while allowing ranges like "300000-400000".
		if prev == '-' && start-size > 0 {
			beforeHyphen, _ := utf8.DecodeLastRuneInString(text[:start-size])
			if unicode.IsLetter(beforeHyphen) {
				return false
			}
		}
	}
	return true
}

func isAmountEnd(text string, end int, strictCodeBoundary bool) bool {
	if end >= len(text) {
		return true
	}
	next, size := utf8.DecodeRuneInString(text[end:])
	if unicode.IsLetter(next) || unicode.IsDigit(next) || next == '_' {
		return false
	}
	if strictCodeBoundary {
		if next == '.' && end+size < len(text) {
			afterDot, _ := utf8.DecodeRuneInString(text[end+size:])
			if unicode.IsDigit(afterDot) {
				return false
			}
		}
		if next == '-' && end+size < len(text) {
			afterHyphen, _ := utf8.DecodeRuneInString(text[end+size:])
			if unicode.IsLetter(afterHyphen) {
				return false
			}
		}
	}
	return true
}
