package service

import (
	"context"
	"strings"
	"testing"

	"github.com/google/uuid"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/services/user/internal/db"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func wantW2Code(t *testing.T, err error, code codes.Code, domain string) {
	t.Helper()
	st, _ := status.FromError(err)
	if st.Code() != code || (domain != "" && !strings.HasPrefix(st.Message(), domain+":")) {
		t.Fatalf("want %v %q, got %v", code, domain, err)
	}
}

// Checks that must fail before any DB access (memStore site_pages stubs would return Internal).
func TestW2SitePages_RejectBeforeStore(t *testing.T) {
	srv, store, _, _, _ := newTestHarness(t)
	ownerID := uuid.NewString()
	shop := seedActiveShop(t, store, ownerID, "W2C Shop", ShopStatusActive)
	seller := ctxWithUser(ownerID, RoleSeller, shop.ID)
	admin := ctxWithUser(uuid.NewString(), RoleAdmin, "")
	buyer := ctxWithUser(uuid.NewString(), RoleBuyer, "")

	_, err := srv.CreateSitePage(admin, &userv1.CreateSitePageRequest{ShopId: shop.ID, Slug: "faq", Title: "FAQ"})
	wantW2Code(t, err, codes.PermissionDenied, "")
	_, err = srv.CreateSitePage(buyer, &userv1.CreateSitePageRequest{Slug: "faq", Title: "FAQ"})
	wantW2Code(t, err, codes.PermissionDenied, "")
	_, err = srv.CreateSitePage(seller, &userv1.CreateSitePageRequest{ShopId: uuid.NewString(), Slug: "faq", Title: "FAQ"})
	wantW2Code(t, err, codes.PermissionDenied, "")
	_, err = srv.CreateSitePage(context.Background(), &userv1.CreateSitePageRequest{Slug: "faq", Title: "FAQ"})
	wantW2Code(t, err, codes.Unauthenticated, "")
	_, err = srv.ListSitePages(buyer, &userv1.ListSitePagesRequest{})
	wantW2Code(t, err, codes.PermissionDenied, "")

	for _, slug := range []string{"checkout", "admin", "PAGES", "sitemap"} {
		_, err = srv.CreateSitePage(seller, &userv1.CreateSitePageRequest{Slug: slug, Title: "x"})
		wantW2Code(t, err, codes.InvalidArgument, "SITE_PAGE_RESERVED_SLUG")
	}
	_, err = srv.CreateSitePage(seller, &userv1.CreateSitePageRequest{Slug: "a_b", Title: "x"})
	wantW2Code(t, err, codes.InvalidArgument, "INVALID_SITE_PAGE")
	_, err = srv.CreateSitePage(seller, &userv1.CreateSitePageRequest{Slug: "faq", Title: "x",
		BlocksJson: `[{"type":"paragraph","props":{"text":"<script>x</script>"}}]`})
	wantW2Code(t, err, codes.InvalidArgument, "")
	_, err = srv.CreateSitePage(seller, &userv1.CreateSitePageRequest{Slug: "faq", Title: "x",
		OgImageUrl: "/media/shops/" + uuid.NewString() + "/" + strings.Repeat("a", 64) + ".png"})
	wantW2Code(t, err, codes.InvalidArgument, "")

	_, err = srv.DeleteSitePage(seller, &userv1.DeleteSitePageRequest{PageId: "not-a-uuid"})
	wantW2Code(t, err, codes.NotFound, "")
	_, err = srv.GetPublicSitePageByHost(context.Background(), &userv1.GetPublicSitePageByHostRequest{Slug: "about"})
	wantW2Code(t, err, codes.InvalidArgument, "")
	_, err = srv.GetPublicSitePageByHost(context.Background(), &userv1.GetPublicSitePageByHostRequest{Host: "a.nexusmart.localhost"})
	wantW2Code(t, err, codes.InvalidArgument, "")
	_, err = srv.ListPublicSitePagesByHost(context.Background(), &userv1.ListPublicSitePagesByHostRequest{})
	wantW2Code(t, err, codes.InvalidArgument, "")
}

func TestW2SitePages_HasUnpublishedChanges(t *testing.T) {
	base := db.SitePage{Status: SitePageStatusPublished, DraftTitle: "A", PublishedTitle: "A",
		DraftBlocks: []byte(`[]`), PublishedBlocks: []byte(`[]`)}
	if sitePageHasUnpublishedChanges(base) {
		t.Fatal("identical draft/published must be false")
	}
	changed := base
	changed.DraftBlocks = []byte(`[{"type":"paragraph","props":{"text":"x"}}]`)
	if !sitePageHasUnpublishedChanges(changed) {
		t.Fatal("blocks diff must be true")
	}
	meta := base
	meta.DraftOgImageUrl = "/banners/x.jpg"
	if !sitePageHasUnpublishedChanges(meta) {
		t.Fatal("og image diff must be true")
	}
	draft := changed
	draft.Status = SitePageStatusDraft
	hidden := changed
	hidden.Status = SitePageStatusHidden
	if sitePageHasUnpublishedChanges(draft) || sitePageHasUnpublishedChanges(hidden) {
		t.Fatal("only PUBLISHED pages report unpublished changes")
	}
}
