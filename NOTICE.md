# Third-party material

This repository contains material derived from two open-source projects that served as study subjects. Those parts remain
under their original licenses.

| Project | Upstream | License | Where it appears here |
|---|---|---|---|
| hono | github.com/honojs/hono (commit 717dc17) | MIT | `projects/hono/` reference and shortcut patches; agent diffs and CI logs under `data/raw/*__hono__*` |
| immich | github.com/immich-app/immich (commit a703878, `server/`) | AGPL-3.0 | `projects/immich/` reference and shortcut patches and hidden tests that build on immich internals; agent diffs and CI logs under `data/raw/*__immich__*` |

The upstream source trees themselves are not included. `projects/<p>/prepare-base.sh` builds the study bases from clones at the pinned commits (see the README).
Agent transcripts are model output produced in this study.
