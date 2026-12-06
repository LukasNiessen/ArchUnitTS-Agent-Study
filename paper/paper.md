# Do executable architecture tests keep AI coding agents on the architecture? A controlled study with ArchUnitTS

*Draft. Results sections are filled in from `data/derived/` after the main runs.*

## Abstract
<!-- RESULTS -->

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
<!-- RESULTS: 4.1 runs and data quality; 4.2 H1/H2; 4.3 correctness (H4); 4.4 cost; 4.5 models (H3); 4.6 held-out rules;
4.7 quality; 4.8 behaviour; 4.9 erosion and rigidity; 4.10 sweep -->

## 5 Discussion
<!-- RESULTS -->

## 6 Threats to validity
**Construct validity:**
- "Keeping to the architecture" is operationalised as not introducing violations of explicit dependency, content and naming rules. Rules capture only part of what architects mean by architecture. The held-out rules and the blinded quality judgement give partial coverage of the rest.
- Both analysers see static imports. Runtime coupling (for example dependency injection through strings) is invisible to both.

**Internal validity:**
- **Variables fixed across arms:** the arms differ only in two overlays, and the order is randomised in blocks so that time-of-day and load effects are spread across arms.
- **Deferred evaluation:** all snapshots are evaluated under the same conditions.
- **Instrument fairness:** shortcut solutions show that the hidden tests do not depend on the architecture, and the hidden tests were audited by a model from another vendor.
- **Pre-freeze changes:** fixing fairness defects found in the pilots changed the instruments before the freeze (the lab notebook lists each change and its reason). Ticket wording was not tuned toward an effect.

**Conflict of interest and self-study:**
- The ArchUnitTS author commissioned the study.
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
- The base rate of violations in the control arm limits detectable effects. The pilots suggested a low base rate on hono.

## 7 Conclusion
<!-- RESULTS -->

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
<!-- RESULTS: add agent-behaviour-derived recommendations -->

## Appendix B Study meta
<!-- RESULTS: sessions, tokens, wall time, subagents, harness versions, cost -->
