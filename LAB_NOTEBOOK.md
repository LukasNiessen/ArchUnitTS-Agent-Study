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
