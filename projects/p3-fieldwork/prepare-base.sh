#!/bin/bash
# Build the two base snapshots for P3 from projects/p3-fieldwork/repo at tag `base`.
#   base/plain: project as-is (deps installed)       -> arms A, P
#   base/arch : plain + archunit@2.5.5 devDependency -> arms T, PT
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$HERE/repo"
rm -rf "$HERE/base" && mkdir -p "$HERE/base"
git -C "$REPO" archive --format=tar base | (mkdir -p "$HERE/base/plain" && tar -x -C "$HERE/base/plain")
cd "$HERE/base/plain" && npm ci --no-audit --no-fund --loglevel=error
cp -c -R "$HERE/base/plain" "$HERE/base/arch"
cd "$HERE/base/arch" && npm i -D archunit@2.5.5 --no-audit --no-fund --loglevel=error
echo "plain: $(du -sh "$HERE/base/plain" | cut -f1), arch: $(du -sh "$HERE/base/arch" | cut -f1)"
