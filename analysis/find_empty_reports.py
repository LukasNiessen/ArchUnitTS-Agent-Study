"""List evaluated snapshots whose hidden-test report contains no test file (globalSetup failed; lab notebook 19:55 UTC)."""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
stages = tuple(sys.argv[1].split(",")) if len(sys.argv) > 1 else ("core", "sweep")
for rep in sorted((ROOT / "data" / "raw").glob("*/t*/eval/hidden-report.json")):
    run = rep.parts[-4]
    if run.split("__")[0] not in stages:
        continue
    try:
        r = json.loads(rep.read_text())
    except json.JSONDecodeError:
        print(rep.parent.relative_to(ROOT), "unparseable")
        continue
    if not r.get("testResults"):
        print(rep.parent.relative_to(ROOT), "empty")
