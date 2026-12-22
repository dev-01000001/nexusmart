package service

import (
	"context"
	"errors"
	"strings"
	"sync"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/pkg/common/moderation"
	"github.com/nexusmart/core/services/user/internal/db"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

const (
	approve = userv1.ReviewDecision_REVIEW_DECISION_APPROVE
	reject  = userv1.ReviewDecision_REVIEW_DECISION_REJECT

	pending  = userv1.SitePublishReviewStatus_SITE_PUBLISH_REVIEW_STATUS_PENDING
	approved = userv1.SitePublishReviewStatus_SITE_PUBLISH_REVIEW_STATUS_APPROVED
	rejected = userv1.SitePublishReviewStatus_SITE_PUBLISH_REVIEW_STATUS_REJECTED
)

type stubKeywords struct{ err error }

func (k *stubKeywords) Rules(context.Context) ([]moderation.CompiledRule, error) {
	if k.err != nil {
		return nil, k.err
	}
	return moderation.CompileRules([]moderation.Rule{
		{ID: "1", Term: "cờ bạc", Action: moderation.ActionBlock},
		{ID: "2", Term: "thuốc lá", Action: moderation.ActionReview},
	}), nil
}

type reviewFixture struct {
	t    *testing.T
	srv  *Server
	pool *pgxpool.Pool
	kw   *stubKeywords
}

// newReviewFixture starts with every rule off; tests switch on what they need.
func newReviewFixture(t *testing.T) *reviewFixture {
	t.Helper()
	srv, pool := newW2PGServer(t)
	f := &reviewFixture{t: t, srv: srv, pool: pool, kw: &stubKeywords{}}
	srv.opts.Keywords = f.kw
	return f
}

func (f *reviewFixture) exec(sql string, args ...any) {
	f.t.Helper()
	if _, err := f.pool.Exec(context.Background(), sql, args...); err != nil {
		f.t.Fatalf("exec %q: %v", sql, err)
	}
}

func (f *reviewFixture) count(sql string, args ...any) int {
	f.t.Helper()
	var n int
	if err := f.pool.QueryRow(context.Background(), sql, args...).Scan(&n); err != nil {
		f.t.Fatalf("count %q: %v", sql, err)
	}
	return n
}

func (f *reviewFixture) rule(name string, enabled bool, approvals int) {
	f.t.Helper()
	f.exec(`UPDATE site_publish_rules SET enabled = $2, required_approvals = $3 WHERE rule = $1`, name, enabled, approvals)
}

func (f *reviewFixture) draft(s w2SiteFixture, subdomain, hero string) {
	f.t.Helper()
	if _, err := f.srv.SaveSiteDraft(s.seller, &userv1.SaveSiteDraftRequest{
		Subdomain: subdomain, ConfigJson: sampleSiteConfigJSON(f.t, "Shop", hero),
	}); err != nil {
		f.t.Fatalf("SaveSiteDraft(%s): %v", hero, err)
	}
}

func (f *reviewFixture) publish(s w2SiteFixture) *userv1.PublishSiteResponse {
	f.t.Helper()
	res, err := f.srv.PublishSite(s.seller, &userv1.PublishSiteRequest{Note: "ghi chú"})
	if err != nil {
		f.t.Fatalf("PublishSite: %v", err)
	}
	return res
}

func (f *reviewFixture) decide(who context.Context, id string, d userv1.ReviewDecision, reason string) (*userv1.SitePublishReview, error) {
	res, err := f.srv.DecideSitePublishReview(who, &userv1.DecideSitePublishReviewRequest{ReviewId: id, Decision: d, Reason: reason})
	return res.GetReview(), err
}

func (f *reviewFixture) liveHas(s w2SiteFixture, text string) bool {
	f.t.Helper()
	res, err := f.srv.GetSiteByShop(context.Background(), &userv1.GetSiteByShopRequest{ShopId: s.shopID})
	if status.Code(err) == codes.NotFound {
		return false
	}
	if err != nil {
		f.t.Fatalf("GetSiteByShop: %v", err)
	}
	return strings.Contains(res.GetSite().GetConfigJson(), text)
}

func staff(role string) context.Context { return ctxWithUser(uuid.NewString(), role, "") }

func wantErr(t *testing.T, err error, code codes.Code, contains string) {
	t.Helper()
	if status.Code(err) != code || !strings.Contains(status.Convert(err).Message(), contains) {
		t.Fatalf("want %s containing %q, got %v", code, contains, err)
	}
}

func reasonRules(r *userv1.SitePublishReview) string {
	var out []string
	for _, x := range r.GetReasons() {
		out = append(out, publishRuleName(x.GetRule()))
	}
	return strings.Join(out, ",")
}

func TestPG_SiteReviewMigrationDefaults(t *testing.T) {
	pool, _ := openTempUserPGPool(t)
	if err := db.RunMigrations(context.Background(), pool); err != nil {
		t.Fatal(err)
	}
	srv, _, _ := newPGTestServer(t, pool, Options{})
	res, err := srv.ListSitePublishRules(staff(RoleModerator), &userv1.ListSitePublishRulesRequest{})
	if err != nil {
		t.Fatal(err)
	}
	got := map[string][3]int32{}
	for _, r := range res.GetRules() {
		on := int32(0)
		if r.GetEnabled() {
			on = 1
		}
		got[publishRuleName(r.GetRule())] = [3]int32{on, r.GetRequiredApprovals(), r.GetLookbackDays()}
	}
	want := map[string][3]int32{"KEYWORD": {1, 1, 90}, "FIRST_PUBLISH": {1, 1, 90}, "PAST_VIOLATION": {1, 2, 90}, "ALL": {0, 1, 90}}
	if len(got) != len(want) {
		t.Fatalf("rules = %v, want %v", got, want)
	}
	for k, v := range want {
		if got[k] != v {
			t.Fatalf("rule %s = %v, want %v", k, got[k], v)
		}
	}
}

func TestPG_SiteReviewRules(t *testing.T) {
	f := newReviewFixture(t)
	s := seedW2PublishedSite(t, f.srv, f.pool, "rv-rules")

	// No rule matches: live at once.
	f.rule("KEYWORD", true, 1)
	f.rule("FIRST_PUBLISH", true, 1)
	f.rule("PAST_VIOLATION", true, 2)
	f.draft(s, "rv-rules", "Bản sạch")
	if res := f.publish(s); res.GetReview() != nil || res.GetVersion().GetVersionNumber() != 2 || !f.liveHas(s, "Bản sạch") {
		t.Fatalf("clean publish must go live as v2, got %+v", res)
	}

	// REVIEW keyword: waits and names the field.
	f.draft(s, "rv-rules", "Bán thuốc lá")
	res := f.publish(s)
	if res.GetVersion() != nil || res.GetReview().GetStatus() != pending || reasonRules(res.GetReview()) != "KEYWORD" {
		t.Fatalf("want a waiting review for KEYWORD, got %+v", res)
	}
	if r := res.GetReview().GetReasons()[0]; !strings.HasSuffix(r.GetField(), "props.title") || len(r.GetTerms()) != 1 {
		t.Fatalf("reason must name field and term, got %+v", r)
	}
	if !f.liveHas(s, "Bản sạch") || res.GetSite().GetPublishedVersionNumber() != 2 {
		t.Fatal("the live site must not change while a review waits")
	}

	// Late shipping is not a content violation; a prohibited product is, and two reviewers win over one.
	addViolation := func(kind string, age string) {
		f.exec(`INSERT INTO shop_violations (id, shop_id, kind, ref_type, ref_id, created_by_service, created_at)
			VALUES ($1, $2, $3, 'x', $4, 'test', NOW() - $5::interval)`, uuid.NewString(), s.shopID, kind, uuid.NewString(), age)
	}
	addViolation("ORDER_SHIP_TIMEOUT", "1 day")
	addViolation("PRICE_INFLATION", "91 days")
	if r := f.publish(s).GetReview(); reasonRules(r) != "KEYWORD" || r.GetRequiredApprovals() != 1 {
		t.Fatalf("old or non-content violations must not count, got %+v", r)
	}
	addViolation("PRICE_INFLATION", "89 days")
	if r := f.publish(s).GetReview(); reasonRules(r) != "KEYWORD,PAST_VIOLATION" || r.GetRequiredApprovals() != 2 {
		t.Fatalf("want both reasons and 2 approvals, got %+v", r)
	}
	if n := f.count(`SELECT COUNT(*) FROM site_publish_reviews WHERE shop_id = $1 AND status = 'PENDING'`, s.shopID); n != 1 {
		t.Fatalf("a new submission must replace the old one, got %d waiting", n)
	}
	f.rule("PAST_VIOLATION", false, 2)
	f.rule("KEYWORD", false, 1)
	if res := f.publish(s); res.GetReview() != nil {
		t.Fatalf("rules switched off must not hold content, got %+v", res.GetReview())
	}
	if n := f.count(`SELECT COUNT(*) FROM site_publish_reviews WHERE shop_id = $1 AND status = 'PENDING'`, s.shopID); n != 0 {
		t.Fatalf("going live must withdraw the older request, got %d waiting", n)
	}
	f.rule("ALL", true, 1)
	if r := f.publish(s).GetReview(); reasonRules(r) != "ALL" {
		t.Fatalf("ALL must hold every publish, got %+v", r)
	}
}

func TestPG_SiteReviewFirstPublishAndKeywordOutage(t *testing.T) {
	f := newReviewFixture(t)
	owner, shop := insertPGUserShop(context.Background(), t, f.pool, "Chu moi", RoleSeller, ShopStatusActive)
	s := w2SiteFixture{shopID: shop, seller: ctxWithUser(owner, RoleSeller, shop)}
	f.draft(s, "rv-first", "Bản đầu")
	f.rule("FIRST_PUBLISH", true, 1)
	review := f.publish(s).GetReview()
	if reasonRules(review) != "FIRST_PUBLISH" || f.liveHas(s, "Bản đầu") {
		t.Fatalf("a new site must wait and stay offline, got %+v", review)
	}
	got, err := f.decide(staff(RoleModerator), review.GetId(), approve, "")
	if err != nil || got.GetStatus() != approved || !f.liveHas(s, "Bản đầu") {
		t.Fatalf("approval must put the site live, got %+v, %v", got, err)
	}
	if res := f.publish(s); res.GetReview() != nil {
		t.Fatal("the second publish is no longer a first publish")
	}

	// The keyword list cannot be loaded: a person has to look, nothing goes live by itself.
	f.rule("KEYWORD", true, 1)
	f.kw.err = errors.New("product down")
	r := f.publish(s).GetReview()
	if len(r.GetReasons()) != 1 || !r.GetReasons()[0].GetScanUnavailable() {
		t.Fatalf("want a scan-unavailable review, got %+v", r)
	}
	if _, err = f.decide(staff(RoleAdmin), r.GetId(), approve, ""); err != nil {
		t.Fatalf("a reviewer can still approve during the outage: %v", err)
	}
}

func TestPG_SiteReviewBlocksEveryPath(t *testing.T) {
	f := newReviewFixture(t)
	s := seedW2PublishedSite(t, f.srv, f.pool, "rv-block")
	f.draft(s, "rv-block", "Sòng cờ bạc")
	bad := f.publish(s).GetVersion()
	f.draft(s, "rv-block", "Bản sạch")
	f.publish(s)
	page, err := f.srv.CreateSitePage(s.seller, &userv1.CreateSitePageRequest{Slug: "tin", Title: "Tin", BlocksJson: w2Blocks("Chơi cờ bạc")})
	if err != nil {
		t.Fatal(err)
	}
	f.rule("KEYWORD", true, 1)

	_, err = f.srv.RollbackSite(s.seller, &userv1.RollbackSiteRequest{VersionId: bad.GetId()})
	wantErr(t, err, codes.InvalidArgument, "BANNED_CONTENT")
	_, err = f.srv.PublishSitePage(s.seller, &userv1.PublishSitePageRequest{PageId: page.GetPage().GetId()})
	wantErr(t, err, codes.InvalidArgument, "BANNED_CONTENT")
	f.draft(s, "rv-block", "Sòng cờ bạc")
	_, err = f.srv.PublishSite(s.seller, &userv1.PublishSiteRequest{})
	wantErr(t, err, codes.InvalidArgument, "cờ bạc")
	if !f.liveHas(s, "Bản sạch") || f.count(`SELECT COUNT(*) FROM site_publish_reviews`) != 0 {
		t.Fatal("blocked content must change nothing and create no request")
	}

	// Names that go live as soon as they are saved.
	save := func(sub string) error {
		_, sErr := f.srv.SaveSiteDraft(s.seller, &userv1.SaveSiteDraftRequest{Subdomain: sub, ConfigJson: sampleSiteConfigJSON(t, "Shop", "Bản sạch")})
		return sErr
	}
	wantErr(t, save("co-bac"), codes.InvalidArgument, "BANNED_CONTENT")
	f.kw.err = errors.New("product down")
	wantErr(t, save("ten-khac"), codes.Unavailable, "")
	if err = save("rv-block"); err != nil {
		t.Fatalf("saving without a new subdomain needs no scan: %v", err)
	}
	f.kw.err = nil
	_, err = f.srv.UpdateSitePageDraft(s.seller, &userv1.UpdateSitePageDraftRequest{
		PageId: page.GetPage().GetId(), Slug: "co-bac", Title: "Tin", BlocksJson: w2Blocks("Sạch"),
	})
	wantErr(t, err, codes.InvalidArgument, "BANNED_CONTENT")
}

func TestPG_SiteReviewPublishesSnapshotNotDraft(t *testing.T) {
	f := newReviewFixture(t)
	s := seedW2PublishedSite(t, f.srv, f.pool, "rv-snap")
	f.rule("ALL", true, 1)
	f.draft(s, "rv-snap", "Bản gửi duyệt")
	review := f.publish(s).GetReview()
	f.draft(s, "rv-snap", "Bản sửa sau")

	detail, err := f.srv.GetSitePublishReview(staff(RoleModerator), &userv1.GetSitePublishReviewRequest{ReviewId: review.GetId()})
	if err != nil || !strings.Contains(detail.GetReview().GetSnapshotJson(), "Bản gửi duyệt") || !strings.Contains(detail.GetLiveJson(), "Hero") {
		t.Fatalf("detail must show submitted and live content, got %+v, %v", detail, err)
	}
	if _, err = f.decide(staff(RoleModerator), review.GetId(), approve, ""); err != nil {
		t.Fatal(err)
	}
	draft, err := f.srv.GetSiteDraft(s.seller, &userv1.GetSiteDraftRequest{})
	if err != nil {
		t.Fatal(err)
	}
	if !f.liveHas(s, "Bản gửi duyệt") || !strings.Contains(draft.GetSite().GetConfigJson(), "Bản sửa sau") {
		t.Fatal("approval must publish the snapshot and leave the newer draft alone")
	}

	// Rollback: same promise.
	versions, err := f.srv.ListSiteVersions(s.seller, &userv1.ListSiteVersionsRequest{})
	if err != nil {
		t.Fatal(err)
	}
	first := versions.GetVersions()[len(versions.GetVersions())-1]
	rb, err := f.srv.RollbackSite(s.seller, &userv1.RollbackSiteRequest{VersionId: first.GetId()})
	if err != nil || rb.GetReview() == nil || rb.GetVersion() != nil || !f.liveHas(s, "Bản gửi duyệt") {
		t.Fatalf("rollback must wait, got %+v, %v", rb, err)
	}
	if _, err = f.decide(staff(RoleModerator), rb.GetReview().GetId(), approve, ""); err != nil {
		t.Fatal(err)
	}
	draft, _ = f.srv.GetSiteDraft(s.seller, &userv1.GetSiteDraftRequest{})
	if f.liveHas(s, "Bản gửi duyệt") || draft.GetSite().GetPublishedVersionNumber() != 1 || !strings.Contains(draft.GetSite().GetConfigJson(), "Bản sửa sau") {
		t.Fatal("approved rollback must move the live version only")
	}

	// Page: same promise.
	page, err := f.srv.CreateSitePage(s.seller, &userv1.CreateSitePageRequest{Slug: "tin", Title: "Tiêu đề gửi", BlocksJson: w2Blocks("Nội dung gửi")})
	if err != nil {
		t.Fatal(err)
	}
	id := page.GetPage().GetId()
	pub, err := f.srv.PublishSitePage(s.seller, &userv1.PublishSitePageRequest{PageId: id})
	if err != nil || pub.GetReview().GetPageTitle() != "Tiêu đề gửi" {
		t.Fatalf("page must wait, got %+v, %v", pub, err)
	}
	if _, err = f.srv.UpdateSitePageDraft(s.seller, &userv1.UpdateSitePageDraftRequest{PageId: id, Title: "Tiêu đề sau", BlocksJson: w2Blocks("Sau")}); err != nil {
		t.Fatal(err)
	}
	if _, err = f.decide(staff(RoleModerator), pub.GetReview().GetId(), approve, ""); err != nil {
		t.Fatal(err)
	}
	live, err := f.srv.GetPublicSitePageByHost(context.Background(), &userv1.GetPublicSitePageByHostRequest{Host: s.host, Slug: "tin"})
	if err != nil || live.GetPage().GetTitle() != "Tiêu đề gửi" || !strings.Contains(live.GetPage().GetBlocksJson(), "Nội dung gửi") {
		t.Fatalf("live page must be the snapshot, got %+v, %v", live, err)
	}
	mine, err := f.srv.GetSitePage(s.seller, &userv1.GetSitePageRequest{PageId: id})
	if err != nil || mine.GetPage().GetTitle() != "Tiêu đề sau" || !mine.GetPage().GetHasUnpublishedChanges() {
		t.Fatalf("page draft must survive, got %+v, %v", mine, err)
	}
}

func TestPG_SiteReviewTwoApprovers(t *testing.T) {
	f := newReviewFixture(t)
	s := seedW2PublishedSite(t, f.srv, f.pool, "rv-two")
	f.rule("ALL", true, 2)
	review := f.publish(s).GetReview()
	first := staff(RoleModerator)
	got, err := f.decide(first, review.GetId(), approve, "")
	if err != nil || got.GetStatus() != pending || got.GetApprovalCount() != 1 {
		t.Fatalf("one of two approvals must keep it waiting, got %+v, %v", got, err)
	}
	_, err = f.decide(first, review.GetId(), approve, "")
	wantErr(t, err, codes.AlreadyExists, "SITE_REVIEW_ALREADY_DECIDED")

	// Changing the rule does not lower the bar for a request that is already waiting.
	f.rule("ALL", true, 1)
	list, err := f.srv.ListSitePublishReviews(staff(RoleCSKH), &userv1.ListSitePublishReviewsRequest{Status: pending})
	if err != nil || list.GetTotal() != 1 || list.GetReviews()[0].GetApprovalCount() != 1 || list.GetReviews()[0].GetRequiredApprovals() != 2 || list.GetReviews()[0].GetSnapshotJson() != "" {
		t.Fatalf("unexpected list: %+v, %v", list, err)
	}

	// Many reviewers at once: one version, one event.
	var wg sync.WaitGroup
	oks := make(chan struct{}, 6)
	for i := 0; i < 6; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if _, dErr := f.decide(staff(RoleAdmin), review.GetId(), approve, ""); dErr == nil {
				oks <- struct{}{}
			} else if !strings.Contains(dErr.Error(), "SITE_REVIEW_CLOSED") {
				t.Errorf("unexpected error: %v", dErr)
			}
		}()
	}
	wg.Wait()
	if len(oks) != 1 {
		t.Fatalf("exactly one approval may complete the request, got %d", len(oks))
	}
	if n := f.count(`SELECT COUNT(*) FROM site_versions v JOIN sites s ON s.id = v.site_id WHERE s.shop_id = $1`, s.shopID); n != 2 {
		t.Fatalf("want versions 1 and 2 only, got %d", n)
	}
	if n := f.count(`SELECT COUNT(*) FROM outbox_events WHERE event_type = 'user.site_publish_reviewed' AND payload_json->>'decision' = 'APPROVED' AND payload_json->>'owner_user_id' = $1`, s.ownerID); n != 1 {
		t.Fatalf("want one event, got %d", n)
	}
	if n := f.count(`SELECT COUNT(*) FROM site_versions WHERE published_by = $1`, s.ownerID); n != 2 {
		t.Fatalf("versions must name the seller as publisher, got %d", n)
	}
}

func TestPG_SiteReviewRejectAndVisibility(t *testing.T) {
	f := newReviewFixture(t)
	s := seedW2PublishedSite(t, f.srv, f.pool, "rv-reject")
	f.rule("ALL", true, 2)
	review := f.publish(s).GetReview()
	reviewer := staff(RoleModerator)
	if _, err := f.decide(reviewer, review.GetId(), approve, ""); err != nil {
		t.Fatal(err)
	}
	_, err := f.decide(reviewer, review.GetId(), reject, "  ")
	wantErr(t, err, codes.InvalidArgument, "lý do")
	got, err := f.decide(reviewer, review.GetId(), reject, "Ảnh bìa sai sự thật")
	if err != nil || got.GetStatus() != rejected {
		t.Fatalf("a reviewer may change an approval into a rejection, got %+v, %v", got, err)
	}
	_, err = f.decide(staff(RoleAdmin), review.GetId(), approve, "")
	wantErr(t, err, codes.FailedPrecondition, "SITE_REVIEW_CLOSED")

	latest := func() *userv1.SitePublishReview {
		res, dErr := f.srv.GetSiteDraft(s.seller, &userv1.GetSiteDraftRequest{})
		if dErr != nil {
			t.Fatal(dErr)
		}
		return res.GetLatestReview()
	}
	if r := latest(); r.GetClosedReason() != "Ảnh bìa sai sự thật" {
		t.Fatalf("seller must see the reason, got %+v", r)
	}
	f.rule("ALL", false, 1)
	f.publish(s)
	if r := latest(); r != nil {
		t.Fatalf("an old rejection must disappear after a later publish, got %+v", r)
	}
}

func TestPG_SiteReviewPermissions(t *testing.T) {
	f := newReviewFixture(t)
	s := seedW2PublishedSite(t, f.srv, f.pool, "rv-perm")
	other := seedW2PublishedSite(t, f.srv, f.pool, "rv-perm-khac")
	f.rule("ALL", true, 1)
	id := f.publish(s).GetReview().GetId()

	for _, who := range []context.Context{staff(RoleCSKH), staff(RoleOps), staff(RoleAccountant), s.seller, ctxWithUser(uuid.NewString(), RoleBuyer, "")} {
		_, err := f.decide(who, id, approve, "")
		wantErr(t, err, codes.PermissionDenied, "")
	}
	for _, who := range []context.Context{s.seller, staff(RoleAccountant)} {
		_, err := f.srv.GetSitePublishReview(who, &userv1.GetSitePublishReviewRequest{ReviewId: id})
		wantErr(t, err, codes.PermissionDenied, "")
	}
	_, err := f.srv.CancelSitePublishReview(other.seller, &userv1.CancelSitePublishReviewRequest{ReviewId: id})
	wantErr(t, err, codes.NotFound, "")

	// A full admin may submit for a shop, but not approve that same request.
	boss := staff(RoleSuperAdmin)
	res, err := f.srv.PublishSite(boss, &userv1.PublishSiteRequest{ShopId: s.shopID})
	if err != nil {
		t.Fatal(err)
	}
	_, err = f.decide(boss, res.GetReview().GetId(), approve, "")
	wantErr(t, err, codes.PermissionDenied, "SITE_REVIEW_SELF")

	if _, err = f.srv.CancelSitePublishReview(s.seller, &userv1.CancelSitePublishReviewRequest{ReviewId: res.GetReview().GetId()}); err != nil {
		t.Fatalf("the shop can withdraw its own request: %v", err)
	}
	_, err = f.decide(staff(RoleAdmin), res.GetReview().GetId(), approve, "")
	wantErr(t, err, codes.FailedPrecondition, "SITE_REVIEW_CLOSED")

	// Rules: moderators read, only admins write, and bad values are refused.
	rules, err := f.srv.ListSitePublishRules(staff(RoleModerator), &userv1.ListSitePublishRulesRequest{})
	if err != nil {
		t.Fatal(err)
	}
	upd := &userv1.UpdateSitePublishRulesRequest{Rules: rules.GetRules()}
	_, err = f.srv.UpdateSitePublishRules(staff(RoleModerator), upd)
	wantErr(t, err, codes.PermissionDenied, "")
	upd.Rules[0].RequiredApprovals = 3
	_, err = f.srv.UpdateSitePublishRules(staff(RoleAdmin), upd)
	wantErr(t, err, codes.InvalidArgument, "")
	upd.Rules[0].RequiredApprovals = 2
	saved, err := f.srv.UpdateSitePublishRules(staff(RoleAdmin), upd)
	if err != nil || saved.GetRules()[0].GetRequiredApprovals() != 2 {
		t.Fatalf("admin update failed: %+v, %v", saved, err)
	}
	if n := f.count(`SELECT COUNT(*) FROM audit_logs WHERE action = 'site_publish_rules.update'`); n != 1 {
		t.Fatalf("rule change must be audited once, got %d", n)
	}
}

func TestPG_SiteReviewStateChangesWhileWaiting(t *testing.T) {
	f := newReviewFixture(t)
	s := seedW2PublishedSite(t, f.srv, f.pool, "rv-state")
	f.rule("ALL", true, 1)
	admin := staff(RoleAdmin)

	f.draft(s, "rv-state", "Bản chờ")
	id := f.publish(s).GetReview().GetId()
	f.exec(`UPDATE sites SET status = 'SUSPENDED' WHERE shop_id = $1`, s.shopID)
	_, err := f.decide(admin, id, approve, "")
	wantErr(t, err, codes.FailedPrecondition, "SITE_SUSPENDED")
	f.exec(`UPDATE sites SET status = 'PUBLISHED' WHERE shop_id = $1`, s.shopID)
	f.exec(`UPDATE shops SET status = 'SUSPENDED' WHERE id = $1`, s.shopID)
	_, err = f.decide(admin, id, approve, "")
	wantErr(t, err, codes.FailedPrecondition, "SHOP_SUSPENDED")
	f.exec(`UPDATE shops SET status = 'ACTIVE' WHERE id = $1`, s.shopID)
	if n := f.count(`SELECT COUNT(*) FROM site_publish_review_decisions`); n != 0 {
		t.Fatalf("a refused approval must not be recorded, got %d", n)
	}

	// A keyword added after submission still stops the content.
	f.rule("ALL", false, 1)
	f.exec(`UPDATE site_publish_reviews SET snapshot = jsonb_set(snapshot, '{theme,tagline}', '"cờ bạc"') WHERE id = $1`, id)
	f.rule("KEYWORD", true, 1)
	_, err = f.decide(admin, id, approve, "")
	wantErr(t, err, codes.InvalidArgument, "BANNED_CONTENT")
	if f.liveHas(s, "Bản chờ") {
		t.Fatal("refused approvals must not touch the live site")
	}
	if got, rErr := f.decide(admin, id, reject, "Có từ cấm"); rErr != nil || got.GetStatus() != rejected {
		t.Fatalf("it can still be rejected, got %+v, %v", got, rErr)
	}

	// Hiding or deleting a page withdraws its request, so approval cannot bring it back.
	f.rule("KEYWORD", false, 1)
	f.rule("ALL", true, 1)
	for _, slug := range []string{"an-trang", "xoa-trang"} {
		page, cErr := f.srv.CreateSitePage(s.seller, &userv1.CreateSitePageRequest{Slug: slug, Title: slug, BlocksJson: w2Blocks("x")})
		if cErr != nil {
			t.Fatal(cErr)
		}
		pid := page.GetPage().GetId()
		pub, pErr := f.srv.PublishSitePage(s.seller, &userv1.PublishSitePageRequest{PageId: pid})
		if pErr != nil {
			t.Fatal(pErr)
		}
		if slug == "an-trang" {
			_, err = f.srv.UnpublishSitePage(s.seller, &userv1.UnpublishSitePageRequest{PageId: pid})
		} else {
			_, err = f.srv.DeleteSitePage(s.seller, &userv1.DeleteSitePageRequest{PageId: pid})
		}
		if err != nil {
			t.Fatal(err)
		}
		if _, err = f.decide(admin, pub.GetReview().GetId(), approve, ""); err == nil {
			t.Fatalf("%s: approval must fail after the page is gone", slug)
		}
	}
}
