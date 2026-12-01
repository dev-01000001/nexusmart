# W2-C-be — Trang nội dung (`services/user`), giai đoạn P2

Luật chung BẮT BUỘC: `.agents/briefs/shopify-e2e/w2-be-common.md`. Hợp đồng: `.runs/shopify-e2e/wave2-contract-v2.md` §1.2 (slug hệ thống + slug
cấm), §2.1, §2.4, §2.5 (9 dòng user), §3.3, §3.4 (dòng `site_pages`), §4.3 (để hiểu DTO), §5.4 mục 1 (5 loại khối an toàn), §7.1 (dòng user), §9.1
câu 2.

Service: `services/user` (đọc `internal/service/sites.go` — `GetSiteByHost` ~`:104` cho mẫu RPC công khai theo host, `resolveSiteShopID`, kiểm shop/
site SUSPENDED, ghi `audit_logs`; `internal/site/validate.go` — `validateText` ~`:1043`, `ValidateImageURL` ~`:404`, `isDisallowedImageHost` ~`:475`;
`internal/db/migrate.go`).

Không cần cầu nối: `services/user/sqlc.yaml` có `emit_interface: true` ⇒ sau `sqlc generate`, `db.Querier`/`db.Store` tự có method mới và
`s.store` gọi được thẳng (fake trong `unify_sites_test.go:564` nhúng `db.Querier` nên vẫn build). Method RPC mới đặt trên `service.Server` ở file mới,
dùng thẳng field private của nó. Không dùng type assertion.

## Phạm vi P2 (KHÔNG làm ở P2)
- KHÔNG đụng `ConfigV2.navigation`/`seo`, `ApplyTemplateToConfig`, `schema_v2.go`, `validate.go` (file có sẵn) — để P3.
- Hàm kiểm khối trang + kiểm sở hữu `/media/shops/<own_shop_id>/` viết trong FILE MỚI ở `internal/site/` (vd `page_blocks.go`), gọi lại
  `validateText`/`ValidateImageURL` có sẵn (cùng package, không sửa chúng).

## Việc
1. `services/user/migrations/0014_site_pages.sql` đúng §3.3.
2. `services/user/queries/site_pages.sql` (nếu `user` dùng sqlc cho bảng site; nếu `sites.go` dùng pgx tay thì theo đúng cách đó trong file mới).
3. 9 RPC trên server struct (file mới), vòng đời §3.3: Create (DRAFT), UpdateDraft (chỉ `draft_*`; cấm đổi slug trang hệ thống), Publish (validate lại
   `draft_*`, copy sang `published_*`, `published_by`, `published_at`, `audit_logs site_page.publish`), Unpublish (→ HIDDEN, audit), Delete (cấm trang
   hệ thống → `SITE_PAGE_SYSTEM_PROTECTED`), List/Get cho seller (`resolveSiteShopID` với `sites.read`), 2 RPC công khai theo host chỉ đọc
   `published_*` khi trang PUBLISHED + site PUBLISHED + shop ACTIVE (không tin claims), danh sách công khai `blocks_json` rỗng.
   - Slug: regex + 1..80, slug cấm §1.2 → `SITE_PAGE_RESERVED_SLUG`, trùng (không phân biệt hoa thường) → `SITE_PAGE_SLUG_TAKEN`; slug `about`/`policies`
     tự đặt `is_system = true`. Trần 30 trang/site → `SITE_PAGE_LIMIT_EXCEEDED`. Shop/site bị khóa → `SHOP_SUSPENDED`/`SITE_SUSPENDED`.
   - `has_unpublished_changes` = PUBLISHED và `draft_*` ≠ `published_*`.
   - Khối §5.4 mục 1: 5 type (`heading`, `paragraph`, `list`, `image`, `faq`), ≤ 40 khối, ≤ 64 KiB trước khi decode, depth ≤ 6, cấm key trùng, cấm
     field lạ, mọi chuỗi qua `validateText`, ảnh qua `ValidateImageURL` + sở hữu `/media/shops/<own_shop_id>/` (chặn `.svg`, `javascript:`,
     `169.254.169.254`, host nội bộ). `og_image_url` cùng luật.
4. Test: unit (từng loại khối + các ca chặn ở §7.1 dòng user, slug cấm, trang hệ thống) + PG `TestPG_W2SitePages*` (Create → Publish → UpdateDraft →
   công khai vẫn trả `published_*`, `has_unpublished_changes = true`; Unpublish → công khai NotFound; trần 30; IDOR shop khác).
