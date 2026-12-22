package service

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"github.com/nexusmart/core/services/user/internal/db"
)

// memStore has no publish rules, so publishing in unit tests goes live at once. The review flow itself
// runs against real Postgres in TestPG_SiteReview*.
var errMemStoreReviewsUnsupported = errors.New("memStore: site reviews not supported, use TestPG_SiteReview*")

func (m *memStore) ListSitePublishRules(context.Context) ([]db.SitePublishRule, error) {
	return nil, nil
}

func (m *memStore) CancelPendingSiteReview(context.Context, string) (int64, error) { return 0, nil }

func (m *memStore) CancelPendingPageReview(context.Context, string) (int64, error) { return 0, nil }

func (m *memStore) GetLatestSiteReview(context.Context, string) (db.SitePublishReview, error) {
	return db.SitePublishReview{}, pgx.ErrNoRows
}

func (m *memStore) ListLatestPageReviews(context.Context, string) ([]db.SitePublishReview, error) {
	return nil, nil
}

func (m *memStore) UpdateSitePublishRule(context.Context, db.UpdateSitePublishRuleParams) (db.SitePublishRule, error) {
	return db.SitePublishRule{}, errMemStoreReviewsUnsupported
}

func (m *memStore) CountShopContentViolationsSince(context.Context, db.CountShopContentViolationsSinceParams) (int64, error) {
	return 0, errMemStoreReviewsUnsupported
}

func (m *memStore) CreateSitePublishReview(context.Context, db.CreateSitePublishReviewParams) (db.SitePublishReview, error) {
	return db.SitePublishReview{}, errMemStoreReviewsUnsupported
}

func (m *memStore) GetSitePublishReview(context.Context, string) (db.SitePublishReview, error) {
	return db.SitePublishReview{}, errMemStoreReviewsUnsupported
}

func (m *memStore) GetSitePublishReviewForUpdate(context.Context, string) (db.SitePublishReview, error) {
	return db.SitePublishReview{}, errMemStoreReviewsUnsupported
}

func (m *memStore) CloseSitePublishReview(context.Context, db.CloseSitePublishReviewParams) (db.SitePublishReview, error) {
	return db.SitePublishReview{}, errMemStoreReviewsUnsupported
}

func (m *memStore) UpsertSitePublishDecision(context.Context, db.UpsertSitePublishDecisionParams) (db.SitePublishReviewDecision, error) {
	return db.SitePublishReviewDecision{}, errMemStoreReviewsUnsupported
}

func (m *memStore) ListSitePublishDecisions(context.Context, string) ([]db.SitePublishReviewDecision, error) {
	return nil, errMemStoreReviewsUnsupported
}

func (m *memStore) ListSitePublishReviews(context.Context, db.ListSitePublishReviewsParams) ([]db.ListSitePublishReviewsRow, error) {
	return nil, errMemStoreReviewsUnsupported
}

func (m *memStore) CountSitePublishReviews(context.Context, string) (int64, error) {
	return 0, errMemStoreReviewsUnsupported
}

func (m *memStore) PublishSitePageSnapshot(context.Context, db.PublishSitePageSnapshotParams) (db.SitePage, error) {
	return db.SitePage{}, errMemStoreReviewsUnsupported
}
