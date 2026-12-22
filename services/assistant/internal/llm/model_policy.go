package llm

import (
	"math/big"
	"regexp"
	"strconv"
	"strings"
)

// DefaultUSDVNDRate is the default integer VND/USD conversion rate used for model pricing.
const DefaultUSDVNDRate int64 = 26000

// ModelCapabilities describes Anthropic Messages API parameter support for a model ID.
type ModelCapabilities struct {
	SupportsTemperature bool
	SupportsEffort      bool
	// ThinksByDefault: the model thinks although the request does not ask for it.
	ThinksByDefault bool
}

// ModelPricing stores exact integer pricing in milli-USD per 1,000,000 tokens
// (i.e. 1 USD/1M = 1000 milli-USD/1M, 0.125 USD/1M = 125 milli-USD/1M) so all VND
// conversions remain 100% integer arithmetic with zero floating-point rounding drift.
type ModelPricing struct {
	InputMilliUSDPer1M      int64
	OutputMilliUSDPer1M     int64
	CacheWriteMilliUSDPer1M int64
	CacheReadMilliUSDPer1M  int64
}

type modelPricingEntry struct {
	prefix  string
	pricing ModelPricing
}

// modelPricingTable maps known Anthropic models to their USD / 1M token prices
// (input, output, 5-minute cache write, cache read) scaled by 1000.
var modelPricingTable = []modelPricingEntry{
	{
		prefix: "claude-sonnet-4-6",
		pricing: ModelPricing{
			InputMilliUSDPer1M:      3000,  // $3.00 / 1M
			OutputMilliUSDPer1M:     15000, // $15.00 / 1M
			CacheWriteMilliUSDPer1M: 3750,  // $3.75 / 1M
			CacheReadMilliUSDPer1M:  300,   // $0.30 / 1M
		},
	},
	{
		prefix: "claude-sonnet-5-5",
		pricing: ModelPricing{
			InputMilliUSDPer1M:      2000,  // $2.00 / 1M
			OutputMilliUSDPer1M:     10000, // $10.00 / 1M
			CacheWriteMilliUSDPer1M: 2500,  // $2.50 / 1M
			CacheReadMilliUSDPer1M:  100,   // $0.10 / 1M
		},
	},
	{
		prefix: "claude-sonnet-5-6",
		pricing: ModelPricing{
			InputMilliUSDPer1M:      2000,  // $2.00 / 1M
			OutputMilliUSDPer1M:     10000, // $10.00 / 1M
			CacheWriteMilliUSDPer1M: 2500,  // $2.50 / 1M
			CacheReadMilliUSDPer1M:  100,   // $0.10 / 1M
		},
	},
	{
		prefix: "claude-haiku-5-5",
		pricing: ModelPricing{
			InputMilliUSDPer1M:      100, // $0.10 / 1M
			OutputMilliUSDPer1M:     500, // $0.50 / 1M
			CacheWriteMilliUSDPer1M: 125, // $0.125 / 1M
			CacheReadMilliUSDPer1M:  10,  // $0.01 / 1M
		},
	},
	{
		prefix: "claude-haiku-4-5",
		pricing: ModelPricing{
			InputMilliUSDPer1M:      1000, // $1.00 / 1M
			OutputMilliUSDPer1M:     5000, // $5.00 / 1M
			CacheWriteMilliUSDPer1M: 1250, // $1.25 / 1M
			CacheReadMilliUSDPer1M:  100,  // $0.10 / 1M
		},
	},
	{
		prefix: "claude-opus-5-5",
		pricing: ModelPricing{
			InputMilliUSDPer1M:      4000,  // $4.00 / 1M
			OutputMilliUSDPer1M:     20000, // $20.00 / 1M
			CacheWriteMilliUSDPer1M: 5000,  // $5.00 / 1M
			CacheReadMilliUSDPer1M:  200,   // $0.20 / 1M
		},
	},
}

var (
	claudeGen5PlusRe = regexp.MustCompile(`^claude-[a-z]+-([5-9]|[1-9]\d+)(?:$|-|@)`)
	claudeOpus4Re    = regexp.MustCompile(`^claude-opus-4-(\d+)(?:$|-|@)`)
)

func matchesModelFamily(normalizedModel, prefix string) bool {
	if normalizedModel == prefix {
		return true
	}
	return strings.HasPrefix(normalizedModel, prefix+"-") || strings.HasPrefix(normalizedModel, prefix+"@")
}

// ModelCapabilitiesFor is the single source of truth for per-model Anthropic parameter support
// across StreamChat and Complete, for both primary and fallback providers.
func ModelCapabilitiesFor(model string) ModelCapabilities {
	m := strings.ToLower(strings.TrimSpace(model))
	if m == "" {
		return ModelCapabilities{}
	}

	// Temperature allowlist: ONLY models known to still accept temperature.
	// Newer generations (all claude-*-5*, Opus 4.7/4.8) and unknown models omit temperature.
	supportsTemp := strings.HasPrefix(m, "claude-3") ||
		matchesModelFamily(m, "claude-sonnet-4-6") ||
		matchesModelFamily(m, "claude-sonnet-4-5") ||
		matchesModelFamily(m, "claude-opus-4-6") ||
		matchesModelFamily(m, "claude-opus-4-5") ||
		matchesModelFamily(m, "claude-haiku-4-5")

	// Effort support: claude-sonnet-4-6, claude-opus-4-6+, and all claude-*-5* (or newer).
	// Explicitly NOT supported on claude-haiku-4-5, claude-sonnet-4-5, claude-opus-4-5, claude-3*.
	supportsEffort := matchesModelFamily(m, "claude-sonnet-4-6") || claudeGen5PlusRe.MatchString(m)
	if !supportsEffort {
		if sub := claudeOpus4Re.FindStringSubmatch(m); len(sub) == 2 {
			if minor, err := strconv.Atoi(sub[1]); err == nil && minor >= 6 {
				supportsEffort = true
			}
		}
	}

	return ModelCapabilities{
		SupportsTemperature: supportsTemp,
		SupportsEffort:      supportsEffort,
		ThinksByDefault:     claudeGen5PlusRe.MatchString(m),
	}
}

// NormalizeEffort validates LLM_EFFORT. Empty string returns ("", true) meaning "omit effort".
// Valid non-empty values are "low", "medium", "high", "max". Any other value returns ("", false).
func NormalizeEffort(raw string) (string, bool) {
	v := strings.ToLower(strings.TrimSpace(raw))
	if v == "" {
		return "", true
	}
	switch v {
	case "low", "medium", "high", "max":
		return v, true
	default:
		return "", false
	}
}

// LookupModelPricing returns exact per-model pricing when model matches a known pricing entry.
func LookupModelPricing(model string) (ModelPricing, bool) {
	m := strings.ToLower(strings.TrimSpace(model))
	if m == "" {
		return ModelPricing{}, false
	}
	for _, entry := range modelPricingTable {
		if matchesModelFamily(m, entry.prefix) {
			return entry.pricing, true
		}
	}
	return ModelPricing{}, false
}

// EstimateUsageCostVND computes exact integer VND cost (rounded up) for all 4 token types
// (input, cache write 5m, cache read, output). Known models use modelPricingTable * usdVNDRate;
// unknown models fall back to fallbackInputVNDPer1K / fallbackOutputVNDPer1K with cache write 1.25x
// and cache read 0.1x of the input rate.
func EstimateUsageCostVND(
	model string,
	u Usage,
	usdVNDRate int64,
	fallbackInputVNDPer1K int64,
	fallbackOutputVNDPer1K int64,
) int64 {
	inTok := clampNonNegInt64(u.InputTokens)
	cwTok := clampNonNegInt64(u.CacheCreationInputTokens)
	crTok := clampNonNegInt64(u.CacheReadInputTokens)
	outTok := clampNonNegInt64(u.OutputTokens)
	if inTok == 0 && cwTok == 0 && crTok == 0 && outTok == 0 {
		return 0
	}

	if pricing, ok := LookupModelPricing(model); ok {
		rate := usdVNDRate
		if rate <= 0 {
			rate = DefaultUSDVNDRate
		}
		// weighted = sum(tokens_i * milliUSDPer1M_i); USD = weighted / 1e9; VND = ceil(weighted * rate / 1e9).
		weighted := new(big.Int)
		addScaled(weighted, inTok, pricing.InputMilliUSDPer1M)
		addScaled(weighted, cwTok, pricing.CacheWriteMilliUSDPer1M)
		addScaled(weighted, crTok, pricing.CacheReadMilliUSDPer1M)
		addScaled(weighted, outTok, pricing.OutputMilliUSDPer1M)
		if weighted.Sign() <= 0 {
			return 0
		}
		num := new(big.Int).Mul(weighted, big.NewInt(rate))
		return ceilDivBig(num, 1_000_000_000)
	}

	if fallbackInputVNDPer1K < 0 {
		fallbackInputVNDPer1K = 0
	}
	if fallbackOutputVNDPer1K < 0 {
		fallbackOutputVNDPer1K = 0
	}
	if fallbackInputVNDPer1K == 0 && fallbackOutputVNDPer1K == 0 {
		return 0
	}
	// Exact integer scaling with denominator 20,000 (= 1000 * 20):
	// input = 20/20, cache_write = 25/20 (1.25x), cache_read = 2/20 (0.1x), output = 20/20.
	num := new(big.Int)
	if fallbackInputVNDPer1K > 0 {
		effIn := new(big.Int)
		addScaled(effIn, inTok, 20)
		addScaled(effIn, cwTok, 25)
		addScaled(effIn, crTok, 2)
		num.Add(num, new(big.Int).Mul(effIn, big.NewInt(fallbackInputVNDPer1K)))
	}
	if fallbackOutputVNDPer1K > 0 && outTok > 0 {
		outTerm := new(big.Int).Mul(big.NewInt(outTok), big.NewInt(20))
		outTerm.Mul(outTerm, big.NewInt(fallbackOutputVNDPer1K))
		num.Add(num, outTerm)
	}
	if num.Sign() <= 0 {
		return 0
	}
	return ceilDivBig(num, 20_000)
}

func clampNonNegInt64(v int) int64 {
	if v <= 0 {
		return 0
	}
	return int64(v)
}

func addScaled(acc *big.Int, count, weight int64) {
	if count <= 0 || weight <= 0 {
		return
	}
	term := new(big.Int).Mul(big.NewInt(count), big.NewInt(weight))
	acc.Add(acc, term)
}

func ceilDivBig(num *big.Int, denom int64) int64 {
	if num.Sign() <= 0 || denom <= 0 {
		return 0
	}
	d := big.NewInt(denom)
	q, r := new(big.Int).QuoRem(num, d, new(big.Int))
	if r.Sign() > 0 {
		q.Add(q, big.NewInt(1))
	}
	return q.Int64()
}
