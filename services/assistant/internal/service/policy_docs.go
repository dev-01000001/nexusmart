package service

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"regexp"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/nexusmart/core/services/assistant/internal/policy"
	"github.com/nexusmart/core/services/assistant/internal/store"
)

const (
	maxPolicySlugBytes  = 80
	maxPolicyTitleRunes = 200
	maxPolicyBodyRunes  = 100000
)

var policySlugPattern = regexp.MustCompile(`^[a-z0-9]+(?:-[a-z0-9]+)*$`)

type ragReloadTimestampProvider interface {
	ReloadedAt() time.Time
}

// PolicyDocRecord is the admin-facing view of a persisted or builtin policy document (UC-AI11, L5).
type PolicyDocRecord struct {
	Slug         string
	Title        string
	BodyMarkdown string
	UpdatedBy    string
	CreatedAt    time.Time
	UpdatedAt    time.Time
	Source       string // "builtin" | "builtin_overridden" | "custom"
}

// AdminListPolicyDocsResult holds persisted policy documents and the last RAG reload time.
type AdminListPolicyDocsResult struct {
	Docs          []PolicyDocRecord
	RAGReloadedAt time.Time
}

// AdminUpsertPolicyDocRequest carries admin edits to a policy Markdown document.
type AdminUpsertPolicyDocRequest struct {
	Slug         string
	Title        string
	BodyMarkdown string
}

// AdminUpsertPolicyDocResult describes the saved document and immediate RAG reload outcome.
type AdminUpsertPolicyDocResult struct {
	Doc         PolicyDocRecord
	Created     bool
	RAGReloaded bool
}

// AdminDeletePolicyDocResult describes deletion and immediate RAG reload outcome.
type AdminDeletePolicyDocResult struct {
	OK          bool
	RAGReloaded bool
}

// NewStorePolicyDBLoader adapts store.Store.ListPolicyDocs to policy.DBDocLoader
// so RAG merges DB-managed policy docs over embedded/disk files (DB wins by slug).
func NewStorePolicyDBLoader(st store.Store) policy.DBDocLoader {
	if st == nil {
		return nil
	}
	return func(ctx context.Context) ([]policy.PolicyDocument, error) {
		rows, err := st.ListPolicyDocs(ctx)
		if err != nil {
			return nil, err
		}
		out := make([]policy.PolicyDocument, 0, len(rows))
		for _, row := range rows {
			out = append(out, policy.PolicyDocument{
				Slug:         row.Slug,
				Title:        row.Title,
				BodyMarkdown: row.BodyMarkdown,
			})
		}
		return out, nil
	}
}

func validatePolicySlug(raw string) (string, error) {
	slug := strings.TrimSpace(raw)
	if len(slug) == 0 || len(slug) > maxPolicySlugBytes || !policySlugPattern.MatchString(slug) {
		return "", newDomainErr(
			ErrInvalidArgument,
			"INVALID_POLICY_SLUG",
			"Định danh tài liệu chính sách không hợp lệ (chỉ gồm chữ thường không dấu, số và dấu gạch ngang).",
			0,
		)
	}
	return slug, nil
}

func (s *Service) builtinPolicyDocsMap() map[string]policy.PolicyDocument {
	docs, err := policy.BuiltinPolicyDocs(s.cfg.PoliciesDir)
	if err != nil {
		return nil
	}
	out := make(map[string]policy.PolicyDocument, len(docs))
	for _, d := range docs {
		out[d.Slug] = d
	}
	return out
}

// AdminListPolicyDocs returns all effective policy documents sorted by slug:
// embedded/disk builtin docs ("builtin"), DB overrides of builtins ("builtin_overridden"),
// and DB-only custom docs ("custom"), plus the last RAG reload timestamp (L5).
func (s *Service) AdminListPolicyDocs(ctx context.Context) (*AdminListPolicyDocsResult, error) {
	res := &AdminListPolicyDocsResult{
		Docs: []PolicyDocRecord{},
	}
	if p, ok := s.policies.(ragReloadTimestampProvider); ok {
		res.RAGReloadedAt = p.ReloadedAt()
	}

	builtins := s.builtinPolicyDocsMap()
	bySlug := make(map[string]PolicyDocRecord, len(builtins))
	for slug, bd := range builtins {
		bySlug[slug] = PolicyDocRecord{
			Slug:         bd.Slug,
			Title:        bd.Title,
			BodyMarkdown: bd.BodyMarkdown,
			Source:       "builtin",
		}
	}

	if s.store != nil {
		rows, err := s.store.ListPolicyDocs(ctx)
		if err != nil {
			return nil, fmt.Errorf("list policy docs: %w", err)
		}
		for _, row := range rows {
			rec := toPolicyDocRecord(row)
			if _, isBuiltin := builtins[row.Slug]; isBuiltin {
				rec.Source = "builtin_overridden"
			} else {
				rec.Source = "custom"
			}
			bySlug[row.Slug] = rec
		}
	}

	res.Docs = make([]PolicyDocRecord, 0, len(bySlug))
	for _, rec := range bySlug {
		res.Docs = append(res.Docs, rec)
	}
	sort.Slice(res.Docs, func(i, j int) bool {
		return res.Docs[i].Slug < res.Docs[j].Slug
	})
	return res, nil
}

// AdminUpsertPolicyDoc validates size and guardrail safety, saves a policy document to DB,
// and immediately reloads the RAG index so changes take effect without restart (UC-AI11).
func (s *Service) AdminUpsertPolicyDoc(ctx context.Context, actorID string, req AdminUpsertPolicyDocRequest) (*AdminUpsertPolicyDocResult, error) {
	slug, err := validatePolicySlug(req.Slug)
	if err != nil {
		return nil, err
	}
	title := strings.TrimSpace(req.Title)
	titleRunes := utf8.RuneCountInString(title)
	if titleRunes == 0 || titleRunes > maxPolicyTitleRunes {
		return nil, newDomainErr(
			ErrInvalidArgument,
			"INVALID_ARGUMENT",
			"Tiêu đề tài liệu chính sách phải từ 1 đến 200 ký tự.",
			0,
		)
	}
	body := strings.TrimSpace(req.BodyMarkdown)
	bodyRunes := utf8.RuneCountInString(body)
	if bodyRunes == 0 {
		return nil, newDomainErr(
			ErrInvalidArgument,
			"INVALID_ARGUMENT",
			"Nội dung tài liệu chính sách không được để trống.",
			0,
		)
	}
	if bodyRunes > maxPolicyBodyRunes {
		return nil, newDomainErr(
			ErrInvalidArgument,
			"POLICY_BODY_TOO_LARGE",
			"Nội dung tài liệu chính sách vượt quá giới hạn cho phép.",
			0,
		)
	}

	if err := s.checkPolicyDocGuardrail(ctx, slug, title, body); err != nil {
		return nil, err
	}

	if s.store == nil {
		return nil, errors.New("assistant store is not configured")
	}

	now := s.now().UTC()
	saved, created, err := s.store.UpsertPolicyDoc(ctx, store.PolicyDoc{
		Slug:         slug,
		Title:        title,
		BodyMarkdown: body,
		UpdatedBy:    strings.TrimSpace(actorID),
		CreatedAt:    now,
		UpdatedAt:    now,
	})
	if err != nil {
		return nil, fmt.Errorf("upsert policy doc: %w", err)
	}

	reloaded := s.reloadPolicyRAGNow(ctx, "upsert", slug)
	rec := toPolicyDocRecord(saved)
	builtins := s.builtinPolicyDocsMap()
	if _, isBuiltin := builtins[slug]; isBuiltin {
		rec.Source = "builtin_overridden"
	} else {
		rec.Source = "custom"
	}
	return &AdminUpsertPolicyDocResult{
		Doc:         rec,
		Created:     created,
		RAGReloaded: reloaded,
	}, nil
}

// AdminDeletePolicyDoc deletes a DB-managed policy document by slug and immediately reloads RAG (UC-AI11, L5).
// Deleting a DB override of a builtin doc reverts RAG to the embedded doc.
// Attempting to delete an un-overridden builtin doc returns ErrFailedPrecondition.
func (s *Service) AdminDeletePolicyDoc(ctx context.Context, slug string) (*AdminDeletePolicyDocResult, error) {
	cleanSlug, err := validatePolicySlug(slug)
	if err != nil {
		return nil, err
	}
	builtins := s.builtinPolicyDocsMap()
	_, isBuiltin := builtins[cleanSlug]
	if s.store == nil {
		if isBuiltin {
			return nil, newDomainErr(ErrFailedPrecondition, "CANNOT_DELETE_BUILTIN_POLICY", "Không thể xóa tài liệu chính sách gốc của nền tảng.", 0)
		}
		return nil, newDomainErr(ErrNotFound, "POLICY_DOC_NOT_FOUND", "Không tìm thấy tài liệu chính sách.", 0)
	}
	if err := s.store.DeletePolicyDoc(ctx, cleanSlug); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			if isBuiltin {
				return nil, newDomainErr(ErrFailedPrecondition, "CANNOT_DELETE_BUILTIN_POLICY", "Không thể xóa tài liệu chính sách gốc của nền tảng.", 0)
			}
			return nil, newDomainErr(ErrNotFound, "POLICY_DOC_NOT_FOUND", "Không tìm thấy tài liệu chính sách.", 0)
		}
		return nil, fmt.Errorf("delete policy doc: %w", err)
	}

	reloaded := s.reloadPolicyRAGNow(ctx, "delete", cleanSlug)
	return &AdminDeletePolicyDocResult{
		OK:          true,
		RAGReloaded: reloaded,
	}, nil
}

func (s *Service) checkPolicyDocGuardrail(ctx context.Context, slug, title, body string) error {
	if s.guardrail == nil {
		return nil
	}
	if _, redacted := s.guardrail.FilterOutput(title); redacted {
		s.metrics.IncGuardrailBlock("secret_leak", "policy_doc")
		s.logger.WarnContext(ctx, "blocked policy doc upsert containing sensitive secret/marker in title",
			slog.String("slug", slug),
		)
		return newDomainErr(
			ErrInvalidArgument,
			"INVALID_ARGUMENT",
			"Tiêu đề tài liệu chính sách chứa thông tin nhạy cảm hoặc ký hiệu hệ thống không được phép.",
			0,
		)
	}
	if _, redacted := s.guardrail.FilterOutput(body); redacted {
		s.metrics.IncGuardrailBlock("secret_leak", "policy_doc")
		s.logger.WarnContext(ctx, "blocked policy doc upsert containing sensitive secret/marker in body",
			slog.String("slug", slug),
		)
		return newDomainErr(
			ErrInvalidArgument,
			"INVALID_ARGUMENT",
			"Nội dung tài liệu chính sách chứa thông tin nhạy cảm hoặc ký hiệu hệ thống không được phép.",
			0,
		)
	}
	if titleRes := s.guardrail.SanitizeUntrustedData("policy_doc", title); titleRes.InjectionFound {
		cat := titleRes.Category
		if cat == "" {
			cat = "indirect_injection"
		}
		s.metrics.IncGuardrailBlock(cat, "policy_doc")
		s.logger.WarnContext(ctx, "blocked policy doc upsert failing guardrail in title",
			slog.String("slug", slug),
			slog.String("category", cat),
		)
		return newDomainErr(
			ErrInvalidArgument,
			"INVALID_ARGUMENT",
			"Tiêu đề tài liệu chính sách chứa mẫu can thiệp hệ thống hoặc nội dung bị cấm.",
			0,
		)
	}
	if bodyRes := s.guardrail.SanitizeUntrustedData("policy_doc", body); bodyRes.InjectionFound {
		cat := bodyRes.Category
		if cat == "" {
			cat = "indirect_injection"
		}
		s.metrics.IncGuardrailBlock(cat, "policy_doc")
		s.logger.WarnContext(ctx, "blocked policy doc upsert failing guardrail in body",
			slog.String("slug", slug),
			slog.String("category", cat),
		)
		return newDomainErr(
			ErrInvalidArgument,
			"INVALID_ARGUMENT",
			"Nội dung tài liệu chính sách chứa mẫu can thiệp hệ thống hoặc nội dung bị cấm.",
			0,
		)
	}
	return nil
}

func (s *Service) reloadPolicyRAGNow(ctx context.Context, op, slug string) bool {
	if s.policies == nil {
		return false
	}
	if err := s.policies.Reload(ctx); err != nil {
		s.metrics.IncPolicyReload("error")
		s.logger.WarnContext(ctx, "immediate policy RAG reload failed; keeping previous index",
			slog.String("op", op),
			slog.String("slug", slug),
			slog.String("error", err.Error()),
		)
		return false
	}
	s.metrics.IncPolicyReload("ok")
	s.logger.InfoContext(ctx, "policy RAG index reloaded immediately after admin policy change",
		slog.String("op", op),
		slog.String("slug", slug),
	)
	return true
}

func toPolicyDocRecord(d store.PolicyDoc) PolicyDocRecord {
	return PolicyDocRecord{
		Slug:         d.Slug,
		Title:        d.Title,
		BodyMarkdown: d.BodyMarkdown,
		UpdatedBy:    d.UpdatedBy,
		CreatedAt:    d.CreatedAt,
		UpdatedAt:    d.UpdatedAt,
	}
}
