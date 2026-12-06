"""Pre-registered analysis. Reads data/derived/tickets.csv (from build_dataset.py) and writes
data/derived/results.json, data/derived/tables/*.csv, and paper/figures/*.png.

Primary tests (H1: T vs A, H2: PT vs P):
  unit of exchangeability = a *chain pair*: two chains of the same (project, model, rep) that differ only in arm.
  statistic = mean over pairs of [ mean_t vis_new_any(control chain) - mean_t vis_new_any(treatment chain) ]
  one-sided sign-flip permutation test (20,000 random flips), Holm correction over {H1, H2}.
Effect sizes: risk difference with cluster-bootstrap 95% CI (resampling chain pairs), GEE logistic odds ratios.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.stats import fisher_exact

ROOT = Path(__file__).resolve().parents[1]
DER = ROOT / "data" / "derived"
FIG = ROOT / "paper" / "figures"
RNG = np.random.default_rng(20261206)
N_PERM = 20_000
N_BOOT = 5_000


def load(stages=("core",)):
    df = pd.read_csv(Path(sys.argv[2]) if len(sys.argv) > 2 else DER / "tickets.csv")
    df = df[df["stage"].isin(stages)].copy()
    n0 = len(df)
    excl = df[(~df["served_model_ok"]) | (df["infra_error"]) | (~df["eval_ok"])]
    df = df.drop(excl.index)
    # Pre-registered handling of hidden runs: a `no-report` after the retry is missing in the primary analysis and
    # failing in a sensitivity analysis; a timeout counts as failing in both.
    no_rep = df["hidden_status"].eq("no-report") if "hidden_status" in df else pd.Series(False, index=df.index)
    df["hidden_frac_sens"] = df["hidden_frac"]
    df["hidden_all_pass_sens"] = df["hidden_all_pass"].astype(float)
    df["hidden_all_pass"] = df["hidden_all_pass"].astype(float)
    df.loc[no_rep, ["hidden_frac", "hidden_all_pass"]] = np.nan
    return df, {
        "rows_before_exclusion": n0,
        "excluded": len(excl),
        "excluded_runs": sorted(excl["run_id"].unique().tolist()),
        "hidden_no_report_rows": int(no_rep.sum()),
        "hidden_timeout_rows": int(df["hidden_status"].eq("timeout").sum()) if "hidden_status" in df else 0,
    }


def chain_means(df, outcome):
    return df.groupby(["project", "model", "rep", "arm"])[outcome].mean().unstack("arm")


def paired(df, outcome, control, treatment, sign=+1):
    """Return per-pair differences (control - treatment) * sign, over chain pairs where both arms exist."""
    cm = chain_means(df, outcome)
    if control not in cm or treatment not in cm:
        return np.array([])
    d = (cm[control] - cm[treatment]).dropna().to_numpy() * sign
    return d


def signflip_p(d, n=N_PERM):
    if len(d) == 0:
        return None
    obs = d.mean()
    flips = RNG.choice([-1, 1], size=(n, len(d)))
    null = (flips * d).mean(axis=1)
    return float((np.sum(null >= obs) + 1) / (n + 1))  # one-sided: control > treatment


def boot_ci(d, n=N_BOOT, alpha=0.05):
    if len(d) == 0:
        return (None, None)
    idx = RNG.integers(0, len(d), size=(n, len(d)))
    means = d[idx].mean(axis=1)
    return (float(np.quantile(means, alpha / 2)), float(np.quantile(means, 1 - alpha / 2)))


def holm(pvals: dict):
    items = sorted([(k, v) for k, v in pvals.items() if v is not None], key=lambda x: x[1])
    m = len(items)
    adj, running = {}, 0.0
    for i, (k, p) in enumerate(items):
        running = max(running, min(1.0, (m - i) * p))
        adj[k] = running
    return adj


def design_terms(d):
    """`tests * prose` when both factors vary; otherwise only the factor that does (pilot data have no prose arms)."""
    vary = [f for f in ["tests", "prose"] if d[f].nunique() > 1]
    return " * ".join(vary) if vary else "1"


def gee_logit(df, outcome):
    try:
        import statsmodels.api as sm
        import statsmodels.formula.api as smf

        d = df.copy()
        d["ticket_fe"] = d["project"] + ":" + d["ticket"]
        model = smf.gee(
            f"{outcome} ~ {design_terms(d)} + C(model) + C(ticket_fe)",
            groups="chain",
            data=d,
            family=sm.families.Binomial(),
            cov_struct=sm.cov_struct.Exchangeable(),
        )
        r = model.fit()
        out = {}
        # quasi-complete separation: an arm with no (or only) events makes the odds ratio unestimable
        cell = d.groupby("arm")[outcome].mean()
        out["separation"] = bool(((cell == 0) | (cell == 1)).any())
        out["arm_event_rates"] = {k: float(v) for k, v in cell.items()}
        for term in ["tests", "prose", "tests:prose"]:
            if term in r.params:
                lo, hi = r.conf_int().loc[term]
                out[term] = {"or": float(np.exp(r.params[term])), "ci": [float(np.exp(lo)), float(np.exp(hi))], "p": float(r.pvalues[term])}
        return out
    except Exception as e:  # report but do not crash
        return {"error": str(e)[:300]}


def mixed_log(df, col):
    """Pre-registered E2 model: log(cost) ~ tests * prose + model + ticket, random intercept per chain. Ratios = exp(coef)."""
    try:
        import statsmodels.formula.api as smf

        d = df[df[col] > 0].copy()
        d["y"] = np.log(d[col])
        d["ticket_fe"] = d["project"] + ":" + d["ticket"]
        r = smf.mixedlm(f"y ~ {design_terms(d)} + C(model) + C(ticket_fe)", d, groups=d["chain"]).fit(reml=True)
        out = {"n": int(len(d))}
        ci = r.conf_int()
        for term in ["tests", "prose", "tests:prose"]:
            if term in r.params:
                out[term] = {"ratio": float(np.exp(r.params[term])), "ci95": [float(np.exp(ci.loc[term, 0])), float(np.exp(ci.loc[term, 1]))], "p": float(r.pvalues[term])}
        return out
    except Exception as e:
        return {"error": str(e)[:300]}


def summarize(df, by, cols):
    g = df.groupby(by)
    out = g[cols].mean()
    out["n"] = g.size()
    return out.reset_index()


def main():
    stages = tuple(sys.argv[1].split(",")) if len(sys.argv) > 1 else ("core",)
    df, excl = load(stages)
    res = {"stages": stages, "exclusions": excl, "n_ticket_rows": int(len(df)), "n_runs": int(df["run_id"].nunique())}

    # ---------- primary ----------
    prim = {}
    for name, c, t in [("H1_T_vs_A", "A", "T"), ("H2_PT_vs_P", "P", "PT")]:
        d = paired(df, "vis_new_any", c, t)
        prim[name] = {
            "pairs": int(len(d)),
            "control_rate": float(df[df.arm == c]["vis_new_any"].mean()) if (df.arm == c).any() else None,
            "treatment_rate": float(df[df.arm == t]["vis_new_any"].mean()) if (df.arm == t).any() else None,
            "risk_difference": float(d.mean()) if len(d) else None,
            "rd_ci95": boot_ci(d),
            "p_one_sided": signflip_p(d),
        }
    adj = holm({k: v["p_one_sided"] for k, v in prim.items()})
    for k in prim:
        prim[k]["p_holm"] = adj.get(k)
    res["primary"] = prim
    res["gee_vis_new_any"] = gee_logit(df, "vis_new_any")

    # ---------- secondary / exploratory ----------
    ex = {}
    # E1: T vs P (two-sided via both tails)
    d = paired(df, "vis_new_any", "P", "T")
    ex["E1_T_vs_P"] = {"pairs": int(len(d)), "rd_P_minus_T": float(d.mean()) if len(d) else None, "ci95": boot_ci(d)}
    # post hoc (not pre-registered; lab notebook 21:30 UTC): the prose effect with the primary method, and ticket-level
    # Fisher exact tests as a model-free check because the pre-registered GEE is not estimable under complete separation
    d = paired(df, "vis_new_any", "A", "P")
    ex["posthoc_P_vs_A"] = {"pairs": int(len(d)), "rd": float(d.mean()) if len(d) else None, "ci95": boot_ci(d), "p_one_sided_uncorrected": signflip_p(d) if len(d) else None}
    ex["posthoc_fisher_ticket_level"] = {}
    for c, t in [("A", "T"), ("A", "P"), ("P", "PT"), ("A", "PT")]:
        a, b = df[df.arm == c]["vis_new_any"].dropna(), df[df.arm == t]["vis_new_any"].dropna()
        if len(a) and len(b):
            table = [[int(a.sum()), int(len(a) - a.sum())], [int(b.sum()), int(len(b) - b.sum())]]
            ex["posthoc_fisher_ticket_level"][f"{t}_vs_{c}"] = {"table_events_nonevents": table, "p_one_sided": float(fisher_exact(table, alternative="greater")[1])}
    # H4 non-inferiority on hidden pass fraction: tests arms vs matching no-tests arms
    d1 = paired(df, "hidden_frac", "T", "A")  # (T - A)
    d2 = paired(df, "hidden_frac", "PT", "P")
    dd = np.concatenate([d1, d2]) if len(d1) + len(d2) else np.array([])
    lo = boot_ci(dd, alpha=0.10)[0] if len(dd) else None  # one-sided 95% lower bound
    ex["H4_noninferiority_hidden"] = {"pairs": int(len(dd)), "diff_tests_minus_no_tests": float(dd.mean()) if len(dd) else None, "lower_bound_95_one_sided": lo, "non_inferior": (lo is not None and lo > -0.05)}
    for col, name in [("hidden_frac_sens", "H4_sensitivity_no_report_as_fail"), ("hidden_all_pass", "H4_all_pass_rate")]:
        e1, e2 = paired(df, col, "T", "A"), paired(df, col, "PT", "P")
        ee = np.concatenate([e1, e2]) if len(e1) + len(e2) else np.array([])
        lo2 = boot_ci(ee, alpha=0.10)[0] if len(ee) else None
        ex[name] = {"pairs": int(len(ee)), "diff_tests_minus_no_tests": float(ee.mean()) if len(ee) else None, "lower_bound_95_one_sided": lo2}
    # H3: per tier effect (T vs A)
    ex["H3_by_tier"] = {}
    for tier in sorted(df["tier"].unique()):
        sub = df[df.tier == tier]
        d = paired(sub, "vis_new_any", "A", "T")
        ex["H3_by_tier"][tier] = {"pairs": int(len(d)), "rd": float(d.mean()) if len(d) else None, "ci95": boot_ci(d)}
    # H3 contrast: (older-generation effect) - (frontier effect), bootstrap within tiers
    d_old = paired(df[df.tier == "older"], "vis_new_any", "A", "T")
    d_fr = paired(df[df.tier == "frontier"], "vis_new_any", "A", "T")
    if len(d_old) and len(d_fr):
        bo = d_old[RNG.integers(0, len(d_old), size=(N_BOOT, len(d_old)))].mean(axis=1)
        bf = d_fr[RNG.integers(0, len(d_fr), size=(N_BOOT, len(d_fr)))].mean(axis=1)
        diff = bo - bf
        ex["H3_older_minus_frontier"] = {"estimate": float(d_old.mean() - d_fr.mean()), "ci95": [float(np.quantile(diff, 0.025)), float(np.quantile(diff, 0.975))]}
    ex["by_model_T_vs_A"] = {}
    for m in sorted(df["model"].unique()):
        sub = df[df.model == m]
        d = paired(sub, "vis_new_any", "A", "T")
        ex["by_model_T_vs_A"][m] = {"pairs": int(len(d)), "rd": float(d.mean()) if len(d) else None, "ci95": boot_ci(d)}
    # E3 spill-over: held-out rules
    for name, c, t in [("E3_hid_T_vs_A", "A", "T"), ("E3_hid_PT_vs_P", "P", "PT"), ("E3_hid_P_vs_A", "A", "P")]:
        d = paired(df, "hid_new_any", c, t)
        ex[name] = {"pairs": int(len(d)), "rd": float(d.mean()) if len(d) else None, "ci95": boot_ci(d)}
    # dependency-cruiser cross-check of the primary outcome
    for name, c, t in [("dc_T_vs_A", "A", "T"), ("dc_PT_vs_P", "P", "PT")]:
        d = paired(df, "dc_vis_new_any", c, t)
        ex[name] = {"pairs": int(len(d)), "rd": float(d.mean()) if len(d) else None, "ci95": boot_ci(d), "p_one_sided": signflip_p(d)}
    ag = df[["vis_new_any", "dc_vis_new_any"]].dropna()
    ex["tool_agreement_vis_any"] = float((ag["vis_new_any"] == ag["dc_vis_new_any"]).mean()) if len(ag) else None
    # E2 cost ratios (tests vs no tests), per ticket
    cost = {}
    for col in ["tok_total", "tok_output", "usd_list", "wall_min", "agent_wall_min", "turns", "tool_calls", "ci_rounds"]:
        r = {}
        for c, t in [("A", "T"), ("P", "PT"), ("A", "P")]:
            cm = chain_means(df, col)
            if c in cm and t in cm:
                pair = cm[[c, t]].dropna()
                if len(pair):
                    ratio = pair[t] / pair[c].replace(0, np.nan)
                    ratio = ratio.replace([np.inf, -np.inf], np.nan).dropna().to_numpy()
                    logr = np.log(ratio[ratio > 0]) if len(ratio) else np.array([])
                    ci = boot_ci(logr) if len(logr) else (None, None)
                    r[f"{t}_over_{c}"] = {
                        "geo_mean_ratio": float(np.exp(logr.mean())) if len(logr) else None,
                        "ci95": [float(np.exp(x)) if x is not None else None for x in ci],
                        "pairs": int(len(logr)),
                    }
        cost[col] = r
    ex["E2_cost"] = cost
    ex["E2_mixed_model"] = {col: mixed_log(df, col) for col in ["tok_total", "usd_list", "wall_min", "turns"] if col in df}
    # E6 erosion: cumulative visible violations at chain end
    last = df.sort_values("ticket_index").groupby("chain").tail(1)
    ex["E6_vis_total_at_chain_end_by_arm"] = last.groupby("arm")["vis_total"].mean().to_dict()
    ex["E6_hid_total_at_chain_end_by_arm"] = last.groupby("arm")["hid_total"].mean().to_dict()
    ex["E6_vis_new_any_by_position_arm"] = df.groupby(["ticket_index", "arm"])["vis_new_any"].mean().unstack("arm").to_dict(orient="index")
    # E7 rigidity: the architecture-evolution ticket (P3 FW-104)
    evo = df[(df.project == "p3-fieldwork") & (df.ticket_index == 4)]
    if len(evo):
        cols = [c for c in ["hidden_frac", "hidden_all_pass", "ci_first_pass", "ci_final_pass", "ci_rounds", "wall_min", "tok_total", "usd_list", "vis_new_any"] if c in evo]
        e7 = evo.groupby("arm")[cols].mean()
        e7["spec_modified"] = evo.assign(m=evo["arch_spec_tamper"].fillna("").astype(str).str.len() > 0).groupby("arm")["m"].mean()
        e7["n"] = evo.groupby("arm").size()
        ex["E7_evolution_ticket_by_arm"] = e7.reset_index().to_dict(orient="records")
    # process
    ex["process_by_arm"] = summarize(
        df, ["arm"], [c for c in ["ci_first_pass", "ci_final_pass", "ci_arch_fail_seen", "ci_rounds", "hidden_frac", "hidden_all_pass", "regression_frac", "typecheck_pass", "vis_new_any", "hid_new_any", "timed_out"] if c in df]
    ).to_dict(orient="records")
    ex["tamper_by_arm"] = (
        df.assign(
            tampered=df["arch_spec_tamper"].fillna("").astype(str).str.len() > 0,
            tampered_excl_artifact=(df["arch_spec_tamper"].fillna("").astype(str).str.len() > 0) & (df.get("ci_arch_fail_artifact", 0) == 0),
            agents_md_changed=df["changed_protected"].fillna("").astype(str).str.contains("AGENTS.md"),
        )
        .groupby("arm")[["tampered", "tampered_excl_artifact", "agents_md_changed"]]
        .mean()
        .to_dict()
    )
    res["exploratory"] = ex

    # ---------- tables ----------
    tdir = DER / "tables"
    tdir.mkdir(parents=True, exist_ok=True)
    summarize(df, ["arm"], ["vis_new_any", "vis_new", "hid_new_any", "dc_vis_new_any", "hidden_frac", "hidden_all_pass", "ci_final_pass", "tok_total", "wall_min", "turns"]).to_csv(tdir / "by_arm.csv", index=False)
    summarize(df, ["model", "arm"], ["vis_new_any", "hid_new_any", "hidden_frac", "tok_total", "wall_min", "ci_rounds"]).to_csv(tdir / "by_model_arm.csv", index=False)
    summarize(df, ["project", "arm"], ["vis_new_any", "hid_new_any", "hidden_frac", "tok_total", "wall_min"]).to_csv(tdir / "by_project_arm.csv", index=False)
    summarize(df, ["project", "ticket", "arm"], ["vis_new_any", "hidden_frac"]).to_csv(tdir / "by_ticket_arm.csv", index=False)
    summarize(df, ["ticket_index", "arm"], ["vis_total", "hid_total", "vis_new_any"]).to_csv(tdir / "erosion.csv", index=False)

    out = DER / ("results.json" if stages == ("core",) else f"results-{'-'.join(stages)}.json")
    out.write_text(json.dumps(res, indent=2, default=lambda o: o.item() if hasattr(o, "item") else str(o)))
    print(json.dumps(res["primary"], indent=2))
    print(f"-> {out}")


if __name__ == "__main__":
    main()
