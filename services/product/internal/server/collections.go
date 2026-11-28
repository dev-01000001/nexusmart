package server

import (
	"context"
	"errors"
	"math"
	"strings"

	"github.com/google/uuid"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"

	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/services/product/internal/moderation"
	"github.com/nexusmart/core/services/product/internal/store"
)

// Wave 2 (W2-B): shop collections (MANUAL & SMART), contract §2.3 / §3.2 / §3.4.

const (
	maxCollectionsPerShop       = 100
	maxCollectionManualProducts = 200
	maxCollectionCategoryIDs    = 20
	maxCollectionTitleRunes     = 120
	maxCollectionSlugLen        = 80
	maxCollectionDescRunes      = 1000
	maxCollectionCoverURLLen    = 500
	maxCollectionKeywordRunes   = 120
	maxCollectionIDLen          = 64
)

// collectionStore returns the collection-capable store.
//
// ponytail: bridge P2, gộp vào store.Store ở P3 (store.Store/Queries are frozen during P2;
// PgStore implements store.CollectionStore, MemoryStore does not ⇒ Unimplemented).
func (s *Server) collectionStore() (store.CollectionStore, error) {
	cs, ok := s.store.(store.CollectionStore)
	if !ok {
		return nil, status.Error(codes.Unimplemented, "collections are not supported by this store")
	}
	return cs, nil
}

// --- Write RPCs (seller owning shop only) ---

func (s *Server) CreateCollection(ctx context.Context, req *productv1.CreateCollectionRequest) (*productv1.CreateCollectionResponse, error) {
	shopID, err := collectionSellerShop(ctx)
	if err != nil {
		return nil, err
	}
	title, err := validateCollectionTitle(req.GetTitle())
	if err != nil {
		return nil, err
	}
	rawSlug := strings.TrimSpace(req.GetSlug())
	explicitSlug, err := normalizeCollectionSlug(rawSlug)
	if err != nil {
		return nil, err
	}
	desc, err := validateCollectionDescription(req.GetDescription())
	if err != nil {
		return nil, err
	}
	cover, err := validateCollectionCoverURL(shopID, req.GetCoverImageUrl())
	if err != nil {
		return nil, err
	}
	kind := collectionKindFromProto(req.GetType())
	if kind == "" {
		return nil, status.Error(codes.InvalidArgument, "type must be MANUAL or SMART")
	}
	if req.GetPosition() < 0 {
		return nil, status.Error(codes.InvalidArgument, "position must be >= 0")
	}
	var (
		rules     store.CollectionRules
		manualIDs []string
	)
	if kind == store.CollectionKindSmart {
		if len(req.GetManualProductIds()) > 0 {
			return nil, status.Error(codes.InvalidArgument, "manual_product_ids only apply to MANUAL collections")
		}
		if rules, err = validateCollectionRules(req.GetSmartRules()); err != nil {
			return nil, err
		}
	} else if manualIDs, err = normalizeCollectionProductIDs(req.GetManualProductIds()); err != nil {
		return nil, err
	}
	sortOrder := collectionSortFromProto(req.GetSortOrder())
	if sortOrder == "" {
		sortOrder = store.CollectionSortManual
		if kind == store.CollectionKindSmart {
			sortOrder = store.CollectionSortNewest
		}
	}

	if err := s.ensureCollectionShopActive(ctx, s.store, shopID); err != nil {
		return nil, err
	}
	if err := s.checkCollectionModeration(ctx, title, desc, explicitSlug, rawSlug); err != nil {
		return nil, err
	}
	cs, err := s.collectionStore()
	if err != nil {
		return nil, err
	}

	var created store.Collection
	err = cs.WithCollectionTx(ctx, func(q store.CollectionQueries) error {
		if err := s.lockCollectionShopActive(ctx, q, shopID); err != nil {
			return err
		}
		if err := q.LockShopCollections(ctx, shopID); err != nil {
			return err
		}
		n, err := q.CountShopCollections(ctx, shopID)
		if err != nil {
			return err
		}
		if n >= maxCollectionsPerShop {
			return status.Errorf(codes.FailedPrecondition, "COLLECTION_LIMIT_EXCEEDED: shop has reached the maximum of %d collections", maxCollectionsPerShop)
		}
		if err := ensureProductsOwned(ctx, q, shopID, manualIDs); err != nil {
			return err
		}
		id := uuid.NewString()
		slug := explicitSlug
		if slug == "" {
			slug = autoCollectionSlug(title, id)
			if _, lookupErr := q.GetCollectionBySlug(ctx, shopID, slug); lookupErr == nil {
				slug = collectionSlugWithSuffix(slug, id[:8])
			} else if !errors.Is(lookupErr, store.ErrNotFound) {
				return lookupErr
			}
		}
		c, err := q.CreateCollection(ctx, store.Collection{
			ID:            id,
			ShopID:        shopID,
			Title:         title,
			Slug:          slug,
			Description:   desc,
			CoverImageURL: cover,
			Kind:          kind,
			Rules:         rules,
			SortOrder:     sortOrder,
			IsVisible:     req.GetIsVisible(),
			Position:      req.GetPosition(),
		})
		if err != nil {
			return err
		}
		if len(manualIDs) > 0 {
			if err := q.ReplaceCollectionProducts(ctx, c.ID, manualIDs); err != nil {
				return err
			}
		}
		created = c
		return nil
	})
	if err != nil {
		return nil, collectionWriteError(err, "create collection")
	}
	pc, err := s.sellerCollectionProto(ctx, cs, created)
	if err != nil {
		return nil, err
	}
	return &productv1.CreateCollectionResponse{Collection: pc}, nil
}

// UpdateCollection: type is immutable. Empty title/slug keep the current value; description and
// cover_image_url are replaced as sent (PUT semantics, empty clears); smart_rules/is_visible/position
// only change when their has_* flag is set; sort_order UNSPECIFIED keeps the current value.
func (s *Server) UpdateCollection(ctx context.Context, req *productv1.UpdateCollectionRequest) (*productv1.UpdateCollectionResponse, error) {
	shopID, err := collectionSellerShop(ctx)
	if err != nil {
		return nil, err
	}
	id, err := requireCollectionID(req.GetId(), "id")
	if err != nil {
		return nil, err
	}
	title := ""
	if strings.TrimSpace(req.GetTitle()) != "" {
		if title, err = validateCollectionTitle(req.GetTitle()); err != nil {
			return nil, err
		}
	}
	rawSlug := strings.TrimSpace(req.GetSlug())
	newSlug, err := normalizeCollectionSlug(rawSlug)
	if err != nil {
		return nil, err
	}
	desc, err := validateCollectionDescription(req.GetDescription())
	if err != nil {
		return nil, err
	}
	cover, err := validateCollectionCoverURL(shopID, req.GetCoverImageUrl())
	if err != nil {
		return nil, err
	}
	var rules store.CollectionRules
	if req.GetHasSmartRules() {
		if rules, err = validateCollectionRules(req.GetSmartRules()); err != nil {
			return nil, err
		}
	}
	if req.GetHasPosition() && req.GetPosition() < 0 {
		return nil, status.Error(codes.InvalidArgument, "position must be >= 0")
	}
	sortOrder := collectionSortFromProto(req.GetSortOrder())

	if err := s.ensureCollectionShopActive(ctx, s.store, shopID); err != nil {
		return nil, err
	}
	if err := s.checkCollectionModeration(ctx, title, desc, newSlug, rawSlug); err != nil {
		return nil, err
	}
	cs, err := s.collectionStore()
	if err != nil {
		return nil, err
	}

	var updated store.Collection
	err = cs.WithCollectionTx(ctx, func(q store.CollectionQueries) error {
		if err := s.lockCollectionShopActive(ctx, q, shopID); err != nil {
			return err
		}
		cur, err := loadOwnedCollection(ctx, q, id, shopID, true)
		if err != nil {
			return err
		}
		if title != "" {
			cur.Title = title
		}
		if newSlug != "" {
			cur.Slug = newSlug
		}
		cur.Description = desc
		cur.CoverImageURL = cover
		if req.GetHasSmartRules() {
			if cur.Kind != store.CollectionKindSmart {
				return status.Error(codes.InvalidArgument, "smart_rules only apply to SMART collections")
			}
			cur.Rules = rules
		}
		if sortOrder != "" {
			cur.SortOrder = sortOrder
		}
		if req.GetHasIsVisible() {
			cur.IsVisible = req.GetIsVisible()
		}
		if req.GetHasPosition() {
			cur.Position = req.GetPosition()
		}
		updated, err = q.UpdateCollection(ctx, cur)
		return err
	})
	if err != nil {
		return nil, collectionWriteError(err, "update collection")
	}
	pc, err := s.sellerCollectionProto(ctx, cs, updated)
	if err != nil {
		return nil, err
	}
	return &productv1.UpdateCollectionResponse{Collection: pc}, nil
}

func (s *Server) DeleteCollection(ctx context.Context, req *productv1.DeleteCollectionRequest) (*productv1.DeleteCollectionResponse, error) {
	shopID, err := collectionSellerShop(ctx)
	if err != nil {
		return nil, err
	}
	id, err := requireCollectionID(req.GetId(), "id")
	if err != nil {
		return nil, err
	}
	if err := s.ensureCollectionShopActive(ctx, s.store, shopID); err != nil {
		return nil, err
	}
	cs, err := s.collectionStore()
	if err != nil {
		return nil, err
	}
	err = cs.WithCollectionTx(ctx, func(q store.CollectionQueries) error {
		if err := s.lockCollectionShopActive(ctx, q, shopID); err != nil {
			return err
		}
		if _, err := loadOwnedCollection(ctx, q, id, shopID, true); err != nil {
			return err
		}
		deleted, err := q.DeleteCollection(ctx, id, shopID)
		if err != nil {
			return err
		}
		if !deleted {
			return store.ErrNotFound
		}
		return nil
	})
	if err != nil {
		return nil, collectionWriteError(err, "delete collection")
	}
	return &productv1.DeleteCollectionResponse{Ok: true}, nil
}

func (s *Server) SetCollectionProducts(ctx context.Context, req *productv1.SetCollectionProductsRequest) (*productv1.SetCollectionProductsResponse, error) {
	shopID, err := collectionSellerShop(ctx)
	if err != nil {
		return nil, err
	}
	id, err := requireCollectionID(req.GetCollectionId(), "collection_id")
	if err != nil {
		return nil, err
	}
	productIDs, err := normalizeCollectionProductIDs(req.GetProductIds())
	if err != nil {
		return nil, err
	}
	if err := s.ensureCollectionShopActive(ctx, s.store, shopID); err != nil {
		return nil, err
	}
	cs, err := s.collectionStore()
	if err != nil {
		return nil, err
	}
	var updated store.Collection
	err = cs.WithCollectionTx(ctx, func(q store.CollectionQueries) error {
		if err := s.lockCollectionShopActive(ctx, q, shopID); err != nil {
			return err
		}
		cur, err := loadOwnedCollection(ctx, q, id, shopID, true)
		if err != nil {
			return err
		}
		if cur.Kind != store.CollectionKindManual {
			return status.Error(codes.FailedPrecondition, "products of a SMART collection are selected by its rules")
		}
		if err := ensureProductsOwned(ctx, q, shopID, productIDs); err != nil {
			return err
		}
		if err := q.ReplaceCollectionProducts(ctx, id, productIDs); err != nil {
			return err
		}
		updated, err = q.GetCollectionByID(ctx, id, false)
		return err
	})
	if err != nil {
		return nil, collectionWriteError(err, "set collection products")
	}
	pc, err := s.sellerCollectionProto(ctx, cs, updated)
	if err != nil {
		return nil, err
	}
	return &productv1.SetCollectionProductsResponse{Collection: pc}, nil
}

// --- Public read RPCs ---

// GetCollection is public: anonymous callers only see is_visible collections; the owning seller
// (or staff with products.read) also sees hidden ones. manual_product_ids is returned to the owner only.
//
// ponytail: shop suspension source is products.shop_suspended (filtered in SQL), so a suspended shop's
// collection metadata stays readable with 0 products; the website itself is blocked at the site layer.
func (s *Server) GetCollection(ctx context.Context, req *productv1.GetCollectionRequest) (*productv1.GetCollectionResponse, error) {
	id := strings.TrimSpace(req.GetId())
	shopID := strings.TrimSpace(req.GetShopId())
	slug := strings.ToLower(strings.TrimSpace(req.GetSlug()))
	if id == "" && (shopID == "" || slug == "") {
		return nil, status.Error(codes.InvalidArgument, "id or (shop_id, slug) is required")
	}
	if len(id) > maxCollectionIDLen || len(shopID) > maxCollectionIDLen || len(slug) > maxCollectionSlugLen {
		return nil, status.Error(codes.NotFound, "collection not found")
	}
	limit, offset, err := collectionPage(req.GetPage(), req.GetPageSize())
	if err != nil {
		return nil, err
	}
	cs, err := s.collectionStore()
	if err != nil {
		return nil, err
	}

	var c store.Collection
	if id != "" {
		c, err = cs.GetCollectionByID(ctx, id, false)
	} else {
		c, err = cs.GetCollectionBySlug(ctx, shopID, slug)
	}
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return nil, status.Error(codes.NotFound, "collection not found")
		}
		return nil, status.Errorf(codes.Internal, "get collection: %v", err)
	}
	if !c.IsVisible && !canViewHiddenCollections(ctx, c.ShopID) {
		return nil, status.Error(codes.NotFound, "collection not found")
	}

	counts, err := cs.CountCollectionProducts(ctx, []string{c.ID})
	if err != nil {
		return nil, status.Errorf(codes.Internal, "count collection products: %v", err)
	}
	var manualIDs []string
	if c.Kind == store.CollectionKindManual && isCollectionOwner(ctx, c.ShopID) {
		if manualIDs, err = cs.ListCollectionManualProductIDs(ctx, c.ID); err != nil {
			return nil, status.Errorf(codes.Internal, "list collection products: %v", err)
		}
	}
	resp := &productv1.GetCollectionResponse{
		Collection: toProtoCollection(c, counts[c.ID], manualIDs),
		Products:   []*productv1.Product{},
	}
	if !req.GetIncludeProducts() {
		return resp, nil
	}

	ctx = store.WithAsOf(ctx, s.now())
	prods, total, err := cs.ListCollectionProducts(ctx, c.ID, collectionSortBy(c, req.GetSortBy()), limit, offset)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "list collection products: %v", err)
	}
	resp.ProductsTotal = total
	if len(prods) == 0 {
		return resp, nil
	}
	prodIDs := make([]string, len(prods))
	for i, p := range prods {
		prodIDs[i] = p.ID
	}
	allSKUs, err := s.store.ListSKUsByProductIDs(ctx, prodIDs)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "load skus for products: %v", err)
	}
	skusByProd := make(map[string][]store.SKU, len(prods))
	for _, sk := range allSKUs {
		skusByProd[sk.ProductID] = append(skusByProd[sk.ProductID], sk)
	}
	resp.Products = make([]*productv1.Product, 0, len(prods))
	for _, p := range prods {
		resp.Products = append(resp.Products, toCollectionProductProto(ctx, p, skusByProd[p.ID]))
	}
	return resp, nil
}

// ListCollections is public and requires shop_id (a seller without shop_id lists its own shop).
// include_hidden only takes effect for the owning seller or staff with products.read.
func (s *Server) ListCollections(ctx context.Context, req *productv1.ListCollectionsRequest) (*productv1.ListCollectionsResponse, error) {
	shopID := strings.TrimSpace(req.GetShopId())
	if shopID == "" {
		if claims, ok := auth.ClaimsFromContext(ctx); ok && auth.HasRole(claims, auth.RoleSeller) {
			shopID = strings.TrimSpace(claims.ShopID)
		}
	}
	if shopID == "" {
		return nil, status.Error(codes.InvalidArgument, "shop_id is required")
	}
	if len(shopID) > maxCollectionIDLen {
		return nil, status.Error(codes.InvalidArgument, "shop_id is invalid")
	}
	keyword := strings.TrimSpace(req.GetKeyword())
	if err := checkText("keyword", keyword, maxCollectionKeywordRunes); err != nil {
		return nil, err
	}
	limit, offset, err := collectionPage(req.GetPage(), req.GetPageSize())
	if err != nil {
		return nil, err
	}
	cs, err := s.collectionStore()
	if err != nil {
		return nil, err
	}
	list, total, err := cs.ListCollections(ctx, store.ListCollectionsFilter{
		ShopID:        shopID,
		Keyword:       keyword,
		IncludeHidden: req.GetIncludeHidden() && canViewHiddenCollections(ctx, shopID),
		Limit:         limit,
		Offset:        offset,
	})
	if err != nil {
		return nil, status.Errorf(codes.Internal, "list collections: %v", err)
	}
	ids := make([]string, len(list))
	for i, c := range list {
		ids[i] = c.ID
	}
	counts, err := cs.CountCollectionProducts(ctx, ids)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "count collection products: %v", err)
	}
	out := make([]*productv1.Collection, 0, len(list))
	for _, c := range list {
		out = append(out, toProtoCollection(c, counts[c.ID], nil))
	}
	return &productv1.ListCollectionsResponse{Collections: out, Total: total}, nil
}

// --- Helpers ---

// collectionSellerShop returns the verified shop_id of a seller caller (admins/staff cannot mutate collections).
func collectionSellerShop(ctx context.Context) (string, error) {
	claims, ok := auth.ClaimsFromContext(ctx)
	if !ok {
		return "", status.Error(codes.Unauthenticated, "authentication required")
	}
	if !auth.HasRole(claims, auth.RoleSeller) {
		return "", status.Error(codes.PermissionDenied, "seller role required")
	}
	shopID := strings.TrimSpace(claims.ShopID)
	if shopID == "" {
		return "", status.Error(codes.PermissionDenied, "seller token missing shop_id")
	}
	return shopID, nil
}

func isCollectionOwner(ctx context.Context, shopID string) bool {
	claims, ok := auth.ClaimsFromContext(ctx)
	if !ok || shopID == "" {
		return false
	}
	return auth.HasRole(claims, auth.RoleSeller) && strings.TrimSpace(claims.ShopID) == shopID
}

func canViewHiddenCollections(ctx context.Context, shopID string) bool {
	if isCollectionOwner(ctx, shopID) {
		return true
	}
	claims, ok := auth.ClaimsFromContext(ctx)
	return ok && auth.HasCapability(claims, auth.CapProductsRead)
}

func (s *Server) ensureCollectionShopActive(ctx context.Context, q store.Queries, shopID string) error {
	suspended, err := q.IsShopSuspended(ctx, shopID)
	if err != nil {
		return status.Errorf(codes.Internal, "check shop suspension: %v", err)
	}
	if suspended {
		return status.Error(codes.FailedPrecondition, "SHOP_SUSPENDED: shop is suspended and cannot manage collections")
	}
	return nil
}

// lockCollectionShopActive re-checks suspension under the per-shop suspension lock (same as CreateProduct).
func (s *Server) lockCollectionShopActive(ctx context.Context, q store.Queries, shopID string) error {
	if err := q.LockShopSuspension(ctx, shopID); err != nil {
		return err
	}
	return s.ensureCollectionShopActive(ctx, q, shopID)
}

func (s *Server) checkCollectionModeration(ctx context.Context, fields ...string) error {
	rules, err := s.loadCompiledModerationRules(ctx, s.store)
	if err != nil {
		return status.Errorf(codes.Internal, "load moderation rules: %v", err)
	}
	if len(rules) == 0 {
		return nil
	}
	nonEmpty := make([]string, 0, len(fields))
	for _, f := range fields {
		if strings.TrimSpace(f) != "" {
			nonEmpty = append(nonEmpty, f)
		}
	}
	res := moderation.MatchCompiled(rules, nonEmpty...)
	if res.Blocked {
		return status.Errorf(codes.InvalidArgument, "BANNED_CONTENT: collection contains banned keywords: %s", strings.Join(res.BlockedTerms, ", "))
	}
	return nil
}

// loadOwnedCollection returns NotFound for collections of other shops (no existence leak).
func loadOwnedCollection(ctx context.Context, q store.CollectionQueries, id, shopID string, forUpdate bool) (store.Collection, error) {
	c, err := q.GetCollectionByID(ctx, id, forUpdate)
	if err != nil {
		return store.Collection{}, err
	}
	if c.ShopID != shopID {
		return store.Collection{}, store.ErrNotFound
	}
	return c, nil
}

func ensureProductsOwned(ctx context.Context, q store.CollectionQueries, shopID string, productIDs []string) error {
	if len(productIDs) == 0 {
		return nil
	}
	n, err := q.CountOwnedProducts(ctx, shopID, productIDs)
	if err != nil {
		return err
	}
	if n != int64(len(productIDs)) {
		return status.Error(codes.InvalidArgument, "product_ids must only contain products of your shop")
	}
	return nil
}

func collectionWriteError(err error, op string) error {
	if _, ok := status.FromError(err); ok {
		return err
	}
	switch {
	case errors.Is(err, store.ErrNotFound):
		return status.Error(codes.NotFound, "collection not found")
	case errors.Is(err, store.ErrAlreadyExists):
		return status.Error(codes.AlreadyExists, "COLLECTION_SLUG_TAKEN: collection slug already exists in this shop")
	case errors.Is(err, store.ErrForeignKeyViolation):
		return status.Error(codes.InvalidArgument, "product_ids must only contain products of your shop")
	default:
		return status.Errorf(codes.Internal, "%s: %v", op, err)
	}
}

func (s *Server) sellerCollectionProto(ctx context.Context, cs store.CollectionStore, c store.Collection) (*productv1.Collection, error) {
	counts, err := cs.CountCollectionProducts(ctx, []string{c.ID})
	if err != nil {
		return nil, status.Errorf(codes.Internal, "count collection products: %v", err)
	}
	var manualIDs []string
	if c.Kind == store.CollectionKindManual {
		if manualIDs, err = cs.ListCollectionManualProductIDs(ctx, c.ID); err != nil {
			return nil, status.Errorf(codes.Internal, "list collection products: %v", err)
		}
	}
	return toProtoCollection(c, counts[c.ID], manualIDs), nil
}

func requireCollectionID(raw, field string) (string, error) {
	id := strings.TrimSpace(raw)
	if id == "" {
		return "", status.Errorf(codes.InvalidArgument, "%s is required", field)
	}
	if len(id) > maxCollectionIDLen {
		return "", status.Error(codes.NotFound, "collection not found")
	}
	return id, nil
}

func collectionPage(page, pageSize int32) (int32, int32, error) {
	if page <= 0 {
		page = 1
	}
	if pageSize <= 0 {
		pageSize = defaultPageSize
	}
	if pageSize > maxPageSize {
		pageSize = maxPageSize
	}
	offset := int64(page-1) * int64(pageSize)
	if offset > math.MaxInt32 {
		return 0, 0, status.Error(codes.InvalidArgument, "page is out of range")
	}
	return pageSize, int32(offset), nil
}

func validateCollectionTitle(raw string) (string, error) {
	title := strings.TrimSpace(raw)
	if title == "" {
		return "", status.Error(codes.InvalidArgument, "title is required")
	}
	if err := checkText("title", title, maxCollectionTitleRunes); err != nil {
		return "", err
	}
	return title, nil
}

func validateCollectionDescription(raw string) (string, error) {
	desc := strings.TrimSpace(raw)
	if err := checkText("description", desc, maxCollectionDescRunes); err != nil {
		return "", err
	}
	return desc, nil
}

// normalizeCollectionSlug folds an explicitly submitted slug to ASCII ^[a-z0-9]+(?:-[a-z0-9]+)*$ (1..80);
// empty input returns "" (caller keeps/auto-generates).
func normalizeCollectionSlug(raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "", nil
	}
	if strings.ContainsRune(raw, 0) {
		return "", status.Error(codes.InvalidArgument, "slug must not contain NUL characters")
	}
	slug := normalizeSlug(raw)
	if slug == "" {
		return "", status.Error(codes.InvalidArgument, "slug must contain letters or digits")
	}
	if len(slug) > maxCollectionSlugLen {
		return "", status.Errorf(codes.InvalidArgument, "slug exceeds %d characters", maxCollectionSlugLen)
	}
	return slug, nil
}

// autoCollectionSlug derives an ASCII slug from title, falling back to "collection-<id8>".
func autoCollectionSlug(title, id string) string {
	if s := truncateSlug(normalizeSlug(title), maxCollectionSlugLen); s != "" {
		return s
	}
	suffix := id
	if len(suffix) > 8 {
		suffix = suffix[:8]
	}
	return collectionSlugWithSuffix("collection", normalizeSlug(suffix))
}

// collectionSlugWithSuffix appends "-"+suffix keeping the result within 80 characters.
func collectionSlugWithSuffix(base, suffix string) string {
	if suffix == "" {
		return truncateSlug(base, maxCollectionSlugLen)
	}
	prefix := truncateSlug(base, maxCollectionSlugLen-len(suffix)-1)
	if prefix == "" {
		return truncateSlug(suffix, maxCollectionSlugLen)
	}
	return prefix + "-" + suffix
}

var allowedStaticCollectionCoverPrefixes = []string{"/banners/"}

// validateCollectionCoverURL allows empty, the owning shop's media (/media/shops/<own>/<sha256>.<ext>),
// and single-segment static /banners/, /products/, /models/ images (contract §3.2, §9.1). No external URLs.
func validateCollectionCoverURL(shopID, raw string) (string, error) {
	u := strings.TrimSpace(raw)
	if len(u) > maxCollectionCoverURLLen {
		return "", status.Errorf(codes.InvalidArgument, "cover_image_url exceeds %d characters", maxCollectionCoverURLLen)
	}
	for _, prefix := range allowedStaticCollectionCoverPrefixes {
		if !strings.HasPrefix(u, prefix) {
			continue
		}
		rest := strings.TrimPrefix(u, prefix)
		lower := strings.ToLower(rest)
		if hasControlOrWhitespace(u) || strings.ContainsAny(rest, "/\\?#") || strings.Contains(rest, "..") ||
			rest == "" || strings.HasPrefix(rest, ".") ||
			(!strings.HasSuffix(lower, ".jpg") && !strings.HasSuffix(lower, ".jpeg") &&
				!strings.HasSuffix(lower, ".png") && !strings.HasSuffix(lower, ".webp")) {
			return "", status.Errorf(codes.InvalidArgument, "cover_image_url is not a valid %s image path", prefix)
		}
		return u, nil
	}
	if err := validateProductImageURL(shopID, "cover_image_url", u, true); err != nil {
		return "", err
	}
	return u, nil
}

// validateCollectionRules enforces ≥ 1 condition, min ≤ max, ≤ 20 unique category ids.
func validateCollectionRules(r *productv1.CollectionSmartRules) (store.CollectionRules, error) {
	if r == nil {
		return store.CollectionRules{}, status.Error(codes.InvalidArgument, "smart_rules is required for SMART collections")
	}
	out := store.CollectionRules{
		Match:       store.CollectionRuleMatchAll,
		CategoryIDs: []string{},
		MinPriceVND: r.GetMinPriceVnd(),
		MaxPriceVND: r.GetMaxPriceVnd(),
		InStockOnly: r.GetInStockOnly(),
	}
	switch r.GetMatch() {
	case productv1.CollectionRuleMatch_COLLECTION_RULE_MATCH_UNSPECIFIED, productv1.CollectionRuleMatch_COLLECTION_RULE_MATCH_ALL:
	case productv1.CollectionRuleMatch_COLLECTION_RULE_MATCH_ANY:
		out.Match = store.CollectionRuleMatchAny
	default:
		return store.CollectionRules{}, status.Error(codes.InvalidArgument, "smart_rules.match must be ALL or ANY")
	}
	if len(r.GetCategoryIds()) > maxCollectionCategoryIDs {
		return store.CollectionRules{}, status.Errorf(codes.InvalidArgument, "smart_rules.category_ids allows at most %d categories", maxCollectionCategoryIDs)
	}
	seen := make(map[string]bool, len(r.GetCategoryIds()))
	for _, raw := range r.GetCategoryIds() {
		id := strings.TrimSpace(raw)
		if id == "" || len(id) > maxCollectionIDLen || strings.ContainsRune(id, 0) {
			return store.CollectionRules{}, status.Error(codes.InvalidArgument, "smart_rules.category_ids contains an invalid id")
		}
		if !seen[id] {
			seen[id] = true
			out.CategoryIDs = append(out.CategoryIDs, id)
		}
	}
	if out.MinPriceVND < 0 || out.MaxPriceVND < 0 {
		return store.CollectionRules{}, status.Error(codes.InvalidArgument, "smart_rules prices must be >= 0")
	}
	if out.MinPriceVND > 0 && out.MaxPriceVND > 0 && out.MinPriceVND > out.MaxPriceVND {
		return store.CollectionRules{}, status.Error(codes.InvalidArgument, "smart_rules.min_price_vnd must be <= max_price_vnd")
	}
	if len(out.CategoryIDs) == 0 && out.MinPriceVND == 0 && out.MaxPriceVND == 0 && !out.InStockOnly {
		return store.CollectionRules{}, status.Error(codes.InvalidArgument, "smart_rules needs at least one condition")
	}
	return out, nil
}

// normalizeCollectionProductIDs enforces 0..200 non-empty unique ids, preserving order.
func normalizeCollectionProductIDs(raw []string) ([]string, error) {
	if len(raw) > maxCollectionManualProducts {
		return nil, status.Errorf(codes.InvalidArgument, "a collection can have at most %d products", maxCollectionManualProducts)
	}
	out := make([]string, 0, len(raw))
	seen := make(map[string]bool, len(raw))
	for _, r := range raw {
		id := strings.TrimSpace(r)
		if id == "" || len(id) > maxCollectionIDLen || strings.ContainsRune(id, 0) {
			return nil, status.Error(codes.InvalidArgument, "product_ids contains an invalid id")
		}
		if seen[id] {
			return nil, status.Error(codes.InvalidArgument, "product_ids must not contain duplicates")
		}
		seen[id] = true
		out = append(out, id)
	}
	return out, nil
}

// collectionSortBy resolves the SQL sort key: a valid sort_by override wins, else the collection's
// sort_order; SMART has no manual positions so MANUAL falls back to newest.
func collectionSortBy(c store.Collection, override string) string {
	sortBy := strings.ToLower(strings.TrimSpace(override))
	switch sortBy {
	case "manual", "newest", "price_asc", "price_desc", "rating_desc":
	default:
		sortBy = strings.ToLower(c.SortOrder)
	}
	if sortBy == "manual" && c.Kind != store.CollectionKindManual {
		return "newest"
	}
	return sortBy
}

// toCollectionProductProto strips flagged_keywords and SKU commission_rate_bps for non-owner callers.
func toCollectionProductProto(ctx context.Context, p store.Product, skus []store.SKU) *productv1.Product {
	internal := canViewInternalProductFields(ctx, p)
	out := toProtoProduct(p, skus, internal)
	if !internal {
		out.FlaggedKeywords = nil
		for _, sk := range out.Skus {
			sk.CommissionRateBps = 0
		}
	}
	return out
}

func toProtoCollection(c store.Collection, productCount int32, manualIDs []string) *productv1.Collection {
	out := &productv1.Collection{
		Id:               c.ID,
		ShopId:           c.ShopID,
		Title:            c.Title,
		Slug:             c.Slug,
		Description:      c.Description,
		CoverImageUrl:    c.CoverImageURL,
		Type:             collectionKindToProto(c.Kind),
		SortOrder:        collectionSortToProto(c.SortOrder),
		IsVisible:        c.IsVisible,
		Position:         c.Position,
		ProductCount:     productCount,
		ManualProductIds: manualIDs,
		CreatedAt:        timestamppb.New(c.CreatedAt),
		UpdatedAt:        timestamppb.New(c.UpdatedAt),
	}
	if c.Kind == store.CollectionKindSmart {
		match := productv1.CollectionRuleMatch_COLLECTION_RULE_MATCH_ALL
		if c.Rules.Match == store.CollectionRuleMatchAny {
			match = productv1.CollectionRuleMatch_COLLECTION_RULE_MATCH_ANY
		}
		out.SmartRules = &productv1.CollectionSmartRules{
			Match:       match,
			CategoryIds: append([]string{}, c.Rules.CategoryIDs...),
			MinPriceVnd: c.Rules.MinPriceVND,
			MaxPriceVnd: c.Rules.MaxPriceVND,
			InStockOnly: c.Rules.InStockOnly,
		}
	}
	return out
}

func collectionKindFromProto(t productv1.CollectionType) string {
	switch t {
	case productv1.CollectionType_COLLECTION_TYPE_MANUAL:
		return store.CollectionKindManual
	case productv1.CollectionType_COLLECTION_TYPE_SMART:
		return store.CollectionKindSmart
	default:
		return ""
	}
}

func collectionKindToProto(kind string) productv1.CollectionType {
	switch kind {
	case store.CollectionKindManual:
		return productv1.CollectionType_COLLECTION_TYPE_MANUAL
	case store.CollectionKindSmart:
		return productv1.CollectionType_COLLECTION_TYPE_SMART
	default:
		return productv1.CollectionType_COLLECTION_TYPE_UNSPECIFIED
	}
}

func collectionSortFromProto(o productv1.CollectionSortOrder) string {
	switch o {
	case productv1.CollectionSortOrder_COLLECTION_SORT_ORDER_MANUAL:
		return store.CollectionSortManual
	case productv1.CollectionSortOrder_COLLECTION_SORT_ORDER_NEWEST:
		return store.CollectionSortNewest
	case productv1.CollectionSortOrder_COLLECTION_SORT_ORDER_PRICE_ASC:
		return store.CollectionSortPriceAsc
	case productv1.CollectionSortOrder_COLLECTION_SORT_ORDER_PRICE_DESC:
		return store.CollectionSortPriceDesc
	case productv1.CollectionSortOrder_COLLECTION_SORT_ORDER_RATING_DESC:
		return store.CollectionSortRatingDesc
	default:
		return ""
	}
}

func collectionSortToProto(o string) productv1.CollectionSortOrder {
	switch o {
	case store.CollectionSortManual:
		return productv1.CollectionSortOrder_COLLECTION_SORT_ORDER_MANUAL
	case store.CollectionSortNewest:
		return productv1.CollectionSortOrder_COLLECTION_SORT_ORDER_NEWEST
	case store.CollectionSortPriceAsc:
		return productv1.CollectionSortOrder_COLLECTION_SORT_ORDER_PRICE_ASC
	case store.CollectionSortPriceDesc:
		return productv1.CollectionSortOrder_COLLECTION_SORT_ORDER_PRICE_DESC
	case store.CollectionSortRatingDesc:
		return productv1.CollectionSortOrder_COLLECTION_SORT_ORDER_RATING_DESC
	default:
		return productv1.CollectionSortOrder_COLLECTION_SORT_ORDER_UNSPECIFIED
	}
}
