#!/bin/bash
# Build paper/paper.pdf (from paper.md) and paper/companion/death-by-a-thousand-imports.pdf (from its HTML) with headless Chrome.
#   MDIT=/path/to/node_modules/markdown-it bash paper/tools/build-pdfs.sh
# markdown-it 14 is needed only for paper.md (any project with typedoc installed has it).
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
PROFILE="$(mktemp -d)"
: "${MDIT:?set MDIT to a markdown-it package directory}"
MDIT="$MDIT" node "$HERE/tools/md2html.cjs" "$HERE/paper.md" "$HERE/paper.html" "Lukas Niessen, Tristan Kruse, Jan Heimann · December 2026 · Pre-registered study report"
for f in "$HERE/paper.html" "$HERE/companion/death-by-a-thousand-imports.html"; do
  "$CHROME" --headless=new --disable-gpu --no-first-run --no-default-browser-check --no-pdf-header-footer \
    --user-data-dir="$PROFILE" --print-to-pdf="${f%.html}.pdf" "file://$f" 2>&1 | grep "bytes written" || true
done
