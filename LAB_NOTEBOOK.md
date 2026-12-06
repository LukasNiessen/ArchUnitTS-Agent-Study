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
