# Lab notebook

Chronological log of everything done in this study, including deviations from the plan / pre-registration.
Times are UTC.

## 2026-12-06
- Study plan approved by the user. Constraints from the user: main experiment should take about 6 h wall-clock; continue after
  the pilot unless projections exceed ~1.5x; harnesses limited to Claude Code + Codex (Pi has no credentials; Anthropic does not
  permit subscription OAuth in third-party harnesses).
- Pulled ArchUnitTS to 8c04b97 (2.5.5) over HTTPS (SSH host-key verification fails in this environment).
- Initialised this repository.
- Source review of ArchUnitTS 2.5.x (see 00-literature/archunitts-capabilities.md).
- Model probe (ENVIRONMENT.md). Deviations from plan:
  - Fable 5.2 is not available on this account (requests are silently served by Sonnet 5.5). Removed from the roster.
  - Older Claude generation is available (Opus 4.6, Sonnet 4.6, Haiku 4.5). Core "older Claude" model = claude-sonnet-4-6.
  - Codex must be the ChatGPT-app bundled CLI 0.169.1; Homebrew 0.163.0 cannot reach gpt-6.2-*.
  - Nested Claude Code runs must start from a clean environment: the desktop app exports ~30 CLAUDE_* variables
    (incl. CLAUDE_CODE_SIMPLE, which forces bare mode). An enterprise MCP config is present, so --strict-mcp-config is refused;
    MCP servers in it are unauthenticated and contribute no tools (verified per run from the init event).
