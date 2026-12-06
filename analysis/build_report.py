"""Assemble the data behind the published report page (paper/report/report.html).

Reads data/derived/{tickets.csv, results*.json, results-e4-e5.json, behaviour.csv, study_meta.json} and writes
paper/report/report-data.js (`window.REPORT = {...}`), which the page embeds inline at build time.

  python analysis/build_report.py [stages=core] [tickets.csv]
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
DER = ROOT / "data" / "derived"
OUT = ROOT / "paper" / "report"
RNG = np.random.default_rng(20261206)
ARMS = ["A", "P", "T", "PT"]


def chain_boot(sub: pd.DataFrame, col: str, n=4000):
    """Mean over chains (chain = cluster) with a 95% cluster-bootstrap CI."""
    cm = sub.groupby("chain")[col].mean().dropna().to_numpy()
    if len(cm) == 0:
        return None
    if len(cm) == 1:
        return {"mean": float(cm[0]), "lo": float(cm[0]), "hi": float(cm[0]), "chains": 1, "tickets": int(sub[col].notna().sum())}
    bs = cm[RNG.integers(0, len(cm), size=(n, len(cm)))].mean(axis=1)
    return {"mean": float(cm.mean()), "lo": float(np.quantile(bs, 0.025)), "hi": float(np.quantile(bs, 0.975)), "chains": int(len(cm)), "tickets": int(sub[col].notna().sum()), "events": float(sub[col].sum())}


def paired_rd(df, col, control, treatment, n=4000):
    cm = df.groupby(["project", "model", "rep", "arm"])[col].mean().unstack("arm")
    if control not in cm or treatment not in cm:
        return None
    d = (cm[control] - cm[treatment]).dropna().to_numpy()
    if len(d) == 0:
        return None
    bs = d[RNG.integers(0, len(d), size=(n, len(d)))].mean(axis=1)
    return {"rd": float(d.mean()), "lo": float(np.quantile(bs, 0.025)), "hi": float(np.quantile(bs, 0.975)), "pairs": int(len(d))}


def main():
    stages = tuple(sys.argv[1].split(",")) if len(sys.argv) > 1 else ("core",)
    tickets_csv = Path(sys.argv[2]) if len(sys.argv) > 2 else DER / "tickets.csv"
    tag = "-".join(stages)
    df = pd.read_csv(tickets_csv)
    df = df[df.stage.isin(stages)].copy()
    df = df[df["served_model_ok"] & ~df["infra_error"] & df["eval_ok"]]
    no_rep = df["hidden_status"].eq("no-report")
    df.loc[no_rep, ["hidden_frac", "hidden_all_pass"]] = np.nan
    projects = sorted(df.project.unique())
    models = list(dict.fromkeys(m for m in ["opus-5.5-high", "astra-6.2-high", "sonnet-4.6-high", "sol-5.6-high", "opus-5.5-xhigh", "sonnet-5.5-high", "sol-6.2-high", "haiku-4.5"] if m in set(df.model)))

    def results_file(name):
        p = DER / name
        return json.loads(p.read_text()) if p.exists() else None

    res = results_file("results.json" if stages == ("core",) else f"results-{tag}.json")
    e45 = results_file("results-e4-e5.json" if stages == ("core",) else f"results-e4-e5-{tag}.json")
    meta = results_file("study_meta.json")

    rate = {}
    for col in ["vis_new_any", "hid_new_any", "dc_vis_new_any", "hidden_frac", "hidden_all_pass", "ci_first_pass", "ci_rounds", "wall_min", "tok_total", "usd_list"]:
        if col not in df:
            continue
        rate[col] = {"pooled": {a: chain_boot(df[df.arm == a], col) for a in ARMS}}
        for p in projects:
            rate[col][p] = {a: chain_boot(df[(df.project == p) & (df.arm == a)], col) for a in ARMS}
        for m in models:
            rate[col][m] = {a: chain_boot(df[(df.model == m) & (df.arm == a)], col) for a in ARMS}

    forest = {}
    for col in ["vis_new_any", "dc_vis_new_any", "hid_new_any", "hidden_frac"]:
        forest[col] = {}
        for name, c, t in [("T_vs_A", "A", "T"), ("PT_vs_P", "P", "PT"), ("T_vs_P", "P", "T"), ("P_vs_A", "A", "P")]:
            rows = [{"group": "All models", **(paired_rd(df, col, c, t) or {})}]
            for m in models:
                r = paired_rd(df[df.model == m], col, c, t)
                if r:
                    rows.append({"group": m, **r})
            for p in projects:
                r = paired_rd(df[df.project == p], col, c, t)
                if r:
                    rows.append({"group": p, **r})
            forest[col][name] = rows

    erosion = (
        df.groupby(["ticket_index", "arm"])[["vis_total", "hid_total", "vis_new_any"]].mean().reset_index().to_dict(orient="records")
        if {"vis_total", "hid_total"} <= set(df.columns)
        else []
    )

    keep = ["project", "arm", "model", "rep", "ticket_index", "ticket", "vis_new_any", "vis_new", "vis_new_rules", "dc_vis_new_any", "hid_new_any", "hidden_frac", "hidden_status", "ci_first_pass", "ci_rounds", "ci_arch_fail_seen", "wall_min", "tok_total", "usd_list", "turns", "arch_spec_tamper"]
    rows = df[[c for c in keep if c in df]].copy()
    beh = DER / ("behaviour.csv" if stages == ("core",) else f"behaviour-{tag}.csv")
    if beh.exists():
        b = pd.read_csv(beh)[["run_id", "ticket_index", "resolution"]]
        rows = rows.join(df[["run_id"]]).merge(b, on=["run_id", "ticket_index"], how="left").drop(columns=["run_id"])
    for c in ["wall_min", "usd_list", "hidden_frac"]:
        if c in rows:
            rows[c] = rows[c].round(3)
    data = {
        "stages": stages,
        "projects": projects,
        "models": models,
        "arms": ARMS,
        "n": {"tickets": int(len(df)), "chains": int(df.chain.nunique()), "pairs_T_A": (res or {}).get("primary", {}).get("H1_T_vs_A", {}).get("pairs")},
        "results": res,
        "e4e5": e45,
        "meta": meta,
        "rate": rate,
        "forest": forest,
        "erosion": erosion,
        "tickets": json.loads(rows.to_json(orient="records")),
    }
    OUT.mkdir(parents=True, exist_ok=True)
    out = OUT / f"data-{tag}.json"
    blob = json.dumps(data, separators=(",", ":"), default=str)
    out.write_text(blob)
    # local preview (file://): the page with the data inlined instead of fetched
    page = (OUT / "report.html").read_text()
    prose = (OUT / "prose.js").read_text() if (OUT / "prose.js").exists() else ""
    inject = f"<script>window.REPORT = {blob};</script>\n" + (f"<script>{prose}</script>\n" if prose else "")
    (OUT / f"preview-{tag}.html").write_text("<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'>" + page.replace("<script>\n(() => {", inject + "<script>\n(() => {", 1))
    print(f"{out} ({out.stat().st_size // 1024} KB; {len(df)} tickets, {df.chain.nunique()} chains)")


if __name__ == "__main__":
    main()
