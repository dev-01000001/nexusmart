package router

import (
	"bytes"
	"encoding/json"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/services/gateway/internal/httpx"
)

type publicSitePageListItemDTO struct {
	ID          string `json:"id"`
	Slug        string `json:"slug"`
	IsSystem    bool   `json:"is_system"`
	Title       string `json:"title"`
	PublishedAt string `json:"published_at,omitempty"`
	UpdatedAt   string `json:"updated_at,omitempty"`
}

type publicSitePageDTO struct {
	ID              string          `json:"id"`
	SiteID          string          `json:"site_id"`
	ShopID          string          `json:"shop_id"`
	Slug            string          `json:"slug"`
	IsSystem        bool            `json:"is_system"`
	Status          string          `json:"status"`
	Title           string          `json:"title"`
	MetaTitle       string          `json:"meta_title"`
	MetaDescription string          `json:"meta_description"`
	OgImageURL      string          `json:"og_image_url"`
	Blocks          json.RawMessage `json:"blocks"`
	PublishedAt     string          `json:"published_at,omitempty"`
	CreatedAt       string          `json:"created_at,omitempty"`
	UpdatedAt       string          `json:"updated_at,omitempty"`
}

type sellerSitePageDTO struct {
	ID                    string          `json:"id"`
	SiteID                string          `json:"site_id"`
	ShopID                string          `json:"shop_id"`
	Slug                  string          `json:"slug"`
	IsSystem              bool            `json:"is_system"`
	Status                string          `json:"status"`
	Title                 string          `json:"title"`
	MetaTitle             string          `json:"meta_title"`
	MetaDescription       string          `json:"meta_description"`
	OgImageURL            string          `json:"og_image_url"`
	Blocks                json.RawMessage `json:"blocks"`
	HasUnpublishedChanges bool            `json:"has_unpublished_changes"`
	// Only set by reads and publish: the request that is waiting, or the newest rejected one.
	LatestReview *siteReviewDTO `json:"latest_review,omitempty"`
	PublishedAt  string         `json:"published_at,omitempty"`
	CreatedAt    string         `json:"created_at,omitempty"`
	UpdatedAt    string         `json:"updated_at,omitempty"`
}

func sitePageStatusString(st userv1.SitePageStatus) string {
	switch st {
	case userv1.SitePageStatus_SITE_PAGE_STATUS_DRAFT:
		return "DRAFT"
	case userv1.SitePageStatus_SITE_PAGE_STATUS_PUBLISHED:
		return "PUBLISHED"
	case userv1.SitePageStatus_SITE_PAGE_STATUS_HIDDEN:
		return "HIDDEN"
	default:
		return ""
	}
}

func rawBlocksJSON(raw string) json.RawMessage {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || !json.Valid([]byte(trimmed)) {
		return json.RawMessage("[]")
	}
	return json.RawMessage(trimmed)
}

func mapPublicSitePageListItem(p *userv1.SitePage) *publicSitePageListItemDTO {
	if p == nil {
		return nil
	}
	return &publicSitePageListItemDTO{
		ID:          p.GetId(),
		Slug:        p.GetSlug(),
		IsSystem:    p.GetIsSystem(),
		Title:       p.GetTitle(),
		PublishedAt: httpx.FormatTimestamp(p.GetPublishedAt()),
		UpdatedAt:   httpx.FormatTimestamp(p.GetUpdatedAt()),
	}
}

func mapPublicSitePage(p *userv1.SitePage) *publicSitePageDTO {
	if p == nil {
		return nil
	}
	return &publicSitePageDTO{
		ID:              p.GetId(),
		SiteID:          p.GetSiteId(),
		ShopID:          p.GetShopId(),
		Slug:            p.GetSlug(),
		IsSystem:        p.GetIsSystem(),
		Status:          sitePageStatusString(p.GetStatus()),
		Title:           p.GetTitle(),
		MetaTitle:       p.GetMetaTitle(),
		MetaDescription: p.GetMetaDescription(),
		OgImageURL:      p.GetOgImageUrl(),
		Blocks:          rawBlocksJSON(p.GetBlocksJson()),
		PublishedAt:     httpx.FormatTimestamp(p.GetPublishedAt()),
		CreatedAt:       httpx.FormatTimestamp(p.GetCreatedAt()),
		UpdatedAt:       httpx.FormatTimestamp(p.GetUpdatedAt()),
	}
}

func mapSellerSitePage(p *userv1.SitePage) *sellerSitePageDTO {
	if p == nil {
		return nil
	}
	return &sellerSitePageDTO{
		ID:                    p.GetId(),
		SiteID:                p.GetSiteId(),
		ShopID:                p.GetShopId(),
		Slug:                  p.GetSlug(),
		IsSystem:              p.GetIsSystem(),
		Status:                sitePageStatusString(p.GetStatus()),
		Title:                 p.GetTitle(),
		MetaTitle:             p.GetMetaTitle(),
		MetaDescription:       p.GetMetaDescription(),
		OgImageURL:            p.GetOgImageUrl(),
		Blocks:                rawBlocksJSON(p.GetBlocksJson()),
		HasUnpublishedChanges: p.GetHasUnpublishedChanges(),
		PublishedAt:           httpx.FormatTimestamp(p.GetPublishedAt()),
		CreatedAt:             httpx.FormatTimestamp(p.GetCreatedAt()),
		UpdatedAt:             httpx.FormatTimestamp(p.GetUpdatedAt()),
	}
}

// handleListPublicSitePagesByHost serves the compact list of PUBLISHED pages for a host (strips any caller JWT).
func (h *handler) handleListPublicSitePagesByHost(w http.ResponseWriter, r *http.Request) {
	host := strings.TrimSpace(r.URL.Query().Get("host"))
	if host == "" {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "host query parameter is required")
		return
	}

	ctx, cancel := h.clients.PublicOutgoingContext(r.Context())
	defer cancel()

	resp, err := h.clients.User.ListPublicSitePagesByHost(ctx, &userv1.ListPublicSitePagesByHostRequest{
		Host: host,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	pages := make([]*publicSitePageListItemDTO, 0, len(resp.GetPages()))
	for _, p := range resp.GetPages() {
		pages = append(pages, mapPublicSitePageListItem(p))
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"pages": pages,
	})
}

// handleGetPublicSitePageByHost serves a PUBLISHED page by host & slug (strips any caller JWT).
func (h *handler) handleGetPublicSitePageByHost(w http.ResponseWriter, r *http.Request) {
	host := strings.TrimSpace(r.URL.Query().Get("host"))
	if host == "" {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "host query parameter is required")
		return
	}
	slug := strings.TrimSpace(chi.URLParam(r, "slug"))
	if slug == "" {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "slug is required")
		return
	}

	ctx, cancel := h.clients.PublicOutgoingContext(r.Context())
	defer cancel()

	resp, err := h.clients.User.GetPublicSitePageByHost(ctx, &userv1.GetPublicSitePageByHostRequest{
		Host: host,
		Slug: slug,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"page": mapPublicSitePage(resp.GetPage()),
	})
}

func (h *handler) handleSellerListSitePages(w http.ResponseWriter, r *http.Request) {
	shopID, ok := requireSellerShopID(w, r)
	if !ok {
		return
	}
	page, pageSize, err := httpx.ParsePagination(r)
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", err.Error())
		return
	}

	ctx, cancel := h.clients.OutgoingContext(r.Context())
	defer cancel()

	// Always scope to verified JWT shop_id; ignore any client query shop_id.
	resp, err := h.clients.User.ListSitePages(ctx, &userv1.ListSitePagesRequest{
		ShopId:   shopID,
		Page:     page,
		PageSize: pageSize,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	reviews := make(map[string]*siteReviewDTO, len(resp.GetLatestReviews()))
	for _, v := range resp.GetLatestReviews() {
		reviews[v.GetPageId()] = mapSiteReview(v)
	}
	pages := make([]*sellerSitePageDTO, 0, len(resp.GetPages()))
	for _, p := range resp.GetPages() {
		dto := mapSellerSitePage(p)
		if dto != nil {
			dto.LatestReview = reviews[dto.ID]
		}
		pages = append(pages, dto)
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"pages":     pages,
		"page":      page,
		"page_size": pageSize,
		"total":     resp.GetTotal(),
	})
}

func (h *handler) handleSellerCreateSitePage(w http.ResponseWriter, r *http.Request) {
	shopID, ok := requireSellerShopID(w, r)
	if !ok {
		return
	}

	var body struct {
		Slug            string          `json:"slug"`
		Title           string          `json:"title"`
		MetaTitle       string          `json:"meta_title"`
		MetaDescription string          `json:"meta_description"`
		OgImageURL      string          `json:"og_image_url"`
		Blocks          json.RawMessage `json:"blocks"`
	}
	if err := httpx.DecodeJSON(r, &body); err != nil {
		httpx.WriteDecodeError(w, r, err)
		return
	}

	blocksJSON := "[]"
	if raw := bytes.TrimSpace(body.Blocks); len(raw) > 0 {
		blocksJSON = string(raw)
	}

	ctx, cancel := h.clients.OutgoingContext(r.Context())
	defer cancel()

	resp, err := h.clients.User.CreateSitePage(ctx, &userv1.CreateSitePageRequest{
		ShopId:          shopID,
		Slug:            body.Slug,
		Title:           body.Title,
		MetaTitle:       body.MetaTitle,
		MetaDescription: body.MetaDescription,
		OgImageUrl:      body.OgImageURL,
		BlocksJson:      blocksJSON,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	httpx.WriteJSON(w, http.StatusCreated, map[string]any{
		"page": mapSellerSitePage(resp.GetPage()),
	})
}

func (h *handler) handleSellerGetSitePage(w http.ResponseWriter, r *http.Request) {
	shopID, ok := requireSellerShopID(w, r)
	if !ok {
		return
	}
	pageID := strings.TrimSpace(chi.URLParam(r, "id"))
	if !isValidResourceID(pageID) {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "invalid page id")
		return
	}

	ctx, cancel := h.clients.OutgoingContext(r.Context())
	defer cancel()

	resp, err := h.clients.User.GetSitePage(ctx, &userv1.GetSitePageRequest{
		ShopId: shopID,
		PageId: pageID,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	page := mapSellerSitePage(resp.GetPage())
	if page != nil {
		page.LatestReview = mapSiteReview(resp.GetLatestReview())
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"page": page,
	})
}

func (h *handler) handleSellerUpdateSitePage(w http.ResponseWriter, r *http.Request) {
	shopID, ok := requireSellerShopID(w, r)
	if !ok {
		return
	}
	pageID := strings.TrimSpace(chi.URLParam(r, "id"))
	if !isValidResourceID(pageID) {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "invalid page id")
		return
	}

	var body struct {
		Slug            string          `json:"slug"`
		Title           string          `json:"title"`
		MetaTitle       string          `json:"meta_title"`
		MetaDescription string          `json:"meta_description"`
		OgImageURL      string          `json:"og_image_url"`
		Blocks          json.RawMessage `json:"blocks"`
	}
	if err := httpx.DecodeJSON(r, &body); err != nil {
		httpx.WriteDecodeError(w, r, err)
		return
	}

	blocksJSON := "[]"
	if raw := bytes.TrimSpace(body.Blocks); len(raw) > 0 {
		blocksJSON = string(raw)
	}

	ctx, cancel := h.clients.OutgoingContext(r.Context())
	defer cancel()

	resp, err := h.clients.User.UpdateSitePageDraft(ctx, &userv1.UpdateSitePageDraftRequest{
		ShopId:          shopID,
		PageId:          pageID,
		Slug:            body.Slug,
		Title:           body.Title,
		MetaTitle:       body.MetaTitle,
		MetaDescription: body.MetaDescription,
		OgImageUrl:      body.OgImageURL,
		BlocksJson:      blocksJSON,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"page": mapSellerSitePage(resp.GetPage()),
	})
}

func (h *handler) handleSellerPublishSitePage(w http.ResponseWriter, r *http.Request) {
	shopID, ok := requireSellerShopID(w, r)
	if !ok {
		return
	}
	pageID := strings.TrimSpace(chi.URLParam(r, "id"))
	if !isValidResourceID(pageID) {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "invalid page id")
		return
	}

	ctx, cancel := h.clients.OutgoingContext(r.Context())
	defer cancel()

	resp, err := h.clients.User.PublishSitePage(ctx, &userv1.PublishSitePageRequest{
		ShopId: shopID,
		PageId: pageID,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	page := mapSellerSitePage(resp.GetPage())
	review := mapSiteReview(resp.GetReview())
	if page != nil {
		page.LatestReview = review
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"page":    page,
		"outcome": publishOutcome(resp.GetReview()),
		"review":  review,
	})
}

func (h *handler) handleSellerUnpublishSitePage(w http.ResponseWriter, r *http.Request) {
	shopID, ok := requireSellerShopID(w, r)
	if !ok {
		return
	}
	pageID := strings.TrimSpace(chi.URLParam(r, "id"))
	if !isValidResourceID(pageID) {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "invalid page id")
		return
	}

	ctx, cancel := h.clients.OutgoingContext(r.Context())
	defer cancel()

	resp, err := h.clients.User.UnpublishSitePage(ctx, &userv1.UnpublishSitePageRequest{
		ShopId: shopID,
		PageId: pageID,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"page": mapSellerSitePage(resp.GetPage()),
	})
}

func (h *handler) handleSellerDeleteSitePage(w http.ResponseWriter, r *http.Request) {
	shopID, ok := requireSellerShopID(w, r)
	if !ok {
		return
	}
	pageID := strings.TrimSpace(chi.URLParam(r, "id"))
	if !isValidResourceID(pageID) {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ARGUMENT", "invalid page id")
		return
	}

	ctx, cancel := h.clients.OutgoingContext(r.Context())
	defer cancel()

	resp, err := h.clients.User.DeleteSitePage(ctx, &userv1.DeleteSitePageRequest{
		ShopId: shopID,
		PageId: pageID,
	})
	if err != nil {
		httpx.WriteGRPCError(w, r, err)
		return
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"ok": resp.GetOk(),
	})
}
