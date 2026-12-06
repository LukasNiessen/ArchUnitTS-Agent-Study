"""Classify ArchUnitTS failure output as a real rule violation or as the known harness artifact.

Artifact (lab notebook 2026-12-06 18:33 UTC): Claude Code's sandbox creates an empty `.claude/.cc-writes` directory in the working
directory of a Bash command. The study's hono spec builds one test per directory in `src/middleware`, so such a directory becomes an
"Empty test violation" on `middleware/.claude`. It is not a dependency or naming violation and never reaches a snapshot (git does not
record empty directories), but agents and CI see it.
"""
from __future__ import annotations

import re

BANNER_RE = re.compile(r"Architecture rule failed|File dependency violation|Circular dependency detected|File pattern violation|Custom file (rule )?violation")
REAL_RE = re.compile(r"File dependency violation|Circular dependency detected|File pattern violation|Custom file (rule )?violation")
ARTIFACT_RE = re.compile(r"Empty test violation")
DOT_DIR_RE = re.compile(r"/\.(claude|cc-writes)\b")


def classify(text: str | None) -> str | None:
    """None: no ArchUnitTS failure. 'artifact': only empty-test failures on a dot-directory. 'real': anything else."""
    if not text or not BANNER_RE.search(text):
        return None
    if REAL_RE.search(text):
        return "real"
    if ARTIFACT_RE.search(text) and DOT_DIR_RE.search(text):
        return "artifact"
    return "real"
