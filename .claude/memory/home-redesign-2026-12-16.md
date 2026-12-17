---
name: home-redesign-2026-12-16
description: "Platform homepage \"/\" redesign (direction A: video+photos, pinned Kho Basic Sai Gon) approved and LIVE on prod since 16/12 11:15 (main 2256d4f1); homepage-only exception in ui-unify contract §5"
metadata:
  node_type: memory
  type: project
  originSessionId: 1504b652-a4b4-406f-a49b-4b0d5e7b14e1
  modified: 2026-12-15T18:32:31.756Z
---

On 2026-12-15/16 the owner said the platform homepage looked ugly next to shopify.com and asked for a redesign ("thiết kế lại tôi xem"). agy built it on branch `feat/home-redesign`; merged to main 16/12 (see below).

- Round 1 (`1ec2e9b1`, brief `.agents/briefs/home-redesign/brief.md`): dark Shopify-style layout. Owner rejected: "ghim cửa hàng nào trước, thiết kế trông chán lắm".
- Owner picked direction **A = real video + photography lead the page**. Pinned shop: Kho Basic Sài Gòn (`HOME_PINNED_SUBDOMAINS` = saigon-basics, sai-gon in `web/src/features/platform/directoryModel.ts`; drop `sai-gon` later); it and hanoi-knit/ha-noi are excluded from home shop lists.
- Pass 1 (`0cf1d6fb`, `brief-v2-A.md`): full-bleed loom video hero (muted autoplay, pause button, 70% scrim) + pinned shop band.
- Pass 2 (`d073f393`, `brief-v2-A-luot2.md`): 4 photo zig-zag feature rows with floating UI cards, seller + CTA photo panels (bg-foreground/75 scrim), studio section deleted. Gates: lint/format/unit 1611, build, make e2e-web 97/97 0 skip, 390/768/1440 checked. Prod (16/12) has sai-gon published + 12 other shops, so bands fill.
- 16/12 ~09:45: the owner approved the page ("ok đạt rồi, ghi tài liệu rồi deploy lên main"). The homepage exception is written to contract §5, web/CLAUDE.md, .claude/rules/frontend.md and the design-system skill. Main had moved to 086c257e (seed-data-v2), so I merged it in (4ea1aa78). The pin was fixed to accept both `saigon-basics` and `sai-gon` (dccc829c; prod was re-seeded to the new subdomains at 09:42). Docs are in 2256d4f1. Gates on the v2-seeded audit stack: unit 1618 and e2e-web 97/97. **main = 2256d4f1, pushed 09:54.**
- First deploy failed at 10:15 (rc=1). `npm ci` silently skipped the optional `lightningcss-linux-x64-musl` (445 packages instead of 446), and the next/font build failed. Since deploy.sh exits before `docker builder prune`, that bad deps layer stayed cached. On top of that, the box's NVMe was saturated by the owner's Mediasoft `io_bench` (5 GB copies), so `docker create` hung.
- How it was fixed: with the owner's approval, the "Domain và dữ liệu shop" session SIGSTOPped all 5 Mediasoft `launch-x10.sh` benchmark lanes (80 processes, see [[prod-down-pending-decision]]). Under the lock I ran `docker builder prune -af`, pre-built `--target deps` (446 packages), then `rm last-handled`. Cron redeployed, and **2256d4f1 is live since 11:15:04, rc=0**. Prod browser check passed at 390 and 1440: pinned saigon-basics, 8+6 shops, video pause works, 0 console errors.
- Follow-ups offered, not done: a `require('lightningcss')` check after `npm ci` in web/Dockerfile; dropping the legacy `sai-gon`/`ha-noi` names from `HOME_PINNED_SUBDOMAINS`/exclusions now that prod uses the new names.

**How to apply:** don't flatten `/` in later unify passes (contract §5). Thesis report screenshots of `/` no longer match prod (owner knows). If a prod web build fails with a missing native module, prune the build cache before retrying (see above).

Local audit stack: the 8 e2e sites hidden as DRAFT were restored to PUBLISHED on 16/12 ~09:55.
