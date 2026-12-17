---
name: agy-orchestration-autonomy
description: "In nexusmart Claude is the orchestrator and starts agy sessions / spawns agy agents on its own, without asking first; user keeps agy logged in"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 1863d542-6405-494d-8b94-40a7adec1e24
  modified: 2026-11-22T08:38:09.582Z
---

Trong nexusmart, Claude Code là orchestrator. Người dùng đã đăng nhập sẵn agy và cho phép tự gọi phiên, spawn agent agy (kể cả nhiều phiên song song) mà không cần hỏi trước.

**Why:** người dùng gọi đây là "luật bất thành văn" (2026-11-22): họ dựng sẵn skill, plugin, knowledge để Claude điều phối agy.

**How to apply:** giao việc thẳng qua `./scripts/agy.sh`, không xin phép từng lần. Vẫn hỏi trước với việc khó đảo ngược hoặc đổi chính sách (push, xoá volume). Model: chỉ Gemini mới nhất, ghi ở CLAUDE.md mục "Model của agy".
