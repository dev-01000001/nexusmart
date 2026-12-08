package service

import (
	"strings"
	"testing"
)

func TestUCB11_PasswordResetEmailUsesVerifiedSiteHost(t *testing.T) {
	t.Run("ValidPlatformSiteHost_UsesShopSiteURL", func(t *testing.T) {
		svc, repo, mail := newSiteLinkService(t, nil, SiteLinkConfig{
			Scheme:     "https",
			RootDomain: "nexusmart.vn",
		})
		processOrderEvent(t, svc, "evt-ucb11-prod", "user.password_reset_requested", map[string]any{
			"user_id":     "buyer-site",
			"email":       "buyer@nexusmart.local",
			"full_name":   "Nguyen Van A",
			"reset_token": "tok-site-1",
			"expires_at":  "2026-12-09T10:00:00Z",
			"site_host":   "bach-dang.nexusmart.vn",
		})

		wantLink := "https://bach-dang.nexusmart.vn/reset-password?token=tok-site-1"
		if len(mail.sent) != 1 || !strings.Contains(mail.sent[0].Body, wantLink) {
			t.Fatalf("password reset email must contain %q, got %+v", wantLink, mail.sent)
		}
		if strings.Contains(mail.sent[0].Body, "localhost:3000") {
			t.Fatalf("password reset email must not fall back to webBaseURL for verified site host: %s", mail.sent[0].Body)
		}
		if got := lastNotification(t, repo).Link; got != "" {
			t.Fatalf("in-app notification link must remain empty (never store reset token), got %q", got)
		}
	})

	t.Run("LocalDevSchemeAndPort_UsesConfiguredPort", func(t *testing.T) {
		svc, _, mail := newSiteLinkService(t, nil, SiteLinkConfig{
			Scheme:     "http",
			Port:       "3300",
			RootDomain: "nexusmart.localhost",
		})
		processOrderEvent(t, svc, "evt-ucb11-dev", "user.password_reset_requested", map[string]any{
			"user_id":     "buyer-site",
			"email":       "buyer@nexusmart.local",
			"full_name":   "Nguyen Van A",
			"reset_token": "tok-dev-1",
			"expires_at":  "2026-12-09T10:00:00Z",
			"site_host":   "BACH-DANG.NEXUSMART.LOCALHOST:9999",
		})

		wantLink := "http://bach-dang.nexusmart.localhost:3300/reset-password?token=tok-dev-1"
		if len(mail.sent) != 1 || !strings.Contains(mail.sent[0].Body, wantLink) {
			t.Fatalf("dev password reset email must contain %q, got %+v", wantLink, mail.sent)
		}
	})

	t.Run("UntrustedOrMalformedSiteHost_FallsBackToWebBaseURL", func(t *testing.T) {
		badHosts := []string{
			"",
			"evil.com",
			"bach-dang.nexusmart.vn.evil.com",
			"a.b.nexusmart.vn",
			"nexusmart.vn",
			"evil.com/?next=.nexusmart.vn",
			"evil.com@bach-dang.nexusmart.vn",
			"https://bach-dang.nexusmart.vn",
		}
		for i, badHost := range badHosts {
			svc, _, mail := newSiteLinkService(t, nil, SiteLinkConfig{
				Scheme:     "https",
				RootDomain: "nexusmart.vn",
			})
			processOrderEvent(t, svc, "evt-ucb11-bad-"+string(rune('a'+i)), "user.password_reset_requested", map[string]any{
				"user_id":     "buyer-site",
				"email":       "buyer@nexusmart.local",
				"full_name":   "Nguyen Van A",
				"reset_token": "tok-safe-1",
				"expires_at":  "2026-12-09T10:00:00Z",
				"site_host":   badHost,
			})
			wantFallback := "http://localhost:3000/reset-password?token=tok-safe-1"
			if len(mail.sent) != 1 || !strings.Contains(mail.sent[0].Body, wantFallback) {
				t.Fatalf("badHost=%q: want fallback %q, got %+v", badHost, wantFallback, mail.sent)
			}
			if strings.Contains(mail.sent[0].Body, "evil.com") {
				t.Fatalf("badHost=%q leaked untrusted host into email body: %s", badHost, mail.sent[0].Body)
			}
		}
	})
}
