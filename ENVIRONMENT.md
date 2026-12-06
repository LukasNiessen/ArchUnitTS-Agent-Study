# Environment record (captured 2026-12-06T10:06:36Z)

| Item | Value |
|---|---|
| Machine | Apple M5 Max, 18 cores, 128 GB RAM |
| OS | macOS 27.0.1 (26A434) |
| Node / npm | v24.22.0 / 11.19.1 |
| Claude Code | 2.1.332 (Claude Code) (auth: claude.ai OAuth) |
| Codex CLI | 0.169.1 (bundled in /Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex; auth: ChatGPT). The Homebrew codex 0.163.0 cannot reach the gpt-6.2-* models ("model_not_in_accessible_catalog"), so it is not used. |
| ArchUnitTS | archunit@2.5.5 (npm latest; repo HEAD 8c04b97) |
| Python | Python 3.9.6 |

## Model availability probe (2026-12-06)
One "Reply with exactly: OK" call per model via the harness CLI, with a clean environment (env -i).
The *served* model is read from Claude Code's `modelUsage` field.

| Requested | Harness | Result |
|---|---|---|
| claude-opus-5-5 | Claude Code | OK (served claude-opus-5-5) |
| claude-sonnet-5-5 | Claude Code | OK |
| claude-haiku-5-5 | Claude Code | OK |
| claude-fable-5-2 | Claude Code | **Not available**: silently served by claude-sonnet-5-5 |
| claude-opus-4-6 | Claude Code | OK (older generation) |
| claude-sonnet-4-6 | Claude Code | OK (older generation) |
| claude-haiku-4-5 | Claude Code | OK (older generation) |
| claude-opus-4-1 | Claude Code | Aliased: served by claude-opus-5-5 |
| claude-sonnet-4-5, claude-sonnet-4-0 | Claude Code | Not available |
| gpt-6.2-astra, gpt-6.2-sol | Codex 0.169.1 | OK |
| gpt-6-astra, gpt-6-luna, gpt-5.6-sol, gpt-5.6-luna | Codex | OK |

Methodological consequence: every run records the *served* model id(s) and runs are invalid if they differ from the requested id.
