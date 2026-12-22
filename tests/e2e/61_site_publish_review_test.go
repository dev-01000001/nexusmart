package e2e

import (
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"
)

type siteReviewDTO struct {
	ID      string `json:"id"`
	Status  string `json:"status"`
	Kind    string `json:"kind"`
	Reasons []struct {
		Rule  string   `json:"rule"`
		Field string   `json:"field"`
		Terms []string `json:"terms"`
	} `json:"reasons"`
	RequiredApprovals int32  `json:"required_approvals"`
	ApprovalCount     int32  `json:"approval_count"`
	ClosedReason      string `json:"closed_reason"`
}

type siteSubmitResponse struct {
	SitePublishResponse
	Outcome string         `json:"outcome"`
	Review  *siteReviewDTO `json:"review"`
}

type siteLatestReviewResponse struct {
	Site         SiteDTO        `json:"site"`
	LatestReview *siteReviewDTO `json:"latest_review"`
}

// submitSite publishes the seller's draft and returns the answer as is: live, or waiting for review.
func (e *testEnv) submitSite(t *testing.T, sellerToken, note string) siteSubmitResponse {
	t.Helper()
	resp := e.mustDoJSON(t, http.MethodPost, "/api/v1/seller/site/publish", sellerToken, nil, map[string]any{"note": note}, http.StatusOK)
	var out siteSubmitResponse
	if err := DecodeJSON(resp, &out); err != nil {
		t.Fatalf("decode publish site: %v", err)
	}
	return out
}

func (e *testEnv) decideSiteReview(t *testing.T, token, reviewID, decision, reason string, want ...int) siteReviewDTO {
	t.Helper()
	resp := e.mustDoJSON(t, http.MethodPost, "/api/v1/admin/site-publish-reviews/"+url.PathEscape(reviewID)+"/decide",
		token, nil, map[string]any{"decision": decision, "reason": reason}, want...)
	var out struct {
		Review siteReviewDTO `json:"review"`
	}
	if resp.StatusCode == http.StatusOK {
		if err := DecodeJSON(resp, &out); err != nil {
			t.Fatalf("decode site review decision: %v", err)
		}
	}
	return out.Review
}

func (e *testEnv) latestSiteReview(t *testing.T, sellerToken string) siteLatestReviewResponse {
	t.Helper()
	resp := e.mustDoJSON(t, http.MethodGet, "/api/v1/seller/site", sellerToken, nil, nil, http.StatusOK)
	var out siteLatestReviewResponse
	if err := DecodeJSON(resp, &out); err != nil {
		t.Fatalf("decode seller site: %v", err)
	}
	return out
}

// publishSite gets the seller's draft live, with an admin approving it when the publish rules ask for
// that (always the case for the first version of a site).
func (e *testEnv) publishSite(t *testing.T, sellerToken, note string) SitePublishResponse {
	t.Helper()
	out := e.submitSite(t, sellerToken, note)
	if out.Outcome == "PUBLISHED" {
		return out.SitePublishResponse
	}
	if out.Review == nil {
		t.Fatalf("publish outcome %q without a review", out.Outcome)
	}
	if got := e.decideSiteReview(t, e.adminLogin(t), out.Review.ID, "APPROVE", "", http.StatusOK); got.Status != "APPROVED" {
		t.Fatalf("site review after approval: %+v", got)
	}
	resp := e.mustDoJSON(t, http.MethodGet, "/api/v1/seller/site/versions?page=1&page_size=1", sellerToken, nil, nil, http.StatusOK)
	var versions SiteVersionsListResponse
	if err := DecodeJSON(resp, &versions); err != nil || len(versions.Versions) == 0 {
		t.Fatalf("no site version after approval: err=%v body=%s", err, string(resp.Body))
	}
	return SitePublishResponse{Site: e.latestSiteReview(t, sellerToken).Site, Version: versions.Versions[0]}
}

func TestE2E_SitePublishReview(t *testing.T) {
	env := getEnv()
	registerRateLimitResetCleanup(t, env)
	adminTok := env.adminLogin(t)
	seller := env.createApprovedSeller(t, "sitereview")
	other := env.createApprovedSeller(t, "sitereview-other")
	// Leave no published test site behind: it would show in the public shop directory.
	t.Cleanup(func() {
		siteID := env.latestSiteReview(t, seller.AccessToken).Site.ID
		env.mustDoJSON(t, http.MethodPost, "/api/v1/admin/sites/"+url.PathEscape(siteID)+"/suspend", env.adminLogin(t), nil,
			map[string]any{"suspend": true, "reason": "e2e cleanup"}, http.StatusOK)
	})

	// Created first: user-service refreshes its keyword list within a minute, and the last step needs it.
	blockTerm := "e2echan" + env.runID
	w3b41CreateBannedKeyword(t, env, adminTok, blockTerm, "e2e", "BLOCK")

	sub := fmt.Sprintf("e2e-review-%s", env.runID)
	byHost := "/api/v1/sites/by-host?host=" + url.QueryEscape(sub+"."+env.cfg.SiteRootDomain)
	saveDraft := func(t *testing.T, title string) {
		t.Helper()
		env.mustDoJSON(t, http.MethodPut, "/api/v1/seller/site/draft", seller.AccessToken, nil, map[string]any{
			"subdomain": sub, "config": validSiteConfigPayload(seller.ShopName, title, "#1D4ED8"),
		}, http.StatusOK)
	}
	liveHas := func(t *testing.T, title string) {
		t.Helper()
		if resp := env.mustDoJSON(t, http.MethodGet, byHost, "", nil, nil, http.StatusOK); !strings.Contains(string(resp.Body), title) {
			t.Fatalf("live site does not show %q: %s", title, string(resp.Body))
		}
	}

	t.Run("FirstPublishWaits_RejectAndWithdrawKeepItHidden", func(t *testing.T) {
		saveDraft(t, "Ban nhap mot")
		first := env.submitSite(t, seller.AccessToken, "lan dau")
		if first.Outcome != "PENDING_REVIEW" || first.Review == nil || first.Version.ID != "" {
			t.Fatalf("first publish must wait for review: %+v", first)
		}
		if len(first.Review.Reasons) == 0 || first.Review.Reasons[0].Rule != "FIRST_PUBLISH" {
			t.Fatalf("first publish reasons: %+v", first.Review.Reasons)
		}
		env.mustDoJSON(t, http.MethodGet, byHost, "", nil, nil, http.StatusNotFound)

		// A seller can neither decide nor read the queue, and cannot withdraw another shop's request.
		env.decideSiteReview(t, seller.AccessToken, first.Review.ID, "APPROVE", "", http.StatusForbidden)
		env.mustDoJSON(t, http.MethodGet, "/api/v1/admin/site-publish-reviews", seller.AccessToken, nil, nil, http.StatusForbidden)
		env.mustDoJSON(t, http.MethodPost, "/api/v1/seller/site/publish-reviews/"+url.PathEscape(first.Review.ID)+"/cancel",
			other.AccessToken, nil, nil, http.StatusNotFound, http.StatusForbidden)

		env.decideSiteReview(t, adminTok, first.Review.ID, "REJECT", "  ", http.StatusBadRequest)
		env.decideSiteReview(t, adminTok, first.Review.ID, "REJECT", "Anh bia chua ro nguon goc", http.StatusOK)
		env.decideSiteReview(t, adminTok, first.Review.ID, "APPROVE", "", http.StatusConflict)
		if got := env.latestSiteReview(t, seller.AccessToken).LatestReview; got == nil || got.Status != "REJECTED" || got.ClosedReason != "Anh bia chua ro nguon goc" {
			t.Fatalf("seller must see the rejection reason, got %+v", got)
		}
		env.mustDoJSON(t, http.MethodGet, byHost, "", nil, nil, http.StatusNotFound)
		notifW2BWaitNotification(t, env, seller.AccessToken, "seller notified of the rejection", func(n NotificationDTO) bool {
			return n.Link == "/seller/site" && strings.Contains(n.Body, "Anh bia chua ro nguon goc")
		})

		second := env.submitSite(t, seller.AccessToken, "gui lai")
		if second.Review == nil {
			t.Fatalf("resubmitting a never published site must wait: %+v", second)
		}
		env.mustDoJSON(t, http.MethodPost, "/api/v1/seller/site/publish-reviews/"+url.PathEscape(second.Review.ID)+"/cancel",
			seller.AccessToken, nil, nil, http.StatusOK)
		env.decideSiteReview(t, adminTok, second.Review.ID, "APPROVE", "", http.StatusConflict)
		env.mustDoJSON(t, http.MethodGet, byHost, "", nil, nil, http.StatusNotFound)
	})

	t.Run("ApprovalPublishesTheSubmittedContent_LaterUpdatesGoLive", func(t *testing.T) {
		saveDraft(t, "Noi dung da gui duyet")
		sent := env.submitSite(t, seller.AccessToken, "gui duyet")
		if sent.Review == nil {
			t.Fatalf("expected a review, got %+v", sent)
		}
		saveDraft(t, "Sua sau khi gui duyet")
		env.decideSiteReview(t, adminTok, sent.Review.ID, "APPROVE", "", http.StatusOK)
		liveHas(t, "Noi dung da gui duyet")

		if next := env.submitSite(t, seller.AccessToken, "cap nhat"); next.Outcome != "PUBLISHED" || next.Version.VersionNumber != 2 {
			t.Fatalf("an update that matches no rule goes live at once, got %+v", next)
		}
		liveHas(t, "Sua sau khi gui duyet")
	})

	t.Run("RulesAreConfigurable_TwoApproversMustDiffer", func(t *testing.T) {
		rulesResp := env.mustDoJSON(t, http.MethodGet, "/api/v1/admin/site-publish-rules", adminTok, nil, nil, http.StatusOK)
		var before struct {
			Rules []map[string]any `json:"rules"`
		}
		if err := DecodeJSON(rulesResp, &before); err != nil || len(before.Rules) != 4 {
			t.Fatalf("decode publish rules: err=%v body=%s", err, string(rulesResp.Body))
		}
		putRules := func(t *testing.T, token string, rules any, want int) {
			t.Helper()
			env.mustDoJSON(t, http.MethodPut, "/api/v1/admin/site-publish-rules", token, nil, map[string]any{"rules": rules}, want)
		}
		moderator := w3b45ProvisionStaff(t, t, env, adminTok, "sitereview-mod", "moderator")
		everything := []map[string]any{{"rule": "ALL", "enabled": true, "required_approvals": 2, "lookback_days": 90}}
		putRules(t, seller.AccessToken, everything, http.StatusForbidden)
		putRules(t, moderator.AccessToken, everything, http.StatusForbidden)

		t.Cleanup(func() { putRules(t, env.adminLogin(t), before.Rules, http.StatusOK) })
		putRules(t, adminTok, everything, http.StatusOK)

		saveDraft(t, "Can hai nguoi duyet")
		sent := env.submitSite(t, seller.AccessToken, "hai nguoi")
		if sent.Review == nil || sent.Review.RequiredApprovals != 2 {
			t.Fatalf("expected a review needing two approvals, got %+v", sent)
		}
		if got := env.decideSiteReview(t, adminTok, sent.Review.ID, "APPROVE", "", http.StatusOK); got.Status != "PENDING" || got.ApprovalCount != 1 {
			t.Fatalf("one approval of two must keep the review open, got %+v", got)
		}
		env.decideSiteReview(t, adminTok, sent.Review.ID, "APPROVE", "", http.StatusConflict)
		liveHas(t, "Sua sau khi gui duyet")
		if got := env.decideSiteReview(t, moderator.AccessToken, sent.Review.ID, "APPROVE", "", http.StatusOK); got.Status != "APPROVED" {
			t.Fatalf("second approver must close the review, got %+v", got)
		}
		liveHas(t, "Can hai nguoi duyet")
	})

	t.Run("BlockedKeywordIsRefusedWithItsPlace", func(t *testing.T) {
		saveDraft(t, "Hang "+blockTerm+" gia re")
		// The keyword list is cached for up to a minute.
		env.pollUntil(t, 90*time.Second, 5*time.Second, "publish refused for a BLOCK keyword", func() (bool, string) {
			resp := env.mustDoJSON(t, http.MethodPost, "/api/v1/seller/site/publish", seller.AccessToken, nil,
				map[string]any{"note": "tu khoa cam"}, http.StatusOK, http.StatusBadRequest)
			body := string(resp.Body)
			return resp.StatusCode == http.StatusBadRequest && strings.Contains(body, "BANNED_CONTENT") && strings.Contains(body, "sections[0]"), body
		})
	})
}
