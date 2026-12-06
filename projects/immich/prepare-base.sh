#!/bin/bash
# Build the two base snapshots for the immich project (server package only) from the upstream clone at
# commit a703878 (immich 4.0.0-rc.0).
#   base/plain: server/ tree (no .git) at the root + self-contained node_modules + npm scripts typecheck/lint/test/ci
#   base/arch : APFS clone of plain + archunit@2.5.5 devDependency
#
# node_modules come from `pnpm deploy` (pnpm 12.23.0 via corepack, as pinned upstream) into a staging dir under
# ~/ws-eval. The two workspace packages the server needs (@immich/plugin-sdk, @immich/native-core) are injected by
# deploy as real directories under .pnpm/, named after their absolute source path; they are renamed to neutral
# store names and pnpm metadata that records absolute paths is dropped, so nothing points outside the base dir.
# The Rust/libvips addon behind @immich/native-core is not built; its dist/ is a small loader that throws when used
# (only src/repositories/media.repository.spec.ts needs it, and the unit config excludes that spec).
# Agents never need pnpm: all npm scripts only use node_modules/.bin tools.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
CLONE="$HERE/../_candidates/immich"
SHA=a703878dd77033f004c065951ab13622e35190bf
STAGE="${STAGE:-$HOME/ws-eval/immich-stage}"
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
pnpm12() { corepack pnpm@12.23.0 "$@"; }
# APFS clone of a whole directory tree in one clonefile(2) call. Same result as `cp -c -R`, but `cp` clones file by
# file, which takes minutes for the ~56k entries of node_modules on this machine.
clone_dir() { /usr/bin/python3 -c 'import ctypes, os, sys
libc = ctypes.CDLL("libc.dylib", use_errno=True)
if libc.clonefile(os.fsencode(sys.argv[1]), os.fsencode(sys.argv[2]), 0) != 0:
    sys.exit("clonefile failed: " + os.strerror(ctypes.get_errno()))' "$1" "$2"; }

[ "$(cd "$CLONE" && pnpm12 --version)" = "12.23.0" ] || { echo "pnpm 12.23.0 (corepack) not available" >&2; exit 1; }
[ "$(git -C "$CLONE" rev-parse HEAD)" = "$SHA" ] || { echo "clone is not at $SHA" >&2; exit 1; }
[ -z "$(git -C "$CLONE" status --porcelain)" ] || { echo "clone is not pristine" >&2; exit 1; }
# workspace packages must be built in the clone (gitignored outputs)
if [ ! -f "$CLONE/packages/sdk/build/index.d.ts" ]; then (cd "$CLONE" && pnpm12 --filter @immich/sdk build); fi
if [ ! -f "$CLONE/packages/plugin-sdk/dist/index.js" ]; then (cd "$CLONE" && pnpm12 --filter @immich/plugin-sdk build); fi
mkdir -p "$CLONE/native/crates/native_core_node/dist"
[ -f "$CLONE/native/crates/native_core_node/dist/index.js" ] || echo 'export {};' > "$CLONE/native/crates/native_core_node/dist/index.js"

# ---------------------------------------------------------------- staging: deploy + archunit
rm -rf "$STAGE" && mkdir -p "$STAGE"
(cd "$CLONE" && pnpm12 --filter immich deploy "$STAGE/plain" --reporter=silent)
clone_dir "$STAGE/plain" "$STAGE/arch"
(cd "$STAGE/arch" && pnpm12 add -D --save-exact archunit@2.5.5 --prefer-offline --reporter=silent)

write_native_core() { # $1 = package dir
  cat > "$1/dist/index.js" <<'EOF'
// Prebuilt native image bindings are not available for this platform; every call fails with an error.
const unavailable = (name) => () => {
  throw new Error(`@immich/native-core: ${name} is not available (native addon not built)`);
};
export const version = () => '0.0.0';
export const vipsVersion = () => '0.0.0';
export class Bitmap {}
export const decodeImage = async (...args) => unavailable('decodeImage')(...args);
export const imageDimensions = async (...args) => unavailable('imageDimensions')(...args);
EOF
  cat > "$1/dist/index.d.ts" <<'EOF'
export declare function version(): string;
export declare function vipsVersion(): string;
export interface Pixels { data: Buffer; width: number; height: number }
export interface Dimensions { width: number; height: number }
export declare class Bitmap {
  get width(): number;
  get height(): number;
  get isTransparent(): boolean;
  save(output: string, encode: Encode, transform: Transform): Promise<void>;
  pixels(transform: Transform): Promise<Pixels>;
  close(): void;
  [Symbol.dispose](): void;
}
export type Decode = any;
export type Encode = any;
export type Fit = any;
export type Step = any;
export type Transform = any;
export declare function decodeImage(input: string | Buffer, options: Decode): Promise<Bitmap>;
export declare function imageDimensions(input: string | Buffer): Promise<Dimensions>;
EOF
}

sanitize_node_modules() { # $1 = node_modules dir
  local nm="$1" pkg old new
  for pkg in plugin-sdk native-core; do
    old="$(cd "$nm/.pnpm" && ls -d "@immich+$pkg@file"*)"
    new="@immich+$pkg@0.0.0"
    mv "$nm/.pnpm/$old" "$nm/.pnpm/$new"
    rm -f "$nm/@immich/$pkg"
    ln -s "../.pnpm/$new/node_modules/@immich/$pkg" "$nm/@immich/$pkg"
  done
  rm -rf "$nm/.pnpm/@immich+plugin-sdk@0.0.0/node_modules/@immich/plugin-sdk/node_modules" "$nm/.bin/plugin-sdk"
  rm -f "$nm/.modules.yaml" "$nm/.pnpm-workspace-state-v1.json" "$nm/.pnpm/lock.yaml"
  # plugin-sdk's type declarations import @immich/sdk (a dev dependency in the monorepo, so deploy omits it)
  local sdkver sdk
  sdkver="$(node -p 'require(process.argv[1]).version' "$CLONE/packages/sdk/package.json")"
  sdk="$nm/.pnpm/@immich+sdk@$sdkver/node_modules"
  mkdir -p "$sdk/@immich/sdk" "$sdk/@oazapfts"
  cp "$CLONE/packages/sdk/package.json" "$sdk/@immich/sdk/package.json"
  cp -R "$CLONE/packages/sdk/build" "$sdk/@immich/sdk/build"
  ln -s "../../../$(cd "$nm/.pnpm" && ls -d @oazapfts+runtime@* | head -1)/node_modules/@oazapfts/runtime" "$sdk/@oazapfts/runtime"
  ln -s "../../../@immich+sdk@$sdkver/node_modules/@immich/sdk" "$nm/.pnpm/@immich+plugin-sdk@0.0.0/node_modules/@immich/sdk"
  write_native_core "$nm/.pnpm/@immich+native-core@0.0.0/node_modules/@immich/native-core"
  if grep -rlF -e "$CLONE" -e "_candidates" -e "$STAGE" "$nm/.bin" "$nm/@immich" "$nm/.pnpm/@immich+"* 2>/dev/null | grep -q .; then
    echo "absolute paths left in $nm" >&2
    exit 1
  fi
}
sanitize_node_modules "$STAGE/plain/node_modules"
sanitize_node_modules "$STAGE/arch/node_modules"

# ---------------------------------------------------------------- base/plain
rm -rf "$HERE/base" && mkdir -p "$HERE/base/plain"
git -C "$CLONE" archive --format=tar "$SHA" server/ | tar -x -C "$HERE/base/plain" --strip-components=1
# no agent instruction files may exist in the base (overlays add them per arm)
find "$HERE/base/plain" \( -iname 'AGENTS.md' -o -iname 'CLAUDE.md' -o -iname 'copilot-instructions.md' -o -name '.cursorrules' \
  -o -name '.cursor' -o -name '.claude' -o -name '.codex' \) -prune -print -exec rm -rf {} +
mv "$STAGE/plain/node_modules" "$HERE/base/plain/node_modules"

# npm scripts used by CI (identical in both variants); pnpm is not available in the workspace
node -e '
const fs = require("fs");
const p = process.argv[1];
const pkg = JSON.parse(fs.readFileSync(p, "utf8"));
const scripts = {};
for (const [k, v] of Object.entries(pkg.scripts)) {
  const value = v.replace("pnpm run lint --fix", "npm run lint -- --fix").replaceAll("pnpm run ", "npm run ");
  if (k === "test") {
    scripts.test = "vitest --config test/vitest.config.mjs --run --maxWorkers=4";
    scripts.ci = "npm run typecheck && npm run lint && npm test";
    continue;
  }
  scripts[k] = value;
  if (k === "check") scripts.typecheck = "tsc --noEmit";
}
pkg.scripts = scripts;
fs.writeFileSync(p, JSON.stringify(pkg, null, 2) + "\n");
' "$HERE/base/plain/package.json"

# unit config: also pick up specs under test/ (medium specs have their own config and need a database);
# the media repository spec needs the native image addon
node -e '
const fs = require("fs");
const p = process.argv[1];
let s = fs.readFileSync(p, "utf8");
const before = s;
s = s.replace("import { defineConfig } from \x27vitest/config\x27;", "import { configDefaults, defineConfig } from \x27vitest/config\x27;");
s = s.replace(
  "    include: [\x27src/**/*.spec.ts\x27],\n",
  "    include: [\x27src/**/*.spec.ts\x27, \x27test/**/*.spec.ts\x27],\n" +
  "    exclude: [\n" +
  "      ...configDefaults.exclude,\n" +
  "      \x27test/medium/**\x27,\n" +
  "      // needs the native image addon (@immich/native-core)\n" +
  "      \x27src/repositories/media.repository.spec.ts\x27,\n" +
  "    ],\n",
);
if (s === before || !s.includes("configDefaults.exclude")) { console.error("vitest config edit failed"); process.exit(1); }
fs.writeFileSync(p, s);
' "$HERE/base/plain/test/vitest.config.mjs"

# ---------------------------------------------------------------- base/arch
clone_dir "$HERE/base/plain" "$HERE/base/arch"
rm -rf "$HERE/base/arch/node_modules"
mv "$STAGE/arch/node_modules" "$HERE/base/arch/node_modules"
node -e '
const fs = require("fs");
const p = process.argv[1];
const pkg = JSON.parse(fs.readFileSync(p, "utf8"));
const dev = { ...pkg.devDependencies, archunit: "2.5.5" };
pkg.devDependencies = Object.fromEntries(Object.entries(dev).sort(([a], [b]) => a.localeCompare(b)));
fs.writeFileSync(p, JSON.stringify(pkg, null, 2) + "\n");
' "$HERE/base/arch/package.json"
[ -e "$HERE/base/arch/node_modules/archunit/package.json" ] || { echo "archunit missing in base/arch" >&2; exit 1; }

rm -rf "$STAGE"
if grep -rlF -e "_candidates" -e "ArchUnit-Paper" "$HERE/base" --exclude-dir=.pnpm 2>/dev/null | grep -q .; then
  echo "absolute paths leaked into the base:" >&2
  grep -rlF -e "_candidates" -e "ArchUnit-Paper" "$HERE/base" --exclude-dir=.pnpm >&2
  exit 1
fi
echo "plain: $(du -sh "$HERE/base/plain" | cut -f1), arch: $(du -sh "$HERE/base/arch" | cut -f1)"
