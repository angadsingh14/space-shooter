#!/bin/bash
# Rebuild runtime textures from the original assets. Requires cwebp and ffmpeg.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p assets/fast
for source in assets/*.jpg assets/*.png; do
  name=$(basename "$source")
  cwebp -quiet -q 86 -m 5 "$source" -o "assets/fast/${name%.*}.webp"
done
# Keep this order aligned with the modules array in index.html.
inputs=()
for key in reactor hull wing magnet shield drive cache power arc; do
  inputs+=(-i "assets/modules/$key.jpg")
done
sheet=$(mktemp)
trap 'unlink "$sheet"' EXIT
ffmpeg -y -loglevel error "${inputs[@]}" -filter_complex \
  'xstack=inputs=9:layout=0_0|502_0|1004_0|0_306|502_306|1004_306|0_612|502_612|1004_612,scale=1152:702:flags=lanczos' \
  -frames:v 1 -f image2pipe -vcodec png "$sheet"
cwebp -quiet -q 80 -m 6 "$sheet" -o assets/fast/modules.webp
