package service

import (
	"encoding/json"
	"fmt"
	"net/url"
	"strings"
	"time"

	"github.com/nexusmart/core/services/notification/internal/mailer"
	"github.com/nexusmart/core/services/notification/internal/store"
)

// buildSitePublishReviewedPlan tells the shop owner whether submitted storefront content went live.
func buildSitePublishReviewedPlan(payload json.RawMessage, now time.Time) (*eventPlan, error) {
	var p struct {
		ShopID      string `json:"shop_id"`
		OwnerUserID string `json:"owner_user_id"`
		ShopName    string `json:"shop_name"`
		Kind        string `json:"kind"`
		PageID      string `json:"page_id"`
		PageTitle   string `json:"page_title"`
		Decision    string `json:"decision"`
		Reason      string `json:"reason"`
	}
	if err := json.Unmarshal(payload, &p); err != nil || p.OwnerUserID == "" || p.ShopID == "" {
		return nil, fmt.Errorf("%w: invalid user.site_publish_reviewed payload", ErrMalformedPayload)
	}

	what := fmt.Sprintf("Bản cập nhật website của cửa hàng %s", p.ShopName)
	link := "/seller/site"
	if p.Kind == "PAGE" {
		what = fmt.Sprintf("Trang \"%s\" trên website của cửa hàng %s", p.PageTitle, p.ShopName)
		link = "/seller/site/pages/" + url.PathEscape(p.PageID)
	}
	var title, body string
	switch p.Decision {
	case "APPROVED":
		title = "Nội dung website đã được duyệt"
		body = what + " đã được duyệt và đang hiển thị cho khách."
	case "REJECTED":
		title = "Nội dung website chưa được duyệt"
		body = what + " chưa được duyệt. Khách chưa thấy nội dung này."
		if reason := strings.TrimSpace(p.Reason); reason != "" {
			body += fmt.Sprintf(" Lý do: %s.", strings.TrimSuffix(reason, "."))
		}
		body += " Bạn có thể sửa rồi gửi duyệt lại."
	default:
		return nil, fmt.Errorf("%w: unknown user.site_publish_reviewed decision", ErrMalformedPayload)
	}
	return &eventPlan{
		cacheShop: &store.ShopOwner{ShopID: p.ShopID, OwnerUserID: p.OwnerUserID, ShopName: p.ShopName},
		deliveries: []recipientDelivery{{
			role:                 "user",
			userID:               p.OwnerUserID,
			category:             store.CategorySystem,
			sellerEmailPath:      link,
			sellerEmailLinkLabel: "Mở phần thiết kế website",
			inApp: &store.Notification{
				Category: store.CategorySystem, Title: title, Body: body, Link: link, CreatedAt: now,
			},
			email: &mailer.Message{Subject: "NexusMart - " + title, Body: body + "\n"},
		}},
	}, nil
}
