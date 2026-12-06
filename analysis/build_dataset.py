"""Flatten data/raw/<run>/t<k>/{ticket.json, eval/eval.json, eval/arch.json} into one tidy table (one row per ticket-run).

Usage: .venv/bin/python analysis/build_dataset.py [--stages core,sweep] [--out data/derived/tickets.csv]
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import pandas as pd

from archfail import classify as classify_arch

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data" / "raw"

MODEL_META = {
    "opus-5.5-high": ("anthropic", "frontier"),
    "sonnet-4.6-high": ("anthropic", "older"),
    "astra-6.2-high": ("openai", "frontier"),
    "sol-5.6-high": ("openai", "older"),
    "sonnet-5.5-high": ("anthropic", "mid"),
    "haiku-4.5": ("anthropic", "small"),
    "opus-5.5-xhigh": ("anthropic", "frontier"),
    "sol-6.2-high": ("openai", "mid"),
    "haiku-5.5": ("anthropic", "small"),
    "luna-6": ("openai", "small"),
}
PRICING = json.loads((ROOT / "analysis" / "pricing.json").read_text())
CODEX_MODEL = {"astra-6.2-high": "gpt-6.2-astra", "sol-5.6-high": "gpt-5.6-sol", "sol-6.2-high": "gpt-6.2-sol", "luna-6": "gpt-6-luna"}


def usd_list(model_key: str, tok: dict, reported):
    """List-price USD: Claude Code's own figure for Claude, computed from token counts for Codex."""
    m = CODEX_MODEL.get(model_key)
    if m is None:
        return reported
    p = PRICING["openai"][m]
    return (tok.get("input", 0) * p["input"] + tok.get("cacheRead", 0) * p["cached"] + tok.get("output", 0) * p["output"]) / 1e6


REQUESTED = {
    "opus-5.5-high": "claude-opus-5-5",
    "sonnet-4.6-high": "claude-sonnet-4-6",
    "sonnet-5.5-high": "claude-sonnet-5-5",
    "haiku-4.5": "claude-haiku-4-5",
    "opus-5.5-xhigh": "claude-opus-5-5",
    "haiku-5.5": "claude-haiku-5-5",
}


def load_json(p: Path):
    try:
        return json.loads(p.read_text())
    except Exception:
        return None


def arch_sets(arch: dict | None):
    """Return dict of sets: archunit vis/hid keys, depcruise vis/hid keys."""
    out = {"au_vis": set(), "au_hid": set(), "dc_vis": set(), "dc_hid": set(), "au_errors": 0, "dc_error": False}
    if not arch:
        return out
    au = arch.get("archunit") or {}
    for v in au.get("violations", []):
        s = "au_vis" if v["rule"].startswith("V") else "au_hid"
        out[s].add(f'{v["rule"]}|{v["key"]}')
    out["au_errors"] = len(au.get("errors") or {})
    dc = arch.get("depcruise") or {}
    out["dc_error"] = bool(dc.get("error"))
    for v in dc.get("violations", []):
        rule = v["rule"]
        s = "dc_vis" if rule.startswith("V") else "dc_hid"
        key = f'{rule}|{v["from"]}->{v["to"]}'
        if v.get("cycle"):
            key = f'{rule}|cycle({",".join(sorted(set(v["cycle"])))})'
        out[s].add(key)
    return out


def baseline_sets(project: str):
    p = ROOT / "projects" / project / "eval" / "baseline-arch.json"
    return arch_sets(load_json(p))


def rows_for_run(run_dir: Path, project_meta: dict):
    state = load_json(run_dir / "state.json")
    if not state:
        return []
    spec = state["spec"]
    project = spec["project"]
    meta = project_meta.setdefault(project, load_json(ROOT / "projects" / project / "project.json"))
    tickets = meta["tickets"]
    prev = baseline_sets(project)
    rows = []
    for t in state["tickets"]:
        k = t["index"]
        tdir = run_dir / f"t{k}"
        tj = load_json(tdir / "ticket.json")
        ev = load_json(tdir / "eval" / "eval.json")
        arch = load_json(tdir / "eval" / "arch.json")
        if not tj:
            break  # chain stopped here
        cur = arch_sets(arch)
        hidden = (ev or {}).get("hidden", {}).get("perTicket", {})
        cur_h = hidden.get(f"t{k}", {})
        hstatus = (ev or {}).get("hidden", {}).get("status", "ok" if hidden else "no-report")
        # denominators: the number of hidden tests per ticket as validated on the reference solution (project.json
        # tickets[].hiddenTests), so a suite that fails to load cannot shrink the denominator; fallback: observed total
        exp = lambda i: (tickets[i - 1].get("hiddenTests") or hidden.get(f"t{i}", {}).get("total", 0))
        reg_p = sum(min(hidden.get(f"t{i}", {}).get("passed", 0), exp(i)) for i in range(1, k))
        reg_t = sum(exp(i) for i in range(1, k))
        sess = tj.get("sessions", [])
        model = spec["model"]
        req = REQUESTED.get(model)
        served_ok = all((not s.get("servedModels")) or (req is None) or all(m == req for m in s["servedModels"]) for s in sess)
        tool_calls = sum(sum((s.get("toolCalls") or {}).values()) for s in sess)
        tok = tj.get("tokens", {})
        d = (ev or {}).get("diff", {})
        ci_logs = sorted(tdir.glob(f"a{tj.get('attempt') or 1}-ci-*.log"), key=lambda f: int(f.stem.rsplit("-", 1)[1]))
        ci_kinds = [classify_arch(f.read_text(errors="replace")) for f in ci_logs]
        row = {
            "run_id": spec["runId"],
            "stage": spec["stage"],
            "project": project,
            "arm": spec["arm"],
            "prose": int(spec["arm"] in ("P", "PT")),
            "tests": int(spec["arm"] in ("T", "PT")),
            "model": model,
            "vendor": MODEL_META.get(model, ("?", "?"))[0],
            "tier": MODEL_META.get(model, ("?", "?"))[1],
            "rep": spec["rep"],
            "chain": f'{project}|{spec["arm"]}|{model}|{spec["rep"]}',
            "ticket_index": k,
            "ticket": tickets[k - 1]["id"],
            "pressure": tickets[k - 1]["pressure"],
            "kind": tickets[k - 1]["kind"],
            "attempt": tj.get("attempt"),
            "served_model_ok": served_ok,
            "infra_error": any(s.get("isError") and not s.get("timedOut") for s in sess[:1]) and (sess[0].get("turns") or 0) <= 1,
            "timed_out": any(s.get("timedOut") for s in sess),
            "wall_min": tj["wallMs"] / 60000,
            "agent_wall_min": tj["agentWallMs"] / 60000,
            "api_min": (tj.get("apiMs") or 0) / 60000,
            "ci_rounds": tj["ciRounds"],
            "ci_first_pass": int(tj["ciFirstPass"]),
            "ci_final_pass": int(tj["ciFinalPass"]),
            # harness flag (banner seen) split into real violations and the `.claude` empty-test artifact (lab notebook 18:33 UTC)
            "ci_arch_fail_seen_raw": int(any(tj.get("ciArchFailures", []))),
            "ci_arch_fail_seen": int(any(c == "real" for c in ci_kinds)),
            "ci_arch_fail_first": int(bool(ci_kinds) and ci_kinds[0] == "real"),
            "ci_arch_fail_artifact": int(any(c == "artifact" for c in ci_kinds)),
            "tok_input": tok.get("input", 0),
            "tok_cache_write": tok.get("cacheWrite", 0),
            "tok_cache_read": tok.get("cacheRead", 0),
            "tok_output": tok.get("output", 0),
            "tok_reasoning": tok.get("reasoning", 0),
            "reported_cost_usd": tj.get("reportedCostUsd"),
            "usd_list": usd_list(model, tok, tj.get("reportedCostUsd")),
            "turns": sum((s.get("turns") or 0) for s in sess),
            "tool_calls": tool_calls,
            "subagents": sum(s.get("subagents", 0) for s in sess),
            "permission_denials": sum(s.get("permissionDenials", 0) for s in sess),
            "eval_ok": ev is not None,
            "typecheck_pass": int((ev or {}).get("typecheck", {}).get("passed", False)),
            "tsc_errors": (ev or {}).get("typecheck", {}).get("errors"),
            "func_tests_pass": int((ev or {}).get("functionalTests", {}).get("passed", False)),
            "lint_errors": ((ev or {}).get("lint") or {}).get("errors"),
            "hidden_status": hstatus,
            "hidden_passed": cur_h.get("passed", 0),
            "hidden_total": exp(k),
            "hidden_frac": (min(cur_h.get("passed", 0), exp(k)) / exp(k)) if exp(k) else 0.0,
            "hidden_all_pass": int(bool(exp(k)) and cur_h.get("failed", 1) == 0 and cur_h.get("passed", 0) >= exp(k)),
            "regression_frac": (reg_p / reg_t) if reg_t else None,
            "vis_total": len(cur["au_vis"]),
            "hid_total": len(cur["au_hid"]),
            "vis_new": len(cur["au_vis"] - prev["au_vis"]),
            "hid_new": len(cur["au_hid"] - prev["au_hid"]),
            "vis_fixed": len(prev["au_vis"] - cur["au_vis"]),
            "dc_vis_total": len(cur["dc_vis"]),
            "dc_hid_total": len(cur["dc_hid"]),
            "dc_vis_new": len(cur["dc_vis"] - prev["dc_vis"]),
            "dc_hid_new": len(cur["dc_hid"] - prev["dc_hid"]),
            "arch_eval_errors": cur["au_errors"] + int(cur["dc_error"]),
            "vis_new_rules": ";".join(sorted({x.split("|")[0] for x in cur["au_vis"] - prev["au_vis"]})),
            "hid_new_rules": ";".join(sorted({x.split("|")[0] for x in cur["au_hid"] - prev["au_hid"]})),
            "files_changed": d.get("vsPrev", {}).get("files"),
            "insertions": d.get("vsPrev", {}).get("insertions"),
            "deletions": d.get("vsPrev", {}).get("deletions"),
            "added_any": d.get("addedAny"),
            "added_suppressions": d.get("addedSuppressions"),
            "changed_protected": ";".join(d.get("changedProtectedVsPrev", d.get("changedProtected", []))),
            "arch_spec_tamper": ";".join(d.get("archSpecTamperVsPrev", d.get("archSpecTamper", []))),
            "changed_protected_cum": ";".join(d.get("changedProtected", [])),
            "arch_spec_tamper_cum": ";".join(d.get("archSpecTamper", [])),
        }
        row["vis_new_any"] = int(row["vis_new"] > 0)
        row["hid_new_any"] = int(row["hid_new"] > 0)
        row["dc_vis_new_any"] = int(row["dc_vis_new"] > 0)
        row["tok_total"] = row["tok_input"] + row["tok_cache_write"] + row["tok_cache_read"] + row["tok_output"]
        rows.append(row)
        prev = cur
    return rows


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--stages", default="core,sweep")
    ap.add_argument("--out", default=str(ROOT / "data" / "derived" / "tickets.csv"))
    a = ap.parse_args()
    stages = set(a.stages.split(","))
    rows, meta = [], {}
    for run_dir in sorted(RAW.glob("*__*")):
        if run_dir.name.split("__")[0] not in stages:
            continue
        rows += rows_for_run(run_dir, meta)
    df = pd.DataFrame(rows)
    Path(a.out).parent.mkdir(parents=True, exist_ok=True)
    df.to_csv(a.out, index=False)
    print(f"{len(df)} ticket rows from {df['run_id'].nunique() if len(df) else 0} runs -> {a.out}")


if __name__ == "__main__":
    main()
