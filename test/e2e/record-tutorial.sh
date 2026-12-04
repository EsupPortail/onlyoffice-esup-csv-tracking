#!/usr/bin/env bash
set -euo pipefail

CSV_TRACKING_TUTORIAL=1 npm run test:e2e
mapfile -t recordings < <(find test-results-onlyoffice -name video.webm -type f)
if (( ${#recordings[@]} != 1 )); then
  echo 'Expected one Playwright video for the tutorial.' >&2
  exit 1
fi

mkdir -p docs
output=$(mktemp docs/.csv-tracking-tutorial.XXXXXX)
trap 'rm -f "$output"' EXIT
ffmpeg -hide_banner -loglevel error -y -i "${recordings[0]}" \
  -an -c:v libx264 -preset slow -crf 21 -pix_fmt yuv420p -movflags +faststart -f mp4 "$output"
chmod 644 "$output"
mv "$output" docs/csv-tracking-tutorial.mp4
