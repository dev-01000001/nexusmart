---
name: seed-data-v2-round
description: "Seed data v2 (16/12): 24 shops on \"viet-english\" subdomains, 900 products, Pixabay images; merged to main 086c257e, deployed and seeded on prod 16/12 09:39–09:42"
metadata:
  node_type: memory
  type: project
  originSessionId: 8f834658-5464-4c15-9f1c-4cd8b542b66f
  modified: 2026-12-16T02:53:34.600Z
---

Owner asked 16/12/2026 for nicer shop domains + richer data. Choices: Vietnamese+English subdomains (bach-dang → bachdang-cotton, sai-gon → saigon-basics, ha-noi → hanoi-knit…; full map in `.agents/briefs/seed-data-v2/contract.md`), 14 renamed + 10 new shops, 900 products / 2,986 SKUs, 2,483 Pixabay images (key `PIXABAY_API_KEY` in main repo `.env`, never print it).

Done 16/12: main fast-forwarded to 086c257e (owner approved), auto-deployed 09:39 rc=0, prod seeded 09:39:54–09:42:10 exit 0 with `~/nexusmart-prod/seed-prod-1612.sh <sha>` (holds deploy lock, DB backup in `~/nexusmart-prod-backups/pre-seed-1612/`, notification SMTP → mailpit via env override only during the run, then back to Resend; 0 real-user mails in the window). Image cache for prod re-seeds: `~/nexusmart-prod/seed-cache/images` (prod seed skips shops with missing images). Seller passwords: `~/nexusmart-prod/demo-accounts/demo-accounts.json` (24 accounts, 0600).

Known gaps: bookstore uses generic book photos; `fetch-images.mjs` can't encode WebP on this Mac (Homebrew ffmpeg lacks libwebp); thesis links to `bach-dang.nexusmartai.store` now 404. [[home-redesign-2026-12-16]] pinned `sai-gon`/excluded `ha-noi`; that session was told (16/12) to accept the new subdomains and rebase on 086c257e.

**Why:** a re-seed of prod needs the same mail-window + lock procedure, otherwise new sellers wait forever for OTP mail sent through Resend to `.invalid` addresses.
**How to apply:** for any future prod seed, reuse `seed-prod-1612.sh` (pass the deployed sha), and grep for old subdomains before merging branches that predate 086c257e.
