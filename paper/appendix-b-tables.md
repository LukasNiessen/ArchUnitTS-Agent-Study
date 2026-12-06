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
