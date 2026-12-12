package guardrail

// CheckResult is returned by Engine.CheckInput / CheckUntrustedData / FilterOutput.
type CheckResult struct {
	Allowed         bool
	Blocked         bool
	InjectionFound  bool
	Category        string
	Reason          string
	MatchedPatterns []string
	SanitizedText   string
}

// GroundedProduct identifies a retrieved product allowed to be referenced in output.
type GroundedProduct struct {
	ID        string
	ShopID    string
	Name      string
	PricesVND []int64 `json:"-"`
}

// GroundingExtras carries non-product grounded facts (e.g., voucher VND amounts and codes)
// returned by read-only tools such as list_vouchers without posing as products.
type GroundingExtras struct {
	AmountsVND   []int64
	VoucherCodes []string
}

// Engine enforces input validation, prompt-injection detection (direct & indirect),
// untrusted-data sanitization, and output secret/leak filtering.
type Engine interface {
	CheckUserInput(text string) CheckResult
	SanitizeUntrustedData(source, text string) CheckResult
	FilterOutput(text string) (clean string, redacted bool)
	VerifyGrounding(text string, allowedShopID string, retrieved []GroundedProduct, extras GroundingExtras) (hallucinated bool, reasons []string)
}
