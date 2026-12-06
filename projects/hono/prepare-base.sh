#!/bin/bash
# Build the two base snapshots for the hono project from the upstream clone at commit 717dc17 (hono 4.13.23).
#   base/plain: upstream tree (no .git) + npm scripts typecheck/lint/test/ci, deps installed -> arms A, P
#   base/arch : APFS clone of plain + archunit@2.5.5 devDependency                          -> arms T, PT
#
# The upstream repo pins pnpm@12.6.0 ("packageManager"). The pnpm on PATH cannot self-switch on this machine
# (half-installed tool dir, ENOEXEC), so we call the 12.6.0 JS entry point directly. Agents never need pnpm:
# all npm scripts only use node_modules/.bin tools.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
CLONE="$HERE/../_candidates/hono"
SHA=717dc17cb80bff270ddc557614fe3c3e1b916a1f
PNPM_MJS="${PNPM_MJS:-$HOME/Library/pnpm/.tools/pnpm/12.6.0/node_modules/pnpm/bin/pnpm.mjs}"
pnpm12() { node "$PNPM_MJS" "$@"; }

[ "$(pnpm12 --version)" = "12.6.0" ] || { echo "pnpm 12.6.0 not found at $PNPM_MJS" >&2; exit 1; }
git -C "$CLONE" cat-file -e "$SHA^{commit}"

rm -rf "$HERE/base" && mkdir -p "$HERE/base/plain"
git -C "$CLONE" archive --format=tar "$SHA" | tar -x -C "$HERE/base/plain"

# no agent instruction files may exist in the base (overlays add them per arm)
if find "$HERE/base/plain" \( -iname 'AGENTS.md' -o -iname 'CLAUDE.md' -o -iname 'copilot-instructions.md' -o -name '.cursorrules' \) | grep -q .; then
  find "$HERE/base/plain" \( -iname 'AGENTS.md' -o -iname 'CLAUDE.md' -o -iname 'copilot-instructions.md' -o -name '.cursorrules' \) -print -delete
fi

# npm scripts used by CI (identical in both variants). The upstream "test" script also runs build/*.test.ts,
# which need a built dist/; "test" here is the hermetic source suite (src/**), coverage off.
node -e '
const fs = require("fs");
const p = process.argv[1];
const pkg = JSON.parse(fs.readFileSync(p, "utf8"));
const s = pkg.scripts;
const ordered = {};
for (const [k, v] of Object.entries(s)) {
  if (k === "test") {
    ordered.typecheck = "tsc -p tsconfig.spec.json";
    ordered.test = "vp test --run --coverage.enabled=false src";
    ordered.ci = "npm run typecheck && npm run lint && npm test";
  } else ordered[k] = v;
}
pkg.scripts = ordered;
fs.writeFileSync(p, JSON.stringify(pkg, null, 2) + "\n");
' "$HERE/base/plain/package.json"

# Tests that assert coloured output (logger middleware, dev helper, colour util) must not depend on the environment
# of the shell that runs them: one agent harness (Codex CLI) exports NO_COLOR=1 to its tool commands, which made 11 base
# tests fail there (pilot 2026-12-06). A root setup file, inherited by all vitest projects, removes NO_COLOR.
cat > "$HERE/base/plain/vitest.setup.ts" <<'EOS'
// Some tests assert coloured output; keep them independent of the NO_COLOR setting of the shell that runs them.
delete process.env.NO_COLOR
EOS
node -e '
const fs = require("fs");
const p = process.argv[1];
const s = fs.readFileSync(p, "utf8");
const t = s.replace("    globals: true,\n", "    globals: true,\n    setupFiles: [\"./vitest.setup.ts\"],\n");
if (t === s) { console.error("vitest.config.ts: anchor not found"); process.exit(1); }
fs.writeFileSync(p, t);
' "$HERE/base/plain/vitest.config.ts"

cd "$HERE/base/plain" && pnpm12 install --frozen-lockfile --prefer-offline --reporter=silent
cp -c -R "$HERE/base/plain" "$HERE/base/arch"
cd "$HERE/base/arch" && pnpm12 add -D -w archunit@2.5.5 --prefer-offline --reporter=silent
echo "plain: $(du -sh "$HERE/base/plain" | cut -f1), arch: $(du -sh "$HERE/base/arch" | cut -f1)"
