package service

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/moderation"
	"github.com/nexusmart/core/services/user/internal/db"
	"github.com/nexusmart/core/services/user/internal/events"
	"github.com/nexusmart/core/services/user/internal/site"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"
)

// KeywordRules returns the platform's active banned-keyword rules (moderation.RuleCache in production).
type KeywordRules interface {
	Rules(ctx context.Context) ([]moderation.CompiledRule, error)
}

const (
	publishRuleKeyword       = "KEYWORD"
	publishRuleFirstPublish  = "FIRST_PUBLISH"
	publishRulePastViolation = "PAST_VIOLATION"
	publishRuleAll           = "ALL"

	reviewKindSite     = "SITE"
	reviewKindRollback = "ROLLBACK"
	reviewKindPage     = "PAGE"

	reviewStatusPending   = "PENDING"
	reviewStatusApproved  = "APPROVED"
	reviewStatusRejected  = "REJECTED"
	reviewStatusCancelled = "CANCELLED"

	maxReviewReasonRunes = 500
)

var (
	errSiteReviewNotFound = status.Error(codes.NotFound, "Không tìm thấy yêu cầu duyệt.")
	errSiteReviewClosed   = status.Error(codes.FailedPrecondition, "SITE_REVIEW_CLOSED: Yêu cầu này đã được xử lý hoặc người bán đã rút.")
	errSiteReviewOwn      = status.Error(codes.PermissionDenied, "SITE_REVIEW_SELF: Người gửi không được tự duyệt yêu cầu của mình.")
	errSiteReviewTwice    = status.Error(codes.AlreadyExists, "SITE_REVIEW_ALREADY_DECIDED: Bạn đã duyệt yêu cầu này. Cần một người khác duyệt tiếp.")
)

// reviewReason is stored in site_publish_reviews.reasons.
type reviewReason struct {
	Rule            string   `json:"rule"`
	Field           string   `json:"field,omitempty"`
	Terms           []string `json:"terms,omitempty"`
	ScanUnavailable bool     `json:"scan_unavailable,omitempty"`
}

// pageSnapshot is the submitted content of a site page.
type pageSnapshot struct {
	Title           string          `json:"title"`
	MetaTitle       string          `json:"meta_title"`
	MetaDescription string          `json:"meta_description"`
	OGImageURL      string          `json:"og_image_url"`
	Blocks          json.RawMessage `json:"blocks"`
}

// loadedKeywords is the keyword list read before the transaction opens, so no gRPC call holds row locks.
type loadedKeywords struct {
	rules     []moderation.CompiledRule
	available bool
}

func (s *Server) loadKeywords(ctx context.Context) loadedKeywords {
	if s.opts.Keywords == nil {
		return loadedKeywords{}
	}
	rules, err := s.opts.Keywords.Rules(ctx)
	if err != nil {
		s.log.ErrorContext(ctx, "banned keywords unavailable for site review", slog.String("error", err.Error()))
		return loadedKeywords{}
	}
	return loadedKeywords{rules: rules, available: true}
}

type keywordHits struct {
	blocked []string // "field: term, term", for the seller's message
	reasons []reviewReason
}

func (k loadedKeywords) scan(fields []site.TextField) keywordHits {
	var out keywordHits
	for _, f := range fields {
		res := moderation.MatchCompiled(k.rules, f.Text)
		if len(res.BlockedTerms) > 0 {
			out.blocked = append(out.blocked, f.Path+": "+strings.Join(res.BlockedTerms, ", "))
		}
		if len(res.FlaggedTerms) > 0 {
			out.reasons = append(out.reasons, reviewReason{Rule: publishRuleKeyword, Field: f.Path, Terms: res.FlaggedTerms})
		}
	}
	return out
}

func bannedContentError(hits []string) error {
	return status.Errorf(codes.InvalidArgument, "BANNED_CONTENT: site contains banned keywords: %s", strings.Join(hits, "; "))
}

func publishRulesByKey(ctx context.Context, q db.Querier) (map[string]db.SitePublishRule, error) {
	rows, err := q.ListSitePublishRules(ctx)
	if err != nil {
		return nil, err
	}
	out := make(map[string]db.SitePublishRule, len(rows))
	for _, r := range rows {
		out[r.Rule] = r
	}
	return out, nil
}

// publishSubmission is one attempt to put storefront content live.
type publishSubmission struct {
	site      db.Site
	kind      string
	pageID    string
	versionID string
	pageSlug  string
	content   []byte // canonical config, or pageSnapshot JSON for PAGE
	note      string
	claims    *auth.Claims
}

// reviewOrPass applies the publish rules inside the caller's transaction, which must hold the shop and
// site locks. It returns nil when the content may go live now, the new PENDING review when it must
// wait, or a BANNED_CONTENT error. Either way an older pending request for the same target is
// cancelled, because this submission replaces it.
func (s *Server) reviewOrPass(ctx context.Context, q db.Querier, kw loadedKeywords, sub publishSubmission) (*db.SitePublishReview, error) {
	rules, err := publishRulesByKey(ctx, q)
	if err != nil {
		return nil, err
	}
	var (
		reasons   []reviewReason
		approvals int32
	)
	hit := func(rule db.SitePublishRule, rs ...reviewReason) {
		reasons = append(reasons, rs...)
		approvals = max(approvals, rule.RequiredApprovals)
	}

	if rule := rules[publishRuleKeyword]; rule.Enabled {
		if !kw.available {
			hit(rule, reviewReason{Rule: publishRuleKeyword, ScanUnavailable: true})
		} else {
			fields, xErr := site.ExtractTexts(sub.content)
			if xErr != nil {
				return nil, xErr
			}
			fields = append(fields, site.TextField{Path: "subdomain", Text: sub.site.Subdomain})
			if sub.pageSlug != "" {
				fields = append(fields, site.TextField{Path: "slug", Text: sub.pageSlug})
			}
			found := kw.scan(fields)
			if len(found.blocked) > 0 {
				return nil, bannedContentError(found.blocked)
			}
			if len(found.reasons) > 0 {
				hit(rule, found.reasons...)
			}
		}
	}
	if rule := rules[publishRuleFirstPublish]; rule.Enabled && sub.site.PublishedVersionID == nil {
		hit(rule, reviewReason{Rule: publishRuleFirstPublish})
	}
	if rule := rules[publishRulePastViolation]; rule.Enabled {
		n, cErr := q.CountShopContentViolationsSince(ctx, db.CountShopContentViolationsSinceParams{
			ShopID:    sub.site.ShopID,
			CreatedAt: s.now().Add(-time.Duration(rule.LookbackDays) * 24 * time.Hour),
		})
		if cErr != nil {
			return nil, cErr
		}
		if n > 0 {
			hit(rule, reviewReason{Rule: publishRulePastViolation})
		}
	}
	if rule := rules[publishRuleAll]; rule.Enabled {
		hit(rule, reviewReason{Rule: publishRuleAll})
	}

	if sub.kind == reviewKindPage {
		_, err = q.CancelPendingPageReview(ctx, sub.pageID)
	} else {
		_, err = q.CancelPendingSiteReview(ctx, sub.site.ID)
	}
	if err != nil {
		return nil, err
	}
	if len(reasons) == 0 {
		return nil, nil
	}

	reasonsJSON, err := json.Marshal(reasons)
	if err != nil {
		return nil, err
	}
	params := db.CreateSitePublishReviewParams{
		ID:                uuid.NewString(),
		SiteID:            sub.site.ID,
		ShopID:            sub.site.ShopID,
		Kind:              sub.kind,
		Snapshot:          sub.content,
		Note:              sub.note,
		Reasons:           reasonsJSON,
		RequiredApprovals: approvals,
		SubmittedBy:       sub.claims.UserID(),
	}
	if sub.pageID != "" {
		params.PageID = &sub.pageID
	}
	if sub.versionID != "" {
		params.VersionID = &sub.versionID
	}
	review, err := q.CreateSitePublishReview(ctx, params)
	if err != nil {
		return nil, err
	}
	if err = s.auditSiteReview(ctx, q, sub.claims, "site_review.submit", nil, &review, sub.note); err != nil {
		return nil, err
	}
	return &review, nil
}

// checkLiveName refuses a BLOCK keyword in a name that changes a live address as soon as it is saved
// (subdomain, page slug). Content rules do not apply here: only the publish paths create reviews.
func checkLiveName(ctx context.Context, q db.Querier, kw loadedKeywords, field, value string, live bool) error {
	rules, err := publishRulesByKey(ctx, q)
	if err != nil {
		return err
	}
	if !rules[publishRuleKeyword].Enabled {
		return nil
	}
	if !kw.available {
		if live {
			return status.Error(codes.Unavailable, "Chưa kiểm tra được từ khóa cấm. Vui lòng thử lại sau ít phút.")
		}
		return nil // publishing scans it again
	}
	if found := kw.scan([]site.TextField{{Path: field, Text: value}}); len(found.blocked) > 0 {
		return bannedContentError(found.blocked)
	}
	return nil
}

func (s *Server) auditSiteReview(ctx context.Context, q db.Querier, claims *auth.Claims, action string, before, after *db.SitePublishReview, reason string) error {
	snap := func(r *db.SitePublishReview) string {
		if r == nil {
			return "{}"
		}
		return marshalAuditJSON(map[string]any{
			"id": r.ID, "site_id": r.SiteID, "shop_id": r.ShopID, "kind": r.Kind, "status": r.Status,
			"required_approvals": r.RequiredApprovals, "reasons": json.RawMessage(r.Reasons),
		})
	}
	_, err := q.InsertAuditLog(ctx, db.InsertAuditLogParams{
		ID:         uuid.NewString(),
		ActorID:    claims.UserID(),
		ActorRole:  claims.Role,
		Action:     action,
		TargetType: "site_review",
		TargetID:   after.ID,
		BeforeJSON: snap(before),
		AfterJSON:  snap(after),
		Reason:     reason,
		IPAddress:  auditIPFromContext(ctx, claims, ""),
	})
	return err
}

// DecideSitePublishReview records one reviewer's decision. A rejection closes the request. The approval
// that reaches required_approvals publishes the submitted snapshot in the same transaction.
func (s *Server) DecideSitePublishReview(ctx context.Context, req *userv1.DecideSitePublishReviewRequest) (*userv1.DecideSitePublishReviewResponse, error) {
	claims, err := s.requireCapability(ctx, auth.CapSitesReview)
	if err != nil {
		return nil, err
	}
	if !isValidUUID(claims.UserID()) {
		return nil, status.Error(codes.Unauthenticated, "invalid actor user id")
	}
	reviewID := strings.TrimSpace(req.GetReviewId())
	if !isValidUUID(reviewID) {
		return nil, errSiteReviewNotFound
	}
	reason := strings.TrimSpace(req.GetReason())
	if strings.ContainsRune(reason, 0) || utf8.RuneCountInString(reason) > maxReviewReasonRunes {
		return nil, status.Errorf(codes.InvalidArgument, "Lý do tối đa %d ký tự.", maxReviewReasonRunes)
	}
	var decision string
	switch req.GetDecision() {
	case userv1.ReviewDecision_REVIEW_DECISION_APPROVE:
		decision = "APPROVE"
	case userv1.ReviewDecision_REVIEW_DECISION_REJECT:
		decision = "REJECT"
		if reason == "" {
			return nil, status.Error(codes.InvalidArgument, "Vui lòng nhập lý do từ chối.")
		}
	default:
		return nil, status.Error(codes.InvalidArgument, "decision must be APPROVE or REJECT")
	}

	// Read once without a lock to learn the shop: locks are taken shop, site, page, then review.
	peek, err := s.store.GetSitePublishReview(ctx, reviewID)
	if err != nil {
		if isNotFoundErr(err) {
			return nil, errSiteReviewNotFound
		}
		return nil, status.Error(codes.Internal, "failed to load site review")
	}
	kw := s.loadKeywords(ctx)

	var result db.SitePublishReview
	var approvals int32
	err = s.withSiteDNSTx(ctx, peek.ShopID, "approve", func(q db.Querier, dns *siteDNSChange) error {
		shop, txErr := q.GetShopByIDForUpdate(ctx, peek.ShopID)
		if txErr != nil {
			return txErr
		}
		st, txErr := q.GetSiteByIDForUpdate(ctx, peek.SiteID)
		if txErr != nil {
			return txErr
		}
		var page db.SitePage
		if peek.Kind == reviewKindPage && decision == "APPROVE" {
			if page, txErr = lockSitePage(ctx, q, peek.ShopID, *peek.PageID); txErr != nil {
				return txErr
			}
		}
		review, txErr := q.GetSitePublishReviewForUpdate(ctx, reviewID)
		if txErr != nil {
			return txErr
		}
		if review.Status != reviewStatusPending {
			return errSiteReviewClosed
		}
		if review.SubmittedBy == claims.UserID() {
			return errSiteReviewOwn
		}
		if decision == "APPROVE" {
			if txErr = checkShopActiveForSiteAction(shop.Status, "publish site"); txErr != nil {
				return txErr
			}
			if st.Status == SiteStatusSuspended {
				return status.Error(codes.FailedPrecondition, "SITE_SUSPENDED: suspended site cannot be published")
			}
		}

		earlier, txErr := q.ListSitePublishDecisions(ctx, review.ID)
		if txErr != nil {
			return txErr
		}
		for _, d := range earlier {
			if d.DecidedBy == claims.UserID() && decision == "APPROVE" {
				return errSiteReviewTwice
			}
			if d.DecidedBy != claims.UserID() {
				approvals++ // a PENDING review holds approvals only
			}
		}
		if _, txErr = q.UpsertSitePublishDecision(ctx, db.UpsertSitePublishDecisionParams{
			ReviewID: review.ID, DecidedBy: claims.UserID(), Decision: decision, Reason: reason,
		}); txErr != nil {
			return txErr
		}

		result = review
		action := "site_review.reject"
		if decision == "APPROVE" {
			action = "site_review.approve"
			approvals++
		}
		switch {
		case decision == "REJECT":
			result, txErr = q.CloseSitePublishReview(ctx, db.CloseSitePublishReviewParams{ID: review.ID, Status: reviewStatusRejected, ClosedReason: reason})
		case approvals >= review.RequiredApprovals:
			if txErr = s.publishReviewed(ctx, q, dns, kw, claims, st, page, review); txErr != nil {
				return txErr
			}
			result, txErr = q.CloseSitePublishReview(ctx, db.CloseSitePublishReviewParams{ID: review.ID, Status: reviewStatusApproved, ClosedReason: reason})
		}
		if txErr != nil {
			return txErr
		}
		if txErr = s.auditSiteReview(ctx, q, claims, action, &review, &result, reason); txErr != nil {
			return txErr
		}
		if result.Status == reviewStatusPending {
			return nil
		}
		return insertSiteReviewedOutboxTx(ctx, q, shop, result)
	})
	if err != nil {
		if isNotFoundErr(err) {
			return nil, errSiteReviewNotFound
		}
		return nil, siteTxError(err, "failed to decide site review")
	}
	s.notifyOutbox()
	out := toProtoSiteReview(result)
	out.ApprovalCount = approvals
	return &userv1.DecideSitePublishReviewResponse{Review: out}, nil
}

// publishReviewed puts an approved snapshot live. Keywords are checked again because the list may have
// changed since the request was made; when it cannot be loaded, the reviewer's reading stands.
func (s *Server) publishReviewed(ctx context.Context, q db.Querier, dns *siteDNSChange, kw loadedKeywords, reviewer *auth.Claims, st db.Site, page db.SitePage, review db.SitePublishReview) error {
	rules, err := publishRulesByKey(ctx, q)
	if err != nil {
		return err
	}
	if rules[publishRuleKeyword].Enabled && kw.available {
		fields, xErr := site.ExtractTexts(review.Snapshot)
		if xErr != nil {
			return xErr
		}
		fields = append(fields, site.TextField{Path: "subdomain", Text: st.Subdomain}, site.TextField{Path: "slug", Text: page.Slug})
		if found := kw.scan(fields); len(found.blocked) > 0 {
			return bannedContentError(found.blocked)
		}
	}

	switch review.Kind {
	case reviewKindSite:
		_, _, err = s.publishSiteConfigTx(ctx, q, dns, reviewer, st, review.Snapshot, review.SubmittedBy, review.Note)
		return err
	case reviewKindRollback:
		// Only the live pointer moves; the seller's draft stays as it is.
		updated, uErr := q.UpdateSitePublished(ctx, db.UpdateSitePublishedParams{ID: st.ID, PublishedVersionID: review.VersionID})
		if uErr != nil {
			return uErr
		}
		return s.auditSite(ctx, q, reviewer, "site.rollback", st, auditSiteSnapshot(updated), review.Note)
	default:
		var snap pageSnapshot
		if err = json.Unmarshal(review.Snapshot, &snap); err != nil {
			return err
		}
		published, pErr := q.PublishSitePageSnapshot(ctx, db.PublishSitePageSnapshotParams{
			Title: snap.Title, MetaTitle: snap.MetaTitle, MetaDescription: snap.MetaDescription,
			OgImageUrl: snap.OGImageURL, Blocks: snap.Blocks,
			PublishedBy: &review.SubmittedBy, ShopID: review.ShopID, ID: page.ID,
		})
		if pErr != nil {
			return pErr
		}
		return s.insertSitePageAudit(ctx, q, reviewer, "site_page.publish", sitePageAuditSnapshot(page), sitePageAuditSnapshot(published), page.ID)
	}
}

func insertSiteReviewedOutboxTx(ctx context.Context, q db.Querier, shop db.Shop, r db.SitePublishReview) error {
	payload, err := json.Marshal(events.SitePublishReviewedPayload{
		ReviewID: r.ID, ShopID: shop.ID, OwnerUserID: shop.OwnerUserID, ShopName: shop.Name,
		Kind: r.Kind, PageID: derefString(r.PageID), PageTitle: reviewPageTitle(r), Decision: r.Status, Reason: r.ClosedReason,
	})
	if err != nil {
		return fmt.Errorf("marshal site reviewed payload: %w", err)
	}
	traceID, traceparent := outboxTraceFromContext(ctx)
	return q.InsertOutboxEvent(ctx, db.InsertOutboxEventParams{
		ID: uuid.NewString(), AggregateID: shop.ID, EventType: events.SubjectSitePublishReviewed,
		TraceID: traceID, Traceparent: traceparent, PayloadJSON: payload,
	})
}

// CancelSitePublishReview lets the shop withdraw its own waiting request.
func (s *Server) CancelSitePublishReview(ctx context.Context, req *userv1.CancelSitePublishReviewRequest) (*userv1.CancelSitePublishReviewResponse, error) {
	shopID, claims, err := s.resolveSitePageWriter(ctx, "")
	if err != nil {
		return nil, err
	}
	reviewID := strings.TrimSpace(req.GetReviewId())
	if !isValidUUID(reviewID) {
		return nil, errSiteReviewNotFound
	}
	var closed db.SitePublishReview
	err = s.store.WithTx(ctx, func(q db.Querier) error {
		if _, txErr := q.GetShopByIDForUpdate(ctx, shopID); txErr != nil {
			return txErr
		}
		review, txErr := q.GetSitePublishReviewForUpdate(ctx, reviewID)
		if txErr != nil {
			return txErr
		}
		if review.ShopID != shopID {
			return errSiteReviewNotFound
		}
		if review.Status != reviewStatusPending {
			return errSiteReviewClosed
		}
		if closed, txErr = q.CloseSitePublishReview(ctx, db.CloseSitePublishReviewParams{ID: review.ID, Status: reviewStatusCancelled}); txErr != nil {
			return txErr
		}
		return s.auditSiteReview(ctx, q, claims, "site_review.cancel", &review, &closed, "")
	})
	if err != nil {
		if isNotFoundErr(err) {
			return nil, errSiteReviewNotFound
		}
		return nil, siteTxError(err, "failed to cancel site review")
	}
	return &userv1.CancelSitePublishReviewResponse{Review: toProtoSiteReview(closed)}, nil
}

// ListSitePublishReviews lists requests for staff, waiting ones first.
func (s *Server) ListSitePublishReviews(ctx context.Context, req *userv1.ListSitePublishReviewsRequest) (*userv1.ListSitePublishReviewsResponse, error) {
	if _, err := s.requireCapability(ctx, auth.CapSitesRead); err != nil {
		return nil, err
	}
	page, pageSize, err := normalizePagination(req.GetPage(), req.GetPageSize())
	if err != nil {
		return nil, err
	}
	filter := ""
	if req.GetStatus() != userv1.SitePublishReviewStatus_SITE_PUBLISH_REVIEW_STATUS_UNSPECIFIED {
		filter = strings.TrimPrefix(req.GetStatus().String(), "SITE_PUBLISH_REVIEW_STATUS_")
	}
	rows, err := s.store.ListSitePublishReviews(ctx, db.ListSitePublishReviewsParams{
		Status: filter, PageLimit: pageSize, PageOffset: (page - 1) * pageSize,
	})
	if err != nil {
		return nil, status.Error(codes.Internal, "failed to list site reviews")
	}
	total, err := s.store.CountSitePublishReviews(ctx, filter)
	if err != nil {
		return nil, status.Error(codes.Internal, "failed to count site reviews")
	}
	out := make([]*userv1.SitePublishReview, 0, len(rows))
	for _, r := range rows {
		p := toProtoSiteReview(r.SitePublishReview)
		p.ShopName, p.Subdomain, p.ApprovalCount = r.ShopName, r.Subdomain, r.ApprovalCount
		out = append(out, p)
	}
	return &userv1.ListSitePublishReviewsResponse{Reviews: out, Total: total}, nil
}

// GetSitePublishReview returns the submitted content next to what visitors see now.
func (s *Server) GetSitePublishReview(ctx context.Context, req *userv1.GetSitePublishReviewRequest) (*userv1.GetSitePublishReviewResponse, error) {
	if _, err := s.requireCapability(ctx, auth.CapSitesRead); err != nil {
		return nil, err
	}
	reviewID := strings.TrimSpace(req.GetReviewId())
	if !isValidUUID(reviewID) {
		return nil, errSiteReviewNotFound
	}
	fail := func(err error) (*userv1.GetSitePublishReviewResponse, error) {
		if isNotFoundErr(err) {
			return nil, errSiteReviewNotFound
		}
		return nil, status.Error(codes.Internal, "failed to load site review")
	}
	review, err := s.store.GetSitePublishReview(ctx, reviewID)
	if err != nil {
		return fail(err)
	}
	detail, err := s.store.GetSiteDetailByID(ctx, review.SiteID)
	if err != nil {
		return fail(err)
	}
	decisions, err := s.store.ListSitePublishDecisions(ctx, review.ID)
	if err != nil {
		return fail(err)
	}

	var live []byte
	if review.Kind == reviewKindPage {
		page, pErr := s.store.GetSitePageByShopAndID(ctx, db.GetSitePageByShopAndIDParams{ShopID: review.ShopID, ID: *review.PageID})
		switch {
		case pErr != nil && !isNotFoundErr(pErr):
			return fail(pErr)
		case pErr == nil && page.Status == SitePageStatusPublished:
			if live, err = json.Marshal(pageSnapshot{
				Title: page.PublishedTitle, MetaTitle: page.PublishedMetaTitle, MetaDescription: page.PublishedMetaDescription,
				OGImageURL: page.PublishedOgImageUrl, Blocks: page.PublishedBlocks,
			}); err != nil {
				return fail(err)
			}
		}
	} else if detail.PublishedVersionID != nil {
		version, vErr := s.store.GetSiteVersionByID(ctx, *detail.PublishedVersionID)
		if vErr != nil {
			return fail(vErr)
		}
		live = version.Config
	}

	out := toProtoSiteReview(review)
	out.ShopName, out.Subdomain, out.SnapshotJson = detail.ShopName, detail.Subdomain, string(review.Snapshot)
	resp := &userv1.GetSitePublishReviewResponse{Review: out, LiveJson: string(live)}
	for _, d := range decisions {
		pd := &userv1.SitePublishReviewDecision{
			DecidedBy: d.DecidedBy, Reason: d.Reason, CreatedAt: timestamppb.New(d.CreatedAt),
			Decision: userv1.ReviewDecision_REVIEW_DECISION_REJECT,
		}
		if d.Decision == "APPROVE" {
			pd.Decision = userv1.ReviewDecision_REVIEW_DECISION_APPROVE
			out.ApprovalCount++
		}
		resp.Decisions = append(resp.Decisions, pd)
	}
	return resp, nil
}

// ListSitePublishRules returns the rules and how many active accounts can approve.
func (s *Server) ListSitePublishRules(ctx context.Context, _ *userv1.ListSitePublishRulesRequest) (*userv1.ListSitePublishRulesResponse, error) {
	if _, err := s.requireCapability(ctx, auth.CapSitesRead); err != nil {
		return nil, err
	}
	rows, err := s.store.ListSitePublishRules(ctx)
	if err != nil {
		return nil, status.Error(codes.Internal, "failed to list site publish rules")
	}
	reviewers, err := s.store.ListActiveUserIDsByRoles(ctx, db.ListActiveUserIDsByRolesParams{
		Roles: auth.CapabilityRoles(auth.CapSitesReview), MaxRows: maxListStaffByCapabilityLimit,
	})
	if err != nil {
		return nil, status.Error(codes.Internal, "failed to count site reviewers")
	}
	return &userv1.ListSitePublishRulesResponse{Rules: toProtoPublishRules(rows), ReviewerCount: int32(len(reviewers))}, nil
}

// UpdateSitePublishRules saves the given rules. Waiting requests keep the approval count they were created with.
func (s *Server) UpdateSitePublishRules(ctx context.Context, req *userv1.UpdateSitePublishRulesRequest) (*userv1.UpdateSitePublishRulesResponse, error) {
	claims, err := s.requireCapability(ctx, auth.CapSitesPublishRulesWrite)
	if err != nil {
		return nil, err
	}
	actorID := claims.UserID()
	if !isValidUUID(actorID) {
		return nil, status.Error(codes.Unauthenticated, "invalid actor user id")
	}
	if len(req.GetRules()) == 0 {
		return nil, status.Error(codes.InvalidArgument, "rules are required")
	}
	params := make([]db.UpdateSitePublishRuleParams, 0, len(req.GetRules()))
	seen := map[userv1.SitePublishRuleKey]bool{}
	for _, r := range req.GetRules() {
		key := r.GetRule()
		if _, known := userv1.SitePublishRuleKey_name[int32(key)]; !known || key == userv1.SitePublishRuleKey_SITE_PUBLISH_RULE_KEY_UNSPECIFIED || seen[key] {
			return nil, status.Error(codes.InvalidArgument, "each rule must be known and appear once")
		}
		seen[key] = true
		if r.GetRequiredApprovals() < 1 || r.GetRequiredApprovals() > 2 {
			return nil, status.Error(codes.InvalidArgument, "Số người duyệt phải là 1 hoặc 2.")
		}
		if r.GetLookbackDays() < 1 || r.GetLookbackDays() > 365 {
			return nil, status.Error(codes.InvalidArgument, "Số ngày xét vi phạm phải từ 1 đến 365.")
		}
		params = append(params, db.UpdateSitePublishRuleParams{
			Rule: publishRuleName(key), Enabled: r.GetEnabled(), RequiredApprovals: r.GetRequiredApprovals(),
			LookbackDays: r.GetLookbackDays(), UpdatedBy: &actorID,
		})
	}

	var after []db.SitePublishRule
	err = s.store.WithTx(ctx, func(q db.Querier) error {
		before, txErr := q.ListSitePublishRules(ctx)
		if txErr != nil {
			return txErr
		}
		for _, p := range params {
			if _, txErr = q.UpdateSitePublishRule(ctx, p); txErr != nil {
				return txErr
			}
		}
		if after, txErr = q.ListSitePublishRules(ctx); txErr != nil {
			return txErr
		}
		_, txErr = q.InsertAuditLog(ctx, db.InsertAuditLogParams{
			ID: uuid.NewString(), ActorID: actorID, ActorRole: claims.Role,
			Action: "site_publish_rules.update", TargetType: "site_publish_rules", TargetID: "platform",
			BeforeJSON: marshalAuditJSON(map[string]any{"rules": before}),
			AfterJSON:  marshalAuditJSON(map[string]any{"rules": after}),
			IPAddress:  auditIPFromContext(ctx, claims, ""),
		})
		return txErr
	})
	if err != nil {
		return nil, status.Error(codes.Internal, "failed to update site publish rules")
	}
	return &userv1.UpdateSitePublishRulesResponse{Rules: toProtoPublishRules(after)}, nil
}

// visibleReview returns r for the seller while it waits, or after a rejection that nothing published
// since has overtaken.
func visibleReview(r db.SitePublishReview, publishedAt *time.Time) *userv1.SitePublishReview {
	switch {
	case r.Status == reviewStatusPending:
	case r.Status == reviewStatusRejected && (publishedAt == nil || r.ClosedAt.After(*publishedAt)):
	default:
		return nil
	}
	return toProtoSiteReview(r)
}

func (s *Server) latestSiteReview(ctx context.Context, siteID string, publishedAt *time.Time) (*userv1.SitePublishReview, error) {
	r, err := s.store.GetLatestSiteReview(ctx, siteID)
	if err != nil {
		if isNotFoundErr(err) {
			return nil, nil
		}
		return nil, err
	}
	return visibleReview(r, publishedAt), nil
}

// latestPageReviews returns the visible review of each given page.
func (s *Server) latestPageReviews(ctx context.Context, shopID string, pages ...db.SitePage) ([]*userv1.SitePublishReview, error) {
	rows, err := s.store.ListLatestPageReviews(ctx, shopID)
	if err != nil {
		return nil, err
	}
	var out []*userv1.SitePublishReview
	for _, r := range rows {
		for _, p := range pages {
			if p.ID == derefString(r.PageID) {
				if v := visibleReview(r, p.PublishedAt); v != nil {
					out = append(out, v)
				}
			}
		}
	}
	return out, nil
}

func derefString(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}

func reviewPageTitle(r db.SitePublishReview) string {
	if r.Kind != reviewKindPage {
		return ""
	}
	var snap struct {
		Title string `json:"title"`
	}
	_ = json.Unmarshal(r.Snapshot, &snap)
	return snap.Title
}

func publishRuleName(k userv1.SitePublishRuleKey) string {
	return strings.TrimPrefix(k.String(), "SITE_PUBLISH_RULE_KEY_")
}

func publishRuleToProto(rule string) userv1.SitePublishRuleKey {
	return userv1.SitePublishRuleKey(userv1.SitePublishRuleKey_value["SITE_PUBLISH_RULE_KEY_"+rule])
}

func toProtoPublishRules(rows []db.SitePublishRule) []*userv1.SitePublishRule {
	out := make([]*userv1.SitePublishRule, 0, len(rows))
	for _, r := range rows {
		out = append(out, &userv1.SitePublishRule{
			Rule: publishRuleToProto(r.Rule), Enabled: r.Enabled, RequiredApprovals: r.RequiredApprovals,
			LookbackDays: r.LookbackDays, UpdatedBy: derefString(r.UpdatedBy), UpdatedAt: timestamppb.New(r.UpdatedAt),
		})
	}
	return out
}

func toProtoSiteReview(r db.SitePublishReview) *userv1.SitePublishReview {
	out := &userv1.SitePublishReview{
		Id: r.ID, SiteId: r.SiteID, ShopId: r.ShopID,
		Kind:   userv1.SitePublishReviewKind(userv1.SitePublishReviewKind_value["SITE_PUBLISH_REVIEW_KIND_"+r.Kind]),
		Status: userv1.SitePublishReviewStatus(userv1.SitePublishReviewStatus_value["SITE_PUBLISH_REVIEW_STATUS_"+r.Status]),
		PageId: derefString(r.PageID), PageTitle: reviewPageTitle(r), VersionId: derefString(r.VersionID),
		Note: r.Note, RequiredApprovals: r.RequiredApprovals, SubmittedBy: r.SubmittedBy,
		CreatedAt: timestamppb.New(r.CreatedAt), ClosedReason: r.ClosedReason,
	}
	if r.ClosedAt != nil {
		out.ClosedAt = timestamppb.New(*r.ClosedAt)
	}
	var reasons []reviewReason
	_ = json.Unmarshal(r.Reasons, &reasons)
	for _, x := range reasons {
		out.Reasons = append(out.Reasons, &userv1.SitePublishReviewReason{
			Rule: publishRuleToProto(x.Rule), Field: x.Field, Terms: x.Terms, ScanUnavailable: x.ScanUnavailable,
		})
	}
	return out
}
