package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/services/user/internal/db"
	"github.com/nexusmart/core/services/user/internal/site"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/proto"
)

func TestRegisterShopSiteDraft(t *testing.T) {
	srv, _, _, _, _ := newTestHarness(t)
	checkRegisterShopSite(t, srv)
}

// The rollback and the public queries of the in-memory store are written by hand. This one proves the real ones.
func TestPG_RegisterShopSiteDraft(t *testing.T) {
	srv, _ := newW2PGServer(t)
	checkRegisterShopSite(t, srv)
}

// Two names that fold to one address, and a seller who types that address, at the same moment: no registration is refused.
func TestPG_RegisterShopSameAddressAtOnce(t *testing.T) {
	srv, pool := newW2PGServer(t)
	for round := range 10 {
		var wg sync.WaitGroup
		start, errs := make(chan struct{}), make([]error, 2)
		for i, name := range []string{"Gốm Mộc", "Gôm Mọc"} {
			owner, req := newShopOwner(t, srv.store, fmt.Sprintf("%s %d", name, round))
			req.Slug = uuid.NewString() // The shop slug has its own check.
			req.SiteConfigJson = shopSiteConfig(t, "editorial", "Gốm", "")
			wg.Add(1)
			go func() {
				defer wg.Done()
				<-start
				_, errs[i] = srv.RegisterShop(owner, req)
			}()
		}
		sellerID, shopID := insertPGUserShop(context.Background(), t, pool, "Chủ khác", RoleSeller, ShopStatusActive)
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-start
			// A refusal is a correct answer here, because the seller typed the address.
			_, _ = srv.ApplySiteTemplate(ctxWithUser(sellerID, RoleSeller, shopID), &userv1.ApplySiteTemplateRequest{
				TemplateId: "editorial", Subdomain: fmt.Sprintf("gom-moc-%d", round),
			})
		}()
		close(start)
		wg.Wait()
		if err := errors.Join(errs...); err != nil {
			t.Fatalf("round %d: %v", round, err)
		}
	}
}

// One owner sends the form from two tabs at the same moment: one shop.
func TestPG_RegisterShopTwiceAtOnce(t *testing.T) {
	srv, _ := newW2PGServer(t)
	for round := range 10 {
		var wg sync.WaitGroup
		start, errs := make(chan struct{}), make([]error, 2)
		owner, req := newShopOwner(t, srv.store, fmt.Sprintf("Gốm Mộc %d", round))
		req.SiteConfigJson = shopSiteConfig(t, "editorial", "Gốm", "")
		for i := range errs {
			tab := proto.Clone(req).(*userv1.RegisterShopRequest)
			tab.Name = fmt.Sprintf("%s tab %d", req.GetName(), i)
			wg.Add(1)
			go func() {
				defer wg.Done()
				<-start
				_, errs[i] = srv.RegisterShop(owner, tab)
			}()
		}
		close(start)
		wg.Wait()
		if (errs[0] == nil) == (errs[1] == nil) {
			t.Fatalf("round %d: want one shop, got %v", round, errs)
		}
		wantErr(t, errors.Join(errs...), codes.AlreadyExists, "user already has a pending or active shop")
	}
}

func checkRegisterShopSite(t *testing.T, srv *Server) {
	ctx, store := context.Background(), srv.store
	adminID := uuid.NewString()
	admin := ctxWithUser(adminID, RoleAdmin, "")
	logoOf := func(shopID string) string { return "/media/shops/" + shopID + "/" + strings.Repeat("a", 64) + ".webp" }
	wantNoShop := func(ownerID string) {
		t.Helper()
		if shop, err := store.GetShopByOwnerID(ctx, ownerID); !isNotFoundErr(err) {
			t.Fatalf("want no shop left behind, got %q, %v", shop.Status, err)
		}
	}
	register := func(caller context.Context, req *userv1.RegisterShopRequest) string {
		t.Helper()
		res, err := srv.RegisterShop(caller, req)
		if err != nil {
			t.Fatalf("RegisterShop: %v", err)
		}
		return res.GetShop().GetId()
	}
	sendBack := func(shopID string, decision userv1.ReviewDecision) {
		t.Helper()
		if _, err := srv.AdminReviewShop(admin, &userv1.AdminReviewShopRequest{ShopId: shopID, Decision: decision, Reason: "Thiếu giấy phép"}); err != nil {
			t.Fatalf("AdminReviewShop: %v", err)
		}
	}

	// 1. A refused website leaves nothing behind: the same owner can send the same form again.
	owner, req := newShopOwner(t, store, "Gốm Mộc")
	if _, err := store.UpsertSiteTemplate(ctx, db.UpsertSiteTemplateParams{ID: "mau-da-tat", Slug: "mau-da-tat", Tags: []string{}, Config: []byte("{}"), IsActive: false}); err != nil {
		t.Fatalf("UpsertSiteTemplate: %v", err)
	}
	for _, bad := range []struct{ config, message string }{
		{`{"schema_version":2`, "INVALID_SITE_CONFIG"},
		{sampleSiteConfigJSON(t, "Gốm Mộc", "Gốm"), "schema_version must be 2"},
		{shopSiteConfig(t, "mau-khong-co", "Gốm", ""), "template_id is not an active platform template"},
		{shopSiteConfig(t, "mau-da-tat", "Gốm", ""), "template_id is not an active platform template"},
		{shopSiteConfig(t, "editorial", "Gốm", logoOf(uuid.NewString())), "UNSAFE_URL"},
	} {
		req.SiteConfigJson = bad.config
		_, err := srv.RegisterShop(owner, req)
		wantErr(t, err, codes.InvalidArgument, bad.message)
		if message := status.Convert(err).Message(); strings.Count(message, "INVALID_SITE_CONFIG: ") != 1 {
			t.Fatalf("want the code one time in %q", message)
		}
		wantNoShop(req.GetUserId())
	}

	firstConfig := shopSiteConfig(t, "editorial", "  Gốm nung củi  ", "")
	req.SiteConfigJson = firstConfig
	srv.store = takenHostStore{store}
	_, err := srv.RegisterShop(owner, req)
	srv.store = store
	wantErr(t, err, codes.AlreadyExists, "SUBDOMAIN_TAKEN")
	wantNoShop(req.GetUserId())

	// 2. The shop and its first draft. A row left by the attempts above would take the subdomain.
	shopID := register(owner, req)
	first := wantSiteDraft(t, store, shopID, firstConfig)
	host := "gom-moc." + srv.opts.SiteRootDomain
	if domain, err := store.GetDomainByHost(ctx, host); err != nil || first.Subdomain != "gom-moc" || domain.SiteID != first.ID {
		t.Fatalf("want site %s at %s, got subdomain %q, domain %+v, %v", first.ID, host, first.Subdomain, domain, err)
	}

	// 3. The draft of a PENDING shop is not public.
	_, err = srv.GetSiteByShop(ctx, &userv1.GetSiteByShopRequest{ShopId: shopID})
	wantErr(t, err, codes.NotFound, "site not found")
	_, err = srv.GetSiteByHost(ctx, &userv1.GetSiteByHostRequest{Host: host})
	wantErr(t, err, codes.NotFound, "site not found")
	if list, err := srv.ListPublishedSites(ctx, &userv1.ListPublishedSitesRequest{}); err != nil || list.GetTotal() != 0 || len(list.GetSites()) != 0 {
		t.Fatalf("ListPublishedSites: want none, got %v, %v", list, err)
	}

	// 4. The next candidate wins if another site (gom-moc) or another domains row (tre-viet) holds the address.
	if _, err := store.CreateCustomDomain(ctx, db.CreateCustomDomainParams{
		ID: uuid.NewString(), SiteID: first.ID, Lower: "tre-viet." + srv.opts.SiteRootDomain, TlsStatus: "PENDING", Status: DomainStatusPending, Verification: []byte("[]"),
	}); err != nil {
		t.Fatalf("CreateCustomDomain: %v", err)
	}
	for name, taken := range map[string]string{"Gôm Mọc": "gom-moc", "Tre Việt": "tre-viet"} {
		other, otherReq := newShopOwner(t, store, name)
		otherReq.SiteConfigJson = firstConfig
		otherID := register(other, otherReq)
		if got := wantSiteDraft(t, store, otherID, firstConfig).Subdomain; got != taken+"-"+otherID[:8] {
			t.Fatalf("%s: want the next address after %q, got %q", name, taken, got)
		}
	}

	// 5. Resubmission: a refused config changes nothing, no config keeps the draft, a new config replaces it.
	sendBack(shopID, userv1.ReviewDecision_REVIEW_DECISION_REJECT)
	req.SiteConfigJson = shopSiteConfig(t, "mau-khong-co", "Gốm", "")
	_, err = srv.RegisterShop(owner, req)
	wantErr(t, err, codes.InvalidArgument, "template_id")
	if shop, err := store.GetShopByID(ctx, shopID); err != nil || shop.Status != ShopStatusRejected {
		t.Fatalf("want the shop still REJECTED, got %q, %v", shop.Status, err)
	}
	wantSiteDraft(t, store, shopID, firstConfig)

	req.SiteConfigJson = ""
	register(owner, req)
	wantSiteDraft(t, store, shopID, firstConfig)

	sendBack(shopID, userv1.ReviewDecision_REVIEW_DECISION_REQUEST_INFO)
	req.Name = "Gốm Hội An" // A new name must not move the site to a new address.
	req.SiteConfigJson = shopSiteConfig(t, "craft-atelier", "Gốm men lam", logoOf(shopID))
	register(owner, req)
	if second := wantSiteDraft(t, store, shopID, req.GetSiteConfigJson()); second.ID != first.ID || second.Subdomain != first.Subdomain {
		t.Fatalf("want the same site %s at %q, got %s at %q", first.ID, first.Subdomain, second.ID, second.Subdomain)
	}

	// 6. No config means no site. An admin who resubmits for the owner adds one.
	owner, req = newShopOwner(t, store, "Tiệm Nón Lá")
	plainShopID := register(owner, req)
	if _, err := store.GetSiteByShopID(ctx, plainShopID); !isNotFoundErr(err) {
		t.Fatalf("want no site, got %v", err)
	}
	sendBack(plainShopID, userv1.ReviewDecision_REVIEW_DECISION_REQUEST_INFO)
	req.SiteConfigJson = firstConfig
	register(admin, req)
	wantSiteDraft(t, store, plainShopID, firstConfig)

	// 7. The owner of a PENDING, ACTIVE or SUSPENDED shop cannot replace the draft with this form.
	req.SiteConfigJson = shopSiteConfig(t, "craft-atelier", "Gốm men lam", "")
	wantRefused := func(code codes.Code, message string) {
		t.Helper()
		_, err := srv.RegisterShop(owner, req)
		wantErr(t, err, code, message)
		wantSiteDraft(t, store, plainShopID, firstConfig)
	}
	wantRefused(codes.AlreadyExists, "pending or active shop")
	if _, err := store.UpdateShopReview(ctx, db.UpdateShopReviewParams{ID: plainShopID, Status: ShopStatusActive}); err != nil {
		t.Fatalf("UpdateShopReview: %v", err)
	}
	wantRefused(codes.AlreadyExists, "pending or active shop")
	if _, err := store.SuspendShop(ctx, db.SuspendShopParams{ID: plainShopID, UpdatedAt: time.Now()}); err != nil {
		t.Fatalf("SuspendShop: %v", err)
	}
	wantRefused(codes.FailedPrecondition, "shop is suspended")

	// 8. One audit row for each saved draft, in the name of the caller. Only a replaced draft has a value before.
	firstShop, err := store.GetShopByID(ctx, shopID)
	if err != nil {
		t.Fatalf("GetShopByID: %v", err)
	}
	for actorID, want := range map[string]int64{firstShop.OwnerUserID: 2, adminID: 1, req.GetUserId(): 0} {
		got, err := store.CountAuditLogs(ctx, db.CountAuditLogsParams{ActorID: actorID, Action: "site.apply_template"})
		if err != nil || got != want {
			t.Fatalf("audit rows of %s: want %d, got %d, %v", actorID, want, got, err)
		}
	}
	logs, err := store.ListAuditLogs(ctx, db.ListAuditLogsParams{TargetID: first.ID, PageLimit: 10})
	if err != nil || len(logs) != 2 {
		t.Fatalf("want 2 audit rows of site %s, got %v, %v", first.ID, logs, err)
	}
	for _, l := range logs {
		if replaced := l.Reason == "craft-atelier"; strings.Contains(l.BeforeJSON, first.ID) != replaced {
			t.Fatalf("audit row of template %s: wrong value before: %s", l.Reason, l.BeforeJSON)
		}
	}
}

// newShopOwner adds a buyer with a pickup address, and returns their context and a registration without a website.
func newShopOwner(t *testing.T, store db.Store, shopName string) (context.Context, *userv1.RegisterShopRequest) {
	t.Helper()
	ctx, ownerID := context.Background(), uuid.NewString()
	if _, err := store.CreateUser(ctx, db.CreateUserParams{
		ID: ownerID, FullName: "Chủ " + shopName, Email: ownerID + "@example.com", PasswordHash: "hash", Role: RoleBuyer, Status: StatusActive,
	}); err != nil {
		t.Fatalf("CreateUser: %v", err)
	}
	addr, err := store.CreateAddress(ctx, db.CreateAddressParams{
		ID: uuid.NewString(), UserID: ownerID, RecipientName: "Kho", RecipientPhone: "0901234567",
		ProvinceCode: "79", WardCode: "26734", StreetAddress: "12 Lê Lợi",
	})
	if err != nil {
		t.Fatalf("CreateAddress: %v", err)
	}
	return ctxWithUser(ownerID, RoleBuyer, ""), &userv1.RegisterShopRequest{
		UserId: ownerID, Name: shopName, PickupAddressId: addr.ID, ContactPhone: "0901234567", BusinessLicenseDoc: "GPKD.pdf",
	}
}

func shopSiteConfig(t *testing.T, templateID, tagline, logoURL string) string {
	t.Helper()
	cfg := site.BuiltInTemplates()[0].Config
	cfg.TemplateID, cfg.Theme.Tagline, cfg.Theme.LogoURL = templateID, tagline, logoURL
	raw, err := json.Marshal(cfg)
	if err != nil {
		t.Fatalf("marshal config: %v", err)
	}
	return string(raw)
}

// wantSiteDraft checks that the shop's site is a draft that holds the canonical form of config, and returns it.
func wantSiteDraft(t *testing.T, store db.Store, shopID, config string) db.Site {
	t.Helper()
	got, err := store.GetSiteByShopID(context.Background(), shopID)
	if err != nil {
		t.Fatalf("GetSiteByShopID: %v", err)
	}
	cfg, canonical, err := site.ValidateAndCanonicalizeConfigV2ForShop([]byte(config), shopID)
	if err != nil {
		t.Fatalf("canonicalize config: %v", err)
	}
	// jsonb does not keep the order of the keys.
	var gotConfig, wantConfig any
	if err := errors.Join(json.Unmarshal(got.DraftConfig, &gotConfig), json.Unmarshal(canonical, &wantConfig)); err != nil {
		t.Fatalf("decode config: %v", err)
	}
	if got.Status != SiteStatusDraft || got.TemplateID == nil || *got.TemplateID != cfg.TemplateID || !reflect.DeepEqual(gotConfig, wantConfig) {
		t.Fatalf("want a %s draft with %s, got %s draft %v with %s", cfg.TemplateID, canonical, got.Status, got.TemplateID, got.DraftConfig)
	}
	return got
}

// takenHostStore acts like another shop that takes the subdomain between the check and the insert.
type takenHostStore struct{ db.Store }

type takenHostQuerier struct{ db.Querier }

func (s takenHostStore) WithTx(ctx context.Context, fn func(q db.Querier) error) error {
	return s.Store.WithTx(ctx, func(q db.Querier) error { return fn(takenHostQuerier{q}) })
}

func (takenHostQuerier) UpsertSiteSubdomainDomain(context.Context, db.UpsertSiteSubdomainDomainParams) (db.Domain, error) {
	return db.Domain{}, &pgconn.PgError{Code: "23505", ConstraintName: "idx_domains_host_lower"}
}
