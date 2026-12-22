package service

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"github.com/nexusmart/core/services/notification/internal/store"
)

func TestSitePublishReviewedTellsTheOwnerOnce(t *testing.T) {
	event := func(id string, change map[string]any) Envelope {
		p := map[string]any{
			"review_id": "rev-1", "shop_id": "shop-1", "owner_user_id": "owner-1", "shop_name": "Trà Cà Phê",
			"kind": "SITE", "decision": "APPROVED",
		}
		for k, v := range change {
			p[k] = v
		}
		raw, _ := json.Marshal(p)
		return Envelope{EventID: id, EventType: "user.site_publish_reviewed", Payload: raw}
	}
	for _, tc := range []struct {
		name   string
		change map[string]any
		link   string
		want   string
	}{
		{"approved site", nil, "/seller/site", "đang hiển thị cho khách"},
		{"rejected page", map[string]any{"kind": "PAGE", "page_id": "page-1", "page_title": "Giới thiệu", "decision": "REJECTED", "reason": "Sai giá."},
			"/seller/site/pages/page-1", "Lý do: Sai giá. Bạn có thể sửa"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			svc, repo, mail := newQAOrder4NotifTestEnv()
			repo.contacts["owner-1"] = store.UserContact{UserID: "owner-1", Email: "owner@example.com", FullName: "Chủ shop"}
			for range 2 { // redelivery of the same event
				if _, err := svc.ProcessEvent(context.Background(), "user.site_publish_reviewed", event("evt-1", tc.change)); err != nil {
					t.Fatal(err)
				}
			}
			items, _, total, err := svc.ListNotifications(context.Background(), "owner-1", "", false, 1, 20)
			if err != nil || total != 1 || len(mail.sent) != 1 {
				t.Fatalf("total=%d emails=%d err=%v; want one in-app and one email", total, len(mail.sent), err)
			}
			if items[0].Link != tc.link || !strings.Contains(items[0].Body, tc.want) || !strings.Contains(mail.sent[0].Body, tc.want) {
				t.Fatalf("notification %+v, email %+v", items[0], mail.sent[0])
			}
		})
	}
	svc, _, _ := newQAOrder4NotifTestEnv()
	_, err := svc.ProcessEvent(context.Background(), "user.site_publish_reviewed", event("evt-2", map[string]any{"decision": "MAYBE"}))
	if !errors.Is(err, ErrMalformedPayload) {
		t.Fatalf("unknown decision: %v", err)
	}
}
