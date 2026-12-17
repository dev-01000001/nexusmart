---
name: home-polish-round
description: "DONE, prod 1c1e8656 since 16/12 15:26. 16/12 owner asked for a Shopify-level UI/UX + motion polish of / and the root-host pages (UI only, no backend); branch feat/home-polish, 3 parallel agy lanes"
metadata:
  node_type: memory
  type: project
  originSessionId: 8a8d68e6-c6ec-4a54-bc6c-cb8f3f09980e
  modified: 2026-12-16T07:03:03.620Z
---

On 2026-12-16 the owner said the homepage redesign ([[home-redesign-2026-12-16]]) was still "chưa đủ". They asked for more Shopify-style UI/UX and effects, using shopify.com/vn/free-trial and /vn/enterprise as references. They answered "chỉ cải thiện UI/UX, cho xịn hơn" and approved the design. **The other pages stay light**: /about, /shops, /help and the auth pages do not get the dark homepage exception.

- Scope is frontend only: no contact-sales form, no new backend, no new npm packages, no gradients. Every stat must come from real data. No Shopify assets or copy.
- Branch is `feat/home-polish`, cut from main 2256d4f1. Briefs are in `.agents/briefs/home-polish/` (contract + A header/mega menu/footer, B homepage, C secondary pages), committed in bc9b8e04.
- Contract decisions:
  - On `/` the header is transparent until scrollY is 16, then turns solid.
  - The hero becomes `-mt-16 min-h-svh`.
  - Shared `.nm-marquee-x/-y/-reverse/-pause` CSS lives in ui.css, owned by lane B.
  - Homepage anchors are #tinh-nang, #kenh-nguoi-ban, #shop-directory and #cau-hoi.
  - The sticky CTA is a GET form to `/register?role=seller&name=`.

- Status 16/12 ~14:40: done and pushed to `feat/home-polish` (fed73008 on top of bc9b8e04). Gates on the local audit stack: lint, format, unit 1632, check:data, make e2e-web 97/97 0 skip, ui-flows platform 5/5, states 23+27 OK, shots at 390/768/1440 with 0 overflow. **Not merged to main and not deployed**, waiting for the owner. Doc updates are already in the commit.
- Review lesson: e2e `linkedSiteHosts` treats any plain-text `<sub>.<rootDomain>` on `/` as a linked shop, so example hosts in homepage copy must be split across spans.

- Follow-up 16/12 afternoon: at 768 the nav overlapped the right-side actions, so desktop nav now starts at lg and the drawer covers below lg (A4). The root-host header never stuck on scroll because `UiScope`'s bare `<div>` wrapped `<header sticky>` (same on main, pre-existing); A5 fixed it with `UiScope className="contents"`. A6 swaps the small-screen CTA to Kênh Người Bán for sellers. All of this is in 1c1e8656, pushed to feat/home-polish (e2e-web 97/97, unit 1632, ui-flows 5/5, states 23+27).
- Review lessons: check sticky elements with getBoundingClientRect after a deep scroll, not only by looking at the top of the page. Check every breakpoint between md and lg (768/1024) with seller and anonymous logins.

- **Deployed:** the owner approved the merge on 16/12 ("ok merge main và deploy đi"). main was fast-forwarded to 1c1e8656 at 15:09. Auto-deploy ran 15:10–15:26:22 with rc=0 and no rollback. Prod checks passed: 21 healthy containers, one webpack hash, root pages and 4 shops return 200, the header stays pinned with mega menus on prod at 1440 and 390, and there were 0 console errors. The owner's `io_bench` was running during the deploy (IO pressure peaked around 35% avg10) and did not break the build.

**How to apply:** this round is closed. Later passes must keep the header pinned (`UiScope className="contents"` in PlatformHeader) and keep the desktop nav starting at lg.
