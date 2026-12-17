---
name: real-browser-testing
description: Owner wants acceptance testing to include driving the app in a real browser, not only e2e suites
metadata:
  type: feedback
---

On 2026-11-24 the owner said: "khi test thì test cả trên trình duyệt thật nhá". Acceptance of any wave must include the manager driving the real web app (Playwright MCP, audit stack web 43000 on the Mac) through the changed flows, on top of `make e2e` and `make e2e-web`.

**Why:** the owner asked for it explicitly; bugs such as the 100-product cap only showed on the real UI.

**How to apply:** for each wave, walk buyer, seller and admin flows touched by the change at 390 and 1440 px, check console errors and network 4xx/5xx, and report what was actually clicked. Related: [[agy-orchestration-autonomy]].

**Shared audit stack, states the data lacks (coordinator approved 2026-12-13):** to see a state no shop is in (fee debt, 0₫ balance, PENDING shop), fake the response in the browser with Playwright `page.route`, abort every non-GET request (count them and report `blocked_writes=0`), and afterwards check the real server state (e.g. `GET /api/shops/me` still `{"shop":null}`). Never create shops or orders for it. `page.route` cannot touch data the page loads server-side: reach the state through a client fetch instead, such as the page's "Làm mới" button or a form flow whose POST is faked. Harness: `.runs/kenh-nguoi-ban/pw.mjs`.
