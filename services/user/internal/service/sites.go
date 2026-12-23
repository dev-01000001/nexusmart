package service

import (
	"context"
	"errors"
	"log/slog"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/user/internal/cloudflare"
	"github.com/nexusmart/core/services/user/internal/db"
	"github.com/nexusmart/core/services/user/internal/site"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"
)

func (s *Server) resolveSiteShopID(ctx context.Context, requestedShopID, staffCap string) (string, *auth.Claims, error) {
	claims, err := s.requireAuthClaims(ctx)
	if err != nil {
		return "", nil, err
	}
	if claims.Service != "" {
		return "", nil, status.Error(codes.PermissionDenied, "service identity not allowed for site operation")
	}
	reqShopID := strings.TrimSpace(requestedShopID)
	hasStaffAccess := false
	if staffCap != "" {
		hasStaffAccess = auth.HasCapability(claims, staffCap)
	} else {
		hasStaffAccess = isFullAdminRank(claims)
	}
	if hasStaffAccess {
		if reqShopID == "" {
			return "", nil, status.Error(codes.InvalidArgument, "shop_id is required")
		}
		if !isValidUUID(reqShopID) {
			return "", nil, status.Error(codes.NotFound, "shop not found")
		}
		return reqShopID, claims, nil
	}
	if strings.EqualFold(claims.Role, RoleSeller) {
		ownShopID := strings.TrimSpace(claims.ShopID)
		if ownShopID == "" {
			return "", nil, status.Error(codes.PermissionDenied, "seller account has no shop")
		}
		if reqShopID != "" && reqShopID != ownShopID {
			return "", nil, status.Error(codes.PermissionDenied, "cannot access another shop's site")
		}
		if !isValidUUID(ownShopID) {
			return "", nil, status.Error(codes.NotFound, "shop not found")
		}
		return ownShopID, claims, nil
	}
	return "", nil, status.Error(codes.PermissionDenied, "seller or authorized admin role required")
}

func (s *Server) sitePrimaryHost(subdomain, dbHost string) string {
	if h := strings.TrimSpace(dbHost); h != "" {
		return h
	}
	if sub := strings.TrimSpace(subdomain); sub != "" {
		return sub + "." + s.opts.SiteRootDomain
	}
	return ""
}

func toProtoSiteFields(
	id, shopID, shopName, subdomain, primaryHost, st string,
	configJSON []byte,
	publishedVersionID *string,
	publishedVersionNumber int32,
	publishedAt *time.Time,
	suspendedReason string,
	createdAt, updatedAt time.Time,
) *userv1.Site {
	out := &userv1.Site{
		Id:                     id,
		ShopId:                 shopID,
		ShopName:               shopName,
		Subdomain:              subdomain,
		PrimaryHost:            primaryHost,
		Status:                 siteStatusToProto(st),
		ConfigJson:             string(configJSON),
		PublishedVersionNumber: publishedVersionNumber,
		SuspendedReason:        suspendedReason,
		CreatedAt:              timestamppb.New(createdAt),
		UpdatedAt:              timestamppb.New(updatedAt),
	}
	if publishedVersionID != nil {
		out.PublishedVersionId = *publishedVersionID
	}
	if publishedAt != nil {
		out.PublishedAt = timestamppb.New(*publishedAt)
	}
	return out
}

func toProtoSitePublicShop(
	id, name, desc, status string,
	createdAt time.Time,
	followerCount int64,
	vacationMode bool,
	vacationMessage string,
	vacationUntil *time.Time,
	now time.Time,
) *userv1.PublicShop {
	vacMode, vacMsg, vacUntil := effectiveShopVacation(vacationMode, vacationMessage, vacationUntil, now)
	out := &userv1.PublicShop{
		Id:              id,
		Name:            name,
		Description:     desc,
		Status:          shopStatusToProto(status),
		FollowerCount:   followerCount,
		VacationMode:    vacMode,
		VacationMessage: vacMsg,
		VacationUntil:   vacUntil,
	}
	if !createdAt.IsZero() {
		out.CreatedAt = timestamppb.New(createdAt)
	}
	return out
}

// GetSiteByHost is PUBLIC (no JWT). Returns ONLY published config of a PUBLISHED site
// whose shop is ACTIVE, with public shop fields only. Never leaks draft_config.
func (s *Server) GetSiteByHost(ctx context.Context, req *userv1.GetSiteByHostRequest) (*userv1.GetSiteByHostResponse, error) {
	if strings.TrimSpace(req.GetHost()) == "" {
		return nil, status.Error(codes.InvalidArgument, "host is required")
	}
	host, err := site.NormalizeHost(req.GetHost())
	if err != nil {
		return nil, status.Error(codes.NotFound, "site not found")
	}

	row, err := s.store.GetPublishedSiteByHost(ctx, host)
	if err != nil {
		if isNotFoundErr(err) {
			return nil, status.Error(codes.NotFound, "site not found")
		}
		return nil, status.Error(codes.Internal, "failed to load site by host")
	}

	return &userv1.GetSiteByHostResponse{
		Site: toProtoSiteFields(
			row.ID, row.ShopID, row.ShopName, row.Subdomain,
			s.sitePrimaryHost(row.Subdomain, row.PrimaryHost),
			row.Status, row.PublishedConfig,
			row.PublishedVersionID, row.PublishedVersionNumber, row.PublishedAt,
			"", row.CreatedAt, row.UpdatedAt,
		),
		Shop: toProtoSitePublicShop(
			row.ShopID, row.ShopName, row.ShopDescription, row.ShopStatus, row.ShopCreatedAt,
			row.ShopFollowerCount, row.ShopVacationMode, row.ShopVacationMessage, row.ShopVacationUntil, s.now(),
		),
	}, nil
}

// GetSiteByShop is PUBLIC (no JWT). Returns ONLY published config of a PUBLISHED site
// whose shop is ACTIVE, with public shop fields only.
func (s *Server) GetSiteByShop(ctx context.Context, req *userv1.GetSiteByShopRequest) (*userv1.GetSiteByShopResponse, error) {
	shopID := strings.TrimSpace(req.GetShopId())
	if shopID == "" {
		return nil, status.Error(codes.InvalidArgument, "shop_id is required")
	}
	if !isValidUUID(shopID) {
		return nil, status.Error(codes.NotFound, "site not found")
	}

	row, err := s.store.GetPublishedSiteByShopID(ctx, shopID)
	if err != nil {
		if isNotFoundErr(err) {
			return nil, status.Error(codes.NotFound, "site not found")
		}
		return nil, status.Error(codes.Internal, "failed to load site by shop")
	}

	return &userv1.GetSiteByShopResponse{
		Site: toProtoSiteFields(
			row.ID, row.ShopID, row.ShopName, row.Subdomain,
			s.sitePrimaryHost(row.Subdomain, row.PrimaryHost),
			row.Status, row.PublishedConfig,
			row.PublishedVersionID, row.PublishedVersionNumber, row.PublishedAt,
			"", row.CreatedAt, row.UpdatedAt,
		),
		Shop: toProtoSitePublicShop(
			row.ShopID, row.ShopName, row.ShopDescription, row.ShopStatus, row.ShopCreatedAt,
			row.ShopFollowerCount, row.ShopVacationMode, row.ShopVacationMessage, row.ShopVacationUntil, s.now(),
		),
	}, nil
}

// GetSiteDraft returns the shop's site with its draft_config. Restricted to owning seller or staff with sites.read.
func (s *Server) GetSiteDraft(ctx context.Context, req *userv1.GetSiteDraftRequest) (*userv1.GetSiteDraftResponse, error) {
	shopID, _, err := s.resolveSiteShopID(ctx, req.GetShopId(), auth.CapSitesRead)
	if err != nil {
		return nil, err
	}

	row, err := s.store.GetSiteDetailByShopID(ctx, shopID)
	if err != nil {
		if isNotFoundErr(err) {
			return nil, status.Error(codes.NotFound, "site not found")
		}
		return nil, status.Error(codes.Internal, "failed to load site draft")
	}

	latest, err := s.latestSiteReview(ctx, row.ID, row.PublishedAt)
	if err != nil {
		return nil, status.Error(codes.Internal, "failed to load site review")
	}
	return &userv1.GetSiteDraftResponse{
		LatestReview: latest,
		Site: toProtoSiteFields(
			row.ID, row.ShopID, row.ShopName, row.Subdomain,
			s.sitePrimaryHost(row.Subdomain, row.PrimaryHost),
			row.Status, row.DraftConfig,
			row.PublishedVersionID, row.PublishedVersionNumber, row.PublishedAt,
			row.SuspendedReason, row.CreatedAt, row.UpdatedAt,
		),
	}, nil
}

const cfSubdomainProvisionTimeout = 15 * time.Second

type cfReservedHostProvider interface {
	ReservedHosts() []string
}

func (s *Server) validateSiteSubdomain(raw string) (string, string, error) {
	sub, err := site.ValidateSubdomain(raw)
	if err != nil {
		return "", "", status.Error(codes.InvalidArgument, err.Error())
	}
	primaryHost := sub + "." + s.opts.SiteRootDomain
	if provider, ok := s.cf.(cfReservedHostProvider); ok {
		for _, reservedHost := range provider.ReservedHosts() {
			norm := strings.TrimSuffix(strings.ToLower(strings.TrimSpace(reservedHost)), ".")
			if norm == "" {
				continue
			}
			firstLabel, _, _ := strings.Cut(norm, ".")
			if norm == primaryHost || (firstLabel != "" && firstLabel == sub) {
				return "", "", status.Errorf(codes.InvalidArgument, "RESERVED_SUBDOMAIN: subdomain %q is reserved", sub)
			}
		}
	}
	return sub, primaryHost, nil
}

func (s *Server) mapEnsureSubdomainError(ctx context.Context, shopID, host, phase string, cfErr error) error {
	if errors.Is(cfErr, cloudflare.ErrDNSRecordConflict) {
		s.log.WarnContext(ctx, "cloudflare subdomain dns record conflict",
			slog.String("shop_id", shopID),
			slog.String("host", host),
			slog.String("phase", phase),
			slog.String("error", cloudflare.SanitizeError(cfErr)),
		)
		return status.Error(codes.AlreadyExists, "SUBDOMAIN_TAKEN: subdomain DNS record already exists")
	}
	s.log.WarnContext(ctx, "cloudflare ensure subdomain record failed",
		slog.String("shop_id", shopID),
		slog.String("host", host),
		slog.String("phase", phase),
		slog.String("error", cloudflare.SanitizeError(cfErr)),
	)
	return status.Error(codes.Unavailable, "failed to provision subdomain DNS record")
}

// safeDeleteSubdomainDNSRecord deletes a stale or rolled-back subdomain DNS record inside a
// short transaction holding LockDomainHost(host), verifying no domains row currently claims
// host before issuing Cloudflare DELETE.
func (s *Server) safeDeleteSubdomainDNSRecord(ctx context.Context, shopID, host, recordID string) {
	recID := strings.TrimSpace(recordID)
	h := strings.TrimSpace(host)
	if recID == "" || h == "" || s.cf == nil {
		return
	}
	cleanupCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), cfCleanupTimeout)
	defer cancel()

	err := s.store.WithTx(cleanupCtx, func(q db.Querier) error {
		if txErr := q.LockDomainHost(cleanupCtx, h); txErr != nil {
			return txErr
		}
		dom, domErr := q.GetDomainByHostForUpdate(cleanupCtx, h)
		if domErr == nil {
			domRecID := ""
			if dom.CfRecordID != nil {
				domRecID = strings.TrimSpace(*dom.CfRecordID)
			}
			s.log.InfoContext(ctx, "skipping cloudflare dns record deletion because host is claimed",
				slog.String("shop_id", shopID),
				slog.String("host", h),
				slog.String("record_id", recID),
				slog.String("owner_site_id", dom.SiteID),
				slog.String("owner_record_id", domRecID),
			)
			return nil
		}
		if !isNotFoundErr(domErr) {
			return domErr
		}
		if delErr := s.cf.DeleteDNSRecord(cleanupCtx, recID); delErr != nil {
			s.log.WarnContext(ctx, "cloudflare delete subdomain dns record failed",
				slog.String("shop_id", shopID),
				slog.String("host", h),
				slog.String("record_id", recID),
				slog.String("error", cloudflare.SanitizeError(delErr)),
			)
		}
		return nil
	})
	if err != nil {
		s.log.WarnContext(ctx, "cloudflare subdomain dns cleanup transaction failed",
			slog.String("shop_id", shopID),
			slog.String("host", h),
			slog.String("record_id", recID),
			slog.String("error", err.Error()),
		)
	}
}

// SaveSiteDraft validates subdomain and config_json, upserts the site draft + subdomain domain
// (never mutating status or published_version_id), and records an audit log.
func (s *Server) SaveSiteDraft(ctx context.Context, req *userv1.SaveSiteDraftRequest) (*userv1.SaveSiteDraftResponse, error) {
	shopID, claims, err := s.resolveSiteShopID(ctx, req.GetShopId(), "")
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

	sub, primaryHost, err := s.validateSiteSubdomain(req.GetSubdomain())
	if err != nil {
		return nil, err
	}
	_, canonicalJSON, err := site.ValidateAndCanonicalizeConfigForShop([]byte(req.GetConfigJson()), shopID)
	if err != nil {
		return nil, status.Error(codes.InvalidArgument, err.Error())
	}

	var (
		detail         db.GetSiteDetailByIDRow
		oldHost        string
		oldRecordID    string
		newRecordID    string
		newRecordMade  bool
		rolledBackInTx bool
	)
	kw := s.loadKeywords(ctx)
	err = s.store.WithTx(ctx, func(q db.Querier) (retErr error) {
		defer func() {
			if retErr != nil && newRecordMade && newRecordID != "" && newRecordID != oldRecordID && s.cf != nil {
				rolledBackInTx = true
				cleanupCtx, cleanupCancel := context.WithTimeout(context.WithoutCancel(ctx), cfCleanupTimeout)
				if delErr := s.cf.DeleteDNSRecord(cleanupCtx, newRecordID); delErr != nil {
					s.log.WarnContext(ctx, "cloudflare rollback delete subdomain dns record failed",
						slog.String("shop_id", shopID),
						slog.String("host", primaryHost),
						slog.String("record_id", newRecordID),
						slog.String("error", cloudflare.SanitizeError(delErr)),
					)
				}
				cleanupCancel()
			}
		}()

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
		isCreate := false
		if txErr != nil {
			if !isNotFoundErr(txErr) {
				return txErr
			}
			isCreate = true
		}

		if txErr = q.LockDomainHost(ctx, primaryHost); txErr != nil {
			return txErr
		}

		if otherSite, lookupErr := q.GetSiteBySubdomain(ctx, sub); lookupErr == nil {
			if isCreate || otherSite.ID != existing.ID {
				return status.Error(codes.AlreadyExists, "SUBDOMAIN_TAKEN: subdomain is already in use")
			}
		} else if !isNotFoundErr(lookupErr) {
			return lookupErr
		}

		if otherDom, domErr := q.GetDomainByHostForUpdate(ctx, primaryHost); domErr == nil {
			if isCreate || otherDom.SiteID != existing.ID {
				return status.Error(codes.AlreadyExists, "SUBDOMAIN_TAKEN: domain host is already in use")
			}
		} else if !isNotFoundErr(domErr) {
			return domErr
		}

		subdomainChanged := !isCreate && !strings.EqualFold(existing.Subdomain, sub)
		if isCreate || subdomainChanged {
			if txErr = checkLiveName(ctx, q, kw, "subdomain", sub, existing.Status == SiteStatusPublished); txErr != nil {
				return txErr
			}
		}
		if subdomainChanged {
			if curSubDom, subErr := q.GetSiteSubdomainDomain(ctx, existing.ID); subErr == nil {
				oldHost = strings.TrimSpace(curSubDom.Host)
				if oldHost == "" && strings.TrimSpace(existing.Subdomain) != "" {
					oldHost = strings.ToLower(strings.TrimSpace(existing.Subdomain)) + "." + s.opts.SiteRootDomain
				}
				if curSubDom.CfRecordID != nil {
					oldRecordID = strings.TrimSpace(*curSubDom.CfRecordID)
				}
			} else if !isNotFoundErr(subErr) {
				return subErr
			}

			if existing.Status == SiteStatusPublished {
				cfCtx, cfCancel := context.WithTimeout(ctx, cfSubdomainProvisionTimeout)
				recID, created, cfErr := s.cf.EnsureSubdomainRecord(cfCtx, primaryHost)
				cfCancel()
				if cfErr != nil {
					return s.mapEnsureSubdomainError(ctx, shopID, primaryHost, "subdomain_change", cfErr)
				}
				newRecordID = strings.TrimSpace(recID)
				newRecordMade = created
			}
		}

		var (
			saved      db.Site
			beforeJSON = "{}"
		)
		if isCreate {
			saved, txErr = q.CreateSite(ctx, db.CreateSiteParams{
				ID:          uuid.NewString(),
				ShopID:      shopID,
				Lower:       sub,
				DraftConfig: canonicalJSON,
			})
		} else {
			beforeJSON = marshalAuditJSON(auditSiteSnapshot(existing))
			saved, txErr = q.UpdateSiteDraft(ctx, db.UpdateSiteDraftParams{
				ID:          existing.ID,
				Lower:       sub,
				DraftConfig: canonicalJSON,
			})
		}
		if txErr != nil {
			return txErr
		}

		subDom, txErr := q.UpsertSiteSubdomainDomain(ctx, db.UpsertSiteSubdomainDomainParams{
			ID:     uuid.NewString(),
			SiteID: saved.ID,
			Lower:  primaryHost,
		})
		if txErr != nil {
			return txErr
		}
		if subdomainChanged {
			var recPtr *string
			if existing.Status == SiteStatusPublished && newRecordID != "" {
				rec := newRecordID
				recPtr = &rec
			}
			if _, txErr = q.UpdateDomainCFRecordID(ctx, db.UpdateDomainCFRecordIDParams{
				ID:         subDom.ID,
				CfRecordID: recPtr,
			}); txErr != nil {
				return txErr
			}
		}

		if _, txErr = q.InsertAuditLog(ctx, db.InsertAuditLogParams{
			ID:         uuid.NewString(),
			ActorID:    claims.UserID(),
			ActorRole:  claims.Role,
			Action:     "site.save_draft",
			TargetType: "site",
			TargetID:   saved.ID,
			BeforeJSON: beforeJSON,
			AfterJSON:  marshalAuditJSON(auditSiteSnapshot(saved)),
			Reason:     "",
			IPAddress:  auditIPFromContext(ctx, claims, ""),
		}); txErr != nil {
			return txErr
		}

		detail, txErr = q.GetSiteDetailByID(ctx, saved.ID)
		return txErr
	})
	if err != nil {
		if !rolledBackInTx && newRecordMade && newRecordID != "" && newRecordID != oldRecordID && s.cf != nil {
			s.safeDeleteSubdomainDNSRecord(ctx, shopID, primaryHost, newRecordID)
		}
		if _, ok := status.FromError(err); ok {
			return nil, err
		}
		if isUniqueViolation(err) {
			return nil, status.Error(codes.AlreadyExists, "SUBDOMAIN_TAKEN: subdomain is already in use")
		}
		return nil, status.Error(codes.Internal, "failed to save site draft")
	}

	if oldRecordID != "" && oldRecordID != newRecordID && oldHost != "" && !strings.EqualFold(oldHost, primaryHost) {
		s.safeDeleteSubdomainDNSRecord(ctx, shopID, oldHost, oldRecordID)
	}

	return &userv1.SaveSiteDraftResponse{
		Site: toProtoSiteFields(
			detail.ID, detail.ShopID, detail.ShopName, detail.Subdomain,
			s.sitePrimaryHost(detail.Subdomain, detail.PrimaryHost),
			detail.Status, detail.DraftConfig,
			detail.PublishedVersionID, detail.PublishedVersionNumber, detail.PublishedAt,
			detail.SuspendedReason, detail.CreatedAt, detail.UpdatedAt,
		),
	}, nil
}

func checkShopActiveForSiteAction(shopStatus, action string) error {
	if shopStatus == ShopStatusSuspended {
		return status.Errorf(codes.FailedPrecondition, "SHOP_SUSPENDED: suspended shop cannot %s", action)
	}
	if shopStatus != ShopStatusActive {
		return status.Errorf(codes.FailedPrecondition, "SHOP_NOT_ACTIVE: shop must be ACTIVE to %s", action)
	}
	return nil
}

// PublishSite creates a new immutable site_versions snapshot from the current draft_config,
// activates it as published_version_id, sets status=PUBLISHED, and writes an audit log.
func (s *Server) PublishSite(ctx context.Context, req *userv1.PublishSiteRequest) (*userv1.PublishSiteResponse, error) {
	shopID, claims, err := s.resolveSiteShopID(ctx, req.GetShopId(), "")
	if err != nil {
		return nil, err
	}
	if !isValidUUID(claims.UserID()) {
		return nil, status.Error(codes.Unauthenticated, "invalid actor user id")
	}

	note := strings.TrimSpace(req.GetNote())
	if strings.ContainsRune(note, 0) || utf8.RuneCountInString(note) > 200 {
		return nil, status.Error(codes.InvalidArgument, "note must be at most 200 characters")
	}

	shop, err := s.store.GetShopByID(ctx, shopID)
	if err != nil {
		if isNotFoundErr(err) {
			return nil, status.Error(codes.NotFound, "shop not found")
		}
		return nil, status.Error(codes.Internal, "failed to load shop")
	}
	if err := checkShopActiveForSiteAction(shop.Status, "publish site"); err != nil {
		return nil, err
	}

	kw := s.loadKeywords(ctx)
	var (
		detail  db.GetSiteDetailByIDRow
		version *db.SiteVersion
		review  *db.SitePublishReview
	)
	err = s.withSiteDNSTx(ctx, shopID, "publish", func(q db.Querier, dns *siteDNSChange) error {
		lockedShop, txErr := q.GetShopByIDForUpdate(ctx, shopID)
		if txErr != nil {
			if isNotFoundErr(txErr) {
				return status.Error(codes.NotFound, "shop not found")
			}
			return txErr
		}
		if txErr = checkShopActiveForSiteAction(lockedShop.Status, "publish site"); txErr != nil {
			return txErr
		}

		existing, txErr := q.GetSiteByShopIDForUpdate(ctx, shopID)
		if txErr != nil {
			if isNotFoundErr(txErr) {
				return status.Error(codes.NotFound, "site draft not found")
			}
			return txErr
		}
		if existing.Status == SiteStatusSuspended {
			return status.Error(codes.FailedPrecondition, "SITE_SUSPENDED: suspended site cannot be published")
		}
		if _, _, vErr := s.validateSiteSubdomain(existing.Subdomain); vErr != nil {
			return vErr
		}
		_, canonicalJSON, vErr := site.ValidateAndCanonicalizeConfigForShop(existing.DraftConfig, shopID)
		if vErr != nil {
			return status.Error(codes.InvalidArgument, vErr.Error())
		}

		review, txErr = s.reviewOrPass(ctx, q, kw, publishSubmission{
			site: existing, kind: reviewKindSite, content: canonicalJSON, note: note, claims: claims,
		})
		if txErr != nil {
			return txErr
		}
		if review == nil {
			v, _, pErr := s.publishSiteConfigTx(ctx, q, dns, claims, existing, canonicalJSON, claims.UserID(), note)
			if pErr != nil {
				return pErr
			}
			version = &v
		}
		detail, txErr = q.GetSiteDetailByID(ctx, existing.ID)
		return txErr
	})
	if err != nil {
		return nil, siteTxError(err, "failed to publish site")
	}

	resp := &userv1.PublishSiteResponse{
		Site: toProtoSiteFields(
			detail.ID, detail.ShopID, detail.ShopName, detail.Subdomain,
			s.sitePrimaryHost(detail.Subdomain, detail.PrimaryHost),
			detail.Status, detail.DraftConfig,
			detail.PublishedVersionID, detail.PublishedVersionNumber, detail.PublishedAt,
			detail.SuspendedReason, detail.CreatedAt, detail.UpdatedAt,
		),
	}
	if version != nil {
		resp.Version = toProtoSiteVersion(*version)
	}
	if review != nil {
		resp.Review = toProtoSiteReview(*review)
	}
	return resp, nil
}

// siteDNSChange is the Cloudflare side of a publish: what was created, and what it replaces.
type siteDNSChange struct {
	host        string
	recordID    string
	created     bool
	oldHost     string
	oldRecordID string
}

// withSiteDNSTx runs fn in a transaction and keeps Cloudflare in step with it: a DNS record created by
// fn is deleted when the transaction fails, and the record it replaces is deleted after commit.
func (s *Server) withSiteDNSTx(ctx context.Context, shopID, action string, fn func(q db.Querier, dns *siteDNSChange) error) error {
	var dns siteDNSChange
	cleaned := false
	undo := func() bool {
		return dns.created && dns.recordID != "" && dns.recordID != dns.oldRecordID && s.cf != nil
	}
	err := s.store.WithTx(ctx, func(q db.Querier) (retErr error) {
		// Runs while the host lock is still held, so nobody else can adopt the record first.
		defer func() {
			if retErr == nil || !undo() {
				return
			}
			cleaned = true
			cleanupCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), cfCleanupTimeout)
			defer cancel()
			if delErr := s.cf.DeleteDNSRecord(cleanupCtx, dns.recordID); delErr != nil {
				s.log.WarnContext(ctx, "cloudflare rollback delete subdomain dns record failed",
					slog.String("action", action),
					slog.String("shop_id", shopID),
					slog.String("host", dns.host),
					slog.String("record_id", dns.recordID),
					slog.String("error", cloudflare.SanitizeError(delErr)),
				)
			}
		}()
		return fn(q, &dns)
	})
	if err != nil {
		if !cleaned && undo() {
			s.safeDeleteSubdomainDNSRecord(ctx, shopID, dns.host, dns.recordID)
		}
		return err
	}
	if dns.oldRecordID != "" && dns.oldRecordID != dns.recordID && dns.oldHost != "" && !strings.EqualFold(dns.oldHost, dns.host) {
		s.safeDeleteSubdomainDNSRecord(ctx, shopID, dns.oldHost, dns.oldRecordID)
	}
	return nil
}

// siteTxError keeps gRPC status errors and hides everything else behind fallback.
func siteTxError(err error, fallback string) error {
	if _, ok := status.FromError(err); ok {
		return err
	}
	if isUniqueViolation(err) {
		return status.Error(codes.AlreadyExists, "SUBDOMAIN_TAKEN: subdomain is already in use")
	}
	return status.Error(codes.Internal, fallback)
}

// publishSiteConfigTx makes config the live version of the site: it provisions the subdomain, adds an
// immutable version and moves the live pointer. The caller holds the shop and site locks. actor is who
// triggered it (seller, or the reviewer of an approved request); publishedBy is the seller who wrote it.
func (s *Server) publishSiteConfigTx(ctx context.Context, q db.Querier, dns *siteDNSChange, actor *auth.Claims, existing db.Site, config []byte, publishedBy, note string) (db.SiteVersion, db.Site, error) {
	var none db.SiteVersion
	fail := func(err error) (db.SiteVersion, db.Site, error) { return none, existing, err }

	_, primaryHost, err := s.validateSiteSubdomain(existing.Subdomain)
	if err != nil {
		return fail(err)
	}
	dns.host = primaryHost

	if err = q.LockDomainHost(ctx, primaryHost); err != nil {
		return fail(err)
	}
	if otherDom, domErr := q.GetDomainByHostForUpdate(ctx, primaryHost); domErr == nil {
		if otherDom.SiteID != existing.ID {
			return fail(status.Error(codes.AlreadyExists, "SUBDOMAIN_TAKEN: domain host is already in use"))
		}
	} else if !isNotFoundErr(domErr) {
		return fail(domErr)
	}

	needProvision := false
	if curSubDom, domErr := q.GetSiteSubdomainDomain(ctx, existing.ID); domErr != nil {
		if !isNotFoundErr(domErr) {
			return fail(domErr)
		}
		needProvision = true
	} else {
		hasRecord := curSubDom.CfRecordID != nil && strings.TrimSpace(*curSubDom.CfRecordID) != ""
		hostChanged := !strings.EqualFold(curSubDom.Host, primaryHost)
		if !hasRecord || hostChanged {
			needProvision = true
			if hostChanged && hasRecord {
				dns.oldHost = strings.TrimSpace(curSubDom.Host)
				dns.oldRecordID = strings.TrimSpace(*curSubDom.CfRecordID)
			}
		}
	}
	if needProvision {
		cfCtx, cfCancel := context.WithTimeout(ctx, cfSubdomainProvisionTimeout)
		recID, created, cfErr := s.cf.EnsureSubdomainRecord(cfCtx, primaryHost)
		cfCancel()
		if cfErr != nil {
			return fail(s.mapEnsureSubdomainError(ctx, existing.ShopID, primaryHost, "publish", cfErr))
		}
		dns.recordID = strings.TrimSpace(recID)
		dns.created = created
	}

	upsertedSub, err := q.UpsertSiteSubdomainDomain(ctx, db.UpsertSiteSubdomainDomainParams{
		ID:     uuid.NewString(),
		SiteID: existing.ID,
		Lower:  primaryHost,
	})
	if err != nil {
		return fail(err)
	}
	if dns.recordID != "" {
		recID := dns.recordID
		if _, err = q.UpdateDomainCFRecordID(ctx, db.UpdateDomainCFRecordIDParams{
			ID:         upsertedSub.ID,
			CfRecordID: &recID,
		}); err != nil {
			return fail(err)
		}
	}

	maxVer, err := q.GetMaxSiteVersionNumber(ctx, existing.ID)
	if err != nil {
		return fail(err)
	}
	version, err := q.CreateSiteVersion(ctx, db.CreateSiteVersionParams{
		ID:            uuid.NewString(),
		SiteID:        existing.ID,
		VersionNumber: maxVer + 1,
		Config:        config,
		PublishedBy:   publishedBy,
		Note:          note,
	})
	if err != nil {
		return fail(err)
	}
	updated, err := q.UpdateSitePublished(ctx, db.UpdateSitePublishedParams{
		ID:                 existing.ID,
		PublishedVersionID: &version.ID,
	})
	if err != nil {
		return fail(err)
	}

	afterSnap := auditSiteSnapshot(updated)
	afterSnap["version_number"] = version.VersionNumber
	if err = s.auditSite(ctx, q, actor, "site.publish", existing, afterSnap, note); err != nil {
		return fail(err)
	}
	return version, updated, nil
}

func (s *Server) auditSite(ctx context.Context, q db.Querier, actor *auth.Claims, action string, before db.Site, after map[string]any, reason string) error {
	_, err := q.InsertAuditLog(ctx, db.InsertAuditLogParams{
		ID:         uuid.NewString(),
		ActorID:    actor.UserID(),
		ActorRole:  actor.Role,
		Action:     action,
		TargetType: "site",
		TargetID:   before.ID,
		BeforeJSON: marshalAuditJSON(auditSiteSnapshot(before)),
		AfterJSON:  marshalAuditJSON(after),
		Reason:     reason,
		IPAddress:  auditIPFromContext(ctx, actor, ""),
	})
	return err
}

// RollbackSite restores published_version_id and draft_config to an existing immutable version
// belonging to the same site, rejecting suspended sites, and writes an audit log.
func (s *Server) RollbackSite(ctx context.Context, req *userv1.RollbackSiteRequest) (*userv1.RollbackSiteResponse, error) {
	shopID, claims, err := s.resolveSiteShopID(ctx, req.GetShopId(), "")
	if err != nil {
		return nil, err
	}

	versionID := strings.TrimSpace(req.GetVersionId())
	if versionID == "" {
		return nil, status.Error(codes.InvalidArgument, "version_id is required")
	}
	if !isValidUUID(versionID) {
		return nil, status.Error(codes.NotFound, "site version not found")
	}

	note := strings.TrimSpace(req.GetNote())
	if strings.ContainsRune(note, 0) || utf8.RuneCountInString(note) > 200 {
		return nil, status.Error(codes.InvalidArgument, "note must be at most 200 characters")
	}

	if !isValidUUID(claims.UserID()) {
		return nil, status.Error(codes.Unauthenticated, "invalid actor user id")
	}

	kw := s.loadKeywords(ctx)
	var (
		detail  db.GetSiteDetailByIDRow
		version db.SiteVersion
		review  *db.SitePublishReview
	)
	err = s.store.WithTx(ctx, func(q db.Querier) error {
		lockedShop, txErr := q.GetShopByIDForUpdate(ctx, shopID)
		if txErr != nil {
			if isNotFoundErr(txErr) {
				return status.Error(codes.NotFound, "shop not found")
			}
			return txErr
		}
		if txErr = checkShopActiveForSiteAction(lockedShop.Status, "rollback site"); txErr != nil {
			return txErr
		}

		existing, txErr := q.GetSiteByShopIDForUpdate(ctx, shopID)
		if txErr != nil {
			if isNotFoundErr(txErr) {
				return status.Error(codes.NotFound, "site not found")
			}
			return txErr
		}
		if existing.Status == SiteStatusSuspended {
			return status.Error(codes.FailedPrecondition, "SITE_SUSPENDED: suspended site cannot be rolled back")
		}

		version, txErr = q.GetSiteVersionByID(ctx, versionID)
		if txErr != nil {
			if isNotFoundErr(txErr) {
				return status.Error(codes.NotFound, "site version not found")
			}
			return txErr
		}
		if version.SiteID != existing.ID {
			return status.Error(codes.NotFound, "site version not found")
		}

		review, txErr = s.reviewOrPass(ctx, q, kw, publishSubmission{
			site: existing, kind: reviewKindRollback, versionID: version.ID, content: version.Config, note: note, claims: claims,
		})
		if txErr != nil {
			return txErr
		}
		if review != nil {
			detail, txErr = q.GetSiteDetailByID(ctx, existing.ID)
			return txErr
		}

		verID := version.ID
		updated, txErr := q.UpdateSiteRollback(ctx, db.UpdateSiteRollbackParams{
			ID:                 existing.ID,
			PublishedVersionID: &verID,
			DraftConfig:        version.Config,
		})
		if txErr != nil {
			return txErr
		}

		afterSnap := auditSiteSnapshot(updated)
		afterSnap["restored_version_number"] = version.VersionNumber
		if _, txErr = q.InsertAuditLog(ctx, db.InsertAuditLogParams{
			ID:         uuid.NewString(),
			ActorID:    claims.UserID(),
			ActorRole:  claims.Role,
			Action:     "site.rollback",
			TargetType: "site",
			TargetID:   existing.ID,
			BeforeJSON: marshalAuditJSON(auditSiteSnapshot(existing)),
			AfterJSON:  marshalAuditJSON(afterSnap),
			Reason:     note,
			IPAddress:  auditIPFromContext(ctx, claims, ""),
		}); txErr != nil {
			return txErr
		}

		detail, txErr = q.GetSiteDetailByID(ctx, updated.ID)
		return txErr
	})
	if err != nil {
		if _, ok := status.FromError(err); ok {
			return nil, err
		}
		return nil, status.Error(codes.Internal, "failed to rollback site")
	}

	resp := &userv1.RollbackSiteResponse{
		Site: toProtoSiteFields(
			detail.ID, detail.ShopID, detail.ShopName, detail.Subdomain,
			s.sitePrimaryHost(detail.Subdomain, detail.PrimaryHost),
			detail.Status, detail.DraftConfig,
			detail.PublishedVersionID, detail.PublishedVersionNumber, detail.PublishedAt,
			detail.SuspendedReason, detail.CreatedAt, detail.UpdatedAt,
		),
	}
	if review != nil {
		resp.Review = toProtoSiteReview(*review)
	} else {
		resp.Version = toProtoSiteVersion(version)
	}
	return resp, nil
}

// ListSiteVersions lists immutable published versions for the shop's site (newest first).
func (s *Server) ListSiteVersions(ctx context.Context, req *userv1.ListSiteVersionsRequest) (*userv1.ListSiteVersionsResponse, error) {
	shopID, _, err := s.resolveSiteShopID(ctx, req.GetShopId(), auth.CapSitesRead)
	if err != nil {
		return nil, err
	}

	existing, err := s.store.GetSiteByShopID(ctx, shopID)
	if err != nil {
		if isNotFoundErr(err) {
			return nil, status.Error(codes.NotFound, "site not found")
		}
		return nil, status.Error(codes.Internal, "failed to load site")
	}

	page, pageSize, err := normalizePagination(req.GetPage(), req.GetPageSize())
	if err != nil {
		return nil, err
	}
	versions, err := s.store.ListSiteVersions(ctx, db.ListSiteVersionsParams{
		SiteID:     existing.ID,
		PageLimit:  pageSize,
		PageOffset: (page - 1) * pageSize,
	})
	if err != nil {
		return nil, status.Error(codes.Internal, "failed to list site versions")
	}
	total, err := s.store.CountSiteVersions(ctx, existing.ID)
	if err != nil {
		return nil, status.Error(codes.Internal, "failed to count site versions")
	}

	out := make([]*userv1.SiteVersion, 0, len(versions))
	for _, v := range versions {
		out = append(out, toProtoSiteVersion(v))
	}
	return &userv1.ListSiteVersionsResponse{
		Versions: out,
		Total:    total,
	}, nil
}

// ListSites lists the sites of approved shops for admin moderation with optional status/query filter.
func (s *Server) ListSites(ctx context.Context, req *userv1.ListSitesRequest) (*userv1.ListSitesResponse, error) {
	if _, err := s.requireCapability(ctx, auth.CapSitesRead); err != nil {
		return nil, err
	}

	page, pageSize, err := normalizePagination(req.GetPage(), req.GetPageSize())
	if err != nil {
		return nil, err
	}
	st := siteStatusFromProto(req.GetStatus())
	query := strings.TrimSpace(req.GetQuery())

	rows, err := s.store.ListSites(ctx, db.ListSitesParams{
		Status:     st,
		Query:      query,
		PageLimit:  pageSize,
		PageOffset: (page - 1) * pageSize,
	})
	if err != nil {
		return nil, status.Error(codes.Internal, "failed to list sites")
	}
	total, err := s.store.CountSites(ctx, db.CountSitesParams{
		Status: st,
		Query:  query,
	})
	if err != nil {
		return nil, status.Error(codes.Internal, "failed to count sites")
	}

	out := make([]*userv1.Site, 0, len(rows))
	for _, row := range rows {
		out = append(out, toProtoSiteFields(
			row.ID, row.ShopID, row.ShopName, row.Subdomain,
			s.sitePrimaryHost(row.Subdomain, row.PrimaryHost),
			row.Status, row.DraftConfig,
			row.PublishedVersionID, row.PublishedVersionNumber, row.PublishedAt,
			row.SuspendedReason, row.CreatedAt, row.UpdatedAt,
		))
	}
	return &userv1.ListSitesResponse{
		Sites: out,
		Total: total,
	}, nil
}

// SuspendSite suspends or unsuspends a site (staff with sites.suspend capability) and writes an audit log.
func (s *Server) SuspendSite(ctx context.Context, req *userv1.SuspendSiteRequest) (*userv1.SuspendSiteResponse, error) {
	claims, err := s.requireCapability(ctx, auth.CapSitesSuspend)
	if err != nil {
		return nil, err
	}

	siteID := strings.TrimSpace(req.GetSiteId())
	if siteID == "" {
		return nil, status.Error(codes.InvalidArgument, "site_id is required")
	}
	if !isValidUUID(siteID) {
		return nil, status.Error(codes.NotFound, "site not found")
	}

	reason := strings.TrimSpace(req.GetReason())
	if strings.ContainsRune(reason, 0) || utf8.RuneCountInString(reason) > 500 {
		return nil, status.Error(codes.InvalidArgument, "reason must be at most 500 characters")
	}

	var detail db.GetSiteDetailByIDRow
	err = s.store.WithTx(ctx, func(q db.Querier) error {
		existing, txErr := q.GetSiteByIDForUpdate(ctx, siteID)
		if txErr != nil {
			if isNotFoundErr(txErr) {
				return status.Error(codes.NotFound, "site not found")
			}
			return txErr
		}

		var (
			newStatus string
			newReason string
			action    string
		)
		if req.GetSuspend() {
			newStatus = SiteStatusSuspended
			newReason = reason
			action = "admin.site.suspend"
		} else {
			if existing.PublishedVersionID != nil && *existing.PublishedVersionID != "" {
				newStatus = SiteStatusPublished
			} else {
				newStatus = SiteStatusDraft
			}
			newReason = ""
			action = "admin.site.unsuspend"
		}

		updated, txErr := q.UpdateSiteStatus(ctx, db.UpdateSiteStatusParams{
			ID:              existing.ID,
			Status:          newStatus,
			SuspendedReason: newReason,
		})
		if txErr != nil {
			return txErr
		}

		if _, txErr = q.InsertAuditLog(ctx, db.InsertAuditLogParams{
			ID:         uuid.NewString(),
			ActorID:    claims.UserID(),
			ActorRole:  claims.Role,
			Action:     action,
			TargetType: "site",
			TargetID:   existing.ID,
			BeforeJSON: marshalAuditJSON(auditSiteSnapshot(existing)),
			AfterJSON:  marshalAuditJSON(auditSiteSnapshot(updated)),
			Reason:     reason,
			IPAddress:  auditIPFromContext(ctx, claims, ""),
		}); txErr != nil {
			return txErr
		}

		detail, txErr = q.GetSiteDetailByID(ctx, updated.ID)
		return txErr
	})
	if err != nil {
		if _, ok := status.FromError(err); ok {
			return nil, err
		}
		return nil, status.Error(codes.Internal, "failed to update site suspension status")
	}

	return &userv1.SuspendSiteResponse{
		Site: toProtoSiteFields(
			detail.ID, detail.ShopID, detail.ShopName, detail.Subdomain,
			s.sitePrimaryHost(detail.Subdomain, detail.PrimaryHost),
			detail.Status, detail.DraftConfig,
			detail.PublishedVersionID, detail.PublishedVersionNumber, detail.PublishedAt,
			detail.SuspendedReason, detail.CreatedAt, detail.UpdatedAt,
		),
	}, nil
}

const (
	publishedSitesDefaultPageSize int32 = 24
	publishedSitesMaxPageSize     int32 = 48
)

func normalizePublishedSitesPagination(page, pageSize int32) (int32, int32, error) {
	return normalizePaginationWithBounds(page, pageSize, publishedSitesDefaultPageSize, publishedSitesMaxPageSize)
}

// ListPublishedSites is PUBLIC (no JWT): the platform site directory. It returns only PUBLISHED
// sites whose shop is ACTIVE, newest publish first, with card fields taken from the published
// snapshot (never draft_config) and the public shop profile. The automated-test shop is not listed.
func (s *Server) ListPublishedSites(ctx context.Context, req *userv1.ListPublishedSitesRequest) (*userv1.ListPublishedSitesResponse, error) {
	page, pageSize, err := normalizePublishedSitesPagination(req.GetPage(), req.GetPageSize())
	if err != nil {
		return nil, err
	}

	rows, err := s.store.ListPublishedSites(ctx, db.ListPublishedSitesParams{
		PageLimit:  pageSize,
		PageOffset: (page - 1) * pageSize,
	})
	if err != nil {
		return nil, status.Error(codes.Internal, "failed to list published sites")
	}
	total, err := s.store.CountPublishedSites(ctx)
	if err != nil {
		return nil, status.Error(codes.Internal, "failed to count published sites")
	}

	out := make([]*userv1.PublishedSiteSummary, 0, len(rows))
	for _, row := range rows {
		item := &userv1.PublishedSiteSummary{
			SiteId:      row.ID,
			ShopId:      row.ShopID,
			ShopName:    row.ShopName,
			Subdomain:   row.Subdomain,
			PrimaryHost: s.sitePrimaryHost(row.Subdomain, row.PrimaryHost),
			LogoUrl:     row.LogoUrl,
			CoverUrl:    row.CoverUrl,
			Tagline:     row.Tagline,
		}
		if row.PublishedAt != nil {
			item.PublishedAt = timestamppb.New(*row.PublishedAt)
		}
		out = append(out, item)
	}
	return &userv1.ListPublishedSitesResponse{
		Sites:    out,
		Total:    total,
		Page:     page,
		PageSize: pageSize,
	}, nil
}
