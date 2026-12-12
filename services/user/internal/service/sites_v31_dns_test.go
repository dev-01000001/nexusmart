package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/pkg/common/logger"
	"github.com/nexusmart/core/services/user/internal/cloudflare"
	"github.com/nexusmart/core/services/user/internal/db"
	"github.com/nexusmart/core/services/user/internal/password"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

type fakeCFDNSRecord struct {
	ID      string `json:"id"`
	Type    string `json:"type"`
	Name    string `json:"name"`
	Content string `json:"content"`
	Proxied bool   `json:"proxied"`
	TTL     int    `json:"ttl"`
}

// fakeCloudflareDNSServer emulates stateful Cloudflare v4 DNS record endpoints
// (GET/POST/DELETE /zones/{zone}/dns_records) in memory over httptest.
type fakeCloudflareDNSServer struct {
	server *httptest.Server
	zoneID string

	mu          sync.Mutex
	nextID      int
	records     map[string]fakeCFDNSRecord
	getCalls    []string
	postCalls   []string
	deleteCalls []string

	onAfterGet     func(name string, matches []fakeCFDNSRecord)
	onAfterPost    func(name string, rec fakeCFDNSRecord)
	onBeforeDelete func(id string)
}

func newFakeCloudflareDNSServer(t *testing.T, zoneID, apiToken string) *fakeCloudflareDNSServer {
	t.Helper()
	f := &fakeCloudflareDNSServer{
		zoneID:  zoneID,
		records: make(map[string]fakeCFDNSRecord),
	}
	basePath := "/zones/" + zoneID + "/dns_records"

	f.server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if got := r.Header.Get("Authorization"); got != "Bearer "+apiToken {
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = w.Write([]byte(`{"success":false,"errors":[{"code":9109,"message":"unauthorized"}]}`))
			return
		}
		w.Header().Set("Content-Type", "application/json")

		switch {
		case r.Method == http.MethodGet && r.URL.Path == basePath:
			recType := strings.ToUpper(strings.TrimSpace(r.URL.Query().Get("type")))
			name := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("name")))

			f.mu.Lock()
			f.getCalls = append(f.getCalls, name)
			matches := make([]fakeCFDNSRecord, 0)
			for _, rec := range f.records {
				if (recType == "" || strings.EqualFold(rec.Type, recType)) && strings.EqualFold(rec.Name, name) {
					matches = append(matches, rec)
				}
			}
			hook := f.onAfterGet
			f.mu.Unlock()

			if hook != nil {
				hook(name, matches)
			}

			_ = json.NewEncoder(w).Encode(map[string]any{
				"success": true,
				"errors":  []any{},
				"result":  matches,
			})

		case r.Method == http.MethodPost && r.URL.Path == basePath:
			var req fakeCFDNSRecord
			if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
				w.WriteHeader(http.StatusBadRequest)
				_, _ = w.Write([]byte(`{"success":false,"errors":[{"code":1004,"message":"invalid json"}]}`))
				return
			}
			name := strings.ToLower(strings.TrimSpace(req.Name))

			f.mu.Lock()
			f.postCalls = append(f.postCalls, name)
			for _, existing := range f.records {
				if strings.EqualFold(existing.Name, name) && strings.EqualFold(existing.Type, "CNAME") {
					f.mu.Unlock()
					w.WriteHeader(http.StatusBadRequest)
					_, _ = w.Write([]byte(`{"success":false,"errors":[{"code":81054,"message":"A CNAME record with that host already exists."}]}`))
					return
				}
			}
			f.nextID++
			rec := fakeCFDNSRecord{
				ID:      fmt.Sprintf("cf-rec-%d", f.nextID),
				Type:    strings.ToUpper(strings.TrimSpace(req.Type)),
				Name:    name,
				Content: strings.TrimSpace(req.Content),
				Proxied: req.Proxied,
				TTL:     req.TTL,
			}
			f.records[rec.ID] = rec
			hook := f.onAfterPost
			f.mu.Unlock()

			if hook != nil {
				hook(name, rec)
			}

			_ = json.NewEncoder(w).Encode(map[string]any{
				"success": true,
				"errors":  []any{},
				"result":  rec,
			})

		case r.Method == http.MethodDelete && strings.HasPrefix(r.URL.Path, basePath+"/"):
			id := strings.TrimPrefix(r.URL.Path, basePath+"/")

			f.mu.Lock()
			hook := f.onBeforeDelete
			f.mu.Unlock()
			if hook != nil {
				hook(id)
			}

			f.mu.Lock()
			f.deleteCalls = append(f.deleteCalls, id)
			_, existed := f.records[id]
			delete(f.records, id)
			f.mu.Unlock()

			if !existed {
				w.WriteHeader(http.StatusNotFound)
				_, _ = w.Write([]byte(`{"success":false,"errors":[{"code":81044,"message":"Record does not exist."}]}`))
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"success": true,
				"errors":  []any{},
				"result":  map[string]string{"id": id},
			})

		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(f.server.Close)
	return f
}

func (f *fakeCloudflareDNSServer) seedRecord(rec fakeCFDNSRecord) {
	f.mu.Lock()
	defer f.mu.Unlock()
	rec.Name = strings.ToLower(strings.TrimSpace(rec.Name))
	f.records[rec.ID] = rec
}

func (f *fakeCloudflareDNSServer) getRecord(id string) (fakeCFDNSRecord, bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	rec, ok := f.records[id]
	return rec, ok
}

func (f *fakeCloudflareDNSServer) resetCalls() {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.getCalls = nil
	f.postCalls = nil
	f.deleteCalls = nil
}

func (f *fakeCloudflareDNSServer) callCounts() (gets, posts, deletes int) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.getCalls), len(f.postCalls), len(f.deleteCalls)
}

func (f *fakeCloudflareDNSServer) deletedIDs() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	out := make([]string, len(f.deleteCalls))
	copy(out, f.deleteCalls)
	return out
}

// v31HostLockStore wraps memStore with transaction-scoped advisory locks for
// LockDomainHost (matching PostgreSQL pg_advisory_xact_lock semantics) plus
// deterministic hooks for concurrency, lock-order, and rollback verification.
type v31HostLockStore struct {
	*memStore

	mu              sync.Mutex
	hostLocks       map[string]*sync.Mutex
	events          []string
	onBeforeShop    func(shopID string)
	onLockHostWait  func(host string)
	onAfterCommit   func()
	failNextAuditTx atomic.Bool
}

func newV31HostLockStore() *v31HostLockStore {
	return &v31HostLockStore{
		memStore:  newMemStore(),
		hostLocks: make(map[string]*sync.Mutex),
	}
}

func (s *v31HostLockStore) hostMutex(host string) *sync.Mutex {
	key := strings.ToLower(strings.TrimSpace(host))
	s.mu.Lock()
	defer s.mu.Unlock()
	mu, ok := s.hostLocks[key]
	if !ok {
		mu = &sync.Mutex{}
		s.hostLocks[key] = mu
	}
	return mu
}

func (s *v31HostLockStore) recordEvent(ev string) {
	s.mu.Lock()
	s.events = append(s.events, ev)
	s.mu.Unlock()
}

func (s *v31HostLockStore) resetEvents() {
	s.mu.Lock()
	s.events = nil
	s.mu.Unlock()
}

func (s *v31HostLockStore) snapshotEvents() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]string, len(s.events))
	copy(out, s.events)
	return out
}

type v31HostLockTx struct {
	db.Querier
	store         *v31HostLockStore
	heldHostLocks map[string]*sync.Mutex
	heldOrder     []string
	released      bool
}

func (tx *v31HostLockTx) releaseHostLocks() {
	if tx.released {
		return
	}
	tx.released = true
	for i := len(tx.heldOrder) - 1; i >= 0; i-- {
		tx.heldHostLocks[tx.heldOrder[i]].Unlock()
	}
}

func (tx *v31HostLockTx) GetShopByIDForUpdate(ctx context.Context, id string) (db.Shop, error) {
	tx.store.mu.Lock()
	cb := tx.store.onBeforeShop
	tx.store.mu.Unlock()
	if cb != nil {
		cb(id)
	}
	tx.store.recordEvent("shop")
	return tx.Querier.GetShopByIDForUpdate(ctx, id)
}

func (tx *v31HostLockTx) GetSiteByShopIDForUpdate(ctx context.Context, shopID string) (db.Site, error) {
	tx.store.recordEvent("site")
	return tx.Querier.GetSiteByShopIDForUpdate(ctx, shopID)
}

func (tx *v31HostLockTx) LockDomainHost(ctx context.Context, host string) error {
	key := strings.ToLower(strings.TrimSpace(host))
	if _, held := tx.heldHostLocks[key]; !held {
		mu := tx.store.hostMutex(key)
		if !mu.TryLock() {
			tx.store.mu.Lock()
			cb := tx.store.onLockHostWait
			tx.store.mu.Unlock()
			if cb != nil {
				cb(key)
			}
			mu.Lock()
		}
		tx.heldHostLocks[key] = mu
		tx.heldOrder = append(tx.heldOrder, key)
	}
	tx.store.recordEvent("host:" + key)
	return tx.Querier.LockDomainHost(ctx, host)
}

func (tx *v31HostLockTx) InsertAuditLog(ctx context.Context, arg db.InsertAuditLogParams) (db.AuditLog, error) {
	if tx.store.failNextAuditTx.CompareAndSwap(true, false) {
		return db.AuditLog{}, errors.New("injected audit log db failure")
	}
	return tx.Querier.InsertAuditLog(ctx, arg)
}

func (s *v31HostLockStore) WithTx(ctx context.Context, fn func(q db.Querier) error) error {
	tx := &v31HostLockTx{
		store:         s,
		heldHostLocks: make(map[string]*sync.Mutex),
	}
	defer tx.releaseHostLocks()

	err := s.memStore.WithTx(ctx, func(q db.Querier) error {
		tx.Querier = q
		return fn(tx)
	})
	tx.releaseHostLocks()

	if err == nil {
		s.mu.Lock()
		cb := s.onAfterCommit
		s.mu.Unlock()
		if cb != nil {
			cb()
		}
	}
	return err
}

func newV31LiveTestServer(
	t *testing.T,
	originHost, cnameTarget, rootDomain string,
) (*Server, *v31HostLockStore, *fakeCloudflareDNSServer) {
	t.Helper()
	const (
		zoneID   = "zone-v31"
		apiToken = "cf-v31-test-token"
	)
	fakeCF := newFakeCloudflareDNSServer(t, zoneID, apiToken)
	liveCF, err := cloudflare.NewLive(cloudflare.LiveConfig{
		APIToken:    apiToken,
		ZoneID:      zoneID,
		OriginHost:  originHost,
		CNAMETarget: cnameTarget,
		BaseURL:     fakeCF.server.URL,
		Timeout:     3 * time.Second,
		MaxRetries:  1,
		BaseBackoff: time.Millisecond,
	})
	if err != nil {
		t.Fatalf("cloudflare.NewLive: %v", err)
	}

	store := newV31HostLockStore()
	sec := newMemSecurity()
	pub := &memPublisher{}
	hasher := password.NewDefaultHasher()
	authMgr, err := authtest.NewManager("v31-test-secret", 15*time.Minute)
	if err != nil {
		t.Fatalf("authtest.NewManager: %v", err)
	}
	log := logger.New("user-v31-test", logger.WithWriter(io.Discard))
	srv := NewServer(store, sec, hasher, authMgr, pub, log, Options{
		SiteRootDomain: rootDomain,
		Cloudflare:     liveCF,
		CFMode:         "live",
	})
	return srv, store, fakeCF
}

func seedPublishedShopV31(t *testing.T, srv *Server, store *v31HostLockStore, name, subdomain string) (db.Shop, context.Context) {
	t.Helper()
	ownerID := uuid.NewString()
	shop := seedActiveShop(t, store.memStore, ownerID, name, ShopStatusActive)
	ctx := ctxWithUser(ownerID, RoleSeller, shop.ID)
	if _, err := srv.SaveSiteDraft(ctx, &userv1.SaveSiteDraftRequest{
		Subdomain:  subdomain,
		ConfigJson: sampleSiteConfigJSON(t, name, "Hero "+name),
	}); err != nil {
		t.Fatalf("seed SaveSiteDraft(%s): %v", subdomain, err)
	}
	if _, err := srv.PublishSite(ctx, &userv1.PublishSiteRequest{Note: "v1"}); err != nil {
		t.Fatalf("seed PublishSite(%s): %v", subdomain, err)
	}
	return shop, ctx
}

func TestV31_SaveSiteDraftSubdomainRace_BothOrders(t *testing.T) {
	const (
		rootDomain  = "nexusmart.vn"
		originHost  = "origin.nexusmart.vn"
		cnameTarget = "shops.nexusmart.vn"
		targetSub   = "race-target"
		targetHost  = targetSub + "." + rootDomain
	)

	t.Run("order1_creator_commits_first_loser_must_not_delete_winner_record", func(t *testing.T) {
		srv, store, fakeCF := newV31LiveTestServer(t, originHost, cnameTarget, rootDomain)
		shopA, ctxA := seedPublishedShopV31(t, srv, store, "Race Shop A", "race-a")
		shopB, ctxB := seedPublishedShopV31(t, srv, store, "Race Shop B", "race-b")
		fakeCF.resetCalls()

		aCreatedDNS := make(chan struct{})
		bReadDNS := make(chan struct{})
		bBlockedOnLock := make(chan struct{})
		aCommitted := make(chan struct{})
		var (
			onceCreated sync.Once
			onceRead    sync.Once
			onceBlocked sync.Once
			onceCommit  sync.Once
			bSawDNS     atomic.Bool
		)

		fakeCF.mu.Lock()
		fakeCF.onAfterPost = func(name string, _ fakeCFDNSRecord) {
			if name != targetHost {
				return
			}
			onceCreated.Do(func() { close(aCreatedDNS) })
			select {
			case <-bReadDNS:
			case <-bBlockedOnLock:
			case <-time.After(3 * time.Second):
			}
		}
		fakeCF.onAfterGet = func(name string, matches []fakeCFDNSRecord) {
			if name == targetHost && len(matches) > 0 {
				bSawDNS.Store(true)
				onceRead.Do(func() { close(bReadDNS) })
			}
		}
		fakeCF.mu.Unlock()

		store.mu.Lock()
		store.onLockHostWait = func(host string) {
			if host == targetHost {
				onceBlocked.Do(func() { close(bBlockedOnLock) })
			}
		}
		store.onBeforeShop = func(shopID string) {
			if shopID == shopB.ID && bSawDNS.Load() {
				select {
				case <-aCommitted:
				case <-time.After(3 * time.Second):
				}
			}
		}
		store.onAfterCommit = func() {
			if st, err := store.GetSiteByShopID(context.Background(), shopA.ID); err == nil && st.Subdomain == targetSub {
				onceCommit.Do(func() { close(aCommitted) })
			}
		}
		store.mu.Unlock()

		var (
			wg         sync.WaitGroup
			errA, errB error
		)
		wg.Add(2)
		go func() {
			defer wg.Done()
			_, errA = srv.SaveSiteDraft(ctxA, &userv1.SaveSiteDraftRequest{
				Subdomain:  targetSub,
				ConfigJson: sampleSiteConfigJSON(t, "Race Shop A", "Hero A2"),
			})
		}()
		go func() {
			defer wg.Done()
			select {
			case <-aCreatedDNS:
			case <-time.After(3 * time.Second):
			}
			_, errB = srv.SaveSiteDraft(ctxB, &userv1.SaveSiteDraftRequest{
				Subdomain:  targetSub,
				ConfigJson: sampleSiteConfigJSON(t, "Race Shop B", "Hero B2"),
			})
		}()
		wg.Wait()

		if errA != nil {
			t.Fatalf("Shop A (winner) SaveSiteDraft failed: %v", errA)
		}
		if status.Code(errB) != codes.AlreadyExists || !strings.Contains(errB.Error(), "SUBDOMAIN_TAKEN") {
			t.Fatalf("Shop B (loser) want AlreadyExists(SUBDOMAIN_TAKEN), got %v", errB)
		}

		siteA, err := store.GetSiteByShopID(context.Background(), shopA.ID)
		if err != nil {
			t.Fatalf("GetSiteByShopID(shopA): %v", err)
		}
		subDomA, err := store.GetSiteSubdomainDomain(context.Background(), siteA.ID)
		if err != nil || subDomA.CfRecordID == nil || *subDomA.CfRecordID == "" {
			t.Fatalf("winner domain missing cf_record_id: dom=%+v err=%v", subDomA, err)
		}
		winnerRecID := *subDomA.CfRecordID

		rec, ok := fakeCF.getRecord(winnerRecID)
		if !ok {
			t.Fatalf("winner DNS record %q was deleted from Cloudflare during race! deletes=%v", winnerRecID, fakeCF.deletedIDs())
		}
		if rec.Name != targetHost || rec.Content != originHost {
			t.Fatalf("winner DNS record corrupted: %+v", rec)
		}
		gets, posts, _ := fakeCF.callCounts()
		if posts != 1 || gets != 1 {
			t.Fatalf("loser must not call Cloudflare after waiting on host lock: gets=%d posts=%d (want 1, 1)", gets, posts)
		}
	})

	t.Run("order2_first_poster_loses_without_host_lock_must_serialize_and_preserve_winner_record", func(t *testing.T) {
		srv, store, fakeCF := newV31LiveTestServer(t, originHost, cnameTarget, rootDomain)
		shopA, ctxA := seedPublishedShopV31(t, srv, store, "Race2 Shop A", "race2-a")
		shopB, ctxB := seedPublishedShopV31(t, srv, store, "Race2 Shop B", "race2-b")
		fakeCF.resetCalls()

		bCreatedDNS := make(chan struct{})
		aBlockedOnLock := make(chan struct{})
		aCommitted := make(chan struct{})
		var (
			onceCreated sync.Once
			onceBlocked sync.Once
			onceCommit  sync.Once
		)

		fakeCF.mu.Lock()
		fakeCF.onAfterPost = func(name string, _ fakeCFDNSRecord) {
			if name != targetHost {
				return
			}
			onceCreated.Do(func() { close(bCreatedDNS) })
			select {
			case <-aCommitted:
			case <-aBlockedOnLock:
			case <-time.After(3 * time.Second):
			}
		}
		fakeCF.mu.Unlock()

		store.mu.Lock()
		store.onLockHostWait = func(host string) {
			if host == targetHost {
				onceBlocked.Do(func() { close(aBlockedOnLock) })
			}
		}
		store.onAfterCommit = func() {
			if st, err := store.GetSiteByShopID(context.Background(), shopA.ID); err == nil && st.Subdomain == targetSub {
				onceCommit.Do(func() { close(aCommitted) })
			}
		}
		store.mu.Unlock()

		var (
			wg         sync.WaitGroup
			errA, errB error
		)
		wg.Add(2)
		go func() {
			defer wg.Done()
			_, errB = srv.SaveSiteDraft(ctxB, &userv1.SaveSiteDraftRequest{
				Subdomain:  targetSub,
				ConfigJson: sampleSiteConfigJSON(t, "Race2 Shop B", "Hero B2"),
			})
		}()
		go func() {
			defer wg.Done()
			select {
			case <-bCreatedDNS:
			case <-time.After(3 * time.Second):
			}
			_, errA = srv.SaveSiteDraft(ctxA, &userv1.SaveSiteDraftRequest{
				Subdomain:  targetSub,
				ConfigJson: sampleSiteConfigJSON(t, "Race2 Shop A", "Hero A2"),
			})
		}()
		wg.Wait()

		var (
			winnerShopID string
			loserErr     error
		)
		switch {
		case errA == nil && errB != nil:
			winnerShopID = shopA.ID
			loserErr = errB
		case errB == nil && errA != nil:
			winnerShopID = shopB.ID
			loserErr = errA
		default:
			t.Fatalf("expected exactly one winner and one loser, got errA=%v errB=%v", errA, errB)
		}

		if status.Code(loserErr) != codes.AlreadyExists || !strings.Contains(loserErr.Error(), "SUBDOMAIN_TAKEN") {
			t.Fatalf("loser want AlreadyExists(SUBDOMAIN_TAKEN), got %v", loserErr)
		}

		winnerSite, err := store.GetSiteByShopID(context.Background(), winnerShopID)
		if err != nil {
			t.Fatalf("GetSiteByShopID(winner): %v", err)
		}
		winnerDom, err := store.GetSiteSubdomainDomain(context.Background(), winnerSite.ID)
		if err != nil || winnerDom.CfRecordID == nil || *winnerDom.CfRecordID == "" {
			t.Fatalf("winner domain missing cf_record_id: dom=%+v err=%v", winnerDom, err)
		}
		winnerRecID := *winnerDom.CfRecordID

		rec, ok := fakeCF.getRecord(winnerRecID)
		if !ok {
			t.Fatalf("winner DNS record %q was deleted from Cloudflare during order2 race! deletes=%v", winnerRecID, fakeCF.deletedIDs())
		}
		if rec.Name != targetHost || rec.Content != originHost {
			t.Fatalf("winner DNS record corrupted: %+v", rec)
		}
		gets, posts, _ := fakeCF.callCounts()
		if posts != 1 || gets != 1 {
			t.Fatalf("loser must not call Cloudflare after waiting on host lock: gets=%d posts=%d (want 1, 1)", gets, posts)
		}
	})
}

func TestV31_PreexistingForeignCNAMERejectedWithoutDelete(t *testing.T) {
	const (
		rootDomain  = "nexusmart.vn"
		originHost  = "origin.nexusmart.vn"
		cnameTarget = "shops.nexusmart.vn"
		foreignHost = "promo." + rootDomain
		foreignID   = "cf-rec-foreign-promo"
	)

	t.Run("SaveSiteDraft on published site rejects foreign CNAME and never deletes it", func(t *testing.T) {
		srv, store, fakeCF := newV31LiveTestServer(t, originHost, cnameTarget, rootDomain)
		fakeCF.seedRecord(fakeCFDNSRecord{
			ID:      foreignID,
			Type:    "CNAME",
			Name:    foreignHost,
			Content: "external.example.net",
			Proxied: true,
			TTL:     1,
		})

		shopA, ctxA := seedPublishedShopV31(t, srv, store, "Foreign Test A", "foreign-a")
		siteBefore, err := store.GetSiteByShopID(context.Background(), shopA.ID)
		if err != nil {
			t.Fatalf("GetSiteByShopID: %v", err)
		}
		domBefore, err := store.GetSiteSubdomainDomain(context.Background(), siteBefore.ID)
		if err != nil || domBefore.CfRecordID == nil {
			t.Fatalf("GetSiteSubdomainDomain: dom=%+v err=%v", domBefore, err)
		}
		origRecID := *domBefore.CfRecordID
		fakeCF.resetCalls()

		_, err = srv.SaveSiteDraft(ctxA, &userv1.SaveSiteDraftRequest{
			Subdomain:  "promo",
			ConfigJson: sampleSiteConfigJSON(t, "Foreign Test A", "Hero Promo"),
		})
		if status.Code(err) != codes.AlreadyExists || !strings.Contains(err.Error(), "SUBDOMAIN_TAKEN") {
			t.Fatalf("SaveSiteDraft('promo') want AlreadyExists(SUBDOMAIN_TAKEN), got %v", err)
		}

		_, posts, deletes := fakeCF.callCounts()
		if posts != 0 || deletes != 0 {
			t.Fatalf("expected 0 POST and 0 DELETE calls on foreign CNAME conflict, got posts=%d deletes=%d (%v)", posts, deletes, fakeCF.deletedIDs())
		}
		rec, ok := fakeCF.getRecord(foreignID)
		if !ok || rec.Content != "external.example.net" {
			t.Fatalf("foreign CNAME must remain untouched, got ok=%v rec=%+v", ok, rec)
		}
		domAfter, err := store.GetSiteSubdomainDomain(context.Background(), siteBefore.ID)
		if err != nil || domAfter.CfRecordID == nil || *domAfter.CfRecordID != origRecID {
			t.Fatalf("shop A domain must remain on original record %q, got %+v err=%v", origRecID, domAfter, err)
		}
	})

	t.Run("PublishSite rejects foreign CNAME and never deletes it", func(t *testing.T) {
		srv, store, fakeCF := newV31LiveTestServer(t, originHost, cnameTarget, rootDomain)
		fakeCF.seedRecord(fakeCFDNSRecord{
			ID:      foreignID,
			Type:    "CNAME",
			Name:    foreignHost,
			Content: "external.example.net",
			Proxied: true,
			TTL:     1,
		})

		ownerID := uuid.NewString()
		shop := seedActiveShop(t, store.memStore, ownerID, "Foreign Draft Shop", ShopStatusActive)
		ctx := ctxWithUser(ownerID, RoleSeller, shop.ID)

		if _, err := srv.SaveSiteDraft(ctx, &userv1.SaveSiteDraftRequest{
			Subdomain:  "promo",
			ConfigJson: sampleSiteConfigJSON(t, "Foreign Draft", "Hero"),
		}); err != nil {
			t.Fatalf("draft SaveSiteDraft('promo'): %v", err)
		}
		fakeCF.resetCalls()

		_, err := srv.PublishSite(ctx, &userv1.PublishSiteRequest{Note: "try publish promo"})
		if status.Code(err) != codes.AlreadyExists || !strings.Contains(err.Error(), "SUBDOMAIN_TAKEN") {
			t.Fatalf("PublishSite('promo') want AlreadyExists(SUBDOMAIN_TAKEN), got %v", err)
		}

		_, posts, deletes := fakeCF.callCounts()
		if posts != 0 || deletes != 0 {
			t.Fatalf("expected 0 POST and 0 DELETE calls on foreign CNAME conflict, got posts=%d deletes=%d (%v)", posts, deletes, fakeCF.deletedIDs())
		}
		if _, ok := fakeCF.getRecord(foreignID); !ok {
			t.Fatalf("foreign CNAME %q was unexpectedly deleted", foreignID)
		}
		stAfter, err := store.GetSiteByShopID(context.Background(), shop.ID)
		if err != nil || stAfter.Status != SiteStatusDraft {
			t.Fatalf("site must stay DRAFT after foreign CNAME conflict, got %+v err=%v", stAfter, err)
		}
	})
}

func TestV31_RollbackDeletesOnlyNewlyCreatedDNSRecord(t *testing.T) {
	const (
		rootDomain  = "nexusmart.vn"
		originHost  = "origin.nexusmart.vn"
		cnameTarget = "shops.nexusmart.vn"
	)

	t.Run("SaveSiteDraft rollback does NOT delete pre-existing matching record (created=false)", func(t *testing.T) {
		srv, store, fakeCF := newV31LiveTestServer(t, originHost, cnameTarget, rootDomain)
		_, ctxA := seedPublishedShopV31(t, srv, store, "RB Existing A", "rb-exist-a")

		const preexistingID = "cf-rec-preexisting-ok"
		fakeCF.seedRecord(fakeCFDNSRecord{
			ID:      preexistingID,
			Type:    "CNAME",
			Name:    "preexist." + rootDomain,
			Content: originHost,
			Proxied: true,
			TTL:     1,
		})
		fakeCF.resetCalls()

		store.failNextAuditTx.Store(true)
		_, err := srv.SaveSiteDraft(ctxA, &userv1.SaveSiteDraftRequest{
			Subdomain:  "preexist",
			ConfigJson: sampleSiteConfigJSON(t, "RB Existing A", "Hero Fail"),
		})
		if err == nil {
			t.Fatalf("expected SaveSiteDraft to fail on injected audit DB error")
		}

		_, posts, deletes := fakeCF.callCounts()
		if posts != 0 || deletes != 0 {
			t.Fatalf("rollback of reused record must not POST or DELETE: posts=%d deletes=%d (%v)", posts, deletes, fakeCF.deletedIDs())
		}
		if _, ok := fakeCF.getRecord(preexistingID); !ok {
			t.Fatalf("pre-existing record %q was deleted on rollback!", preexistingID)
		}
	})

	t.Run("SaveSiteDraft rollback DOES delete freshly created record (created=true)", func(t *testing.T) {
		srv, store, fakeCF := newV31LiveTestServer(t, originHost, cnameTarget, rootDomain)
		_, ctxA := seedPublishedShopV31(t, srv, store, "RB Fresh A", "rb-fresh-a")
		fakeCF.resetCalls()

		var createdID string
		fakeCF.mu.Lock()
		fakeCF.onAfterPost = func(_ string, rec fakeCFDNSRecord) {
			createdID = rec.ID
		}
		fakeCF.mu.Unlock()

		store.failNextAuditTx.Store(true)
		_, err := srv.SaveSiteDraft(ctxA, &userv1.SaveSiteDraftRequest{
			Subdomain:  "fresh-rollback",
			ConfigJson: sampleSiteConfigJSON(t, "RB Fresh A", "Hero Fail"),
		})
		if err == nil {
			t.Fatalf("expected SaveSiteDraft to fail on injected audit DB error")
		}
		if createdID == "" {
			t.Fatalf("expected a new DNS record to be created before rollback")
		}

		_, posts, deletes := fakeCF.callCounts()
		if posts != 1 || deletes != 1 {
			t.Fatalf("rollback of newly created record must DELETE once: posts=%d deletes=%d (%v)", posts, deletes, fakeCF.deletedIDs())
		}
		if _, ok := fakeCF.getRecord(createdID); ok {
			t.Fatalf("freshly created record %q still present after rollback", createdID)
		}
	})

	t.Run("PublishSite rollback does NOT delete pre-existing matching record (created=false)", func(t *testing.T) {
		srv, store, fakeCF := newV31LiveTestServer(t, originHost, cnameTarget, rootDomain)
		ownerID := uuid.NewString()
		shop := seedActiveShop(t, store.memStore, ownerID, "RB Pub Existing", ShopStatusActive)
		ctx := ctxWithUser(ownerID, RoleSeller, shop.ID)

		if _, err := srv.SaveSiteDraft(ctx, &userv1.SaveSiteDraftRequest{
			Subdomain:  "pub-preexist",
			ConfigJson: sampleSiteConfigJSON(t, "RB Pub Existing", "Hero"),
		}); err != nil {
			t.Fatalf("SaveSiteDraft: %v", err)
		}

		const preexistingID = "cf-rec-pub-preexist"
		fakeCF.seedRecord(fakeCFDNSRecord{
			ID:      preexistingID,
			Type:    "CNAME",
			Name:    "pub-preexist." + rootDomain,
			Content: originHost,
			Proxied: true,
			TTL:     1,
		})
		fakeCF.resetCalls()

		store.failNextAuditTx.Store(true)
		if _, err := srv.PublishSite(ctx, &userv1.PublishSiteRequest{Note: "fail"}); err == nil {
			t.Fatalf("expected PublishSite to fail on injected audit DB error")
		}

		_, posts, deletes := fakeCF.callCounts()
		if posts != 0 || deletes != 0 {
			t.Fatalf("PublishSite rollback of reused record must not POST or DELETE: posts=%d deletes=%d (%v)", posts, deletes, fakeCF.deletedIDs())
		}
		if _, ok := fakeCF.getRecord(preexistingID); !ok {
			t.Fatalf("pre-existing record %q was deleted on PublishSite rollback!", preexistingID)
		}
	})

	t.Run("PublishSite rollback DOES delete freshly created record (created=true)", func(t *testing.T) {
		srv, store, fakeCF := newV31LiveTestServer(t, originHost, cnameTarget, rootDomain)
		ownerID := uuid.NewString()
		shop := seedActiveShop(t, store.memStore, ownerID, "RB Pub Fresh", ShopStatusActive)
		ctx := ctxWithUser(ownerID, RoleSeller, shop.ID)

		if _, err := srv.SaveSiteDraft(ctx, &userv1.SaveSiteDraftRequest{
			Subdomain:  "pub-fresh-rb",
			ConfigJson: sampleSiteConfigJSON(t, "RB Pub Fresh", "Hero"),
		}); err != nil {
			t.Fatalf("SaveSiteDraft: %v", err)
		}
		fakeCF.resetCalls()

		var createdID string
		fakeCF.mu.Lock()
		fakeCF.onAfterPost = func(_ string, rec fakeCFDNSRecord) {
			createdID = rec.ID
		}
		fakeCF.mu.Unlock()

		store.failNextAuditTx.Store(true)
		if _, err := srv.PublishSite(ctx, &userv1.PublishSiteRequest{Note: "fail"}); err == nil {
			t.Fatalf("expected PublishSite to fail on injected audit DB error")
		}
		if createdID == "" {
			t.Fatalf("expected PublishSite to create DNS record before rollback")
		}

		_, posts, deletes := fakeCF.callCounts()
		if posts != 1 || deletes != 1 {
			t.Fatalf("PublishSite rollback of newly created record must DELETE once: posts=%d deletes=%d (%v)", posts, deletes, fakeCF.deletedIDs())
		}
		if _, ok := fakeCF.getRecord(createdID); ok {
			t.Fatalf("freshly created record %q still present after PublishSite rollback", createdID)
		}
	})
}

func TestV31_RenameSkipsOldHostDeleteWhenClaimedByOtherShop(t *testing.T) {
	const (
		rootDomain  = "nexusmart.vn"
		originHost  = "origin.nexusmart.vn"
		cnameTarget = "shops.nexusmart.vn"
		oldSub      = "reclaim-old"
		newSub      = "reclaim-new"
		oldHost     = oldSub + "." + rootDomain
	)

	srv, store, fakeCF := newV31LiveTestServer(t, originHost, cnameTarget, rootDomain)
	shopA, ctxA := seedPublishedShopV31(t, srv, store, "Rename Shop A", oldSub)
	_, ctxB := seedPublishedShopV31(t, srv, store, "Rename Shop B", "reclaim-b-init")

	siteA, err := store.GetSiteByShopID(context.Background(), shopA.ID)
	if err != nil {
		t.Fatalf("GetSiteByShopID(shopA): %v", err)
	}
	domA, err := store.GetSiteSubdomainDomain(context.Background(), siteA.ID)
	if err != nil || domA.CfRecordID == nil {
		t.Fatalf("GetSiteSubdomainDomain(siteA): %+v err=%v", domA, err)
	}
	oldRecID := *domA.CfRecordID
	fakeCF.resetCalls()

	// Right after Shop A's rename transaction commits (and before post-commit DNS cleanup runs),
	// Shop B claims oldSub and adopts oldRecID.
	var (
		hijacked   atomic.Bool
		errBClaim  error
		bClaimDone bool
	)
	store.mu.Lock()
	store.onAfterCommit = func() {
		if !hijacked.CompareAndSwap(false, true) {
			return
		}
		_, errBClaim = srv.SaveSiteDraft(ctxB, &userv1.SaveSiteDraftRequest{
			Subdomain:  oldSub,
			ConfigJson: sampleSiteConfigJSON(t, "Rename Shop B", "Hero Claimed Old"),
		})
		bClaimDone = true
	}
	store.mu.Unlock()

	if _, err := srv.SaveSiteDraft(ctxA, &userv1.SaveSiteDraftRequest{
		Subdomain:  newSub,
		ConfigJson: sampleSiteConfigJSON(t, "Rename Shop A", "Hero New"),
	}); err != nil {
		t.Fatalf("Shop A SaveSiteDraft(newSub): %v", err)
	}

	if !bClaimDone || errBClaim != nil {
		t.Fatalf("Shop B claim of %q failed: done=%v err=%v", oldSub, bClaimDone, errBClaim)
	}

	// oldRecID is now owned by Shop B on oldHost; Shop A's post-rename cleanup MUST NOT delete it!
	rec, ok := fakeCF.getRecord(oldRecID)
	if !ok {
		t.Fatalf("old DNS record %q (now claimed by Shop B) was deleted! deletes=%v", oldRecID, fakeCF.deletedIDs())
	}
	if rec.Name != oldHost || rec.Content != originHost {
		t.Fatalf("old DNS record corrupted: %+v", rec)
	}
	for _, deletedID := range fakeCF.deletedIDs() {
		if deletedID == oldRecID {
			t.Fatalf("DeleteDNSRecord must NOT be called for %q when another shop now owns %q", oldRecID, oldHost)
		}
	}
}

func TestV31_LockOrderAndOldHostCleanupLock(t *testing.T) {
	const (
		rootDomain  = "nexusmart.vn"
		originHost  = "origin.nexusmart.vn"
		cnameTarget = "shops.nexusmart.vn"
	)

	srv, store, fakeCF := newV31LiveTestServer(t, originHost, cnameTarget, rootDomain)
	ownerID := uuid.NewString()
	shop := seedActiveShop(t, store.memStore, ownerID, "Lock Order Shop", ShopStatusActive)
	ctx := ctxWithUser(ownerID, RoleSeller, shop.ID)

	fakeCF.mu.Lock()
	fakeCF.onAfterGet = func(name string, _ []fakeCFDNSRecord) {
		store.recordEvent("cf:get:" + name)
	}
	fakeCF.onBeforeDelete = func(id string) {
		store.recordEvent("cf:delete:" + id)
	}
	fakeCF.mu.Unlock()

	// 1. Draft create: shop -> site -> host:lock-one.nexusmart.vn
	store.resetEvents()
	if _, err := srv.SaveSiteDraft(ctx, &userv1.SaveSiteDraftRequest{
		Subdomain:  "lock-one",
		ConfigJson: sampleSiteConfigJSON(t, "Lock Shop", "Hero 1"),
	}); err != nil {
		t.Fatalf("SaveSiteDraft create: %v", err)
	}
	evCreate := store.snapshotEvents()
	wantCreate := []string{"shop", "site", "host:lock-one." + rootDomain}
	if strings.Join(evCreate, ",") != strings.Join(wantCreate, ",") {
		t.Fatalf("SaveSiteDraft create lock order = %v, want %v", evCreate, wantCreate)
	}

	// 2. Publish: shop -> site -> host:lock-one.nexusmart.vn -> cf:get:lock-one.nexusmart.vn
	store.resetEvents()
	if _, err := srv.PublishSite(ctx, &userv1.PublishSiteRequest{Note: "v1"}); err != nil {
		t.Fatalf("PublishSite: %v", err)
	}
	evPub := store.snapshotEvents()
	wantPub := []string{"shop", "site", "host:lock-one." + rootDomain, "cf:get:lock-one." + rootDomain}
	if strings.Join(evPub, ",") != strings.Join(wantPub, ",") {
		t.Fatalf("PublishSite lock+cf order = %v, want %v", evPub, wantPub)
	}

	// 3. Rename published site: shop -> site -> host:lock-two -> cf:get:lock-two, then cleanup tx: host:lock-one -> cf:delete
	store.resetEvents()
	if _, err := srv.SaveSiteDraft(ctx, &userv1.SaveSiteDraftRequest{
		Subdomain:  "lock-two",
		ConfigJson: sampleSiteConfigJSON(t, "Lock Shop", "Hero 2"),
	}); err != nil {
		t.Fatalf("SaveSiteDraft rename: %v", err)
	}
	evRename := store.snapshotEvents()
	if len(evRename) < 6 {
		t.Fatalf("SaveSiteDraft rename events too short: %v", evRename)
	}
	wantPrefix := []string{
		"shop",
		"site",
		"host:lock-two." + rootDomain,
		"cf:get:lock-two." + rootDomain,
		"host:lock-one." + rootDomain,
	}
	for i, w := range wantPrefix {
		if evRename[i] != w {
			t.Fatalf("SaveSiteDraft rename event[%d] = %q, want %q (all=%v)", i, evRename[i], w, evRename)
		}
	}
	if !strings.HasPrefix(evRename[5], "cf:delete:") {
		t.Fatalf("SaveSiteDraft rename event[5] = %q, want cf:delete:* after LockDomainHost(oldHost) (all=%v)", evRename[5], evRename)
	}
}

func TestV31_ReservedSubdomainsBlockDefaultAndConfiguredCFHosts(t *testing.T) {
	srv, store, fakeCF := newV31LiveTestServer(t, "edge-origin.nexusmart.vn", "cname-target.nexusmart.vn", "nexusmart.vn")
	ownerID := uuid.NewString()
	shop := seedActiveShop(t, store.memStore, ownerID, "Reserved Check Shop", ShopStatusActive)
	ctx := ctxWithUser(ownerID, RoleSeller, shop.ID)

	for _, bad := range []string{"shops", "SHOPS", "origin", "ORIGIN", "edge-origin", "cname-target"} {
		_, err := srv.SaveSiteDraft(ctx, &userv1.SaveSiteDraftRequest{
			Subdomain:  bad,
			ConfigJson: sampleSiteConfigJSON(t, "Reserved", "Hero"),
		})
		if status.Code(err) != codes.InvalidArgument || !strings.Contains(err.Error(), "RESERVED_SUBDOMAIN") {
			t.Fatalf("SaveSiteDraft(%q) want InvalidArgument(RESERVED_SUBDOMAIN), got %v", bad, err)
		}
	}
	gets, posts, deletes := fakeCF.callCounts()
	if gets != 0 || posts != 0 || deletes != 0 {
		t.Fatalf("reserved subdomains must make 0 Cloudflare calls, got gets=%d posts=%d deletes=%d", gets, posts, deletes)
	}
}
