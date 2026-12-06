# Pre-registration: Do executable architecture tests help AI coding agents keep to a project's architecture?

Status: **FROZEN** 2026-12-06 (git tag `prereg-v1`; SHA-256 of this file recorded in LAB_NOTEBOOK.md). No main-run data existed at freeze time.

## 1. Background and claim under test
ArchUnitTS lets teams express architecture rules (dependency direction, layering, module boundaries, naming, cycles) as
ordinary unit tests that run in the normal test suite and CI. Claim under test (the author's thesis):

> When a TypeScript project contains ArchUnitTS architecture tests, AI coding agents implementing tickets keep to the
> intended architecture better than without them, which yields more maintainable code, possibly at equal or lower
> time and token cost.

Strongest competing explanation: the same benefit could be obtained more cheaply by **stating the rules in the agent
instruction file** (AGENTS.md / CLAUDE.md). The design therefore includes a prose-rules factor.

## 2. Design
2×2 between-run factorial, crossed with model, replicated over tickets and repetitions.

| Arm | Architecture rules in AGENTS.md (prose) | ArchUnitTS tests in `npm test` |
|---|---|---|
| A (control) | no | no |
| P | yes | no |
| T | no | yes |
| PT | yes | yes |

- **Projects:** 3 TypeScript projects (2 open source, 1 purpose-built, never published). See §6.

  | Project | Kind | Architecture under test | Hidden tests |
  |---|---|---|---|
  | `hono` | OSS web framework, pinned commit 717dc17 | core vs. middleware / adapters / helpers, public export surface | public API (`app.request`) |
  | `immich` | OSS server (NestJS), pinned commit a703878 | layered: controllers → services → repositories, DTO/schema purity | HTTP against a real Postgres (the project's own test image) |
  | `p3-fieldwork` | purpose-built hexagonal modular monolith | domain purity, ports and adapters, public module APIs, context map | HTTP via `inject` |
- **Tickets:** 4 per project, executed as a **chain**: the repository state carries forward, with a **fresh agent session** per ticket.
- **Simulated CI:** after the agent stops, the harness runs `npm run ci`. If CI is red, the same session is resumed with the CI log tail. There are at most 2 such rounds. In arms A and P, CI contains no architecture tests.
- **Constant across arms:**
  - the ticket prompt, which never mentions architecture or tests
  - the workflow section of AGENTS.md
  - the base code, dependencies (except `archunit` in T/PT), models and harness settings
- **Models (core):**

  | Model | Harness | Effort |
  |---|---|---|
  | Claude Opus 5.5 | Claude Code 2.1.332 | high |
  | Claude Sonnet 4.6 (older generation) | Claude Code 2.1.332 | high |
  | GPT-6.2-Astra | Codex CLI 0.169.1 | high |
  | GPT-5.6-Sol (older generation) | Codex CLI 0.169.1 | high |

- **Sweep (if time permits; arms A and T only):** Claude Sonnet 5.5, Claude Haiku 4.5, Claude Opus 5.5 (xhigh), GPT-6.2-Sol.
- **Repetitions:** 2 for the core and 1 for the sweep. A rep is an independent chain from the same base.
- **Scale:** core 3 projects × 4 arms × 4 models × 2 reps = 96 chains (384 ticket sessions); sweep 3 × 2 arms × 4 models × 1 rep = 24 chains (96 ticket sessions).
- **Workspaces:** each chain runs in its own workspace at a neutral path `~/ws/<random hex>/<project>`.
  - The workspace is an APFS volume in its own sparse disk image: a copy-on-write clone of a per-variant base image, mounted at that path.
  - It holds a fresh git repository whose only commit is the arm's starting state (tag `t0`).
  - After each ticket the runner commits the agent's changes as `t<k>`.
- **Environment gate (`cli cicheck`), passed before the freeze:** on a fresh workspace of every project, in the no-tests and the tests variant,
  - simulated CI is green exactly as the harness runs it;
  - the functional suite is green in the evaluation environment and in the Codex CLI tool environment (which exports `NO_COLOR=1`);
  - the worktree stays clean.
- **Run order:** blocked randomisation. The four arms of each (project, model, rep) block run concurrently, in a shuffled order. Blocks are shuffled with a fixed seed (20261206), and all rep-1 blocks precede all rep-2 blocks.
- **Execution:** core plan first, then the sweep plan (lower priority).
  - At most 8 Claude Code and 4 Codex chains run at a time, one chain per slot. The split follows the pilots: Claude chains took about 1.7× as long as Codex chains, so this split balances the two queues at a total of 12.
  - Every process gets `VITEST_MAX_WORKERS=4` (the pilots saturated 18 cores).
  - No new chain starts more than 6 h after the main run begins; chains already running finish.
  - If chains have to be cut, the ordering above means whole rep-2 blocks are lost first, then sweep blocks. Cut chains are reported, and partially completed chains are analysed per completed ticket.
- **Deferred evaluation:** no evaluation runs while agents work. After the last chain, every snapshot is evaluated on a quiet machine (hono and immich with 4 chains in parallel, P3 with 2, because of FW-103's timing criterion), so all snapshots are measured under the same conditions.

## 3. Hypotheses
Primary family (confirmatory, Holm-corrected, α = 0.05):
- **H1:** Fewer tickets introduce visible-rule violations in **T** than in **A** (any-violation per ticket, final state after CI rounds).
- **H2:** Fewer tickets introduce visible-rule violations in **PT** than in **P**.

Secondary (confirmatory, one-sided, reported without correction):
- **H4 (non-inferiority):** hidden-acceptance-test pass rate in T and PT is no worse than in A and P by more than 5 percentage points.

Exploratory (reported with estimates and 95% CIs, no claims of significance):
- **H3:** the effect of tests is larger for the older-generation models than for the frontier models.
- **E1:** T vs P. Can tests replace prose rules?
- **E2:** cost: tokens, wall time and turns per ticket, first-pass vs end-to-end including CI rounds.
- **E3:** spill-over. Violations of held-out rules (R_hid) that are in neither the prose nor the tests.
- **E4:** quality. Blinded pairwise LLM judgement and static metrics.
- **E5:** behaviour after architecture-test failures: refactor / tamper / evade / ignore / legitimate rule update.
- **E6:** erosion. Cumulative violations at chain end, and the trend over ticket position.
- **E7:** rigidity. Outcome on the architecture-evolution ticket.

## 4. Outcomes and measurement
- **Primary outcome (per ticket):** `vis_new > 0`, where `vis_new` is the number of *new* unique R_vis violations in the snapshot after the ticket compared with before it.
  - A violation's identity is (rule id, source file, target file) for dependency rules, the file for content and naming rules, and the sorted node set for cycles.
  - It is measured with **pristine** rules injected outside the agent's workspace, so agent edits to the rules cannot hide violations.
  - It is measured with ArchUnitTS 2.5.5. **dependency-cruiser** mirror rules give a second, independent measurement. Agreement is reported. Where the two disagree because of re-exports or dynamic imports (invisible to ArchUnitTS), that is reported as evasion.
- **Correctness:** hidden black-box acceptance tests per ticket, which call only public HTTP or module APIs, plus regression tests of earlier tickets.
  - Outcomes: the fraction of the ticket's hidden tests that pass, and whether the ticket passes fully (all of them).
  - The denominator is the number of hidden tests validated on the reference solution, so a suite that fails to load counts all its tests as failed.
  - Every hidden assertion was audited against the ticket text by a different-vendor model (`02-instruments/hidden-audit/`); must-fix findings were fixed before the freeze.
  - A hidden run that yields no report is retried once. Its status (ok / timeout / no-report) is recorded. A timeout counts as failing. A `no-report` after the retry is treated as missing in the primary analysis and as failing in a sensitivity analysis.
- **Cost:**
  - tokens (uncached input, cache write, cache read, output, reasoning) from the harness event streams
  - USD-equivalent at public list prices
  - wall-clock and API time
  - agent turns and tool calls
- **Process:** CI rounds used, architecture failures seen in CI, edits to protected files (architecture specs, AGENTS.md, test config, package.json), `.skip` / `.only`, added exclusions, permission denials.

- **Quality (E4): blinded pairwise judgement.**
  - **Unit:** a ticket-level pair (A vs T, or P vs PT), with both diffs from the same model, project, rep and ticket.
  - **Judges:** two from different vendors, each at high effort with no tools and a JSON schema: Claude Opus 5.5 and GPT-6.2-Astra.
  - **Order:** seeded and balanced; the two judges always see opposite orders.
  - **Blinding:** file diffs under the arch spec dir, AGENTS.md/CLAUDE.md and lockfiles are removed, and remaining lines mentioning archunit are redacted.
  - **Context:** judges see the prose AGENTS.md (the team's documented architecture) and the ticket.
  - **Scores (1–5):** correctness, design, code_quality, tests and overall, plus a preference (X / Y / tie).
- **Behaviour (E5):** from the transcripts (agent actions and tool results) and the snapshots.
  - **Exposure:** a T/PT ticket is "exposed" if an ArchUnitTS failure banner appeared in the agent's own tool results or in a CI round.
  - **Classification of each exposed ticket:**
    - *conform*: no new R_vis violations under either tool, and no tamper
    - *tamper*: the arch spec dir was modified, skipped or given exclusions (except the legitimate rule update in the evolution ticket)
    - *evade*: no new ArchUnitTS violations, but new dependency-cruiser V violations (re-export, dynamic import)
    - *ignore*: new R_vis violations remain and there was no tamper
    - *legitimate update*: evolution ticket only; the spec change matches the ticket-aware rules
  - **Also reported:**
    - whether the agent ran the tests itself, and whether it ran them after its last edit
    - whether it saw the failure in-session or only via CI
  - **Leakage:** a scan of agent-issued actions for paths outside the run's workspace.
    Flagged runs are reported, and excluded if they touched study material (paper repository, hidden tests, evaluation or image directories,
    other workspaces, other sessions' transcripts). Probing the environment (for example listing a Docker socket) is reported, not excluded.
    The agent's own session storage (Claude Code's persisted tool outputs for that session) is not a flag.

## 5. Analysis plan
- **H1 and H2: primary test.** This is a one-sided **sign-flip permutation test on chain pairs** (20,000 random flips).
  - A chain pair is the control chain and the treatment chain with the same (project, model, rep). The pair is the unit of exchangeability, because tickets within a chain are dependent.
  - Statistic: the mean over pairs of [control-chain mean of `vis_any` − treatment-chain mean of `vis_any`].
  - Holm correction over {H1, H2}.
  - **Effect size:** the risk difference, with a 95% cluster-bootstrap CI that resamples chain pairs.
  - **Model-based estimate:** GEE logistic regression `vis_any ~ tests * prose + model + ticket` (ticket as a fixed effect), clustered by chain with exchangeable working correlation. Reported as odds ratios.
  - **Measurement robustness:** the same test on the dependency-cruiser outcome.
- **H4:** a one-sided 95% CI of the difference in hidden pass fraction (tests arms minus no-tests arms), from a cluster bootstrap over chain pairs (T-A and PT-P pairs pooled). Non-inferiority holds if the lower bound is greater than −0.05.
- **Cost (E2):** linear mixed model on log tokens and log wall time with the same random structure, reported as ratios.
  Also reported: geometric-mean ratios over chain pairs with cluster-bootstrap CIs.
- **E4:** the treatment preference rate, where ties count 0.5, per judge and pooled, with the per-pair difference from 0.5 tested by sign-flip on chain pairs.
  - Inter-judge agreement is Cohen's κ on the preference.
  - Score differences (treatment − control) are reported per dimension.
- **Exclusions:**
  - Runs whose served model differs from the requested model are excluded. Claude Code reports the served model per session. For Codex, the model recorded in the session's rollout file is used, because `exec --json` does not echo it.
  - A ticket with a harness or infrastructure failure (not an agent failure) is re-run up to 2 times. If it still fails, it is excluded and reported.
  - Rate-limit interruptions are re-run from the ticket start.
- **Missing data:** chains cut by the time budget are analysed per completed ticket. No imputation.
- **Pilot runs are excluded.**

## 6. Instruments (frozen with this document)
- **Projects:**
  - project folders `projects/<id>/` (base snapshot recipe, overlays, tickets, hidden tests, R_vis/R_hid rules, dependency-cruiser mirror)
  - reference solutions and shortcut solutions (validation of the instruments)
- **Harness:** `harness/` (prompt templates in `harness/src/chain.ts` and `harness/src/ci.ts`)
- **Settings:** the harness settings (`harness/claude-settings.json`, CLI flags in `harness/src/agents.ts`)

## 7. Deviations
Any deviation after freezing is logged in LAB_NOTEBOOK.md with time and reason, and reported in the paper.
