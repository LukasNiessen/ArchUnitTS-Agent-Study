"""Study-level accounting ("study meta"): every model session the study ran, with tokens, list-price cost and time.

Sources
  data/raw/<run>/t*/a*-agent-*.metrics.json (+ *.metrics.json.interrupted-*)   agent sessions (pilot, core, sweep)
  data/aborted/<batch>/<run>/t*/...                                             aborted batches (reported separately)
  data/judge/out/*__claude.out.json, *__codex.out.jsonl                         E4 judges
  02-instruments/{ticket-review,hidden-audit}/*.jsonl                           cross-vendor instrument reviews (Codex)
  ~/.claude/projects/<this repo>/<orchestrator session>.jsonl (+ subagents/)    the orchestrating Claude Code session
Output
  data/derived/study_meta.json
"""
from __future__ import annotations

import json
import re
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "analysis"))
from build_dataset import CODEX_MODEL, PRICING, usd_list  # noqa: E402

DER = ROOT / "data" / "derived"
# The orchestrator's own Claude Code session log on the study machine (not part of the published data).
ORCH_DIR = Path.home() / ".claude" / "projects" / ("-" + str(Path.home() / "Repos/Private/ArchUnitTS").strip("/").replace("/", "-"))
ORCH_SESSION = "eee89d71-5482-49f5-ba98-0b112d624b17"
TOK = ["input", "cacheWrite", "cacheRead", "output", "reasoning"]


def empty():
    return {"sessions": 0, "interrupted_sessions": 0, "usd": 0.0, "wall_h": 0.0, "api_h": 0.0, "turns": 0, "tool_calls": 0, "subagents": 0, **{f"tok_{k}": 0 for k in TOK}}


def add(acc, m, model_key, interrupted=False):
    t = m.get("tokens") or {}
    acc["sessions"] += 1
    acc["interrupted_sessions"] += int(interrupted)
    for k in TOK:
        acc[f"tok_{k}"] += int(t.get(k) or 0)
    acc["usd"] += float(usd_list(model_key, t, m.get("reportedCostUsd")) or 0.0)
    acc["wall_h"] += (m.get("wallMs") or 0) / 3.6e6
    acc["api_h"] += (m.get("apiMs") or 0) / 3.6e6
    acc["turns"] += int(m.get("turns") or 0)
    acc["tool_calls"] += sum((m.get("toolCalls") or {}).values())
    acc["subagents"] += int(m.get("subagents") or 0)


def model_key_of(run_name: str) -> str:
    return run_name.split("__")[3]


def agent_sessions():
    by_stage = defaultdict(empty)
    by_stage_model = defaultdict(empty)
    chains = defaultdict(set)
    tickets = defaultdict(int)
    for base, label in [(ROOT / "data" / "raw", None), (ROOT / "data" / "aborted", "aborted")]:
        if not base.exists():
            continue
        for f in base.rglob("*.metrics.json*"):
            if not re.search(r"a\d+-agent-[^/]*\.metrics\.json(\.interrupted-\d+)?$", f.name):
                continue
            run = next((p.name for p in f.parents if p.name.count("__") == 4), None)
            if run is None:
                continue
            stage = run.split("__")[0] if label is None else f"aborted:{f.relative_to(base).parts[0]}"
            mk = model_key_of(run)
            m = json.loads(f.read_text())
            interrupted = ".interrupted-" in f.name
            add(by_stage[stage], m, mk, interrupted)
            add(by_stage_model[f"{stage}|{mk}"], m, mk, interrupted)
            for key in (stage, f"{stage}|{mk}"):
                chains[key].add(run)
                if "-agent-0.metrics.json" in f.name and not interrupted:
                    tickets[key] += 1
    for acc in (by_stage, by_stage_model):
        for s in acc:
            acc[s]["chains"] = len(chains[s])
            acc[s]["ticket_attempts"] = tickets[s]
    return dict(by_stage), dict(by_stage_model)


def judge_sessions():
    acc = {"claude": empty(), "codex": empty()}
    dirs = [ROOT / "data" / "judge" / "out", ROOT / "data" / "judge" / "pilot" / "out"]
    for f in [f for d in dirs if d.exists() for f in d.glob("*__claude.out.json")]:
        try:
            j = json.loads(f.read_text())
        except json.JSONDecodeError:
            continue
        u = j.get("usage") or {}
        m = {
            "tokens": {"input": u.get("input_tokens", 0), "cacheWrite": u.get("cache_creation_input_tokens", 0), "cacheRead": u.get("cache_read_input_tokens", 0), "output": u.get("output_tokens", 0)},
            "reportedCostUsd": j.get("total_cost_usd"),
            "wallMs": j.get("duration_ms"),
            "apiMs": j.get("duration_api_ms"),
            "turns": j.get("num_turns"),
        }
        add(acc["claude"], m, "opus-5.5-high")
    for f in [f for d in dirs if d.exists() for f in d.glob("*__codex.out.jsonl")]:
        add(acc["codex"], codex_usage(f), "astra-6.2-high")
    return acc


def codex_usage(f: Path) -> dict:
    """Last cumulative `turn.completed` usage of a `codex exec --json` stream (input includes cached tokens)."""
    u = {}
    for line in f.read_text(errors="replace").splitlines():
        if '"turn.completed"' in line:
            try:
                u = json.loads(line).get("usage") or u
            except json.JSONDecodeError:
                pass
    cached = u.get("cached_input_tokens", 0)
    return {"tokens": {"input": max(0, u.get("input_tokens", 0) - cached), "cacheRead": cached, "output": u.get("output_tokens", 0), "reasoning": u.get("reasoning_output_tokens", 0)}}


def instrument_reviews():
    acc = empty()
    for f in list((ROOT / "02-instruments").rglob("*.jsonl")):
        add(acc, codex_usage(f), "astra-6.2-high")
    return acc


def claude_transcript_usage(f: Path):
    """Sum usage over unique assistant messages of a Claude Code transcript (streamed messages repeat their id)."""
    seen, tok, models = {}, defaultdict(int), defaultdict(int)
    for line in f.read_text(errors="replace").splitlines():
        try:
            e = json.loads(line)
        except json.JSONDecodeError:
            continue
        msg = e.get("message") or {}
        if e.get("type") != "assistant" or not isinstance(msg, dict) or "usage" not in msg:
            continue
        seen[msg.get("id") or id(e)] = (msg.get("model"), msg["usage"])
    for model, u in seen.values():
        models[model] += 1
        tok["input"] += u.get("input_tokens", 0) or 0
        tok["cacheWrite"] += u.get("cache_creation_input_tokens", 0) or 0
        tok["cacheRead"] += u.get("cache_read_input_tokens", 0) or 0
        tok["output"] += u.get("output_tokens", 0) or 0
    return dict(tok), dict(models), len(seen)


# USD per 1M tokens, recovered exactly (least squares, R^2 = 1.000) from Claude Code's own total_cost_usd over the study's
# agent sessions; used only for sessions without a reported cost (the orchestrator and its subagents).
CLAUDE_RATES = {
    "claude-opus-5-5": {"input": 4.0, "cacheWrite": 8.0, "cacheRead": 0.2, "output": 20.0},
    "claude-haiku-5-5": {"input": 0.1, "cacheWrite": 0.2, "cacheRead": 0.01, "output": 0.5},
    "claude-sonnet-5-5": {"input": 2.0, "cacheWrite": 4.0, "cacheRead": 0.1, "output": 10.0},
}


def transcript_usd(f: Path) -> float:
    seen = {}
    for line in f.read_text(errors="replace").splitlines():
        try:
            e = json.loads(line)
        except json.JSONDecodeError:
            continue
        msg = e.get("message") or {}
        if e.get("type") == "assistant" and isinstance(msg, dict) and "usage" in msg:
            seen[msg.get("id") or id(e)] = (msg.get("model"), msg["usage"])
    usd = 0.0
    for model, u in seen.values():
        r = CLAUDE_RATES.get(model, CLAUDE_RATES["claude-opus-5-5"])
        usd += (
            (u.get("input_tokens") or 0) * r["input"]
            + (u.get("cache_creation_input_tokens") or 0) * r["cacheWrite"]
            + (u.get("cache_read_input_tokens") or 0) * r["cacheRead"]
            + (u.get("output_tokens") or 0) * r["output"]
        ) / 1e6
    return usd


def orchestrator():
    main = ORCH_DIR / f"{ORCH_SESSION}.jsonl"
    out = {}
    if main.exists():
        tok, models, n = claude_transcript_usage(main)
        out["main_session"] = {"assistant_messages": n, "tokens": tok, "models": models, "usd_list": transcript_usd(main)}
    sub = ORCH_DIR / ORCH_SESSION / "subagents"
    if sub.exists():
        agg, models, n, files, usd = defaultdict(int), defaultdict(int), 0, 0, 0.0
        for f in sub.glob("agent-*.jsonl"):
            files += 1
            usd += transcript_usd(f)
            tok, ms, k = claude_transcript_usage(f)
            n += k
            for a, b in tok.items():
                agg[a] += b
            for a, b in ms.items():
                models[a] += b
        out["subagents"] = {"count": files, "assistant_messages": n, "tokens": dict(agg), "models": dict(models), "usd_list": usd}
    return out


def main():
    by_stage, by_stage_model = agent_sessions()
    res = {
        "agent_sessions_by_stage": by_stage,
        "agent_sessions_by_stage_model": by_stage_model,
        "judges": judge_sessions(),
        "instrument_reviews_codex": instrument_reviews(),
        "orchestrator": orchestrator(),
        "pricing_note": PRICING.get("_note"),
    }
    tot = empty()
    for part in list(by_stage.values()) + list(res["judges"].values()) + [res["instrument_reviews_codex"]]:
        for k in tot:
            tot[k] += part.get(k, 0)
    res["total_excluding_orchestrator"] = tot
    (DER / "study_meta.json").write_text(json.dumps(res, indent=2))
    show = {k: {kk: (round(vv, 2) if isinstance(vv, float) else vv) for kk, vv in v.items()} for k, v in by_stage.items()}
    print(json.dumps(show, indent=1))
    print("total (excl. orchestrator):", {k: (round(v, 2) if isinstance(v, float) else v) for k, v in tot.items()})
    print("orchestrator:", json.dumps(res["orchestrator"])[:600])


if __name__ == "__main__":
    main()
