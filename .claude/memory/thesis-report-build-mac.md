---
name: thesis-report-build-mac
description: How to rebuild the thesis DOCX/PDF on the Mac (no Word); owner decisions for the 15/12 submission round
metadata:
  node_type: memory
  type: project
  originSessionId: 531201bd-d533-462c-9a98-514587112fdc
  modified: 2026-12-15T09:28:08.675Z
---

Thesis report = `bao-cao-do-an/docx/` (python-docx generator; content in `content/ch*.py`, written by agy per CLAUDE.md). Briefs for the 15/12 submission round: `.agents/briefs/hoan-thien-bao-cao/`.

**Build on the Mac (no MS Word):** `build_docx.py --no-word-update` (Word COM path is Windows-only), then update TOC/LOF/LOT and export PDF with LibreOffice.
- LibreOffice's bundled python is killed by macOS (rc=137), so UNO-from-python fails.
- What works: a parameterless Basic macro written into a private LO profile (`user/basic/Standard/Module1.xba`) and run with `soffice --headless "vnd.sun.star.script:Standard.Module1.ExportPdf?language=Basic&location=application"`; `macro:///…(args)` silently does nothing.
- The macro refreshes fields, calls `update()` on every `getDocumentIndexes()` entry twice, then `storeToURL` with `writer_pdf_Export`. Never save the DOCX back through LO.
- LO page counts are only trustworthy if tables carry real `gridCol` widths: LO reads `w:tblGrid`, Word reads `tcW`. python-docx leaves equal `gridCol`s, so every table rendered with equal columns (118 pages instead of 103). `sync_table_grids(doc)` in `docx_helpers.py` (called in `build_docx.py` before save) fixes it since 15/12.
- LO's fontconfig doesn't see macOS system fonts: copy Times New Roman TTFs (and Menlo.ttc) into `<profile>/user/fonts/`, and add a font-replacement pair Consolas→Menlo (`Font/Substitution/FontPairs` in `registrymodifications.xcu`). Keep code-block lines ≤ 78 chars (Menlo is ~9% wider than Consolas).
- Submitted 15/12: commit 724c4181 (local main, docs-only), 103 pages.

**Owner decisions (15/12):** cover GVHD/GVPB/class/dates left as dotted lines to fill by hand; no Lời cam đoan; ~135 pages is fine (no known Khoa limit); keep prod screenshots even though admin overview/reconciliation show 0₫; prod is view-only, so the checkout shot is the 12/12 prod image with the demo email blurred.

**Why:** the owner prints/submits this; Word is not available on this machine.
**How to apply:** reuse the macro approach for any later rebuild; keep screenshots 1440×900 + 2px grey border (1444×904 JPG). Related: [[real-browser-testing]], [[mac-idle-sleep-breaks-gates]].
