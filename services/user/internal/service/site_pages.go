package service

import (
	"bytes"
	"context"
	"encoding/json"
	"strings"

	"github.com/google/uuid"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/user/internal/db"
	"github.com/nexusmart/core/services/user/internal/site"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"
)

// Wave 2 (W2-C): trang nội dung của website cửa hàng (bảng site_pages, hợp đồng §2.4, §3.3).

const (
	SitePageStatusDraft     = "DRAFT"
	SitePageStatusPublished = "PUBLISHED"
	SitePageStatusHidden    = "HIDDEN"

	// MaxSitePagesPerSite counts the two system pages (about, policies) too (§3.4).
	MaxSitePagesPerSite = 30
)

var (
	errSitePageNotFound       = status.Error(codes.NotFound, "Không tìm thấy trang nội dung.")
	errSitePageSiteNotFound   = status.Error(codes.NotFound, "Cửa hàng chưa có website. Vui lòng lưu bản nháp website trước.")
	errSitePageSlugTaken      = status.Error(codes.AlreadyExists, "SITE_PAGE_SLUG_TAKEN: Đường dẫn trang nội dung đã tồn tại trên website. Vui lòng chọn đường dẫn khác.")
	errSitePageLimitExceeded  = status.Errorf(codes.FailedPrecondition, "SITE_PAGE_LIMIT_EXCEEDED: Website đã đạt giới hạn tối đa %d trang nội dung.", MaxSitePagesPerSite)
	errSitePageSystemDelete   = status.Error(codes.FailedPrecondition, "SITE_PAGE_SYSTEM_PROTECTED: Trang hệ thống không thể xóa. Bạn có thể ẩn trang nếu không muốn hiển thị.")
	errSitePageSystemSlug     = status.Error(codes.FailedPrecondition, "SITE_PAGE_SYSTEM_PROTECTED: Không thể đổi đường dẫn của trang hệ thống.")
	errSitePageShopSuspended  = status.Error(codes.FailedPrecondition, "SHOP_SUSPENDED: Cửa hàng đang bị tạm khóa nên không thể chỉnh sửa trang nội dung.")
	errSitePageSiteSuspended  = status.Error(codes.FailedPrecondition, "SITE_SUSPENDED: Website cửa hàng hiện đang bị tạm khóa nên không thể chỉnh sửa hoặc xuất bản.")
	errSitePageSellerRequired = status.Error(codes.PermissionDenied, "Chỉ chủ cửa hàng được chỉnh sửa trang nội dung.")
)

func sitePageStatusToProto(st string) userv1.SitePageStatus {
	switch st {
	case SitePageStatusDraft:
		return userv1.SitePageStatus_SITE_PAGE_STATUS_DRAFT
	case SitePageStatusPublished:
		return userv1.SitePageStatus_SITE_PAGE_STATUS_PUBLISHED
	case SitePageStatusHidden:
		return userv1.SitePageStatus_SITE_PAGE_STATUS_HIDDEN
	default:
		return userv1.SitePageStatus_SITE_PAGE_STATUS_UNSPECIFIED
	}
}

func sitePageHasUnpublishedChanges(p db.SitePage) bool {
	return p.Status == SitePageStatusPublished && (p.DraftTitle != p.PublishedTitle ||
		p.DraftMetaTitle != p.PublishedMetaTitle ||
		p.DraftMetaDescription != p.PublishedMetaDescription ||
		p.DraftOgImageUrl != p.PublishedOgImageUrl ||
		!bytes.Equal(p.DraftBlocks, p.PublishedBlocks))
}

// toProtoSellerSitePage returns the current draft_* values (seller view).
func toProtoSellerSitePage(p db.SitePage) *userv1.SitePage {
	out := &userv1.SitePage{
		Id:                    p.ID,
		SiteId:                p.SiteID,
		ShopId:                p.ShopID,
		Slug:                  p.Slug,
		IsSystem:              p.IsSystem,
		Status:                sitePageStatusToProto(p.Status),
		Title:                 p.DraftTitle,
		MetaTitle:             p.DraftMetaTitle,
		MetaDescription:       p.DraftMetaDescription,
		OgImageUrl:            p.DraftOgImageUrl,
		BlocksJson:            string(p.DraftBlocks),
		HasUnpublishedChanges: sitePageHasUnpublishedChanges(p),
		CreatedAt:             timestamppb.New(p.CreatedAt),
		UpdatedAt:             timestamppb.New(p.UpdatedAt),
	}
	if p.PublishedAt != nil {
		out.PublishedAt = timestamppb.New(*p.PublishedAt)
	}
	return out
}

func sitePageAuditSnapshot(p db.SitePage) map[string]any {
	return map[string]any{
		"id":        p.ID,
		"site_id":   p.SiteID,
		"slug":      p.Slug,
		"is_system": p.IsSystem,
		"status":    p.Status,
		"title":     p.DraftTitle,
	}
}

// sitePageInput is a validated draft payload.
type sitePageInput struct {
	meta   site.PageMeta
	blocks []byte
}

func validateSitePageInput(shopID, title, metaTitle, metaDescription, ogImageURL, blocksJSON string) (sitePageInput, error) {
	meta, err := site.ValidatePageMeta(title, metaTitle, metaDescription, ogImageURL, shopID)
	if err != nil {
		return sitePageInput{}, status.Error(codes.InvalidArgument, err.Error())
	}
	blocks, err := site.ValidatePageBlocks([]byte(blocksJSON), shopID)
	if err != nil {
		return sitePageInput{}, status.Error(codes.InvalidArgument, err.Error())
	}
	return sitePageInput{meta: meta, blocks: blocks}, nil
}

func normalizeSitePageSlug(raw string) (string, error) {
	slug, err := site.NormalizePageSlug(raw)
	if err != nil {
		return "", status.Error(codes.InvalidArgument, err.Error())
	}
	return slug, nil
}

// resolveSitePageWriter allows only the owning seller to mutate site pages (§2.5); shop_id comes from claims.
func (s *Server) resolveSitePageWriter(ctx context.Context, requestedShopID string) (string, *auth.Claims, error) {
	shopID, claims, err := s.resolveSiteShopID(ctx, requestedShopID, "")
	if err != nil {
		return "", nil, err
	}
	if !strings.EqualFold(claims.Role, RoleSeller) {
		return "", nil, errSitePageSellerRequired
	}
	if !isValidUUID(claims.UserID()) {
		return "", nil, status.Error(codes.Unauthenticated, "invalid actor user id")
	}
	return shopID, claims, nil
}

// lockSitePageScope locks shop + site rows inside tx and rejects suspended shop/site.
// Locking the site row also serializes page creation per site for the 30-page cap.
func lockSitePageScope(ctx context.Context, q db.Querier, shopID string) (db.Site, error) {
	shop, err := q.GetShopByIDForUpdate(ctx, shopID)
	if err != nil {
		if isNotFoundErr(err) {
			return db.Site{}, status.Error(codes.NotFound, "Không tìm thấy cửa hàng.")
		}
		return db.Site{}, err
	}
	if shop.Status == ShopStatusSuspended {
		return db.Site{}, errSitePageShopSuspended
	}
	st, err := q.GetSiteByShopIDForUpdate(ctx, shopID)
	if err != nil {
		if isNotFoundErr(err) {
			return db.Site{}, errSitePageSiteNotFound
		}
		return db.Site{}, err
	}
	if st.Status == SiteStatusSuspended {
		return db.Site{}, errSitePageSiteSuspended
	}
	return st, nil
}

func lockSitePage(ctx context.Context, q db.Querier, shopID, pageID string) (db.SitePage, error) {
	page, err := q.GetSitePageByShopAndIDForUpdate(ctx, db.GetSitePageByShopAndIDForUpdateParams{ShopID: shopID, ID: pageID})
	if err != nil {
		if isNotFoundErr(err) {
			return db.SitePage{}, errSitePageNotFound
		}
		return db.SitePage{}, err
	}
	return page, nil
}

func (s *Server) insertSitePageAudit(ctx context.Context, q db.Querier, claims *auth.Claims, action string, before, after map[string]any, targetID string) error {
	beforeJSON := "{}"
	if before != nil {
		beforeJSON = marshalAuditJSON(before)
	}
	afterJSON := "{}"
	if after != nil {
		afterJSON = marshalAuditJSON(after)
	}
	_, err := q.InsertAuditLog(ctx, db.InsertAuditLogParams{
		ID:         uuid.NewString(),
		ActorID:    claims.UserID(),
		ActorRole:  claims.Role,
		Action:     action,
		TargetType: "site_page",
		TargetID:   targetID,
		BeforeJSON: beforeJSON,
		AfterJSON:  afterJSON,
		Reason:     "",
		IPAddress:  auditIPFromContext(ctx, claims, ""),
	})
	return err
}

func sitePageTxError(err error, fallback string) error {
	if _, ok := status.FromError(err); ok {
		return err
	}
	if isUniqueViolation(err) {
		return errSitePageSlugTaken
	}
	if isCheckViolation(err) {
		return status.Error(codes.InvalidArgument, "Dữ liệu trang nội dung không hợp lệ.")
	}
	return status.Error(codes.Internal, fallback)
}

// ListSitePages lists the shop's pages (draft view). Seller (own shop) or staff with sites.read.
func (s *Server) ListSitePages(ctx context.Context, req *userv1.ListSitePagesRequest) (*userv1.ListSitePagesResponse, error) {
	shopID, _, err := s.resolveSiteShopID(ctx, req.GetShopId(), auth.CapSitesRead)
	if err != nil {
		return nil, err
	}
	page, pageSize, err := normalizePagination(req.GetPage(), req.GetPageSize())
	if err != nil {
		return nil, err
	}
	rows, err := s.store.ListSitePagesByShop(ctx, db.ListSitePagesByShopParams{
		ShopID:     shopID,
		PageOffset: (page - 1) * pageSize,
		PageLimit:  pageSize,
	})
	if err != nil {
		return nil, status.Error(codes.Internal, "failed to list site pages")
	}
	total, err := s.store.CountSitePagesByShop(ctx, shopID)
	if err != nil {
		return nil, status.Error(codes.Internal, "failed to count site pages")
	}
	out := make([]*userv1.SitePage, 0, len(rows))
	for _, r := range rows {
		out = append(out, toProtoSellerSitePage(r))
	}
	reviews, err := s.latestPageReviews(ctx, shopID, rows...)
	if err != nil {
		return nil, status.Error(codes.Internal, "failed to load site page reviews")
	}
	return &userv1.ListSitePagesResponse{Pages: out, Total: total, LatestReviews: reviews}, nil
}

// GetSitePage returns one page (draft view) by page_id or slug. Seller (own shop) or staff with sites.read.
func (s *Server) GetSitePage(ctx context.Context, req *userv1.GetSitePageRequest) (*userv1.GetSitePageResponse, error) {
	shopID, _, err := s.resolveSiteShopID(ctx, req.GetShopId(), auth.CapSitesRead)
	if err != nil {
		return nil, err
	}
	var row db.SitePage
	switch pageID, slug := strings.TrimSpace(req.GetPageId()), strings.TrimSpace(req.GetSlug()); {
	case pageID != "":
		if !isValidUUID(pageID) {
			return nil, errSitePageNotFound
		}
		row, err = s.store.GetSitePageByShopAndID(ctx, db.GetSitePageByShopAndIDParams{ShopID: shopID, ID: pageID})
	case slug != "":
		row, err = s.store.GetSitePageByShopAndSlug(ctx, db.GetSitePageByShopAndSlugParams{ShopID: shopID, Slug: slug})
	default:
		return nil, status.Error(codes.InvalidArgument, "page_id or slug is required")
	}
	if err != nil {
		if isNotFoundErr(err) {
			return nil, errSitePageNotFound
		}
		return nil, status.Error(codes.Internal, "failed to load site page")
	}
	resp := &userv1.GetSitePageResponse{Page: toProtoSellerSitePage(row)}
	reviews, err := s.latestPageReviews(ctx, shopID, row)
	if err != nil {
		return nil, status.Error(codes.Internal, "failed to load site page review")
	}
	if len(reviews) > 0 {
		resp.LatestReview = reviews[0]
	}
	return resp, nil
}

// CreateSitePage creates a DRAFT page (draft_* only). Slugs about/policies become system pages.
func (s *Server) CreateSitePage(ctx context.Context, req *userv1.CreateSitePageRequest) (*userv1.CreateSitePageResponse, error) {
	shopID, _, err := s.resolveSitePageWriter(ctx, req.GetShopId())
	if err != nil {
		return nil, err
	}
	slug, err := normalizeSitePageSlug(req.GetSlug())
	if err != nil {
		return nil, err
	}
	in, err := validateSitePageInput(shopID, req.GetTitle(), req.GetMetaTitle(), req.GetMetaDescription(), req.GetOgImageUrl(), req.GetBlocksJson())
	if err != nil {
		return nil, err
	}

	var created db.SitePage
	err = s.store.WithTx(ctx, func(q db.Querier) error {
		st, txErr := lockSitePageScope(ctx, q, shopID)
		if txErr != nil {
			return txErr
		}
		count, txErr := q.CountSitePagesBySiteID(ctx, st.ID)
		if txErr != nil {
			return txErr
		}
		if count >= MaxSitePagesPerSite {
			return errSitePageLimitExceeded
		}
		created, txErr = q.CreateSitePage(ctx, db.CreateSitePageParams{
			ID:                   uuid.NewString(),
			SiteID:               st.ID,
			ShopID:               shopID,
			Slug:                 slug,
			IsSystem:             site.IsSystemPageSlug(slug),
			DraftTitle:           in.meta.Title,
			DraftMetaTitle:       in.meta.MetaTitle,
			DraftMetaDescription: in.meta.MetaDescription,
			DraftOgImageUrl:      in.meta.OGImageURL,
			DraftBlocks:          in.blocks,
		})
		return txErr
	})
	if err != nil {
		return nil, sitePageTxError(err, "failed to create site page")
	}
	return &userv1.CreateSitePageResponse{Page: toProtoSellerSitePage(created)}, nil
}

// UpdateSitePageDraft replaces draft_* (and slug for custom pages); published_* stays live.
// An empty slug keeps the current slug.
func (s *Server) UpdateSitePageDraft(ctx context.Context, req *userv1.UpdateSitePageDraftRequest) (*userv1.UpdateSitePageDraftResponse, error) {
	shopID, _, err := s.resolveSitePageWriter(ctx, req.GetShopId())
	if err != nil {
		return nil, err
	}
	pageID := strings.TrimSpace(req.GetPageId())
	if !isValidUUID(pageID) {
		return nil, errSitePageNotFound
	}
	newSlug := ""
	if strings.TrimSpace(req.GetSlug()) != "" {
		if newSlug, err = normalizeSitePageSlug(req.GetSlug()); err != nil {
			return nil, err
		}
	}
	in, err := validateSitePageInput(shopID, req.GetTitle(), req.GetMetaTitle(), req.GetMetaDescription(), req.GetOgImageUrl(), req.GetBlocksJson())
	if err != nil {
		return nil, err
	}

	kw := s.loadKeywords(ctx)
	var updated db.SitePage
	err = s.store.WithTx(ctx, func(q db.Querier) error {
		if _, txErr := lockSitePageScope(ctx, q, shopID); txErr != nil {
			return txErr
		}
		existing, txErr := lockSitePage(ctx, q, shopID, pageID)
		if txErr != nil {
			return txErr
		}
		slug := existing.Slug
		if newSlug != "" && newSlug != existing.Slug {
			if existing.IsSystem {
				return errSitePageSystemSlug
			}
			if site.IsSystemPageSlug(newSlug) {
				return status.Error(codes.InvalidArgument, site.ErrPageSlugReserved.Error())
			}
			if txErr = checkLiveName(ctx, q, kw, "slug", newSlug, existing.Status == SitePageStatusPublished); txErr != nil {
				return txErr
			}
			slug = newSlug
		}
		updated, txErr = q.UpdateSitePageDraft(ctx, db.UpdateSitePageDraftParams{
			ShopID:               shopID,
			ID:                   pageID,
			Slug:                 slug,
			DraftTitle:           in.meta.Title,
			DraftMetaTitle:       in.meta.MetaTitle,
			DraftMetaDescription: in.meta.MetaDescription,
			DraftOgImageUrl:      in.meta.OGImageURL,
			DraftBlocks:          in.blocks,
		})
		return txErr
	})
	if err != nil {
		return nil, sitePageTxError(err, "failed to update site page draft")
	}
	return &userv1.UpdateSitePageDraftResponse{Page: toProtoSellerSitePage(updated)}, nil
}

// PublishSitePage re-validates draft_*, copies it to published_*, sets PUBLISHED and audits site_page.publish.
func (s *Server) PublishSitePage(ctx context.Context, req *userv1.PublishSitePageRequest) (*userv1.PublishSitePageResponse, error) {
	shopID, claims, err := s.resolveSitePageWriter(ctx, req.GetShopId())
	if err != nil {
		return nil, err
	}
	pageID := strings.TrimSpace(req.GetPageId())
	if !isValidUUID(pageID) {
		return nil, errSitePageNotFound
	}

	kw := s.loadKeywords(ctx)
	var (
		published db.SitePage
		review    *db.SitePublishReview
	)
	err = s.store.WithTx(ctx, func(q db.Querier) error {
		st, txErr := lockSitePageScope(ctx, q, shopID)
		if txErr != nil {
			return txErr
		}
		existing, txErr := lockSitePage(ctx, q, shopID, pageID)
		if txErr != nil {
			return txErr
		}
		// JSONB output adds whitespace; compact it so the 64 KiB pre-decode cap matches what was saved.
		var compact bytes.Buffer
		if txErr = json.Compact(&compact, existing.DraftBlocks); txErr != nil {
			return txErr
		}
		in, txErr := validateSitePageInput(shopID, existing.DraftTitle, existing.DraftMetaTitle,
			existing.DraftMetaDescription, existing.DraftOgImageUrl, compact.String())
		if txErr != nil {
			return txErr
		}
		content, txErr := json.Marshal(pageSnapshot{
			Title: in.meta.Title, MetaTitle: in.meta.MetaTitle, MetaDescription: in.meta.MetaDescription,
			OGImageURL: in.meta.OGImageURL, Blocks: in.blocks,
		})
		if txErr != nil {
			return txErr
		}
		review, txErr = s.reviewOrPass(ctx, q, kw, publishSubmission{
			site: st, kind: reviewKindPage, pageID: existing.ID, pageSlug: existing.Slug, content: content, claims: claims,
		})
		if txErr != nil {
			return txErr
		}
		if review != nil {
			published = existing
			return nil
		}
		actorID := claims.UserID()
		published, txErr = q.PublishSitePageDraft(ctx, db.PublishSitePageDraftParams{PublishedBy: &actorID, ShopID: shopID, ID: pageID})
		if txErr != nil {
			return txErr
		}
		return s.insertSitePageAudit(ctx, q, claims, "site_page.publish",
			sitePageAuditSnapshot(existing), sitePageAuditSnapshot(published), pageID)
	})
	if err != nil {
		return nil, sitePageTxError(err, "failed to publish site page")
	}
	resp := &userv1.PublishSitePageResponse{Page: toProtoSellerSitePage(published)}
	if review != nil {
		resp.Review = toProtoSiteReview(*review)
	}
	return resp, nil
}

// UnpublishSitePage sets HIDDEN (draft_* and published_* kept) and audits site_page.unpublish.
func (s *Server) UnpublishSitePage(ctx context.Context, req *userv1.UnpublishSitePageRequest) (*userv1.UnpublishSitePageResponse, error) {
	shopID, claims, err := s.resolveSitePageWriter(ctx, req.GetShopId())
	if err != nil {
		return nil, err
	}
	pageID := strings.TrimSpace(req.GetPageId())
	if !isValidUUID(pageID) {
		return nil, errSitePageNotFound
	}

	var hidden db.SitePage
	err = s.store.WithTx(ctx, func(q db.Querier) error {
		if _, txErr := lockSitePageScope(ctx, q, shopID); txErr != nil {
			return txErr
		}
		existing, txErr := lockSitePage(ctx, q, shopID, pageID)
		if txErr != nil {
			return txErr
		}
		// A waiting request would put the page back online once approved.
		if _, txErr = q.CancelPendingPageReview(ctx, pageID); txErr != nil {
			return txErr
		}
		hidden, txErr = q.HideSitePage(ctx, db.HideSitePageParams{ShopID: shopID, ID: pageID})
		if txErr != nil {
			return txErr
		}
		return s.insertSitePageAudit(ctx, q, claims, "site_page.unpublish",
			sitePageAuditSnapshot(existing), sitePageAuditSnapshot(hidden), pageID)
	})
	if err != nil {
		return nil, sitePageTxError(err, "failed to unpublish site page")
	}
	return &userv1.UnpublishSitePageResponse{Page: toProtoSellerSitePage(hidden)}, nil
}

// DeleteSitePage deletes a custom page; system pages (about, policies) are protected.
func (s *Server) DeleteSitePage(ctx context.Context, req *userv1.DeleteSitePageRequest) (*userv1.DeleteSitePageResponse, error) {
	shopID, claims, err := s.resolveSitePageWriter(ctx, req.GetShopId())
	if err != nil {
		return nil, err
	}
	pageID := strings.TrimSpace(req.GetPageId())
	if !isValidUUID(pageID) {
		return nil, errSitePageNotFound
	}

	err = s.store.WithTx(ctx, func(q db.Querier) error {
		if _, txErr := lockSitePageScope(ctx, q, shopID); txErr != nil {
			return txErr
		}
		existing, txErr := lockSitePage(ctx, q, shopID, pageID)
		if txErr != nil {
			return txErr
		}
		if existing.IsSystem {
			return errSitePageSystemDelete
		}
		// A waiting request would put the page back online once approved.
		if _, txErr = q.CancelPendingPageReview(ctx, pageID); txErr != nil {
			return txErr
		}
		n, txErr := q.DeleteCustomSitePage(ctx, db.DeleteCustomSitePageParams{ShopID: shopID, ID: pageID})
		if txErr != nil {
			return txErr
		}
		if n == 0 {
			return errSitePageNotFound
		}
		return s.insertSitePageAudit(ctx, q, claims, "site_page.delete", sitePageAuditSnapshot(existing), nil, pageID)
	})
	if err != nil {
		return nil, sitePageTxError(err, "failed to delete site page")
	}
	return &userv1.DeleteSitePageResponse{Ok: true}, nil
}

// publicSitePageHost normalizes the host for the PUBLIC page RPCs (claims are ignored).
func publicSitePageHost(raw string) (string, error) {
	if strings.TrimSpace(raw) == "" {
		return "", status.Error(codes.InvalidArgument, "host is required")
	}
	host, err := site.NormalizeHost(raw)
	if err != nil {
		return "", errSitePageNotFound
	}
	return host, nil
}

// GetPublicSitePageByHost is PUBLIC: returns published_* of a PUBLISHED page on a PUBLISHED site
// of an ACTIVE shop. Never reads draft_* and never trusts claims.
func (s *Server) GetPublicSitePageByHost(ctx context.Context, req *userv1.GetPublicSitePageByHostRequest) (*userv1.GetPublicSitePageByHostResponse, error) {
	host, err := publicSitePageHost(req.GetHost())
	if err != nil {
		return nil, err
	}
	slug := strings.ToLower(strings.TrimSpace(req.GetSlug()))
	if slug == "" {
		return nil, status.Error(codes.InvalidArgument, "slug is required")
	}
	if len(slug) > site.MaxPageSlugLength {
		return nil, errSitePageNotFound
	}
	row, err := s.store.GetPublicSitePageByHost(ctx, db.GetPublicSitePageByHostParams{Host: host, Slug: slug})
	if err != nil {
		if isNotFoundErr(err) {
			return nil, errSitePageNotFound
		}
		return nil, status.Error(codes.Internal, "failed to load site page")
	}
	out := &userv1.SitePage{
		Id:              row.ID,
		SiteId:          row.SiteID,
		ShopId:          row.ShopID,
		Slug:            row.Slug,
		IsSystem:        row.IsSystem,
		Status:          userv1.SitePageStatus_SITE_PAGE_STATUS_PUBLISHED,
		Title:           row.PublishedTitle,
		MetaTitle:       row.PublishedMetaTitle,
		MetaDescription: row.PublishedMetaDescription,
		OgImageUrl:      row.PublishedOgImageUrl,
		BlocksJson:      string(row.PublishedBlocks),
		CreatedAt:       timestamppb.New(row.CreatedAt),
		UpdatedAt:       timestamppb.New(row.UpdatedAt),
	}
	if row.PublishedAt != nil {
		out.PublishedAt = timestamppb.New(*row.PublishedAt)
	}
	return &userv1.GetPublicSitePageByHostResponse{Page: out}, nil
}

// ListPublicSitePagesByHost is PUBLIC: compact list (blocks_json = "") of PUBLISHED pages for sitemap/nav.
func (s *Server) ListPublicSitePagesByHost(ctx context.Context, req *userv1.ListPublicSitePagesByHostRequest) (*userv1.ListPublicSitePagesByHostResponse, error) {
	host, err := publicSitePageHost(req.GetHost())
	if err != nil {
		return nil, err
	}
	rows, err := s.store.ListPublicSitePagesByHost(ctx, host)
	if err != nil {
		return nil, status.Error(codes.Internal, "failed to list site pages")
	}
	out := make([]*userv1.SitePage, 0, len(rows))
	for _, r := range rows {
		p := &userv1.SitePage{
			Id:        r.ID,
			SiteId:    r.SiteID,
			ShopId:    r.ShopID,
			Slug:      r.Slug,
			IsSystem:  r.IsSystem,
			Status:    userv1.SitePageStatus_SITE_PAGE_STATUS_PUBLISHED,
			Title:     r.PublishedTitle,
			CreatedAt: timestamppb.New(r.CreatedAt),
			UpdatedAt: timestamppb.New(r.UpdatedAt),
		}
		if r.PublishedAt != nil {
			p.PublishedAt = timestamppb.New(*r.PublishedAt)
		}
		out = append(out, p)
	}
	return &userv1.ListPublicSitePagesByHostResponse{Pages: out}, nil
}
