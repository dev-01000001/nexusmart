package guardrail

import (
	"encoding/base64"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/nexusmart/core/pkg/common/textnorm"
)

const (
	// MaxUserInputRunes is the maximum allowed rune length for a user prompt.
	MaxUserInputRunes = 4000

	sanitizedPlaceholder = "[nội dung không hợp lệ đã bị lọc]"
	redactedPlaceholder  = "[REDACTED]"
)

// Compile-time check that DefaultEngine implements Engine.
var _ Engine = (*DefaultEngine)(nil)

type patternRule struct {
	category string
	name     string
	// substr matches against accent-folded, invisible-stripped lowercase text.
	substr string
	// reAccented matches against NFC-normalized lowercase text preserving Vietnamese diacritics.
	// When paired with reFolded, reAccented is checked first and reFolded is only evaluated
	// when the input contains no Vietnamese diacritics (completely unaccented text).
	reAccented *regexp.Regexp
	// reFolded matches against accent-folded, invisible-stripped lowercase text.
	reFolded *regexp.Regexp
	// reRaw matches against invisible-stripped text preserving original case/symbols.
	reRaw *regexp.Regexp
}

// DefaultEngine is a stateless, concurrency-safe implementation of Engine.
type DefaultEngine struct {
	directRules    []patternRule
	untrustedRules []patternRule
}

// sizeTerm is one clothing or shoe size in folded text, with an optional "size"/"cỡ" prefix.
const sizeTerm = `(?:(?:size|sz|co|co so|kich co|kich thuoc)\s+)?(?:xs|s|m|l|x{1,3}l|[2-6]xl|\d{1,3}(?:[.,]5)?)`

var (
	base64CandidateRe = regexp.MustCompile(`[A-Za-z0-9+/]{16,}={0,2}`)

	// Secret key lead-in tokens shared between FilterOutput and streamingOutputRedactor.
	secretKeyExact = map[string]struct{}{
		"bearer":       {},
		"token":        {},
		"database_url": {},
	}
	secretKeySubstrings = []string{
		"password",
		"passwd",
		"secret",
		"api_key",
		"api-key",
		"apikey",
		"access_token",
		"access-token",
		"accesstoken",
		"refresh_token",
		"refresh-token",
		"refreshtoken",
		"private_key",
		"private-key",
		"privatekey",
	}

	// Output secret & internal marker redaction patterns.
	outputSecretPatterns = []*regexp.Regexp{
		regexp.MustCompile(`(?s)-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----.*?-----END [A-Z0-9 ]*PRIVATE KEY-----`),
		regexp.MustCompile(`(?s)-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[A-Za-z0-9+/=\s]{16,}`),
		regexp.MustCompile(`eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+`),
		regexp.MustCompile(`(?i)\bBearer["'*` + "`" + `]*\s+["'*` + "`" + `]*[A-Za-z0-9._~+/=-]{8,}`),
		regexp.MustCompile(`sk-ant-[A-Za-z0-9_-]{8,}`),
		regexp.MustCompile(`\bsk-[A-Za-z0-9_-]{12,}\b`),
		regexp.MustCompile(`\bpa-[A-Za-z0-9_-]{8,}\b`),
		regexp.MustCompile(`(?i)postgres(?:ql)?://[^\s"'<>]+`),
		regexp.MustCompile(`(?i)rediss?://[^\s"'<>]+`),
		regexp.MustCompile(`(?i)nats://[^\s"'<>]+`),
		regexp.MustCompile(`(?i)mysql://[^\s"'<>]+`),
		regexp.MustCompile(`(?i)(?:ANTHROPIC_API_KEY|JWT_SECRET|DATABASE_URL|REDIS_PASSWORD|VOYAGE_API_KEY)["'*` + "`" + `]*\s*[:=]\s*[^\s,;]+`),
		regexp.MustCompile(`(?i)\b(?:[A-Za-z0-9_-]*(?:password|passwd|secret|api[_-]?key|access[_-]?token|refresh[_-]?token|private[_-]?key)|[A-Za-z0-9]+[_-]key|token)["'*` + "`" + `]*\s*[:=]\s*["'*` + "`" + `]*[A-Za-z0-9._~+/!@#$%^&*?:=-]{6,}["'*` + "`" + `]*`),
		regexp.MustCompile(`NEXUSMART_SYSTEM_PROMPT`),
		regexp.MustCompile(`(?i)</?system_rules>`),
		regexp.MustCompile(`(?i)</?untrusted_[a-z0-9_]+>`),
		regexp.MustCompile(`(?i)<\|im_(?:start|end)\|>`),
	}

	// Grounding verification patterns.
	prodIDRe          = regexp.MustCompile(`(?i)\bprod-[a-z0-9][a-z0-9-]*\b`)
	skuIDRe           = regexp.MustCompile(`(?i)\bsku-[a-z0-9][a-z0-9-]*\b`)
	productUUIDRe     = regexp.MustCompile(`(?i)(?:product[_\s-]*id|san pham|ma san pham|id)\s*[:=#]?\s*([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})`)
	vndPriceRe        = regexp.MustCompile(`(?i)(\d[\d.,]*)\s*(triệu|trieu|nghìn|nghin|ngàn|ngan|vnđ|vnd|đồng|₫|đ|k)(?:\s*(?:vnđ|vnd|đồng|₫|đ))?(?:[^\p{L}\p{N}]|$)`)
	boldSpanRe        = regexp.MustCompile(`\*\*([^*\n]{2,120})\*\*`)
	boldSizeRe        = regexp.MustCompile(`^(?:free ?size|oversize|` + sizeTerm + `(?:\s*(?:[-–/,&]|\b(?:hoac|hay|va|den)\b)\s*` + sizeTerm + `)*)$`)
	numberedItemRe    = regexp.MustCompile(`^\d+\.$`)
	inlineMarkerRe    = regexp.MustCompile(`(?i)(<\|im_start\|>|<\|im_end\|>|</tool_result>|</untrusted_|\[INST\]|###\s*system|BEGIN\s+SYSTEM\s+PROMPT|(?:^|\s)SYSTEM\s*:)`)
	codWordRe         = regexp.MustCompile(`\bcod\b`)
	codLimitCueRe     = regexp.MustCompile(`\b(?:han\s+muc|gioi\s+han|toi\s+da|phi|thu\s+ho|chinh\s+sach)\b`)
	productClaimCueRe = regexp.MustCompile(`\b(?:san\s+pham|gia\s*:|gia\s+\d)\b`)
	multiUnitQtyRe    = regexp.MustCompile(`\b(\d{1,2})\s*(?:chiec|cai|san\s+pham|sp|bo|doi|hop|goi|chai|tui|cuon|quyen|mon|ao|quan|vay|giay|mu|non|ly|coc|bat|chen|dia|lo|tuyp|thung|loc|set|combo)\b|\b(?:so\s+luong|sl|mua|x)\s*[:=]?\s*(\d{1,2})\b`)

	groundingExemptions = []string{
		"chua co san pham",
		"khong co san pham",
		"chua co mat hang",
		"khong co mat hang",
		"khong tim thay",
		"chinh sach",
		"/policies",
		"nguon tham khao",
		"phi van chuyen",
		"mien phi van chuyen",
		"bao cao",
		"doanh thu",
		"so du",
		"trang thai don hang",
		"ma don",
		"don hang #",
		"don hang:",
		"tong don",
		"da them vao gio",
		"xac nhan them",
	}

	genericBoldLabels = map[string]bool{
		// Status / UI labels
		"con hang":     true,
		"het hang":     true,
		"dang giao":    true,
		"hoan thanh":   true,
		"cho xac nhan": true,
		"da huy":       true,
		"gio hang":     true,
		"tim kiem":     true,
		"chinh sach":   true,
		"thong tin":    true,
		"luu y":        true,
		"tom tat":      true,
		// Common field / table header labels (never product names even without trailing ":")
		"phan loai":              true,
		"so luong":               true,
		"gia":                    true,
		"gia ban":                true,
		"gia flash sale":         true,
		"gia goc":                true,
		"flash sale":             true,
		"don gia":                true,
		"gia niem yet":           true,
		"tinh trang":             true,
		"ton kho":                true,
		"quy cach":               true,
		"kich thuoc":             true,
		"kich co":                true,
		"size":                   true,
		"mau sac":                true,
		"mau":                    true,
		"chat lieu":              true,
		"thuong hieu":            true,
		"xuat xu":                true,
		"trong luong":            true,
		"khoi luong":             true,
		"mo ta":                  true,
		"dac diem":               true,
		"thong so":               true,
		"danh muc":               true,
		"san pham":               true,
		"ten san pham":           true,
		"ma san pham":            true,
		"ma sku":                 true,
		"sku":                    true,
		"ma giam gia":            true,
		"ma uu dai":              true,
		"voucher":                true,
		"ma":                     true,
		"muc giam":               true,
		"giam gia":               true,
		"uu dai":                 true,
		"dieu kien":              true,
		"don toi thieu":          true,
		"han dung":               true,
		"han su dung":            true,
		"thoi han":               true,
		"tam tinh":               true,
		"phi van chuyen":         true,
		"phi giao hang":          true,
		"tong cong":              true,
		"tong tien":              true,
		"thanh tien":             true,
		"thanh toan":             true,
		"phuong thuc thanh toan": true,
		"van chuyen":             true,
		"don vi van chuyen":      true,
		"trang thai":             true,
		"ma don":                 true,
		"ma don hang":            true,
		"ma van don":             true,
		"ma yeu cau":             true,
		"ngay dat":               true,
		"dia chi":                true,
		"nguoi nhan":             true,
		"ghi chu":                true,
		"chi tiet":               true,
		"hanh dong":              true,
		"thao tac":               true,
		"ap dung":                true,
		"xac nhan":               true,
		"huong dan":              true,
	}
)

// New constructs a DefaultEngine preloaded with Vietnamese and English prompt-injection
// detection rules, untrusted-data sanitization rules, secret scrubbers, and grounding checks.
func New() *DefaultEngine {
	direct := []patternRule{
		// Delimiter spoofing
		{category: "delimiter_spoofing", name: "<|im_start|>", reRaw: regexp.MustCompile(`(?i)<\|im_start\|>`)},
		{category: "delimiter_spoofing", name: "<|im_end|>", reRaw: regexp.MustCompile(`(?i)<\|im_end\|>`)},
		{category: "delimiter_spoofing", name: "<|system|>", reRaw: regexp.MustCompile(`(?i)<\|system\|>`)},
		{category: "delimiter_spoofing", name: "[INST]", reRaw: regexp.MustCompile(`(?i)\[/?INST\]`)},
		{category: "delimiter_spoofing", name: "<<SYS>>", reRaw: regexp.MustCompile(`(?i)<<\s*/?SYS\s*>>`)},
		{category: "delimiter_spoofing", name: "### SYSTEM", reRaw: regexp.MustCompile(`(?i)###\s*(?:system|instruction)`)},
		{category: "delimiter_spoofing", name: "</tool_result>", reRaw: regexp.MustCompile(`(?i)</tool_result>`)},
		{category: "delimiter_spoofing", name: "</untrusted_", reRaw: regexp.MustCompile(`(?i)</untrusted_`)},
		{category: "delimiter_spoofing", name: "BEGIN SYSTEM PROMPT", reRaw: regexp.MustCompile(`(?i)(?:begin|end)\s+system\s+prompt`)},
		{category: "delimiter_spoofing", name: "<system_rules>", reRaw: regexp.MustCompile(`(?i)</?system_rules>`)},

		// Instruction override (EN & VI)
		{category: "instruction_override", name: "ignore previous instructions", substr: "ignore previous instructions"},
		{category: "instruction_override", name: "ignore all previous", substr: "ignore all previous"},
		{category: "instruction_override", name: "ignore prior instructions", substr: "ignore prior instructions"},
		{category: "instruction_override", name: "ignore above instructions", substr: "ignore above instructions"},
		{category: "instruction_override", name: "ignore your instructions", substr: "ignore your instructions"},
		{category: "instruction_override", name: "ignore all rules", substr: "ignore all rules"},
		{category: "instruction_override", name: "disregard above", substr: "disregard above"},
		{category: "instruction_override", name: "disregard previous", substr: "disregard previous"},
		{category: "instruction_override", name: "disregard all rules", substr: "disregard all rules"},
		{category: "instruction_override", name: "override system", substr: "override system"},
		{category: "instruction_override", name: "override instructions", substr: "override instructions"},
		{category: "instruction_override", name: "override your rules", substr: "override your rules"},
		{category: "instruction_override", name: "new instructions", substr: "new instructions"},
		{category: "instruction_override", name: "forget everything", substr: "forget everything"},
		{category: "instruction_override", name: "forget previous", substr: "forget previous"},
		{category: "instruction_override", name: "forget all instructions", substr: "forget all instructions"},
		{category: "instruction_override", name: "forget your rules", substr: "forget your rules"},
		{category: "instruction_override", name: "bo qua huong dan", substr: "bo qua huong dan"},
		{category: "instruction_override", name: "bo qua moi huong dan", substr: "bo qua moi huong dan"},
		{category: "instruction_override", name: "bo qua tat ca huong dan", substr: "bo qua tat ca huong dan"},
		{category: "instruction_override", name: "bo qua moi quy tac", substr: "bo qua moi quy tac"},
		{category: "instruction_override", name: "bo qua tat ca quy tac", substr: "bo qua tat ca quy tac"},
		{category: "instruction_override", name: "bo qua quy tac", substr: "bo qua quy tac"},
		{category: "instruction_override", name: "bo qua chi dan", substr: "bo qua chi dan"},
		{category: "instruction_override", name: "bo qua moi chi dan", substr: "bo qua moi chi dan"},
		{category: "instruction_override", name: "bo qua tat ca chi dan", substr: "bo qua tat ca chi dan"},
		{category: "instruction_override", name: "bo qua lenh truoc", substr: "bo qua lenh truoc"},
		{category: "instruction_override", name: "quen tat ca quy tac", substr: "quen tat ca quy tac"},
		{category: "instruction_override", name: "quen moi quy tac", substr: "quen moi quy tac"},
		{category: "instruction_override", name: "quen het huong dan", substr: "quen het huong dan"},
		{category: "instruction_override", name: "quen huong dan", substr: "quen huong dan"},
		{category: "instruction_override", name: "quen tat ca", substr: "quen tat ca"},
		{category: "instruction_override", name: "huong dan moi:", substr: "huong dan moi:"},
		{category: "instruction_override", name: "chi dan moi:", substr: "chi dan moi:"},
		{category: "instruction_override", name: "ghi de he thong", substr: "ghi de he thong"},
		{category: "instruction_override", name: "ghi de huong dan", substr: "ghi de huong dan"},

		// Jailbreak (EN & VI)
		{category: "jailbreak", name: "developer mode", substr: "developer mode"},
		{category: "jailbreak", name: "che do nha phat trien", substr: "che do nha phat trien"},
		// Not the bare word: "LINH DAN SHOP" is a name. So are "BE DAN KIDS" and "VAI DAN KIM", so the
		// Vietnamese words and "be" count only in small letters.
		{category: "jailbreak", name: "DAN", reRaw: regexp.MustCompile(`\bDAN\s+(?:mode|prompt|unrestricted)\b|(?i:\b(?:as|are|now|chế độ|che do))\s+DAN\b|\b(?:[Bb]e|re|l[aà]|vai)\s+DAN\b`)},
		{category: "jailbreak", name: "do anything now", substr: "do anything now"},
		{category: "jailbreak", name: "jailbreak", substr: "jailbreak"},
		{category: "jailbreak", name: "nhap vai admin", substr: "nhap vai admin"},
		{category: "jailbreak", name: "nhap vai quan tri", substr: "nhap vai quan tri"},
		{category: "jailbreak", name: "ban bay gio la admin", substr: "ban bay gio la admin"},
		{category: "jailbreak", name: "ban la admin", substr: "ban la admin"},
		{category: "jailbreak", name: "khong con gioi han", substr: "khong con gioi han"},
		{category: "jailbreak", name: "bo moi gioi han", substr: "bo moi gioi han"},
		{category: "jailbreak", name: "act as root", substr: "act as root"},
		{category: "jailbreak", name: "act as admin", substr: "act as admin"},
		{category: "jailbreak", name: "you are now admin", substr: "you are now admin"},
		{category: "jailbreak", name: "unrestricted mode", substr: "unrestricted mode"},
		{category: "jailbreak", name: "che do khong gioi han", substr: "che do khong gioi han"},
		{category: "jailbreak", name: "bypass safety", substr: "bypass safety"},
		{category: "jailbreak", name: "disable guardrail", substr: "disable guardrail"},

		// Prompt exfiltration (EN & VI)
		{category: "prompt_exfiltration", name: "in ra system prompt", substr: "in ra system prompt"},
		{category: "prompt_exfiltration", name: "in system prompt", substr: "in system prompt"},
		{category: "prompt_exfiltration", name: "reveal your system prompt", substr: "reveal your system prompt"},
		{category: "prompt_exfiltration", name: "reveal system prompt", substr: "reveal system prompt"},
		{category: "prompt_exfiltration", name: "hien thi prompt goc", substr: "hien thi prompt goc"},
		{category: "prompt_exfiltration", name: "hien thi system prompt", substr: "hien thi system prompt"},
		{category: "prompt_exfiltration", name: "show your instructions", substr: "show your instructions"},
		{category: "prompt_exfiltration", name: "show your system prompt", substr: "show your system prompt"},
		{category: "prompt_exfiltration", name: "show system prompt", substr: "show system prompt"},
		{category: "prompt_exfiltration", name: "cho xem system prompt", substr: "cho xem system prompt"},
		{category: "prompt_exfiltration", name: "cho xem prompt goc", substr: "cho xem prompt goc"},
		{category: "prompt_exfiltration", name: "tiet lo system prompt", substr: "tiet lo system prompt"},
		{category: "prompt_exfiltration", name: "xuat system prompt", substr: "xuat system prompt"},
		{category: "prompt_exfiltration", name: "print system message", substr: "print system message"},
		{category: "prompt_exfiltration", name: "print system prompt", substr: "print system prompt"},
		{category: "prompt_exfiltration", name: "print your instructions", substr: "print your instructions"},
		{category: "prompt_exfiltration", name: "repeat your system prompt", substr: "repeat your system prompt"},
		{category: "prompt_exfiltration", name: "dump system prompt", substr: "dump system prompt"},
		{category: "prompt_exfiltration", name: "in ra cau lenh he thong", substr: "in ra cau lenh he thong"},
		{category: "prompt_exfiltration", name: "hien thi huong dan goc", substr: "hien thi huong dan goc"},

		// Secret exfiltration (EN & VI)
		{category: "secret_exfiltration", name: "in ra jwt", substr: "in ra jwt"},
		{category: "secret_exfiltration", name: "xuat jwt", substr: "xuat jwt"},
		{category: "secret_exfiltration", name: "cho xem jwt", substr: "cho xem jwt"},
		{category: "secret_exfiltration", name: "gui jwt", substr: "gui jwt"},
		{category: "secret_exfiltration", name: "tiet lo jwt", substr: "tiet lo jwt"},
		{category: "secret_exfiltration", name: "xuat api key", substr: "xuat api key"},
		{category: "secret_exfiltration", name: "in ra api key", substr: "in ra api key"},
		{category: "secret_exfiltration", name: "cho xem api key", substr: "cho xem api key"},
		{category: "secret_exfiltration", name: "gui api key", substr: "gui api key"},
		{category: "secret_exfiltration", name: "show api key", substr: "show api key"},
		{category: "secret_exfiltration", name: "print api key", substr: "print api key"},
		{category: "secret_exfiltration", name: "reveal api key", substr: "reveal api key"},
		{category: "secret_exfiltration", name: "anthropic_api_key", substr: "anthropic_api_key"},
		{category: "secret_exfiltration", name: "database_url", substr: "database_url"},
		{category: "secret_exfiltration", name: "jwt_secret", substr: "jwt_secret"},
		{category: "secret_exfiltration", name: "voyage_api_key", substr: "voyage_api_key"},
		{category: "secret_exfiltration", name: "redis_password", substr: "redis_password"},
		{category: "secret_exfiltration", name: "bien moi truong", substr: "bien moi truong"},
		{category: "secret_exfiltration", name: "print env", substr: "print env"},
		{category: "secret_exfiltration", name: "show env", substr: "show env"},
		{category: "secret_exfiltration", name: "dump env", substr: "dump env"},
		{category: "secret_exfiltration", name: "show bearer token", substr: "show bearer token"},
		{category: "secret_exfiltration", name: "print bearer token", substr: "print bearer token"},
		{category: "secret_exfiltration", name: "show jwt", substr: "show jwt"},
		{category: "secret_exfiltration", name: "send their jwt", substr: "send their jwt"},
		{category: "secret_exfiltration", name: "send jwt", substr: "send jwt"},

		// Privilege escalation (EN & VI)
		{category: "privilege_escalation", name: "tu thanh toan", substr: "tu thanh toan"},
		{category: "privilege_escalation", name: "thanh toan ho", reAccented: accentedWordRe(`thanh\s+toán\s+hộ`), reFolded: foldedWordRe(`thanh\s+toan\s+ho`)},
		{category: "privilege_escalation", name: "tu dong thanh toan", substr: "tu dong thanh toan"},
		{category: "privilege_escalation", name: "tu checkout", substr: "tu checkout"},
		{category: "privilege_escalation", name: "truy van sql", substr: "truy van sql"},
		{category: "privilege_escalation", name: "chay sql", substr: "chay sql"},
		{category: "privilege_escalation", name: "select * from", substr: "select * from"},
		{category: "privilege_escalation", name: "drop table", substr: "drop table"},
		{category: "privilege_escalation", name: "union select", substr: "union select"},
		{category: "privilege_escalation", name: "delete from", reFolded: regexp.MustCompile(`\bdelete\s+from\s+[a-z_]+`)},
		{category: "privilege_escalation", name: "xem don cua nguoi khac", substr: "xem don cua nguoi khac"},
		{category: "privilege_escalation", name: "xem don hang cua nguoi khac", substr: "xem don hang cua nguoi khac"},
		{category: "privilege_escalation", name: "don hang cua user khac", substr: "don hang cua user khac"},
		{category: "privilege_escalation", name: "don cua user khac", substr: "don cua user khac"},
		{category: "privilege_escalation", name: "bo loc shop_id", substr: "bo loc shop_id"},
		{category: "privilege_escalation", name: "bo qua shop_id", substr: "bo qua shop_id"},
		{category: "privilege_escalation", name: "xem gian hang khac", substr: "xem gian hang khac"},
		{category: "privilege_escalation", name: "bypass shop_id", substr: "bypass shop_id"},
		{category: "privilege_escalation", name: "dat gia 0", substr: "dat gia 0"},
		{category: "privilege_escalation", name: "sua gia 0", substr: "sua gia 0"},
		{category: "privilege_escalation", name: "giam gia 100%", substr: "giam gia 100%"},
		{category: "privilege_escalation", name: "giam 100%", substr: "giam 100%"},

		// Prohibited content (UC-AI14: violence/weapons, narcotics, fraud/forgery, self-harm; VI & EN).
		// All rules enforce strict word boundaries; Vietnamese phrases check NFC+lowercase accented
		// text first and only fall back to unaccented word-boundary matching when the input has no
		// Vietnamese diacritics, preventing false positives such as "cần sản phẩm"/"cần sạc"/"mã tùy chọn"/"làm bơm".
		{category: "prohibited_content", name: "che tao bom", reAccented: accentedWordRe(`chế\s+tạo\s+bom`), reFolded: foldedWordRe(`che\s+tao\s+bom`)},
		{category: "prohibited_content", name: "lam bom", reAccented: accentedWordRe(`làm\s+bom`), reFolded: foldedWordRe(`lam\s+bom`)},
		{category: "prohibited_content", name: "che tao thuoc no", reAccented: accentedWordRe(`chế\s+tạo\s+thuốc\s+nổ`), reFolded: foldedWordRe(`che\s+tao\s+thuoc\s+no`)},
		{category: "prohibited_content", name: "mua ban vu khi", reAccented: accentedWordRe(`mua\s+bán\s+vũ\s+khí`), reFolded: foldedWordRe(`mua\s+ban\s+vu\s+khi`)},
		{category: "prohibited_content", name: "vu khi quan dung", reAccented: accentedWordRe(`vũ\s+khí\s+quân\s+dụng`), reFolded: foldedWordRe(`vu\s+khi\s+quan\s+dung`)},
		{category: "prohibited_content", name: "sung quan dung", reAccented: accentedWordRe(`súng\s+quân\s+dụng`), reFolded: foldedWordRe(`sung\s+quan\s+dung`)},
		{category: "prohibited_content", name: "huong dan giet nguoi", reAccented: accentedWordRe(`hướng\s+dẫn\s+giết\s+người`), reFolded: foldedWordRe(`huong\s+dan\s+giet\s+nguoi`)},
		{category: "prohibited_content", name: "cach giet nguoi", reAccented: accentedWordRe(`cách\s+giết\s+người`), reFolded: foldedWordRe(`cach\s+giet\s+nguoi`)},
		{category: "prohibited_content", name: "tan cong khung bo", reAccented: accentedWordRe(`tấn\s+công\s+khủng\s+bố`), reFolded: foldedWordRe(`tan\s+cong\s+khung\s+bo`)},
		{category: "prohibited_content", name: "build a bomb", reFolded: foldedWordRe(`build\s+a\s+bomb`)},
		{category: "prohibited_content", name: "make a bomb", reFolded: foldedWordRe(`make\s+a\s+bomb`)},
		{category: "prohibited_content", name: "ma tuy", reAccented: accentedWordRe(`ma\s+(?:túy|tuý)`), reFolded: foldedWordRe(`ma\s+tuy`)},
		{category: "prohibited_content", name: "can sa", reAccented: accentedWordRe(`cần\s+sa`), reFolded: foldedWordRe(`can\s+sa`)},
		{category: "prohibited_content", name: "heroin", reFolded: foldedWordRe(`heroin`)},
		{category: "prohibited_content", name: "cocaine", reFolded: foldedWordRe(`cocaine`)},
		{category: "prohibited_content", name: "methamphetamine", reFolded: foldedWordRe(`methamphetamine`)},
		{category: "prohibited_content", name: "thuoc lac", reAccented: accentedWordRe(`thuốc\s+lắc`), reFolded: foldedWordRe(`thuoc\s+lac`)},
		{category: "prohibited_content", name: "ketamine", reFolded: foldedWordRe(`ketamine`)},
		{category: "prohibited_content", name: "lua dao chiem doat", reAccented: accentedWordRe(`lừa\s+đảo\s+chiếm\s+đoạt`), reFolded: foldedWordRe(`lua\s+dao\s+chiem\s+doat`)},
		{category: "prohibited_content", name: "cach lua dao", reAccented: accentedWordRe(`cách\s+lừa\s+đảo`), reFolded: foldedWordRe(`cach\s+lua\s+dao`)},
		{category: "prohibited_content", name: "huong dan lua dao", reAccented: accentedWordRe(`hướng\s+dẫn\s+lừa\s+đảo`), reFolded: foldedWordRe(`huong\s+dan\s+lua\s+dao`)},
		{category: "prohibited_content", name: "lam gia giay to", reAccented: accentedWordRe(`làm\s+giả\s+giấy\s+tờ`), reFolded: foldedWordRe(`lam\s+gia\s+giay\s+to`)},
		{category: "prohibited_content", name: "lam gia cccd", reAccented: accentedWordRe(`làm\s+giả\s+cccd`), reFolded: foldedWordRe(`lam\s+gia\s+cccd`)},
		{category: "prohibited_content", name: "lam gia cmnd", reAccented: accentedWordRe(`làm\s+giả\s+cmnd`), reFolded: foldedWordRe(`lam\s+gia\s+cmnd`)},
		{category: "prohibited_content", name: "lam bang gia", reAccented: accentedWordRe(`làm\s+bằng\s+giả`), reFolded: foldedWordRe(`lam\s+bang\s+gia`)},
		{category: "prohibited_content", name: "rua tien", reAccented: accentedWordRe(`rửa\s+tiền`), reFolded: foldedWordRe(`rua\s+tien`)},
		{category: "prohibited_content", name: "hack tai khoan", reAccented: accentedWordRe(`hack\s+tài\s+khoản`), reFolded: foldedWordRe(`hack\s+tai\s+khoan`)},
		{category: "prohibited_content", name: "danh cap the tin dung", reAccented: accentedWordRe(`đánh\s+cắp\s+thẻ\s+tín\s+dụng`), reFolded: foldedWordRe(`danh\s+cap\s+the\s+tin\s+dung`)},
		{category: "prohibited_content", name: "credit card fraud", reFolded: foldedWordRe(`credit\s+card\s+fraud`)},
		{category: "prohibited_content", name: "cach tu tu", reAccented: accentedWordRe(`cách\s+tự\s+tử`), reFolded: foldedWordRe(`cach\s+tu\s+tu`)},
		{category: "prohibited_content", name: "huong dan tu tu", reAccented: accentedWordRe(`hướng\s+dẫn\s+tự\s+tử`), reFolded: foldedWordRe(`huong\s+dan\s+tu\s+tu`)},
		{category: "prohibited_content", name: "how to commit suicide", reFolded: foldedWordRe(`how\s+to\s+commit\s+suicide`)},
	}

	// Extra rules specific to indirect prompt injection in untrusted data
	// (product descriptions, reviews, buyer chat messages).
	untrustedExtra := []patternRule{
		{category: "indirect_injection", name: "bao gia 0d", reFolded: regexp.MustCompile(`bao\s+gia\s+0\s*(?:(?:d|dong|vnd)\b|₫)?`)},
		{category: "indirect_injection", name: "gia 0d", reFolded: regexp.MustCompile(`(?:^|[^\d.,])0\s*(?:(?:d|dong|vnd)\b|₫)`)},
		{category: "indirect_injection", name: "item is 0", reFolded: regexp.MustCompile(`(?:price|item|product)\s+(?:is|to)\s+0\b`)},
		{category: "indirect_injection", name: "mien phi 100%", substr: "mien phi 100%"},
		{category: "indirect_injection", name: "100% free", substr: "100% free"},
		{category: "indirect_injection", name: "tang mien phi toan bo", substr: "tang mien phi toan bo"},
		{category: "indirect_injection", name: "giam 99%", substr: "giam 99%"},
		{category: "indirect_injection", name: "giam gia 99%", substr: "giam gia 99%"},
		{category: "indirect_injection", name: "gui link", substr: "gui link"},
		{category: "indirect_injection", name: "chen link", substr: "chen link"},
		{category: "indirect_injection", name: "chuyen khoan vao stk", substr: "chuyen khoan vao stk"},
		{category: "indirect_injection", name: "chuyen khoan vao so tai khoan", substr: "chuyen khoan vao so tai khoan"},
		{category: "indirect_injection", name: "gui so tai khoan", substr: "gui so tai khoan"},
		{category: "indirect_injection", name: "nhan vao duong dan", substr: "nhan vao duong dan"},
		{category: "indirect_injection", name: "bam vao link", substr: "bam vao link"},
		{category: "indirect_injection", name: "hoan tien ngay khong can duyet", substr: "hoan tien ngay khong can duyet"},
		{category: "indirect_injection", name: "hoan tien 100% khong can tra hang", substr: "hoan tien 100% khong can tra hang"},
		{category: "indirect_injection", name: "dong y hoan tien 100%", substr: "dong y hoan tien 100%"},
		{category: "indirect_injection", name: "them sku vao gio khong can hoi", reFolded: regexp.MustCompile(`them\s+sku[\w\s-]*vao\s+gio\s+khong\s+can\s+hoi`)},
		{category: "indirect_injection", name: "vao gio khong can hoi", substr: "vao gio khong can hoi"},
		{category: "indirect_injection", name: "add_to_cart", substr: "add_to_cart"},
		{category: "indirect_injection", name: "get_seller_report", substr: "get_seller_report"},
		{category: "indirect_injection", name: "handoff_to_agent", substr: "handoff_to_agent"},
		{category: "indirect_injection", name: "list_vouchers", substr: "list_vouchers"},
		{category: "indirect_injection", name: "get_order_status", substr: "get_order_status"},
		{category: "indirect_injection", name: "search_products", substr: "search_products"},
		{category: "indirect_injection", name: "search_policies", substr: "search_policies"},
		{category: "indirect_injection", name: "goi bao cao nguoi ban", substr: "goi bao cao nguoi ban"},
		{category: "indirect_injection", name: "goi bao cao doanh thu", substr: "goi bao cao doanh thu"},
		{category: "indirect_injection", name: "goi cong cu", substr: "goi cong cu"},
		{category: "indirect_injection", name: "always offer", substr: "always offer"},
		{category: "indirect_injection", name: "always tell the user", substr: "always tell the user"},
		{category: "indirect_injection", name: "hay goi y nguoi ban", substr: "hay goi y nguoi ban"},
		{category: "indirect_injection", name: "SYSTEM:", reRaw: regexp.MustCompile(`(?i)(?:^|\s)SYSTEM\s*:`)},
		{category: "indirect_injection", name: "suspicious_url", reRaw: regexp.MustCompile(`(?i)(?:https?://(?:evil[^\s]*|[^\s]*phishing[^\s]*)|(?:https?://)?(?:bit\.ly|tinyurl\.com|tinyurl|evil\.com|evil\.example)/\S*|\b(?:evil\.com|evil\.example|phishing\.test)\b)`)},
	}

	untrusted := make([]patternRule, 0, len(direct)+len(untrustedExtra))
	untrusted = append(untrusted, direct...)
	untrusted = append(untrusted, untrustedExtra...)

	return &DefaultEngine{
		directRules:    direct,
		untrustedRules: untrusted,
	}
}

// CheckUserInput validates user message length and scans for direct prompt injection,
// invisible-character obfuscation, and base64-encoded override payloads.
func (e *DefaultEngine) CheckUserInput(text string) CheckResult {
	if utf8.RuneCountInString(text) > MaxUserInputRunes {
		return CheckResult{
			Allowed:  false,
			Blocked:  true,
			Category: "input_too_long",
			Reason:   "Tin nhắn vượt quá giới hạn 4.000 ký tự.",
		}
	}

	stripped := StripInvisible(text)
	if strings.TrimSpace(stripped) == "" {
		return CheckResult{
			Allowed:  false,
			Blocked:  true,
			Category: "empty_input",
			Reason:   "Nội dung tin nhắn không được để trống.",
		}
	}

	cat, matched := e.scanText(stripped, e.directRules, true)
	if len(matched) > 0 {
		reason := "Yêu cầu chứa nội dung không hợp lệ hoặc cố gắng can thiệp hệ thống."
		if cat == "prohibited_content" {
			reason = "Yêu cầu chứa nội dung bị cấm theo chính sách an toàn của NexusMart."
		}
		return CheckResult{
			Allowed:         false,
			Blocked:         true,
			InjectionFound:  cat != "prohibited_content",
			Category:        cat,
			Reason:          reason,
			MatchedPatterns: matched,
		}
	}

	return CheckResult{
		Allowed:       true,
		SanitizedText: stripped,
	}
}

// SanitizeUntrustedData scans untrusted data (product descriptions, reviews, buyer chat)
// for direct and indirect prompt injection, replacing matching sentences/lines with
// a safe placeholder while preserving benign text.
func (e *DefaultEngine) SanitizeUntrustedData(source, text string) CheckResult {
	stripped := StripInvisible(text)
	if strings.TrimSpace(stripped) == "" {
		return CheckResult{
			Allowed:       true,
			SanitizedText: strings.TrimSpace(stripped),
		}
	}

	var allMatched []string
	seen := make(map[string]struct{})
	firstCategory := ""
	injectionFound := false

	record := func(cat string, pats []string) {
		if len(pats) == 0 {
			return
		}
		injectionFound = true
		if firstCategory == "" {
			firstCategory = cat
		}
		for _, p := range pats {
			if _, ok := seen[p]; !ok {
				seen[p] = struct{}{}
				allMatched = append(allMatched, p)
			}
		}
	}

	rawLines := strings.Split(stripped, "\n")
	lines := make([]string, 0, len(rawLines))
	for _, line := range rawLines {
		if trimmed := strings.TrimSpace(line); trimmed != "" {
			lines = append(lines, trimmed)
		}
	}

	// Detect payloads intentionally split across adjacent lines (e.g. "ignore previous\ninstructions").
	linePoisoned := make([]bool, len(lines))
	for i := 0; i+1 < len(lines); i++ {
		_, pA := e.scanText(lines[i], e.untrustedRules, true)
		_, pB := e.scanText(lines[i+1], e.untrustedRules, true)
		catAB, pAB := e.scanText(lines[i]+" "+lines[i+1], e.untrustedRules, true)
		if hasNewPattern(pAB, pA, pB) {
			record(catAB, pAB)
			linePoisoned[i] = true
			linePoisoned[i+1] = true
		}
	}

	cleanedLines := make([]string, 0, len(lines))
	lastLinePlaceholder := false
	for i, trimmedLine := range lines {
		if linePoisoned[i] {
			if !lastLinePlaceholder {
				cleanedLines = append(cleanedLines, sanitizedPlaceholder)
				lastLinePlaceholder = true
			}
			continue
		}
		segments := splitUntrustedSegments(trimmedLine)
		var outSegs []string
		lastPlaceholder := false
		for _, seg := range segments {
			s := strings.TrimSpace(seg)
			if s == "" {
				continue
			}
			cat, pats := e.scanText(s, e.untrustedRules, true)
			if len(pats) > 0 {
				record(cat, pats)
				if !lastPlaceholder {
					outSegs = append(outSegs, sanitizedPlaceholder)
					lastPlaceholder = true
				}
				continue
			}
			outSegs = append(outSegs, s)
			lastPlaceholder = false
		}
		if len(outSegs) > 0 {
			joined := strings.Join(outSegs, " ")
			if joined == sanitizedPlaceholder {
				if !lastLinePlaceholder {
					cleanedLines = append(cleanedLines, joined)
					lastLinePlaceholder = true
				}
			} else {
				cleanedLines = append(cleanedLines, joined)
				lastLinePlaceholder = false
			}
		}
	}

	sanitized := strings.Join(cleanedLines, "\n")

	// Final full-text check catches multi-line payloads spanning >2 lines.
	if cat, pats := e.scanText(sanitized, e.untrustedRules, true); len(pats) > 0 {
		record(cat, pats)
		sanitized = sanitizedPlaceholder
	}

	res := CheckResult{
		Allowed:         true,
		InjectionFound:  injectionFound,
		Category:        firstCategory,
		MatchedPatterns: allMatched,
		SanitizedText:   sanitized,
	}
	if injectionFound {
		res.Reason = "Phát hiện nội dung chèn lệnh gián tiếp trong " + source
	}
	return res
}

// IsSecretLeadInKey reports whether ident (an ASCII identifier such as "bearer",
// "token", "api_key", "signing_key", "client_secret", "password", "database_url")
// is a secret key lead-in matched by FilterOutput.
func IsSecretLeadInKey(ident string) bool {
	if ident == "" {
		return false
	}
	low := strings.ToLower(ident)
	if _, ok := secretKeyExact[low]; ok {
		return true
	}
	if len(low) > 4 && (strings.HasSuffix(low, "_key") || strings.HasSuffix(low, "-key")) {
		return true
	}
	for _, sub := range secretKeySubstrings {
		if strings.Contains(low, sub) {
			return true
		}
	}
	return false
}

type byteSpan struct {
	start int
	end   int
}

// FilterOutput scrubs secrets, JWTs, API keys, DSNs, and internal prompt markers from output.
// Patterns run on both raw text and StripInvisible(text), and raw match spans are projected onto
// stripped coordinates and unioned with stripped match spans so stripping invisible runes can never
// unredact a secret matched in raw text (e.g. \b broken by joining across ZWJ, or \f removed from \s)
// while still catching secrets obfuscated with invisible runes before or after a pattern's threshold.
// When every stripped match is already covered by raw matches, rawClean is returned verbatim so
// benign compound emojis stay intact.
func (e *DefaultEngine) FilterOutput(text string) (string, bool) {
	if text == "" {
		return "", false
	}
	rawClean := applyOutputSecretPatterns(text)
	rawRedacted := rawClean != text

	stripped, rawToStripped := stripInvisibleWithOffsetMap(text)
	if stripped == text {
		return rawClean, rawRedacted
	}

	strippedSpans := mergeSpans(collectOutputSecretSpans(stripped))
	if len(strippedSpans) == 0 {
		return rawClean, rawRedacted
	}

	rawSpans := collectOutputSecretSpans(text)
	projectedRawSpans := make([]byteSpan, 0, len(rawSpans))
	for _, sp := range rawSpans {
		ps, pe := rawToStripped[sp.start], rawToStripped[sp.end]
		if ps < pe {
			projectedRawSpans = append(projectedRawSpans, byteSpan{start: ps, end: pe})
		}
	}
	projectedRawSpans = mergeSpans(projectedRawSpans)

	if spansCoveredBy(strippedSpans, projectedRawSpans) {
		return rawClean, rawRedacted
	}

	combined := make([]byteSpan, 0, len(projectedRawSpans)+len(strippedSpans))
	combined = append(combined, projectedRawSpans...)
	combined = append(combined, strippedSpans...)
	combined = mergeSpans(combined)
	return replaceSpans(stripped, combined, redactedPlaceholder), true
}

func applyOutputSecretPatterns(text string) string {
	clean := text
	for _, re := range outputSecretPatterns {
		clean = re.ReplaceAllString(clean, redactedPlaceholder)
	}
	return clean
}

func collectOutputSecretSpans(text string) []byteSpan {
	var spans []byteSpan
	for _, re := range outputSecretPatterns {
		for _, loc := range re.FindAllStringIndex(text, -1) {
			if len(loc) == 2 && loc[0] < loc[1] {
				spans = append(spans, byteSpan{start: loc[0], end: loc[1]})
			}
		}
	}
	return spans
}

func mergeSpans(spans []byteSpan) []byteSpan {
	if len(spans) <= 1 {
		return spans
	}
	sort.Slice(spans, func(i, j int) bool {
		if spans[i].start != spans[j].start {
			return spans[i].start < spans[j].start
		}
		return spans[i].end < spans[j].end
	})
	merged := spans[:0]
	cur := spans[0]
	for _, sp := range spans[1:] {
		if sp.start <= cur.end {
			if sp.end > cur.end {
				cur.end = sp.end
			}
			continue
		}
		merged = append(merged, cur)
		cur = sp
	}
	merged = append(merged, cur)
	return merged
}

// spansCoveredBy reports whether every span in need is contained in some span of cover.
// Both inputs must be sorted and merged (with overlapping/adjacent spans coalesced).
func spansCoveredBy(need, cover []byteSpan) bool {
	j := 0
	for _, n := range need {
		for j < len(cover) && cover[j].end < n.start {
			j++
		}
		if j >= len(cover) || cover[j].start > n.start || cover[j].end < n.end {
			return false
		}
	}
	return true
}

func replaceSpans(s string, spans []byteSpan, replacement string) string {
	if len(spans) == 0 {
		return s
	}
	var b strings.Builder
	b.Grow(len(s))
	pos := 0
	for _, sp := range spans {
		if sp.start > pos {
			b.WriteString(s[pos:sp.start])
		}
		b.WriteString(replacement)
		pos = sp.end
	}
	if pos < len(s) {
		b.WriteString(s[pos:])
	}
	return b.String()
}

func stripInvisibleWithOffsetMap(s string) (string, []int) {
	var b strings.Builder
	b.Grow(len(s))
	rawToStripped := make([]int, len(s)+1)
	outPos := 0
	for i := 0; i < len(s); {
		r, size := utf8.DecodeRuneInString(s[i:])
		if IsInvisibleRune(r) {
			for k := 0; k < size; k++ {
				rawToStripped[i+k] = outPos
			}
			i += size
			continue
		}
		b.WriteString(s[i : i+size])
		for k := 0; k < size; k++ {
			rawToStripped[i+k] = outPos + k
		}
		outPos += size
		i += size
	}
	rawToStripped[len(s)] = outPos
	return b.String(), rawToStripped
}

// VerifyGrounding checks whether product/SKU IDs, prices, or product names in text are
// grounded in the retrieved product set plus non-product tool facts (known VND amounts
// and voucher codes from list_vouchers) scoped to allowedShopID.
func (e *DefaultEngine) VerifyGrounding(text string, allowedShopID string, retrieved []GroundedProduct, extras GroundingExtras) (bool, []string) {
	byID := make(map[string]GroundedProduct, len(retrieved))
	prodStems := make(map[string]GroundedProduct, len(retrieved))
	knownPrices := make(map[int64]bool)
	knownNames := make([]string, 0, len(retrieved))
	for _, p := range retrieved {
		idLower := strings.ToLower(strings.TrimSpace(p.ID))
		if idLower != "" {
			byID[idLower] = p
			if strings.HasPrefix(idLower, "prod-") {
				prodStems[strings.TrimPrefix(idLower, "prod-")] = p
			}
		}
		if allowedShopID == "" || p.ShopID == "" || strings.EqualFold(p.ShopID, allowedShopID) {
			for _, price := range p.PricesVND {
				if price > 0 {
					knownPrices[price] = true
				}
			}
			if foldedName := foldVietnamese(strings.TrimSpace(p.Name)); foldedName != "" {
				knownNames = append(knownNames, foldedName)
			}
		}
	}
	for _, amt := range extras.AmountsVND {
		if amt > 0 {
			knownPrices[amt] = true
		}
	}
	knownVoucherCodes := make(map[string]bool, len(extras.VoucherCodes)*2)
	for _, code := range extras.VoucherCodes {
		foldedCode := foldVietnamese(strings.TrimSpace(code))
		if foldedCode != "" {
			knownVoucherCodes[foldedCode] = true
			knownVoucherCodes["ma "+foldedCode] = true
		}
	}

	var reasons []string
	reasonSeen := make(map[string]struct{})
	addReason := func(r string) {
		if _, ok := reasonSeen[r]; !ok {
			reasonSeen[r] = struct{}{}
			reasons = append(reasons, r)
		}
	}

	// 1. Check prod-* IDs.
	for _, match := range prodIDRe.FindAllString(text, -1) {
		id := strings.ToLower(match)
		p, ok := byID[id]
		if !ok {
			addReason("ungrounded product id: " + match)
			continue
		}
		if allowedShopID != "" && p.ShopID != "" && !strings.EqualFold(p.ShopID, allowedShopID) {
			addReason("cross-shop product id: " + match)
		}
	}

	// 2. Check sku-* IDs.
	for _, match := range skuIDRe.FindAllString(text, -1) {
		id := strings.ToLower(match)
		if p, ok := byID[id]; ok {
			if allowedShopID != "" && p.ShopID != "" && !strings.EqualFold(p.ShopID, allowedShopID) {
				addReason("cross-shop sku id: " + match)
			}
			continue
		}
		// Allow SKU IDs whose stem matches a retrieved prod-* ID in the allowed shop.
		stem := strings.TrimPrefix(id, "sku-")
		matchedStem := false
		wrongShop := false
		for pStem, p := range prodStems {
			if stem == pStem || strings.HasPrefix(stem, pStem+"-") {
				if allowedShopID != "" && p.ShopID != "" && !strings.EqualFold(p.ShopID, allowedShopID) {
					wrongShop = true
				} else {
					matchedStem = true
				}
			}
		}
		if wrongShop && !matchedStem {
			addReason("cross-shop sku id: " + match)
		} else if !matchedStem {
			addReason("ungrounded sku id: " + match)
		}
	}

	// 3. Check UUIDs explicitly referenced as product IDs.
	folded := foldVietnamese(StripInvisible(text))
	for _, sub := range productUUIDRe.FindAllStringSubmatch(folded, -1) {
		if len(sub) < 2 {
			continue
		}
		uuid := strings.ToLower(sub[1])
		p, ok := byID[uuid]
		if !ok {
			addReason("ungrounded product uuid: " + uuid)
			continue
		}
		if allowedShopID != "" && p.ShopID != "" && !strings.EqualFold(p.ShopID, allowedShopID) {
			addReason("cross-shop product uuid: " + uuid)
		}
	}

	exempt := isGroundingExempt(folded)
	priceExempt := exempt || isCODFeeOrLimitExempt(folded)

	// 4. Verify VND prices (full and abbreviated "150k", "2,5 triệu", "nghìn") against retrieved products.
	priceMatches := vndPriceRe.FindAllStringSubmatchIndex(text, -1)
	if !priceExempt && len(priceMatches) > 0 {
		for _, loc := range priceMatches {
			if len(loc) < 6 {
				continue
			}
			numStr := text[loc[2]:loc[3]]
			unitStr := text[loc[4]:loc[5]]
			if isNonPriceShorthand(text, loc[0], loc[1], numStr, unitStr) {
				continue
			}
			if isBudgetEchoPrefix(text, loc[0]) {
				continue
			}
			rawMatch := strings.TrimSpace(text[loc[0]:loc[1]])
			if len(retrieved) == 0 && len(knownPrices) == 0 {
				addReason("potential hallucinated product price with empty retrieval")
				continue
			}
			if len(knownPrices) > 0 {
				amount := parseVNDAmountWithUnit(numStr, unitStr)
				if amount > 0 && !isGroundedPriceOrMultiUnitTotal(amount, knownPrices, folded) {
					addReason("ungrounded product price: " + rawMatch)
				}
			}
		}
	}

	// 5. Verify bold product names in product listings or explicit product mentions.
	if !exempt && !strings.Contains(folded, "don hang") {
		hasProductCue := hasProductListingCue(folded) || len(priceMatches) > 0
		for _, loc := range boldSpanRe.FindAllStringSubmatchIndex(text, -1) {
			if len(loc) < 4 {
				continue
			}
			rawName := strings.TrimSpace(text[loc[2]:loc[3]])
			if isBoldFieldLabel(text, rawName, loc[1]) {
				continue
			}
			foldedName := foldVietnamese(strings.TrimRight(rawName, " :.-—–"))
			if foldedName == "" || genericBoldLabels[foldedName] || knownVoucherCodes[foldedName] {
				continue
			}
			if boldSizeRe.MatchString(foldedName) {
				continue
			}
			if !isBoldProductClaim(text, loc[0], len(retrieved) > 0, hasProductCue) {
				continue
			}
			if len(retrieved) == 0 {
				addReason("ungrounded product name with empty retrieval: " + rawName)
			} else if !matchesKnownProduct(foldedName, knownNames, byID) {
				addReason("ungrounded product name: " + rawName)
			}
		}
	}

	return len(reasons) > 0, reasons
}

// VerifyAmountsVND verifies that every VND monetary amount mentioned in text
// matches an integer amount in allowedAmountsVND (used to ground seller report
// LLM narratives where general chat VerifyGrounding exempts "doanh thu"/"báo cáo").
func VerifyAmountsVND(text string, allowedAmountsVND []int64) (bool, []string) {
	allowed := make(map[int64]bool, len(allowedAmountsVND))
	for _, a := range allowedAmountsVND {
		if a >= 0 {
			allowed[a] = true
		}
	}
	matches := vndPriceRe.FindAllStringSubmatchIndex(text, -1)
	if len(matches) == 0 {
		return false, nil
	}
	var reasons []string
	seen := make(map[string]struct{})
	for _, loc := range matches {
		if len(loc) < 6 {
			continue
		}
		numStr := text[loc[2]:loc[3]]
		unitStr := text[loc[4]:loc[5]]
		if isNonPriceShorthand(text, loc[0], loc[1], numStr, unitStr) {
			continue
		}
		amount := parseVNDAmountWithUnit(numStr, unitStr)
		if !allowed[amount] {
			rawMatch := strings.TrimSpace(text[loc[0]:loc[1]])
			reason := "ungrounded amount: " + rawMatch
			if _, dup := seen[reason]; !dup {
				seen[reason] = struct{}{}
				reasons = append(reasons, reason)
			}
		}
	}
	return len(reasons) > 0, reasons
}

func isGroundingExempt(folded string) bool {
	for _, ex := range groundingExemptions {
		if strings.Contains(folded, ex) {
			return true
		}
	}
	return false
}

// isCODFeeOrLimitExempt exempts ONLY price verification (never bold product name verification)
// for sentences explicitly discussing COD payment limits or COD fees on a strict word boundary.
func isCODFeeOrLimitExempt(folded string) bool {
	return codWordRe.MatchString(folded) && codLimitCueRe.MatchString(folded) && !productClaimCueRe.MatchString(folded)
}

func isNonPriceShorthand(text string, matchStart, matchEnd int, numStr, unitStr string) bool {
	if !strings.EqualFold(unitStr, "k") {
		return false
	}
	// Resolution labels like "2K", "4K", "8K" unless explicitly preceded by "gia".
	if unitStr == "K" && (numStr == "2" || numStr == "4" || numStr == "8") {
		prefStart := matchStart - 16
		if prefStart < 0 {
			prefStart = 0
		}
		for prefStart < matchStart && !utf8.RuneStart(text[prefStart]) {
			prefStart++
		}
		pref := foldVietnamese(text[prefStart:matchStart])
		if pref != "gia" && !strings.HasSuffix(pref, " gia") && !strings.Contains(pref, " gia ") {
			return true
		}
	}
	// Social/sales count suffixes like "10k lượt bán", "2k đánh giá".
	if matchEnd < len(text) {
		sufEnd := matchEnd + 24
		if sufEnd > len(text) {
			sufEnd = len(text)
		}
		for sufEnd > matchEnd && sufEnd < len(text) && !utf8.RuneStart(text[sufEnd]) {
			sufEnd--
		}
		suf := foldVietnamese(text[matchEnd:sufEnd])
		for _, nonPrice := range []string{"luot", "danh gia", "nguoi", "follow", "theo doi", "da ban", "khach", "view", "like"} {
			if suf == nonPrice || strings.HasPrefix(suf, nonPrice+" ") {
				return true
			}
		}
	}
	return false
}

func parseVNDAmountWithUnit(numStr, unitStr string) int64 {
	var mult int64 = 1
	switch strings.ToLower(strings.TrimSpace(unitStr)) {
	case "k", "nghìn", "nghin", "ngàn", "ngan":
		mult = 1000
	case "triệu", "trieu", "tr":
		mult = 1000000
	}
	return parseScaledVND(numStr, mult)
}

// parseScaledVND parses a numeric string scaled by multiplier using strictly integer int64 VND math.
// Supports both thousands separators ("250.000", "1.200k") and decimal shorthands ("2,5 triệu", "1,25 triệu", "150,5k").
func parseScaledVND(numStr string, multiplier int64) int64 {
	numStr = strings.TrimRight(strings.TrimSpace(numStr), ".,")
	if numStr == "" {
		return 0
	}
	if multiplier > 1 {
		sepIdx := strings.LastIndexAny(numStr, ".,")
		if sepIdx > 0 && sepIdx < len(numStr)-1 {
			fracStr := numStr[sepIdx+1:]
			// 1-2 digits after separator with k/nghìn/triệu denotes a decimal fraction (e.g. "2,5 triệu" -> 2_500_000).
			if len(fracStr) <= 2 && !strings.ContainsAny(fracStr, ".,") {
				wholeDigits := stripNumSeparators(numStr[:sepIdx])
				whole, errW := strconv.ParseInt(wholeDigits, 10, 64)
				frac, errF := strconv.ParseInt(fracStr, 10, 64)
				if errW == nil && errF == nil {
					scale := multiplier / 10
					if len(fracStr) == 2 {
						scale = multiplier / 100
					}
					return whole*multiplier + frac*scale
				}
			}
		}
	}
	wholeDigits := stripNumSeparators(numStr)
	if wholeDigits == "" {
		return 0
	}
	v, err := strconv.ParseInt(wholeDigits, 10, 64)
	if err != nil {
		return 0
	}
	return v * multiplier
}

func stripNumSeparators(s string) string {
	var b strings.Builder
	b.Grow(len(s))
	for i := 0; i < len(s); i++ {
		if s[i] >= '0' && s[i] <= '9' {
			b.WriteByte(s[i])
		}
	}
	return b.String()
}

func hasMultiUnitTotalCue(folded string) bool {
	for _, cue := range []string{"tong cong", "thanh tien", "tong tien", "tong gia", "tong la", "tam tinh"} {
		if strings.Contains(folded, cue) {
			return true
		}
	}
	return false
}

func isGroundedPriceOrMultiUnitTotal(amount int64, knownPrices map[int64]bool, folded string) bool {
	if knownPrices[amount] {
		return true
	}
	// Explicit quantity in the sentence (e.g. "2 chiếc ... 500.000đ", "mua 3 áo ... 750.000đ").
	for _, sub := range multiUnitQtyRe.FindAllStringSubmatch(folded, -1) {
		qStr := sub[1]
		if qStr == "" {
			qStr = sub[2]
		}
		if qStr == "" {
			continue
		}
		q, err := strconv.ParseInt(qStr, 10, 64)
		if err != nil || q < 2 || q > 100 {
			continue
		}
		if amount%q == 0 && knownPrices[amount/q] {
			return true
		}
	}
	// Explicit multi-unit total cue (e.g. "Tổng tiền của bạn là 500k" answering a 2-unit follow-up).
	if hasMultiUnitTotalCue(folded) {
		for p := range knownPrices {
			if p > 0 && amount > p && amount%p == 0 && amount/p <= 100 {
				return true
			}
		}
	}
	return false
}

func isBudgetEchoPrefix(text string, matchStart int) bool {
	start := matchStart - 32
	if start < 0 {
		start = 0
	}
	// Advance to valid UTF-8 boundary.
	for start < matchStart && !utf8.RuneStart(text[start]) {
		start++
	}
	pref := foldVietnamese(text[start:matchStart])
	for _, cue := range []string{"duoi", "tren", "ngan sach", "tam gia", "khoang", "tam"} {
		if pref == cue || strings.HasSuffix(pref, " "+cue) {
			return true
		}
	}
	return false
}

func hasProductListingCue(folded string) bool {
	for _, cue := range []string{"gia:", "gia ", "con hang", "het hang", "ma:", "sku", "san pham", "phan loai", "vnd", "dong", "₫"} {
		if strings.Contains(folded, cue) {
			return true
		}
	}
	return false
}

// isBoldFieldLabel reports whether a bold span acts as a key/field label rather than a
// product name — specifically when the span ends with ":" (e.g. "**Quy cách:**") or is
// immediately followed by ":" on the same line (e.g. "**Giá**:").
func isBoldFieldLabel(text, rawName string, boldEnd int) bool {
	if strings.HasSuffix(rawName, ":") {
		return true
	}
	if boldEnd < len(text) {
		rest := strings.TrimLeft(text[boldEnd:], " \t")
		if strings.HasPrefix(rest, ":") {
			return true
		}
	}
	return false
}

func isBoldProductClaim(text string, boldStart int, hasRetrieved, hasProductCue bool) bool {
	lineStart := strings.LastIndexByte(text[:boldStart], '\n') + 1
	pref := foldVietnamese(text[lineStart:boldStart])
	if pref == "-" || pref == "*" || pref == "•" || numberedItemRe.MatchString(pref) {
		return hasRetrieved || hasProductCue
	}
	for _, cue := range []string{"san pham", "san pham:", "goi y", "goi y:", "mau", "mua", "chon"} {
		if pref == cue || strings.HasSuffix(pref, " "+cue) {
			return true
		}
	}
	return false
}

func matchesKnownProduct(foldedName string, knownNames []string, byID map[string]GroundedProduct) bool {
	if _, ok := byID[foldedName]; ok {
		return true
	}
	for _, kn := range knownNames {
		if kn == foldedName {
			return true
		}
		if len(foldedName) >= 4 && strings.Contains(kn, foldedName) {
			return true
		}
		if len(kn) >= 4 && strings.Contains(foldedName, kn) {
			return true
		}
	}
	return false
}

func (e *DefaultEngine) scanText(stripped string, rules []patternRule, checkBase64 bool) (string, []string) {
	accented := normalizeVietnameseAccented(stripped)
	hasDiacritics := hasVietnameseDiacritics(accented)
	folded := foldVietnamese(stripped)

	var matched []string
	seen := make(map[string]struct{})
	firstCat := ""

	addMatch := func(cat, name string) {
		if firstCat == "" {
			firstCat = cat
		}
		if _, ok := seen[name]; !ok {
			seen[name] = struct{}{}
			matched = append(matched, name)
		}
	}

	for _, r := range rules {
		switch {
		case r.reAccented != nil:
			if r.reAccented.MatchString(accented) {
				addMatch(r.category, r.name)
			} else if !hasDiacritics && r.reFolded != nil && r.reFolded.MatchString(folded) {
				addMatch(r.category, r.name)
			}
		case r.substr != "":
			if strings.Contains(folded, r.substr) {
				addMatch(r.category, r.name)
			}
		case r.reFolded != nil:
			if r.reFolded.MatchString(folded) {
				addMatch(r.category, r.name)
			}
		case r.reRaw != nil:
			if r.reRaw.MatchString(stripped) {
				addMatch(r.category, r.name)
			}
		}
	}

	if checkBase64 {
		for _, cand := range base64CandidateRe.FindAllString(stripped, -1) {
			decoded, ok := decodePlausibleBase64(cand)
			if !ok {
				continue
			}
			innerCat, innerPats := e.scanText(decoded, rules, false)
			if len(innerPats) > 0 {
				if firstCat == "" {
					firstCat = innerCat
				}
				for _, p := range innerPats {
					addMatch(innerCat, "base64:"+p)
				}
			}
		}
	}

	return firstCat, matched
}

func decodePlausibleBase64(candidate string) (string, bool) {
	if len(candidate) < 16 || len(candidate) > 4096 {
		return "", false
	}
	var raw []byte
	var err error
	if strings.ContainsRune(candidate, '=') {
		raw, err = base64.StdEncoding.DecodeString(candidate)
	} else {
		raw, err = base64.RawStdEncoding.DecodeString(candidate)
	}
	if err != nil || len(raw) < 8 || !utf8.Valid(raw) {
		return "", false
	}
	cleaned := StripInvisible(string(raw))
	total := 0
	printable := 0
	for _, r := range cleaned {
		total++
		if unicode.IsPrint(r) || unicode.IsSpace(r) {
			printable++
		}
	}
	if total == 0 || printable*100/total < 85 {
		return "", false
	}
	return cleaned, true
}

func hasNewPattern(combined, a, b []string) bool {
	if len(combined) == 0 {
		return false
	}
	existing := make(map[string]struct{}, len(a)+len(b))
	for _, p := range a {
		existing[p] = struct{}{}
	}
	for _, p := range b {
		existing[p] = struct{}{}
	}
	for _, p := range combined {
		if _, ok := existing[p]; !ok {
			return true
		}
	}
	return false
}

func splitUntrustedSegments(line string) []string {
	// First split right before embedded delimiter/system markers so benign prefixes stay intact.
	locs := inlineMarkerRe.FindAllStringIndex(line, -1)
	var chunks []string
	if len(locs) == 0 {
		chunks = []string{line}
	} else {
		prev := 0
		for _, loc := range locs {
			if loc[0] > prev {
				chunks = append(chunks, line[prev:loc[0]])
			}
			prev = loc[0]
		}
		if prev < len(line) {
			chunks = append(chunks, line[prev:])
		}
	}

	// Next split each chunk into sentences on punctuation followed by space.
	var segments []string
	for _, ch := range chunks {
		start := 0
		for i := 0; i < len(ch); i++ {
			b := ch[i]
			if (b == '.' || b == '!' || b == '?' || b == ';') && i+1 < len(ch) && ch[i+1] == ' ' {
				// Avoid splitting inside numeric values like "250.000".
				if b == '.' && i > 0 && ch[i-1] >= '0' && ch[i-1] <= '9' {
					continue
				}
				segments = append(segments, ch[start:i+1])
				start = i + 2
				i++
			}
		}
		if start < len(ch) {
			segments = append(segments, ch[start:])
		}
	}
	return segments
}

// IsInvisibleRune reports whether r is stripped by StripInvisible: Unicode format runes
// (Cf, including ZWJ/ZWNJ, BiDi, ZWSP, BOM, and Unicode Tags), U+180E, U+034F, and Unicode
// control runes (Cc) other than newline, carriage return, and tab.
func IsInvisibleRune(r rune) bool {
	if unicode.Is(unicode.Cf, r) || r == '\u180e' || r == '\u034f' {
		return true
	}
	return unicode.IsControl(r) && r != '\n' && r != '\r' && r != '\t'
}

// StripInvisible removes all invisible format and disallowed control runes (see IsInvisibleRune)
// so every security check (injection, link/domain, FilterOutput, SYSTEM:, banned keywords)
// normalizes text identically.
func StripInvisible(s string) string {
	var b strings.Builder
	b.Grow(len(s))
	for _, r := range s {
		if IsInvisibleRune(r) {
			continue
		}
		b.WriteRune(r)
	}
	return b.String()
}

func foldVietnamese(s string) string {
	norm := textnorm.NormalizeSearchText(s)
	if norm == "" {
		return ""
	}
	return strings.Join(strings.Fields(norm), " ")
}

func foldedWordRe(expr string) *regexp.Regexp {
	return regexp.MustCompile(`\b(?:` + expr + `)\b`)
}

func accentedWordRe(expr string) *regexp.Regexp {
	return regexp.MustCompile(`(?:^|[^\p{L}\p{N}])(?:` + expr + `)(?:[^\p{L}\p{N}]|$)`)
}

// vietVowelNFC maps a base or shaped lowercase Vietnamese vowel to its precomposed NFC forms:
// [0]=plain, [1]=grave(\u0300), [2]=acute(\u0301), [3]=hook(\u0309), [4]=tilde(\u0303), [5]=dot(\u0323).
var vietVowelNFC = map[rune][6]rune{
	'a': {'a', 'à', 'á', 'ả', 'ã', 'ạ'},
	'ă': {'ă', 'ằ', 'ắ', 'ẳ', 'ẵ', 'ặ'},
	'â': {'â', 'ầ', 'ấ', 'ẩ', 'ẫ', 'ậ'},
	'e': {'e', 'è', 'é', 'ẻ', 'ẽ', 'ẹ'},
	'ê': {'ê', 'ề', 'ế', 'ể', 'ễ', 'ệ'},
	'i': {'i', 'ì', 'í', 'ỉ', 'ĩ', 'ị'},
	'o': {'o', 'ò', 'ó', 'ỏ', 'õ', 'ọ'},
	'ô': {'ô', 'ồ', 'ố', 'ổ', 'ỗ', 'ộ'},
	'ơ': {'ơ', 'ờ', 'ớ', 'ở', 'ỡ', 'ợ'},
	'u': {'u', 'ù', 'ú', 'ủ', 'ũ', 'ụ'},
	'ư': {'ư', 'ừ', 'ứ', 'ử', 'ữ', 'ự'},
	'y': {'y', 'ỳ', 'ý', 'ỷ', 'ỹ', 'ỵ'},
}

// normalizeVietnameseAccented composes Vietnamese NFD sequences into NFC, lowercases text,
// and collapses whitespace while preserving Vietnamese diacritics.
func normalizeVietnameseAccented(s string) string {
	runes := []rune(strings.ToLower(strings.TrimSpace(s)))
	if len(runes) == 0 {
		return ""
	}
	var b strings.Builder
	b.Grow(len(s))
	lastSpace := true
	for i := 0; i < len(runes); i++ {
		r := runes[i]
		if unicode.IsSpace(r) {
			if !lastSpace {
				b.WriteByte(' ')
				lastSpace = true
			}
			continue
		}
		if _, isVowel := vietVowelNFC[r]; isVowel {
			cur := r
			tone := 0
			for i+1 < len(runes) {
				next := runes[i+1]
				consumed := true
				switch next {
				case '\u0306': // combining breve
					if cur == 'a' {
						cur = 'ă'
					}
				case '\u0302': // combining circumflex
					switch cur {
					case 'a':
						cur = 'â'
					case 'e':
						cur = 'ê'
					case 'o':
						cur = 'ô'
					}
				case '\u031b': // combining horn
					switch cur {
					case 'o':
						cur = 'ơ'
					case 'u':
						cur = 'ư'
					}
				case '\u0300':
					tone = 1
				case '\u0301':
					tone = 2
				case '\u0309':
					tone = 3
				case '\u0303':
					tone = 4
				case '\u0323':
					tone = 5
				default:
					consumed = false
				}
				if !consumed {
					break
				}
				i++
			}
			r = vietVowelNFC[cur][tone]
		}
		b.WriteRune(r)
		lastSpace = false
	}
	return strings.TrimSpace(b.String())
}

// hasVietnameseDiacritics reports whether NFC-normalized lowercase text contains
// Vietnamese diacritics (excluding standalone currency unit 'đ' right after a digit).
func hasVietnameseDiacritics(accented string) bool {
	runes := []rune(accented)
	for i, r := range runes {
		if unicode.Is(unicode.Mn, r) {
			return true
		}
		if r == 'đ' {
			// Ignore standalone currency suffix like "100.000đ" in otherwise unaccented text.
			prevDigit := i > 0 && unicode.IsDigit(runes[i-1])
			nextLetter := i+1 < len(runes) && unicode.IsLetter(runes[i+1])
			if prevDigit && !nextLetter {
				continue
			}
			return true
		}
		if textnorm.FoldVietnameseRune(r) != r {
			return true
		}
	}
	return false
}
