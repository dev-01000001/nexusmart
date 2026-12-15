#!/usr/bin/env bash
# Contact sheet for picking Pixabay images without blowing the agy inline-media budget (24 MB per session).
# Usage: .agents/briefs/seed-data-v2/sheet.sh <out.jpg> <pixabay id>...   (up to 12 ids; previews must already be
# cached by `node tools/seed/pixabay-search.mjs search|show`). Output: 4x3 grid of 240 px tiles in reading order.
set -euo pipefail
out=$1; shift
[ "$#" -ge 1 ] && [ "$#" -le 12 ] || { echo "need 1..12 ids" >&2; exit 2; }
root=$(cd "$(dirname "$0")/../../.." && pwd)
dir="$root/tools/seed/.cache/pixabay-preview"
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
i=0
for id in "$@"; do
  src="$dir/$id.jpg"
  [ -f "$src" ] || { echo "missing preview $src (run pixabay-search.mjs show $id)" >&2; exit 1; }
  ffmpeg -loglevel error -y -i "$src" -vf "scale=240:240:force_original_aspect_ratio=decrease,pad=240:240:(ow-iw)/2:(oh-ih)/2:white" "$tmp/$(printf %02d "$i").png"
  i=$((i + 1))
done
while [ "$i" -lt 12 ]; do # pad so the tile filter always gets a full grid
  ffmpeg -loglevel error -y -f lavfi -i color=white:s=240x240 -frames:v 1 "$tmp/$(printf %02d "$i").png"
  i=$((i + 1))
done
ffmpeg -loglevel error -y -framerate 1 -i "$tmp/%02d.png" -vf "tile=4x3:padding=4:color=white" -frames:v 1 -q:v 7 "$out"
echo "$out $(du -k "$out" | cut -f1) KB — reading order (row by row):"; n=1; for id in "$@"; do echo "  $n: $id"; n=$((n + 1)); done
