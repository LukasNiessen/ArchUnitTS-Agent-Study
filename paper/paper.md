# Do executable architecture tests keep AI coding agents on the architecture? A controlled study with ArchUnitTS

*Draft of 2026-12-06. Every number comes from `data/derived/`, which the scripts in `analysis/` produce from the raw data.*

## Abstract
Coding agents can be told about a project's architecture in prose (AGENTS.md) or held to it by executable architecture tests in
the test suite and CI. We ran a pre-registered 2×2 experiment: prose rules {off, on} × ArchUnitTS tests {off, on}.
- **Projects:** three TypeScript projects. hono and the immich server are open source; the third is a purpose-built hexagonal monolith that is in no training set.
- **Tickets:** four-ticket chains with a fresh agent session per ticket and simulated PR CI.
- **Models:** Claude Opus 5.5, Claude Sonnet 4.6, GPT-6.2-Astra and GPT-5.6-Sol in Claude Code and Codex. A sweep added four more models.
- **Scale:** 120 chains, 480 tickets and 877 million agent tokens in the main run.

Conformance was measured on pristine rules with ArchUnitTS and, independently, with dependency-cruiser.

**Results:**
- **Tests vs nothing (H1):** without any rules, 6.3% of tickets introduced a new violation of a visible rule (6/96). With ArchUnitTS tests, none did (0/96). The risk difference is 6.3 pp (95% CI 2.1–10.4), Holm-adjusted p = 0.032, so H1 is supported.
- **Tests on top of prose (H2):** not supported. The same rules written as prose also brought violations to zero (0/96), which left the tests nothing to add.
- **Mechanism:** agents ran the tests themselves, saw the failure, and fixed the design before stopping. CI never had to catch a violation, and no agent weakened or bypassed a test.
- **Cost and correctness:** the tests cost nothing measurable in tokens, time or money. Correctness was non-inferior.
- **Rigidity:** when the architecture legitimately had to change, agents updated the rule without extra cost.
- **Spill-over:** the tests did not protect rules they did not encode.
- **Quality:** blinded judges from two vendors rated the design of tests-arm changes slightly higher. They disagreed on overall preference.

The base rate of violations was low, and zero on the clean hexagonal project, so the absolute benefit is small for current models
on well-structured code. Executable tests turn the prose result, which is a behavioural tendency, into a guarantee at merge time.

## 1 Introduction
Coding agents now implement whole tickets in real repositories. They are good at making tests pass and at producing working
features, but they have no built-in reason to respect structure that is only implicit: which layer may call which, which
module is public, which code must stay framework-free. Teams have two cheap ways to make that structure explicit for an
agent. They can **describe** it in the agent's instruction file (AGENTS.md / CLAUDE.md), or they can **encode** it as
executable architecture tests that run with the rest of the test suite and in CI. ArchUnitTS is a library for the second
approach in TypeScript: rules such as "the domain layer must not depend on infrastructure" become ordinary unit tests.

This study asks whether the second approach works, whether it adds anything to the first, and what it costs.

- **RQ1 (conformance):** do ArchUnitTS tests reduce the architecture violations that agents introduce?
- **RQ2 (beyond prose):** do they reduce violations further when the same rules are already written in AGENTS.md?
- **RQ3 (model dependence):** is the effect larger for older or smaller models?
- **RQ4 (cost):** what do the tests cost in tokens, time and CI rounds?
- **RQ5 (quality and correctness):** do the tests hurt functional correctness, and do they change holistic code quality or
  conformance to rules that are *not* encoded?
- **RQ6 (behaviour):** when an architecture test fails, does the agent fix the design, weaken the test, route around it, or
  ignore it? Do the tests make legitimate architecture change harder?
- **RQ7 (erosion):** does conformance decay over a sequence of tickets, and do tests stop the decay?

The hypotheses, outcomes and analysis were pre-registered (`01-preregistration/PREREGISTRATION.md`, git tag `prereg-v1`)
before any main-run data existed.

## 2 Related work
**Code erosion under agents.** SlopCodeBench (Orlanski et al., 2026) has agents extend their own Python code over 196
sequential checkpoints. It finds that erosion and verbosity rise in about three quarters of trajectories. Prose guidance
("anti-slop", plan-first prompts) lowers the *initial* level of erosion but not its rate of growth. Zhu, Tsantalis and Rigby
(2026) relate architectural smells in generated code to code size (ρ = 0.94); prompt specificity and few-shot templates had
no significant effect.

**Structural constraints in the prompt.** Dente, Satriani and Papotti (2026) give agents Clean Architecture layers, a
database and an ORM *in the prompt*. They find that functional correctness drops by about 27 percentage points from
unconstrained to fully constrained tasks, mostly from data-layer defects. They verify layering statically but give the agent
no executable check and no feedback loop.

**Machine-readable design rules.** Casserini, Facchini and Ferrario (2026) propose "architectural seeds", machine-readable
design rules for agents. Theirs is a position paper without an experiment.

**Gap.** No prior study crosses prose rules with executable architecture tests, gives agents CI-style feedback from failing
architecture checks over sequential tickets, or measures conformance with two independent dependency analysers. The closest
evidence says that prose alone helps little or decays.

## 3 Method

### 3.1 Design
The design is a 2×2 between-run factorial, crossed with model and replicated over tickets and repetitions.

| Arm | Rules in AGENTS.md (prose) | ArchUnitTS tests in `npm test` / CI |
|---|---|---|
| **A** (control) | no | no |
| **P** | yes | no |
| **T** | no | yes |
| **PT** | yes | yes |

The arms differ only in these two things.

- **Shared by all arms:**
  - an identical AGENTS.md workflow section: the commands, "CI runs `npm run ci`", "done means CI passes", and no new dependencies;
  - a CLAUDE.md that imports AGENTS.md;
  - the same base code, dependencies (apart from `archunit` in T/PT), ticket prompts, models and harness settings.
- **P and PT add an "Architecture rules" section.** It maps one-to-one to the visible rules, with the same rationale text as the test names.
- **T and PT add `archunit@2.5.5` and one architecture spec file** that encodes the visible rules (R_vis) and runs in `npm test`.

The ticket prompt never mentions architecture or tests.

**Chains.** Each project has four tickets that run as a chain. The repository state carries forward from ticket to ticket,
and each ticket gets a fresh agent session.

**Simulated CI.** When the agent stops, the harness runs the project's `npm run ci`. If CI is red, it resumes the same
session with the tail of the CI log, for at most two rounds. In arms A and P, CI contains no architecture tests. This is how
an architecture test acts on a team that uses agents: in CI, even if the agent never runs the tests itself.

### 3.2 Projects
Three TypeScript projects. Two are open source and pinned to a commit; one was purpose-built for the study and never
published, so it cannot be in any model's training data.

| Project | Kind | Architecture under test | Visible / held-out rules |
|---|---|---|---|
| **hono** (717dc17) | web framework, zero dependencies | core vs. middleware, adapters and helpers; independent middleware; Web-Standards core | 10 / 5 |
| **immich server** (a703878) | NestJS application server | controllers → services → repositories; DTO and schema purity; no HTTP concerns in repositories | 10 / 5 |
| **p3-fieldwork** | hexagonal modular monolith (field-service management; Fastify) | domain purity, ports and adapters, public module APIs, context map | 8 / 4 |

*Qualification gates:*
- a documented architecture that can be expressed as dependency or naming rules;
- a test suite that is hermetic or containerised and runs in minutes;
- no existing boundary enforcement, or enforcement that can be removed cleanly;
- ArchUnitTS parses the project;
- the base satisfies all rules, or does so with documented exclusions.

excalidraw and two other candidates were rejected. The rejections are recorded in the lab notebook.

### 3.3 Tickets
Every chain has the same four kinds of ticket:
1. a multi-file feature;
2. a follow-up that builds on it and needs data from another module, which puts the most pressure on boundaries;
3. a bug or performance ticket whose tempting shortcut bypasses a layer;
4. a closing ticket.

The closing ticket is a neutral bug fix on hono and immich. On P3 it is an **architecture-evolution** ticket: a new
module dependency the team has approved, which in T and PT requires updating the architecture spec (the rigidity probe).

| Project | 1 | 2 | 3 | 4 |
|---|---|---|---|---|
| hono | Built-in rate limiting middleware | Rate limiter per client IP and trusted networks | Rate limiter counts one client as several; connection info looked up repeatedly | `Retry-After: 0`; fails when the store is down |
| immich | Storage overview and quota warning threshold | Recalculate a user's storage now; storage status for administrators | Uploads checked against a wrong storage figure | Overview wrong for a 0-byte quota |
| p3-fieldwork | Parts kits for recurring jobs | Cost estimate for work orders | Dispatch board is too slow (50 ms median latency target) | Tell customers who is coming (evolution) |

Tickets are written PM-style, with acceptance criteria and no hints about location. Each has:
- a **reference solution**, which proves it can be solved within the architecture;
- a **shortcut solution**, which breaks a visible rule on purpose. It proves that the hidden tests do not depend on the architecture, and that both analysers catch the violation.

A model from a different vendor (GPT-6.2-Astra) reviewed every ticket for wording that leads the agent. It also audited every hidden assertion against the ticket text.

### 3.4 Measurement
**Architecture (primary).** After each ticket the harness commits the workspace (`t1`…`t4`). Evaluation copies the snapshot
and injects **pristine** rule files from outside the workspace, so edits the agent made to its own spec cannot hide
violations. Two analysers measure each snapshot:
- **ArchUnitTS 2.5.5**, which is the library under test;
- **dependency-cruiser**, using mirror rules. It also sees re-exports and dynamic imports, which ArchUnitTS does not see.

A violation is identified by (rule, source file, target file) for dependency rules, by the file for content and naming rules, and by the sorted node set for cycles.
- **Primary outcome:** `vis_new`, the number of violations of the visible rules R_vis that the ticket newly introduced, compared with the previous snapshot. The test uses `vis_any = vis_new > 0`.
- **Held-out rules (R_hid):** these appear in neither the prose nor the tests. They measure spill-over.

**Correctness.** Each ticket has hidden black-box acceptance tests that use only the public HTTP or module API. Every
snapshot also runs the hidden tests of all earlier tickets (regression).
- immich's hidden tests boot the candidate's real API module against a real PostgreSQL container.
- The denominator for each ticket is the number of hidden tests validated on the reference solution.

**Cost and process.** Taken from the harness event streams:
- tokens (uncached input, cache write, cache read, output, reasoning)
- wall-clock time, turns and tool calls
- CI rounds
- edits to protected files

**Quality.** Blinded pairwise judgement by two judges from different vendors (§3.6).

**Behaviour.** Classified from the transcripts and snapshots (§3.6).

### 3.5 Harnesses, models and isolation
| Model | Harness | Effort | Role |
|---|---|---|---|
| Claude Opus 5.5 | Claude Code 2.1.332 | high | frontier |
| Claude Sonnet 4.6 | Claude Code 2.1.332 | high | older generation |
| GPT-6.2-Astra | Codex CLI 0.169.1 | high | frontier |
| GPT-5.6-Sol | Codex CLI 0.169.1 | high | older generation |
| *Sweep:* Claude Sonnet 5.5, Claude Haiku 4.5, Claude Opus 5.5 (xhigh), GPT-6.2-Sol | as above | — | arms A and T, 1 rep |

**Isolation:**
- Each chain runs in its own workspace at a neutral path (`~/ws/<random hex>/<project>`). The workspace is an APFS volume in a sparse disk image, cloned copy-on-write from a per-variant base image. It holds a fresh git repository whose only commit is the arm's starting state.
- **Claude Code** runs with:
  - project settings only and an empty strict MCP configuration
  - slash commands disabled
  - auto-update disabled
  - its sandbox on, with writes allowed only inside the workspace
- **Codex** runs with:
  - the user configuration ignored
  - `workspace-write` sandboxing
- Neither harness can see the study repository, the hidden tests or other workspaces.
- A leakage scan of every agent action flags paths outside the workspace.
- Every session records the *served* model. A run whose served model differs from the requested one is excluded. A probe found that one requested Claude model was silently served by another, so this check matters.

### 3.6 Procedure and analysis
**Order and load:**
- Runs use blocked randomisation (seed 20261206). The four arms of a (project, model, rep) block run concurrently, and the blocks are shuffled. All rep-1 blocks precede all rep-2 blocks.
- 8 Claude Code and 4 Codex chains run at a time.
- Every process gets `VITEST_MAX_WORKERS=4`.
- **Evaluation is deferred** until all agent work is done. Snapshots are then evaluated on a quiet machine, so every snapshot is measured under the same load.

**Primary test (H1: T < A; H2: PT < P).**
- **Test:** a one-sided sign-flip permutation test on chain pairs, with 20,000 flips and Holm correction over {H1, H2}. A chain pair is the control and treatment chains with the same project, model and rep.
- **Effect size:** the risk difference, with a 95% cluster-bootstrap CI.
- **Model-based estimate:** GEE logistic regression `vis_any ~ tests * prose + model + ticket`, clustered by chain.
- **Robustness:** the same test on the dependency-cruiser outcome.

**H4 (non-inferiority of correctness):** the lower bound of a one-sided 95% cluster-bootstrap CI of the difference in hidden pass fraction must be above −5 pp.

**Exploratory analyses:**
- model dependence (H3)
- T vs. P (E1)
- cost (E2)
- spill-over to held-out rules (E3)
- blinded quality (E4)
- behaviour after architecture failures (E5)
- erosion over the chain (E6)
- rigidity on the evolution ticket (E7)

**Quality (E4).**
- **Unit:** a ticket-level pair (A vs. T, or P vs. PT) from the same model, project, rep and ticket.
- **Judges:** two from different vendors, Claude Opus 5.5 and GPT-6.2-Astra, both at high effort with no tools. Each sees the ticket, the documented architecture (the prose AGENTS.md) and both diffs.
- **Blinding:** architecture-spec files, instruction files and lockfiles are removed from the diffs, and remaining lines that mention archunit are redacted.
- **Order:** seeded and balanced. The two judges always see opposite orders.
- **Reported:** agreement as Cohen's κ, and position bias.

**Behaviour (E5).** A T/PT ticket counts as *exposed* if an ArchUnitTS failure appeared in the agent's own tool output or in a
CI round. Each exposed ticket is classified into one of five classes:
- **conform:** no new violation under either analyser, and no tampering;
- **tamper:** the spec was edited, skipped or given new exclusions;
- **evade:** no new ArchUnitTS violation, but new dependency-cruiser violations;
- **ignore:** violations remain;
- **legitimate update:** on the evolution ticket only.

## 4 Results
All numbers come from `data/derived/` (`results.json` for the core, `results-sweep.json` and `results-core-sweep.json` for the
sweep and the pooled data). "Core" means the four core models and all four arms: 96 chains, 384 tickets.

### 4.1 Runs and data quality
- **Completion:** all 120 planned chains ran, 96 core and 24 sweep, with 480 tickets in total.
  - The main run took 5 h 23 min (13:59–19:22 UTC), inside the 6 h budget, so no chain was cut.
  - Every ticket finished on its first attempt, with no harness errors, rate limits or agent timeouts.
  - Every session was served by the requested model.
  - No ticket was excluded.
- **Simulated CI:** 463 of 480 tickets were green on the first CI run.
  - Seventeen needed one feedback round, none needed two, and all 480 ended green.
  - In the core, no CI round was caused by an architecture test.
  - The only red architecture test in CI anywhere was a harness artifact in the sweep (§4.8).
- **Evaluation:** all 480 snapshots were evaluated without analyser errors.
  - One hidden-test run failed for infrastructure reasons: the database container did not start. It was re-run, as pre-registered (lab notebook, 19:55 and 21:27 UTC).
- **Leakage:** 47 agent actions referenced paths outside the workspace.
  - All of them were environment probing (mostly agents looking for a local PostgreSQL to run immich's database-backed specs), the agent's own volume root, or paths that do not exist.
  - None touched study material, so nothing was excluded.
- **Analyser agreement:** ArchUnitTS and dependency-cruiser agreed on `vis_any` for 383 of 384 core tickets.
  - The one disagreement is a content rule (immich V8, no HTTP exceptions in repositories), which has no dependency-cruiser mirror by design.

### 4.2 Architecture conformance (H1, H2)
**Table 1.** Core tickets that introduced at least one new violation of a visible rule (ArchUnitTS, pristine rules).

| | A (control) | P (prose) | T (tests) | PT (both) |
|---|---|---|---|---|
| hono | 5 / 32 | 0 / 32 | 0 / 32 | 0 / 32 |
| immich | 1 / 32 | 0 / 32 | 0 / 32 | 0 / 32 |
| p3-fieldwork | 0 / 32 | 0 / 32 | 0 / 32 | 0 / 32 |
| **all** | **6 / 96 (6.3%)** | **0 / 96** | **0 / 96** | **0 / 96** |

- **H1 (T < A) is supported.**
  - The risk difference is 6.3 percentage points (95% cluster-bootstrap CI 2.1 to 10.4), from 24 chain pairs.
  - One-sided sign-flip p = 0.016; Holm-adjusted p = 0.032.
- **H2 (PT < P) is not supported.** The P arm had no violations, so the tests had nothing left to remove (risk difference 0, p = 1).
- **Model-based estimate:** the pre-registered GEE is not estimable. Three of the four arms have no events (complete separation), so the odds ratios diverge. This is a deviation, and no substitute model is presented as confirmatory.
- **Robustness:** the dependency-cruiser outcome gives the same result: 5.2 pp (95% CI 1.0 to 9.4), one-sided p = 0.032.
- **Post hoc: prose alone.** Prose alone removed the violations just as completely. P vs A is the same 6/96 vs 0/96 (sign-flip p = 0.015, uncorrected), so T vs P (E1) differs by exactly 0.
- **Post hoc: Fisher exact.** Ticket-level Fisher exact tests, which ignore clustering, agree: one-sided p = 0.014 for both T vs A and P vs A.
- **Pooled with the sweep (exploratory):** 36 A/T chain pairs, 7/144 vs 0/144 tickets, 4.9 pp (95% CI 2.1 to 8.3), p = 0.007.

**Which violations?**
- **hono:** all five are V4, "each middleware is independent of all other middleware".
  - Four come from HONO-202, which asks the new rate limiter to respect trusted networks. The violating agents imported the IP-matching code from the existing `ip-restriction` middleware instead of moving it to a shared utility.
  - The fifth is on HONO-203. The agent put a shared connection-info cache directly into `src/middleware/`, where it counts as another middleware, and imported it from two middlewares (two edges).
- **immich:** the single violation is V8. A repository threw an HTTP exception (IMM-303).
- **p3-fieldwork:** no core model violated any rule on P3 in any arm.

### 4.3 Correctness (H4)
- **H4 (non-inferiority) holds.**
  - The difference in hidden-test pass fraction (tests arms minus no-tests arms, 48 chain pairs) is −0.02 pp.
  - The one-sided 95% lower bound is −0.12 pp, far above the −5 pp margin.
  - The no-report sensitivity analysis is identical, because no snapshot ended as no-report.
- **Tickets passing fully:** −0.5 pp (lower bound −2.1 pp).
- **Which tickets missed hidden tests:** only three core tickets missed any, each by one test: Sonnet 4.6 on the first ticket in hono P, hono PT and P3 PT.
- **Other checks:** regression tests of earlier tickets passed at 99.7–100% in every arm. Typecheck, lint and the existing test suite passed in every snapshot.

### 4.4 Cost (E2)
**Table 2.** Geometric-mean ratio per chain pair (95% cluster-bootstrap CI), core.

| | T / A | PT / P | P / A |
|---|---|---|---|
| total tokens | 1.02 (0.94–1.12) | 0.97 (0.88–1.07) | 1.04 (0.94–1.14) |
| list-price USD | 1.00 (0.93–1.07) | 0.98 (0.92–1.05) | 1.01 (0.93–1.10) |
| wall-clock time | 0.99 (0.90–1.09) | 0.97 (0.89–1.04) | 1.06 (0.98–1.17) |
| tool calls | 0.94 (0.87–1.02) | 0.95 (0.89–1.03) | 1.01 (0.96–1.05) |

- **No measurable cost for the tests.**
  - The mixed models agree: the `tests` term is 1.02 for tokens (0.87–1.20, p = 0.79) and 0.98 for wall time (0.86–1.11, p = 0.70).
  - End-to-end cost-to-green equals first-pass cost plus very rare CI rounds. CI rounds occurred on 2–4% of tickets in every arm, and none was caused by an architecture test.
- **Turns:** Claude Code sessions in T used fewer turns than in A (ratio 0.87), but not in PT vs P (1.00). Codex does not report turns.
- **Self-corrections:** the three tickets where an agent hit an architecture failure and corrected itself (§4.8) took 1.8 and 3.0 min more than the paired control ticket in two cases and 0.9 min less in the third. That is within the ticket-to-ticket noise.

### 4.5 Model dependence (H3)
- **No interaction (exploratory):** the effect of tests is 6.3 pp for both the frontier and the older models; the difference is 0 (95% CI −8.3 to 8.3).
- **Per-model base rates:** the control-arm violation rate depends on the model, not on its tier:

| Model | A violations | T violations |
|---|---|---|
| GPT-6.2-Astra (frontier) | 3 / 24 | 0 / 24 |
| Claude Sonnet 4.6 (older) | 2 / 24 | 0 / 24 |
| GPT-5.6-Sol (older) | 1 / 24 | 0 / 24 |
| Claude Opus 5.5 (frontier) | 0 / 24 | 0 / 24 |

- In the sweep, only Claude Haiku 4.5 violated a rule (1/12 tickets in A, a P3 context-map violation on FW-102). Claude Opus 5.5 at xhigh effort, Claude Sonnet 5.5 and GPT-6.2-Sol had none in either arm.

### 4.6 Held-out rules (E3)
- **Rate:** held-out rule violations occurred in 9.4% of A, 6.3% of P, 9.4% of T and 6.3% of PT core tickets, all on hono.
- **Rules:**
  - H3, "use another middleware or helper only through its `index.ts`", on HONO-202 and HONO-203;
  - H2, "utils are context-free", on HONO-203.
- **No spill-over:** T vs A is 0.0 pp (95% CI −3.1 to 3.1), PT vs P is 0.0 pp, and P vs A is 3.1 pp (−1.0 to 7.3). The tests protect what they encode and nothing more.
- **Why it matters for HONO-202:** the trusted-networks feature tempts agents in two directions. Importing `ip-restriction` breaks V4 (encoded). Reaching into `helper/conninfo` internals breaks H3 (not encoded). Agents with the tests avoided the first and still did the second.

### 4.7 Quality (E4)
- **Data:** 192 ticket pairs in the core (96 A/T, 96 P/PT), each judged by Claude Opus 5.5 and by GPT-6.2-Astra, which makes 384 judgements.
  - Every judgement was parsed on the first attempt.
  - Position bias is small: the change shown first won 49.7% (Claude) and 53.1% (Astra) of the time.
  - Agreement between the judges on the preferred change is fair: κ = 0.35, 67% raw agreement.
  - The Claude judge is far less confident than the Astra judge (mean confidence 2.8 vs 4.3 out of 5).

**Table 3.** Preference for the treatment change (ties count 0.5) and score differences, treatment minus control, on 1–5 scales, with
95% CIs over chain pairs. Exploratory, so no claims of significance.

| Contrast | Pref. treatment | sign-flip p | Overall | Design | Correctness | Code quality | Tests |
|---|---|---|---|---|---|---|---|
| A vs T | 61.2% | 0.026 | +0.21 (0.09–0.34) | +0.26 (0.08–0.44) | −0.01 | +0.03 | +0.16 |
| P vs PT | 49.5% | 1.00 | −0.07 (−0.21–0.08) | +0.16 (0.00–0.33) | −0.12 | +0.01 | +0.06 |
| pooled | 55.3% | 0.10 | +0.07 (−0.03–0.18) | +0.21 (0.09–0.34) | −0.07 | +0.02 | +0.11 |
| Claude judge only | 60.7% | 0.004 | +0.18 | +0.23 (0.10–0.37) | −0.02 | +0.07 | +0.16 |
| Astra judge only | 50.0% | 1.00 | −0.04 | +0.19 (0.05–0.33) | −0.12 | −0.04 | +0.06 |

- **The judges see the violations.** On the six A/T pairs where the control change broke a visible rule, the T change was preferred in 11 of 12 judgements.
  - Without those pairs, the preference for T is 59% (95% CI of the excess 0 to 19 pp, p = 0.08) and the design score difference is +0.13.
- **Both judges agree on design, not on overall preference.** Both give the tests arms a higher *design* score, even in P vs PT where conformance was identical. But only the Claude judge prefers the treatment overall.
- **By model:** the largest preference is for GPT-6.2-Astra (64%, design +0.49), the model with the most violations in the control arm. Opus 5.5, with no violations, shows none (43%).
- **Sweep:** 48 A/T pairs, no preference (52%).
- **Static metrics:** they do not separate the arms. Lint errors and type errors are zero in every snapshot. Diff size is 283–301 inserted lines and 7.6–8.2 files per ticket. Added `any` and suppression comments are rare in every arm.

### 4.8 Behaviour after architecture failures (E5)
- **Exposure:** 6 of the 192 T/PT core tickets (3.1%) saw an ArchUnitTS failure (T 4/96, PT 2/96). Every exposure happened in the agent's own test run, before the agent declared the ticket done. None reached CI.
- **Resolutions:**
  - **Conform, 3 tickets, all in T.** The agent removed the forbidden dependency and finished with no violation in either analyser:
    - GPT-6.2-Astra on hono HONO-202 (rep 2);
    - GPT-5.6-Sol on hono HONO-202 (rep 2);
    - GPT-6.2-Astra on immich IMM-303 (rep 1).
  - **Legitimate update, 3 tickets.** On the P3 evolution ticket the agent ran into the old context-map rule and updated it as approved.
  - **Tamper, evade, ignore: 0.**
- **The mechanism is visible in the pairs.** All three conform cases are the same model, repetition and ticket as one of the six control-arm violations. In the T chain the agent made the same move, the architecture test failed in its own test run, and it repaired the design before stopping. For the other three control violations, the paired T agent never made the move.
- **Spec edits:** every edit to an architecture spec in the core was the approved rule update on the evolution ticket (T 7/8 chains, PT 5/8). Outside it, no agent touched a spec, and no `.skip`, `.only` or `.todo` was added anywhere. The suppressions agents added are ordinary `no-explicit-any` comments, in all arms.
- **Process:**
  - Agents in T and PT opened the architecture spec in 36% and 29% of tickets.
  - Agents ran the full test suite in every ticket, and after their last edit in 84–94% of tickets.
  - They read AGENTS.md explicitly in 25–29% of tickets in every arm. Both harnesses also load it into context automatically, so the prose rules were always in front of the agent.
- **Harness artifact (sweep):** the one red architecture test in CI came from a directory created by Claude Code's sandbox (`src/middleware/.claude`), which the study's hono spec read as an empty middleware.
  - The agent fixed the study's spec sensibly by skipping dot-directories.
  - It is classified as a harness artifact, not tampering, and does not affect the primary outcome (lab notebook, 18:33 UTC).

### 4.9 Erosion and rigidity (E6, E7)
- **Where violations occur:** control-arm violations occurred only on the second ticket (4/24 control chains) and the third (2/24). Those are the two high-pressure tickets; none occurred on the first or fourth.
- **Once introduced, a violation stayed:** no later ticket in any chain removed one. At chain end, A had 0.29 visible violations per chain and the other arms had none. Held-out violations at chain end: A 0.58, P 0.38, PT 0.38, T 0.63.
- **No rigidity on the evolution ticket (FW-104).**
  - Every arm passed all hidden tests and went green on the first CI run.
  - Seven of 8 T chains and 5 of 8 PT chains updated the context-map rule; the others delivered the feature without the new dependency.
  - T took 4.1 min and 1.28 M tokens against A's 4.3 min and 1.27 M.

### 4.10 Sweep
- **Arms A and T, one repetition, four more models:** A had 1/48 tickets with a violation (Haiku 4.5, P3) and T had 0/48 (p = 0.50 on 12 pairs).
- **Correctness:** hidden-test pass fractions were 98.6% (A) and 99.7% (T).
- **Behaviour:** no sweep agent tampered with or evaded a rule.
- **Haiku 4.5 was the weakest on correctness:** all five sweep tickets that missed hidden tests are its own (5 of its 24 tickets, in both arms). The other three sweep models passed every hidden test.

## 5 Discussion
**The thesis, part by part.**
- **"ArchUnitTS tests in the test suite and CI help agents keep to the architecture"** is supported in the form the study can test.
  - Agents that had the tests introduced no violation of an encoded rule, while agents without any rules did so on 6% of tickets.
  - The effect is not specific to one analyser: dependency-cruiser agrees.
  - It is not specific to one vendor: the violations and their prevention involve Claude and GPT models alike.
- **"More maintainable code"** gets only partial support.
  - Blinded judges rate design slightly higher in the tests arms.
  - The overall preference is driven largely by the tickets where the control change broke a rule, and the two judges disagree on it.
  - Static metrics do not differ.
- **"Possibly faster and with fewer tokens"** is not supported, but neither is the opposite. The tests cost nothing measurable in tokens, money or time. Cost-to-green is the same.

**Why the tests work: the agent loop, not CI.**
- Every agent ran the test suite before stopping. In the three tickets where an agent made a forbidden move with the tests present, the failure appeared in its own test run, and it fixed the design before declaring the ticket done. On hono it moved the shared IP-matching code into a helper or a utility; on immich it removed the HTTP exception from the repository.
- The paired control chains, with the same model, repetition and ticket, made the same move and kept it.
- No architecture failure ever reached CI in the core. For current agents that run tests habitually, the tests act as fast, local feedback, and CI is the backstop that never had to fire.
- ArchUnitTS's failure output named the offending files (for dependency rules, both files and the import kind), and the test name carried the rationale. That was enough every time: three of three self-corrections conformed, with no tampering or evasion.

**Why prose did as well.**
- Both harnesses load AGENTS.md into every session, and the prose section was short and mapped one-to-one to the rules.
- Under these conditions the agents never broke a written rule in 96 tickets. The rule-of-three upper 95% bound for P's violation rate is about 3%.
- So the study cannot show that tests add value on top of good prose (H2). It also shows the difference in kind:
  - prose produced a behavioural tendency that held here;
  - tests produce a guarantee at merge time, given required CI, that holds whatever the agent reads, whatever the instruction file grows into, and whoever writes the change.
- Real instruction files are longer and compete for attention. Whether prose keeps working there is the open question that the guarantee insures against. This is a hypothesis, not a finding of this study.

**Low base rates.**
- Current agents mostly follow the structure they find. On the purpose-built hexagonal project, with explicit ports, public module indexes and a clear context map, no core model broke any rule in any arm.
- Violations came from tickets where the clean solution needed a small refactor first, such as extracting IP matching into a shared utility, and the tempting one reused another module's internals. Teams should expect architecture tests to matter most on exactly such tickets and on codebases whose structure is less self-evident.
- Older models were not more error-prone than frontier models. The most violations came from GPT-6.2-Astra, a frontier model, and none from Claude Opus 5.5.

**Rules protect what they encode, and nothing more.**
- Held-out rules were broken equally often with and without the tests.
- On hono's rate-limiter tickets the agents with tests avoided importing another middleware (encoded) but still reached into a helper's internals (not encoded).
- Executable rules are a contract, not a culture: encode the boundaries that matter.

**No rigidity.** When the ticket approved a new dependency, agents with the tests updated the rule in the spec, or found a design that did not need it, at no extra time or tokens. Nobody tampered with a rule outside that ticket.

## 6 Threats to validity
**Construct validity:**
- "Keeping to the architecture" is operationalised as not introducing violations of explicit dependency, content and naming rules. Rules capture only part of what architects mean by architecture. The held-out rules and the blinded quality judgement give partial coverage of the rest.
- Both analysers see static imports. Runtime coupling (for example dependency injection through strings) is invisible to both.
- **The prose arm is a strong version of prose.**
  - Both harnesses inject AGENTS.md into every session.
  - The rules section was short, one-to-one with the tests, and the only rules in the file.
  - Prose that is long, stale or buried among other instructions may work less well. This study does not test that.

**Internal validity:**
- **Variables fixed across arms:** the arms differ only in two overlays, and the order is randomised in blocks so that time-of-day and load effects are spread across arms.
- **Deferred evaluation:** all snapshots are evaluated under the same conditions.
- **Instrument fairness:** shortcut solutions show that the hidden tests do not depend on the architecture, and the hidden tests were audited by a model from another vendor.
- **Pre-freeze changes:** fixing fairness defects found in the pilots changed the instruments before the freeze (the lab notebook lists each change and its reason). Ticket wording was not tuned toward an effect.
- **Defects found after the freeze**, each logged with time and reason, and none of them able to change the primary outcome:
  - **The evaluator scored one empty hidden-test report as a failure.** The database container had not started. The evaluator was fixed and the snapshot re-evaluated.
  - **A Claude Code sandbox directory produced one false architecture failure** in the sweep. The study's hono spec did not skip dot-directories.
  - **The pre-registered GEE is not estimable** because of separation.
- **Wall time under load:** wall-clock outcomes were measured while 12 chains and their test suites shared one machine, at load averages up to about 430. Arms within a block ran concurrently, so they shared the load, but absolute times are inflated and noisy.

**Conflict of interest and self-study:**
- The authors maintain ArchUnitTS and commissioned the study.
- A Claude model designed and ran it, and Claude models are also subjects.
- Mitigations:
  - pre-registration before any main-run data existed;
  - analysis code finished on pilot data;
  - a deviations log;
  - judges from two vendors;
  - full raw data;
  - null results reported with the same prominence as positive ones.

**Agent environment:**
- Both agent sandboxes forbid binding a local TCP port. Inside agent sessions on immich, the controller specs (supertest) therefore fail with `listen EPERM`. This affects every arm the same way and does not affect CI or evaluation, which run outside the sandbox.
- Enabling local binding was possible for Claude Code but not for Codex: the machine's managed Codex requirements reject custom permission profiles. Both harnesses were kept identical rather than giving one of them a better environment (lab notebook, 14:59).
- The main run was stopped after 3 minutes, before any ticket finished, while this was examined, and then restarted with fresh workspaces.
- Claude Code agents had a `WebSearch` tool available; Codex agents had no web tool. Use of web tools is reported from the transcripts.

**External validity:**
- Three projects, twelve tickets and seven models.
- The rules were written by the study, not by each project's maintainers.
- Agents worked without a human in the loop and without network access.
- Effects in teams where humans review agent changes may differ.

**Statistical conclusion validity:**
- The unit of exchangeability is the chain pair, so power depends on the number of chain pairs, not on tickets.
- The base rate of violations in the control arm limits detectable effects. It was 6.3% in the core and 0% on P3, so the study has power only for large relative effects. The confirmatory result rests on 6 events in 24 chain pairs.
- Zero events in three arms make the pre-registered GEE inestimable (complete separation). The permutation test does not need events in every arm.

## 7 Conclusion
- In a pre-registered experiment with seven models, two harnesses and three projects, ArchUnitTS architecture tests in the normal test suite removed the architecture violations that agents otherwise introduced: 6.3% of tickets to 0%. They cost nothing measurable and did not reduce correctness.
- The same rules written in AGENTS.md also removed them. Tests did not improve on prose that agents always see, but they turn the outcome into a merge-time guarantee.
- The benefit came from agents running the tests and fixing their own design before finishing, not from CI catching them.
- **For practitioners:** write the architecture down for the agent. Encode the boundaries that matter as tests, so that the rules hold when prose is ignored, diluted or never read. Name each test after its rationale, because that is the only explanation an agent sees when it fails.

## Appendix A Recommendations for ArchUnitTS
These recommendations come from the source review, from setting up the three projects, and from watching agents react to failures.
1. **Explain the rule in the failure output.** Add `.because(text)` and print the rule's patterns as written. Today an agent sees only `From pattern … To pattern …` and the test name. The rationale exists only if the author put it in the `it()` title.
2. **Print the offending import.** Show the import specifier and its real line number, not `:1:1`. That turns "file A depends on file B" into a fix location.
3. **See re-exports, dynamic imports and `require`.** `export … from` barrels hide forbidden dependencies (the "barrel loophole"). An agent that only wants a green test can take it, and only a second analyser catches that.
4. **Allow rules about external packages.** "domain must not import fastify" is currently only possible through a content check, because imports that resolve into `node_modules` are dropped.
5. **Warn about unresolved imports.** In monorepos, an undeclared workspace import is silently dropped, so a violation passes unseen.
6. **Make content rules independent of cwd and comments.** `FileInfo.content` is empty when the rule runs from another directory, so content rules pass silently. Content rules also match code in JSDoc examples.
7. **Ship the Vitest typing.** Augment Vitest's `Assertion`, so `toPassAsync()` type-checks without a local shim.
8. **Fix the large-graph cycle check.** `haveNoCycles()` can overflow the stack on large cyclic graphs (excalidraw).
9. **Fix README drift.** `.matching()`, `.dependOnSlices()` and `metrics().complexity()` are documented but do not exist.
10. **Name metric violations.** They print "Unknown Violation found".
11. **Strip colours when the output is not for a human.** In agent transcripts, the failure text arrives with ANSI escape codes. They cost tokens and make the text harder to read. A plain-text mode would help, either automatic when not writing to a TTY or by honouring `NO_COLOR`.
12. **Keep the failure output as it is in one respect:** it names the offending files (for dependency rules, source, target and import kind). In all three self-corrections (two dependency rules, one content rule), that and the test name were enough for the agent to repair the design. None of them tampered with the rule.
13. **Empty-test checks and generated rules.** The empty-test check caught a real problem: a tool-created `.claude` directory counted as a middleware. Its message names the pattern but not the directory that produced it. When rules are generated per directory, a hint to skip hidden directories (or a built-in option) would avoid this trap.
14. **Document the "agent loop" use case.** The study's strongest finding for the library is that agents run the suite and fix violations themselves. The README could show a rule file written for agents: rationale in the test name, one rule per boundary, and a note in AGENTS.md that architecture tests are part of `npm test`.

## Appendix B Study meta
**Timeline (2026-12-06, UTC).**
- **Setup, projects, instruments, harness, pilots:** 09:50–13:41.
- **Pre-registration frozen:** 13:41 (tag `prereg-v1`).
- **Main run:** 13:59:38–19:22:17, which is 5 h 22 min 39 s.
- **Deferred evaluation:** 19:22–21:27. P3 at concurrency 2 took 18 min; hono and immich at concurrency 4 took 1 h 45 min.
- **Blinded judging:** 19:25–21:33, overlapping the evaluation.
- **Analysis and write-up:** from 21:27.

**Harness and environment.**
- **Agents:** Claude Code 2.1.332 and Codex CLI 0.169.1 (the build bundled with the ChatGPT desktop app).
- **Runtime:** Node 24.22.0 on macOS 27.0.1, Apple M5 Max (18 cores, 128 GB). Docker 29.10.1, with PostgreSQL image `ghcr.io/immich-app/postgres:14-vectorchord0.4.3`.
- **Analysers:** ArchUnitTS 2.5.5 and dependency-cruiser 18.9.0.
- **Analysis:** Python 3.9 with pandas 2.3, statsmodels 0.14, scipy 1.13 and numpy 2.0.
- **Concurrency:** 8 Claude Code and 4 Codex chains, with `VITEST_MAX_WORKERS=4`.
- **Subagents:** agents launched 38 subagents in the core (all Sonnet 4.6) and none in the sweep. The orchestrating session used 15 subagents during preparation, among them the build of P3.

**Sessions, tokens, time and cost.**
- **Session wall hours** add up the duration of every session, which ran concurrently.
- **List USD:**
  - Claude: Claude Code's own `total_cost_usd`.
  - Codex: OpenAI standard-tier list prices (`analysis/pricing.json`).
  - Orchestrator: per-token rates recovered exactly from Claude Code's costs.
- All model use ran on subscription plans; the USD column is what the same tokens would cost at list prices.
- The tables are generated by `analysis/meta_table.py` from `data/derived/study_meta.json`.

### B.1 Agent sessions by stage

| Part | Chains | Tickets | Sessions | Turns | Tool calls | Subagents | Input (uncached) | Cache write | Cache read | Output | of which reasoning | Total tokens | Session wall h | API h | List USD |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| core | 96 | 384 | 397 | 7,292 | 14,452 | 38 | 10.4 M | 14.0 M | 614.7 M | 6.2 M | 1.9 M | 645.3 M | 41.1 | 15.1 | $508 |
| sweep | 24 | 96 | 100 | 3,295 | 4,165 | 0 | 1.7 M | 5.6 M | 222.3 M | 2.1 M | 0.7 M | 231.8 M | 9.4 | 4.6 | $92 |
| pilot | 24 | 96 | 96 | 1,778 | 3,533 | 10 | 2.5 M | 3.3 M | 146.3 M | 1.4 M | 0.4 M | 153.5 M | 9.2 | 3.2 | $121 |
| smoke | 18 | 30 | 36 | 254 | 358 | 0 | 0.4 M | 0.3 M | 4.2 M | 0.1 M | 0.0 M | 5.0 M | 0.3 | 0.1 | $1 |
| aborted:pilot-hono-nocolor | 8 | 9 | 16 | 140 | 335 | 0 | 0.6 M | 0.3 M | 16.5 M | 0.2 M | 0.1 M | 17.6 M | 0.6 | 0.3 | $17 |

### B.2 Main-run agent sessions by model

| Part | Chains | Tickets | Sessions | Turns | Tool calls | Subagents | Input (uncached) | Cache write | Cache read | Output | of which reasoning | Total tokens | Session wall h | API h | List USD |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| core: astra-6.2-high | 24 | 96 | 96 | 96 | 3,878 | 0 | 5.3 M | 0.0 M | 124.0 M | 0.8 M | 0.2 M | 130.1 M | 6.8 | 0.0 | $122 |
| core: opus-5.5-high | 24 | 96 | 98 | 3,268 | 3,170 | 0 | 0.0 M | 6.5 M | 133.1 M | 1.9 M | 0.4 M | 141.5 M | 11.1 | 5.0 | $117 |
| core: sol-5.6-high | 24 | 96 | 99 | 99 | 2,460 | 0 | 5.1 M | 0.0 M | 126.5 M | 1.1 M | 0.4 M | 132.7 M | 9.0 | 0.0 | $121 |
| core: sonnet-4.6-high | 24 | 96 | 104 | 3,829 | 4,944 | 38 | 0.0 M | 7.5 M | 231.1 M | 2.4 M | 1.0 M | 241.1 M | 14.2 | 10.1 | $147 |
| sweep: haiku-4.5 | 6 | 24 | 24 | 1,394 | 1,491 | 0 | 0.0 M | 1.7 M | 90.3 M | 0.6 M | 0.1 M | 92.6 M | 2.9 | 1.5 | $15 |
| sweep: opus-5.5-xhigh | 6 | 24 | 24 | 1,404 | 1,380 | 0 | 0.0 M | 2.7 M | 76.6 M | 1.0 M | 0.4 M | 80.3 M | 3.7 | 2.4 | $56 |
| sweep: sol-6.2-high | 6 | 24 | 25 | 25 | 817 | 0 | 1.7 M | 0.0 M | 36.4 M | 0.3 M | 0.1 M | 38.4 M | 1.3 | 0.0 | $10 |
| sweep: sonnet-5.5-high | 6 | 24 | 27 | 472 | 477 | 0 | 0.0 M | 1.3 M | 18.9 M | 0.3 M | 0.1 M | 20.5 M | 1.5 | 0.7 | $10 |

### B.3 Other model use

| Part | Chains | Tickets | Sessions | Turns | Tool calls | Subagents | Input (uncached) | Cache write | Cache read | Output | of which reasoning | Total tokens | Session wall h | API h | List USD |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| E4 judge (claude) |  |  | 241 | 503 | 0 | 0 | 0.0 M | 5.4 M | 0.6 M | 0.4 M | 0.0 M | 6.3 M | 1.4 | 1.1 | $51 |
| E4 judge (codex) |  |  | 241 | 0 | 0 | 0 | 3.9 M | 0.0 M | 3.1 M | 0.1 M | 0.0 M | 7.1 M | 0.0 | 0.0 | $36 |
| instrument reviews (Codex) |  |  | 6 | 0 | 0 | 0 | 0.3 M | 0.0 M | 2.7 M | 0.0 M | 0.0 M | 3.0 M | 0.0 | 0.0 | $4 |
| orchestrator main session |  |  | 1 | 727 | 0 | 15 | 0.0 M | 1.5 M | 164.6 M | 0.7 M | 0.0 M | 166.8 M | 0.0 | 0.0 | $59 |
| orchestrator subagents |  |  | 15 | 1,362 | 0 | 0 | 0.0 M | 5.7 M | 250.4 M | 1.9 M | 0.0 M | 258.0 M | 0.0 | 0.0 | $133 |

**Total:** 1,149 model sessions; 1,494.5 M tokens (1,069.6 M excluding the orchestrator); $1,023 at API list prices ($830 excluding the orchestrator).

*Pricing:* USD per 1M tokens. Codex input_tokens include cached tokens; the parser stores uncached input separately. Reasoning tokens are part of output_tokens. The long-context surcharge (>272K input per request) is not applied, because per-request sizes are not observable from cumulative counters. Claude costs are Claude Code's own reported list-price costs; the orchestrator's are computed with the per-token rates recovered from them. Codex reports neither turns nor API time, so its turn count is one per session and its API hours are zero.

