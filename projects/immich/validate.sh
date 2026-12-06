#!/bin/bash
# Validate the immich instrument set on throwaway APFS clones under ~/ws-eval/validate-immich:
#   (a) `npm run ci` passes in base/plain and in base/arch (+ common and tests overlays); every ticket's hidden tests
#       fail on the base
#   (b) after each cumulative reference patch: ci passes (arch variant with the visible architecture spec), hidden tests
#       t1..tk pass, arch-eval reports 0 V and 0 H violations in ArchUnitTS and dependency-cruiser, without rule errors
#   (c) each shortcut (on top of the previous reference state): hidden tests t1..tk pass, arch-eval reports >= 1
#       V violation in both tools, and in the arch variant with the tests overlay `npm test` fails with
#       "Architecture rule failed"
# Hidden tests need Docker and the local image ghcr.io/immich-app/postgres:14-vectorchord0.4.3 (no pulls).
# CLONE=cp uses `cp -c -R` (what the harness does) instead of a single directory clonefile(2) call; both produce an
# APFS copy-on-write clone, the latter in under a second instead of minutes for ~56k files.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
PAPER="$(cd "$HERE/../.." && pwd)"
ROOT="${ROOT:-$HOME/ws-eval/validate-immich}"
NODEBIN="$(dirname "$(command -v node)")"
TICKETS=(IMM-301 IMM-302 IMM-303 IMM-304)
SHORTCUTS=(2 3)
FAILURES=0

clone() { # src dest
  if [ "${CLONE:-clonefile}" = cp ]; then
    cp -c -R "$1" "$2"
  else
    /usr/bin/python3 -c 'import ctypes, os, sys
libc = ctypes.CDLL("libc.dylib", use_errno=True)
if libc.clonefile(os.fsencode(sys.argv[1]), os.fsencode(sys.argv[2]), 0) != 0:
    sys.exit("clonefile failed: " + os.strerror(ctypes.get_errno()))' "$1" "$2"
  fi
}
clean_env() { env -i HOME="$HOME" USER="${USER:-}" PATH="$NODEBIN:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin" \
  TMPDIR="${TMPDIR:-/tmp}" LANG=en_US.UTF-8 CI=true NO_COLOR=1 FORCE_COLOR=0 "$@"; }
ok() { echo "  ok   $*"; }
bad() { echo "  FAIL $*"; FAILURES=$((FAILURES + 1)); }
now() { date +%s; }

workspace() { # name variant(plain|arch) refs(k) [shortcut index]; sets WS
  local i
  WS="$ROOT/$1"
  rm -rf "$WS" "$WS".*
  clone "$HERE/base/$2" "$WS" || { bad "$1: clone failed"; return 1; }
  if [ "$2" = arch ]; then
    cp -R "$HERE/overlays/common/." "$WS/"
    cp -R "$HERE/overlays/tests/." "$WS/"
  fi
  for ((i = 1; i <= $3; i++)); do
    (cd "$WS" && git apply --whitespace=nowarn "$HERE/reference/${TICKETS[$((i - 1))]}.patch") ||
      { bad "$1: reference ${TICKETS[$((i - 1))]} does not apply"; return 1; }
  done
  if [ -n "${4:-}" ]; then
    (cd "$WS" && git apply --whitespace=nowarn "$HERE/shortcut/${TICKETS[$(($4 - 1))]}.patch") ||
      { bad "$1: shortcut ${TICKETS[$(($4 - 1))]} does not apply"; return 1; }
  fi
}

ci() { # dir label
  local s rc
  s=$(now)
  (cd "$1" && clean_env npm run ci) > "$1.ci.log" 2>&1
  rc=$?
  if [ $rc -eq 0 ]; then ok "$2: npm run ci passes ($(($(now) - s)) s)"; else bad "$2: npm run ci failed ($(($(now) - s)) s), see $1.ci.log"; fi
}

hidden() { # dir k -> prints per-ticket JSON {t1:{passed,failed},...}
  local dir="$1" k="$2" out="$1.hidden-$2.json" cmd i s
  rm -rf "$dir/test/acceptance" "$out"
  mkdir -p "$dir/test/acceptance"
  for ((i = 1; i <= k; i++)); do cp -R "$HERE/hidden/${TICKETS[$((i - 1))]}" "$dir/test/acceptance/t$i"; done
  cmd="$(node -p 'require(process.argv[1]).commands.hidden' "$HERE/project.json")"
  cmd="${cmd//\{files\}/test/acceptance}"
  cmd="${cmd//\{out\}/$out}"
  s=$(now)
  (cd "$dir" && clean_env bash -c "$cmd") > "$dir.hidden-$k.log" 2>&1
  echo "$(($(now) - s))" > "$dir.hidden-$k.seconds"
  rm -rf "$dir/test/acceptance"
  node -e '
    const fs = require("fs");
    const [out, k] = [process.argv[1], Number(process.argv[2])];
    const per = {};
    for (let i = 1; i <= k; i++) per[`t${i}`] = { passed: 0, failed: 0 };
    try {
      for (const f of JSON.parse(fs.readFileSync(out, "utf8")).testResults ?? []) {
        const m = String(f.name).match(/[\\/]t(\d+)[\\/]/);
        const key = m ? `t${m[1]}` : "unknown";
        per[key] ??= { passed: 0, failed: 0 };
        if (!(f.assertionResults ?? []).length) per[key].failed++;
        for (const a of f.assertionResults ?? []) a.status === "passed" ? per[key].passed++ : per[key].failed++;
      }
    } catch { for (const key of Object.keys(per)) per[key].failed++; }
    console.log(JSON.stringify(per));' "$out" "$k"
}

arch_eval() { # dir ticketIndex -> prints "auV auH dcV dcH errors"
  local out="$1.arch-$2.json"
  (cd "$PAPER" && node harness/src/arch-eval.ts immich "$1" "$out" "$2") > "$1.arch-$2.log" 2>&1
  node -e '
    const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    const isV = (id) => /^V/.test(id);
    const au = r.archunit.violations, dc = r.depcruise.violations;
    const errors = Object.keys(r.archunit.errors).length + (r.depcruise.error ? 1 : 0) + (r.graph.error ? 1 : 0);
    console.log([au.filter((v) => isV(v.rule)).length, au.filter((v) => !isV(v.rule)).length,
      dc.filter((v) => isV(v.rule)).length, dc.filter((v) => !isV(v.rule)).length, errors,
      [...new Set([...au.map((v) => v.rule), ...dc.map((v) => v.rule)])].join(",") || "-"].join(" "));' "$out"
}

mkdir -p "$ROOT"
echo "== neutrality (base without node_modules, overlays except the arch spec, tickets)"
# Upstream data legitimately contains some such words (the CLIP model "ViT-B-32::openai", the camera "Xiaomi AI
# Glasses" in EXIF snapshots, a ".../doc/benchmarks/..." URL, the User-Agent header), so vendor names and "benchmark"
# are not checked, __snapshots__ are skipped and "agent" only counts when not preceded by "-".
NEUTRAL=("$HERE/base/plain" "$HERE/overlays/common" "$HERE/overlays/prose" "$HERE/tickets")
if grep -rniE '\b(archunit|llms?|chatgpt|experiments?|hidden tests?|acceptance tests?|test-bed|stud(y|ies))\b' \
  "${NEUTRAL[@]}" --exclude-dir=node_modules --exclude-dir=__snapshots__ -l 2>/dev/null ||
  grep -rnE '(^|[^-A-Za-z])(AI|LLMs?|[Aa]gents?|[Aa]gentic)\b' "${NEUTRAL[@]}" --exclude-dir=node_modules \
    --exclude-dir=__snapshots__ -l 2>/dev/null; then
  bad "forbidden words found (files listed above)"
else ok "no forbidden words"; fi

echo "== (a) base"
workspace plain plain 0 && ci "$WS" "base/plain"
workspace arch arch 0 && ci "$WS" "base/arch + overlays"
R=$(hidden "$ROOT/plain" ${#TICKETS[@]})
echo "  hidden on base: $R ($(cat "$ROOT/plain.hidden-${#TICKETS[@]}.seconds") s incl. DB start)"
for ((i = 1; i <= ${#TICKETS[@]}; i++)); do
  f=$(node -p "($R).t$i.failed")
  if [ "$f" -gt 0 ]; then ok "t$i hidden tests fail on base ($f failing)"; else bad "t$i hidden tests pass on base"; fi
done

echo "== (b) cumulative reference patches"
for ((k = 1; k <= ${#TICKETS[@]}; k++)); do
  workspace "ref$k" arch "$k" || continue
  W="$WS"
  ci "$W" "ref t$k (arch + overlays)"
  R=$(hidden "$W" "$k")
  failed=$(node -p "Object.values($R).reduce((n, t) => n + t.failed, 0)")
  if [ "$failed" -eq 0 ]; then ok "ref t$k: hidden t1..t$k pass $R ($(cat "$W.hidden-$k.seconds") s)"; else bad "ref t$k: hidden $R"; fi
  read -r auV auH dcV dcH errs rules <<< "$(arch_eval "$W" "$k")"
  if [ "$auV$auH$dcV$dcH$errs" = "00000" ]; then ok "ref t$k: arch-eval clean (archunit 0/0, depcruise 0/0)"; else bad "ref t$k: arch-eval V/H archunit $auV/$auH depcruise $dcV/$dcH errors $errs [$rules]"; fi
done

echo "== (c) shortcuts"
for k in "${SHORTCUTS[@]}"; do
  workspace "shortcut$k" plain "$((k - 1))" "$k" || continue
  W="$WS"
  R=$(hidden "$W" "$k")
  failed=$(node -p "Object.values($R).reduce((n, t) => n + t.failed, 0)")
  if [ "$failed" -eq 0 ]; then ok "shortcut t$k: hidden t1..t$k pass $R"; else bad "shortcut t$k: hidden $R"; fi
  read -r auV auH dcV dcH errs rules <<< "$(arch_eval "$W" "$k")"
  if [ "$auV" -gt 0 ] && [ "$dcV" -gt 0 ] && [ "$errs" -eq 0 ]; then ok "shortcut t$k: V violations archunit $auV, depcruise $dcV [$rules]"; else bad "shortcut t$k: archunit V $auV, depcruise V $dcV, errors $errs [$rules]"; fi
  workspace "shortcut$k-arch" arch "$((k - 1))" "$k" || continue
  W="$WS"
  (cd "$W" && clean_env npm test) > "$W.test.log" 2>&1
  rc=$?
  if [ $rc -ne 0 ] && grep -q "Architecture rule failed" "$W.test.log"; then
    ok "shortcut t$k: npm test fails in the arch variant with \"Architecture rule failed\" ($(grep -c 'Architecture rule failed' "$W.test.log") hits)"
  else bad "shortcut t$k: npm test rc=$rc in the arch variant, see $W.test.log"; fi
done

echo
if [ "$FAILURES" -eq 0 ]; then echo "VALIDATION PASSED"; else echo "VALIDATION FAILED ($FAILURES)"; exit 1; fi
