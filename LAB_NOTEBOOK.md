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
