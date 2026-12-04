#!/usr/bin/env bash
set -euo pipefail

CSV_TRACKING_TUTORIAL=1 npm run test:e2e
mapfile -t recordings < <(find test-results-onlyoffice -name video.webm -type f)
if (( ${#recordings[@]} != 1 )); then
  echo 'Expected one Playwright video for the tutorial.' >&2
  exit 1
fi

output=$(mktemp test-results-onlyoffice/.tutorial-source.XXXXXX)
trap 'rm -f "$output"' EXIT
ffmpeg -hide_banner -loglevel error -y -i "${recordings[0]}" \
  -an -c:v libx264 -preset slow -crf 21 -pix_fmt yuv420p -movflags +faststart -f mp4 "$output"
chmod 644 "$output"
mv "$output" test-results-onlyoffice/tutorial-source.mp4
