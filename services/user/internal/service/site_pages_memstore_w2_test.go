package service

import (
	"context"
	"errors"

	"github.com/nexusmart/core/services/user/internal/db"
)

// memStore (server_test.go) implements db.Store by hand. Wave 2 site_pages queries are exercised
// against real Postgres in TestPG_W2SitePages*; these stubs only keep *memStore satisfying db.Store.
// ponytail: P3 can fold these into server_test.go if memStore ever needs real site_pages behaviour.
var errMemStoreSitePagesUnsupported = errors.New("memStore: site_pages not supported, use TestPG_W2SitePages*")

func (m *memStore) CountSitePagesByShop(context.Context, string) (int64, error) {
	return 0, errMemStoreSitePagesUnsupported
}

func (m *memStore) CountSitePagesBySiteID(context.Context, string) (int64, error) {
	return 0, errMemStoreSitePagesUnsupported
}

func (m *memStore) CreateSitePage(context.Context, db.CreateSitePageParams) (db.SitePage, error) {
	return db.SitePage{}, errMemStoreSitePagesUnsupported
}

func (m *memStore) DeleteCustomSitePage(context.Context, db.DeleteCustomSitePageParams) (int64, error) {
	return 0, errMemStoreSitePagesUnsupported
}

func (m *memStore) GetPublicSitePageByHost(context.Context, db.GetPublicSitePageByHostParams) (db.GetPublicSitePageByHostRow, error) {
	return db.GetPublicSitePageByHostRow{}, errMemStoreSitePagesUnsupported
}

func (m *memStore) GetSitePageByShopAndID(context.Context, db.GetSitePageByShopAndIDParams) (db.SitePage, error) {
	return db.SitePage{}, errMemStoreSitePagesUnsupported
}

func (m *memStore) GetSitePageByShopAndIDForUpdate(context.Context, db.GetSitePageByShopAndIDForUpdateParams) (db.SitePage, error) {
	return db.SitePage{}, errMemStoreSitePagesUnsupported
}

func (m *memStore) GetSitePageByShopAndSlug(context.Context, db.GetSitePageByShopAndSlugParams) (db.SitePage, error) {
	return db.SitePage{}, errMemStoreSitePagesUnsupported
}

func (m *memStore) HideSitePage(context.Context, db.HideSitePageParams) (db.SitePage, error) {
	return db.SitePage{}, errMemStoreSitePagesUnsupported
}

func (m *memStore) ListPublicSitePagesByHost(context.Context, string) ([]db.ListPublicSitePagesByHostRow, error) {
	return nil, errMemStoreSitePagesUnsupported
}

func (m *memStore) ListSitePagesByShop(context.Context, db.ListSitePagesByShopParams) ([]db.SitePage, error) {
	return nil, errMemStoreSitePagesUnsupported
}

func (m *memStore) PublishSitePageDraft(context.Context, db.PublishSitePageDraftParams) (db.SitePage, error) {
	return db.SitePage{}, errMemStoreSitePagesUnsupported
}

func (m *memStore) UpdateSitePageDraft(context.Context, db.UpdateSitePageDraftParams) (db.SitePage, error) {
	return db.SitePage{}, errMemStoreSitePagesUnsupported
}
