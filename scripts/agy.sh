#!/usr/bin/env bash
# Coder agent cho repo này. Chỉ dùng model Gemini mới nhất, mức suy nghĩ cao nhất: đổi một chỗ ở đây khi `agy models` có Gemini mới hơn.
# Mỗi phiên agy có một codebase-memory tự index lại khi file đổi; nhiều phiên song song cùng index bằng mọi nhân làm load > 100.
export CBM_WORKERS=1
# Máy ít RAM: 2026-11-24 bốn agent cùng build làm OOM killer giết dịch vụ khác. Giới hạn build song song và nhận bị giết trước.
export GOFLAGS="${GOFLAGS:--p=2}" CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-2}"
export PATH="$HOME/.gemini/bin:$HOME/.local/bin:$HOME/go/bin:$HOME/.cargo/bin:$PATH"
# choom (OOM score) chỉ có trên Linux; Mac (máy chính từ 10/12/2026) chạy thẳng.
if command -v choom >/dev/null; then exec choom -n 500 -- agy --dangerously-skip-permissions --model gemini-4-neon-xhigh "$@"; fi
exec agy --dangerously-skip-permissions --model gemini-4-neon-xhigh "$@"
