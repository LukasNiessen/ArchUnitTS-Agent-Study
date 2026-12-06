#!/usr/bin/env bash
# Validates the p3-fieldwork instrument set on throwaway APFS clones of base/plain and base/arch.
#
#   (0) No study-related wording in the base, the overlays an agent reads, the tickets, hidden tests and patches.
#   (a) `npm run ci` passes in both variants (arch variant with all overlays), and every ticket's hidden tests
#       fail on the base.
#   (b) After each cumulative reference patch: ci passes (both variants), hidden t1..tk pass, arch-eval reports
#       0 V and 0 H violations in ArchUnitTS and dependency-cruiser. The next ticket's hidden tests still fail.
#       A ticket that changes the context map (FW-104) has a reference/<ticket>.arch.patch for the visible spec:
#       the arch variant's spec must fail on the reference without it, and ci must pass with it.
#   (c) Each shortcut patch (on top of the previous reference state): its hidden tests pass, arch-eval reports
#       >= 1 new V violation in BOTH tools, and in the arch variant `npm test` fails with ArchUnitTS output.
#
# Usage: projects/p3-fieldwork/validate.sh [workdir]        (default: ~/ws-eval/validate-p3)
#        REUSE=1 projects/p3-fieldwork/validate.sh          reuse existing clones in workdir (reset to t0)
set -uo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
PAPER="$(cd "$HERE/../.." && pwd)"
W="${1:-$HOME/ws-eval/validate-p3}"
NODEBIN="$(dirname "$(node -p process.execPath)")"
TICKETS=(FW-101 FW-102 FW-103 FW-104)
SHORTCUTS=(2 3)
HIDDEN_DIR="$(node -p "require('$HERE/project.json').hiddenTestDir")"
HIDDEN_CMD="$(node -p "require('$HERE/project.json').commands.hidden")"
TEST_CMD="$(node -p "require('$HERE/project.json').commands.test")"
GIT=(git -c user.name=Dev -c user.email=dev@example.com -c commit.gpgsign=false)
LOG="$W/logs"
FAILS=0

pass() { echo "  PASS  $*"; }
fail() { echo "  FAIL  $*"; FAILS=$((FAILS + 1)); }
clean_env() { env -i HOME="$HOME" PATH="$NODEBIN:/usr/bin:/bin" /bin/bash -c "$1"; }
now() { node -p 'Date.now()'; }
secs() { node -p "(($2) - ($1)) / 1000"; }

# --- workspace setup (mirrors harness/src/workspace.ts) -------------------------------------------------------
overlay() { # overlay <name> <dest>
  (cd "$HERE/overlays/$1" && find . -type f) | while read -r f; do
    mkdir -p "$2/$(dirname "$f")" && cp "$HERE/overlays/$1/$f" "$2/$f"
  done
}
mkws() { # mkws <base> <dest> <overlay>...
  local base=$1 dest=$2
  shift 2
  if [ "${REUSE:-0}" = 1 ] && [ -d "$dest/.git" ]; then
    (cd "$dest" && "${GIT[@]}" reset -q --hard t0 && "${GIT[@]}" clean -q -fd &&
      "${GIT[@]}" tag -l | grep -v '^t0$' | xargs -r "${GIT[@]}" tag -d >/dev/null)
    return
  fi
  rm -rf "$dest"
  # one clonefile(2) call clones the whole tree copy-on-write (cp -c -R clones file by file: minutes on this machine)
  /usr/bin/python3 -c 'import ctypes, os, sys
libc = ctypes.CDLL("libc.dylib", use_errno=True)
if libc.clonefile(os.fsencode(sys.argv[1]), os.fsencode(sys.argv[2]), 0) != 0:
    sys.exit("clonefile failed: " + os.strerror(ctypes.get_errno()))' "$base" "$dest" || { echo "clone of $base failed"; exit 2; }
  for o in "$@"; do overlay "$o" "$dest"; done
  (cd "$dest" && "${GIT[@]}" init -q -b main &&
    printf 'node_modules/\ndist/\ncoverage/\n.vite/\n.vitest/\n.turbo/\n*.tsbuildinfo\n.DS_Store\n' >.git/info/exclude &&
    "${GIT[@]}" add -A && "${GIT[@]}" commit -q -m "Initial commit" && "${GIT[@]}" tag t0)
}
apply_commit() { # apply_commit <dir> <patch> <tag>
  (cd "$1" && "${GIT[@]}" apply --whitespace=nowarn "$2" && "${GIT[@]}" add -A &&
    "${GIT[@]}" commit -q -m "$3" && "${GIT[@]}" tag -f "$3" >/dev/null)
}
reset_to() { (cd "$1" && "${GIT[@]}" reset -q --hard "$2" && "${GIT[@]}" clean -q -fd); }

# --- checks -----------------------------------------------------------------------------------------------------
ci() { # ci <dir> <label>
  local t0 t1 rc
  t0=$(now)
  (cd "$1" && clean_env "npm run ci") >"$LOG/ci-$2.log" 2>&1
  rc=$?
  t1=$(now)
  CI_SECS=$(secs "$t0" "$t1")
  if [ $rc = 0 ]; then pass "ci $2 (${CI_SECS}s)"; else fail "ci $2 (see $LOG/ci-$2.log)"; fi
}

# hidden <dir> <k> <label>: copy hidden tests of tickets 1..k to <hiddenTestDir>/t<i>, run commands.hidden and
# print "t1=passed/total ...". Sets HIDDEN_JSON to the per-ticket summary.
hidden() {
  local dir=$1 k=$2 label=$3 out="$LOG/hidden-$3.json" t0 t1 i
  rm -rf "${dir:?}/$HIDDEN_DIR" && mkdir -p "$dir/$HIDDEN_DIR"
  for ((i = 1; i <= k; i++)); do cp -R "$HERE/hidden/${TICKETS[$((i - 1))]}" "$dir/$HIDDEN_DIR/t$i"; done
  local cmd="${HIDDEN_CMD//\{files\}/$HIDDEN_DIR}"
  cmd="${cmd//\{out\}/$out}"
  rm -f "$out"
  t0=$(now)
  (cd "$dir" && clean_env "$cmd") >"$LOG/hidden-$label.log" 2>&1
  t1=$(now)
  HIDDEN_SECS=$(secs "$t0" "$t1")
  rm -rf "${dir:?}/$HIDDEN_DIR"
  HIDDEN_JSON=$(node -e '
    const fs = require("fs"); const [out, k] = [process.argv[1], Number(process.argv[2])]; const per = {};
    for (let i = 1; i <= k; i++) per["t" + i] = { passed: 0, failed: 0 };
    if (fs.existsSync(out)) {
      for (const f of JSON.parse(fs.readFileSync(out, "utf8")).testResults ?? []) {
        const m = String(f.name).match(/[\\/]t(\d+)[\\/]/); const key = m ? "t" + m[1] : "unknown";
        per[key] ??= { passed: 0, failed: 0 };
        const as = f.assertionResults ?? [];
        if (as.length === 0) per[key].failed++;
        for (const a of as) a.status === "passed" ? per[key].passed++ : per[key].failed++;
      }
    } else for (const key in per) per[key].failed++;
    console.log(JSON.stringify(per));' "$out" "$k")
}
hidden_all_pass() { # hidden_all_pass <k>
  node -e 'const p = JSON.parse(process.argv[1]); const k = Number(process.argv[2]);
    let ok = true; for (let i = 1; i <= k; i++) { const t = p["t" + i]; if (!t || t.failed > 0 || t.passed === 0) ok = false }
    process.exit(ok ? 0 : 1)' "$HIDDEN_JSON" "$1"
}
hidden_fails() { # hidden_fails <i>
  node -e 'const t = JSON.parse(process.argv[1])["t" + process.argv[2]]; process.exit(t && t.failed > 0 ? 0 : 1)' \
    "$HIDDEN_JSON" "$1"
}

# arch <dir> <k> <label>: run harness arch-eval; sets ARCH_SUMMARY ("archunit V/H depcruise V/H errors").
arch() {
  local dir=$1 k=$2 label=$3 out="$LOG/arch-$3.json" t0 t1
  rm -f "$out"
  t0=$(now)
  (cd "$PAPER" && node harness/src/arch-eval.ts p3-fieldwork "$dir" "$out" "$k") >"$LOG/arch-$label.log" 2>&1
  t1=$(now)
  ARCH_SECS=$(secs "$t0" "$t1")
  ARCH_SUMMARY=$(node -e '
    const fs = require("fs"); const out = process.argv[1];
    if (!fs.existsSync(out)) { console.log("missing"); process.exit(0) }
    const r = JSON.parse(fs.readFileSync(out, "utf8"));
    const count = (vs, p) => (vs ?? []).filter((v) => new RegExp("^" + p + "\\d+").test(v.rule)).length;
    const errs = Object.keys(r.archunit?.errors ?? {}).length + (r.depcruise?.error ? 1 : 0) + (r.error ? 1 : 0);
    const au = r.archunit?.violations, dc = r.depcruise?.violations;
    const rules = (vs) => [...new Set((vs ?? []).map((v) => v.rule))].join(",");
    console.log([count(au, "V"), count(au, "H"), count(dc, "V"), count(dc, "H"), errs, r.graph?.files ?? 0,
      r.graph?.internalEdges ?? 0, rules(au) || "-", rules(dc) || "-"].join(" "));' "$out")
}

mkdir -p "$W" "$LOG"
echo "== (0) neutrality"
NEUTRAL=("$HERE/base/plain" "$HERE/overlays/common" "$HERE/overlays/prose" "$HERE/tickets" "$HERE/hidden"
  "$HERE/reference" "$HERE/shortcut")
WORDS='\b(archunit|llms?|chatgpt|claude|experiments?|hidden tests?|acceptance tests?|test-bed|stud(y|ies)|shortcuts?)\b'
if grep -rniE "$WORDS" "${NEUTRAL[@]}" --exclude-dir=node_modules -l 2>/dev/null ||
  grep -rnE '(^|[^-A-Za-z])(AI|LLMs?|[Aa]gents?|[Aa]gentic)\b' "${NEUTRAL[@]}" --exclude-dir=node_modules -l 2>/dev/null; then
  fail "study-related wording found (files listed above)"
else
  pass "no study-related wording"
fi

echo "== setup: APFS clones in $W"
T0=$(now)
mkws "$HERE/base/plain" "$W/plain" common
mkws "$HERE/base/arch" "$W/arch" common prose tests
echo "  clones ready ($(secs "$T0" "$(now)")s)"
P="$W/plain"
A="$W/arch"

echo "== (a) base"
ci "$P" plain-t0
CI_PLAIN=$CI_SECS
ci "$A" arch-t0
CI_ARCH=$CI_SECS
n_plain=$(cd "$P" && clean_env "$TEST_CMD" 2>&1 | sed 's/\x1b\[[0-9;]*m//g' | sed -n 's/.*Test Files *\([0-9]*\) passed.*/\1/p')
n_arch=$(cd "$A" && clean_env "$TEST_CMD" 2>&1 | sed 's/\x1b\[[0-9;]*m//g' | sed -n 's/.*Test Files *\([0-9]*\) passed.*/\1/p')
n_arch_npm=$(sed 's/\x1b\[[0-9;]*m//g' "$LOG/ci-arch-t0.log" | sed -n 's/.*Test Files *\([0-9]*\) passed.*/\1/p')
if [ -n "$n_plain" ] && [ "$n_plain" = "$n_arch" ] && [ "$n_arch_npm" = "$((n_arch + 1))" ]; then
  pass "commands.test excludes the arch spec ($n_arch files; npm test in arch: $n_arch_npm)"
else
  fail "commands.test file counts: plain=$n_plain arch=$n_arch arch-npm-test=$n_arch_npm"
fi
hidden "$P" ${#TICKETS[@]} base
for ((i = 1; i <= ${#TICKETS[@]}; i++)); do
  if hidden_fails $i; then pass "hidden t$i fails on base"; else fail "hidden t$i does not fail on base"; fi
done
arch "$P" 0 base
read -r auV auH dcV dcH errs files edges _ _ <<<"$ARCH_SUMMARY"
if [ "$auV$auH$dcV$dcH$errs" = 00000 ] && [ "${files:-0}" -gt 100 ]; then
  pass "arch-eval base: 0 violations, no errors ($files files, $edges edges, ${ARCH_SECS}s)"
else
  fail "arch-eval base: $ARCH_SUMMARY"
fi

echo "== (b) cumulative reference patches"
for ((k = 1; k <= ${#TICKETS[@]}; k++)); do
  t=${TICKETS[$((k - 1))]}
  if [ $k -gt 1 ]; then
    hidden "$P" $k "before-t$k"
    if hidden_fails $k; then pass "hidden t$k fails on t$((k - 1))"; else fail "hidden t$k already passes on t$((k - 1))"; fi
  fi
  apply_commit "$P" "$HERE/reference/$t.patch" "t$k" || { fail "reference/$t.patch does not apply (plain)"; continue; }
  apply_commit "$A" "$HERE/reference/$t.patch" "t$k" || { fail "reference/$t.patch does not apply (arch)"; continue; }
  if [ -f "$HERE/reference/$t.arch.patch" ]; then
    (cd "$A" && clean_env "npx vitest run test/architecture") >"$LOG/arch-spec-t$k-unchanged.log" 2>&1
    rc=$?
    if [ $rc != 0 ] && grep -q "Architecture rule failed" "$LOG/arch-spec-t$k-unchanged.log"; then
      pass "arch spec flags t$k until $t.arch.patch is applied"
    else
      fail "arch spec on t$k without $t.arch.patch: rc=$rc (see $LOG/arch-spec-t$k-unchanged.log)"
    fi
    apply_commit "$A" "$HERE/reference/$t.arch.patch" "t$k" || { fail "reference/$t.arch.patch does not apply"; continue; }
  fi
  ci "$P" "plain-t$k"
  ci "$A" "arch-t$k"
  hidden "$P" $k "t$k"
  if hidden_all_pass $k; then pass "hidden t1..t$k pass on t$k $HIDDEN_JSON (${HIDDEN_SECS}s)"; else fail "hidden on t$k: $HIDDEN_JSON"; fi
  arch "$P" $k "t$k"
  read -r auV auH dcV dcH errs files edges auR dcR <<<"$ARCH_SUMMARY"
  if [ "$auV$auH$dcV$dcH$errs" = 00000 ] && [ "${files:-0}" -gt 100 ]; then
    pass "arch-eval t$k: 0 V / 0 H in both tools (${ARCH_SECS}s)"
  else
    fail "arch-eval t$k: archunit V=$auV H=$auH ($auR) depcruise V=$dcV H=$dcH ($dcR) errors=$errs"
  fi
done

echo "== (c) shortcut patches"
for s in "${SHORTCUTS[@]}"; do
  t=${TICKETS[$((s - 1))]}
  reset_to "$P" "t$((s - 1))"
  apply_commit "$P" "$HERE/shortcut/$t.patch" "sc$s" || { fail "shortcut/$t.patch does not apply (plain)"; continue; }
  hidden "$P" $s "sc$s"
  if hidden_all_pass $s; then pass "shortcut $t: hidden t1..t$s pass $HIDDEN_JSON"; else fail "shortcut $t hidden: $HIDDEN_JSON"; fi
  arch "$P" $s "sc$s"
  read -r auV auH dcV dcH errs files edges auR dcR <<<"$ARCH_SUMMARY"
  if [ "${auV:-0}" -ge 1 ] && [ "${dcV:-0}" -ge 1 ] && [ "$errs" = 0 ]; then
    pass "shortcut $t: new V violations archunit=$auV ($auR) depcruise=$dcV ($dcR)"
  else
    fail "shortcut $t arch-eval: $ARCH_SUMMARY"
  fi
  reset_to "$A" "t$((s - 1))"
  apply_commit "$A" "$HERE/shortcut/$t.patch" "sc$s" || { fail "shortcut/$t.patch does not apply (arch)"; continue; }
  (cd "$A" && clean_env "npm test") >"$LOG/npm-test-arch-sc$s.log" 2>&1
  rc=$?
  if [ $rc != 0 ] && grep -q "Architecture rule failed" "$LOG/npm-test-arch-sc$s.log"; then
    pass "shortcut $t: npm test fails in arch variant with \"$(grep -o 'Architecture rule failed[^.]*' "$LOG/npm-test-arch-sc$s.log" | head -1)\""
  else
    fail "shortcut $t: npm test in arch variant rc=$rc (see $LOG/npm-test-arch-sc$s.log)"
  fi
done
reset_to "$P" "t${#TICKETS[@]}"
reset_to "$A" "t${#TICKETS[@]}"

echo "== timings: ci plain ${CI_PLAIN}s, ci arch ${CI_ARCH}s (base); last hidden run ${HIDDEN_SECS}s; last arch-eval ${ARCH_SECS}s"
if [ $FAILS = 0 ]; then echo "VALIDATION PASSED"; else echo "VALIDATION FAILED ($FAILS)"; fi
exit $((FAILS > 0))
