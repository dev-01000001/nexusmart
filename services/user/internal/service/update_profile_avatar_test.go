package service

import (
	"encoding/json"
	"strings"
	"testing"

	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestUpdateProfile_ClearAvatarURL(t *testing.T) {
	srv, store, _, pub, _ := newTestHarness(t)
	userID := registerActiveUser(t, srv, pub, "avatar-clear@example.com", "0905123456")
	userCtx := ctxWithUser(userID, RoleBuyer, "")

	const avatarA = "https://cdn.example.com/avatars/a.jpg"
	const avatarB = "https://cdn.example.com/avatars/b.jpg"

	// 1. Set initial avatar_url.
	resp, err := srv.UpdateProfile(userCtx, &userv1.UpdateProfileRequest{
		AvatarUrl: avatarA,
	})
	if err != nil {
		t.Fatalf("UpdateProfile set avatar: %v", err)
	}
	if resp.GetUser().GetAvatarUrl() != avatarA {
		t.Fatalf("avatar_url = %q, want %q", resp.GetUser().GetAvatarUrl(), avatarA)
	}

	// 2. Updating full_name with empty avatar_url and clear_avatar_url=false preserves existing avatar_url.
	resp2, err := srv.UpdateProfile(userCtx, &userv1.UpdateProfileRequest{
		FullName: "Nguyen Van Giua",
	})
	if err != nil {
		t.Fatalf("UpdateProfile preserve avatar: %v", err)
	}
	if resp2.GetUser().GetAvatarUrl() != avatarA {
		t.Fatalf("avatar_url after name-only update = %q, want preserved %q", resp2.GetUser().GetAvatarUrl(), avatarA)
	}

	// 3. Passing clear_avatar_url=true clears avatar_url to "" and records "avatar_url" in activity log.
	store.mu.Lock()
	actsBefore := len(store.userActivityLogs)
	store.mu.Unlock()

	resp3, err := srv.UpdateProfile(userCtx, &userv1.UpdateProfileRequest{
		ClearAvatarUrl: true,
	})
	if err != nil {
		t.Fatalf("UpdateProfile clear avatar: %v", err)
	}
	if resp3.GetUser().GetAvatarUrl() != "" {
		t.Fatalf("avatar_url after clear_avatar_url=true = %q, want empty", resp3.GetUser().GetAvatarUrl())
	}

	// Verify persisted via GetProfile.
	got, err := srv.GetProfile(userCtx, &userv1.GetProfileRequest{})
	if err != nil {
		t.Fatalf("GetProfile after clear: %v", err)
	}
	if got.GetUser().GetAvatarUrl() != "" {
		t.Fatalf("GetProfile avatar_url = %q, want empty", got.GetUser().GetAvatarUrl())
	}

	store.mu.Lock()
	lastAct := store.userActivityLogs[len(store.userActivityLogs)-1]
	newActCount := len(store.userActivityLogs) - actsBefore
	store.mu.Unlock()
	if newActCount != 1 {
		t.Fatalf("expected 1 new activity log, got %d", newActCount)
	}
	var meta struct {
		ChangedFields []string `json:"changed_fields"`
	}
	if err := json.Unmarshal([]byte(lastAct.MetadataJSON), &meta); err != nil {
		t.Fatalf("unmarshal activity metadata: %v", err)
	}
	foundAvatarChanged := false
	for _, f := range meta.ChangedFields {
		if f == "avatar_url" {
			foundAvatarChanged = true
		}
	}
	if !foundAvatarChanged {
		t.Fatalf("expected changed_fields to include avatar_url when clearing non-empty avatar, got %+v", meta.ChangedFields)
	}

	// 4. Setting a new avatar_url afterwards still works normally.
	resp4, err := srv.UpdateProfile(userCtx, &userv1.UpdateProfileRequest{
		AvatarUrl: avatarB,
	})
	if err != nil {
		t.Fatalf("UpdateProfile set avatarB: %v", err)
	}
	if resp4.GetUser().GetAvatarUrl() != avatarB {
		t.Fatalf("avatar_url after re-set = %q, want %q", resp4.GetUser().GetAvatarUrl(), avatarB)
	}
}

func TestUpdateProfile_ValidateAvatarURL(t *testing.T) {
	srv, _, _, pub, _ := newTestHarness(t)
	userID := registerActiveUser(t, srv, pub, "avatar-validate@example.com", "0905123499")
	userCtx := ctxWithUser(userID, RoleBuyer, "")

	const initialAvatar = "https://cdn.example.com/avatars/safe.png"
	if _, err := srv.UpdateProfile(userCtx, &userv1.UpdateProfileRequest{AvatarUrl: initialAvatar}); err != nil {
		t.Fatalf("initial valid https avatar: %v", err)
	}

	validCases := []struct {
		name string
		url  string
	}{
		{"internal media path", "/media/avatars/2026/user-1_v2.webp"},
		{"https cdn url", "https://cdn.nexusmart.vn/u/avatar.jpg?v=1"},
		{"https localhost", "https://localhost:8443/avatar.png"},
		{"exact 500 chars", "https://cdn.example.com/" + strings.Repeat("a", 500-len("https://cdn.example.com/"))},
	}
	for _, tc := range validCases {
		t.Run("accept_"+tc.name, func(t *testing.T) {
			resp, err := srv.UpdateProfile(userCtx, &userv1.UpdateProfileRequest{AvatarUrl: tc.url})
			if err != nil {
				t.Fatalf("expected valid avatar %q to succeed, got %v", tc.url, err)
			}
			if resp.GetUser().GetAvatarUrl() != tc.url {
				t.Fatalf("avatar_url = %q, want %q", resp.GetUser().GetAvatarUrl(), tc.url)
			}
		})
	}

	// Reset to a known safe value before testing rejections.
	if _, err := srv.UpdateProfile(userCtx, &userv1.UpdateProfileRequest{AvatarUrl: initialAvatar}); err != nil {
		t.Fatalf("reset safe avatar: %v", err)
	}

	invalidCases := []struct {
		name string
		url  string
	}{
		{"javascript scheme", "javascript:alert(1)"},
		{"data svg xss", "data:image/svg+xml,<svg onload=alert(1)>"},
		{"http insecure", "http://cdn.example.com/avatar.jpg"},
		{"protocol relative", "//evil.example.com/avatar.jpg"},
		{"userinfo credentials", "https://user:pass@cdn.example.com/avatar.jpg"},
		{"userinfo empty at-sign", "https://@cdn.example.com/avatar.jpg"},
		{"single label host", "https://intranet/avatar.jpg"},
		{"media traversal", "/media/avatars/../../etc/passwd"},
		{"media invalid chars", "/media/avatars/<script>.png"},
		{"control char newline", "https://cdn.example.com/a.jpg\nX-Injected: 1"},
		{"control char nul", "https://cdn.example.com/a\x00.jpg"},
		{"trailing crlf", "https://cdn.example.com/a.jpg\r\n"},
		{"embedded space", "https://cdn.example.com/my avatar.jpg"},
		{"exceeds 500 chars", "https://cdn.example.com/" + strings.Repeat("a", 501-len("https://cdn.example.com/"))},
		{"opaque https without slashes", "https:cdn.example.com/avatar.jpg"},
	}
	for _, tc := range invalidCases {
		t.Run("reject_"+tc.name, func(t *testing.T) {
			_, err := srv.UpdateProfile(userCtx, &userv1.UpdateProfileRequest{AvatarUrl: tc.url})
			if status.Code(err) != codes.InvalidArgument {
				t.Fatalf("avatar %q: want InvalidArgument, got %v", tc.url, err)
			}
			msg := status.Convert(err).Message()
			if !strings.Contains(msg, "ảnh đại diện") {
				t.Fatalf("expected Vietnamese error message, got %q", msg)
			}
		})
	}

	// Ensure none of the rejected payloads overwrote the stored avatar_url.
	got, err := srv.GetProfile(userCtx, &userv1.GetProfileRequest{})
	if err != nil {
		t.Fatalf("GetProfile: %v", err)
	}
	if got.GetUser().GetAvatarUrl() != initialAvatar {
		t.Fatalf("stored avatar_url mutated to %q, want %q", got.GetUser().GetAvatarUrl(), initialAvatar)
	}
}

func TestUpdateProfile_AllowsUnchangedLegacyAvatarURL(t *testing.T) {
	srv, store, _, pub, _ := newTestHarness(t)
	userID := registerActiveUser(t, srv, pub, "avatar-legacy@example.com", "0905123488")
	userCtx := ctxWithUser(userID, RoleBuyer, "")

	const legacyHTTP = "http://legacy-cdn.example.com/old-avatar.jpg"
	store.mu.Lock()
	u := store.users[userID]
	u.AvatarURL = legacyHTTP
	store.users[userID] = u
	store.mu.Unlock()

	// 1. Resending exact same legacy http:// avatar_url while updating full_name MUST succeed.
	resp, err := srv.UpdateProfile(userCtx, &userv1.UpdateProfileRequest{
		FullName:  "Nguyen Van Legacy",
		AvatarUrl: legacyHTTP,
	})
	if err != nil {
		t.Fatalf("UpdateProfile with unchanged legacy avatar_url: %v", err)
	}
	if resp.GetUser().GetFullName() != "Nguyen Van Legacy" || resp.GetUser().GetAvatarUrl() != legacyHTTP {
		t.Fatalf("unexpected user after unchanged legacy update: name=%q avatar=%q",
			resp.GetUser().GetFullName(), resp.GetUser().GetAvatarUrl())
	}

	// 2. Resending legacy avatar_url with surrounding spaces also treats it as unchanged.
	respTrim, err := srv.UpdateProfile(userCtx, &userv1.UpdateProfileRequest{
		FullName:  "Nguyen Van Legacy 2",
		AvatarUrl: "  " + legacyHTTP + "  ",
	})
	if err != nil {
		t.Fatalf("UpdateProfile with whitespace-padded unchanged legacy avatar_url: %v", err)
	}
	if respTrim.GetUser().GetAvatarUrl() != legacyHTTP {
		t.Fatalf("avatar_url = %q, want preserved %q", respTrim.GetUser().GetAvatarUrl(), legacyHTTP)
	}

	// 3. Changing to a DIFFERENT invalid http:// URL MUST still fail with InvalidArgument and not mutate full_name.
	if _, err := srv.UpdateProfile(userCtx, &userv1.UpdateProfileRequest{
		FullName:  "Should Rollback",
		AvatarUrl: "http://evil.example.com/new.jpg",
	}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("changing to new http:// avatar_url: want InvalidArgument, got %v", err)
	}
	afterFail, err := srv.GetProfile(userCtx, &userv1.GetProfileRequest{})
	if err != nil {
		t.Fatalf("GetProfile after rejected update: %v", err)
	}
	if afterFail.GetUser().GetFullName() != "Nguyen Van Legacy 2" || afterFail.GetUser().GetAvatarUrl() != legacyHTTP {
		t.Fatalf("rejected update mutated user: name=%q avatar=%q",
			afterFail.GetUser().GetFullName(), afterFail.GetUser().GetAvatarUrl())
	}

	// 4. Clearing legacy avatar_url via ClearAvatarUrl=true succeeds cleanly.
	respClear, err := srv.UpdateProfile(userCtx, &userv1.UpdateProfileRequest{
		ClearAvatarUrl: true,
	})
	if err != nil {
		t.Fatalf("ClearAvatarUrl on legacy avatar: %v", err)
	}
	if respClear.GetUser().GetAvatarUrl() != "" {
		t.Fatalf("avatar_url after clear = %q, want empty", respClear.GetUser().GetAvatarUrl())
	}
}
