package service

import (
	"context"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"github.com/google/uuid"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/user/internal/db"
	"github.com/nexusmart/core/services/user/internal/site"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"
)

// BootstrapSiteTemplates idempotently upserts all built-in platform site templates into the database.
func BootstrapSiteTemplates(ctx context.Context, store db.Store, log *slog.Logger) error {
	templates := site.BuiltInTemplates()
	for _, tmpl := range templates {
		cfgJSON, err := tmpl.ConfigJSON()
		if err != nil {
			return fmt.Errorf("validate built-in site template %q: %w", tmpl.ID, err)
		}
		tags := tmpl.Tags
		if tags == nil {
			tags = []string{}
		}
		if _, err := store.UpsertSiteTemplate(ctx, db.UpsertSiteTemplateParams{
			ID:              tmpl.ID,
			Slug:            tmpl.Slug,
			Name:            tmpl.Name,
			Category:        tmpl.Category,
			Archetype:       tmpl.Archetype,
			Description:     tmpl.Description,
			PreviewImageUrl: tmpl.PreviewImageURL,
			Tags:            tags,
			Config:          cfgJSON,
			IsActive:        true,
			SortOrder:       tmpl.SortOrder,
		}); err != nil {
			return fmt.Errorf("upsert built-in site template %q: %w", tmpl.ID, err)
		}
	}
	if log != nil {
		log.InfoContext(ctx, "bootstrapped platform site templates", slog.Int("count", len(templates)))
	}
	return nil
}

func toProtoSiteTemplate(t db.SiteTemplate) *userv1.SiteTemplate {
	tags := make([]string, len(t.Tags))
	copy(tags, t.Tags)
	out := &userv1.SiteTemplate{
		Id:              t.ID,
		Slug:            t.Slug,
		Name:            t.Name,
		Category:        t.Category,
		Archetype:       t.Archetype,
		Description:     t.Description,
		PreviewImageUrl: t.PreviewImageUrl,
		Tags:            tags,
		ConfigJson:      string(t.Config),
		IsActive:        t.IsActive,
		SortOrder:       t.SortOrder,
	}
	if !t.CreatedAt.IsZero() {
		out.CreatedAt = timestamppb.New(t.CreatedAt)
	}
	if !t.UpdatedAt.IsZero() {
		out.UpdatedAt = timestamppb.New(t.UpdatedAt)
	}
	return out
}

func builtInDBSiteTemplates() ([]db.SiteTemplate, error) {
	now := time.Now().UTC()
	builtIn := site.BuiltInTemplates()
	out := make([]db.SiteTemplate, 0, len(builtIn))
	for _, tmpl := range builtIn {
		cfgJSON, err := tmpl.ConfigJSON()
		if err != nil {
			return nil, err
		}
		tags := make([]string, len(tmpl.Tags))
		copy(tags, tmpl.Tags)
		out = append(out, db.SiteTemplate{
			ID:              tmpl.ID,
			Slug:            tmpl.Slug,
			Name:            tmpl.Name,
			Category:        tmpl.Category,
			Archetype:       tmpl.Archetype,
			Description:     tmpl.Description,
			PreviewImageUrl: tmpl.PreviewImageURL,
			Tags:            tags,
			Config:          cfgJSON,
			IsActive:        true,
			SortOrder:       tmpl.SortOrder,
			CreatedAt:       now,
			UpdatedAt:       now,
		})
	}
	return out, nil
}

func loadActiveTemplate(ctx context.Context, q db.Querier, idOrSlug string) (db.SiteTemplate, error) {
	row, err := q.GetSiteTemplateByID(ctx, idOrSlug)
	if err == nil {
		return row, nil
	}
	if !isNotFoundErr(err) {
		return db.SiteTemplate{}, status.Error(codes.Internal, "failed to load site template")
	}

	// Fallback to built-in templates only when the backing table has no active rows yet (e.g. unbootstrapped tests).
	activeRows, listErr := q.ListActiveSiteTemplates(ctx)
	if listErr == nil && len(activeRows) == 0 {
		builtIn, bErr := builtInDBSiteTemplates()
		if bErr == nil {
			for _, t := range builtIn {
				if t.ID == idOrSlug || strings.EqualFold(t.Slug, idOrSlug) {
					return t, nil
				}
			}
		}
	}
	return db.SiteTemplate{}, status.Error(codes.NotFound, "site template not found")
}

// ListSiteTemplates is PUBLIC (no JWT). Returns all active platform site templates ordered by sort_order.
func (s *Server) ListSiteTemplates(ctx context.Context, _ *userv1.ListSiteTemplatesRequest) (*userv1.ListSiteTemplatesResponse, error) {
	rows, err := s.store.ListActiveSiteTemplates(ctx)
	if err != nil {
		return nil, status.Error(codes.Internal, "failed to list site templates")
	}
	if len(rows) == 0 {
		rows, err = builtInDBSiteTemplates()
		if err != nil {
			return nil, status.Error(codes.Internal, "failed to load built-in site templates")
		}
	}

	out := make([]*userv1.SiteTemplate, 0, len(rows))
	for _, r := range rows {
		out = append(out, toProtoSiteTemplate(r))
	}
	return &userv1.ListSiteTemplatesResponse{
		Templates: out,
	}, nil
}

// GetSiteTemplate is PUBLIC (no JWT). Looks up an active platform site template by id or slug.
func (s *Server) GetSiteTemplate(ctx context.Context, req *userv1.GetSiteTemplateRequest) (*userv1.GetSiteTemplateResponse, error) {
	idOrSlug := strings.TrimSpace(req.GetId())
	if idOrSlug == "" {
		return nil, status.Error(codes.InvalidArgument, "template id is required")
	}

	tmpl, err := loadActiveTemplate(ctx, s.store, idOrSlug)
	if err != nil {
		return nil, err
	}
	return &userv1.GetSiteTemplateResponse{
		Template: toProtoSiteTemplate(tmpl),
	}, nil
}

// ApplySiteTemplate applies an active platform template to the shop's site draft_config while
// preserving brand identity (brand_name, tagline, logo_url) and never mutating live published state.
func (s *Server) ApplySiteTemplate(ctx context.Context, req *userv1.ApplySiteTemplateRequest) (*userv1.ApplySiteTemplateResponse, error) {
	shopID, claims, err := s.resolveSiteShopID(ctx, req.GetShopId(), "")
	if err != nil {
		return nil, err
	}

	templateID := strings.TrimSpace(req.GetTemplateId())
	if templateID == "" {
		return nil, status.Error(codes.InvalidArgument, "template_id is required")
	}

	tmpl, err := loadActiveTemplate(ctx, s.store, templateID)
	if err != nil {
		return nil, err
	}

	shop, err := s.store.GetShopByID(ctx, shopID)
	if err != nil {
		if isNotFoundErr(err) {
			return nil, status.Error(codes.NotFound, "shop not found")
		}
		return nil, status.Error(codes.Internal, "failed to load shop")
	}
	if shop.Status == ShopStatusSuspended {
		return nil, status.Error(codes.FailedPrecondition, "SHOP_SUSPENDED: suspended shop cannot modify site draft")
	}

	var validatedReqSub string
	if rawSub := strings.TrimSpace(req.GetSubdomain()); rawSub != "" {
		validatedReqSub, err = site.ValidateSubdomain(rawSub)
		if err != nil {
			return nil, status.Error(codes.InvalidArgument, err.Error())
		}
	}

	var detail db.GetSiteDetailByIDRow
	err = s.store.WithTx(ctx, func(q db.Querier) error {
		lockedShop, txErr := q.GetShopByIDForUpdate(ctx, shopID)
		if txErr != nil {
			if isNotFoundErr(txErr) {
				return status.Error(codes.NotFound, "shop not found")
			}
			return txErr
		}
		if lockedShop.Status == ShopStatusSuspended {
			return status.Error(codes.FailedPrecondition, "SHOP_SUSPENDED: suspended shop cannot modify site draft")
		}

		existing, txErr := q.GetSiteByShopIDForUpdate(ctx, shopID)
		if txErr != nil && !isNotFoundErr(txErr) {
			return txErr
		}

		mergedJSON, applyErr := site.ApplyTemplateToConfigForShop(tmpl.Config, existing.DraftConfig, shop.Name, shop.Description, shopID)
		if applyErr != nil {
			return status.Error(codes.InvalidArgument, applyErr.Error())
		}

		siteID, txErr := s.saveTemplateDraftTx(ctx, q, claims, shop, existing, validatedReqSub, tmpl.ID, mergedJSON)
		if txErr != nil {
			return txErr
		}
		detail, txErr = q.GetSiteDetailByID(ctx, siteID)
		return txErr
	})
	if err != nil {
		if _, ok := status.FromError(err); ok {
			return nil, err
		}
		if isUniqueViolation(err) {
			return nil, status.Error(codes.AlreadyExists, "SUBDOMAIN_TAKEN: subdomain is already in use")
		}
		return nil, status.Error(codes.Internal, "failed to apply site template")
	}

	return &userv1.ApplySiteTemplateResponse{
		Site: toProtoSiteFields(
			detail.ID, detail.ShopID, detail.ShopName, detail.Subdomain,
			s.sitePrimaryHost(detail.Subdomain, detail.PrimaryHost),
			detail.Status, detail.DraftConfig,
			detail.PublishedVersionID, detail.PublishedVersionNumber, detail.PublishedAt,
			detail.SuspendedReason, detail.CreatedAt, detail.UpdatedAt,
		),
		Template: toProtoSiteTemplate(tmpl),
	}, nil
}

// saveTemplateDraftTx writes config as the shop's site draft, with the template it came from and an audit row,
// and returns the site id. A shop without a site (existing is the zero value) gets one; an existing site keeps
// its subdomain. The caller holds the shop and site locks.
func (s *Server) saveTemplateDraftTx(ctx context.Context, q db.Querier, claims *auth.Claims, shop db.Shop, existing db.Site, requestedSub, templateID string, config []byte) (string, error) {
	var (
		saved      db.Site
		beforeJSON = "{}"
		err        error
	)
	if existing.ID == "" {
		sub, subErr := s.chooseInitialSubdomain(ctx, q, requestedSub, shop.Name, shop.ID)
		if subErr != nil {
			return "", subErr
		}
		saved, err = q.CreateSite(ctx, db.CreateSiteParams{
			ID:          uuid.NewString(),
			ShopID:      shop.ID,
			Lower:       sub,
			DraftConfig: config,
		})
		if err != nil {
			return "", err
		}
		if _, err = q.UpsertSiteSubdomainDomain(ctx, db.UpsertSiteSubdomainDomainParams{
			ID:     uuid.NewString(),
			SiteID: saved.ID,
			Lower:  sub + "." + s.opts.SiteRootDomain,
		}); err != nil {
			return "", err
		}
	} else {
		beforeJSON = marshalAuditJSON(auditSiteSnapshot(existing))
		saved, err = q.UpdateSiteDraft(ctx, db.UpdateSiteDraftParams{
			ID:          existing.ID,
			Lower:       existing.Subdomain,
			DraftConfig: config,
		})
		if err != nil {
			return "", err
		}
	}

	if err = q.UpdateSiteTemplateID(ctx, db.UpdateSiteTemplateIDParams{
		ID:         saved.ID,
		TemplateID: &templateID,
	}); err != nil {
		return "", err
	}

	afterSnap := auditSiteSnapshot(saved)
	afterSnap["template_id"] = templateID
	_, err = q.InsertAuditLog(ctx, db.InsertAuditLogParams{
		ID:         uuid.NewString(),
		ActorID:    claims.UserID(),
		ActorRole:  claims.Role,
		Action:     "site.apply_template",
		TargetType: "site",
		TargetID:   saved.ID,
		BeforeJSON: beforeJSON,
		AfterJSON:  marshalAuditJSON(afterSnap),
		Reason:     templateID,
		IPAddress:  auditIPFromContext(ctx, claims, ""),
	})
	return saved.ID, err
}

func (s *Server) chooseInitialSubdomain(ctx context.Context, q db.Querier, requestedSub, shopName, shopID string) (string, error) {
	if requestedSub != "" {
		if _, err := q.GetSiteBySubdomain(ctx, requestedSub); err == nil {
			return "", status.Error(codes.AlreadyExists, "SUBDOMAIN_TAKEN: subdomain is already in use")
		} else if !isNotFoundErr(err) {
			return "", err
		}
		// The loop below and SaveSiteDraft wait for this lock, and then they see the name that the caller inserts.
		if err := q.LockDomainHost(ctx, requestedSub+"."+s.opts.SiteRootDomain); err != nil {
			return "", err
		}
		if _, err := q.GetDomainByHost(ctx, requestedSub+"."+s.opts.SiteRootDomain); err == nil {
			return "", status.Error(codes.AlreadyExists, "SUBDOMAIN_TAKEN: domain host is already in use")
		} else if !isNotFoundErr(err) {
			return "", err
		}
		return requestedSub, nil
	}

	candidates := deriveSubdomainCandidates(shopName, shopID)
	for _, cand := range candidates {
		validSub, err := site.ValidateSubdomain(cand)
		if err != nil {
			continue
		}
		if _, err := q.GetSiteBySubdomain(ctx, validSub); err == nil {
			continue
		} else if !isNotFoundErr(err) {
			return "", err
		}
		// Another shop can take the name before the insert below. Every site has a domains row, so the next check sees it.
		if err := q.LockDomainHost(ctx, validSub+"."+s.opts.SiteRootDomain); err != nil {
			return "", err
		}
		if _, err := q.GetDomainByHost(ctx, validSub+"."+s.opts.SiteRootDomain); err == nil {
			continue
		} else if !isNotFoundErr(err) {
			return "", err
		}
		return validSub, nil
	}
	return "", status.Error(codes.AlreadyExists, "SUBDOMAIN_TAKEN: unable to allocate unique subdomain")
}

func deriveSubdomainCandidates(shopName, shopID string) []string {
	slug := slugifyVietnamese(shopName)
	hexSuffix := strings.ReplaceAll(strings.ToLower(shopID), "-", "")
	if len(hexSuffix) > 8 {
		hexSuffix = hexSuffix[:8]
	}
	if len(hexSuffix) < 4 {
		hexSuffix = "0001"
	}

	var out []string
	if len(slug) >= 3 && len(slug) <= 40 {
		out = append(out, slug)
	}
	if slug != "" {
		base := slug
		maxBase := 40 - 1 - len(hexSuffix)
		if len(base) > maxBase {
			base = strings.TrimRight(base[:maxBase], "-")
		}
		if base != "" {
			out = append(out, base+"-"+hexSuffix)
		}
	}
	out = append(out, "store-"+hexSuffix)
	return out
}

func slugifyVietnamese(s string) string {
	var b strings.Builder
	prevHyphen := true
	for _, r := range strings.ToLower(strings.TrimSpace(s)) {
		ch := foldVietnameseRune(r)
		if (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') {
			b.WriteRune(ch)
			prevHyphen = false
		} else if !prevHyphen {
			b.WriteByte('-')
			prevHyphen = true
		}
	}
	res := strings.Trim(b.String(), "-")
	if len(res) > 40 {
		res = strings.TrimRight(res[:40], "-")
	}
	return res
}
