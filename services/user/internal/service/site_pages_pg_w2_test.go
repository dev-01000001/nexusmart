package service

import (
	"context"
	"fmt"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/services/user/internal/db"
	"google.golang.org/grpc/codes"
)

type w2SiteFixture struct {
	ownerID string
	shopID  string
	host    string
	seller  context.Context
}

// newW2PGServer opens a temp DB (skips without TEST_USER_DB_URL), runs every migration twice
// (0014 must be idempotent) and returns a server backed by real Postgres.
func newW2PGServer(t *testing.T) (*Server, *pgxpool.Pool) {
	t.Helper()
	pool, _ := openTempUserPGPool(t)
	ctx := context.Background()
	for i := 0; i < 2; i++ {
		if err := db.RunMigrations(ctx, pool); err != nil {
			t.Fatalf("RunMigrations #%d: %v", i+1, err)
		}
	}
	// These tests are about publishing itself; the review rules have their own tests (TestPG_SiteReview*).
	if _, err := pool.Exec(ctx, `UPDATE site_publish_rules SET enabled = FALSE`); err != nil {
		t.Fatalf("switch off publish rules: %v", err)
	}
	srv, _, _ := newPGTestServer(t, pool, Options{})
	return srv, pool
}

// seedW2PublishedSite creates an ACTIVE shop with a PUBLISHED site through the real site RPCs.
func seedW2PublishedSite(t *testing.T, srv *Server, pool *pgxpool.Pool, subdomain string) w2SiteFixture {
	t.Helper()
	ctx := context.Background()
	ownerID, shopID := insertPGUserShop(ctx, t, pool, "Chu W2C "+subdomain, RoleSeller, ShopStatusActive)
	seller := ctxWithUser(ownerID, RoleSeller, shopID)
	if _, err := srv.SaveSiteDraft(seller, &userv1.SaveSiteDraftRequest{
		Subdomain:  subdomain,
		ConfigJson: sampleSiteConfigJSON(t, "W2C "+subdomain, "Hero"),
	}); err != nil {
		t.Fatalf("SaveSiteDraft %s: %v", subdomain, err)
	}
	if _, err := srv.PublishSite(seller, &userv1.PublishSiteRequest{}); err != nil {
		t.Fatalf("PublishSite %s: %v", subdomain, err)
	}
	return w2SiteFixture{ownerID: ownerID, shopID: shopID, host: subdomain + "." + srv.opts.SiteRootDomain, seller: seller}
}

func w2Blocks(text string) string {
	return `[{"type":"heading","props":{"text":"` + text + `","level":"h2"}},` +
		`{"type":"faq","props":{"title":"","items":[{"question":"Đổi trả?","answer":"Trong 7 ngày."}]}}]`
}

func countW2Audit(t *testing.T, pool *pgxpool.Pool, action, targetID string) int {
	t.Helper()
	var n int
	if err := pool.QueryRow(context.Background(),
		`SELECT COUNT(*) FROM audit_logs WHERE action = $1 AND target_type = 'site_page' AND target_id = $2`,
		action, targetID).Scan(&n); err != nil {
		t.Fatalf("count audit %s: %v", action, err)
	}
	return n
}

func TestPG_W2SitePagesLifecycle(t *testing.T) {
	srv, pool := newW2PGServer(t)
	f := seedW2PublishedSite(t, srv, pool, "w2c-lifecycle")
	anon := context.Background()

	created, err := srv.CreateSitePage(f.seller, &userv1.CreateSitePageRequest{
		Slug: "Huong-Dan", Title: "Hướng dẫn v1", MetaTitle: "SEO v1", BlocksJson: w2Blocks("Bản 1"),
	})
	if err != nil {
		t.Fatalf("CreateSitePage: %v", err)
	}
	p := created.GetPage()
	if p.GetSlug() != "huong-dan" || p.GetIsSystem() || p.GetStatus() != userv1.SitePageStatus_SITE_PAGE_STATUS_DRAFT ||
		p.GetShopId() != f.shopID || p.GetPublishedAt() != nil || p.GetHasUnpublishedChanges() {
		t.Fatalf("unexpected created page: %+v", p)
	}
	_, err = srv.GetPublicSitePageByHost(anon, &userv1.GetPublicSitePageByHostRequest{Host: f.host, Slug: "huong-dan"})
	wantW2Code(t, err, codes.NotFound, "")

	pub, err := srv.PublishSitePage(f.seller, &userv1.PublishSitePageRequest{PageId: p.GetId()})
	if err != nil {
		t.Fatalf("PublishSitePage: %v", err)
	}
	if pub.GetPage().GetStatus() != userv1.SitePageStatus_SITE_PAGE_STATUS_PUBLISHED || pub.GetPage().GetPublishedAt() == nil ||
		pub.GetPage().GetHasUnpublishedChanges() {
		t.Fatalf("unexpected published page: %+v", pub.GetPage())
	}
	var publishedBy string
	if err := pool.QueryRow(context.Background(), `SELECT published_by::text FROM site_pages WHERE id = $1`, p.GetId()).Scan(&publishedBy); err != nil || publishedBy != f.ownerID {
		t.Fatalf("published_by=%q err=%v, want %s", publishedBy, err, f.ownerID)
	}
	if n := countW2Audit(t, pool, "site_page.publish", p.GetId()); n != 1 {
		t.Fatalf("site_page.publish audit rows = %d, want 1", n)
	}

	upd, err := srv.UpdateSitePageDraft(f.seller, &userv1.UpdateSitePageDraftRequest{
		PageId: p.GetId(), Title: "Hướng dẫn v2", MetaTitle: "SEO v2", BlocksJson: w2Blocks("Bản 2"),
	})
	if err != nil {
		t.Fatalf("UpdateSitePageDraft: %v", err)
	}
	if !upd.GetPage().GetHasUnpublishedChanges() || upd.GetPage().GetTitle() != "Hướng dẫn v2" || upd.GetPage().GetSlug() != "huong-dan" {
		t.Fatalf("seller view after draft edit: %+v", upd.GetPage())
	}
	got, err := srv.GetSitePage(f.seller, &userv1.GetSitePageRequest{Slug: "HUONG-DAN"})
	if err != nil || !got.GetPage().GetHasUnpublishedChanges() || !strings.Contains(got.GetPage().GetBlocksJson(), "Bản 2") {
		t.Fatalf("GetSitePage by slug: %+v err=%v", got.GetPage(), err)
	}

	// Public view still serves published_* even if the caller carries seller claims.
	for _, ctx := range []context.Context{anon, f.seller} {
		pv, err := srv.GetPublicSitePageByHost(ctx, &userv1.GetPublicSitePageByHostRequest{Host: strings.ToUpper(f.host), Slug: "huong-dan"})
		if err != nil {
			t.Fatalf("GetPublicSitePageByHost: %v", err)
		}
		pp := pv.GetPage()
		if pp.GetTitle() != "Hướng dẫn v1" || pp.GetMetaTitle() != "SEO v1" || !strings.Contains(pp.GetBlocksJson(), "Bản 1") ||
			strings.Contains(pp.GetBlocksJson(), "Bản 2") || pp.GetHasUnpublishedChanges() {
			t.Fatalf("public page leaked draft: %+v", pp)
		}
	}
	list, err := srv.ListPublicSitePagesByHost(anon, &userv1.ListPublicSitePagesByHostRequest{Host: f.host})
	if err != nil || len(list.GetPages()) != 1 || list.GetPages()[0].GetBlocksJson() != "" || list.GetPages()[0].GetTitle() != "Hướng dẫn v1" {
		t.Fatalf("public list: %+v err=%v", list.GetPages(), err)
	}

	hid, err := srv.UnpublishSitePage(f.seller, &userv1.UnpublishSitePageRequest{PageId: p.GetId()})
	if err != nil || hid.GetPage().GetStatus() != userv1.SitePageStatus_SITE_PAGE_STATUS_HIDDEN || hid.GetPage().GetTitle() != "Hướng dẫn v2" {
		t.Fatalf("UnpublishSitePage: %+v err=%v", hid.GetPage(), err)
	}
	if n := countW2Audit(t, pool, "site_page.unpublish", p.GetId()); n != 1 {
		t.Fatalf("site_page.unpublish audit rows = %d, want 1", n)
	}
	_, err = srv.GetPublicSitePageByHost(anon, &userv1.GetPublicSitePageByHostRequest{Host: f.host, Slug: "huong-dan"})
	wantW2Code(t, err, codes.NotFound, "")
	if list, err := srv.ListPublicSitePagesByHost(anon, &userv1.ListPublicSitePagesByHostRequest{Host: f.host}); err != nil || len(list.GetPages()) != 0 {
		t.Fatalf("public list after unpublish: %+v err=%v", list.GetPages(), err)
	}

	// Slug rules: case-insensitive duplicate, rename to a system slug, system pages.
	_, err = srv.CreateSitePage(f.seller, &userv1.CreateSitePageRequest{Slug: "HUONG-DAN", Title: "Trùng"})
	wantW2Code(t, err, codes.AlreadyExists, "SITE_PAGE_SLUG_TAKEN")
	_, err = srv.UpdateSitePageDraft(f.seller, &userv1.UpdateSitePageDraftRequest{PageId: p.GetId(), Slug: "policies", Title: "x"})
	wantW2Code(t, err, codes.InvalidArgument, "SITE_PAGE_RESERVED_SLUG")

	about, err := srv.CreateSitePage(f.seller, &userv1.CreateSitePageRequest{Slug: "about", Title: "Giới thiệu"})
	if err != nil || !about.GetPage().GetIsSystem() {
		t.Fatalf("create about: %+v err=%v", about.GetPage(), err)
	}
	_, err = srv.DeleteSitePage(f.seller, &userv1.DeleteSitePageRequest{PageId: about.GetPage().GetId()})
	wantW2Code(t, err, codes.FailedPrecondition, "SITE_PAGE_SYSTEM_PROTECTED")
	_, err = srv.UpdateSitePageDraft(f.seller, &userv1.UpdateSitePageDraftRequest{PageId: about.GetPage().GetId(), Slug: "gioi-thieu", Title: "x"})
	wantW2Code(t, err, codes.FailedPrecondition, "SITE_PAGE_SYSTEM_PROTECTED")
	if _, err := srv.UpdateSitePageDraft(f.seller, &userv1.UpdateSitePageDraftRequest{PageId: about.GetPage().GetId(), Slug: "about", Title: "Giới thiệu v2"}); err != nil {
		t.Fatalf("update about keeping slug: %v", err)
	}

	if _, err := srv.DeleteSitePage(f.seller, &userv1.DeleteSitePageRequest{PageId: p.GetId()}); err != nil {
		t.Fatalf("DeleteSitePage: %v", err)
	}
	_, err = srv.GetSitePage(f.seller, &userv1.GetSitePageRequest{PageId: p.GetId()})
	wantW2Code(t, err, codes.NotFound, "")
	all, err := srv.ListSitePages(f.seller, &userv1.ListSitePagesRequest{})
	if err != nil || all.GetTotal() != 1 || all.GetPages()[0].GetSlug() != "about" {
		t.Fatalf("ListSitePages after delete: %+v err=%v", all, err)
	}
}

func TestPG_W2SitePagesLimitAndIDOR(t *testing.T) {
	srv, pool := newW2PGServer(t)
	a := seedW2PublishedSite(t, srv, pool, "w2c-shop-a")
	b := seedW2PublishedSite(t, srv, pool, "w2c-shop-b")

	var aPageID string
	for i := 0; i < MaxSitePagesPerSite; i++ {
		slug := fmt.Sprintf("trang-%02d", i)
		switch i {
		case 0:
			slug = "about"
		case 1:
			slug = "policies"
		}
		res, err := srv.CreateSitePage(a.seller, &userv1.CreateSitePageRequest{Slug: slug, Title: "Trang " + slug})
		if err != nil {
			t.Fatalf("create page %d (%s): %v", i, slug, err)
		}
		if i == 2 {
			aPageID = res.GetPage().GetId()
		}
	}
	_, err := srv.CreateSitePage(a.seller, &userv1.CreateSitePageRequest{Slug: "trang-thua", Title: "Thừa"})
	wantW2Code(t, err, codes.FailedPrecondition, "SITE_PAGE_LIMIT_EXCEEDED")
	page2, err := srv.ListSitePages(a.seller, &userv1.ListSitePagesRequest{Page: 2, PageSize: 20})
	if err != nil || page2.GetTotal() != MaxSitePagesPerSite || len(page2.GetPages()) != 10 {
		t.Fatalf("ListSitePages page 2: total=%d len=%d err=%v", page2.GetTotal(), len(page2.GetPages()), err)
	}
	if _, err := srv.PublishSitePage(a.seller, &userv1.PublishSitePageRequest{PageId: aPageID}); err != nil {
		t.Fatalf("publish A page: %v", err)
	}

	// Shop B cannot see or touch shop A's page, by id or by passing A's shop_id.
	_, err = srv.GetSitePage(b.seller, &userv1.GetSitePageRequest{PageId: aPageID})
	wantW2Code(t, err, codes.NotFound, "")
	_, err = srv.GetSitePage(b.seller, &userv1.GetSitePageRequest{ShopId: a.shopID, PageId: aPageID})
	wantW2Code(t, err, codes.PermissionDenied, "")
	_, err = srv.UpdateSitePageDraft(b.seller, &userv1.UpdateSitePageDraftRequest{PageId: aPageID, Title: "Hack"})
	wantW2Code(t, err, codes.NotFound, "")
	_, err = srv.PublishSitePage(b.seller, &userv1.PublishSitePageRequest{PageId: aPageID})
	wantW2Code(t, err, codes.NotFound, "")
	_, err = srv.UnpublishSitePage(b.seller, &userv1.UnpublishSitePageRequest{PageId: aPageID})
	wantW2Code(t, err, codes.NotFound, "")
	_, err = srv.DeleteSitePage(b.seller, &userv1.DeleteSitePageRequest{PageId: aPageID})
	wantW2Code(t, err, codes.NotFound, "")
	_, err = srv.DeleteSitePage(b.seller, &userv1.DeleteSitePageRequest{ShopId: a.shopID, PageId: aPageID})
	wantW2Code(t, err, codes.PermissionDenied, "")
	if list, err := srv.ListSitePages(b.seller, &userv1.ListSitePagesRequest{}); err != nil || list.GetTotal() != 0 {
		t.Fatalf("shop B list: %+v err=%v", list, err)
	}
	// Shop B may not embed shop A's media.
	_, err = srv.CreateSitePage(b.seller, &userv1.CreateSitePageRequest{Slug: "anh", Title: "Ảnh",
		BlocksJson: `[{"type":"image","props":{"image_url":"/media/shops/` + a.shopID + `/` + strings.Repeat("c", 64) + `.png","alt":"","caption":"","aspect":""}}]`})
	wantW2Code(t, err, codes.InvalidArgument, "")
	// Shop B's own slug does not resolve on shop A's host and vice versa.
	if _, err := srv.CreateSitePage(b.seller, &userv1.CreateSitePageRequest{Slug: "rieng-b", Title: "B"}); err != nil {
		t.Fatalf("create B page: %v", err)
	}
	_, err = srv.GetPublicSitePageByHost(context.Background(), &userv1.GetPublicSitePageByHostRequest{Host: b.host, Slug: "trang-02"})
	wantW2Code(t, err, codes.NotFound, "")
	if _, err := srv.GetPublicSitePageByHost(context.Background(), &userv1.GetPublicSitePageByHostRequest{Host: a.host, Slug: "trang-02"}); err != nil {
		t.Fatalf("public A page: %v", err)
	}

	// Staff with sites.read can list a shop; full admins cannot mutate seller pages.
	admin := ctxWithUser(insertPGUserWithRole(context.Background(), t, pool, "Admin W2C", "w2c-admin@example.com", RoleAdmin), RoleAdmin, "")
	if list, err := srv.ListSitePages(admin, &userv1.ListSitePagesRequest{ShopId: a.shopID}); err != nil || list.GetTotal() != MaxSitePagesPerSite {
		t.Fatalf("admin list: total=%d err=%v", list.GetTotal(), err)
	}
	_, err = srv.DeleteSitePage(admin, &userv1.DeleteSitePageRequest{ShopId: a.shopID, PageId: aPageID})
	wantW2Code(t, err, codes.PermissionDenied, "")
}

func TestPG_W2SitePagesSuspended(t *testing.T) {
	srv, pool := newW2PGServer(t)
	f := seedW2PublishedSite(t, srv, pool, "w2c-suspend")
	ctx := context.Background()
	res, err := srv.CreateSitePage(f.seller, &userv1.CreateSitePageRequest{Slug: "about", Title: "Giới thiệu"})
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	pageID := res.GetPage().GetId()
	if _, err := srv.PublishSitePage(f.seller, &userv1.PublishSitePageRequest{PageId: pageID}); err != nil {
		t.Fatalf("publish: %v", err)
	}

	if _, err := pool.Exec(ctx, `UPDATE sites SET status = 'SUSPENDED' WHERE shop_id = $1`, f.shopID); err != nil {
		t.Fatalf("suspend site: %v", err)
	}
	_, err = srv.UpdateSitePageDraft(f.seller, &userv1.UpdateSitePageDraftRequest{PageId: pageID, Title: "x"})
	wantW2Code(t, err, codes.FailedPrecondition, "SITE_SUSPENDED")
	_, err = srv.GetPublicSitePageByHost(ctx, &userv1.GetPublicSitePageByHostRequest{Host: f.host, Slug: "about"})
	wantW2Code(t, err, codes.NotFound, "")

	if _, err := pool.Exec(ctx, `UPDATE sites SET status = 'PUBLISHED' WHERE shop_id = $1`, f.shopID); err != nil {
		t.Fatalf("restore site: %v", err)
	}
	if _, err := pool.Exec(ctx, `UPDATE shops SET status = 'SUSPENDED', suspended_at = NOW() WHERE id = $1`, f.shopID); err != nil {
		t.Fatalf("suspend shop: %v", err)
	}
	_, err = srv.CreateSitePage(f.seller, &userv1.CreateSitePageRequest{Slug: "faq", Title: "FAQ"})
	wantW2Code(t, err, codes.FailedPrecondition, "SHOP_SUSPENDED")
	_, err = srv.UnpublishSitePage(f.seller, &userv1.UnpublishSitePageRequest{PageId: pageID})
	wantW2Code(t, err, codes.FailedPrecondition, "SHOP_SUSPENDED")
	_, err = srv.GetPublicSitePageByHost(ctx, &userv1.GetPublicSitePageByHostRequest{Host: f.host, Slug: "about"})
	wantW2Code(t, err, codes.NotFound, "")
	// Seller can still read its own pages while suspended.
	if _, err := srv.GetSitePage(f.seller, &userv1.GetSitePageRequest{PageId: pageID}); err != nil {
		t.Fatalf("GetSitePage while suspended: %v", err)
	}
}
