package router

import (
	"encoding/json"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/services/gateway/internal/httpx"
)

const (
	siteRulePrefix         = "SITE_PUBLISH_RULE_KEY_"
	siteReviewKindPrefix   = "SITE_PUBLISH_REVIEW_KIND_"
	siteReviewStatusPrefix = "SITE_PUBLISH_REVIEW_STATUS_"
)

type siteReviewReasonDTO struct {
	Rule            string   `json:"rule"`
	Field           string   `json:"field,omitempty"`
	Terms           []string `json:"terms,omitempty"`
	ScanUnavailable bool     `json:"scan_unavailable,omitempty"`
}

type siteReviewDTO struct {
	ID                string                `json:"id"`
	SiteID            string                `json:"site_id"`
	ShopID            string                `json:"shop_id"`
	ShopName          string                `json:"shop_name,omitempty"`
	Subdomain         string                `json:"subdomain,omitempty"`
	Kind              string                `json:"kind"`
	Status            string                `json:"status"`
	PageID            string                `json:"page_id,omitempty"`
	PageTitle         string                `json:"page_title,omitempty"`
	VersionID         string                `json:"version_id,omitempty"`
	Note              string                `json:"note"`
	Reasons           []siteReviewReasonDTO `json:"reasons"`
	RequiredApprovals int32                 `json:"required_approvals"`
	ApprovalCount     int32                 `json:"approval_count"`
	SubmittedBy       string                `json:"submitted_by"`
	CreatedAt         string                `json:"created_at,omitempty"`
	ClosedAt          string                `json:"closed_at,omitempty"`
	ClosedReason      string                `json:"closed_reason,omitempty"`
}

type siteReviewDecisionDTO struct {
	DecidedBy string `json:"decided_by"`
	Decision  string `json:"decision"`
	Reason    string `json:"reason"`
	CreatedAt string `json:"created_at,omitempty"`
}

type sitePublishRuleDTO struct {
	Rule              string `json:"rule"`
	Enabled           bool   `json:"enabled"`
	RequiredApprovals int32  `json:"required_approvals"`
	LookbackDays      int32  `json:"lookback_days,omitempty"`
	UpdatedBy         string `json:"updated_by,omitempty"`
	UpdatedAt         string `json:"updated_at,omitempty"`
}

func mapSiteReview(v *userv1.SitePublishReview) *siteReviewDTO {
	if v == nil {
		return nil
	}
	reasons := make([]siteReviewReasonDTO, 0, len(v.GetReasons()))
	for _, r := range v.GetReasons() {
		reasons = append(reasons, siteReviewReasonDTO{
			Rule:            strings.TrimPrefix(r.GetRule().String(), siteRulePrefix),
			Field:           r.GetField(),
			Terms:           r.GetTerms(),
			ScanUnavailable: r.GetScanUnavailable(),
		})
	}
	return &siteReviewDTO{
		ID:                v.GetId(),
		SiteID:            v.GetSiteId(),
		ShopID:            v.GetShopId(),
		ShopName:          v.GetShopName(),
		Subdomain:         v.GetSubdomain(),
		Kind:              strings.TrimPrefix(v.GetKind().String(), siteReviewKindPrefix),
		Status:            strings.TrimPrefix(v.GetStatus().String(), siteReviewStatusPrefix),
		PageID:            v.GetPageId(),
		PageTitle:         v.GetPageTitle(),
		VersionID:         v.GetVersionId(),
		Note:              v.GetNote(),
		Reasons:           reasons,
		RequiredApprovals: v.GetRequiredApprovals(),
		ApprovalCount:     v.GetApprovalCount(),
		SubmittedBy:       v.GetSubmittedBy(),
		CreatedAt:         httpx.FormatTimestamp(v.GetCreatedAt()),
		ClosedAt:          httpx.FormatTimestamp(v.GetClosedAt()),
		ClosedReason:      v.GetClosedReason(),
	}
}

func mapSitePublishRules(rules []*userv1.SitePublishRule) []sitePublishRuleDTO {
	out := make([]sitePublishRuleDTO, 0, len(rules))
	for _, r := range rules {
		out = append(out, sitePublishRuleDTO{
			Rule:              strings.TrimPrefix(r.GetRule().String(), siteRulePrefix),
			Enabled:           r.GetEnabled(),
			RequiredApprovals: r.GetRequiredApprovals(),
			LookbackDays:      r.GetLookbackDays(),
			UpdatedBy:         r.GetUpdatedBy(),
			UpdatedAt:         httpx.FormatTimestamp(r.GetUpdatedAt()),
		})
	}
	return out
}

// publishOutcome tells the client whether visitors already see the content.
func publishOutcome(review *userv1.SitePublishReview) string {
	if review != nil {
		return "PENDING_REVIEW"
	}
	return "PUBLISHED"
}

// contentJSON returns submitted or live content as an object, or null when there is none.
func contentJSON(raw string) json.RawMessage {
	if strings.TrimSpace(raw) == "" {
		return json.RawMessage("null")
	}
	return rawConfigJSON(raw)
}

func siteReviewID(w http.ResponseWriter, r *http.Request) (string, bool) {
	id := strings.TrimSpace(chi.URLParam(r, "id"))
	if !isValidResourceID(id) {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "invalid review id")
		return "", false
	}
	return id, true
}

// handleSellerCancelSiteReview withdraws a waiting request; user-service checks that it belongs to the
// shop in the caller's token.
func (h *handler) handleSellerCancelSiteReview(w http.ResponseWriter, r *http.Request) {
	if _, ok := requireSellerShopID(w, r); !ok {
		return
	}
	id, ok := siteReviewID(w, r)
	if !ok {
		return
	}
	ctx, cancel := h.clients.OutgoingContext(r.Context())
	defer cancel()

	resp, err := h.clients.User.CancelSitePublishReview(ctx, &userv1.CancelSitePublishReviewRequest{ReviewId: id})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"review": mapSiteReview(resp.GetReview())})
}

func (h *handler) handleAdminListSiteReviews(w http.ResponseWriter, r *http.Request) {
	page, pageSize, err := httpx.ParsePagination(r)
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", err.Error())
		return
	}
	var st userv1.SitePublishReviewStatus
	if raw := strings.ToUpper(strings.TrimSpace(r.URL.Query().Get("status"))); raw != "" && raw != "ALL" {
		n, ok := userv1.SitePublishReviewStatus_value[siteReviewStatusPrefix+raw]
		if !ok || n == 0 {
			httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "status must be PENDING, APPROVED, REJECTED or CANCELLED")
			return
		}
		st = userv1.SitePublishReviewStatus(n)
	}
	ctx, cancel := h.clients.OutgoingContext(r.Context())
	defer cancel()

	resp, err := h.clients.User.ListSitePublishReviews(ctx, &userv1.ListSitePublishReviewsRequest{
		Status: st, Page: page, PageSize: pageSize,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}
	reviews := make([]*siteReviewDTO, 0, len(resp.GetReviews()))
	for _, v := range resp.GetReviews() {
		reviews = append(reviews, mapSiteReview(v))
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"reviews": reviews, "page": page, "page_size": pageSize, "total": resp.GetTotal(),
	})
}

func (h *handler) handleAdminGetSiteReview(w http.ResponseWriter, r *http.Request) {
	id, ok := siteReviewID(w, r)
	if !ok {
		return
	}
	ctx, cancel := h.clients.OutgoingContext(r.Context())
	defer cancel()

	resp, err := h.clients.User.GetSitePublishReview(ctx, &userv1.GetSitePublishReviewRequest{ReviewId: id})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}
	decisions := make([]siteReviewDecisionDTO, 0, len(resp.GetDecisions()))
	for _, d := range resp.GetDecisions() {
		decisions = append(decisions, siteReviewDecisionDTO{
			DecidedBy: d.GetDecidedBy(),
			Decision:  strings.TrimPrefix(d.GetDecision().String(), "REVIEW_DECISION_"),
			Reason:    d.GetReason(),
			CreatedAt: httpx.FormatTimestamp(d.GetCreatedAt()),
		})
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"review":    mapSiteReview(resp.GetReview()),
		"snapshot":  contentJSON(resp.GetReview().GetSnapshotJson()),
		"live":      contentJSON(resp.GetLiveJson()),
		"decisions": decisions,
	})
}

func (h *handler) handleAdminDecideSiteReview(w http.ResponseWriter, r *http.Request) {
	id, ok := siteReviewID(w, r)
	if !ok {
		return
	}
	var body struct {
		Decision string `json:"decision"`
		Reason   string `json:"reason"`
	}
	if err := httpx.DecodeJSON(r, &body); err != nil {
		httpx.WriteDecodeError(w, r, err)
		return
	}
	decision := parseReviewDecision(body.Decision)
	if decision != userv1.ReviewDecision_REVIEW_DECISION_APPROVE && decision != userv1.ReviewDecision_REVIEW_DECISION_REJECT {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "decision must be APPROVE or REJECT")
		return
	}
	ctx, cancel := h.clients.OutgoingContext(r.Context())
	defer cancel()

	resp, err := h.clients.User.DecideSitePublishReview(ctx, &userv1.DecideSitePublishReviewRequest{
		ReviewId: id, Decision: decision, Reason: body.Reason,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"review": mapSiteReview(resp.GetReview())})
}

func (h *handler) handleAdminListSitePublishRules(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := h.clients.OutgoingContext(r.Context())
	defer cancel()

	resp, err := h.clients.User.ListSitePublishRules(ctx, &userv1.ListSitePublishRulesRequest{})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"rules": mapSitePublishRules(resp.GetRules()), "reviewer_count": resp.GetReviewerCount(),
	})
}

func (h *handler) handleAdminUpdateSitePublishRules(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Rules []struct {
			Rule              string `json:"rule"`
			Enabled           *bool  `json:"enabled"`
			RequiredApprovals int32  `json:"required_approvals"`
			LookbackDays      int32  `json:"lookback_days"`
		} `json:"rules"`
	}
	if err := httpx.DecodeJSON(r, &body); err != nil {
		httpx.WriteDecodeError(w, r, err)
		return
	}
	req := &userv1.UpdateSitePublishRulesRequest{}
	for _, in := range body.Rules {
		key := userv1.SitePublishRuleKey_value[siteRulePrefix+strings.ToUpper(strings.TrimSpace(in.Rule))]
		if key == 0 {
			httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "rule must be KEYWORD, FIRST_PUBLISH, PAST_VIOLATION or ALL")
			return
		}
		// A missing flag must not silently switch a safety rule off.
		if in.Enabled == nil {
			httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "enabled is required for every rule")
			return
		}
		req.Rules = append(req.Rules, &userv1.SitePublishRule{
			Rule: userv1.SitePublishRuleKey(key), Enabled: *in.Enabled,
			RequiredApprovals: in.RequiredApprovals, LookbackDays: in.LookbackDays,
		})
	}
	ctx, cancel := h.clients.OutgoingContext(r.Context())
	defer cancel()

	resp, err := h.clients.User.UpdateSitePublishRules(ctx, req)
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"rules": mapSitePublishRules(resp.GetRules())})
}
