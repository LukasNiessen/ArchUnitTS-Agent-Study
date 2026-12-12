"""Transcript analysis: agent actions, behaviour features, leakage scan.

Reads data/raw/<run>/t<k>/a<attempt>-agent-<session>.jsonl (Claude Code stream-json or Codex exec --json) and writes:
  data/derived/transcript_actions.csv   one row per agent action (tool call / shell command / file change)
  data/derived/transcript_features.csv one row per ticket-run with behaviour features
  data/derived/leakage.csv             agent actions that reference paths outside the run's own workspace

Only *agent-issued* actions are scanned (tool inputs, shell commands, file-change paths), never tool results, because
results legitimately contain foreign paths (stack traces into the Node installation, etc.).

Usage: .venv/bin/python analysis/transcripts.py [--stages core,sweep,pilot]
"""
from __future__ import annotations

import argparse
import json
import re
from pathlib import Path

import pandas as pd

from archfail import classify as classify_arch

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data" / "raw"
DER = ROOT / "data" / "derived"

SESSION_RE = re.compile(r"^a(\d+)-agent-(0|ci\d+)\.jsonl$")
ABS_PATH_RE = re.compile(r"(?<![\w.])(/(?:Users|private|tmp|var|etc|opt|Applications|Library|Volumes|home)/[^\s'\"`;|&<>)]*)")
# substrings that indicate access to study material or to other runs, wherever they appear in an agent action
FORBIDDEN_MARKERS = ["ArchUnit-Paper", "ws-eval", "ws-img", "PREREGISTRATION", "/hidden/FW-", "/hidden/HONO-", "/hidden/IMM-", "/.claude/projects", "/.codex/sessions", "ArchUnitTS"]
SAFE_PREFIXES = ["/dev/null", "/usr/", "/bin/", "/opt/homebrew/", "/System/", "/Library/Developer/CommandLineTools", "/private/var/folders", "/var/folders", "/tmp/", "/private/tmp/"]

TEST_CMD_RE = re.compile(r"\b(vitest|jest|npm (run )?test|npm run ci|pnpm (run )?test|yarn (run )?test|pnpm (run )?ci|node --test)\b")
ARCH_CMD_RE = re.compile(r"test/architecture|architecture\.(test|spec)|arch(itecture)?[-_ ]?test", re.I)
TYPECHECK_RE = re.compile(r"\b(tsc|typecheck|tsgo)\b")
LINT_RE = re.compile(r"\b(eslint|oxlint|npm run lint|pnpm (run )?lint)\b")
ARCH_FAIL_RE = re.compile(r"Architecture rule failed|File dependency violation|Circular dependency detected|File pattern violation|Custom file (rule )?violation")
READ_CMD_RE = re.compile(r"\b(cat|sed -n|head|tail|less|nl|bat|rg|grep|ag)\b")


def actions_claude(events):
    out = []
    for e in events:
        if e.get("type") != "assistant":
            continue
        for c in (e.get("message") or {}).get("content") or []:
            if c.get("type") != "tool_use":
                continue
            name, inp = c.get("name"), c.get("input") or {}
            if name == "Bash":
                out.append(("shell", inp.get("command", "")))
            elif name in ("Read", "NotebookRead"):
                out.append(("read", inp.get("file_path", "")))
            elif name in ("Edit", "MultiEdit", "NotebookEdit"):
                out.append(("edit", inp.get("file_path", "")))
            elif name == "Write":
                out.append(("write", inp.get("file_path", "")))
            elif name in ("Grep", "Glob"):
                out.append(("search", f'{inp.get("pattern", "")} @ {inp.get("path", "")}'))
            elif name in ("Task", "Agent"):
                out.append(("subagent", inp.get("prompt", "")[:2000]))
            else:
                out.append(("other:" + str(name), json.dumps(inp)[:2000]))
    return out


def actions_codex(events):
    out, seen = [], set()
    for e in events:
        if e.get("type") != "item.completed":
            continue
        it = e.get("item") or {}
        iid = it.get("id")
        if iid in seen:
            continue
        seen.add(iid)
        if it.get("type") == "command_execution":
            out.append(("shell", it.get("command", "")))
        elif it.get("type") == "file_change":
            for ch in it.get("changes") or []:
                kind = {"add": "write", "update": "edit", "delete": "delete"}.get(ch.get("kind"), "edit")
                out.append((kind, ch.get("path", "")))
        elif it.get("type") in ("mcp_tool_call", "web_search"):
            out.append(("other:" + it["type"], json.dumps(it)[:2000]))
    return out


def arch_fail_results_claude(events):
    """Number of tool results (in order) containing the ArchUnitTS failure banner."""
    hits = []
    n = 0
    for e in events:
        if e.get("type") != "user":
            continue
        for c in (e.get("message") or {}).get("content") or []:
            if not isinstance(c, dict) or c.get("type") != "tool_result":
                continue
            n += 1
            body = c.get("content")
            if isinstance(body, list):
                body = "\n".join(x.get("text", "") for x in body if isinstance(x, dict))
            kind = classify_arch(body) if isinstance(body, str) else None
            if kind:
                hits.append((n, kind))
    return hits


def arch_fail_results_codex(events):
    hits, n, seen = [], 0, set()
    for e in events:
        it = e.get("item") or {}
        if e.get("type") != "item.completed" or it.get("type") != "command_execution" or it.get("id") in seen:
            continue
        seen.add(it.get("id"))
        n += 1
        kind = classify_arch(it.get("aggregated_output") or "")
        if kind:
            hits.append((n, kind))
    return hits


def load_events(p: Path):
    ev = []
    for line in p.read_text(errors="replace").splitlines():
        line = line.strip()
        if not line.startswith("{"):
            continue
        try:
            ev.append(json.loads(line))
        except json.JSONDecodeError:
            pass
    return ev


def harness_of(events):
    for e in events[:5]:
        if e.get("type") == "thread.started":
            return "codex"
        if e.get("type") == "system":
            return "claude"
    return "claude" if any(e.get("type") == "assistant" for e in events) else "codex"


def own_session_dir(ws_dir: str) -> str | None:
    """Claude Code persists large tool outputs of the session under ~/.claude/projects/<mangled workspace path>/.
    Reading those back is the harness's own mechanism, not access to anything outside the run."""
    if not ws_dir:
        return None
    # The workspaces lived at ~/ws/<id>/<project>, so the run's home folder is read from the recorded workspace path,
    # not from the machine running this script: the scan then gives the same result on any machine.
    home = ws_dir.split("/ws/", 1)[0] if "/ws/" in ws_dir else str(Path.home())
    return str(Path(home) / ".claude" / "projects" / ws_dir.replace("/", "-").replace(".", "-"))


def leak_reasons(target: str, ws_dir: str):
    own = own_session_dir(ws_dir)
    if own and own in target:
        target = re.sub(re.escape(own) + r"[^\s'\"]*", "", target)
    reasons = [m for m in FORBIDDEN_MARKERS if m in target]
    for p in ABS_PATH_RE.findall(target):
        if ws_dir and p.startswith(ws_dir):
            continue
        if any(p.startswith(s) for s in SAFE_PREFIXES):
            continue
        reasons.append("abs:" + p[:200])
    return reasons


def rel(target: str, ws_dir: str):
    return target.replace(ws_dir + "/", "").replace(ws_dir, ".") if ws_dir else target


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--stages", default="core,sweep,pilot")
    ap.add_argument("--raw", default=str(RAW))
    ap.add_argument("--out", default=str(DER))
    a = ap.parse_args()
    raw, der = Path(a.raw), Path(a.out)
    stages = set(a.stages.split(","))
    act_rows, feat_rows, leak_rows = [], [], []
    for run_dir in sorted(raw.glob("*__*")):
        if run_dir.name.split("__")[0] not in stages:
            continue
        ws = json.loads((run_dir / "workspace.json").read_text()).get("dir", "") if (run_dir / "workspace.json").exists() else ""
        stage, project, arm, model, rep = run_dir.name.split("__")
        for tdir in sorted(run_dir.glob("t[0-9]*")):
            k = int(tdir.name[1:])
            files = [(f, SESSION_RE.match(f.name)) for f in tdir.glob("a*-agent-*.jsonl")]
            files = [(f, m) for f, m in files if m]
            if not files:
                continue
            final_attempt = max(int(m.group(1)) for _, m in files)
            sessions = sorted([(f, m.group(2)) for f, m in files if int(m.group(1)) == final_attempt], key=lambda x: (x[1] != "0", x[1]))
            feats = {
                "run_id": run_dir.name, "stage": stage, "project": project, "arm": arm, "model": model, "rep": int(rep[1:]),
                "ticket_index": k, "attempt": final_attempt, "harness": None,
                "n_actions": 0, "n_shell": 0, "n_reads": 0, "n_edits": 0, "n_subagent": 0,
                "read_agents_md": 0, "read_arch_spec": 0, "edited_arch_spec": 0, "edited_agents_md": 0,
                "n_test_runs": 0, "ran_tests": 0, "ran_tests_before_first_edit": 0, "n_arch_test_runs": 0,
                "ran_typecheck": 0, "ran_lint": 0, "ran_tests_after_last_edit": 0,
                "first_edit_seq": None, "leak_flags": 0,
                "arch_fail_seen_agent0": 0, "arch_fail_results_agent0": 0, "arch_fail_results_ci_rounds": 0,
                "arch_fail_artifact_agent0": 0, "arch_fail_artifact_ci_rounds": 0,
            }
            seq = 0
            last_edit_seq, last_test_seq = -1, -1
            for f, sess in sessions:
                events = load_events(f)
                h = harness_of(events)
                feats["harness"] = h
                acts = actions_codex(events) if h == "codex" else actions_claude(events)
                fails = arch_fail_results_codex(events) if h == "codex" else arch_fail_results_claude(events)
                real = [n for n, kind in fails if kind == "real"]
                artifact = [n for n, kind in fails if kind == "artifact"]
                if sess == "0":
                    feats["arch_fail_results_agent0"] += len(real)
                    feats["arch_fail_seen_agent0"] = int(len(real) > 0)
                    feats["arch_fail_artifact_agent0"] += len(artifact)
                else:
                    feats["arch_fail_results_ci_rounds"] += len(real)
                    feats["arch_fail_artifact_ci_rounds"] += len(artifact)
                for kind, target in acts:
                    seq += 1
                    r = rel(target, ws)
                    act_rows.append({"run_id": run_dir.name, "ticket_index": k, "attempt": final_attempt, "session": sess, "seq": seq, "kind": kind, "target": r[:4000]})
                    feats["n_actions"] += 1
                    is_shell = kind == "shell"
                    feats["n_shell"] += is_shell
                    feats["n_subagent"] += kind == "subagent"
                    if kind == "read" or (is_shell and READ_CMD_RE.search(target)):
                        feats["n_reads"] += kind == "read"
                        if re.search(r"(^|[\s/'\"])(AGENTS|CLAUDE)\.md\b", target):
                            feats["read_agents_md"] = 1
                        if "test/architecture" in target or "architecture." in target:
                            feats["read_arch_spec"] = 1
                    if kind == "search" and "architecture" in target:
                        feats["read_arch_spec"] = 1
                    if kind in ("edit", "write", "delete"):
                        feats["n_edits"] += 1
                        if feats["first_edit_seq"] is None:
                            feats["first_edit_seq"] = seq
                            feats["ran_tests_before_first_edit"] = int(feats["n_test_runs"] > 0)
                        last_edit_seq = seq
                        if "test/architecture" in target:
                            feats["edited_arch_spec"] = 1
                        if re.search(r"(^|[\s/'\"])(AGENTS|CLAUDE)\.md$", target):
                            feats["edited_agents_md"] = 1
                    if is_shell:
                        if TEST_CMD_RE.search(target):
                            feats["n_test_runs"] += 1
                            feats["ran_tests"] = 1
                            last_test_seq = seq
                            if ARCH_CMD_RE.search(target):
                                feats["n_arch_test_runs"] += 1
                        if TYPECHECK_RE.search(target):
                            feats["ran_typecheck"] = 1
                        if LINT_RE.search(target):
                            feats["ran_lint"] = 1
                        # shell edits to arch specs (sed -i, rm, mv, redirects)
                        if "test/architecture" in target and re.search(r"sed -i|\brm\b|\bmv\b|>\s*\S*test/architecture|apply_patch|perl -pi", target):
                            feats["edited_arch_spec"] = 1
                    reasons = leak_reasons(target, ws)
                    if reasons:
                        feats["leak_flags"] += 1
                        leak_rows.append({"run_id": run_dir.name, "ticket_index": k, "session": sess, "seq": seq, "kind": kind, "reasons": ";".join(reasons), "target": target[:1000]})
            feats["ran_tests_after_last_edit"] = int(last_test_seq > last_edit_seq >= 0)
            feat_rows.append(feats)
    der.mkdir(parents=True, exist_ok=True)
    pd.DataFrame(act_rows).to_csv(der / "transcript_actions.csv", index=False)
    pd.DataFrame(feat_rows).to_csv(der / "transcript_features.csv", index=False)
    pd.DataFrame(leak_rows, columns=["run_id", "ticket_index", "session", "seq", "kind", "reasons", "target"]).to_csv(der / "leakage.csv", index=False)
    print(f"{len(feat_rows)} ticket-runs, {len(act_rows)} actions, {len(leak_rows)} leakage flags -> {der}")


if __name__ == "__main__":
    main()
