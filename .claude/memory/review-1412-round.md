---
name: review-1412-round
description: "15/12 review + guardrail/PRE-01 hardening → v1.0.2 = 1a00d288 (code 593ec39a), on prod since 15/12 14:08; main 06424c5d (docs); known issues and open owner decisions listed"
metadata:
  node_type: memory
  type: project
  originSessionId: 9d0ef384-a899-4a04-b29f-906dc00378c5
  modified: 2026-12-15T06:55:54.526Z
---

On 2026-12-15 the owner asked for a review of recent changes (`0337f1c2..8e19863c`) and for the leftovers to be fixed. That produced `release/review-1412`, a v1.0.2 candidate.
- Its code was `d1ffc4d4`, docs `b7c90310`.
- Security passes S1–S6 ran; S5 and S6 found no P0/P1.

**Hardening round (owner asked the same day: "mở vòng làm cứng bộ lọc Trợ lý AI và sửa PRE-01", stacked into v1.0.2)**
- Branch `fix/hardening-1512`; its worktree was removed 15/12, along with all old worktrees: only the main checkout remains. Briefs are in `.agents/briefs/hardening-1512/`; reports and the TRIAGE file are in `.runs/hardening-1512/`.
- Commits:
  - `d67fb3af` PRE-01: order sends the maker on every return refund leg; payment stores `requested_by` from service callers for the 24h F11 sum and never gates on it.
  - `32da3ebb` S6-01..10: `guardrail.StripInvisible` is the single normalizer.
  - `a577d864` and `593ec39a`: fixes from the independent review.
  - `1a00d288`: docs.
- Review loop: R found 2 P1 (R-01, R-02). R2 found 1 P1 (R2-01), which the G2 fix itself introduced: `FilterOutput` un-redacted. It was replaced by a span union of the raw and stripped passes. R3 found 0 P0/P1, so the loop stopped.
- Known issues, listed in RELEASE_NOTES:
  - R3-01 (P2): the stream redactor's lead-in check misses `ORDER_DATABASE_URL:`, because `database_url` sits in `secretKeyExact`.
  - R3-02 (form feed), R3-03 (allocation per call), R-04, R-07.
  - Shop policy text is now redacted in place. A prod check found 0 of 158 policy strings matching.
- Gates on `593ec39a`, all green:
  - g2b: test-db 11/11 with 0 skips; e2e 481 PASS plus 1 manual SKIP; e2e-web 97/97.
  - `make lint` and `make test` pass (122 Go packages, 399 Rust tests).
  - ui-flows 90/90; eval 109/109 with injection 51/51; browser walks 28/28 and 24/24.

**Release**
- The owner said "check, đưa hết code về main rồi deploy bản mới nhất". On 15/12 at 13:54 I pushed `main` 8e19863c→1a00d288 as a fast-forward of 23 commits.
- `release/review-1412` was fast-forwarded to the same commit.
- **Deployed:** prod finished at 14:08:32 with rc=0 and no rollback. All containers are healthy, the user `0021` migration is applied, the sites return 200, and the first 3 minutes of logs had no errors.
- Afterwards agy marked v1.0.2 as released in RELEASE_NOTES and `loi.md`, as commit `59afbc56`. It is docs-only, so prod skipped it.
- Tag `v1.0.2` is an annotated tag on `59afbc56` that names the deployed code `1a00d288`. It follows the v1.0.0 and v1.0.1 tags; there are no GitHub releases.
- Only one migration was in the range: user `0021`, a nullable column.
- **Branches, settled 15/12** (owner: "đưa hết về main đi"):
  - The docs-only `feat/r2-on-dinh-dong-goi` and `feat/r2-cau-chu-t3` were merged into main as `06424c5d`. Prod skipped the deploy because only docs changed.
  - The other unmerged refs are already in main by content, or are superseded:
    - `fix/walkthrough-1212`: content is in `b84650e2`.
    - `fix/review-1412`: its tree equals `6702fdfd`.
    - `deploy/sec-2026-11-30` and `fix/next-middleware-body-race`: 0 patches that main lacks.
    - `wip/t27-r1`: the rejected first round of T27. The accepted T27 has been on prod since 13/12 (`7742bf7c`).
    - `backup/phase-0b-pre-split`: a backup taken before phase-0b was unified into main.
  - Owner said "xoá mấy nhánh cũ đó đi", so on 15/12 all 6 were deleted from origin. The 5 local copies and the `nexusmart-rv1412-fix` worktree went too. Tips are in `.runs/hardening-1512/deleted-branches-1512.{txt,bundle}`, a verified 206 MB bundle. Every remaining remote branch is merged into main.
  - Owner then asked to delete the merged branches too. 45 local and 50 remote were deleted. The repo now has only `main` and the tags `v1.0.0`, `v1.0.1`, `v1.0.2`. The lists are in `.runs/hardening-1512/deleted-{local,remote}-branches-1512.txt`.

**Open owner decisions:**
- R4-ai-03: whether PII may be sent to the LLM.
- Keep the React `postinstall` patch, or move to Next 16.
- The live-model eval (about 0.83 USD on the prod key).
- Earlier open questions: deadline/deliverables, the grader's machine, GHCR.

**How to apply:**
- `~/nm-snap` has been empty since 15/12, when the owner had every snapshot and all obs containers and volumes deleted. The audit stack still runs, but its postgres and otel bind-mount files from the deleted `h1512-g2b`. If Docker or the Mac restarts, they will not start again. Recover with `snap-gate.sh <sha> <tag> up`, which recreates the stack from a new snapshot.
- Run gates under caffeinate; see [[mac-idle-sleep-breaks-gates]].
- Docker Desktop was quit by hand once (12:50 on 15/12). If the docker socket is missing, start it with `open -a Docker`.
- Write the deploy SHA as `"${H}:refs/..."` in zsh; `$H:r` triggers a modifier. See [[zsh-no-word-split]].
