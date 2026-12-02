package service

import (
	"encoding/json"
	"testing"

	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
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
