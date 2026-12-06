# Related work (notes, 2026-12-06)

These notes come from reading the arXiv abstract pages and HTML full texts. Parts of some HTML texts were truncated, and items taken from a model summary of those parts are marked "(unverified)".

## SlopCodeBench (Orlanski et al., arXiv 2603.24755, Mar/May 2026)
- **Setup:** 36 Python problems with 196 sequential checkpoints. Agents extend their own code under changing specs; each checkpoint runs in a fresh container, but the workspace persists.
- **Models and harnesses:** 15 models across native CLI harnesses (Claude Code, Codex CLI, Cursor CLI, OpenCode, Kimi CLI), with a 2 h limit per run.
- **Results:**
  - The best strict checkpoint pass rate is 14.8%.
  - Erosion rises in 77% of trajectories and verbosity in 75.5%.
  - Agent code is 2.0× more eroded than human repos.
- **Intervention:** prose guidance ("anti-slop", "plan-first"). It lowers *initial* erosion and verbosity but does **not** change the degradation rate.
- **Reusable methods:**
  - erosion = the share of complexity mass (CC·√SLOC) held by functions with CC > 10
  - hidden test tiers
  - a carried-forward workspace
- **No judge.**

## AI-Generated Smells (Zhu, Tsantalis, Rigby, arXiv 2605.02741, May 2026)
- **Setup:** two experiments.
  - Exp I: 90 CodeContest problems × 5 models.
  - Exp II: MetaGPT on 5 apps with 4 incremental prompt stages.
- **Results:**
  - Total LOC correlates with architectural smells (ρ = 0.94).
  - Prompt specificity and few-shot templates had no significant effect.
- **Intervention:** prompting only. No tests, linters or repair loop.
- **"Modular Mirage":** file-level modularity without semantic cohesion.

## Beyond the 'Diff' (Casserini, Facchini, Ferrario, arXiv 2604.16323, CHI'26 HCXAI workshop)
- **Type:** a position paper with no experiment.
- **Proposal:** "architectural seeds" (machine-readable design rules for agents), reasoning monitoring, and causal graphs.
- **Use for us:** motivation only.

## Constraint Decay (Dente, Satriani, Papotti, arXiv 2605.06445, COLM 2026)
- **Setup:**
  - 80 greenfield tasks plus 20 feature tasks on the RealWorld/Conduit API contract.
  - The structural constraints are Clean Architecture layers, a DB choice and an ORM choice, all given *in the prompt*.
  - Scaffolds are Mini-SWE-Agent and OpenHands, with 8 models and 3 trials.
- **Results:**
  - Mean assertion pass rate drops by about 27 pp from baseline to fully constrained tasks.
  - Data-layer defects dominate.
- **Validation:** static verifiers check layer direction. A GPT judge was validated against a human (κ about 0.975 on 50 items, unverified).
- **No executable architecture tests and no feedback loop.**

## Gap this study fills
1. No prior study crosses **prose rules** (AGENTS.md style) with **executable architecture tests**. The closest work tests prose only, and finds it helps little or decays.
2. No study gives agents **CI-style feedback** from failing architecture checks across **sequential tickets**.
3. Prior erosion metrics are complexity or smell based. Here the primary outcome is the dependency-rule violation, measured by two independent tools.
4. Model-dependence of a rule intervention has not been measured.
5. We use deterministic checks as the primary outcome. Any LLM judge is secondary and cross-vendor, with agreement reported.
