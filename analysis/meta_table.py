"""Appendix B tables (markdown) from data/derived/study_meta.json.

  python analysis/meta_table.py > paper/appendix-b-tables.md
"""
from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
M = json.loads((ROOT / "data" / "derived" / "study_meta.json").read_text())


def tok(a: dict) -> int:
    return sum(int(a.get(k, 0)) for k in ["tok_input", "tok_cacheWrite", "tok_cacheRead", "tok_output"])


def mtok(x: float) -> str:
    return f"{x / 1e6:,.1f} M"


def row(name: str, a: dict) -> str:
    return (
        f"| {name} | {a.get('chains', '')} | {a.get('ticket_attempts', '')} | {a['sessions']} | {a['turns']:,} | {a['tool_calls']:,} | {a['subagents']} | "
        f"{mtok(a['tok_input'])} | {mtok(a['tok_cacheWrite'])} | {mtok(a['tok_cacheRead'])} | {mtok(a['tok_output'])} | {mtok(a['tok_reasoning'])} | "
        f"{mtok(tok(a))} | {a['wall_h']:.1f} | {a['api_h']:.1f} | ${a['usd']:,.0f} |"
    )


HEAD = (
    "| Part | Chains | Tickets | Sessions | Turns | Tool calls | Subagents | Input (uncached) | Cache write | Cache read | Output | of which reasoning | Total tokens | Session wall h | API h | List USD |\n"
    "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|"
)

print("### B.1 Agent sessions by stage\n")
print(HEAD)
order = ["core", "sweep", "pilot", "smoke"] + [k for k in M["agent_sessions_by_stage"] if k.startswith("aborted")]
for s in order:
    if s in M["agent_sessions_by_stage"]:
        print(row(s, M["agent_sessions_by_stage"][s]))
print()
print("### B.2 Main-run agent sessions by model\n")
print(HEAD)
for k, a in sorted(M["agent_sessions_by_stage_model"].items()):
    stage, model = k.split("|")
    if stage in ("core", "sweep"):
        print(row(f"{stage}: {model}", a))
print()
print("### B.3 Other model use\n")
print(HEAD)
for j, a in M["judges"].items():
    print(row(f"E4 judge ({j})", a))
print(row("instrument reviews (Codex)", M["instrument_reviews_codex"]))
o = M["orchestrator"]
for part in ["main_session", "subagents"]:
    if part in o:
        t = o[part]["tokens"]
        a = {
            "sessions": 1 if part == "main_session" else o[part]["count"],
            "turns": o[part]["assistant_messages"],
            "tool_calls": 0,
            "subagents": o["subagents"]["count"] if part == "main_session" and "subagents" in o else 0,
            "tok_input": t.get("input", 0),
            "tok_cacheWrite": t.get("cacheWrite", 0),
            "tok_cacheRead": t.get("cacheRead", 0),
            "tok_output": t.get("output", 0),
            "tok_reasoning": 0,
            "wall_h": 0.0,
            "api_h": 0.0,
            "usd": o[part]["usd_list"],
        }
        print(row(f"orchestrator {part.replace('_', ' ')}", a))
tot = M["total_excluding_orchestrator"]
orch_usd = sum(o[p]["usd_list"] for p in ["main_session", "subagents"] if p in o)
orch_tok = sum(sum(o[p]["tokens"].values()) for p in ["main_session", "subagents"] if p in o)
print()
print(
    f"**Total:** {tot['sessions'] + 1 + o.get('subagents', {}).get('count', 0):,} model sessions; {mtok(tok(tot) + orch_tok)} tokens "
    f"({mtok(tok(tot))} excluding the orchestrator); ${tot['usd'] + orch_usd:,.0f} at API list prices (${tot['usd']:,.0f} excluding the orchestrator)."
)
print()
print(f"*Pricing:* {M.get('pricing_note')} Claude costs are Claude Code's own reported list-price costs; the orchestrator's are computed with the per-token rates recovered from them. Codex reports neither turns nor API time, so its turn count is one per session and its API hours are zero.")
