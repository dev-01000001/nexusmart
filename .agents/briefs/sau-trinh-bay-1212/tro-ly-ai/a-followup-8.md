# A-8: preview links must not point at the root host (train 4)

Branch: `feat/r2-tro-ly-ai-t4` (from release/r2-t4 = 784df0c4). Do not commit.

## Bug (train 3 walk)
The seller "Hỏi thử" preview (`SiteAssistantWidget mode="preview"` on `/seller/assistant`, ROOT host) renders site-relative
links: product cards (`assistantTypes.ts:586` builds `/products/<slug>`, rendered with Next `<Link>` at
`SiteAssistantWidget.tsx` ~1312), order cards (~1499 `order.href`), and markdown/citation links (`renderAssistantMarkdown`
with `LinkComponent: Link`, ~1188). On the root host these resolve to `nexusmart.localhost/products/...` → 404; Next
prefetch fires the 404s even without a click. Buyer storefront (non-preview) behaviour must stay byte-identical.

## Fix (one rule, one place)
1. Server: `web/src/app/(seller)/seller/assistant/page.tsx` also awaits `loadSellerSiteSummaryServer()`
   (`web/src/features/seller/site/siteServer.ts:292`, never throws) in the existing `Promise.all` and passes
   `previewSiteUrl={site.url}` (absolute URL, "" unless the site is PUBLISHED) → `SellerAssistantClient` →
   `AssistantSettingsTab` → `<SiteAssistantWidget mode="preview" previewSiteUrl=...>`.
2. Pure helper (in `web/src/features/assistant/assistantTypes.ts` or a small new `previewLinks.ts` next to it; no React):
   `resolvePreviewHref(href: string, previewSiteUrl: string): string | null`
   - `previewSiteUrl` must parse as an `http:`/`https:` URL, else treat as "no site".
   - `href` must be site-relative: starts with `/`, not `//`, no backslash; otherwise return `null`.
   - site present → `new URL(href, previewSiteUrl).toString()` (origin of the site, keeps path + query + hash);
     no site → `null`.
3. `SiteAssistantWidget.tsx`, only when `isPreview` (non-preview code paths untouched):
   - one small local component `PreviewLink` with the `AssistantLinkComponent` props shape: resolved href → plain
     `<a href={abs} target="_blank" rel="noopener noreferrer" className=... >children</a>` (plain anchor = no Next prefetch);
     `null` → `<span className=...>children</span>`.
   - use it for product cards, order cards and as `LinkComponent` for `renderAssistantMarkdown` in preview. In the
     product-card case keep the same classes on the span so the card looks the same, just not clickable.
4. Unit tests (in `web/src/features/assistant/assistant.test.mjs` or a new `previewLinks.test.mjs`):
   - published site `http://sai-gon.nexusmart.localhost:43000` + `/products/ao-thun?x=1#y` →
     `http://sai-gon.nexusmart.localhost:43000/products/ao-thun?x=1#y`;
   - trailing slash on the site URL handled; https site kept https;
   - no site (`""`) → `null`; invalid site URL (`javascript:alert(1)`, `ftp://x`, `not a url`) → `null`;
   - unsafe href (`//evil.com/x`, `https://evil.com/x`, `javascript:...`, `/\\evil.com`) → `null` even with a site.
   - If you can render the widget in the existing test harness cheaply, also assert the preview product card is an
     `<a target="_blank" rel="noopener noreferrer">` with the absolute href and that without a site it is not a link;
     otherwise skip (the pure helper is the required test).

## Edit only
`web/src/app/(seller)/seller/assistant/page.tsx`, `web/src/features/seller/assistant/SellerAssistantClient.tsx`,
`web/src/features/seller/assistant/AssistantSettingsTab.tsx`, `web/src/features/assistant/SiteAssistantWidget.tsx`,
`web/src/features/assistant/assistantTypes.ts` or new `web/src/features/assistant/previewLinks.ts`, and the test file.

## Green before reporting (from `web/`)
`npm run lint`, `npm run format:check`, `npx tsc --noEmit`, `npm run test:unit`, `npm run check:data`.
Report diff summary and counts.
