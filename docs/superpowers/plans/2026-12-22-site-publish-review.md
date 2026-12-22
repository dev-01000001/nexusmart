# Site publish review: implementation plan

> **For agentic workers:** execute with superpowers:executing-plans, inline in one session. CLAUDE.md forbids Claude subagents. The owner allowed Claude Code to write product code for this round only (22/12/2026). Steps use checkbox syntax.

**Goal:** Storefront content goes live only after passing a rule set that admins configure.

**Architecture:** `user` owns rules, review requests and decisions. Publish, rollback and page publish all call one evaluator inside their transaction; it returns auto, review or block. A review stores a snapshot, and approval publishes that snapshot through the same function as auto-publish.

**Tech Stack:** Go 1.22 modules, pgx, sqlc 1.27, buf, NATS outbox, Next.js 15, shadcn/ui.

**Spec:** `docs/superpowers/specs/2026-12-22-site-publish-review-design.md`

## Global constraints

- Work on `main`, commit with explicit paths, English messages, no AI attribution lines. Do not push.
- Migration `0023_site_publish_reviews.sql`, forward-only. `site_versions` stays immutable.
- Lock order: shop, site, page or review. No gRPC call while a transaction is open.
- Reuse error code `BANNED_CONTENT` (`InvalidArgument`), already used by product. This replaces `SITE_CONTENT_BLOCKED` in the spec.
- UI copy follows `.agents/briefs/thuat-ngu-chuan/glossary.md`.
- Defaults: KEYWORD on/1, FIRST_PUBLISH on/1, PAST_VIOLATION on/2/90 days, ALL off/1.

## Review focus

1. Seller edits the draft while a review waits: approval publishes the snapshot and leaves the new draft alone (Task 3).
2. Two admins approve at the same moment: exactly one version is created (Task 3, Postgres).
3. Seller hides or deletes a page that has a pending review: the review is cancelled, so approval cannot bring it back (Task 3).
4. Seller changes the subdomain or a live page slug to a banned word: the save is refused (Task 3).
5. A rejected request followed by a successful publish: the seller no longer sees the old rejection (Task 3).

### Task 1: Shared pieces

**Files:** `pkg/common/moderation/rule_cache.go` + test; `pkg/common/auth/{auth.go,capabilities.json,capabilities.go}` + test; `services/user/internal/site/text.go` + test.

**Produces**
- `moderation.NewRuleCache(fetch func(context.Context) ([]Rule, error), ttl, retry time.Duration) *RuleCache`, `(*RuleCache).Rules(ctx) ([]CompiledRule, error)`: serves stale rules when a refresh fails; returns the error when it never loaded.
- `site.TextField{Path, Text string}`, `site.ExtractTexts(raw []byte) ([]TextField, error)`: every string leaf except IDs, enums, colours and image URLs. Unknown keys are scanned.
- `auth.CapSitesReview` = `sites.review`, `auth.CapSitesPublishRulesWrite` = `sites.publish_rules.write`.
- `user-service` allowed on `ListBannedKeywords`.

- [ ] Tests: cache hit, stale on error, cold error; a banned word placed in each `ConfigV2` text field and each page block is extracted; colours, IDs and image URLs are not.
- [ ] Implement, run `go test -race`, commit.

### Task 2: Data and proto

**Files:** `services/user/migrations/0023_site_publish_reviews.sql`, `services/user/queries/site_reviews.sql`, `sqlc generate`; `proto/nexusmart/user/v1/user.proto`, `make proto`.

**Produces:** tables from spec section 6; RPCs `ListSitePublishReviews`, `GetSitePublishReview`, `DecideSitePublishReview`, `CancelSitePublishReview`, `ListSitePublishRules`, `UpdateSitePublishRules`; `review` on the three publish responses; `latest_review` on `Site` and `SitePage` (seller reads only, never public).

- [ ] Write, generate, build every Go module, commit.

### Task 3: Evaluator, publish paths, decisions

**Files:** `services/user/internal/service/site_reviews.go` (new); `sites.go`, `site_pages.go`, `events/publisher.go`; tests `site_reviews_test.go`, `site_reviews_pg_test.go`; `memStore` in `server_test.go`.

- [ ] Tests, one per acceptance item 1–7 of the spec plus the five review-focus lines.
- [ ] Extract the `PublishSite` transaction body, including Cloudflare cleanup, into a function shared with approval.
- [ ] Implement; run unit tests, then the Postgres tests and grep the output for "skipping"; commit.

### Task 4: Wiring

**Files:** `services/user/cmd/user/main.go`, `internal/config`, keyword fetcher, `docker-compose.yml`, `.env.example`, `deploy/helm/user`, `deploy/k3s`.

- [ ] `user` signs as `user-service` (`SERVICE_JWT_PRIVATE_KEY`) and reads keywords from `PRODUCT_GRPC_ADDR`. Missing key stops start-up, like the other services.
- [ ] Build, `helm lint`, commit.

### Task 5: Gateway and notification

**Files:** `services/gateway/internal/router/{router.go,handlers_site.go,handlers_site_pages.go,handlers_site_reviews.go}` + tests; `services/notification/internal/service/notification.go` + test; `docs/contracts.md`.

- [ ] Routes from spec section 7, `outcome` field, capability checks, one in-app message and one email per final decision. Commit.

### Task 6: Seller web

**Files:** `web/src/features/seller/site/*`, page editor, BFF routes for cancel, `gateway-types.ts`.

- [ ] Pending and rejected banners, withdraw button, correct toast, blocked-term message. Unit tests for the state helper. Commit.

### Task 7: Admin web

**Files:** `web/src/features/admin/sites/*`, `web/src/app/(admin)/admin/sites/*`, BFF routes, `admin-rbac.ts`, admin layout badge.

- [ ] Tabs "Chờ duyệt" and "Quy tắc duyệt", detail page with live and pending previews side by side, reasons, decide buttons, warning when fewer than two reviewers exist. Commit.

### Task 8: Existing flows and gates

**Files:** `tools/seed`, `tests/e2e`, `tests/e2e-web`, `tests/ui-flows`.

- [ ] Add the admin approval step where a new site publishes; add an e2e for the full review path.
- [ ] `make lint`, `make test`, `make test-db`, `make e2e`, `make e2e-web`, then walk the flow in a real browser. Commit.
