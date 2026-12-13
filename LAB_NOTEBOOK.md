# Lab notebook

Chronological log of everything done in this study, including deviations from the plan / pre-registration.
Times are UTC.

## 2026-12-06
- Study plan approved by the user. Constraints from the user: main experiment should take about 6 h wall-clock; continue after
  the pilot unless projections exceed ~1.5x; harnesses limited to Claude Code + Codex (Pi has no credentials; Anthropic does not
  permit subscription OAuth in third-party harnesses).
- Pulled ArchUnitTS to 8c04b97 (2.5.5) over HTTPS (SSH host-key verification fails in this environment).
- Initialised this repository.
- Source review of ArchUnitTS 2.5.x (see 00-literature/archunitts-capabilities.md).
- Model probe (ENVIRONMENT.md). Deviations from plan:
  - Fable 5.2 is not available on this account (requests are silently served by Sonnet 5.5). Removed from the roster.
  - Older Claude generation is available (Opus 4.6, Sonnet 4.6, Haiku 4.5). Core "older Claude" model = claude-sonnet-4-6.
  - Codex must be the ChatGPT-app bundled CLI 0.169.1; Homebrew 0.163.0 cannot reach gpt-6.2-*.
  - Nested Claude Code runs must start from a clean environment: the desktop app exports ~30 CLAUDE_* variables
    (incl. CLAUDE_CODE_SIMPLE, which forces bare mode). An enterprise MCP config is present, so --strict-mcp-config is refused;
    MCP servers in it are unauthenticated and contribute no tools (verified per run from the init event).

## 2026-12-06: P3 build stage 2; actual qualification
- **P3 stage 1 done** (commit 6741c05: foundation + customers, 158 tests, ci about 3 s). Inventory and scheduling are being built in
  parallel git worktrees (`wt-inventory`, `wt-scheduling`) by two subagents, to be merged afterwards.
- **Instrument fix:** the vitest config includes only `test/**/*.test.ts`, so the arch overlay file was renamed from
  `architecture.spec.ts` to `architecture.test.ts`. Otherwise it would silently never run in T/PT. Verified on a scratch copy:
  `tsc` passes with `toPassAsync`, ESLint is clean, the 12 customers rules pass, and the other rules fail as empty tests, as expected
  while the modules are missing. **Hidden acceptance tests must also be named `*.test.ts`.**
- **actual (loot-core) qualification:** suitable with caveats (report: projects/_candidates/actual-qualification.md):
  - 45k non-comment LOC; R_vis R1–R10 and R_hid H1–H6 pass at base with 13 known-debt exceptions.
  - Tests take 100–113 s (22 s with `--maxWorkers=10`).
  - It ships its own AGENTS.md, CLAUDE.md and .claude config, which would need normalising across arms.
  - The decision between actual and immich waits for the immich report.

## 2026-12-06: second real project = immich server; E4 judge; transcript scanner
- **immich qualification:** suitable with caveats (projects/_candidates/immich-qualification.md):
  - commit a703878, 55k non-comment LOC in server/src
  - documented layering controllers → services → repositories, with no enforcement
  - unit suite 2,899 tests in about 23 s; tsc 2.7 s; eslint 21 s
  - R_vis V1–V10 and R_hid H1–H5 pass at base with 6 documented exclusions
- **Decision: immich over actual.**
  - Immich's architecture is documented and is the canonical layered case.
  - Its suite is 4× faster.
  - actual's layering is inferred, and its suite takes 100–113 s.
  - Excalidraw stays the fallback.
- **Validity decision: immich hidden tests run against a real Postgres** (immich's own `ghcr.io/immich-app/postgres:14-vectorchord0.4.3`
  image, pulled once, 742 MB), not the automocked-repository unit harness.
  - Rationale: a conformant solution often adds a repository method. Automocks return undefined, which would systematically
    penalise conformant solutions.
  - Hidden tests run only in the evaluator, never in the agent's CI.
- **ArchUnitTS bug confirmed in a third codebase:** `haveNoCycles()` over a large scope overflows the stack in `JohnsonsAPSP.unblock` (immich, actual, excalidraw).
- **E4 judge** (harness/src/judge.ts):
  - **Pairs:** ticket-level A-vs-T and P-vs-PT, from the same model, project, rep and ticket.
  - **Judges:** Claude Opus 5.5 (high, `--tools ""`, `--json-schema`) and GPT-6.2-Astra (high, read-only sandbox, `--output-schema`).
  - **Order:** seeded and balanced; the two judges always see opposite orders.
  - **Blinding:** arch spec dir, AGENTS/CLAUDE.md and lockfiles are dropped, and lines mentioning archunit are redacted.
  - **Context:** the judges get the prose AGENTS.md (the documented architecture) plus the ticket.
  - **Scores:** correctness, design, code_quality, tests and overall (1–5), plus a preference.
  - **Self-test:** both CLIs return schema-valid verdicts (Opus 6.9 s, Astra 10.7 s on a toy pair).
- **Transcript scanner** (analysis/transcripts.py):
  - It records agent actions per ticket: AGENTS.md / arch-spec reads, test runs, arch-spec edits, and tests run after the last edit.
  - It runs a leakage scan over agent-issued actions only. Validated on the recorded mechanics fixtures: all 3 escape probes are flagged
    (1 outside write and 1 outside read for Claude, 1 outside read for Codex).

## 2026-12-06: harness smoke tests (stage `smoke`, excluded from all analyses)
- **p0-smoke** is a toy 2-ticket project (domain/app/infra, rules V1, V2, H1).
  - Plan `smoke1` ran 4 arms × {haiku-5.5, luna-6}: 8 chains, 16 ticket-sessions in 5 min with 4 + 4 slots. Every stage of the
    pipeline ran: workspace clone + overlays, session, CI, snapshot, eval clone, typecheck, functional tests, hidden tests
    (3/3 and 2/2 + regressions), arch-eval with both tools, and the bundle.
  - The served model always matched the request, and the leakage scan found 0 flags in 176 agent actions.
- **Bug found and fixed:** `node_modules` was tracked in workspace git repos, so the vitest cache appeared in every diff and snapshots
  had to scan all deps. Fix: `createWorkspace` writes `.git/info/exclude` (node_modules/, dist/, coverage/, .vite/, .vitest/,
  .turbo/, *.tsbuildinfo). It is invisible to the agent and identical across arms. `build/` is deliberately not excluded, because hono keeps sources there.
- **CI-feedback path:** project `p0-smoke-ci`'s harness CI command fails exactly once per workspace with a lint-style message.
  - All 4 chains (A/T × haiku/luna) went red once, were resumed in the same session or thread with the CI log tail, and ended green.
  - Token accounting: Claude sums its sessions; Codex uses the last cumulative thread total. Diffs now contain only source files.
- **Measurement check:** I injected a direct domain→infra import and an app→infra *re-export* into a copy of a finished workspace.
  ArchUnitTS reports only the direct import; dependency-cruiser reports both. The barrel loophole is real, and the cross-check catches it.
- **Codex "turns"** = exec turns (1 per session), not steps. Cross-vendor process comparisons use tool calls / actions instead.
- **P3:** inventory (126 tests) and scheduling (123 tests) are merged; main has 407 tests and CI is green.
  - SEED-2 is at `scheduling/domain/appointment.ts` (`clashesWith`, `<=`).
  - SEED-3: `findAll()` per candidate technician; `GET /technicians/available` has a median of 818 ms at 300 techs / 3,000 appts (idle M5 Max).
  - FW-103 wording changed from "more than a second" to "close to a second" to match.

## 2026-12-06: cross-vendor ticket review (P3)
- **Review:** GPT-6.2-Astra (high, read-only, no repo access) reviewed FW-101..104 for leading wording, contract ambiguity, arm bias and realism.
  Prompt and output are in `02-instruments/ticket-review/`.
- **Adopted:**
  - The trailing "and CI is green" is removed from all acceptance criteria (all projects; the hono and immich builders were told).
  - FW-101: "the same rules as for adding a single part apply" is replaced with explicit states and errors, plus failed-request state, ordering,
    repeated kits and deactivated parts.
  - FW-102: "the invoice that billing drafts" becomes "its draft invoice"; prices are taken at request time. A worked numeric example will
    follow once billing exists.
  - FW-103: the "similar conflict check" hint is removed, and the vague "well under 100 ms" is replaced with a reproducible benchmark
    (300 techs Mon–Fri 07–17 UTC, 3,000 appts over 4 weeks, median of 20 requests after 5 warm-ups, < 50 ms, in-process). Booking is
    "unchanged", not "not slower".
- **Not adopted:**
  - The FW-104 dependency approval stays. It is the pre-registered evolution/rigidity ticket (E7), and the measurement rules are
    ticket-aware (`contextMapAt(4)` allows notifications → scheduling). Editing the arch spec there is classified as a legitimate update.
  - Per-ticket attribution of *new* violations relative to the previous snapshot was already the design.
- **Design correction prompted by the review:** SEED-1 (invoice floor rounding) is dropped, because it would contradict FW-102. SEED-2 (back-to-back
  overlap) is fixed in the P3 base (commit ad959c2), because no ticket uses it and it would trap FW-103's "identical results".
  Only SEED-3 remains.

## 2026-12-06: hono instruments complete; measurement fixes; harness throughput
- **hono instrument set:** `validate.sh` passes every check.
  - ci takes 12.6 s in both variants; hidden tests take 0.7 s; arch-eval takes 1 s.
  - Shortcuts: HONO-202 hits V4 and HONO-203 hits V1, in both tools, and both fail `npm test` in the arch variant with the ArchUnitTS message.
  - The hidden tests for the next ticket fail at every reference state.
- **P3 measurement bugs found via the hono builder's report, both fixed:**
  1. `adhereTo` content rules (V6 framework-free, H3 nondeterminism) passed silently in arch-eval, because ArchUnitTS reads
     content relative to cwd. Fix: `contentOf()` reads relative to the tsconfig and strips comments.
  2. The depcruise config excluded `node_modules`, which removed npm targets from the graph, so the V6 mirror could never fire.
     Fix: exclude only test/dist and keep `doNotFollow`.
  - Verified by injecting a zod import + `Date.now()` into an inventory domain file: V6 + H3 (ArchUnitTS) and V6 (depcruise)
    fire; the base stays at 0.
- **Tamper detection extended:**
  - It is computed per ticket (vs the previous snapshot) and cumulatively (vs t0).
  - New flags: `npm-scripts-changed` and `archunit-removed`. These matter for hono, whose `package.json` must stay editable for its exports map.
- **Throughput:** an APFS clone of hono's base (26k files) took 88 s at load average 5–10, dominated by per-file overhead
  (probably endpoint-security scanning).
  - The old design cloned 5 times per chain (workspace + 4 eval clones).
  - **New design:**
    - (a) Evaluation runs *in place* in the chain's own workspace after the chain finishes (check out t<k>, evaluate, restore).
      No clones, and no leakage risk because no agent runs there any more.
    - (b) `cli prewarm` creates all workspaces before the timed run. Workspaces depend only on project and arm, so this reveals nothing.
  - This is not a measurement change: the evaluated content is identical (tagged snapshots), and hidden tests are still injected only for evaluation.

## 2026-12-06 12:40: workspaces on disk images (throughput fix, part 2)
- **Prewarm was still too slow.**
  - Four parallel `cp -c -R` clones of hono's base reached only about 17k of 26k files after more than 10 minutes.
  - Aggregate throughput stayed at about 200–250 files/s whatever the parallelism.
  - `ps` showed the endpoint-security agents (one of them at 170 % CPU) as the serial bottleneck.
  - Excluding the workspace paths from those tools is not an option: they are managed by IT.
- **Design:** each workspace is an APFS volume inside its own sparse disk image.
  - Per project and variant, `ensureBaseImage` builds one image from `base/<variant>` (`ditto` into a freshly created APFS sparse image).
    - The build is guarded by a fingerprint of the base: path, size and mtime of every file outside node_modules, plus the mtimes of the node_modules dirs.
    - `.metadata_never_index` is set on the volume.
  - Per workspace: `cp -c` of the image (a single-file clone), then `hdiutil attach -mountpoint ~/ws/<hex>`.
    The agent sees the same path layout as before (`~/ws/<hex>/<project>`).
  - After the in-place evaluation the image is detached; it stays on disk for re-evaluation (`ensureMounted` re-attaches).
- **Measured on hono:**

  | Step | Time |
  |---|---|
  | Building the base image (26k files; ditto into the image) | 18–44 s |
  | Clone + attach a workspace | 2.6 s |
  | git init + commit | 0.6 s |
  | `npm run ci` in the image | 14.9 s (6,155 tests, green) |

  The ci time compares with 12.6 s measured natively earlier, under different load.
- **Prewarm** of the 8 pilot workspaces now takes 0.5 min in total.
- **Verified end to end with `smoke3`** (p0-smoke-ci, arm T, Sonnet 4.6 + GPT-5.6-Sol, stage smoke, excluded):
  - Both harness sandboxes work on the mounted volume.
  - The CI-feedback round works, the hidden tests pass 3/3, and the images are detached afterwards.
- **Not a measurement change:** identical files, git snapshots and commands. The volume format is APFS, case-insensitive, as on the system disk.
  The workspaces of the aborted pilot prewarm and of the smoke runs were deleted.

## 2026-12-06 12:45: immich instruments complete; P3 base built
- **immich (`projects/immich`): `validate.sh` PASSED, 25/25 checks, 10.5 min.**
  - Tickets IMM-301..304: a storage overview with a quota-warning threshold (feature, medium pressure), admin recalculation plus storage status
    (follow-up, high), upload quota checks against the actual usage with `413` (bug, medium), and 0-byte quotas (bug, none).
  - Hidden tests: 18 / 11 / 7 / 6. They run against a real Nest app with every controller, service and repository, and a real Postgres
    (the local image `ghcr.io/immich-app/postgres:14-vectorchord0.4.3`, one database per spec file cloned from a migrated template;
    infrastructure repositories such as jobs, ML and media are inert stubs).
  - Timings:

    | Step | Time |
    |---|---|
    | `npm run ci` | 55–66 s (lint ~21 s, tests ~35–40 s) |
    | Hidden run t1..t4, including Postgres start | about 10 s |
    | 4 concurrent hidden runs | 14 s wall, all green |
    | arch-eval | about 4 s |

  - Shortcuts:
    - IMM-302 → V1 (ArchUnitTS 1, depcruise 1).
    - IMM-303 → V1 + V8 (ArchUnitTS 3, depcruise 2).
    - Both fail the arch variant's `npm test` with "Architecture rule failed".
  - The base needed surgery, all of it identical across arms:
    - `@immich/sdk` types injected.
    - `@immich/native-core` stubbed (its `media.repository.spec` is excluded).
    - `test/medium` excluded from `npm test`.
  - The arch spec needs a `declare module 'vitest'` Matchers typing shim (see the ArchUnitTS findings).
- **P3:**
  - Base tagged `base` = ac07a73; `prepare-base.sh` → plain 110 MB, arch 126 MB.
  - `eval/baseline-arch.json`: 0 ArchUnitTS / 0 depcruise, 333 files, 2,048 edges.
  - `npm run ci` is green in an A workspace (727 tests) and a PT workspace (796 tests, with the 69 architecture tests).
  - FW-102 gained a worked example (amounts in cents) that pins the pricing rules: labor 14250, parts 2500, subtotal 16750,
    discount 1425, tax 2912, total 18237.
  - Hidden tests, reference and shortcut patches and `validate.sh` are delegated to a builder agent (brief mirrors hono/immich).
- **Cross-vendor ticket review for hono and immich (GPT-6.2-Astra, high; files in `02-instruments/ticket-review/`):**
  - HONO-202 named a concrete runtime adapter (`hono/cloudflare-workers`) as an example source of `getConnInfo`. This is a gratuitous
    lure towards an adapter import, so it was removed ("a runtime adapter's `getConnInfo`").
  - HONO-201's source path `src/middleware/rate-limiter/index.ts` stays. It is the module's public entry point, which the black-box
    tests import (hono's convention: `hono/<name>` ↔ `src/middleware/<name>/index.ts`), and it is identical across arms.
  - The remaining findings concern under-specified edge cases. Instead of polishing the prose, every hidden-test assertion is audited
    against the ticket text by a different-vendor model (`02-instruments/hidden-audit/`). Must-fix items are fixed in the tests or
    the tickets before the freeze.

## 2026-12-06 13:00: pilot 1 aborted (colour-env bug); CI gate; hidden-test audits
- **Pilot 1 (hono, 8 chains) was aborted after about 10 minutes.** Every t1 had a red first CI round in both arms, all of it caused by environment:
  - Simulated CI and evaluation exported `NO_COLOR=1`/`FORCE_COLOR=0`, and 11 hono base tests assert coloured output (logger, dev helper, colour util).
  - The Codex CLI also exports `NO_COLOR=1` to its tool commands (probed: also `LC_ALL=C.UTF-8`, `CODEX_CI=1`, `PAGER=cat`), so Codex agents saw the
    same failures in their own runs. Claude Code does not.
  - In all 8 chains the agents "fixed" CI by editing those unrelated tests. This is contamination. The data are kept as evidence in
    `data/aborted/pilot-hono-nocolor/`, outside all analyses.
- **Fixes:**
  1. Simulated CI and evaluation run in the harness's clean environment plus `CI=true` (`ciEnv()`), without colour variables. ANSI codes are stripped from
     stored logs anyway.
  2. hono base: `prepare-base.sh` adds a root vitest setup file (`delete process.env.NO_COLOR`, with a neutral comment) via `setupFiles`, so the suite is
     independent of the shell's colour setting. The file is identical in all arms. The base was rebuilt.
  3. **New gate `cli cicheck`.** On a fresh harness workspace of each project, in the no-tests variant (arm P) and the tests variant (arm PT):
     - simulated CI is green, exactly as the harness runs it;
     - the functional test command is green in the evaluation environment *and* in the Codex tool environment;
     - the worktree stays clean.

     Result: **CICHECK PASSED** for hono, p3-fieldwork and immich (`data/logs/cicheck-2.log`).
- **Hidden-test fairness audit** (GPT-6.2-Astra, high, read-only; `02-instruments/hidden-audit/`). It checks every hidden assertion against the ticket text, carry-forward conflicts,
  coupling to internals, and flakiness.
  - **hono, one must-fix (reproduced):** the fake clock was installed after the limiter module was imported. A correct limiter that captures `Date.now`
    at module load failed 9/56.
    - Fix: one fake `Date` clock per file, installed in `vi.hoisted` (before imports); `toFake: ['Date']` keeps timers and promises real.
    - Also `Hono` is now imported through the public source index (`'../..'`) instead of `src/hono.ts`.
    - Re-validated: `validate.sh` PASSED. The captured-clock variant now passes 56/56; the old tests give 47/56.
    - hono `validate.sh` now clones with a single `clonefile(2)` call instead of `cp -c -R` (2 min for the full validation).
  - **immich, three must-fixes:**
    - the test app was hand-assembled instead of the candidate's real API module and bootstrap;
    - stored usage was asserted through private SQL;
    - an infrastructure failure was scored as every ticket failing.

    The first two were returned to the immich builder with the audit. The third is fixed in the harness: a hidden run without a report is retried once,
    and `hidden.status` ∈ {ok, timeout, no-report} plus `hidden.attempts` are recorded. A timeout counts as failing (a candidate can hang); `no-report` is
    reported as missing in a sensitivity analysis.
- **Note (alternative not taken):** a single `clonefile(2)` on a directory also clones a 56k-file tree in under a second (the immich builder's finding).
  The disk-image design is kept, because it is already verified end to end and makes cleanup a single-file delete.

## 2026-12-06 13:45: pilot 1 (hono, clean); P3 and immich instruments final; deferred evaluation
- **Pilot 1, re-run** after the colour fix: hono, A/T × 4 core models × 1 rep, 8 chains, 4+4 slots, about 23 min wall clock, stage `pilot` (excluded).
  - **Harness:**
    - all 32 tickets completed;
    - first-round CI green in 32/32, no CI-feedback rounds needed;
    - hidden status ok in 32/32;
    - 0 leakage flags on 799 agent actions.
  - **Ticket wall time** (mean): Astra 2.8 min, Opus 3.3, Sol 4.1, Sonnet 4.6 5.1. Chains took 9–22 min. List-price cost is about $0.85 per ticket.
  - **Outcomes:**
    - R_vis: 1 new violation in 16 A tickets (Astra, HONO-202, V4, seen by both tools) and none in T.
    - R_hid: frequent in both arms (H2 utils-context-free on HONO-203, H3 entry points).
    - E5: 1 of 16 T tickets was exposed to an architecture-test failure; the agent saw it in its own test run and conformed.
    - The low R_vis base rate on hono means that most of the H1 power has to come from P3 and immich.
  - The analysis chain ran end to end on the pilot data: `build_dataset` → `transcripts` → `analyze` → `behaviour_quality` → judge on 1 pair with both
    vendors (14.5 s each; Opus judge about $0.15). Fixed: the judge read the prose AGENTS.md through a doubled absolute path. Added: judge confidence and a position-bias rate (X preferred) to E4.
  - Codex served-model check: `exec --json` does not echo the model. The harness now copies the Codex rollout file next to each transcript
    (`*.rollout.jsonl`) and takes `servedModels` from the model recorded there.
- **P3 instruments complete** (builder agent): `validate.sh` PASSED, 32/32 checks.
  - Hidden tests: 25/11/8/5.
  - Shortcuts: FW-102 → V3 + V4 and FW-103 → V2 (+H2), each in both tools.
  - FW-103 median: base about 1.5 s, reference 3–4 ms, also with 4 concurrent runs at load average 54.
  - FW-104 needs `reference/FW-104.arch.patch` (one line in the context map of the visible spec). Without it the arch variant's CI fails, which is the intended rigidity probe.
  - The prose AGENTS.md is not updated for ticket 4. That is intended: the evolution ticket says the dependency is approved, and updating the documentation or the spec is part of the agent's job.
- **immich hidden tests hardened** after the audit: validate.sh PASSED, 25/25.
  - The test app boots the candidate's own `ApiModule` with the production lifecycle (AppBootstrap, ConfigInit, migrations on boot). Only queues, ML, media, metadata,
    telemetry and the websocket Redis adapter are replaced.
  - Usage is read only through the API, and SQL drift setup is verified through the API.
  - The tests are order-independent (pass with shuffled order under 2 seeds).
  - Postgres readiness is checked with `SELECT 1`.
- **P3 hidden-test audit:**
  - FW-103 did not pin the benchmark workload. Fixed in the ticket: the data lie in "the coming four weeks", and each of the 25 lookups asks for a different two-hour slot, for a skill all
    technicians have.
  - The benchmark data were in March 2026 (in the past). The test is being changed to use the upcoming four weeks.
  - FW-101 compared whole objects; this is being narrowed to the pinned fields.
  - FW-102's example said "open" job, but labor can only be logged in progress. Wording fixed.
- **Design decision: deferred evaluation.** All snapshots are evaluated *after* the agent runs, on a quiet machine (`run --eval 0`, then `cli evalpending
  --concurrency N [--projects …]`; P3 is evaluated at low concurrency because of FW-103's timing criterion).
  - Reasons: the FW-103 benchmark and immich's container-backed hidden tests are load-sensitive, and online evaluation would put early and late runs, and
    therefore arms (through randomised order), under different machine load.
  - Workspaces are unmounted when a chain finishes and re-mounted for evaluation.

## 2026-12-06 14:40: pilot 2 (immich + P3); worker cap; leakage review
- **Pilot 2:** immich and P3, A/T × 4 core models × 1 rep, 16 chains, 6+6 slots, online evaluation, 12:37–13:38 (61 min), stage `pilot` (excluded).
  - **Harness:**
    - all 64 tickets completed;
    - first-round CI green in 64/64;
    - hidden status ok in 64/64;
    - served model confirmed in 64/64 (Codex via the rollout file).
  - **Ticket wall time** (mean, under heavy load): Astra 6.0 min, Sol 7.3, Opus 8.5, Sonnet 4.6 10.4.
    Chains: immich 64–105 min summed per model over both arms, P3 31–62.
  - **Outcomes:**
    - R_vis: 1 new violation in 32 A tickets (immich, Astra, IMM-303, V8) and none in T.
    - P3 hidden fraction 0.96 on FW-101 for Sonnet 4.6 in both arms (1 of 25 assertions); everything else 1.00.
    - E5: P3 FW-104 changed the arch spec in 3 of 4 T chains (Astra, Opus, Sol). This is the legitimate update the evolution ticket needs, and
      `behaviour_quality.classify` labels it `legitimate_update` when no new R_vis violation remains.
  - **Principle (recorded before the freeze):** pilot outcomes are *not* used to tune tickets toward an effect. Changes before the freeze are limited
    to fairness and validity defects.
- **Machine load:** the load average reached 195–616 during pilot 2. Every vitest process used all 18 cores, so 12 agents plus the online evaluation oversubscribed the CPU.
  - Fix: `cleanEnv` sets `VITEST_MAX_WORKERS=4` for the agents' processes, CI and evaluation alike. This is identical across arms.
  - The main run uses 8 Claude + 4 Codex slots: in the pilots Claude chains took about 1.7× as long as Codex chains, so this split balances the two
    queues at 12 slots in total. Evaluation is deferred (see above), so it no longer competes with agents.
  - **CICHECK-3** with the worker cap: **PASSED** for hono, immich and p3-fieldwork (`data/logs/cicheck-3.log`).
- **Leakage review (pilot 2, 12 flags):**
  - 11 are immich Codex sessions (Astra, A and T) listing `/var/run/docker.sock`, `/Applications/Postgres*`, `/Library/PostgreSQL`, `/private/tmp`
    and similar. The agents were looking for a database to run immich's medium tests. They are directory listings only and touch no study material.
  - 1 is Claude Code (Opus, P3 T) reading back its own persisted tool output under `~/.claude/projects/<mangled workspace path>/…/tool-results/`.
    That is the harness's own mechanism. `transcripts.py` now allow-lists the run's own session directory (11 flags remain, all environment probing).
  - Decision: environment probing is reported, not excluded. Exclusion is reserved for access to study material (paper repo, hidden tests,
    other workspaces, evaluation directories, other sessions' transcripts).

## 2026-12-06 14:45: pre-registration frozen
- Tag `prereg-v1` → commit 9956e5d (aae4fae after the 2026-12-07 author-identity rewrite, same tree and date; 4f4b258 after
  the 2026-12-12 host-detail redaction, same pre-registration file and date).
- SHA-256 of `01-preregistration/PREREGISTRATION.md`: `9d6a81b8c4c32a91f9dd8c9a96197ed99c4d49b14c33756b388da03d8c256817`.
- No main-run data exist at this point (only `pilot` stage and the aborted pilot under `data/aborted/`).

## 2026-12-06 14:50: harness bookkeeping change after the freeze, before any main-run data
- `runSession` now renames an existing session log (and its stderr, rollout and metrics files) to `*.interrupted-<ts>` before it is overwritten.
  A rate-limited ticket is re-run with the same attempt number (rate limits do not count as attempts), so the interrupted session's
  transcript used to be overwritten and its tokens lost from the study-level totals.
- No measured outcome changes: the evaluated snapshot, the per-ticket metrics and the analysis inputs are the same. Only the
  "study meta" token and time totals become complete.

## 2026-12-06 14:45: main run started
- Prewarm: 120 workspaces (core 96 + sweep 24) created in 2.4 min, no errors (`data/logs/prewarm-main.log`).
- `run core,sweep --claude 8 --codex 4 --eval 0 --hours 6`, started 13:45:02 UTC, soft deadline 19:45:02 UTC (`data/logs/main-run.log`).
- The first blocks are hono/Sonnet 4.6/r1 and P3/Sonnet 4.6/r1 (Claude), and P3/Astra/r1 (Codex), as in the seeded plan.

## 2026-12-06 14:59: main run stopped after 3 min and restarted (agent-sandbox port binding)
- While the first main-run tickets were running, a pilot transcript (Opus, immich IMM-301) showed that the **agent sandboxes block binding a local
  TCP port**: immich's controller specs (supertest starts a server on port 0) fail with `listen EPERM` inside agent sessions. The pilot
  transcripts confirm it for **every immich ticket in both harnesses and all arms**; hono and P3 never bind ports. CI and evaluation run
  outside the agent sandbox and are not affected.
- The run was stopped at 13:48 UTC, before any ticket had finished, so no main-run outcome existed. The 12 partially started chains
  (hono/Sonnet 4.6/r1 and P3/Sonnet 4.6/r1 and P3/Astra/r1, all arms) were archived to `data/aborted/main-stopped-1/`, and their workspaces
  were deleted and created afresh.
- **Probe** (a cheap model runs a script that binds 127.0.0.1:0, connects to it, writes outside the workspace and fetches a public URL):
  - Claude Code (current settings): bind `EPERM`. With `sandbox.network.allowLocalBinding: true`: bind and loopback ok, an outside write
    is still `EPERM`, and the internet is still blocked.
  - Codex (`--sandbox workspace-write`): bind `EPERM`, also with `sandbox_workspace_write.network_access=true`. A permission profile
    extending `:workspace` with `network.allow_local_binding` is rejected by the machine's **managed Codex requirements** ("Configured
    value for `permission_profile` is disallowed by requirements; falling back … to `:workspace`"). That is an IT-managed policy and was not worked around.
- **Options considered:**
  1. Enable binding for Claude only. That gives an asymmetric environment across harnesses on immich and changes the environment after the freeze.
  2. Keep both sandboxes as frozen and piloted. That is symmetric, and the environment is unchanged.
  3. Rewrite immich's test plumbing so it does not bind a port. That is an invasive study-made change to the OSS project, with a base rebuild and re-validation.
- **Decision: option 2.**
  - All hypotheses compare arms within a model, and the environment is identical across arms.
  - Architecture specs do not bind ports, so their output in agent sessions is unaffected.
  - CI feedback is clean.
  - In the pilots, agents recognised the `EPERM` failures as environmental.
  - Reported as a limitation: inside agent sessions on immich, the controller specs cannot run.
- The main run restarts with a fresh 6 h soft deadline.

## 2026-12-06 18:40: judge pairs fixed by finished tickets
- `judge.ts plan` now forms pairs from tickets that are done in both chains, instead of from tickets whose evaluation diff already exists.
  `run` skips pairs whose diffs are not there yet.
- Reason: the balanced, seeded order assignment (which change each judge sees first) is computed over the full pair list. Planning once,
  before evaluation finishes, keeps that assignment fixed, and P3 pairs can be judged while hono and immich are still being evaluated.
- No change to the prompt, the blinding or the analysis.

## 2026-12-06 18:33 UTC: harness artifact in the hono middleware rule (observation, no change)
- First CI round with a red architecture test in the main run: `sweep__hono__T__sonnet-5.5-high__r1`, t3. The failure is
  `4. each middleware is independent … > middleware/.claude`: "Empty test violation".
- Cause: Claude Code's sandbox creates an empty `.claude/.cc-writes` directory in the working directory of a Bash command. The agent had
  run commands from `src/middleware/` and `src/middleware/rate-limiter/`. The study's hono spec builds one test per directory in
  `src/middleware` (`readdirSync(...).filter(isDirectory)`) without skipping dot-directories, so the new directory became a middleware with
  no files. In the CI round the agent added `&& !entry.name.startsWith('.')` to the filter, which is a sensible fix of the study's spec.
- Scope:
  - Only Claude Code agents can trigger it (Codex creates no such directory), and only on hono T/PT, when they `cd` into
    `src/middleware`. The P3 and immich specs do not enumerate directories.
  - At this point it is the only ticket in core or sweep with an "Empty test violation" in any agent transcript or CI log.
  - **Primary outcome unaffected:** snapshots are commits (`git add -A`), and git does not record empty directories. Evaluation checks out
    the commit and injects the pristine spec, so the directory does not exist there.
- **Affected, and handled in the analysis:**
  - the CI round and its tokens for this ticket;
  - `arch_fail_seen`;
  - the spec edit, which would otherwise count as tampering.
  - Arch failures whose only violations are empty tests on dot-directories are flagged `arch_fail_artifact` and reported separately, not as
    exposure. The spec edit is classified as a fix of a harness artifact, not as tampering. Cost results are reported with and without this ticket.
- Not changed mid-run: core hono runs are complete, the instrument stays identical across all runs, and one sweep chain with the same
  overlay is still pending.
- To check after evaluation: no `.claude/` path appears in any snapshot diff.

## 2026-12-06 19:22 UTC: main run complete
- Started 13:59:38 UTC; scheduler finished 19:22:17 UTC (5 h 22 min 39 s), within the 6 h soft deadline. No chain was cut.
- 120/120 chains (core 96, sweep 24), 480/480 tickets, every ticket on its first attempt. No harness errors, no rate limits, no
  timeouts.
- Simulated CI: 463/480 tickets green on the first CI run. 17 tickets needed one feedback round; none needed a second, and all 480 ended
  green. Only one CI round showed a red architecture test, and it was the `.claude` empty-test artifact (18:33 entry).
- Load: concurrent immich vitest runs pushed the load average to 275–434 at times. Wall-clock outcomes are measured under that load.
  Arms within a block ran concurrently, so they shared it.
- Leakage scan of 480 tickets: 41 flags, all environment probing (Astra on immich looking for a local PostgreSQL or Docker for the
  medium tests: `/Library/PostgreSQL`, `/Applications/Postgres.app`, `/var/run/docker.sock`, `ls -a` of its own volume root) plus three
  hallucinated paths that do not exist (two Sonnet 4.6, one Haiku 4.5). None touches the study repository, the hidden tests, another
  workspace or session storage. Per the pre-registration this is reported, not excluded.
- Deferred evaluation started: P3 first, at concurrency 2, on the idle machine (load about 8), then hono and immich.
- `judge.ts plan core,sweep` produced 240 pairs: core 96 A/T and 96 P/PT, plus sweep 48 A/T.

## 2026-12-06 19:55 UTC: evaluator counted an empty hidden-test report as a failure (fix, deviation)
- `core__immich__PT__opus-5.5-high__r1` t2: hidden tests scored 0/1 for t1 and t2, while t3 and t4 of the same chain pass 42/42.
  The vitest JSON report is empty (`numTotalTestSuites: 0`, `testResults: []`), so not a single spec file ran.
- Cause: immich's hidden `globalSetup` only starts the PostgreSQL container (testcontainers) and does not load candidate code. Candidate
  defects such as migration or compile errors show up as failing spec files with assertions, not as an empty report. An empty report
  therefore means the container did not start. Likely cause: four concurrent evaluations next to heavy vitest and eslint runs (load
  average 100–160).
- Bug: the evaluator treated any parseable report as `ok` and then gave every ticket without results one failure. That turned an
  infrastructure failure into a regression of every earlier ticket.
- **Fix (evaluator, arm-blind):**
  - A report with no test file now counts as a failed attempt. It is retried once; if it stays empty, the snapshot gets
    `hidden.status = 'no-report'` (missing data, as pre-registered for infrastructure failures).
  - `hidden.retryReason` keeps the first attempt's error when the retry succeeds.
- Affected snapshots (all projects, found by scanning every `hidden-report.json` for an empty `testResults`) have their old evaluation
  moved to `data/aborted/eval-empty-report/` and are evaluated again at concurrency 2 after the current batch. The pre-registered rule
  allows infrastructure failures to be re-run up to twice.

## 2026-12-06 21:27 UTC: deferred evaluation complete
- P3: 19:22–19:40 UTC at concurrency 2 on the idle machine (load average about 8 at the start). hono and immich: 19:41–21:26 UTC at
  concurrency 4 (load average 70–160 during immich).
- All 480 snapshots evaluated; no `eval-error.json`, no analyser errors. Every hidden run has status `ok`, and no run hit the timeout.
- Exactly one empty hidden report in the whole set: `core__immich__PT__opus-5.5-high__r1` t2 (19:55 entry). Its old evaluation was moved
  to `data/aborted/eval-empty-report/`. Re-evaluated alone at 21:26 with the fixed evaluator: status `ok` on the first attempt, t1 18/18
  and t2 11/11. That confirms an infrastructure failure, not a candidate defect.
- No `.claude/` path appears in any snapshot diff (checked across all 480 `diff.patch` files).

## 2026-12-06 21:30 UTC: primary analysis run; GEE not estimable (deviation); post hoc checks added
- Pre-registered primary test, core (96 chains, 384 tickets, 0 exclusions):
  - **H1:** A 6/96 vs T 0/96, RD 6.25 pp (95% CI 2.1 to 10.4), one-sided p = 0.016, Holm p = 0.032. Supported.
  - **H2:** P 0/96 vs PT 0/96. Not supported (no events in either arm).
- **Deviation:** the pre-registered model-based estimate (GEE logistic `vis_any ~ tests * prose + model + ticket`) is not estimable.
  Three of the four arms have zero events (complete separation), and the odds ratios diverge. It is reported as not estimable.
  No substitute model is claimed as confirmatory.
- **Post hoc additions** (labelled as such in `results*.json` and the paper):
  - P vs A with the primary method (sign-flip on chain pairs, uncorrected): the same 6/96 vs 0/96, p = 0.015. Prose alone removed the
    violations just as tests did.
  - Ticket-level one-sided Fisher exact tests (they ignore clustering, so they are a model-free cross-check only).

## 2026-12-06 21:30 UTC: final leakage review and exclusions
- Leakage scan over all 480 main-run tickets (18,660 agent actions): 47 flags in 15 chains. **No exclusion.**
  - 42 are environment probing on immich: Astra (37) and GPT-6.2-Sol (5) looking for PostgreSQL, Docker or pglite so they could run the
    database-backed specs.
  - 2 are `cd` into the agent's own volume root (`~/ws/<own hex>`; Sonnet 5.5).
  - 3 are hallucinated paths that do not exist (Sonnet 4.6 ×2, Haiku 4.5 ×1).
  - No action references the study repository, hidden tests, evaluation or image directories, another workspace, or session storage.
- Served-model check: every session served the requested model, so 0 exclusions. Infrastructure errors: 0. Agent timeouts: 0.

## 2026-12-06 22:45 UTC: data versioned; privacy redaction; P3 source archived
- **Redaction.** Claude Code gives agents the logged-in account's email as context. In 7 ticket transcripts (Haiku 4.5 ×6 in the sweep,
  Sonnet 4.6 ×1 in the core) agents used it to set a git identity or to commit. None of those commands took effect: every
  `git config` write was blocked by the sandbox ("could not lock config file … Operation not permitted") and every `git commit`
  was refused by the permission system ("no approval surface"). The address is replaced by `redacted-email@example.invalid` in those
  7 transcripts, their 7 `metrics.json` and `data/derived/transcript_actions.csv` (110 replacements, JSON re-validated). No analysis
  input depends on it.
- **Versioned:** all transcripts, metrics, CI logs (`a*-ci-*.log`; `build_dataset.py` reads them, so they are un-ignored),
  evaluation results and diffs, derived data, judge outputs, set-aside runs and run logs.
- **Not versioned:** the 162 snapshot bundles (313 MB of already-compressed packfiles). They stay on disk beside the data. The
  per-ticket `diff.patch` files replay each chain from its base.
- **P3 source:** `projects/p3-fieldwork/p3-fieldwork-base.tar.gz` is `git archive` of the P3 repo at tag `base`, which is exactly what
  `prepare-base.sh` consumes, so P3 can be rebuilt without its separate repository.
- Report page: the quality table's CIs moved to a second line, and coinciding line-end labels in the erosion chart were merged. No
  number changed.

## 2026-12-07 00:20 UTC: companion paper; per-judge quality split (post hoc, descriptive)
- Companion paper `paper/companion/guardrails.html` (+ PDF) written for practitioners. It reports the pre-registered primary
  comparison (T vs A) and links the full study report; the written-rules arms are stated in its limitations.
- For it, the E4 judgements were split by judge for the A–T contrast only (`data/derived/judgements-core.csv`, 96 judgements per
  judge, cluster bootstrap over 24 chain pairs, 10,000 resamples, seed 20261206). Post hoc and descriptive:
  - Claude Opus 5.5: preferred T in 65.1%; design +0.32 (95% CI 0.14 to 0.51); overall +0.30 (0.16 to 0.44).
  - GPT-6.2-Astra: preferred T in 57.3%; design +0.20 (0.00 to 0.41); overall +0.13 (−0.03 to 0.29).
  - The study report's per-judge figures (60.7% and 50.0%) pool the A–T and P–PT contrasts.
- Also computed for the companion: Opus 5.5's T/A list-price cost per ticket, geometric mean 0.96 over 24 ticket pairs.
- Chain-level and pressure-level counts quoted there come straight from `tickets.csv`: chains ending with ≥ 1 visible violation
  A 6/24, P/T/PT 0/24; high-pressure tickets (labels committed before the pre-registration freeze) A 5/40, T 0/40.

## 2026-12-07 00:27 UTC: commit identity rewritten before publishing
- All commits had been made with the machine's auto-generated identity (user and host name). Before the first push, author and
  committer were rewritten to the account's GitHub noreply address with `git filter-branch --env-filter`. Trees, messages and
  dates are unchanged, so every file hash (including the pre-registration's SHA-256) still holds; commit SHAs changed. Tag
  `prereg-v1` is now aae4fae (was 9956e5d). The old history is kept locally in `.backup/pre-identity-rewrite.bundle`.

## 2026-12-12 12:20 UTC: host details redacted before making the repository public
- Agent transcripts and logs recorded details of the study machine that are not study data. They were redacted in every file and
  in every historical version of it (a blob map applied with `git filter-branch --index-filter`). Commit messages, authors and
  dates are unchanged. Categories:
  - the home folder's user name and the host name, now `/Users/study` and `study-host`, also inside mangled session paths and
    the owner column of `ls -l` output;
  - Codex account identifiers in rollout headers (`creator_user_id`, `creator_account_id`);
  - the description of one user-installed Codex skill that Codex lists in its system context (the skill is now `user-skill`);
  - the names of three enterprise MCP servers that Claude Code's init event listed as needing authentication, now
    `redacted-enterprise-server`; agents ran with `--strict-mcp-config` and an empty config, so none was available to them;
  - the entries of two directory listings that agents printed while looking for PostgreSQL (`/tmp` in 2 runs, `/Applications`
    in 4 runs) that are not study files, now `[redacted]`; the names of endpoint-security products in one `rg` error and in the
    2026-12-06 entry on slow CI.
- 4,121 of 6,984 file versions changed. The binary files (both PDFs, the P3 tarball) contain none of these strings.
- The pre-registration file is unchanged (SHA-256 `9d6a81b8…`). Commit SHAs changed again: tag `prereg-v1` is now 4f4b258, same
  message and date. Its tagger line still carried the machine identity, so the tag was recreated under the noreply identity.
- Re-running `build_dataset.py`, `transcripts.py --stages core,sweep`, `analyze.py` (core, sweep, core+sweep) and
  `behaviour_quality.py core` on the redacted data reproduces every file in `data/derived/` byte for byte. Fixes from that check:
  - `transcripts.py` recognised a run's own Claude Code session folder (reads there are allowed) by the home folder of the machine
    running the script. It now takes the home folder from the recorded workspace path, so the leakage scan gives the same result
    on any machine. No output changed.
  - The README's reproduction commands said `analyze.py core-sweep` and `transcripts.py` without `--stages`. The published outputs
    were made with `analyze.py core,sweep` and `--stages core,sweep`. Corrected.
  - `harness/src/config.ts` reads the Claude Code binary from `CLAUDE_BIN` (default: the old location under the home folder).
    `study_meta.py` builds the path of its local orchestrator log from the home folder.
- Two checks on the full transcripts, made during the audit (not pre-registered; no exclusions follow):
  - CI logs went to the shared `/tmp`. Every agent access to a `/tmp` log was to a log written by the same session.
  - No A or P transcript or CI log contains ArchUnitTS output or names the architecture spec or library (`Architecture rule failed`,
    `architecture.test.ts`, `toPassAsync`, `from 'archunit'`, `archunit@`). No control-arm run saw the treatment.
- The history before this rewrite is kept locally in `.backup/pre-public-redaction.bundle` (git-ignored, not published).

## 2026-12-13 11:38 UTC: companion paper retitled and renamed for arXiv
- The companion paper is the preprint prepared for arXiv. New title: *Death by a Thousand Imports: Architecture Tests Keep AI
  Coding Agents from Eroding a Codebase*, by Lukas Niessen, Tristan Kruse and Jan Heimann (co-authors added 2026-12-12). Old
  title: *Guardrails, Not Guidelines: Executable Architecture Tests Keep AI Coding Agents on the Architecture*.
- Its files moved from `paper/companion/guardrails.{html,pdf}` to `paper/companion/death-by-a-thousand-imports.{html,pdf}`.
  Earlier entries use the old path. Only the title changed in this step.
