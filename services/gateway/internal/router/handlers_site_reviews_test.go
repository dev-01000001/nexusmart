package router

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"testing"
	"time"

	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/logger"
	"github.com/nexusmart/core/services/gateway/internal/clients"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

type siteReviewUserClient struct {
	*w3b2UserClient
	review    *userv1.SitePublishReview
	live      string
	err       error
	decide    *userv1.DecideSitePublishReviewRequest
	rules     *userv1.UpdateSitePublishRulesRequest
	list      *userv1.ListSitePublishReviewsRequest
	cancelled string
}

func (c *siteReviewUserClient) PublishSite(context.Context, *userv1.PublishSiteRequest, ...grpc.CallOption) (*userv1.PublishSiteResponse, error) {
	return &userv1.PublishSiteResponse{Site: &userv1.Site{Id: "site-1"}, Review: c.review}, c.err
}

func (c *siteReviewUserClient) PublishSitePage(context.Context, *userv1.PublishSitePageRequest, ...grpc.CallOption) (*userv1.PublishSitePageResponse, error) {
	return &userv1.PublishSitePageResponse{Page: &userv1.SitePage{Id: "page-1"}, Review: c.review}, c.err
}

func (c *siteReviewUserClient) GetSiteDraft(context.Context, *userv1.GetSiteDraftRequest, ...grpc.CallOption) (*userv1.GetSiteDraftResponse, error) {
	return &userv1.GetSiteDraftResponse{Site: &userv1.Site{Id: "site-1"}, LatestReview: c.review}, nil
}

func (c *siteReviewUserClient) ListSitePages(context.Context, *userv1.ListSitePagesRequest, ...grpc.CallOption) (*userv1.ListSitePagesResponse, error) {
	return &userv1.ListSitePagesResponse{
		Pages:         []*userv1.SitePage{{Id: "page-1"}, {Id: "page-2"}},
		LatestReviews: []*userv1.SitePublishReview{{Id: "rev-9", PageId: "page-2", Status: userv1.SitePublishReviewStatus_SITE_PUBLISH_REVIEW_STATUS_REJECTED, ClosedReason: "sai"}},
	}, nil
}

func (c *siteReviewUserClient) CancelSitePublishReview(_ context.Context, in *userv1.CancelSitePublishReviewRequest, _ ...grpc.CallOption) (*userv1.CancelSitePublishReviewResponse, error) {
	c.cancelled = in.GetReviewId()
	return &userv1.CancelSitePublishReviewResponse{Review: c.review}, c.err
}

func (c *siteReviewUserClient) ListSitePublishReviews(_ context.Context, in *userv1.ListSitePublishReviewsRequest, _ ...grpc.CallOption) (*userv1.ListSitePublishReviewsResponse, error) {
	c.list = in
	return &userv1.ListSitePublishReviewsResponse{Reviews: []*userv1.SitePublishReview{c.review}, Total: 1}, nil
}

func (c *siteReviewUserClient) GetSitePublishReview(context.Context, *userv1.GetSitePublishReviewRequest, ...grpc.CallOption) (*userv1.GetSitePublishReviewResponse, error) {
	return &userv1.GetSitePublishReviewResponse{Review: c.review, LiveJson: c.live, Decisions: []*userv1.SitePublishReviewDecision{
		{DecidedBy: "mod-1", Decision: userv1.ReviewDecision_REVIEW_DECISION_APPROVE},
	}}, nil
}

func (c *siteReviewUserClient) DecideSitePublishReview(_ context.Context, in *userv1.DecideSitePublishReviewRequest, _ ...grpc.CallOption) (*userv1.DecideSitePublishReviewResponse, error) {
	c.decide = in
	return &userv1.DecideSitePublishReviewResponse{Review: c.review}, c.err
}

func (c *siteReviewUserClient) ListSitePublishRules(context.Context, *userv1.ListSitePublishRulesRequest, ...grpc.CallOption) (*userv1.ListSitePublishRulesResponse, error) {
	return &userv1.ListSitePublishRulesResponse{ReviewerCount: 1, Rules: []*userv1.SitePublishRule{
		{Rule: userv1.SitePublishRuleKey_SITE_PUBLISH_RULE_KEY_PAST_VIOLATION, Enabled: true, RequiredApprovals: 2, LookbackDays: 90},
	}}, nil
}

func (c *siteReviewUserClient) UpdateSitePublishRules(_ context.Context, in *userv1.UpdateSitePublishRulesRequest, _ ...grpc.CallOption) (*userv1.UpdateSitePublishRulesResponse, error) {
	c.rules = in
	return &userv1.UpdateSitePublishRulesResponse{Rules: in.GetRules()}, nil
}

func TestSitePublishReviewRoutes(t *testing.T) {
	hw := newW3B2Harness(t, 0)
	fake := &siteReviewUserClient{
		w3b2UserClient: hw.user,
		review: &userv1.SitePublishReview{
			Id: "rev-1", ShopName: "Tra Ca Phe", SnapshotJson: `{"theme":{}}`,
			Kind:   userv1.SitePublishReviewKind_SITE_PUBLISH_REVIEW_KIND_SITE,
			Status: userv1.SitePublishReviewStatus_SITE_PUBLISH_REVIEW_STATUS_PENDING,
			Reasons: []*userv1.SitePublishReviewReason{{
				Rule: userv1.SitePublishRuleKey_SITE_PUBLISH_RULE_KEY_KEYWORD, Field: "theme.brand_name", Terms: []string{"hang gia"},
			}},
			RequiredApprovals: 2, ApprovalCount: 1,
		},
	}
	hw.handler = New(Dependencies{
		ServiceName: "site-reviews-test",
		Clients:     &clients.Clients{User: fake, Timeout: 5 * time.Second},
		AuthManager: hw.authMgr,
		Logger:      logger.New("site-reviews-test", logger.WithWriter(io.Discard)),
	})
	seller, moderator, admin := hw.token(auth.RoleSeller), hw.token(auth.RoleModerator), hw.token(auth.RoleAdmin)

	call := func(method, path, token, body string, want int) map[string]any {
		t.Helper()
		rec := hw.do(method, "/api/v1"+path, token, "", body, nil)
		if rec.Code != want {
			t.Fatalf("%s %s = %d (%s); want %d", method, path, rec.Code, rec.Body.String(), want)
		}
		var out map[string]any
		if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
			t.Fatalf("decode %s: %v", rec.Body.String(), err)
		}
		return out
	}
	object := func(v any) map[string]any {
		t.Helper()
		m, ok := v.(map[string]any)
		if !ok {
			t.Fatalf("got %T (%v); want an object", v, v)
		}
		return m
	}
	errorCode := func(out map[string]any) any { return object(out["error"])["code"] }

	// Waiting content is never reported as published.
	out := call(http.MethodPost, "/seller/site/publish", seller, "", http.StatusOK)
	if out["outcome"] != "PENDING_REVIEW" || out["version"] != nil || object(out["review"])["status"] != "PENDING" {
		t.Fatalf("publish waiting for review = %v", out)
	}
	out = call(http.MethodPost, "/seller/site/pages/page-1/publish", seller, "", http.StatusOK)
	if out["outcome"] != "PENDING_REVIEW" || object(object(out["page"])["latest_review"])["id"] != "rev-1" {
		t.Fatalf("page publish waiting for review = %v", out)
	}
	if out = call(http.MethodGet, "/seller/site", seller, "", http.StatusOK); object(out["latest_review"])["kind"] != "SITE" {
		t.Fatalf("seller site = %v", out)
	}
	pages, _ := call(http.MethodGet, "/seller/site/pages", seller, "", http.StatusOK)["pages"].([]any)
	if len(pages) != 2 || object(pages[0])["latest_review"] != nil || object(object(pages[1])["latest_review"])["closed_reason"] != "sai" {
		t.Fatalf("seller pages = %v; the rejection belongs to page-2 only", pages)
	}

	waiting := fake.review
	fake.review = nil
	if out = call(http.MethodPost, "/seller/site/publish", seller, "", http.StatusOK); out["outcome"] != "PUBLISHED" || out["review"] != nil {
		t.Fatalf("direct publish = %v", out)
	}
	fake.review = waiting

	call(http.MethodPost, "/seller/site/publish-reviews/rev-1/cancel", seller, "", http.StatusOK)
	if fake.cancelled != "rev-1" {
		t.Fatalf("cancelled %q", fake.cancelled)
	}

	// Staff.
	call(http.MethodGet, "/admin/site-publish-reviews?status=pending", moderator, "", http.StatusOK)
	if fake.list.GetStatus() != userv1.SitePublishReviewStatus_SITE_PUBLISH_REVIEW_STATUS_PENDING {
		t.Fatalf("list status = %v", fake.list.GetStatus())
	}
	call(http.MethodGet, "/admin/site-publish-reviews?status=UNSPECIFIED", moderator, "", http.StatusBadRequest)
	out = call(http.MethodGet, "/admin/site-publish-reviews/rev-1", moderator, "", http.StatusOK)
	reasons, _ := object(out["review"])["reasons"].([]any)
	if out["live"] != nil || object(out["snapshot"])["theme"] == nil || len(reasons) != 1 || object(reasons[0])["rule"] != "KEYWORD" {
		t.Fatalf("review detail = %v", out)
	}
	call(http.MethodPost, "/admin/site-publish-reviews/rev-1/decide", moderator, `{"decision":"REJECT","reason":"Sai"}`, http.StatusOK)
	if fake.decide.GetReviewId() != "rev-1" || fake.decide.GetReason() != "Sai" || fake.decide.GetDecision() != userv1.ReviewDecision_REVIEW_DECISION_REJECT {
		t.Fatalf("decide request = %v", fake.decide)
	}
	call(http.MethodPost, "/admin/site-publish-reviews/rev-1/decide", moderator, `{"decision":"REQUEST_INFO"}`, http.StatusBadRequest)

	for _, tc := range []struct {
		err  error
		http int
		code string
	}{
		{status.Error(codes.FailedPrecondition, "SITE_REVIEW_CLOSED: x"), http.StatusConflict, "SITE_REVIEW_CLOSED"},
		{status.Error(codes.PermissionDenied, "SITE_REVIEW_SELF: x"), http.StatusForbidden, "SITE_REVIEW_SELF"},
		{status.Error(codes.AlreadyExists, "SITE_REVIEW_ALREADY_DECIDED: x"), http.StatusConflict, "SITE_REVIEW_ALREADY_DECIDED"},
	} {
		fake.err = tc.err
		if got := errorCode(call(http.MethodPost, "/admin/site-publish-reviews/rev-1/decide", moderator, `{"decision":"APPROVE"}`, tc.http)); got != tc.code {
			t.Fatalf("error code = %v; want %s", got, tc.code)
		}
	}
	fake.err = nil

	if out = call(http.MethodGet, "/admin/site-publish-rules", admin, "", http.StatusOK); out["reviewer_count"] != float64(1) {
		t.Fatalf("rules = %v", out)
	}
	// Leaving the flag out must not switch a rule off.
	call(http.MethodPut, "/admin/site-publish-rules", admin, `{"rules":[{"rule":"KEYWORD","required_approvals":1}]}`, http.StatusBadRequest)
	call(http.MethodPut, "/admin/site-publish-rules", admin, `{"rules":[{"rule":"NOPE","enabled":true}]}`, http.StatusBadRequest)
	if fake.rules != nil {
		t.Fatalf("invalid rules reached user-service: %v", fake.rules)
	}
	call(http.MethodPut, "/admin/site-publish-rules", admin, `{"rules":[{"rule":"PAST_VIOLATION","enabled":false,"required_approvals":2,"lookback_days":30}]}`, http.StatusOK)
	if r := fake.rules.GetRules(); len(r) != 1 || r[0].GetEnabled() || r[0].GetLookbackDays() != 30 {
		t.Fatalf("rules request = %v", r)
	}
}
