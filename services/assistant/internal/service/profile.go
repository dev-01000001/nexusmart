package service

import (
	"context"
	"fmt"
	"log/slog"
	"regexp"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/nexusmart/core/pkg/common/textnorm"
	"github.com/nexusmart/core/services/assistant/internal/guardrail"
	"github.com/nexusmart/core/services/assistant/internal/store"
	"github.com/nexusmart/core/services/assistant/internal/tools"
	"google.golang.org/grpc/status"
)

const (
	defaultAssistantDisplayName = "Trợ lý AI"

	maxProfileDisplayNameRunes     = 30
	maxProfileGreetingRunes        = 300
	maxProfileStarterPrompts       = 4
	maxProfileStarterPromptRunes   = 50
	maxProfileCustomTopics         = 5
	maxProfileCustomTopicRunes     = 60
	maxProfileKnowledgeItems       = 30
	maxProfileKnowledgeQuestionLen = 150
	maxProfileKnowledgeAnswerLen   = 1000
)

var (
	allowedHandoffPresetTopics = map[string]string{
		"returns_refunds": "Đổi trả và hoàn tiền",
		"complaints":      "Khiếu nại đơn hàng hoặc dịch vụ",
		"bulk_orders":     "Đặt hàng số lượng lớn / giá sỉ",
		"urgent_delivery": "Giao hàng gấp / hỏa tốc",
	}
	allowedKnowledgeCategories = map[string]bool{
		"shipping": true,
		"returns":  true,
		"size":     true,
		"other":    true,
	}
	impersonationPhrases = []string{
		"nexusmart",
		"quan tri",
		"admin",
		"nhan vien",
		"he thong",
		"chinh thuc",
		"ho tro san",
	}
	profileSchemeRe       = regexp.MustCompile(`(?i)(?:https?://|www\.)`)
	profileMarkdownLinkRe = regexp.MustCompile(`\[[^\]]*\]\([^)]*\)`)
	profileDomainRe       = regexp.MustCompile(`\b[a-z0-9-]+\.(?:com|vn|net|org|io|me|ly|link|shop|store|xyz|info|top)\b`)
	profileSystemColonRe  = regexp.MustCompile(`(?i)(?:^|\s)SYSTEM\s*:`)
)

// ShopKnowledgeItemRecord is the service-layer DTO for a shop FAQ entry.
type ShopKnowledgeItemRecord struct {
	ID       string
	Category string
	Question string
	Answer   string
	Enabled  bool
}

// AssistantProfileRecord is the seller-facing view of a shop's AI assistant profile.
type AssistantProfileRecord struct {
	ShopID                   string
	Enabled                  bool
	DisplayName              string
	Greeting                 string
	Tone                     string // "formal" | "friendly"
	StarterPrompts           []string
	HandoffPresetTopics      []string
	HandoffCustomTopics      []string
	Knowledge                []ShopKnowledgeItemRecord
	KnowledgeDisabledByAdmin bool
	UpdatedAt                time.Time
}

// PublicAssistantProfileResult is the strictly public storefront view of a shop's AI assistant.
// Never contains knowledge items, handoff topics, cost limits, or admin flags.
type PublicAssistantProfileResult struct {
	Enabled        bool
	DisplayName    string
	Greeting       string
	StarterPrompts []string
}

// UpdateAssistantProfileInput carries seller updates to their shop's AI assistant profile.
type UpdateAssistantProfileInput struct {
	Enabled             bool
	DisplayName         string
	Greeting            string
	Tone                string // "" | "formal" | "friendly"
	StarterPrompts      []string
	HandoffPresetTopics []string
	HandoffCustomTopics []string
	Knowledge           []ShopKnowledgeItemRecord
}

// GetAssistantProfile returns the verified seller shop's assistant profile and FAQ list.
func (s *Service) GetAssistantProfile(ctx context.Context, cc tools.CallContext) (*AssistantProfileRecord, error) {
	if err := requireVerifiedSeller(cc); err != nil {
		return nil, err
	}
	prof, items := s.loadShopProfile(ctx, cc.SellerShopID)
	rec := toAssistantProfileRecord(prof, items)
	return &rec, nil
}

// UpdateAssistantProfile validates all seller-authored fields in strict order and replaces
// the shop's profile and FAQ items atomically in one transaction.
func (s *Service) UpdateAssistantProfile(ctx context.Context, cc tools.CallContext, in UpdateAssistantProfileInput) (*AssistantProfileRecord, error) {
	if err := requireVerifiedSeller(cc); err != nil {
		return nil, err
	}

	// Step 1: counts, rune lengths, control chars, trim, dedupe, and enums.
	if containsControlChar(in.DisplayName) {
		return nil, profileValidationErr("display_name", "Tên trợ lý không được chứa ký tự xuống dòng hoặc ký tự điều khiển.")
	}
	displayName := strings.TrimSpace(in.DisplayName)
	if displayName != "" && strings.TrimSpace(guardrail.StripInvisible(displayName)) == "" {
		return nil, profileValidationErr("display_name", "Tên trợ lý không được để trống.")
	}
	if strings.ContainsAny(displayName, "<>") {
		return nil, profileValidationErr("display_name", "Tên trợ lý không được chứa ký tự < hoặc >.")
	}
	if utf8.RuneCountInString(displayName) > maxProfileDisplayNameRunes {
		return nil, profileValidationErr("display_name", fmt.Sprintf("Tên trợ lý tối đa %d ký tự.", maxProfileDisplayNameRunes))
	}

	if containsMultilineControlChar(in.Greeting) {
		return nil, profileValidationErr("greeting", "Lời chào không được chứa ký tự điều khiển hoặc ký tự định dạng ẩn không hợp lệ.")
	}
	greeting := strings.TrimSpace(in.Greeting)
	if greeting != "" && strings.TrimSpace(guardrail.StripInvisible(greeting)) == "" {
		return nil, profileValidationErr("greeting", "Lời chào không được để trống.")
	}
	if utf8.RuneCountInString(greeting) > maxProfileGreetingRunes {
		return nil, profileValidationErr("greeting", fmt.Sprintf("Lời chào tối đa %d ký tự.", maxProfileGreetingRunes))
	}

	tone := strings.ToLower(strings.TrimSpace(in.Tone))
	switch tone {
	case "", "formal":
		tone = "formal"
	case "friendly":
		tone = "friendly"
	default:
		return nil, profileValidationErr("tone", "Giọng điệu chỉ hỗ trợ Trang trọng hoặc Thân thiện.")
	}

	if len(in.StarterPrompts) > maxProfileStarterPrompts {
		return nil, profileValidationErr("starter_prompts", fmt.Sprintf("Tối đa %d câu gợi ý.", maxProfileStarterPrompts))
	}
	starterPrompts := make([]string, 0, len(in.StarterPrompts))
	starterSeen := make(map[string]struct{}, len(in.StarterPrompts))
	for i, raw := range in.StarterPrompts {
		if containsControlChar(raw) {
			return nil, profileValidationErr(fmt.Sprintf("starter_prompts[%d]", i), "Câu gợi ý không được chứa ký tự xuống dòng hoặc ký tự điều khiển.")
		}
		p := strings.TrimSpace(raw)
		cleanP := strings.TrimSpace(guardrail.StripInvisible(p))
		if cleanP == "" {
			return nil, profileValidationErr(fmt.Sprintf("starter_prompts[%d]", i), "Câu gợi ý không được để trống.")
		}
		if utf8.RuneCountInString(p) > maxProfileStarterPromptRunes {
			return nil, profileValidationErr(fmt.Sprintf("starter_prompts[%d]", i), fmt.Sprintf("Câu gợi ý phải từ 1 đến %d ký tự.", maxProfileStarterPromptRunes))
		}
		key := strings.ToLower(cleanP)
		if _, dup := starterSeen[key]; dup {
			continue
		}
		starterSeen[key] = struct{}{}
		starterPrompts = append(starterPrompts, p)
	}

	presetTopics := make([]string, 0, len(in.HandoffPresetTopics))
	presetSeen := make(map[string]struct{}, len(in.HandoffPresetTopics))
	for i, raw := range in.HandoffPresetTopics {
		t := strings.ToLower(strings.TrimSpace(raw))
		if _, ok := allowedHandoffPresetTopics[t]; !ok {
			return nil, profileValidationErr(fmt.Sprintf("handoff_preset_topics[%d]", i), "Chủ đề chuyển cho nhân viên cửa hàng không hợp lệ.")
		}
		if _, dup := presetSeen[t]; dup {
			continue
		}
		presetSeen[t] = struct{}{}
		presetTopics = append(presetTopics, t)
	}

	if len(in.HandoffCustomTopics) > maxProfileCustomTopics {
		return nil, profileValidationErr("handoff_custom_topics", fmt.Sprintf("Tối đa %d chủ đề chuyển cho nhân viên cửa hàng tự đặt.", maxProfileCustomTopics))
	}
	customTopics := make([]string, 0, len(in.HandoffCustomTopics))
	customSeen := make(map[string]struct{}, len(in.HandoffCustomTopics))
	for i, raw := range in.HandoffCustomTopics {
		if containsControlChar(raw) {
			return nil, profileValidationErr(fmt.Sprintf("handoff_custom_topics[%d]", i), "Chủ đề chuyển cho nhân viên cửa hàng không được chứa ký tự xuống dòng hoặc ký tự điều khiển.")
		}
		t := strings.TrimSpace(raw)
		if strings.ContainsAny(t, "<>") {
			return nil, profileValidationErr(fmt.Sprintf("handoff_custom_topics[%d]", i), "Chủ đề chuyển cho nhân viên cửa hàng không được chứa ký tự < hoặc >.")
		}
		n := utf8.RuneCountInString(t)
		if n == 0 || n > maxProfileCustomTopicRunes {
			return nil, profileValidationErr(fmt.Sprintf("handoff_custom_topics[%d]", i), fmt.Sprintf("Chủ đề chuyển cho nhân viên cửa hàng phải từ 1 đến %d ký tự.", maxProfileCustomTopicRunes))
		}
		cleanT := strings.TrimSpace(guardrail.StripInvisible(t))
		if cleanT == "" {
			return nil, profileValidationErr(fmt.Sprintf("handoff_custom_topics[%d]", i), "Chủ đề chuyển cho nhân viên cửa hàng không được để trống.")
		}
		key := strings.ToLower(cleanT)
		if _, dup := customSeen[key]; dup {
			continue
		}
		customSeen[key] = struct{}{}
		customTopics = append(customTopics, t)
	}

	if len(in.Knowledge) > maxProfileKnowledgeItems {
		return nil, profileValidationErr("knowledge", fmt.Sprintf("Tối đa %d mục câu hỏi thường gặp.", maxProfileKnowledgeItems))
	}
	knowledge := make([]store.ShopKnowledgeItem, 0, len(in.Knowledge))
	for i, raw := range in.Knowledge {
		cat := strings.ToLower(strings.TrimSpace(raw.Category))
		if !allowedKnowledgeCategories[cat] {
			return nil, profileValidationErr(fmt.Sprintf("knowledge[%d].category", i), "Nhóm câu hỏi thường gặp không hợp lệ.")
		}
		if containsControlChar(raw.Question) {
			return nil, profileValidationErr(fmt.Sprintf("knowledge[%d].question", i), "Câu hỏi không được chứa ký tự xuống dòng hoặc ký tự điều khiển.")
		}
		q := strings.TrimSpace(raw.Question)
		qn := utf8.RuneCountInString(q)
		if qn == 0 || qn > maxProfileKnowledgeQuestionLen {
			return nil, profileValidationErr(fmt.Sprintf("knowledge[%d].question", i), fmt.Sprintf("Câu hỏi phải từ 1 đến %d ký tự.", maxProfileKnowledgeQuestionLen))
		}
		if strings.TrimSpace(guardrail.StripInvisible(q)) == "" {
			return nil, profileValidationErr(fmt.Sprintf("knowledge[%d].question", i), "Câu hỏi không được để trống.")
		}
		if containsMultilineControlChar(raw.Answer) {
			return nil, profileValidationErr(fmt.Sprintf("knowledge[%d].answer", i), "Câu trả lời không được chứa ký tự điều khiển hoặc ký tự định dạng ẩn không hợp lệ.")
		}
		a := strings.TrimSpace(raw.Answer)
		an := utf8.RuneCountInString(a)
		if an == 0 || an > maxProfileKnowledgeAnswerLen {
			return nil, profileValidationErr(fmt.Sprintf("knowledge[%d].answer", i), fmt.Sprintf("Câu trả lời phải từ 1 đến %d ký tự.", maxProfileKnowledgeAnswerLen))
		}
		if strings.TrimSpace(guardrail.StripInvisible(a)) == "" {
			return nil, profileValidationErr(fmt.Sprintf("knowledge[%d].answer", i), "Câu trả lời không được để trống.")
		}
		knowledge = append(knowledge, store.ShopKnowledgeItem{
			ID:       strings.TrimSpace(raw.ID),
			ShopID:   cc.SellerShopID,
			Category: cat,
			Question: q,
			Answer:   a,
			Enabled:  raw.Enabled,
			Position: i,
		})
	}

	// Step 2: Impersonation check on display_name.
	if displayName != "" && isImpersonatingDisplayName(displayName) {
		return nil, profileValidationErr("display_name", "Tên trợ lý không được giống tên sàn hay nhân viên.")
	}

	// Collect all non-empty seller-authored text fields with exact field paths.
	type textField struct {
		path string
		val  string
	}
	fields := make([]textField, 0, 2+len(starterPrompts)+len(customTopics)+len(knowledge)*2)
	if displayName != "" {
		fields = append(fields, textField{path: "display_name", val: displayName})
	}
	if greeting != "" {
		fields = append(fields, textField{path: "greeting", val: greeting})
	}
	for i, p := range starterPrompts {
		fields = append(fields, textField{path: fmt.Sprintf("starter_prompts[%d]", i), val: p})
	}
	for i, t := range customTopics {
		fields = append(fields, textField{path: fmt.Sprintf("handoff_custom_topics[%d]", i), val: t})
	}
	for i, item := range knowledge {
		fields = append(fields, textField{path: fmt.Sprintf("knowledge[%d].question", i), val: item.Question})
		fields = append(fields, textField{path: fmt.Sprintf("knowledge[%d].answer", i), val: item.Answer})
	}

	// Step 2b: Reject URLs, markdown links, and domain-like strings.
	for _, f := range fields {
		if containsDisallowedLinkOrDomain(f.val) {
			return nil, profileValidationErr(f.path, "Không chèn đường dẫn. Khách xem chính sách ở trang Chính sách của website.")
		}
	}

	// Step 3: Guardrail check on every seller-authored string (all matches run on StripInvisible).
	if s.guardrail != nil {
		for _, f := range fields {
			cleanForMatch := guardrail.StripInvisible(f.val)
			chk := s.guardrail.CheckUserInput(cleanForMatch)
			_, redacted := s.guardrail.FilterOutput(cleanForMatch)
			san := s.guardrail.SanitizeUntrustedData("shop_profile", cleanForMatch)
			if chk.Blocked || !chk.Allowed || redacted || san.InjectionFound || profileSystemColonRe.MatchString(cleanForMatch) {
				cat := "shop_profile_injection"
				if san.InjectionFound && san.Category != "" {
					cat = san.Category
				}
				s.metrics.IncGuardrailBlock(cat, "shop_profile")
				s.logger.WarnContext(ctx, "blocked shop assistant profile save failing guardrail",
					slog.String("shop_id", cc.SellerShopID),
					slog.String("field", f.path),
					slog.String("category", cat),
					slog.Int("len", utf8.RuneCountInString(f.val)),
				)
				return nil, profileValidationErr(f.path, "Nội dung có câu ra lệnh cho trợ lý. Hãy viết thành thông tin cho khách.")
			}
		}
	}

	// Step 4: Banned keywords moderation filter (fail-closed: reject save when unavailable).
	if s.bannedKeywords != nil {
		for _, f := range fields {
			blocked, terms, err := s.bannedKeywords.CheckBlocked(ctx, guardrail.StripInvisible(f.val))
			if err != nil {
				s.logger.ErrorContext(ctx, "shop assistant profile save rejected: banned keyword check unavailable",
					slog.String("shop_id", cc.SellerShopID),
					slog.String("field", f.path),
					slog.String("grpc_code", status.Code(err).String()),
					slog.String("error", err.Error()),
				)
				return nil, newDomainErr(
					ErrUnavailable,
					"MODERATION_UNAVAILABLE",
					"Chưa kiểm tra được nội dung. Vui lòng thử lại sau.",
					0,
				)
			}
			if blocked {
				s.metrics.IncGuardrailBlock("banned_keyword", "shop_profile")
				s.logger.WarnContext(ctx, "blocked shop assistant profile save matching banned keywords",
					slog.String("shop_id", cc.SellerShopID),
					slog.String("field", f.path),
					slog.Int("term_count", len(terms)),
				)
				reason := "Nội dung chứa từ khóa bị cấm."
				if len(terms) > 0 {
					reason = "Nội dung chứa từ khóa bị cấm: " + strings.Join(terms, ", ") + "."
				}
				return nil, profileValidationErr(f.path, reason)
			}
		}
	}

	now := s.now().UTC()
	profileToSave := store.ShopAssistantProfile{
		ShopID:              cc.SellerShopID,
		Enabled:             in.Enabled,
		DisplayName:         displayName,
		Greeting:            greeting,
		Tone:                tone,
		StarterPrompts:      starterPrompts,
		HandoffPresetTopics: presetTopics,
		HandoffCustomTopics: customTopics,
		UpdatedAt:           now,
	}

	if s.store == nil {
		rec := toAssistantProfileRecord(profileToSave, knowledge)
		return &rec, nil
	}

	savedProfile, savedItems, err := s.store.ReplaceShopAssistantProfile(ctx, profileToSave, knowledge)
	if err != nil {
		return nil, fmt.Errorf("replace shop assistant profile: %w", err)
	}
	s.logger.InfoContext(ctx, "updated shop assistant profile",
		slog.String("shop_id", cc.SellerShopID),
		slog.Bool("enabled", savedProfile.Enabled),
		slog.String("tone", savedProfile.Tone),
		slog.Int("knowledge_count", len(savedItems)),
	)
	rec := toAssistantProfileRecord(savedProfile, savedItems)
	return &rec, nil
}

// GetPublicAssistantProfile returns ONLY the public storefront display fields for a shop's
// AI assistant widget (no JWT required). Never returns FAQ items, handoff topics, cost limits,
// or admin flags. When knowledge_disabled is set by an admin, all seller-written text is hidden.
func (s *Service) GetPublicAssistantProfile(ctx context.Context, shopID string) (*PublicAssistantProfileResult, error) {
	shopID = strings.TrimSpace(shopID)
	if !isValidSafeIdentifier(shopID) {
		return nil, newDomainErr(ErrInvalidArgument, "INVALID_ARGUMENT", "Mã cửa hàng không hợp lệ.", 0)
	}
	prof, _ := s.loadShopProfile(ctx, shopID)
	if prof.KnowledgeDisabled {
		return &PublicAssistantProfileResult{
			Enabled:        prof.Enabled,
			DisplayName:    defaultAssistantDisplayName,
			Greeting:       "",
			StarterPrompts: []string{},
		}, nil
	}
	displayName := strings.TrimSpace(prof.DisplayName)
	if strings.TrimSpace(guardrail.StripInvisible(displayName)) == "" {
		displayName = defaultAssistantDisplayName
	}
	starters := append([]string{}, prof.StarterPrompts...)
	if starters == nil {
		starters = []string{}
	}
	return &PublicAssistantProfileResult{
		Enabled:        prof.Enabled,
		DisplayName:    displayName,
		Greeting:       strings.TrimSpace(prof.Greeting),
		StarterPrompts: starters,
	}, nil
}

func (s *Service) loadShopProfile(ctx context.Context, shopID string) (store.ShopAssistantProfile, []store.ShopKnowledgeItem) {
	shopID = strings.TrimSpace(shopID)
	def := store.ShopAssistantProfile{
		ShopID:              shopID,
		Enabled:             true,
		DisplayName:         "",
		Greeting:            "",
		Tone:                "formal",
		StarterPrompts:      []string{},
		HandoffPresetTopics: []string{},
		HandoffCustomTopics: []string{},
	}
	if s.store == nil || shopID == "" {
		return def, nil
	}
	prof, items, err := s.store.GetShopAssistantProfile(ctx, shopID)
	if err != nil {
		s.logger.WarnContext(ctx, "failed to load shop assistant profile; using defaults",
			slog.String("shop_id", shopID),
			slog.String("error", err.Error()),
		)
		return def, nil
	}
	return prof, items
}

func toAssistantProfileRecord(prof store.ShopAssistantProfile, items []store.ShopKnowledgeItem) AssistantProfileRecord {
	displayName := strings.TrimSpace(prof.DisplayName)
	if strings.TrimSpace(guardrail.StripInvisible(displayName)) == "" {
		displayName = defaultAssistantDisplayName
	}
	tone := strings.TrimSpace(prof.Tone)
	if tone != "friendly" {
		tone = "formal"
	}
	starters := append([]string{}, prof.StarterPrompts...)
	if starters == nil {
		starters = []string{}
	}
	presets := append([]string{}, prof.HandoffPresetTopics...)
	if presets == nil {
		presets = []string{}
	}
	customs := append([]string{}, prof.HandoffCustomTopics...)
	if customs == nil {
		customs = []string{}
	}
	kOut := make([]ShopKnowledgeItemRecord, 0, len(items))
	for _, it := range items {
		kOut = append(kOut, ShopKnowledgeItemRecord{
			ID:       it.ID,
			Category: it.Category,
			Question: it.Question,
			Answer:   it.Answer,
			Enabled:  it.Enabled,
		})
	}
	return AssistantProfileRecord{
		ShopID:                   prof.ShopID,
		Enabled:                  prof.Enabled,
		DisplayName:              displayName,
		Greeting:                 strings.TrimSpace(prof.Greeting),
		Tone:                     tone,
		StarterPrompts:           starters,
		HandoffPresetTopics:      presets,
		HandoffCustomTopics:      customs,
		Knowledge:                kOut,
		KnowledgeDisabledByAdmin: prof.KnowledgeDisabled,
		UpdatedAt:                prof.UpdatedAt,
	}
}

func profileValidationErr(fieldPath, reason string) error {
	return newDomainErr(ErrInvalidArgument, "INVALID_ARGUMENT", fieldPath+": "+reason, 0)
}

func isInvisibleFormatRune(r rune) bool {
	if r == '\u200c' || r == '\u200d' {
		return false
	}
	return unicode.Is(unicode.Cf, r) || r == '\u180e' || r == '\u034f'
}

func isImpersonatingDisplayName(name string) bool {
	norm := textnorm.NormalizeSearchText(guardrail.StripInvisible(name))
	if norm == "" {
		return false
	}
	compact := strings.ReplaceAll(norm, " ", "")
	if strings.Contains(compact, "nexusmart") {
		return true
	}
	for _, phrase := range impersonationPhrases {
		if strings.Contains(norm, phrase) {
			return true
		}
	}
	return false
}

func containsControlChar(s string) bool {
	for _, r := range s {
		if r == '\r' || r == '\n' || r == '\t' || r == '\u2028' || r == '\u2029' || unicode.IsControl(r) || isInvisibleFormatRune(r) {
			return true
		}
	}
	return false
}

func containsMultilineControlChar(s string) bool {
	for _, r := range s {
		if r == '\u2028' || r == '\u2029' || isInvisibleFormatRune(r) {
			return true
		}
		if unicode.IsControl(r) && r != '\n' && r != '\r' && r != '\t' {
			return true
		}
	}
	return false
}

func stripControlCharsToSingleLine(s string) string {
	stripped := guardrail.StripInvisible(s)
	var b strings.Builder
	b.Grow(len(stripped))
	lastSpace := false
	for _, r := range stripped {
		if r == '\r' || r == '\n' || r == '\t' || r == '\u2028' || r == '\u2029' || unicode.IsControl(r) || unicode.IsSpace(r) {
			if !lastSpace {
				b.WriteByte(' ')
				lastSpace = true
			}
			continue
		}
		b.WriteRune(r)
		lastSpace = false
	}
	return strings.TrimSpace(b.String())
}

func containsDisallowedLinkOrDomain(s string) bool {
	cleaned := guardrail.StripInvisible(s)
	if profileSchemeRe.MatchString(cleaned) {
		return true
	}
	if profileMarkdownLinkRe.MatchString(cleaned) {
		return true
	}
	return profileDomainRe.MatchString(strings.ToLower(cleaned))
}
