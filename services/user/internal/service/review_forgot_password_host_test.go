package service

import (
	"context"
	"testing"
	"time"

	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/services/user/internal/db"
)

func seedPublishedSiteFixture(st *memStore, shopID, shopStatus, siteID, subdomain, siteStatus, customHost, customStatus string) {
	st.mu.Lock()
	defer st.mu.Unlock()
	now := time.Date(2026, 12, 8, 9, 0, 0, 0, time.UTC)
	st.shops[shopID] = db.Shop{
		ID:          shopID,
		OwnerUserID: "owner-" + shopID,
		Name:        "Shop " + subdomain,
		Slug:        subdomain,
		Status:      shopStatus,
		CreatedAt:   now,
		UpdatedAt:   now,
	}
	verID := "ver-" + siteID
	st.siteVersions[verID] = db.SiteVersion{
		ID:            verID,
		SiteID:        siteID,
		VersionNumber: 1,
		Config:        []byte(`{"theme":"minimal"}`),
		CreatedAt:     now,
	}
	var pubVerID *string
	if siteStatus == SiteStatusPublished {
		pubVerID = &verID
	}
	st.sites[siteID] = db.Site{
		ID:                 siteID,
		ShopID:             shopID,
		Subdomain:          subdomain,
		Status:             siteStatus,
		PublishedVersionID: pubVerID,
		PublishedAt:        &now,
		CreatedAt:          now,
		UpdatedAt:          now,
	}
	st.domains["dom-sub-"+siteID] = db.Domain{
		ID:        "dom-sub-" + siteID,
		SiteID:    siteID,
		Host:      subdomain + ".nexusmart.localhost",
		Kind:      DomainKindSubdomain,
		IsPrimary: customHost == "" || customStatus != DomainStatusActive,
		Status:    DomainStatusActive,
		CreatedAt: now,
		UpdatedAt: now,
	}
	if customHost != "" {
		st.domains["dom-custom-"+siteID] = db.Domain{
			ID:        "dom-custom-" + siteID,
			SiteID:    siteID,
			Host:      customHost,
			Kind:      DomainKindCustom,
			IsPrimary: customStatus == DomainStatusActive,
			Status:    customStatus,
			CreatedAt: now,
			UpdatedAt: now,
		}
	}
}

func TestUCB11_ForgotPasswordVerifiesSiteHostBeforePublishing(t *testing.T) {
	srv, st, _, pub, _ := newTestHarness(t)
	ctx := context.Background()
	srv.opts.PasswordResetMaxPerHour = 20

	_ = seedActiveBuyerForB19(t, srv, pub, "reset-buyer@nexusmart.vn", "StrongPass123!")

	seedPublishedSiteFixture(st, "shop-active", ShopStatusActive, "site-active", "bach-dang", SiteStatusPublished, "", "")
	seedPublishedSiteFixture(st, "shop-custom", ShopStatusActive, "site-custom", "hanoi-knit", SiteStatusPublished, "hanoiknit.vn", DomainStatusActive)
	seedPublishedSiteFixture(st, "shop-pending-dom", ShopStatusActive, "site-pending-dom", "danang-tea", SiteStatusPublished, "pending-tea.vn", DomainStatusPending)
	seedPublishedSiteFixture(st, "shop-draft", ShopStatusActive, "site-draft", "draft-shop", SiteStatusDraft, "", "")
	seedPublishedSiteFixture(st, "shop-suspended", ShopStatusSuspended, "site-suspended", "suspended-shop", SiteStatusPublished, "", "")

	t.Run("PublishedActiveSubdomain_SetsVerifiedPlatformSiteHost", func(t *testing.T) {
		before := len(pub.passwordResetRequested)
		resp, err := srv.ForgotPassword(ctx, &userv1.ForgotPasswordRequest{
			Email:    "reset-buyer@nexusmart.vn",
			SiteHost: "BACH-DANG.NEXUSMART.LOCALHOST:3300",
		})
		if err != nil || !resp.GetSent() {
			t.Fatalf("ForgotPassword: resp=%+v err=%v", resp, err)
		}
		if len(pub.passwordResetRequested) != before+1 {
			t.Fatalf("expected 1 new password reset event, got %d", len(pub.passwordResetRequested)-before)
		}
		if got := pub.passwordResetRequested[len(pub.passwordResetRequested)-1].SiteHost; got != "bach-dang.nexusmart.localhost" {
			t.Fatalf("published SiteHost = %q, want %q", got, "bach-dang.nexusmart.localhost")
		}
	})

	t.Run("ActiveCustomPrimaryDomain_FallsBackToPlatformRootForBothCustomAndSubdomainHost", func(t *testing.T) {
		// Site hanoi-knit has an active custom primary domain (hanoiknit.vn). Because web middleware
		// 308-redirects GET requests from subdomain -> primary_host preserving ?token=, ForgotPassword
		// MUST fall back to platform root (SiteHost="") so reset tokens are never sent to seller-DNS domains.
		for _, host := range []string{"hanoiknit.vn", "hanoi-knit.nexusmart.localhost"} {
			before := len(pub.passwordResetRequested)
			resp, err := srv.ForgotPassword(ctx, &userv1.ForgotPasswordRequest{
				Email:    "reset-buyer@nexusmart.vn",
				SiteHost: host,
			})
			if err != nil || !resp.GetSent() {
				t.Fatalf("ForgotPassword(%q): resp=%+v err=%v", host, resp, err)
			}
			if len(pub.passwordResetRequested) != before+1 {
				t.Fatalf("ForgotPassword(%q): expected 1 new password reset event", host)
			}
			if got := pub.passwordResetRequested[len(pub.passwordResetRequested)-1].SiteHost; got != "" {
				t.Fatalf("ForgotPassword(%q) on site with active custom primary domain must fall back to root (SiteHost=\"\"), got %q", host, got)
			}
		}
	})

	t.Run("PendingCustomDomain_SubdomainStillPrimaryUsesVerifiedPlatformSiteHost", func(t *testing.T) {
		before := len(pub.passwordResetRequested)
		resp, err := srv.ForgotPassword(ctx, &userv1.ForgotPasswordRequest{
			Email:    "reset-buyer@nexusmart.vn",
			SiteHost: "danang-tea.nexusmart.localhost",
		})
		if err != nil || !resp.GetSent() {
			t.Fatalf("ForgotPassword(danang-tea): resp=%+v err=%v", resp, err)
		}
		if got := pub.passwordResetRequested[len(pub.passwordResetRequested)-1].SiteHost; got != "danang-tea.nexusmart.localhost" {
			t.Fatalf("pending custom domain leaves subdomain as primary: got %q, want %q", got, "danang-tea.nexusmart.localhost")
		}
		if len(pub.passwordResetRequested) != before+1 {
			t.Fatalf("expected 1 new password reset event")
		}
	})

	t.Run("UnverifiedEvilDraftSuspendedHosts_SilentlyIgnored", func(t *testing.T) {
		untrusted := []string{
			"evil.com",
			"pending-tea.vn",
			"draft-shop.nexusmart.localhost",
			"suspended-shop.nexusmart.localhost",
			"nexusmart.localhost",
			"https://bach-dang.nexusmart.localhost/evil",
		}
		for _, host := range untrusted {
			before := len(pub.passwordResetRequested)
			resp, err := srv.ForgotPassword(ctx, &userv1.ForgotPasswordRequest{
				Email:    "reset-buyer@nexusmart.vn",
				SiteHost: host,
			})
			if err != nil || !resp.GetSent() {
				t.Fatalf("ForgotPassword(%q): resp=%+v err=%v", host, resp, err)
			}
			if len(pub.passwordResetRequested) != before+1 {
				t.Fatalf("ForgotPassword(%q): expected event published", host)
			}
			if got := pub.passwordResetRequested[len(pub.passwordResetRequested)-1].SiteHost; got != "" {
				t.Fatalf("ForgotPassword(%q) must ignore untrusted host, got SiteHost=%q", host, got)
			}
		}
	})
}
