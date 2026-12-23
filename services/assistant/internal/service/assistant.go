package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"github.com/nexusmart/core/pkg/common/telemetry"
	"github.com/nexusmart/core/services/assistant/internal/config"
	"github.com/nexusmart/core/services/assistant/internal/guardrail"
	"github.com/nexusmart/core/services/assistant/internal/llm"
	"github.com/nexusmart/core/services/assistant/internal/policy"
	"github.com/nexusmart/core/services/assistant/internal/quota"
	"github.com/nexusmart/core/services/assistant/internal/retriever"
	"github.com/nexusmart/core/services/assistant/internal/store"
	"github.com/nexusmart/core/services/assistant/internal/tools"
)

// Domain sentinel errors mapped to HTTP/gRPC status codes by transport layers.
var (
	ErrUnauthorized       = errors.New("unauthorized")
	ErrForbidden          = errors.New("forbidden")
	ErrInvalidArgument    = errors.New("invalid argument")
	ErrRateLimited        = errors.New("rate limit exceeded")
	ErrBudgetExceeded     = errors.New("daily cost budget exceeded")
	ErrAbuseLocked        = errors.New("temporarily locked due to repeated policy violations")
	ErrNotFound           = errors.New("not found")
	ErrFailedPrecondition = errors.New("failed precondition")
	ErrUnavailable        = errors.New("service unavailable")
)

// DomainError carries structured error metadata including optional RetryAfterSec.
type DomainError struct {
	Kind          error
	Code          string
	Message       string
	RetryAfterSec int64
}

func (e *DomainError) Error() string {
	if e == nil {
		return ""
	}
	if e.Message != "" {
		return e.Message
	}
	if e.Kind != nil {
		return e.Kind.Error()
	}
	return e.Code
}

func (e *DomainError) Unwrap() error {
	if e == nil {
		return nil
	}
	return e.Kind
}

// RetryAfterSeconds extracts RetryAfterSec from err if it wraps a DomainError.
func RetryAfterSeconds(err error) int64 {
	var de *DomainError
	if errors.As(err, &de) && de.RetryAfterSec > 0 {
		return de.RetryAfterSec
	}
	return 0
}

// ErrorCode extracts the canonical machine-readable error code from err.
func ErrorCode(err error) string {
	var de *DomainError
	if errors.As(err, &de) && de.Code != "" {
		return de.Code
	}
	switch {
	case errors.Is(err, ErrUnauthorized):
		return "UNAUTHENTICATED"
	case errors.Is(err, ErrForbidden):
		return "FORBIDDEN"
	case errors.Is(err, ErrInvalidArgument):
		return "INVALID_ARGUMENT"
	case errors.Is(err, ErrRateLimited):
		return "RATE_LIMITED"
	case errors.Is(err, ErrBudgetExceeded):
		return "BUDGET_EXCEEDED"
	case errors.Is(err, ErrAbuseLocked):
		return "ABUSE_LOCKED"
	case errors.Is(err, ErrNotFound):
		return "NOT_FOUND"
	case errors.Is(err, ErrFailedPrecondition):
		return "FAILED_PRECONDITION"
	case errors.Is(err, ErrUnavailable):
		return "UNAVAILABLE"
	default:
		return "INTERNAL_ERROR"
	}
}

func newDomainErr(kind error, code, msg string, retryAfterSec int64) error {
	return &DomainError{
		Kind:          kind,
		Code:          code,
		Message:       msg,
		RetryAfterSec: retryAfterSec,
	}
}

// Deps configures dependencies for Service.
type Deps struct {
	Config           config.Config
	LLM              llm.Provider
	FallbackLLM      llm.Provider
	Guardrail        guardrail.Engine
	Tools            tools.Executor
	Products         retriever.ProductRetriever
	Policies         policy.Retriever
	ShopPolicies     ShopPolicyProvider
	PublicShops      PublicShopDirectory
	SiteTemplates    *GRPCShopPolicyProvider
	LowStockProducts LowStockProductClient
	ChatReader       ChatMessageReader
	BannedKeywords   BannedKeywordChecker
	Quota            quota.Manager
	Store            store.Store
	HandoffLocker    HandoffLocker
	OutboxWakeCh     chan<- struct{}
	Metrics          *Metrics
	Logger           *slog.Logger
	Now              func() time.Time
}

// Service implements all AI assistant capabilities: SSE chat with RAG & tool calling,
// handoff to support agents, seller reports, product description drafting, seller reply
// suggestions, product review summarization, and feedback collection.
type Service struct {
	cfg              config.Config
	llm              llm.Provider
	fallbackLLM      llm.Provider
	guardrail        guardrail.Engine
	tools            tools.Executor
	products         retriever.ProductRetriever
	policies         policy.Retriever
	shopPolicies     ShopPolicyProvider
	publicShops      PublicShopDirectory
	siteTemplates    *GRPCShopPolicyProvider
	lowStockProducts LowStockProductClient
	chatReader       ChatMessageReader
	bannedKeywords   BannedKeywordChecker
	quota            quota.Manager
	store            store.Store
	handoffLock      HandoffLocker
	outboxWakeCh     chan<- struct{}
	metrics          *Metrics
	logger           *slog.Logger
	now              func() time.Time
}

// New constructs a Service from Deps with safe defaults.
func New(deps Deps) *Service {
	cfg := deps.Config
	if cfg.MinReviewsSummary <= 0 {
		cfg.MinReviewsSummary = 10
	}
	if cfg.CacheTTL <= 0 {
		cfg.CacheTTL = 10 * time.Minute
	}
	if cfg.ReviewSummaryTTL <= 0 {
		cfg.ReviewSummaryTTL = time.Hour
	}
	if cfg.ShopDailyCostLimitVND <= 0 {
		cfg.ShopDailyCostLimitVND = 50000
	}
	if cfg.LLMModel == "" {
		cfg.LLMModel = "claude-opus-5-5"
	}
	if strings.TrimSpace(cfg.PromptVersion) == "" {
		cfg.PromptVersion = promptVersion
	}

	nowFn := deps.Now
	if nowFn == nil {
		nowFn = time.Now
	}
	log := deps.Logger
	if log == nil {
		log = slog.Default()
	}
	m := deps.Metrics
	if m == nil {
		m = NewMetrics(nil)
	}

	svc := &Service{
		cfg:              cfg,
		llm:              deps.LLM,
		fallbackLLM:      deps.FallbackLLM,
		guardrail:        deps.Guardrail,
		tools:            deps.Tools,
		products:         deps.Products,
		policies:         deps.Policies,
		shopPolicies:     deps.ShopPolicies,
		publicShops:      deps.PublicShops,
		siteTemplates:    deps.SiteTemplates,
		lowStockProducts: deps.LowStockProducts,
		chatReader:       deps.ChatReader,
		bannedKeywords:   deps.BannedKeywords,
		quota:            deps.Quota,
		store:            deps.Store,
		handoffLock:      deps.HandoffLocker,
		outboxWakeCh:     deps.OutboxWakeCh,
		metrics:          m,
		logger:           log,
		now:              nowFn,
	}
	svc.RefreshEvalMetrics(context.Background())
	return svc
}

func (s *Service) wakeOutbox() {
	if s == nil || s.outboxWakeCh == nil {
		return
	}
	select {
	case s.outboxWakeCh <- struct{}{}:
	default:
	}
}

// FeedbackRequest carries user helpfulness feedback on an assistant answer (UC-AI13).
type FeedbackRequest struct {
	ConversationID string `json:"conversation_id"`
	MessageID      string `json:"message_id"`
	Helpful        bool   `json:"helpful"`
	Comment        string `json:"comment"`
}

// SubmitFeedback stores buyer/seller feedback for quality evaluation.
const maxFeedbackCommentRunes = 1000

// isValidSafeIdentifier accepts UUIDs and safe internal identifiers (`^[A-Za-z0-9_-]{1,64}$`),
// rejecting whitespace, control chars, prompt markup, or oversized values (H-20, M-24).
func isValidSafeIdentifier(s string) bool {
	if len(s) == 0 || len(s) > 64 {
		return false
	}
	for i := 0; i < len(s); i++ {
		c := s[i]
		isAlphaNum := (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')
		if !isAlphaNum && c != '-' && c != '_' {
			return false
		}
	}
	return true
}

func (s *Service) activePromptVersion() string {
	if s != nil {
		if v := strings.TrimSpace(s.cfg.PromptVersion); v != "" {
			return v
		}
	}
	return promptVersion
}

func (s *Service) activeModelName() string {
	if s != nil {
		if s.llm != nil && s.llm.Name() == "mock" {
			return "mock"
		}
		if m := strings.TrimSpace(s.cfg.LLMModel); m != "" {
			return m
		}
	}
	return "unknown"
}

func (s *Service) primaryModelCacheID() string {
	if s == nil {
		return "unknown"
	}
	providerName := ""
	if s.llm != nil {
		providerName = strings.TrimSpace(s.llm.Name())
	}
	model := strings.TrimSpace(s.activeModelName())
	if providerName != "" && providerName != model {
		return providerName + ":" + model
	}
	if model != "" {
		return model
	}
	return "unknown"
}

func (s *Service) SubmitFeedback(ctx context.Context, userID string, req FeedbackRequest) error {
	convID := strings.TrimSpace(req.ConversationID)
	msgID := strings.TrimSpace(req.MessageID)
	if convID == "" && msgID == "" {
		return newDomainErr(ErrInvalidArgument, "INVALID_ARGUMENT", "conversation_id or message_id is required", 0)
	}
	comment := strings.TrimSpace(req.Comment)
	if len([]rune(comment)) > maxFeedbackCommentRunes {
		return newDomainErr(ErrInvalidArgument, "INVALID_ARGUMENT", "comment exceeds maximum length of 1000 characters", 0)
	}
	promptVersion := s.activePromptVersion()
	model := s.activeModelName()
	if s.store == nil {
		s.metrics.IncFeedback(req.Helpful, promptVersion, model)
		return nil
	}
	callerID := strings.TrimSpace(userID)
	var convByID *store.Conversation
	if convID != "" {
		found, err := s.store.GetConversation(ctx, convID)
		if err != nil {
			if errors.Is(err, store.ErrNotFound) {
				return newDomainErr(ErrNotFound, "NOT_FOUND", "Không tìm thấy hội thoại để gửi phản hồi.", 0)
			}
			return fmt.Errorf("lookup conversation for feedback: %w", err)
		}
		convByID = found
	}
	var convByMsg *store.Conversation
	if msgID != "" {
		found, err := s.store.GetConversationByMessageID(ctx, msgID)
		if err != nil {
			if errors.Is(err, store.ErrNotFound) {
				return newDomainErr(ErrNotFound, "NOT_FOUND", "Không tìm thấy tin nhắn để gửi phản hồi.", 0)
			}
			return fmt.Errorf("lookup conversation by message for feedback: %w", err)
		}
		convByMsg = found
	}
	if convByID != nil && convByMsg != nil && convByID.ID != convByMsg.ID {
		return newDomainErr(ErrInvalidArgument, "INVALID_ARGUMENT", "Tin nhắn không thuộc hội thoại đã chọn.", 0)
	}
	conv := convByID
	if conv == nil {
		conv = convByMsg
	}
	if conv == nil {
		return newDomainErr(ErrNotFound, "NOT_FOUND", "Không tìm thấy hội thoại để gửi phản hồi.", 0)
	}
	if conv.IsPreview {
		return newDomainErr(ErrInvalidArgument, "PREVIEW_FEEDBACK_NOT_ALLOWED", "Phiên chạy thử không hỗ trợ gửi đánh giá phản hồi.", 0)
	}
	if strings.TrimSpace(conv.UserID) == "" || callerID == "" || strings.TrimSpace(conv.UserID) != callerID {
		return newDomainErr(ErrForbidden, "FORBIDDEN", "Bạn không có quyền gửi phản hồi cho hội thoại này.", 0)
	}
	if convID == "" {
		convID = conv.ID
	}
	if err := s.store.SaveFeedback(ctx, store.Feedback{
		ConversationID: convID,
		MessageID:      msgID,
		UserID:         callerID,
		Helpful:        req.Helpful,
		Comment:        comment,
		PromptVersion:  promptVersion,
		Model:          model,
		CreatedAt:      s.now().UTC(),
	}); err != nil {
		return err
	}
	s.metrics.IncFeedback(req.Helpful, promptVersion, model)
	return nil
}

func (s *Service) subjectKey(cc tools.CallContext, clientIP string) string {
	if strings.TrimSpace(cc.UserID) != "" {
		return "user:" + strings.TrimSpace(cc.UserID)
	}
	if strings.TrimSpace(clientIP) != "" {
		return "ip:" + strings.TrimSpace(clientIP)
	}
	return "anon"
}

func (s *Service) selectProvider(ctx context.Context) (llm.Provider, string, error) {
	return s.selectProviderForFeature(ctx, "chat", true)
}

// selectProviderSecondary temporarily disables secondary features (review summaries,
// reply suggestions, description drafts) before primary chat when the daily VND budget
// is exceeded (UC-AI14).
func (s *Service) selectProviderSecondary(ctx context.Context, feature string) (llm.Provider, string, error) {
	return s.selectProviderForFeature(ctx, feature, false)
}

func (s *Service) selectProviderForFeature(ctx context.Context, feature string, allowFallbackOnBudget bool) (llm.Provider, string, error) {
	if s.llm == nil {
		return nil, "", errors.New("llm provider not configured")
	}
	if s.quota != nil {
		dec, err := s.quota.CheckDailyCost(ctx)
		if err != nil {
			s.logger.WarnContext(ctx, "quota check daily cost failed; continuing with primary provider", slog.String("error", err.Error()))
		} else if !dec.Allowed {
			if !allowFallbackOnBudget {
				s.metrics.IncGuardrailBlock("budget_secondary_disabled", "quota")
				s.logger.WarnContext(ctx, "daily cost budget exceeded; temporarily disabling secondary feature",
					slog.String("feature", feature),
				)
				return nil, "", newDomainErr(
					ErrBudgetExceeded,
					"BUDGET_EXCEEDED",
					"Tính năng phụ tạm thời tắt do hệ thống Trợ lý AI đã đạt giới hạn sử dụng ngày hôm nay. Vui lòng thử lại sau.",
					dec.RetryAfterSec,
				)
			}
			if s.fallbackLLM != nil {
				hardLimit := s.dailyCostHardLimitVND(dec.LimitCostVND)
				if hardLimit > 0 && dec.UsedCostVND >= hardLimit {
					s.metrics.IncGuardrailBlock("budget_hard_cap", "quota")
					s.logger.WarnContext(ctx, "daily cost hard cap exceeded; stopping fallback model",
						slog.String("feature", feature),
						slog.Int64("used_cost_vnd", dec.UsedCostVND),
						slog.Int64("hard_limit_vnd", hardLimit),
					)
					return nil, "", newDomainErr(
						ErrBudgetExceeded,
						"BUDGET_EXCEEDED",
						"Hệ thống Trợ lý AI đã đạt giới hạn sử dụng tối đa ngày hôm nay. Vui lòng thử lại sau.",
						dec.RetryAfterSec,
					)
				}
				model := s.cfg.LLMFallbackModel
				if model == "" {
					model = s.fallbackLLM.Name()
				}
				s.logger.WarnContext(ctx, "daily cost budget exceeded; degrading to fallback model",
					slog.String("feature", feature),
					slog.String("fallback_model", model),
				)
				return s.fallbackLLM, model, nil
			}
			return nil, "", newDomainErr(
				ErrBudgetExceeded,
				"BUDGET_EXCEEDED",
				"Hệ thống Trợ lý AI đã đạt giới hạn sử dụng ngày hôm nay. Vui lòng thử lại sau.",
				dec.RetryAfterSec,
			)
		}
	}
	model := s.cfg.LLMModel
	if s.llm.Name() == "mock" {
		model = "mock"
	}
	return s.llm, model, nil
}

// dailyCostHardLimitVND returns the hard VND budget ceiling for fallbackLLM (pure int64 VND).
// Defaults to 1.5x the soft daily limit when ASSISTANT_DAILY_COST_HARD_LIMIT_VND is unset.
func (s *Service) dailyCostHardLimitVND(softLimit int64) int64 {
	if s.cfg.DailyCostHardLimitVND > 0 {
		if softLimit > 0 && s.cfg.DailyCostHardLimitVND < softLimit {
			return softLimit
		}
		return s.cfg.DailyCostHardLimitVND
	}
	if softLimit <= 0 {
		return 0
	}
	return softLimit + softLimit/2
}

func (s *Service) checkAndReserveQuota(ctx context.Context, subject string, estimatedTokens int64) error {
	if s.quota == nil {
		return nil
	}
	if estimatedTokens <= 0 {
		estimatedTokens = 100
	}
	dec, err := s.quota.CheckAndReserveTokens(ctx, subject, estimatedTokens)
	if err != nil {
		s.logger.WarnContext(ctx, "quota check tokens failed; failing open", slog.String("error", err.Error()))
		return nil
	}
	if !dec.Allowed {
		return newDomainErr(
			ErrRateLimited,
			"RATE_LIMITED",
			"Bạn đã đạt hạn mức sử dụng Trợ lý AI trong ngày. Vui lòng thử lại sau.",
			dec.RetryAfterSec,
		)
	}
	return nil
}

func (s *Service) effectiveShopDailyCostLimitVND(ctx context.Context, shopID string, profileLimitVND int64) int64 {
	if profileLimitVND > 0 {
		return profileLimitVND
	}
	shopID = strings.TrimSpace(shopID)
	if shopID != "" && s.store != nil {
		if prof, _, err := s.store.GetShopAssistantProfile(ctx, shopID); err == nil && prof.DailyCostLimitVND > 0 {
			return prof.DailyCostLimitVND
		}
	}
	if s.cfg.ShopDailyCostLimitVND > 0 {
		return s.cfg.ShopDailyCostLimitVND
	}
	return 50000
}

func (s *Service) checkShopDailyCost(ctx context.Context, shopID string, profileLimitVND int64) (int64, error) {
	shopID = strings.TrimSpace(shopID)
	if s.quota == nil || shopID == "" {
		return 0, nil
	}
	limit := s.effectiveShopDailyCostLimitVND(ctx, shopID, profileLimitVND)
	if limit <= 0 {
		return 0, nil
	}
	dec, err := s.quota.CheckShopDailyCost(ctx, shopID, limit)
	if err != nil {
		s.logger.WarnContext(ctx, "shop daily cost check failed; failing open",
			slog.String("shop_id", shopID),
			slog.String("error", err.Error()),
		)
		return limit, nil
	}
	if !dec.Allowed {
		s.metrics.IncGuardrailBlock("shop_budget_exceeded", "quota")
		return limit, newDomainErr(
			ErrBudgetExceeded,
			"SHOP_BUDGET_EXCEEDED",
			"Trợ lý AI của cửa hàng tạm ngừng trong hôm nay. Bạn có thể nhắn tin cho cửa hàng.",
			dec.RetryAfterSec,
		)
	}
	return limit, nil
}

func (s *Service) reconcileQuotaForShop(ctx context.Context, subject, shopID string, estimatedTokens int64, usage llm.Usage, shopLimitVND int64) {
	if s.quota == nil {
		return
	}
	delta := int64(usage.TotalTokens) - estimatedTokens
	if delta != 0 {
		if err := s.quota.RecordActualTokens(ctx, subject, delta); err != nil {
			s.logger.WarnContext(ctx, "failed to reconcile actual tokens", slog.String("error", err.Error()))
		}
	}
	if usage.CostVND > 0 {
		if _, err := s.quota.RecordCostVND(ctx, usage.CostVND); err != nil {
			s.logger.WarnContext(ctx, "failed to record daily VND cost", slog.String("error", err.Error()))
		}
		if sid := strings.TrimSpace(shopID); sid != "" {
			limit := shopLimitVND
			if limit <= 0 {
				limit = s.cfg.ShopDailyCostLimitVND
			}
			if _, err := s.quota.RecordShopCostVND(ctx, sid, usage.CostVND, limit); err != nil {
				s.logger.WarnContext(ctx, "failed to record shop daily VND cost",
					slog.String("shop_id", sid),
					slog.String("error", err.Error()),
				)
			}
		}
	}
}

func (s *Service) recordUsageLog(
	ctx context.Context,
	userID, shopID, endpoint, model string,
	usage llm.Usage,
	latencyMs, ttftMs int64,
	cacheHit bool,
	blockedReason string,
) {
	s.recordUsageLogWithConv(ctx, userID, shopID, "", endpoint, model, usage, latencyMs, ttftMs, cacheHit, blockedReason)
}

func (s *Service) recordUsageLogWithConv(
	ctx context.Context,
	userID, shopID, convID, endpoint, model string,
	usage llm.Usage,
	latencyMs, ttftMs int64,
	cacheHit bool,
	blockedReason string,
) {
	s.metrics.AddTokens(endpoint, model, usage.InputTokens, usage.OutputTokens)
	s.metrics.AddCacheTokens(endpoint, model, usage.CacheCreationInputTokens, usage.CacheReadInputTokens)
	s.metrics.AddCostVND(endpoint, model, usage.CostVND)
	if strings.TrimSpace(blockedReason) == "" {
		s.metrics.IncQualityResponse(endpoint, s.activePromptVersion(), model)
	}
	if s.store == nil {
		return
	}
	err := s.store.SaveUsageLog(ctx, store.UsageLog{
		TraceID:                  telemetry.TraceIDFromContext(ctx),
		UserID:                   userID,
		ShopID:                   shopID,
		ConversationID:           strings.TrimSpace(convID),
		Endpoint:                 endpoint,
		Model:                    model,
		InputTokens:              usage.InputTokens,
		CacheCreationInputTokens: usage.CacheCreationInputTokens,
		CacheReadInputTokens:     usage.CacheReadInputTokens,
		OutputTokens:             usage.OutputTokens,
		CostVND:                  usage.CostVND,
		LatencyMs:                latencyMs,
		TTFTMs:                   ttftMs,
		CacheHit:                 cacheHit,
		BlockedReason:            blockedReason,
		CreatedAt:                s.now().UTC(),
	})
	if err != nil {
		s.logger.WarnContext(ctx, "failed to persist assistant usage log", slog.String("error", err.Error()))
	}
}

func normalizeCacheQuery(q string) string {
	fields := strings.Fields(strings.ToLower(strings.TrimSpace(q)))
	return strings.Join(fields, " ")
}

func hashCacheKey(prefix string, parts ...string) string {
	h := sha256.New()
	for _, p := range parts {
		_, _ = h.Write([]byte(p))
		_, _ = h.Write([]byte{0})
	}
	return prefix + ":" + hex.EncodeToString(h.Sum(nil))
}

func extractJSONObject(raw string) string {
	s := strings.TrimSpace(raw)
	if strings.HasPrefix(s, "```") {
		if idx := strings.IndexByte(s, '\n'); idx >= 0 {
			s = s[idx+1:]
		}
		if end := strings.LastIndex(s, "```"); end >= 0 {
			s = s[:end]
		}
		s = strings.TrimSpace(s)
	}
	start := strings.IndexByte(s, '{')
	end := strings.LastIndexByte(s, '}')
	if start >= 0 && end > start {
		return s[start : end+1]
	}
	return s
}

func formatVND(amount int64) string {
	neg := amount < 0
	if neg {
		amount = -amount
	}
	raw := fmt.Sprintf("%d", amount)
	n := len(raw)
	if n <= 3 {
		if neg {
			return "-" + raw + "₫"
		}
		return raw + "₫"
	}
	var b strings.Builder
	if neg {
		b.WriteByte('-')
	}
	rem := n % 3
	if rem > 0 {
		b.WriteString(raw[:rem])
		b.WriteByte('.')
	}
	for i := rem; i < n; i += 3 {
		if i > rem {
			b.WriteByte('.')
		}
		b.WriteString(raw[i : i+3])
	}
	b.WriteString("₫")
	return b.String()
}
