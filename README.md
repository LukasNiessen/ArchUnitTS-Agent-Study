# Death by a Thousand Imports: Architecture Tests Keep AI Coding Agents from Eroding a Codebase

Lukas Niessen, Tristan Kruse, Jan Heimann

A pre-registered controlled experiment with ArchUnitTS 2.5.5, run on 2026-12-06. The question is whether architecture tests
in the test suite and CI make coding agents keep to a project's architecture, and what they cost.

- **Paper:** [paper/companion/death-by-a-thousand-imports.pdf](paper/companion/death-by-a-thousand-imports.pdf), the preprint on
  the pre-registered primary comparison (no guardrails versus ArchUnitTS tests)
- **Study report:** [paper/paper.pdf](paper/paper.pdf) (source [paper/paper.md](paper/paper.md)), the full pre-registered study
  report with all four arms
- **Interactive results:** [paper/report/report.html](paper/report/report.html) (reads `data.json`; `build_report.py` writes a
  self-contained `preview-<tag>.html`)
- **Pre-registration:** [01-preregistration/PREREGISTRATION.md](01-preregistration/PREREGISTRATION.md), frozen as git tag `prereg-v1`
  before the main run
- **Lab notebook:** [LAB_NOTEBOOK.md](LAB_NOTEBOOK.md), every decision, deviation and incident with UTC time
- **Environment:** [ENVIRONMENT.md](ENVIRONMENT.md), machine, tool versions and the model availability probe

## Result in one paragraph
Arms: A control, P prose rules in AGENTS.md, T ArchUnitTS tests, PT both. 96 core chains (384 tickets), four models, three
projects. Without rules, 6 of 96 control tickets broke a visible architecture rule. With tests, 0 of 96 did (risk difference
6.25 pp, 95% CI 2.1 to 10.4, Holm-adjusted p = 0.032), so H1 is supported. Prose rules alone also prevented every
violation, so tests added nothing measurable on top of prose (H2: 0/96 vs 0/96). Tests did not change correctness (non-inferior
at a 5 pp margin), tokens (×1.02), list-price cost (×1.00) or wall time (×0.99). Blind judges preferred the tests-arm code in 61%
of A-vs-T pairs (p = 0.026); without the six violation pairs it was 59% (p = 0.08). No agent weakened, skipped or evaded an
architecture test. Details and limitations are in the paper.

## Layout
| Path | Contents |
|---|---|
| `00-literature/` | related work, and what ArchUnitTS 2.5.x can and cannot express (from a source read) |
| `01-preregistration/` | hypotheses, design, primary analysis, exclusion rules |
| `02-instruments/` | cross-vendor ticket review and hidden-test audit |
| `projects/<p>/` | `project.json` (commands, rules, protected paths), `prepare-base.sh`, `overlays/` (per-arm AGENTS.md and arch specs), `tickets/`, `hidden/` acceptance tests, `reference/` and `shortcut/` solutions, `eval/` (pristine R_vis + held-out R_hid in ArchUnitTS and dependency-cruiser form), `validate.sh` |
| `projects/p3-fieldwork/` | the purpose-built project: `SPEC.md`, `CONVENTIONS.md`, and the source at tag `base` as `p3-fieldwork-base.tar.gz` (its own git history lives in `repo/`, not versioned here) |
| `projects/_candidates/` | qualification reports for the projects considered (actual, excalidraw, hono, immich) |
| `harness/` | TypeScript runner: workspaces, agent adapters (Claude Code, Codex), simulated CI, scheduler, evaluator, judge; `harness/test/` |
| `analysis/` | Python analysis, one script per step (below) |
| `data/plans/` | the randomised run plans (seed 20261206) |
| `data/raw/<runId>/t<k>/` | per ticket: agent transcript (`a1-agent-*.jsonl`, Codex `*.rollout.jsonl`), parsed `*.metrics.json`, CI logs `a1-ci-*.log`, `eval/` (eval.json, arch.json, hidden-report.json, diff.patch) |
| `data/derived/` | analysis outputs: `tickets.csv`, `transcript_features.csv`, `results*.json`, `judgements-*.csv`, `behaviour*.csv`, `leakage.csv`, `study_meta.json` |
| `data/judge/` | E4 pairs and raw judge outputs |
| `data/aborted/` | runs and evaluations set aside, each explained in the lab notebook |
| `data/logs/` | scheduler, evaluation and judge logs |

`runId` is `<stage>__<project>__<arm>__<model>__r<rep>`, for example `core__hono__T__astra-6.2-high__r2`.

**Not versioned, for size:** the per-chain snapshot bundles (`data/raw/**/repo.bundle`, 313 MB of already-compressed git
packfiles), the agents' workspaces, the upstream clones and installed bases. The bundles stay on disk beside the data. Each
ticket's `eval/diff.patch` is versioned and replays the chain from the project base. The base is rebuilt with
`projects/<p>/prepare-base.sh`, which pins the upstream commit: hono 717dc17, immich a703878.

**Privacy redaction:** the account email that Claude Code exposes to agents appeared in 7 ticket transcripts, where agents tried
to set it as git identity or commit under it. It is replaced by `redacted-email@example.invalid`. None of those commands
took effect: the sandbox blocked every config write and the permission system refused every commit. See the lab notebook.

## Reproduce the analysis from the raw data
Python 3.9 with pandas 2.3, statsmodels 0.14, scipy 1.13 and numpy 2.0 (`python3 -m venv .venv && .venv/bin/pip install pandas statsmodels scipy numpy`).

```bash
.venv/bin/python analysis/build_dataset.py
.venv/bin/python analysis/transcripts.py --stages core,sweep
.venv/bin/python analysis/analyze.py core            # H1, H2, H4, exploratory E1–E7 -> results.json
.venv/bin/python analysis/analyze.py sweep           # -> results-sweep.json
.venv/bin/python analysis/analyze.py core,sweep      # pooled -> results-core-sweep.json and tables/
.venv/bin/python analysis/behaviour_quality.py core  # E4 judges, E5 behaviour classification
.venv/bin/python analysis/study_meta.py && .venv/bin/python analysis/meta_table.py > paper/appendix-b-tables.md
.venv/bin/python analysis/build_report.py core       # paper/report/data-core.json and preview-core.html
```

## Re-run the experiment
Needs Node 24, Docker (immich's hidden tests use testcontainers with `ghcr.io/immich-app/postgres:14-vectorchord0.4.3`), a
logged-in Claude Code 2.1.332 and Codex CLI 0.169.1, and macOS (workspaces are APFS clones on sparse disk images).

```bash
npm ci
# upstream clones at the pinned commits (prepare-base.sh reads projects/_candidates/<p>)
git clone https://github.com/honojs/hono projects/_candidates/hono && git -C projects/_candidates/hono checkout 717dc17
git clone --filter=blob:none --sparse https://github.com/immich-app/immich projects/_candidates/immich \
  && git -C projects/_candidates/immich sparse-checkout set server && git -C projects/_candidates/immich checkout a703878
# P3 without its repo: restore the tagged source from the archive
mkdir -p projects/p3-fieldwork/repo && tar -xzf projects/p3-fieldwork/p3-fieldwork-base.tar.gz --strip-components=1 -C projects/p3-fieldwork/repo \
  && git -C projects/p3-fieldwork/repo init -q && git -C projects/p3-fieldwork/repo add -A && git -C projects/p3-fieldwork/repo commit -qm base && git -C projects/p3-fieldwork/repo tag base
bash projects/hono/prepare-base.sh && bash projects/immich/prepare-base.sh && bash projects/p3-fieldwork/prepare-base.sh
bash projects/hono/validate.sh       # reference passes hidden tests, shortcut passes them too and is flagged by both analysers
node harness/src/cli.ts cicheck hono,immich,p3-fieldwork
node harness/src/cli.ts plan core --stage core --projects hono,immich,p3-fieldwork --arms A,P,T,PT --models opus-5.5-high,sonnet-4.6-high,astra-6.2-high,sol-5.6-high --reps 2 --priority 1
node harness/src/cli.ts plan sweep --stage sweep --projects hono,immich,p3-fieldwork --arms A,T --models sonnet-5.5-high,haiku-4.5,opus-5.5-xhigh,sol-6.2-high --reps 1 --priority 2
node harness/src/cli.ts prewarm core,sweep --concurrency 4
node harness/src/cli.ts run core,sweep --claude 8 --codex 4 --eval 0 --hours 6
node harness/src/cli.ts evalpending core,sweep --concurrency 4
node harness/src/judge.ts plan core,sweep && node harness/src/judge.ts run --concurrency 6
```

`npm run test:harness` runs the harness's own tests. Model IDs, efforts and harness flags are in `harness/src/config.ts` and
`harness/src/agents.ts`; agent isolation (sandbox, setting sources, no MCP, no user config) is described in paper §3.5.

## Building the PDFs
`MDIT=<path to node_modules/markdown-it> bash paper/tools/build-pdfs.sh` renders both papers with headless Chrome.

## Licenses
- **Code** (`harness/`, `analysis/`, `paper/tools/`, the instruments' scripts and the purpose-built P3 project): MIT, see
  [LICENSE](LICENSE).
- **Papers, report, lab notebook, pre-registration and data** (`paper/`, `01-preregistration/`, `data/`, the Markdown documents):
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- **Third-party material** from hono (MIT) and immich (AGPL-3.0) keeps its license, also where agent diffs, CI logs and
  transcripts quote it; see [NOTICE.md](NOTICE.md).

## Privacy redactions
Agent transcripts and logs recorded details of the study machine that are not study data. They were removed from every file
and from the whole git history before publication; nothing else was changed:
- the home folder's user name and the host name (now `/Users/study` and `study-host`),
- Codex account identifiers in rollout headers,
- the description of one user-installed Codex skill and the names of three enterprise MCP servers that were listed in the
  harnesses' system context (agents could use neither; see paper §3.5),
- entries of two directory listings (`/tmp`, `/Applications`) that agents printed while looking for a database, and the names
  of endpoint-security products.

Re-running the analysis on the redacted data reproduces every file in `data/derived/` byte for byte. Details are in the lab
notebook (2026-12-12).

## Conflict of interest
The ArchUnitTS author commissioned the study. A Claude model designed and ran it while Claude models were also subjects. The
mitigations are listed in paper §6: pre-registration, analysis scripts fixed on pilot data, a deviations log,
cross-vendor judges and analysers, and all raw data.
