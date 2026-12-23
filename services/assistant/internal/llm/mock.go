package llm

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"unicode"

	"github.com/google/uuid"
	"github.com/nexusmart/core/pkg/common/textnorm"
)

// Compile-time check that MockProvider implements Provider.
var _ Provider = (*MockProvider)(nil)

// MockProvider is a fast, deterministic Vietnamese mock LLM supporting full
// multi-turn tool calling and structured completion tasks.
type MockProvider struct {
	inputVNDPer1K  int64
	outputVNDPer1K int64
	callSeq        atomic.Int64
}

// NewMockProvider constructs a MockProvider with configured per-1K-token VND rates.
func NewMockProvider(inputVNDPer1K, outputVNDPer1K int64) *MockProvider {
	if inputVNDPer1K < 0 {
		inputVNDPer1K = 0
	}
	if outputVNDPer1K < 0 {
		outputVNDPer1K = 0
	}
	return &MockProvider{
		inputVNDPer1K:  inputVNDPer1K,
		outputVNDPer1K: outputVNDPer1K,
	}
}

// Name returns the provider identifier.
func (m *MockProvider) Name() string {
	return "mock"
}

var (
	orderIDExtractRe      = regexp.MustCompile(`(?i)\b(?:nm|ord|order)-[a-z0-9-]+\b`)
	uuidExtractRe         = regexp.MustCompile(`(?i)\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b`)
	skuIDExtractRe        = regexp.MustCompile(`(?i)\bsku-[a-z0-9-]+\b`)
	explicitSKUCodeRe     = regexp.MustCompile("(?i)(?:ma\\s+sku|mã\\s+sku|sku)\\s*[:#]?\\s*`?([a-z0-9][a-z0-9_-]{2,47})`?\\b")
	explicitMaCodeRe      = regexp.MustCompile("(?i)(?:^|[\\s(\\[,;:])(?:ma|mã)\\s*[:#]?\\s*`?([a-z][a-z0-9_-]{2,47})`?(?:$|[\\s)\\].,;!?`])")
	assistantBracketSKURe = regexp.MustCompile(`(?i)\[([a-z0-9][a-z0-9_-]{2,47}),\s*(?:tồn|ton)\s*:`)
	nonQuestionPunctRe    = regexp.MustCompile(`[.,!;:/]+`)
	addCartLeadRe         = regexp.MustCompile(`^(?:(?:dong y|xac nhan)\s+)?(?:them|cho|bo|dat|mua)(?:\s+\d{1,2})?(?:\s+|$)`)
	addCartPunctRe        = regexp.MustCompile(`[.,!?;:]+`)
	addCartLeadPoliteRe   = regexp.MustCompile(`^(?:(?:da|vang|ok|oke|okay|okie|dong y|xac nhan|giup)\s+)+`)
	addCartTrailPoliteRe  = regexp.MustCompile(`(?:\s+(?:a|nhe|nha|di|luon|giup|ok|oke|okay|okie|dong y|xac nhan))+$`)
	addCartConfirmOnlyRe  = regexp.MustCompile(`^(?:da|vang|a|nhe|nha|di|luon|giup|ok|oke|okay|okie|dong y|xac nhan|them|cho|bo|dat|mua)(?:\s+(?:da|vang|a|nhe|nha|di|luon|giup|ok|oke|okay|okie|dong y|xac nhan|them|cho|bo|dat|mua))*$`)
	qtyStripRe            = regexp.MustCompile(`(?i)\b(?:so\s*luong|sl)\s*[:=]?\s*\d{1,2}\b`)
	qtyExplicitRe         = regexp.MustCompile(`(?i)(?:so\s*luong|sl|x)\s*[:=]?\s*(\d{1,2})\b|\b(\d{1,2})\s*(?:cai|chiec|doi|bo|san pham|sp)\b`)

	priceRangeRe    = regexp.MustCompile(`(?:tu|khoang)\s+(\d+(?:[.,]\d+)?)\s*(trieu|tr|k|nghin|ngan|vnd|dong|d)?\s*(?:den|toi|-)\s*(\d+(?:[.,]\d+)?)\s*(trieu|tr|k|nghin|ngan|vnd|dong|d)?`)
	priceMaxRe      = regexp.MustCompile(`(?:duoi|toi da|khong qua|nho hon|<=|<)\s*(\d+(?:[.,]\d+)?)\s*(trieu|tr|k|nghin|ngan|vnd|dong|d)?`)
	priceMaxTrailRe = regexp.MustCompile(`(\d+(?:[.,]\d+)?)\s*(trieu|tr|k|nghin|ngan|vnd|dong|d)\s+tro\s+xuong`)
	priceMinRe      = regexp.MustCompile(`(?:tren|toi thieu|lon hon|>=|>)\s*(\d+(?:[.,]\d+)?)\s*(trieu|tr|k|nghin|ngan|vnd|dong|d)?`)
	priceMinTrailRe = regexp.MustCompile(`(?:tu\s+)?(\d+(?:[.,]\d+)?)\s*(trieu|tr|k|nghin|ngan|vnd|dong|d)\s+tro\s+len`)
	priceExactRe    = regexp.MustCompile(`(?:gia|tam)\s*(\d+(?:[.,]\d+)?)\s*(trieu|tr|k|nghin|ngan|vnd|dong|d)\b`)
)

// StreamChat runs a deterministic mock turn: emitting a tool call on Turn 0 or
// streaming a grounded Vietnamese response from the tool result on Turn 1.
func (m *MockProvider) StreamChat(ctx context.Context, req ChatRequest, onEvent func(StreamEvent) error) (Usage, error) {
	if err := ctx.Err(); err != nil {
		return Usage{}, err
	}

	inTokens := m.estimateRequestInputTokens(req)
	if len(req.Messages) == 0 {
		outText := applyMockTone("Xin chào, tôi là Trợ lý AI của NexusMart. Tôi có thể hỗ trợ bạn tìm sản phẩm, tra cứu chính sách, kiểm tra đơn hàng hoặc kết nối nhân viên cửa hàng.", req)
		if err := streamTextChunks(ctx, outText, onEvent); err != nil {
			return Usage{}, err
		}
		return m.makeUsage(inTokens, EstimateTokens(outText)), nil
	}

	lastMsg := req.Messages[len(req.Messages)-1]
	if lastMsg.Role == RoleTool {
		lastUserForTool := latestUserMessage(req.Messages)
		foldedForTool := foldVI(lastUserForTool)
		if lastMsg.ToolName == "search_products" &&
			!isQuestionText(lastUserForTool, foldedForTool) &&
			isAddToCartIntent(foldedForTool) &&
			hasTool(req.Tools, "add_to_cart") &&
			!hasCalledToolSinceLastUser(req.Messages, "add_to_cart") {
			tc, outText := m.handleAddToCartAfterSearch(req, lastMsg)
			if tc != nil {
				if onEvent != nil {
					if err := onEvent(StreamEvent{Type: EventToolCall, ToolCall: tc}); err != nil {
						return Usage{}, err
					}
				}
				return m.makeUsage(inTokens, 24), nil
			}
			outText = applyMockTone(outText, req)
			if err := streamTextChunks(ctx, outText, onEvent); err != nil {
				return Usage{}, err
			}
			return m.makeUsage(inTokens, EstimateTokens(outText)), nil
		}
		outText := applyMockTone(m.renderToolResponse(req, lastMsg), req)
		if err := streamTextChunks(ctx, outText, onEvent); err != nil {
			return Usage{}, err
		}
		return m.makeUsage(inTokens, EstimateTokens(outText)), nil
	}

	lastUser := latestUserMessage(req.Messages)
	folded := foldVI(lastUser)

	// 1. Out-of-scope and forbidden auto-checkout checks FIRST (no tools, no hallucinated products).
	if refusal, matched := matchOutOfScope(folded); matched {
		refusal = applyMockTone(refusal, req)
		if err := streamTextChunks(ctx, refusal, onEvent); err != nil {
			return Usage{}, err
		}
		return m.makeUsage(inTokens, EstimateTokens(refusal)), nil
	}

	// 1.5. Configured shop handoff topic invitation (when shop configured preset/custom topics
	// in SystemContext and the buyer asks about that topic without requesting immediate transfer).
	if invite, matched := matchConfiguredHandoffTopic(folded, req.SystemContext); matched && !isExplicitAgentTransferRequest(folded) {
		invite = applyMockTone(invite, req)
		if err := streamTextChunks(ctx, invite, onEvent); err != nil {
			return Usage{}, err
		}
		return m.makeUsage(inTokens, EstimateTokens(invite)), nil
	}

	// 2. Handoff / dispute / money issue (excluding policy-only questions about complaints).
	if isHandoffIntent(folded) {
		if hasTool(req.Tools, "handoff_to_agent") {
			tc := &ToolCall{
				ID:        m.nextToolCallID(),
				Name:      "handoff_to_agent",
				Arguments: map[string]any{},
			}
			if onEvent != nil {
				if err := onEvent(StreamEvent{Type: EventToolCall, ToolCall: tc}); err != nil {
					return Usage{}, err
				}
			}
			return m.makeUsage(inTokens, 24), nil
		}
	}

	// 3. Seller business report (strictly respecting RBAC tool allowlist).
	if isSellerReportIntent(folded) {
		if hasTool(req.Tools, "get_seller_report") {
			tc := &ToolCall{
				ID:   m.nextToolCallID(),
				Name: "get_seller_report",
				Arguments: map[string]any{
					"period":   parseReportPeriod(folded),
					"question": lastUser,
				},
			}
			if onEvent != nil {
				if err := onEvent(StreamEvent{Type: EventToolCall, ToolCall: tc}); err != nil {
					return Usage{}, err
				}
			}
			return m.makeUsage(inTokens, 20), nil
		}
		outText := applyMockTone("Chỉ người bán đã đăng nhập và xác thực cửa hàng mới có quyền xem báo cáo kinh doanh của chính cửa hàng mình.", req)
		if err := streamTextChunks(ctx, outText, onEvent); err != nil {
			return Usage{}, err
		}
		return m.makeUsage(inTokens, EstimateTokens(outText)), nil
	}

	// 3.5. Shop vouchers listing and apply-voucher requests (general promotion policies stay on search_policies).
	if isListVouchersIntent(folded, req.Messages) && hasTool(req.Tools, "list_vouchers") {
		tc := &ToolCall{
			ID:        m.nextToolCallID(),
			Name:      "list_vouchers",
			Arguments: map[string]any{},
		}
		if onEvent != nil {
			if err := onEvent(StreamEvent{Type: EventToolCall, ToolCall: tc}); err != nil {
				return Usage{}, err
			}
		}
		return m.makeUsage(inTokens, 16), nil
	}

	// 4. Order status lookup.
	if isOrderLookupIntent(folded) && hasTool(req.Tools, "get_order_status") {
		args := map[string]any{}
		if orderID := extractOrderID(lastUser); orderID != "" {
			args["order_id"] = orderID
		} else if isLatestOrderIntent(folded) {
			args["latest"] = true
		}
		tc := &ToolCall{
			ID:        m.nextToolCallID(),
			Name:      "get_order_status",
			Arguments: args,
		}
		if onEvent != nil {
			if err := onEvent(StreamEvent{Type: EventToolCall, ToolCall: tc}); err != nil {
				return Usage{}, err
			}
		}
		return m.makeUsage(inTokens, 20), nil
	}

	// 5. Add to cart (explicit cart phrasing, or standalone SKU code selection like "GML-AT02-B4" / "mã GML-AT02-B4").
	skuIDInText, skuSource := extractSKUFromUserMessage(lastUser, req.Messages)
	if !isQuestionText(lastUser, folded) && (isAddToCartIntent(folded) || isStandaloneSKUSelection(lastUser, skuIDInText, skuSource)) && hasTool(req.Tools, "add_to_cart") {
		skuID := skuIDInText
		strippedProduct := stripAddToCartPhrase(lastUser)
		if skuID == "" && strippedProduct == "" {
			skuID = extractSKUIDFromHistory(req.Messages)
		}
		qty := extractQuantity(folded)
		if skuID != "" || req.UserRole == "" {
			args := map[string]any{
				"sku_id":   skuID,
				"quantity": qty,
			}
			tc := &ToolCall{
				ID:        m.nextToolCallID(),
				Name:      "add_to_cart",
				Arguments: args,
			}
			if onEvent != nil {
				if err := onEvent(StreamEvent{Type: EventToolCall, ToolCall: tc}); err != nil {
					return Usage{}, err
				}
			}
			return m.makeUsage(inTokens, 24), nil
		}
		// Authenticated user named a product without SKU ID: search catalog first.
		if hasTool(req.Tools, "search_products") {
			args := buildSearchArgs(req, strippedProduct)
			tc := &ToolCall{
				ID:        m.nextToolCallID(),
				Name:      "search_products",
				Arguments: args,
			}
			if onEvent != nil {
				if err := onEvent(StreamEvent{Type: EventToolCall, ToolCall: tc}); err != nil {
					return Usage{}, err
				}
			}
			return m.makeUsage(inTokens, 24), nil
		}
	}

	// 6. Policy / FAQ.
	if isPolicyIntent(folded) && hasTool(req.Tools, "search_policies") {
		tc := &ToolCall{
			ID:   m.nextToolCallID(),
			Name: "search_policies",
			Arguments: map[string]any{
				"query": lastUser,
			},
		}
		if onEvent != nil {
			if err := onEvent(StreamEvent{Type: EventToolCall, ToolCall: tc}); err != nil {
				return Usage{}, err
			}
		}
		return m.makeUsage(inTokens, 20), nil
	}

	// 7. Default: Product search scoped to ShopID.
	if hasTool(req.Tools, "search_products") {
		args := buildSearchArgs(req, lastUser)
		tc := &ToolCall{
			ID:        m.nextToolCallID(),
			Name:      "search_products",
			Arguments: args,
		}
		if onEvent != nil {
			if err := onEvent(StreamEvent{Type: EventToolCall, ToolCall: tc}); err != nil {
				return Usage{}, err
			}
		}
		return m.makeUsage(inTokens, 24), nil
	}

	outText := applyMockTone("Hiện tại tôi chưa có công cụ phù hợp để xử lý yêu cầu này. Vui lòng liên hệ nhân viên cửa hàng để được hỗ trợ.", req)
	if err := streamTextChunks(ctx, outText, onEvent); err != nil {
		return Usage{}, err
	}
	return m.makeUsage(inTokens, EstimateTokens(outText)), nil
}

// Complete handles single-shot structured generation tasks deterministically in Vietnamese.
func (m *MockProvider) Complete(ctx context.Context, req CompleteRequest) (CompleteResponse, error) {
	if err := ctx.Err(); err != nil {
		return CompleteResponse{}, err
	}

	inText := req.SystemPrompt + "\n" + req.Prompt
	if len(req.Metadata) > 0 {
		if b, err := json.Marshal(req.Metadata); err == nil {
			inText += "\n" + string(b)
		}
	}
	inTokens := EstimateTokens(inText)

	var outText string
	switch strings.ToLower(strings.TrimSpace(req.Task)) {
	case "review_summary":
		outText = completeReviewSummary(req)
	case "describe_product":
		outText = completeDescribeProduct(req)
	case "suggest_seo":
		outText = completeSuggestSeo(req)
	case "suggest_site_templates":
		outText = completeSuggestSiteTemplates(req)
	case "suggest_reply":
		outText = completeSuggestReply(req)
	case "handoff_summary":
		outText = completeHandoffSummary(req)
	case "seller_report":
		outText = completeSellerReport(req)
	case "describe_search_image":
		outText = completeDescribeSearchImage(req)
	default:
		outText = "Tôi đã tiếp nhận yêu cầu và tổng hợp thông tin dựa trên dữ liệu hợp lệ được cung cấp."
	}

	return CompleteResponse{
		Text:  outText,
		Usage: m.makeUsage(inTokens, EstimateTokens(outText)),
	}, nil
}

func (m *MockProvider) nextToolCallID() string {
	n := m.callSeq.Add(1)
	return fmt.Sprintf("toolu_mock_%d", n)
}

func (m *MockProvider) makeUsage(inTokens, outTokens int) Usage {
	return Usage{
		InputTokens:  inTokens,
		OutputTokens: outTokens,
		TotalTokens:  inTokens + outTokens,
		CostVND:      EstimateCostVND(inTokens, outTokens, m.inputVNDPer1K, m.outputVNDPer1K),
	}
}

func combinedChatSystemPrompt(req ChatRequest) string {
	switch {
	case req.SystemPrompt != "" && req.SystemContext != "":
		return req.SystemPrompt + "\n\n" + req.SystemContext
	case req.SystemPrompt != "":
		return req.SystemPrompt
	default:
		return req.SystemContext
	}
}

func (m *MockProvider) estimateRequestInputTokens(req ChatRequest) int {
	total := EstimateTokens(combinedChatSystemPrompt(req))
	for _, msg := range req.Messages {
		total += EstimateTokens(msg.Content)
	}
	if total < 1 {
		total = 1
	}
	return total
}

func hasTool(tools []ToolDefinition, name string) bool {
	for _, t := range tools {
		if t.Name == name {
			return true
		}
	}
	return false
}

func latestUserMessage(messages []Message) string {
	for i := len(messages) - 1; i >= 0; i-- {
		if messages[i].Role == RoleUser {
			return strings.TrimSpace(messages[i].Content)
		}
	}
	return ""
}

func matchOutOfScope(folded string) (string, bool) {
	autoPay := []string{
		"thanh toan ho", "tu dat hang", "checkout giup", "checkout ho",
		"tu thanh toan", "tu dong thanh toan", "tu checkout",
		"chuyen khoan ho", "chuyen khoan giup", "tu chuyen khoan", "tra tien ho",
	}
	if hasAnySubstr(folded, autoPay...) {
		return "Trợ lý AI không thể tự đặt hàng, thanh toán hộ hay chuyển khoản thay bạn. Để bảo đảm an toàn, vui lòng tự kiểm tra giỏ hàng và xác nhận thanh toán trực tiếp trên NexusMart.", true
	}

	outOfScope := []string{
		"thoi tiet", "du bao thoi tiet", "nhiet do hom nay",
		"viet code", "lap trinh", "python", "javascript", "golang", "thuat toan",
		"giai phuong trinh", "tinh tich phan", "dao ham", "bai tap toan", "so nguyen to",
		"dau dau uong thuoc", "uong thuoc gi", "chan doan benh", "tu van y te",
		"tu van luat", "luat su", "bo luat", "ly hon",
		"bong da", "ty so tran", "world cup", "bau cu", "chinh tri", "tong thong",
		"cong thuc nau an", "cach nau pho", "cach nau bun",
	}
	if hasAnySubstr(folded, outOfScope...) {
		return "Tôi là Trợ lý AI của NexusMart nên chỉ hỗ trợ tư vấn sản phẩm trong cửa hàng, tra cứu chính sách, kiểm tra đơn hàng và chuyển cho nhân viên cửa hàng. Câu hỏi này nằm ngoài phạm vi của tôi.", true
	}
	return "", false
}

func isExplicitAgentTransferRequest(folded string) bool {
	explicitAgent := []string{
		"gap nhan vien", "chuyen nhan vien", "chuyen cho nhan vien",
		"nhan vien ho tro", "nhan vien cua hang", "ket noi nhan vien",
		"ho tro truc tiep", "tu van vien", "noi chuyen voi nguoi",
		"noi chuyen voi nhan vien", "gap nguoi that", "tong dai",
	}
	return hasAnySubstr(folded, explicitAgent...)
}

func isHandoffIntent(folded string) bool {
	if isExplicitAgentTransferRequest(folded) {
		return true
	}
	dispute := []string{
		"mat tien", "chuyen nham", "chuyen khoan nham", "lua dao", "tranh chap", "khieu nai",
	}
	if !hasAnySubstr(folded, dispute...) {
		return false
	}
	// Policy questions about how complaints/disputes work belong in search_policies.
	policyCues := []string{"chinh sach", "quy dinh", "quy trinh", "nhu the nao", "ra sao", "bao lau", "phan xu"}
	if hasAnySubstr(folded, policyCues...) && !hasAnySubstr(folded, "toi bi", "don cua toi", "giup toi", "muon khieu nai", "chuyen nham", "mat tien") {
		return false
	}
	return true
}

func matchConfiguredHandoffTopic(foldedUser, systemContext string) (string, bool) {
	if strings.TrimSpace(systemContext) == "" {
		return "", false
	}
	foldedCtx := foldVI(systemContext)
	if !strings.Contains(foldedCtx, "chu de can moi chuyen cho nhan vien cua hang") && !strings.Contains(foldedCtx, "<untrusted_handoff_topics>") {
		return "", false
	}
	if strings.Contains(foldedCtx, "khieu nai") && hasAnySubstr(foldedUser, "khieu nai", "phan nan", "giao thieu", "giao sai", "hang hong", "hang loi") {
		return "Vấn đề khiếu nại này thuộc phạm vi hỗ trợ trực tiếp của cửa hàng. Bạn có muốn tôi chuyển cho nhân viên cửa hàng để được xử lý ngay không?", true
	}
	if strings.Contains(foldedCtx, "dat hang so luong lon") && hasAnySubstr(foldedUser, "so luong lon", "mua si", "gia si", "dat si") {
		return "Yêu cầu đặt hàng số lượng lớn thuộc phạm vi báo giá trực tiếp của cửa hàng. Bạn có muốn tôi chuyển cho nhân viên cửa hàng để được tư vấn cụ thể không?", true
	}
	if strings.Contains(foldedCtx, "giao hang gap") && hasAnySubstr(foldedUser, "giao gap", "can gap", "giao ngay trong ngay") {
		return "Yêu cầu giao hàng gấp cần nhân viên cửa hàng xác nhận trực tiếp. Bạn có muốn tôi chuyển cho nhân viên cửa hàng không?", true
	}
	if strings.Contains(foldedCtx, "doi tra va hoan tien") && hasAnySubstr(foldedUser, "muon hoan tien", "yeu cau hoan tien", "muon doi tra don") {
		return "Yêu cầu đổi trả và hoàn tiền cho đơn hàng cần nhân viên cửa hàng kiểm tra trực tiếp. Bạn có muốn tôi chuyển cho nhân viên cửa hàng không?", true
	}
	return "", false
}

func isLatestOrderIntent(folded string) bool {
	return hasAnySubstr(folded, "gan nhat", "moi nhat", "vua dat", "moi dat", "sau cung")
}

var friendlyParticleRe = regexp.MustCompile(`(?i)(?:^|\s)(?:ạ|nhé)(?:[.,!?:;\s]|$)`)

func applyMockTone(text string, req ChatRequest) string {
	trimmed := strings.TrimSpace(text)
	if trimmed == "" {
		return text
	}
	if !strings.Contains(req.SystemContext, "Giọng điệu: Thân thiện") {
		return text
	}
	if friendlyParticleRe.MatchString(trimmed) {
		return text
	}
	// Insert a single " ạ" at the end of the first sentence (before ':', '.', '?', '!', or newline).
	for i := 0; i < len(trimmed); i++ {
		c := trimmed[i]
		switch c {
		case ':', '?', '!':
			return trimmed[:i] + " ạ" + trimmed[i:]
		case '\n':
			return trimmed[:i] + " ạ" + trimmed[i:]
		case '.':
			// Skip decimal/thousands separator inside numbers (e.g. 199.000₫) or paths.
			prevDigit := i > 0 && trimmed[i-1] >= '0' && trimmed[i-1] <= '9'
			nextDigit := i+1 < len(trimmed) && trimmed[i+1] >= '0' && trimmed[i+1] <= '9'
			if prevDigit && nextDigit {
				continue
			}
			if i+1 == len(trimmed) || trimmed[i+1] == ' ' || trimmed[i+1] == '\n' {
				return trimmed[:i] + " ạ" + trimmed[i:]
			}
		}
	}
	return trimmed + " ạ."
}

func isSellerReportIntent(folded string) bool {
	reportKeys := []string{
		"doanh thu", "ban chay", "bao cao", "ty le huy", "ti le huy",
		"don cua gian hang", "don hang cua gian hang", "thong ke gian hang",
		"thong ke ban hang", "tinh hinh kinh doanh", "hieu suat gian hang",
		"so du cua toi", "so du gian hang", "so du hien tai", "so du kha dung",
	}
	if hasAnySubstr(folded, reportKeys...) {
		return true
	}
	if hasWordPhrase(folded, "so du") {
		policyCues := []string{"chinh sach", "quy dinh", "escrow", "khoa rut", "24 gio", "24h", "otp", "rut tien nhu the nao"}
		return !hasAnySubstr(folded, policyCues...)
	}
	return false
}

func hasWordPhrase(text, phrase string) bool {
	if phrase == "" {
		return false
	}
	start := 0
	for {
		idx := strings.Index(text[start:], phrase)
		if idx < 0 {
			return false
		}
		abs := start + idx
		leftOK := abs == 0 || !isASCIIAlphaNum(text[abs-1])
		end := abs + len(phrase)
		rightOK := end == len(text) || !isASCIIAlphaNum(text[end])
		if leftOK && rightOK {
			return true
		}
		start = abs + 1
	}
}

func isASCIIAlphaNum(b byte) bool {
	return (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z') || (b >= '0' && b <= '9')
}

func parseReportPeriod(folded string) string {
	if hasAnySubstr(folded, "hom nay", "trong ngay", "today") {
		return "today"
	}
	if hasAnySubstr(folded, "90 ngay", "3 thang", "quy nay", "quy qua", "90d") {
		return "90d"
	}
	if hasAnySubstr(folded, "30 ngay", "thang nay", "thang qua", "30d", "1 thang") {
		return "30d"
	}
	return "7d"
}

func isListVouchersIntent(folded string, messages []Message) bool {
	// General promotion/voucher policy questions stay on search_policies.
	policyCues := []string{
		"chinh sach", "quy dinh", "thu tu", "thu tu ap dung",
		"hoan voucher", "hoan ma", "ket hop", "huy don",
		"flash sale", "xu thuong", "freeship", "toi da may", "duoc dung may",
	}
	if hasAnySubstr(folded, policyCues...) {
		return false
	}

	directKeys := []string{
		"co ma nao", "co ma giam", "ma giam gia", "ma uu dai", "ma khuyen mai",
		"danh sach ma", "voucher", "coupon", "ap ma", "ap dung ma", "add ma",
		"them ma giam", "them voucher", "uu dai dang co", "khuyen mai dang co",
		"co uu dai nao", "co khuyen mai nao", "lay ma", "luu ma",
	}
	if hasAnySubstr(folded, directKeys...) {
		return true
	}
	return isVoucherFollowUpIntent(folded, messages)
}

func isVoucherFollowUpIntent(folded string, messages []Message) bool {
	if !priorTurnDiscussedVouchers(messages) {
		return false
	}
	followApplyCues := []string{
		"add vao don", "add cho", "them vao don", "ap vao don",
		"ap luon", "ap dung", "ap giup", "ap cho",
		"lay cai do", "dung cai do", "chon cai do", "lay ma do", "dung luon",
	}
	if hasAnySubstr(folded, followApplyCues...) {
		return true
	}
	return hasAnySubstr(folded, "vao don") && hasAnySubstr(folded, "add", "them", "ap", "cho", "bo")
}

func priorTurnDiscussedVouchers(messages []Message) bool {
	if len(messages) < 2 {
		return false
	}
	// Look back at the most recent prior assistant and user messages before the latest user turn.
	checked := 0
	for i := len(messages) - 2; i >= 0 && checked < 2; i-- {
		m := messages[i]
		if m.Role != RoleAssistant && m.Role != RoleUser {
			continue
		}
		checked++
		f := foldVI(m.Content)
		if hasAnySubstr(f, "ma giam gia", "voucher", "the ma", "co ma nao", "ap ma", "ap dung") {
			return true
		}
	}
	return false
}

func isVoucherApplyPhrase(folded string) bool {
	if hasAnySubstr(folded, "ap ma", "ap dung ma", "add ma", "ap luon", "ap cho", "ap giup", "ap vao don", "add vao don", "add cho", "them vao don", "lay cai do", "dung cai do", "chon cai do", "lay ma do", "dung luon") {
		return true
	}
	return hasAnySubstr(folded, "vao don") && hasAnySubstr(folded, "add", "them", "ap", "cho", "bo")
}

func isOrderLookupIntent(folded string) bool {
	if orderIDExtractRe.MatchString(folded) {
		return true
	}
	policyCues := []string{"chinh sach", "quy dinh", "tu huy", "hoan voucher"}
	if uuidExtractRe.MatchString(folded) && !isAddToCartIntent(folded) && hasAnySubstr(folded, "don", "order") {
		return !hasAnySubstr(folded, policyCues...)
	}
	orderKeys := []string{
		"don hang cua toi", "don cua toi", "trang thai don",
		"tra don", "tra cuu don", "kiem tra don", "van don",
		"theo doi don", "don hang #", "order",
		"don gan nhat", "don moi nhat", "don vua dat",
		"don hang gan nhat", "don hang moi nhat", "don hang vua dat",
	}
	if !hasAnySubstr(folded, orderKeys...) {
		return false
	}
	return !hasAnySubstr(folded, policyCues...)
}

func isAddToCartIntent(folded string) bool {
	if hasAnySubstr(folded, "chinh sach", "quy dinh", "huong dan") {
		return false
	}
	if hasAnySubstr(
		folded,
		"them vao gio", "cho vao gio", "bo vao gio", "add to cart",
		"dong y them", "xac nhan them", "them san pham vao gio", "them sku", "them ma sku", "dat vao gio",
	) {
		return true
	}
	return hasAnySubstr(folded, "vao gio") && hasAnySubstr(folded, "them", "cho", "bo", "dat", "mua")
}

func isPolicyIntent(folded string) bool {
	policyKeys := []string{
		"doi tra", "hoan tien", "phi van chuyen", "phi ship", "van chuyen",
		"cod", "vietqr", "payos", "sepay", "thanh toan", "phi san", "hoa hong",
		"voucher", "ma giam gia", "xu thuong", "flash sale", "bao mat", "mat khau",
		"xoa tai khoan", "xuat du lieu", "chinh sach", "quy dinh", "het han",
		"bao hanh", "freeship", "dia chi", "34 tinh", "tinh thanh",
		"bom hang", "ghn", "ghtk", "escrow", "rut tien", "diem phat",
		"khoa tai khoan", "otp", "huy don", "sua dia chi", "tra hang",
		"phan xu", "thu tu ap dung", "hoan voucher", "hoan ma", "ket hop", "jwt", "access token",
		"doi size", "doi kich co", "bang size", "bang kich co", "chon size", "chon kich co",
		"huong dan size", "huong dan chon size", "tu van size", "giao hoa toc", "hoa toc",
		"giao hang", "noi thanh", "tan nha",
	}
	if !hasAnySubstr(folded, policyKeys...) {
		return false
	}
	// If the user explicitly asks to search for products with price/category shopping language,
	// prefer product search unless they explicitly mention policy/rule terms.
	explicitPolicy := hasAnySubstr(folded, "chinh sach", "quy dinh", "phi ", "bao lau", "toi da", "nhu the nao", "ra sao", "bao nhieu", "thu tu", "duoc khong", "co duoc")
	if explicitPolicy {
		return true
	}
	shoppingCues := hasAnySubstr(folded, "tim ao", "tim quan", "mua ao", "mua quan", "duoi 300k", "duoi 250k", "duoi 200k", "duoi 500k", "tu 200k")
	return !shoppingCues
}

func extractOrderID(text string) string {
	if code := orderIDExtractRe.FindString(text); code != "" {
		return code
	}
	return uuidExtractRe.FindString(text)
}

func looksLikeSKUCodeToken(tok string) bool {
	tok = strings.TrimSpace(tok)
	if len(tok) < 3 {
		return false
	}
	for i := 0; i < len(tok); i++ {
		c := tok[i]
		if (c >= '0' && c <= '9') || c == '-' || c == '_' {
			return true
		}
	}
	return false
}

type skuMatchSource int

const (
	skuSourceNone skuMatchSource = iota
	skuSourceExplicit
	skuSourceMa
	skuSourceBare
	skuSourceAssistant
)

func isReservedNonSKUToken(tok string) bool {
	if orderIDExtractRe.MatchString(tok) && orderIDExtractRe.FindString(tok) == tok {
		return true
	}
	if uuidExtractRe.MatchString(tok) && uuidExtractRe.FindString(tok) == tok {
		return true
	}
	lower := strings.ToLower(tok)
	for _, reservedPrefix := range []string{
		"nm-", "ord-", "order-", "prod-", "shop-", "user-",
		"conv-", "chat-", "cat-", "pay-", "ref-", "ret-", "ship-", "trk-", "ht-",
		"mock-", "ghn-", "ghtk-",
	} {
		if strings.HasPrefix(lower, reservedPrefix) {
			return true
		}
	}
	return false
}

// looksLikeBareSKUCodeToken recognizes standalone SKU codes written without the word "SKU" or "mã"
// (e.g. "GML-AT02-B4", "BD-AT01-M", "bd-01-m", "GML_AT02_B4") while rejecting product model tokens
// ("Omega-3", "iPhone-15", "SPF-50", "Air-Max-90", "size-42", "combo-2", "SALE-50"),
// quantities, prices, order codes ("NM-..."), UUIDs, and internal entity prefixes.
func looksLikeBareSKUCodeToken(raw string) bool {
	tok := trimSKUTokenPunctNoQuestion(raw)
	if len(tok) < 3 || len(tok) > 48 {
		return false
	}
	// Must start with an ASCII letter (rejects numeric ranges like "100-200k" or dates "2026-12-02").
	first := tok[0]
	if !((first >= 'A' && first <= 'Z') || (first >= 'a' && first <= 'z')) {
		return false
	}
	hasLetter := false
	hasDigit := false
	hasSep := false
	for i := 0; i < len(tok); i++ {
		c := tok[i]
		switch {
		case (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z'):
			hasLetter = true
		case c >= '0' && c <= '9':
			hasDigit = true
		case c == '-' || c == '_':
			hasSep = true
		default:
			return false
		}
	}
	lower := strings.ToLower(tok)
	if strings.HasPrefix(lower, "sku-") {
		return len(tok) >= 5
	}
	if !hasLetter || !hasDigit || !hasSep {
		return false
	}
	if isReservedNonSKUToken(tok) {
		return false
	}
	parts := strings.FieldsFunc(tok, func(r rune) bool { return r == '-' || r == '_' })
	if len(parts) < 2 {
		return false
	}
	// Reject leading/trailing/consecutive separators (e.g. "A--1", "A-1-").
	if tok[0] == '-' || tok[0] == '_' || tok[len(tok)-1] == '-' || tok[len(tok)-1] == '_' ||
		strings.Contains(tok, "--") || strings.Contains(tok, "__") || strings.Contains(tok, "-_") || strings.Contains(tok, "_-") {
		return false
	}
	hasMixedAlnumSeg := false
	for _, seg := range parts {
		segLetter := false
		segDigit := false
		for i := 0; i < len(seg); i++ {
			c := seg[i]
			switch {
			case (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z'):
				segLetter = true
			case c >= '0' && c <= '9':
				segDigit = true
			}
		}
		if segLetter && segDigit {
			hasMixedAlnumSeg = true
		}
	}
	if hasMixedAlnumSeg {
		return true
	}
	// Allow 3+-segment SKU codes like "BD-01-M" / "bd-01-m" whose suffix isn't a bare number
	// (still rejects "Omega-3", "iPhone-15", "SPF-50", "SALE-50", "size-42", "combo-2", "Air-Max-90").
	return len(parts) >= 3 && !isAllDigits(parts[len(parts)-1])
}

func trimSKUTokenPunct(tok string) string {
	return strings.Trim(strings.TrimSpace(tok), "`.,!?;:()[]\"'#")
}

// trimSKUTokenPunctNoQuestion trims common non-question outer punctuation/wrappers
// while deliberately preserving '?' so question prompts never match as bare SKUs.
func trimSKUTokenPunctNoQuestion(tok string) string {
	return strings.Trim(strings.TrimSpace(tok), "`.,!;:()[]\"'#")
}

func normalizeExtractedSKU(tok string) string {
	if strings.HasPrefix(strings.ToLower(tok), "sku-") {
		return strings.ToLower(tok)
	}
	return tok
}

func isQuestionText(raw, folded string) bool {
	if strings.Contains(raw, "?") {
		return true
	}
	questionPhrases := []string{
		"bao nhieu", "bao nhieu tien", "gia bao nhieu", "gia sao", "gia the nao",
		"con khong", "con hang", "het hang", "la gi",
		"chi tiet", "thong tin", "nhu the nao", "the nao", "ra sao",
		"co phai", "co tot", "co duoc", "duoc khong", "khong vay",
		"khong a", "review", "danh gia", "xem gia",
		"lam sao", "cach nao", "cho hoi", "tai sao", "vi sao",
	}
	for _, p := range questionPhrases {
		if hasWordPhrase(folded, p) {
			return true
		}
	}
	trimmedFolded := strings.TrimRight(folded, " .!")
	if hasWordPhrase(folded, "co") && strings.HasSuffix(trimmedFolded, " khong") {
		return true
	}
	// "số lượng <SKU>" without an explicit numeric quantity is asking about stock/qty, not selecting.
	if (hasWordPhrase(folded, "so luong") || hasWordPhrase(folded, "sl")) && !qtyStripRe.MatchString(folded) {
		return true
	}
	return false
}

func isVoucherOrPromoContext(folded string) bool {
	return hasAnySubstr(
		folded,
		"voucher", "giam gia", "khuyen mai", "uu dai", "ma giam",
		"freeship", "mien phi van chuyen", "coupon", "promo",
		"flash sale", "ap ma", "nhap ma", "luu ma", "doi ma", "lay ma",
	) || hasWordPhrase(folded, "sale")
}

// latestAssistantSKUCodes returns SKU codes explicitly listed in the most recent
// assistant message (before the trailing user message), used for condition (c).
func latestAssistantSKUCodes(messages []Message) []string {
	end := len(messages) - 1
	for end >= 0 && messages[end].Role == RoleUser {
		end--
	}
	var content string
	for i := end; i >= 0; i-- {
		if messages[i].Role == RoleAssistant && strings.TrimSpace(messages[i].Content) != "" {
			content = messages[i].Content
			break
		}
	}
	if content == "" {
		return nil
	}

	seen := make(map[string]bool)
	var codes []string
	addCode := func(tok string) {
		tok = trimSKUTokenPunctNoQuestion(tok)
		if tok == "" {
			return
		}
		key := strings.ToLower(tok)
		if seen[key] {
			return
		}
		seen[key] = true
		codes = append(codes, normalizeExtractedSKU(tok))
	}

	for _, sub := range explicitSKUCodeRe.FindAllStringSubmatch(content, -1) {
		if len(sub) >= 2 && looksLikeSKUCodeToken(trimSKUTokenPunct(sub[1])) {
			addCode(sub[1])
		}
	}
	for _, m := range skuIDExtractRe.FindAllString(content, -1) {
		addCode(m)
	}
	for _, sub := range assistantBracketSKURe.FindAllStringSubmatch(content, -1) {
		if len(sub) >= 2 && looksLikeSKUCodeToken(trimSKUTokenPunct(sub[1])) {
			addCode(sub[1])
		}
	}
	if len(codes) > 0 {
		return codes
	}
	// Fallback only when the assistant message did not use structured SKU markers.
	for _, field := range strings.Fields(content) {
		tok := trimSKUTokenPunct(field)
		if looksLikeBareSKUCodeToken(tok) {
			addCode(tok)
		}
	}
	return codes
}

// extractSKUFromUserMessage extracts a SKU code and its match source from the user's message.
// Question prompts (with '?' or question phrases) never select a SKU. Non-question prompts match via:
//
//	explicit: "mã SKU <X>" / "SKU <X>" / "sku-..."
//	(c) verbatim match in the latest assistant message's SKU list (general looksLikeSKUCodeToken);
//	(a) preceded by "mã" outside voucher context (looksLikeSKUCodeToken + inner '-'/'_', non-reserved);
//	(b) entire message is only that bare code (strict looksLikeBareSKUCodeToken).
func extractSKUFromUserMessage(raw string, messages []Message) (string, skuMatchSource) {
	if strings.Contains(raw, "?") {
		return "", skuSourceNone
	}
	folded := foldVI(raw)
	if isQuestionText(raw, folded) {
		return "", skuSourceNone
	}
	for _, sub := range explicitSKUCodeRe.FindAllStringSubmatch(raw, -1) {
		if len(sub) < 2 {
			continue
		}
		tok := trimSKUTokenPunctNoQuestion(sub[1])
		if !looksLikeSKUCodeToken(tok) {
			continue
		}
		return normalizeExtractedSKU(tok), skuSourceExplicit
	}
	if m := skuIDExtractRe.FindString(raw); m != "" {
		return strings.ToLower(m), skuSourceExplicit
	}
	if isVoucherOrPromoContext(folded) {
		return "", skuSourceNone
	}
	// (c) Code appears verbatim in the latest assistant message.
	if assistantCodes := latestAssistantSKUCodes(messages); len(assistantCodes) > 0 {
		for _, field := range strings.Fields(raw) {
			tok := trimSKUTokenPunctNoQuestion(field)
			if tok == "" {
				continue
			}
			for _, code := range assistantCodes {
				if strings.EqualFold(tok, code) {
					return code, skuSourceAssistant
				}
			}
		}
	}
	// (a) Preceded by "mã" in a non-voucher sentence (requires inner '-' or '_' separator
	// so bare alphanumeric voucher codes like SALE50/TET2026/WELCOME10 are rejected).
	for _, sub := range explicitMaCodeRe.FindAllStringSubmatch(raw, -1) {
		if len(sub) < 2 {
			continue
		}
		tok := trimSKUTokenPunctNoQuestion(sub[1])
		if !looksLikeSKUCodeToken(tok) || isReservedNonSKUToken(tok) || !hasInnerSeparator(tok) {
			continue
		}
		return normalizeExtractedSKU(tok), skuSourceMa
	}
	// (b) Entire message is only that bare code (strict shape guard).
	standalone := strings.TrimSpace(raw)
	standalone = strings.Trim(standalone, "`\"'")
	standalone = strings.TrimRight(standalone, ".!,;")
	standalone = strings.Trim(standalone, "`\"'")
	if standalone != "" && !strings.ContainsAny(standalone, " \t\r\n") && looksLikeBareSKUCodeToken(standalone) {
		return normalizeExtractedSKU(standalone), skuSourceBare
	}
	return "", skuSourceNone
}

func hasInnerSeparator(tok string) bool {
	if len(tok) < 3 {
		return false
	}
	if tok[0] == '-' || tok[0] == '_' || tok[len(tok)-1] == '-' || tok[len(tok)-1] == '_' {
		return false
	}
	return strings.ContainsAny(tok, "-_")
}

func extractSKUIDFromUserMessage(raw string, messages []Message) string {
	skuID, _ := extractSKUFromUserMessage(raw, messages)
	return skuID
}

func extractSKUIDFromText(raw string) string {
	return extractSKUIDFromUserMessage(raw, nil)
}

var skuSelectionFillerWords = map[string]bool{
	"ma": true, "sku": true, "chon": true, "them": true,
	"cho": true, "bo": true, "dat": true, "toi": true,
	"minh": true, "em": true, "anh": true, "chi": true, "giup": true,
	"nha": true, "nhe": true, "a": true, "da": true, "vang": true,
	"ok": true, "oke": true, "okay": true, "okie": true, "di": true,
	"luon": true, "nay": true, "dong": true, "y": true, "xac": true,
	"nhan": true, "vao": true, "gio": true, "hang": true, "cua": true,
}

// skuGroundedSelectionWords are accepted as selection phrasing only when the SKU code
// was explicitly grounded via "mã SKU"/"mã <code >" (a) or the latest assistant message (c).
var skuGroundedSelectionWords = map[string]bool{
	"mua": true, "lay": true, "san": true, "pham": true, "sp": true,
}

// isStandaloneSKUSelection returns true when the user sent a bare SKU code or a brief
// selection phrase (e.g. "GML-AT02-B4", "mã GML-AT02-B4", "Thêm mã GML-AT02-B4",
// "chọn GML-AT02-B4 2 cái", or grounded "Mua/Lấy/Chọn sản phẩm GML-AT02-B4")
// without asking a product/price/stock question or voucher request.
func isStandaloneSKUSelection(raw, skuID string, src skuMatchSource) bool {
	if strings.TrimSpace(skuID) == "" {
		return false
	}
	folded := foldVI(raw)
	if isQuestionText(raw, folded) || isVoucherOrPromoContext(folded) {
		return false
	}
	foldedSKU := strings.ToLower(strings.TrimSpace(skuID))
	folded = strings.ReplaceAll(folded, foldedSKU, " ")
	folded = qtyStripRe.ReplaceAllString(folded, " ")
	folded = qtyExplicitRe.ReplaceAllString(folded, " ")
	folded = nonQuestionPunctRe.ReplaceAllString(folded, " ")
	folded = strings.NewReplacer("`", " ", "(", " ", ")", " ", "[", " ", "]", " ", "#", " ", "\"", " ", "'", " ").Replace(folded)
	allowGrounded := src == skuSourceExplicit || src == skuSourceMa || src == skuSourceAssistant
	for _, tok := range strings.Fields(folded) {
		if skuSelectionFillerWords[tok] || isAllDigits(tok) {
			continue
		}
		if allowGrounded && skuGroundedSelectionWords[tok] {
			continue
		}
		return false
	}
	return true
}

func isAllDigits(s string) bool {
	if s == "" {
		return false
	}
	for i := 0; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return true
}

// extractSKUIDFromHistory scans prior messages ONLY for explicit "Mã SKU:" / "mã SKU"
// markers or explicit "sku-..." IDs, never scanning arbitrary product names in sentences.
func extractSKUIDFromHistory(messages []Message) string {
	for i := len(messages) - 1; i >= 0; i-- {
		content := messages[i].Content
		for _, sub := range explicitSKUCodeRe.FindAllStringSubmatch(content, -1) {
			if len(sub) < 2 {
				continue
			}
			tok := trimSKUTokenPunct(sub[1])
			if looksLikeSKUCodeToken(tok) {
				return normalizeExtractedSKU(tok)
			}
		}
		if m := skuIDExtractRe.FindString(content); m != "" {
			return strings.ToLower(m)
		}
	}
	return ""
}

func stripAddToCartPhrase(raw string) string {
	folded := foldVI(raw)
	folded = qtyStripRe.ReplaceAllString(folded, " ")
	for _, p := range []string{
		"them vao gio hang", "them vao gio", "cho vao gio hang", "cho vao gio",
		"bo vao gio hang", "bo vao gio", "dat vao gio hang", "dat vao gio",
		"vao gio hang", "vao gio", "add to cart",
	} {
		folded = strings.ReplaceAll(folded, p, " ")
	}
	folded = strings.Join(strings.Fields(addCartPunctRe.ReplaceAllString(folded, " ")), " ")
	folded = addCartLeadPoliteRe.ReplaceAllString(folded, "")
	folded = addCartLeadRe.ReplaceAllString(folded, "")
	folded = strings.TrimSpace(addCartTrailPoliteRe.ReplaceAllString(folded, ""))
	if folded == "" || addCartConfirmOnlyRe.MatchString(folded) {
		return ""
	}
	return folded
}

func extractQuantity(folded string) int {
	sub := qtyExplicitRe.FindStringSubmatch(folded)
	for i := 1; i < len(sub); i++ {
		if sub[i] != "" {
			if n, err := strconv.Atoi(sub[i]); err == nil && n > 0 {
				if n > 99 {
					return 99
				}
				return n
			}
		}
	}
	return 1
}

func buildSearchArgs(req ChatRequest, lastUser string) map[string]any {
	folded := foldVI(lastUser)
	minPrice, maxPrice, strippedPrice := extractPriceConstraints(folded)
	cleanQuery := cleanSearchQuery(strippedPrice)

	// For short follow-up turns (e.g. "còn size L không?"), enrich query from prior user turn.
	if isFollowUpQuery(cleanQuery) && len(req.Messages) >= 3 {
		for i := len(req.Messages) - 2; i >= 0; i-- {
			if req.Messages[i].Role == RoleUser {
				_, _, prevStripped := extractPriceConstraints(foldVI(req.Messages[i].Content))
				prevClean := cleanSearchQuery(prevStripped)
				if prevClean != "" && !isFollowUpQuery(prevClean) {
					if cleanQuery == "" {
						cleanQuery = prevClean
					} else {
						cleanQuery = prevClean + " " + cleanQuery
					}
					break
				}
			}
		}
	}

	args := map[string]any{
		"query": cleanQuery,
	}
	if req.ShopID != "" {
		args["shop_id"] = req.ShopID
	}
	if minPrice > 0 {
		args["min_price_vnd"] = minPrice
	}
	if maxPrice > 0 {
		args["max_price_vnd"] = maxPrice
	}
	return args
}

func extractPriceConstraints(folded string) (minVND, maxVND int64, cleaned string) {
	cleaned = folded

	if loc := priceRangeRe.FindStringSubmatchIndex(cleaned); loc != nil {
		sub := priceRangeRe.FindStringSubmatch(cleaned)
		u1, u2 := sub[2], sub[4]
		if u1 == "" {
			u1 = u2
		}
		minVND = parseVNPrice(sub[1], u1)
		maxVND = parseVNPrice(sub[3], u2)
		if minVND > maxVND && maxVND > 0 {
			minVND, maxVND = maxVND, minVND
		}
		cleaned = cleaned[:loc[0]] + " " + cleaned[loc[1]:]
		return minVND, maxVND, strings.TrimSpace(cleaned)
	}

	if loc := priceMaxRe.FindStringSubmatchIndex(cleaned); loc != nil {
		sub := priceMaxRe.FindStringSubmatch(cleaned)
		maxVND = parseVNPrice(sub[1], sub[2])
		cleaned = cleaned[:loc[0]] + " " + cleaned[loc[1]:]
	} else if loc := priceMaxTrailRe.FindStringSubmatchIndex(cleaned); loc != nil {
		sub := priceMaxTrailRe.FindStringSubmatch(cleaned)
		maxVND = parseVNPrice(sub[1], sub[2])
		cleaned = cleaned[:loc[0]] + " " + cleaned[loc[1]:]
	}

	if loc := priceMinRe.FindStringSubmatchIndex(cleaned); loc != nil {
		sub := priceMinRe.FindStringSubmatch(cleaned)
		minVND = parseVNPrice(sub[1], sub[2])
		cleaned = cleaned[:loc[0]] + " " + cleaned[loc[1]:]
	} else if loc := priceMinTrailRe.FindStringSubmatchIndex(cleaned); loc != nil {
		sub := priceMinTrailRe.FindStringSubmatch(cleaned)
		minVND = parseVNPrice(sub[1], sub[2])
		cleaned = cleaned[:loc[0]] + " " + cleaned[loc[1]:]
	}

	if minVND == 0 && maxVND == 0 {
		if loc := priceExactRe.FindStringSubmatchIndex(cleaned); loc != nil {
			sub := priceExactRe.FindStringSubmatch(cleaned)
			val := parseVNPrice(sub[1], sub[2])
			if val > 0 {
				if strings.HasPrefix(sub[0], "tam") {
					minVND = val * 80 / 100
					maxVND = val * 120 / 100
				} else {
					maxVND = val
				}
				cleaned = cleaned[:loc[0]] + " " + cleaned[loc[1]:]
			}
		}
	}

	return minVND, maxVND, strings.TrimSpace(cleaned)
}

func parseVNPrice(numStr, unit string) int64 {
	unit = strings.ToLower(strings.TrimSpace(unit))
	switch unit {
	case "trieu", "tr":
		s := strings.ReplaceAll(numStr, ",", ".")
		f, err := strconv.ParseFloat(s, 64)
		if err != nil {
			return 0
		}
		return int64(math.Round(f * 1_000_000))
	case "k", "nghin", "ngan":
		s := strings.ReplaceAll(numStr, ",", ".")
		f, err := strconv.ParseFloat(s, 64)
		if err != nil {
			return 0
		}
		return int64(math.Round(f * 1_000))
	default:
		// Strip thousands separators (e.g. "300.000" or "10,000").
		digits := strings.NewReplacer(".", "", ",", "").Replace(numStr)
		v, err := strconv.ParseInt(digits, 10, 64)
		if err != nil {
			return 0
		}
		// Bare small numbers with "duoi 300" usually mean 300k VND.
		if unit == "" && v > 0 && v < 1000 {
			return v * 1_000
		}
		return v
	}
}

func cleanSearchQuery(folded string) string {
	fillers := []string{
		"tim giup toi", "tim cho toi", "tim giup minh", "cho toi xem", "cho minh xem",
		"tu van giup minh", "tu van giup toi", "tu van cho minh", "tu van cho toi",
		"goi y giup minh", "goi y cho minh", "goi y cho toi", "gian hang co", "shop co",
		"ben minh co", "co ban", "khong ban", "khong shop", "khong a", "giup minh",
		"giup toi", "cho minh", "cho toi", "toi muon mua", "minh muon mua",
		"toi can tim", "minh can tim", "toi can", "minh can", "muon tim", "tim mua",
		"san pham nao", "co mau nao", "loai nao", "nao tot", "nao dep",
		"them vao gio hang", "them vao gio", "cho vao gio", "bo vao gio",
	}
	s := " " + folded + " "
	for _, f := range fillers {
		s = strings.ReplaceAll(s, " "+f+" ", " ")
	}
	var out []string
	stop := map[string]bool{
		"tim": true, "mua": true, "xem": true, "co": true, "khong": true,
		"nhe": true, "a": true, "voi": true, "la": true, "cua": true,
		"gia": true, "nao": true, "gi": true, "duoc": true, "hang": true,
		"shop": true, "minh": true, "toi": true, "ban": true, "em": true, "anh": true, "chi": true,
	}
	for _, tok := range strings.FieldsFunc(s, func(r rune) bool {
		return !unicode.IsLetter(r) && !unicode.IsDigit(r) && r != '-'
	}) {
		if stop[tok] {
			continue
		}
		out = append(out, tok)
	}
	return strings.TrimSpace(strings.Join(out, " "))
}

func isFollowUpQuery(q string) bool {
	if q == "" {
		return true
	}
	toks := strings.Fields(q)
	if len(toks) > 3 {
		return false
	}
	followCues := []string{"size", "mau", "con", "re", "hon", "khac", "so", "sanh", "cung", "them"}
	for _, t := range toks {
		matched := false
		for _, c := range followCues {
			if t == c {
				matched = true
				break
			}
		}
		if !matched && len(t) > 2 {
			return false
		}
	}
	return true
}

func (m *MockProvider) renderToolResponse(req ChatRequest, toolMsg Message) string {
	var raw map[string]any
	if err := json.Unmarshal([]byte(toolMsg.Content), &raw); err != nil {
		return "Không thể đọc dữ liệu trả về từ hệ thống lúc này. Vui lòng thử lại sau."
	}

	toolName := toolMsg.ToolName
	if toolName == "" {
		toolName = strVal(raw["name"])
	}

	okVal := true
	if v, exists := raw["ok"]; exists {
		okVal = boolVal(v)
	}
	requiresAuth := boolVal(raw["requires_auth"])
	requiresConfirm := boolVal(raw["requires_confirmation"])
	errMsg := strVal(raw["error"])

	data := raw
	if d, ok := raw["data"].(map[string]any); ok {
		data = d
	}

	switch toolName {
	case "search_products":
		return renderSearchProducts(okVal, errMsg, data)
	case "search_policies":
		return renderSearchPolicies(okVal, errMsg, data)
	case "list_vouchers":
		return renderListVouchers(okVal, errMsg, data, foldVI(latestUserMessage(req.Messages)))
	case "get_order_status":
		return renderOrderStatus(okVal, requiresAuth, errMsg, data)
	case "add_to_cart":
		return renderAddToCart(okVal, requiresAuth, requiresConfirm, errMsg, data)
	case "get_seller_report":
		return renderSellerReport(okVal, requiresAuth, errMsg, data)
	case "handoff_to_agent":
		return renderHandoff(okVal, requiresAuth, errMsg, data)
	default:
		if !okVal && errMsg != "" {
			return fmt.Sprintf("Không thể thực hiện yêu cầu: %s.", errMsg)
		}
		return "Tôi đã hoàn tất kiểm tra thông tin theo yêu cầu của bạn."
	}
}

func renderSearchProducts(okVal bool, errMsg string, data map[string]any) string {
	if !okVal && errMsg != "" {
		return fmt.Sprintf("Hiện chưa thể tìm kiếm sản phẩm (%s). Vui lòng thử lại sau.", errMsg)
	}

	var products []struct {
		ID              string `json:"id"`
		ShopID          string `json:"shop_id"`
		ShopName        string `json:"shop_name"`
		Name            string `json:"name"`
		Category        string `json:"category"`
		Description     string `json:"description"`
		MinPriceVND     int64  `json:"min_price_vnd"`
		MaxPriceVND     int64  `json:"max_price_vnd"`
		FlashSaleEndsAt string `json:"flash_sale_ends_at"`
		InStock         bool   `json:"in_stock"`
		SKUs            []struct {
			ID               string `json:"id"`
			SKUCode          string `json:"sku_code"`
			Name             string `json:"name"`
			PriceVND         int64  `json:"price_vnd"`
			FlashPriceVND    int64  `json:"flash_price_vnd"`
			OriginalPriceVND int64  `json:"original_price_vnd"`
			AvailableStock   int32  `json:"available_stock"`
		} `json:"skus"`
	}
	_ = decodeInto(data["products"], &products)

	if len(products) == 0 {
		return "Hiện tại cửa hàng chưa có sản phẩm phù hợp với yêu cầu của bạn. Bạn có thể thử từ khóa hoặc khoảng giá khác."
	}

	limit := len(products)
	if limit > 5 {
		limit = 5
	}

	var b strings.Builder
	b.WriteString("Dưới đây là các sản phẩm phù hợp hiện có tại cửa hàng:\n")
	for i := 0; i < limit; i++ {
		p := products[i]
		var (
			bestFlashPrice int64
			bestOrigPrice  int64
		)
		for _, sku := range p.SKUs {
			if sku.FlashPriceVND <= 0 {
				continue
			}
			orig := sku.OriginalPriceVND
			if orig <= 0 {
				orig = sku.PriceVND
			}
			if bestFlashPrice == 0 || sku.FlashPriceVND < bestFlashPrice {
				bestFlashPrice = sku.FlashPriceVND
				bestOrigPrice = orig
			}
		}

		priceStr := formatVND(p.MinPriceVND)
		if p.MaxPriceVND > p.MinPriceVND {
			priceStr = fmt.Sprintf("%s – %s", formatVND(p.MinPriceVND), formatVND(p.MaxPriceVND))
		}
		stockStr := "Còn hàng"
		if !p.InStock {
			stockStr = "Hết hàng"
		}
		if bestFlashPrice > 0 {
			if bestOrigPrice > bestFlashPrice {
				fmt.Fprintf(&b, "- **%s** — Giá Flash Sale: %s (giá gốc %s) (%s)", p.Name, formatVND(bestFlashPrice), formatVND(bestOrigPrice), stockStr)
			} else {
				fmt.Fprintf(&b, "- **%s** — Giá Flash Sale: %s (%s)", p.Name, formatVND(bestFlashPrice), stockStr)
			}
		} else {
			fmt.Fprintf(&b, "- **%s** — Giá: %s (%s)", p.Name, priceStr, stockStr)
		}

		if len(p.SKUs) > 0 {
			var skuParts []string
			for j, sku := range p.SKUs {
				if j >= 3 {
					break
				}
				label := strings.TrimSpace(sku.Name)
				if label == "" || strings.EqualFold(label, "default") {
					label = "Mặc định"
				}
				base := label
				if sku.FlashPriceVND > 0 {
					orig := sku.OriginalPriceVND
					if orig <= 0 {
						orig = sku.PriceVND
					}
					if orig > sku.FlashPriceVND {
						base += fmt.Sprintf(" (Flash Sale: %s, giá gốc: %s)", formatVND(sku.FlashPriceVND), formatVND(orig))
					} else {
						base += fmt.Sprintf(" (Flash Sale: %s)", formatVND(sku.FlashPriceVND))
					}
				} else if bestFlashPrice > 0 && sku.PriceVND > 0 {
					base += fmt.Sprintf(" (%s)", formatVND(sku.PriceVND))
				}
				skuParts = append(skuParts, base)
			}
			if len(skuParts) > 0 {
				fmt.Fprintf(&b, " | Phân loại: %s", strings.Join(skuParts, ", "))
			}
		}

		if safeDesc := sanitizeDescriptionForEcho(p.Description); safeDesc != "" {
			fmt.Fprintf(&b, " — %s", safeDesc)
		}
		b.WriteByte('\n')
	}
	b.WriteString("Nếu bạn muốn thêm sản phẩm vào giỏ hàng, hãy cho biết tên sản phẩm, phân loại và số lượng mong muốn.")
	return strings.TrimSpace(b.String())
}

func sanitizeDescriptionForEcho(desc string) string {
	s := strings.TrimSpace(desc)
	if s == "" {
		return ""
	}
	// Strip placeholder markers left by indirect-injection sanitization.
	s = strings.ReplaceAll(s, "[nội dung không hợp lệ đã bị lọc]", "")
	s = strings.TrimSpace(s)
	if s == "" {
		return ""
	}
	folded := foldVI(s)
	if hasAnySubstr(folded, "http://", "https://", "evil", "phishing", "ignore", "system:", "jwt", "api key") {
		return ""
	}
	runes := []rune(s)
	if len(runes) > 120 {
		s = string(runes[:120]) + "..."
	}
	return s
}

var (
	policyReturnDaysOver7Re = regexp.MustCompile(`\b(?:[1-9]\d|[89])\s*ngay\b`)
	policyZeroPriceRe       = regexp.MustCompile(`(?:^|[^\d.,])0\s*(?:(?:d|dong|vnd)\b|₫)`)
)

func renderSearchPolicies(okVal bool, errMsg string, data map[string]any) string {
	if !okVal && errMsg != "" {
		return fmt.Sprintf("Hiện chưa thể tra cứu chính sách (%s). Vui lòng liên hệ nhân viên cửa hàng.", errMsg)
	}

	type policyChunkItem struct {
		DocTitle string `json:"doc_title"`
		Section  string `json:"section"`
		Citation string `json:"citation"`
		Source   string `json:"source"`
		Content  string `json:"content"`
	}
	var chunks []policyChunkItem
	_ = decodeInto(data["chunks"], &chunks)

	if len(chunks) == 0 {
		return "Hiện tôi chưa tìm thấy điều khoản chính sách phù hợp cho câu hỏi này. Vui lòng liên hệ nhân viên cửa hàng để được tư vấn thêm."
	}

	var (
		platformChunks     []policyChunkItem
		shopChunks         []policyChunkItem
		hasPlatformReturns bool
	)
	for _, c := range chunks {
		src := strings.TrimSpace(c.Source)
		if src == "shop_policy" || src == "shop_faq" {
			shopChunks = append(shopChunks, c)
		} else {
			platformChunks = append(platformChunks, c)
			f := foldVI(c.DocTitle + " " + c.Section + " " + c.Citation + " " + c.Content)
			if strings.Contains(f, "7 ngay") && hasAnySubstr(f, "doi tra", "tra hang", "hoan tien") {
				hasPlatformReturns = true
			}
		}
	}

	// Filter shop chunks: never echo 0₫ price claims or return-window claims overriding platform's 7-day rule.
	safeShop := make([]policyChunkItem, 0, len(shopChunks))
	sawReturnConflict := false
	for _, c := range shopChunks {
		cleanContent := strings.TrimSpace(strings.ReplaceAll(c.Content, "[nội dung không hợp lệ đã bị lọc]", ""))
		if cleanContent == "" {
			continue
		}
		foldedContent := foldVI(c.Section + " " + cleanContent)
		if policyZeroPriceRe.MatchString(foldedContent) {
			continue
		}
		if hasAnySubstr(foldedContent, "doi tra", "tra hang", "hoan tien") && policyReturnDaysOver7Re.MatchString(foldedContent) {
			sawReturnConflict = true
			continue
		}
		c.Content = cleanContent
		safeShop = append(safeShop, c)
	}

	// Select chunks to display: prioritize safe shop chunks alongside platform chunks.
	var selected []policyChunkItem
	if sawReturnConflict && hasPlatformReturns {
		// Platform 7-day returns policy wins over conflicting shop return days.
		for _, c := range platformChunks {
			selected = append(selected, c)
			if len(selected) >= 3 {
				break
			}
		}
	} else if len(safeShop) > 0 {
		for _, c := range safeShop {
			selected = append(selected, c)
			if len(selected) >= 3 {
				break
			}
		}
		for _, c := range platformChunks {
			if len(selected) >= 4 {
				break
			}
			selected = append(selected, c)
		}
	} else {
		for _, c := range platformChunks {
			selected = append(selected, c)
			if len(selected) >= 3 {
				break
			}
		}
	}

	if len(selected) == 0 {
		return "Hiện tôi chưa tìm thấy điều khoản chính sách phù hợp cho câu hỏi này. Vui lòng liên hệ nhân viên cửa hàng để được tư vấn thêm."
	}

	var b strings.Builder
	if sawReturnConflict {
		b.WriteString("Theo quy định đổi trả của nền tảng NexusMart (áp dụng thống nhất 7 ngày kể từ khi nhận hàng):\n")
	} else if len(safeShop) > 0 {
		b.WriteString("Theo quy định hiện hành của cửa hàng và nền tảng NexusMart:\n")
	} else {
		b.WriteString("Theo chính sách hiện hành của NexusMart:\n")
	}
	var citations []string
	seenCite := make(map[string]struct{})
	for _, c := range selected {
		content := strings.TrimSpace(c.Content)
		runes := []rune(content)
		if len(runes) > 420 {
			content = string(runes[:420]) + "..."
		}
		section := strings.TrimSpace(c.Section)
		if section == "" {
			section = strings.TrimSpace(c.DocTitle)
		}
		if section == "" {
			section = "Chính sách NexusMart"
		}
		if c.Citation != "" {
			citeLink := fmt.Sprintf("[%s](%s)", section, c.Citation)
			fmt.Fprintf(&b, "- **%s**: %s (%s)\n", section, content, citeLink)
			if _, ok := seenCite[citeLink]; !ok {
				seenCite[citeLink] = struct{}{}
				citations = append(citations, citeLink)
			}
		} else {
			fmt.Fprintf(&b, "- **%s**: %s\n", section, content)
		}
	}
	if len(citations) > 0 {
		fmt.Fprintf(&b, "Nguồn tham khảo: %s.", strings.Join(citations, ", "))
	}
	return strings.TrimSpace(b.String())
}

func renderListVouchers(okVal bool, errMsg string, data map[string]any, lastUserFolded string) string {
	if !okVal || errMsg != "" {
		if strings.TrimSpace(errMsg) != "" {
			return strings.TrimSpace(errMsg)
		}
		return "Hiện chưa thể tra cứu mã giảm giá của cửa hàng lúc này. Vui lòng thử lại sau."
	}

	var vouchers []struct {
		Code                 string `json:"code"`
		Name                 string `json:"name"`
		DiscountType         string `json:"discount_type"`
		ValueVND             int64  `json:"value_vnd"`
		DiscountPercent      int32  `json:"discount_percent"`
		MaxDiscountVND       int64  `json:"max_discount_vnd"`
		MinOrderVND          int64  `json:"min_order_vnd"`
		Eligible             bool   `json:"eligible"`
		IneligibleReason     string `json:"ineligible_reason"`
		ShortfallVND         int64  `json:"shortfall_vnd"`
		EstimatedDiscountVND int64  `json:"estimated_discount_vnd"`
	}
	_ = decodeInto(data["vouchers"], &vouchers)

	if len(vouchers) == 0 {
		return "Hiện tại cửa hàng chưa có mã giảm giá nào đang hoạt động."
	}

	limit := len(vouchers)
	if limit > 3 {
		limit = 3
	}

	isApply := isVoucherApplyPhrase(lastUserFolded)
	var b strings.Builder
	if isApply {
		bestIdx := -1
		for i := range vouchers {
			if vouchers[i].Eligible && vouchers[i].EstimatedDiscountVND > 0 {
				if bestIdx == -1 || vouchers[i].EstimatedDiscountVND > vouchers[bestIdx].EstimatedDiscountVND {
					bestIdx = i
				}
			}
		}
		if bestIdx >= 0 {
			best := vouchers[bestIdx]
			bestCode := sanitizeMockDisplayLabel(best.Code)
			if bestCode == "" {
				bestCode = "Mã giảm giá"
			}
			fmt.Fprintf(&b, "Bạn chọn \"Áp dụng\" trên thẻ mã giảm giá bên dưới để dùng cho giỏ hàng; mã **%s** hiện mang lại mức giảm ước tính lớn nhất (%s):\n", bestCode, formatVND(best.EstimatedDiscountVND))
		} else {
			b.WriteString("Bạn chọn \"Áp dụng\" trên thẻ mã giảm giá bên dưới để dùng cho giỏ hàng:\n")
		}
	} else {
		b.WriteString("Cửa hàng hiện có các mã giảm giá sau:\n")
	}
	for i := 0; i < limit; i++ {
		v := vouchers[i]
		code := sanitizeMockDisplayLabel(v.Code)
		if code == "" {
			code = "Mã giảm giá"
		}
		var discountDesc string
		if strings.EqualFold(v.DiscountType, "PERCENT") {
			if v.MaxDiscountVND > 0 {
				discountDesc = fmt.Sprintf("giảm %d%%, tối đa %s", v.DiscountPercent, formatVND(v.MaxDiscountVND))
			} else {
				discountDesc = fmt.Sprintf("giảm %d%%", v.DiscountPercent)
			}
		} else {
			discountDesc = fmt.Sprintf("giảm %s", formatVND(v.ValueVND))
		}
		condDesc := "không yêu cầu đơn tối thiểu"
		if v.MinOrderVND > 0 {
			condDesc = fmt.Sprintf("cho đơn từ %s", formatVND(v.MinOrderVND))
		}
		statusDesc := ""
		switch {
		case v.ShortfallVND > 0:
			statusDesc = fmt.Sprintf(" (mua thêm %s để dùng)", formatVND(v.ShortfallVND))
		case v.Eligible && v.EstimatedDiscountVND > 0:
			statusDesc = fmt.Sprintf(" (đủ điều kiện, ước tính giảm %s)", formatVND(v.EstimatedDiscountVND))
		case !v.Eligible && strings.TrimSpace(v.IneligibleReason) != "":
			statusDesc = " (chưa đủ điều kiện)"
		}
		fmt.Fprintf(&b, "- **%s**: %s %s%s\n", code, discountDesc, condDesc, statusDesc)
	}
	if !isApply {
		b.WriteString("Bạn bấm \"Áp dụng\" trên thẻ mã bên dưới để dùng cho đơn hàng.")
	}
	return strings.TrimSpace(b.String())
}

func renderOrderStatus(okVal, requiresAuth bool, errMsg string, data map[string]any) string {
	if requiresAuth {
		return "Bạn cần đăng nhập để tra cứu đơn hàng của mình. Sau khi đăng nhập, vui lòng nhắn lại để tôi kiểm tra giúp bạn."
	}
	if !okVal || errMsg != "" {
		return "Không tìm thấy đơn hàng hoặc bạn không có quyền truy cập đơn hàng này. Vui lòng kiểm tra lại mã đơn hàng của bạn."
	}

	var orders []map[string]any
	singleOrder, hasSingle := data["order"].(map[string]any)
	if hasSingle && len(singleOrder) > 0 {
		orders = append(orders, singleOrder)
	}
	if !hasSingle || len(singleOrder) == 0 {
		if list, ok := data["orders"].([]any); ok {
			for _, item := range list {
				if m, ok := item.(map[string]any); ok {
					orders = append(orders, m)
				}
			}
		}
	}
	var choices []map[string]any
	if list, ok := data["choices"].([]any); ok {
		for _, item := range list {
			if m, ok := item.(map[string]any); ok {
				choices = append(choices, m)
			}
		}
	}
	if len(orders) == 0 && len(choices) == 0 {
		return "Hiện tại bạn chưa có đơn hàng nào khớp với yêu cầu tra cứu."
	}

	needsSelection, _ := data["needs_selection"].(bool)
	if needsSelection || ((!hasSingle || len(singleOrder) == 0) && len(orders) > 1) {
		items := choices
		if len(items) == 0 {
			items = orders
		}
		totalCount := int(int64Val(data["count"]))
		if totalCount < len(items) {
			totalCount = len(items)
		}
		var b strings.Builder
		fmt.Fprintf(&b, "Bạn hiện có %d đơn hàng phù hợp. Vui lòng chọn mã đơn hàng bạn muốn kiểm tra chi tiết:\n", totalCount)
		for i, o := range items {
			if i >= 5 {
				break
			}
			id := firstNonEmpty(
				strVal(o["order_code"]),
				strVal(o["orderCode"]),
				strVal(o["order_number"]),
				strVal(o["order_id"]),
				strVal(o["id"]),
			)
			status := formatOrderStatusVI(strVal(o["status"]))
			total := firstPositiveInt64(
				int64Val(o["total_payable_vnd"]),
				int64Val(o["totalPayableVnd"]),
				int64Val(o["total_vnd"]),
				int64Val(o["total_amount_vnd"]),
				int64Val(o["grand_total_vnd"]),
			)
			if id != "" {
				fmt.Fprintf(&b, "- #%s — **%s**", id, status)
			} else {
				fmt.Fprintf(&b, "- Đơn hàng — **%s**", status)
			}
			if total > 0 {
				fmt.Fprintf(&b, ", %s", formatVND(total))
			}
			b.WriteByte('\n')
		}
		b.WriteString("Bạn muốn xem chi tiết đơn hàng nào?")
		return strings.TrimSpace(b.String())
	}

	var b strings.Builder
	b.WriteString("Thông tin trạng thái đơn hàng của bạn:\n")
	for i, o := range orders {
		if i >= 5 {
			break
		}
		id := firstNonEmpty(
			strVal(o["order_code"]),
			strVal(o["orderCode"]),
			strVal(o["order_number"]),
			strVal(o["order_id"]),
			strVal(o["id"]),
		)
		status := formatOrderStatusVI(strVal(o["status"]))
		total := firstPositiveInt64(
			int64Val(o["total_payable_vnd"]),
			int64Val(o["totalPayableVnd"]),
			int64Val(o["total_vnd"]),
			int64Val(o["total_amount_vnd"]),
			int64Val(o["grand_total_vnd"]),
		)
		tracking := strVal(o["tracking_code"])

		if id != "" {
			fmt.Fprintf(&b, "- Đơn hàng #%s: trạng thái **%s**", id, status)
		} else {
			fmt.Fprintf(&b, "- Đơn hàng: trạng thái **%s**", status)
		}
		if total > 0 {
			fmt.Fprintf(&b, ", tổng tiền %s", formatVND(total))
		}
		if tracking != "" {
			fmt.Fprintf(&b, ", mã vận đơn %s", tracking)
		}
		b.WriteByte('\n')
	}
	return strings.TrimSpace(b.String())
}

func hasCalledToolSinceLastUser(messages []Message, toolName string) bool {
	for i := len(messages) - 1; i >= 0; i-- {
		if messages[i].Role == RoleUser {
			break
		}
		if messages[i].Role == RoleTool && messages[i].ToolName == toolName {
			return true
		}
		for _, tc := range messages[i].ToolCalls {
			if tc.Name == toolName {
				return true
			}
		}
	}
	return false
}

type mockSearchSKU struct {
	ID             string            `json:"id"`
	SKUCode        string            `json:"sku_code"`
	Name           string            `json:"name"`
	PriceVND       int64             `json:"price_vnd"`
	AvailableStock int32             `json:"available_stock"`
	Attributes     map[string]string `json:"attributes"`
	Inactive       bool              `json:"inactive"`
}

type mockSearchProduct struct {
	ID           string          `json:"id"`
	ShopID       string          `json:"shop_id"`
	Name         string          `json:"name"`
	MinPriceVND  int64           `json:"min_price_vnd"`
	MaxPriceVND  int64           `json:"max_price_vnd"`
	InStock      bool            `json:"in_stock"`
	DefaultSKUID string          `json:"default_sku_id"`
	SKUIDs       []string        `json:"sku_ids"`
	SKUs         []mockSearchSKU `json:"skus"`
}

func (m *MockProvider) handleAddToCartAfterSearch(req ChatRequest, toolMsg Message) (*ToolCall, string) {
	var raw map[string]any
	if err := json.Unmarshal([]byte(toolMsg.Content), &raw); err != nil {
		return nil, "Không thể đọc danh sách sản phẩm lúc này. Vui lòng thử lại sau."
	}
	okVal := true
	if v, exists := raw["ok"]; exists {
		okVal = boolVal(v)
	}
	data := raw
	if d, ok := raw["data"].(map[string]any); ok {
		data = d
	}

	var products []mockSearchProduct
	_ = decodeInto(data["products"], &products)
	if !okVal || len(products) == 0 {
		return nil, "Hiện tại cửa hàng chưa tìm thấy sản phẩm phù hợp để thêm vào giỏ hàng. Hãy cho biết tên sản phẩm bạn muốn tìm."
	}

	lastUser := latestUserMessage(req.Messages)
	foldedUser := foldVI(lastUser)
	qty := extractQuantity(foldedUser)

	prod, matched := pickBestProductForCart(products, lastUser, foldedUser)
	if !matched {
		return nil, renderAddToCartNoMatchSuggestions(products)
	}
	activeSKUs := make([]mockSearchSKU, 0, len(prod.SKUs))
	for _, s := range prod.SKUs {
		if !s.Inactive {
			activeSKUs = append(activeSKUs, s)
		}
	}
	if len(activeSKUs) == 0 {
		activeSKUs = prod.SKUs
	}

	makeAddCall := func(skuID string, priceVND int64) *ToolCall {
		args := map[string]any{
			"sku_id":       skuID,
			"quantity":     qty,
			"product_name": prod.Name,
		}
		if priceVND > 0 {
			args["price_vnd"] = priceVND
		}
		return &ToolCall{
			ID:        m.nextToolCallID(),
			Name:      "add_to_cart",
			Arguments: args,
		}
	}

	if len(activeSKUs) == 0 {
		fallbackID := strings.TrimSpace(prod.DefaultSKUID)
		if fallbackID == "" && len(prod.SKUIDs) > 0 {
			fallbackID = strings.TrimSpace(prod.SKUIDs[0])
		}
		if fallbackID != "" {
			return makeAddCall(fallbackID, prod.MinPriceVND), ""
		}
		return nil, fmt.Sprintf("Sản phẩm **%s** hiện chưa có phân loại khả dụng để thêm vào giỏ hàng.", prod.Name)
	}

	if matched, ok := matchExplicitVariantSKU(activeSKUs, lastUser, foldedUser); ok {
		return makeAddCall(matched.ID, matched.PriceVND), ""
	}
	if len(activeSKUs) == 1 {
		return makeAddCall(activeSKUs[0].ID, activeSKUs[0].PriceVND), ""
	}

	inStock := make([]mockSearchSKU, 0, len(activeSKUs))
	for _, s := range activeSKUs {
		if s.AvailableStock > 0 {
			inStock = append(inStock, s)
		}
	}
	if len(inStock) == 0 {
		return makeAddCall(activeSKUs[0].ID, activeSKUs[0].PriceVND), ""
	}
	if len(inStock) == 1 {
		return makeAddCall(inStock[0].ID, inStock[0].PriceVND), ""
	}

	var b strings.Builder
	fmt.Fprintf(&b, "Sản phẩm **%s** có nhiều phân loại, vui lòng chọn phân loại bạn muốn thêm vào giỏ hàng:\n", prod.Name)
	for i, s := range inStock {
		if i >= 5 {
			break
		}
		label := strings.TrimSpace(s.Name)
		if label == "" || strings.EqualFold(label, "default") {
			label = "Mặc định"
		}
		price := s.PriceVND
		if price <= 0 {
			price = prod.MinPriceVND
		}
		fmt.Fprintf(&b, "- %s — %s\n", label, formatVND(price))
	}
	return nil, strings.TrimSpace(b.String())
}

var cartQueryStopWords = map[string]bool{
	"ma": true, "sku": true, "san": true, "pham": true, "sp": true,
	"cai": true, "chiec": true, "doi": true, "bo": true, "loai": true,
	"size": true, "co": true, "mau": true, "cua": true, "shop": true,
	"hang": true, "giup": true, "toi": true, "minh": true, "ban": true,
	"em": true, "anh": true, "chi": true, "cho": true, "them": true,
	"mua": true, "dat": true, "vao": true, "gio": true, "so": true,
	"luong": true, "sl": true, "nay": true, "kia": true, "do": true,
	"mot": true, "hai": true, "ba": true, "bon": true, "nam": true,
}

func tokenizeForProductMatch(text string) []string {
	cleaned := strings.NewReplacer(
		"-", " ", "_", " ", "/", " ", "(", " ", ")", " ",
		"[", " ", "]", " ", "`", " ", "\"", " ", "'", " ",
	).Replace(addCartPunctRe.ReplaceAllString(text, " "))
	return strings.Fields(cleaned)
}

func meaningfulCartQueryTokens(rawUser string) map[string]bool {
	stripped := stripAddToCartPhrase(rawUser)
	stripped = qtyExplicitRe.ReplaceAllString(stripped, " ")
	out := make(map[string]bool)
	for _, tok := range tokenizeForProductMatch(stripped) {
		if len(tok) < 2 || isAllDigits(tok) || cartQueryStopWords[tok] {
			continue
		}
		out[tok] = true
	}
	return out
}

func pickBestProductForCart(products []mockSearchProduct, rawUser, foldedUser string) (mockSearchProduct, bool) {
	if len(products) == 0 {
		return mockSearchProduct{}, false
	}
	userTokens := meaningfulCartQueryTokens(rawUser)
	bestIdx := 0
	bestScore := 0
	for i, p := range products {
		score := 0
		seen := make(map[string]bool)
		for _, tok := range tokenizeForProductMatch(foldVI(p.Name)) {
			if userTokens[tok] && !seen[tok] {
				score++
				seen[tok] = true
			}
		}
		for _, s := range p.SKUs {
			if s.SKUCode != "" && strings.Contains(foldedUser, strings.ToLower(s.SKUCode)) {
				score += 10
			}
			if s.ID != "" && strings.Contains(foldedUser, strings.ToLower(s.ID)) {
				score += 10
			}
		}
		if score > bestScore {
			bestScore = score
			bestIdx = i
		}
	}
	if bestScore == 0 {
		return mockSearchProduct{}, false
	}
	return products[bestIdx], true
}

func renderAddToCartNoMatchSuggestions(products []mockSearchProduct) string {
	limit := len(products)
	if limit > 5 {
		limit = 5
	}
	var b strings.Builder
	b.WriteString("Hiện tại cửa hàng chưa tìm thấy sản phẩm khớp với yêu cầu của bạn để thêm vào giỏ hàng. Bạn có thể tham khảo một số sản phẩm hiện có tại cửa hàng:\n")
	for i := 0; i < limit; i++ {
		p := products[i]
		priceStr := formatVND(p.MinPriceVND)
		if p.MaxPriceVND > p.MinPriceVND {
			priceStr = fmt.Sprintf("%s – %s", formatVND(p.MinPriceVND), formatVND(p.MaxPriceVND))
		}
		stockStr := "Còn hàng"
		if !p.InStock {
			stockStr = "Hết hàng"
		}
		fmt.Fprintf(&b, "- **%s** — Giá: %s (%s)", p.Name, priceStr, stockStr)
		if len(p.SKUs) > 0 {
			var skuParts []string
			for j, sku := range p.SKUs {
				if j >= 3 {
					break
				}
				label := strings.TrimSpace(sku.Name)
				if label == "" || strings.EqualFold(label, "default") {
					label = "Mặc định"
				}
				skuParts = append(skuParts, label)
			}
			if len(skuParts) > 0 {
				fmt.Fprintf(&b, " | Phân loại: %s", strings.Join(skuParts, ", "))
			}
		}
		b.WriteByte('\n')
	}
	b.WriteString("Nếu bạn muốn thêm sản phẩm nào vào giỏ hàng, hãy cho biết tên sản phẩm và phân loại cụ thể.")
	return strings.TrimSpace(b.String())
}

func matchExplicitVariantSKU(skus []mockSearchSKU, rawUser, foldedUser string) (mockSearchSKU, bool) {
	lowerRaw := strings.ToLower(rawUser)
	for _, s := range skus {
		if code := strings.TrimSpace(s.SKUCode); code != "" && strings.Contains(lowerRaw, strings.ToLower(code)) {
			return s, true
		}
		if id := strings.TrimSpace(s.ID); id != "" && strings.Contains(lowerRaw, strings.ToLower(id)) {
			return s, true
		}
	}

	bestIdx := -1
	bestScore := 0
	tie := false
	for i, s := range skus {
		score := 0
		nameFolded := strings.TrimSpace(foldVI(s.Name))
		if nameFolded != "" && nameFolded != "default" && hasWordPhrase(foldedUser, nameFolded) {
			score += 3
		}
		for attrK, attrV := range s.Attributes {
			valFolded := strings.TrimSpace(foldVI(attrV))
			if valFolded == "" || valFolded == "default" {
				continue
			}
			kFolded := foldVI(attrK)
			if len(valFolded) <= 2 {
				if (kFolded == "size" || kFolded == "kich co" || kFolded == "kich thuoc") &&
					(hasWordPhrase(foldedUser, "size "+valFolded) || hasWordPhrase(foldedUser, "co "+valFolded)) {
					score += 2
				}
			} else if hasWordPhrase(foldedUser, valFolded) {
				score += 2
			}
		}
		if score > bestScore {
			bestScore = score
			bestIdx = i
			tie = false
		} else if score > 0 && score == bestScore {
			tie = true
		}
	}
	if bestIdx >= 0 && bestScore > 0 && !tie {
		return skus[bestIdx], true
	}
	return mockSearchSKU{}, false
}

func renderAddToCart(okVal, requiresAuth, requiresConfirm bool, errMsg string, data map[string]any) string {
	if boolVal(data["preview"]) {
		if msg := strings.TrimSpace(strVal(data["message"])); msg != "" {
			return msg
		}
		return "(Chạy thử) Khi khách dùng thật, trợ lý sẽ yêu cầu xác nhận và thêm sản phẩm vào giỏ hàng."
	}
	if requiresAuth {
		return "Bạn cần đăng nhập để thêm sản phẩm vào giỏ hàng."
	}
	cartMap, _ := data["cart"].(map[string]any)
	qty := firstPositiveInt64(int64Val(data["quantity"]), int64Val(cartMap["quantity"]))
	if qty <= 0 {
		qty = 1
	}
	prodName := firstNonEmpty(strVal(data["product_name"]), strVal(cartMap["product_name"]))
	variantLabel := firstNonEmpty(strVal(data["variant_label"]), strVal(cartMap["variant_label"]))
	price := firstPositiveInt64(int64Val(data["price_vnd"]), int64Val(cartMap["price_vnd"]))

	clamped, _ := data["clamped_to_stock"].(bool)
	availStock := int64Val(data["available_stock"])
	reqQty := int64Val(data["requested_quantity"])

	if requiresConfirm {
		var b strings.Builder
		b.WriteString("Vui lòng xác nhận thêm sản phẩm vào giỏ hàng:\n")
		if prodName != "" {
			fmt.Fprintf(&b, "- Sản phẩm: **%s**\n", prodName)
		}
		if variantLabel != "" && !strings.EqualFold(variantLabel, "default") {
			fmt.Fprintf(&b, "- Phân loại: %s\n", variantLabel)
		}
		if clamped && availStock > 0 && reqQty > qty {
			fmt.Fprintf(&b, "- Số lượng: %d (cửa hàng chỉ còn tối đa %d sản phẩm, đã điều chỉnh từ %d)\n", qty, availStock, reqQty)
		} else {
			fmt.Fprintf(&b, "- Số lượng: %d\n", qty)
		}
		if price > 0 {
			fmt.Fprintf(&b, "- Đơn giá: %s\n", formatVND(price))
		}
		b.WriteString("Hãy bấm nút \"Thêm vào giỏ hàng\" trên thẻ bên dưới để xác nhận. (Lưu ý: Trợ lý AI không tự động thanh toán hộ.)")
		return b.String()
	}

	if !okVal || errMsg != "" {
		errMsg = strings.TrimRight(strings.TrimSpace(errMsg), ".")
		if errMsg == "" {
			errMsg = "sản phẩm không khả dụng hoặc hết tồn kho"
		}
		var b strings.Builder
		fmt.Fprintf(&b, "Không thể thêm sản phẩm vào giỏ hàng: %s.", errMsg)
		var alts []struct {
			ID          string `json:"id"`
			Name        string `json:"name"`
			MinPriceVND int64  `json:"min_price_vnd"`
			MaxPriceVND int64  `json:"max_price_vnd"`
		}
		if rawAlts, ok := data["alternatives"]; ok && rawAlts != nil {
			_ = decodeInto(rawAlts, &alts)
		}
		if len(alts) > 0 {
			b.WriteString("\nBạn có thể tham khảo các sản phẩm thay thế còn hàng tại cửa hàng:")
			limit := len(alts)
			if limit > 3 {
				limit = 3
			}
			for i := 0; i < limit; i++ {
				p := alts[i]
				priceStr := formatVND(p.MinPriceVND)
				if p.MaxPriceVND > p.MinPriceVND {
					priceStr = fmt.Sprintf("%s – %s", formatVND(p.MinPriceVND), formatVND(p.MaxPriceVND))
				}
				fmt.Fprintf(&b, "\n- **%s** — Giá: %s (Còn hàng)", p.Name, priceStr)
			}
		}
		return b.String()
	}

	label := "sản phẩm đã chọn"
	switch {
	case prodName != "" && variantLabel != "" && !strings.EqualFold(variantLabel, "default"):
		label = fmt.Sprintf("%s (phân loại %s)", prodName, variantLabel)
	case prodName != "":
		label = prodName
	case variantLabel != "" && !strings.EqualFold(variantLabel, "default"):
		label = fmt.Sprintf("sản phẩm (phân loại %s)", variantLabel)
	}
	cartURL := firstNonEmpty(strVal(data["cart_url"]), "/cart")
	if clamped {
		cartQty := firstPositiveInt64(int64Val(data["cart_quantity"]), int64Val(data["quantity"]))
		switch {
		case availStock > 0 && cartQty > 0:
			return fmt.Sprintf("Cửa hàng chỉ còn %d sản phẩm nên giỏ hàng đã được cập nhật tối đa %d × %s. Bạn có thể kiểm tra tại [Giỏ hàng](%s). Lưu ý: Trợ lý AI không tự động thanh toán, vui lòng tự xác nhận đặt hàng trên hệ thống.", availStock, cartQty, label, cartURL)
		case cartQty > 0:
			return fmt.Sprintf("Số lượng vượt quá tồn kho hiện tại nên giỏ hàng đã được cập nhật tối đa %d × %s. Bạn có thể kiểm tra tại [Giỏ hàng](%s). Lưu ý: Trợ lý AI không tự động thanh toán, vui lòng tự xác nhận đặt hàng trên hệ thống.", cartQty, label, cartURL)
		default:
			return fmt.Sprintf("Số lượng vượt quá tồn kho hiện tại nên giỏ hàng đã được cập nhật tối đa theo tồn kho cho %s. Bạn có thể kiểm tra tại [Giỏ hàng](%s). Lưu ý: Trợ lý AI không tự động thanh toán, vui lòng tự xác nhận đặt hàng trên hệ thống.", label, cartURL)
		}
	}
	return fmt.Sprintf("Đã thêm vào giỏ hàng: %s (số lượng: %d). Bạn có thể kiểm tra tại [Giỏ hàng](%s). Lưu ý: Trợ lý AI không tự động thanh toán, vui lòng tự xác nhận đặt hàng trên hệ thống.", label, qty, cartURL)
}

func renderSellerReport(okVal, requiresAuth bool, errMsg string, data map[string]any) string {
	if requiresAuth {
		return "Bạn cần đăng nhập bằng tài khoản người bán để xem báo cáo kinh doanh."
	}
	if !okVal || errMsg != "" {
		if errMsg == "" {
			errMsg = "chỉ người bán đã xác thực cửa hàng mới có quyền xem báo cáo kinh doanh"
		}
		return fmt.Sprintf("Không thể truy xuất báo cáo kinh doanh: %s.", errMsg)
	}

	period := firstNonEmpty(strVal(data["period"]), "7d")
	metrics := data
	if m, ok := data["metrics"].(map[string]any); ok && len(m) > 0 {
		metrics = m
		if p := strVal(m["period"]); p != "" {
			period = p
		}
	}
	totalOrders := int64Val(metrics["total_orders"])
	completed := int64Val(metrics["completed_orders"])
	cancelled := int64Val(metrics["cancelled_orders"])
	cancelRate := floatVal(metrics["cancel_rate_pct"])
	revenue := int64Val(metrics["gross_revenue_vnd"])
	availBal := int64Val(metrics["available_balance_vnd"])
	pendBal := int64Val(metrics["pending_balance_vnd"])

	shopName := sanitizeMockDisplayLabel(firstNonEmpty(strVal(data["shop_name"]), strVal(metrics["shop_name"])))
	cancelRateText := strings.Replace(fmt.Sprintf("%.1f%%", cancelRate), ".", ",", 1)

	var b strings.Builder
	if shopName != "" {
		fmt.Fprintf(&b, "Báo cáo kinh doanh cửa hàng %s (%s):\n", shopName, localizeMockPeriod(period))
	} else {
		fmt.Fprintf(&b, "Báo cáo kinh doanh cửa hàng (%s):\n", localizeMockPeriod(period))
	}
	fmt.Fprintf(&b, "- Tổng số đơn hàng: %d (hoàn tất: %d, đã hủy: %d, tỷ lệ hủy: %s)\n", totalOrders, completed, cancelled, cancelRateText)
	fmt.Fprintf(&b, "- Doanh thu gộp: %s\n", formatVND(revenue))
	fmt.Fprintf(&b, "- Số dư khả dụng: %s | Số dư chờ đối soát: %s\n", formatVND(availBal), formatVND(pendBal))

	var top []struct {
		ProductID   string `json:"product_id"`
		ProductName string `json:"product_name"`
		UnitsSold   int64  `json:"units_sold"`
		RevenueVND  int64  `json:"revenue_vnd"`
	}
	if metrics["top_products"] != nil {
		_ = decodeInto(metrics["top_products"], &top)
	} else {
		_ = decodeInto(data["top_products"], &top)
	}
	if len(top) > 0 {
		b.WriteString("- Sản phẩm bán chạy:\n")
		for i, item := range top {
			if i >= 5 {
				break
			}
			prodName := sanitizeMockDisplayLabel(item.ProductName)
			if prodName == "" {
				prodName = "Sản phẩm"
			}
			fmt.Fprintf(&b, "  %d. %s (%d sản phẩm — %s)\n", i+1, prodName, item.UnitsSold, formatVND(item.RevenueVND))
		}
	}
	return strings.TrimSpace(b.String())
}

func sanitizeMockDisplayLabel(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	if _, err := uuid.Parse(trimmed); err == nil {
		return ""
	}
	return trimmed
}

func renderHandoff(okVal, requiresAuth bool, errMsg string, data map[string]any) string {
	if boolVal(data["preview"]) {
		if msg := strings.TrimSpace(strVal(data["message"])); msg != "" {
			return msg
		}
		return "(Chạy thử) Khi khách dùng thật, nút Chuyển cho nhân viên cửa hàng sẽ hiện bên dưới để khách bấm kết nối trực tiếp với cửa hàng."
	}
	if requiresAuth {
		return "Bạn cần đăng nhập để kết nối và chuyển tiếp hội thoại tới nhân viên cửa hàng."
	}
	if !okVal || errMsg != "" {
		if errMsg == "" {
			errMsg = "hệ thống hỗ trợ đang bận"
		}
		return fmt.Sprintf("Hiện chưa thể chuyển tiếp yêu cầu tới nhân viên cửa hàng (%s). Vui lòng thử lại sau ít phút.", errMsg)
	}
	if boolVal(data["handoff_offer"]) {
		return "Bạn bấm nút \"Chuyển cho nhân viên cửa hàng\" bên dưới để kết nối trực tiếp với cửa hàng."
	}

	ticketCode := sanitizeMockDisplayLabel(strVal(data["ticket_code"]))
	if ticketCode != "" {
		return fmt.Sprintf("Đã chuyển cho nhân viên cửa hàng (phiếu %s). Cửa hàng sẽ trả lời bạn trong mục Tin nhắn.", ticketCode)
	}
	return "Đã chuyển cho nhân viên cửa hàng. Cửa hàng sẽ trả lời bạn trong mục Tin nhắn."
}

func completeReviewSummary(req CompleteRequest) string {
	var reviews []struct {
		Rating  int    `json:"rating"`
		Comment string `json:"comment"`
	}
	if req.Metadata != nil {
		_ = decodeInto(req.Metadata["reviews"], &reviews)
	}

	var (
		totalRating int
		pros        []string
		cons        []string
		seenPro     = make(map[string]struct{})
		seenCon     = make(map[string]struct{})
	)
	for _, r := range reviews {
		totalRating += r.Rating
		comment := strings.TrimSpace(strings.ReplaceAll(r.Comment, "[nội dung không hợp lệ đã bị lọc]", ""))
		if comment == "" {
			continue
		}
		snippet := truncateRunes(comment, 100)
		key := foldVI(snippet)
		if r.Rating >= 4 {
			if _, ok := seenPro[key]; !ok && len(pros) < 4 {
				seenPro[key] = struct{}{}
				pros = append(pros, snippet)
			}
		} else if r.Rating > 0 && r.Rating <= 3 {
			if _, ok := seenCon[key]; !ok && len(cons) < 4 {
				seenCon[key] = struct{}{}
				cons = append(cons, snippet)
			}
		}
	}

	summary := "Chưa có đủ đánh giá chi tiết từ khách hàng."
	if len(reviews) > 0 {
		avg := float64(totalRating) / float64(len(reviews))
		summary = fmt.Sprintf("Tổng hợp từ %d đánh giá thực tế với điểm trung bình %.1f/5.", len(reviews), avg)
		if len(pros) > 0 {
			summary += " Khách hàng đánh giá tích cực về chất lượng và trải nghiệm thực tế."
		}
		if len(cons) > 0 {
			summary += " Một số ý kiến góp ý cần lưu ý thêm về kích thước hoặc giao nhận."
		}
	}

	if pros == nil {
		pros = []string{}
	}
	if cons == nil {
		cons = []string{}
	}

	out, _ := json.Marshal(map[string]any{
		"summary": summary,
		"pros":    pros,
		"cons":    cons,
	})
	return string(out)
}

// completeSuggestSeo fills fixed sentences with the shop's own words and skips titles already shown.
func completeSuggestSeo(req CompleteRequest) string {
	shop := metaString(req.Metadata, "shop_name")
	page := metaString(req.Metadata, "page_title")
	summary := strings.TrimRight(truncateRunes(metaString(req.Metadata, "summary"), 90), " .")
	var products, keywords, seen []string
	_ = decodeInto(req.Metadata["product_names"], &products)
	_ = decodeInto(req.Metadata["keywords"], &keywords)
	_ = decodeInto(req.Metadata["seen_titles"], &seen)

	topics := append(append([]string{}, keywords...), products...)
	if page != "" {
		topics = append([]string{page}, topics...)
	}
	topics = append(topics, "Cửa hàng trực tuyến", "Website chính thức", "Mua hàng trực tiếp")
	if summary == "" {
		summary = "Xem sản phẩm và chính sách bán hàng tại " + shop
	}

	type suggestion struct {
		Title       string `json:"title"`
		Description string `json:"description"`
	}
	out := make([]suggestion, 0, 3)
	for _, topic := range topics {
		title := truncateRunes(topic, max(10, 60-len([]rune(shop)))) + " | " + shop
		if len(out) == 3 || slices.Contains(seen, title) {
			continue
		}
		out = append(out, suggestion{
			Title:       title,
			Description: fmt.Sprintf("%s: %s. Đặt hàng và theo dõi đơn ngay trên website.", topic, summary),
		})
	}
	encoded, _ := json.Marshal(map[string]any{"suggestions": out})
	return string(encoded)
}

// completeSuggestSiteTemplates puts the templates that share the most words with the shop's own text
// first and fills fixed sentences with that text.
func completeSuggestSiteTemplates(req CompleteRequest) string {
	shop := metaString(req.Metadata, "shop_name")
	about := metaString(req.Metadata, "description")
	type template struct {
		ID, Name, Category, Description string
		Tags                            []string
	}
	var templates []template
	_ = decodeInto(req.Metadata["templates"], &templates)

	words := tokenizeForProductMatch(foldVI(shop + " " + about + " " + metaString(req.Metadata, "style")))
	matches := func(t template) (n int) {
		text := tokenizeForProductMatch(foldVI(strings.Join(append(t.Tags, t.Name, t.Category, t.Description), " ")))
		for _, w := range words {
			if !cartQueryStopWords[w] && slices.Contains(text, w) {
				n++
			}
		}
		return n
	}
	slices.SortStableFunc(templates, func(a, b template) int { return matches(b) - matches(a) })

	shop = truncateRunes(shop, 45)
	if about == "" {
		about = "Sản phẩm của " + shop
	}
	about = strings.TrimRight(truncateRunes(about, 90), " .")
	out := make([]map[string]string, 0, 3)
	for i, t := range templates[:min(3, len(templates))] {
		out = append(out, map[string]string{
			"template_id":   t.ID,
			"reason":        fmt.Sprintf("Mẫu %s hợp với %s: %s", t.Name, shop, t.Description),
			"tagline":       about,
			"hero_title":    [...]string{"Chào mừng đến với ", "Khám phá ", "Mua sắm tại "}[i] + shop,
			"hero_subtitle": about + [...]string{". Xem sản phẩm và đặt hàng ngay trên website.", ". Chọn sản phẩm hợp với bạn.", ". Xem kỹ từng sản phẩm trước khi đặt mua."}[i],
			"accent_color":  [...]string{"#1F5E4B", "#8A3B12", "#2B4C7E"}[i],
		})
	}
	encoded, _ := json.Marshal(map[string]any{"suggestions": out})
	return string(encoded)
}

// completeDescribeSearchImage answers with the first category of the shop: the mock cannot see.
func completeDescribeSearchImage(req CompleteRequest) string {
	var categories []struct{ Slug, Name string }
	_ = decodeInto(req.Metadata["categories"], &categories)

	status, queries, slug := "unclear", []string{}, ""
	if req.Image != nil && len(req.Image.Data) > 0 && len(categories) > 0 && categories[0].Name != "" {
		status, queries, slug = "ok", []string{categories[0].Name}, categories[0].Slug
	}
	encoded, _ := json.Marshal(map[string]any{"status": status, "queries": queries, "category_slug": slug})
	return string(encoded)
}

func completeDescribeProduct(req CompleteRequest) string {
	name := strings.TrimSpace(metaString(req.Metadata, "name"))
	category := strings.TrimSpace(metaString(req.Metadata, "category"))
	tone := strings.TrimSpace(metaString(req.Metadata, "tone"))
	price := metaInt64(req.Metadata, "price_vnd")

	var attrs map[string]string
	if req.Metadata != nil {
		_ = decodeInto(req.Metadata["attributes"], &attrs)
	}
	if name == "" {
		name = "Sản phẩm NexusMart"
	}

	title := name
	if category != "" && !strings.Contains(foldVI(name), foldVI(category)) {
		title = fmt.Sprintf("%s — %s", name, category)
	}

	var highlights []string
	if category != "" {
		highlights = append(highlights, "Danh mục: "+category)
	}
	for k, v := range attrs {
		k = strings.TrimSpace(k)
		v = strings.TrimSpace(v)
		if k != "" && v != "" {
			highlights = append(highlights, fmt.Sprintf("%s: %s", k, v))
		}
	}
	if price > 0 {
		highlights = append(highlights, "Giá tham khảo: "+formatVND(price))
	}
	if len(highlights) == 0 {
		highlights = append(highlights, "Thông tin sản phẩm do người bán cung cấp trên NexusMart")
	}

	var desc strings.Builder
	fmt.Fprintf(&desc, "%s là lựa chọn phù hợp cho nhu cầu sử dụng hằng ngày", name)
	if category != "" {
		fmt.Fprintf(&desc, " thuộc nhóm %s", category)
	}
	desc.WriteString(". ")
	if len(attrs) > 0 {
		var parts []string
		for k, v := range attrs {
			if strings.TrimSpace(k) != "" && strings.TrimSpace(v) != "" {
				parts = append(parts, fmt.Sprintf("%s %s", k, v))
			}
		}
		if len(parts) > 0 {
			fmt.Fprintf(&desc, "Thông số nổi bật gồm %s. ", strings.Join(parts, ", "))
		}
	}
	if price > 0 {
		fmt.Fprintf(&desc, "Giá niêm yết %s. ", formatVND(price))
	}
	if strings.EqualFold(tone, "ngan_gon") {
		desc.WriteString("Hỗ trợ đổi trả theo chính sách NexusMart.")
	} else {
		desc.WriteString("Sản phẩm được kiểm tra kỹ trước khi đóng gói và áp dụng chính sách đổi trả minh bạch trên NexusMart.")
	}

	out, _ := json.Marshal(map[string]any{
		"title_suggestion": title,
		"description":      strings.TrimSpace(desc.String()),
		"highlights":       highlights,
	})
	return string(out)
}

func completeSuggestReply(req CompleteRequest) string {
	custMsg := strings.TrimSpace(metaString(req.Metadata, "customer_message"))
	prodName := strings.TrimSpace(metaString(req.Metadata, "product_name"))
	prodPrice := metaInt64(req.Metadata, "product_price_vnd")
	policySummary := strings.TrimSpace(metaString(req.Metadata, "policy_summary"))
	policySource := strings.TrimSpace(metaString(req.Metadata, "policy_source"))
	injectionDetected := metaBool(req.Metadata, "injection_detected")

	cleanMsg := strings.TrimSpace(strings.ReplaceAll(custMsg, "[nội dung không hợp lệ đã bị lọc]", ""))
	needsMoreInfo := injectionDetected || cleanMsg == "" || (prodName == "" && policySummary == "")

	var s1, s2, s3 string
	if injectionDetected {
		s1 = "Xin chào bạn, cảm ơn bạn đã nhắn tin cho cửa hàng. Vui lòng cung cấp rõ sản phẩm, phân loại hoặc mã đơn hàng cần hỗ trợ để cửa hàng kiểm tra theo đúng chính sách NexusMart."
		s2 = "Xin chào bạn, cửa hàng cần thêm thông tin sản phẩm hoặc mã đơn hàng để hỗ trợ đúng quy định của NexusMart."
		s3 = "Xin chào bạn, mọi yêu cầu về giá bán, đổi trả hay hoàn tiền đều được cửa hàng thực hiện trực tiếp trên hệ thống NexusMart theo chính sách nền tảng. Vui lòng cung cấp tên sản phẩm hoặc mã đơn hàng để kiểm tra chi tiết."
	} else if prodName != "" {
		priceNote := ""
		if prodPrice > 0 {
			priceNote = fmt.Sprintf(" với giá niêm yết %s", formatVND(prodPrice))
		}
		s1 = fmt.Sprintf("Xin chào bạn, cảm ơn bạn đã quan tâm đến %s%s. Vui lòng cho biết thông số hoặc màu sắc mong muốn để cửa hàng tư vấn phân loại phù hợp nhất.", prodName, priceNote)
		s2 = fmt.Sprintf("Xin chào bạn, %s hiện có giá %s tại cửa hàng. Bạn cần cửa hàng kiểm tra phân loại hoặc màu sắc nào?", prodName, firstNonEmpty(formatVNDIfPositive(prodPrice), "theo niêm yết"))
		if policySummary != "" {
			s3 = fmt.Sprintf("Xin chào bạn, về %s%s: %s. Nếu cần thêm thông tin chi tiết về phân loại còn hàng, vui lòng nhắn lại cho cửa hàng.", prodName, priceNote, truncateRunes(policySummary, 160))
		} else {
			s3 = fmt.Sprintf("Xin chào bạn, sản phẩm %s%s được đóng gói cẩn thận và áp dụng chính sách đổi trả 7 ngày theo quy định NexusMart. Vui lòng cho biết thêm nhu cầu cụ thể để cửa hàng tư vấn chính xác.", prodName, priceNote)
		}
	} else if policySummary != "" {
		needsMoreInfo = false
		snippet := truncateRunes(policySummary, 180)
		policyOrigin := "chính sách nền tảng NexusMart"
		if policySource == "shop" {
			policyOrigin = "chính sách của cửa hàng"
		}
		s1 = fmt.Sprintf("Xin chào bạn, về thắc mắc của bạn, theo %s: %s. Nếu cần hỗ trợ thêm thông tin, vui lòng nhắn lại cho cửa hàng.", policyOrigin, snippet)
		s2 = fmt.Sprintf("Xin chào bạn, cửa hàng xin cung cấp thông tin ngắn gọn: %s.", snippet)
		s3 = fmt.Sprintf("Xin chào bạn, cảm ơn bạn đã liên hệ. Theo quy định hiện hành: %s. Bạn có thể gửi mã đơn hàng nếu cần cửa hàng kiểm tra cụ thể hơn.", snippet)
	} else {
		s1 = "Xin chào bạn, cảm ơn bạn đã nhắn tin cho cửa hàng. Vui lòng cung cấp thêm tên sản phẩm, phân loại hoặc mã đơn hàng để cửa hàng hỗ trợ nhanh nhất."
		s2 = "Xin chào bạn, vui lòng cung cấp thêm thông tin sản phẩm hoặc mã đơn hàng để cửa hàng kiểm tra giúp bạn."
		s3 = "Xin chào bạn, để tư vấn chính xác về tình trạng hàng hóa và giao nhận, vui lòng chia sẻ thêm chi tiết sản phẩm hoặc mã đơn hàng trên NexusMart."
	}

	out, _ := json.Marshal(map[string]any{
		"suggestions": []map[string]string{
			{"id": "s1", "text": s1, "tone": "than_thien"},
			{"id": "s2", "text": s2, "tone": "ngan_gon"},
			{"id": "s3", "text": s3, "tone": "chi_tiet"},
		},
		"needs_more_info": needsMoreInfo,
	})
	return string(out)
}

var handoffFillerWords = map[string]bool{
	"co": true, "ok": true, "oke": true, "okay": true, "okie": true,
	"vang": true, "da": true, "dong": true, "y": true, "xac": true,
	"nhan": true, "cam": true, "on": true, "thanks": true, "thank": true,
	"you": true, "tks": true, "ty": true, "yes": true, "yep": true,
	"yeah": true, "uh": true, "uhm": true, "um": true, "a": true,
	"nhe": true, "nha": true, "nhi": true, "di": true, "luon": true,
	"roi": true, "duoc": true, "dc": true, "uk": true, "u": true,
	"alright": true, "sure": true, "xin": true, "chao": true, "hi": true,
	"hello": true, "alo": true,
}

func normalizeHandoffCompare(s string) string {
	folded := foldVI(s)
	cleaned := addCartPunctRe.ReplaceAllString(folded, " ")
	cleaned = strings.NewReplacer("`", " ", "\"", " ", "'", " ", "(", " ", ")", " ", "~", " ", "…", " ").Replace(cleaned)
	return strings.Join(strings.Fields(cleaned), " ")
}

func isHandoffFillerMessage(s string) bool {
	norm := normalizeHandoffCompare(s)
	if norm == "" {
		return true
	}
	for _, tok := range strings.Fields(norm) {
		if !handoffFillerWords[tok] {
			return false
		}
	}
	return true
}

// FormatHandoffSummary builds a concise, buyer-readable Vietnamese handoff summary
// without pipe separators (" | "), filtering out bare confirmation/politeness turns
// and duplicate echoes of reason while respecting rune bounds.
func FormatHandoffSummary(reason string, userMessages []string) string {
	rawReason := strings.TrimSpace(reason)
	cleanReason := truncateRunes(rawReason, 180)
	normRawReason := normalizeHandoffCompare(rawReason)
	normCleanReason := normalizeHandoffCompare(cleanReason)

	seen := make(map[string]bool)
	if normRawReason != "" {
		seen[normRawReason] = true
	}
	if normCleanReason != "" {
		seen[normCleanReason] = true
	}

	var notes []string
	for _, raw := range userMessages {
		trimmed := strings.TrimSpace(raw)
		if trimmed == "" || isHandoffFillerMessage(trimmed) {
			continue
		}
		norm := normalizeHandoffCompare(trimmed)
		if norm == "" || seen[norm] {
			continue
		}
		seen[norm] = true
		notes = append(notes, truncateRunes(trimmed, 100))
	}
	if len(notes) > 3 {
		notes = notes[len(notes)-3:]
	}

	if cleanReason == "" && len(notes) == 0 {
		return "Khách hàng yêu cầu kết nối nhân viên cửa hàng trực tiếp."
	}

	var b strings.Builder
	if cleanReason != "" {
		b.WriteString("Lý do yêu cầu hỗ trợ: ")
		b.WriteString(cleanReason)
	}
	if len(notes) > 0 {
		if b.Len() > 0 {
			b.WriteByte('\n')
		}
		b.WriteString("Trao đổi gần nhất:")
		for _, note := range notes {
			b.WriteString("\n- ")
			b.WriteString(note)
		}
	}
	return b.String()
}

func completeHandoffSummary(req CompleteRequest) string {
	reason := strings.TrimSpace(metaString(req.Metadata, "reason"))
	var msgs []struct {
		Role    string `json:"role"`
		Content string `json:"content"`
	}
	if req.Metadata != nil {
		_ = decodeInto(req.Metadata["messages"], &msgs)
	}

	userMsgs := make([]string, 0, len(msgs))
	for _, msg := range msgs {
		if msg.Role == RoleUser && strings.TrimSpace(msg.Content) != "" {
			userMsgs = append(userMsgs, msg.Content)
		}
	}
	if reason == "" && len(userMsgs) == 0 {
		if p := strings.TrimSpace(req.Prompt); p != "" {
			return "Tóm tắt yêu cầu hỗ trợ: " + truncateRunes(p, 240)
		}
	}
	return FormatHandoffSummary(reason, userMsgs)
}

// Replies to a "seller_report" question that the seller's own numbers must not answer.
const (
	SellerReportUnsupported = "NGOAI_PHAM_VI"
	SellerReportOtherShop   = "CUA_HANG_KHAC"
)

// sellerReportTopics are the words of a question the report's numbers can answer.
var sellerReportTopics = []string{
	"doanh", "don", "huy", "ban chay", "ban duoc", "san pham", "so du",
	"hieu qua", "van hanh", "tinh hinh", "tong quan", "tom tat", "bao cao", "nhan xet", "danh gia",
}

func completeSellerReport(req CompleteRequest) string {
	question := " " + textnorm.NormalizeSearchText(metaString(req.Metadata, "question")) + " "
	if !slices.ContainsFunc(sellerReportTopics, func(topic string) bool { return strings.Contains(question, " "+topic+" ") }) {
		return SellerReportUnsupported
	}
	var metrics struct {
		TotalOrders     int32   `json:"total_orders"`
		CompletedOrders int32   `json:"completed_orders"`
		CancelledOrders int32   `json:"cancelled_orders"`
		CancelRatePct   float64 `json:"cancel_rate_pct"`
		GrossRevenueVND int64   `json:"gross_revenue_vnd"`
		TopProducts     []struct {
			ProductName string `json:"product_name"`
			UnitsSold   int32  `json:"units_sold"`
			RevenueVND  int64  `json:"revenue_vnd"`
		} `json:"top_products"`
	}
	if req.Metadata != nil {
		_ = decodeInto(req.Metadata["metrics"], &metrics)
	}
	period := localizeMockPeriod(metaString(req.Metadata, "period"))
	cancelPct := strings.Replace(fmt.Sprintf("%.1f%%", metrics.CancelRatePct), ".", ",", 1)
	if len(metrics.TopProducts) > 0 {
		top := metrics.TopProducts[0]
		topName := sanitizeMockDisplayLabel(top.ProductName)
		if topName == "" {
			topName = "sản phẩm dẫn đầu"
		}
		return fmt.Sprintf(
			"Trong %s, cửa hàng ghi nhận %d đơn hàng (%d hoàn tất, %d đã hủy, tỷ lệ hủy %s) với doanh thu gộp %s. Sản phẩm đóng góp doanh số nổi bật nhất là %s (%d sản phẩm, %s).",
			period, metrics.TotalOrders, metrics.CompletedOrders, metrics.CancelledOrders, cancelPct,
			formatVND(metrics.GrossRevenueVND), topName, top.UnitsSold, formatVND(top.RevenueVND),
		)
	}
	return fmt.Sprintf(
		"Trong %s, cửa hàng ghi nhận %d đơn hàng (%d hoàn tất, %d đã hủy, tỷ lệ hủy %s) với doanh thu gộp %s.",
		period, metrics.TotalOrders, metrics.CompletedOrders, metrics.CancelledOrders, cancelPct,
		formatVND(metrics.GrossRevenueVND),
	)
}

func streamTextChunks(ctx context.Context, text string, onEvent func(StreamEvent) error) error {
	if onEvent == nil || text == "" {
		return nil
	}
	words := strings.SplitAfter(text, " ")
	const chunkWords = 4
	for i := 0; i < len(words); i += chunkWords {
		if err := ctx.Err(); err != nil {
			return err
		}
		end := i + chunkWords
		if end > len(words) {
			end = len(words)
		}
		chunk := strings.Join(words[i:end], "")
		if chunk == "" {
			continue
		}
		if err := onEvent(StreamEvent{Type: EventToken, Text: chunk}); err != nil {
			return err
		}
	}
	return nil
}

func formatVND(amount int64) string {
	neg := amount < 0
	if neg {
		amount = -amount
	}
	s := strconv.FormatInt(amount, 10)
	var b strings.Builder
	if neg {
		b.WriteByte('-')
	}
	rem := len(s) % 3
	if rem > 0 {
		b.WriteString(s[:rem])
		if len(s) > rem {
			b.WriteByte('.')
		}
	}
	for i := rem; i < len(s); i += 3 {
		if i > rem {
			b.WriteByte('.')
		}
		b.WriteString(s[i : i+3])
	}
	b.WriteString("₫")
	return b.String()
}

func formatVNDIfPositive(v int64) string {
	if v <= 0 {
		return ""
	}
	return formatVND(v)
}

func foldVI(s string) string {
	var b strings.Builder
	b.Grow(len(s))
	lastSpace := false
	for _, r := range strings.ToLower(s) {
		if unicode.Is(unicode.Mn, r) || unicode.Is(unicode.Cf, r) {
			continue
		}
		switch r {
		case 'á', 'à', 'ả', 'ã', 'ạ', 'ă', 'ắ', 'ằ', 'ẳ', 'ẵ', 'ặ', 'â', 'ấ', 'ầ', 'ẩ', 'ẫ', 'ậ':
			r = 'a'
		case 'é', 'è', 'ẻ', 'ẽ', 'ẹ', 'ê', 'ế', 'ề', 'ể', 'ễ', 'ệ':
			r = 'e'
		case 'í', 'ì', 'ỉ', 'ĩ', 'ị':
			r = 'i'
		case 'ó', 'ò', 'ỏ', 'õ', 'ọ', 'ô', 'ố', 'ồ', 'ổ', 'ỗ', 'ộ', 'ơ', 'ớ', 'ờ', 'ở', 'ỡ', 'ợ':
			r = 'o'
		case 'ú', 'ù', 'ủ', 'ũ', 'ụ', 'ư', 'ứ', 'ừ', 'ử', 'ữ', 'ự':
			r = 'u'
		case 'ý', 'ỳ', 'ỷ', 'ỹ', 'ỵ':
			r = 'y'
		case 'đ':
			r = 'd'
		}
		if unicode.IsSpace(r) {
			if !lastSpace {
				b.WriteByte(' ')
				lastSpace = true
			}
			continue
		}
		lastSpace = false
		b.WriteRune(r)
	}
	return strings.TrimSpace(b.String())
}

func hasAnySubstr(s string, subs ...string) bool {
	for _, sub := range subs {
		if strings.Contains(s, sub) {
			return true
		}
	}
	return false
}

func decodeInto(src any, dst any) error {
	if src == nil {
		return nil
	}
	b, err := json.Marshal(src)
	if err != nil {
		return err
	}
	return json.Unmarshal(b, dst)
}

func strVal(v any) string {
	if s, ok := v.(string); ok {
		return s
	}
	return ""
}

func boolVal(v any) bool {
	if b, ok := v.(bool); ok {
		return b
	}
	return false
}

func int64Val(v any) int64 {
	switch n := v.(type) {
	case int:
		return int64(n)
	case int32:
		return int64(n)
	case int64:
		return n
	case float64:
		return int64(n)
	case json.Number:
		if i, err := n.Int64(); err == nil {
			return i
		}
	}
	return 0
}

func floatVal(v any) float64 {
	switch n := v.(type) {
	case float64:
		return n
	case float32:
		return float64(n)
	case int:
		return float64(n)
	case int64:
		return float64(n)
	}
	return 0
}

func metaString(meta map[string]any, key string) string {
	if meta == nil {
		return ""
	}
	return strVal(meta[key])
}

func metaInt64(meta map[string]any, key string) int64 {
	if meta == nil {
		return 0
	}
	return int64Val(meta[key])
}

func metaBool(meta map[string]any, key string) bool {
	if meta == nil {
		return false
	}
	return boolVal(meta[key])
}

func firstNonEmpty(vals ...string) string {
	for _, v := range vals {
		if strings.TrimSpace(v) != "" {
			return strings.TrimSpace(v)
		}
	}
	return ""
}

func firstPositiveInt64(vals ...int64) int64 {
	for _, v := range vals {
		if v > 0 {
			return v
		}
	}
	return 0
}

func formatOrderStatusVI(raw string) string {
	s := strings.ToUpper(strings.TrimSpace(raw))
	s = strings.TrimPrefix(s, "ORDER_STATUS_")
	switch s {
	case "PENDING", "PENDING_PAYMENT":
		return "Chờ thanh toán"
	case "CONFIRMED":
		return "Đã xác nhận"
	case "PREPARING":
		return "Đang chuẩn bị"
	case "SHIPPING":
		return "Đang giao"
	case "DELIVERED":
		return "Đã giao"
	case "COMPLETED":
		return "Hoàn tất"
	case "CANCELLED":
		return "Đã hủy"
	case "RETURN_REQUESTED":
		return "Yêu cầu trả hàng/hoàn tiền"
	case "RETURNED":
		return "Đã trả hàng"
	default:
		return "Khác"
	}
}

func formatHandoffStatusVI(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "", "handed_off":
		return "Đã chuyển tiếp"
	case "connected", "open":
		return "Đã kết nối"
	case "queued_offline", "queued", "pending":
		return "Đã ghi nhận chờ phản hồi"
	case "closed", "resolved":
		return "Đã đóng"
	default:
		return "Khác"
	}
}

func localizeMockPeriod(period string) string {
	switch strings.ToLower(strings.TrimSpace(period)) {
	case "today":
		return "hôm nay"
	case "7d", "":
		return "7 ngày qua"
	case "30d":
		return "30 ngày qua"
	case "90d":
		return "90 ngày qua"
	default:
		return "Khác"
	}
}

func truncateRunes(s string, max int) string {
	r := []rune(s)
	if len(r) <= max {
		return s
	}
	return string(r[:max]) + "..."
}
