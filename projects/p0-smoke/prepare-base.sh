#!/bin/bash
# Harness smoke-test project: base/plain = template + deps; base/arch = plain + archunit@2.5.5
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
rm -rf "$HERE/base" && mkdir -p "$HERE/base/plain"
cp -R "$HERE/template/." "$HERE/base/plain/"
cd "$HERE/base/plain" && npm install --prefer-offline --no-audit --no-fund --loglevel=error
cp -c -R "$HERE/base/plain" "$HERE/base/arch"
cd "$HERE/base/arch" && npm i -D archunit@2.5.5 --prefer-offline --no-audit --no-fund --loglevel=error
